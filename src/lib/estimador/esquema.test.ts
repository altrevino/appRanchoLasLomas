import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ESQUEMA_RESPUESTA, normalizarRespuesta, validarRespuesta, type FotoIA, type RespuestaIA } from './esquema';
import { anotacionesDeRespuesta } from './interpretacion';

const nada = { punto: null, estado: 'no_observable' as const };
const foto = (extra: Partial<FotoIA> = {}): FotoIA => ({
  indice: 1,
  perspectiva: 'frontal',
  confianza_perspectiva: 0.9,
  referencias: {
    ojo_derecho: { punto: { x: 100, y: 200 }, estado: 'observado' },
    ojo_izquierdo: nada,
    oreja_derecha: { base: { x: 80, y: 150 }, punta: { x: 20, y: 90 }, estado: 'observado' },
    oreja_izquierda: { base: null, punta: null, estado: 'no_observable' },
    base_asta_derecha: nada,
    base_asta_izquierda: nada,
  },
  astas: [
    {
      lado: 'd',
      viga: { puntos: [{ x: 90, y: 120 }, { x: 60, y: 60 }, { x: 2000, y: 40 }], estado: 'observado', confianza: 0.8 },
      puntas: [
        { clasificacion: 'tipica', g: 1, base: { x: 80, y: 110 }, curva: [], punta: { x: 85, y: 80 }, estado: 'observado', confianza: 0.9, nota: '' },
        { clasificacion: 'tipica', g: 1, base: { x: 70, y: 90 }, curva: [], punta: { x: 72, y: 50 }, estado: 'estimado', confianza: 0.4, nota: 'G1 repetido' },
        { clasificacion: 'atipica', g: null, base: { x: 65, y: 100 }, curva: [{ x: 60, y: 110 }], punta: { x: 50, y: 130 }, estado: 'observado', confianza: 0.7, nota: 'punta hacia abajo' },
        { clasificacion: 'tipica', g: 3, base: null, curva: [], punta: null, estado: 'no_observable', confianza: 0.2, nota: 'tapada por la mano' },
      ],
      circunferencias: [
        { h: 1, borde_a: { x: 88, y: 118 }, borde_b: { x: 96, y: 116 }, estado: 'observado' },
        { h: 7, borde_a: { x: 1, y: 1 }, borde_b: { x: 2, y: 2 }, estado: 'observado' },
      ],
    },
  ],
  abertura: { a: null, b: null, estado: 'no_observable' },
  notas: '',
  ...extra,
});
const resp = (fotos: FotoIA[]): RespuestaIA => ({ fotos, conteo: { puntas_derecha: 5, puntas_izquierda: 0, atipicas_derecha: 1, atipicas_izquierda: 0 }, advertencias: [] });

test('la respuesta de la IA se convierte en marcas sin inventar coordenadas', () => {
  const [a] = anotacionesDeRespuesta(resp([foto()]), [{ id: 'foto-0001', ancho: 1536, alto: 1152 }]);
  assert.equal(a.perspectiva, 'frontal');
  assert.equal(a.perspectivaOrigen, 'ia');
  const por = (tipo: string, lado?: string, indice?: number) => a.marcas.filter((m) => m.tipo === tipo && (lado == null || m.lado === lado) && (indice == null || m.indice === indice));
  assert.deepEqual(por('ojo', 'd')[0].puntos, [{ x: 100, y: 200 }]);
  // Lo no observable no lleva puntos.
  assert.equal(por('ojo', 'i')[0].estado, 'no_observable');
  assert.equal(por('ojo', 'i')[0].puntos.length, 0);
  assert.equal(por('oreja', 'i')[0].puntos.length, 0);
  // Coordenadas fuera de la imagen se recortan al borde.
  assert.equal(por('viga', 'd')[0].puntos[2].x, 1536);
  // Un G repetido pasa a atípica para revisión, y la atípica conserva su curva.
  assert.equal(por('g', 'd', 1).length, 1);
  assert.equal(por('ap', 'd').length, 2);
  assert.equal(por('ap', 'd', 2)[0].puntos.length, 3);
  // El G3 tapado queda como no observable (cuenta como faltante).
  assert.equal(por('g', 'd', 3)[0].estado, 'no_observable');
  // H fuera de 1..4 se descarta.
  assert.equal(por('h', 'd').length, 1);
  assert.equal(por('abertura')[0].estado, 'no_observable');
  assert.ok(a.marcas.every((m) => m.origen === 'ia'));
  assert.equal(new Set(a.marcas.map((m) => m.id)).size, a.marcas.length);
});

test('las fotos sin respuesta quedan vacías y la forma se valida', () => {
  const as = anotacionesDeRespuesta(resp([foto()]), [{ id: 'a', ancho: 10, alto: 10 }, { id: 'b', ancho: 10, alto: 10 }]);
  assert.equal(as[1].marcas.length, 0);
  assert.equal(as[1].perspectiva, 'otra');
  assert.throws(() => validarRespuesta({ fotos: 'x' }));
  assert.throws(() => validarRespuesta(resp([{ ...foto(), perspectiva: 'arriba' as never }])));
  assert.doesNotThrow(() => validarRespuesta(resp([foto()])));
});

test('el esquema cumple las reglas de salida estructurada', () => {
  const revisar = (n: unknown, ruta: string): void => {
    if (!n || typeof n !== 'object') return;
    const o = n as Record<string, unknown>;
    if (o.type === 'object') {
      assert.equal(o.additionalProperties, false, ruta);
      assert.deepEqual([...(o.required as string[])].sort(), Object.keys(o.properties as object).sort(), ruta);
    }
    for (const k of ['minimum', 'maximum', 'minLength', 'maxLength', 'multipleOf']) assert.ok(!(k in o), `${ruta}: ${k}`);
    for (const [k, v] of Object.entries(o)) revisar(v, `${ruta}.${k}`);
  };
  revisar(ESQUEMA_RESPUESTA, 'raiz');
});

test('normalizarRespuesta pasa puntos [x, y] y g = 0 a la forma interna', () => {
  const crudo = {
    fotos: [
      {
        indice: 1,
        perspectiva: 'frontal',
        confianza_perspectiva: 0.9,
        referencias: {
          ojo_derecho: { punto: [10, 20], estado: 'observado' },
          ojo_izquierdo: { punto: [], estado: 'no_observable' },
          oreja_derecha: { base: [1, 2], punta: [3, 4], estado: 'observado' },
          oreja_izquierda: { base: [], punta: [], estado: 'no_observable' },
          base_asta_derecha: { punto: [5, 6], estado: 'observado' },
          base_asta_izquierda: { punto: [7], estado: 'estimado' },
        },
        astas: [
          {
            lado: 'd',
            viga: { puntos: [[1, 1], [2, 2], []], estado: 'observado', confianza: 1 },
            puntas: [{ clasificacion: 'atipica', g: 0, base: [1, 1], curva: [[2, 2]], punta: [3, 3], estado: 'observado', confianza: 1, nota: '' }],
            circunferencias: [{ h: 1, borde_a: [1, 1], borde_b: [2, 2], estado: 'observado' }],
          },
        ],
        abertura: { a: [], b: [], estado: 'no_observable' },
        notas: '',
      },
    ],
    conteo: { puntas_derecha: 1, puntas_izquierda: 0, atipicas_derecha: 1, atipicas_izquierda: 0 },
    advertencias: [],
  };
  const r = normalizarRespuesta(crudo);
  const f = r.fotos[0];
  assert.deepEqual(f.referencias.ojo_derecho.punto, { x: 10, y: 20 });
  assert.equal(f.referencias.ojo_izquierdo.punto, null);
  assert.equal(f.referencias.base_asta_izquierda.punto, null);
  assert.deepEqual(f.astas[0].viga.puntos, [{ x: 1, y: 1 }, { x: 2, y: 2 }]);
  assert.equal(f.astas[0].puntas[0].g, null);
  assert.deepEqual(f.astas[0].puntas[0].curva, [{ x: 2, y: 2 }]);
  assert.equal(f.abertura.a, null);
  // Idempotente
  assert.deepEqual(normalizarRespuesta(r), r);
});

test('normalizarRespuesta convierte el formato plano e3', () => {
  const plano = {
    fotos: [
      {
        indice: 1,
        perspectiva: 'frontal',
        confianza_perspectiva: 0.8,
        marcas: [
          { tipo: 'ojo', lado: 'd', indice: 0, estado: 'observado', confianza: 1, puntos: [[10, 20]], nota: '' },
          { tipo: 'oreja', lado: 'i', indice: 0, estado: 'observado', confianza: 1, puntos: [[1, 2], [3, 4]], nota: '' },
          { tipo: 'viga', lado: 'd', indice: 0, estado: 'observado', confianza: 0.9, puntos: [[0, 0], [5, 5], [9, 9]], nota: '' },
          { tipo: 'punta_tipica', lado: 'd', indice: 2, estado: 'observado', confianza: 0.9, puntos: [[1, 1], [2, 0], [3, -1]], nota: '' },
          { tipo: 'punta_atipica', lado: 'd', indice: 1, estado: 'estimado', confianza: 0.5, puntos: [[4, 4], [6, 8]], nota: 'gota' },
          { tipo: 'h', lado: 'd', indice: 1, estado: 'observado', confianza: 1, puntos: [[0, 1], [2, 1]], nota: '' },
          { tipo: 'abertura', lado: 'n', indice: 0, estado: 'no_observable', confianza: 0, puntos: [], nota: '' },
        ],
        notas: 'ok',
      },
    ],
    conteo: { puntas_derecha: 4, puntas_izquierda: 0, atipicas_derecha: 1, atipicas_izquierda: 0 },
    advertencias: [],
  };
  const f = normalizarRespuesta(plano).fotos[0];
  assert.deepEqual(f.referencias.ojo_derecho, { punto: { x: 10, y: 20 }, estado: 'observado' });
  assert.equal(f.referencias.ojo_izquierdo.estado, 'no_observable');
  assert.deepEqual(f.referencias.oreja_izquierda.punta, { x: 3, y: 4 });
  assert.equal(f.astas.length, 1);
  const d = f.astas[0];
  assert.equal(d.viga.puntos.length, 3);
  assert.deepEqual(d.puntas[0], { clasificacion: 'tipica', g: 2, base: { x: 1, y: 1 }, curva: [{ x: 2, y: 0 }], punta: { x: 3, y: -1 }, estado: 'observado', confianza: 0.9, nota: '' });
  assert.equal(d.puntas[1].g, null);
  assert.equal(d.circunferencias[0].h, 1);
  assert.equal(f.abertura.a, null);
  const marcas = anotacionesDeRespuesta(normalizarRespuesta(plano), [{ id: 'f1', ancho: 100, alto: 100 }])[0].marcas;
  assert.ok(marcas.some((m) => m.tipo === 'ap' && m.nota === 'gota'));
  assert.ok(marcas.some((m) => m.tipo === 'g' && m.indice === 2));
});
