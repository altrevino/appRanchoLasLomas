/**
 * Reservaciones (solo administrador): indicadores, filtros, lista y
 * calendario mensual con aviso de estancias encimadas.
 */
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Aviso, Boton, Campo, Encabezado, Etiqueta, Fila, Opcion, Titulo } from '../../../../../components/consulta';
import { tarifasVigentes } from '../../../../../lib/cuenta/catalogo';
import { dinero, NOMBRE_ESTATUS_FINANCIERO, type EstatusFinanciero, type Tarifas } from '../../../../../lib/cuenta/motor';
import type { Pago } from '../../../../../lib/cuenta/pagos';
import {
  cargarReservaciones,
  fechaCorta as corta,
  NOMBRE_ESTATUS,
  pagosPorReservacion,
  reservacionesFirmadas,
  seEnciman,
  type EstatusReservacion,
  type Reservacion,
} from '../../../../../lib/reservaciones/datos';
import { resumenDe, type ResumenReservacion } from '../../../../../lib/reservaciones/resumen';
import { mensajeDeError } from '../../../../../lib/supabase';
import { borde, espacio, radio, temas, tipografia } from '../../../../../theme';

const t = temas.consulta;
type Vista = 'lista' | 'calendario';
type FiltroEstatus = EstatusReservacion | 'todas';
type FiltroFirma = 'todas' | 'pendiente' | 'firmado';
type FiltroPeriodo = 'proximas' | 'pasadas' | 'todas';
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

const dos = (n: number) => String(n).padStart(2, '0');
const hoyIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
};
const masDias = (iso: string, n: number) => {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const activa = (r: Reservacion) => r.estatus !== 'finalizada';

interface Item {
  r: Reservacion;
  s: ResumenReservacion;
}

export default function Reservaciones() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vista, setVista] = useState<Vista>('lista');
  const [q, setQ] = useState('');
  const [estatus, setEstatus] = useState<FiltroEstatus>('todas');
  const [firma, setFirma] = useState<FiltroFirma>('todas');
  const [financiero, setFinanciero] = useState<EstatusFinanciero | 'todos'>('todos');
  const [periodo, setPeriodo] = useState<FiltroPeriodo>('proximas');
  const [mes, setMes] = useState(() => hoyIso().slice(0, 7));
  const [dia, setDia] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      let vivo = true;
      Promise.all([cargarReservaciones(), pagosPorReservacion(), reservacionesFirmadas(), tarifasVigentes().catch(() => null as Tarifas | null)])
        .then(([rs, pagos, firmadas, vigentes]) => {
          if (!vivo) return;
          setItems(rs.map((r) => ({ r, s: resumenDe(r, pagos.get(r.id) ?? ([] as Pago[]), vigentes, firmadas.has(r.id)) })));
        })
        .catch((e) => vivo && setError(mensajeDeError(e)));
      return () => {
        vivo = false;
      };
    }, []),
  );

  const hoy = hoyIso();
  const indicadores = useMemo(() => {
    const l = items ?? [];
    const en30 = masDias(hoy, 30);
    return {
      porEnviar: l.filter((x) => x.r.estatus === 'generada').length,
      pendientes: l.filter((x) => x.r.estatus === 'enviada').length,
      proximas: l.filter((x) => activa(x.r) && x.r.salida >= hoy && x.r.llegada <= en30).length,
      sinFirma: l.filter((x) => (x.r.estatus === 'confirmada' || x.r.estatus === 'reagendada') && !x.s.firmada).length,
      conSaldo: l.filter((x) => activa(x.r) && x.r.estatus !== 'generada' && x.r.estatus !== 'enviada' && x.s.cuenta && (x.s.cuenta.saldo.USD > 0 || x.s.cuenta.saldo.MXN > 0)).length,
    };
  }, [items, hoy]);

  const filtrados = useMemo(() => {
    const texto = q.trim().toLowerCase();
    const digitos = texto.replace(/\D/g, '');
    return (items ?? [])
      .filter((x) => estatus === 'todas' || x.r.estatus === estatus)
      .filter((x) => firma === 'todas' || (firma === 'firmado') === x.s.firmada)
      .filter((x) => financiero === 'todos' || x.s.financiero === financiero)
      .filter((x) => (periodo === 'todas' ? true : periodo === 'proximas' ? x.r.salida >= hoy : x.r.salida < hoy))
      .filter(
        (x) =>
          !texto ||
          x.r.folio.toLowerCase().includes(texto) ||
          x.r.cazador.nombre.toLowerCase().includes(texto) ||
          (digitos.length >= 3 && x.r.cazador.telefono.replace(/\D/g, '').includes(digitos)),
      )
      .sort((a, b) => (periodo === 'proximas' ? a.r.llegada.localeCompare(b.r.llegada) : b.r.llegada.localeCompare(a.r.llegada)));
  }, [items, q, estatus, firma, financiero, periodo, hoy]);

  return (
    <View style={estilos.raiz}>
      <Encabezado />
      <ScrollView contentContainerStyle={estilos.contenido} keyboardShouldPersistTaps="handled">
        <Titulo>Reservaciones</Titulo>
        <Boton onPress={() => router.push('/admin/reservaciones/editar')}>Nueva reservación</Boton>
        {error ? <Aviso>{error}</Aviso> : null}

        <View style={estilos.indicadores}>
          <Indicador valor={indicadores.proximas} texto="Próximos 30 días" />
          <Indicador valor={indicadores.porEnviar} texto="Por enviar" onPress={() => (setEstatus('generada'), setPeriodo('todas'), setVista('lista'))} />
          <Indicador valor={indicadores.pendientes} texto="Pendientes de anticipo" onPress={() => (setEstatus('enviada'), setPeriodo('todas'), setVista('lista'))} />
          <Indicador valor={indicadores.sinFirma} texto="Sin firma" onPress={() => (setFirma('pendiente'), setEstatus('todas'), setVista('lista'))} />
          <Indicador valor={indicadores.conSaldo} texto="Con saldo" />
        </View>

        <View style={estilos.opciones}>
          <Opcion activa={vista === 'lista'} onPress={() => setVista('lista')}>
            Lista
          </Opcion>
          <Opcion activa={vista === 'calendario'} onPress={() => setVista('calendario')}>
            Calendario
          </Opcion>
        </View>

        {vista === 'lista' ? (
          <>
            <Campo etiqueta="Buscar" value={q} onChangeText={setQ} placeholder="Folio, nombre o teléfono" />
            <Filtro etiqueta="Periodo">
              {(
                [
                  ['proximas', 'Próximas y en curso'],
                  ['pasadas', 'Pasadas'],
                  ['todas', 'Todas'],
                ] as [FiltroPeriodo, string][]
              ).map(([v, n]) => (
                <Opcion key={v} activa={periodo === v} onPress={() => setPeriodo(v)}>
                  {n}
                </Opcion>
              ))}
            </Filtro>
            <Filtro etiqueta="Estatus">
              <Opcion activa={estatus === 'todas'} onPress={() => setEstatus('todas')}>
                Todos
              </Opcion>
              {(Object.keys(NOMBRE_ESTATUS) as EstatusReservacion[]).map((e) => (
                <Opcion key={e} activa={estatus === e} onPress={() => setEstatus(e)}>
                  {NOMBRE_ESTATUS[e]}
                </Opcion>
              ))}
            </Filtro>
            <Filtro etiqueta="Firma">
              {(
                [
                  ['todas', 'Todas'],
                  ['pendiente', 'Pendiente'],
                  ['firmado', 'Firmado'],
                ] as [FiltroFirma, string][]
              ).map(([v, n]) => (
                <Opcion key={v} activa={firma === v} onPress={() => setFirma(v)}>
                  {n}
                </Opcion>
              ))}
            </Filtro>
            <Filtro etiqueta="Pagos">
              <Opcion activa={financiero === 'todos'} onPress={() => setFinanciero('todos')}>
                Todos
              </Opcion>
              {(Object.keys(NOMBRE_ESTATUS_FINANCIERO) as EstatusFinanciero[]).map((e) => (
                <Opcion key={e} activa={financiero === e} onPress={() => setFinanciero(e)}>
                  {NOMBRE_ESTATUS_FINANCIERO[e]}
                </Opcion>
              ))}
            </Filtro>
            {items && !filtrados.length ? <Text style={[tipografia.cuerpo, { color: t.textoSecundario }]}>No hay reservaciones con estos filtros.</Text> : null}
            {filtrados.length ? (
              <View style={estilos.lista}>
                {filtrados.map(({ r, s }) => (
                  <FilaReservacion key={r.id} r={r} s={s} />
                ))}
              </View>
            ) : null}
          </>
        ) : (
          <Calendario items={items ?? []} mes={mes} setMes={setMes} dia={dia} setDia={setDia} />
        )}
      </ScrollView>
    </View>
  );
}

function FilaReservacion({ r, s }: Item) {
  const saldo = s.cuenta?.saldo;
  return (
    <Fila
      titulo={`${r.folio} · ${r.cazador.nombre}`}
      detalle={`${corta(r.llegada)} al ${corta(r.salida)} · ${NOMBRE_ESTATUS[r.estatus]} · ${s.firmada ? 'Firmado' : 'Firma pendiente'} · ${NOMBRE_ESTATUS_FINANCIERO[s.financiero]}`}
      derecha={
        saldo ? (
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={[tipografia.cuerpoFuerte, { color: t.titulo }]}>{dinero(saldo.USD, 'USD')}</Text>
            {saldo.MXN ? <Text style={[tipografia.cuerpoFuerte, { color: t.titulo }]}>{dinero(saldo.MXN, 'MXN')}</Text> : null}
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{r.ficha ? 'saldo' : 'saldo estimado'}</Text>
          </View>
        ) : undefined
      }
      onPress={() => router.push({ pathname: '/admin/reservaciones/[id]', params: { id: r.id } })}
    />
  );
}

function Calendario({
  items,
  mes,
  setMes,
  dia,
  setDia,
}: {
  items: Item[];
  mes: string;
  setMes: (m: string) => void;
  dia: string | null;
  setDia: (d: string | null) => void;
}) {
  const [anio, m] = mes.split('-').map(Number);
  const primero = `${mes}-01`;
  const diasMes = new Date(Date.UTC(anio, m, 0)).getUTCDate();
  const desfase = (new Date(primero + 'T12:00:00Z').getUTCDay() + 6) % 7; // lunes = 0
  const mover = (n: number) => {
    const d = new Date(Date.UTC(anio, m - 1 + n, 1));
    setMes(`${d.getUTCFullYear()}-${dos(d.getUTCMonth() + 1)}`);
    setDia(null);
  };
  // Del día de llegada al de salida, inclusive.
  const enDia = (iso: string) => items.filter((x) => x.r.llegada <= iso && iso <= x.r.salida);
  const vigentes = items.filter((x) => activa(x.r));
  const encimadas = new Set<string>();
  vigentes.forEach((a, i) => vigentes.slice(i + 1).forEach((b) => seEnciman(a.r, b.r) && (encimadas.add(a.r.id), encimadas.add(b.r.id))));
  const celdas: (string | null)[] = [...Array(desfase).fill(null), ...Array.from({ length: diasMes }, (_, i) => `${mes}-${dos(i + 1)}`)];
  const hoy = hoyIso();
  const delDia = dia ? enDia(dia) : [];

  return (
    <View style={{ gap: espacio.m }}>
      <View style={estilos.fila}>
        <Pressable onPress={() => mover(-1)} accessibilityRole="button" accessibilityLabel="Mes anterior" hitSlop={10}>
          <Text style={[tipografia.titulo2, { color: t.primario }]}>‹</Text>
        </Pressable>
        <Text style={[tipografia.titulo2, { color: t.titulo, flex: 1, textAlign: 'center' }]}>{`${MESES[m - 1]} ${anio}`}</Text>
        <Pressable onPress={() => mover(1)} accessibilityRole="button" accessibilityLabel="Mes siguiente" hitSlop={10}>
          <Text style={[tipografia.titulo2, { color: t.primario }]}>›</Text>
        </Pressable>
      </View>
      <View style={estilos.semana}>
        {DIAS.map((d, i) => (
          <Text key={i} style={[tipografia.etiqueta, estilos.celdaDia, { color: t.acentoTexto, textAlign: 'center' }]}>
            {d}
          </Text>
        ))}
      </View>
      <View style={estilos.semana}>
        {celdas.map((iso, i) => {
          if (!iso) return <View key={i} style={estilos.celdaDia} />;
          const lista = enDia(iso).filter((x) => activa(x.r));
          const choque = lista.filter((x) => encimadas.has(x.r.id) && x.r.salida !== iso && x.r.llegada !== iso).length > 1;
          const elegido = dia === iso;
          return (
            <Pressable
              key={i}
              onPress={() => setDia(elegido ? null : iso)}
              accessibilityRole="button"
              accessibilityLabel={`${Number(iso.slice(8))} de ${MESES[m - 1]}: ${lista.length} reservaciones${choque ? ', estancias encimadas' : ''}`}
              style={[
                estilos.celdaDia,
                estilos.celda,
                lista.length ? { backgroundColor: t.superficie } : null,
                choque ? { borderColor: t.alerta, borderWidth: borde.medio } : null,
                elegido ? { borderColor: t.primario, borderWidth: borde.medio } : null,
              ]}
            >
              <Text style={[tipografia.secundario, { color: iso === hoy ? t.primario : t.texto, fontWeight: iso === hoy ? '700' : '400' }]}>{Number(iso.slice(8))}</Text>
              {lista.length ? <Text style={[tipografia.secundario, { color: choque ? t.alerta : t.acentoTexto, fontWeight: '700' }]}>{lista.length}</Text> : null}
            </Pressable>
          );
        })}
      </View>
      {vigentes.some((x) => encimadas.has(x.r.id) && x.r.salida >= primero && x.r.llegada <= `${mes}-${dos(diasMes)}`) ? (
        <Aviso tono="alerta">Hay estancias encimadas este mes (marcadas en el calendario). Revisa la capacidad del rancho.</Aviso>
      ) : null}
      {dia ? (
        <View style={{ gap: espacio.s }}>
          <Etiqueta>{corta(dia)}</Etiqueta>
          {delDia.length ? (
            <View style={estilos.lista}>
              {delDia.map(({ r, s }) => (
                <FilaReservacion key={r.id} r={r} s={s} />
              ))}
            </View>
          ) : (
            <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>Sin reservaciones.</Text>
          )}
        </View>
      ) : null}
    </View>
  );
}

function Indicador({ valor, texto, onPress }: { valor: number; texto: string; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined} style={estilos.indicador}>
      <Text style={[tipografia.titulo1, { color: t.titulo }]}>{String(valor)}</Text>
      <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>{texto}</Text>
    </Pressable>
  );
}

function Filtro({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: espacio.xs }}>
      <Etiqueta>{etiqueta}</Etiqueta>
      <View style={estilos.opciones}>{children}</View>
    </View>
  );
}

const estilos = StyleSheet.create({
  raiz: { flex: 1, backgroundColor: t.fondo },
  contenido: { padding: espacio.l, gap: espacio.l, paddingBottom: espacio.xxxl },
  lista: { borderWidth: borde.fino, borderColor: t.borde, borderRadius: radio.m, overflow: 'hidden' },
  opciones: { flexDirection: 'row', flexWrap: 'wrap', gap: espacio.s },
  fila: { flexDirection: 'row', alignItems: 'center', gap: espacio.m },
  indicadores: { flexDirection: 'row', flexWrap: 'wrap', gap: espacio.s },
  indicador: {
    flexGrow: 1,
    flexBasis: '45%',
    gap: espacio.xxs,
    padding: espacio.m,
    borderWidth: borde.fino,
    borderColor: t.borde,
    borderRadius: radio.m,
    backgroundColor: t.superficie,
  },
  semana: { flexDirection: 'row', flexWrap: 'wrap' },
  celdaDia: { width: `${100 / 7}%`, alignItems: 'center' },
  celda: { minHeight: 46, paddingVertical: espacio.xs, borderWidth: borde.fino, borderColor: 'transparent', borderRadius: radio.s },
});
