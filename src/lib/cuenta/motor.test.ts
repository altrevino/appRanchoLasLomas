import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  calcularCuenta,
  dinero,
  estancia,
  estatusFinanciero,
  importeAplicado,
  precioVenado,
  TARIFAS_INICIALES,
  type EntradaCuenta,
  type Tarifas,
} from './motor';

const ESPECIES = [
  { clave: 'venado', nombre: 'Venado cola blanca', ingles: 'Whitetail Deer', tipo: 'venado_bc' as const, categoria: 'trofeo' as const, precio: 0 },
  { clave: 'borrego_rojo_irani', nombre: 'Borrego rojo iraní', ingles: 'Iranian Red Sheep', tipo: 'fijo' as const, categoria: 'exotica' as const, precio: 3500 },
  { clave: 'oryx_cimitarra', nombre: 'Oryx cimitarra', ingles: 'Scimitar-horned Oryx', tipo: 'fijo' as const, categoria: 'exotica' as const, precio: 3500 },
  { clave: 'pecari_collar', nombre: 'Pecarí de collar', ingles: 'Collared Peccary', tipo: 'fijo' as const, categoria: 'nativa' as const, precio: 150 },
  { clave: 'gato_montes', nombre: 'Gato montés', ingles: 'Bobcat', tipo: 'fijo' as const, categoria: 'nativa' as const, precio: 500 },
];
const T: Tarifas = { ...TARIFAS_INICIALES, especies: ESPECIES };
const oct = (pulgadas: number, octavos = 0) => pulgadas * 8 + octavos;
const vacia = (e: Partial<EntradaCuenta> = {}): EntradaCuenta => ({
  cazadores: 1, noches_cazador: 0, acompanantes: 0, noches_acompanante: 0, ninos: 0, noches_nino: 0,
  animales: [], servicios: [], otros: [], descuentos: [], pagos: [], ...e,
});

test('estancia: se cobra por noche', () => {
  assert.deepEqual(estancia('2027-01-08', '2027-01-10'), { dias: 3, noches: 2 }); // viernes a domingo
  assert.deepEqual(estancia('2027-01-07', '2027-01-10'), { dias: 4, noches: 3 }); // jueves a domingo
  assert.deepEqual(estancia('2027-01-08', '2027-01-11'), { dias: 4, noches: 3 }); // viernes a lunes
  assert.deepEqual(estancia('2027-01-09', '2027-01-10'), { dias: 2, noches: 1 }); // sábado a domingo
  assert.deepEqual(estancia('2027-02-27', '2027-03-01'), { dias: 3, noches: 2 }); // cruza de mes
  assert.throws(() => estancia('2027-01-10', '2027-01-10'), /posterior/);
  assert.throws(() => estancia('2027-01-10', '2027-01-08'), /posterior/);
  assert.throws(() => estancia('2027-02-30', '2027-03-02'), /inválidas/);
});

test('precio del venado: tramos y fracciones exactas', () => {
  const casos: [number, number][] = [
    [oct(130), 3000], [oct(140), 3000], [oct(150), 4000], [oct(160), 5000], [oct(161), 5100], [oct(170), 6000],
    [oct(180), 7000], [oct(190), 8000], [oct(200), 9000], [oct(210), 10500], [oct(220), 12000],
    [oct(165, 1), 5512.5], [oct(178, 4), 6850], [oct(202, 7), 9431.25],
  ];
  for (const [o, precio] of casos) assert.equal(precioVenado(o, T).precio, precio, `${o / 8} B&C`);
  const v = precioVenado(oct(202, 7), T);
  assert.equal(v.extra, 60);
  assert.equal(v.extraPremium, 2.875);
  assert.equal(precioVenado(null, T).precio, 3000);
});

test('precios de especies del catálogo', () => {
  for (const [clave, precio] of [['borrego_rojo_irani', 3500], ['oryx_cimitarra', 3500], ['pecari_collar', 150], ['gato_montes', 500]] as const) {
    const c = calcularCuenta(vacia({ animales: [{ especie: clave, puntuacion: null }] }), T);
    assert.equal(c.total.USD, precio, clave);
  }
  // Tarifas guardadas antes del catálogo: borrego y oryx desde las claves anteriores
  const viejas: Tarifas = { ...TARIFAS_INICIALES, borrego_rojo_irani: 3200 };
  assert.equal(calcularCuenta(vacia({ animales: [{ especie: 'borrego_rojo_irani', puntuacion: null }] }), viejas).total.USD, 3200);
});

test('ejemplo de reservación: viernes a domingo, 1 cazador, 1 acompañante, venado 161', () => {
  const c = calcularCuenta(
    vacia({
      noches_cazador: 2, acompanantes: 1, noches_acompanante: 2,
      animales: [{ especie: 'venado', puntuacion: oct(161) }],
      pagos: [{ importe: 1000, moneda: 'USD', aplica_a: 'USD', tipo_cambio: null }],
    }),
    T,
  );
  assert.deepEqual(c.lineas.map((l) => l.importe), [5100, 300, 350]);
  assert.equal(c.total.USD, 5750);
  assert.equal(c.saldo.USD, 4750);
  assert.equal(c.total.MXN, 0);
  // Con descopinado: el saldo en pesos va aparte
  const d = calcularCuenta(
    vacia({
      noches_cazador: 2, acompanantes: 1, noches_acompanante: 2,
      animales: [{ especie: 'venado', puntuacion: oct(161) }],
      servicios: [{ nombre: 'Descopinado y preparación de hieleras', precio: 1000, moneda: 'MXN', cantidad: 1 }],
      pagos: [{ importe: 1000, moneda: 'USD', aplica_a: 'USD', tipo_cambio: null }],
    }),
    T,
  );
  assert.deepEqual(d.saldo, { USD: 4750, MXN: 1000 });
});

test('estancia con niños y varias especies y venados', () => {
  const c = calcularCuenta(
    vacia({
      cazadores: 2, noches_cazador: 3, acompanantes: 1, noches_acompanante: 3, ninos: 2, noches_nino: 3,
      animales: [
        { especie: 'venado', puntuacion: oct(150) },
        { especie: 'venado', puntuacion: oct(170) },
        { especie: 'pecari_collar', cantidad: 2, puntuacion: null },
        { especie: 'oryx_cimitarra', puntuacion: null },
      ],
    }),
    T,
  );
  // 2 × 3 × 150 + 1 × 3 × 175 + 2 × 3 × 100 = 900 + 525 + 600
  assert.deepEqual(c.lineas.filter((l) => l.grupo === 'estancia').map((l) => l.importe), [900, 525, 600]);
  assert.equal(c.total.USD, 4000 + 6000 + 300 + 3500 + 2025);
});

test('animales contratados y no cazados no se cobran', () => {
  const c = calcularCuenta(vacia({ animales: [{ especie: 'venado', puntuacion: oct(170), cobrar: false }, { especie: 'gato_montes', puntuacion: null }] }), T);
  assert.equal(c.total.USD, 500);
});

test('descuentos, otros cargos y monedas separadas', () => {
  const c = calcularCuenta(
    vacia({
      noches_cazador: 2,
      otros: [{ concepto: 'Taxidermia', monto: 2500, moneda: 'MXN' }],
      descuentos: [{ concepto: 'Cliente frecuente', monto: 100, moneda: 'USD' }],
    }),
    T,
  );
  assert.deepEqual(c.total, { USD: 200, MXN: 2500 });
});

test('pagos: anticipos, parciales, conversión y anulados', () => {
  const pagos = [
    { importe: 500, moneda: 'USD' as const, aplica_a: 'USD' as const, tipo_cambio: null, concepto: 'anticipo' },
    { importe: 20000, moneda: 'MXN' as const, aplica_a: 'USD' as const, tipo_cambio: 20, concepto: 'parcial' }, // = 1000 USD
    { importe: 100, moneda: 'USD' as const, aplica_a: 'MXN' as const, tipo_cambio: 19.5, concepto: 'parcial' }, // = 1950 MXN
    { importe: 999, moneda: 'USD' as const, aplica_a: 'USD' as const, tipo_cambio: null, concepto: 'parcial', anulado: true },
  ];
  const c = calcularCuenta(
    vacia({ noches_cazador: 2, animales: [{ especie: 'venado', puntuacion: oct(140) }], servicios: [{ nombre: 'Descopinado', precio: 1000, moneda: 'MXN', cantidad: 2 }], pagos }),
    T,
  );
  assert.deepEqual(c.aplicados, [500, 1000, 1950, 0]);
  assert.deepEqual(c.pagado, { USD: 1500, MXN: 1950 });
  assert.deepEqual(c.saldo, { USD: 1800, MXN: 50 });
  assert.equal(importeAplicado(pagos[1]), 1000);
  assert.throws(() => importeAplicado({ importe: 1, moneda: 'MXN', aplica_a: 'USD', tipo_cambio: null }), /tipo de cambio/);
  // Un pago cuenta una sola vez: solo en la moneda a la que se aplica
  assert.equal(c.pagado.USD + c.pagado.MXN / 1000, 1500 + 1.95);
  for (const anticipo of [500, 1000, 1500]) {
    const r = calcularCuenta(vacia({ noches_cazador: 2, pagos: [{ importe: anticipo, moneda: 'USD', aplica_a: 'USD', tipo_cambio: null }] }), T);
    assert.equal(r.saldo.USD, 300 - anticipo);
  }
});

test('comparación reservación vs. ficha: objetivo 170, cazado 178', () => {
  const base = { noches_cazador: 2, acompanantes: 1, noches_acompanante: 2, pagos: [{ importe: 1000, moneda: 'USD' as const, aplica_a: 'USD' as const, tipo_cambio: null }] };
  const r = calcularCuenta(vacia({ ...base, animales: [{ especie: 'venado', puntuacion: oct(170) }] }), T);
  const f = calcularCuenta(
    vacia({ ...base, animales: [{ especie: 'venado', puntuacion: oct(178) }], servicios: [{ nombre: 'Descopinado', precio: 1000, moneda: 'MXN', cantidad: 1 }] }),
    T,
  );
  assert.deepEqual([r.total.USD, r.saldo.USD, r.saldo.MXN], [6650, 5650, 0]);
  assert.deepEqual([f.total.USD, f.saldo.USD, f.saldo.MXN], [7450, 6450, 1000]);
});

test('estatus financiero', () => {
  const p = (concepto: string, anulado = false) => ({ importe: 1, moneda: 'USD' as const, aplica_a: 'USD' as const, tipo_cambio: null, concepto, anulado });
  assert.equal(estatusFinanciero([], { USD: 5, MXN: 0 }, false), 'sin_pagos');
  assert.equal(estatusFinanciero([p('parcial', true)], { USD: 5, MXN: 0 }, false), 'sin_pagos');
  assert.equal(estatusFinanciero([p('anticipo')], { USD: 5, MXN: 0 }, false), 'anticipo_recibido');
  assert.equal(estatusFinanciero([p('anticipo'), p('parcial')], { USD: 5, MXN: 0 }, false), 'pagos_parciales');
  assert.equal(estatusFinanciero([p('anticipo'), p('liquidacion')], { USD: 0, MXN: 0 }, false), 'pagos_parciales');
  assert.equal(estatusFinanciero([p('anticipo'), p('liquidacion')], { USD: 0, MXN: 0 }, true), 'liquidada');
  assert.equal(estatusFinanciero([p('anticipo')], { USD: 0, MXN: 10 }, true), 'anticipo_recibido');
  assert.equal(dinero(9431.25, 'USD'), '$9,431.25 USD');
});
