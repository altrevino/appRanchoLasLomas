/**
 * Ficha de salida → entrada del motor de cálculo único (lib/cuenta/motor.ts).
 * Lo usan la pantalla, el PDF y la función de cierre (Deno): por eso importa
 * con extensión .ts.
 *
 * Días de estancia = noches facturables por persona. Los animales previstos
 * en la reservación llegan como "no_cazado" y no se cobran hasta marcarlos.
 */
import {
  calcularCuenta,
  type CargoCuenta,
  type Cuenta,
  type EntradaCuenta,
  type EstadoAnimal,
  type Moneda,
  type PagoCuenta,
  type ServicioCuenta,
  type Tarifas,
} from '../cuenta/motor.ts';

export * from '../cuenta/motor.ts';

export interface Animal {
  especie: string;
  medicion_id: string | null;
  /** puntuación bruta B&C real en octavos (venado) */
  puntuacion: number | null;
  /** puntuación objetivo de la reservación (referencia, no se cobra) */
  objetivo?: number | null;
  /** sin estado = cazado (fichas anteriores) */
  estado?: EstadoAnimal;
}
export type Cargo = CargoCuenta;
export type Servicio = ServicioCuenta;

export interface Ficha {
  cazadores?: number;
  /** amigos: sin cuota diaria de estancia */
  exento_estancia?: boolean;
  dias_cazador: number;
  invitados: number;
  dias_invitado: number;
  ninos?: number;
  dias_nino?: number;
  animales: Animal[];
  servicios?: Servicio[];
  otros: Cargo[];
  descuentos?: Cargo[];
  /** anticipo de las primeras fichas (antes del registro de pagos) */
  anticipo: number;
  anticipo_moneda: Moneda;
  tipo_cambio: number;
}

export const ESTADOS_ANIMAL: { valor: EstadoAnimal; nombre: string; ingles: string }[] = [
  { valor: 'cazado', nombre: 'Cazado', ingles: 'Harvested' },
  { valor: 'impactado', nombre: 'Impactado no recuperado', ingles: 'Wounded, not recovered' },
  { valor: 'no_cazado', nombre: 'No cazado', ingles: 'Not harvested' },
];
export const cobrable = (a: Animal) => (a.estado ?? 'cazado') !== 'no_cazado';

export function entradaDeFicha(f: Ficha, pagos: PagoCuenta[]): EntradaCuenta {
  const anterior: PagoCuenta[] =
    f.anticipo > 0 ? [{ importe: f.anticipo, moneda: f.anticipo_moneda, aplica_a: 'USD', tipo_cambio: f.tipo_cambio > 0 ? f.tipo_cambio : 1, concepto: 'anticipo' }] : [];
  return {
    cazadores: f.cazadores ?? 1,
    noches_cazador: f.dias_cazador,
    acompanantes: f.invitados,
    noches_acompanante: f.dias_invitado,
    ninos: f.ninos ?? 0,
    noches_nino: f.dias_nino ?? 0,
    exento_estancia: !!f.exento_estancia,
    animales: f.animales.map((a) => ({
      especie: a.especie,
      cantidad: 1,
      puntuacion: a.puntuacion,
      objetivo: a.objetivo ?? null,
      cobrar: cobrable(a),
      etiqueta: a.estado === 'impactado' ? 'Impactado no recuperado (puntuación estimada)' : undefined,
    })),
    servicios: f.servicios ?? [],
    otros: f.otros,
    descuentos: f.descuentos ?? [],
    pagos: [...anterior, ...pagos],
  };
}

export const cuentaDeFicha = (f: Ficha, t: Tarifas, pagos: PagoCuenta[]): Cuenta => calcularCuenta(entradaDeFicha(f, pagos), t);

export const folioSalida = (n: number) => `S-${String(n).padStart(3, '0')}`;
