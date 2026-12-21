import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calcularCuenta, TARIFAS_INICIALES, type Tarifas } from '../cuenta/motor.ts';
import { compararCuentas, cuentaDeReservacion, nochesFacturables, seEnciman, type DatosCuentaReservacion } from './calculo.ts';

const T: Tarifas = {
  ...TARIFAS_INICIALES,
  especies: [
    { clave: 'venado', nombre: 'Venado cola blanca', ingles: 'Whitetail Deer', tipo: 'venado_bc', categoria: 'trofeo', precio: 0 },
    { clave: 'pecari_collar', nombre: 'Pecarí de collar', ingles: 'Collared Peccary', tipo: 'fijo', categoria: 'nativa', precio: 150 },
  ],
};
const base: DatosCuentaReservacion = {
  llegada: '2027-01-08', // viernes
  salida: '2027-01-10', // domingo
  cazadores: 1,
  acompanantes: 1,
  ninos: 0,
  noches_facturables: null,
  especies: [{ especie: 'venado', cantidad: 1, objetivo: 161 * 8 }],
  servicios: [],
  otros: [],
  descuentos: [],
};
const anticipo = [{ importe: 1000, moneda: 'USD' as const, aplica_a: 'USD' as const, tipo_cambio: null }];

test('reservación de viernes a domingo: 2 noches, venado objetivo 161', () => {
  assert.equal(nochesFacturables(base), 2);
  const c = cuentaDeReservacion(base, T, anticipo);
  assert.equal(c.total.USD, 5750);
  assert.equal(c.saldo.USD, 4750);
});

test('noches facturables capturadas a mano y varios ejemplares', () => {
  const c = cuentaDeReservacion({ ...base, noches_facturables: 3, especies: [{ especie: 'pecari_collar', cantidad: 2, objetivo: null }] }, T, []);
  assert.equal(c.total.USD, 3 * 150 + 3 * 175 + 300);
});

test('estancias encimadas', () => {
  assert.ok(seEnciman({ llegada: '2027-01-08', salida: '2027-01-10' }, { llegada: '2027-01-09', salida: '2027-01-12' }));
  assert.ok(!seEnciman({ llegada: '2027-01-08', salida: '2027-01-10' }, { llegada: '2027-01-10', salida: '2027-01-12' }));
});

test('comparación reservación vs ficha', () => {
  const r = cuentaDeReservacion({ ...base, especies: [{ especie: 'venado', cantidad: 1, objetivo: 170 * 8 }] }, T, anticipo);
  const f = calcularCuenta(
    {
      cazadores: 1, noches_cazador: 2, acompanantes: 1, noches_acompanante: 2, ninos: 0, noches_nino: 0,
      animales: [{ especie: 'venado', puntuacion: 178 * 8 }],
      servicios: [{ nombre: 'Descopinado', precio: 1000, moneda: 'MXN', cantidad: 1 }],
      otros: [], descuentos: [], pagos: anticipo,
    },
    T,
  );
  const filas = compararCuentas(r, f);
  const saldo = filas.find((x) => x.concepto === 'Saldo')!;
  assert.deepEqual(saldo.reservacion, { USD: 5650, MXN: 0 });
  assert.deepEqual(saldo.ficha, { USD: 6450, MXN: 1000 });
  assert.deepEqual(filas.find((x) => x.concepto === 'Servicios adicionales')!.ficha, { USD: 0, MXN: 1000 });
});
