/**
 * Estimador B&C: modelo de datos de las marcas sobre cada fotografía.
 *
 * Todas las coordenadas están en PÍXELES de la foto guardada (origen arriba a la
 * izquierda). La foto se guarda al mismo tamaño con que la procesa el modelo de IA,
 * así que sus coordenadas no necesitan conversión.
 *
 * Capas separadas (no se mezclan):
 *   1. Detección   → Marcas (IA o usuario).          Este archivo.
 *   2. Calibración → píxeles a pulgadas por foto.     calibracion.ts
 *   3. Medición    → longitudes en pulgadas.          medicion.ts
 *   4. Cálculo B&C → bruta, desglose y rango.         bc.ts
 */

export interface Punto {
  x: number;
  y: number;
}

/** Lado del venado (no de la foto). */
export type Lado = 'd' | 'i';

/**
 * observado:     visible completo en la foto.
 * estimado:      parcialmente oculto o difícil de ver; el valor existe pero es dudoso.
 * no_observable: no se ve. No se mide ni se inventa.
 */
export type Estado = 'observado' | 'estimado' | 'no_observable';

export type Origen = 'ia' | 'usuario';

export type Perspectiva = 'frontal' | 'lateral_derecha' | 'lateral_izquierda' | 'oblicua' | 'otra';

export const PERSPECTIVAS: { valor: Perspectiva; nombre: string }[] = [
  { valor: 'frontal', nombre: 'Frontal' },
  { valor: 'lateral_derecha', nombre: 'Lateral derecha' },
  { valor: 'lateral_izquierda', nombre: 'Lateral izquierda' },
  { valor: 'oblicua', nombre: 'Oblicua' },
  { valor: 'otra', nombre: 'Otra' },
];

/**
 * Tipos de marca.
 *   viga        línea por la curva exterior, de la base (roseta) a la punta.
 *   g           punta típica G1..G10: línea de su base sobre la viga a su punta.
 *   ap          punta atípica: igual que g.
 *   h           circunferencia H1..H4: 2 puntos, un borde y otro del asta (ancho aparente).
 *   abertura    2 puntos: separación interior máxima entre vigas.
 *   ojo         1 punto (centro del ojo).
 *   oreja       2 puntos: base y punta de la oreja.
 *   base_asta   1 punto (roseta).
 *   referencia  2 puntos sobre un objeto de medida conocida (calibración).
 */
export type TipoMarca = 'viga' | 'g' | 'ap' | 'h' | 'abertura' | 'ojo' | 'oreja' | 'base_asta' | 'referencia';

export interface Marca {
  id: string;
  tipo: TipoMarca;
  /** Lado del venado; no aplica a abertura ni referencia. */
  lado?: Lado;
  /** G1..G10 → 1..10, H1..H4 → 1..4, atípicas 1..n. */
  indice?: number;
  puntos: Punto[];
  estado: Estado;
  origen: Origen;
  /** 0 a 1, como la reporta la IA. */
  confianza?: number;
  nota?: string;
}

export interface AnotacionFoto {
  fotoId: string;
  ancho: number;
  alto: number;
  perspectiva: Perspectiva;
  perspectivaOrigen: Origen;
  marcas: Marca[];
}

/** Cuántos puntos debe tener cada tipo de marca (mín, máx). */
export const PUNTOS_POR_TIPO: Record<TipoMarca, [number, number]> = {
  viga: [2, 40],
  g: [2, 20],
  ap: [2, 20],
  h: [2, 2],
  abertura: [2, 2],
  ojo: [1, 1],
  oreja: [2, 2],
  base_asta: [1, 1],
  referencia: [2, 2],
};

export function nombreMarca(m: Pick<Marca, 'tipo' | 'lado' | 'indice'>): string {
  const lado = m.lado === 'd' ? ' der.' : m.lado === 'i' ? ' izq.' : '';
  switch (m.tipo) {
    case 'viga':
      return `Main Beam${lado}`;
    case 'g':
      return `G${m.indice ?? '?'}${lado}`;
    case 'ap':
      return `AP${m.indice ?? '?'}${lado}`;
    case 'h':
      return `H${m.indice ?? '?'}${lado}`;
    case 'abertura':
      return 'Inside Spread';
    case 'ojo':
      return `Ojo${lado}`;
    case 'oreja':
      return `Oreja${lado}`;
    case 'base_asta':
      return `Base del asta${lado}`;
    case 'referencia':
      return 'Referencia';
  }
}

/** Marcas de medición (las que entran a la puntuación). */
export const esMedicion = (t: TipoMarca) => t === 'viga' || t === 'g' || t === 'ap' || t === 'h' || t === 'abertura';
