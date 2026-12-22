// Tipo de cambio peso/dólar: FIX de Banxico (si hay BANXICO_TOKEN) o DOF.
// Mismo criterio que la función tipo-cambio; aquí para otras funciones.
const dd = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
const restarDias = (iso: string, n: number) => {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

export async function banxico(fecha: string, token: string) {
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

export async function dof(fecha: string) {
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


let memo: { dia: string; tc: { valor: number; fecha: string; fuente: string } | null } | null = null;
/** Tipo de cambio de hoy (hora del centro de México); se guarda en memoria por día. */
export async function tipoCambioHoy() {
  const hoy = new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 10);
  if (memo?.dia === hoy && memo.tc) return memo.tc;
  const token = Deno.env.get('BANXICO_TOKEN');
  let tc = null;
  try {
    tc = (token ? await banxico(hoy, token).catch(() => null) : null) ?? (await dof(hoy));
  } catch {
    tc = null;
  }
  memo = { dia: hoy, tc };
  return tc;
}
