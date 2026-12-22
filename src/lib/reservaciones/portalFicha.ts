/**
 * Ficha de Salida publicada, tal como la ve el cliente en su enlace: sin
 * identificadores internos ni comprobantes. Sirve para mostrarla y para que el
 * navegador genere el mismo PDF que el administrador.
 */
import { cuentaDeFicha, type Animal, type Cargo, type Cuenta, type Moneda, type Servicio, type Tarifas } from '../salida/calculo.ts';

export interface PagoFichaPortal {
  fecha: string;
  concepto: string;
  importe: number;
  moneda: Moneda;
  aplica_a: Moneda;
  tipo_cambio: number | null;
  tc_fuente: string | null;
  tc_fecha: string | null;
}

export interface FichaPortal {
  folio: number;
  estado: 'publicada' | 'finalizada';
  cazador: string;
  fecha: string;
  tipo_cambio: number;
  tc_fuente: string | null;
  cazadores: number;
  dias_cazador: number;
  invitados: number;
  dias_invitado: number;
  ninos: number;
  dias_nino: number;
  animales: Animal[];
  servicios: Servicio[];
  otros: Cargo[];
  descuentos: Cargo[];
  anticipo: number;
  anticipo_moneda: Moneda;
  notas: string | null;
  tarifas: Tarifas;
  pagos: PagoFichaPortal[];
  cuenta: Cuenta;
}

const n = (x: unknown) => Number(x ?? 0);

// deno-lint-ignore no-explicit-any
export function portalFicha(f: any, pagos: any[]): FichaPortal {
  const limpios: PagoFichaPortal[] = pagos.map((p) => ({
    fecha: p.fecha,
    concepto: p.concepto,
    importe: n(p.importe),
    moneda: p.moneda,
    aplica_a: p.aplica_a,
    tipo_cambio: p.tipo_cambio == null ? null : n(p.tipo_cambio),
    tc_fuente: p.tc_fuente ?? null,
    tc_fecha: p.tc_fecha ?? null,
  }));
  const ficha = {
    folio: n(f.folio),
    estado: f.estado,
    cazador: f.cazador,
    fecha: f.fecha,
    tipo_cambio: n(f.tipo_cambio),
    tc_fuente: f.tc_fuente ?? null,
    cazadores: n(f.cazadores ?? 1),
    dias_cazador: n(f.dias_cazador),
    invitados: n(f.invitados),
    dias_invitado: n(f.dias_invitado),
    ninos: n(f.ninos),
    dias_nino: n(f.dias_nino),
    exento_estancia: !!f.exento_estancia,
    animales: ((f.animales ?? []) as Animal[]).map((a) => ({
      especie: a.especie,
      medicion_id: null,
      puntuacion: a.puntuacion == null ? null : n(a.puntuacion),
      objetivo: a.objetivo == null ? null : n(a.objetivo),
      estado: a.estado,
    })),
    servicios: ((f.servicios ?? []) as Servicio[]).map((s) => ({ nombre: s.nombre, precio: n(s.precio), moneda: s.moneda, cantidad: n(s.cantidad) })),
    otros: ((f.otros ?? []) as Cargo[]).map((o) => ({ concepto: o.concepto, monto: n(o.monto), moneda: o.moneda })),
    descuentos: ((f.descuentos ?? []) as Cargo[]).map((o) => ({ concepto: o.concepto, monto: n(o.monto), moneda: o.moneda })),
    anticipo: n(f.anticipo),
    anticipo_moneda: f.anticipo_moneda,
    notas: f.notas ?? null,
    tarifas: f.tarifas as Tarifas,
    pagos: limpios,
  };
  return { ...ficha, cuenta: cuentaDeFicha(ficha, ficha.tarifas, limpios) };
}
