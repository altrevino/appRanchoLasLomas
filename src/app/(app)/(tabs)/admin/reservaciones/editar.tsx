/**
 * Crear o editar una reservación (solo administrador).
 * /admin/reservaciones/editar          → nueva
 * /admin/reservaciones/editar?id=<id>  → editar o reagendar
 *
 * Cambiar fechas de una reservación confirmada la marca como reagendada. Si
 * cambian fechas, especies, personas o noches, la base de datos deja sin
 * efecto la firma vigente (la anterior se conserva) y el cliente firma otra vez.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { fechaAIso } from '../../../../../components/bitacora/Trofeo';
import { Aviso, Boton, Campo, Encabezado, Etiqueta, Fila, Filete, Opcion, Titulo } from '../../../../../components/consulta';
import { Agregar, Cargos, limpiarCargos, numeroCaptura, type CargoCaptura } from '../../../../../components/cuenta/Cargos';
import { DesgloseCuenta, ResumenCuenta } from '../../../../../components/cuenta/Cuenta';
import { CeldaMedida } from '../../../../../components/mediciones/TablaMedidas';
import { cargarEspecies, cargarServicios, tarifasVigentes, type EspecieCatalogo, type ServicioCatalogo } from '../../../../../lib/cuenta/catalogo';
import { anticipoSugerido, dinero, especieDe, estancia, textoAnticipo, type Cuenta, type Moneda, type Tarifas } from '../../../../../lib/cuenta/motor';
import { aPagoCuenta, cargarPagos, type Pago } from '../../../../../lib/cuenta/pagos';
import { aCaptura, capturaVacia, deCaptura, type Captura } from '../../../../../lib/mediciones/calculo';
import {
  buscarCazadores,
  cargarFirmas,
  cargarReservacion,
  cargarReservaciones,
  cuentaDeReservacion,
  fechaCorta,
  guardarCazador,
  seEnciman,
  type Cazador,
  type EspecieReservada,
  type Reservacion,
  type ServicioReservado,
} from '../../../../../lib/reservaciones/datos';
import { useTipoCambioHoy } from '../../../../../lib/cuenta/tipoCambioHoy';
import { mensajeDeError, supabase } from '../../../../../lib/supabase';
import { borde, espacio, radio, temas, tipografia } from '../../../../../theme';

const t = temas.consulta;
const numero = numeroCaptura;

interface EspecieCaptura {
  especie: string;
  cantidad: string;
  objetivo: Captura;
  notas: string;
}
interface ServicioCaptura {
  servicio_id: string | null;
  nombre: string;
  precio: number;
  moneda: Moneda;
  cantidad: string;
}

export default function EditarReservacion() {
  const tcHoy = useTipoCambioHoy();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const nueva = !id;

  const [cargada, setCargada] = useState<Reservacion | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [vigentes, setVigentes] = useState<Tarifas | null>(null);
  const [catEspecies, setCatEspecies] = useState<EspecieCatalogo[]>([]);
  const [catServicios, setCatServicios] = useState<ServicioCatalogo[]>([]);
  const [otras, setOtras] = useState<Reservacion[]>([]);
  const [pagos, setPagos] = useState<Pago[]>([]);
  const [firmada, setFirmada] = useState(false);

  const [cazador, setCazador] = useState<Cazador | null>(null);
  const [llegada, setLlegada] = useState('');
  const [salida, setSalida] = useState('');
  const [ajustarNoches, setAjustarNoches] = useState(false);
  const [exento, setExento] = useState(false);
  const [noches, setNoches] = useState('');
  const [cazadores, setCazadores] = useState('1');
  const [acompanantes, setAcompanantes] = useState('0');
  const [ninos, setNinos] = useState('0');
  const [especies, setEspecies] = useState<EspecieCaptura[]>([]);
  const [servicios, setServicios] = useState<ServicioCaptura[]>([]);
  const [otros, setOtros] = useState<CargoCaptura[]>([]);
  const [descuentos, setDescuentos] = useState<CargoCaptura[]>([]);
  // null: se usa el anticipo sugerido (porcentaje de cada animal) y sigue los cambios
  const [anticipoCaptura, setAnticipo] = useState<string | null>(null);
  // Al abrir una reservación: si su anticipo es el sugerido, sigue siendo automático.
  const [anticipoCargado, setAnticipoCargado] = useState(false);
  const [notas, setNotas] = useState('');

  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    tarifasVigentes().then(setVigentes, (e) => setErrorCarga(mensajeDeError(e)));
    cargarEspecies().then((l) => setCatEspecies(l), () => setCatEspecies([]));
    cargarServicios().then((l) => setCatServicios(l.filter((s) => s.activo)), () => setCatServicios([]));
    cargarReservaciones().then(setOtras, () => setOtras([]));
  }, []);

  useEffect(() => {
    if (!id) return;
    let vivo = true;
    Promise.all([cargarReservacion(id), cargarPagos({ reservacionId: id }), cargarFirmas(id)])
      .then(([r, p, f]) => {
        if (!vivo) return;
        if (!r) return setErrorCarga('No se encontró la reservación.');
        setCargada(r);
        setPagos(p);
        setFirmada(f.some((x) => !x.invalidada_at));
        setCazador(r.cazador);
        setLlegada(fechaCorta(r.llegada));
        setSalida(fechaCorta(r.salida));
        setAjustarNoches(r.noches_facturables != null);
        setExento(!!r.exento_estancia);
        setNoches(r.noches_facturables != null ? String(r.noches_facturables) : '');
        setCazadores(String(r.cazadores));
        setAcompanantes(String(r.acompanantes));
        setNinos(String(r.ninos));
        setEspecies(r.especies.map((e) => ({ especie: e.especie, cantidad: String(e.cantidad), objetivo: aCaptura(e.objetivo), notas: e.notas ?? '' })));
        setServicios(r.servicios.map((s) => ({ ...s, cantidad: String(s.cantidad) })));
        setOtros(r.otros.map((o) => ({ concepto: o.concepto, monto: String(o.monto), moneda: o.moneda })));
        setDescuentos(r.descuentos.map((o) => ({ concepto: o.concepto, monto: String(o.monto), moneda: o.moneda })));
        setAnticipo(r.anticipo_moneda === 'USD' ? String(r.anticipo_acordado) : null);
        setAnticipoCargado(r.anticipo_moneda === 'USD');
        setNotas(r.notas_internas ?? '');
      })
      .catch((e) => vivo && setErrorCarga(mensajeDeError(e)));
    return () => {
      vivo = false;
    };
  }, [id]);

  const tarifas = cargada?.tarifas ?? vigentes;
  const finalizada = cargada?.estatus === 'finalizada';

  // Validación y datos limpios
  const errores: string[] = [];
  const isoLlegada = fechaAIso(llegada);
  const isoSalida = fechaAIso(salida);
  let calendario: { dias: number; noches: number } | null = null;
  if (isoLlegada && isoSalida) {
    try {
      calendario = estancia(isoLlegada, isoSalida);
    } catch {
      errores.push('La fecha de salida debe ser posterior a la de llegada.');
    }
  } else errores.push('Revisa las fechas de llegada y salida (dd/mm/aaaa).');
  const nNoches = ajustarNoches ? numero(noches) : null;
  if (nNoches != null && !(Number.isFinite(nNoches) && nNoches >= 0 && nNoches <= 60 && Math.round(nNoches * 10) === nNoches * 10))
    errores.push('Revisa las noches facturables (de 0 a 60, hasta un decimal).');
  const personas = [numero(cazadores), numero(acompanantes), numero(ninos)];
  if (!personas.every((n) => Number.isInteger(n) && n >= 0 && n <= 30)) errores.push('Revisa el número de personas (enteros de 0 a 30).');
  if (!(personas[0] >= 1)) errores.push('Debe haber al menos un cazador.');
  const especiesLimpias: EspecieReservada[] = especies.map((e) => {
    const venado = tarifas ? especieDe(e.especie, tarifas).tipo === 'venado_bc' : e.especie === 'venado';
    const n = venado ? 1 : numero(e.cantidad);
    if (!(Number.isInteger(n) && n >= 1)) errores.push('Revisa la cantidad de cada especie.');
    const o = deCaptura(e.objetivo);
    if (o === 'invalido') errores.push('Hay una puntuación objetivo mal escrita (octavos de 0 a 7).');
    return { especie: e.especie, cantidad: Number.isInteger(n) && n >= 1 ? n : 1, objetivo: venado && o !== 'invalido' ? o : null, notas: e.notas.trim() || null };
  });
  const serviciosLimpios: ServicioReservado[] = servicios.map((s) => {
    const n = numero(s.cantidad);
    if (!(Number.isFinite(n) && n >= 0)) errores.push(`Revisa la cantidad de «${s.nombre}».`);
    return { servicio_id: s.servicio_id, nombre: s.nombre, precio: s.precio, moneda: s.moneda, cantidad: Number.isFinite(n) && n >= 0 ? n : 0 };
  });
  const otrosLimpios = limpiarCargos(otros, 'otro cargo', errores);
  const descuentosLimpios = limpiarCargos(descuentos, 'descuento', errores);
  if (!cazador) errores.push('Elige o registra al cazador.');

  const datos = {
    llegada: isoLlegada ?? '',
    salida: isoSalida ?? '',
    cazadores: personas[0] || 0,
    acompanantes: personas[1] || 0,
    ninos: personas[2] || 0,
    noches_facturables: nNoches != null && Number.isFinite(nNoches) ? nNoches : null,
    exento_estancia: exento,
    especies: especiesLimpias,
    servicios: serviciosLimpios.filter((s) => s.cantidad > 0),
    otros: otrosLimpios.filter((o) => o.concepto || o.monto),
    descuentos: descuentosLimpios.filter((o) => o.concepto || o.monto),
  };
  let cuenta: Cuenta | null = null;
  try {
    cuenta = tarifas && calendario ? cuentaDeReservacion(datos, tarifas, pagos.map(aPagoCuenta)) : null;
  } catch (e) {
    errores.push((e as Error).message);
  }
  const sugerido = cuenta && tarifas ? anticipoSugerido(cuenta, tarifas) : null;
  let sugeridoCargado: number | null = null;
  if (anticipoCargado && cargada && tarifas) {
    try {
      sugeridoCargado = anticipoSugerido(cuentaDeReservacion(cargada, tarifas, []), tarifas).importe;
    } catch {
      sugeridoCargado = null;
    }
  }
  const anticipo = anticipoCargado && sugeridoCargado != null && cargada?.anticipo_acordado === sugeridoCargado ? null : anticipoCaptura;
  const nAnticipo = anticipo == null ? (sugerido?.importe ?? 0) : numero(anticipo);
  if (!(Number.isFinite(nAnticipo) && nAnticipo >= 0)) errores.push('Revisa el anticipo.');

  const encimadas =
    isoLlegada && isoSalida && isoSalida > isoLlegada
      ? otras.filter((o) => o.id !== id && o.estatus !== 'finalizada' && seEnciman(o, { llegada: isoLlegada, salida: isoSalida }))
      : [];

  const cambiaFirma =
    !!cargada &&
    firmada &&
    (cargada.llegada !== datos.llegada ||
      cargada.salida !== datos.salida ||
      cargada.cazadores !== datos.cazadores ||
      cargada.acompanantes !== datos.acompanantes ||
      cargada.ninos !== datos.ninos ||
      cargada.noches_facturables !== datos.noches_facturables ||
      !!cargada.exento_estancia !== datos.exento_estancia ||
      JSON.stringify(cargada.especies.map((e) => [e.especie, e.cantidad, e.objetivo])) !== JSON.stringify(datos.especies.map((e) => [e.especie, e.cantidad, e.objetivo])));
  const reagenda = !!cargada && (cargada.estatus === 'confirmada' || cargada.estatus === 'reagendada') && (cargada.llegada !== datos.llegada || cargada.salida !== datos.salida);

  async function guardar() {
    setError(null);
    if (errores.length) return setError(errores[0]);
    setGuardando(true);
    const fila = {
      cazador_id: cazador!.id,
      ...datos,
      anticipo_acordado: nAnticipo,
      anticipo_moneda: 'USD',
      notas_internas: notas.trim() || null,
      ...(reagenda ? { estatus: 'reagendada' } : {}),
    };
    const r = cargada
      ? await supabase.from('reservaciones').update(fila).eq('id', cargada.id).select('id').single()
      : await supabase.from('reservaciones').insert(fila).select('id').single();
    setGuardando(false);
    if (r.error) return setError(mensajeDeError(r.error));
    router.replace({ pathname: '/admin/reservaciones/[id]', params: { id: (r.data as { id: string }).id } });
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
  if (finalizada) {
    return (
      <View style={estilos.raiz}>
        <Encabezado />
        <View style={estilos.contenido}>
          <Aviso tono="alerta">La reservación está finalizada y ya no se modifica.</Aviso>
        </View>
      </View>
    );
  }

  // Especies a elegir: las activas del catálogo (más las que ya tenga la reservación).
  const opcionesEspecie = catEspecies.filter((e) => e.activa || especies.some((x) => x.especie === e.clave));

  return (
    <View style={estilos.raiz}>
      <Encabezado />
      <ScrollView contentContainerStyle={estilos.contenido} keyboardShouldPersistTaps="handled">
        <Titulo>{cargada ? `Editar ${cargada.folio}` : 'Nueva reservación'}</Titulo>

        <Titulo nivel={2}>Cazador</Titulo>
        <SelectorCazador cazador={cazador} onCambio={setCazador} />

        <Filete />
        <Titulo nivel={2}>Estancia</Titulo>
        <View style={estilos.dos}>
          <View style={{ flex: 1 }}>
            <Campo etiqueta="Llegada" value={llegada} onChangeText={setLlegada} placeholder="dd/mm/aaaa" maxLength={10} />
          </View>
          <View style={{ flex: 1 }}>
            <Campo etiqueta="Salida" value={salida} onChangeText={setSalida} placeholder="dd/mm/aaaa" maxLength={10} />
          </View>
        </View>
        {calendario ? (
          <Text style={[tipografia.cuerpo, { color: t.texto }]}>
            {`${calendario.dias} días, ${calendario.noches} ${calendario.noches === 1 ? 'noche' : 'noches'}. Se cobran ${datos.noches_facturables ?? calendario.noches} noches.`}
          </Text>
        ) : null}
        <View style={estilos.opciones}>
          <Opcion activa={!ajustarNoches} onPress={() => setAjustarNoches(false)}>
            Noches del calendario
          </Opcion>
          <Opcion activa={ajustarNoches} onPress={() => (setAjustarNoches(true), setNoches((n) => n || String(calendario?.noches ?? '')))}>
            Ajustar noches facturables
          </Opcion>
        </View>
        {ajustarNoches ? <Campo etiqueta="Noches facturables" value={noches} onChangeText={setNoches} keyboardType="decimal-pad" /> : null}
        <View style={estilos.opciones}>
          <Opcion activa={!exento} onPress={() => setExento(false)}>
            Cobrar estancia
          </Opcion>
          <Opcion activa={exento} onPress={() => setExento(true)}>
            Amigo: sin cuota diaria
          </Opcion>
        </View>
        {exento ? (
          <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
            La estancia aparece en $0 con la nota «Exento (amigo)». Trofeos y servicios se cobran normal.
          </Text>
        ) : null}
        {encimadas.length ? (
          <Aviso tono="alerta">{`Se encima con ${encimadas.map((o) => `${o.folio} (${o.cazador.nombre}, ${fechaCorta(o.llegada)} al ${fechaCorta(o.salida)})`).join('; ')}.`}</Aviso>
        ) : null}
        <View style={estilos.dos}>
          <View style={{ flex: 1 }}>
            <Campo etiqueta="Cazadores" value={cazadores} onChangeText={setCazadores} keyboardType="number-pad" />
          </View>
          <View style={{ flex: 1 }}>
            <Campo etiqueta="Acompañantes" value={acompanantes} onChangeText={setAcompanantes} keyboardType="number-pad" />
          </View>
          <View style={{ flex: 1 }}>
            <Campo etiqueta="Niños" value={ninos} onChangeText={setNinos} keyboardType="number-pad" />
          </View>
        </View>

        <Filete />
        <Titulo nivel={2}>Especies</Titulo>
        <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
          Un renglón por venado, con su puntuación objetivo (referencia para el estimado; se cobra la puntuación real de la ficha).
        </Text>
        {especies.map((e, i) => {
          const esp = especieDe(e.especie, tarifas);
          const venado = esp.tipo === 'venado_bc';
          const cambiar = (c: Partial<EspecieCaptura>) => setEspecies((l) => l.map((x, j) => (j === i ? { ...x, ...c } : x)));
          return (
            <View key={i} style={estilos.tarjeta}>
              <View style={estilos.opciones}>
                {opcionesEspecie.map((o) => (
                  <Opcion key={o.clave} activa={e.especie === o.clave} onPress={() => cambiar({ especie: o.clave })}>
                    {o.nombre}
                  </Opcion>
                ))}
              </View>
              {venado ? (
                <View style={estilos.fila}>
                  <Text style={[tipografia.cuerpo, { color: t.texto, flex: 1 }]}>Puntuación objetivo B&C</Text>
                  <View style={{ width: 150 }}>
                    <CeldaMedida digitos={3} etiqueta={`Objetivo especie ${i + 1}`} valor={e.objetivo} onChange={(c) => cambiar({ objetivo: c })} />
                  </View>
                </View>
              ) : (
                <Campo etiqueta={`Cantidad (${dinero(esp.precio, 'USD')} c/u)`} value={e.cantidad} onChangeText={(v) => cambiar({ cantidad: v })} keyboardType="number-pad" />
              )}
              <Campo etiqueta="Notas (opcional)" value={e.notas} onChangeText={(v) => cambiar({ notas: v })} maxLength={200} />
              <Text onPress={() => setEspecies((l) => l.filter((_, j) => j !== i))} accessibilityRole="button" style={[tipografia.secundario, { color: t.error, fontWeight: '600' }]}>
                Quitar especie
              </Text>
            </View>
          );
        })}
        <Agregar onPress={() => setEspecies((l) => [...l, { especie: 'venado', cantidad: '1', objetivo: capturaVacia(), notas: '' }])}>Agregar especie</Agregar>

        <Filete />
        <Titulo nivel={2}>Servicios adicionales</Titulo>
        {servicios.map((s, i) => (
          <View key={i} style={estilos.tarjeta}>
            <Text style={[tipografia.cuerpoFuerte, { color: t.texto }]}>{s.nombre}</Text>
            <Campo
              etiqueta={`Cantidad (${dinero(s.precio, s.moneda)} c/u)`}
              value={s.cantidad}
              onChangeText={(v) => setServicios((l) => l.map((x, j) => (j === i ? { ...x, cantidad: v } : x)))}
              keyboardType="number-pad"
            />
            <Text onPress={() => setServicios((l) => l.filter((_, j) => j !== i))} accessibilityRole="button" style={[tipografia.secundario, { color: t.error, fontWeight: '600' }]}>
              Quitar servicio
            </Text>
          </View>
        ))}
        <View style={estilos.opciones}>
          {catServicios
            .filter((c) => !servicios.some((s) => s.servicio_id === c.id))
            .map((c) => (
              <Agregar key={c.id} onPress={() => setServicios((l) => [...l, { servicio_id: c.id, nombre: c.nombre, precio: c.precio, moneda: c.moneda, cantidad: '1' }])}>
                {`${c.nombre} (${dinero(c.precio, c.moneda)})`}
              </Agregar>
            ))}
        </View>

        <Filete />
        <Titulo nivel={2}>Otros cargos</Titulo>
        <Cargos lista={otros} cambiar={setOtros} placeholder="Ej. Traslado" nombre="cargo" />
        <Titulo nivel={2}>Descuentos</Titulo>
        <Cargos lista={descuentos} cambiar={setDescuentos} placeholder="Ej. Cliente frecuente" nombre="descuento" />

        <Filete />
        <Campo
          etiqueta="Anticipo (USD)"
          value={anticipo ?? (sugerido ? String(sugerido.importe) : '')}
          onChangeText={(v) => (setAnticipo(v), setAnticipoCargado(false))}
          keyboardType="decimal-pad"
          ayuda={
            sugerido
              ? `${anticipo == null ? 'Sugerido' : `Sugerido: ${dinero(sugerido.importe, 'USD')}`} · ${textoAnticipo(sugerido)}. Puedes ajustarlo.`
              : 'Agrega especies para calcular el sugerido.'
          }
        />
        {anticipo != null && sugerido && numero(anticipo) !== sugerido.importe ? (
          <Agregar onPress={() => (setAnticipo(null), setAnticipoCargado(false))}>{`Usar el sugerido (${dinero(sugerido.importe, 'USD')})`}</Agregar>
        ) : null}
        <Campo etiqueta="Observaciones internas (no las ve el cliente)" value={notas} onChangeText={setNotas} maxLength={2000} multiline />

        {cuenta ? (
          <View style={estilos.tarjeta}>
            <Etiqueta>Costo estimado</Etiqueta>
            <DesgloseCuenta cuenta={cuenta} />
          </View>
        ) : null}
        {cuenta ? <ResumenCuenta cuenta={cuenta} titulo="Estimado" etiquetaPagado="Pagos" tipoCambio={tcHoy?.valor} fuenteTipoCambio={tcHoy?.fuente} /> : null}
        {!cargada?.tarifas ? (
          <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>Usa las tarifas vigentes; al confirmar, la reservación guarda su copia.</Text>
        ) : null}

        {reagenda ? <Aviso tono="alerta">Cambian las fechas: la reservación quedará como reagendada y se guarda el historial de fechas.</Aviso> : null}
        {cambiaFirma ? <Aviso tono="alerta">Al guardar, la firma actual queda sin efecto (se conserva en el historial) y el cliente deberá firmar de nuevo.</Aviso> : null}
        {error ? <Aviso>{error}</Aviso> : null}
        <Boton onPress={guardar} cargando={guardando}>
          {cargada ? 'Guardar cambios' : 'Crear reservación'}
        </Boton>
      </ScrollView>
    </View>
  );
}

function SelectorCazador({ cazador, onCambio }: { cazador: Cazador | null; onCambio: (c: Cazador | null) => void }) {
  const [q, setQ] = useState('');
  const [resultados, setResultados] = useState<Cazador[]>([]);
  const [nuevo, setNuevo] = useState(false);
  const [nombre, setNombre] = useState('');
  const [telefono, setTelefono] = useState('');
  const [ciudad, setCiudad] = useState('');
  const [notas, setNotas] = useState('');
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (cazador) return;
    let vivo = true;
    const h = setTimeout(() => {
      buscarCazadores(q).then(
        (l) => vivo && setResultados(l),
        () => vivo && setResultados([]),
      );
    }, 250);
    return () => {
      vivo = false;
      clearTimeout(h);
    };
  }, [q, cazador]);

  async function guardar() {
    setError(null);
    if (!nombre.trim()) return setError('Escribe el nombre.');
    if (telefono.replace(/\D/g, '').length < 7) return setError('Escribe el teléfono (al menos 7 dígitos).');
    setGuardando(true);
    try {
      const r = await guardarCazador({ nombre, telefono, ciudad, notas });
      setAviso(r.existente ? `Ya existía un cazador con ese teléfono: se eligió a ${r.cazador.nombre}.` : null);
      setNuevo(false);
      onCambio(r.cazador);
    } catch (e) {
      setError(mensajeDeError(e));
    } finally {
      setGuardando(false);
    }
  }

  if (cazador) {
    return (
      <View style={{ gap: espacio.s }}>
        <View style={estilos.lista}>
          <Fila
            titulo={cazador.nombre}
            detalle={[cazador.telefono, cazador.ciudad].filter(Boolean).join(' · ')}
            derecha={
              <Text onPress={() => onCambio(null)} accessibilityRole="button" style={[tipografia.secundario, { color: t.primario, fontWeight: '600' }]}>
                Cambiar
              </Text>
            }
          />
        </View>
        {aviso ? <Aviso tono="alerta">{aviso}</Aviso> : null}
      </View>
    );
  }
  if (nuevo) {
    return (
      <View style={estilos.tarjeta}>
        <Etiqueta>Nuevo cazador</Etiqueta>
        <Campo etiqueta="Nombre completo" value={nombre} onChangeText={setNombre} maxLength={80} />
        <Campo etiqueta="Teléfono" value={telefono} onChangeText={setTelefono} keyboardType="phone-pad" maxLength={25} />
        <Campo etiqueta="Ciudad (opcional)" value={ciudad} onChangeText={setCiudad} maxLength={80} />
        <Campo etiqueta="Observaciones internas (opcional)" value={notas} onChangeText={setNotas} maxLength={1000} multiline />
        {error ? <Aviso>{error}</Aviso> : null}
        <Boton onPress={guardar} cargando={guardando}>
          Guardar cazador
        </Boton>
        <Boton variante="secundario" onPress={() => setNuevo(false)}>
          Cancelar
        </Boton>
      </View>
    );
  }
  return (
    <View style={{ gap: espacio.s }}>
      <Campo etiqueta="Buscar cazador" value={q} onChangeText={setQ} placeholder="Nombre o teléfono" />
      {resultados.length ? (
        <View style={estilos.lista}>
          {resultados.map((c) => (
            <Fila key={c.id} titulo={c.nombre} detalle={[c.telefono, c.ciudad].filter(Boolean).join(' · ')} onPress={() => onCambio(c)} />
          ))}
        </View>
      ) : q.trim() ? (
        <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>No hay cazadores con esa búsqueda.</Text>
      ) : null}
      <Agregar onPress={() => (setNuevo(true), /[a-záéíóúñ]/i.test(q) ? setNombre(q.trim()) : setTelefono(q.trim()))}>Nuevo cazador</Agregar>
    </View>
  );
}

const estilos = StyleSheet.create({
  raiz: { flex: 1, backgroundColor: t.fondo },
  contenido: { padding: espacio.l, gap: espacio.l, paddingBottom: espacio.xxxl },
  dos: { flexDirection: 'row', gap: espacio.s },
  opciones: { flexDirection: 'row', flexWrap: 'wrap', gap: espacio.s },
  fila: { flexDirection: 'row', alignItems: 'center', gap: espacio.m },
  lista: { borderWidth: borde.fino, borderColor: t.borde, borderRadius: radio.m, overflow: 'hidden' },
  tarjeta: { gap: espacio.m, padding: espacio.l, borderWidth: borde.fino, borderColor: t.borde, borderRadius: radio.m, backgroundColor: t.superficie },
});
