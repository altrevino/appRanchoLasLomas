/**
 * Cuenta de salida del cazador. Precios en dólares (USD); algunos cargos y el
 * anticipo pueden venir en pesos (MXN) y se convierten con el tipo de cambio.
 * Se calcula en centavos para no arrastrar errores de redondeo.
 *
 * Venado cola blanca: base hasta `venado_base_hasta` pulgadas B&C (bruta) y
 * `venado_pulgada` por cada pulgada arriba; desde `venado_premium_desde`
 * pulgadas, cada pulgada adicional cuesta `venado_pulgada_premium`. La
 * puntuación se redondea a pulgadas: hasta 4/8 baja, de 5/8 en adelante sube.
 */

export interface Tarifas {
  cuota_cazador: number;
  cuota_invitado: number;
  venado_base: number;
  venado_base_hasta: number;
  venado_pulgada: number;
  venado_premium_desde: number;
  venado_pulgada_premium: number;
  borrego_rojo_irani: number;
  oryx_cimitarra: number;
}
export const TARIFAS_INICIALES: Tarifas = {
  cuota_cazador: 150,
  cuota_invitado: 175,
  venado_base: 3000,
  venado_base_hasta: 140,
  venado_pulgada: 100,
  venado_premium_desde: 200,
  venado_pulgada_premium: 125,
  borrego_rojo_irani: 3500,
  oryx_cimitarra: 3500,
};

export type Especie = 'venado' | 'borrego_rojo_irani' | 'oryx_cimitarra';
export const ESPECIES: { valor: Especie; nombre: string; ingles: string }[] = [
  { valor: 'venado', nombre: 'Venado cola blanca', ingles: 'Whitetail Deer' },
  { valor: 'borrego_rojo_irani', nombre: 'Borrego rojo iraní', ingles: 'Iranian Red Sheep' },
  { valor: 'oryx_cimitarra', nombre: 'Oryx cimitarra', ingles: 'Scimitar-horned Oryx' },
];
export const nombreEspecie = (e: Especie) => ESPECIES.find((x) => x.valor === e) ?? ESPECIES[0];

export type Moneda = 'USD' | 'MXN';
export interface Animal {
  especie: Especie;
  medicion_id: string | null;
  /** Solo venado: puntuación bruta B&C en octavos de pulgada */
  puntuacion: number | null;
}
export interface Cargo {
  concepto: string;
  monto: number;
  moneda: Moneda;
}
export interface Ficha {
  dias_cazador: number;
  invitados: number;
  dias_invitado: number;
  animales: Animal[];
  otros: Cargo[];
  anticipo: number;
  anticipo_moneda: Moneda;
  tipo_cambio: number;
}

/** Octavos → pulgadas enteras: hasta 4/8 baja, más de 4/8 sube. */
export function pulgadasRedondeadas(octavos: number): number {
  const p = Math.floor(octavos / 8);
  return octavos % 8 > 4 ? p + 1 : p;
}

/**
 * extra: pulgadas cobradas a `venado_pulgada` (de la base al umbral premium).
 * extraPremium: pulgadas arriba de `venado_premium_desde`, a `venado_pulgada_premium`.
 */
export function precioVenado(
  octavos: number | null,
  t: Tarifas,
): { precio: number; pulgadas: number | null; extra: number; extraPremium: number } {
  if (octavos == null) return { precio: t.venado_base, pulgadas: null, extra: 0, extraPremium: 0 };
  const pulgadas = pulgadasRedondeadas(octavos);
  const desde = Math.max(t.venado_premium_desde ?? Infinity, t.venado_base_hasta);
  const extra = Math.max(0, Math.min(pulgadas, desde) - t.venado_base_hasta);
  const extraPremium = Number.isFinite(desde) ? Math.max(0, pulgadas - desde) : 0;
  return { precio: t.venado_base + extra * t.venado_pulgada + extraPremium * (t.venado_pulgada_premium ?? t.venado_pulgada), pulgadas, extra, extraPremium };
}

/** Texto del desglose: «base $3,000.00 + 60" × $100.00 + 10" × $125.00». */
export function desgloseVenado(v: { extra: number; extraPremium: number }, t: Tarifas, usd: (n: number) => string): string {
  let s = `base ${usd(t.venado_base)}`;
  if (v.extra) s += ` + ${v.extra}" × ${usd(t.venado_pulgada)}`;
  if (v.extraPremium) s += ` + ${v.extraPremium}" × ${usd(t.venado_pulgada_premium)}`;
  return s;
}

export function precioAnimal(a: Animal, t: Tarifas): number {
  if (a.especie === 'venado') return precioVenado(a.puntuacion, t).precio;
  return t[a.especie];
}

const centavos = (n: number) => Math.round(n * 100);
const aUsd = (monto: number, moneda: Moneda, tc: number) => (moneda === 'USD' ? centavos(monto) : Math.round(centavos(monto) / tc));

export interface Cuenta {
  cuotaCazador: number;
  cuotaInvitados: number;
  animales: number[];
  otros: number[];
  totalUsd: number;
  totalMxn: number;
  anticipoUsd: number;
  anticipoMxn: number;
  saldoUsd: number;
  saldoMxn: number;
}

/** Todo en dólares salvo los *Mxn. Montos con 2 decimales. */
export function calcularCuenta(f: Ficha, t: Tarifas): Cuenta {
  const tc = f.tipo_cambio > 0 ? f.tipo_cambio : 1;
  const cCaz = centavos(f.dias_cazador * t.cuota_cazador);
  const cInv = centavos(f.invitados * f.dias_invitado * t.cuota_invitado);
  const cAnim = f.animales.map((a) => centavos(precioAnimal(a, t)));
  const cOtros = f.otros.map((o) => aUsd(o.monto || 0, o.moneda, tc));
  const total = cCaz + cInv + cAnim.reduce((a, b) => a + b, 0) + cOtros.reduce((a, b) => a + b, 0);
  const anticipo = aUsd(f.anticipo || 0, f.anticipo_moneda, tc);
  const anticipoMxn = f.anticipo_moneda === 'MXN' ? centavos(f.anticipo || 0) : Math.round(anticipo * tc);
  const totalMxn = Math.round(total * tc);
  const d = (c: number) => c / 100;
  return {
    cuotaCazador: d(cCaz),
    cuotaInvitados: d(cInv),
    animales: cAnim.map(d),
    otros: cOtros.map(d),
    totalUsd: d(total),
    totalMxn: d(totalMxn),
    anticipoUsd: d(anticipo),
    anticipoMxn: d(anticipoMxn),
    saldoUsd: d(total - anticipo),
    saldoMxn: d(totalMxn - anticipoMxn),
  };
}

export const dinero = (n: number, moneda: Moneda) =>
  `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${moneda}`;

export const folioSalida = (n: number) => `S-${String(n).padStart(3, '0')}`;
