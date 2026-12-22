import { supabase } from '../supabase';

/** Finaliza la ficha en el servidor (recalcula la cuenta y guarda el saldo a favor). */
export async function cerrarFicha(fichaId: string, excepcion: string): Promise<{ favor: number }> {
  const { data, error } = await supabase.functions.invoke('cerrar-ficha', { body: { ficha_id: fichaId, excepcion } });
  if (error) {
    const r = (error as { context?: Response }).context;
    let mensaje = 'No se pudo cerrar la ficha. Revisa tu conexión.';
    try {
      if (r && typeof r.json === 'function') mensaje = ((await r.json()) as { error?: string }).error ?? mensaje;
    } catch {
      /* sin cuerpo */
    }
    throw new Error(mensaje);
  }
  return data as { favor: number };
}
