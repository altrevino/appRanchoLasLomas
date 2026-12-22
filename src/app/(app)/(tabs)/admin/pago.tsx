/** Datos para el pago que ve el cliente en su enlace y en su PDF (solo administrador). */
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Aviso, Boton, Campo, Encabezado, Titulo } from '../../../../components/consulta';
import { clabeLegible } from '../../../../lib/reservaciones/confirmacion';
import { mensajeDeError, supabase } from '../../../../lib/supabase';
import { espacio, temas, tipografia } from '../../../../theme';

const t = temas.consulta;

export default function DatosPagoAdmin() {
  const [banco, setBanco] = useState('');
  const [titular, setTitular] = useState('');
  const [clabe, setClabe] = useState('');
  const [cuenta, setCuenta] = useState('');
  const [notas, setNotas] = useState('');
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  useEffect(() => {
    supabase
      .from('datos_pago')
      .select('banco, titular, clabe, cuenta, notas')
      .eq('id', 1)
      .maybeSingle()
      .then(({ data, error: e }) => {
        setCargando(false);
        if (e) return setError(mensajeDeError(e));
        if (!data) return;
        setBanco(data.banco);
        setTitular(data.titular);
        setClabe(data.clabe);
        setCuenta(data.cuenta ?? '');
        setNotas(data.notas ?? '');
      });
  }, []);

  const clabeLimpia = clabe.replace(/\D/g, '');
  const cuentaLimpia = cuenta.replace(/\D/g, '');

  async function guardar() {
    setError(null);
    setOk(false);
    if (!banco.trim() || !titular.trim()) return setError('Escribe el banco y el titular.');
    if (clabeLimpia.length !== 18) return setError('La CLABE debe tener 18 dígitos.');
    if (cuentaLimpia && (cuentaLimpia.length < 6 || cuentaLimpia.length > 20)) return setError('Revisa el número de cuenta.');
    setGuardando(true);
    const { error: e } = await supabase.from('datos_pago').upsert({
      id: 1,
      banco: banco.trim(),
      titular: titular.trim(),
      clabe: clabeLimpia,
      cuenta: cuentaLimpia || null,
      notas: notas.trim() || null,
      actualizado_at: new Date().toISOString(),
    });
    setGuardando(false);
    if (e) return setError(mensajeDeError(e));
    setOk(true);
  }

  return (
    <View style={estilos.raiz}>
      <Encabezado />
      <ScrollView contentContainerStyle={estilos.contenido} keyboardShouldPersistTaps="handled">
        <Titulo>Datos para el pago</Titulo>
        <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>
          El cliente los ve en su enlace y en el PDF de confirmación, con el monto en dólares y en pesos al FIX del día.
        </Text>
        {cargando ? <Text style={[tipografia.secundario, { color: t.textoSecundario }]}>Cargando…</Text> : null}
        <Campo etiqueta="Banco" value={banco} onChangeText={(v) => (setBanco(v), setOk(false))} maxLength={60} />
        <Campo etiqueta="Titular" value={titular} onChangeText={(v) => (setTitular(v), setOk(false))} maxLength={120} />
        <Campo
          etiqueta="CLABE"
          value={clabe}
          onChangeText={(v) => (setClabe(v), setOk(false))}
          keyboardType="number-pad"
          maxLength={24}
          ayuda={clabeLimpia.length === 18 ? clabeLegible(clabeLimpia) : `${clabeLimpia.length} de 18 dígitos`}
        />
        <Campo etiqueta="Número de cuenta (opcional)" value={cuenta} onChangeText={(v) => (setCuenta(v), setOk(false))} keyboardType="number-pad" maxLength={24} />
        <Campo
          etiqueta="Indicaciones para el cliente"
          value={notas}
          onChangeText={(v) => (setNotas(v), setOk(false))}
          maxLength={300}
          multiline
          placeholder="Favor de NO depositar en efectivo"
        />
        {error ? <Aviso>{error}</Aviso> : null}
        {ok ? <Aviso tono="exito">Datos guardados.</Aviso> : null}
        <View>
          <Boton onPress={guardar} cargando={guardando}>
            Guardar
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
