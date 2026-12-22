// Portal privado del cliente (sin cuenta). Se entra con el token del enlace,
// que viaja en el cuerpo de la petición (nunca en la URL) y no se registra.
//
// Acciones:
//   ver        { token }                       detalles, costos, términos y firma
//   firmar     { token, nombre, acepto, consiento, trazos }
//   documento  { token }                       PDF de confirmación (firmado o pendiente)
//   documento  { reservacion_id } + JWT admin  lo mismo desde el panel
//
// La firma: el servidor genera el PDF definitivo, calcula su SHA-256 sobre los
// bytes guardados y conserva el archivo sin cambios en el bucket privado.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { jsPDF } from 'npm:jspdf@4.2.1';
import type { Tarifas } from '../../../src/lib/cuenta/motor.ts';
import {
  armarConfirmacion,
  firmaSvg,
  generarPdfConfirmacion,
  TEXTO_ACEPTO,
  TEXTO_CONSENTIMIENTO,
  validarTrazos,
  type DatosPago,
  type PagoPortal,
  type RecursosPdf,
  type ReservacionPortal,
  type Trazos,
} from '../../../src/lib/reservaciones/confirmacion.ts';
import { tipoCambioHoy } from '../_shared/tipoCambio.ts';
import { portalFicha, type FichaPortal } from '../../../src/lib/reservaciones/portalFicha.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  });
const APP = 'https://app.rancholaslomas.com.mx';
const NO_VALIDO = 'Este enlace no es válido o fue revocado. Pide uno nuevo a Rancho Las Lomas.';

const servicio = () =>
  createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

// ---------------------------------------------------------------------------
// Recursos del PDF (logotipo y fuente), en memoria mientras viva la función
// ---------------------------------------------------------------------------
let recursos: RecursosPdf | null = null;
function aBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
async function traerRecursos(): Promise<RecursosPdf> {
  if (recursos) return recursos;
  const leer = async (ruta: string) => {
    try {
      const r = await fetch(APP + ruta);
      return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
    } catch {
      return null;
    }
  };
  const [fuente, logo] = await Promise.all([leer('/pdf/cinzel.ttf'), leer('/pdf/logo.png')]);
  recursos = { fuente: fuente ? aBase64(fuente) : null, logo: logo ? `data:image/png;base64,${aBase64(logo)}` : null };
  return recursos;
}

const DD = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
async function tcDelDia() {
  const tc = await tipoCambioHoy().catch(() => null);
  return tc ? { valor: tc.valor, fuente: `${tc.fuente} ${DD(tc.fecha)}` } : null;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------
// Datos
// ---------------------------------------------------------------------------
interface Fila {
  id: string;
  folio: string;
  llegada: string;
  salida: string;
  cazadores: number;
  acompanantes: number;
  ninos: number;
  noches_facturables: number | null;
  especies: ReservacionPortal['especies'];
  servicios: ReservacionPortal['servicios'];
  otros: ReservacionPortal['otros'];
  descuentos: ReservacionPortal['descuentos'];
  anticipo_acordado: number;
  anticipo_moneda: 'USD' | 'MXN';
  tarifas: Tarifas | null;
  estatus: ReservacionPortal['estatus'];
  cazador: { nombre: string } | null;
}
const COLUMNAS =
  'id, folio, llegada, salida, cazadores, acompanantes, ninos, noches_facturables, exento_estancia, especies, servicios, otros, descuentos, anticipo_acordado, anticipo_moneda, tarifas, estatus, cazador:cazadores!reservaciones_cazador_id_fkey(nombre)';

async function porToken(sb: SupabaseClient, token: unknown): Promise<Fila | null> {
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return null;
  const { data } = await sb.from('reservaciones').select(COLUMNAS).eq('enlace_token', token).maybeSingle();
  return (data as unknown as Fila) ?? null;
}

const num = (x: unknown) => (x == null ? null : Number(x));
function aPortal(f: Fila): ReservacionPortal {
  return {
    folio: f.folio,
    cazador: f.cazador?.nombre ?? '',
    estatus: f.estatus,
    llegada: f.llegada,
    salida: f.salida,
    cazadores: f.cazadores,
    acompanantes: f.acompanantes,
    ninos: f.ninos,
    noches_facturables: num(f.noches_facturables),
    especies: (f.especies ?? []).map((e) => ({ ...e, cantidad: Number(e.cantidad ?? 1), objetivo: num(e.objetivo) })),
    servicios: (f.servicios ?? []).map((s) => ({ ...s, precio: Number(s.precio), cantidad: Number(s.cantidad) })),
    otros: (f.otros ?? []).map((o) => ({ ...o, monto: Number(o.monto) })),
    descuentos: (f.descuentos ?? []).map((o) => ({ ...o, monto: Number(o.monto) })),
    anticipo_acordado: Number(f.anticipo_acordado),
    anticipo_moneda: f.anticipo_moneda,
  };
}

async function tarifasDe(sb: SupabaseClient, f: Fila): Promise<Tarifas> {
  if (f.tarifas) return f.tarifas;
  const { data } = await sb.rpc('tarifas_vigentes');
  return data as Tarifas;
}

async function pagosDe(sb: SupabaseClient, id: string): Promise<PagoPortal[]> {
  const { data } = await sb
    .from('pagos')
    .select('fecha, concepto, importe, moneda, aplica_a, tipo_cambio, tc_fuente, tc_fecha, anulado_at')
    .eq('reservacion_id', id)
    .order('fecha')
    .order('creado_at');
  return ((data as (PagoPortal & { anulado_at: string | null })[]) ?? []).map((p) => ({
    fecha: p.fecha,
    concepto: p.concepto,
    importe: Number(p.importe),
    moneda: p.moneda,
    aplica_a: p.aplica_a,
    tipo_cambio: num(p.tipo_cambio),
    tc_fuente: p.tc_fuente ?? null,
    tc_fecha: p.tc_fecha ?? null,
    anulado: !!p.anulado_at,
  }));
}

async function legal(sb: SupabaseClient, tipo: 'terminos' | 'privacidad'): Promise<string | null> {
  const { data } = await sb.from('documentos_legales').select('texto').eq('tipo', tipo).order('id', { ascending: false }).limit(1).maybeSingle();
  return (data as { texto: string } | null)?.texto ?? null;
}

interface FirmaFila {
  id: string;
  nombre: string;
  firmado_at: string;
  terminos_texto: string;
  privacidad_texto: string | null;
  pdf_path: string;
  sha256: string;
}
async function firmaVigente(sb: SupabaseClient, id: string): Promise<FirmaFila | null> {
  const { data } = await sb
    .from('firmas')
    .select('id, nombre, firmado_at, terminos_texto, privacidad_texto, pdf_path, sha256')
    .eq('reservacion_id', id)
    .is('invalidada_at', null)
    .maybeSingle();
  return (data as FirmaFila) ?? null;
}

async function datosPago(sb: SupabaseClient): Promise<DatosPago | null> {
  const { data } = await sb.from('datos_pago').select('banco, titular, clabe, cuenta, notas').eq('id', 1).maybeSingle();
  return (data as DatosPago) ?? null;
}

async function fichaPublicada(sb: SupabaseClient, id: string): Promise<FichaPortal | null> {
  const { data } = await sb.from('fichas_salida').select('*').eq('reservacion_id', id).in('estado', ['publicada', 'finalizada']).maybeSingle();
  if (!data) return null;
  const { data: pagos } = await sb
    .from('pagos')
    .select('fecha, concepto, importe, moneda, aplica_a, tipo_cambio, tc_fuente, tc_fecha, anulado_at')
    .eq('reservacion_id', id)
    .is('anulado_at', null)
    .order('fecha')
    .order('creado_at');
  return portalFicha(data, (pagos as never[]) ?? []);
}

/** Motivo por el que no se puede firmar (null = sí se puede). */
function motivoSinFirma(f: Fila, vigente: FirmaFila | null, privacidad: string | null): string | null {
  if (vigente) return 'Ya firmaste los términos y condiciones de esta reservación.';
  if (f.estatus === 'pendiente') return 'La reservación todavía no está confirmada.';
  if (f.estatus === 'finalizada') return 'La cacería ya finalizó.';
  if (!privacidad) return 'La firma electrónica estará disponible en cuanto Rancho Las Lomas publique su aviso de privacidad.';
  return null;
}

// ---------------------------------------------------------------------------
// Acciones
// ---------------------------------------------------------------------------
async function ver(sb: SupabaseClient, f: Fila) {
  const [tarifas, pagos, vigente, terminos, privacidad, ficha, tc, pago] = await Promise.all([
    tarifasDe(sb, f),
    pagosDe(sb, f.id),
    firmaVigente(sb, f.id),
    legal(sb, 'terminos'),
    legal(sb, 'privacidad'),
    fichaPublicada(sb, f.id),
    tcDelDia(),
    datosPago(sb),
  ]);
  return {
    datos: armarConfirmacion(aPortal(f), tarifas, pagos, new Date().toISOString(), tc, pago),
    terminos: vigente?.terminos_texto ?? terminos ?? '',
    privacidad: vigente ? vigente.privacidad_texto : privacidad,
    firma: vigente ? { nombre: vigente.nombre, firmado_at: vigente.firmado_at, documento_id: vigente.id } : null,
    motivo_sin_firma: motivoSinFirma(f, vigente, privacidad),
    textos: { acepto: TEXTO_ACEPTO, consiento: TEXTO_CONSENTIMIENTO },
    ficha,
    finalizada: f.estatus === 'finalizada',
  };
}

async function firmar(sb: SupabaseClient, f: Fila, cuerpo: Record<string, unknown>, req: Request) {
  const nombre = typeof cuerpo.nombre === 'string' ? cuerpo.nombre.trim().replace(/\s+/g, ' ') : '';
  if (nombre.length < 3 || nombre.length > 80) return json({ error: 'Escribe tu nombre completo.' }, 400);
  if (cuerpo.acepto !== true || cuerpo.consiento !== true) return json({ error: 'Marca las dos casillas para firmar.' }, 400);
  const errorFirma = validarTrazos(cuerpo.trazos);
  if (errorFirma) return json({ error: errorFirma }, 400);
  const trazos = cuerpo.trazos as Trazos;

  const [tarifas, pagos, vigente, terminos, privacidad] = await Promise.all([
    tarifasDe(sb, f),
    pagosDe(sb, f.id),
    firmaVigente(sb, f.id),
    legal(sb, 'terminos'),
    legal(sb, 'privacidad'),
  ]);
  const motivo = motivoSinFirma(f, vigente, privacidad);
  if (motivo) return json({ error: motivo }, 409);
  if (!terminos) return json({ error: 'No hay términos y condiciones publicados.' }, 409);

  const id = crypto.randomUUID();
  const firmado_at = new Date().toISOString();
  const datos = armarConfirmacion(aPortal(f), tarifas, pagos, firmado_at, await tcDelDia(), await datosPago(sb));
  const limpios: Trazos = { ancho: trazos.ancho, alto: trazos.alto, trazos: trazos.trazos.map((t) => t.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10])) };
  const pdf = generarPdfConfirmacion(jsPDF, await traerRecursos(), datos, terminos, privacidad, { nombre, firmado_at, documento_id: id, trazos: limpios });
  const huella = await sha256(pdf);
  const pdfPath = `confirmaciones/${f.id}/${id}.pdf`;
  const svgPath = `firmas/${f.id}/${id}.svg`;
  const almacen = sb.storage.from('documentos');
  const subePdf = await almacen.upload(pdfPath, pdf, { contentType: 'application/pdf', upsert: false });
  if (subePdf.error) return json({ error: 'No se pudo guardar el documento. Intenta de nuevo.' }, 500);
  const subeSvg = await almacen.upload(svgPath, new TextEncoder().encode(firmaSvg(limpios)), { contentType: 'image/svg+xml', upsert: false });
  if (subeSvg.error) return json({ error: 'No se pudo guardar la firma. Intenta de nuevo.' }, 500);

  const ip = (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ?? '').trim() || null;
  const { error } = await sb.from('firmas').insert({
    id,
    reservacion_id: f.id,
    nombre,
    firmado_at,
    ip,
    user_agent: (req.headers.get('user-agent') ?? '').slice(0, 500) || null,
    terminos_texto: terminos,
    privacidad_texto: privacidad,
    datos,
    trazos: limpios,
    firma_path: svgPath,
    pdf_path: pdfPath,
    sha256: huella,
  });
  if (error) {
    // Dos firmas al mismo tiempo: gana la primera; el archivo de la segunda queda huérfano.
    if (error.code === '23505') return json({ error: 'Ya firmaste los términos y condiciones de esta reservación.' }, 409);
    return json({ error: 'No se pudo registrar la firma. Intenta de nuevo.' }, 500);
  }
  return json({ ok: true, firma: { nombre, firmado_at, documento_id: id } });
}

async function documento(sb: SupabaseClient, f: Fila) {
  const vigente = await firmaVigente(sb, f.id);
  const nombre = `Rancho Las Lomas ${f.folio} confirmacion${vigente ? ' firmada' : ''}.pdf`;
  if (vigente) {
    const { data, error } = await sb.storage.from('documentos').download(vigente.pdf_path);
    if (error || !data) return json({ error: 'No se encontró el documento firmado.' }, 500);
    const bytes = new Uint8Array(await data.arrayBuffer());
    if ((await sha256(bytes)) !== vigente.sha256) return json({ error: 'El documento firmado no coincide con su huella. Avisa a Rancho Las Lomas.' }, 500);
    return json({ nombre, firmado: true, sha256: vigente.sha256, pdf: aBase64(bytes) });
  }
  const [tarifas, pagos, terminos, privacidad] = await Promise.all([tarifasDe(sb, f), pagosDe(sb, f.id), legal(sb, 'terminos'), legal(sb, 'privacidad')]);
  const datos = armarConfirmacion(aPortal(f), tarifas, pagos, new Date().toISOString(), await tcDelDia(), await datosPago(sb));
  const pdf = generarPdfConfirmacion(jsPDF, await traerRecursos(), datos, terminos ?? '', privacidad, null);
  return json({ nombre, firmado: false, pdf: aBase64(pdf) });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  let cuerpo: Record<string, unknown>;
  try {
    cuerpo = await req.json();
  } catch {
    return json({ error: 'Petición inválida' }, 400);
  }
  const sb = servicio();
  try {
    // Panel: documento por id con sesión de administrador
    if (cuerpo.accion === 'documento' && typeof cuerpo.reservacion_id === 'string') {
      const usuario = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
        global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
        auth: { persistSession: false },
      });
      const { data: esAdmin } = await usuario.rpc('es_admin');
      if (esAdmin !== true) return json({ error: 'Solo el administrador' }, 403);
      const { data } = await sb.from('reservaciones').select(COLUMNAS).eq('id', cuerpo.reservacion_id).maybeSingle();
      if (!data) return json({ error: 'No se encontró la reservación' }, 404);
      return await documento(sb, data as unknown as Fila);
    }
    const f = await porToken(sb, cuerpo.token);
    if (!f) return json({ error: NO_VALIDO }, 404);
    if (cuerpo.accion === 'ver') return json(await ver(sb, f));
    if (cuerpo.accion === 'firmar') return await firmar(sb, f, cuerpo, req);
    if (cuerpo.accion === 'documento') return await documento(sb, f);
    return json({ error: 'Acción desconocida' }, 400);
  } catch (e) {
    console.error('reservacion-portal', (e as Error).message);
    return json({ error: 'Ocurrió un error. Intenta de nuevo en unos minutos.' }, 500);
  }
});
