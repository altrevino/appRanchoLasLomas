/**
 * Ficha de salida (solo administrador). /admin/salidas/nueva crea una;
 * /admin/salidas/<id> la edita. Cuotas, animales, otros cargos, anticipo y
 * saldo en dólares y pesos; PDF bilingüe para el cliente.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { fechaAIso } from '../../../../../components/bitacora/Trofeo';
import { Aviso, Boton, Campo, Encabezado, Etiqueta, Filete, Opcion, Titulo } from '../../../../../components/consulta';
import { CeldaMedida } from '../../../../../components/mediciones/TablaMedidas';
import { aCaptura, capturaVacia, deCaptura, formato, type Captura } from '../../../../../lib/mediciones/calculo';
import { compartir, descargar, puedeCompartir, type PdfListo } from '../../../../../lib/mediciones/compartir';
import { folioMedicion } from '../../../../../lib/mediciones/tipos';
import {
  calcularCuenta,
  dinero,
  ESPECIES,
  folioSalida,
  nombreEspecie,
  precioVenado,
  TARIFAS_INICIALES,
  type Animal,
  type Especie,
  type Moneda,
  type Tarifas,
} from '../../../../../lib/salida/calculo';
import { prepararPdfSalida } from '../../../../../lib/salida/compartir';
import { fechaCortaIso, nombreArchivoSalida, normalizarFicha, textoFuente, traerTipoCambio, type FichaSalida } from '../../../../../lib/salida/tipos';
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
  especie: Especie;
  medicion_id: string | null;
  puntuacion: Captura;
}
interface CargoCaptura {
  concepto: string;
  monto: string;
  moneda: Moneda;
}

const dos = (n: number) => String(n).padStart(2, '0');
const hoyIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
};
/** "1,234.50" → 1234.5; vacío → 0; inválido → NaN */
const numero = (s: string) => {
  const limpio = s.replace(/[,$\s]/g, '');
  return limpio ? Number(limpio) : 0;
};
const textoNumero = (n: number) => (n ? String(n) : '');

export default function EditarSalida() {
  const { id: idRuta } = useLocalSearchParams<{ id: string }>();
  const nueva = idRuta === 'nueva';

  const [cargada, setCargada] = useState<FichaSalida | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [tarifas, setTarifas] = useState<Tarifas | null>(null);
  const [mediciones, setMediciones] = useState<MedicionCorta[]>([]);

  const [cazador, setCazador] = useState('');
  const [fecha, setFecha] = useState(fechaCortaIso(hoyIso()));
  const [tc, setTc] = useState('');
  const [tcFuente, setTcFuente] = useState<string | null>(null);
  const [trayendoTc, setTrayendoTc] = useState(false);
  const [errorTc, setErrorTc] = useState<string | null>(null);
  const [diasCazador, setDiasCazador] = useState('2');
  const [invitados, setInvitados] = useState('0');
  const [diasInvitado, setDiasInvitado] = useState('2');
  const [animales, setAnimales] = useState<AnimalCaptura[]>([]);
  const [otros, setOtros] = useState<CargoCaptura[]>([]);
  const [anticipo, setAnticipo] = useState('');
  const [anticipoMoneda, setAnticipoMoneda] = useState<Moneda>('MXN');
  const [notas, setNotas] = useState('');

  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guardadoOk, setGuardadoOk] = useState(false);
  const [sucio, setSucio] = useState(false);
  const [pdf, setPdf] = useState<PdfListo | null>(null);
  const [preparando, setPreparando] = useState(false);
  const [confirmarBorrar, setConfirmarBorrar] = useState(false);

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

  // Mediciones recientes para elegir el venado
  useEffect(() => {
    supabase
      .from('mediciones')
      .select('id, folio, cazador, bruta, cazado_at')
      .order('cazado_at', { ascending: false })
      .limit(40)
      .then(({ data }) => setMediciones((data as MedicionCorta[]) ?? []));
  }, []);

  useEffect(() => {
    let vivo = true;
    if (nueva) {
      supabase
        .from('tarifas')
        .select('valores')
        .eq('id', 1)
        .maybeSingle()
        .then(({ data }) => vivo && setTarifas({ ...TARIFAS_INICIALES, ...((data?.valores as Partial<Tarifas>) ?? {}) }));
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
      .select('*')
      .eq('id', idRuta)
      .maybeSingle()
      .then(({ data, error: e }) => {
        if (!vivo) return;
        if (e || !data) return setErrorCarga(e ? mensajeDeError(e) : 'No se encontró la ficha.');
        const f = normalizarFicha(data as FichaSalida);
        setCargada(f);
        setTarifas({ ...TARIFAS_INICIALES, ...f.tarifas });
        setCazador(f.cazador);
        setFecha(fechaCortaIso(f.fecha));
        setTc(f.tipo_cambio.toFixed(4));
        setTcFuente(f.tc_fuente);
        setDiasCazador(String(f.dias_cazador));
        setInvitados(String(f.invitados));
        setDiasInvitado(String(f.dias_invitado));
        setAnimales(f.animales.map((a) => ({ especie: a.especie, medicion_id: a.medicion_id, puntuacion: aCaptura(a.puntuacion) })));
        setOtros(f.otros.map((o) => ({ concepto: o.concepto, monto: String(o.monto), moneda: o.moneda })));
        setAnticipo(textoNumero(f.anticipo));
        setAnticipoMoneda(f.anticipo_moneda);
        setNotas(f.notas ?? '');
      });
    return () => {
      vivo = false;
    };
  }, [idRuta, nueva]);

  // Datos limpios y errores de captura
  const errores: string[] = [];
  const tcNum = numero(tc);
  if (!(tcNum > 0)) errores.push('Falta el tipo de cambio.');
  const nDias = numero(diasCazador);
  const nInv = numero(invitados);
  const nDiasInv = numero(diasInvitado);
  if (![nDias, nInv, nDiasInv].every((n) => Number.isFinite(n) && n >= 0)) errores.push('Revisa días e invitados.');
  if (!Number.isInteger(nInv)) errores.push('El número de invitados va sin decimales.');
  const animalesLimpios: Animal[] = animales.map((a) => {
    const p = deCaptura(a.puntuacion);
    if (p === 'invalido') errores.push('Hay una puntuación mal escrita (octavos de 0 a 7).');
    return { especie: a.especie, medicion_id: a.especie === 'venado' ? a.medicion_id : null, puntuacion: a.especie === 'venado' && p !== 'invalido' ? p : null };
  });
  // Alineado 1 a 1 con `otros` (los vacíos valen 0); al guardar se quitan los vacíos.
  const otrosLimpios = otros.map((o) => {
      const m = numero(o.monto);
      if (!Number.isFinite(m) || m < 0) errores.push(`Revisa el monto de «${o.concepto || 'otro cargo'}».`);
      return { concepto: o.concepto.trim(), monto: Number.isFinite(m) ? m : 0, moneda: o.moneda };
    });
  const nAnticipo = numero(anticipo);
  if (!Number.isFinite(nAnticipo) || nAnticipo < 0) errores.push('Revisa el anticipo.');

  const ficha = {
    dias_cazador: Number.isFinite(nDias) ? nDias : 0,
    invitados: Number.isFinite(nInv) ? nInv : 0,
    dias_invitado: Number.isFinite(nDiasInv) ? nDiasInv : 0,
    animales: animalesLimpios,
    otros: otrosLimpios,
    anticipo: Number.isFinite(nAnticipo) ? nAnticipo : 0,
    anticipo_moneda: anticipoMoneda,
    tipo_cambio: tcNum > 0 ? tcNum : 0,
  };
  const cuenta = tarifas ? calcularCuenta(ficha, tarifas) : null;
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
  function cambiarCargo(i: number, c: Partial<CargoCaptura>) {
    setOtros((lista) => lista.map((x, j) => (j === i ? { ...x, ...c } : x)));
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
      tc_fuente: tcFuente,
      ...ficha,
      otros: ficha.otros.filter((o) => o.concepto || o.monto),
      notas: notas.trim() || null,
      tarifas,
      total_usd: cuenta.totalUsd,
      saldo_usd: cuenta.saldoUsd,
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
    if (!cargada) return;
    setError(null);
    setPreparando(true);
    try {
      const listo = await prepararPdfSalida(
        {
          ...cargada,
          tarifas: { ...TARIFAS_INICIALES, ...cargada.tarifas },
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

  async function borrar() {
    if (!cargada) return;
    if (!confirmarBorrar) return setConfirmarBorrar(true);
    const { error: e } = await supabase.from('fichas_salida').delete().eq('id', cargada.id);
    if (e) return setError(mensajeDeError(e));
    router.replace('/admin/salidas');
  }

  if (errorCarga || (!nueva && !cargada)) {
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

  return (
    <View style={estilos.raiz}>
      <Encabezado />
      <ScrollView contentContainerStyle={estilos.contenido} keyboardShouldPersistTaps="handled">
        <Titulo>{cargada ? `Ficha ${folioSalida(cargada.folio)}` : 'Nueva ficha de salida'}</Titulo>

        <Campo etiqueta="Cazador" value={cazador} onChangeText={(v) => (setCazador(v), tocar())} maxLength={80} />
        <Campo etiqueta="Fecha" value={fecha} onChangeText={(v) => (setFecha(v), tocar())} placeholder="dd/mm/aaaa" maxLength={10} />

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
            ayuda={tcFuente ? `Fuente: ${tcFuente}` : undefined}
          />
          <Boton variante="secundario" onPress={() => pedirTc(fecha)} cargando={trayendoTc}>
            Traer FIX de la fecha
          </Boton>
          {errorTc ? <Aviso tono="alerta">{errorTc}</Aviso> : null}
        </View>

        <Filete />

        {/* Cuotas */}
        <Titulo nivel={2}>Cuotas diarias</Titulo>
        <View style={estilos.dos}>
          <View style={{ flex: 1 }}>
            <Campo etiqueta="Días del cazador" value={diasCazador} onChangeText={(v) => (setDiasCazador(v), tocar())} keyboardType="decimal-pad" />
          </View>
          <View style={{ flex: 1, justifyContent: 'flex-end' }}>
            <Text style={[tipografia.cuerpoFuerte, estilos.importe]}>{cuenta ? usd(cuenta.cuotaCazador) : ''}</Text>
          </View>
        </View>
        <View style={estilos.dos}>
          <View style={{ flex: 1 }}>
            <Campo
              etiqueta="Invitados"
              value={invitados}
              onChangeText={(v) => {
                setInvitados(v);
                if (numero(v) > 0 && numero(invitados) === 0) setDiasInvitado(diasCazador);
                tocar();
              }}
              keyboardType="number-pad"
            />
          </View>
          <View style={{ flex: 1 }}>
            <Campo etiqueta="Días por invitado" value={diasInvitado} onChangeText={(v) => (setDiasInvitado(v), tocar())} keyboardType="decimal-pad" />
          </View>
        </View>
        {cuenta && ficha.invitados > 0 ? <Text style={[tipografia.cuerpoFuerte, estilos.importe]}>{usd(cuenta.cuotaInvitados)}</Text> : null}
        {tarifas ? (
          <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
            {`${usd(tarifas.cuota_cazador)} por día por cazador · ${usd(tarifas.cuota_invitado)} por día por invitado`}
          </Text>
        ) : null}

        <Filete />

        {/* Animales */}
        <Titulo nivel={2}>Animales cazados</Titulo>
        {animales.map((a, i) => {
          const p = deCaptura(a.puntuacion);
          const v = tarifas && a.especie === 'venado' ? precioVenado(p === 'invalido' ? null : p, tarifas) : null;
          const med = a.medicion_id ? medPorId.get(a.medicion_id) : null;
          return (
            <View key={i} style={estilos.tarjeta}>
              <View style={estilos.opciones}>
                {ESPECIES.map((e) => (
                  <Opcion key={e.valor} activa={a.especie === e.valor} onPress={() => cambiarAnimal(i, { especie: e.valor })}>
                    {e.nombre}
                  </Opcion>
                ))}
              </View>
              {a.especie === 'venado' ? (
                <View style={{ gap: espacio.s }}>
                  <Etiqueta>Medición</Etiqueta>
                  {med ? (
                    <View style={estilos.fila}>
                      <Text style={[tipografia.cuerpoFuerte, { color: t.texto, flex: 1 }]}>
                        {`${folioMedicion(med.folio)} · ${med.cazador ?? 'sin cazador'} · ${formato(med.bruta ?? 0)}`}
                      </Text>
                      <Text
                        onPress={() => cambiarAnimal(i, { medicion_id: null })}
                        accessibilityRole="button"
                        style={[tipografia.secundario, { color: t.primario, fontWeight: '600' }]}
                      >
                        Quitar
                      </Text>
                    </View>
                  ) : (
                    <View style={estilos.opciones}>
                      {sugeridas.map((m) => (
                        <Opcion key={m.id} activa={false} onPress={() => cambiarAnimal(i, { medicion_id: m.id, puntuacion: aCaptura(m.bruta) })}>
                          {`${folioMedicion(m.folio)} · ${m.cazador ?? '—'} · ${formato(m.bruta ?? 0)}`}
                        </Opcion>
                      ))}
                    </View>
                  )}
                  <View style={estilos.fila}>
                    <Text style={[tipografia.cuerpo, { color: t.texto, flex: 1 }]}>Puntuación bruta B&C</Text>
                    <View style={{ width: 150 }}>
                      <CeldaMedida digitos={3} etiqueta={`Puntuación animal ${i + 1}`} valor={a.puntuacion} onChange={(c) => cambiarAnimal(i, { puntuacion: c, medicion_id: null })} />
                    </View>
                  </View>
                  {v && tarifas ? (
                    <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
                      {v.pulgadas == null
                        ? `Sin puntuación: precio base ${usd(tarifas.venado_base)}`
                        : `Redondeo a ${v.pulgadas}": base ${usd(tarifas.venado_base)}${v.extra ? ` + ${v.extra}" × ${usd(tarifas.venado_pulgada)}` : ''}`}
                    </Text>
                  ) : null}
                </View>
              ) : null}
              <View style={estilos.fila}>
                <Text onPress={() => (setAnimales((l) => l.filter((_, j) => j !== i)), tocar())} accessibilityRole="button" style={[tipografia.secundario, { color: t.error, fontWeight: '600', flex: 1 }]}>
                  Quitar animal
                </Text>
                <Text style={[tipografia.cuerpoFuerte, estilos.importe]}>{cuenta ? usd(cuenta.animales[i]) : ''}</Text>
              </View>
            </View>
          );
        })}
        <Agregar onPress={() => (setAnimales((l) => [...l, { especie: 'venado', medicion_id: null, puntuacion: capturaVacia() }]), tocar())}>Agregar animal</Agregar>

        <Filete />

        {/* Otros cargos */}
        <Titulo nivel={2}>Otros cargos</Titulo>
        {otros.map((o, i) => (
          <View key={i} style={estilos.tarjeta}>
            <Campo etiqueta="Concepto" value={o.concepto} onChangeText={(v) => cambiarCargo(i, { concepto: v })} placeholder="Ej. Preparación para taxidermia" maxLength={80} />
            <View style={estilos.dos}>
              <View style={{ flex: 1 }}>
                <Campo etiqueta="Monto" value={o.monto} onChangeText={(v) => cambiarCargo(i, { monto: v })} keyboardType="decimal-pad" />
              </View>
              <View style={[estilos.opciones, { alignItems: 'flex-end' }]}>
                {(['MXN', 'USD'] as Moneda[]).map((m) => (
                  <Opcion key={m} activa={o.moneda === m} onPress={() => cambiarCargo(i, { moneda: m })}>
                    {m}
                  </Opcion>
                ))}
              </View>
            </View>
            <View style={estilos.fila}>
              <Text onPress={() => (setOtros((l) => l.filter((_, j) => j !== i)), tocar())} accessibilityRole="button" style={[tipografia.secundario, { color: t.error, fontWeight: '600', flex: 1 }]}>
                Quitar cargo
              </Text>
              <Text style={[tipografia.cuerpoFuerte, estilos.importe]}>{cuenta ? usd(cuenta.otros[i] ?? 0) : ''}</Text>
            </View>
          </View>
        ))}
        <Agregar onPress={() => (setOtros((l) => [...l, { concepto: '', monto: '', moneda: 'MXN' }]), tocar())}>Agregar cargo</Agregar>

        <Filete />

        {/* Anticipo */}
        <Titulo nivel={2}>Anticipos</Titulo>
        <View style={estilos.dos}>
          <View style={{ flex: 1 }}>
            <Campo etiqueta="Total de anticipos" value={anticipo} onChangeText={(v) => (setAnticipo(v), tocar())} keyboardType="decimal-pad" placeholder="0" />
          </View>
          <View style={[estilos.opciones, { alignItems: 'flex-end' }]}>
            {(['MXN', 'USD'] as Moneda[]).map((m) => (
              <Opcion key={m} activa={anticipoMoneda === m} onPress={() => (setAnticipoMoneda(m), tocar())}>
                {m}
              </Opcion>
            ))}
          </View>
        </View>

        <Campo etiqueta="Notas (opcional)" value={notas} onChangeText={(v) => (setNotas(v), tocar())} maxLength={1000} multiline />

        {/* Resumen */}
        {cuenta ? (
          <View style={estilos.resumen} accessibilityLabel="Resumen">
            <View style={estilos.filaResumen}>
              <Etiqueta>Resumen</Etiqueta>
              <View style={{ flex: 1 }} />
              <Text style={[tipografia.etiqueta, estilos.col, { color: t.acentoTexto }]}>USD</Text>
              <Text style={[tipografia.etiqueta, estilos.col, { color: t.acentoTexto }]}>MXN</Text>
            </View>
            <FilaResumen k="Total" usd={cuenta.totalUsd} mxn={cuenta.totalMxn} />
            <FilaResumen k="Anticipos" usd={-cuenta.anticipoUsd} mxn={-cuenta.anticipoMxn} />
            <Filete />
            <FilaResumen k="Saldo pendiente" usd={cuenta.saldoUsd} mxn={cuenta.saldoMxn} fuerte />
          </View>
        ) : null}

        {error ? <Aviso>{error}</Aviso> : null}
        {guardadoSinCambios ? <Aviso tono="exito">Ficha guardada.</Aviso> : null}
        <Boton onPress={guardar} cargando={guardando} variante={guardadoSinCambios ? 'secundario' : 'primario'}>
          {cargada ? 'Guardar cambios' : 'Guardar ficha'}
        </Boton>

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
        {cargada ? (
          <Boton variante="peligro" onPress={borrar}>
            {confirmarBorrar ? '¿Seguro? Se borra la ficha' : 'Borrar ficha'}
          </Boton>
        ) : null}
        {cargada ? (
          <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
            {`Esta ficha usa las tarifas con que se creó (venado base ${usd(cargada.tarifas.venado_base)}, ${nombreEspecie('oryx_cimitarra').nombre} ${usd(cargada.tarifas.oryx_cimitarra)}…).`}
          </Text>
        ) : null}
      </ScrollView>
    </View>
  );
}

function FilaResumen({ k, usd, mxn, fuerte = false }: { k: string; usd: number; mxn: number; fuerte?: boolean }) {
  const { width } = useWindowDimensions();
  const estilo = fuerte ? tipografia.cuerpoFuerte : tipografia.secundario;
  const color = fuerte ? t.titulo : t.texto;
  const sin = (s: string) => s.replace(/ (USD|MXN)$/, '');
  // En teléfonos angostos el saldo no cabe junto a su etiqueta: va en su propia línea.
  const apilar = fuerte && width < 400;
  const etiqueta = <Text style={[estilo, { color: fuerte ? t.titulo : t.textoSecundario, flex: 1 }]}>{k}</Text>;
  return (
    <View style={{ gap: espacio.xs }}>
      {apilar ? etiqueta : null}
      <View style={estilos.filaResumen}>
        {apilar ? <View style={{ flex: 1 }} /> : etiqueta}
        <Text numberOfLines={1} style={[estilo, estilos.col, { color }]}>{sin(dinero(usd, 'USD'))}</Text>
        <Text numberOfLines={1} style={[estilo, estilos.col, { color }]}>{sin(dinero(mxn, 'MXN'))}</Text>
      </View>
    </View>
  );
}

function Agregar({ children, onPress }: { children: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={{ alignSelf: 'flex-start', paddingVertical: espacio.s }} hitSlop={6}>
      <Text style={[tipografia.cuerpo, { color: t.primario, fontWeight: '600' }]}>{`+ ${children}`}</Text>
    </Pressable>
  );
}

const estilos = StyleSheet.create({
  raiz: { flex: 1, backgroundColor: t.fondo },
  contenido: { padding: espacio.l, gap: espacio.l, paddingBottom: espacio.xxxl },
  dos: { flexDirection: 'row', gap: espacio.s },
  opciones: { flexDirection: 'row', flexWrap: 'wrap', gap: espacio.s },
  fila: { flexDirection: 'row', alignItems: 'center', gap: espacio.m },
  importe: { color: t.titulo, textAlign: 'right', paddingBottom: espacio.m },
  tarjeta: { gap: espacio.m, padding: espacio.l, borderWidth: borde.fino, borderColor: t.borde, borderRadius: radio.m, backgroundColor: t.superficie },
  resumen: { gap: espacio.s, padding: espacio.l, borderWidth: borde.fino, borderColor: t.acento, borderRadius: radio.m, backgroundColor: t.superficie },
  filaResumen: { flexDirection: 'row', alignItems: 'baseline', gap: espacio.s },
  col: { width: 104, flexShrink: 0, textAlign: 'right' },
});
