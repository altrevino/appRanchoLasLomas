// Tipo de cambio peso/dólar para la ficha de salida (solo administradores).
// 1) FIX de Banxico del día (serie SF43718) si hay clave en el secreto BANXICO_TOKEN.
// 2) Si no, el publicado en el DOF (el FIX del día hábil anterior).
// Recibe { fecha: "YYYY-MM-DD" } (opcional, hoy por omisión).
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const dd = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
const restarDias = (iso: string, n: number) => {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

async function banxico(fecha: string, token: string) {
  const desde = restarDias(fecha, 7);
  const r = await fetch(`https://www.banxico.org.mx/SieAPIRest/service/v1/series/SF43718/datos/${desde}/${fecha}`, {
    headers: { 'Bmx-Token': token, Accept: 'application/json' },
  });
  if (!r.ok) return null;
  const datos = (await r.json())?.bmx?.series?.[0]?.datos as { fecha: string; dato: string }[] | undefined;
  const ultimo = datos?.filter((x) => Number.isFinite(Number(x.dato))).pop();
  if (!ultimo) return null;
  const [d, m, a] = ultimo.fecha.split('/');
  return { valor: Number(ultimo.dato), fecha: `${a}-${m}-${d}`, fuente: 'FIX Banxico' };
}

async function dof(fecha: string) {
  for (let i = 0; i < 7; i++) {
    const f = restarDias(fecha, i);
    const r = await fetch(`https://sidof.segob.gob.mx/dof/sidof/indicadores/${dd(f)}`);
    if (!r.ok) continue;
    const lista = ((await r.json())?.ListaIndicadores ?? []) as { codTipoIndicador: number; valor: string }[];
    const dolar = lista.find((x) => x.codTipoIndicador === 158);
    if (dolar && Number.isFinite(Number(dolar.valor))) return { valor: Number(dolar.valor), fecha: f, fuente: 'DOF' };
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const usuario = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false },
  });
  const { data: esAdmin } = await usuario.rpc('es_admin');
  if (esAdmin !== true) return json({ error: 'Solo el administrador' }, 403);

  const p = await req.json().catch(() => ({}));
  const hoy = new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 10); // hora del centro de México
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(p?.fecha ?? '') && p.fecha <= hoy ? p.fecha : hoy;
  try {
    const token = Deno.env.get('BANXICO_TOKEN');
    const r = (token ? await banxico(fecha, token).catch(() => null) : null) ?? (await dof(fecha));
    if (!r) return json({ error: 'No se encontró el tipo de cambio. Captúralo a mano.' }, 404);
    return json(r);
  } catch {
    return json({ error: 'No se pudo consultar el tipo de cambio. Captúralo a mano.' }, 502);
  }
});
