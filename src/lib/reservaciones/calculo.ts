/**
 * Reservación → entrada del motor único. La cuenta de la reservación es una
 * estimación: el venado se calcula con la puntuación objetivo (referencia) y
 * los montos definitivos salen de la Ficha de Salida. Lo usa también la
 * función del portal (Deno): imports con extensión .ts y sin dependencias.
 */
import {
  calcularCuenta,
  estancia,
  type CargoCuenta,
  type Cuenta,
  type EntradaCuenta,
  type Linea,
  type Moneda,
  type PagoCuenta,
  type Tarifas,
} from '../cuenta/motor.ts';

export type EstatusReservacion = 'generada' | 'enviada' | 'confirmada' | 'reagendada' | 'finalizada';
export const NOMBRE_ESTATUS: Record<EstatusReservacion, string> = {
  generada: 'Generada',
  enviada: 'Enviada · pendiente de anticipo',
  confirmada: 'Confirmada',
  reagendada: 'Reagendada',
  finalizada: 'Finalizada',
};

/** 2027-01-08 → 08/01/2027 */
export const fechaCorta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export interface EspecieReservada {
  especie: string;
  cantidad: number;
  /** puntuación B&C objetivo en octavos (venado; informativa) */
  objetivo: number | null;
  notas?: string | null;
}
export interface ServicioReservado {
  servicio_id: string | null;
  nombre: string;
  precio: number;
  moneda: Moneda;
  cantidad: number;
}

export interface DatosCuentaReservacion {
  /** amigos: sin cuota diaria de estancia */
  exento_estancia?: boolean;
  llegada: string;
  salida: string;
  cazadores: number;
  acompanantes: number;
  ninos: number;
  noches_facturables: number | null;
  especies: EspecieReservada[];
  servicios: ServicioReservado[];
  otros: CargoCuenta[];
  descuentos: CargoCuenta[];
}

/** Noches que se cobran: las capturadas a mano o las del calendario. */
export function nochesFacturables(r: Pick<DatosCuentaReservacion, 'llegada' | 'salida' | 'noches_facturables'>): number {
  if (r.noches_facturables != null) return r.noches_facturables;
  try {
    return estancia(r.llegada, r.salida).noches;
  } catch {
    return 0;
  }
}

export function entradaDeReservacion(r: DatosCuentaReservacion, pagos: PagoCuenta[]): EntradaCuenta {
  const n = nochesFacturables(r);
  return {
    cazadores: r.cazadores,
    noches_cazador: n,
    acompanantes: r.acompanantes,
    noches_acompanante: n,
    ninos: r.ninos,
    noches_nino: n,
    exento_estancia: !!r.exento_estancia,
    animales: r.especies.map((e) => ({
      especie: e.especie,
      cantidad: e.cantidad,
      puntuacion: e.objetivo,
      etiqueta: e.objetivo != null ? 'Estimado con la puntuación objetivo' : undefined,
    })),
    servicios: r.servicios.map((s) => ({ nombre: s.nombre, precio: s.precio, moneda: s.moneda, cantidad: s.cantidad })),
    otros: r.otros,
    descuentos: r.descuentos,
    pagos,
  };
}

export const cuentaDeReservacion = (r: DatosCuentaReservacion, t: Tarifas, pagos: PagoCuenta[]): Cuenta =>
  calcularCuenta(entradaDeReservacion(r, pagos), t);

/** ¿Se enciman dos estancias? (la salida de una puede ser la llegada de otra) */
export const seEnciman = (a: { llegada: string; salida: string }, b: { llegada: string; salida: string }) =>
  a.llegada < b.salida && b.llegada < a.salida;

// ---------------------------------------------------------------------------
// Comparación reservación (estimado) vs. ficha (definitivo)
// ---------------------------------------------------------------------------

export interface FilaComparacion {
  concepto: string;
  reservacion: Record<Moneda, number>;
  ficha: Record<Moneda, number>;
}
const GRUPOS: { clave: string; nombre: string; grupos: Linea['grupo'][] }[] = [
  { clave: 'animales', nombre: 'Trofeos y especies', grupos: ['trofeo', 'exotica', 'nativa'] },
  { clave: 'estancia', nombre: 'Estancia', grupos: ['estancia'] },
  { clave: 'servicios', nombre: 'Servicios adicionales', grupos: ['servicio'] },
  { clave: 'otros', nombre: 'Otros cargos', grupos: ['otro'] },
  { clave: 'descuentos', nombre: 'Descuentos', grupos: ['descuento'] },
];
const suma = (c: Cuenta, grupos: Linea['grupo'][]): Record<Moneda, number> => {
  const r = { USD: 0, MXN: 0 };
  for (const l of c.lineas) if (grupos.includes(l.grupo)) r[l.moneda] = Math.round((r[l.moneda] + l.importe) * 100) / 100;
  return r;
};
export function compararCuentas(reservacion: Cuenta, ficha: Cuenta): FilaComparacion[] {
  const filas: FilaComparacion[] = GRUPOS.map((g) => ({ concepto: g.nombre, reservacion: suma(reservacion, g.grupos), ficha: suma(ficha, g.grupos) })).filter(
    (f) => f.reservacion.USD || f.reservacion.MXN || f.ficha.USD || f.ficha.MXN,
  );
  filas.push({ concepto: 'Total', reservacion: reservacion.total, ficha: ficha.total });
  filas.push({ concepto: 'Pagado', reservacion: reservacion.pagado, ficha: ficha.pagado });
  filas.push({ concepto: 'Saldo', reservacion: reservacion.saldo, ficha: ficha.saldo });
  return filas;
}
