-- Amigos: exentar la cuota diaria de estancia. La estancia aparece en $0 con
-- la nota "Exento (amigo)". No destructiva: columnas con valor falso por omisión.
alter table public.reservaciones add column exento_estancia boolean not null default false;
alter table public.fichas_salida add column exento_estancia boolean not null default false;

-- Cambiar la exención cambia el costo: pide nueva firma, como los días facturables.
create or replace function public.reservaciones_cambios()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  cambios text[] := '{}';
begin
  if (new.llegada, new.salida) is distinct from (old.llegada, old.salida) then
    insert into public.reservacion_fechas (reservacion_id, llegada, salida) values (old.id, old.llegada, old.salida);
    cambios := cambios || 'fechas'::text;
  end if;
  if new.especies is distinct from old.especies then cambios := cambios || 'especies'::text; end if;
  if new.noches_facturables is distinct from old.noches_facturables then cambios := cambios || 'días facturables'::text; end if;
  if (new.cazadores, new.acompanantes, new.ninos) is distinct from (old.cazadores, old.acompanantes, old.ninos) then
    cambios := cambios || 'personas'::text;
  end if;
  if new.exento_estancia is distinct from old.exento_estancia then cambios := cambios || 'exención de estancia'::text; end if;
  if new.tarifas is distinct from old.tarifas and old.tarifas is not null then cambios := cambios || 'tarifas'::text; end if;
  if array_length(cambios, 1) > 0 then
    update public.firmas set invalidada_at = now(), invalidada_motivo = 'Cambio de ' || array_to_string(cambios, ', ')
    where reservacion_id = new.id and invalidada_at is null;
  end if;
  new.actualizado_at := now();
  return new;
end $$;

-- La ficha generada desde la reservación hereda la exención.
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
  if r.estatus = 'pendiente' then raise exception 'Confirma la reservación antes de generar la ficha'; end if;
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
