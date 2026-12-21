/**
 * Estimador B&C mediante IA (solo administrador): lista y "Nueva estimación".
 */
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Aviso, Boton, Encabezado, Fila, Titulo } from '../../../../../components/consulta';
import { folioEstimacion } from '../../../../../lib/estimador/datos';
import { formato } from '../../../../../lib/mediciones/calculo';
import { mensajeDeError, supabase } from '../../../../../lib/supabase';
import { borde, espacio, radio, temas, tipografia } from '../../../../../theme';

const t = temas.consulta;

interface Resumen {
  id: string;
  folio: number;
  titulo: string;
  ejemplar_ref: string | null;
  creado_at: string;
  estimacion_resultados: { bruta: number; incompleta: boolean; id: number }[];
}

const fecha = (iso: string) => new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });

export default function Estimaciones() {
  const [lista, setLista] = useState<Resumen[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      supabase
        .from('estimaciones')
        .select('id, folio, titulo, ejemplar_ref, creado_at, estimacion_resultados!estimacion_resultados_estimacion_id_fkey(id, bruta, incompleta)')
        .order('folio', { ascending: false })
        .then(({ data, error: e }) => {
          if (e) setError(mensajeDeError(e));
          else setLista((data as Resumen[]) ?? []);
        });
    }, []),
  );

  return (
    <View style={estilos.raiz}>
      <Encabezado />
      <ScrollView contentContainerStyle={estilos.contenido}>
        <Titulo>Estimador B&C</Titulo>
        <Text style={[tipografia.cuerpo, { color: t.textoSecundario }]}>
          Puntuación bruta estimada a partir de fotos. La IA propone las marcas, tú las corriges y el cálculo es el mismo de Mediciones de trofeo.
        </Text>
        <Boton onPress={() => router.push({ pathname: '/admin/estimador/[id]', params: { id: 'nueva' } })}>Nueva estimación</Boton>
        {error ? <Aviso>{error}</Aviso> : null}
        {lista && !lista.length ? <Text style={[tipografia.cuerpo, { color: t.textoSecundario }]}>Todavía no hay estimaciones.</Text> : null}
        {lista?.length ? (
          <View style={estilos.lista}>
            {lista.map((e) => {
              const ultimo = [...e.estimacion_resultados].sort((a, b) => b.id - a.id)[0];
              return (
                <Fila
                  key={e.id}
                  titulo={`${folioEstimacion(e.folio)} · ${e.titulo}`}
                  detalle={[e.ejemplar_ref, fecha(e.creado_at)].filter(Boolean).join(' · ')}
                  derecha={
                    ultimo ? (
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text style={[tipografia.cuerpoFuerte, { color: t.titulo }]}>{`${ultimo.incompleta ? '≥ ' : ''}${formato(ultimo.bruta)}`}</Text>
                        <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>estimada</Text>
                      </View>
                    ) : undefined
                  }
                  onPress={() => router.push({ pathname: '/admin/estimador/[id]', params: { id: e.id } })}
                />
              );
            })}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const estilos = StyleSheet.create({
  raiz: { flex: 1, backgroundColor: t.fondo },
  contenido: { padding: espacio.l, gap: espacio.l, paddingBottom: espacio.xxxl },
  lista: { borderWidth: borde.fino, borderColor: t.borde, borderRadius: radio.m, overflow: 'hidden', backgroundColor: t.superficie },
});
