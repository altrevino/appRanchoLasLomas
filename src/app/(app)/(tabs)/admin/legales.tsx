/**
 * Términos y condiciones y aviso de privacidad (solo administrador).
 * Guardar crea una versión nueva; las anteriores se conservan y las firmas
 * guardan copia exacta del texto que aceptó cada cliente.
 */
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Aviso, Boton, Campo, Encabezado, Filete, Opcion, Titulo } from '../../../../components/consulta';
import { mensajeDeError, supabase } from '../../../../lib/supabase';
import { espacio, temas, tipografia } from '../../../../theme';

const t = temas.consulta;
type Tipo = 'terminos' | 'privacidad';
const NOMBRE: Record<Tipo, string> = { terminos: 'Términos y condiciones', privacidad: 'Aviso de privacidad' };
const AYUDA: Record<Tipo, string> = {
  terminos: 'Formato: # título, ### sección, - lista, tablas con | y **negritas**. Separa los párrafos con una línea en blanco.',
  privacidad:
    'Debe identificar al responsable (nombre o razón social), su domicilio, los datos que se recaban, para qué se usan y cómo ejercer los derechos ARCO. Mientras no exista, el cliente puede consultar su reservación pero no firmar.',
};
interface Version {
  id: number;
  texto: string;
  creado_at: string;
}
const fecha = (iso: string) =>
  new Date(iso).toLocaleString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Monterrey' });

export default function Legales() {
  const [tipo, setTipo] = useState<Tipo>('terminos');
  const [versiones, setVersiones] = useState<Record<Tipo, Version[]>>({ terminos: [], privacidad: [] });
  const [texto, setTexto] = useState<Record<Tipo, string>>({ terminos: '', privacidad: '' });
  const [cargado, setCargado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(() => {
    supabase
      .from('documentos_legales')
      .select('id, tipo, texto, creado_at')
      .order('id', { ascending: false })
      .then(({ data, error: e }) => {
        if (e) return setError(mensajeDeError(e));
        const filas = (data ?? []) as (Version & { tipo: Tipo })[];
        const v = { terminos: filas.filter((f) => f.tipo === 'terminos'), privacidad: filas.filter((f) => f.tipo === 'privacidad') };
        setVersiones(v);
        setTexto({ terminos: v.terminos[0]?.texto ?? '', privacidad: v.privacidad[0]?.texto ?? '' });
        setCargado(true);
      });
  }, []);
  useFocusEffect(cargar);

  const actual = versiones[tipo][0];
  const cambio = texto[tipo].trim() !== (actual?.texto ?? '').trim();

  async function guardar() {
    setError(null);
    setAviso(null);
    const limpio = texto[tipo].replace(/\r\n/g, '\n').trim();
    if (limpio.length < 50) return setError('El texto es demasiado corto.');
    setGuardando(true);
    const { error: e } = await supabase.from('documentos_legales').insert({ tipo, texto: limpio });
    setGuardando(false);
    if (e) return setError(mensajeDeError(e));
    setAviso('Versión guardada. Las firmas anteriores conservan el texto que aceptó cada cliente.');
    cargar();
  }

  return (
    <View style={estilos.raiz}>
      <Encabezado />
      <ScrollView contentContainerStyle={estilos.contenido} keyboardShouldPersistTaps="handled">
        <Titulo>Documentos legales</Titulo>
        <View style={estilos.opciones}>
          {(['terminos', 'privacidad'] as Tipo[]).map((x) => (
            <Opcion key={x} activa={tipo === x} onPress={() => (setTipo(x), setAviso(null), setError(null))}>
              {NOMBRE[x]}
            </Opcion>
          ))}
        </View>
        <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
          {actual ? `Versión vigente del ${fecha(actual.creado_at)} · ${versiones[tipo].length} ${versiones[tipo].length === 1 ? 'versión' : 'versiones'}` : cargado ? 'Todavía no hay texto publicado.' : 'Cargando…'}
        </Text>
        {tipo === 'privacidad' && cargado && !actual ? <Aviso tono="alerta">Sin aviso de privacidad, los clientes no pueden firmar.</Aviso> : null}
        <Campo
          etiqueta={NOMBRE[tipo]}
          ayuda={AYUDA[tipo]}
          value={texto[tipo]}
          onChangeText={(v) => setTexto((x) => ({ ...x, [tipo]: v }))}
          multiline
          style={estilos.texto}
          textAlignVertical="top"
        />
        <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
          Los cambios aplican a las firmas nuevas. Una reservación ya firmada no cambia; si quieres que el cliente acepte el texto nuevo, cambia la reservación para pedir otra firma.
        </Text>
        {error ? <Aviso>{error}</Aviso> : null}
        {aviso ? <Aviso tono="exito">{aviso}</Aviso> : null}
        <Boton onPress={guardar} deshabilitado={!cambio} cargando={guardando}>
          Guardar versión nueva
        </Boton>
        {versiones[tipo].length > 1 ? (
          <>
            <Filete />
            <Titulo nivel={2}>Versiones anteriores</Titulo>
            {versiones[tipo].slice(1).map((v) => (
              <Text key={v.id} style={[tipografia.secundario, { color: t.textoSecundario }]}>{`${fecha(v.creado_at)} · ${v.texto.length} caracteres`}</Text>
            ))}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const estilos = StyleSheet.create({
  raiz: { flex: 1, backgroundColor: t.fondo },
  contenido: { padding: espacio.l, paddingBottom: espacio.xxxl, gap: espacio.m },
  opciones: { flexDirection: 'row', flexWrap: 'wrap', gap: espacio.s },
  texto: { minHeight: 360 },
});
