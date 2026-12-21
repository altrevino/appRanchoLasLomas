import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calcular, type Medidas } from '../mediciones/calculo';
import referencia from './referencia.json';

type Ejemplar = (typeof referencia.ejemplares)[number];

test('cada ejemplar con desglose suma exactamente su total oficial', () => {
  const conDesglose = referencia.ejemplares.filter((e: Ejemplar) => e.medidas);
  assert.equal(conDesglose.length, 6);
  for (const e of conDesglose) {
    const r = calcular(e.abertura, e.medidas as unknown as Medidas);
    assert.equal(r.bruta, e.bruta_oficial, `${e.id}: ${r.bruta / 8} contra ${e.bruta_oficial / 8}`);
  }
});

test('los totales coinciden con la tabla de estimación visual del rancho', () => {
  const fisica: Record<string, number> = {
    EJ01: 202.875, EJ02: 166, EJ03: 174.25, EJ05: 171.75, EJ06: 201.375,
    EJ07: 165.125, EJ08: 167, EJ09: 142.125, EJ10: 152.375,
  };
  for (const e of referencia.ejemplares) assert.equal(e.bruta_oficial / 8, fisica[e.id], e.id);
  // Error porcentual absoluto medio de referencia ≈ 5.49 %
  const mape =
    referencia.ejemplares.reduce((a, e) => a + Math.abs(e.estimacion_visual - e.bruta_oficial / 8) / (e.bruta_oficial / 8), 0) /
    referencia.ejemplares.length;
  assert.equal(Math.round(mape * 10000) / 100, 5.49);
});
