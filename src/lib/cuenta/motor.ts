/**
 * Motor de cálculo único de Rancho Las Lomas. Lo usan la Ficha de Salida, las
 * Reservaciones (app) y las funciones del servidor (Deno). Por eso NO importa
 * nada: cualquier ayuda que necesite vive aquí.
 *
 * Reglas:
 * - Todo se calcula en centavos y se devuelve con 2 decimales.
 * - Dólares y pesos van en cuentas separadas; nunca se suman entre sí.
 * - Un pago se aplica a UNA moneda (aplica_a). Si viene en la otra, se
 *   convierte con el tipo de cambio que se capturó en ese pago.
 * - Venado: base hasta `venado_base_hasta` B&C, `venado_pulgada` por pulgada
 *   hasta `venado_premium_desde` y `venado_pulgada_premium` arriba. Las
 *   fracciones (octavos) se cobran exactas, sin redondear a pulgadas.
 * - Estancia: por noche y por persona (cazador, acompañante, niño).
 */

export type Moneda = 'USD' | 'MXN';
export const MONEDAS: Moneda[] = ['USD', 'MXN'];

export interface EspecieTarifa {
  clave: string;
  nombre: string;
  ingles: string;
  tipo: 'venado_bc' | 'fijo';
  categoria: 'trofeo' | 'exotica' | 'nativa';
  precio: number;
}

export interface Tarifas {
  cuota_cazador: number;
  /** Acompañante no cazador (antes "invitado") */
  cuota_invitado: number;
  cuota_nino?: number;
  venado_base: number;
  venado_base_hasta: number;
  venado_pulgada: number;
  venado_premium_desde?: number;
  venado_pulgada_premium?: number;
  /** 'porcentaje' (por omisión, recomendado): anticipo_porcentaje del costo de cada animal; 'fijo': anticipo_por_ejemplar */
  anticipo_modo?: 'fijo' | 'porcentaje';
  /** Anticipo fijo por ejemplar (solo con anticipo_modo 'fijo') */
  anticipo_por_ejemplar?: number;
  /** Anticipo como porcentaje del costo estimado de cada animal */
  anticipo_porcentaje?: number;
  /** Solo en tarifas guardadas antes del catálogo de especies */
  borrego_rojo_irani?: number;
  oryx_cimitarra?: number;
  especies?: EspecieTarifa[];
}

export const TARIFAS_INICIALES: Tarifas = {
  cuota_cazador: 150,
  cuota_invitado: 175,
  cuota_nino: 100,
  venado_base: 3000,
  venado_base_hasta: 140,
  venado_pulgada: 100,
  venado_premium_desde: 200,
  venado_pulgada_premium: 150,
  anticipo_modo: 'porcentaje',
  anticipo_porcentaje: 15,
};

/** Especies de las primeras fichas (antes del catálogo editable). */
const ESPECIES_ANTERIORES: EspecieTarifa[] = [
  { clave: 'venado', nombre: 'Venado cola blanca', ingles: 'Whitetail Deer', tipo: 'venado_bc', categoria: 'trofeo', precio: 0 },
  { clave: 'borrego_rojo_irani', nombre: 'Borrego rojo iraní', ingles: 'Iranian Red Sheep', tipo: 'fijo', categoria: 'exotica', precio: 3500 },
  { clave: 'oryx_cimitarra', nombre: 'Oryx cimitarra', ingles: 'Scimitar-horned Oryx', tipo: 'fijo', categoria: 'exotica', precio: 3500 },
];

/** Especies con precio de unas tarifas (copia guardada o tarifas antiguas). */
export function especiesDe(t: Tarifas): EspecieTarifa[] {
  if (t.especies?.length) return t.especies;
  return ESPECIES_ANTERIORES.map((e) =>
    e.clave === 'borrego_rojo_irani' && t.borrego_rojo_irani != null
      ? { ...e, precio: t.borrego_rojo_irani }
      : e.clave === 'oryx_cimitarra' && t.oryx_cimitarra != null
        ? { ...e, precio: t.oryx_cimitarra }
        : e,
  );
}
export function especieDe(clave: string, t: Tarifas): EspecieTarifa {
  return (
    especiesDe(t).find((e) => e.clave === clave) ?? { clave, nombre: clave, ingles: clave, tipo: 'fijo', categoria: 'exotica', precio: 0 }
  );
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

const cent = (n: number) => Math.round(n * 100);
const pesos = (c: number) => c / 100;

/** 1290 octavos → "161 2/8" */
export function formatoBC(octavos: number | null | undefined): string {
  if (octavos == null) return '';
  const p = Math.floor(octavos / 8);
  const o = octavos % 8;
  return o ? `${p} ${o}/8` : `${p}`;
}

export const dinero = (n: number, moneda: Moneda) =>
  `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${moneda}`;

/** Pulgadas con hasta 3 decimales, sin ceros de sobra: 21.125 → "21.125", 21 → "21" */
export const pulgadasTexto = (p: number) => String(Math.round(p * 1000) / 1000);

// ---------------------------------------------------------------------------
// Estancia
// ---------------------------------------------------------------------------

const DIA = 86_400_000;
const fechaUtc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
export const esFechaIso = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(fechaUtc(s)) && new Date(fechaUtc(s)).toISOString().slice(0, 10) === s;

export interface Estancia {
  dias: number;
  noches: number;
}
/** Viernes a domingo: 3 días, 2 noches. Lanza si la salida no es posterior a la llegada. */
export function estancia(llegada: string, salida: string): Estancia {
  if (!esFechaIso(llegada) || !esFechaIso(salida)) throw new Error('Fechas inválidas');
  const noches = Math.round((fechaUtc(salida) - fechaUtc(llegada)) / DIA);
  if (noches < 1) throw new Error('La fecha de salida debe ser posterior a la de llegada');
  return { dias: noches + 1, noches };
}

// ---------------------------------------------------------------------------
// Venado por puntuación B&C
// ---------------------------------------------------------------------------

export interface PrecioVenado {
  precio: number;
  /** puntuación en pulgadas (decimal), null si no hay */
  pulgadas: number | null;
  /** pulgadas cobradas a venado_pulgada */
  extra: number;
  /** pulgadas cobradas a venado_pulgada_premium */
  extraPremium: number;
}

export function precioVenado(octavos: number | null, t: Tarifas): PrecioVenado {
  if (octavos == null) return { precio: t.venado_base, pulgadas: null, extra: 0, extraPremium: 0 };
  const p = octavos / 8;
  const desde = t.venado_premium_desde != null ? Math.max(t.venado_premium_desde, t.venado_base_hasta) : Infinity;
  const extra = Math.max(0, Math.min(p, desde) - t.venado_base_hasta);
  const extraPremium = Number.isFinite(desde) ? Math.max(0, p - desde) : 0;
  const premium = t.venado_pulgada_premium ?? t.venado_pulgada;
  const c = cent(t.venado_base) + Math.round(extra * cent(t.venado_pulgada)) + Math.round(extraPremium * cent(premium));
  return { precio: pesos(c), pulgadas: p, extra, extraPremium };
}

/** «base $3,000.00 USD + 21" × $100.00 USD + 2.875" × $150.00 USD» */
export function desgloseVenado(v: PrecioVenado, t: Tarifas): string {
  let s = `base ${dinero(t.venado_base, 'USD')}`;
  if (v.extra) s += ` + ${pulgadasTexto(v.extra)}" × ${dinero(t.venado_pulgada, 'USD')}`;
  if (v.extraPremium) s += ` + ${pulgadasTexto(v.extraPremium)}" × ${dinero(t.venado_pulgada_premium ?? t.venado_pulgada, 'USD')}`;
  return s;
}

// ---------------------------------------------------------------------------
// Cuenta (reservación estimada o ficha definitiva)
// ---------------------------------------------------------------------------

export type EstadoAnimal = 'cazado' | 'impactado' | 'no_cazado';
export interface AnimalCuenta {
  especie: string;
  cantidad?: number;
  /** octavos de pulgada (venado) */
  puntuacion: number | null;
  /** false: no se cobra (contratado y no cazado) */
  cobrar?: boolean;
  etiqueta?: string;
  /** puntuación objetivo de la reservación (octavos): base del anticipo del venado */
  objetivo?: number | null;
}
export interface ServicioCuenta {
  nombre: string;
  precio: number;
  moneda: Moneda;
  cantidad: number;
}
export interface CargoCuenta {
  concepto: string;
  monto: number;
  moneda: Moneda;
}
export interface PagoCuenta {
  importe: number;
  moneda: Moneda;
  aplica_a: Moneda;
  tipo_cambio: number | null;
  anulado?: boolean;
  /** 'anticipo': cuenta para el saldo a favor de ejemplares no aprovechados */
  concepto?: string;
}
export interface EntradaCuenta {
  cazadores: number;
  noches_cazador: number;
  acompanantes: number;
  noches_acompanante: number;
  ninos: number;
  noches_nino: number;
  /** amigos: la estancia se muestra en $0 con la nota "Exento (amigo)" */
  exento_estancia?: boolean;
  animales: AnimalCuenta[];
  servicios: ServicioCuenta[];
  otros: CargoCuenta[];
  descuentos: CargoCuenta[];
  pagos: PagoCuenta[];
}

export type GrupoLinea = 'trofeo' | 'exotica' | 'nativa' | 'estancia' | 'servicio' | 'otro' | 'descuento';
export interface Linea {
  grupo: GrupoLinea;
  concepto: string;
  ingles: string;
  detalle?: string;
  cantidad: number;
  unidad: string;
  unitario: number;
  importe: number;
  moneda: Moneda;
}
export interface Cuenta {
  lineas: Linea[];
  total: Record<Moneda, number>;
  pagado: Record<Moneda, number>;
  /**
   * Anticipos de ejemplares no aprovechados (USD): no se aplican a estancia ni
   * servicios; quedan como saldo a favor por 12 meses. Ya sumados al saldo.
   */
  favor: number;
  saldo: Record<Moneda, number>;
  /** importe de cada pago aplicado a su moneda (0 si está anulado) */
  aplicados: number[];
}

/** Importe del pago en la moneda a la que se aplica, en centavos. */
function aplicadoCent(p: PagoCuenta): number {
  if (p.anulado) return 0;
  const c = cent(p.importe);
  if (p.moneda === p.aplica_a) return c;
  const tc = p.tipo_cambio && p.tipo_cambio > 0 ? p.tipo_cambio : NaN;
  if (!Number.isFinite(tc)) throw new Error('Un pago en otra moneda necesita tipo de cambio');
  return p.moneda === 'MXN' ? Math.round(c / tc) : Math.round(c * tc);
}
export const importeAplicado = (p: PagoCuenta) => pesos(aplicadoCent(p));

/**
 * Relación del tipo de cambio aplicado a un pago convertido, para desgloses:
 * "$10,000.00 MXN ÷ 19.9452 (FIX Banxico 22/12/2026) = $501.37 USD".
 * null si el pago no se convirtió.
 */
export function textoConversion(p: PagoCuenta & { tc_fuente?: string | null; tc_fecha?: string | null }): string | null {
  if (p.moneda === p.aplica_a || !p.tipo_cambio) return null;
  const op = p.moneda === 'MXN' ? '÷' : '×';
  const fecha = p.tc_fecha ? ` ${p.tc_fecha.slice(8, 10)}/${p.tc_fecha.slice(5, 7)}/${p.tc_fecha.slice(0, 4)}` : '';
  const fuente = p.tc_fuente ? ` (${p.tc_fuente}${fecha})` : fecha ? ` (${fecha.trim()})` : '';
  return `${dinero(p.importe, p.moneda)} ${op} ${p.tipo_cambio.toFixed(4)}${fuente} = ${dinero(importeAplicado(p), p.aplica_a)}`;
}

const nochesTxt = (n: number) => `${n % 1 ? n.toFixed(1) : n} ${n === 1 ? 'noche' : 'noches'}`;

export function calcularCuenta(e: EntradaCuenta, t: Tarifas): Cuenta {
  const lineas: Linea[] = [];
  const push = (l: Omit<Linea, 'importe'> & { importeCent: number }) => {
    const { importeCent, ...resto } = l;
    lineas.push({ ...resto, importe: pesos(importeCent) });
  };

  // Trofeos y especies
  for (const a of e.animales) {
    if (a.cobrar === false) continue;
    const esp = especieDe(a.especie, t);
    const n = Math.max(1, Math.round(a.cantidad ?? 1));
    if (esp.tipo === 'venado_bc') {
      const v = precioVenado(a.puntuacion, t);
      const bc = a.puntuacion == null ? `base hasta ${t.venado_base_hasta} B&C` : `${formatoBC(a.puntuacion)} B&C · ${desgloseVenado(v, t)}`;
      push({
        grupo: 'trofeo', concepto: esp.nombre, ingles: esp.ingles, detalle: [a.etiqueta, bc].filter(Boolean).join(' · '),
        cantidad: n, unidad: 'ejemplar', unitario: v.precio, moneda: 'USD', importeCent: cent(v.precio) * n,
      });
    } else {
      push({
        grupo: esp.categoria === 'nativa' ? 'nativa' : 'exotica', concepto: esp.nombre, ingles: esp.ingles, detalle: a.etiqueta,
        cantidad: n, unidad: 'ejemplar', unitario: esp.precio, moneda: 'USD', importeCent: cent(esp.precio) * n,
      });
    }
  }

  // Estancia
  const estancias: [string, string, number, number, number][] = [
    ['Estancia cazador', 'Hunter lodging', e.cazadores, e.noches_cazador, t.cuota_cazador],
    ['Estancia acompañante', 'Non-hunter lodging', e.acompanantes, e.noches_acompanante, t.cuota_invitado],
    ['Estancia niño', 'Child lodging', e.ninos, e.noches_nino, t.cuota_nino ?? 0],
  ];
  for (const [concepto, ingles, personas, noches, cuota] of estancias) {
    if (personas > 0 && noches > 0) {
      const exento = !!e.exento_estancia;
      push({
        grupo: 'estancia', concepto, ingles, detalle: `${personas} × ${nochesTxt(noches)}${exento ? ' · Exento (amigo) / Waived (friend)' : ''}`,
        cantidad: personas * noches, unidad: 'noche', unitario: exento ? 0 : cuota, moneda: 'USD', importeCent: exento ? 0 : Math.round(cent(cuota) * personas * noches),
      });
    }
  }

  for (const s of e.servicios) {
    if (!(s.cantidad > 0)) continue;
    push({ grupo: 'servicio', concepto: s.nombre, ingles: 'Additional service', detalle: `${s.cantidad} × ${dinero(s.precio, s.moneda)}`, cantidad: s.cantidad, unidad: 'servicio', unitario: s.precio, moneda: s.moneda, importeCent: Math.round(cent(s.precio) * s.cantidad) });
  }
  for (const o of e.otros) {
    if (!o.monto) continue;
    push({ grupo: 'otro', concepto: o.concepto || 'Otro cargo', ingles: 'Other charge', cantidad: 1, unidad: 'cargo', unitario: o.monto, moneda: o.moneda, importeCent: cent(o.monto) });
  }
  for (const d of e.descuentos) {
    if (!d.monto) continue;
    push({ grupo: 'descuento', concepto: d.concepto || 'Descuento', ingles: 'Discount', cantidad: 1, unidad: 'descuento', unitario: -Math.abs(d.monto), moneda: d.moneda, importeCent: -cent(Math.abs(d.monto)) });
  }

  const total: Record<Moneda, number> = { USD: 0, MXN: 0 };
  for (const l of lineas) total[l.moneda] += cent(l.importe);
  const pagado: Record<Moneda, number> = { USD: 0, MXN: 0 };
  const aplicados = e.pagos.map((p) => {
    const c = aplicadoCent(p);
    pagado[p.aplica_a] += c;
    return pesos(c);
  });
  // Términos 7 y 15: el anticipo de cada ejemplar no aprovechado queda a favor.
  // Se cubren primero los aprovechados (impactado no recuperado cuenta como aprovechado).
  // El anticipo de cada animal es el sugerido: porcentaje de su costo estimado
  // (venado con la puntuación objetivo) o el monto fijo por ejemplar.
  let favor = 0;
  if (e.animales.some((a) => a.cobrar === false)) {
    const fijo = t.anticipo_modo === 'fijo' && (t.anticipo_por_ejemplar ?? 0) > 0;
    const pct = t.anticipo_porcentaje ?? ANTICIPO_PORCENTAJE;
    const anticipoDe = (a: AnimalCuenta) => {
      const n = Math.max(1, Math.round(a.cantidad ?? 1));
      if (fijo) return cent(t.anticipo_por_ejemplar!) * n;
      const esp = especieDe(a.especie, t);
      const precio = esp.tipo === 'venado_bc' ? precioVenado(a.objetivo ?? a.puntuacion, t).precio : esp.precio;
      return Math.round((cent(precio) * pct) / 100) * n;
    };
    const suma = (l: AnimalCuenta[]) => l.reduce((x, a) => x + anticipoDe(a), 0);
    const anticipos = e.pagos.filter((p) => !p.anulado && p.concepto === 'anticipo' && p.aplica_a === 'USD').reduce((n, p) => n + aplicadoCent(p), 0);
    favor = Math.min(Math.max(anticipos - suma(e.animales.filter((a) => a.cobrar !== false)), 0), suma(e.animales.filter((a) => a.cobrar === false)));
  }
  return {
    lineas,
    total: { USD: pesos(total.USD), MXN: pesos(total.MXN) },
    pagado: { USD: pesos(pagado.USD), MXN: pesos(pagado.MXN) },
    favor: pesos(favor),
    saldo: { USD: pesos(total.USD - pagado.USD + favor), MXN: pesos(total.MXN - pagado.MXN) },
    aplicados,
  };
}

// ---------------------------------------------------------------------------
// Estatus financiero
// ---------------------------------------------------------------------------

export type EstatusFinanciero = 'sin_pagos' | 'anticipo_recibido' | 'pagos_parciales' | 'liquidada';
export const NOMBRE_ESTATUS_FINANCIERO: Record<EstatusFinanciero, string> = {
  sin_pagos: 'Sin pagos',
  anticipo_recibido: 'Anticipo recibido',
  pagos_parciales: 'Pagos parciales',
  liquidada: 'Liquidada',
};
export const ANTICIPO_PORCENTAJE = 15;
const GRUPOS_ANIMAL: GrupoLinea[] = ['trofeo', 'exotica', 'nativa'];

export interface AnticipoSugerido {
  modo: 'fijo' | 'porcentaje';
  porcentaje: number;
  por_ejemplar: number | null;
  /** total en dólares */
  importe: number;
  /** un renglón por animal (o grupo de ejemplares iguales) */
  detalle: { concepto: string; cantidad: number; base: number; anticipo: number }[];
}

/**
 * Anticipo sugerido: el porcentaje de las tarifas (15 %) sobre el costo
 * estimado de cada animal buscado. No incluye estancia, servicios ni cargos.
 */
export function anticipoSugerido(cuenta: Cuenta, t: Tarifas): AnticipoSugerido {
  const fijo = t.anticipo_modo === 'fijo' && (t.anticipo_por_ejemplar ?? 0) > 0;
  const porcentaje = t.anticipo_porcentaje ?? ANTICIPO_PORCENTAJE;
  const detalle = cuenta.lineas
    .filter((l) => GRUPOS_ANIMAL.includes(l.grupo) && l.moneda === 'USD' && l.importe > 0)
    .map((l) => ({
      concepto: l.concepto,
      cantidad: l.cantidad,
      base: l.importe,
      anticipo: fijo ? pesos(cent(t.anticipo_por_ejemplar!) * l.cantidad) : Math.round(cent(l.importe) * porcentaje / 100) / 100,
    }));
  return {
    modo: fijo ? 'fijo' : 'porcentaje',
    porcentaje,
    por_ejemplar: fijo ? t.anticipo_por_ejemplar! : null,
    importe: Math.round(detalle.reduce((a, d) => a + cent(d.anticipo), 0)) / 100,
    detalle,
  };
}

/** "USD 1,500.00 por ejemplar: ..." o "15% de cada animal: Oryx cimitarra $525.00 USD, ..." */
export function textoAnticipo(a: AnticipoSugerido): string {
  const base = a.modo === 'fijo' ? `${dinero(a.por_ejemplar!, 'USD')} por ejemplar` : `${a.porcentaje}% de cada animal`;
  if (!a.detalle.length) return a.modo === 'fijo' ? `${base} contratado` : `${a.porcentaje}% del costo estimado de cada animal`;
  return `${base}: ${a.detalle.map((d) => `${d.concepto}${d.cantidad > 1 ? ` × ${d.cantidad}` : ''} ${dinero(d.anticipo, 'USD')}`).join(', ')}`;
}

/**
 * Saldo único: los saldos de cada moneda llevados a una sola cifra con un tipo
 * de cambio (pesos por dólar). Se muestra en dólares y su equivalente en pesos.
 */
export function saldoUnico(saldo: Record<Moneda, number>, tipoCambio: number): Record<Moneda, number> | null {
  if (!(tipoCambio > 0)) return null;
  const mxn = cent(saldo.USD) * tipoCambio + cent(saldo.MXN);
  return { USD: Math.round(mxn / tipoCambio) / 100, MXN: Math.round(mxn) / 100 };
}

/**
 * Liquidada solo con la ficha finalizada y sin saldo en ninguna moneda.
 * Con solo anticipos: anticipo recibido; con otros pagos: pagos parciales.
 */
export function estatusFinanciero(
  pagos: (PagoCuenta & { concepto: string })[],
  saldo: Record<Moneda, number>,
  fichaFinalizada: boolean,
): EstatusFinanciero {
  const vigentes = pagos.filter((p) => !p.anulado);
  if (fichaFinalizada && saldo.USD <= 0 && saldo.MXN <= 0) return 'liquidada';
  if (!vigentes.length) return 'sin_pagos';
  return vigentes.every((p) => p.concepto === 'anticipo') ? 'anticipo_recibido' : 'pagos_parciales';
}
