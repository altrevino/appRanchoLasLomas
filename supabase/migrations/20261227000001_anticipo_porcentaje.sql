-- Anticipo sugerido: 15 % del costo estimado de cada animal buscado.
-- Solo agrega el valor a las tarifas vigentes; no cambia reservaciones existentes.
update public.tarifas
   set valores = valores || '{"anticipo_porcentaje": 15}'::jsonb, actualizado_at = now()
 where id = 1 and not valores ? 'anticipo_porcentaje';
alter table public.reservaciones alter column anticipo_acordado set default 0;
