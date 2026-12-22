/**
 * Portal privado del cliente: /reservacion#<token>. Sin cuenta ni inicio de
 * sesión. Solo consulta, firma y descarga; no modifica nada de la reservación.
 */
import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Aviso, Boton, Campo, Chip, Etiqueta, Filete, Titulo } from '../components/consulta';
import { DesgloseCuenta, ResumenCuenta } from '../components/cuenta/Cuenta';
import { Documento } from '../components/legales/Documento';
import { LogoCompleto } from '../components/logo';
import { RecuadroFirma } from '../components/reservaciones/RecuadroFirma';
import { dinero, TARIFAS_INICIALES, textoConversion, type Cuenta } from '../lib/cuenta/motor';
import type { Pago } from '../lib/cuenta/pagos';
import { descargar } from '../lib/mediciones/compartir';
import type { FichaPortal } from '../lib/reservaciones/portalFicha';
import { prepararPdfSalida } from '../lib/salida/compartir';
import { nombreArchivoSalida } from '../lib/salida/tipos';
import { clabeLegible, fechaHoraMx, fechaLarga, montosADepositar, TEXTO_FIRMADO, validarTrazos, type DatosConfirmacion, type Trazos } from '../lib/reservaciones/confirmacion';
import { descargarConfirmacion, firmarPortal, tokenDeEnlace, verPortal, type VistaPortal } from '../lib/reservaciones/portal';
import { borde, espacio, radio, temas, tipografia } from '../theme';

const t = temas.consulta;

/** Que los buscadores no indexen la página y que el enlace no se filtre como referer. */
function useSinIndexar() {
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const metas = [
      ['robots', 'noindex, nofollow, noarchive'],
      ['referrer', 'no-referrer'],
    ].map(([name, content]) => {
      const m = document.createElement('meta');
      m.name = name;
      m.content = content;
      document.head.appendChild(m);
      return m;
    });
    const titulo = document.title;
    document.title = 'Confirmación de reservación · Rancho Las Lomas';
    return () => {
      metas.forEach((m) => m.remove());
      document.title = titulo;
    };
  }, []);
}

function Casilla({ marcada, onPress, children }: { marcada: boolean; onPress: () => void; children: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: marcada }} style={estilos.casilla}>
      <View style={[estilos.caja, marcada && { backgroundColor: t.primario, borderColor: t.primario }]}>
        {marcada ? <Text style={{ color: t.textoSobrePrimario, fontWeight: '700' }}>✓</Text> : null}
      </View>
      <Text style={[tipografia.cuerpo, { color: t.texto, flex: 1 }]}>{children}</Text>
    </Pressable>
  );
}

function Dato({ k, v }: { k: string; v: string }) {
  return (
    <View style={estilos.dato}>
      <Text style={[tipografia.secundario, { color: t.textoSecundario, width: 104 }]}>{k}</Text>
      <Text style={[tipografia.cuerpoFuerte, { color: t.texto, flex: 1 }]}>{v}</Text>
    </View>
  );
}

/** Cuenta para depositar y cuánto, en dólares y en pesos al FIX del día. */
function DatosDePago({ d }: { d: DatosConfirmacion }) {
  const [copiado, setCopiado] = useState(false);
  const p = d.datos_pago!;
  const montos = montosADepositar(d);
  async function copiar() {
    await Clipboard.setStringAsync(p.clabe);
    setCopiado(true);
  }
  const fila = (k: string, v: string, fuerte = false) => (
    <View style={estilos.filaPago}>
      <Text style={[tipografia.secundario, { color: t.textoSecundario, width: 84 }]}>{k}</Text>
      <Text style={[fuerte ? tipografia.titulo2 : tipografia.cuerpoFuerte, { color: t.titulo, flex: 1 }]} selectable>
        {v}
      </Text>
    </View>
  );
  return (
    <>
      <Filete />
      <Titulo nivel={2}>Datos para el pago</Titulo>
      <View style={estilos.tarjeta}>
        {fila('Banco', p.banco)}
        {fila('Titular', p.titular)}
        {fila('CLABE', clabeLegible(p.clabe), true)}
        {p.cuenta ? fila('Cuenta', p.cuenta) : null}
        {fila('Referencia', `${d.folio} · ${d.cazador}`)}
        <Boton variante="secundario" onPress={copiar}>
          {copiado ? 'CLABE copiada' : 'Copiar CLABE'}
        </Boton>
        {p.notas ? <Aviso tono="alerta">{p.notas}</Aviso> : null}
      </View>
      {montos.length ? (
        <View style={estilos.tarjeta}>
          {montos.map((m) => (
            <View key={m.concepto} style={{ gap: 2 }}>
              <Etiqueta>{m.concepto}</Etiqueta>
              <Text style={[tipografia.titulo2, { color: t.titulo }]}>{dinero(m.usd, 'USD')}</Text>
              {m.mxn != null ? <Text style={[tipografia.cuerpoFuerte, { color: t.texto }]}>{`o ${dinero(m.mxn, 'MXN')}`}</Text> : null}
            </View>
          ))}
          {d.tipo_cambio ? (
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
              {`Pesos al tipo de cambio ${d.tipo_cambio.valor.toFixed(4)} (${d.tipo_cambio.fuente}). Si pagas en pesos, se abona al saldo en dólares con el FIX del día en que se recibe el depósito.`}
            </Text>
          ) : null}
        </View>
      ) : null}
      <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
        Envía tu comprobante a Rancho Las Lomas para que registremos el pago.
      </Text>
    </>
  );
}

/** Después de la cacería: la Ficha de Salida publicada o finalizada, con su PDF. */
function CuentaFinal({ ficha, folio }: { ficha: FichaPortal; folio: string }) {
  const [preparando, setPreparando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function pdf() {
    setError(null);
    setPreparando(true);
    try {
      const listo = await prepararPdfSalida(
        {
          ...ficha,
          folioReservacion: folio,
          tarifas: { ...TARIFAS_INICIALES, ...ficha.tarifas },
          pagos: ficha.pagos.map((p, i) => ({ ...p, id: String(i), anulado_at: null }) as unknown as Pago),
        },
        nombreArchivoSalida(ficha.folio, ficha.cazador),
      );
      descargar(listo);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPreparando(false);
    }
  }
  const final = ficha.estado === 'finalizada';
  return (
    <>
      <Filete />
      <Titulo nivel={2}>{final ? 'Cuenta final' : 'Cuenta de salida'}</Titulo>
      <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
        {final ? 'Cuenta cerrada por Rancho Las Lomas.' : 'Cuenta preliminar: puede cambiar hasta que el rancho la cierre.'}
      </Text>
      <View style={estilos.tarjeta}>
        <DesgloseCuenta cuenta={ficha.cuenta} />
        <ResumenCuenta cuenta={ficha.cuenta} titulo={final ? 'Cuenta final' : 'Cuenta de salida'} etiquetaPagado="Pagos" />
      </View>
      {ficha.pagos.length ? (
        <View style={{ gap: espacio.xs }}>
          {ficha.pagos.map((p, i) => (
            <Text key={i} style={[tipografia.secundario, { color: t.texto }]}>
              {`${fechaCorta(p.fecha)} · ${dinero(p.importe, p.moneda)}${textoConversion(p) ? ` · ${textoConversion(p)}` : ''}`}
            </Text>
          ))}
        </View>
      ) : null}
      {ficha.notas ? <Text style={[tipografia.cuerpo, { color: t.texto }]}>{ficha.notas}</Text> : null}
      {Platform.OS === 'web' ? (
        <Boton variante="secundario" onPress={pdf} cargando={preparando}>
          Descargar Ficha de Salida (PDF)
        </Boton>
      ) : null}
      {error ? <Aviso>{error}</Aviso> : null}
    </>
  );
}

const fechaCorta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export default function PortalReservacion() {
  useSinIndexar();
  const [token] = useState(tokenDeEnlace);
  const [vista, setVista] = useState<VistaPortal | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(token ? null : 'Este enlace no es válido o fue revocado. Pide uno nuevo a Rancho Las Lomas.');
  const [nombre, setNombre] = useState('');
  const [acepto, setAcepto] = useState(false);
  const [consiento, setConsiento] = useState(false);
  const [trazos, setTrazos] = useState<Trazos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<'firmar' | 'pdf' | null>(null);

  useEffect(() => {
    if (!token) return;
    verPortal(token)
      .then((v) => {
        setVista(v);
        setNombre(v.datos.cazador);
      })
      .catch((e) => setErrorCarga((e as Error).message));
  }, [token]);

  if (errorCarga || !vista || !token) {
    return (
      <SafeAreaView style={estilos.raiz}>
        <View style={[estilos.contenido, { alignItems: 'center', paddingTop: espacio.xxxl }]}>
          <LogoCompleto ancho={150} />
          {errorCarga ? <Aviso>{errorCarga}</Aviso> : <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>Cargando…</Text>}
        </View>
      </SafeAreaView>
    );
  }

  const d = vista.datos;
  const cuenta: Cuenta = { lineas: d.lineas, total: d.total, pagado: d.pagado, favor: 0, saldo: d.saldo, aplicados: [] };
  const adicionales = d.lineas.filter((l) => l.grupo === 'servicio');
  const motivoFirma = validarTrazos(trazos);
  const puedeFirmar = nombre.trim().length >= 3 && acepto && consiento && !motivoFirma;

  async function firmar() {
    setError(null);
    if (nombre.trim().length < 3) return setError('Escribe tu nombre completo.');
    if (!acepto || !consiento) return setError('Marca las dos casillas para firmar.');
    if (motivoFirma) return setError(motivoFirma);
    setOcupado('firmar');
    try {
      const r = await firmarPortal(token!, nombre.trim(), trazos!);
      setVista((v) => (v ? { ...v, firma: r.firma, motivo_sin_firma: null } : v));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOcupado(null);
    }
  }
  async function pdf() {
    setError(null);
    setOcupado('pdf');
    try {
      await descargarConfirmacion({ token: token! });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOcupado(null);
    }
  }

  const personas = [
    `${d.cazadores} ${d.cazadores === 1 ? 'cazador' : 'cazadores'}`,
    `${d.acompanantes} ${d.acompanantes === 1 ? 'acompañante' : 'acompañantes'}`,
    ...(d.ninos ? [`${d.ninos} ${d.ninos === 1 ? 'niño' : 'niños'}`] : []),
  ].join(' · ');

  return (
    <SafeAreaView style={estilos.raiz} edges={['top', 'left', 'right']}>
      <ScrollView contentContainerStyle={estilos.contenido} keyboardShouldPersistTaps="handled">
        <View style={{ alignItems: 'center', gap: espacio.m }}>
          <LogoCompleto ancho={140} />
          <Titulo nivel={1} centrado>
            Confirmación de reservación
          </Titulo>
          <Text style={[tipografia.cuerpoFuerte, { color: t.acentoTexto }]}>{d.folio}</Text>
          <Text style={[tipografia.titulo2, { color: t.texto, textAlign: 'center' }]}>{d.cazador}</Text>
          <View style={{ flexDirection: 'row', gap: espacio.s, flexWrap: 'wrap', justifyContent: 'center' }}>
            <Chip>{d.estatus}</Chip>
            <Chip tono={vista.firma ? 'exito' : 'alerta'}>{vista.firma ? 'Firmado' : 'Firma pendiente'}</Chip>
          </View>
        </View>

        {vista.ficha ? <CuentaFinal ficha={vista.ficha} folio={d.folio} /> : null}

        <Filete />
        <Titulo nivel={2}>Detalles de la cacería</Titulo>
        <View style={estilos.tarjeta}>
          <Dato k="Llegada" v={fechaLarga(d.llegada)} />
          <Dato k="Salida" v={fechaLarga(d.salida)} />
          <Dato k="Estancia" v={`${d.dias} días, ${d.noches} ${d.noches === 1 ? 'noche' : 'noches'}`} />
          <Dato k="Personas" v={personas} />
        </View>
        {d.especies.length ? (
          <View style={estilos.tarjeta}>
            <Etiqueta>Especies contratadas</Etiqueta>
            {d.especies.map((e, i) => (
              <View key={i} style={estilos.dato}>
                <Text style={[tipografia.cuerpoFuerte, { color: t.texto, flex: 1 }]}>{`${e.nombre}${e.cantidad > 1 ? ` × ${e.cantidad}` : ''}`}</Text>
                {e.objetivo ? <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{`Objetivo ${e.objetivo}`}</Text> : null}
              </View>
            ))}
          </View>
        ) : null}

        <Titulo nivel={2}>Servicios</Titulo>
        <View style={estilos.tarjeta}>
          <Etiqueta>Incluidos en la estancia</Etiqueta>
          {d.servicios_incluidos.map((s) => (
            <Text key={s} style={[tipografia.cuerpo, { color: t.texto }]}>{`• ${s.replace(/\.$/, '')}`}</Text>
          ))}
        </View>
        <View style={estilos.tarjeta}>
          <Etiqueta>Adicionales contratados (con costo)</Etiqueta>
          {adicionales.length ? (
            adicionales.map((l, i) => (
              <View key={i} style={estilos.dato}>
                <Text style={[tipografia.cuerpo, { color: t.texto, flex: 1 }]}>{`${l.concepto}${l.cantidad > 1 ? ` × ${l.cantidad}` : ''}`}</Text>
                <Text style={[tipografia.cuerpoFuerte, { color: t.texto }]}>{dinero(l.importe, l.moneda)}</Text>
              </View>
            ))
          ) : (
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>Ninguno.</Text>
          )}
        </View>

        <Filete />
        <Titulo nivel={2}>Costos informativos</Titulo>
        <DesgloseCuenta cuenta={cuenta} />
        <ResumenCuenta cuenta={cuenta} titulo="Estimado" etiquetaPagado="Anticipos y pagos" etiquetaSaldo="Saldo estimado" tipoCambio={d.tipo_cambio?.valor} fuenteTipoCambio={d.tipo_cambio?.fuente} />
        {d.pagos.length ? (
          <View style={estilos.tarjeta}>
            <Etiqueta>Pagos recibidos</Etiqueta>
            {d.pagos.map((p, i) => (
              <View key={i} style={{ gap: espacio.xxs }}>
                <View style={estilos.dato}>
                  <Text style={[tipografia.cuerpo, { color: t.texto, flex: 1 }]}>{`${p.fecha.slice(8, 10)}/${p.fecha.slice(5, 7)}/${p.fecha.slice(0, 4)} · ${p.concepto}`}</Text>
                  <Text style={[tipografia.cuerpoFuerte, { color: t.texto }]}>{dinero(p.aplicado, p.aplica_a)}</Text>
                </View>
                {p.conversion ? <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{p.conversion}</Text> : null}
              </View>
            ))}
          </View>
        ) : null}
        <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
          {`Anticipo sugerido: ${dinero(d.anticipo_sugerido.importe, d.anticipo_sugerido.moneda)}${d.anticipo_sugerido.detalle ? ` (${d.anticipo_sugerido.detalle})` : ''}. Los pagos en pesos se convierten a dólares con el FIX del día de cada pago.`}
        </Text>
        {d.aclaraciones.map((a) => (
          <Text key={a} style={[tipografia.secundario, { color: t.textoSecundario }]}>{`«${a}»`}</Text>
        ))}

        {d.datos_pago ? <DatosDePago d={d} /> : null}

        <Filete />
        <Titulo nivel={2}>Términos y condiciones</Titulo>
        <View style={estilos.tarjeta}>
          <Documento texto={vista.terminos} />
        </View>
        {vista.privacidad ? (
          <>
            <Titulo nivel={2}>Aviso de privacidad</Titulo>
            <View style={estilos.tarjeta}>
              <Documento texto={vista.privacidad} tamano="secundario" />
            </View>
          </>
        ) : null}

        <Filete />
        <Titulo nivel={2}>Firma electrónica</Titulo>
        {vista.firma ? (
          <View style={[estilos.tarjeta, { borderColor: t.exito }]}>
            <Text style={[tipografia.cuerpoFuerte, { color: t.exito }]}>{TEXTO_FIRMADO}</Text>
            <Text style={[tipografia.cuerpo, { color: t.texto }]}>{vista.firma.nombre}</Text>
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{`Firmado el ${fechaHoraMx(vista.firma.firmado_at)}`}</Text>
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]} selectable>{`Documento ${vista.firma.documento_id}`}</Text>
          </View>
        ) : vista.motivo_sin_firma ? (
          <Aviso tono="alerta">{vista.motivo_sin_firma}</Aviso>
        ) : (
          <View style={{ gap: espacio.m }}>
            <Campo etiqueta="Nombre completo del firmante" value={nombre} onChangeText={setNombre} autoComplete="name" maxLength={80} />
            <Casilla marcada={acepto} onPress={() => setAcepto((x) => !x)}>
              {vista.textos.acepto}
            </Casilla>
            <Casilla marcada={consiento} onPress={() => setConsiento((x) => !x)}>
              {vista.textos.consiento}
            </Casilla>
            <RecuadroFirma onCambio={setTrazos} deshabilitado={ocupado === 'firmar'} />
            <Boton onPress={firmar} deshabilitado={!puedeFirmar} cargando={ocupado === 'firmar'}>
              Firmar y aceptar
            </Boton>
          </View>
        )}
        {error ? <Aviso>{error}</Aviso> : null}

        <Boton variante="secundario" onPress={pdf} cargando={ocupado === 'pdf'}>
          {vista.firma ? 'Descargar documento firmado (PDF)' : 'Descargar confirmación (PDF)'}
        </Boton>
        <Text style={[tipografia.secundario, { color: t.textoSecundario, textAlign: 'center', marginTop: espacio.l }]}>
          Rancho Las Lomas · Este enlace es personal; no lo compartas.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const estilos = StyleSheet.create({
  filaPago: { flexDirection: 'row', alignItems: 'baseline', gap: espacio.s },
  raiz: { flex: 1, backgroundColor: t.fondo },
  contenido: { padding: espacio.l, paddingBottom: espacio.xxxl, gap: espacio.l, width: '100%', maxWidth: 640, alignSelf: 'center' },
  tarjeta: { backgroundColor: t.superficie, borderColor: t.borde, borderWidth: borde.fino, borderRadius: radio.m, padding: espacio.l, gap: espacio.s },
  dato: { flexDirection: 'row', gap: espacio.m, alignItems: 'baseline' },
  casilla: { flexDirection: 'row', gap: espacio.m, alignItems: 'flex-start', minHeight: 44 },
  caja: {
    width: 26,
    height: 26,
    borderRadius: radio.s,
    borderWidth: borde.medio,
    borderColor: t.acento,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
    backgroundColor: '#FFFFFF',
  },
});
