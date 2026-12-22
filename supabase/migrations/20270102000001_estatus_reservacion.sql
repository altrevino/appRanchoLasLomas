-- Flujo de estatus de la reservación:
--   generada   al guardarla: tarifas guardadas y enlace del cliente listo
--   enviada    el administrador marca que ya mandó el enlace (pendiente de anticipo)
--   confirmada en automático al registrar el primer pago vigente
--   reagendada al cambiar las fechas de una confirmada
--   finalizada al finalizar la Ficha de Salida
-- No destructiva: 'pendiente' pasa a 'generada' y se agrega enviada_at.
alter table public.reservaciones drop constraint reservaciones_estatus_check;
update public.reservaciones set estatus = 'generada' where estatus = 'pendiente';
alter table public.reservaciones
  alter column estatus set default 'generada',
  add constraint reservaciones_estatus_check check (estatus in ('generada', 'enviada', 'confirmada', 'reagendada', 'finalizada')),
  add column enviada_at timestamptz;

-- Al guardar: tarifas y enlace listos para mandar al cliente.
create or replace function public.reservaciones_al_crear()
returns trigger language plpgsql as $$
begin
  new.tarifas := coalesce(new.tarifas, public.tarifas_vigentes());
  new.enlace_token := coalesce(new.enlace_token, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));
  new.enlace_creado_at := coalesce(new.enlace_creado_at, now());
  return new;
end $$;
create trigger reservaciones_al_crear before insert on public.reservaciones
  for each row execute function public.reservaciones_al_crear();

-- Las que ya existían sin enlace lo reciben.
update public.reservaciones set
  tarifas = coalesce(tarifas, public.tarifas_vigentes()),
  enlace_token = replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  enlace_creado_at = now()
where enlace_token is null and estatus <> 'finalizada';

-- Marcar como enviada (pendiente de anticipo).
create or replace function public.marcar_enviada(p_reservacion uuid)
returns void language plpgsql security invoker as $$
begin
  if not public.es_admin() then raise exception 'Solo administradores' using errcode = '42501'; end if;
  update public.reservaciones set estatus = 'enviada', enviada_at = coalesce(enviada_at, now())
  where id = p_reservacion and estatus = 'generada';
end $$;
grant execute on function public.marcar_enviada(uuid) to authenticated;

-- Confirmar a mano (p. ej. un amigo sin anticipo). Lo normal es que se
-- confirme sola al registrar el pago.
create or replace function public.confirmar_reservacion(p_reservacion uuid)
returns void language plpgsql security invoker as $$
begin
  if not public.es_admin() then raise exception 'Solo administradores' using errcode = '42501'; end if;
  update public.reservaciones set
    estatus = case when estatus in ('generada', 'enviada') then 'confirmada' else estatus end,
    confirmada_at = coalesce(confirmada_at, now()),
    tarifas = coalesce(tarifas, public.tarifas_vigentes()),
    enlace_token = coalesce(enlace_token, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')),
    enlace_creado_at = coalesce(enlace_creado_at, now())
  where id = p_reservacion;
end $$;

-- Un pago vigente confirma la reservación; si se anulan todos, vuelve a
-- "enviada" (solo si seguía confirmada, sin reagendar ni finalizar).
create or replace function public.pagos_estatus_reservacion()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.reservacion_id is null then return null; end if;
  if new.anulado_at is null then
    update public.reservaciones set estatus = 'confirmada', confirmada_at = coalesce(confirmada_at, now()),
           enviada_at = coalesce(enviada_at, now())
    where id = new.reservacion_id and estatus in ('generada', 'enviada');
  elsif not exists (select 1 from public.pagos where reservacion_id = new.reservacion_id and anulado_at is null) then
    update public.reservaciones set estatus = 'enviada', confirmada_at = null
    where id = new.reservacion_id and estatus = 'confirmada';
  end if;
  return null;
end $$;
create trigger pagos_estatus_reservacion after insert or update of anulado_at on public.pagos
  for each row execute function public.pagos_estatus_reservacion();

-- La Ficha de Salida solo se genera con la reservación confirmada.
create or replace function public.generar_ficha_salida(p_reservacion uuid, p_tipo_cambio numeric, p_tc_fuente text)
returns uuid language plpgsql security invoker as $$
declare
  r public.reservaciones;
  v_id uuid;
  v_noches numeric;
begin
  if not public.es_admin() then raise exception 'Solo administradores' using errcode = '42501'; end if;
  select id into v_id from public.fichas_salida where reservacion_id = p_reservacion;
  if v_id is not null then return v_id; end if;
  select * into r from public.reservaciones where id = p_reservacion for update;
  if r.id is null then raise exception 'No existe la reservación'; end if;
  if r.estatus not in ('confirmada', 'reagendada') then raise exception 'Confirma la reservación antes de generar la ficha'; end if;
  select id into v_id from public.fichas_salida where reservacion_id = p_reservacion;
  if v_id is not null then return v_id; end if;
  v_noches := coalesce(r.noches_facturables, r.salida - r.llegada);
  insert into public.fichas_salida (reservacion_id, cazador, fecha, tipo_cambio, tc_fuente,
      cazadores, dias_cazador, invitados, dias_invitado, ninos, dias_nino, exento_estancia, animales, servicios, otros, descuentos, tarifas)
  select r.id, c.nombre, r.salida, p_tipo_cambio, p_tc_fuente,
      r.cazadores, v_noches, r.acompanantes, v_noches, r.ninos, v_noches, r.exento_estancia,
      coalesce((
        select jsonb_agg(jsonb_build_object('especie', e ->> 'especie', 'medicion_id', null, 'puntuacion', null,
                                            'objetivo', e -> 'objetivo', 'estado', 'no_cazado'))
        from jsonb_array_elements(r.especies) e, generate_series(1, greatest(coalesce((e ->> 'cantidad')::int, 1), 1))
      ), '[]'::jsonb),
      r.servicios, r.otros, r.descuentos, coalesce(r.tarifas, public.tarifas_vigentes())
  from public.cazadores c where c.id = r.cazador_id
  on conflict (reservacion_id) do nothing
  returning id into v_id;
  if v_id is null then select id into v_id from public.fichas_salida where reservacion_id = p_reservacion; end if;
  return v_id;
end $$;
