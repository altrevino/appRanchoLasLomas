/**
 * Ficha de salida en PDF (carta, una sola hoja, bilingüe) para el cliente.
 * Se genera en el teléfono con jsPDF; logotipo y fuente salen de /pdf/.
 */
import { jsPDF } from 'jspdf';
import { formato } from '../mediciones/calculo';
import { calcularCuenta, dinero, folioSalida, nombreEspecie, precioVenado, type Animal, type Cargo, type Moneda, type Tarifas } from './calculo';

export interface DatosPdfSalida {
  folio: number;
  cazador: string;
  fecha: string;
  tipo_cambio: number;
  tc_fuente: string | null;
  dias_cazador: number;
  invitados: number;
  dias_invitado: number;
  animales: (Animal & { folioMedicion?: string | null })[];
  otros: Cargo[];
  anticipo: number;
  anticipo_moneda: Moneda;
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
const usd = (n: number) => dinero(n, 'USD');
const mxn = (n: number) => dinero(n, 'MXN');
const dias = (n: number) => `${n % 1 ? n.toFixed(1) : n} ${n === 1 ? 'día / day' : 'días / days'}`;

export async function generarPdfSalida(d: DatosPdfSalida): Promise<Blob> {
  const doc = new jsPDF({ unit: 'mm', format: 'letter' });
  const t = d.tarifas;
  const c = calcularCuenta(d, t);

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
    ['Cazador / Hunter', d.cazador],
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

  // Renglones de la cuenta
  type Renglon = { concepto: string; detalle?: string; cantidad: string; precio: string; importe: string };
  const renglones: Renglon[] = [];
  if (d.dias_cazador > 0)
    renglones.push({ concepto: 'Cuota diaria cazador / Hunter daily fee', cantidad: dias(d.dias_cazador), precio: usd(t.cuota_cazador), importe: usd(c.cuotaCazador) });
  if (d.invitados > 0 && d.dias_invitado > 0)
    renglones.push({
      concepto: 'Cuota diaria invitado / Guest daily fee',
      cantidad: `${d.invitados} × ${dias(d.dias_invitado)}`,
      precio: usd(t.cuota_invitado),
      importe: usd(c.cuotaInvitados),
    });
  d.animales.forEach((a, i) => {
    const e = nombreEspecie(a.especie);
    let detalle: string | undefined;
    if (a.especie === 'venado') {
      const v = precioVenado(a.puntuacion, t);
      detalle =
        a.puntuacion == null
          ? `Base hasta ${t.venado_base_hasta} B&C / Base up to ${t.venado_base_hasta} B&C`
          : `${formato(a.puntuacion)} B&C (${v.pulgadas}")${a.folioMedicion ? `  ·  ${a.folioMedicion}` : ''}  ·  base ${usd(t.venado_base)}${v.extra ? ` + ${v.extra}" × ${usd(t.venado_pulgada)}` : ''}`;
    }
    renglones.push({ concepto: `${e.nombre} / ${e.ingles}`, detalle, cantidad: '1', precio: usd(c.animales[i]), importe: usd(c.animales[i]) });
  });
  d.otros.forEach((o, i) => {
    renglones.push({
      concepto: o.concepto || 'Otro cargo / Other charge',
      detalle: o.moneda === 'MXN' ? `${mxn(o.monto)} al tipo de cambio / at exchange rate` : undefined,
      cantidad: '1',
      precio: o.moneda === 'MXN' ? mxn(o.monto) : usd(o.monto),
      importe: usd(c.otros[i]),
    });
  });

  // Ajuste para que todo quepa en una hoja
  const notas = d.notas ? (doc.splitTextToSize(d.notas, UTIL) as string[]) : [];
  const altoResumen = 36;
  const base = (h: number) => h + 0.6 + renglones.reduce((a, r) => a + h + (r.detalle ? 3.6 : 0), 0);
  let fila = 7;
  const disponible = ALTO - 18 - y - 6 - altoResumen - 12;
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
    doc.text(r.concepto, M + 2, y + fila * 0.68);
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
  const colUsd = ANCHO - M - 58;
  const colMxn = ANCHO - M - 4;
  doc.setFillColor(TARJETA[0], TARJETA[1], TARJETA[2]);
  doc.setDrawColor(ARENA[0], ARENA[1], ARENA[2]);
  doc.setLineWidth(0.3);
  doc.rect(M, y, UTIL, altoResumen, 'FD');
  letra(7.5, true);
  color(ARENA_TEXTO);
  doc.text('RESUMEN / SUMMARY', M + 4, y + 6);
  doc.text('USD', colUsd, y + 6, { align: 'right' });
  doc.text('MXN', colMxn, y + 6, { align: 'right' });
  let yr = y + 13;
  const sinMoneda = (s: string) => s.replace(/ (USD|MXN)$/, '');
  const filaR = (k: string, a: string, b: string) => {
    letra(9.5);
    color(SECUNDARIO);
    doc.text(k, M + 4, yr);
    letra(10.5, true);
    color(TEXTO);
    doc.text(a, colUsd, yr, { align: 'right' });
    doc.text(b, colMxn, yr, { align: 'right' });
    yr += 6.5;
  };
  filaR('Total', sinMoneda(usd(c.totalUsd)), sinMoneda(mxn(c.totalMxn)));
  filaR(`Anticipo / Deposit  (recibido en ${d.anticipo_moneda})`, `- ${sinMoneda(usd(c.anticipoUsd))}`, `- ${sinMoneda(mxn(c.anticipoMxn))}`);
  linea(M + 4, yr - 3.2, ANCHO - M - 4, yr - 3.2, ARENA, 0.3);
  yr += 4.5;
  letra(11, true);
  color(BOSQUE);
  doc.text('SALDO PENDIENTE / BALANCE DUE', M + 4, yr);
  doc.setFont(titulo, titulo === 'Cinzel' ? 'normal' : 'bold');
  doc.setFontSize(16);
  doc.text(sinMoneda(usd(c.saldoUsd)), colUsd, yr + 0.5, { align: 'right' });
  doc.text(sinMoneda(mxn(c.saldoMxn)), colMxn, yr + 0.5, { align: 'right' });
  y += altoResumen + 4;
  letra(7.5);
  color(SECUNDARIO);
  doc.text(
    `Los montos en pesos se calculan con el tipo de cambio indicado ($${d.tipo_cambio.toFixed(4)} MXN por USD).  ·  MXN amounts are calculated at the stated exchange rate.`,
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
