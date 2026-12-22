import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TARIFAS_INICIALES } from '../cuenta/motor.ts';
import { armarConfirmacion, fechaHoraMx, firmaSvg, validarTrazos, type ReservacionPortal } from './confirmacion.ts';

const r: ReservacionPortal = {
  folio: 'RLL-2027-001',
  cazador: 'Juan Pérez',
  estatus: 'confirmada',
  llegada: '2027-01-08',
  salida: '2027-01-11',
  cazadores: 1,
  acompanantes: 1,
  ninos: 0,
  noches_facturables: null,
  especies: [{ especie: 'venado', cantidad: 1, objetivo: 161 * 8, notas: '' }],
  servicios: [{ servicio_id: '1', nombre: 'Descopinado', precio: 1000, moneda: 'MXN', cantidad: 1 }],
  otros: [],
  descuentos: [],
  anticipo_acordado: 1500,
  anticipo_moneda: 'USD',
};

test('la copia de la confirmación trae costos por moneda y solo pagos vigentes', () => {
  const d = armarConfirmacion(r, TARIFAS_INICIALES, [
    { fecha: '2026-12-20', concepto: 'anticipo', importe: 1000, moneda: 'USD', aplica_a: 'USD', tipo_cambio: null, anulado: false },
    { fecha: '2026-12-20', concepto: 'parcial', importe: 999, moneda: 'USD', aplica_a: 'USD', tipo_cambio: null, anulado: true },
    { fecha: '2026-12-21', concepto: 'parcial', importe: 2000, moneda: 'MXN', aplica_a: 'USD', tipo_cambio: 20, anulado: false },
  ], '2026-12-21T18:00:00Z');
  assert.equal(d.dias, 4);
  assert.equal(d.noches, 3);
  assert.deepEqual(d.total, { USD: 6075, MXN: 1000 });
  assert.deepEqual(d.pagado, { USD: 1100, MXN: 0 });
  assert.deepEqual(d.saldo, { USD: 4975, MXN: 1000 });
  assert.equal(d.pagos.length, 2);
  assert.equal(d.pagos[0].concepto, 'Anticipo');
  assert.equal(d.especies[0].objetivo, '161 B&C');
  assert.equal(d.estatus, 'Confirmada');
});

test('una firma vacía, un punto o datos fuera del recuadro no son válidos', () => {
  assert.ok(validarTrazos(null));
  assert.ok(validarTrazos({ ancho: 300, alto: 170, trazos: [] }));
  assert.ok(validarTrazos({ ancho: 300, alto: 170, trazos: [[[10, 10]]] }));
  assert.ok(validarTrazos({ ancho: 300, alto: 170, trazos: [[[10, 10], [900, 10], [10, 20], [30, 40], [50, 60]]] }));
  assert.ok(validarTrazos({ ancho: 300, alto: 170, trazos: [[[10, 10], ['x', 10]]] }));
  const buena = { ancho: 300, alto: 170, trazos: [Array.from({ length: 30 }, (_, i) => [10 + i * 8, 80 + Math.sin(i) * 30] as [number, number])] };
  assert.equal(validarTrazos(buena), null);
  assert.match(firmaSvg(buena), /^<svg [^>]*viewBox="0 0 300 170"/);
});

test('fecha y hora en el centro de México', () => {
  assert.equal(fechaHoraMx('2026-12-21T18:05:00Z'), '21 de diciembre de 2026, 12:05 h (hora del centro de México)');
});

test('saldo único: dólares más pesos convertidos al tipo de cambio', async () => {
  const { saldoUnico } = await import('../cuenta/motor.ts');
  assert.deepEqual(saldoUnico({ USD: 8150, MXN: 2000 }, 18), { USD: 8261.11, MXN: 148700 });
  assert.deepEqual(saldoUnico({ USD: 0, MXN: 1800 }, 18), { USD: 100, MXN: 1800 });
  assert.equal(saldoUnico({ USD: 1, MXN: 1 }, 0), null);
});

test('el pago en pesos muestra la relación del FIX aplicado', async () => {
  const { textoConversion } = await import('../cuenta/motor.ts');
  assert.equal(
    textoConversion({ importe: 10000, moneda: 'MXN', aplica_a: 'USD', tipo_cambio: 19.9452, tc_fuente: 'FIX Banxico', tc_fecha: '2026-12-22' }),
    '$10,000.00 MXN ÷ 19.9452 (FIX Banxico 22/12/2026) = $501.37 USD',
  );
  assert.equal(textoConversion({ importe: 100, moneda: 'USD', aplica_a: 'USD', tipo_cambio: null }), null);
});

test('anticipo sugerido: USD 1,500 por ejemplar (términos) o 15 % de cada animal', async () => {
  const { anticipoSugerido, textoAnticipo } = await import('../cuenta/motor.ts');
  const { cuentaDeReservacion } = await import('./calculo.ts');
  const dos = { ...r, especies: [{ especie: 'oryx_cimitarra', cantidad: 1, objetivo: null, notas: '' }, { especie: 'venado', cantidad: 1, objetivo: 150 * 8, notas: '' }] };
  const fijo = anticipoSugerido(cuentaDeReservacion(dos, TARIFAS_INICIALES, []), TARIFAS_INICIALES);
  assert.equal(fijo.importe, 3000);
  assert.equal(textoAnticipo(fijo), '$1,500.00 USD por ejemplar: Oryx cimitarra $1,500.00 USD, Venado cola blanca $1,500.00 USD');
  const pct = { ...TARIFAS_INICIALES, anticipo_modo: 'porcentaje' as const };
  const a = anticipoSugerido(cuentaDeReservacion(dos, pct, []), pct);
  assert.deepEqual(a.detalle.map((d) => d.anticipo), [525, 600]);
  assert.equal(a.importe, 1125);
  assert.match(textoAnticipo(a), /^15% de cada animal: Oryx cimitarra \$525\.00 USD, Venado cola blanca \$600\.00 USD$/);
});

test('saldo a favor: el anticipo de un ejemplar no aprovechado no paga estancia', async () => {
  const { calcularCuenta } = await import('../cuenta/motor.ts');
  const base = { cazadores: 1, noches_cazador: 2, acompanantes: 0, noches_acompanante: 0, ninos: 0, noches_nino: 0, servicios: [], otros: [], descuentos: [] };
  const pagos = [{ importe: 3000, moneda: 'USD' as const, aplica_a: 'USD' as const, tipo_cambio: null, concepto: 'anticipo' }];
  // Dos contratados, uno cazado (oryx 3500) y uno no: 1500 a favor; estancia 300.
  const c = calcularCuenta({ ...base, pagos, animales: [{ especie: 'oryx_cimitarra', puntuacion: null }, { especie: 'venado', puntuacion: null, cobrar: false }] }, TARIFAS_INICIALES);
  assert.equal(c.total.USD, 3800);
  assert.equal(c.favor, 1500);
  assert.equal(c.saldo.USD, 3800 - 3000 + 1500);
  // Ninguno cazado: todo el anticipo queda a favor y la estancia se paga aparte.
  const n = calcularCuenta({ ...base, pagos, animales: [{ especie: 'venado', puntuacion: null, cobrar: false }, { especie: 'venado', puntuacion: null, cobrar: false }] }, TARIFAS_INICIALES);
  assert.equal(n.favor, 3000);
  assert.equal(n.saldo.USD, 300);
  // Anticipo de uno solo y uno cazado: cubre al cazado, nada a favor.
  const u = calcularCuenta({ ...base, pagos: [{ ...pagos[0], importe: 1500 }], animales: [{ especie: 'oryx_cimitarra', puntuacion: null }, { especie: 'venado', puntuacion: null, cobrar: false }] }, TARIFAS_INICIALES);
  assert.equal(u.favor, 0);
  // Los pagos que no son anticipo nunca se vuelven saldo a favor.
  const l = calcularCuenta({ ...base, pagos: [{ ...pagos[0], concepto: 'liquidacion' }], animales: [{ especie: 'venado', puntuacion: null, cobrar: false }] }, TARIFAS_INICIALES);
  assert.equal(l.favor, 0);
});

test('amigo: la estancia queda en $0 con la nota y lo demás se cobra', async () => {
  const { cuentaDeReservacion } = await import('./calculo.ts');
  const amigo = { ...r, exento_estancia: true, especies: [{ especie: 'oryx_cimitarra', cantidad: 1, objetivo: null, notas: '' }] };
  const c = cuentaDeReservacion(amigo, TARIFAS_INICIALES, []);
  const est = c.lineas.filter((l) => l.grupo === 'estancia');
  assert.ok(est.length > 0);
  assert.ok(est.every((l) => l.importe === 0 && l.unitario === 0 && /Exento \(amigo\)/.test(l.detalle ?? '')));
  assert.equal(c.total.USD, 3500);
});
