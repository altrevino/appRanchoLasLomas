-- Pruebas del Estimador B&C (solo admin; historial que no se edita). Se corre al final.
\set ON_ERROR_STOP 1
\set QUIET 1
create or replace function pg_temp.afirmar(cond boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(cond, false) then raise exception 'FALLA: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.afirmar((select count(*) = 2 from public.calibracion_referencias where not validada), 'referencias anatómicas iniciales, sin validar');

insert into public.estimaciones (id, titulo, ejemplar_ref) values ('10000000-0000-0000-0000-000000000001', 'Prueba EJ08', 'EJ08');
insert into public.estimacion_fotos (id, estimacion_id, path, ancho, alto)
values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'mediciones/estimaciones/10000000/1.jpg', 1536, 1152);
insert into public.estimacion_corridas_ia (estimacion_id, proveedor, modelo, version_prompt, version_esquema, fotos, respuesta)
values ('10000000-0000-0000-0000-000000000001', 'anthropic', 'claude-opus-5-5', 'p1', 'e1', '{20000000-0000-0000-0000-000000000001}', '{"fotos":[]}');
insert into public.estimacion_anotaciones (estimacion_id, foto_id, origen, perspectiva, perspectiva_origen, marcas)
values ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'ia', 'frontal', 'ia', '[]');
insert into public.estimacion_resultados (estimacion_id, algoritmo, config, anotaciones, escalas, referencias, componentes, bruta, bruta_min, bruta_max, incompleta)
values ('10000000-0000-0000-0000-000000000001', 'bc-1', '{}', '{1}', '{}', '[]', '[]', 1300, 150, 190, true);
select pg_temp.afirmar((select count(*) = 1 from public.estimacion_resultados), 'el admin guarda corrida, anotación y resultado');

-- El historial no se edita.
update public.estimacion_resultados set bruta = 1;
update public.estimacion_corridas_ia set respuesta = '{}';
update public.estimacion_anotaciones set marcas = '[{"x":1}]';
select pg_temp.afirmar((select bruta = 1300 from public.estimacion_resultados)
  and (select respuesta = '{"fotos":[]}' from public.estimacion_corridas_ia)
  and (select marcas = '[]' from public.estimacion_anotaciones), 'corridas, anotaciones y resultados no se pueden modificar');

-- El resultado original se fija una vez.
update public.estimaciones set resultado_original_id = (select id from public.estimacion_resultados limit 1);
insert into public.estimacion_resultados (estimacion_id, algoritmo, config, anotaciones, escalas, referencias, componentes, bruta, bruta_min, bruta_max, incompleta)
values ('10000000-0000-0000-0000-000000000001', 'bc-1', '{}', '{1}', '{}', '[]', '[]', 1400, 160, 200, false);
do $$ begin
  update public.estimaciones set resultado_original_id = (select max(id) from public.estimacion_resultados);
  raise exception 'FALLA: se cambió el resultado original';
exception when raise_exception then
  if sqlerrm like 'FALLA%' then raise; end if;
  raise notice 'ok - el resultado original no se puede cambiar';
end $$;
update public.estimaciones set titulo = 'Prueba EJ08 corregida';
select pg_temp.afirmar((select titulo = 'Prueba EJ08 corregida' from public.estimaciones), 'el resto de la estimación sí se edita');

do $$ begin
  insert into public.estimacion_fotos (estimacion_id, path, ancho, alto) values ('10000000-0000-0000-0000-000000000001', 'bitacora/x.jpg', 10, 10);
  raise exception 'FALLA: foto fuera de la carpeta del estimador';
exception when check_violation then raise notice 'ok - las fotos van solo en la carpeta del estimador';
end $$;

-- El personal no ve nada.
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.afirmar((select count(*) from public.estimaciones) + (select count(*) from public.estimacion_fotos)
  + (select count(*) from public.estimacion_corridas_ia) + (select count(*) from public.estimacion_anotaciones)
  + (select count(*) from public.estimacion_resultados) + (select count(*) from public.calibracion_referencias) = 0, 'el personal no ve el estimador');
do $$ begin
  insert into public.estimaciones (titulo) values ('x');
  raise exception 'FALLA: staff creó estimación';
exception when insufficient_privilege then raise notice 'ok - el personal no puede crear estimaciones';
end $$;

-- Borrar la estimación borra todo su historial.
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
delete from public.estimaciones;
reset role;
select pg_temp.afirmar((select count(*) from public.estimacion_resultados) + (select count(*) from public.estimacion_anotaciones)
  + (select count(*) from public.estimacion_corridas_ia) + (select count(*) from public.estimacion_fotos) = 0, 'borrar la estimación borra su historial');
\echo 'TODAS LAS PRUEBAS DEL ESTIMADOR PASARON'
