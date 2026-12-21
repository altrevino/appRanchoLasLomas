import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calcularCuenta, dinero, precioVenado, pulgadasRedondeadas, TARIFAS_INICIALES as T } from './calculo';

test('redondeo de pulgadas: hasta 4/8 baja, más sube', () => {
  assert.equal(pulgadasRedondeadas(152 * 8 + 4), 152);
  assert.equal(pulgadasRedondeadas(152 * 8 + 5), 153);
  assert.equal(pulgadasRedondeadas(152 * 8), 152);
});

test('precio del venado', () => {
  assert.equal(precioVenado(130 * 8, T).precio, 3000); // abajo de 140
  assert.equal(precioVenado(140 * 8 + 4, T).precio, 3000); // 140 4/8 → 140
  assert.equal(precioVenado(140 * 8 + 5, T).precio, 3100); // 140 5/8 → 141
  assert.equal(precioVenado(152 * 8 + 6, T).precio, 4300); // 152 6/8 → 153 → 13 × 100
  // Arriba de 200: cada pulgada adicional a 125
  assert.equal(precioVenado(200 * 8 + 4, T).precio, 3000 + 60 * 100); // 200 4/8 → 200
  assert.equal(precioVenado(200 * 8 + 5, T).precio, 3000 + 60 * 100 + 125); // 200 5/8 → 201
  assert.equal(precioVenado(210 * 8, T).precio, 3000 + 60 * 100 + 10 * 125);
  const v = precioVenado(210 * 8, T);
  assert.equal(v.extra, 60);
  assert.equal(v.extraPremium, 10);
  // Tarifas guardadas antes del tramo premium: sin cambio de precio
  const viejas = { ...T } as Partial<typeof T>;
  delete viejas.venado_premium_desde;
  delete viejas.venado_pulgada_premium;
  assert.equal(precioVenado(210 * 8, viejas as typeof T).precio, 3000 + 70 * 100);
  // Umbral premium por debajo de la base: todo lo de arriba de la base es premium
  assert.equal(precioVenado(150 * 8, { ...T, venado_premium_desde: 100 }).precio, 3000 + 10 * 125);
});

test('cuenta completa con pesos y dólares', () => {
  const c = calcularCuenta(
    {
      dias_cazador: 2,
      invitados: 1,
      dias_invitado: 2,
      animales: [
        { especie: 'venado', medicion_id: null, puntuacion: 152 * 8 + 6 },
        { especie: 'oryx_cimitarra', medicion_id: null, puntuacion: null },
      ],
      otros: [{ concepto: 'Taxidermia', monto: 2000, moneda: 'MXN' }],
      anticipo: 40000,
      anticipo_moneda: 'MXN',
      tipo_cambio: 20,
    },
    T,
  );
  assert.equal(c.cuotaCazador, 300);
  assert.equal(c.cuotaInvitados, 350);
  assert.deepEqual(c.animales, [4300, 3500]);
  assert.deepEqual(c.otros, [100]);
  assert.equal(c.totalUsd, 8550);
  assert.equal(c.totalMxn, 171000);
  assert.equal(c.anticipoUsd, 2000);
  assert.equal(c.saldoUsd, 6550);
  assert.equal(c.saldoMxn, 131000);
  assert.equal(dinero(c.saldoMxn, 'MXN'), '$131,000.00 MXN');
});
