-- Anticipo sugerido: 15 % del costo estimado de cada especie seleccionada
-- (venado con su puntuación objetivo). Reemplaza el monto fijo por ejemplar.
update public.tarifas
   set valores = (valores - 'anticipo_por_ejemplar') || '{"anticipo_modo": "porcentaje", "anticipo_porcentaje": 15}'::jsonb,
       actualizado_at = now()
 where id = 1;
