// Capa de proveedores de IA multimodal. Cada proveedor recibe las mismas
// instrucciones, el mismo esquema JSON y las mismas imágenes, y regresa JSON.
// Las claves viven solo en los Secrets de Supabase.
import Anthropic from 'npm:@anthropic-ai/sdk@1.21.0';

export interface Imagen {
  base64: string;
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp';
  ancho: number;
  alto: number;
}

export interface Entrada {
  instrucciones: string;
  esquema: Record<string, unknown>;
  imagenes: Imagen[];
  esfuerzo: 'low' | 'medium' | 'high' | 'xhigh';
}

export interface Salida {
  json: unknown;
  /** Modelo que respondió (puede diferir si hubo respaldo). */
  modeloServido: string;
  stop: string;
  uso: { entrada: number; salida: number; cacheLectura?: number };
}

export interface Proveedor {
  nombre: string;
  modelo: string;
  analizar(e: Entrada): Promise<Salida>;
}

export class ErrorProveedor extends Error {
  constructor(
    mensaje: string,
    public codigo: 'clave' | 'limite' | 'rechazo' | 'incompleta' | 'otro',
  ) {
    super(mensaje);
  }
}

const texto = (e: Entrada) =>
  e.imagenes.flatMap((img, i) => [
    { type: 'text' as const, text: `Foto ${i + 1}: ${img.ancho} × ${img.alto} px` },
    { type: 'image' as const, source: { type: 'base64' as const, media_type: img.mediaType, data: img.base64 } },
  ]);

export function anthropic(modelo = 'claude-opus-5-5'): Proveedor {
  return {
    nombre: 'anthropic',
    modelo,
    async analizar(e) {
      const clave = Deno.env.get('ANTHROPIC_API_KEY');
      if (!clave) throw new ErrorProveedor('Falta ANTHROPIC_API_KEY en los Secrets de Supabase', 'clave');
      const cliente = new Anthropic({ apiKey: clave, maxRetries: 1 });
      try {
        const stream = cliente.beta.messages.stream({
          model: modelo,
          max_tokens: 64000,
          // Si el modelo declina por una política de seguridad, la API reintenta con el modelo de respaldo.
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          thinking: { type: 'adaptive' },
          output_config: { effort: e.esfuerzo, format: { type: 'json_schema', schema: e.esquema } },
          system: e.instrucciones,
          messages: [{ role: 'user', content: [...texto(e), { type: 'text', text: 'Analiza las fotos siguiendo las instrucciones.' }] }],
        });
        const r = await stream.finalMessage();
        if (r.stop_reason === 'refusal') throw new ErrorProveedor('El modelo declinó analizar estas fotos', 'rechazo');
        if (r.stop_reason === 'max_tokens') throw new ErrorProveedor('La respuesta del modelo quedó incompleta', 'incompleta');
        const bloque = r.content.find((b) => b.type === 'text');
        if (!bloque || bloque.type !== 'text') throw new ErrorProveedor('El modelo no regresó texto', 'incompleta');
        return {
          json: JSON.parse(bloque.text),
          modeloServido: r.model,
          stop: r.stop_reason ?? '',
          uso: { entrada: r.usage.input_tokens, salida: r.usage.output_tokens, cacheLectura: r.usage.cache_read_input_tokens ?? undefined },
        };
      } catch (err) {
        if (err instanceof ErrorProveedor) throw err;
        if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError)
          throw new ErrorProveedor('La clave de IA no es válida o venció', 'clave');
        if (err instanceof Anthropic.RateLimitError) throw new ErrorProveedor('Límite de uso de la IA alcanzado; intenta en unos minutos', 'limite');
        if (err instanceof Anthropic.APIError) throw new ErrorProveedor(`Error de la IA (${err.status}): ${err.message}`, 'otro');
        throw err;
      }
    },
  };
}

/** Proveedores disponibles. OpenAI y Google se agregan aquí con la misma interfaz (fase 2). */
export function proveedor(nombre: string | undefined, modelo: string | undefined): Proveedor {
  switch (nombre ?? 'anthropic') {
    case 'anthropic':
      return anthropic(modelo || undefined);
    default:
      throw new ErrorProveedor(`Proveedor no disponible: ${nombre}`, 'otro');
  }
}
