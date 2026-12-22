/**
 * Ficha de salida (solo administrador). /admin/salidas/nueva crea una manual;
 * /admin/salidas/<id> la edita. Si viene de una reservación, llega con
 * personas, noches y especies previstas (no se cobran hasta marcarlas como
 * cazadas o impactadas) y usa las tarifas de la reservación.
 *
 * El cálculo es el motor único (lib/cuenta/motor): dólares y pesos por
 * separado; los pagos son los del expediente (tabla pagos).
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { fechaAIso } from '../../../../../components/bitacora/Trofeo';
import { Aviso, Boton, Campo, Chip, Encabezado, Etiqueta, Filete, Opcion, Titulo } from '../../../../../components/consulta';
import { Agregar, Cargos, numeroCaptura, type CargoCaptura } from '../../../../../components/cuenta/Cargos';
import { DesgloseCuenta, ResumenCuenta } from '../../../../../components/cuenta/Cuenta';
import { PagosExpediente } from '../../../../../components/cuenta/Pagos';
import { CeldaMedida } from '../../../../../components/mediciones/TablaMedidas';
import { cargarServicios, tarifasVigentes, type ServicioCatalogo } from '../../../../../lib/cuenta/catalogo';
import { aPagoCuenta, cargarPagos, type Pago } from '../../../../../lib/cuenta/pagos';
import { aCaptura, capturaVacia, deCaptura, formato, type Captura } from '../../../../../lib/mediciones/calculo';
import { compartir, descargar, puedeCompartir, type PdfListo } from '../../../../../lib/mediciones/compartir';
import { folioMedicion } from '../../../../../lib/mediciones/tipos';
import {
  cuentaDeFicha,
  desgloseVenado,
  dinero,
  especieDe,
  especiesDe,
  ESTADOS_ANIMAL,
  folioSalida,
  formatoBC,
  precioVenado,
  TARIFAS_INICIALES,
  type Animal,
  type Cuenta,
  type EstadoAnimal,
  type Ficha,
  type Moneda,
  type Tarifas,
} from '../../../../../lib/salida/calculo';
import { cerrarFicha } from '../../../../../lib/salida/cierre';
import { prepararPdfSalida } from '../../../../../lib/salida/compartir';
import {
  fechaCortaIso,
  NOMBRE_ESTADO_FICHA,
  nombreArchivoSalida,
  normalizarFicha,
  textoFuente,
  traerTipoCambio,
  type EstadoFicha,
  type FichaSalida,
} from '../../../../../lib/salida/tipos';
import { mensajeDeError, supabase } from '../../../../../lib/supabase';
import { borde, espacio, radio, temas, tipografia } from '../../../../../theme';

const t = temas.consulta;

interface MedicionCorta {
  id: string;
  folio: number;
  cazador: string | null;
  bruta: number | null;
  cazado_at: string;
}
interface AnimalCaptura {
  especie: string;
  medicion_id: string | null;
  puntuacion: Captura;
  objetivo: number | null;
  estado: EstadoAnimal;
}
interface ServicioCaptura {
  nombre: string;
  precio: number;
  moneda: Moneda;
  cantidad: string;
}

const dos = (n: number) => String(n).padStart(2, '0');
const hoyIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
};
const numero = numeroCaptura;

export default function EditarSalida() {
  const { id: idRuta } = useLocalSearchParams<{ id: string }>();
  const nueva = idRuta === 'nueva';

  const [cargada, setCargada] = useState<FichaSalida | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [tarifas, setTarifas] = useState<Tarifas | null>(null);
  const [mediciones, setMediciones] = useState<MedicionCorta[]>([]);
  const [catalogoServicios, setCatalogoServicios] = useState<ServicioCatalogo[]>([]);
  const [pagos, setPagos] = useState<Pago[]>([]);
  const [folioReservacion, setFolioReservacion] = useState<string | null>(null);

  const [cazador, setCazador] = useState('');
  const [fecha, setFecha] = useState(fechaCortaIso(hoyIso()));
  const [tc, setTc] = useState('');
  const [tcFuente, setTcFuente] = useState<string | null>(null);
  const [trayendoTc, setTrayendoTc] = useState(false);
  const [errorTc, setErrorTc] = useState<string | null>(null);
  const [cazadores, setCazadores] = useState('1');
  const [nochesCazador, setNochesCazador] = useState('2');
  const [acompanantes, setAcompanantes] = useState('0');
  const [nochesAcomp, setNochesAcomp] = useState('2');
  const [ninos, setNinos] = useState('0');
  const [nochesNino, setNochesNino] = useState('2');
  const [exento, setExento] = useState(false);
  const [animales, setAnimales] = useState<AnimalCaptura[]>([]);
  const [servicios, setServicios] = useState<ServicioCaptura[]>([]);
  const [otros, setOtros] = useState<CargoCaptura[]>([]);
  const [descuentos, setDescuentos] = useState<CargoCaptura[]>([]);
  const [notas, setNotas] = useState('');
  const [estado, setEstado] = useState<EstadoFicha>('borrador');

  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guardadoOk, setGuardadoOk] = useState(false);
  const [sucio, setSucio] = useState(false);
  const [pdf, setPdf] = useState<PdfListo | null>(null);
  const [preparando, setPreparando] = useState(false);
  const [confirmarBorrar, setConfirmarBorrar] = useState(false);
  const [excepcion, setExcepcion] = useState('');
  const [confirmarCierre, setConfirmarCierre] = useState(false);
  const [cerrando, setCerrando] = useState(false);
  const [recarga, setRecarga] = useState(0);

  const finalizada = cargada?.estado === 'finalizada';

  function tocar() {
    setPdf(null);
    setGuardadoOk(false);
    setSucio(true);
  }

  async function pedirTc(fechaTexto: string) {
    const iso = fechaAIso(fechaTexto);
    if (!iso) return setErrorTc('Revisa la fecha (dd/mm/aaaa).');
    setErrorTc(null);
    setTrayendoTc(true);
    try {
      const r = await traerTipoCambio(iso);
      setTc(r.valor.toFixed(4));
      setTcFuente(textoFuente(r));
      tocar();
    } catch (e) {
      setErrorTc((e as Error).message);
    } finally {
      setTrayendoTc(false);
    }
  }

  const recargarPagos = useCallback((f: FichaSalida | null) => {
    if (!f) return;
    cargarPagos({ reservacionId: f.reservacion_id, fichaId: f.id }).then(setPagos, (e) => setError(mensajeDeError(e)));
  }, []);

  useEffect(() => {
    supabase
      .from('mediciones')
      .select('id, folio, cazador, bruta, cazado_at')
      .order('cazado_at', { ascending: false })
      .limit(40)
      .then(({ data }) => setMediciones((data as MedicionCorta[]) ?? []));
    cargarServicios().then(
      (s) => setCatalogoServicios(s.filter((x) => x.activo)),
      () => setCatalogoServicios([]),
    );
  }, []);

  useEffect(() => {
    let vivo = true;
    if (nueva) {
      tarifasVigentes().then(
        (v) => vivo && setTarifas(v),
        (e) => vivo && setErrorCarga(mensajeDeError(e)),
      );
      traerTipoCambio(hoyIso())
        .then((r) => {
          if (!vivo) return;
          setTc((actual) => actual || r.valor.toFixed(4));
          setTcFuente((actual) => actual ?? textoFuente(r));
        })
        .catch((e) => vivo && setErrorTc((e as Error).message));
      return () => {
        vivo = false;
      };
    }
    supabase
      .from('fichas_salida')
      .select('*, reservaciones(folio)')
      .eq('id', idRuta)
      .maybeSingle()
      .then(({ data, error: e }) => {
        if (!vivo) return;
        if (e || !data) return setErrorCarga(e ? mensajeDeError(e) : 'No se encontró la ficha.');
        const f = normalizarFicha(data as FichaSalida);
        setFolioReservacion((data as { reservaciones?: { folio: string } | null }).reservaciones?.folio ?? null);
        setCargada(f);
        setTarifas({ ...TARIFAS_INICIALES, ...f.tarifas });
        setCazador(f.cazador);
        setFecha(fechaCortaIso(f.fecha));
        setTc(f.tipo_cambio.toFixed(4));
        setTcFuente(f.tc_fuente);
        setCazadores(String(f.cazadores));
        setNochesCazador(String(f.dias_cazador));
        setAcompanantes(String(f.invitados));
        setNochesAcomp(String(f.dias_invitado));
        setNinos(String(f.ninos));
        setNochesNino(String(f.dias_nino));
        setExento(!!f.exento_estancia);
        setAnimales(
          f.animales.map((a) => ({
            especie: a.especie,
            medicion_id: a.medicion_id,
            puntuacion: aCaptura(a.puntuacion),
            objetivo: a.objetivo ?? null,
            estado: a.estado ?? 'cazado',
          })),
        );
        setServicios(f.servicios.map((s) => ({ nombre: s.nombre, precio: s.precio, moneda: s.moneda, cantidad: String(s.cantidad) })));
        setOtros(f.otros.map((o) => ({ concepto: o.concepto, monto: String(o.monto), moneda: o.moneda })));
        setDescuentos(f.descuentos.map((o) => ({ concepto: o.concepto, monto: String(o.monto), moneda: o.moneda })));
        setNotas(f.notas ?? '');
        setEstado(f.estado);
        recargarPagos(f);
      });
    return () => {
      vivo = false;
    };
  }, [idRuta, nueva, recargarPagos, recarga]);

  // Datos limpios y errores de captura
  const errores: string[] = [];
  const tcNum = numero(tc);
  if (!(tcNum > 0)) errores.push('Falta el tipo de cambio.');
  const personas = [numero(cazadores), numero(acompanantes), numero(ninos)];
  const noches = [numero(nochesCazador), numero(nochesAcomp), numero(nochesNino)];
  if (![...personas, ...noches].every((n) => Number.isFinite(n) && n >= 0)) errores.push('Revisa personas y noches.');
  if (!personas.every(Number.isInteger)) errores.push('El número de personas va sin decimales.');
  if (!(personas[0] >= 1)) errores.push('Debe haber al menos un cazador.');
  const fin = (n: number) => (Number.isFinite(n) && n >= 0 ? n : 0);

  const animalesLimpios: Animal[] = animales.map((a) => {
    const p = deCaptura(a.puntuacion);
    if (p === 'invalido') errores.push('Hay una puntuación mal escrita (octavos de 0 a 7).');
    const venado = tarifas ? especieDe(a.especie, tarifas).tipo === 'venado_bc' : a.especie === 'venado';
    return {
      especie: a.especie,
      medicion_id: venado ? a.medicion_id : null,
      puntuacion: venado && p !== 'invalido' ? p : null,
      objetivo: a.objetivo,
      estado: a.estado,
    };
  });
  const limpiarCargos = (lista: CargoCaptura[], nombre: string) =>
    lista.map((o) => {
      const m = numero(o.monto);
      if (!Number.isFinite(m) || m < 0) errores.push(`Revisa el monto de «${o.concepto || nombre}».`);
      return { concepto: o.concepto.trim(), monto: Number.isFinite(m) ? m : 0, moneda: o.moneda };
    });
  const otrosLimpios = limpiarCargos(otros, 'otro cargo');
  const descuentosLimpios = limpiarCargos(descuentos, 'descuento');
  const serviciosLimpios = servicios.map((s) => {
    const n = numero(s.cantidad);
    if (!Number.isFinite(n) || n < 0) errores.push(`Revisa la cantidad de «${s.nombre}».`);
    return { nombre: s.nombre, precio: s.precio, moneda: s.moneda, cantidad: fin(n) };
  });

  const ficha: Ficha = {
    cazadores: fin(personas[0]),
    dias_cazador: fin(noches[0]),
    invitados: fin(personas[1]),
    dias_invitado: fin(noches[1]),
    ninos: fin(personas[2]),
    dias_nino: fin(noches[2]),
    exento_estancia: exento,
    animales: animalesLimpios,
    servicios: serviciosLimpios,
    otros: otrosLimpios,
    descuentos: descuentosLimpios,
    anticipo: cargada?.anticipo ?? 0,
    anticipo_moneda: cargada?.anticipo_moneda ?? 'MXN',
    tipo_cambio: tcNum > 0 ? tcNum : 0,
  };
  const pagosCuenta = pagos.map(aPagoCuenta);
  let cuenta: Cuenta | null = null;
  try {
    cuenta = tarifas ? cuentaDeFicha(ficha, tarifas, pagosCuenta) : null;
  } catch (e) {
    errores.push((e as Error).message);
  }
  // El anticipo de las primeras fichas va antes de los pagos en la cuenta.
  const desfase = ficha.anticipo > 0 ? 1 : 0;

  const medPorId = useMemo(() => new Map(mediciones.map((m) => [m.id, m])), [mediciones]);
  const sugeridas = useMemo(() => {
    const q = cazador.trim().toLowerCase();
    const delCazador = q ? mediciones.filter((m) => (m.cazador ?? '').toLowerCase().includes(q)) : [];
    return delCazador.length ? delCazador : mediciones.slice(0, 8);
  }, [mediciones, cazador]);

  function cambiarAnimal(i: number, a: Partial<AnimalCaptura>) {
    setAnimales((lista) => lista.map((x, j) => (j === i ? { ...x, ...a } : x)));
    tocar();
  }

  async function guardar() {
    setError(null);
    const iso = fechaAIso(fecha);
    if (!cazador.trim()) return setError('Escribe el nombre del cazador.');
    if (!iso) return setError('Revisa la fecha (dd/mm/aaaa).');
    if (errores.length || !tarifas || !cuenta) return setError(errores[0] ?? 'Faltan las tarifas.');
    setGuardando(true);
    const fila = {
      ...(cargada ? { id: cargada.id } : {}),
      cazador: cazador.trim(),
      fecha: iso,
      tipo_cambio: ficha.tipo_cambio,
      tc_fuente: tcFuente,
      cazadores: ficha.cazadores,
      dias_cazador: ficha.dias_cazador,
      invitados: ficha.invitados,
      dias_invitado: ficha.dias_invitado,
      ninos: ficha.ninos,
      dias_nino: ficha.dias_nino,
      exento_estancia: exento,
      animales: ficha.animales,
      servicios: serviciosLimpios.filter((s) => s.cantidad > 0),
      otros: otrosLimpios.filter((o) => o.concepto || o.monto),
      descuentos: descuentosLimpios.filter((o) => o.concepto || o.monto),
      notas: notas.trim() || null,
      estado,
      tarifas,
      total_usd: cuenta.total.USD,
      saldo_usd: cuenta.saldo.USD,
      total_mxn: cuenta.total.MXN,
      saldo_mxn: cuenta.saldo.MXN,
      actualizado_at: new Date().toISOString(),
    };
    const { data, error: e } = await supabase.from('fichas_salida').upsert(fila).select('*').single();
    setGuardando(false);
    if (e) return setError(mensajeDeError(e));
    const f = normalizarFicha(data as FichaSalida);
    setCargada(f);
    setGuardadoOk(true);
    setSucio(false);
    if (nueva) router.setParams({ id: f.id });
  }

  async function preparar() {
    if (!cargada || !tarifas) return;
    setError(null);
    setPreparando(true);
    try {
      const listo = await prepararPdfSalida(
        {
          ...cargada,
          tarifas: { ...TARIFAS_INICIALES, ...cargada.tarifas },
          folioReservacion,
          pagos,
          animales: cargada.animales.map((a) => {
            const m = a.medicion_id ? medPorId.get(a.medicion_id) : null;
            return { ...a, folioMedicion: m ? folioMedicion(m.folio) : null };
          }),
        },
        nombreArchivoSalida(cargada.folio, cargada.cazador),
      );
      setPdf(listo);
    } catch (e) {
      setError(mensajeDeError(e));
    } finally {
      setPreparando(false);
    }
  }

  async function finalizar() {
    if (!cargada) return;
    if (!confirmarCierre) return setConfirmarCierre(true);
    setError(null);
    setCerrando(true);
    try {
      await cerrarFicha(cargada.id, excepcion.trim());
      setConfirmarCierre(false);
      setRecarga((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
      setConfirmarCierre(false);
    } finally {
      setCerrando(false);
    }
  }

  async function borrar() {
    if (!cargada) return;
    if (!confirmarBorrar) return setConfirmarBorrar(true);
    const { error: e } = await supabase.from('fichas_salida').delete().eq('id', cargada.id);
    if (e) return setError(mensajeDeError(e));
    router.replace('/admin/salidas');
  }

  if (errorCarga || (!nueva && !cargada) || !tarifas) {
    return (
      <View style={estilos.raiz}>
        <Encabezado />
        <View style={estilos.contenido}>
          {errorCarga ? <Aviso>{errorCarga}</Aviso> : <Text style={[tipografia.cuerpo, { color: t.textoSecundario }]}>Cargando…</Text>}
        </View>
      </View>
    );
  }

  const guardadoSinCambios = !!cargada && guardadoOk && !sucio;
  const usd = (n: number) => dinero(n, 'USD');
  const especies = especiesDe(tarifas);
  const lineaAnimal = (i: number) => {
    // Importe del animal i en la cuenta (solo los cobrables generan línea).
    if (!cuenta || animalesLimpios[i].estado === 'no_cazado') return null;
    const n = animalesLimpios.slice(0, i).filter((a) => a.estado !== 'no_cazado').length;
    return cuenta.lineas.filter((l) => l.grupo === 'trofeo' || l.grupo === 'exotica' || l.grupo === 'nativa')[n] ?? null;
  };
  const puedeBorrar = !!cargada && !cargada.reservacion_id && !pagos.length && !finalizada;

  return (
    <View style={estilos.raiz}>
      <Encabezado />
      <ScrollView contentContainerStyle={estilos.contenido} keyboardShouldPersistTaps="handled">
        <Titulo>{cargada ? `Ficha ${folioSalida(cargada.folio)}` : 'Nueva ficha de salida'}</Titulo>
        {cargada ? (
          <View style={estilos.opciones}>
            <Chip tono={finalizada ? 'exito' : cargada.estado === 'publicada' ? 'neutro' : 'alerta'}>{NOMBRE_ESTADO_FICHA[cargada.estado]}</Chip>
            {folioReservacion ? <Chip>{`Reservación ${folioReservacion}`}</Chip> : <Chip>Sin reservación</Chip>}
          </View>
        ) : null}
        {cargada?.reservacion_id ? (
          <Boton variante="secundario" onPress={() => router.push({ pathname: '/admin/reservaciones/[id]', params: { id: cargada.reservacion_id! } })}>
            Ver reservación
          </Boton>
        ) : null}
        {finalizada ? (
          <Aviso tono="exito">
            {`Ficha finalizada: ya no se modifica.${
              cargada?.saldo_favor_usd && cargada.saldo_favor_vence
                ? ` Saldo a favor de ${dinero(cargada.saldo_favor_usd, 'USD')}, vigente hasta el ${fechaCortaIso(cargada.saldo_favor_vence)}.`
                : ''
            }`}
          </Aviso>
        ) : null}

        <Campo etiqueta="Cazador" value={cazador} onChangeText={(v) => (setCazador(v), tocar())} maxLength={80} editable={!finalizada} />
        <Campo etiqueta="Fecha" value={fecha} onChangeText={(v) => (setFecha(v), tocar())} placeholder="dd/mm/aaaa" maxLength={10} editable={!finalizada} />

        {/* Tipo de cambio */}
        <View style={{ gap: espacio.s }}>
          <Campo
            etiqueta="Tipo de cambio (pesos por dólar)"
            value={tc}
            onChangeText={(v) => {
              setTc(v);
              setTcFuente('Captura manual');
              tocar();
            }}
            keyboardType="decimal-pad"
            placeholder="Ej. 20.0927"
            editable={!finalizada}
            ayuda={tcFuente ? `Fuente: ${tcFuente}. Solo para equivalencias informativas; los pagos guardan su propio tipo de cambio.` : undefined}
          />
          {finalizada ? null : (
            <Boton variante="secundario" onPress={() => pedirTc(fecha)} cargando={trayendoTc}>
              Traer FIX de la fecha
            </Boton>
          )}
          {errorTc ? <Aviso tono="alerta">{errorTc}</Aviso> : null}
        </View>

        <Filete />

        {/* Estancia */}
        <Titulo nivel={2}>Estancia</Titulo>
        <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
          {`Por noche: ${usd(tarifas.cuota_cazador)} cazador · ${usd(tarifas.cuota_invitado)} acompañante · ${usd(tarifas.cuota_nino ?? 0)} niño.`}
        </Text>
        {(
          [
            ['Cazadores', cazadores, setCazadores, 'Noches por cazador', nochesCazador, setNochesCazador],
            ['Acompañantes', acompanantes, setAcompanantes, 'Noches por acompañante', nochesAcomp, setNochesAcomp],
            ['Niños', ninos, setNinos, 'Noches por niño', nochesNino, setNochesNino],
          ] as const
        ).map(([k1, v1, s1, k2, v2, s2]) => (
          <View key={k1} style={estilos.dos}>
            <View style={{ flex: 1 }}>
              <Campo etiqueta={k1} value={v1} onChangeText={(v) => (s1(v), tocar())} keyboardType="number-pad" editable={!finalizada} />
            </View>
            <View style={{ flex: 1 }}>
              <Campo etiqueta={k2} value={v2} onChangeText={(v) => (s2(v), tocar())} keyboardType="decimal-pad" editable={!finalizada} />
            </View>
          </View>
        ))}
        <View style={estilos.opciones}>
          <Opcion activa={!exento} onPress={() => !finalizada && (setExento(false), tocar())}>
            Cobrar estancia
          </Opcion>
          <Opcion activa={exento} onPress={() => !finalizada && (setExento(true), tocar())}>
            Amigo: sin cuota diaria
          </Opcion>
        </View>
        {exento ? (
          <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>La estancia aparece en $0 con la nota «Exento (amigo)».</Text>
        ) : null}

        <Filete />

        {/* Animales */}
        <Titulo nivel={2}>Animales</Titulo>
        <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
          Solo se cobran los cazados y los impactados no recuperados. La puntuación objetivo de la reservación es referencia.
        </Text>
        {animales.map((a, i) => {
          const esp = especieDe(a.especie, tarifas);
          const venado = esp.tipo === 'venado_bc';
          const p = deCaptura(a.puntuacion);
          const v = venado ? precioVenado(p === 'invalido' ? null : p, tarifas) : null;
          const med = a.medicion_id ? medPorId.get(a.medicion_id) : null;
          const linea = lineaAnimal(i);
          return (
            <View key={i} style={estilos.tarjeta}>
              <View style={estilos.opciones}>
                {especies.map((e) => (
                  <Opcion key={e.clave} activa={a.especie === e.clave} onPress={() => !finalizada && cambiarAnimal(i, { especie: e.clave })}>
                    {e.nombre}
                  </Opcion>
                ))}
              </View>
              <View style={estilos.opciones}>
                {ESTADOS_ANIMAL.map((s) => (
                  <Opcion key={s.valor} activa={a.estado === s.valor} onPress={() => !finalizada && cambiarAnimal(i, { estado: s.valor })}>
                    {s.nombre}
                  </Opcion>
                ))}
              </View>
              {a.objetivo != null ? (
                <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{`Objetivo de la reservación: ${formatoBC(a.objetivo)} B&C (referencia)`}</Text>
              ) : null}
              {venado ? (
                <View style={{ gap: espacio.s }}>
                  <Etiqueta>Medición</Etiqueta>
                  {med ? (
                    <View style={estilos.fila}>
                      <Text style={[tipografia.cuerpoFuerte, { color: t.texto, flex: 1 }]}>
                        {`${folioMedicion(med.folio)} · ${med.cazador ?? 'sin cazador'} · ${formato(med.bruta ?? 0)}`}
                      </Text>
                      {finalizada ? null : (
                        <Text
                          onPress={() => cambiarAnimal(i, { medicion_id: null })}
                          accessibilityRole="button"
                          style={[tipografia.secundario, { color: t.primario, fontWeight: '600' }]}
                        >
                          Quitar
                        </Text>
                      )}
                    </View>
                  ) : finalizada ? null : (
                    <View style={estilos.opciones}>
                      {sugeridas.map((m) => (
                        <Opcion key={m.id} activa={false} onPress={() => cambiarAnimal(i, { medicion_id: m.id, puntuacion: aCaptura(m.bruta) })}>
                          {`${folioMedicion(m.folio)} · ${m.cazador ?? '—'} · ${formato(m.bruta ?? 0)}`}
                        </Opcion>
                      ))}
                    </View>
                  )}
                  <View style={estilos.fila}>
                    <Text style={[tipografia.cuerpo, { color: t.texto, flex: 1 }]}>
                      {a.estado === 'impactado' ? 'Puntuación estimada B&C' : 'Puntuación bruta B&C'}
                    </Text>
                    <View style={{ width: 150 }}>
                      <CeldaMedida
                        digitos={3}
                        etiqueta={`Puntuación animal ${i + 1}`}
                        valor={a.puntuacion}
                        onChange={(c) => !finalizada && cambiarAnimal(i, { puntuacion: c, medicion_id: null })}
                      />
                    </View>
                  </View>
                  {v ? (
                    <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
                      {v.pulgadas == null ? `Sin puntuación: precio base ${usd(tarifas.venado_base)}` : desgloseVenado(v, tarifas)}
                    </Text>
                  ) : null}
                </View>
              ) : null}
              <View style={estilos.fila}>
                {finalizada ? (
                  <View style={{ flex: 1 }} />
                ) : (
                  <Text
                    onPress={() => (setAnimales((l) => l.filter((_, j) => j !== i)), tocar())}
                    accessibilityRole="button"
                    style={[tipografia.secundario, { color: t.error, fontWeight: '600', flex: 1 }]}
                  >
                    Quitar animal
                  </Text>
                )}
                <Text style={[tipografia.cuerpoFuerte, estilos.importe]}>{linea ? usd(linea.importe) : 'No se cobra'}</Text>
              </View>
            </View>
          );
        })}
        {finalizada ? null : (
          <Agregar
            onPress={() => (
              setAnimales((l) => [...l, { especie: 'venado', medicion_id: null, puntuacion: capturaVacia(), objetivo: null, estado: 'cazado' }]), tocar()
            )}
          >
            Agregar animal
          </Agregar>
        )}

        <Filete />

        {/* Servicios del catálogo */}
        <Titulo nivel={2}>Servicios adicionales</Titulo>
        {servicios.map((s, i) => (
          <View key={i} style={estilos.tarjeta}>
            <Text style={[tipografia.cuerpoFuerte, { color: t.texto }]}>{s.nombre}</Text>
            <View style={estilos.dos}>
              <View style={{ flex: 1 }}>
                <Campo
                  etiqueta={`Cantidad (${dinero(s.precio, s.moneda)} c/u)`}
                  value={s.cantidad}
                  onChangeText={(v) => (setServicios((l) => l.map((x, j) => (j === i ? { ...x, cantidad: v } : x))), tocar())}
                  keyboardType="number-pad"
                  editable={!finalizada}
                />
              </View>
            </View>
            {finalizada ? null : (
              <Text
                onPress={() => (setServicios((l) => l.filter((_, j) => j !== i)), tocar())}
                accessibilityRole="button"
                style={[tipografia.secundario, { color: t.error, fontWeight: '600' }]}
              >
                Quitar servicio
              </Text>
            )}
          </View>
        ))}
        {finalizada ? null : (
          <View style={estilos.opciones}>
            {catalogoServicios
              .filter((c) => !servicios.some((s) => s.nombre === c.nombre))
              .map((c) => (
                <Agregar key={c.id} onPress={() => (setServicios((l) => [...l, { nombre: c.nombre, precio: c.precio, moneda: c.moneda, cantidad: '1' }]), tocar())}>
                  {`${c.nombre} (${dinero(c.precio, c.moneda)})`}
                </Agregar>
              ))}
          </View>
        )}

        <Filete />
        <Titulo nivel={2}>Otros cargos</Titulo>
        <Cargos lista={otros} cambiar={(l) => (setOtros(l), tocar())} placeholder="Ej. Preparación para taxidermia" nombre="cargo" bloqueado={finalizada} />

        <Filete />
        <Titulo nivel={2}>Descuentos</Titulo>
        <Cargos lista={descuentos} cambiar={(l) => (setDescuentos(l), tocar())} placeholder="Ej. Cortesía" nombre="descuento" bloqueado={finalizada} />

        <Campo etiqueta="Notas para el cliente (opcional)" value={notas} onChangeText={(v) => (setNotas(v), tocar())} maxLength={1000} multiline editable={!finalizada} />

        {cuenta ? (
          <View style={estilos.tarjeta}>
            <Etiqueta>Desglose</Etiqueta>
            <DesgloseCuenta cuenta={cuenta} />
          </View>
        ) : null}
        {cuenta ? <ResumenCuenta cuenta={cuenta} etiquetaPagado="Pagos" tipoCambio={ficha.tipo_cambio} fuenteTipoCambio={tcFuente ?? undefined} /> : null}

        {/* Pagos */}
        <Titulo nivel={2}>Pagos</Titulo>
        {cargada && cargada.anticipo > 0 ? (
          <Aviso tono="alerta">{`Anticipo capturado antes del registro de pagos: ${dinero(cargada.anticipo, cargada.anticipo_moneda)}.`}</Aviso>
        ) : null}
        {cargada ? (
          <PagosExpediente
            reservacionId={cargada.reservacion_id}
            fichaId={cargada.id}
            pagos={pagos}
            aplicados={cuenta?.aplicados.slice(desfase)}
            onCambio={() => recargarPagos(cargada)}
            tipoCambio={ficha.tipo_cambio}
            conceptoSugerido="liquidacion"
            soloLectura={finalizada}
          />
        ) : (
          <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>Guarda la ficha para registrar pagos.</Text>
        )}

        {finalizada ? null : (
          <View style={{ gap: espacio.xs }}>
            <Etiqueta>Estado</Etiqueta>
            <View style={estilos.opciones}>
              {(['borrador', 'publicada'] as EstadoFicha[]).map((e) => (
                <Opcion key={e} activa={estado === e} onPress={() => (setEstado(e), tocar())}>
                  {NOMBRE_ESTADO_FICHA[e]}
                </Opcion>
              ))}
            </View>
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
              El cliente solo ve en su enlace la ficha publicada; los borradores no.
            </Text>
          </View>
        )}

        {error ? <Aviso>{error}</Aviso> : null}
        {guardadoSinCambios ? <Aviso tono="exito">Ficha guardada.</Aviso> : null}
        {finalizada ? null : (
          <Boton onPress={guardar} cargando={guardando} variante={guardadoSinCambios ? 'secundario' : 'primario'}>
            {cargada ? 'Guardar cambios' : 'Guardar ficha'}
          </Boton>
        )}

        {cargada ? (
          <View style={estilos.tarjeta}>
            <Etiqueta>PDF para el cliente</Etiqueta>
            {sucio ? <Aviso tono="alerta">Tienes cambios sin guardar. El PDF usa lo último que guardaste.</Aviso> : null}
            {Platform.OS !== 'web' ? (
              <Aviso tono="alerta">El PDF se genera desde la web app.</Aviso>
            ) : !pdf ? (
              <Boton variante="secundario" onPress={preparar} cargando={preparando}>
                Preparar PDF
              </Boton>
            ) : (
              <View style={{ gap: espacio.s }}>
                {puedeCompartir(pdf) ? <Boton onPress={() => compartir(pdf)}>Compartir PDF</Boton> : null}
                <Boton variante="secundario" onPress={() => descargar(pdf)}>
                  Descargar PDF
                </Boton>
              </View>
            )}
          </View>
        ) : null}
        {cargada && !finalizada ? (
          <View style={estilos.tarjeta}>
            <Etiqueta>Cerrar la cacería</Etiqueta>
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
              {`Finaliza la ficha${cargada.reservacion_id ? ' y la reservación' : ''}: ya no se podrá editar y el cliente verá la cuenta final. El servidor recalcula la cuenta con lo guardado.`}
            </Text>
            {cuenta && cuenta.favor > 0 ? (
              <Aviso tono="alerta">{`Quedará un saldo a favor de ${dinero(cuenta.favor, 'USD')} (los pagos superan la cuenta), vigente 12 meses para una nueva reservación.`}</Aviso>
            ) : null}
            {cuenta && (cuenta.saldo.USD > 0 || cuenta.saldo.MXN > 0) ? (
              <Campo
                etiqueta="Justificación para cerrar con saldo pendiente"
                value={excepcion}
                onChangeText={setExcepcion}
                maxLength={500}
                multiline
                ayuda="Ej. Paga el lunes por transferencia."
              />
            ) : null}
            {sucio ? <Aviso tono="alerta">Guarda los cambios antes de finalizar.</Aviso> : null}
            <Boton variante={confirmarCierre ? 'peligro' : 'secundario'} onPress={finalizar} cargando={cerrando} deshabilitado={sucio}>
              {confirmarCierre ? '¿Seguro? Ya no se podrá editar' : 'Finalizar ficha'}
            </Boton>
          </View>
        ) : null}
        {puedeBorrar ? (
          <Boton variante="peligro" onPress={borrar}>
            {confirmarBorrar ? '¿Seguro? Se borra la ficha' : 'Borrar ficha'}
          </Boton>
        ) : null}
        {cargada ? (
          <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
            {`Esta ficha usa las tarifas guardadas con ella (venado base ${usd(tarifas.venado_base)} hasta ${tarifas.venado_base_hasta} B&C).`}
          </Text>
        ) : null}
      </ScrollView>
    </View>
  );
}

const estilos = StyleSheet.create({
  raiz: { flex: 1, backgroundColor: t.fondo },
  contenido: { padding: espacio.l, gap: espacio.l, paddingBottom: espacio.xxxl },
  dos: { flexDirection: 'row', gap: espacio.s },
  opciones: { flexDirection: 'row', flexWrap: 'wrap', gap: espacio.s },
  fila: { flexDirection: 'row', alignItems: 'center', gap: espacio.m },
  importe: { color: t.titulo, textAlign: 'right' },
  tarjeta: { gap: espacio.m, padding: espacio.l, borderWidth: borde.fino, borderColor: t.borde, borderRadius: radio.m, backgroundColor: t.superficie },
});
