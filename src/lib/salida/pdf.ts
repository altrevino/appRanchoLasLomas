/**
 * Ficha de salida en PDF (carta, una sola hoja, bilingüe) para el cliente.
 * Se genera en el teléfono con jsPDF; logotipo y fuente salen de /pdf/.
 */
import { jsPDF } from 'jspdf';
import { aPagoCuenta, nombreConcepto, type Pago } from '../cuenta/pagos';
import { cuentaDeFicha, dinero, folioSalida, saldoUnico, textoConversion, type Animal, type Cargo, type Linea, type Moneda, type Servicio, type Tarifas } from './calculo';

export interface DatosPdfSalida {
  folio: number;
  folioReservacion?: string | null;
  cazador: string;
  fecha: string;
  tipo_cambio: number;
  tc_fuente: string | null;
  cazadores: number;
  dias_cazador: number;
  invitados: number;
  dias_invitado: number;
  ninos: number;
  dias_nino: number;
  animales: (Animal & { folioMedicion?: string | null })[];
  servicios: Servicio[];
  otros: Cargo[];
  descuentos: Cargo[];
  anticipo: number;
  anticipo_moneda: Moneda;
  pagos: Pago[];
  notas: string | null;
  tarifas: Tarifas;
}

type Color = [number, number, number];
const BOSQUE: Color = [43, 59, 48];
const ARENA: Color = [171, 142, 100];
const ARENA_TEXTO: Color = [125, 100, 64];
const TEXTO: Color = [30, 38, 32];
const SECUNDARIO: Color = [90, 97, 87];
const LINEA: Color = [221, 212, 195];
const TARJETA: Color = [246, 242, 234];
const HUESO: Color = [237, 230, 216];

const ANCHO = 215.9;
const ALTO = 279.4;
const M = 16;
const UTIL = ANCHO - 2 * M;

async function aDataUri(blob: Blob): Promise<string> {
  return new Promise((ok, mal) => {
    const r = new FileReader();
    r.onload = () => ok(r.result as string);
    r.onerror = () => mal(r.error);
    r.readAsDataURL(blob);
  });
}
async function recurso(ruta: string): Promise<Blob | null> {
  try {
    const r = await fetch(ruta);
    return r.ok ? await r.blob() : null;
  } catch {
    return null;
  }
}

const fechaLarga = (iso: string) => {
  const d = new Date(iso + 'T12:00:00');
  return `${d.toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })}  /  ${d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`;
};
const sinMoneda = (s: string) => s.replace(/ (USD|MXN)$/, '');
const corta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export async function generarPdfSalida(d: DatosPdfSalida): Promise<Blob> {
  const doc = new jsPDF({ unit: 'mm', format: 'letter' });
  const t = d.tarifas;
  const pagos = d.pagos.filter((p) => !p.anulado_at);
  const c = cuentaDeFicha(d, t, pagos.map(aPagoCuenta));

  let titulo = 'helvetica';
  const fuente = await recurso('/pdf/cinzel.ttf');
  if (fuente) {
    doc.addFileToVFS('Cinzel.ttf', (await aDataUri(fuente)).split(',')[1]);
    doc.addFont('Cinzel.ttf', 'Cinzel', 'normal');
    titulo = 'Cinzel';
  }
  const color = (x: Color) => doc.setTextColor(x[0], x[1], x[2]);
  const letra = (tam: number, negrita = false) => {
    doc.setFont('helvetica', negrita ? 'bold' : 'normal');
    doc.setFontSize(tam);
  };
  const linea = (x1: number, y1: number, x2: number, y2: number, col: Color = LINEA, g = 0.2) => {
    doc.setDrawColor(col[0], col[1], col[2]);
    doc.setLineWidth(g);
    doc.line(x1, y1, x2, y2);
  };

  // Encabezado
  let y = 12;
  const logo = await recurso('/pdf/logo.png');
  if (logo) {
    const uri = await aDataUri(logo);
    const p = doc.getImageProperties(uri);
    const w = 36;
    const h = (w * p.height) / p.width;
    doc.addImage(uri, 'PNG', (ANCHO - w) / 2, y, w, h, 'logo', 'FAST');
    y += h + 7;
  } else y += 10;
  doc.setFont(titulo, titulo === 'Cinzel' ? 'normal' : 'bold');
  doc.setFontSize(17);
  color(BOSQUE);
  doc.text('FICHA DE SALIDA', ANCHO / 2, y, { align: 'center' });
  y += 5.5;
  letra(9.5);
  color(ARENA_TEXTO);
  doc.text('Check-out Statement', ANCHO / 2, y, { align: 'center' });
  letra(9, true);
  color(SECUNDARIO);
  doc.text(folioSalida(d.folio), ANCHO - M, 14, { align: 'right' });
  y += 4;
  linea(M, y, ANCHO - M, y, ARENA, 0.4);
  y += 7;

  // Datos
  const datos: [string, string][] = [
    ['Cazador / Hunter', d.folioReservacion ? `${d.cazador}   ·   Reservación ${d.folioReservacion}` : d.cazador],
    ['Fecha / Date', fechaLarga(d.fecha)],
    ['Tipo de cambio / Exchange rate', `$${d.tipo_cambio.toFixed(4)} MXN por USD${d.tc_fuente ? `  (${d.tc_fuente})` : ''}`],
  ];
  for (const [k, v] of datos) {
    letra(8.5);
    color(SECUNDARIO);
    doc.text(k, M, y);
    letra(10, true);
    color(TEXTO);
    doc.text(v, M + 52, y);
    linea(M, y + 2, ANCHO - M, y + 2);
    y += 6.5;
  }
  y += 4;

  // Renglones de la cuenta (motor único)
  type Renglon = { concepto: string; detalle?: string; cantidad: string; precio: string; importe: string };
  const dineroL = (n: number, m: Moneda) => dinero(n, m);
  // Folio de medición del venado i (solo cobrables, en el mismo orden que las líneas)
  const folios = d.animales.filter((a) => (a.estado ?? 'cazado') !== 'no_cazado').map((a) => a.folioMedicion ?? null);
  let iAnimal = 0;
  const renglones: Renglon[] = c.lineas.map((l: Linea) => {
    let detalle = l.detalle;
    if (l.grupo === 'trofeo' || l.grupo === 'exotica' || l.grupo === 'nativa') {
      const f = folios[iAnimal++];
      if (f) detalle = [detalle, f].filter(Boolean).join('  ·  ');
    }
    if (l.grupo === 'estancia') detalle = detalle?.replace(/noches?$/, (x) => `${x} / ${x === 'noche' ? 'night' : 'nights'}`);
    if (l.grupo === 'servicio') detalle = 'Servicio adicional / Additional service';
    return {
      concepto: l.grupo === 'servicio' ? l.concepto : `${l.concepto} / ${l.ingles}`,
      detalle,
      cantidad: l.grupo === 'estancia' ? `${l.cantidad % 1 ? l.cantidad.toFixed(1) : l.cantidad}` : String(l.cantidad),
      precio: dineroL(l.unitario, l.moneda),
      importe: dineroL(l.importe, l.moneda),
    };
  });
  // Pagos recibidos (uno por renglón en el resumen)
  const anteriores = d.anticipo > 0 ? 1 : 0;
  const listaPagos: { k: string; v: string }[] = [
    ...(anteriores ? [{ k: 'Anticipo / Deposit', v: dinero(d.anticipo, d.anticipo_moneda) }] : []),
    ...pagos.map((p) => ({
      k: `${corta(p.fecha)}  ${nombreConcepto(p.concepto)}${p.moneda !== p.aplica_a ? `  ·  ${textoConversion(p)}` : ''}`,
      v: '',
    })),
  ];

  // Ajuste para que todo quepa en una hoja
  const notas = d.notas ? (doc.splitTextToSize(d.notas, UTIL) as string[]) : [];
  const conPesos = !!(c.total.MXN || c.pagado.MXN || c.saldo.MXN);
  const unico = c.saldo.MXN ? saldoUnico(c.saldo, d.tipo_cambio) : null;
  const altoResumen = 36 + (listaPagos.length ? 5 + listaPagos.length * 4.2 : 0) + (unico ? 13 : 0) + (c.favor > 0 ? 6.5 : 0);
  const base = (h: number) => h + 0.6 + renglones.reduce((a, r) => a + h + (r.detalle ? 3.6 : 0), 0);
  let fila = 7;
  const disponible = ALTO - 18 - y - 6 - altoResumen - 12 - (c.favor > 0 ? 9 : 0);
  while (fila > 5 && base(fila) + (notas.length ? 10 + notas.length * 4.2 : 0) > disponible) fila -= 0.25;
  let notasVis = notas;
  while (notasVis.length && base(fila) + 10 + notasVis.length * 4.2 > disponible) notasVis = notasVis.slice(0, -1);
  if (notasVis.length && notasVis.length < notas.length) notasVis[notasVis.length - 1] += ' …';

  const bordes = [M + 108, M + 148, ANCHO - M];
  doc.setFillColor(BOSQUE[0], BOSQUE[1], BOSQUE[2]);
  doc.rect(M, y, UTIL, fila + 0.6, 'F');
  letra(7.5, true);
  color(HUESO);
  const enc = ['CONCEPTO / DESCRIPTION', 'CANTIDAD / QTY', 'PRECIO / PRICE', 'IMPORTE / AMOUNT'];
  enc.forEach((tx, i) => doc.text(tx, i === 0 ? M + 2 : bordes[i - 1] - 2, y + fila * 0.68, { align: i === 0 ? 'left' : 'right' }));
  y += fila + 0.6;
  for (const r of renglones) {
    const alto = fila + (r.detalle ? 3.6 : 0);
    letra(9.5, true);
    color(TEXTO);
    const cabe = doc.splitTextToSize(r.concepto, bordes[0] - M - 14) as string[];
    doc.text(cabe.length > 1 ? `${cabe[0]}…` : cabe[0], M + 2, y + fila * 0.68);
    letra(9);
    doc.text(r.cantidad, bordes[0] - 2, y + fila * 0.68, { align: 'right' });
    doc.text(r.precio, bordes[1] - 2, y + fila * 0.68, { align: 'right' });
    letra(9.5, true);
    doc.text(r.importe, bordes[2] - 2, y + fila * 0.68, { align: 'right' });
    if (r.detalle) {
      letra(7.5);
      color(SECUNDARIO);
      doc.text(r.detalle, M + 2, y + fila * 0.68 + 3.6);
    }
    y += alto;
    linea(M, y, ANCHO - M, y);
  }
  y += 6;

  // Resumen: total, anticipo y saldo en las dos monedas (ancho completo)
  const colUsd = conPesos ? ANCHO - M - 58 : ANCHO - M - 4;
  const colMxn = ANCHO - M - 4;
  doc.setFillColor(TARJETA[0], TARJETA[1], TARJETA[2]);
  doc.setDrawColor(ARENA[0], ARENA[1], ARENA[2]);
  doc.setLineWidth(0.3);
  doc.rect(M, y, UTIL, altoResumen, 'FD');
  letra(7.5, true);
  color(ARENA_TEXTO);
  doc.text('RESUMEN / SUMMARY', M + 4, y + 6);
  doc.text('USD', colUsd, y + 6, { align: 'right' });
  if (conPesos) doc.text('MXN', colMxn, y + 6, { align: 'right' });
  let yr = y + 13;
  const filaR = (k: string, a: string, b: string) => {
    letra(9.5);
    color(SECUNDARIO);
    doc.text(k, M + 4, yr);
    letra(10.5, true);
    color(TEXTO);
    doc.text(a, colUsd, yr, { align: 'right' });
    if (conPesos) doc.text(b, colMxn, yr, { align: 'right' });
    yr += 6.5;
  };
  filaR('Total', sinMoneda(dinero(c.total.USD, 'USD')), sinMoneda(dinero(c.total.MXN, 'MXN')));
  filaR('Pagos recibidos / Payments received', `- ${sinMoneda(dinero(c.pagado.USD, 'USD'))}`, `- ${sinMoneda(dinero(c.pagado.MXN, 'MXN'))}`);
  if (listaPagos.length) {
    yr -= 2.5;
    listaPagos.forEach((p, i) => {
      const aplicado = c.aplicados[i];
      const moneda = i < anteriores ? 'USD' : pagos[i - anteriores].aplica_a;
      letra(7.5);
      color(SECUNDARIO);
      doc.text(i < anteriores ? `${p.k}  (${p.v})` : p.k, M + 8, yr);
      doc.text(sinMoneda(dinero(aplicado, moneda)), moneda === 'USD' ? colUsd : colMxn, yr, { align: 'right' });
      yr += 4.2;
    });
    yr += 2.8;
  }
  if (c.favor > 0) filaR('Anticipo a saldo a favor / Deposit held as credit', `+ ${sinMoneda(dinero(c.favor, 'USD'))}`, '');
  linea(M + 4, yr - 3.2, ANCHO - M - 4, yr - 3.2, ARENA, 0.3);
  yr += 4.5;
  letra(11, true);
  color(BOSQUE);
  doc.text('SALDO PENDIENTE / BALANCE DUE', M + 4, yr);
  doc.setFont(titulo, titulo === 'Cinzel' ? 'normal' : 'bold');
  doc.setFontSize(16);
  doc.text(sinMoneda(dinero(c.saldo.USD, 'USD')), colUsd, yr + 0.5, { align: 'right' });
  if (conPesos) doc.text(sinMoneda(dinero(c.saldo.MXN, 'MXN')), colMxn, yr + 0.5, { align: 'right' });
  if (unico) {
    yr += 5;
    linea(M + 4, yr, ANCHO - M - 4, yr, ARENA, 0.3);
    yr += 5.5;
    letra(10.5, true);
    color(BOSQUE);
    doc.text('SALDO TOTAL / TOTAL BALANCE', M + 4, yr);
    doc.text(`${dinero(unico.USD, 'USD')}  o / or  ${dinero(unico.MXN, 'MXN')}`, colMxn, yr, { align: 'right' });
    letra(7.5);
    color(SECUNDARIO);
    doc.text(`TC ${d.tipo_cambio.toFixed(4)} MXN por USD / per USD`, M + 4, yr + 4);
  }
  y += altoResumen + 4;
  letra(7.5);
  color(SECUNDARIO);
  if (c.favor > 0) {
    const nota = doc.splitTextToSize(
      `Saldo a favor de ${dinero(c.favor, 'USD')}: anticipo de ejemplares no aprovechados. Vigente 12 meses para una nueva reservación; no se reembolsa en efectivo ni se aplica a estancia o servicios.  ·  ${dinero(c.favor, 'USD')} credit from deposits of animals not harvested, valid 12 months toward a new booking; non-refundable.`,
      UTIL,
    ) as string[];
    doc.text(nota, M, y);
    y += nota.length * 3.4 + 1.5;
  }
  doc.text(
    doc.splitTextToSize(
      'Los pagos en pesos se convierten a dólares con el tipo de cambio (FIX) del día de cada pago.  ·  Payments in MXN are converted to USD at the exchange rate (FIX) of each payment date.',
      UTIL,
    ) as string[],
    M,
    y,
  );
  y += 8;

  if (notasVis.length) {
    letra(8, true);
    color(ARENA_TEXTO);
    doc.text('NOTAS / NOTES', M, y + 3);
    letra(9);
    color(TEXTO);
    doc.text(notasVis, M, y + 8);
  }

  linea(M, ALTO - 13, ANCHO - M, ALTO - 13, ARENA, 0.3);
  letra(7.5);
  color(SECUNDARIO);
  doc.text('Gracias por cazar con nosotros  ·  Thank you for hunting with us', ANCHO / 2, ALTO - 9, { align: 'center' });
  doc.text(`Rancho Las Lomas  ·  ${folioSalida(d.folio)}`, ANCHO / 2, ALTO - 5.5, { align: 'center' });

  return doc.output('blob');
}
