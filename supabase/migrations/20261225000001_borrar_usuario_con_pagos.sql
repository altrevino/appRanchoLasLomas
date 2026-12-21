-- Al borrar a un usuario, creado_por pasa a null (on delete set null). Esa
-- actualización no debe chocar con la regla de pagos inmutables ni con la de
-- fichas finalizadas: solo se permite cambiar creado_por a null.
create or replace function public.pagos_expediente()
returns trigger language plpgsql as $$
declare v uuid;
begin
  if tg_op = 'UPDATE' then
    if new.creado_por is null and old.creado_por is not null
       and (to_jsonb(new) - 'creado_por') = (to_jsonb(old) - 'creado_por') then
      return new;
    end if;
    if (to_jsonb(new) - 'anulado_at' - 'anulado_motivo') <> (to_jsonb(old) - 'anulado_at' - 'anulado_motivo') or old.anulado_at is not null then
      raise exception 'Un pago no se modifica: anúlalo y registra otro';
    end if;
    return new;
  end if;
  if new.ficha_id is not null then
    select reservacion_id into v from public.fichas_salida where id = new.ficha_id;
    if v is not null then new.reservacion_id := v; new.ficha_id := null; end if;
  end if;
  return new;
end $$;

create or replace function public.fichas_salida_cerrada()
returns trigger language plpgsql as $$
begin
  if old.estado = 'finalizada' and current_setting('rll.cerrando', true) is distinct from 'si'
     and not (new.creado_por is null and (to_jsonb(new) - 'creado_por') = (to_jsonb(old) - 'creado_por')) then
    raise exception 'La ficha ya está finalizada';
  end if;
  return new;
end $$;
