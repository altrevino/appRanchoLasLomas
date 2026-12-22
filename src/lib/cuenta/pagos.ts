/**
 * Pagos del expediente (tabla única `pagos`). Los registra solo el
 * administrador; no se editan: se anulan con motivo y se registra otro.
 * Un pago hecho desde una ficha ligada a reservación se guarda en la
 * reservación (lo resuelve la base de datos).
 */
import * as Crypto from 'expo-crypto';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';
import { supabase } from '../supabase';
import type { Moneda, PagoCuenta } from './motor';

export type ConceptoPago = 'anticipo' | 'parcial' | 'liquidacion';
export type MetodoPago = 'transferencia' | 'efectivo' | 'tarjeta' | 'otro';

export const CONCEPTOS_PAGO: { valor: ConceptoPago; nombre: string; ingles: string }[] = [
  { valor: 'anticipo', nombre: 'Anticipo', ingles: 'Deposit' },
  { valor: 'parcial', nombre: 'Pago parcial', ingles: 'Partial payment' },
  { valor: 'liquidacion', nombre: 'Liquidación', ingles: 'Final payment' },
];
export const METODOS_PAGO: { valor: MetodoPago; nombre: string }[] = [
  { valor: 'transferencia', nombre: 'Transferencia' },
  { valor: 'efectivo', nombre: 'Efectivo' },
  { valor: 'tarjeta', nombre: 'Tarjeta' },
  { valor: 'otro', nombre: 'Otro' },
];
export const nombreConcepto = (c: string) => CONCEPTOS_PAGO.find((x) => x.valor === c)?.nombre ?? c;
export const nombreMetodo = (m: string) => METODOS_PAGO.find((x) => x.valor === m)?.nombre ?? m;

export interface Pago {
  id: string;
  reservacion_id: string | null;
  ficha_id: string | null;
  fecha: string;
  concepto: ConceptoPago;
  importe: number;
  moneda: Moneda;
  aplica_a: Moneda;
  tipo_cambio: number | null;
  /** de dónde salió el tipo de cambio (FIX Banxico, DOF o Manual) */
  tc_fuente: string | null;
  /** fecha del tipo de cambio aplicado */
  tc_fecha: string | null;
  metodo: MetodoPago;
  comprobante_path: string | null;
  notas: string | null;
  anulado_at: string | null;
  anulado_motivo: string | null;
  creado_at: string;
}

const COLUMNAS = 'id, reservacion_id, ficha_id, fecha, concepto, importe, moneda, aplica_a, tipo_cambio, tc_fuente, tc_fecha, metodo, comprobante_path, notas, anulado_at, anulado_motivo, creado_at';

const normalizar = (p: Pago): Pago => ({ ...p, importe: Number(p.importe), tipo_cambio: p.tipo_cambio == null ? null : Number(p.tipo_cambio) });

export const aPagoCuenta = (p: Pago): PagoCuenta & { concepto: string } => ({
  importe: p.importe,
  moneda: p.moneda,
  aplica_a: p.aplica_a,
  tipo_cambio: p.tipo_cambio,
  anulado: !!p.anulado_at,
  concepto: p.concepto,
});

/** Pagos del expediente: de la reservación o, si la ficha no tiene reservación, de la ficha. */
export async function cargarPagos(dueno: { reservacionId?: string | null; fichaId?: string | null }): Promise<Pago[]> {
  let q = supabase.from('pagos').select(COLUMNAS);
  if (dueno.reservacionId) q = q.eq('reservacion_id', dueno.reservacionId);
  else if (dueno.fichaId) q = q.eq('ficha_id', dueno.fichaId);
  else return [];
  const { data, error } = await q.order('fecha').order('creado_at');
  if (error) throw error;
  return ((data as Pago[]) ?? []).map(normalizar);
}

export interface NuevoPago {
  /** uuid generado al abrir el formulario: un doble toque no duplica el pago */
  clave: string;
  reservacion_id?: string | null;
  ficha_id?: string | null;
  fecha: string;
  concepto: ConceptoPago;
  importe: number;
  moneda: Moneda;
  aplica_a: Moneda;
  tipo_cambio: number | null;
  tc_fuente: string | null;
  tc_fecha: string | null;
  metodo: MetodoPago;
  comprobante_path: string | null;
  notas: string | null;
}

export const nuevaClave = () => Crypto.randomUUID();

export async function registrarPago(p: NuevoPago): Promise<void> {
  const { error } = await supabase.from('pagos').insert({
    ...p,
    reservacion_id: p.reservacion_id ?? null,
    ficha_id: p.reservacion_id ? null : (p.ficha_id ?? null),
    tipo_cambio: p.moneda === p.aplica_a ? null : p.tipo_cambio,
  });
  // 23505 en la clave: el mismo formulario ya se guardó (doble toque).
  if (error && !(error.code === '23505' && error.message.includes('clave'))) throw error;
}

export async function anularPago(id: string, motivo: string): Promise<void> {
  const { error } = await supabase
    .from('pagos')
    .update({ anulado_at: new Date().toISOString(), anulado_motivo: motivo.trim().slice(0, 300) })
    .eq('id', id)
    .is('anulado_at', null);
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Comprobantes (opcional): imagen o PDF, máximo 10 MB, bucket privado.
// ---------------------------------------------------------------------------

export const TIPOS_COMPROBANTE: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};
export const MAX_COMPROBANTE = 10 * 1024 * 1024;

export interface ArchivoElegido {
  uri: string;
  nombre: string;
  tipo: string;
  tamano: number | null;
}

export function validarComprobante(a: ArchivoElegido): string | null {
  if (!TIPOS_COMPROBANTE[a.tipo]) return 'El comprobante debe ser JPG, PNG, WEBP o PDF.';
  if (a.tamano != null && a.tamano > MAX_COMPROBANTE) return 'El comprobante pesa más de 10 MB.';
  return null;
}

export async function subirComprobante(a: ArchivoElegido): Promise<string> {
  const error = validarComprobante(a);
  if (error) throw new Error(error);
  const bytes = Platform.OS === 'web' ? new Uint8Array(await (await fetch(a.uri)).arrayBuffer()) : await new File(a.uri).bytes();
  if (bytes.byteLength > MAX_COMPROBANTE) throw new Error('El comprobante pesa más de 10 MB.');
  const ruta = `comprobantes/${new Date().getFullYear()}/${Crypto.randomUUID()}.${TIPOS_COMPROBANTE[a.tipo]}`;
  const { error: e } = await supabase.storage.from('documentos').upload(ruta, bytes, { contentType: a.tipo, upsert: false });
  if (e) throw e;
  return ruta;
}

export async function urlDocumento(ruta: string): Promise<string> {
  const { data, error } = await supabase.storage.from('documentos').createSignedUrl(ruta, 600);
  if (error || !data) throw error ?? new Error('No se pudo abrir el documento.');
  return data.signedUrl;
}
