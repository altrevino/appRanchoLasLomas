import { supabase } from '../supabase';
import { folioSalida, type Animal, type Cargo, type Moneda, type Tarifas } from './calculo';

export { folioSalida };

export interface FichaSalida {
  id: string;
  folio: number;
  cazador: string;
  fecha: string;
  tipo_cambio: number;
  tc_fuente: string | null;
  dias_cazador: number;
  invitados: number;
  dias_invitado: number;
  animales: Animal[];
  otros: Cargo[];
  anticipo: number;
  anticipo_moneda: Moneda;
  notas: string | null;
  tarifas: Tarifas;
  total_usd: number | null;
  saldo_usd: number | null;
  creado_at: string;
}

export const nombreArchivoSalida = (folio: number, cazador: string) =>
  `Rancho Las Lomas ${folioSalida(folio)} ${cazador.replace(/[\\/:*?"<>|]/g, '')}.pdf`;

/** Los numeric de Postgres llegan como texto. */
export function normalizarFicha(f: FichaSalida): FichaSalida {
  return {
    ...f,
    tipo_cambio: Number(f.tipo_cambio),
    dias_cazador: Number(f.dias_cazador),
    dias_invitado: Number(f.dias_invitado),
    anticipo: Number(f.anticipo),
    total_usd: f.total_usd == null ? null : Number(f.total_usd),
    saldo_usd: f.saldo_usd == null ? null : Number(f.saldo_usd),
  };
}

export interface TipoCambio {
  valor: number;
  fecha: string;
  fuente: string;
}

const dd = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;

/** FIX de Banxico (o DOF) para la fecha; si la función del servidor falla, consulta el DOF directo. */
export async function traerTipoCambio(fecha: string): Promise<TipoCambio> {
  const { data, error } = await supabase.functions.invoke('tipo-cambio', { body: { fecha } });
  if (!error && data?.valor) return data as TipoCambio;
  for (let i = 0; i < 7; i++) {
    const d = new Date(fecha + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() - i);
    const f = d.toISOString().slice(0, 10);
    try {
      const r = await fetch(`https://sidof.segob.gob.mx/dof/sidof/indicadores/${dd(f)}`);
      const lista = ((await r.json())?.ListaIndicadores ?? []) as { codTipoIndicador: number; valor: string }[];
      const dolar = lista.find((x) => x.codTipoIndicador === 158);
      if (dolar) return { valor: Number(dolar.valor), fecha: f, fuente: 'DOF' };
    } catch {
      break;
    }
  }
  throw new Error('No se pudo traer el tipo de cambio. Captúralo a mano.');
}

export const fechaCortaIso = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
export const textoFuente = (tc: TipoCambio) => `${tc.fuente} ${fechaCortaIso(tc.fecha)}`;
