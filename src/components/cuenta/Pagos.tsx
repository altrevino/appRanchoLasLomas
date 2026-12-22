/**
 * Pagos del expediente: lista, registro y anulación. El mismo componente sirve
 * en la reservación y en la ficha de salida (un solo registro de pagos).
 */
import * as DocumentPicker from 'expo-document-picker';
import * as Linking from 'expo-linking';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  anularPago,
  CONCEPTOS_PAGO,
  METODOS_PAGO,
  nombreConcepto,
  nombreMetodo,
  nuevaClave,
  registrarPago,
  subirComprobante,
  urlDocumento,
  validarComprobante,
  type ArchivoElegido,
  type ConceptoPago,
  type MetodoPago,
  type Pago,
} from '../../lib/cuenta/pagos';
import { dinero, importeAplicado, textoConversion, type Moneda } from '../../lib/cuenta/motor';
import { traerTipoCambio } from '../../lib/salida/tipos';
import { mensajeDeError } from '../../lib/supabase';
import { borde, espacio, radio, temas, tipografia } from '../../theme';
import { fechaAIso } from '../bitacora/Trofeo';
import { Aviso, Boton, Campo, Chip, Etiqueta, Opcion } from '../consulta';

const t = temas.consulta;
const MONEDAS: Moneda[] = ['USD', 'MXN'];
const dos = (n: number) => String(n).padStart(2, '0');
const hoy = () => {
  const d = new Date();
  return `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()}`;
};
const corta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const numero = (s: string) => {
  const limpio = s.replace(/[,$\s]/g, '');
  return limpio ? Number(limpio) : NaN;
};

export function PagosExpediente({
  reservacionId,
  fichaId,
  pagos,
  aplicados,
  onCambio,
  tipoCambio,
  conceptoSugerido = 'parcial',
  soloLectura = false,
}: {
  reservacionId?: string | null;
  fichaId?: string | null;
  pagos: Pago[];
  /** importe aplicado de cada pago (mismo orden que `pagos`) */
  aplicados?: number[];
  onCambio: () => void;
  tipoCambio?: number;
  conceptoSugerido?: ConceptoPago;
  soloLectura?: boolean;
}) {
  const [abierto, setAbierto] = useState(false);
  const [anulando, setAnulando] = useState<string | null>(null);
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function anular(p: Pago) {
    if (!motivo.trim()) return setError('Escribe el motivo de la anulación.');
    setError(null);
    setOcupado(true);
    try {
      await anularPago(p.id, motivo);
      setAnulando(null);
      setMotivo('');
      onCambio();
    } catch (e) {
      setError(mensajeDeError(e));
    } finally {
      setOcupado(false);
    }
  }

  async function verComprobante(ruta: string) {
    try {
      const url = await urlDocumento(ruta);
      if (typeof window !== 'undefined' && window.open) window.open(url, '_blank', 'noopener');
      else await Linking.openURL(url);
    } catch (e) {
      setError(mensajeDeError(e));
    }
  }

  return (
    <View style={{ gap: espacio.m }}>
      {!pagos.length ? <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>Sin pagos registrados.</Text> : null}
      {pagos.map((p, i) => {
        const anulado = !!p.anulado_at;
        const convertido = p.moneda !== p.aplica_a;
        return (
          <View key={p.id} style={[estilos.tarjeta, anulado && { opacity: 0.6 }]}>
            <View style={estilos.fila}>
              <View style={{ flex: 1, gap: espacio.xxs }}>
                <Text style={[tipografia.cuerpoFuerte, { color: t.texto, textDecorationLine: anulado ? 'line-through' : 'none' }]}>
                  {`${nombreConcepto(p.concepto)} · ${dinero(p.importe, p.moneda)}`}
                </Text>
                <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{`${corta(p.fecha)} · ${nombreMetodo(p.metodo)}`}</Text>
                {convertido ? (
                  <Text style={[tipografia.secundario, { color: t.texto }]}>{`Abona ${textoConversion(p)}`}</Text>
                ) : null}
                {p.notas ? <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{p.notas}</Text> : null}
                {anulado ? <Text style={[tipografia.secundario, { color: t.error }]}>{`Anulado: ${p.anulado_motivo}`}</Text> : null}
              </View>
              {anulado ? <Chip tono="error">Anulado</Chip> : null}
            </View>
            <View style={estilos.acciones}>
              {p.comprobante_path ? <Enlace onPress={() => verComprobante(p.comprobante_path!)}>Ver comprobante</Enlace> : null}
              {!anulado && !soloLectura && anulando !== p.id ? (
                <Enlace peligro onPress={() => (setAnulando(p.id), setMotivo(''), setError(null))}>
                  Anular
                </Enlace>
              ) : null}
            </View>
            {anulando === p.id ? (
              <View style={{ gap: espacio.s }}>
                <Campo etiqueta="Motivo de la anulación" value={motivo} onChangeText={setMotivo} maxLength={300} />
                <View style={estilos.acciones}>
                  <Boton variante="peligro" onPress={() => anular(p)} cargando={ocupado}>
                    Anular pago
                  </Boton>
                  <Boton variante="secundario" onPress={() => setAnulando(null)}>
                    Cancelar
                  </Boton>
                </View>
              </View>
            ) : null}
          </View>
        );
      })}
      {error ? <Aviso>{error}</Aviso> : null}
      {soloLectura ? null : abierto ? (
        <FormularioPago
          reservacionId={reservacionId}
          fichaId={fichaId}
          tipoCambio={tipoCambio}
          conceptoInicial={pagos.some((p) => !p.anulado_at) ? conceptoSugerido : 'anticipo'}
          onListo={() => (setAbierto(false), onCambio())}
          onCancelar={() => setAbierto(false)}
        />
      ) : (
        <Boton variante="secundario" onPress={() => setAbierto(true)}>
          Registrar pago
        </Boton>
      )}
    </View>
  );
}

function FormularioPago({
  reservacionId,
  fichaId,
  tipoCambio,
  conceptoInicial,
  onListo,
  onCancelar,
}: {
  reservacionId?: string | null;
  fichaId?: string | null;
  tipoCambio?: number;
  conceptoInicial: ConceptoPago;
  onListo: () => void;
  onCancelar: () => void;
}) {
  const [clave] = useState(nuevaClave);
  const [fecha, setFecha] = useState(hoy());
  const [concepto, setConcepto] = useState<ConceptoPago>(conceptoInicial);
  const [importe, setImporte] = useState('');
  const [moneda, setMoneda] = useState<Moneda>('USD');
  // Todo se abona al saldo en dólares; un pago en pesos se convierte con el FIX del día del pago.
  const aplicaA: Moneda = 'USD';
  const [tc, setTc] = useState('');
  const [tcFuente, setTcFuente] = useState<string | null>(null);
  const [tcFecha, setTcFecha] = useState<string | null>(null);
  const [buscandoTc, setBuscandoTc] = useState(false);
  const isoPago = fechaAIso(fecha);

  useEffect(() => {
    if (moneda !== 'MXN' || !isoPago) return;
    let vivo = true;
    Promise.resolve()
      .then(() => vivo && setBuscandoTc(true))
      .then(() => traerTipoCambio(isoPago))
      .then((r) => {
        if (!vivo) return;
        setTc(r.valor.toFixed(4));
        setTcFuente(r.fuente);
        setTcFecha(r.fecha);
      })
      .catch(() => {
        if (!vivo) return;
        setTcFuente('Manual');
        setTcFecha(isoPago);
      })
      .finally(() => vivo && setBuscandoTc(false));
    return () => {
      vivo = false;
    };
  }, [moneda, isoPago]);
  const [metodo, setMetodo] = useState<MetodoPago>('transferencia');
  const [notas, setNotas] = useState('');
  const [archivo, setArchivo] = useState<ArchivoElegido | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function elegir() {
    const r = await DocumentPicker.getDocumentAsync({ type: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'], copyToCacheDirectory: true });
    if (r.canceled || !r.assets?.length) return;
    const a = r.assets[0];
    const elegido: ArchivoElegido = { uri: a.uri, nombre: a.name, tipo: a.mimeType ?? '', tamano: a.size ?? null };
    const e = validarComprobante(elegido);
    if (e) return setError(e);
    setError(null);
    setArchivo(elegido);
  }

  async function guardar() {
    setError(null);
    const iso = fechaAIso(fecha);
    const n = numero(importe);
    const nTc = numero(tc);
    if (!iso) return setError('Revisa la fecha (dd/mm/aaaa).');
    if (!(n > 0)) return setError('Escribe el importe.');
    if (moneda !== aplicaA && !(nTc > 0)) return setError('Escribe el tipo de cambio (FIX) del día del pago.');
    setGuardando(true);
    try {
      const ruta = archivo ? await subirComprobante(archivo) : null;
      await registrarPago({
        clave,
        reservacion_id: reservacionId,
        ficha_id: fichaId,
        fecha: iso,
        concepto,
        importe: Math.round(n * 100) / 100,
        moneda,
        aplica_a: aplicaA,
        tipo_cambio: moneda === aplicaA ? null : nTc,
        tc_fuente: moneda === aplicaA ? null : tcFuente ?? 'Manual',
        tc_fecha: moneda === aplicaA ? null : tcFecha ?? iso,
        metodo,
        comprobante_path: ruta,
        notas: notas.trim() || null,
      });
      onListo();
    } catch (e) {
      setError(mensajeDeError(e));
      setGuardando(false);
    }
  }

  return (
    <View style={estilos.tarjeta}>
      <Etiqueta>Nuevo pago</Etiqueta>
      <Campo etiqueta="Fecha del pago" value={fecha} onChangeText={setFecha} placeholder="dd/mm/aaaa" maxLength={10} />
      <View style={estilos.opciones}>
        {CONCEPTOS_PAGO.map((c) => (
          <Opcion key={c.valor} activa={concepto === c.valor} onPress={() => setConcepto(c.valor)}>
            {c.nombre}
          </Opcion>
        ))}
      </View>
      <View style={estilos.dos}>
        <View style={{ flex: 1 }}>
          <Campo etiqueta="Importe recibido" value={importe} onChangeText={setImporte} keyboardType="decimal-pad" />
        </View>
        <View style={[estilos.opciones, { alignItems: 'flex-end' }]}>
          {MONEDAS.map((m) => (
            <Opcion key={m} activa={moneda === m} onPress={() => setMoneda(m)}>
              {m}
            </Opcion>
          ))}
        </View>
      </View>
      {moneda === 'MXN' ? (
        <View style={{ gap: espacio.xs }}>
          <Campo
            etiqueta="Tipo de cambio del día del pago (pesos por dólar)"
            value={tc}
            onChangeText={(v) => (setTc(v), setTcFuente('Manual'), setTcFecha(isoPago))}
            keyboardType="decimal-pad"
            ayuda={
              buscandoTc
                ? 'Buscando el FIX de esa fecha…'
                : tcFuente && tcFecha
                  ? `${tcFuente} del ${corta(tcFecha)}. Se guarda con el pago y no cambia después.`
                  : 'Se guarda con el pago y no cambia después.'
            }
          />
          {numero(importe) > 0 && numero(tc) > 0 ? (
            <Text style={[tipografia.cuerpoFuerte, { color: t.texto }]}>
              {`Abona ${dinero(importeAplicado({ importe: numero(importe), moneda: 'MXN', aplica_a: 'USD', tipo_cambio: numero(tc) }), 'USD')} al saldo en dólares`}
            </Text>
          ) : null}
        </View>
      ) : null}
      <View style={estilos.opciones}>
        {METODOS_PAGO.map((m) => (
          <Opcion key={m.valor} activa={metodo === m.valor} onPress={() => setMetodo(m.valor)}>
            {m.nombre}
          </Opcion>
        ))}
      </View>
      <Campo etiqueta="Observaciones (opcional)" value={notas} onChangeText={setNotas} maxLength={500} />
      <View style={estilos.fila}>
        <Text style={[tipografia.secundario, { color: t.textoSecundario, flex: 1 }]}>
          {archivo ? `Comprobante: ${archivo.nombre}` : 'Comprobante (opcional): JPG, PNG, WEBP o PDF, hasta 10 MB.'}
        </Text>
        {archivo ? <Enlace peligro onPress={() => setArchivo(null)}>Quitar</Enlace> : <Enlace onPress={elegir}>Adjuntar</Enlace>}
      </View>
      {error ? <Aviso>{error}</Aviso> : null}
      <Boton onPress={guardar} cargando={guardando}>
        Guardar pago
      </Boton>
      <Boton variante="secundario" onPress={onCancelar} deshabilitado={guardando}>
        Cancelar
      </Boton>
    </View>
  );
}

function Enlace({ children, onPress, peligro = false }: { children: string; onPress: () => void; peligro?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" hitSlop={6}>
      <Text style={[tipografia.secundario, { color: peligro ? t.error : t.primario, fontWeight: '600' }]}>{children}</Text>
    </Pressable>
  );
}

const estilos = StyleSheet.create({
  tarjeta: { gap: espacio.m, padding: espacio.l, borderWidth: borde.fino, borderColor: t.borde, borderRadius: radio.m, backgroundColor: t.superficie },
  fila: { flexDirection: 'row', alignItems: 'center', gap: espacio.m },
  acciones: { flexDirection: 'row', flexWrap: 'wrap', gap: espacio.l, alignItems: 'center' },
  opciones: { flexDirection: 'row', flexWrap: 'wrap', gap: espacio.s },
  dos: { flexDirection: 'row', gap: espacio.s },
});
