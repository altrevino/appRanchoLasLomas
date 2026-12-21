/**
 * Conversión de la respuesta de la IA (esquema.ts) a marcas editables (tipos.ts).
 * Solo la usa la app.
 */
import type { FotoIA, PN, RespuestaIA } from './esquema';
import type { AnotacionFoto, Estado, Marca, Punto } from './tipos';

const ESTADOS = new Set(['observado', 'estimado', 'no_observable']);

/** Convierte la respuesta de una foto en marcas, descartando coordenadas fuera de la imagen. */
export function marcasDeFoto(f: FotoIA, ancho: number, alto: number, idBase: string): Marca[] {
  let n = 0;
  const id = () => `${idBase}-${++n}`;
  const dentro = (p: PN): Punto | null =>
    p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: Math.min(Math.max(p.x, 0), ancho), y: Math.min(Math.max(p.y, 0), alto) } : null;
  const est = (e: Estado): Estado => (ESTADOS.has(e) ? e : 'estimado');
  const marcas: Marca[] = [];
  const agregar = (m: Omit<Marca, 'id' | 'origen'>) => {
    // Sin coordenadas suficientes solo vale como "no observable" (para que cuente como faltante).
    const ok = m.puntos.length >= (m.tipo === 'ojo' || m.tipo === 'base_asta' ? 1 : 2);
    marcas.push({ ...m, id: id(), origen: 'ia', estado: ok ? m.estado : 'no_observable', puntos: ok && m.estado !== 'no_observable' ? m.puntos : [] });
  };
  const todos = (...ps: PN[]) => ps.map(dentro).filter((p): p is Punto => !!p);

  const r = f.referencias;
  agregar({ tipo: 'ojo', lado: 'd', puntos: todos(r.ojo_derecho.punto), estado: est(r.ojo_derecho.estado) });
  agregar({ tipo: 'ojo', lado: 'i', puntos: todos(r.ojo_izquierdo.punto), estado: est(r.ojo_izquierdo.estado) });
  for (const [lado, o] of [['d', r.oreja_derecha], ['i', r.oreja_izquierda]] as const) {
    const ps = o.base && o.punta ? todos(o.base, o.punta) : [];
    agregar({ tipo: 'oreja', lado, puntos: ps.length === 2 ? ps : [], estado: est(o.estado) });
  }
  agregar({ tipo: 'base_asta', lado: 'd', puntos: todos(r.base_asta_derecha.punto), estado: est(r.base_asta_derecha.estado) });
  agregar({ tipo: 'base_asta', lado: 'i', puntos: todos(r.base_asta_izquierda.punto), estado: est(r.base_asta_izquierda.estado) });

  for (const asta of f.astas) {
    if (asta.lado !== 'd' && asta.lado !== 'i') continue;
    agregar({ tipo: 'viga', lado: asta.lado, puntos: todos(...asta.viga.puntos), estado: est(asta.viga.estado), confianza: asta.viga.confianza });
    let atipica = 0;
    const gUsados = new Set<number>();
    for (const p of asta.puntas) {
      const puntos = p.base && p.punta ? todos(p.base, ...p.curva, p.punta) : [];
      const tipica = p.clasificacion === 'tipica' && Number.isInteger(p.g) && (p.g as number) >= 1 && (p.g as number) <= 10 && !gUsados.has(p.g as number);
      if (tipica) gUsados.add(p.g as number);
      agregar({
        tipo: tipica ? 'g' : 'ap',
        lado: asta.lado,
        indice: tipica ? (p.g as number) : ++atipica,
        puntos,
        estado: est(p.estado),
        confianza: p.confianza,
        nota: p.nota || undefined,
      });
    }
    for (const h of asta.circunferencias) {
      if (!Number.isInteger(h.h) || h.h < 1 || h.h > 4) continue;
      const ps = h.borde_a && h.borde_b ? todos(h.borde_a, h.borde_b) : [];
      agregar({ tipo: 'h', lado: asta.lado, indice: h.h, puntos: ps.length === 2 ? ps : [], estado: est(h.estado) });
    }
  }
  const ab = f.abertura.a && f.abertura.b ? todos(f.abertura.a, f.abertura.b) : [];
  agregar({ tipo: 'abertura', puntos: ab.length === 2 ? ab : [], estado: est(f.abertura.estado) });
  return marcas;
}

/** Arma las anotaciones de todas las fotos a partir de la respuesta (fotos en el mismo orden del envío). */
export function anotacionesDeRespuesta(r: RespuestaIA, fotos: { id: string; ancho: number; alto: number }[]): AnotacionFoto[] {
  return fotos.map((foto, i) => {
    const f = r.fotos.find((x) => x.indice === i + 1);
    return {
      fotoId: foto.id,
      ancho: foto.ancho,
      alto: foto.alto,
      perspectiva: f?.perspectiva ?? 'otra',
      perspectivaOrigen: 'ia',
      marcas: f ? marcasDeFoto(f, foto.ancho, foto.alto, `${foto.id.slice(0, 8)}-ia`) : [],
    };
  });
}
