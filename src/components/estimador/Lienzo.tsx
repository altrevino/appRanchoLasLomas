/**
 * Foto con las marcas del estimador encima. Coordenadas en píxeles de la foto.
 * Modos: editar (tocar una marca la selecciona; arrastrar un punto lo mueve),
 * colocar (cada toque agrega un punto a la marca seleccionada) y mover (arrastrar
 * desplaza la foto cuando hay zoom).
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { Image, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Line, Polyline, Text as SvgText } from 'react-native-svg';
import { distancia } from '../../lib/estimador/geometria';
import { nombreMarca, type Marca, type Punto, type TipoMarca } from '../../lib/estimador/tipos';
import { espacio, radio, temas, tipografia } from '../../theme';

const t = temas.consulta;

/** Colores sobre la foto (con contorno oscuro para que se vean en cualquier fondo). */
export const COLOR_MARCA: Record<TipoMarca, string> = {
  viga: '#FFD23F',
  g: '#4FC3F7',
  ap: '#FF5252',
  h: '#C9A7FF',
  abertura: '#FFFFFF',
  ojo: '#69F0AE',
  oreja: '#69F0AE',
  base_asta: '#69F0AE',
  referencia: '#FF9800',
};

export type ModoLienzo = 'editar' | 'colocar' | 'mover';

interface Props {
  uri: string | undefined;
  ancho: number;
  alto: number;
  marcas: Marca[];
  seleccion: string | null;
  modo: ModoLienzo;
  onSeleccionar: (id: string | null) => void;
  onMoverPunto: (marcaId: string, indice: number, p: Punto) => void;
  onAgregarPunto: (p: Punto) => void;
}

const RADIO_TOQUE = 22; // px de pantalla
const ZOOMS = [1, 1.5, 2, 3, 4];

export function Lienzo({ uri, ancho, alto, marcas, seleccion, modo, onSeleccionar, onMoverPunto, onAgregarPunto }: Props) {
  const [w, setW] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [origen, setOrigen] = useState<Punto>({ x: 0, y: 0 });
  const escala = w ? (w / ancho) * zoom : 1;
  const h = w * (alto / ancho);

  // Estado vivo para el PanResponder (se crea una vez).
  const vivo = useRef({ escala, origen, zoom, w, h, modo, marcas, seleccion, onSeleccionar, onMoverPunto, onAgregarPunto });
  useLayoutEffect(() => {
    vivo.current = { escala, origen, zoom, w, h, modo, marcas, seleccion, onSeleccionar, onMoverPunto, onAgregarPunto };
  });
  const arrastre = useRef<{ marcaId: string; indice: number; inicio: Punto } | { pan: Punto } | null>(null);

  const acotar = (o: Punto, z: number) => ({
    x: Math.min(Math.max(o.x, 0), ancho - ancho / z),
    y: Math.min(Math.max(o.y, 0), alto - alto / z),
  });

  // Los callbacks leen refs solo al ocurrir un gesto, nunca durante el render.
  // eslint-disable-next-line react-hooks/refs
  const [responder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        const v = vivo.current;
        const p = { x: v.origen.x + e.nativeEvent.locationX / v.escala, y: v.origen.y + e.nativeEvent.locationY / v.escala };
        arrastre.current = null;
        if (v.modo === 'mover') {
          arrastre.current = { pan: v.origen };
          return;
        }
        if (v.modo === 'colocar') return;
        const radioImg = RADIO_TOQUE / v.escala;
        const visibles = v.marcas.filter((m) => m.estado !== 'no_observable');
        // Primero los puntos de la marca seleccionada, luego cualquier otra.
        const orden = [...visibles.filter((m) => m.id === v.seleccion), ...visibles.filter((m) => m.id !== v.seleccion)];
        for (const m of orden) {
          const i = m.puntos.findIndex((q) => distancia(q, p) <= radioImg);
          if (i >= 0) {
            if (m.id !== v.seleccion) v.onSeleccionar(m.id);
            arrastre.current = { marcaId: m.id, indice: i, inicio: m.puntos[i] };
            return;
          }
        }
      },
      onPanResponderMove: (_e, g) => {
        const v = vivo.current;
        const a = arrastre.current;
        if (!a) return;
        if ('pan' in a) {
          setOrigen(acotar({ x: a.pan.x - g.dx / v.escala, y: a.pan.y - g.dy / v.escala }, v.zoom));
          return;
        }
        v.onMoverPunto(a.marcaId, a.indice, {
          x: Math.min(Math.max(a.inicio.x + g.dx / v.escala, 0), ancho),
          y: Math.min(Math.max(a.inicio.y + g.dy / v.escala, 0), alto),
        });
      },
      onPanResponderRelease: (e, g) => {
        const v = vivo.current;
        const tocar = Math.abs(g.dx) < 6 && Math.abs(g.dy) < 6;
        if (tocar && v.modo === 'colocar') {
          // locationX de la liberación: relativo a esta capa.
          v.onAgregarPunto({ x: v.origen.x + e.nativeEvent.locationX / v.escala, y: v.origen.y + e.nativeEvent.locationY / v.escala });
        } else if (tocar && v.modo === 'editar' && !arrastre.current) {
          v.onSeleccionar(null);
        }
        arrastre.current = null;
      },
    }),
  );

  function cambiarZoom(dir: 1 | -1) {
    const i = Math.min(Math.max(ZOOMS.indexOf(zoom) + dir, 0), ZOOMS.length - 1);
    const z = ZOOMS[i];
    // Mantiene el centro de la vista.
    const centro = { x: origen.x + ancho / zoom / 2, y: origen.y + alto / zoom / 2 };
    setZoom(z);
    setOrigen(acotar({ x: centro.x - ancho / z / 2, y: centro.y - alto / z / 2 }, z));
  }

  const grosor = (px: number) => px / escala;

  return (
    <View style={{ gap: espacio.s }}>
      <View
        style={[estilos.marco, { height: h || 240 }]}
        onLayout={(e) => setW(e.nativeEvent.layout.width)}
        accessibilityLabel="Foto con marcas"
      >
        {w ? (
          <View
            pointerEvents="none"
            style={{ position: 'absolute', left: -origen.x * escala, top: -origen.y * escala, width: ancho * escala, height: alto * escala }}
          >
            {uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="stretch" /> : null}
            <Svg width={ancho * escala} height={alto * escala} viewBox={`0 0 ${ancho} ${alto}`} style={StyleSheet.absoluteFill}>
              {marcas
                .filter((m) => m.estado !== 'no_observable' && m.puntos.length)
                .map((m) => {
                  const sel = m.id === seleccion;
                  const color = COLOR_MARCA[m.tipo];
                  const pts = m.puntos.map((p) => `${p.x},${p.y}`).join(' ');
                  const guion = m.estado === 'estimado' ? `${grosor(6)} ${grosor(4)}` : undefined;
                  const ancho1 = grosor(sel ? 4 : 2.5);
                  const ult = m.puntos[m.puntos.length - 1];
                  const linea = (c: string, sw: number, dash?: string) =>
                    m.puntos.length === 2 ? (
                      <Line x1={m.puntos[0].x} y1={m.puntos[0].y} x2={m.puntos[1].x} y2={m.puntos[1].y} stroke={c} strokeWidth={sw} strokeDasharray={dash} />
                    ) : (
                      <Polyline points={pts} fill="none" stroke={c} strokeWidth={sw} strokeDasharray={dash} strokeLinejoin="round" />
                    );
                  return (
                    <G key={m.id} opacity={seleccion && !sel ? 0.55 : 1}>
                      {m.puntos.length > 1 ? linea('#000000', ancho1 + grosor(2.5)) : null}
                      {m.puntos.length > 1 ? linea(color, ancho1, guion) : null}
                      {m.puntos.map((p, i) => (
                        <Circle key={i} cx={p.x} cy={p.y} r={grosor(sel ? 7 : 4)} fill={color} stroke="#000000" strokeWidth={grosor(1.5)} />
                      ))}
                      {sel || m.tipo === 'g' || m.tipo === 'ap' || m.tipo === 'h' ? (
                        <SvgText x={ult.x + grosor(8)} y={ult.y - grosor(8)} fontSize={grosor(13)} fontWeight="bold" fill={color} stroke="#000000" strokeWidth={grosor(0.6)}>
                          {nombreMarca(m).replace(' der.', ' D').replace(' izq.', ' I')}
                        </SvgText>
                      ) : null}
                    </G>
                  );
                })}
            </Svg>
          </View>
        ) : null}
        <View style={StyleSheet.absoluteFill} {...responder.panHandlers} />
      </View>
      <View style={estilos.controles}>
        <Pressable onPress={() => cambiarZoom(-1)} style={estilos.boton} accessibilityRole="button" accessibilityLabel="Alejar">
          <Text style={estilos.textoBoton}>−</Text>
        </Pressable>
        <Text style={[tipografia.secundario, { color: t.textoSecundario, minWidth: 44, textAlign: 'center' }]}>{`${zoom}×`}</Text>
        <Pressable onPress={() => cambiarZoom(1)} style={estilos.boton} accessibilityRole="button" accessibilityLabel="Acercar">
          <Text style={estilos.textoBoton}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

const estilos = StyleSheet.create({
  marco: { width: '100%', overflow: 'hidden', borderRadius: radio.m, backgroundColor: '#1d1d1d' },
  controles: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: espacio.s },
  boton: { width: 44, height: 44, borderRadius: radio.m, borderWidth: 1, borderColor: t.borde, alignItems: 'center', justifyContent: 'center', backgroundColor: t.superficie },
  textoBoton: { fontSize: 22, color: t.texto, fontWeight: '600' },
});
