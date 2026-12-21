-- Pruebas de fichas de salida y tarifas (solo admin). Se corre al final.
\set ON_ERROR_STOP 1
\set QUIET 1
create or replace function pg_temp.afirmar(cond boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(cond, false) then raise exception 'FALLA: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.afirmar((select (valores ->> 'cuota_cazador')::int = 150 and (valores ->> 'venado_base')::int = 3000 from public.tarifas), 'tarifas iniciales');
update public.tarifas set valores = valores || '{"cuota_cazador": 160}';
select pg_temp.afirmar((select (valores ->> 'cuota_cazador')::int = 160 from public.tarifas), 'el admin cambia tarifas');
insert into public.fichas_salida (cazador, fecha, tipo_cambio, dias_cazador, tarifas, total_usd)
values ('Cliente Prueba', '2026-12-21', 20.0927, 2, (select valores from public.tarifas), 6300);
select pg_temp.afirmar((select folio >= 1 from public.fichas_salida limit 1), 'el admin guarda una ficha con folio');

set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.afirmar((select count(*) = 0 from public.fichas_salida) and (select count(*) = 0 from public.tarifas), 'el personal no ve fichas ni tarifas');
do $$ begin
  insert into public.fichas_salida (cazador, fecha, tipo_cambio, tarifas) values ('x', now(), 20, '{}');
  raise exception 'FALLA: staff guardó ficha';
exception when insufficient_privilege then raise notice 'ok - el personal no puede guardar fichas';
end $$;
update public.tarifas set valores = '{}';
reset role;
select pg_temp.afirmar((select (valores ->> 'cuota_cazador')::int = 160 from public.tarifas), 'el personal no puede cambiar tarifas');
update public.tarifas set valores = valores || '{"cuota_cazador": 150}';
delete from public.fichas_salida;
\echo 'TODAS LAS PRUEBAS DE FICHAS DE SALIDA PASARON'
