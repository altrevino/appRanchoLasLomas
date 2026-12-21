/**
 * Cliente del portal privado: habla con la función reservacion-portal.
 * El token viaja en el cuerpo, nunca en la URL de la petición.
 */
import type { DatosConfirmacion, Trazos } from './confirmacion';
import type { FichaPortal } from './portalFicha';
import { supabase } from '../supabase';

export interface VistaPortal {
  datos: DatosConfirmacion;
  terminos: string;
  privacidad: string | null;
  firma: { nombre: string; firmado_at: string; documento_id: string } | null;
  motivo_sin_firma: string | null;
  textos: { acepto: string; consiento: string };
  ficha: FichaPortal | null;
  finalizada: boolean;
}

async function llamar<T>(cuerpo: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('reservacion-portal', { body: cuerpo });
  if (error) {
    // El cuerpo del error trae el mensaje para el cliente.
    const r = (error as { context?: Response }).context;
    let mensaje = 'No se pudo conectar. Revisa tu señal e intenta de nuevo.';
    try {
      if (r && typeof r.json === 'function') mensaje = ((await r.json()) as { error?: string }).error ?? mensaje;
    } catch {
      /* sin cuerpo */
    }
    throw new Error(mensaje);
  }
  return data as T;
}

/** Token del enlace: va después de # para que nunca llegue a un servidor ni a un registro. */
export function tokenDeEnlace(): string | null {
  if (typeof window === 'undefined') return null;
  const t = window.location.hash.replace(/^#/, '').trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(t) ? t : null;
}

export const verPortal = (token: string) => llamar<VistaPortal>({ accion: 'ver', token });

export const firmarPortal = (token: string, nombre: string, trazos: Trazos) =>
  llamar<{ ok: true; firma: NonNullable<VistaPortal['firma']> }>({ accion: 'firmar', token, nombre, acepto: true, consiento: true, trazos });

interface DocumentoPortal {
  nombre: string;
  firmado: boolean;
  pdf: string;
}

function descargarBase64(d: DocumentoPortal) {
  const bin = atob(d.pdf);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = d.nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** PDF de confirmación desde el portal (por token) o desde el panel (por id, con sesión de administrador). */
export async function descargarConfirmacion(origen: { token: string } | { reservacionId: string }) {
  const cuerpo = 'token' in origen ? { accion: 'documento', token: origen.token } : { accion: 'documento', reservacion_id: origen.reservacionId };
  descargarBase64(await llamar<DocumentoPortal>(cuerpo));
}
