// Cierra (finaliza) una Ficha de Salida. Solo administradores.
//
//   POST { ficha_id, excepcion? }  con la sesión del administrador
//
// El servidor recalcula la cuenta con los datos guardados (no confía en el
// navegador), incluido el saldo a favor de los anticipos de ejemplares no
// aprovechados (términos 7 y 15), y llama a finalizar_ficha, que solo puede
// ejecutar service_role. Con saldo pendiente exige una justificación.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { portalFicha } from '../../../src/lib/reservaciones/portalFicha.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  let cuerpo: { ficha_id?: unknown; excepcion?: unknown };
  try {
    cuerpo = await req.json();
  } catch {
    return json({ error: 'Petición inválida' }, 400);
  }
  if (typeof cuerpo.ficha_id !== 'string') return json({ error: 'Falta la ficha' }, 400);
  const excepcion = typeof cuerpo.excepcion === 'string' ? cuerpo.excepcion.trim().slice(0, 500) : '';

  const usuario = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false },
  });
  const { data: esAdmin } = await usuario.rpc('es_admin');
  if (esAdmin !== true) return json({ error: 'Solo el administrador' }, 403);

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  try {
    const { data: f } = await sb.from('fichas_salida').select('*').eq('id', cuerpo.ficha_id).maybeSingle();
    if (!f) return json({ error: 'No se encontró la ficha' }, 404);
    if (f.estado === 'finalizada') return json({ error: 'La ficha ya está finalizada' }, 409);
    const q = sb.from('pagos').select('fecha, concepto, importe, moneda, aplica_a, tipo_cambio, tc_fuente, tc_fecha').is('anulado_at', null);
    const { data: pagos, error: ep } = await (f.reservacion_id ? q.eq('reservacion_id', f.reservacion_id) : q.eq('ficha_id', f.id));
    if (ep) throw ep;
    const { cuenta } = portalFicha(f, pagos ?? []);
    if ((cuenta.saldo.USD > 0 || cuenta.saldo.MXN > 0) && !excepcion)
      return json({ error: 'La ficha tiene saldo pendiente: escribe la justificación para cerrarla', saldo: cuenta.saldo }, 422);
    const { error } = await sb.rpc('finalizar_ficha', {
      p_ficha: f.id,
      p_total_usd: cuenta.total.USD,
      p_total_mxn: cuenta.total.MXN,
      p_saldo_usd: cuenta.saldo.USD,
      p_saldo_mxn: cuenta.saldo.MXN,
      p_saldo_favor_usd: cuenta.favor,
      p_excepcion: excepcion || null,
    });
    if (error) return json({ error: error.message }, 409);
    return json({ ok: true, total: cuenta.total, saldo: cuenta.saldo, favor: cuenta.favor });
  } catch (e) {
    console.error('cerrar-ficha', e);
    return json({ error: 'No se pudo cerrar la ficha' }, 500);
  }
});
