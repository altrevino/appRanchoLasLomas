import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cuentaDeFicha, folioSalida, TARIFAS_INICIALES as T, type Ficha } from './calculo';

const ficha = (f: Partial<Ficha>): Ficha => ({
  dias_cazador: 2, invitados: 0, dias_invitado: 0, animales: [], otros: [], anticipo: 0, anticipo_moneda: 'USD', tipo_cambio: 20, ...f,
});

test('ficha: animales no cazados no se cobran; impactados sí', () => {
  const c = cuentaDeFicha(
    ficha({
      animales: [
        { especie: 'venado', medicion_id: null, puntuacion: 170 * 8, objetivo: 170 * 8, estado: 'no_cazado' },
        { especie: 'venado', medicion_id: null, puntuacion: 160 * 8, objetivo: 170 * 8, estado: 'impactado' },
        { especie: 'venado', medicion_id: null, puntuacion: 178 * 8 },
      ],
    }),
    T,
    [],
  );
  assert.deepEqual(c.lineas.filter((l) => l.grupo === 'trofeo').map((l) => l.importe), [5000, 6800]);
});

test('ficha: pagos del expediente y anticipo de fichas anteriores', () => {
  const c = cuentaDeFicha(
    ficha({ anticipo: 4000, anticipo_moneda: 'MXN', servicios: [{ nombre: 'Descopinado', precio: 1000, moneda: 'MXN', cantidad: 1 }] }),
    T,
    [{ importe: 100, moneda: 'USD', aplica_a: 'USD', tipo_cambio: null }],
  );
  // 300 de estancia − 200 (4,000 MXN a 20) − 100
  assert.deepEqual(c.saldo, { USD: 0, MXN: 1000 });
  assert.equal(folioSalida(7), 'S-007');
});
