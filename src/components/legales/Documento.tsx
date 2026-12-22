/** Documento legal (términos, aviso) con su formato: títulos, listas, tablas y negritas. */
import { StyleSheet, Text, View } from 'react-native';
import { bloques, enLinea } from '../../lib/legales/markdown';
import { borde, espacio, temas, tipografia } from '../../theme';

const t = temas.consulta;

function EnLinea({ texto, estilo }: { texto: string; estilo: object }) {
  return (
    <Text style={estilo}>
      {enLinea(texto).map((p, i) => (
        <Text key={i} style={p.negrita ? { fontWeight: '700' } : undefined}>
          {p.texto}
        </Text>
      ))}
    </Text>
  );
}

export function Documento({ texto, tamano = 'cuerpo' }: { texto: string; tamano?: 'cuerpo' | 'secundario' }) {
  const cuerpo = [tipografia[tamano], { color: t.texto }];
  return (
    <View style={{ gap: espacio.s }}>
      {bloques(texto).map((b, i) => {
        if (b.tipo === 'titulo')
          return (
            <Text
              key={i}
              accessibilityRole="header"
              style={[b.nivel === 3 ? tipografia.cuerpoFuerte : tipografia.titulo2, { color: t.titulo }, b.nivel < 3 && { textAlign: 'center' }, { marginTop: espacio.s }]}
            >
              {b.texto}
            </Text>
          );
        if (b.tipo === 'parrafo') return <EnLinea key={i} texto={b.texto} estilo={cuerpo} />;
        if (b.tipo === 'lista')
          return (
            <View key={i} style={{ gap: espacio.xs }}>
              {b.elementos.map((el, j) => (
                <View key={j} style={estilos.vineta}>
                  <Text style={cuerpo}>•</Text>
                  <View style={{ flex: 1 }}>
                    <EnLinea texto={el} estilo={cuerpo} />
                  </View>
                </View>
              ))}
            </View>
          );
        if (b.tipo === 'tabla')
          return (
            <View key={i} style={estilos.tabla}>
              {[b.encabezado, ...b.filas].map((f, j) => (
                <View key={j} style={[estilos.fila, j > 0 && estilos.raya]}>
                  <Text style={[tipografia.secundario, { color: j ? t.texto : t.textoSecundario, flex: 1 }, j === 0 && { fontWeight: '700' }]}>{f[0]}</Text>
                  <Text style={[tipografia.secundario, { color: j ? t.titulo : t.textoSecundario, textAlign: 'right' }, { fontWeight: j ? '600' : '700' }]}>
                    {f.slice(1).join('  ')}
                  </Text>
                </View>
              ))}
            </View>
          );
        return <View key={i} style={[estilos.raya, { marginVertical: espacio.s }]} />;
      })}
    </View>
  );
}

const estilos = StyleSheet.create({
  vineta: { flexDirection: 'row', gap: espacio.s, paddingLeft: espacio.s },
  tabla: { borderWidth: borde.fino, borderColor: t.borde, borderRadius: 6, paddingHorizontal: espacio.m },
  fila: { flexDirection: 'row', gap: espacio.m, paddingVertical: espacio.s },
  raya: { borderTopWidth: borde.fino, borderTopColor: t.borde },
});
