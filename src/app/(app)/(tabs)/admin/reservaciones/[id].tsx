/**
 * Expediente de una reservación (solo administrador): datos, costo estimado,
 * pagos, enlace privado del cliente, firmas, Ficha de Salida y comparación.
 */
import * as Clipboard from 'expo-clipboard';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Aviso, Boton, Campo, Chip, Encabezado, Etiqueta, Filete, Titulo } from '../../../../../components/consulta';
import { DesgloseCuenta, ResumenCuenta } from '../../../../../components/cuenta/Cuenta';
import { PagosExpediente } from '../../../../../components/cuenta/Pagos';
import { tarifasVigentes } from '../../../../../lib/cuenta/catalogo';
import { anticipoSugerido, dinero, especieDe, textoAnticipo, estancia, formatoBC, NOMBRE_ESTATUS_FINANCIERO, type Moneda, type Tarifas } from '../../../../../lib/cuenta/motor';
import { cargarPagos, urlDocumento, type Pago } from '../../../../../lib/cuenta/pagos';
import { folioSalida } from '../../../../../lib/salida/calculo';
import { NOMBRE_ESTADO_FICHA, textoFuente, traerTipoCambio } from '../../../../../lib/salida/tipos';
import {
  cambiarEnlace,
  cargarFirmas,
  cargarReservacion,
  compararCuentas,
  confirmarReservacion,
  marcarEnviada,
  enlacePortal,
  fechaCorta,
  generarFicha,
  historialFechas,
  NOMBRE_ESTATUS,
  nochesFacturables,
  type Firma,
  type Reservacion,
} from '../../../../../lib/reservaciones/datos';
import { descargarConfirmacion } from '../../../../../lib/reservaciones/portal';
import { resumenDe } from '../../../../../lib/reservaciones/resumen';
import { useTipoCambioHoy } from '../../../../../lib/cuenta/tipoCambioHoy';
import { mensajeDeError, supabase } from '../../../../../lib/supabase';
import { borde, espacio, radio, temas, tipografia } from '../../../../../theme';

const t = temas.consulta;
const dos = (n: number) => String(n).padStart(2, '0');
const hoyIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
};
const fechaHora = (iso: string) =>
  new Date(iso).toLocaleString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Monterrey' });

export default function ExpedienteReservacion() {
  const tcHoy = useTipoCambioHoy();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [r, setR] = useState<Reservacion | null>(null);
  const [pagos, setPagos] = useState<Pago[]>([]);
  const [firmas, setFirmas] = useState<Firma[]>([]);
  const [fechas, setFechas] = useState<{ llegada: string; salida: string; cambiado_at: string }[]>([]);
  const [vigentes, setVigentes] = useState<Tarifas | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [tcManual, setTcManual] = useState<string | null>(null);
  const [confirmarRevocar, setConfirmarRevocar] = useState(false);
  const [confirmarBorrar, setConfirmarBorrar] = useState(false);

  const recargar = useCallback(() => {
    Promise.all([cargarReservacion(id), cargarPagos({ reservacionId: id }), cargarFirmas(id), historialFechas(id), tarifasVigentes().catch(() => null)])
      .then(([res, p, f, h, v]) => {
        if (!res) return setErrorCarga('No se encontró la reservación.');
        setR(res);
        setPagos(p);
        setFirmas(f);
        setFechas(h);
        setVigentes(v);
      })
      .catch((e) => setErrorCarga(mensajeDeError(e)));
  }, [id]);
  useFocusEffect(recargar);

  async function accion(nombre: string, fn: () => Promise<void>) {
    setError(null);
    setAviso(null);
    setOcupado(nombre);
    try {
      await fn();
    } catch (e) {
      setError(mensajeDeError(e));
    } finally {
      setOcupado(null);
    }
  }

  if (errorCarga || !r) {
    return (
      <View style={estilos.raiz}>
        <Encabezado />
        <View style={estilos.contenido}>
          {errorCarga ? <Aviso>{errorCarga}</Aviso> : <Text style={[tipografia.cuerpo, { color: t.textoSecundario }]}>Cargando…</Text>}
        </View>
      </View>
    );
  }

  const vigente = firmas.find((f) => !f.invalidada_at) ?? null;
  const porConfirmar = r.estatus === 'generada' || r.estatus === 'enviada';
  const s = resumenDe(r, pagos, vigentes, !!vigente);
  const tarifasR = r.tarifas ?? vigentes;
  const sugeridoR = s.estimada && tarifasR ? anticipoSugerido(s.estimada, tarifasR) : null;
  const tarifas = r.tarifas ?? vigentes;
  const finalizada = r.estatus === 'finalizada';
  const cal = (() => {
    try {
      return estancia(r.llegada, r.salida);
    } catch {
      return null;
    }
  })();
  const comparacion = r.ficha && s.estimada && s.cuenta ? compararCuentas(s.estimada, s.cuenta) : null;
  // Mismas reglas que borrar_reservacion en la base de datos.
  const motivoNoBorrar = firmas.length
    ? 'Tiene firmas del cliente (evidencia legal), así que no se puede borrar.'
    : pagos.some((p) => !p.anulado_at)
      ? 'Tiene pagos vigentes: anúlalos primero para poder borrarla.'
      : r.ficha?.estado === 'finalizada'
        ? 'Tiene una Ficha de Salida finalizada, así que no se puede borrar.'
        : null;
  const fmt = (v: Record<Moneda, number>) => [v.USD || !v.MXN ? dinero(v.USD, 'USD') : null, v.MXN ? dinero(v.MXN, 'MXN') : null].filter(Boolean).join('\n');

  const confirmar = () => accion('confirmar', async () => (await confirmarReservacion(r.id), setAviso('Reservación confirmada.'), recargar()));
  const enviada = () => accion('enviada', async () => (await marcarEnviada(r.id), setAviso('Marcada como enviada: pendiente de anticipo.'), recargar()));
  const copiar = () =>
    accion('copiar', async () => {
      if (!r.enlace_token) return;
      await Clipboard.setStringAsync(enlacePortal(r.enlace_token));
      setAviso('Enlace copiado. Compártelo solo con el cliente.');
    });
  const enlace = (activo: boolean) =>
    accion(activo ? 'regenerar' : 'revocar', async () => {
      await cambiarEnlace(r.id, activo);
      setConfirmarRevocar(false);
      setAviso(activo ? 'Enlace nuevo creado; el anterior ya no funciona.' : 'Enlace revocado: el cliente ya no puede abrirlo.');
      recargar();
    });
  const ficha = () =>
    accion('ficha', async () => {
      if (r.ficha) return router.push({ pathname: '/admin/salidas/[id]', params: { id: r.ficha.id } });
      let valor: number;
      let fuente: string | null;
      if (tcManual != null) {
        valor = Number(tcManual.replace(/[,\s]/g, ''));
        fuente = 'Captura manual';
        if (!(valor > 0)) throw new Error('Escribe el tipo de cambio.');
      } else {
        try {
          const tc = await traerTipoCambio(r.salida <= hoyIso() ? r.salida : hoyIso());
          valor = tc.valor;
          fuente = textoFuente(tc);
        } catch {
          setTcManual('');
          throw new Error('No se pudo traer el tipo de cambio. Captúralo a mano y vuelve a intentar.');
        }
      }
      const fichaId = await generarFicha(r.id, valor, fuente);
      router.push({ pathname: '/admin/salidas/[id]', params: { id: fichaId } });
    });
  const verDocumento = (ruta: string) =>
    accion('documento', async () => {
      const url = await urlDocumento(ruta);
      if (typeof window !== 'undefined' && window.open) window.open(url, '_blank', 'noopener');
    });
  const confirmacionPdf = () => accion('pdf', () => descargarConfirmacion({ reservacionId: r.id }));
  const borrar = () =>
    accion('borrar', async () => {
      if (!confirmarBorrar) return setConfirmarBorrar(true);
      const { error: e } = await supabase.rpc('borrar_reservacion', { p_reservacion: r.id });
      if (e) throw e;
      router.replace('/admin/reservaciones');
    });

  return (
    <View style={estilos.raiz}>
      <Encabezado />
      <ScrollView contentContainerStyle={estilos.contenido} keyboardShouldPersistTaps="handled">
        <Titulo>{r.folio}</Titulo>
        <View style={estilos.opciones}>
          <Chip tono={porConfirmar ? 'alerta' : finalizada ? 'exito' : 'neutro'}>{NOMBRE_ESTATUS[r.estatus]}</Chip>
          <Chip tono={vigente ? 'exito' : 'alerta'}>{vigente ? 'Firmado' : 'Firma pendiente'}</Chip>
          <Chip tono={s.financiero === 'liquidada' ? 'exito' : 'neutro'}>{NOMBRE_ESTATUS_FINANCIERO[s.financiero]}</Chip>
        </View>
        {aviso ? <Aviso tono="exito">{aviso}</Aviso> : null}
        {error ? <Aviso>{error}</Aviso> : null}

        <View style={estilos.tarjeta}>
          <Etiqueta>Cazador</Etiqueta>
          <Text style={[tipografia.cuerpoFuerte, { color: t.texto }]}>{r.cazador.nombre}</Text>
          <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{[r.cazador.telefono, r.cazador.ciudad].filter(Boolean).join(' · ')}</Text>
          {r.cazador.notas ? <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{r.cazador.notas}</Text> : null}
        </View>

        <View style={estilos.tarjeta}>
          <Etiqueta>Estancia</Etiqueta>
          <Text style={[tipografia.cuerpoFuerte, { color: t.texto }]}>{`${fechaCorta(r.llegada)} al ${fechaCorta(r.salida)}`}</Text>
          <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
            {`${cal ? `${cal.dias} días, ${cal.noches} noches · ` : ''}${nochesFacturables(r)} noches facturables${r.noches_facturables != null ? ' (ajuste manual)' : ''}`}
          </Text>
          <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
            {`${r.cazadores} ${r.cazadores === 1 ? 'cazador' : 'cazadores'} · ${r.acompanantes} ${r.acompanantes === 1 ? 'acompañante' : 'acompañantes'} · ${r.ninos} ${r.ninos === 1 ? 'niño' : 'niños'}`}
          </Text>
          {fechas.length ? (
            <View style={{ gap: espacio.xxs }}>
              <Etiqueta>Fechas anteriores</Etiqueta>
              {fechas.map((f, i) => (
                <Text key={i} style={[tipografia.secundario, { color: t.textoSecundario }]}>
                  {`${fechaCorta(f.llegada)} al ${fechaCorta(f.salida)} (cambiada el ${fechaHora(f.cambiado_at)})`}
                </Text>
              ))}
            </View>
          ) : null}
        </View>

        {r.especies.length && tarifas ? (
          <View style={estilos.tarjeta}>
            <Etiqueta>Especies</Etiqueta>
            {r.especies.map((e, i) => (
              <Text key={i} style={[tipografia.cuerpo, { color: t.texto }]}>
                {`${especieDe(e.especie, tarifas).nombre}${e.cantidad > 1 ? ` × ${e.cantidad}` : ''}${e.objetivo != null ? ` · objetivo ${formatoBC(e.objetivo)} B&C` : ''}${e.notas ? ` · ${e.notas}` : ''}`}
              </Text>
            ))}
          </View>
        ) : null}
        {r.notas_internas ? (
          <View style={estilos.tarjeta}>
            <Etiqueta>Observaciones internas</Etiqueta>
            <Text style={[tipografia.secundario, { color: t.texto }]}>{r.notas_internas}</Text>
          </View>
        ) : null}

        {!finalizada ? (
          <Boton variante="secundario" onPress={() => router.push({ pathname: '/admin/reservaciones/editar', params: { id: r.id } })}>
            {porConfirmar ? 'Editar' : 'Editar o reagendar'}
          </Boton>
        ) : null}
        {r.estatus === 'generada' ? (
          <>
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
              Copia el enlace del cliente (abajo), mándaselo y marca la reservación como enviada. Trae los datos para el pago.
            </Text>
            <Boton onPress={enviada} cargando={ocupado === 'enviada'}>
              Marcar como enviada
            </Boton>
          </>
        ) : null}
        {porConfirmar ? (
          <>
            {r.estatus === 'enviada' ? (
              <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
                {`Enviada${r.enviada_at ? ` el ${fechaHora(r.enviada_at)}` : ''}. Se confirma sola al registrar el pago del anticipo.`}
              </Text>
            ) : null}
            <Boton variante="secundario" onPress={confirmar} cargando={ocupado === 'confirmar'}>
              Confirmar sin anticipo
            </Boton>
          </>
        ) : null}

        <Filete />
        <Titulo nivel={2}>Costo estimado</Titulo>
        {s.error ? <Aviso>{s.error}</Aviso> : null}
        {s.estimada ? <DesgloseCuenta cuenta={s.estimada} /> : null}
        {s.estimada ? <ResumenCuenta cuenta={s.estimada} titulo="Estimado" etiquetaPagado="Pagos" tipoCambio={tcHoy?.valor} fuenteTipoCambio={tcHoy?.fuente} /> : null}
        <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
          {r.tarifas
            ? 'Tarifas guardadas con la reservación.'
            : 'Con tarifas vigentes.'}
          {` Anticipo: ${dinero(r.anticipo_acordado, r.anticipo_moneda)}`}
          {sugeridoR
            ? sugeridoR.importe === r.anticipo_acordado && r.anticipo_moneda === 'USD'
              ? ` (${textoAnticipo(sugeridoR)}).`
              : ` (sugerido ${dinero(sugeridoR.importe, 'USD')}: ${textoAnticipo(sugeridoR)}).`
            : '.'}
        </Text>

        <Filete />
        <Titulo nivel={2}>Pagos</Titulo>
        <PagosExpediente
          reservacionId={r.id}
          pagos={pagos}
          aplicados={s.estimada?.aplicados}
          onCambio={recargar}
          conceptoSugerido="parcial"
          soloLectura={finalizada}
        />

        {r.estatus !== 'finalizada' || r.enlace_token ? (
          <>
            <Filete />
            <Titulo nivel={2}>Enlace del cliente</Titulo>
            {r.enlace_token ? (
              <>
                <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
                  {`Enlace privado, sin contraseña. Creado el ${r.enlace_creado_at ? fechaHora(r.enlace_creado_at) : ''}. Quien lo tenga puede ver la reservación y firmar.`}
                </Text>
                <Boton onPress={copiar} cargando={ocupado === 'copiar'}>
                  Copiar enlace
                </Boton>
                <Boton variante="secundario" onPress={() => enlace(true)} cargando={ocupado === 'regenerar'}>
                  Generar enlace nuevo
                </Boton>
                <Boton variante="peligro" onPress={() => (confirmarRevocar ? enlace(false) : setConfirmarRevocar(true))} cargando={ocupado === 'revocar'}>
                  {confirmarRevocar ? '¿Seguro? El cliente ya no podrá abrirlo' : 'Revocar enlace'}
                </Boton>
              </>
            ) : (
              <>
                <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>Sin enlace activo.</Text>
                <Boton variante="secundario" onPress={() => enlace(true)} cargando={ocupado === 'regenerar'}>
                  Crear enlace
                </Boton>
              </>
            )}
          </>
        ) : null}

        <Filete />
        <Titulo nivel={2}>Firma de términos</Titulo>
        {!firmas.length ? (
          <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
            El cliente todavía no firma. Puede hacerlo desde su enlace.
          </Text>
        ) : null}
        {firmas.map((f) => (
          <View key={f.id} style={[estilos.tarjeta, f.invalidada_at ? { opacity: 0.75 } : null]}>
            <View style={estilos.fila}>
              <Text style={[tipografia.cuerpoFuerte, { color: t.texto, flex: 1 }]}>{f.nombre}</Text>
              <Chip tono={f.invalidada_at ? 'alerta' : 'exito'}>{f.invalidada_at ? 'Sin efecto' : 'Vigente'}</Chip>
            </View>
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{`Firmado el ${fechaHora(f.firmado_at)} (hora del servidor)`}</Text>
            {f.invalidada_at ? (
              <Text style={[tipografia.secundario, { color: t.alerta }]}>{`${f.invalidada_motivo ?? 'Sin efecto'} · ${fechaHora(f.invalidada_at)}`}</Text>
            ) : null}
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{`Documento ${f.id}`}</Text>
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{`IP ${f.ip ?? 'no disponible'}`}</Text>
            {f.user_agent ? <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{f.user_agent}</Text> : null}
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]} selectable>{`SHA-256 ${f.sha256}`}</Text>
            <View style={estilos.opciones}>
              <Boton variante="secundario" onPress={() => verDocumento(f.pdf_path)}>
                PDF firmado
              </Boton>
              <Boton variante="secundario" onPress={() => verDocumento(f.firma_path)}>
                Ver firma
              </Boton>
            </View>
          </View>
        ))}

        <Boton variante="secundario" onPress={confirmacionPdf} cargando={ocupado === 'pdf'}>
          {firmas.some((f) => !f.invalidada_at) ? 'Confirmación firmada (PDF)' : 'Confirmación sin firma (PDF)'}
        </Boton>

        <Filete />
        <Titulo nivel={2}>Ficha de Salida</Titulo>
        {r.ficha ? (
          <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
            {`${folioSalida(r.ficha.folio)} · ${NOMBRE_ESTADO_FICHA[r.ficha.estado]}`}
          </Text>
        ) : porConfirmar ? (
          <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>Se genera después de confirmar la reservación.</Text>
        ) : (
          <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
            Lleva personas, noches, especies (sin cobrar hasta marcarlas), servicios y las tarifas de la reservación.
          </Text>
        )}
        {tcManual != null && !r.ficha ? (
          <Campo etiqueta="Tipo de cambio (pesos por dólar)" value={tcManual} onChangeText={setTcManual} keyboardType="decimal-pad" />
        ) : null}
        {!porConfirmar ? (
          <Boton onPress={ficha} cargando={ocupado === 'ficha'}>
            {r.ficha ? 'Consultar Ficha de Salida' : 'Generar Ficha de Salida'}
          </Boton>
        ) : null}

        {comparacion ? (
          <View style={estilos.tarjeta}>
            <Etiqueta>Reservación (estimado) vs. Ficha (definitivo)</Etiqueta>
            <View style={estilos.fila}>
              <Text style={[tipografia.etiqueta, { flex: 1, color: t.acentoTexto }]}>Concepto</Text>
              <Text style={[tipografia.etiqueta, estilos.col, { color: t.acentoTexto }]}>Reservación</Text>
              <Text style={[tipografia.etiqueta, estilos.col, { color: t.acentoTexto }]}>Ficha</Text>
            </View>
            {comparacion.map((f) => {
              const fuerte = f.concepto === 'Saldo' || f.concepto === 'Total';
              const estilo = fuerte ? tipografia.cuerpoFuerte : tipografia.secundario;
              return (
                <View key={f.concepto} style={[estilos.fila, { alignItems: 'flex-start' }]}>
                  <Text style={[estilo, { flex: 1, color: t.texto }]}>{f.concepto}</Text>
                  <Text style={[estilo, estilos.col, { color: t.texto }]}>{fmt(f.reservacion)}</Text>
                  <Text style={[estilo, estilos.col, { color: t.titulo }]}>{fmt(f.ficha)}</Text>
                </View>
              );
            })}
          </View>
        ) : null}

        {finalizada ? (
          <Aviso tono="exito">
            {`Cacería finalizada${r.finalizada_at ? ` el ${fechaHora(r.finalizada_at)}` : ''}.${r.cierre_excepcion ? ` Cerrada con saldo pendiente: ${r.cierre_excepcion}` : ''}`}
          </Aviso>
        ) : null}

        <Filete />
        <Boton variante="peligro" onPress={borrar} cargando={ocupado === 'borrar'} deshabilitado={!!motivoNoBorrar}>
          {confirmarBorrar
            ? `¿Seguro? Se borra la reservación${pagos.length ? ', sus pagos anulados' : ''}${r.ficha ? ' y su Ficha de Salida' : ''}`
            : 'Borrar reservación'}
        </Boton>
        <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
          {motivoNoBorrar ?? 'El borrado queda registrado en la bitácora de auditoría. No se puede deshacer.'}
        </Text>
      </ScrollView>
    </View>
  );
}

const estilos = StyleSheet.create({
  raiz: { flex: 1, backgroundColor: t.fondo },
  contenido: { padding: espacio.l, gap: espacio.l, paddingBottom: espacio.xxxl },
  opciones: { flexDirection: 'row', flexWrap: 'wrap', gap: espacio.s },
  fila: { flexDirection: 'row', alignItems: 'center', gap: espacio.s },
  tarjeta: { gap: espacio.s, padding: espacio.l, borderWidth: borde.fino, borderColor: t.borde, borderRadius: radio.m, backgroundColor: t.superficie },
  col: { width: 112, flexShrink: 0, textAlign: 'right' },
});
