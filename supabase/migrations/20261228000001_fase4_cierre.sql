-- Fase 4: cierre del expediente con saldo a favor, borrado controlado de
-- reservaciones, anticipo por ejemplar y términos definitivos del rancho.
-- No destructiva: agrega columnas, funciones y una versión nueva de términos.

-- Anticipo: fijo por ejemplar (USD 1,500, según los términos) o porcentaje.
update public.tarifas
   set valores = valores || '{"anticipo_modo": "fijo", "anticipo_por_ejemplar": 1500}'::jsonb, actualizado_at = now()
 where id = 1 and not valores ? 'anticipo_modo';

-- Saldo a favor (términos 7 y 15): anticipos de ejemplares no aprovechados,
-- vigentes 12 meses a partir del cierre. No se aplican a estancia ni servicios.
alter table public.fichas_salida
  add column saldo_favor_usd   numeric(12, 2) not null default 0 check (saldo_favor_usd >= 0),
  add column saldo_favor_vence date;

drop function if exists public.finalizar_ficha(uuid, numeric, numeric, numeric, numeric, text);
create or replace function public.finalizar_ficha(p_ficha uuid, p_total_usd numeric, p_total_mxn numeric,
                                                  p_saldo_usd numeric, p_saldo_mxn numeric, p_saldo_favor_usd numeric,
                                                  p_excepcion text)
returns void language plpgsql security definer set search_path = public as $$
declare v_res uuid;
begin
  if (p_saldo_usd > 0 or p_saldo_mxn > 0) and coalesce(trim(p_excepcion), '') = '' then
    raise exception 'La ficha tiene saldo pendiente: escribe la justificación para cerrarla';
  end if;
  perform set_config('rll.cerrando', 'si', true);
  update public.fichas_salida set estado = 'finalizada', finalizada_at = now(),
         total_usd = p_total_usd, total_mxn = p_total_mxn, saldo_usd = p_saldo_usd, saldo_mxn = p_saldo_mxn,
         saldo_favor_usd = greatest(coalesce(p_saldo_favor_usd, 0), 0),
         saldo_favor_vence = case when coalesce(p_saldo_favor_usd, 0) > 0 then (now() at time zone 'America/Monterrey')::date + interval '12 months' end,
         actualizado_at = now()
  where id = p_ficha and estado <> 'finalizada'
  returning reservacion_id into v_res;
  if not found then raise exception 'La ficha no existe o ya está finalizada'; end if;
  if v_res is not null then
    update public.reservaciones set estatus = 'finalizada', finalizada_at = now(),
           cierre_excepcion = nullif(trim(coalesce(p_excepcion, '')), '')
    where id = v_res;
  end if;
end $$;
revoke all on function public.finalizar_ficha(uuid, numeric, numeric, numeric, numeric, numeric, text) from public, anon, authenticated;
grant execute on function public.finalizar_ficha(uuid, numeric, numeric, numeric, numeric, numeric, text) to service_role;

-- El borrado de pagos (solo anulados, al borrar su reservación) queda en auditoría.
drop trigger if exists auditar on public.pagos;
create trigger auditar after insert or update or delete on public.pagos for each row execute function public.auditar();

-- Borrar una reservación (administrador). Nunca se borra si tiene firmas
-- (evidencia legal), pagos vigentes o una ficha finalizada. Los pagos anulados
-- y la ficha en borrador se borran con ella; todo queda en auditoría.
create or replace function public.borrar_reservacion(p_reservacion uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'Solo administradores' using errcode = '42501'; end if;
  if not exists (select 1 from public.reservaciones where id = p_reservacion) then
    raise exception 'La reservación no existe';
  end if;
  if exists (select 1 from public.firmas where reservacion_id = p_reservacion) then
    raise exception 'La reservación tiene firmas del cliente y no se puede borrar';
  end if;
  if exists (select 1 from public.pagos where reservacion_id = p_reservacion and anulado_at is null) then
    raise exception 'La reservación tiene pagos vigentes: anúlalos antes de borrarla';
  end if;
  if exists (select 1 from public.fichas_salida where reservacion_id = p_reservacion and estado = 'finalizada') then
    raise exception 'La reservación tiene una Ficha de Salida finalizada y no se puede borrar';
  end if;
  delete from public.pagos where reservacion_id = p_reservacion
     or ficha_id in (select id from public.fichas_salida where reservacion_id = p_reservacion);
  delete from public.fichas_salida where reservacion_id = p_reservacion;
  delete from public.reservaciones where id = p_reservacion;
end $$;
revoke all on function public.borrar_reservacion(uuid) from public, anon;
grant execute on function public.borrar_reservacion(uuid) to authenticated;

-- Términos y condiciones definitivos del rancho (formato con encabezados,
-- tablas y listas). La versión anterior se conserva.
insert into public.documentos_legales (tipo, texto) values ('terminos', $t$# RANCHO LAS LOMAS
## Términos y condiciones de reservación y servicios cinegéticos

### 1. Reservación y confirmación

Toda reservación está sujeta a disponibilidad de fechas, ejemplares, autorizaciones y temporada cinegética vigente.

Para confirmar una reservación, el cazador deberá realizar el pago del anticipo correspondiente y aceptar los presentes términos y condiciones.

Las fechas solicitadas podrán mantenerse bloqueadas provisionalmente durante un máximo de 72 horas sin anticipo. Transcurrido dicho plazo, Rancho Las Lomas podrá liberarlas sin previo aviso.

### 2. Anticipos

Para confirmar una reservación, se requerirá un anticipo fijo de **USD 1,500 por ejemplar contratado**, independientemente de la especie seleccionada.

| Especie | Anticipo |
|---|---:|
| Venado cola blanca | USD 1,500 |
| Oryx cimitarra | USD 1,500 |
| Borrego rojo iraní | USD 1,500 |

Cuando una reservación contemple el aprovechamiento de dos o más ejemplares, deberá cubrirse el anticipo correspondiente a cada uno.

El anticipo será aplicado al costo final de la cacería y estará sujeto a las políticas de cancelación, reprogramación y cacería sin aprovechamiento establecidas en los presentes términos y condiciones.

La reservación se considerará confirmada únicamente cuando Rancho Las Lomas haya verificado la acreditación del pago y el cazador haya firmado los términos y condiciones.

### 3. Tarifas de cacería

Las tarifas por ejemplar son las siguientes:

| Especie o concepto | Tarifa |
|---|---:|
| Venado cola blanca hasta 140 pulgadas B&C | USD 3,000 |
| Pulgada adicional sobre 140 y hasta 200 pulgadas B&C | USD 100 |
| Pulgada adicional sobre 200 pulgadas B&C | USD 150 |
| Oryx cimitarra | USD 3,500 |
| Borrego rojo iraní | USD 3,500 |

En el caso del venado cola blanca, las tarifas por pulgadas adicionales serán acumulativas y las fracciones de pulgada se cobrarán proporcionalmente.

La tarifa de USD 150 por pulgada se aplicará exclusivamente a las pulgadas que excedan las 200 pulgadas B&C, sin modificar el costo de las pulgadas anteriores.

El precio definitivo se determinará mediante la medición de la puntuación bruta conforme al sistema Boone and Crockett (B&C), realizada en el rancho después de su aprovechamiento.

La puntuación estimada en campo es únicamente orientativa y no constituye una garantía de la puntuación definitiva.

### 4. Estancia y alimentación

Las tarifas de estancia son las siguientes:

| Concepto | Tarifa diaria |
|---|---:|
| Cazador | USD 150 |
| Acompañante | USD 175 |

Las tarifas incluyen hospedaje, alimentos y bebidas proporcionados por el rancho durante la estancia.

Una estancia ordinaria de tres días y dos noches se contabilizará como dos días de estancia. Las noches adicionales o extensiones deberán acordarse previamente.

Los gastos de estancia serán cobrados independientemente del resultado de la cacería.

### 5. Servicios adicionales

Los siguientes servicios tendrán un costo adicional:

| Servicio | Tarifa |
|---|---:|
| Descopinado de venado y preparación en hieleras | USD 50 |

El descopinado y la preparación en hieleras constituyen un solo servicio con una tarifa conjunta de USD 50 por ejemplar.

Cualquier otro servicio adicional deberá ser autorizado por el cliente y se incluirá en su cuenta final.

### 6. Oportunidad de caza

Rancho Las Lomas realiza actividades cinegéticas bajo condiciones naturales de fauna silvestre. Por lo tanto, no garantiza el avistamiento, aprovechamiento ni puntuación específica de un ejemplar.

La puntuación B&C objetivo registrada en la reservación representa una referencia de las características buscadas por el cazador.

El cazador conservará en todo momento la decisión de realizar o no el disparo, siempre que el ejemplar haya sido autorizado por el guía y existan condiciones adecuadas de seguridad.

### 7. Cacería sin aprovechamiento

Cuando el cazador concluya su estancia sin haber aprovechado un ejemplar, independientemente del motivo, el anticipo correspondiente permanecerá íntegramente como saldo a favor durante los siguientes 12 meses, contados a partir de la fecha de conclusión de su estancia.

Dicho saldo podrá aplicarse a una nueva reservación, sujeto a disponibilidad, temporada cinegética autorizada y tarifas vigentes al momento de la nueva cacería.

El saldo a favor no será reembolsable en efectivo.

Los gastos de estancia y servicios adicionales deberán liquidarse en su totalidad antes de abandonar el rancho.

Para efectos de esta cláusula, los ejemplares heridos y no recuperados se regirán por lo establecido en la sección 8.

### 8. Ejemplares heridos y no recuperados

Todo ejemplar herido deberá ser reportado inmediatamente al guía.

Rancho Las Lomas realizará esfuerzos razonables para localizar y recuperar al ejemplar, siempre que las condiciones de seguridad lo permitan.

Cuando exista evidencia objetiva de que un ejemplar fue herido y no pueda recuperarse, se considerará aprovechado para efectos comerciales y de manejo cinegético.

En el caso de especies con tarifa fija, se cobrará el importe correspondiente a la especie.

Para venado cola blanca, ante la imposibilidad de realizar una medición física, se aplicará el precio correspondiente a la puntuación estimada y acordada antes del disparo. En ausencia de dicho acuerdo, se aplicará la tarifa base.

El aprovechamiento de un ejemplar adicional requerirá autorización expresa del rancho y estará sujeto a un nuevo cobro.

### 9. Cancelaciones y cambios de fecha

Los anticipos no serán reembolsables cuando la cancelación sea atribuible al cazador.

Se permitirá un cambio de fecha sin penalización cuando sea solicitado con al menos 60 días naturales de anticipación, sujeto a disponibilidad y temporada cinegética autorizada.

Las solicitudes realizadas con menos de 60 días de anticipación estarán sujetas a evaluación y autorización de Rancho Las Lomas.

La falta de presentación del cazador en la fecha confirmada, sin acuerdo previo de reprogramación, implicará la pérdida del anticipo.

Las reservaciones podrán transferirse a otro cazador únicamente con autorización previa del rancho y siempre que se cumplan los requisitos legales correspondientes.

### 10. Cancelaciones atribuibles al rancho y fuerza mayor

Cuando Rancho Las Lomas deba cancelar una reservación por causas directamente atribuibles a su operación, el cliente podrá elegir entre la devolución íntegra del anticipo o la reprogramación de su cacería.

En caso de condiciones meteorológicas adversas, restricciones gubernamentales, emergencias sanitarias, incendios, contingencias de seguridad u otras circunstancias de fuerza mayor que impidan realizar la cacería, se procurará reprogramar la reservación sin penalización, sin perjuicio de los derechos que correspondan al consumidor conforme a la legislación aplicable.

### 11. Autorización de ejemplares y manejo cinegético

Rancho Las Lomas se reserva la facultad de determinar qué ejemplares podrán ser aprovechados, conforme a sus objetivos de conservación, manejo poblacional y autorizaciones vigentes.

El cazador deberá contar con la autorización expresa del guía antes de realizar cualquier disparo.

La reservación no otorga al cazador derecho a aprovechar cualquier ejemplar observado dentro del rancho.

El aprovechamiento de ejemplares no autorizados podrá ocasionar la suspensión inmediata de la cacería, el cobro de los daños correspondientes debidamente acreditados y, cuando proceda, la notificación a las autoridades competentes.

### 12. Seguridad y conducta

Todos los cazadores y acompañantes deberán respetar las instrucciones del personal de Rancho Las Lomas.

Queda prohibido:

- Manipular armas bajo los efectos del alcohol, drogas o sustancias que comprometan la seguridad.
- Realizar disparos sin autorización del guía.
- Realizar disparos en condiciones inseguras.
- Ingresar a áreas restringidas sin autorización.
- Realizar actividades que pongan en riesgo a personas, fauna, instalaciones o bienes del rancho.
- Aprovechar fauna distinta a la expresamente autorizada.

Rancho Las Lomas podrá suspender las actividades de cualquier persona que incumpla las normas de seguridad, sin perjuicio de las responsabilidades legales y económicas que correspondan.

### 13. Permisos y documentación

El aprovechamiento cinegético estará sujeto a la legislación mexicana aplicable, las autorizaciones de aprovechamiento, los cintillos correspondientes y las disposiciones de las autoridades competentes.

El cazador será responsable de contar con la documentación personal, licencias, permisos de portación o transportación de armas y demás requisitos que legalmente le correspondan.

La transportación, exportación, importación y procesamiento posterior de trofeos serán responsabilidad del cliente, salvo aquellos servicios expresamente contratados con el rancho.

### 14. Riesgos y responsabilidades

El cazador y sus acompañantes reconocen que las actividades cinegéticas y al aire libre implican riesgos inherentes, incluyendo terrenos irregulares, fauna silvestre, condiciones meteorológicas, insectos, desplazamientos vehiculares y manejo de armas.

Los participantes deberán informar al personal sobre cualquier condición que pueda afectar su seguridad durante la estancia.

El cazador será responsable de los daños que ocasione por negligencia, imprudencia o incumplimiento de las instrucciones de seguridad.

Ninguna disposición de estos términos excluye las responsabilidades que legalmente correspondan a Rancho Las Lomas.

### 15. Liquidación y forma de pago

El importe final de la reservación se integrará por:

- Costo de los ejemplares aprovechados.
- Estancia del cazador y sus acompañantes.
- Servicios adicionales contratados.
- Otros cargos previamente autorizados.
- Menos los anticipos y pagos acreditados que correspondan a los ejemplares aprovechados.

El saldo deberá liquidarse en su totalidad antes de abandonar las instalaciones del rancho.

Los anticipos correspondientes a ejemplares no aprovechados permanecerán como saldo a favor conforme a lo establecido en la sección 7 y no se aplicarán al pago de estancia ni de servicios adicionales.

Los precios expresados en dólares estadounidenses podrán liquidarse en pesos mexicanos conforme al tipo de cambio aplicable legalmente, informado al cliente al momento de la liquidación.

Los impuestos aplicables deberán identificarse en la cotización y cuenta final.

### 16. Fotografías y material audiovisual

La utilización de fotografías o videos en los que el cazador o sus acompañantes sean identificables, para fines publicitarios o publicaciones en redes sociales de Rancho Las Lomas, requerirá su autorización expresa.

Dicha autorización será opcional y no constituirá una condición para contratar los servicios.

### 17. Protección de datos personales

Los datos personales proporcionados por el cliente serán utilizados para gestionar su reservación, prestar los servicios contratados, cumplir las obligaciones legales correspondientes y administrar los pagos, conforme al aviso de privacidad de Rancho Las Lomas.

### 18. Aceptación de términos y condiciones

Mediante su firma física o electrónica, el cazador declara haber leído, comprendido y aceptado los presentes términos y condiciones, así como las tarifas y características particulares de su reservación.

Asimismo, reconoce que la cacería se desarrolla bajo condiciones naturales y que el aprovechamiento de un ejemplar no está garantizado.

La aceptación de estos términos formará parte integral de la confirmación de reservación.

---

**RANCHO LAS LOMAS**

Anáhuac, Nuevo León, México.

www.rancholaslomas.com.mx$t$);
