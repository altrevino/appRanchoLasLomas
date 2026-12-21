-- Retira el estimador B&C por fotos (se sigue haciendo fuera de la app).
-- Las tablas estaban vacías al retirarlo.
set client_min_messages = warning;
drop trigger if exists estimaciones_proteger_original on public.estimaciones;
alter table if exists public.estimaciones drop column if exists resultado_original_id;
drop table if exists public.estimacion_resultados;
drop table if exists public.estimacion_anotaciones;
drop table if exists public.estimacion_corridas_ia;
drop table if exists public.estimacion_fotos;
drop table if exists public.estimaciones;
drop table if exists public.calibracion_referencias;
drop function if exists public.estimaciones_proteger_original();
