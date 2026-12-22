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

test('anticipo sugerido: 15 % de cada especie (o monto fijo si se configura)', async () => {
  const { anticipoSugerido, textoAnticipo } = await import('../cuenta/motor.ts');
  const { cuentaDeReservacion } = await import('./calculo.ts');
  const dos = { ...r, especies: [{ especie: 'oryx_cimitarra', cantidad: 1, objetivo: null, notas: '' }, { especie: 'venado', cantidad: 1, objetivo: 150 * 8, notas: '' }] };
  const a = anticipoSugerido(cuentaDeReservacion(dos, TARIFAS_INICIALES, []), TARIFAS_INICIALES);
  assert.equal(a.modo, 'porcentaje');
  assert.deepEqual(a.detalle.map((d) => d.anticipo), [525, 600]);
  assert.equal(a.importe, 1125);
  assert.equal(textoAnticipo(a), '15% de cada animal: Oryx cimitarra $525.00 USD, Venado cola blanca $600.00 USD');
  const fijo = { ...TARIFAS_INICIALES, anticipo_modo: 'fijo' as const, anticipo_por_ejemplar: 1500 };
  assert.equal(anticipoSugerido(cuentaDeReservacion(dos, fijo, []), fijo).importe, 3000);
});

test('saldo a favor: los pagos se netean contra toda la cuenta', async () => {
  const { calcularCuenta } = await import('../cuenta/motor.ts');
  // El caso de la ficha: no cazó, cazador y acompañante 2 noches (150 + 175) × 2 = 650 + 50 de servicio = 700.
  const base = { cazadores: 1, noches_cazador: 2, acompanantes: 1, noches_acompanante: 2, ninos: 0, noches_nino: 0, otros: [], descuentos: [] };
  const servicios = [{ nombre: 'Descopinado', precio: 50, moneda: 'USD' as const, cantidad: 1 }];
  const anticipo = [{ importe: 750, moneda: 'USD' as const, aplica_a: 'USD' as const, tipo_cambio: null, concepto: 'anticipo' }];
  const venado = { especie: 'venado', puntuacion: null, objetivo: 150 * 8, cobrar: false };
  const c = calcularCuenta({ ...base, servicios, pagos: anticipo, animales: [venado] }, TARIFAS_INICIALES);
  assert.equal(c.total.USD, 700);
  assert.equal(c.saldo.USD, -50);
  assert.equal(c.favor, 50);
  // Si cazó, el anticipo también se aplica y no queda nada a favor.
  const cazo = calcularCuenta({ ...base, servicios, pagos: anticipo, animales: [{ ...venado, cobrar: true }] }, TARIFAS_INICIALES);
  assert.equal(cazo.favor, 0);
  assert.equal(cazo.saldo.USD, 3000 + 700 - 750);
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
