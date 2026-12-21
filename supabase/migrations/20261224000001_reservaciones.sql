-- =============================================================================
-- Reservaciones e integración con Ficha de Salida. SOLO ADMIN (el cazador entra
-- al portal por la función reservacion-portal, con la llave de servicio).
--
-- Expediente de cacería = reservación. Una reservación tiene a lo más una ficha
-- de salida (fichas_salida.reservacion_id único). Los pagos viven en una sola
-- tabla y pertenecen a la reservación, o a la ficha cuando no hay reservación.
--
-- No destructiva: fichas_salida conserva sus columnas (anticipo, dias_*) y solo
-- gana columnas nuevas con valores por omisión.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Catálogo único de especies y servicios (lo usan reservaciones y fichas)
-- -----------------------------------------------------------------------------
create table public.especies (
  clave     text primary key check (clave ~ '^[a-z][a-z0-9_]{1,39}$'),
  nombre    text not null check (length(trim(nombre)) between 1 and 60),
  ingles    text not null check (length(trim(ingles)) between 1 and 60),
  -- venado_bc: precio por puntuación B&C con las tarifas de venado; fijo: precio por ejemplar
  tipo      text not null default 'fijo' check (tipo in ('venado_bc', 'fijo')),
  categoria text not null default 'exotica' check (categoria in ('trofeo', 'exotica', 'nativa')),
  precio    numeric(12, 2) not null default 0 check (precio >= 0),
  activa    boolean not null default true,
  orden     int not null default 100,
  actualizado_at timestamptz not null default now()
);
insert into public.especies (clave, nombre, ingles, tipo, categoria, precio, orden) values
  ('venado', 'Venado cola blanca', 'Whitetail Deer', 'venado_bc', 'trofeo', 0, 1),
  ('borrego_rojo_irani', 'Borrego rojo iraní', 'Iranian Red Sheep', 'fijo', 'exotica', 3500, 10),
  ('oryx_cimitarra', 'Oryx cimitarra', 'Scimitar-horned Oryx', 'fijo', 'exotica', 3500, 11),
  ('pecari_collar', 'Pecarí de collar', 'Collared Peccary', 'fijo', 'nativa', 150, 20),
  ('gato_montes', 'Gato montés', 'Bobcat', 'fijo', 'nativa', 500, 21);

create table public.servicios (
  id       uuid primary key default gen_random_uuid(),
  nombre   text not null check (length(trim(nombre)) between 1 and 80),
  precio   numeric(12, 2) not null check (precio >= 0),
  moneda   text not null default 'MXN' check (moneda in ('USD', 'MXN')),
  activo   boolean not null default true,
  orden    int not null default 100,
  actualizado_at timestamptz not null default now()
);
insert into public.servicios (nombre, precio, moneda, orden) values
  ('Descopinado de venado y preparación de hieleras', 1000, 'MXN', 1);

-- Tarifas: estancia por noche (cazador, acompañante, niño) y tramos del venado
update public.tarifas set valores = valores
  || jsonb_build_object('cuota_nino', coalesce(valores -> 'cuota_nino', '100'::jsonb))
  || '{"venado_premium_desde": 200, "venado_pulgada_premium": 150}'::jsonb
where id = 1;

alter table public.especies enable row level security;
alter table public.servicios enable row level security;
create policy especies_admin on public.especies for all to authenticated using (public.es_admin()) with check (public.es_admin());
create policy servicios_admin on public.servicios for all to authenticated using (public.es_admin()) with check (public.es_admin());
grant select, insert, update on public.especies, public.servicios to authenticated;

-- Copia de las tarifas vigentes (cuotas, venado y precios de especies) para
-- guardarla en una reservación o ficha. Las fichas y reservaciones nunca leen
-- el catálogo después de tener su copia.
create or replace function public.tarifas_vigentes()
returns jsonb language sql stable security invoker as $$
  select t.valores || jsonb_build_object('especies', coalesce((
    select jsonb_agg(jsonb_build_object('clave', e.clave, 'nombre', e.nombre, 'ingles', e.ingles,
                                        'tipo', e.tipo, 'categoria', e.categoria, 'precio', e.precio) order by e.orden, e.nombre)
    from public.especies e), '[]'::jsonb))
  from public.tarifas t where t.id = 1
$$;

-- -----------------------------------------------------------------------------
-- Cazadores (clientes). Sin correo. El teléfono, en dígitos, no se repite.
-- -----------------------------------------------------------------------------
create table public.cazadores (
  id         uuid primary key default gen_random_uuid(),
  nombre     text not null check (length(trim(nombre)) between 1 and 80),
  telefono   text not null check (length(regexp_replace(telefono, '\D', '', 'g')) between 7 and 15),
  ciudad     text check (ciudad is null or length(ciudad) <= 80),
  notas      text check (notas is null or length(notas) <= 1000),
  creado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_at  timestamptz not null default now(),
  actualizado_at timestamptz not null default now()
);
create unique index cazadores_telefono on public.cazadores ((regexp_replace(telefono, '\D', '', 'g')));
alter table public.cazadores enable row level security;
create policy cazadores_admin on public.cazadores for all to authenticated using (public.es_admin()) with check (public.es_admin());
grant select, insert, update on public.cazadores to authenticated;

-- -----------------------------------------------------------------------------
-- Reservaciones
--   especies  = [{ "especie": clave, "cantidad": int, "objetivo": octavos|null, "notas": text }]
--               (venado: un renglón por ejemplar, cantidad 1, con su objetivo)
--   servicios = [{ "servicio_id": uuid|null, "nombre": text, "precio": num, "moneda": "USD"|"MXN", "cantidad": num }]
--   otros / descuentos = [{ "concepto": text, "monto": num, "moneda": "USD"|"MXN" }]
--   tarifas   = copia de tarifas_vigentes() al confirmar (null mientras está pendiente)
-- -----------------------------------------------------------------------------
create table public.reservaciones (
  id                 uuid primary key default gen_random_uuid(),
  anio               int not null,
  numero             int not null,
  folio              text not null unique,
  cazador_id         uuid not null references public.cazadores (id) on delete restrict,
  llegada            date not null,
  salida             date not null,
  cazadores          int not null default 1 check (cazadores between 1 and 30),
  acompanantes       int not null default 0 check (acompanantes between 0 and 30),
  ninos              int not null default 0 check (ninos between 0 and 30),
  noches_facturables numeric(4, 1) check (noches_facturables is null or noches_facturables between 0 and 60),
  especies           jsonb not null default '[]'::jsonb check (jsonb_typeof(especies) = 'array'),
  servicios          jsonb not null default '[]'::jsonb check (jsonb_typeof(servicios) = 'array'),
  otros              jsonb not null default '[]'::jsonb check (jsonb_typeof(otros) = 'array'),
  descuentos         jsonb not null default '[]'::jsonb check (jsonb_typeof(descuentos) = 'array'),
  anticipo_acordado  numeric(12, 2) not null default 1500 check (anticipo_acordado >= 0),
  anticipo_moneda    text not null default 'USD' check (anticipo_moneda in ('USD', 'MXN')),
  tarifas            jsonb,
  estatus            text not null default 'pendiente' check (estatus in ('pendiente', 'confirmada', 'reagendada', 'finalizada')),
  confirmada_at      timestamptz,
  finalizada_at      timestamptz,
  cierre_excepcion   text check (cierre_excepcion is null or length(cierre_excepcion) <= 500),
  enlace_token       text unique check (enlace_token is null or enlace_token ~ '^[0-9a-f]{64}$'),
  enlace_creado_at   timestamptz,
  notas_internas     text check (notas_internas is null or length(notas_internas) <= 2000),
  creado_por         uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_at          timestamptz not null default now(),
  actualizado_at     timestamptz not null default now(),
  unique (anio, numero),
  check (salida > llegada)
);
create index reservaciones_llegada on public.reservaciones (llegada);
create index reservaciones_cazador on public.reservaciones (cazador_id);

-- Folio RLL-AAAA-NNN con el año de llegada al crearla; no cambia al reagendar.
create or replace function public.reservaciones_folio()
returns trigger language plpgsql as $$
begin
  new.anio := extract(year from new.llegada)::int;
  perform pg_advisory_xact_lock(hashtext('reservaciones_folio'), new.anio);
  select coalesce(max(numero), 0) + 1 into new.numero from public.reservaciones where anio = new.anio;
  new.folio := format('RLL-%s-%s', new.anio, lpad(new.numero::text, 3, '0'));
  return new;
end $$;
create trigger reservaciones_folio before insert on public.reservaciones
  for each row execute function public.reservaciones_folio();

create table public.reservacion_fechas (
  id             bigint generated always as identity primary key,
  reservacion_id uuid not null references public.reservaciones (id) on delete cascade,
  llegada        date not null,
  salida         date not null,
  cambiado_por   uuid default auth.uid(),
  cambiado_at    timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Términos y condiciones / aviso de privacidad: versiones (nunca se editan)
-- -----------------------------------------------------------------------------
create table public.documentos_legales (
  id         bigint generated always as identity primary key,
  tipo       text not null check (tipo in ('terminos', 'privacidad')),
  texto      text not null check (length(trim(texto)) between 1 and 40000),
  creado_por uuid default auth.uid(),
  creado_at  timestamptz not null default now()
);
alter table public.documentos_legales enable row level security;
create policy documentos_legales_admin_leer on public.documentos_legales for select to authenticated using (public.es_admin());
create policy documentos_legales_admin_crear on public.documentos_legales for insert to authenticated with check (public.es_admin());
grant select, insert on public.documentos_legales to authenticated;

insert into public.documentos_legales (tipo, texto) values ('terminos', $t$1. Disponibilidad y éxito de cacería

En nuestro rancho se ofrece la posibilidad de cazar un venado de acuerdo con sus preferencias, pero en ningún momento se garantiza el éxito de la cacería.

a. En caso de que no se presente la oportunidad de cazar un venado de acuerdo con la categoría contratada, se dará la posibilidad de reagendar la cacería para la misma temporada. En caso de no existir disponibilidad, se reagendará para la siguiente temporada.

b. Si se presenta al cazador la oportunidad de cazar un venado de acuerdo con la categoría contratada y decide no cazarlo, será bajo su responsabilidad y no será candidato a reagendar fecha.

En ambos casos se deberán cubrir nuevamente las cuotas de estancia.

2. Animales impactados

En caso de disparar y que se encuentre sangre o pelo, o se demuestre mediante fotografía y/o video que el animal se encuentra impactado por el proyectil, se considerará como animal cazado sin excepciones.

De no encontrarse el ejemplar, se hará una estimación de la puntuación de acuerdo con el paquete contratado.

3. Especies autorizadas

Está estrictamente prohibida la caza de especies ajenas a las contratadas, incluyendo palomas, jabalíes, conejos, liebres, coyotes, pumas, zorros y demás especies.

4. Especies adicionales

Se podrán cazar especies nativas con costo adicional una vez que finalice la cacería de venado.

5. Servicios adicionales

Cualquier solicitud adicional al servicio contratado será revisada y se manejará con costo extra.

El servicio de descopinado de venado y preparación de hieleras no está incluido en las cuotas de estancia y tendrá un costo adicional de $1,000 MXN.

6. Cancelaciones y reagendamientos

No se aceptan cancelaciones. Se podrá reagendar la cacería, sujeto a disponibilidad.

7. Anticipos y liquidación

Para reservar la cacería se requiere cubrir el anticipo acordado con Rancho Las Lomas.

El saldo deberá liquidarse al terminar la cacería y antes de salir del rancho.

8. Aceptación de términos y condiciones

Al realizar el depósito del anticipo se dan por aceptados los términos y condiciones antes mencionados.

La firma electrónica registrada en el portal documentará expresamente la aceptación de dichos términos y condiciones por parte del cazador.

Propinas

Se agradecen las propinas, las cuales se repartirán entre el personal del rancho.$t$);

-- -----------------------------------------------------------------------------
-- Firmas (evidencia). Las escribe solo la función del portal (llave de servicio).
-- Nunca se borran; una firma deja de valer (invalidada_at) si cambian las
-- condiciones comerciales y se pide otra.
-- -----------------------------------------------------------------------------
create table public.firmas (
  id              uuid primary key default gen_random_uuid(),   -- identificador del documento
  reservacion_id  uuid not null references public.reservaciones (id) on delete restrict,
  nombre          text not null check (length(trim(nombre)) between 1 and 80),
  firmado_at      timestamptz not null default now(),
  ip              text,
  user_agent      text check (user_agent is null or length(user_agent) <= 500),
  terminos_texto  text not null,
  privacidad_texto text,
  datos           jsonb not null,           -- detalles y costos mostrados al firmar
  trazos          jsonb not null,           -- firma manuscrita (trazos en coordenadas del recuadro)
  firma_path      text not null,            -- SVG de la firma en el bucket documentos
  pdf_path        text not null,
  sha256          text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  invalidada_at   timestamptz,
  invalidada_motivo text
);
create unique index firmas_una_vigente on public.firmas (reservacion_id) where invalidada_at is null;
alter table public.firmas enable row level security;
create policy firmas_admin_leer on public.firmas for select to authenticated using (public.es_admin());
grant select on public.firmas to authenticated;

-- Solo se permite marcar una firma como invalidada; lo demás es inalterable.
create or replace function public.firmas_inalterables()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'Las firmas no se borran'; end if;
  if (to_jsonb(new) - 'invalidada_at' - 'invalidada_motivo') <> (to_jsonb(old) - 'invalidada_at' - 'invalidada_motivo')
     or old.invalidada_at is not null then
    raise exception 'Las firmas no se modifican';
  end if;
  return new;
end $$;
create trigger firmas_inalterables before update or delete on public.firmas
  for each row execute function public.firmas_inalterables();

-- Cambios en condiciones comerciales: guarda fechas anteriores e invalida la firma.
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
  if new.tarifas is distinct from old.tarifas and old.tarifas is not null then cambios := cambios || 'tarifas'::text; end if;
  if array_length(cambios, 1) > 0 then
    update public.firmas set invalidada_at = now(), invalidada_motivo = 'Cambio de ' || array_to_string(cambios, ', ')
    where reservacion_id = new.id and invalidada_at is null;
  end if;
  new.actualizado_at := now();
  return new;
end $$;
create trigger reservaciones_cambios before update on public.reservaciones
  for each row execute function public.reservaciones_cambios();

alter table public.reservaciones enable row level security;
alter table public.reservacion_fechas enable row level security;
create policy reservaciones_admin on public.reservaciones for all to authenticated using (public.es_admin()) with check (public.es_admin());
create policy reservacion_fechas_admin on public.reservacion_fechas for select to authenticated using (public.es_admin());
grant select, insert, update, delete on public.reservaciones to authenticated;
grant select on public.reservacion_fechas to authenticated;

-- -----------------------------------------------------------------------------
-- Ficha de salida: vínculo con la reservación, niños, servicios y descuentos.
--   animales gana { "estado": "cazado"|"impactado"|"no_cazado", "objetivo": octavos|null }
--   (sin estado = cazado, como las fichas anteriores)
--   dias_cazador / dias_invitado / dias_nino = noches facturables por persona
--   estado: borrador (no lo ve el cliente) → publicada → finalizada
-- -----------------------------------------------------------------------------
alter table public.fichas_salida
  add column reservacion_id uuid unique references public.reservaciones (id) on delete restrict,
  add column cazadores      int not null default 1 check (cazadores between 1 and 30),
  add column ninos          int not null default 0 check (ninos between 0 and 30),
  add column dias_nino      numeric(4, 1) not null default 0 check (dias_nino between 0 and 60),
  add column servicios      jsonb not null default '[]'::jsonb check (jsonb_typeof(servicios) = 'array'),
  add column descuentos     jsonb not null default '[]'::jsonb check (jsonb_typeof(descuentos) = 'array'),
  add column estado         text not null default 'borrador' check (estado in ('borrador', 'publicada', 'finalizada')),
  add column total_mxn      numeric(12, 2),
  add column saldo_mxn      numeric(12, 2),
  add column finalizada_at  timestamptz;

-- Una ficha finalizada ya no se edita (salvo por la función de cierre).
create or replace function public.fichas_salida_cerrada()
returns trigger language plpgsql as $$
begin
  if old.estado = 'finalizada' and current_setting('rll.cerrando', true) is distinct from 'si' then
    raise exception 'La ficha ya está finalizada';
  end if;
  return new;
end $$;
create trigger fichas_salida_cerrada before update on public.fichas_salida
  for each row execute function public.fichas_salida_cerrada();

-- Genera (o devuelve) la ficha de una reservación. Atómico: dos llamadas al mismo
-- tiempo regresan la misma ficha. Los animales previstos entran como "no_cazado"
-- con su objetivo: no se cobran hasta que el administrador los marque.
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
      cazadores, dias_cazador, invitados, dias_invitado, ninos, dias_nino, animales, servicios, otros, descuentos, tarifas)
  select r.id, c.nombre, r.salida, p_tipo_cambio, p_tc_fuente,
      r.cazadores, v_noches, r.acompanantes, v_noches, r.ninos, v_noches,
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
grant execute on function public.generar_ficha_salida(uuid, numeric, text) to authenticated;

-- Confirmar: congela tarifas (si no las tiene) y crea el enlace privado.
create or replace function public.confirmar_reservacion(p_reservacion uuid)
returns void language plpgsql security invoker as $$
begin
  if not public.es_admin() then raise exception 'Solo administradores' using errcode = '42501'; end if;
  update public.reservaciones set
    estatus = case when estatus = 'pendiente' then 'confirmada' else estatus end,
    confirmada_at = coalesce(confirmada_at, now()),
    tarifas = coalesce(tarifas, public.tarifas_vigentes()),
    enlace_token = coalesce(enlace_token, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')),
    enlace_creado_at = coalesce(enlace_creado_at, now())
  where id = p_reservacion;
end $$;
grant execute on function public.confirmar_reservacion(uuid) to authenticated;

-- Revocar (null) o regenerar el enlace.
create or replace function public.enlace_reservacion(p_reservacion uuid, p_activo boolean)
returns text language plpgsql security invoker as $$
declare v text;
begin
  if not public.es_admin() then raise exception 'Solo administradores' using errcode = '42501'; end if;
  update public.reservaciones set
    enlace_token = case when p_activo then replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') end,
    enlace_creado_at = case when p_activo then now() end
  where id = p_reservacion returning enlace_token into v;
  return v;
end $$;
grant execute on function public.enlace_reservacion(uuid, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- Pagos: registro único del expediente. Se registra una vez; para corregir se
-- anula (con motivo) y se registra otro. clave = idempotencia (doble toque).
-- -----------------------------------------------------------------------------
create table public.pagos (
  id             uuid primary key default gen_random_uuid(),
  clave          uuid not null unique,
  reservacion_id uuid references public.reservaciones (id) on delete restrict,
  ficha_id       uuid references public.fichas_salida (id) on delete restrict,
  fecha          date not null,
  concepto       text not null check (concepto in ('anticipo', 'parcial', 'liquidacion')),
  importe        numeric(12, 2) not null check (importe > 0),
  moneda         text not null check (moneda in ('USD', 'MXN')),
  aplica_a       text not null check (aplica_a in ('USD', 'MXN')),
  tipo_cambio    numeric(10, 4) check (tipo_cambio is null or tipo_cambio > 0),
  metodo         text not null check (metodo in ('transferencia', 'efectivo', 'tarjeta', 'otro')),
  comprobante_path text check (comprobante_path is null or comprobante_path like 'comprobantes/%'),
  notas          text check (notas is null or length(notas) <= 500),
  anulado_at     timestamptz,
  anulado_motivo text check (anulado_motivo is null or length(anulado_motivo) <= 300),
  creado_por     uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_at      timestamptz not null default now(),
  check ((reservacion_id is null) <> (ficha_id is null)),
  check (moneda = aplica_a or tipo_cambio is not null),
  check ((anulado_at is null) = (anulado_motivo is null))
);
create index pagos_reservacion on public.pagos (reservacion_id);
create index pagos_ficha on public.pagos (ficha_id);

-- Un pago de una ficha ligada a reservación se guarda en la reservación (un solo registro).
create or replace function public.pagos_expediente()
returns trigger language plpgsql as $$
declare v uuid;
begin
  if tg_op = 'UPDATE' then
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
create trigger pagos_expediente before insert or update on public.pagos
  for each row execute function public.pagos_expediente();

alter table public.pagos enable row level security;
create policy pagos_admin_leer on public.pagos for select to authenticated using (public.es_admin());
create policy pagos_admin_crear on public.pagos for insert to authenticated with check (public.es_admin());
create policy pagos_admin_anular on public.pagos for update to authenticated using (public.es_admin()) with check (public.es_admin());
grant select, insert, update on public.pagos to authenticated;

-- -----------------------------------------------------------------------------
-- Bitácora de cambios administrativos (reservaciones, pagos, catálogo)
-- -----------------------------------------------------------------------------
create table public.auditoria (
  id        bigint generated always as identity primary key,
  tabla     text not null,
  registro  text not null,
  accion    text not null,
  antes     jsonb,
  despues   jsonb,
  por       uuid default auth.uid(),
  at        timestamptz not null default now()
);
alter table public.auditoria enable row level security;
create policy auditoria_admin on public.auditoria for select to authenticated using (public.es_admin());
grant select on public.auditoria to authenticated;

create or replace function public.auditar()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.auditoria (tabla, registro, accion, antes, despues)
  values (tg_table_name, coalesce(new.id, old.id)::text, lower(tg_op),
          case when tg_op <> 'INSERT' then to_jsonb(old) - 'enlace_token' end,
          case when tg_op <> 'DELETE' then to_jsonb(new) - 'enlace_token' end);
  return coalesce(new, old);
end $$;
create trigger auditar after insert or update or delete on public.reservaciones for each row execute function public.auditar();
create trigger auditar after insert or update on public.pagos for each row execute function public.auditar();
create trigger auditar after insert or update on public.especies for each row execute function public.auditar();
create trigger auditar after insert or update on public.servicios for each row execute function public.auditar();

-- -----------------------------------------------------------------------------
-- Storage: bucket privado "documentos" (comprobantes, firmas, confirmaciones).
-- El admin sube comprobantes y lee todo; firmas y confirmaciones las escribe
-- solo la función del portal. Nada se reemplaza ni se borra.
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('documentos', 'documentos', false, 10485760,
            array['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'image/svg+xml'])
    on conflict (id) do nothing;
    execute $p$create policy documentos_leer_admin on storage.objects for select to authenticated
             using (bucket_id = 'documentos' and public.es_admin())$p$;
    execute $p$create policy documentos_comprobantes_admin on storage.objects for insert to authenticated
             with check (bucket_id = 'documentos' and public.es_admin() and name like 'comprobantes/%'
                         and lower(name) ~ '\.(jpg|jpeg|png|webp|pdf)$')$p$;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Cierre: lo llama la función cerrar-ficha (llave de servicio) después de
-- calcular los saldos con el motor compartido. Con saldo pendiente exige una
-- justificación; nunca marca como liquidada una cuenta con saldo.
-- -----------------------------------------------------------------------------
create or replace function public.finalizar_ficha(p_ficha uuid, p_total_usd numeric, p_total_mxn numeric,
                                                  p_saldo_usd numeric, p_saldo_mxn numeric, p_excepcion text)
returns void language plpgsql security definer set search_path = public as $$
declare v_res uuid;
begin
  if (p_saldo_usd > 0 or p_saldo_mxn > 0) and coalesce(trim(p_excepcion), '') = '' then
    raise exception 'La ficha tiene saldo pendiente: escribe la justificación para cerrarla';
  end if;
  perform set_config('rll.cerrando', 'si', true);
  update public.fichas_salida set estado = 'finalizada', finalizada_at = now(),
         total_usd = p_total_usd, total_mxn = p_total_mxn, saldo_usd = p_saldo_usd, saldo_mxn = p_saldo_mxn,
         actualizado_at = now()
  where id = p_ficha and estado <> 'finalizada'
  returning reservacion_id into v_res;
  if not found then raise exception 'La ficha no existe o ya está finalizada'; end if;
  if v_res is not null then
    update public.reservaciones set estatus = 'finalizada', finalizada_at = now(),
           cierre_excepcion = nullif(trim(coalesce(p_excepcion, '')), '')
    where id = v_res;
  end if;
end $$;
revoke all on function public.finalizar_ficha(uuid, numeric, numeric, numeric, numeric, text) from public, anon, authenticated;
grant execute on function public.finalizar_ficha(uuid, numeric, numeric, numeric, numeric, text) to service_role;
