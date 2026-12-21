/**
 * Recuadro para firmar con el dedo, el mouse o el trackpad. Guarda trazos
 * (listas de puntos) en coordenadas del recuadro; el servidor los valida y
 * los dibuja en el PDF.
 */
import { useEffect, useState } from 'react';
import { PanResponder, Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { Trazos } from '../../lib/reservaciones/confirmacion';
import { borde, espacio, radio, temas, tipografia } from '../../theme';

const t = temas.consulta;
const ALTO = 170;

const camino = (trazo: [number, number][]) =>
  trazo.length === 1 ? `M${trazo[0][0]} ${trazo[0][1]}h0.1` : `M${trazo.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L')}`;

/** Estado del dibujo fuera del render: lo mueven solo los gestos. */
class Lienzo {
  trazos: [number, number][][] = [];
  origen: [number, number] = [0, 0];
  ancho = 0;
  avisar: (lista: [number, number][][]) => void = () => {};
  responder = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => {
      const { locationX, locationY, pageX, pageY } = e.nativeEvent;
      this.origen = [pageX - locationX, pageY - locationY];
      this.trazos = [...this.trazos, [this.punto(pageX, pageY)]];
      this.avisar(this.trazos);
    },
    onPanResponderMove: (e) => {
      const ultimo = this.trazos[this.trazos.length - 1];
      if (!ultimo || ultimo.length > 2000) return;
      const p = this.punto(e.nativeEvent.pageX, e.nativeEvent.pageY);
      const prev = ultimo[ultimo.length - 1];
      if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) < 1.5) return;
      ultimo.push(p);
      this.avisar(this.trazos);
    },
  });
  conectar(fn: (lista: [number, number][][]) => void) {
    this.avisar = fn;
  }
  medir(ancho: number) {
    this.ancho = ancho;
  }
  limpiar() {
    this.trazos = [];
    this.avisar([]);
  }
  punto(pageX: number, pageY: number): [number, number] {
    const x = Math.max(0, Math.min(this.ancho, pageX - this.origen[0]));
    const y = Math.max(0, Math.min(ALTO, pageY - this.origen[1]));
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  }
}

export function RecuadroFirma({ onCambio, deshabilitado }: { onCambio: (f: Trazos | null) => void; deshabilitado?: boolean }) {
  const [trazos, setTrazos] = useState<[number, number][][]>([]);
  const [ancho, setAncho] = useState(0);
  const [lienzo] = useState(() => new Lienzo());

  useEffect(() => {
    lienzo.conectar((lista) => {
      setTrazos(lista.map((x) => x.slice()));
      onCambio(lista.length ? { ancho: Math.round(lienzo.ancho), alto: ALTO, trazos: lista.map((x) => x.slice()) } : null);
    });
  }, [lienzo, onCambio]);

  const limpiar = () => lienzo.limpiar();

  // En la web el navegador no debe desplazar la página mientras se firma.
  const sinGestos = (Platform.OS === 'web' ? { touchAction: 'none', userSelect: 'none', cursor: 'crosshair' } : {}) as ViewStyle;

  return (
    <View style={{ gap: espacio.s }}>
      <View
        style={[estilos.recuadro, sinGestos, deshabilitado && { opacity: 0.5 }]}
        onLayout={(e) => {
          lienzo.medir(e.nativeEvent.layout.width);
          setAncho(e.nativeEvent.layout.width);
        }}
        accessibilityLabel="Recuadro de firma"
        {...(deshabilitado ? {} : lienzo.responder.panHandlers)}
      >
        {ancho > 0 ? (
          <Svg width={ancho} height={ALTO} pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Path d={`M16 ${ALTO - 34}H${ancho - 16}`} stroke={t.borde} strokeWidth={1} />
            {trazos.map((tr, i) => (
              <Path key={i} d={camino(tr)} stroke={t.texto} strokeWidth={2.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            ))}
          </Svg>
        ) : null}
        {!trazos.length ? (
          <Text pointerEvents="none" style={[tipografia.secundario, estilos.ayuda]}>
            Firma aquí con el dedo o el mouse
          </Text>
        ) : null}
      </View>
      <Pressable onPress={limpiar} accessibilityRole="button" style={estilos.limpiar} disabled={!trazos.length}>
        <Text style={[tipografia.cuerpoFuerte, { color: trazos.length ? t.primario : t.textoSecundario }]}>Limpiar firma</Text>
      </Pressable>
    </View>
  );
}

const estilos = StyleSheet.create({
  recuadro: {
    height: ALTO,
    borderWidth: borde.medio,
    borderColor: t.acento,
    borderRadius: radio.m,
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
  },
  ayuda: { position: 'absolute', left: 0, right: 0, bottom: 10, textAlign: 'center', color: t.textoSecundario },
  limpiar: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
});
