-- Todo se cobra en dólares: un pago en pesos se convierte con el FIX del día
-- del pago y se abona al saldo en dólares. El pago guarda de dónde salió el
-- tipo de cambio y de qué fecha, para mostrarlo en los desgloses.
-- No destructiva: solo agrega columnas, cambia el precio del catálogo y
-- publica una versión nueva de los términos (las anteriores se conservan).

alter table public.pagos
  add column tc_fuente text check (tc_fuente is null or length(tc_fuente) <= 60),
  add column tc_fecha  date;

-- Descopinado y preparación de hieleras: 50 USD por animal.
-- Las reservaciones confirmadas y las fichas guardan su propia copia del precio.
alter table public.servicios alter column moneda set default 'USD';
update public.servicios
   set precio = 50, moneda = 'USD', actualizado_at = now()
 where nombre = 'Descopinado de venado y preparación de hieleras';

-- Términos: el mismo texto vigente con el precio nuevo.
insert into public.documentos_legales (tipo, texto)
select 'terminos',
       replace(texto,
               'tendrá un costo adicional de $1,000 MXN.',
               'tendrá un costo adicional de $50 USD por animal.')
  from public.documentos_legales
 where tipo = 'terminos'
   and texto like '%tendrá un costo adicional de $1,000 MXN.%'
 order by id desc
 limit 1;
