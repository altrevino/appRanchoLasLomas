import type { Punto } from './tipos';

export const distancia = (a: Punto, b: Punto) => Math.hypot(b.x - a.x, b.y - a.y);

/** Largo de una línea quebrada en píxeles. */
export function largo(puntos: Punto[]): number {
  let total = 0;
  for (let i = 1; i < puntos.length; i++) total += distancia(puntos[i - 1], puntos[i]);
  return total;
}

/** Redondeo al par más cercano en los empates exactos, como lo hace la API. */
export function redondeoPar(x: number): number {
  const piso = Math.floor(x);
  const resto = x - piso;
  if (resto > 0.5) return piso + 1;
  if (resto < 0.5) return piso;
  return piso % 2 === 0 ? piso : piso + 1;
}

/** Límites de imagen de los modelos de visión de alta resolución (Claude 4.7 en adelante). */
export const LIMITE_IMAGEN = { ladoMax: 2576, tokensMax: 4784 };

/**
 * Tamaño al que el modelo reduce una imagen (sin el relleno a múltiplos de 28).
 * Si se manda ya de este tamaño, las coordenadas que regresa coinciden con la foto.
 */
export function tamanoParaModelo(ancho: number, alto: number, lim = LIMITE_IMAGEN): { ancho: number; alto: number } {
  const cabe = (w: number, h: number) =>
    Math.ceil(w / 28) * 28 <= lim.ladoMax &&
    Math.ceil(h / 28) * 28 <= lim.ladoMax &&
    Math.ceil(w / 28) * Math.ceil(h / 28) <= lim.tokensMax;
  if (cabe(ancho, alto)) return { ancho, alto };
  if (alto > ancho) {
    const r = tamanoParaModelo(alto, ancho, lim);
    return { ancho: r.alto, alto: r.ancho };
  }
  const aspecto = ancho / alto;
  let lo = 1;
  let hi = ancho;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (cabe(mid, Math.max(redondeoPar(mid / aspecto), 1))) lo = mid;
    else hi = mid;
  }
  return { ancho: lo, alto: Math.max(redondeoPar(lo / aspecto), 1) };
}

/** Tokens visuales que cuesta una imagen de ese tamaño. */
export const tokensImagen = (ancho: number, alto: number) => Math.ceil(ancho / 28) * Math.ceil(alto / 28);
