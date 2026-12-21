import { Platform } from 'react-native';
import type { PdfListo } from '../mediciones/compartir';
import type { DatosPdfSalida } from './pdf';

export async function prepararPdfSalida(datos: DatosPdfSalida, nombre: string): Promise<PdfListo> {
  if (Platform.OS !== 'web') throw new Error('El PDF se genera desde la web app.');
  const { generarPdfSalida } = await import('./pdf');
  return { blob: await generarPdfSalida(datos), nombre };
}
