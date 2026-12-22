/**
 * Catálogo de precios (solo administrador): cuotas de estancia, venado por
 * puntuación, especies y servicios adicionales. Es el único catálogo: lo usan
 * reservaciones y fichas de salida. Las que ya tienen tarifas guardadas
 * (reservaciones confirmadas, fichas creadas) conservan sus precios.
 */
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Aviso, Boton, Campo, Chip, Encabezado, Etiqueta, Filete, Opcion, Titulo } from '../../../../components/consulta';
import { cargarEspecies, cargarServicios, claveEspecie, type EspecieCatalogo, type ServicioCatalogo } from '../../../../lib/cuenta/catalogo';
import { dinero, TARIFAS_INICIALES, type Moneda, type Tarifas } from '../../../../lib/cuenta/motor';
import { mensajeDeError, supabase } from '../../../../lib/supabase';
import { borde, espacio, radio, temas, tipografia } from '../../../../theme';

const t = temas.consulta;
type CampoTarifa = 'cuota_cazador' | 'cuota_invitado' | 'cuota_nino' | 'venado_base' | 'venado_base_hasta' | 'venado_pulgada' | 'venado_premium_desde' | 'venado_pulgada_premium' | 'anticipo_por_ejemplar' | 'anticipo_porcentaje';
const CAMPOS: { clave: CampoTarifa; etiqueta: string; ayuda?: string }[] = [
  { clave: 'cuota_cazador', etiqueta: 'Estancia por noche: cazador (USD)' },
  { clave: 'cuota_invitado', etiqueta: 'Estancia por noche: acompañante no cazador (USD)' },
  { clave: 'cuota_nino', etiqueta: 'Estancia por noche: niño (USD)' },
  { clave: 'venado_base', etiqueta: 'Venado cola blanca: precio base (USD)' },
  { clave: 'venado_base_hasta', etiqueta: 'Venado: la base cubre hasta (pulgadas B&C)' },
  { clave: 'venado_pulgada', etiqueta: 'Venado: por pulgada adicional (USD)', ayuda: 'Las fracciones se cobran exactas: 1/8 de pulgada = 1/8 del precio.' },
  { clave: 'venado_premium_desde', etiqueta: 'Venado: precio premium a partir de (pulgadas B&C)' },
  { clave: 'venado_pulgada_premium', etiqueta: 'Venado: por pulgada arriba del premium (USD)' },
  {
    clave: 'anticipo_por_ejemplar',
    etiqueta: 'Anticipo por ejemplar contratado (USD)',
    ayuda: 'Fijo por cada animal, como dicen los términos. Si no se aprovecha, queda como saldo a favor 12 meses. En 0 se usa el porcentaje.',
  },
  {
    clave: 'anticipo_porcentaje',
    etiqueta: 'Anticipo en porcentaje (% del costo estimado de cada animal)',
    ayuda: 'Solo se usa si el anticipo por ejemplar está en 0.',
  },
];
const CATEGORIAS: { valor: EspecieCatalogo['categoria']; nombre: string }[] = [
  { valor: 'exotica', nombre: 'Exótica' },
  { valor: 'nativa', nombre: 'Nativa' },
  { valor: 'trofeo', nombre: 'Trofeo' },
];
const numero = (s: string) => {
  const limpio = s.replace(/[,$\s]/g, '');
  return limpio ? Number(limpio) : NaN;
};

export default function TarifasPantalla() {
  const [original, setOriginal] = useState<Record<string, unknown>>({});
  const [valores, setValores] = useState<Record<CampoTarifa, string> | null>(null);
  const [especies, setEspecies] = useState<EspecieCatalogo[] | null>(null);
  const [servicios, setServicios] = useState<ServicioCatalogo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [guardando, setGuardando] = useState(false);

  const recargarCatalogo = useCallback(() => {
    cargarEspecies().then(setEspecies, (e) => setError(mensajeDeError(e)));
    cargarServicios().then(setServicios, (e) => setError(mensajeDeError(e)));
  }, []);

  useEffect(() => {
    supabase
      .from('tarifas')
      .select('valores')
      .eq('id', 1)
      .maybeSingle()
      .then(({ data, error: e }) => {
        if (e) return setError(mensajeDeError(e));
        const guardadas = (data?.valores as Record<string, unknown>) ?? {};
        const v = { ...TARIFAS_INICIALES, ...(guardadas as Partial<Tarifas>) };
        setOriginal(guardadas);
        setValores(Object.fromEntries(CAMPOS.map((c) => [c.clave, String(v[c.clave] ?? '')])) as Record<CampoTarifa, string>);
      });
    recargarCatalogo();
  }, [recargarCatalogo]);

  async function guardar() {
    if (!valores) return;
    setError(null);
    const nuevos: Record<string, number> = {};
    for (const c of CAMPOS) {
      const n = numero(valores[c.clave]);
      if (!Number.isFinite(n) || n < 0 || (c.clave === 'anticipo_porcentaje' && n > 100)) return setError(`Revisa «${c.etiqueta}».`);
      nuevos[c.clave] = n;
    }
    const modo = nuevos.anticipo_por_ejemplar > 0 ? 'fijo' : 'porcentaje';
    setGuardando(true);
    // Conserva cualquier otro valor guardado (p. ej. precios de fichas anteriores).
    const { error: e } = await supabase
      .from('tarifas')
      .update({ valores: { ...original, ...nuevos, anticipo_modo: modo }, actualizado_at: new Date().toISOString() })
      .eq('id', 1);
    setGuardando(false);
    if (e) return setError(mensajeDeError(e));
    setOriginal({ ...original, ...nuevos, anticipo_modo: modo });
    setOk(true);
  }

  return (
    <View style={estilos.raiz}>
      <Encabezado />
      <ScrollView contentContainerStyle={estilos.contenido} keyboardShouldPersistTaps="handled">
        <Titulo>Tarifas</Titulo>
        <Text style={[tipografia.cuerpo, { color: t.textoSecundario }]}>
          Catálogo único de precios. Las reservaciones confirmadas y las fichas ya creadas conservan las tarifas con que se hicieron.
        </Text>

        <Titulo nivel={2}>Estancia y venado</Titulo>
        {valores
          ? CAMPOS.map((c) => (
              <Campo
                key={c.clave}
                etiqueta={c.etiqueta}
                ayuda={c.ayuda}
                value={valores[c.clave]}
                onChangeText={(v) => {
                  setValores({ ...valores, [c.clave]: v });
                  setOk(false);
                }}
                keyboardType="decimal-pad"
              />
            ))
          : null}
        {error ? <Aviso>{error}</Aviso> : null}
        {ok ? <Aviso tono="exito">Tarifas guardadas.</Aviso> : null}
        <Boton onPress={guardar} cargando={guardando} deshabilitado={!valores}>
          Guardar tarifas
        </Boton>

        <Filete />
        <Titulo nivel={2}>Especies</Titulo>
        <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
          Precio fijo por ejemplar en USD. El venado cola blanca se cobra por puntuación (arriba). Una especie desactivada ya no se ofrece en reservaciones nuevas.
        </Text>
        {especies?.map((e) => <EditarEspecie key={e.clave} especie={e} onGuardada={recargarCatalogo} />)}
        {especies ? <EditarEspecie nueva claves={especies.map((e) => e.clave)} onGuardada={recargarCatalogo} /> : null}

        <Filete />
        <Titulo nivel={2}>Servicios adicionales</Titulo>
        {servicios?.map((s) => <EditarServicio key={s.id} servicio={s} onGuardado={recargarCatalogo} />)}
        {servicios ? <EditarServicio onGuardado={recargarCatalogo} /> : null}
      </ScrollView>
    </View>
  );
}

function EditarEspecie({
  especie,
  nueva = false,
  claves = [],
  onGuardada,
}: {
  especie?: EspecieCatalogo;
  nueva?: boolean;
  claves?: string[];
  onGuardada: () => void;
}) {
  const [abierta, setAbierta] = useState(false);
  const [nombre, setNombre] = useState(especie?.nombre ?? '');
  const [ingles, setIngles] = useState(especie?.ingles ?? '');
  const [precio, setPrecio] = useState(especie ? String(especie.precio) : '');
  const [categoria, setCategoria] = useState<EspecieCatalogo['categoria']>(especie?.categoria ?? 'exotica');
  const [activa, setActiva] = useState(especie?.activa ?? true);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const venado = especie?.tipo === 'venado_bc';

  async function guardar() {
    setError(null);
    const n = venado ? 0 : numero(precio);
    if (!nombre.trim() || !ingles.trim()) return setError('Escribe el nombre en español y en inglés.');
    if (!Number.isFinite(n) || n < 0) return setError('Revisa el precio.');
    const fila = { nombre: nombre.trim(), ingles: ingles.trim(), precio: n, categoria: venado ? 'trofeo' : categoria, activa, actualizado_at: new Date().toISOString() };
    setGuardando(true);
    let e;
    if (nueva) {
      const clave = claveEspecie(nombre);
      if (clave.length < 2 || claves.includes(clave)) {
        setGuardando(false);
        return setError('Ya existe una especie con ese nombre.');
      }
      ({ error: e } = await supabase.from('especies').insert({ clave, tipo: 'fijo', orden: 100, ...fila }));
    } else {
      ({ error: e } = await supabase.from('especies').update(fila).eq('clave', especie!.clave));
    }
    setGuardando(false);
    if (e) return setError(mensajeDeError(e));
    setAbierta(false);
    if (nueva) {
      setNombre('');
      setIngles('');
      setPrecio('');
    }
    onGuardada();
  }

  if (!abierta) {
    return nueva ? (
      <Boton variante="secundario" onPress={() => setAbierta(true)}>
        Agregar especie
      </Boton>
    ) : (
      <View style={estilos.tarjeta}>
        <View style={estilos.fila}>
          <View style={{ flex: 1, gap: espacio.xxs }}>
            <Text style={[tipografia.cuerpoFuerte, { color: t.texto }]}>{especie!.nombre}</Text>
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
              {`${especie!.ingles} · ${venado ? 'por puntuación B&C' : dinero(especie!.precio, 'USD')}`}
            </Text>
          </View>
          {!especie!.activa ? <Chip tono="alerta">Inactiva</Chip> : null}
          <Text onPress={() => setAbierta(true)} accessibilityRole="button" style={[tipografia.secundario, { color: t.primario, fontWeight: '600' }]}>
            Editar
          </Text>
        </View>
      </View>
    );
  }
  return (
    <View style={estilos.tarjeta}>
      <Etiqueta>{nueva ? 'Nueva especie' : especie!.nombre}</Etiqueta>
      <Campo etiqueta="Nombre" value={nombre} onChangeText={setNombre} maxLength={60} />
      <Campo etiqueta="Nombre en inglés (PDF)" value={ingles} onChangeText={setIngles} maxLength={60} />
      {venado ? null : (
        <>
          <Campo etiqueta="Precio por ejemplar (USD)" value={precio} onChangeText={setPrecio} keyboardType="decimal-pad" />
          <View style={estilos.opciones}>
            {CATEGORIAS.map((c) => (
              <Opcion key={c.valor} activa={categoria === c.valor} onPress={() => setCategoria(c.valor)}>
                {c.nombre}
              </Opcion>
            ))}
          </View>
        </>
      )}
      <View style={estilos.opciones}>
        <Opcion activa={activa} onPress={() => setActiva(true)}>
          Activa
        </Opcion>
        <Opcion activa={!activa} onPress={() => setActiva(false)}>
          Inactiva
        </Opcion>
      </View>
      {error ? <Aviso>{error}</Aviso> : null}
      <Boton onPress={guardar} cargando={guardando}>
        Guardar especie
      </Boton>
      <Boton variante="secundario" onPress={() => setAbierta(false)}>
        Cancelar
      </Boton>
    </View>
  );
}

function EditarServicio({ servicio, onGuardado }: { servicio?: ServicioCatalogo; onGuardado: () => void }) {
  const nuevo = !servicio;
  const [abierto, setAbierto] = useState(false);
  const [nombre, setNombre] = useState(servicio?.nombre ?? '');
  const [precio, setPrecio] = useState(servicio ? String(servicio.precio) : '');
  const [moneda, setMoneda] = useState<Moneda>(servicio?.moneda ?? 'MXN');
  const [activo, setActivo] = useState(servicio?.activo ?? true);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function guardar() {
    setError(null);
    const n = numero(precio);
    if (!nombre.trim()) return setError('Escribe el nombre del servicio.');
    if (!Number.isFinite(n) || n < 0) return setError('Revisa el precio.');
    const fila = { nombre: nombre.trim(), precio: n, moneda, activo, actualizado_at: new Date().toISOString() };
    setGuardando(true);
    const { error: e } = nuevo ? await supabase.from('servicios').insert(fila) : await supabase.from('servicios').update(fila).eq('id', servicio.id);
    setGuardando(false);
    if (e) return setError(mensajeDeError(e));
    setAbierto(false);
    if (nuevo) {
      setNombre('');
      setPrecio('');
    }
    onGuardado();
  }

  if (!abierto) {
    return nuevo ? (
      <Boton variante="secundario" onPress={() => setAbierto(true)}>
        Agregar servicio
      </Boton>
    ) : (
      <View style={estilos.tarjeta}>
        <View style={estilos.fila}>
          <View style={{ flex: 1, gap: espacio.xxs }}>
            <Text style={[tipografia.cuerpoFuerte, { color: t.texto }]}>{servicio.nombre}</Text>
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{dinero(servicio.precio, servicio.moneda)}</Text>
          </View>
          {!servicio.activo ? <Chip tono="alerta">Inactivo</Chip> : null}
          <Text onPress={() => setAbierto(true)} accessibilityRole="button" style={[tipografia.secundario, { color: t.primario, fontWeight: '600' }]}>
            Editar
          </Text>
        </View>
      </View>
    );
  }
  return (
    <View style={estilos.tarjeta}>
      <Etiqueta>{nuevo ? 'Nuevo servicio' : servicio.nombre}</Etiqueta>
      <Campo etiqueta="Nombre" value={nombre} onChangeText={setNombre} maxLength={80} />
      <View style={estilos.dos}>
        <View style={{ flex: 1 }}>
          <Campo etiqueta="Precio" value={precio} onChangeText={setPrecio} keyboardType="decimal-pad" />
        </View>
        <View style={[estilos.opciones, { alignItems: 'flex-end' }]}>
          {(['MXN', 'USD'] as Moneda[]).map((m) => (
            <Opcion key={m} activa={moneda === m} onPress={() => setMoneda(m)}>
              {m}
            </Opcion>
          ))}
        </View>
      </View>
      <View style={estilos.opciones}>
        <Opcion activa={activo} onPress={() => setActivo(true)}>
          Activo
        </Opcion>
        <Opcion activa={!activo} onPress={() => setActivo(false)}>
          Inactivo
        </Opcion>
      </View>
      {error ? <Aviso>{error}</Aviso> : null}
      <Boton onPress={guardar} cargando={guardando}>
        Guardar servicio
      </Boton>
      <Boton variante="secundario" onPress={() => setAbierto(false)}>
        Cancelar
      </Boton>
    </View>
  );
}

const estilos = StyleSheet.create({
  raiz: { flex: 1, backgroundColor: t.fondo },
  contenido: { padding: espacio.l, gap: espacio.l, paddingBottom: espacio.xxxl },
  tarjeta: { gap: espacio.m, padding: espacio.l, borderWidth: borde.fino, borderColor: t.borde, borderRadius: radio.m, backgroundColor: t.superficie },
  fila: { flexDirection: 'row', alignItems: 'center', gap: espacio.m },
  opciones: { flexDirection: 'row', flexWrap: 'wrap', gap: espacio.s },
  dos: { flexDirection: 'row', gap: espacio.s },
});
