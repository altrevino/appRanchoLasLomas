/**
 * Estado calculado de una reservación: cuenta (estimada o, si ya hay ficha,
 * la definitiva), estatus financiero y de firma.
 */
import { estatusFinanciero, type Cuenta, type EstatusFinanciero, type Tarifas } from '../cuenta/motor';
import { aPagoCuenta, type Pago } from '../cuenta/pagos';
import { cuentaDeFicha } from '../salida/calculo';
import { cuentaDeReservacion, type Reservacion } from './datos';

export interface ResumenReservacion {
  cuenta: Cuenta | null;
  /** cuenta estimada de la reservación (sin ficha o para comparar) */
  estimada: Cuenta | null;
  financiero: EstatusFinanciero;
  firmada: boolean;
  error: string | null;
}

export function resumenDe(r: Reservacion, pagos: Pago[], vigentes: Tarifas | null, firmada: boolean): ResumenReservacion {
  const pc = pagos.map(aPagoCuenta);
  const tarifas = r.tarifas ?? vigentes;
  let estimada: Cuenta | null = null;
  let cuenta: Cuenta | null = null;
  let error: string | null = null;
  try {
    estimada = tarifas ? cuentaDeReservacion(r, tarifas, pc) : null;
    cuenta = r.ficha ? cuentaDeFicha(r.ficha, r.ficha.tarifas, pc) : estimada;
  } catch (e) {
    error = (e as Error).message;
  }
  const saldo = cuenta?.saldo ?? { USD: 0, MXN: 0 };
  return {
    cuenta,
    estimada,
    financiero: estatusFinanciero(pc, saldo, r.ficha?.estado === 'finalizada'),
    firmada,
    error,
  };
}
