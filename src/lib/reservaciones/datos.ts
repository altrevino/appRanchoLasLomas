/**
 * Reservaciones: lectura y escritura (solo administrador; RLS en el servidor).
 */
import { urlBase } from '../enlaces';
import type { CargoCuenta, Moneda, Tarifas } from '../cuenta/motor';
import type { Pago } from '../cuenta/pagos';
import { normalizarFicha, type FichaSalida } from '../salida/tipos';
import { supabase } from '../supabase';
import type { EspecieReservada, EstatusReservacion, ServicioReservado } from './calculo';

export * from './calculo';

export interface Cazador {
  id: string;
  nombre: string;
  telefono: string;
  ciudad: string | null;
  notas: string | null;
}

export interface Reservacion {
  id: string;
  folio: string;
  cazador_id: string;
  cazador: Cazador;
  llegada: string;
  salida: string;
  cazadores: number;
  acompanantes: number;
  ninos: number;
  noches_facturables: number | null;
  exento_estancia?: boolean;
  especies: EspecieReservada[];
  servicios: ServicioReservado[];
  otros: CargoCuenta[];
  descuentos: CargoCuenta[];
  anticipo_acordado: number;
  anticipo_moneda: Moneda;
  tarifas: Tarifas | null;
  estatus: EstatusReservacion;
  confirmada_at: string | null;
  enviada_at?: string | null;
  finalizada_at: string | null;
  cierre_excepcion: string | null;
  enlace_token: string | null;
  enlace_creado_at: string | null;
  notas_internas: string | null;
  creado_at: string;
  ficha: FichaSalida | null;
}

export interface Firma {
  id: string;
  nombre: string;
  firmado_at: string;
  ip: string | null;
  user_agent: string | null;
  firma_path: string;
  pdf_path: string;
  sha256: string;
  invalidada_at: string | null;
  invalidada_motivo: string | null;
}

export const COLUMNAS_RESERVACION =
  '*, cazador:cazadores!reservaciones_cazador_id_fkey(id, nombre, telefono, ciudad, notas), fichas:fichas_salida!fichas_salida_reservacion_id_fkey(*)';

type Fila = Omit<Reservacion, 'ficha'> & { fichas: FichaSalida[] | FichaSalida | null };

export function normalizarReservacion(f: Fila): Reservacion {
  const { fichas, ...r } = f;
  const f0 = Array.isArray(fichas) ? (fichas[0] ?? null) : (fichas ?? null);
  const ficha = f0 ? normalizarFicha(f0) : null;
  return {
    ...r,
    ficha,
    noches_facturables: r.noches_facturables == null ? null : Number(r.noches_facturables),
    anticipo_acordado: Number(r.anticipo_acordado),
    especies: (r.especies ?? []).map((e) => ({ ...e, cantidad: Number(e.cantidad ?? 1), objetivo: e.objetivo == null ? null : Number(e.objetivo) })),
    servicios: (r.servicios ?? []).map((s) => ({ ...s, precio: Number(s.precio), cantidad: Number(s.cantidad) })),
    otros: (r.otros ?? []).map((o) => ({ ...o, monto: Number(o.monto) })),
    descuentos: (r.descuentos ?? []).map((o) => ({ ...o, monto: Number(o.monto) })),
  };
}

export async function cargarReservaciones(): Promise<Reservacion[]> {
  const { data, error } = await supabase.from('reservaciones').select(COLUMNAS_RESERVACION).order('llegada', { ascending: false });
  if (error) throw error;
  return ((data as unknown as Fila[]) ?? []).map(normalizarReservacion);
}

export async function cargarReservacion(id: string): Promise<Reservacion | null> {
  const { data, error } = await supabase.from('reservaciones').select(COLUMNAS_RESERVACION).eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? normalizarReservacion(data as unknown as Fila) : null;
}

export async function cargarFirmas(reservacionId: string): Promise<Firma[]> {
  const { data, error } = await supabase
    .from('firmas')
    .select('id, nombre, firmado_at, ip, user_agent, firma_path, pdf_path, sha256, invalidada_at, invalidada_motivo')
    .eq('reservacion_id', reservacionId)
    .order('firmado_at', { ascending: false });
  if (error) throw error;
  return (data as Firma[]) ?? [];
}

/** Reservaciones con firma vigente (para indicadores y la tabla). */
export async function reservacionesFirmadas(): Promise<Set<string>> {
  const { data, error } = await supabase.from('firmas').select('reservacion_id').is('invalidada_at', null);
  if (error) throw error;
  return new Set(((data as { reservacion_id: string }[]) ?? []).map((f) => f.reservacion_id));
}

export async function historialFechas(reservacionId: string): Promise<{ llegada: string; salida: string; cambiado_at: string }[]> {
  const { data, error } = await supabase
    .from('reservacion_fechas')
    .select('llegada, salida, cambiado_at')
    .eq('reservacion_id', reservacionId)
    .order('cambiado_at', { ascending: false });
  if (error) throw error;
  return (data as { llegada: string; salida: string; cambiado_at: string }[]) ?? [];
}

export async function buscarCazadores(q: string): Promise<Cazador[]> {
  const limpio = q.trim().replace(/[%,()]/g, ' ');
  let consulta = supabase.from('cazadores').select('id, nombre, telefono, ciudad, notas').order('nombre').limit(12);
  if (limpio) {
    const digitos = limpio.replace(/\D/g, '');
    consulta = consulta.or(digitos.length >= 3 ? `nombre.ilike.%${limpio}%,telefono.ilike.%${digitos}%` : `nombre.ilike.%${limpio}%`);
  }
  const { data, error } = await consulta;
  if (error) throw error;
  return (data as Cazador[]) ?? [];
}

/** Crea el cazador; si el teléfono ya existe, devuelve el existente (no duplica). */
export async function guardarCazador(c: Omit<Cazador, 'id'> & { id?: string }): Promise<{ cazador: Cazador; existente: boolean }> {
  const fila = { nombre: c.nombre.trim(), telefono: c.telefono.trim(), ciudad: c.ciudad?.trim() || null, notas: c.notas?.trim() || null };
  if (c.id) {
    const { data, error } = await supabase.from('cazadores').update({ ...fila, actualizado_at: new Date().toISOString() }).eq('id', c.id).select().single();
    if (error) throw traducirCazador(error);
    return { cazador: data as Cazador, existente: false };
  }
  const { data, error } = await supabase.from('cazadores').insert(fila).select().single();
  if (!error) return { cazador: data as Cazador, existente: false };
  if (error.code === '23505') {
    const digitos = fila.telefono.replace(/\D/g, '');
    const { data: todos } = await supabase.from('cazadores').select('id, nombre, telefono, ciudad, notas').ilike('telefono', `%${digitos.slice(-7)}%`);
    const igual = ((todos as Cazador[]) ?? []).find((x) => x.telefono.replace(/\D/g, '') === digitos);
    if (igual) return { cazador: igual, existente: true };
  }
  throw traducirCazador(error);
}

function traducirCazador(e: { code?: string; message: string }): Error {
  if (e.code === '23505') return new Error('Ya existe un cazador con ese teléfono.');
  if (e.code === '23514') return new Error('Revisa el teléfono (de 7 a 15 dígitos).');
  return new Error(e.message);
}

export const enlacePortal = (token: string) => `${urlBase()}/reservacion#${token}`;

export async function marcarEnviada(id: string): Promise<void> {
  const { error } = await supabase.rpc('marcar_enviada', { p_reservacion: id });
  if (error) throw error;
}

export async function confirmarReservacion(id: string): Promise<void> {
  const { error } = await supabase.rpc('confirmar_reservacion', { p_reservacion: id });
  if (error) throw error;
}

export async function cambiarEnlace(id: string, activo: boolean): Promise<string | null> {
  const { data, error } = await supabase.rpc('enlace_reservacion', { p_reservacion: id, p_activo: activo });
  if (error) throw error;
  return (data as string | null) ?? null;
}

export async function generarFicha(id: string, tipoCambio: number, fuente: string | null): Promise<string> {
  const { data, error } = await supabase.rpc('generar_ficha_salida', { p_reservacion: id, p_tipo_cambio: tipoCambio, p_tc_fuente: fuente });
  if (error) throw error;
  return data as string;
}

/** Pagos de todas las reservaciones (indicadores del tablero). */
export async function pagosPorReservacion(): Promise<Map<string, Pago[]>> {
  const { data, error } = await supabase
    .from('pagos')
    .select('id, reservacion_id, ficha_id, fecha, concepto, importe, moneda, aplica_a, tipo_cambio, metodo, comprobante_path, notas, anulado_at, anulado_motivo, creado_at')
    .not('reservacion_id', 'is', null);
  if (error) throw error;
  const m = new Map<string, Pago[]>();
  for (const p of (data as Pago[]) ?? []) {
    const lista = m.get(p.reservacion_id!) ?? [];
    lista.push({ ...p, importe: Number(p.importe), tipo_cambio: p.tipo_cambio == null ? null : Number(p.tipo_cambio) });
    m.set(p.reservacion_id!, lista);
  }
  return m;
}
