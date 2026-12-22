import { router } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { BotonCuenta } from '../../../../components/BotonCuenta';
import { Encabezado, Fila, Titulo } from '../../../../components/consulta';
import { FixDelDia } from '../../../../components/cuenta/FixDelDia';
import { borde, espacio, radio, temas } from '../../../../theme';

const t = temas.consulta;

export default function Admin() {
  return (
    <View style={estilos.raiz}>
      <Encabezado atras={false} derecha={<BotonCuenta />} />
      <ScrollView contentContainerStyle={estilos.contenido}>
        <Titulo>Administración</Titulo>
        <FixDelDia />
        <View style={estilos.lista}>
          <Fila titulo="Reservaciones" detalle="Calendario, pagos, enlace y firma del cliente" onPress={() => router.push('/admin/reservaciones')} />
          <Fila titulo="Fichas de salida" detalle="Cuenta definitiva en dólares y pesos, con PDF" onPress={() => router.push('/admin/salidas')} />
          <Fila titulo="Tarifas" detalle="Estancia, venado, especies y servicios" onPress={() => router.push('/admin/tarifas')} />
          <Fila titulo="Datos para el pago" detalle="Banco, CLABE e indicaciones que ve el cliente" onPress={() => router.push('/admin/pago')} />
          <Fila titulo="Documentos legales" detalle="Términos y condiciones y aviso de privacidad" onPress={() => router.push('/admin/legales')} />
          <Fila titulo="Mediciones de trofeo" detalle="Puntuación Boone and Crockett y PDF para el cliente" onPress={() => router.push('/admin/mediciones')} />
          <Fila titulo="Invitados y códigos" detalle="Generar código o QR, ver y revocar accesos" onPress={() => router.push('/admin/codigos')} />
          <Fila titulo="Personal" detalle="Agregar personas, rol, contraseña, desactivar" onPress={() => router.push('/admin/personal')} />
          <Fila titulo="Espiaderos" detalle="Nombre y radio de detección" onPress={() => router.push('/admin/espiaderos')} />
          <Fila titulo="Importar KML" detalle="Lindero, caminos y espiaderos del rancho" onPress={() => router.push('/admin/importar')} />
        </View>
      </ScrollView>
    </View>
  );
}

const estilos = StyleSheet.create({
  raiz: { flex: 1, backgroundColor: t.fondo },
  contenido: { padding: espacio.l, gap: espacio.l },
  lista: { borderWidth: borde.fino, borderColor: t.borde, borderRadius: radio.m, overflow: 'hidden' },
});
