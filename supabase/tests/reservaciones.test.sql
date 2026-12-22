-- Pruebas de reservaciones, pagos, firmas e integración con fichas de salida.
\set ON_ERROR_STOP 1
\set QUIET 1
create or replace function pg_temp.afirmar(cond boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(cond, false) then raise exception 'FALLA: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

-- Catálogo y tarifas
select pg_temp.afirmar((select count(*) = 5 from public.especies where activa), 'catálogo inicial: 5 especies');
select pg_temp.afirmar((select precio = 50 and moneda = 'USD' from public.servicios limit 1), 'servicio de descopinado: 50 USD por animal');
select pg_temp.afirmar((select texto like '%tarifa conjunta de USD 50 por ejemplar%' from public.documentos_legales where tipo = 'terminos' order by id desc limit 1), 'términos vigentes: descopinado USD 50 por ejemplar');
select pg_temp.afirmar((select count(*) = 5 from public.documentos_legales where tipo = 'terminos'), 'las versiones anteriores de los términos se conservan');
select pg_temp.afirmar((select texto like '# RANCHO LAS LOMAS%' and texto like '%**15\% del costo estimado de cada ejemplar contratado**%' and texto not like '%USD 1,500%' and texto like '%la diferencia permanecerá como saldo a favor durante los siguientes 12 meses%' and texto not like '%no se aplicarán al pago de estancia%'
                        from public.documentos_legales where tipo = 'terminos' order by id desc limit 1), 'términos definitivos del rancho vigentes');
select pg_temp.afirmar((select valores ->> 'anticipo_modo' = 'porcentaje' and not valores ? 'anticipo_por_ejemplar' and (valores ->> 'anticipo_porcentaje')::int = 15
                        from public.tarifas where id = 1), 'anticipo sugerido: 15 % de cada especie');
select pg_temp.afirmar((select (valores ->> 'cuota_nino')::int = 100 and (valores ->> 'venado_pulgada_premium')::int = 150
                        and (valores ->> 'venado_premium_desde')::int = 200 from public.tarifas), 'tarifas: niño 100, premium 150 desde 200');
select pg_temp.afirmar((select jsonb_array_length(public.tarifas_vigentes() -> 'especies') = 5), 'la copia de tarifas lleva las especies');

-- Cazadores: el teléfono no se repite (en dígitos)
insert into public.cazadores (nombre, telefono) values ('Cazador Prueba', '+52 (81) 1234-5678');
do $$ begin
  insert into public.cazadores (nombre, telefono) values ('Otro', '528112345678');
  raise exception 'FALLA: teléfono repetido';
exception when unique_violation then raise notice 'ok - no se duplica un cazador por teléfono';
end $$;

-- Folio por año de llegada
insert into public.reservaciones (cazador_id, llegada, salida, acompanantes, especies)
select id, '2027-01-08', '2027-01-10', 1, '[{"especie":"venado","cantidad":1,"objetivo":1288,"notas":null}]' from public.cazadores;
insert into public.reservaciones (cazador_id, llegada, salida, especies)
select id, '2027-02-04', '2027-02-07', '[{"especie":"venado","cantidad":1,"objetivo":1360},{"especie":"pecari_collar","cantidad":2}]' from public.cazadores;
select pg_temp.afirmar((select array_agg(folio order by numero) = '{RLL-2027-001,RLL-2027-002}' from public.reservaciones), 'folios RLL-2027-001 y 002');
do $$ begin
  insert into public.reservaciones (cazador_id, llegada, salida) select id, '2027-01-10', '2027-01-10' from public.cazadores;
  raise exception 'FALLA: salida igual a llegada';
exception when check_violation then raise notice 'ok - la salida debe ser posterior a la llegada';
end $$;

select id as r1 from public.reservaciones where folio = 'RLL-2027-001' \gset
select id as r2 from public.reservaciones where folio = 'RLL-2027-002' \gset

-- Ficha solo de reservación confirmada
do $$ begin
  perform public.generar_ficha_salida((select id from public.reservaciones where folio = 'RLL-2027-001'), 20, 'prueba');
  raise exception 'FALLA: ficha de reservación pendiente';
exception when raise_exception then
  if sqlerrm like 'FALLA%' then raise; end if;
  raise notice 'ok - no se genera ficha de una reservación pendiente';
end $$;

-- Flujo: generada (con tarifas y enlace) → enviada → confirmada al registrar el pago
select pg_temp.afirmar((select estatus = 'generada' and tarifas ? 'especies' and enlace_token ~ '^[0-9a-f]{64}$' from public.reservaciones where id = :'r2'),
  'al guardar queda generada con tarifas y enlace listos');
select public.marcar_enviada(:'r2');
select pg_temp.afirmar((select estatus = 'enviada' and enviada_at is not null from public.reservaciones where id = :'r2'), 'marcar como enviada (pendiente de anticipo)');
insert into public.pagos (clave, reservacion_id, fecha, concepto, importe, moneda, aplica_a, metodo)
values ('10000000-0000-0000-0000-0000000000f1', :'r2', '2026-12-20', 'anticipo', 500, 'USD', 'USD', 'transferencia');
select pg_temp.afirmar((select estatus = 'confirmada' and confirmada_at is not null from public.reservaciones where id = :'r2'), 'registrar el anticipo la confirma sola');
update public.pagos set anulado_at = now(), anulado_motivo = 'Prueba' where clave = '10000000-0000-0000-0000-0000000000f1';
select pg_temp.afirmar((select estatus = 'enviada' and confirmada_at is null from public.reservaciones where id = :'r2'), 'anular el único pago la regresa a enviada');
insert into public.pagos (clave, reservacion_id, fecha, concepto, importe, moneda, aplica_a, metodo)
values ('10000000-0000-0000-0000-0000000000f2', :'r2', '2026-12-21', 'anticipo', 500, 'USD', 'USD', 'transferencia');
select pg_temp.afirmar((select estatus = 'confirmada' from public.reservaciones where id = :'r2'), 'un pago nuevo la vuelve a confirmar');

-- Confirmar: congela tarifas y crea enlace
select public.confirmar_reservacion(:'r1');
select pg_temp.afirmar((select estatus = 'confirmada' and tarifas ? 'especies' and enlace_token ~ '^[0-9a-f]{64}$' from public.reservaciones where id = :'r1'),
  'confirmar congela tarifas y crea enlace de 64 caracteres');
update public.tarifas set valores = valores || '{"cuota_cazador": 999}';
select pg_temp.afirmar((select (tarifas ->> 'cuota_cazador')::int = 150 from public.reservaciones where id = :'r1'), 'cambiar el catálogo no toca la reservación confirmada');
update public.tarifas set valores = valores || '{"cuota_cazador": 150}';
select public.enlace_reservacion(:'r1', true) as token2 \gset
select pg_temp.afirmar((select enlace_token = :'token2' from public.reservaciones where id = :'r1'), 'regenerar enlace');
select public.enlace_reservacion(:'r1', false) as _x \gset
select pg_temp.afirmar((select enlace_token is null from public.reservaciones where id = :'r1'), 'revocar enlace');
select public.enlace_reservacion(:'r1', true) as _y \gset

-- Pagos
insert into public.pagos (clave, reservacion_id, fecha, concepto, importe, moneda, aplica_a, metodo)
values ('10000000-0000-0000-0000-000000000001', :'r1', '2026-12-20', 'anticipo', 1000, 'USD', 'USD', 'transferencia');
do $$ begin
  insert into public.pagos (clave, reservacion_id, fecha, concepto, importe, moneda, aplica_a, metodo)
  values ('10000000-0000-0000-0000-000000000001', (select id from public.reservaciones where folio = 'RLL-2027-001'), '2026-12-20', 'anticipo', 1000, 'USD', 'USD', 'transferencia');
  raise exception 'FALLA: pago duplicado';
exception when unique_violation then raise notice 'ok - el mismo pago no se registra dos veces';
end $$;
do $$ begin
  insert into public.pagos (clave, reservacion_id, fecha, concepto, importe, moneda, aplica_a, metodo)
  values (gen_random_uuid(), (select id from public.reservaciones where folio = 'RLL-2027-001'), '2026-12-21', 'parcial', 2000, 'MXN', 'USD', 'efectivo');
  raise exception 'FALLA: pago en otra moneda sin tipo de cambio';
exception when check_violation then raise notice 'ok - un pago en MXN aplicado a USD exige tipo de cambio';
end $$;
do $$ begin
  update public.pagos set importe = 5 where clave = '10000000-0000-0000-0000-000000000001';
  raise exception 'FALLA: se modificó un pago';
exception when raise_exception then
  if sqlerrm like 'FALLA%' then raise; end if;
  raise notice 'ok - un pago no se modifica';
end $$;
update public.pagos set anulado_at = now(), anulado_motivo = 'prueba' where clave = '10000000-0000-0000-0000-000000000001';
select pg_temp.afirmar((select anulado_at is not null from public.pagos where clave = '10000000-0000-0000-0000-000000000001'), 'un pago se puede anular con motivo');
insert into public.pagos (clave, reservacion_id, fecha, concepto, importe, moneda, aplica_a, metodo)
values (gen_random_uuid(), :'r1', '2026-12-20', 'anticipo', 1000, 'USD', 'USD', 'transferencia');

-- Ficha desde la reservación (y sin duplicados)
select public.generar_ficha_salida(:'r1', 20.5, 'prueba') as f1 \gset
select pg_temp.afirmar(public.generar_ficha_salida(:'r1', 21, 'otra') = :'f1'::uuid, 'pedir la ficha otra vez regresa la misma');
select pg_temp.afirmar((select count(*) = 1 from public.fichas_salida where reservacion_id = :'r1'), 'una sola ficha por reservación');
select pg_temp.afirmar((select dias_cazador = 2 and invitados = 1 and dias_invitado = 2 and animales -> 0 ->> 'estado' = 'no_cazado'
                        and (animales -> 0 ->> 'objetivo')::int = 1288 and tarifas = (select tarifas from public.reservaciones where id = :'r1')
                        from public.fichas_salida where id = :'f1'),
  'la ficha precarga noches, personas, objetivo (no cobrado) y tarifas acordadas');
do $$ begin
  insert into public.fichas_salida (reservacion_id, cazador, fecha, tipo_cambio, tarifas)
  values ((select id from public.reservaciones where folio = 'RLL-2027-001'), 'x', now(), 20, '{}');
  raise exception 'FALLA: segunda ficha';
exception when unique_violation then raise notice 'ok - la base rechaza una segunda ficha para la reservación';
end $$;

-- Un pago desde la ficha queda en la reservación (registro único)
insert into public.pagos (clave, ficha_id, fecha, concepto, importe, moneda, aplica_a, metodo)
values (gen_random_uuid(), :'f1', '2027-01-10', 'liquidacion', 500, 'USD', 'USD', 'efectivo');
select pg_temp.afirmar((select count(*) = 2 from public.pagos where reservacion_id = :'r1' and anulado_at is null)
                       and (select count(*) = 0 from public.pagos where ficha_id = :'f1'), 'el pago de la ficha se guarda en el expediente');

-- Ficha manual sin reservación sigue funcionando, con sus propios pagos
insert into public.fichas_salida (cazador, fecha, tipo_cambio, tarifas) values ('Manual', '2027-01-01', 20, public.tarifas_vigentes()) returning id as f2 \gset
insert into public.pagos (clave, ficha_id, fecha, concepto, importe, moneda, aplica_a, metodo)
values (gen_random_uuid(), :'f2', '2027-01-01', 'anticipo', 100, 'USD', 'USD', 'efectivo');
select pg_temp.afirmar((select count(*) = 1 from public.pagos where ficha_id = :'f2'), 'ficha manual con pagos propios');

-- Firma: la escribe la función del portal (llave de servicio)
reset role;
insert into public.firmas (reservacion_id, nombre, terminos_texto, datos, trazos, firma_path, pdf_path, sha256)
values (:'r1', 'Cazador Prueba', 'T', '{}', '[[[1,1],[2,2]]]', 'firmas/x.svg', 'confirmaciones/x.pdf', repeat('a', 64));
set role authenticated;
select pg_temp.afirmar((select count(*) = 1 from public.firmas where reservacion_id = :'r1' and invalidada_at is null), 'el admin ve la firma vigente');
update public.firmas set nombre = 'Otro';
reset role;
select pg_temp.afirmar((select nombre = 'Cazador Prueba' from public.firmas), 'el admin no modifica firmas');
do $$ begin
  update public.firmas set nombre = 'Otro';
  raise exception 'FALLA: se modificó la firma';
exception when raise_exception then
  if sqlerrm like 'FALLA%' then raise; end if;
  raise notice 'ok - nadie modifica el contenido de una firma';
end $$;
do $$ begin
  delete from public.firmas;
  raise exception 'FALLA: se borró la firma';
exception when raise_exception then
  if sqlerrm like 'FALLA%' then raise; end if;
  raise notice 'ok - las firmas no se borran';
end $$;
set role authenticated;

-- Pagos y notas no invalidan la firma; cambiar fechas sí (y guarda historial)
update public.reservaciones set notas_internas = 'llega tarde' where id = :'r1';
select pg_temp.afirmar((select count(*) = 1 from public.firmas where reservacion_id = :'r1' and invalidada_at is null), 'notas internas no invalidan la firma');
update public.reservaciones set llegada = '2027-01-15', salida = '2027-01-17', estatus = 'reagendada' where id = :'r1';
select pg_temp.afirmar((select count(*) = 0 from public.firmas where reservacion_id = :'r1' and invalidada_at is null), 'reagendar pide nueva firma');
select pg_temp.afirmar((select count(*) = 1 from public.firmas where reservacion_id = :'r1' and invalidada_motivo like 'Cambio de fechas%'), 'la firma anterior se conserva con motivo');
update public.reservaciones set exento_estancia = true where id = :'r2';
select pg_temp.afirmar((select exento_estancia from public.reservaciones where id = :'r2'), 'se puede exentar la estancia (amigo)');
select pg_temp.afirmar((select llegada = '2027-01-08' from public.reservacion_fechas where reservacion_id = :'r1'), 'historial de fechas anteriores');
select pg_temp.afirmar((select folio = 'RLL-2027-001' and pagos.n = 2 from public.reservaciones, (select count(*) n from public.pagos where reservacion_id = :'r1' and anulado_at is null) pagos where id = :'r1'),
  'reagendar conserva folio y pagos');

-- No se borra una reservación con pagos o firmas
do $$ begin
  delete from public.reservaciones where folio = 'RLL-2027-001';
  raise exception 'FALLA: se borró una reservación con pagos';
exception when foreign_key_violation then raise notice 'ok - no se borra una reservación con pagos, firma o ficha';
end $$;

-- Cierre: solo la llave de servicio; con saldo exige justificación
do $$ begin
  perform public.finalizar_ficha((select id from public.fichas_salida where cazador = 'Cazador Prueba'), 1, 0, 0, 0, 0, null);
  raise exception 'FALLA: admin cerró sin la función';
exception when insufficient_privilege then raise notice 'ok - el cierre solo lo hace la función del servidor';
end $$;
reset role;
do $$ begin
  perform public.finalizar_ficha((select id from public.fichas_salida where cazador = 'Cazador Prueba'), 6000, 1000, 10, 0, 0, '');
  raise exception 'FALLA: cerró con saldo sin justificación';
exception when raise_exception then
  if sqlerrm like 'FALLA%' then raise; end if;
  raise notice 'ok - con saldo pendiente se exige justificación';
end $$;
select public.finalizar_ficha(:'f1', 6000, 1000, 10, 0, 1500, 'Paga el lunes por transferencia');
select pg_temp.afirmar((select estatus = 'finalizada' and cierre_excepcion like 'Paga%' from public.reservaciones where id = :'r1')
                       and (select estado = 'finalizada' and saldo_usd = 10 from public.fichas_salida where id = :'f1'),
  'cerrar con excepción finaliza la reservación y conserva el saldo');
select pg_temp.afirmar((select saldo_favor_usd = 1500 and saldo_favor_vence = ((now() at time zone 'America/Monterrey')::date + interval '12 months')::date from public.fichas_salida where id = :'f1'),
  'el anticipo de ejemplares no aprovechados queda a favor 12 meses');

-- Borrar reservaciones (administrador): con firma, pagos vigentes o ficha finalizada no se puede
set role authenticated;
do $$ begin
  perform public.borrar_reservacion((select id from public.reservaciones where folio = 'RLL-2027-001'));
  raise exception 'FALLA: se borró una reservación firmada';
exception when raise_exception then
  if sqlerrm like 'FALLA%' then raise; end if;
  raise notice 'ok - una reservación con firma no se borra';
end $$;
insert into public.reservaciones (cazador_id, llegada, salida) select id, '2027-03-01', '2027-03-03' from public.cazadores;
select id as r3 from public.reservaciones where llegada = '2027-03-01' \gset
insert into public.pagos (clave, reservacion_id, fecha, concepto, importe, moneda, aplica_a, metodo)
values (gen_random_uuid(), :'r3', '2027-02-01', 'anticipo', 1500, 'USD', 'USD', 'transferencia');
do $$ begin
  perform public.borrar_reservacion((select id from public.reservaciones where llegada = '2027-03-01'));
  raise exception 'FALLA: se borró con pagos vigentes';
exception when raise_exception then
  if sqlerrm like 'FALLA%' then raise; end if;
  raise notice 'ok - con pagos vigentes no se borra';
end $$;
update public.pagos set anulado_at = now(), anulado_motivo = 'Prueba' where reservacion_id = :'r3';
select public.borrar_reservacion(:'r3');
select pg_temp.afirmar((select count(*) = 0 from public.reservaciones where id = :'r3') and (select count(*) = 0 from public.pagos where reservacion_id = :'r3'),
  'sin firma ni pagos vigentes se borra con sus pagos anulados');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  perform public.borrar_reservacion((select id from public.reservaciones limit 1));
  raise exception 'FALLA: el personal borró';
exception when insufficient_privilege or raise_exception then
  if sqlerrm like 'FALLA%' then raise; end if;
  raise notice 'ok - solo el administrador borra reservaciones';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
reset role;
select pg_temp.afirmar((select count(*) > 0 from public.auditoria where tabla = 'reservaciones' and accion = 'delete')
                       and (select count(*) > 0 from public.auditoria where tabla = 'pagos' and accion = 'delete'), 'el borrado queda en la bitácora');
select pg_temp.afirmar((select count(*) = 1 from public.reservaciones where exento_estancia) and (select column_default = 'false' from information_schema.columns where table_name = 'fichas_salida' and column_name = 'exento_estancia'), 'exención de estancia: falsa por omisión');
set role authenticated;
do $$ begin
  update public.fichas_salida set cazador = 'x' where estado = 'finalizada';
  raise exception 'FALLA: se editó una ficha finalizada';
exception when raise_exception then
  if sqlerrm like 'FALLA%' then raise; end if;
  raise notice 'ok - una ficha finalizada ya no se edita';
end $$;

-- Datos de pago: el administrador los captura; la CLABE debe tener 18 dígitos
insert into public.datos_pago (banco, titular, clabe, notas) values ('Banco Prueba', 'Titular Prueba', '000000000000000000', 'Sin efectivo');
do $$ begin
  update public.datos_pago set clabe = '123';
  raise exception 'FALLA: CLABE inválida';
exception when check_violation then raise notice 'ok - la CLABE debe tener 18 dígitos';
end $$;
select pg_temp.afirmar((select count(*) = 1 from public.datos_pago), 'el administrador ve los datos de pago');

-- Personal y anónimos no ven nada
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.afirmar((select count(*) from public.reservaciones) + (select count(*) from public.pagos) + (select count(*) from public.cazadores)
                       + (select count(*) from public.firmas) + (select count(*) from public.documentos_legales) + (select count(*) from public.datos_pago) = 0,
  'el personal no ve reservaciones, pagos, cazadores, firmas ni datos de pago');
reset role;
set role anon;
select pg_temp.afirmar((select count(*) = 0 from public.reservaciones), 'un anónimo no ve reservaciones');
reset role;

-- Auditoría
select pg_temp.afirmar((select count(*) > 0 from public.auditoria where tabla = 'pagos') and (select count(*) > 0 from public.auditoria where tabla = 'reservaciones'),
  'la bitácora registra cambios de reservaciones y pagos');
select pg_temp.afirmar((select bool_and(not (coalesce(despues, '{}') ? 'enlace_token')) from public.auditoria where tabla = 'reservaciones'), 'la bitácora no guarda el token del enlace');

-- Limpieza
set session_replication_role = replica;
delete from public.pagos; delete from public.firmas; delete from public.fichas_salida; delete from public.reservacion_fechas;
delete from public.reservaciones; delete from public.cazadores; delete from public.datos_pago; delete from public.auditoria;
set session_replication_role = origin;
\echo 'TODAS LAS PRUEBAS DE RESERVACIONES PASARON'
