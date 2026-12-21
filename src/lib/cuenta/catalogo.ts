/**
 * Catálogo único de precios: cuotas y venado (tabla tarifas), especies y
 * servicios adicionales. Reservaciones y fichas guardan una copia al
 * confirmarse / crearse; cambiar el catálogo no altera las ya guardadas.
 */
import { supabase } from '../supabase';
import { TARIFAS_INICIALES, type EspecieTarifa, type Moneda, type Tarifas } from './motor';

export interface EspecieCatalogo extends EspecieTarifa {
  activa: boolean;
  orden: number;
}
export interface ServicioCatalogo {
  id: string;
  nombre: string;
  precio: number;
  moneda: Moneda;
  activo: boolean;
  orden: number;
}

/** Tarifas vigentes con el catálogo de especies (lo que se copia a una ficha o reservación). */
export async function tarifasVigentes(): Promise<Tarifas> {
  const { data, error } = await supabase.rpc('tarifas_vigentes');
  if (error) throw error;
  const v = (data ?? {}) as Tarifas;
  return {
    ...TARIFAS_INICIALES,
    ...v,
    especies: (v.especies ?? []).map((e) => ({ ...e, precio: Number(e.precio) })),
  };
}

export async function cargarEspecies(): Promise<EspecieCatalogo[]> {
  const { data, error } = await supabase.from('especies').select('clave, nombre, ingles, tipo, categoria, precio, activa, orden').order('orden').order('nombre');
  if (error) throw error;
  return ((data as EspecieCatalogo[]) ?? []).map((e) => ({ ...e, precio: Number(e.precio) }));
}

export async function cargarServicios(): Promise<ServicioCatalogo[]> {
  const { data, error } = await supabase.from('servicios').select('id, nombre, precio, moneda, activo, orden').order('orden').order('nombre');
  if (error) throw error;
  return ((data as ServicioCatalogo[]) ?? []).map((s) => ({ ...s, precio: Number(s.precio) }));
}

/** "Borrego Rojo Iraní" → "borrego_rojo_irani" */
export function claveEspecie(nombre: string): string {
  return nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 'e_$1')
    .slice(0, 40);
}
