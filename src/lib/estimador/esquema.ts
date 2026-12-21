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

export const VERSION_ESQUEMA = 'e3';
export const VERSION_PROMPT = 'p3';

// Formato plano: por foto, una sola lista de marcas con un único tipo de objeto.
// La gramática compilada del esquema estricto tiene un límite de tamaño; objetos
// anidados distintos y uniones (anyOf/null) lo agotan. Un punto es [x, y].
const obj = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

export const TIPOS_IA = ['viga', 'punta_tipica', 'punta_atipica', 'h', 'abertura', 'ojo', 'oreja', 'base_asta'] as const;

export const ESQUEMA_RESPUESTA = obj({
  fotos: {
    type: 'array',
    items: obj({
      indice: { type: 'integer' },
      perspectiva: { type: 'string', enum: ['frontal', 'lateral_derecha', 'lateral_izquierda', 'oblicua', 'otra'] },
      confianza_perspectiva: { type: 'number' },
      marcas: {
        type: 'array',
        items: obj({
          tipo: { type: 'string', enum: [...TIPOS_IA] },
          lado: { type: 'string', enum: ['d', 'i', 'n'] },
          indice: { type: 'integer' },
          estado: { type: 'string', enum: ['observado', 'estimado', 'no_observable'] },
          confianza: { type: 'number' },
          puntos: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
          nota: { type: 'string' },
        }),
      },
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
- Every point is an array [x, y] of two numbers.
- Left and right always mean the DEER's own left and right, never the viewer's. In a frontal view the deer's right antler appears on the viewer's left.

Perspective of each photo
- frontal: the face points at the camera. lateral_derecha / lateral_izquierda: the camera sees the deer's right / left side of the head. oblicua: in between. otra: anything else.

Anatomical references
- Eyes: center of each eye. Ears: base (where the ear meets the head, inner side) and tip. Antler bases: center of each burr (pedicle) as seen.

Antler components (for each visible antler side)
- Main beam: points that follow the OUTER curve of the beam from the lower edge of the burr to the beam tip, in order. Use 6 to 20 points, denser where the beam bends. The beam tip is not a G point.
- Typical points G1, G2, G3...: points that grow from the top of the main beam in the normal pattern, numbered in order from the base outward (G1 is the brow tine). For each give its base (where it leaves the top edge of the beam), optional intermediate points along its curve, and its tip.
- Abnormal (atypical) points: any point that does not fit the typical pattern: points that grow from the side or bottom of the beam, from another point (forks), drop tines, kickers, stickers, or extra points out of the normal sequence. Report them as punta_atipica, with base, curve and tip like typical points. Look for them carefully: missing abnormal points is the most common error in this ranch's past estimates. A projection counts as a point only if it is at least about one inch long and longer than its width at the base; report doubtful ones with estado "estimado" and explain in nota.
- When it is unclear whether a point is a typical G4/G5 or an abnormal point, explain the doubt in nota and lower confianza.
- Circumferences: H1 at the smallest place between the burr and G1; H2 between G1 and G2; H3 between G2 and G3; H4 between G3 and G4 (if there is no G4, halfway between G3 and the beam tip). Mark the two opposite edges of the beam at that place, across the beam (apparent width).
- Inside spread: the widest inside distance between the two main beams. Mark one point on the inner edge of each beam. Only meaningful in frontal or near-frontal views; otherwise estado "no_observable".

Visibility rules (critical)
- observado: fully visible. estimado: partly hidden, blurred or ambiguous; give your best coordinates. no_observable: not visible (hidden by a hand, the other antler, the head, the frame edge). For no_observable give an empty puntos list. Never invent the position of something you cannot see. Never invent the position of something you cannot see.
- Do not confuse fingers, hands, rifles, branches or the background with antler points.

Output format: for each photo, one flat list "marcas". Each marca has tipo, lado ("d" deer's right, "i" deer's left, "n" for abertura), indice, estado, confianza (0 to 1), puntos and nota.
- ojo: one point (eye center). indice 0.
- oreja: two points, base then tip. indice 0.
- base_asta: one point (burr center). indice 0.
- viga: main beam points, burr to tip, in order. indice 0.
- punta_tipica: typical point; indice = its G number (1 for G1...). Points: base, optional intermediate curve points, tip.
- punta_atipica: abnormal point; indice = 1, 2, 3... per side. Same points as a typical point.
- h: circumference; indice 1 to 4 (H1...H4). Two points: the two opposite edges across the beam.
- abertura: inside spread; lado "n", indice 0. Two points: inner edge of each beam.
- Report every expected element of each photo (both eyes, both ears, both burrs, both beams, H1 to H4 on each side, the inside spread, every point), using estado no_observable with empty puntos when it is not visible.
- One entry per photo in "fotos", with indice matching the photo number (1, 2, 3...).
- In "conteo", give your best count of points per side for the whole animal (typical plus abnormal, counting the beam tip as one point, as on a score sheet), and the number of abnormal points per side.
- In "nota", "notas" and "advertencias" write short sentences in Spanish.`;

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

type Crudo = Record<string, unknown>;
const aPunto = (v: unknown): PN => {
  if (Array.isArray(v)) return v.length >= 2 && Number.isFinite(v[0]) && Number.isFinite(v[1]) ? { x: v[0], y: v[1] } : null;
  if (v && typeof v === 'object' && Number.isFinite((v as Crudo).x) && Number.isFinite((v as Crudo).y)) return { x: (v as PuntoIA).x, y: (v as PuntoIA).y };
  return null;
};
const aPuntos = (v: unknown): PuntoIA[] => (Array.isArray(v) ? v.map(aPunto).filter((p): p is PuntoIA => !!p) : []);

/**
 * Pasa la respuesta del modelo (puntos como [x, y], g = 0 en atípicas) a la forma
 * interna (puntos {x, y} o null, g null en atípicas) y la valida. Acepta también
 * la forma interna, así que es idempotente.
 */
export function normalizarRespuesta(x: unknown): RespuestaIA {
  const r = x as Crudo;
  if (!r || !Array.isArray(r.fotos)) throw new Error('Respuesta de IA incompleta');
  const fotos = (r.fotos as Crudo[]).map((f0) => {
    const f = Array.isArray(f0.marcas) ? desdePlano(f0) : f0;
    const ref = (f.referencias ?? {}) as Record<string, Crudo>;
    const rp = (k: string) => ({ punto: aPunto(ref[k]?.punto), estado: ref[k]?.estado as Estado });
    const ro = (k: string) => ({ base: aPunto(ref[k]?.base), punta: aPunto(ref[k]?.punta), estado: ref[k]?.estado as Estado });
    const ab = (f.abertura ?? {}) as Crudo;
    return {
      ...f,
      referencias: {
        ojo_derecho: rp('ojo_derecho'),
        ojo_izquierdo: rp('ojo_izquierdo'),
        oreja_derecha: ro('oreja_derecha'),
        oreja_izquierda: ro('oreja_izquierda'),
        base_asta_derecha: rp('base_asta_derecha'),
        base_asta_izquierda: rp('base_asta_izquierda'),
      },
      astas: Array.isArray(f.astas)
        ? (f.astas as Crudo[]).map((a) => {
            const viga = (a.viga ?? {}) as Crudo;
            return {
              ...a,
              viga: { ...viga, puntos: aPuntos(viga.puntos) },
              puntas: Array.isArray(a.puntas)
                ? (a.puntas as Crudo[]).map((p) => ({
                    ...p,
                    g: Number.isInteger(p.g) && (p.g as number) > 0 ? p.g : null,
                    base: aPunto(p.base),
                    curva: aPuntos(p.curva),
                    punta: aPunto(p.punta),
                  }))
                : [],
              circunferencias: Array.isArray(a.circunferencias)
                ? (a.circunferencias as Crudo[]).map((h) => ({ ...h, borde_a: aPunto(h.borde_a), borde_b: aPunto(h.borde_b) }))
                : [],
            };
          })
        : f.astas,
      abertura: { a: aPunto(ab.a), b: aPunto(ab.b), estado: ab.estado as Estado },
    };
  });
  return validarRespuesta({ ...r, fotos });
}

interface MarcaPlana {
  tipo: string;
  lado: string;
  indice: number;
  estado: Estado;
  confianza: number;
  puntos: unknown[];
  nota: string;
}

/** Formato plano (e3) → estructura por foto (referencias, astas, abertura). */
function desdePlano(f: Crudo): Crudo {
  const marcas = (f.marcas as MarcaPlana[]).filter((m) => m && typeof m === 'object');
  const ps = (m?: MarcaPlana) => (m ? aPuntos(m.puntos) : []);
  const una = (tipo: string, lado: string) => marcas.find((m) => m.tipo === tipo && m.lado === lado);
  const ref = (tipo: string, lado: string) => {
    const m = una(tipo, lado);
    return { punto: ps(m)[0] ?? null, estado: m?.estado ?? 'no_observable' };
  };
  const oreja = (lado: string) => {
    const m = una('oreja', lado);
    const p = ps(m);
    return { base: p.length >= 2 ? p[0] : null, punta: p.length >= 2 ? p[p.length - 1] : null, estado: m?.estado ?? 'no_observable' };
  };
  const astas = (['d', 'i'] as const)
    .filter((lado) => marcas.some((m) => m.lado === lado && ['viga', 'punta_tipica', 'punta_atipica', 'h'].includes(m.tipo)))
    .map((lado) => {
      const viga = una('viga', lado);
      return {
        lado,
        viga: { puntos: ps(viga), estado: viga?.estado ?? 'no_observable', confianza: viga?.confianza ?? 0 },
        puntas: marcas
          .filter((m) => m.lado === lado && (m.tipo === 'punta_tipica' || m.tipo === 'punta_atipica'))
          .map((m) => {
            const p = ps(m);
            const ok = p.length >= 2;
            return {
              clasificacion: m.tipo === 'punta_tipica' ? 'tipica' : 'atipica',
              g: m.tipo === 'punta_tipica' ? m.indice : null,
              base: ok ? p[0] : null,
              curva: ok ? p.slice(1, -1) : [],
              punta: ok ? p[p.length - 1] : null,
              estado: m.estado,
              confianza: m.confianza,
              nota: m.nota ?? '',
            };
          }),
        circunferencias: marcas
          .filter((m) => m.lado === lado && m.tipo === 'h')
          .map((m) => {
            const p = ps(m);
            return { h: m.indice, borde_a: p.length >= 2 ? p[0] : null, borde_b: p.length >= 2 ? p[1] : null, estado: m.estado };
          }),
      };
    });
  const ab = marcas.find((m) => m.tipo === 'abertura');
  const pa = ps(ab);
  return {
    indice: f.indice,
    perspectiva: f.perspectiva,
    confianza_perspectiva: f.confianza_perspectiva,
    referencias: {
      ojo_derecho: ref('ojo', 'd'),
      ojo_izquierdo: ref('ojo', 'i'),
      oreja_derecha: oreja('d'),
      oreja_izquierda: oreja('i'),
      base_asta_derecha: ref('base_asta', 'd'),
      base_asta_izquierda: ref('base_asta', 'i'),
    },
    astas,
    abertura: { a: pa.length >= 2 ? pa[0] : null, b: pa.length >= 2 ? pa[1] : null, estado: ab?.estado ?? 'no_observable' },
    notas: f.notas ?? '',
  };
}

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
