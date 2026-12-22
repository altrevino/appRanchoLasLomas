/**
 * Desglose y resumen de una cuenta del motor (reservación o ficha). Dólares y
 * pesos en columnas separadas: nunca se suman.
 */
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { dinero, saldoUnico, type Cuenta, type Linea, type Moneda } from '../../lib/cuenta/motor';
import { borde, espacio, radio, temas, tipografia } from '../../theme';
import { Etiqueta, Filete } from '../consulta';

const t = temas.consulta;
const sin = (s: string) => s.replace(/ (USD|MXN)$/, '');

const GRUPOS: Record<Linea['grupo'], string> = {
  trofeo: 'Trofeos',
  exotica: 'Especies exóticas',
  nativa: 'Especies nativas',
  estancia: 'Estancia',
  servicio: 'Servicios adicionales',
  otro: 'Otros cargos',
  descuento: 'Descuentos',
};

export function DesgloseCuenta({ cuenta }: { cuenta: Cuenta }) {
  if (!cuenta.lineas.length) return <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>Sin cargos todavía.</Text>;
  const grupos = [...new Set(cuenta.lineas.map((l) => l.grupo))];
  return (
    <View style={{ gap: espacio.m }}>
      {grupos.map((g) => (
        <View key={g} style={{ gap: espacio.xs }}>
          <Etiqueta>{GRUPOS[g]}</Etiqueta>
          {cuenta.lineas
            .filter((l) => l.grupo === g)
            .map((l, i) => (
              <View key={i} style={estilos.linea}>
                <View style={{ flex: 1, gap: espacio.xxs }}>
                  <Text style={[tipografia.cuerpo, { color: t.texto }]}>{l.cantidad > 1 && l.unidad === 'ejemplar' ? `${l.concepto} × ${l.cantidad}` : l.concepto}</Text>
                  {l.detalle ? <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{l.detalle}</Text> : null}
                </View>
                <Text style={[tipografia.cuerpoFuerte, { color: l.importe < 0 ? t.exito : t.titulo, textAlign: 'right' }]}>{dinero(l.importe, l.moneda)}</Text>
              </View>
            ))}
        </View>
      ))}
    </View>
  );
}

export function ResumenCuenta({
  cuenta,
  titulo = 'Resumen',
  etiquetaPagado = 'Pagado',
  etiquetaSaldo = 'Saldo pendiente',
  tipoCambio,
  fuenteTipoCambio,
}: {
  cuenta: Cuenta;
  titulo?: string;
  etiquetaPagado?: string;
  etiquetaSaldo?: string;
  /** si viene, muestra la equivalencia del saldo total en pesos (solo informativa) */
  tipoCambio?: number;
  /** de dónde salió el tipo de cambio (p. ej. "FIX Banxico del 22/12/2026") */
  fuenteTipoCambio?: string;
}) {
  // Sin importes en pesos, todo se muestra en una sola columna de dólares.
  const conPesos = !!(cuenta.total.MXN || cuenta.pagado.MXN || cuenta.saldo.MXN);
  const monedas: Moneda[] = conPesos ? ['USD', 'MXN'] : ['USD'];
  const unico = tipoCambio && cuenta.saldo.MXN ? saldoUnico(cuenta.saldo, tipoCambio) : null;
  return (
    <View style={estilos.resumen} accessibilityLabel={titulo}>
      <View style={estilos.filaResumen}>
        <Etiqueta>{titulo}</Etiqueta>
        <View style={{ flex: 1 }} />
        {monedas.map((m) => (
          <Text key={m} style={[tipografia.etiqueta, estilos.col, { color: t.acentoTexto }]}>
            {m}
          </Text>
        ))}
      </View>
      <FilaResumen k="Total" v={cuenta.total} monedas={monedas} />
      <FilaResumen k={etiquetaPagado} v={{ USD: -cuenta.pagado.USD, MXN: -cuenta.pagado.MXN }} monedas={monedas} />
      <Filete />
      {cuenta.favor > 0 ? (
        <FilaResumen k="Saldo a favor" v={{ USD: cuenta.favor, MXN: cuenta.saldo.MXN }} fuerte monedas={monedas} />
      ) : (
        <FilaResumen k={etiquetaSaldo} v={cuenta.saldo} fuerte monedas={monedas} />
      )}
      {cuenta.favor > 0 ? (
        <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
          {`Los pagos cubren toda la cuenta y sobran ${dinero(cuenta.favor, 'USD')}. Quedan a favor 12 meses para una nueva reservación; no se reembolsan en efectivo.`}
        </Text>
      ) : null}
      {unico ? (
        <View style={estilos.unico} accessibilityLabel={`${etiquetaSaldo} total`}>
          <Text style={[tipografia.etiqueta, { color: t.acentoTexto }]}>{`${etiquetaSaldo} total`}</Text>
          <Text style={[tipografia.titulo2, { color: t.titulo }]}>{dinero(unico.USD, 'USD')}</Text>
          <Text style={[tipografia.cuerpoFuerte, { color: t.texto }]}>{`o ${dinero(unico.MXN, 'MXN')}`}</Text>
          <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
            {`Tipo de cambio ${tipoCambio!.toFixed(4)} pesos por dólar${fuenteTipoCambio ? ` (${fuenteTipoCambio})` : ''}.`}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function FilaResumen({ k, v, fuerte = false, monedas }: { k: string; v: Record<Moneda, number>; fuerte?: boolean; monedas: Moneda[] }) {
  const { width } = useWindowDimensions();
  const estilo = fuerte ? tipografia.cuerpoFuerte : tipografia.secundario;
  const color = fuerte ? t.titulo : t.texto;
  const apilar = fuerte && width < 400 && monedas.length > 1;
  const etiqueta = <Text style={[estilo, { color: fuerte ? t.titulo : t.textoSecundario, flex: 1 }]}>{k}</Text>;
  return (
    <View style={{ gap: espacio.xs }}>
      {apilar ? etiqueta : null}
      <View style={estilos.filaResumen}>
        {apilar ? <View style={{ flex: 1 }} /> : etiqueta}
        {monedas.map((m) => (
          <Text key={m} numberOfLines={1} style={[estilo, estilos.col, { color }]}>
            {sin(dinero(v[m], m))}
          </Text>
        ))}
      </View>
    </View>
  );
}

const estilos = StyleSheet.create({
  linea: { flexDirection: 'row', alignItems: 'flex-start', gap: espacio.m },
  resumen: { gap: espacio.s, padding: espacio.l, borderWidth: borde.fino, borderColor: t.acento, borderRadius: radio.m, backgroundColor: t.superficie },
  filaResumen: { flexDirection: 'row', alignItems: 'baseline', gap: espacio.s },
  unico: { gap: espacio.xxs, marginTop: espacio.s, paddingTop: espacio.m, borderTopWidth: borde.medio, borderTopColor: t.acento },
  col: { width: 104, flexShrink: 0, textAlign: 'right' },
});
