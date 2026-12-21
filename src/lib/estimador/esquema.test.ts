import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ESQUEMA_RESPUESTA, validarRespuesta, type FotoIA, type RespuestaIA } from './esquema';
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
