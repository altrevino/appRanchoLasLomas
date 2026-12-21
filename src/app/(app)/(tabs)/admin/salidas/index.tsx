/**
 * Fichas de salida (solo administrador): lista y "Nueva ficha".
 */
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Aviso, Boton, Encabezado, Fila, Titulo } from '../../../../../components/consulta';
import { dinero, folioSalida } from '../../../../../lib/salida/calculo';
import { fechaCortaIso, type FichaSalida } from '../../../../../lib/salida/tipos';
import { mensajeDeError, supabase } from '../../../../../lib/supabase';
import { borde, espacio, radio, temas, tipografia } from '../../../../../theme';

const t = temas.consulta;
type Resumen = Pick<FichaSalida, 'id' | 'folio' | 'cazador' | 'fecha' | 'total_usd' | 'saldo_usd'>;

export default function Salidas() {
  const [lista, setLista] = useState<Resumen[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      supabase
        .from('fichas_salida')
        .select('id, folio, cazador, fecha, total_usd, saldo_usd')
        .order('fecha', { ascending: false })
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
        <Titulo>Fichas de salida</Titulo>
        <Text style={[tipografia.cuerpo, { color: t.textoSecundario }]}>
          Cuenta del cazador al irse: cuotas, animales, otros cargos, anticipo y saldo en dólares y pesos.
        </Text>
        <Boton onPress={() => router.push({ pathname: '/admin/salidas/[id]', params: { id: 'nueva' } })}>Nueva ficha</Boton>
        {error ? <Aviso>{error}</Aviso> : null}
        {lista && !lista.length ? <Text style={[tipografia.cuerpo, { color: t.textoSecundario }]}>Todavía no hay fichas.</Text> : null}
        {lista?.length ? (
          <View style={estilos.lista}>
            {lista.map((f) => (
              <Fila
                key={f.id}
                titulo={`${folioSalida(f.folio)} · ${f.cazador}`}
                detalle={fechaCortaIso(f.fecha)}
                derecha={
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={[tipografia.cuerpoFuerte, { color: t.titulo }]}>{dinero(Number(f.saldo_usd ?? 0), 'USD')}</Text>
                    <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>saldo</Text>
                  </View>
                }
                onPress={() => router.push({ pathname: '/admin/salidas/[id]', params: { id: f.id } })}
              />
            ))}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const estilos = StyleSheet.create({
  raiz: { flex: 1, backgroundColor: t.fondo },
  contenido: { padding: espacio.l, gap: espacio.l, paddingBottom: espacio.xxxl },
  lista: { borderWidth: borde.fino, borderColor: t.borde, borderRadius: radio.m, overflow: 'hidden' },
});
