import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Medidas } from '../mediciones/calculo';
import { CONFIG_INICIAL, compararConFisica, estimar, medirFoto } from './bc';
import { combinar, escalaAnatomica, escalaPorMedida, REFERENCIAS_INICIALES, type Calibracion } from './calibracion';
import { largo, redondeoPar, tamanoParaModelo, tokensImagen } from './geometria';
import referencia from './referencia.json';
import type { AnotacionFoto, Marca } from './tipos';

const cerca = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);

test('tamaño para el modelo coincide con los ejemplos documentados', () => {
  const estandar = { ladoMax: 1568, tokensMax: 1568 };
  assert.deepEqual(tamanoParaModelo(1920, 1080, estandar), { ancho: 1456, alto: 819 });
  assert.deepEqual(tamanoParaModelo(1075, 1520, estandar), { ancho: 924, alto: 1307 });
  // Las fotos del juego de referencia (1536 px) ya caben en el límite alto: no se reducen.
  assert.deepEqual(tamanoParaModelo(1536, 1152), { ancho: 1536, alto: 1152 });
  const grande = tamanoParaModelo(4032, 3024);
  assert.ok(tokensImagen(grande.ancho, grande.alto) <= 4784 && grande.ancho <= 2576);
  assert.equal(redondeoPar(2.5), 2);
  assert.equal(redondeoPar(3.5), 4);
});

test('largo de una línea quebrada', () => {
  cerca(largo([{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 3, y: 10 }]), 11);
  assert.equal(largo([{ x: 1, y: 1 }]), 0);
});

// Escala exacta de 1/100 de pulgada por píxel y sin error, para reproducir fichas físicas.
const exacta = (fotoId: string): Calibracion => ({ fotoId, fuente: 'referencia', clave: 'prueba', descripcion: '', pulgadasPorPx: 0.01, errorRelativo: 0 });
let n = 0;
const linea = (tipo: Marca['tipo'], pulgadas: number, extra: Partial<Marca> = {}): Marca => ({
  id: `m${++n}`,
  tipo,
  // Línea en dos tramos (3-4-5) para probar el largo de líneas quebradas.
  puntos: [{ x: 0, y: 0 }, { x: pulgadas * 60, y: 0 }, { x: pulgadas * 60, y: pulgadas * 40 }].slice(0, tipo === 'h' || tipo === 'abertura' ? 2 : 3).map((p, i, arr) =>
    arr.length === 2 && i === 1 ? { x: pulgadas * 100, y: 0 } : p,
  ),
  estado: 'observado',
  origen: 'usuario',
  ...extra,
});

/** Convierte una ficha física en marcas sintéticas exactas. */
function anotar(fotoId: string, abertura: number, m: Medidas): AnotacionFoto {
  const marcas: Marca[] = [linea('abertura', abertura / 8)];
  for (const lado of ['d', 'i'] as const) {
    if (m.viga[lado] != null) marcas.push(linea('viga', m.viga[lado]! / 8, { lado }));
    m.g.forEach((p, j) => p[lado] != null && marcas.push(linea('g', p[lado]! / 8, { lado, indice: j + 1 })));
    // H se mide como ancho: π × ancho = circunferencia.
    m.h.forEach((p, j) => p[lado] != null && marcas.push(linea('h', p[lado]! / 8 / Math.PI, { lado, indice: j + 1 })));
    m.ap.forEach((p, j) => p[lado] != null && marcas.push(linea('ap', p[lado]! / 8, { lado, indice: j + 1 })));
  }
  return { fotoId, ancho: 3000, alto: 3000, perspectiva: 'lateral_derecha', perspectivaOrigen: 'usuario', marcas };
}

test('con marcas exactas, el estimador reproduce cada ficha física del juego de referencia', () => {
  for (const e of referencia.ejemplares.filter((x) => x.medidas)) {
    const a = anotar('f1', e.abertura!, e.medidas as unknown as Medidas);
    const r = estimar([a], new Map([['f1', exacta('f1')]]));
    assert.equal(r.bruta, e.bruta_oficial, e.id);
    assert.equal(r.incompleta, false, `${e.id}: ${r.faltantes.join(',')}`);
    const c = compararConFisica(r, e.abertura, e.medidas as unknown as Medidas);
    assert.equal(c.bruta.error, 0, e.id);
    assert.ok(c.componentes.every((x) => x.error === 0 || x.error === null), e.id);
  }
});

test('el rango contiene la puntual y el escorzo solo amplía hacia arriba', () => {
  const a: AnotacionFoto = { ...anotar('f1', 144, { viga: { d: 184, i: 184 }, g: [], h: [{ d: 32, i: 32 }, { d: 32, i: 32 }, { d: 32, i: 32 }, { d: 32, i: 32 }], ap: [] }), perspectiva: 'frontal' };
  const cal: Calibracion = { ...exacta('f1'), errorRelativo: 0.1 };
  const ms = medirFoto(a, cal);
  const viga = ms.find((m) => m.tipo === 'viga')!;
  cerca(viga.valor, 23);
  // max = valor × (1 + z·0.1 + error de píxeles) × 1.35 (frontal)
  const errPx = (3 * Math.SQRT2) / 2300;
  cerca(viga.max, 23 * (1 + 1.645 * 0.1 + errPx) * 1.35, 1e-9);
  cerca(viga.min, 23 * (1 - 1.645 * 0.1 - errPx), 1e-9);
  const r = estimar([a], new Map([['f1', cal]]));
  assert.ok(r.brutaMin <= r.bruta / 8 && r.bruta / 8 <= r.brutaMax);
});

test('no se inventan componentes: lo no observable queda como faltante y la bruta es un mínimo', () => {
  const a = anotar('f1', 144, { viga: { d: 184, i: null }, g: [], h: [], ap: [] });
  a.marcas.push(linea('g', 5, { lado: 'i', indice: 2, estado: 'no_observable' }));
  const r = estimar([a], new Map([['f1', exacta('f1')]]));
  assert.equal(r.incompleta, true);
  assert.ok(r.faltantes.includes('viga_i'));
  assert.ok(r.faltantes.includes('g2_i'));
  assert.ok(r.faltantes.includes('h1_d'));
  // Solo la viga derecha (23") y el crédito de abertura (18", menor que la viga).
  assert.equal(r.bruta, 184 + 144);
  assert.equal(r.medidas.viga.i, null);
});

test('sin escala no hay medida', () => {
  const a = anotar('f1', 144, { viga: { d: 184, i: 184 }, g: [], h: [], ap: [] });
  assert.equal(medirFoto(a, null).length, 0);
});

test('entre varias fotos se usa la proyección más larga de cada componente', () => {
  const corta = anotar('f1', 144, { viga: { d: 160, i: 184 }, g: [{ d: 40, i: 40 }], h: [], ap: [] });
  const larga = anotar('f2', 140, { viga: { d: 184, i: 176 }, g: [{ d: 48, i: 32 }], h: [], ap: [] });
  const r = estimar([corta, larga], new Map([['f1', exacta('f1')], ['f2', exacta('f2')]]));
  assert.equal(r.medidas.viga.d, 184);
  assert.equal(r.medidas.viga.i, 184);
  assert.equal(r.medidas.g[0].d, 48);
  assert.equal(r.medidas.g[0].i, 40);
  assert.equal(r.abertura, 142); // la abertura se promedia
});

test('una marca observada pesa más que una estimada del mismo componente', () => {
  const a = anotar('f1', 144, { viga: { d: 160, i: 160 }, g: [], h: [], ap: [] });
  const b = anotar('f2', 144, { viga: { d: 200, i: 200 }, g: [], h: [], ap: [] });
  b.marcas.forEach((m) => (m.estado = 'estimado'));
  const r = estimar([a, b], new Map([['f1', exacta('f1')], ['f2', exacta('f2')]]));
  assert.equal(r.medidas.viga.d, 160);
});

test('calibración con medida conocida y anatómica', () => {
  const ref: Marca = { id: 'r', tipo: 'referencia', puntos: [{ x: 0, y: 0 }, { x: 600, y: 0 }], estado: 'observado', origen: 'usuario' };
  const c = escalaPorMedida('f1', ref, 24, 0.25)!;
  cerca(c.pulgadasPorPx, 0.04);
  cerca(c.errorRelativo, Math.hypot(0.25 / 24, (3 * Math.SQRT2) / 600));
  const a: AnotacionFoto = {
    fotoId: 'f1', ancho: 1000, alto: 1000, perspectiva: 'frontal', perspectivaOrigen: 'usuario',
    marcas: [
      { id: 'o1', tipo: 'oreja', lado: 'd', puntos: [{ x: 0, y: 0 }, { x: 0, y: 130 }], estado: 'observado', origen: 'ia' },
      { id: 'o2', tipo: 'oreja', lado: 'i', puntos: [{ x: 400, y: 0 }, { x: 400, y: 120 }], estado: 'observado', origen: 'ia' },
    ],
  };
  const oreja = escalaAnatomica(a, REFERENCIAS_INICIALES[0])!;
  cerca(oreja.pulgadasPorPx, 6.5 / 130); // la oreja más larga
  const puntas = escalaAnatomica(a, REFERENCIAS_INICIALES[1])!;
  cerca(puntas.pulgadasPorPx, 16 / Math.hypot(400, 10)); // punta a punta: (0,130) a (400,120)
  // La separación de puntas no aplica a fotos laterales.
  assert.equal(escalaAnatomica({ ...a, perspectiva: 'lateral_derecha' }, REFERENCIAS_INICIALES[1]), null);
  const comb = combinar('f1', [oreja, puntas])!;
  assert.ok(comb.errorRelativo < Math.min(oreja.errorRelativo, puntas.errorRelativo));
  assert.ok(comb.pulgadasPorPx > Math.min(oreja.pulgadasPorPx, puntas.pulgadasPorPx));
  assert.ok(comb.pulgadasPorPx < Math.max(oreja.pulgadasPorPx, puntas.pulgadasPorPx));
});

test('la configuración no aplica factores de corrección a la puntual', () => {
  const a = { ...anotar('f1', 144, { viga: { d: 184, i: 184 }, g: [{ d: 80, i: 80 }], h: [], ap: [] }), perspectiva: 'frontal' as const };
  const ms = medirFoto(a, exacta('f1'), CONFIG_INICIAL);
  for (const m of ms) if (m.tipo !== 'h') cerca(m.valor * 8, Math.round(m.valor * 8), 1e-6);
});
