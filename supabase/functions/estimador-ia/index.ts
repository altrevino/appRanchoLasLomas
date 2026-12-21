// Estimador B&C: detección visual con IA (solo administradores).
// Recibe { fotos: [{ path, ancho, alto }], proveedor?, modelo?, esfuerzo? }.
// Las fotos ya están en Storage (fotos/mediciones/estimaciones/...) al tamaño que
// procesa el modelo, así que sus coordenadas regresan sin conversión.
// Regresa la respuesta validada y los datos de versión para guardarlos.
//
// El análisis puede tardar más que el tiempo de espera del proxy, así que la
// respuesta se transmite: espacios cada 10 s y al final el JSON.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { ESQUEMA_RESPUESTA, INSTRUCCIONES, normalizarRespuesta, VERSION_ESQUEMA, VERSION_PROMPT } from '../../../src/lib/estimador/esquema.ts';
import { ErrorProveedor, type Imagen, proveedor } from './proveedores.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const ESFUERZOS = new Set(['low', 'medium', 'high', 'xhigh']);
const MAX_FOTOS = 6;

function aBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const usuario = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false },
  });
  const { data: esAdmin } = await usuario.rpc('es_admin');
  if (esAdmin !== true) return json({ error: 'Solo el administrador' }, 403);

  const p = await req.json().catch(() => null);
  const fotos = Array.isArray(p?.fotos) ? (p.fotos as { path: string; ancho: number; alto: number }[]) : [];
  if (!fotos.length || fotos.length > MAX_FOTOS) return json({ error: `Manda de 1 a ${MAX_FOTOS} fotos` }, 400);
  if (fotos.some((f) => typeof f.path !== 'string' || !f.path.startsWith('mediciones/estimaciones/') || !(f.ancho > 0) || !(f.alto > 0)))
    return json({ error: 'Fotos inválidas' }, 400);
  const esfuerzo = ESFUERZOS.has(p?.esfuerzo) ? p.esfuerzo : 'high';

  let prov;
  try {
    prov = proveedor(p?.proveedor, p?.modelo);
  } catch (e) {
    return json({ error: (e as Error).message }, 400);
  }

  const imagenes: Imagen[] = [];
  for (const f of fotos) {
    // Descarga con la sesión del usuario: las políticas de Storage siguen aplicando.
    const { data, error } = await usuario.storage.from('fotos').download(f.path);
    if (error || !data) return json({ error: `No se pudo leer la foto ${f.path}` }, 400);
    const tipo = data.type === 'image/png' || data.type === 'image/webp' ? data.type : 'image/jpeg';
    imagenes.push({ base64: aBase64(new Uint8Array(await data.arrayBuffer())), mediaType: tipo, ancho: Math.round(f.ancho), alto: Math.round(f.alto) });
  }

  const enc = new TextEncoder();
  const cuerpo = new ReadableStream({
    async start(ctl) {
      const latido = setInterval(() => ctl.enqueue(enc.encode(' ')), 10_000);
      const inicio = Date.now();
      let salida: unknown;
      try {
        const r = await prov.analizar({ instrucciones: INSTRUCCIONES, esquema: ESQUEMA_RESPUESTA, imagenes, esfuerzo });
        salida = {
          respuesta: normalizarRespuesta(r.json),
          meta: {
            proveedor: prov.nombre,
            modelo: prov.modelo,
            modelo_servido: r.modeloServido,
            version_prompt: VERSION_PROMPT,
            version_esquema: VERSION_ESQUEMA,
            esfuerzo,
            uso: r.uso,
            stop: r.stop,
            duracion_ms: Date.now() - inicio,
          },
        };
      } catch (e) {
        salida = {
          error: e instanceof Error ? e.message : String(e),
          codigo: e instanceof ErrorProveedor ? e.codigo : 'otro',
          duracion_ms: Date.now() - inicio,
          meta: { proveedor: prov.nombre, modelo: prov.modelo, version_prompt: VERSION_PROMPT, version_esquema: VERSION_ESQUEMA, esfuerzo, duracion_ms: Date.now() - inicio },
        };
      } finally {
        clearInterval(latido);
      }
      ctl.enqueue(enc.encode(JSON.stringify(salida)));
      ctl.close();
    },
  });
  return new Response(cuerpo, { headers: { ...cors, 'Content-Type': 'application/json' } });
});
