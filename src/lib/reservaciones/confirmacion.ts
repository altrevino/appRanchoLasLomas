/**
 * Confirmación de reservación: textos fijos, copia de detalles y costos que
 * ve (y firma) el cliente, validación de la firma manuscrita y PDF.
 *
 * Lo usan la función del portal (Deno) y la app. Por eso no importa nada
 * fuera del motor, y el PDF recibe el constructor de jsPDF y los recursos.
 */
import { anticipoSugerido, formatoBC, dinero, textoAnticipo, especieDe, estancia, importeAplicado, saldoUnico, textoConversion, type Linea, type Moneda, type Tarifas } from '../cuenta/motor.ts';
import { bloques, textoPlano } from '../legales/markdown.ts';
import { cuentaDeReservacion, NOMBRE_ESTATUS, nochesFacturables, type DatosCuentaReservacion, type EstatusReservacion } from './calculo.ts';

export const SERVICIOS_INCLUIDOS = [
  'Alojamiento.',
  'Alimentos.',
  'Bebidas nacionales, incluyendo refrescos, jugos y cervezas.',
  'Televisión con servicio de streaming.',
  'Internet de alta velocidad.',
  'Fotografía profesional.',
  'Cintillo de cacería correspondiente a la especie contratada.',
];

export const ACLARACIONES = [
  'Los costos presentados son informativos. El importe definitivo de la cacería se determinará conforme a la puntuación real del ejemplar cazado, las especies efectivamente cazadas, los servicios adicionales contratados y los términos y condiciones aplicables.',
  'La puntuación B&C objetivo representa las preferencias del cazador y no constituye una garantía de disponibilidad, puntuación o éxito de cacería.',
];

export const TEXTO_ACEPTO =
  'Declaro haber leído y aceptado los términos y condiciones de Rancho Las Lomas, así como haber revisado los detalles y costos informativos de mi reservación.';
export const TEXTO_CONSENTIMIENTO = 'Acepto utilizar mi firma electrónica para documentar mi conformidad con los términos y condiciones presentados.';
export const TEXTO_FIRMADO = 'Términos y condiciones firmados correctamente';

const CONCEPTOS: Record<string, string> = { anticipo: 'Anticipo', parcial: 'Pago parcial', liquidacion: 'Liquidación' };

// ---------------------------------------------------------------------------
// Copia de la reservación que ve el cliente (sin observaciones internas,
// comprobantes ni datos de otros cazadores)
// ---------------------------------------------------------------------------

export interface PagoPortal {
  fecha: string;
  concepto: string;
  importe: number;
  moneda: Moneda;
  aplica_a: Moneda;
  tipo_cambio: number | null;
  tc_fuente?: string | null;
  tc_fecha?: string | null;
  anulado: boolean;
}

export interface DatosConfirmacion {
  version: 1;
  folio: string;
  cazador: string;
  estatus: string;
  llegada: string;
  salida: string;
  dias: number;
  noches: number;
  noches_facturables: number;
  cazadores: number;
  acompanantes: number;
  ninos: number;
  especies: { nombre: string; ingles: string; cantidad: number; objetivo: string | null }[];
  servicios_incluidos: string[];
  lineas: Linea[];
  total: Record<Moneda, number>;
  pagado: Record<Moneda, number>;
  saldo: Record<Moneda, number>;
  pagos: {
    fecha: string;
    concepto: string;
    importe: number;
    moneda: Moneda;
    aplica_a: Moneda;
    aplicado: number;
    /** relación del FIX aplicado, si el pago se convirtió */
    conversion?: string | null;
  }[];
  /** anticipo acordado; `detalle` explica el cálculo cuando es el sugerido (porcentaje de cada animal) */
  anticipo_sugerido: { importe: number; moneda: Moneda; detalle?: string | null };
  /** tipo de cambio del día para el saldo único (informativo) */
  tipo_cambio?: { valor: number; fuente: string } | null;
  /** cuenta para depositar (se toma de datos_pago al armar el documento) */
  datos_pago?: DatosPago | null;
  aclaraciones: string[];
  emitido_at: string;
}

export interface ReservacionPortal extends DatosCuentaReservacion {
  folio: string;
  cazador: string;
  estatus: EstatusReservacion;
  anticipo_acordado: number;
  anticipo_moneda: Moneda;
}

export interface DatosPago {
  banco: string;
  titular: string;
  clabe: string;
  cuenta?: string | null;
  notas?: string | null;
}

/** CLABE en grupos para leerla fácil: 058 580 18015650016 3 */
export const clabeLegible = (c: string) => (/^\d{18}$/.test(c) ? `${c.slice(0, 3)} ${c.slice(3, 6)} ${c.slice(6, 17)} ${c.slice(17)}` : c);

const redondeaMxn = (usd: number, tc: number) => Math.round(usd * tc * 100) / 100;

/**
 * Cuánto depositar: el anticipo que falta cubrir y el saldo estimado, en
 * dólares y su equivalente en pesos al FIX del día (informativo: el pago en
 * pesos se convierte con el FIX del día en que se recibe).
 */
export function montosADepositar(d: DatosConfirmacion): { concepto: string; usd: number; mxn: number | null }[] {
  const tc = d.tipo_cambio?.valor ?? null;
  const out: { concepto: string; usd: number; mxn: number | null }[] = [];
  const anticipo = d.anticipo_sugerido.moneda === 'USD' ? Math.max(Math.round((d.anticipo_sugerido.importe - d.pagado.USD) * 100) / 100, 0) : 0;
  if (anticipo > 0) out.push({ concepto: d.pagado.USD > 0 ? 'Anticipo por cubrir' : 'Anticipo', usd: anticipo, mxn: tc ? redondeaMxn(anticipo, tc) : null });
  if (d.saldo.USD > 0) out.push({ concepto: 'Saldo estimado total', usd: d.saldo.USD, mxn: tc ? redondeaMxn(d.saldo.USD, tc) : null });
  return out;
}

export function armarConfirmacion(
  r: ReservacionPortal,
  t: Tarifas,
  pagos: PagoPortal[],
  ahora: string,
  tipoCambio: DatosConfirmacion['tipo_cambio'] = null,
  datosPago: DatosPago | null = null,
): DatosConfirmacion {
  const vigentes = pagos.filter((p) => !p.anulado);
  const c = cuentaDeReservacion(r, t, vigentes);
  const sugerido = anticipoSugerido(c, t);
  let cal = { dias: 0, noches: 0 };
  try {
    cal = estancia(r.llegada, r.salida);
  } catch {
    /* fechas inválidas: se muestran en cero */
  }
  return {
    version: 1,
    folio: r.folio,
    cazador: r.cazador,
    estatus: NOMBRE_ESTATUS[r.estatus],
    llegada: r.llegada,
    salida: r.salida,
    dias: cal.dias,
    noches: cal.noches,
    noches_facturables: nochesFacturables(r),
    cazadores: r.cazadores,
    acompanantes: r.acompanantes,
    ninos: r.ninos,
    especies: r.especies.map((e) => {
      const esp = especieDe(e.especie, t);
      return { nombre: esp.nombre, ingles: esp.ingles, cantidad: e.cantidad, objetivo: e.objetivo != null ? `${formatoBC(e.objetivo)} B&C` : null };
    }),
    servicios_incluidos: SERVICIOS_INCLUIDOS,
    lineas: c.lineas,
    total: c.total,
    pagado: c.pagado,
    saldo: c.saldo,
    pagos: vigentes.map((p) => ({
      fecha: p.fecha,
      concepto: CONCEPTOS[p.concepto] ?? p.concepto,
      importe: p.importe,
      moneda: p.moneda,
      aplica_a: p.aplica_a,
      aplicado: importeAplicado(p),
      conversion: textoConversion(p),
    })),
    anticipo_sugerido: {
      importe: r.anticipo_acordado,
      moneda: r.anticipo_moneda,
      detalle: r.anticipo_moneda === 'USD' && sugerido.importe === r.anticipo_acordado ? textoAnticipo(sugerido) : null,
    },
    tipo_cambio: tipoCambio,
    datos_pago: datosPago,
    aclaraciones: ACLARACIONES,
    emitido_at: ahora,
  };
}

// ---------------------------------------------------------------------------
// Firma manuscrita: trazos en coordenadas del recuadro
// ---------------------------------------------------------------------------

export interface Trazos {
  ancho: number;
  alto: number;
  trazos: [number, number][][];
}

/** null si la firma es válida; si no, el motivo. Se valida también en el servidor. */
export function validarTrazos(x: unknown): string | null {
  const f = x as Trazos;
  if (!f || typeof f !== 'object' || !Array.isArray(f.trazos)) return 'Firma vacía.';
  if (!(f.ancho > 0 && f.alto > 0 && f.ancho <= 4000 && f.alto <= 4000)) return 'Firma inválida.';
  if (f.trazos.length > 300) return 'La firma tiene demasiados trazos.';
  let puntos = 0;
  let largo = 0;
  for (const t of f.trazos) {
    if (!Array.isArray(t)) return 'Firma inválida.';
    puntos += t.length;
    for (let i = 0; i < t.length; i++) {
      const p = t[i];
      if (!Array.isArray(p) || p.length !== 2 || !p.every((n) => typeof n === 'number' && Number.isFinite(n))) return 'Firma inválida.';
      if (p[0] < -1 || p[1] < -1 || p[0] > f.ancho + 1 || p[1] > f.alto + 1) return 'Firma inválida.';
      if (i) largo += Math.hypot(p[0] - t[i - 1][0], p[1] - t[i - 1][1]);
    }
  }
  if (puntos > 20000) return 'La firma tiene demasiados puntos.';
  // Un punto o una raya mínima no es una firma.
  if (puntos < 5 || largo < Math.min(f.ancho, f.alto) * 0.6) return 'Dibuja tu firma en el recuadro.';
  return null;
}

const redondo = (n: number) => Math.round(n * 10) / 10;
export function firmaSvg(f: Trazos): string {
  const caminos = f.trazos
    .filter((t) => t.length)
    .map((t) => (t.length === 1 ? `M${redondo(t[0][0])} ${redondo(t[0][1])}h0.1` : `M${t.map((p) => `${redondo(p[0])} ${redondo(p[1])}`).join('L')}`))
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f.ancho} ${f.alto}" width="${f.ancho}" height="${f.alto}"><path d="${caminos}" fill="none" stroke="#1E2620" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

// ---------------------------------------------------------------------------
// PDF (carta, varias hojas). Ninguna tabla, párrafo o firma se corta entre hojas.
// ---------------------------------------------------------------------------

export interface FirmaPdf {
  nombre: string;
  firmado_at: string;
  documento_id: string;
  trazos: Trazos;
}
export interface RecursosPdf {
  /** Cinzel en base64 (opcional) */
  fuente?: string | null;
  /** PNG en data URI (opcional) */
  logo?: string | null;
}

// deno-lint-ignore no-explicit-any
type JsPdfCtor = new (opciones: { unit: 'mm'; format: 'letter' }) => any;

type Color = [number, number, number];
const BOSQUE: Color = [43, 59, 48];
const ARENA: Color = [171, 142, 100];
const ARENA_TEXTO: Color = [125, 100, 64];
const TEXTO: Color = [30, 38, 32];
const SECUNDARIO: Color = [90, 97, 87];
const LINEA: Color = [221, 212, 195];
const TARJETA: Color = [246, 242, 234];
const ALERTA: Color = [150, 90, 20];
const ANCHO = 215.9;
const ALTO = 279.4;
const M = 16;
const UTIL = ANCHO - 2 * M;
const PIE = ALTO - 18;

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const fechaLarga = (iso: string) => `${Number(iso.slice(8, 10))} de ${MESES[Number(iso.slice(5, 7)) - 1]} de ${iso.slice(0, 4)}`;
/** Fecha y hora en el centro de México (UTC-6, sin horario de verano). */
export function fechaHoraMx(iso: string): string {
  const d = new Date(new Date(iso).getTime() - 6 * 3600_000);
  const dos = (n: number) => String(n).padStart(2, '0');
  return `${fechaLarga(d.toISOString().slice(0, 10))}, ${dos(d.getUTCHours())}:${dos(d.getUTCMinutes())} h (hora del centro de México)`;
}

export function generarPdfConfirmacion(
  JsPDF: JsPdfCtor,
  recursos: RecursosPdf,
  d: DatosConfirmacion,
  terminos: string,
  privacidad: string | null,
  firma: FirmaPdf | null,
): Uint8Array {
  const doc = new JsPDF({ unit: 'mm', format: 'letter' });
  let titulo = 'helvetica';
  if (recursos.fuente) {
    doc.addFileToVFS('Cinzel.ttf', recursos.fuente);
    doc.addFont('Cinzel.ttf', 'Cinzel', 'normal');
    titulo = 'Cinzel';
  }
  const color = (x: Color) => doc.setTextColor(x[0], x[1], x[2]);
  const letra = (tam: number, negrita = false) => {
    doc.setFont('helvetica', negrita ? 'bold' : 'normal');
    doc.setFontSize(tam);
  };
  const raya = (x1: number, y1: number, x2: number, y2: number, col: Color = LINEA, g = 0.2) => {
    doc.setDrawColor(col[0], col[1], col[2]);
    doc.setLineWidth(g);
    doc.line(x1, y1, x2, y2);
  };
  const pendiente = !firma;
  let pagina = 1;
  const pie = () => {
    raya(M, ALTO - 13, ANCHO - M, ALTO - 13, ARENA, 0.3);
    letra(7.5);
    color(SECUNDARIO);
    doc.text(`Rancho Las Lomas  ·  Confirmación de reservación ${d.folio}${firma ? `  ·  Documento ${firma.documento_id}` : '  ·  PENDIENTE DE FIRMA'}`, M, ALTO - 8.5);
    doc.text(`Página ${pagina}`, ANCHO - M, ALTO - 8.5, { align: 'right' });
  };
  let y = 0;
  const nuevaHoja = () => {
    pie();
    doc.addPage();
    pagina++;
    y = 18;
  };
  /** Asegura `alto` mm libres antes del pie; si no caben, pasa a otra hoja. */
  const espacio = (alto: number) => {
    if (y + alto > PIE) nuevaHoja();
  };
  const seccion = (texto: string) => {
    espacio(14);
    letra(8, true);
    color(ARENA_TEXTO);
    doc.text(texto.toUpperCase(), M, y);
    raya(M, y + 1.8, ANCHO - M, y + 1.8, ARENA, 0.3);
    y += 7;
  };
  const parrafo = (texto: string, tam = 9, negrita = false, col: Color = TEXTO, sangria = 0) => {
    letra(tam, negrita);
    color(col);
    const lineas = doc.splitTextToSize(texto, UTIL - sangria) as string[];
    const h = tam * 0.42;
    if (lineas.length <= 6) espacio(lineas.length * h + 1); // los párrafos cortos no se parten
    for (const l of lineas) {
      espacio(h + 1);
      doc.text(l, M + sangria, y);
      y += h;
    }
  };

  // Documento legal con formato sencillo (ver legales/markdown.ts)
  const documento = (md: string, tam: number) => {
    for (const b of bloques(md)) {
      if (b.tipo === 'titulo') {
        if (b.nivel === 1) continue; // el nombre del rancho ya está en el encabezado
        espacio(14); // el encabezado no se queda solo al final de la hoja
        y += b.nivel === 2 ? 0 : 1.5;
        parrafo(textoPlano(b.texto), b.nivel === 2 ? tam + 1.2 : tam + 0.7, true, BOSQUE);
        y += 1.5;
      } else if (b.tipo === 'parrafo') {
        parrafo(textoPlano(b.texto), tam, false, TEXTO);
        y += 2;
      } else if (b.tipo === 'lista') {
        for (const el of b.elementos) {
          letra(tam);
          color(TEXTO);
          espacio(tam * 0.42 + 1);
          doc.text('•', M + 2, y);
          parrafo(textoPlano(el), tam, false, TEXTO, 6);
          y += 0.8;
        }
        y += 1.2;
      } else if (b.tipo === 'tabla') {
        const h = tam * 0.42 + 2.2;
        espacio(h * (b.filas.length + 1) + 2);
        const fila = (c: string[], negrita: boolean) => {
          letra(tam - 0.3, negrita);
          color(negrita ? SECUNDARIO : TEXTO);
          const izq = doc.splitTextToSize(textoPlano(c[0] ?? ''), UTIL * 0.7) as string[];
          doc.text(izq[0], M + 2, y);
          doc.text(textoPlano(c.slice(1).join('  ')), M + UTIL - 2, y, { align: 'right' });
          y += h - 1.2;
          raya(M, y - 1.4, M + UTIL, y - 1.4);
          y += 1.2;
        };
        fila(b.encabezado, true);
        for (const f of b.filas) fila(f, false);
        y += 2;
      } else {
        espacio(4);
        raya(M, y, M + UTIL, y, ARENA, 0.3);
        y += 4;
      }
    }
  };

  // Encabezado
  y = 12;
  if (recursos.logo) {
    const p = doc.getImageProperties(recursos.logo);
    const w = 32;
    const h = (w * p.height) / p.width;
    doc.addImage(recursos.logo, 'PNG', (ANCHO - w) / 2, y, w, h, 'logo', 'FAST');
    y += h + 6;
  } else y += 10;
  doc.setFont(titulo, titulo === 'Cinzel' ? 'normal' : 'bold');
  doc.setFontSize(16);
  color(BOSQUE);
  doc.text('CONFIRMACIÓN DE RESERVACIÓN', ANCHO / 2, y, { align: 'center' });
  y += 5;
  letra(9.5);
  color(ARENA_TEXTO);
  doc.text('Booking confirmation', ANCHO / 2, y, { align: 'center' });
  letra(9, true);
  color(SECUNDARIO);
  doc.text(d.folio, ANCHO - M, 14, { align: 'right' });
  y += 4;
  raya(M, y, ANCHO - M, y, ARENA, 0.4);
  y += 6;
  if (pendiente) {
    doc.setFillColor(250, 240, 222);
    doc.setDrawColor(ALERTA[0], ALERTA[1], ALERTA[2]);
    doc.setLineWidth(0.4);
    doc.rect(M, y, UTIL, 9, 'FD');
    letra(9.5, true);
    color(ALERTA);
    doc.text('PENDIENTE DE FIRMA  ·  Documento informativo sin firma del cliente', ANCHO / 2, y + 5.8, { align: 'center' });
    y += 14;
  }

  // Datos
  const personas = [
    `${d.cazadores} ${d.cazadores === 1 ? 'cazador' : 'cazadores'}`,
    `${d.acompanantes} ${d.acompanantes === 1 ? 'acompañante' : 'acompañantes'}`,
    ...(d.ninos ? [`${d.ninos} ${d.ninos === 1 ? 'niño' : 'niños'}`] : []),
  ].join('  ·  ');
  const datos: [string, string][] = [
    ['Cazador', d.cazador],
    ['Estatus', d.estatus],
    ['Llegada', fechaLarga(d.llegada)],
    ['Salida', fechaLarga(d.salida)],
    ['Estancia', `${d.dias} días, ${d.noches} ${d.noches === 1 ? 'noche' : 'noches'}${d.noches_facturables !== d.noches ? `  (${d.noches_facturables} noches facturables)` : ''}`],
    ['Personas', personas],
  ];
  for (const [k, v] of datos) {
    letra(8.5);
    color(SECUNDARIO);
    doc.text(k, M, y);
    letra(10, true);
    color(TEXTO);
    doc.text(v, M + 34, y);
    raya(M, y + 2, ANCHO - M, y + 2);
    y += 6.3;
  }
  y += 4;

  if (d.especies.length) {
    seccion('Especies contratadas');
    for (const e of d.especies) {
      espacio(6);
      letra(9.5, true);
      color(TEXTO);
      doc.text(`${e.nombre}${e.cantidad > 1 ? ` × ${e.cantidad}` : ''}`, M, y);
      if (e.objetivo) {
        letra(9);
        color(SECUNDARIO);
        doc.text(`Puntuación objetivo ${e.objetivo}`, ANCHO - M, y, { align: 'right' });
      }
      y += 5.5;
    }
    y += 2;
  }

  seccion('Servicios incluidos en la estancia');
  for (const s of d.servicios_incluidos) parrafo(`•  ${s}`, 9, false, TEXTO, 2);
  y += 3;

  // Desglose de costos
  seccion('Desglose de costos informativos');
  const bordes = [M + 118, ANCHO - M];
  for (const l of d.lineas) {
    const alto = l.detalle ? 9 : 6;
    espacio(alto);
    letra(9.5, true);
    color(TEXTO);
    const titulo = doc.splitTextToSize(`${l.concepto}${l.cantidad > 1 && l.unidad === 'ejemplar' ? ` × ${l.cantidad}` : ''}`, bordes[0] - M - 4) as string[];
    doc.text(titulo[0], M, y);
    doc.text(dinero(l.importe, l.moneda), bordes[1], y, { align: 'right' });
    if (l.detalle) {
      letra(7.5);
      color(SECUNDARIO);
      doc.text((doc.splitTextToSize(l.detalle, UTIL - 40) as string[])[0], M, y + 3.6);
    }
    y += alto - 2;
    raya(M, y, ANCHO - M, y);
    y += 4;
  }
  y += 2;

  // Resumen por moneda (bloque indivisible)
  const unico = d.tipo_cambio ? saldoUnico(d.saldo, d.tipo_cambio.valor) : null;
  const altoResumen = 30 + d.pagos.length * 4.4 + (unico ? 14 : 0);
  espacio(altoResumen + 4);
  const conPesos = !!(d.total.MXN || d.pagado.MXN || d.saldo.MXN);
  const colMxn = ANCHO - M - 4;
  const colUsd = conPesos ? ANCHO - M - 58 : colMxn;
  doc.setFillColor(TARJETA[0], TARJETA[1], TARJETA[2]);
  doc.setDrawColor(ARENA[0], ARENA[1], ARENA[2]);
  doc.setLineWidth(0.3);
  doc.rect(M, y, UTIL, altoResumen, 'FD');
  letra(7.5, true);
  color(ARENA_TEXTO);
  doc.text('RESUMEN ESTIMADO', M + 4, y + 6);
  doc.text('USD', colUsd, y + 6, { align: 'right' });
  if (conPesos) doc.text('MXN', colMxn, y + 6, { align: 'right' });
  let yr = y + 12.5;
  const sin = (s: string) => s.replace(/ (USD|MXN)$/, '');
  const fila = (k: string, a: number, b: number, fuerte = false) => {
    letra(fuerte ? 10.5 : 9.5, fuerte);
    color(fuerte ? BOSQUE : SECUNDARIO);
    doc.text(k, M + 4, yr);
    letra(fuerte ? 11 : 10, true);
    color(fuerte ? BOSQUE : TEXTO);
    doc.text(sin(dinero(a, 'USD')), colUsd, yr, { align: 'right' });
    if (conPesos) doc.text(sin(dinero(b, 'MXN')), colMxn, yr, { align: 'right' });
    yr += 6;
  };
  fila('Total estimado', d.total.USD, d.total.MXN);
  fila('Anticipos y pagos recibidos', -d.pagado.USD, -d.pagado.MXN);
  for (const p of d.pagos) {
    letra(7.5);
    color(SECUNDARIO);
    const fecha = `${p.fecha.slice(8, 10)}/${p.fecha.slice(5, 7)}/${p.fecha.slice(0, 4)}`;
    doc.text(`${fecha}  ${p.concepto}${p.conversion ? `  ·  ${p.conversion}` : p.moneda !== p.aplica_a ? `  (${dinero(p.importe, p.moneda)})` : ''}`, M + 8, yr - 1.5);
    doc.text(sin(dinero(p.aplicado, p.aplica_a)), p.aplica_a === 'USD' ? colUsd : colMxn, yr - 1.5, { align: 'right' });
    yr += 4.4;
  }
  raya(M + 4, yr - 3, ANCHO - M - 4, yr - 3, ARENA, 0.3);
  yr += 2;
  fila('Saldo estimado pendiente', d.saldo.USD, d.saldo.MXN, true);
  if (unico && d.tipo_cambio) {
    raya(M + 4, yr - 3, ANCHO - M - 4, yr - 3, ARENA, 0.3);
    yr += 2;
    letra(10.5, true);
    color(BOSQUE);
    doc.text('Saldo total estimado', M + 4, yr);
    doc.text(`${dinero(unico.USD, 'USD')}  o  ${dinero(unico.MXN, 'MXN')}`, colMxn, yr, { align: 'right' });
    letra(7.5);
    color(SECUNDARIO);
    doc.text(`Tipo de cambio ${d.tipo_cambio.valor.toFixed(4)} pesos por dólar (${d.tipo_cambio.fuente}); el definitivo es el de la Ficha de Salida.`, M + 4, yr + 4.5);
  }
  y += altoResumen + 5;
  parrafo(`Anticipo sugerido: ${dinero(d.anticipo_sugerido.importe, d.anticipo_sugerido.moneda)}${d.anticipo_sugerido.detalle ? ` (${d.anticipo_sugerido.detalle})` : ''}. Los pagos en pesos se convierten a dólares con el FIX del día de cada pago.`, 8, false, SECUNDARIO);
  y += 1.5;
  for (const a of d.aclaraciones) {
    parrafo(`«${a}»`, 8, false, SECUNDARIO);
    y += 1.5;
  }
  parrafo(`Pagos registrados al ${fechaHoraMx(d.emitido_at)}.`, 7.5, false, SECUNDARIO);
  y += 4;

  // Datos para el pago
  if (d.datos_pago) {
    const montos = montosADepositar(d);
    espacio(48 + montos.length * 5);
    seccion('Datos para el pago');
    const filaPago = (k: string, v: string, fuerte = false) => {
      letra(8.8);
      color(SECUNDARIO);
      doc.text(k, M, y);
      letra(fuerte ? 10.5 : 9.5, true);
      color(fuerte ? BOSQUE : TEXTO);
      doc.text(v, M + 38, y);
      y += fuerte ? 6 : 5.2;
    };
    filaPago('Banco', d.datos_pago.banco);
    filaPago('Titular', d.datos_pago.titular);
    filaPago('CLABE', clabeLegible(d.datos_pago.clabe), true);
    if (d.datos_pago.cuenta) filaPago('Cuenta', d.datos_pago.cuenta);
    filaPago('Referencia', `${d.folio} · ${d.cazador}`);
    if (montos.length) {
      y += 1;
      for (const m of montos) filaPago(m.concepto, `${dinero(m.usd, 'USD')}${m.mxn != null ? `   o   ${dinero(m.mxn, 'MXN')}` : ''}`);
      if (d.tipo_cambio)
        parrafo(`Pesos al tipo de cambio ${d.tipo_cambio.valor.toFixed(4)} (${d.tipo_cambio.fuente}). Si pagas en pesos, se abona al saldo en dólares con el FIX del día en que se recibe el depósito.`, 7.5, false, SECUNDARIO);
    }
    if (d.datos_pago.notas) {
      y += 1;
      parrafo(d.datos_pago.notas, 9, true, TEXTO);
    }
    y += 4;
  }

  // Términos
  seccion('Términos y condiciones');
  documento(terminos, 8.8);
  if (privacidad) {
    y += 2;
    seccion('Aviso de privacidad');
    documento(privacidad, 8);
  }

  // Firma (bloque indivisible)
  y += 4;
  espacio(78);
  seccion('Aceptación y firma electrónica');
  parrafo(`${firma ? '[X]' : '[  ]'}  ${TEXTO_ACEPTO}`, 8.8);
  y += 1;
  parrafo(`${firma ? '[X]' : '[  ]'}  ${TEXTO_CONSENTIMIENTO}`, 8.8);
  y += 4;
  const caja = { x: M, y, w: 80, h: 32 };
  doc.setDrawColor(LINEA[0], LINEA[1], LINEA[2]);
  doc.setLineWidth(0.3);
  doc.rect(caja.x, caja.y, caja.w, caja.h);
  if (firma) {
    const f = firma.trazos;
    const k = Math.min((caja.w - 4) / f.ancho, (caja.h - 4) / f.alto);
    const ox = caja.x + (caja.w - f.ancho * k) / 2;
    const oy = caja.y + (caja.h - f.alto * k) / 2;
    doc.setDrawColor(TEXTO[0], TEXTO[1], TEXTO[2]);
    doc.setLineWidth(0.45);
    doc.setLineCap('round');
    doc.setLineJoin('round');
    for (const t of f.trazos) {
      if (t.length === 1) doc.line(ox + t[0][0] * k, oy + t[0][1] * k, ox + t[0][0] * k + 0.1, oy + t[0][1] * k);
      for (let i = 1; i < t.length; i++) doc.line(ox + t[i - 1][0] * k, oy + t[i - 1][1] * k, ox + t[i][0] * k, oy + t[i][1] * k);
    }
  } else {
    letra(9);
    color(ALERTA);
    doc.text('Pendiente de firma', caja.x + caja.w / 2, caja.y + caja.h / 2 + 1, { align: 'center' });
  }
  const xd = caja.x + caja.w + 6;
  const dato = (k: string, v: string, yy: number) => {
    letra(7.5);
    color(SECUNDARIO);
    doc.text(k, xd, yy);
    letra(9, true);
    color(TEXTO);
    doc.text(doc.splitTextToSize(v, ANCHO - M - xd) as string[], xd, yy + 4);
  };
  dato('Nombre del firmante', firma?.nombre ?? d.cazador, caja.y + 3);
  dato('Fecha y hora de firma', firma ? fechaHoraMx(firma.firmado_at) : 'Pendiente', caja.y + 13);
  dato('Identificador del documento', firma?.documento_id ?? 'Pendiente', caja.y + 23);
  y = caja.y + caja.h + 5;
  letra(7.5);
  color(SECUNDARIO);
  if (firma) {
    parrafo(
      'Firma electrónica simple registrada en el portal de Rancho Las Lomas. El servidor conserva este documento sin cambios junto con su huella SHA-256, la fecha y hora del servidor, la dirección IP y el navegador del firmante.',
      7.5,
      false,
      SECUNDARIO,
    );
  }
  pie();
  return new Uint8Array(doc.output('arraybuffer'));
}
