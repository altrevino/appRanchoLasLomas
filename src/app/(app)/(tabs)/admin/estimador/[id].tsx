/**
 * Estimación B&C (solo administrador). /admin/estimador/nueva crea una;
 * /admin/estimador/<id> la edita.
 * Flujo: fotos → IA propone marcas → el usuario corrige → calibración por foto →
 * cálculo determinista con desglose y rango → guardar versión.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Aviso, Boton, Campo, Encabezado, Etiqueta, Filete, Opcion, Titulo } from '../../../../../components/consulta';
import { COLOR_MARCA, Lienzo, type ModoLienzo } from '../../../../../components/estimador/Lienzo';
import { useUrlsFotos } from '../../../../../lib/bitacora/fotos';
import { estimar, type Componente } from '../../../../../lib/estimador/bc';
import { combinar, escalaAnatomica, escalaPorMedida, type Calibracion, type ReferenciaAnatomica } from '../../../../../lib/estimador/calibracion';
import {
  agregarFoto,
  analizarConIA,
  cargarReferencias,
  elegirFotos,
  folioEstimacion,
  guardarAnotaciones,
  guardarResultado,
  quitarFoto,
  ultimasPorFoto,
  type AnotacionGuardada,
  type CalibracionGuardada,
  type CorridaIA,
  type Estimacion,
  type FotoEstimacion,
  type ResultadoGuardado,
} from '../../../../../lib/estimador/datos';
import { nombreMarca, PERSPECTIVAS, type AnotacionFoto, type Estado, type Lado, type Marca, type Perspectiva, type Punto, type TipoMarca } from '../../../../../lib/estimador/tipos';
import { formato } from '../../../../../lib/mediciones/calculo';
import { mensajeDeError, supabase } from '../../../../../lib/supabase';
import { borde, espacio, radio, temas, tipografia } from '../../../../../theme';

const t = temas.consulta;

interface Trabajo {
  anotacion: AnotacionFoto;
  calibracion: CalibracionGuardada;
  /** id de la versión guardada de la que sale (null si nunca se guardó). */
  base: number | null;
  sucia: boolean;
}

const ORDEN_TIPO: TipoMarca[] = ['viga', 'g', 'ap', 'h', 'abertura', 'ojo', 'oreja', 'base_asta', 'referencia'];
const TIPOS_NUEVOS: { tipo: TipoMarca; nombre: string; lado: boolean; indice: boolean }[] = [
  { tipo: 'viga', nombre: 'Main Beam', lado: true, indice: false },
  { tipo: 'g', nombre: 'G', lado: true, indice: true },
  { tipo: 'ap', nombre: 'AP', lado: true, indice: true },
  { tipo: 'h', nombre: 'H', lado: true, indice: true },
  { tipo: 'abertura', nombre: 'Inside Spread', lado: false, indice: false },
  { tipo: 'oreja', nombre: 'Oreja', lado: true, indice: false },
  { tipo: 'ojo', nombre: 'Ojo', lado: true, indice: false },
  { tipo: 'referencia', nombre: 'Medida conocida', lado: false, indice: false },
];
const ESTADOS: { valor: Estado; nombre: string }[] = [
  { valor: 'observado', nombre: 'Observado' },
  { valor: 'estimado', nombre: 'Estimado' },
  { valor: 'no_observable', nombre: 'No observable' },
];

const oct = (pulgadas: number) => formato(Math.round(pulgadas * 8));
const nombreComponente = (c: Pick<Componente, 'tipo' | 'lado' | 'indice'>) => nombreMarca({ tipo: c.tipo, lado: c.lado, indice: c.indice });
const nombreClave = (clave: string) => {
  if (clave === 'abertura') return 'Inside Spread';
  const m = /^([a-z]+)(\d*)_([di])$/.exec(clave);
  if (!m) return clave;
  return nombreMarca({ tipo: m[1] as TipoMarca, indice: m[2] ? Number(m[2]) : undefined, lado: m[3] as Lado });
};

function escalasDe(trabajo: Trabajo, refs: ReferenciaAnatomica[]): { todas: Calibracion[]; final: Calibracion | null } {
  const a = trabajo.anotacion;
  const todas: Calibracion[] = [];
  const usadas = new Set(trabajo.calibracion.referencias ?? []);
  for (const r of refs) {
    if (!usadas.has(r.clave)) continue;
    const c = escalaAnatomica(a, r);
    if (c) todas.push(c);
  }
  const mc = trabajo.calibracion.medida_conocida;
  const ref = a.marcas.find((m) => m.tipo === 'referencia' && m.estado !== 'no_observable');
  if (mc && ref) {
    const c = escalaPorMedida(a.fotoId, ref, mc.pulgadas, mc.tolerancia, mc.descripcion || 'Medida conocida');
    if (c) todas.push(c);
  }
  return { todas, final: combinar(a.fotoId, todas) };
}

export default function EstimacionPantalla() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const nueva = id === 'nueva';
  const [est, setEst] = useState<Estimacion | null>(null);
  const [fotos, setFotos] = useState<FotoEstimacion[]>([]);
  const [trabajo, setTrabajo] = useState<Record<string, Trabajo>>({});
  const [corrida, setCorrida] = useState<CorridaIA | null>(null);
  const [resultados, setResultados] = useState<ResultadoGuardado[]>([]);
  const [refs, setRefs] = useState<ReferenciaAnatomica[]>([]);
  const [activa, setActiva] = useState(0);
  const [seleccion, setSeleccion] = useState<string | null>(null);
  const [modo, setModo] = useState<ModoLienzo>('editar');
  const [titulo, setTitulo] = useState('');
  const [ejemplar, setEjemplar] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<null | 'fotos' | 'ia' | 'guardar' | 'crear' | 'borrar'>(null);
  const [confirmarBorrar, setConfirmarBorrar] = useState(false);
  const [nuevaMarca, setNuevaMarca] = useState<{ tipo: TipoMarca; lado: Lado; indice: number }>({ tipo: 'ap', lado: 'd', indice: 1 });

  const cargar = useCallback(async () => {
    if (nueva) return;
    try {
      const [e, f, a, c, r, rf] = await Promise.all([
        supabase.from('estimaciones').select('*').eq('id', id).single(),
        supabase.from('estimacion_fotos').select('id, path, ancho, alto, orden').eq('estimacion_id', id).order('orden'),
        supabase.from('estimacion_anotaciones').select('*').eq('estimacion_id', id).order('id'),
        supabase.from('estimacion_corridas_ia').select('*').eq('estimacion_id', id).order('id', { ascending: false }).limit(1),
        supabase.from('estimacion_resultados').select('id, algoritmo, bruta, bruta_min, bruta_max, incompleta, creado_at').eq('estimacion_id', id).order('id', { ascending: false }),
        cargarReferencias(),
      ]);
      for (const x of [e, f, a, c, r]) if (x.error) throw x.error;
      const estimacion = e.data as Estimacion;
      setEst(estimacion);
      setTitulo(estimacion.titulo);
      setEjemplar(estimacion.ejemplar_ref ?? '');
      const lista = (f.data ?? []) as FotoEstimacion[];
      setFotos(lista);
      const ultimas = ultimasPorFoto((a.data ?? []) as AnotacionGuardada[]);
      const tr: Record<string, Trabajo> = {};
      for (const foto of lista) {
        const u = ultimas.get(foto.id);
        tr[foto.id] = u
          ? {
              anotacion: { fotoId: foto.id, ancho: foto.ancho, alto: foto.alto, perspectiva: u.perspectiva, perspectivaOrigen: u.perspectiva_origen, marcas: u.marcas },
              calibracion: u.calibracion ?? {},
              base: u.id,
              sucia: false,
            }
          : {
              anotacion: { fotoId: foto.id, ancho: foto.ancho, alto: foto.alto, perspectiva: 'otra', perspectivaOrigen: 'usuario', marcas: [] },
              calibracion: { referencias: ['oreja_largo', 'orejas_puntas'], medida_conocida: null },
              base: null,
              sucia: false,
            };
      }
      setTrabajo(tr);
      setCorrida(((c.data ?? [])[0] as CorridaIA) ?? null);
      setResultados((r.data ?? []).map((x) => ({ ...x, bruta_min: Number(x.bruta_min), bruta_max: Number(x.bruta_max) })) as ResultadoGuardado[]);
      setRefs(rf);
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }, [id, nueva]);

  useEffect(() => {
    const t0 = setTimeout(cargar, 0);
    return () => clearTimeout(t0);
  }, [cargar]);

  const urls = useUrlsFotos(fotos.map((f) => f.path));
  const foto = fotos[activa] ?? null;
  const tr = foto ? trabajo[foto.id] : null;
  const marcaSel = tr?.anotacion.marcas.find((m) => m.id === seleccion) ?? null;

  const escalas = useMemo(() => {
    const m = new Map<string, { todas: Calibracion[]; final: Calibracion | null }>();
    for (const f of fotos) if (trabajo[f.id]) m.set(f.id, escalasDe(trabajo[f.id], refs));
    return m;
  }, [fotos, trabajo, refs]);

  const resultado = useMemo(() => {
    const anot = fotos.map((f) => trabajo[f.id]?.anotacion).filter((a): a is AnotacionFoto => !!a);
    const mapa = new Map<string, Calibracion>();
    for (const [fid, e] of escalas) if (e.final) mapa.set(fid, e.final);
    return anot.some((a) => a.marcas.length) ? estimar(anot, mapa) : null;
  }, [fotos, trabajo, escalas]);

  const haySucias = Object.values(trabajo).some((x) => x.sucia);

  // ---------- edición ----------

  function cambiar(fotoId: string, f: (w: Trabajo) => Trabajo) {
    setTrabajo((todo) => (todo[fotoId] ? { ...todo, [fotoId]: { ...f(todo[fotoId]), sucia: true } } : todo));
    setAviso(null);
  }
  function cambiarMarca(marcaId: string, f: (m: Marca) => Marca) {
    if (!foto) return;
    cambiar(foto.id, (w) => ({ ...w, anotacion: { ...w.anotacion, marcas: w.anotacion.marcas.map((m) => (m.id === marcaId ? { ...f(m), origen: 'usuario' } : m)) } }));
  }
  const moverPunto = (marcaId: string, i: number, p: Punto) => cambiarMarca(marcaId, (m) => ({ ...m, puntos: m.puntos.map((q, j) => (j === i ? p : q)) }));
  function agregarPunto(p: Punto) {
    if (!marcaSel) return;
    const [, max] = limites(marcaSel.tipo);
    cambiarMarca(marcaSel.id, (m) => ({ ...m, estado: m.estado === 'no_observable' ? 'observado' : m.estado, puntos: m.puntos.length >= max ? m.puntos : [...m.puntos, p] }));
    if (marcaSel.puntos.length + 1 >= max) setModo('editar');
  }
  function crearMarca() {
    if (!foto) return;
    const def = TIPOS_NUEVOS.find((x) => x.tipo === nuevaMarca.tipo)!;
    const m: Marca = {
      id: `${foto.id.slice(0, 8)}-u-${Date.now().toString(36)}`,
      tipo: nuevaMarca.tipo,
      lado: def.lado ? nuevaMarca.lado : undefined,
      indice: def.indice ? nuevaMarca.indice : undefined,
      puntos: [],
      estado: 'observado',
      origen: 'usuario',
    };
    cambiar(foto.id, (w) => ({ ...w, anotacion: { ...w.anotacion, marcas: [...w.anotacion.marcas, m] } }));
    setSeleccion(m.id);
    setModo('colocar');
  }
  function borrarMarca(marcaId: string) {
    if (!foto) return;
    cambiar(foto.id, (w) => ({ ...w, anotacion: { ...w.anotacion, marcas: w.anotacion.marcas.filter((m) => m.id !== marcaId) } }));
    setSeleccion(null);
    setModo('editar');
  }

  // ---------- acciones ----------

  async function crear() {
    setError(null);
    if (!titulo.trim()) return setError('Escribe un nombre para la estimación (por ejemplo, el ejemplar o el cazador).');
    const ref = ejemplar.trim().toUpperCase();
    if (ref && !/^EJ\d{2}$/.test(ref)) return setError('El ejemplar de referencia va como EJ01, EJ02…');
    setOcupado('crear');
    const { data, error: e } = await supabase.from('estimaciones').insert({ titulo: titulo.trim(), ejemplar_ref: ref || null }).select('id').single();
    setOcupado(null);
    if (e) return setError(mensajeDeError(e));
    router.replace({ pathname: '/admin/estimador/[id]', params: { id: data.id } });
  }

  async function guardarDatos() {
    if (!est) return;
    const ref = ejemplar.trim().toUpperCase();
    if (ref && !/^EJ\d{2}$/.test(ref)) return setError('El ejemplar de referencia va como EJ01, EJ02…');
    const { error: e } = await supabase.from('estimaciones').update({ titulo: titulo.trim() || est.titulo, ejemplar_ref: ref || null }).eq('id', est.id);
    if (e) setError(mensajeDeError(e));
  }

  async function subirFotos() {
    if (!est) return;
    setError(null);
    setOcupado('fotos');
    try {
      const nuevas = await elegirFotos();
      if (fotos.length + nuevas.length > 6) throw new Error('Máximo 6 fotos por estimación.');
      for (const [i, f] of nuevas.entries()) await agregarFoto(est.id, f, fotos.length + i);
      await cargar();
      if (nuevas.length) setActiva(fotos.length);
    } catch (err) {
      setError(mensajeDeError(err));
    }
    setOcupado(null);
  }

  async function quitar(f: FotoEstimacion) {
    setError(null);
    try {
      await quitarFoto(f);
      setActiva(0);
      setSeleccion(null);
      await cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  async function analizar() {
    if (!est || !fotos.length) return;
    setError(null);
    setAviso(null);
    setOcupado('ia');
    try {
      const { corrida: c } = await analizarConIA(est.id, fotos);
      setCorrida(c);
      setSeleccion(null);
      await cargar();
      setAviso('La IA terminó. Revisa y corrige las marcas de cada foto antes de guardar.');
    } catch (err) {
      setError(mensajeDeError(err));
      await cargar();
    }
    setOcupado(null);
  }

  async function guardar() {
    if (!est || !resultado) return;
    setError(null);
    setOcupado('guardar');
    try {
      const sucias = fotos.filter((f) => trabajo[f.id]?.sucia);
      const nuevas = await guardarAnotaciones(
        est.id,
        sucias.map((f) => ({ anotacion: trabajo[f.id].anotacion, calibracion: trabajo[f.id].calibracion })),
        'usuario',
      );
      const ids = fotos.map((f) => nuevas.find((n) => n.foto_id === f.id)?.id ?? trabajo[f.id]?.base).filter((x): x is number => x != null);
      const escalasUsadas = [...escalas.values()].map((e) => e.final).filter((c): c is Calibracion => !!c);
      const r = await guardarResultado(est.id, resultado, ids, escalasUsadas, refs);
      setResultados((l) => [r, ...l]);
      setTrabajo((todo) => {
        const copia = { ...todo };
        for (const n of nuevas) if (copia[n.foto_id]) copia[n.foto_id] = { ...copia[n.foto_id], base: n.id, sucia: false };
        return copia;
      });
      setAviso(`Versión guardada: ${resultado.incompleta ? 'al menos ' : ''}${formato(resultado.bruta)}.`);
    } catch (err) {
      setError(mensajeDeError(err));
    }
    setOcupado(null);
  }

  async function borrar() {
    if (!est) return;
    if (!confirmarBorrar) return setConfirmarBorrar(true);
    setOcupado('borrar');
    const paths = fotos.map((f) => f.path);
    const { error: e } = await supabase.from('estimaciones').delete().eq('id', est.id);
    if (e) {
      setOcupado(null);
      return setError(mensajeDeError(e));
    }
    if (paths.length) await supabase.storage.from('fotos').remove(paths);
    router.back();
  }

  // ---------- vistas ----------

  if (nueva) {
    return (
      <View style={estilos.raiz}>
        <Encabezado />
        <ScrollView contentContainerStyle={estilos.contenido} keyboardShouldPersistTaps="handled">
          <Titulo>Nueva estimación</Titulo>
          <Campo etiqueta="Nombre" value={titulo} onChangeText={setTitulo} placeholder="Ej. Venado de Petrolera, cazador" maxLength={80} />
          <Campo etiqueta="Ejemplar de referencia (opcional)" value={ejemplar} onChangeText={setEjemplar} placeholder="EJ08" maxLength={4} autoCapitalize="characters" ayuda="Solo para los ejemplares del juego de prueba." />
          {error ? <Aviso>{error}</Aviso> : null}
          <Boton onPress={crear} cargando={ocupado === 'crear'}>
            Crear estimación
          </Boton>
        </ScrollView>
      </View>
    );
  }

  if (!est) {
    return (
      <View style={estilos.raiz}>
        <Encabezado />
        <View style={estilos.contenido}>{error ? <Aviso>{error}</Aviso> : <Text style={[tipografia.cuerpo, { color: t.textoSecundario }]}>Cargando…</Text>}</View>
      </View>
    );
  }

  const marcasOrdenadas = tr
    ? [...tr.anotacion.marcas].sort((a, b) => ORDEN_TIPO.indexOf(a.tipo) - ORDEN_TIPO.indexOf(b.tipo) || (a.lado ?? '').localeCompare(b.lado ?? '') || (a.indice ?? 0) - (b.indice ?? 0))
    : [];
  const esc = foto ? escalas.get(foto.id) : undefined;
  const conteo = corrida?.respuesta?.conteo;
  const marcadas = (lado: Lado, tipos: TipoMarca[]) =>
    Object.values(trabajo).reduce((n, w) => Math.max(n, w.anotacion.marcas.filter((m) => m.lado === lado && tipos.includes(m.tipo) && m.estado !== 'no_observable').length), 0);
  const notasFoto = corrida?.respuesta?.fotos.find((f) => f.indice === activa + 1)?.notas;
  const defNueva = TIPOS_NUEVOS.find((x) => x.tipo === nuevaMarca.tipo)!;

  return (
    <View style={estilos.raiz}>
      <Encabezado />
      <ScrollView contentContainerStyle={estilos.contenido} keyboardShouldPersistTaps="handled">
        <Titulo>{`Estimación ${folioEstimacion(est.folio)}`}</Titulo>
        <View style={estilos.dos}>
          <View style={{ flex: 2 }}>
            <Campo etiqueta="Nombre" value={titulo} onChangeText={setTitulo} onBlur={guardarDatos} maxLength={80} />
          </View>
          <View style={{ flex: 1 }}>
            <Campo etiqueta="Ejemplar" value={ejemplar} onChangeText={setEjemplar} onBlur={guardarDatos} placeholder="EJ08" maxLength={4} autoCapitalize="characters" />
          </View>
        </View>

        {/* Fotos */}
        <Titulo nivel={2}>Fotos</Titulo>
        <ScrollView horizontal contentContainerStyle={{ gap: espacio.s }}>
          {fotos.map((f, i) => (
            <Pressable
              key={f.id}
              onPress={() => (setActiva(i), setSeleccion(null), setModo('editar'))}
              accessibilityRole="button"
              accessibilityLabel={`Foto ${i + 1}`}
              style={[estilos.miniatura, i === activa && { borderColor: t.primario, borderWidth: 3 }]}
            >
              {urls[f.path] ? <Image source={{ uri: urls[f.path] }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
              <Text style={estilos.numero}>{i + 1}</Text>
              {trabajo[f.id]?.sucia ? <View style={estilos.punto} /> : null}
            </Pressable>
          ))}
        </ScrollView>
        <View style={estilos.dos}>
          <View style={{ flex: 1 }}>
            <Boton variante="secundario" onPress={subirFotos} cargando={ocupado === 'fotos'} deshabilitado={fotos.length >= 6}>
              Agregar fotos
            </Boton>
          </View>
          <View style={{ flex: 1 }}>
            <Boton onPress={analizar} cargando={ocupado === 'ia'} deshabilitado={!fotos.length || !!ocupado}>
              Analizar con IA
            </Boton>
          </View>
        </View>
        {ocupado === 'ia' ? <Aviso tono="alerta">La IA está revisando las fotos. Puede tardar de 1 a 3 minutos; no cierres esta pantalla.</Aviso> : null}
        {corrida ? (
          <View style={estilos.tarjeta}>
            <Etiqueta>Último análisis de IA</Etiqueta>
            {corrida.error ? <Aviso>{corrida.error}</Aviso> : null}
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
              {[
                corrida.modelo_servido ?? corrida.modelo,
                `instrucciones ${corrida.version_prompt}`,
                `esquema ${corrida.version_esquema}`,
                corrida.duracion_ms ? `${Math.round(corrida.duracion_ms / 1000)} s` : null,
                corrida.uso ? `${corrida.uso.entrada.toLocaleString('es-MX')} + ${corrida.uso.salida.toLocaleString('es-MX')} tokens` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {conteo ? (
              <Text style={[tipografia.cuerpo, { color: t.texto }]}>
                {`La IA contó ${conteo.puntas_derecha} puntas der. (${conteo.atipicas_derecha} atípicas) y ${conteo.puntas_izquierda} izq. (${conteo.atipicas_izquierda} atípicas). Marcadas ahora: ${marcadas('d', ['viga', 'g', 'ap'])} der. y ${marcadas('i', ['viga', 'g', 'ap'])} izq.`}
              </Text>
            ) : null}
            {corrida.respuesta?.advertencias.map((a, i) => (
              <Text key={i} style={[tipografia.secundario, { color: t.alerta }]}>{`• ${a}`}</Text>
            ))}
          </View>
        ) : null}

        {/* Editor de la foto activa */}
        {foto && tr ? (
          <View style={{ gap: espacio.m }}>
            <Filete />
            <Titulo nivel={2}>{`Foto ${activa + 1}`}</Titulo>
            <Etiqueta>{`Perspectiva${tr.anotacion.perspectivaOrigen === 'ia' ? ' (según la IA)' : ''}`}</Etiqueta>
            <View style={estilos.opciones}>
              {PERSPECTIVAS.map((p) => (
                <Opcion
                  key={p.valor}
                  activa={tr.anotacion.perspectiva === p.valor}
                  onPress={() => cambiar(foto.id, (w) => ({ ...w, anotacion: { ...w.anotacion, perspectiva: p.valor as Perspectiva, perspectivaOrigen: 'usuario' } }))}
                >
                  {p.nombre}
                </Opcion>
              ))}
            </View>
            {notasFoto ? <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{`IA: ${notasFoto}`}</Text> : null}
            <View style={estilos.opciones}>
              {(
                [
                  ['editar', 'Editar puntos'],
                  ['colocar', 'Agregar puntos'],
                  ['mover', 'Mover foto'],
                ] as const
              ).map(([m, n]) => (
                <Opcion key={m} activa={modo === m} onPress={() => setModo(m)}>
                  {n}
                </Opcion>
              ))}
            </View>
            <Lienzo
              key={`${foto.id}-${tr.anotacion.marcas.length > 0}`}
              uri={urls[foto.path]}
              ancho={foto.ancho}
              alto={foto.alto}
              marcas={tr.anotacion.marcas}
              seleccion={seleccion}
              modo={modo}
              onSeleccionar={setSeleccion}
              onMoverPunto={moverPunto}
              onAgregarPunto={agregarPunto}
            />
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
              {modo === 'colocar'
                ? marcaSel
                  ? `Toca la foto para agregar puntos a ${nombreMarca(marcaSel)}, en orden de la base a la punta.`
                  : 'Selecciona una marca de la lista para agregarle puntos.'
                : modo === 'mover'
                  ? 'Arrastra para mover la foto. Usa + para acercar.'
                  : 'Toca un punto para seleccionar su marca y arrástralo para corregirlo. Línea punteada: estimado.'}
            </Text>

            {/* Marca seleccionada */}
            {marcaSel ? (
              <View style={[estilos.tarjeta, { borderColor: COLOR_MARCA[marcaSel.tipo] === '#FFFFFF' ? t.borde : COLOR_MARCA[marcaSel.tipo], borderWidth: 2 }]}>
                <View style={estilos.fila}>
                  <Text style={[tipografia.cuerpoFuerte, { color: t.texto, flex: 1 }]}>{`${nombreMarca(marcaSel)} · ${marcaSel.puntos.length} puntos`}</Text>
                  <Text onPress={() => setSeleccion(null)} accessibilityRole="button" style={[tipografia.secundario, { color: t.primario, fontWeight: '600' }]}>
                    Cerrar
                  </Text>
                </View>
                {marcaSel.nota ? <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{`IA: ${marcaSel.nota}`}</Text> : null}
                <View style={estilos.opciones}>
                  {ESTADOS.map((e) => (
                    <Opcion key={e.valor} activa={marcaSel.estado === e.valor} onPress={() => cambiarMarca(marcaSel.id, (m) => ({ ...m, estado: e.valor }))}>
                      {e.nombre}
                    </Opcion>
                  ))}
                </View>
                {marcaSel.tipo === 'g' || marcaSel.tipo === 'ap' ? (
                  <View style={estilos.opciones}>
                    <Opcion activa={marcaSel.tipo === 'g'} onPress={() => cambiarMarca(marcaSel.id, (m) => ({ ...m, tipo: 'g' }))}>
                      Típica (G)
                    </Opcion>
                    <Opcion activa={marcaSel.tipo === 'ap'} onPress={() => cambiarMarca(marcaSel.id, (m) => ({ ...m, tipo: 'ap' }))}>
                      Atípica (AP)
                    </Opcion>
                  </View>
                ) : null}
                {marcaSel.lado ? (
                  <View style={estilos.opciones}>
                    {(['d', 'i'] as Lado[]).map((l) => (
                      <Opcion key={l} activa={marcaSel.lado === l} onPress={() => cambiarMarca(marcaSel.id, (m) => ({ ...m, lado: l }))}>
                        {l === 'd' ? 'Derecha del venado' : 'Izquierda del venado'}
                      </Opcion>
                    ))}
                  </View>
                ) : null}
                {marcaSel.indice != null ? (
                  <View style={estilos.fila}>
                    <Text style={[tipografia.cuerpo, { color: t.texto, flex: 1 }]}>Número</Text>
                    <Paso onPress={() => cambiarMarca(marcaSel.id, (m) => ({ ...m, indice: Math.max(1, (m.indice ?? 1) - 1) }))}>−</Paso>
                    <Text style={[tipografia.cuerpoFuerte, { color: t.texto, minWidth: 28, textAlign: 'center' }]}>{String(marcaSel.indice)}</Text>
                    <Paso onPress={() => cambiarMarca(marcaSel.id, (m) => ({ ...m, indice: Math.min(m.tipo === 'h' ? 4 : 10, (m.indice ?? 1) + 1) }))}>+</Paso>
                  </View>
                ) : null}
                <View style={estilos.opciones}>
                  <Opcion activa={false} onPress={() => setModo('colocar')}>
                    Agregar puntos
                  </Opcion>
                  <Opcion activa={false} onPress={() => cambiarMarca(marcaSel.id, (m) => ({ ...m, puntos: m.puntos.slice(0, -1) }))}>
                    Quitar último punto
                  </Opcion>
                  <Opcion activa={false} onPress={() => borrarMarca(marcaSel.id)}>
                    Borrar marca
                  </Opcion>
                </View>
              </View>
            ) : null}

            {/* Nueva marca */}
            <View style={estilos.tarjeta}>
              <Etiqueta>Nueva marca</Etiqueta>
              <View style={estilos.opciones}>
                {TIPOS_NUEVOS.map((x) => (
                  <Opcion key={x.tipo} activa={nuevaMarca.tipo === x.tipo} onPress={() => setNuevaMarca((n) => ({ ...n, tipo: x.tipo }))}>
                    {x.nombre}
                  </Opcion>
                ))}
              </View>
              {defNueva.lado ? (
                <View style={estilos.opciones}>
                  {(['d', 'i'] as Lado[]).map((l) => (
                    <Opcion key={l} activa={nuevaMarca.lado === l} onPress={() => setNuevaMarca((n) => ({ ...n, lado: l }))}>
                      {l === 'd' ? 'Derecha' : 'Izquierda'}
                    </Opcion>
                  ))}
                </View>
              ) : null}
              {defNueva.indice ? (
                <View style={estilos.fila}>
                  <Text style={[tipografia.cuerpo, { color: t.texto, flex: 1 }]}>Número</Text>
                  <Paso onPress={() => setNuevaMarca((n) => ({ ...n, indice: Math.max(1, n.indice - 1) }))}>−</Paso>
                  <Text style={[tipografia.cuerpoFuerte, { color: t.texto, minWidth: 28, textAlign: 'center' }]}>{String(nuevaMarca.indice)}</Text>
                  <Paso onPress={() => setNuevaMarca((n) => ({ ...n, indice: Math.min(n.tipo === 'h' ? 4 : 10, n.indice + 1) }))}>+</Paso>
                </View>
              ) : null}
              <Boton variante="secundario" onPress={crearMarca}>
                {`Agregar ${nombreMarca({ tipo: nuevaMarca.tipo, lado: defNueva.lado ? nuevaMarca.lado : undefined, indice: defNueva.indice ? nuevaMarca.indice : undefined })}`}
              </Boton>
            </View>

            {/* Lista de marcas */}
            <View style={estilos.lista}>
              {marcasOrdenadas.map((m) => (
                <Pressable
                  key={m.id}
                  onPress={() => (setSeleccion(m.id), setModo('editar'))}
                  accessibilityRole="button"
                  style={[estilos.filaMarca, m.id === seleccion && { backgroundColor: t.superficieActiva }]}
                >
                  <View style={[estilos.color, { backgroundColor: COLOR_MARCA[m.tipo] }]} />
                  <Text style={[tipografia.cuerpo, { color: t.texto, flex: 1 }]}>{nombreMarca(m)}</Text>
                  <Text style={[tipografia.secundario, { color: m.estado === 'observado' ? t.textoSecundario : m.estado === 'estimado' ? t.alerta : t.error }]}>
                    {m.estado === 'observado' ? (m.origen === 'ia' ? 'IA' : 'corregida') : m.estado === 'estimado' ? 'estimado' : 'no observable'}
                  </Text>
                </Pressable>
              ))}
              {!marcasOrdenadas.length ? <Text style={[tipografia.secundario, { color: t.textoSecundario, padding: espacio.m }]}>Sin marcas. Analiza con IA o agrégalas a mano.</Text> : null}
            </View>

            {/* Calibración */}
            <View style={estilos.tarjeta}>
              <Etiqueta>Calibración de esta foto</Etiqueta>
              <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
                Las referencias en la cabeza (orejas, ojos) están a la misma distancia que las astas. Un letrero o una persona suelen estar más cerca o más lejos y desvían la escala.
              </Text>
              <View style={estilos.opciones}>
                {refs.map((r) => {
                  const usada = (tr.calibracion.referencias ?? []).includes(r.clave);
                  return (
                    <Opcion
                      key={r.clave}
                      activa={usada}
                      onPress={() =>
                        cambiar(foto.id, (w) => {
                          const lista = new Set(w.calibracion.referencias ?? []);
                          if (lista.has(r.clave)) lista.delete(r.clave);
                          else lista.add(r.clave);
                          return { ...w, calibracion: { ...w.calibracion, referencias: [...lista] } };
                        })
                      }
                    >
                      {`${r.nombre} ${r.pulgadas}" ± ${r.desviacion}"${r.validada ? '' : ' · sin validar'}`}
                    </Opcion>
                  );
                })}
              </View>
              {tr.anotacion.marcas.some((m) => m.tipo === 'referencia') ? (
                <View style={estilos.dos}>
                  <View style={{ flex: 2 }}>
                    <Campo
                      etiqueta="Qué es"
                      value={tr.calibracion.medida_conocida?.descripcion ?? ''}
                      onChangeText={(v) => cambiar(foto.id, (w) => ({ ...w, calibracion: { ...w.calibracion, medida_conocida: { pulgadas: w.calibracion.medida_conocida?.pulgadas ?? 0, tolerancia: w.calibracion.medida_conocida?.tolerancia ?? 0.25, descripcion: v } } }))}
                      placeholder="Tarjeta de calibración"
                      maxLength={60}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Campo
                      etiqueta="Pulgadas"
                      value={tr.calibracion.medida_conocida?.pulgadas ? String(tr.calibracion.medida_conocida.pulgadas) : ''}
                      onChangeText={(v) => {
                        const n = Number(v.replace(',', '.'));
                        cambiar(foto.id, (w) => ({ ...w, calibracion: { ...w.calibracion, medida_conocida: { pulgadas: Number.isFinite(n) ? n : 0, tolerancia: w.calibracion.medida_conocida?.tolerancia ?? 0.25, descripcion: w.calibracion.medida_conocida?.descripcion ?? '' } } }));
                      }}
                      keyboardType="decimal-pad"
                    />
                  </View>
                </View>
              ) : (
                <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>Si en la foto hay algo de medida conocida, agrega una marca «Medida conocida» sobre ese objeto.</Text>
              )}
              {esc?.todas.map((c, i) => (
                <Text key={i} style={[tipografia.secundario, { color: t.texto }]}>{`• ${c.descripcion}: 100 px = ${(c.pulgadasPorPx * 100).toFixed(2)}" (± ${(c.errorRelativo * 100).toFixed(0)} %)`}</Text>
              ))}
              {esc?.final ? (
                <Text style={[tipografia.cuerpoFuerte, { color: t.titulo }]}>{`Escala: 100 px = ${(esc.final.pulgadasPorPx * 100).toFixed(2)}" (± ${(esc.final.errorRelativo * 100).toFixed(0)} %)`}</Text>
              ) : (
                <Aviso tono="alerta">Esta foto no tiene escala: marca las orejas, los ojos o una medida conocida. Sin escala, sus marcas no cuentan.</Aviso>
              )}
            </View>
            {fotos.length ? (
              <Text onPress={() => quitar(foto)} accessibilityRole="button" style={[tipografia.secundario, { color: t.error, fontWeight: '600' }]}>
                Quitar esta foto
              </Text>
            ) : null}
          </View>
        ) : null}

        {/* Resultado */}
        <Filete />
        <Titulo nivel={2}>Puntuación estimada</Titulo>
        {resultado ? (
          <View style={estilos.resumen}>
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>Bruta B&C (todo suma, sin deducciones)</Text>
            <Text style={[estilos.bruta, { color: t.titulo }]}>{`${resultado.incompleta ? '≥ ' : ''}${formato(resultado.bruta)}`}</Text>
            <Text style={[tipografia.cuerpo, { color: t.texto }]}>{`Rango: ${oct(resultado.brutaMin)} a ${oct(resultado.brutaMax)}${resultado.incompleta ? ' (sin contar lo que falta)' : ''}`}</Text>
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
              La puntual es la medida proyectada en la foto, sin factores de corrección. En astas curvas es un mínimo: el rango hacia arriba incluye el acortamiento por perspectiva.
            </Text>
            {resultado.faltantes.length ? (
              <Aviso tono="alerta">{`Sin medida: ${resultado.faltantes.map(nombreClave).join(', ')}.`}</Aviso>
            ) : null}
            <View style={estilos.tabla}>
              <View style={estilos.filaTabla}>
                <Text style={[tipografia.etiqueta, { flex: 1, color: t.acentoTexto }]}>Componente</Text>
                <Text style={[tipografia.etiqueta, estilos.col, { color: t.acentoTexto }]}>Valor</Text>
                <Text style={[tipografia.etiqueta, estilos.colRango, { color: t.acentoTexto }]}>Rango</Text>
              </View>
              {resultado.componentes.map((c) => (
                <View key={c.clave} style={estilos.filaTabla}>
                  <Text style={[tipografia.secundario, { flex: 1, color: t.texto }]}>{`${nombreComponente(c)}${c.estado === 'estimado' ? ' *' : ''}`}</Text>
                  <Text style={[tipografia.secundario, estilos.col, { color: t.texto, fontWeight: '600' }]}>{oct(c.valor)}</Text>
                  <Text style={[tipografia.secundario, estilos.colRango, { color: t.textoSecundario }]}>{`${oct(c.min)} – ${oct(c.max)}`}</Text>
                </View>
              ))}
            </View>
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>* estimado (parcialmente visible)</Text>
          </View>
        ) : (
          <Text style={[tipografia.cuerpo, { color: t.textoSecundario }]}>Agrega fotos y analízalas para ver la estimación.</Text>
        )}

        {error ? <Aviso>{error}</Aviso> : null}
        {aviso ? <Aviso tono="exito">{aviso}</Aviso> : null}
        <Boton onPress={guardar} cargando={ocupado === 'guardar'} deshabilitado={!resultado || !!ocupado} variante={haySucias || !resultados.length ? 'primario' : 'secundario'}>
          Guardar versión
        </Boton>
        {haySucias ? <Text style={[tipografia.secundario, { color: t.alerta }]}>Tienes correcciones sin guardar.</Text> : null}

        {resultados.length ? (
          <View style={estilos.tarjeta}>
            <Etiqueta>Versiones guardadas</Etiqueta>
            {resultados.map((r) => (
              <Text key={r.id} style={[tipografia.secundario, { color: t.texto }]}>
                {`${new Date(r.creado_at).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${r.incompleta ? '≥ ' : ''}${formato(r.bruta)} (${oct(r.bruta_min)} a ${oct(r.bruta_max)}) · ${r.algoritmo}${r.id === est.resultado_original_id ? ' · original' : ''}`}
              </Text>
            ))}
          </View>
        ) : null}

        <Boton variante="peligro" onPress={borrar} cargando={ocupado === 'borrar'}>
          {confirmarBorrar ? '¿Seguro? Se borran fotos y versiones' : 'Borrar estimación'}
        </Boton>
      </ScrollView>
    </View>
  );
}

const limites = (tipo: TipoMarca): [number, number] =>
  tipo === 'h' || tipo === 'abertura' || tipo === 'oreja' || tipo === 'referencia' ? [2, 2] : tipo === 'ojo' || tipo === 'base_asta' ? [1, 1] : [2, 40];

function Paso({ children, onPress }: { children: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={estilos.paso} hitSlop={4}>
      <Text style={[tipografia.cuerpoFuerte, { color: t.primario }]}>{children}</Text>
    </Pressable>
  );
}

const estilos = StyleSheet.create({
  raiz: { flex: 1, backgroundColor: t.fondo },
  contenido: { padding: espacio.l, gap: espacio.l, paddingBottom: espacio.xxxl, maxWidth: 900, width: '100%', alignSelf: 'center' },
  dos: { flexDirection: 'row', gap: espacio.m, alignItems: 'flex-end' },
  opciones: { flexDirection: 'row', flexWrap: 'wrap', gap: espacio.s },
  fila: { flexDirection: 'row', alignItems: 'center', gap: espacio.s },
  tarjeta: { gap: espacio.m, padding: espacio.l, borderWidth: borde.fino, borderColor: t.borde, borderRadius: radio.m, backgroundColor: t.superficie },
  resumen: { gap: espacio.s, padding: espacio.l, borderWidth: borde.fino, borderColor: t.acento, borderRadius: radio.m, backgroundColor: t.superficie },
  bruta: { fontFamily: 'Cinzel_700Bold', fontSize: 40 },
  miniatura: { width: 76, height: 76, borderRadius: radio.s, overflow: 'hidden', borderWidth: 1, borderColor: t.borde, backgroundColor: '#1d1d1d' },
  numero: { position: 'absolute', left: 4, top: 2, color: '#fff', fontWeight: '700', textShadowColor: '#000', textShadowRadius: 3 },
  punto: { position: 'absolute', right: 4, top: 4, width: 10, height: 10, borderRadius: 5, backgroundColor: t.alerta },
  lista: { borderWidth: borde.fino, borderColor: t.borde, borderRadius: radio.m, overflow: 'hidden', backgroundColor: t.superficie },
  filaMarca: { flexDirection: 'row', alignItems: 'center', gap: espacio.m, paddingHorizontal: espacio.m, minHeight: 44, borderBottomWidth: borde.fino, borderBottomColor: t.borde },
  color: { width: 14, height: 14, borderRadius: 7, borderWidth: 1, borderColor: '#000' },
  tabla: { gap: espacio.xxs },
  filaTabla: { flexDirection: 'row', alignItems: 'baseline', gap: espacio.s, paddingVertical: 2 },
  col: { width: 64, textAlign: 'right' },
  colRango: { width: 110, textAlign: 'right' },
  paso: { width: 44, height: 44, borderRadius: radio.m, borderWidth: 1, borderColor: t.borde, alignItems: 'center', justifyContent: 'center' },
});
