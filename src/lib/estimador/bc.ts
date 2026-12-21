/**
 * Medición y cálculo B&C del estimador. Funciones deterministas: la IA no
 * interviene aquí; solo se usan las marcas (corregidas por el usuario) y la escala.
 *
 * Reglas (versión ALGORITMO):
 * - Valor puntual = longitud proyectada en la foto × escala. No se aplica ningún
 *   factor de corrección. En astas curvas, la proyección es un MÍNIMO físico: una
 *   curva vista de frente o de lado siempre se ve más corta.
 * - El rango combina: error de escala (z · error relativo, el mismo para todos los
 *   componentes de una foto), error de colocación de puntos y un margen de escorzo
 *   hacia arriba que depende de la perspectiva y del tipo de componente.
 * - H = π × ancho aparente (modelo circular), con margen ± por la forma ovalada.
 * - Componentes no observables o sin marcar NO se rellenan: quedan en `faltantes`
 *   y la bruta se reporta como mínimo ("al menos").
 * - Si un componente aparece en varias fotos, se toma la proyección más larga
 *   (la menos acortada). H y abertura se promedian entre fotos observadas.
 * - Bruta = crédito de abertura (≤ viga más larga) + vigas + G + H + atípicas,
 *   igual que calculo.ts (todo suma, sin deducciones).
 */
import { calcular, type Medidas, type Par } from '../mediciones/calculo';
import type { Calibracion } from './calibracion';
import { distancia, largo } from './geometria';
import type { AnotacionFoto, Estado, Lado, Perspectiva, TipoMarca } from './tipos';

export const ALGORITMO = 'bc-1';

type TipoComponente = 'abertura' | 'viga' | 'g' | 'h' | 'ap';

export interface ConfigCalculo {
  version: string;
  /** Multiplicador del error de escala para el rango (1.645 ≈ 90 %). */
  z: number;
  /** Error de colocación por extremo, en píxeles. */
  errorPx: number;
  /** Factor máximo por escorzo (la longitud real puede llegar a ser proyectada × factor). */
  escorzoMax: Record<Perspectiva, Record<TipoComponente, number>>;
  /** Margen ± de las circunferencias por suponer sección circular. */
  margenH: number;
  /** Margen ± adicional cuando la marca está como "estimado". */
  margenEstimado: number;
}

export const CONFIG_INICIAL: ConfigCalculo = {
  version: ALGORITMO,
  z: 1.645,
  errorPx: 3,
  escorzoMax: {
    frontal: { abertura: 1.05, viga: 1.35, g: 1.6, h: 1, ap: 1.5 },
    lateral_derecha: { abertura: 2, viga: 1.2, g: 1.15, h: 1, ap: 1.3 },
    lateral_izquierda: { abertura: 2, viga: 1.2, g: 1.15, h: 1, ap: 1.3 },
    oblicua: { abertura: 1.3, viga: 1.3, g: 1.4, h: 1, ap: 1.4 },
    otra: { abertura: 1.5, viga: 1.5, g: 1.6, h: 1, ap: 1.6 },
  },
  margenH: 0.15,
  margenEstimado: 0.15,
};

export interface Medida {
  tipo: TipoComponente;
  lado?: Lado;
  indice?: number;
  fotoId: string;
  marcaId: string;
  estado: Exclude<Estado, 'no_observable'>;
  /** Pulgadas. */
  valor: number;
  min: number;
  max: number;
}

const esComponente = (t: TipoMarca): t is TipoComponente => t === 'abertura' || t === 'viga' || t === 'g' || t === 'h' || t === 'ap';

/** Mide en pulgadas las marcas de una foto con su escala. */
export function medirFoto(a: AnotacionFoto, cal: Calibracion | null, cfg: ConfigCalculo = CONFIG_INICIAL): Medida[] {
  if (!cal) return [];
  const k = cal.pulgadasPorPx;
  const salida: Medida[] = [];
  for (const m of a.marcas) {
    if (!esComponente(m.tipo) || m.estado === 'no_observable' || m.puntos.length < 2) continue;
    const px = m.tipo === 'h' || m.tipo === 'abertura' ? distancia(m.puntos[0], m.puntos[1]) : largo(m.puntos);
    if (px <= 0) continue;
    const errRel = cfg.z * cal.errorRelativo + (cfg.errorPx * Math.SQRT2) / px;
    const extra = m.estado === 'estimado' ? cfg.margenEstimado : 0;
    let valor = px * k;
    let bajo = 1 - errRel - extra;
    let alto = (1 + errRel + extra) * cfg.escorzoMax[a.perspectiva][m.tipo];
    if (m.tipo === 'h') {
      valor = Math.PI * valor;
      bajo -= cfg.margenH;
      alto += cfg.margenH;
    }
    salida.push({
      tipo: m.tipo,
      lado: m.tipo === 'abertura' ? undefined : m.lado,
      indice: m.tipo === 'viga' || m.tipo === 'abertura' ? undefined : m.indice,
      fotoId: a.fotoId,
      marcaId: m.id,
      estado: m.estado,
      valor,
      min: Math.max(0, valor * bajo),
      max: valor * alto,
    });
  }
  return salida;
}

export interface Componente {
  clave: string;
  tipo: TipoComponente;
  lado?: Lado;
  indice?: number;
  estado: Exclude<Estado, 'no_observable'>;
  valor: number;
  min: number;
  max: number;
  /** Medidas de las que salió (una por foto). */
  fuentes: Medida[];
}

export const claveComponente = (m: { tipo: TipoComponente; lado?: Lado; indice?: number }) =>
  m.tipo === 'abertura' ? 'abertura' : `${m.tipo}${m.indice ?? ''}_${m.lado ?? '?'}`;

function fusionar(medidas: Medida[]): Componente[] {
  const grupos = new Map<string, Medida[]>();
  for (const m of medidas) {
    if (m.tipo !== 'abertura' && !m.lado) continue;
    if ((m.tipo === 'g' || m.tipo === 'h' || m.tipo === 'ap') && !(m.indice && m.indice > 0)) continue;
    const c = claveComponente(m);
    grupos.set(c, [...(grupos.get(c) ?? []), m]);
  }
  const salida: Componente[] = [];
  for (const [clave, lista] of grupos) {
    const observadas = lista.filter((m) => m.estado === 'observado');
    const usar = observadas.length ? observadas : lista;
    const estado = observadas.length ? 'observado' : 'estimado';
    const base = usar[0];
    let valor: number;
    let min: number;
    let max: number;
    if (base.tipo === 'h' || base.tipo === 'abertura') {
      const prom = (f: (m: Medida) => number) => usar.reduce((a, m) => a + f(m), 0) / usar.length;
      valor = prom((m) => m.valor);
      min = prom((m) => m.min);
      max = prom((m) => m.max);
    } else {
      const mayor = usar.reduce((a, m) => (m.valor > a.valor ? m : a));
      valor = mayor.valor;
      min = Math.max(...usar.map((m) => m.min));
      max = Math.max(mayor.max, valor);
    }
    salida.push({ clave, tipo: base.tipo, lado: base.lado, indice: base.indice, estado, valor, min: Math.min(min, valor), max, fuentes: lista });
  }
  return salida;
}

/** Componentes que toda cornamenta debe tener (los G y atípicas dependen de cada asta). */
const ESPERADOS = ['abertura', 'viga_d', 'viga_i', 'h1_d', 'h1_i', 'h2_d', 'h2_i', 'h3_d', 'h3_i', 'h4_d', 'h4_i'];

export interface Resultado {
  algoritmo: string;
  componentes: Componente[];
  /** Claves esperadas o marcadas como no observables que no tienen medida. */
  faltantes: string[];
  /** Medidas en octavos (valor puntual redondeado al octavo), formato de calculo.ts. */
  abertura: number | null;
  medidas: Medidas;
  /** Bruta en octavos, calculada por calculo.ts sobre los valores redondeados. */
  bruta: number;
  /** Pulgadas, sin redondear. */
  brutaMin: number;
  brutaMax: number;
  /** true si falta algún componente: la bruta es un mínimo. */
  incompleta: boolean;
}

const aOctavos = (pulgadas: number) => Math.round(pulgadas * 8);

function armarMedidas(cs: Componente[], campo: 'valor' | 'min' | 'max'): { abertura: number; medidas: Medidas } {
  const por = new Map(cs.map((c) => [c.clave, c]));
  const v = (clave: string) => {
    const c = por.get(clave);
    return c ? c[campo] : null;
  };
  const maxIndice = (tipo: TipoComponente) => Math.max(0, ...cs.filter((c) => c.tipo === tipo).map((c) => c.indice ?? 0));
  const par = (pre: string): Par => {
    const d = v(`${pre}_d`);
    const i = v(`${pre}_i`);
    return { d: d == null ? null : aOctavos(d), i: i == null ? null : aOctavos(i) };
  };
  const filas = (tipo: TipoComponente, n: number) => Array.from({ length: n }, (_, j) => par(`${tipo}${j + 1}`));
  const medidas: Medidas = {
    viga: par('viga'),
    g: filas('g', Math.max(4, maxIndice('g'))),
    h: filas('h', 4),
    ap: filas('ap', maxIndice('ap')),
  };
  return { abertura: aOctavos(v('abertura') ?? 0), medidas };
}

/** Suma B&C en pulgadas sin redondear (para los extremos del rango). */
function brutaPulgadas(cs: Componente[], campo: 'valor' | 'min' | 'max'): number {
  const vigas = cs.filter((c) => c.tipo === 'viga').map((c) => c[campo]);
  const abertura = cs.find((c) => c.tipo === 'abertura')?.[campo] ?? 0;
  const credito = Math.min(abertura, Math.max(0, ...vigas));
  return credito + cs.filter((c) => c.tipo !== 'abertura').reduce((a, c) => a + c[campo], 0);
}

/** Calcula la estimación a partir de las fotos anotadas y sus escalas. */
export function estimar(anotaciones: AnotacionFoto[], escalas: Map<string, Calibracion>, cfg: ConfigCalculo = CONFIG_INICIAL): Resultado {
  const medidas = anotaciones.flatMap((a) => medirFoto(a, escalas.get(a.fotoId) ?? null, cfg));
  const componentes = fusionar(medidas).sort((a, b) => a.clave.localeCompare(b.clave));
  const tiene = new Set(componentes.map((c) => c.clave));
  const noObservables = anotaciones.flatMap((a) =>
    a.marcas
      .filter((m) => m.estado === 'no_observable' && esComponente(m.tipo))
      .map((m) => claveComponente({ tipo: m.tipo as TipoComponente, lado: m.lado, indice: m.indice })),
  );
  const faltantes = [...new Set([...ESPERADOS, ...noObservables])].filter((c) => !tiene.has(c)).sort();
  const { abertura, medidas: enOctavos } = armarMedidas(componentes, 'valor');
  const bruta = calcular(abertura, enOctavos).bruta;
  return {
    algoritmo: cfg.version,
    componentes,
    faltantes,
    abertura: tiene.has('abertura') ? abertura : null,
    medidas: enOctavos,
    bruta,
    brutaMin: brutaPulgadas(componentes, 'min'),
    brutaMax: brutaPulgadas(componentes, 'max'),
    incompleta: faltantes.length > 0,
  };
}

/** Error por componente contra una ficha física (pulgadas; positivo = sobreestimado). */
export interface ErrorComponente {
  clave: string;
  estimado: number | null;
  fisico: number | null;
  error: number | null;
}

export function compararConFisica(r: Resultado, aberturaFisica: number | null, fisica: Medidas): { componentes: ErrorComponente[]; bruta: { estimado: number; fisico: number; error: number; errorPct: number } } {
  const filas: ErrorComponente[] = [];
  const agregar = (clave: string, est: number | null, fis: number | null) =>
    filas.push({ clave, estimado: est == null ? null : est / 8, fisico: fis == null ? null : fis / 8, error: est == null || fis == null ? null : (est - fis) / 8 });
  agregar('abertura', r.abertura, aberturaFisica);
  for (const lado of ['d', 'i'] as Lado[]) {
    agregar(`viga_${lado}`, r.medidas.viga[lado], fisica.viga[lado]);
    const n = (a: Par[], b: Par[]) => Math.max(a.length, b.length);
    for (let j = 0; j < n(r.medidas.g, fisica.g); j++) agregar(`g${j + 1}_${lado}`, r.medidas.g[j]?.[lado] ?? null, fisica.g[j]?.[lado] ?? null);
    for (let j = 0; j < 4; j++) agregar(`h${j + 1}_${lado}`, r.medidas.h[j]?.[lado] ?? null, fisica.h[j]?.[lado] ?? null);
  }
  const apEst = (l: Lado) => r.medidas.ap.reduce((a, p) => a + (p[l] ?? 0), 0);
  const apFis = (l: Lado) => fisica.ap.reduce((a, p) => a + (p[l] ?? 0), 0);
  agregar('atipicas_d', apEst('d'), apFis('d'));
  agregar('atipicas_i', apEst('i'), apFis('i'));
  const fis = calcular(aberturaFisica, fisica).bruta;
  return {
    componentes: filas.filter((f) => f.estimado != null || f.fisico != null),
    bruta: { estimado: r.bruta / 8, fisico: fis / 8, error: (r.bruta - fis) / 8, errorPct: fis ? ((r.bruta - fis) / fis) * 100 : 0 },
  };
}
