/**
 * Contrato con el modelo de IA: esquema JSON de la respuesta e instrucciones.
 * Archivo SIN importaciones: lo usan la app y la función `estimador-ia` (Deno,
 * que no resuelve rutas sin extensión). La conversión a marcas vive en
 * interpretacion.ts. Cualquier cambio de texto o de forma sube su versión.
 *
 * La IA solo DETECTA y CLASIFICA en píxeles. No mide en pulgadas ni puntúa.
 */
// Copias locales de tipos.ts (mismos literales) para no importar nada.
type Estado = 'observado' | 'estimado' | 'no_observable';
type Lado = 'd' | 'i';
type Perspectiva = 'frontal' | 'lateral_derecha' | 'lateral_izquierda' | 'oblicua' | 'otra';

export const VERSION_ESQUEMA = 'e1';
export const VERSION_PROMPT = 'p1';

const punto = {
  type: 'object',
  properties: { x: { type: 'number' }, y: { type: 'number' } },
  required: ['x', 'y'],
  additionalProperties: false,
} as const;
const puntoONulo = { anyOf: [punto, { type: 'null' }] } as const;
const estado = { type: 'string', enum: ['observado', 'estimado', 'no_observable'] } as const;
const lado = { type: 'string', enum: ['d', 'i'] } as const;
const obj = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const referenciaPunto = obj({ punto: puntoONulo, estado });
const referenciaOreja = obj({ base: puntoONulo, punta: puntoONulo, estado });

export const ESQUEMA_RESPUESTA = obj({
  fotos: {
    type: 'array',
    items: obj({
      indice: { type: 'integer' },
      perspectiva: { type: 'string', enum: ['frontal', 'lateral_derecha', 'lateral_izquierda', 'oblicua', 'otra'] },
      confianza_perspectiva: { type: 'number' },
      referencias: obj({
        ojo_derecho: referenciaPunto,
        ojo_izquierdo: referenciaPunto,
        oreja_derecha: referenciaOreja,
        oreja_izquierda: referenciaOreja,
        base_asta_derecha: referenciaPunto,
        base_asta_izquierda: referenciaPunto,
      }),
      astas: {
        type: 'array',
        items: obj({
          lado,
          viga: obj({ puntos: { type: 'array', items: punto }, estado, confianza: { type: 'number' } }),
          puntas: {
            type: 'array',
            items: obj({
              clasificacion: { type: 'string', enum: ['tipica', 'atipica'] },
              g: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
              base: puntoONulo,
              curva: { type: 'array', items: punto },
              punta: puntoONulo,
              estado,
              confianza: { type: 'number' },
              nota: { type: 'string' },
            }),
          },
          circunferencias: {
            type: 'array',
            items: obj({ h: { type: 'integer' }, borde_a: puntoONulo, borde_b: puntoONulo, estado }),
          },
        }),
      },
      abertura: obj({ a: puntoONulo, b: puntoONulo, estado }),
      notas: { type: 'string' },
    }),
  },
  conteo: obj({
    puntas_derecha: { type: 'integer' },
    puntas_izquierda: { type: 'integer' },
    atipicas_derecha: { type: 'integer' },
    atipicas_izquierda: { type: 'integer' },
  }),
  advertencias: { type: 'array', items: { type: 'string' } },
});

export const INSTRUCCIONES = `You analyze photographs of a single white-tailed deer (Odocoileus virginianus) to locate the anatomical landmarks and antler components needed for a Boone and Crockett (B&C) gross score. You only detect and classify, in pixel coordinates. You never estimate inches or scores.

All photos show the same animal. Most are trophy photos with the hunter holding the antlers.

Coordinates
- Give absolute pixel coordinates in each image as given to you: origin at the top-left corner, x to the right, y down. Each photo's width and height in pixels is stated before it.
- Left and right always mean the DEER's own left and right, never the viewer's. In a frontal view the deer's right antler appears on the viewer's left.

Perspective of each photo
- frontal: the face points at the camera. lateral_derecha / lateral_izquierda: the camera sees the deer's right / left side of the head. oblicua: in between. otra: anything else.

Anatomical references
- Eyes: center of each eye. Ears: base (where the ear meets the head, inner side) and tip. Antler bases: center of each burr (pedicle) as seen.

Antler components (for each visible antler side)
- Main beam: points that follow the OUTER curve of the beam from the lower edge of the burr to the beam tip, in order. Use 6 to 20 points, denser where the beam bends. The beam tip is not a G point.
- Typical points G1, G2, G3...: points that grow from the top of the main beam in the normal pattern, numbered in order from the base outward (G1 is the brow tine). For each give its base (where it leaves the top edge of the beam), optional intermediate points along its curve, and its tip.
- Abnormal (atypical) points: any point that does not fit the typical pattern: points that grow from the side or bottom of the beam, from another point (forks), drop tines, kickers, stickers, or extra points out of the normal sequence. Give base, curve and tip like typical points, with g = null. Look for them carefully: missing abnormal points is the most common error in this ranch's past estimates. A projection counts as a point only if it is at least about one inch long and longer than its width at the base; report doubtful ones with estado "estimado" and explain in nota.
- When it is unclear whether a point is a typical G4/G5 or an abnormal point, explain the doubt in nota and lower confianza.
- Circumferences: H1 at the smallest place between the burr and G1; H2 between G1 and G2; H3 between G2 and G3; H4 between G3 and G4 (if there is no G4, halfway between G3 and the beam tip). Mark the two opposite edges of the beam at that place, across the beam (apparent width).
- Inside spread: the widest inside distance between the two main beams. Mark one point on the inner edge of each beam. Only meaningful in frontal or near-frontal views; otherwise estado "no_observable".

Visibility rules (critical)
- observado: fully visible. estimado: partly hidden, blurred or ambiguous; give your best coordinates. no_observable: not visible (hidden by a hand, the other antler, the head, the frame edge). For no_observable set coordinates to null and give no points. Never invent the position of something you cannot see.
- Do not confuse fingers, hands, rifles, branches or the background with antler points.

Output
- One entry per photo in "fotos", with indice matching the photo number (1, 2, 3...).
- In "conteo", give your best count of points per side for the whole animal (typical plus abnormal, counting the beam tip as one point, as on a score sheet), and the number of abnormal points per side.
- In "notas" and "advertencias" write short sentences in Spanish.`;

// ---------- Respuesta → marcas ----------

export interface PuntoIA {
  x: number;
  y: number;
}
export type PN = PuntoIA | null;
export interface PuntaIA {
  clasificacion: 'tipica' | 'atipica';
  g: number | null;
  base: PN;
  curva: PuntoIA[];
  punta: PN;
  estado: Estado;
  confianza: number;
  nota: string;
}
export interface FotoIA {
  indice: number;
  perspectiva: Perspectiva;
  confianza_perspectiva: number;
  referencias: {
    ojo_derecho: { punto: PN; estado: Estado };
    ojo_izquierdo: { punto: PN; estado: Estado };
    oreja_derecha: { base: PN; punta: PN; estado: Estado };
    oreja_izquierda: { base: PN; punta: PN; estado: Estado };
    base_asta_derecha: { punto: PN; estado: Estado };
    base_asta_izquierda: { punto: PN; estado: Estado };
  };
  astas: {
    lado: Lado;
    viga: { puntos: PuntoIA[]; estado: Estado; confianza: number };
    puntas: PuntaIA[];
    circunferencias: { h: number; borde_a: PN; borde_b: PN; estado: Estado }[];
  }[];
  abertura: { a: PN; b: PN; estado: Estado };
  notas: string;
}
export interface RespuestaIA {
  fotos: FotoIA[];
  conteo: { puntas_derecha: number; puntas_izquierda: number; atipicas_derecha: number; atipicas_izquierda: number };
  advertencias: string[];
}

const PERSPECTIVAS_VALIDAS = new Set(['frontal', 'lateral_derecha', 'lateral_izquierda', 'oblicua', 'otra']);

/** Revisa la forma mínima de la respuesta (el esquema ya la garantiza en la API). Lanza si no sirve. */
export function validarRespuesta(x: unknown): RespuestaIA {
  const r = x as RespuestaIA;
  if (!r || !Array.isArray(r.fotos) || !r.conteo || !Array.isArray(r.advertencias)) throw new Error('Respuesta de IA incompleta');
  for (const f of r.fotos) {
    if (!Number.isInteger(f.indice) || !PERSPECTIVAS_VALIDAS.has(f.perspectiva) || !Array.isArray(f.astas) || !f.referencias || !f.abertura)
      throw new Error(`Foto ${f?.indice ?? '?'} de la IA con forma inválida`);
  }
  return r;
}
