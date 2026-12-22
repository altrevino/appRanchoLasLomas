-- Borrar a un administrador que registró pagos y cerró fichas no falla.
\set ON_ERROR_STOP 1
\set QUIET 1
create or replace function pg_temp.afirmar(cond boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(cond, false) then raise exception 'FALLA: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000b1');
insert into public.perfiles (id, rol, nombre) values ('00000000-0000-0000-0000-0000000000b1', 'admin', 'Temporal');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
insert into public.fichas_salida (cazador, fecha, tipo_cambio, tarifas) values ('Borrado', '2027-02-01', 20, '{}'::jsonb);
insert into public.pagos (clave, ficha_id, fecha, concepto, importe, moneda, aplica_a, metodo)
select gen_random_uuid(), id, '2027-02-01', 'anticipo', 100, 'USD', 'USD', 'efectivo' from public.fichas_salida where cazador = 'Borrado';
reset role;
select public.finalizar_ficha(id, 0, 0, 0, 0, 0, null) from public.fichas_salida where cazador = 'Borrado';
delete from public.perfiles where id = '00000000-0000-0000-0000-0000000000b1';
select pg_temp.afirmar((select p.creado_por is null from public.pagos p join public.fichas_salida f on f.id = p.ficha_id where f.cazador = 'Borrado'), 'el pago queda sin usuario');
select pg_temp.afirmar((select estado = 'finalizada' and creado_por is null from public.fichas_salida where cazador = 'Borrado'), 'la ficha finalizada queda sin usuario');
do $$ begin
  update public.pagos set importe = 1 where ficha_id = (select id from public.fichas_salida where cazador = 'Borrado');
  raise exception 'FALLA: se modificó un pago';
exception when raise_exception then
  if sqlerrm like 'FALLA%' then raise; end if;
  raise notice 'ok - el pago sigue sin poder modificarse';
end $$;
\echo TODAS LAS PRUEBAS DE BORRADO DE USUARIO PASARON
