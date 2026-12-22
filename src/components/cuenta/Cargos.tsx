/**
 * Lista editable de cargos o descuentos (concepto, monto, moneda).
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Moneda } from '../../lib/cuenta/motor';
import { borde, espacio, radio, temas, tipografia } from '../../theme';
import { Campo, Opcion } from '../consulta';

const t = temas.consulta;
const MONEDAS: Moneda[] = ['USD', 'MXN'];

export interface CargoCaptura {
  concepto: string;
  monto: string;
  moneda: Moneda;
}

export function Cargos({
  lista,
  cambiar,
  placeholder,
  nombre,
  bloqueado = false,
}: {
  lista: CargoCaptura[];
  cambiar: (l: CargoCaptura[]) => void;
  placeholder: string;
  nombre: string;
  bloqueado?: boolean;
}) {
  const editar = (i: number, c: Partial<CargoCaptura>) => cambiar(lista.map((x, j) => (j === i ? { ...x, ...c } : x)));
  return (
    <>
      {lista.map((o, i) => (
        <View key={i} style={estilos.tarjeta}>
          <Campo etiqueta="Concepto" value={o.concepto} onChangeText={(v) => editar(i, { concepto: v })} placeholder={placeholder} maxLength={80} editable={!bloqueado} />
          <View style={estilos.dos}>
            <View style={{ flex: 1 }}>
              <Campo etiqueta="Monto" value={o.monto} onChangeText={(v) => editar(i, { monto: v })} keyboardType="decimal-pad" editable={!bloqueado} />
            </View>
            <View style={[estilos.opciones, { alignItems: 'flex-end' }]}>
              {MONEDAS.map((m) => (
                <Opcion key={m} activa={o.moneda === m} onPress={() => !bloqueado && editar(i, { moneda: m })}>
                  {m}
                </Opcion>
              ))}
            </View>
          </View>
          {bloqueado ? null : (
            <Text onPress={() => cambiar(lista.filter((_, j) => j !== i))} accessibilityRole="button" style={[tipografia.secundario, { color: t.error, fontWeight: '600' }]}>
              {`Quitar ${nombre}`}
            </Text>
          )}
        </View>
      ))}
      {bloqueado ? null : <Agregar onPress={() => cambiar([...lista, { concepto: '', monto: '', moneda: 'USD' }])}>{`Agregar ${nombre}`}</Agregar>}
    </>
  );
}

export function Agregar({ children, onPress }: { children: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={{ alignSelf: 'flex-start', paddingVertical: espacio.s }} hitSlop={6}>
      <Text style={[tipografia.cuerpo, { color: t.primario, fontWeight: '600' }]}>{`+ ${children}`}</Text>
    </Pressable>
  );
}

/** "1,234.50" → 1234.5; vacío → 0; inválido → NaN */
export const numeroCaptura = (s: string) => {
  const limpio = s.replace(/[,$\s]/g, '');
  return limpio ? Number(limpio) : 0;
};

/** Cargos capturados → limpios; agrega a `errores` los montos inválidos. */
export function limpiarCargos(lista: CargoCaptura[], nombre: string, errores: string[]) {
  return lista.map((o) => {
    const m = numeroCaptura(o.monto);
    if (!Number.isFinite(m) || m < 0) errores.push(`Revisa el monto de «${o.concepto || nombre}».`);
    return { concepto: o.concepto.trim(), monto: Number.isFinite(m) ? m : 0, moneda: o.moneda };
  });
}

const estilos = StyleSheet.create({
  tarjeta: { gap: espacio.m, padding: espacio.l, borderWidth: borde.fino, borderColor: t.borde, borderRadius: radio.m, backgroundColor: t.superficie },
  dos: { flexDirection: 'row', gap: espacio.s },
  opciones: { flexDirection: 'row', flexWrap: 'wrap', gap: espacio.s },
});
