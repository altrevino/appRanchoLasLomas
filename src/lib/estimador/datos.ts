/**
 * Estimador B&C: fotos, llamada a la IA y guardado de versiones en Supabase.
 * Las corridas, anotaciones y resultados solo se agregan; nunca se editan.
 */
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { subirFoto } from '../bitacora/fotos';
import { supabase } from '../supabase';
import { CONFIG_INICIAL, type Resultado } from './bc';
import type { Calibracion, ReferenciaAnatomica } from './calibracion';
import type { RespuestaIA } from './esquema';
import { anotacionesDeRespuesta } from './interpretacion';
import { tamanoParaModelo } from './geometria';
import type { AnotacionFoto, Marca, Perspectiva } from './tipos';

export const folioEstimacion = (n: number) => `E-${String(n).padStart(3, '0')}`;

export interface Estimacion {
  id: string;
  folio: number;
  titulo: string;
  ejemplar_ref: string | null;
  medicion_id: string | null;
  notas: string | null;
  resultado_original_id: number | null;
  creado_at: string;
}

export interface FotoEstimacion {
  id: string;
  path: string;
  ancho: number;
  alto: number;
  orden: number;
}

export interface CalibracionGuardada {
  medida_conocida?: { pulgadas: number; tolerancia: number; descripcion: string } | null;
  /** Claves de referencias anatómicas que se usan en esta foto. */
  referencias?: string[];
}

export interface AnotacionGuardada {
  id: number;
  foto_id: string;
  corrida_id: number | null;
  origen: 'ia' | 'usuario';
  perspectiva: Perspectiva;
  perspectiva_origen: 'ia' | 'usuario';
  marcas: Marca[];
  calibracion: CalibracionGuardada;
  creado_at: string;
}

export interface CorridaIA {
  id: number;
  proveedor: string;
  modelo: string;
  modelo_servido: string | null;
  version_prompt: string;
  version_esquema: string;
  esfuerzo: string | null;
  respuesta: RespuestaIA | null;
  uso: { entrada: number; salida: number } | null;
  duracion_ms: number | null;
  error: string | null;
  creado_at: string;
}

export interface ResultadoGuardado {
  id: number;
  algoritmo: string;
  bruta: number;
  bruta_min: number;
  bruta_max: number;
  incompleta: boolean;
  creado_at: string;
}

// ---------- Fotos ----------

export interface FotoNueva {
  base64: string;
  ancho: number;
  alto: number;
  uri: string;
}

/** Elige una o varias fotos y las deja al tamaño exacto con que las procesa la IA. */
export async function elegirFotos(): Promise<FotoNueva[]> {
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsMultipleSelection: true, selectionLimit: 6 });
  if (r.canceled || !r.assets?.length) return [];
  const salida: FotoNueva[] = [];
  for (const a of r.assets) {
    const ctx = ImageManipulator.manipulate(a.uri);
    const { ancho, alto } = tamanoParaModelo(a.width || 1, a.height || 1);
    if (ancho !== a.width || alto !== a.height) ctx.resize({ width: ancho, height: alto });
    const img = await ctx.renderAsync();
    // Volver a codificar quita los metadatos (EXIF, incluida la ubicación GPS).
    const out = await img.saveAsync({ format: SaveFormat.JPEG, compress: 0.85, base64: true });
    if (!out.base64) throw new Error('No se pudo procesar una foto');
    salida.push({ base64: out.base64, ancho: out.width, alto: out.height, uri: `data:image/jpeg;base64,${out.base64}` });
  }
  return salida;
}

export async function agregarFoto(estimacionId: string, f: FotoNueva, orden: number): Promise<FotoEstimacion> {
  const id = globalThis.crypto.randomUUID();
  const path = `mediciones/estimaciones/${estimacionId}/${id}.jpg`;
  await subirFoto(path, f.base64);
  const { data, error } = await supabase
    .from('estimacion_fotos')
    .insert({ id, estimacion_id: estimacionId, path, ancho: f.ancho, alto: f.alto, orden })
    .select('id, path, ancho, alto, orden')
    .single();
  if (error) {
    await supabase.storage.from('fotos').remove([path]);
    throw error;
  }
  return data as FotoEstimacion;
}

export async function quitarFoto(f: FotoEstimacion): Promise<void> {
  const { error } = await supabase.from('estimacion_fotos').delete().eq('id', f.id);
  if (error) throw error;
  await supabase.storage.from('fotos').remove([f.path]);
}

// ---------- IA ----------

export interface MetaIA {
  proveedor: string;
  modelo: string;
  modelo_servido: string;
  version_prompt: string;
  version_esquema: string;
  esfuerzo: string;
  uso: { entrada: number; salida: number };
  duracion_ms: number;
}

/**
 * Manda las fotos a la función del servidor, guarda la corrida (también si falla)
 * y regresa las anotaciones de la IA ya guardadas como versión nueva.
 */
export async function analizarConIA(estimacionId: string, fotos: FotoEstimacion[], esfuerzo = 'high'): Promise<{ corrida: CorridaIA; anotaciones: AnotacionGuardada[] }> {
  const { data: s } = await supabase.auth.getSession();
  const token = s.session?.access_token;
  if (!token) throw new Error('Tu sesión venció; vuelve a entrar');
  const url = `${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/estimador-ia`;
  const r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fotos: fotos.map((f) => ({ path: f.path, ancho: f.ancho, alto: f.alto })), esfuerzo }),
  });
  const texto = (await r.text()).trim();
  let cuerpo: { respuesta?: RespuestaIA; meta?: MetaIA; error?: string; duracion_ms?: number };
  try {
    cuerpo = JSON.parse(texto);
  } catch {
    throw new Error(`La función de IA respondió algo inesperado (${r.status})`);
  }
  const fila = {
    estimacion_id: estimacionId,
    proveedor: cuerpo.meta?.proveedor ?? 'anthropic',
    modelo: cuerpo.meta?.modelo ?? 'desconocido',
    modelo_servido: cuerpo.meta?.modelo_servido ?? null,
    version_prompt: cuerpo.meta?.version_prompt ?? '?',
    version_esquema: cuerpo.meta?.version_esquema ?? '?',
    esfuerzo: cuerpo.meta?.esfuerzo ?? esfuerzo,
    fotos: fotos.map((f) => f.id),
    respuesta: cuerpo.respuesta ?? null,
    uso: cuerpo.meta?.uso ?? null,
    duracion_ms: cuerpo.meta?.duracion_ms ?? cuerpo.duracion_ms ?? null,
    error: cuerpo.error ?? (r.ok ? null : `HTTP ${r.status}`),
  };
  const { data: corrida, error } = await supabase.from('estimacion_corridas_ia').insert(fila).select('*').single();
  if (error) throw error;
  if (!cuerpo.respuesta) throw new Error(cuerpo.error ?? 'La IA no regresó resultado');
  const nuevas = anotacionesDeRespuesta(cuerpo.respuesta, fotos);
  const anotaciones = await guardarAnotaciones(
    estimacionId,
    nuevas.map((a) => ({ anotacion: a, calibracion: { referencias: ['oreja_largo', 'orejas_puntas'], medida_conocida: null } })),
    'ia',
    (corrida as CorridaIA).id,
  );
  return { corrida: corrida as CorridaIA, anotaciones };
}

// ---------- Versiones ----------

export async function guardarAnotaciones(
  estimacionId: string,
  lista: { anotacion: AnotacionFoto; calibracion: CalibracionGuardada }[],
  origen: 'ia' | 'usuario',
  corridaId: number | null = null,
): Promise<AnotacionGuardada[]> {
  if (!lista.length) return [];
  const { data, error } = await supabase
    .from('estimacion_anotaciones')
    .insert(
      lista.map(({ anotacion: a, calibracion }) => ({
        estimacion_id: estimacionId,
        foto_id: a.fotoId,
        corrida_id: corridaId,
        origen,
        perspectiva: a.perspectiva,
        perspectiva_origen: a.perspectivaOrigen,
        marcas: a.marcas,
        calibracion,
      })),
    )
    .select('*');
  if (error) throw error;
  return data as AnotacionGuardada[];
}

export async function guardarResultado(
  estimacionId: string,
  r: Resultado,
  anotacionIds: number[],
  escalas: Calibracion[],
  referencias: ReferenciaAnatomica[],
): Promise<ResultadoGuardado> {
  const { data, error } = await supabase
    .from('estimacion_resultados')
    .insert({
      estimacion_id: estimacionId,
      algoritmo: r.algoritmo,
      config: CONFIG_INICIAL,
      anotaciones: anotacionIds,
      escalas,
      referencias,
      componentes: r.componentes.map(({ fuentes, ...c }) => ({ ...c, fotos: fuentes.map((f) => f.fotoId) })),
      faltantes: r.faltantes,
      bruta: r.bruta,
      bruta_min: Math.round(r.brutaMin * 1000) / 1000,
      bruta_max: Math.round(r.brutaMax * 1000) / 1000,
      incompleta: r.incompleta,
    })
    .select('id, algoritmo, bruta, bruta_min, bruta_max, incompleta, creado_at')
    .single();
  if (error) throw error;
  return data as ResultadoGuardado;
}

export async function cargarReferencias(): Promise<ReferenciaAnatomica[]> {
  const { data, error } = await supabase.from('calibracion_referencias').select('*').order('clave');
  if (error) throw error;
  return (data ?? []).map((r) => ({ ...r, pulgadas: Number(r.pulgadas), desviacion: Number(r.desviacion) })) as ReferenciaAnatomica[];
}

/** Última versión de anotación de cada foto. */
export function ultimasPorFoto(lista: AnotacionGuardada[]): Map<string, AnotacionGuardada> {
  const m = new Map<string, AnotacionGuardada>();
  for (const a of [...lista].sort((x, y) => x.id - y.id)) m.set(a.foto_id, a);
  return m;
}
