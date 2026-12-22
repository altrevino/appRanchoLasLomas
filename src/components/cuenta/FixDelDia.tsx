/** FIX del día y cuánto debe depositar el cliente en pesos por un monto en dólares. */
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { dinero } from '../../lib/cuenta/motor';
import { useTipoCambioHoy } from '../../lib/cuenta/tipoCambioHoy';
import { borde, espacio, radio, temas, tipografia } from '../../theme';
import { Campo, Etiqueta } from '../consulta';

const t = temas.consulta;

export function FixDelDia() {
  const tc = useTipoCambioHoy();
  const [usd, setUsd] = useState('');
  const monto = Number(usd.replace(/[$,\s]/g, ''));
  const valido = usd.trim() !== '' && Number.isFinite(monto) && monto > 0;
  return (
    <View style={estilos.tarjeta} accessibilityLabel="FIX del día">
      <Etiqueta>FIX del día</Etiqueta>
      {tc ? (
        <>
          <Text style={[tipografia.titulo2, estilos.valor]}>{`$${tc.valor.toFixed(4)} MXN`}</Text>
          <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{`Pesos por dólar · ${tc.fuente}`}</Text>
          <Campo etiqueta="Monto en dólares" value={usd} onChangeText={setUsd} keyboardType="decimal-pad" placeholder="Ej. 1125" />
          {valido ? (
            <View style={{ gap: 2 }}>
              <Etiqueta>Debe depositar</Etiqueta>
              <Text style={[tipografia.titulo2, { color: t.titulo }]} selectable>
                {dinero(Math.round(monto * tc.valor * 100) / 100, 'MXN')}
              </Text>
              <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
                {`${dinero(monto, 'USD')} × ${tc.valor.toFixed(4)}. Al registrar el pago se usa el FIX del día en que se recibe.`}
              </Text>
            </View>
          ) : null}
        </>
      ) : (
        <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>Consultando el FIX de Banxico…</Text>
      )}
    </View>
  );
}

const estilos = StyleSheet.create({
  tarjeta: { borderWidth: borde.fino, borderColor: t.borde, borderRadius: radio.m, padding: espacio.l, gap: espacio.s },
  valor: { color: t.titulo, fontSize: 30, lineHeight: 36 },
});
