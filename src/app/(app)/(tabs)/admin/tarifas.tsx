/**
 * Tarifas de la temporada (solo administrador). Las fichas ya hechas guardan
 * las tarifas con que se hicieron; un cambio aquí solo aplica a fichas nuevas.
 */
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Aviso, Boton, Campo, Encabezado, Titulo } from '../../../../components/consulta';
import { TARIFAS_INICIALES, type Tarifas } from '../../../../lib/salida/calculo';
import { mensajeDeError, supabase } from '../../../../lib/supabase';
import { espacio, temas, tipografia } from '../../../../theme';

const t = temas.consulta;
const CAMPOS: { clave: keyof Tarifas; etiqueta: string; ayuda?: string }[] = [
  { clave: 'cuota_cazador', etiqueta: 'Cuota diaria por cazador (USD)' },
  { clave: 'cuota_invitado', etiqueta: 'Cuota diaria por invitado (USD)' },
  { clave: 'venado_base', etiqueta: 'Venado cola blanca: precio base (USD)' },
  { clave: 'venado_base_hasta', etiqueta: 'Venado: la base cubre hasta (pulgadas B&C)' },
  { clave: 'venado_pulgada', etiqueta: 'Venado: por pulgada adicional (USD)', ayuda: 'Se redondea a pulgadas: hasta 4/8 baja, más de 4/8 sube.' },
  { clave: 'venado_premium_desde', etiqueta: 'Venado: precio premium a partir de (pulgadas B&C)', ayuda: 'Las pulgadas arriba de esta puntuación se cobran con el precio premium.' },
  { clave: 'venado_pulgada_premium', etiqueta: 'Venado: por pulgada premium (USD)' },
  { clave: 'borrego_rojo_irani', etiqueta: 'Borrego rojo iraní (USD)' },
  { clave: 'oryx_cimitarra', etiqueta: 'Oryx cimitarra (USD)' },
];

export default function TarifasPantalla() {
  const [valores, setValores] = useState<Record<keyof Tarifas, string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    supabase
      .from('tarifas')
      .select('valores')
      .eq('id', 1)
      .maybeSingle()
      .then(({ data, error: e }) => {
        if (e) return setError(mensajeDeError(e));
        const v = { ...TARIFAS_INICIALES, ...((data?.valores as Partial<Tarifas>) ?? {}) };
        setValores(Object.fromEntries(CAMPOS.map((c) => [c.clave, String(v[c.clave])])) as Record<keyof Tarifas, string>);
      });
  }, []);

  async function guardar() {
    if (!valores) return;
    setError(null);
    const nuevos = {} as Tarifas;
    for (const c of CAMPOS) {
      const n = Number(valores[c.clave].replace(/[,$\s]/g, ''));
      if (!Number.isFinite(n) || n < 0) return setError(`Revisa «${c.etiqueta}».`);
      nuevos[c.clave] = n;
    }
    setGuardando(true);
    const { error: e } = await supabase.from('tarifas').update({ valores: nuevos, actualizado_at: new Date().toISOString() }).eq('id', 1);
    setGuardando(false);
    if (e) return setError(mensajeDeError(e));
    setOk(true);
  }

  return (
    <View style={estilos.raiz}>
      <Encabezado />
      <ScrollView contentContainerStyle={estilos.contenido} keyboardShouldPersistTaps="handled">
        <Titulo>Tarifas</Titulo>
        <Text style={[tipografia.cuerpo, { color: t.textoSecundario }]}>
          Precios de la temporada. Solo aplican a fichas de salida nuevas; las que ya hiciste conservan sus precios.
        </Text>
        {valores
          ? CAMPOS.map((c) => (
              <Campo
                key={c.clave}
                etiqueta={c.etiqueta}
                ayuda={c.ayuda}
                value={valores[c.clave]}
                onChangeText={(v) => {
                  setValores({ ...valores, [c.clave]: v });
                  setOk(false);
                }}
                keyboardType="decimal-pad"
              />
            ))
          : null}
        {error ? <Aviso>{error}</Aviso> : null}
        {ok ? <Aviso tono="exito">Tarifas guardadas.</Aviso> : null}
        <View>
          <Boton onPress={guardar} cargando={guardando} deshabilitado={!valores}>
            Guardar tarifas
          </Boton>
        </View>
      </ScrollView>
    </View>
  );
}

const estilos = StyleSheet.create({
  raiz: { flex: 1, backgroundColor: t.fondo },
  contenido: { padding: espacio.l, gap: espacio.l, paddingBottom: espacio.xxxl },
});
