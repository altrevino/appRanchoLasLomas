/**
 * Calibración: convierte píxeles a pulgadas, foto por foto.
 *
 * Una escala solo vale para objetos a la misma distancia de la cámara que la
 * referencia. Las orejas y los ojos están en la misma cabeza que las astas; un
 * letrero o una persona suelen estar más cerca o más lejos y distorsionan la escala.
 *
 * Ningún valor anatómico inicial está validado: son puntos de partida con una
 * desviación amplia, configurables desde la base de datos. Se validan con el juego
 * de referencia antes de reducir su desviación.
 */
import { distancia, largo } from './geometria';
import type { AnotacionFoto, Lado, Marca, Perspectiva } from './tipos';

export type TipoReferenciaAnatomica = 'oreja_largo' | 'orejas_puntas' | 'ojos';

export interface ReferenciaAnatomica {
  clave: string;
  nombre: string;
  tipo: TipoReferenciaAnatomica;
  /** Medida promedio en pulgadas. */
  pulgadas: number;
  /** Desviación estándar en pulgadas (variación entre animales). */
  desviacion: number;
  perspectivas: Perspectiva[];
  validada: boolean;
  activa: boolean;
}

export const REFERENCIAS_INICIALES: ReferenciaAnatomica[] = [
  {
    clave: 'oreja_largo',
    nombre: 'Largo de oreja (base a punta)',
    tipo: 'oreja_largo',
    pulgadas: 6.5,
    desviacion: 0.75,
    perspectivas: ['frontal', 'lateral_derecha', 'lateral_izquierda', 'oblicua'],
    validada: false,
    activa: true,
  },
  {
    clave: 'orejas_puntas',
    nombre: 'Separación entre puntas de orejas (postura alerta)',
    tipo: 'orejas_puntas',
    pulgadas: 16,
    desviacion: 2,
    perspectivas: ['frontal'],
    validada: false,
    activa: true,
  },
];

export interface Calibracion {
  fotoId: string;
  fuente: 'referencia' | 'anatomica';
  /** Clave de la referencia anatómica o 'medida_conocida'. */
  clave: string;
  descripcion: string;
  pulgadasPorPx: number;
  /** Error relativo (1 desviación estándar) de la escala. */
  errorRelativo: number;
}

/** Error de colocación de cada extremo, en píxeles. */
const ERROR_PX = 3;

const errorPixeles = (px: number) => (px > 0 ? (ERROR_PX * Math.SQRT2) / px : Infinity);

/** Escala a partir de 2 puntos sobre un objeto de medida conocida. */
export function escalaPorMedida(
  fotoId: string,
  marca: Marca,
  pulgadas: number,
  tolerancia = 0.25,
  descripcion = 'Medida conocida',
): Calibracion | null {
  if (marca.tipo !== 'referencia' || marca.puntos.length !== 2 || !(pulgadas > 0)) return null;
  const px = distancia(marca.puntos[0], marca.puntos[1]);
  if (px < 10) return null;
  return {
    fotoId,
    fuente: 'referencia',
    clave: 'medida_conocida',
    descripcion: `${descripcion} (${pulgadas}")`,
    pulgadasPorPx: pulgadas / px,
    errorRelativo: Math.hypot(tolerancia / pulgadas, errorPixeles(px)),
  };
}

const visible = (m: Marca) => m.estado !== 'no_observable';
const buscar = (a: AnotacionFoto, tipo: Marca['tipo'], lado: Lado) => a.marcas.find((m) => m.tipo === tipo && m.lado === lado && visible(m));

/** Píxeles que mide la referencia anatómica en esta foto, o null si no se ve. */
export function pixelesAnatomicos(a: AnotacionFoto, tipo: TipoReferenciaAnatomica): number | null {
  if (tipo === 'oreja_largo') {
    const largos = (['d', 'i'] as Lado[])
      .map((l) => buscar(a, 'oreja', l))
      .filter((m): m is Marca => !!m && m.puntos.length === 2 && m.estado === 'observado')
      .map((m) => largo(m.puntos));
    if (!largos.length) return null;
    // La oreja más larga en la foto es la menos acortada por la perspectiva.
    return Math.max(...largos);
  }
  if (tipo === 'orejas_puntas') {
    const d = buscar(a, 'oreja', 'd');
    const i = buscar(a, 'oreja', 'i');
    if (!d || !i || d.puntos.length !== 2 || i.puntos.length !== 2) return null;
    return distancia(d.puntos[1], i.puntos[1]);
  }
  const d = buscar(a, 'ojo', 'd');
  const i = buscar(a, 'ojo', 'i');
  if (!d || !i) return null;
  return distancia(d.puntos[0], i.puntos[0]);
}

export function escalaAnatomica(a: AnotacionFoto, ref: ReferenciaAnatomica): Calibracion | null {
  if (!ref.activa || !ref.perspectivas.includes(a.perspectiva)) return null;
  const px = pixelesAnatomicos(a, ref.tipo);
  if (px == null || px < 10) return null;
  return {
    fotoId: a.fotoId,
    fuente: 'anatomica',
    clave: ref.clave,
    descripcion: `${ref.nombre}: ${ref.pulgadas}" ± ${ref.desviacion}"${ref.validada ? '' : ' (sin validar)'}`,
    pulgadasPorPx: ref.pulgadas / px,
    errorRelativo: Math.hypot(ref.desviacion / ref.pulgadas, errorPixeles(px)),
  };
}

/**
 * Combina varias escalas de la misma foto, pesando cada una por la inversa de su
 * varianza (las referencias se suponen independientes entre sí).
 */
export function combinar(fotoId: string, cals: Calibracion[]): Calibracion | null {
  const validas = cals.filter((c) => c.fotoId === fotoId && c.pulgadasPorPx > 0 && Number.isFinite(c.errorRelativo));
  if (!validas.length) return null;
  if (validas.length === 1) return validas[0];
  let pesos = 0;
  let suma = 0;
  for (const c of validas) {
    const varianza = (c.errorRelativo * c.pulgadasPorPx) ** 2;
    pesos += 1 / varianza;
    suma += c.pulgadasPorPx / varianza;
  }
  const k = suma / pesos;
  return {
    fotoId,
    fuente: validas.some((c) => c.fuente === 'referencia') ? 'referencia' : 'anatomica',
    clave: 'combinada',
    descripcion: validas.map((c) => c.descripcion).join(' + '),
    pulgadasPorPx: k,
    errorRelativo: Math.sqrt(1 / pesos) / k,
  };
}
