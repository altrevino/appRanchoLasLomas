-- =============================================================================
-- Estimador B&C mediante IA. SOLO ADMIN.
-- =============================================================================
-- Capas separadas:
--   estimacion_corridas_ia   respuesta original de la IA (no se edita)
--   estimacion_anotaciones   versiones de marcas por foto (IA o usuario; no se editan, se agregan)
--   estimacion_resultados    cálculo determinista guardado (no se edita)
-- Una estimación vinculada a su ficha física conserva su resultado original:
-- estimaciones.resultado_original_id se fija una vez y ya no cambia.
-- Las fotos van en Storage bajo fotos/mediciones/estimaciones/, que ya es solo admin.

create table public.calibracion_referencias (
  clave          text primary key check (clave ~ '^[a-z0-9_]{2,40}$'),
  nombre         text not null check (length(trim(nombre)) between 1 and 80),
  tipo           text not null check (tipo in ('oreja_largo', 'orejas_puntas', 'ojos')),
  pulgadas       numeric(6, 3) not null check (pulgadas > 0 and pulgadas < 100),
  desviacion     numeric(6, 3) not null check (desviacion > 0 and desviacion < 50),
  perspectivas   text[] not null,
  validada       boolean not null default false,
  activa         boolean not null default true,
  actualizado_at timestamptz not null default now()
);
insert into public.calibracion_referencias (clave, nombre, tipo, pulgadas, desviacion, perspectivas) values
  ('oreja_largo', 'Largo de oreja (base a punta)', 'oreja_largo', 6.5, 0.75, '{frontal,lateral_derecha,lateral_izquierda,oblicua}'),
  ('orejas_puntas', 'Separación entre puntas de orejas (postura alerta)', 'orejas_puntas', 16, 2, '{frontal}');

create table public.estimaciones (
  id                    uuid primary key default gen_random_uuid(),
  folio                 int generated always as identity unique,
  titulo                text not null check (length(trim(titulo)) between 1 and 80),
  macho_id              uuid references public.machos (id) on delete set null,
  medicion_id           uuid references public.mediciones (id) on delete set null,
  -- Ejemplar del juego de referencia (EJ01...), para el banco de pruebas.
  ejemplar_ref          text check (ejemplar_ref is null or ejemplar_ref ~ '^EJ[0-9]{2}$'),
  notas                 text check (notas is null or length(notas) <= 1000),
  resultado_original_id bigint,
  creado_por            uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_at             timestamptz not null default now(),
  actualizado_at        timestamptz not null default now()
);

create table public.estimacion_fotos (
  id            uuid primary key default gen_random_uuid(),
  estimacion_id uuid not null references public.estimaciones (id) on delete cascade,
  path          text not null unique check (path like 'mediciones/estimaciones/%'),
  ancho         int not null check (ancho between 1 and 10000),
  alto          int not null check (alto between 1 and 10000),
  orden         int not null default 0,
  creado_at     timestamptz not null default now()
);
create index estimacion_fotos_estimacion on public.estimacion_fotos (estimacion_id, orden);

create table public.estimacion_corridas_ia (
  id              bigint generated always as identity primary key,
  estimacion_id   uuid not null references public.estimaciones (id) on delete cascade,
  proveedor       text not null,
  modelo          text not null,
  modelo_servido  text,
  version_prompt  text not null,
  version_esquema text not null,
  esfuerzo        text,
  -- ids de estimacion_fotos en el orden en que se mandaron
  fotos           uuid[] not null,
  respuesta       jsonb,
  uso             jsonb,
  duracion_ms     int,
  error           text,
  creado_por      uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_at       timestamptz not null default now()
);
create index estimacion_corridas_estimacion on public.estimacion_corridas_ia (estimacion_id, creado_at desc);

create table public.estimacion_anotaciones (
  id                 bigint generated always as identity primary key,
  estimacion_id      uuid not null references public.estimaciones (id) on delete cascade,
  foto_id            uuid not null references public.estimacion_fotos (id) on delete cascade,
  corrida_id         bigint references public.estimacion_corridas_ia (id) on delete set null,
  origen             text not null check (origen in ('ia', 'usuario')),
  perspectiva        text not null check (perspectiva in ('frontal', 'lateral_derecha', 'lateral_izquierda', 'oblicua', 'otra')),
  perspectiva_origen text not null check (perspectiva_origen in ('ia', 'usuario')),
  marcas             jsonb not null check (jsonb_typeof(marcas) = 'array'),
  -- { medida_conocida: { pulgadas, tolerancia, descripcion } | null, referencias: [clave...] }
  calibracion        jsonb not null default '{}'::jsonb check (jsonb_typeof(calibracion) = 'object'),
  creado_por         uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_at          timestamptz not null default now()
);
create index estimacion_anotaciones_foto on public.estimacion_anotaciones (foto_id, id desc);

create table public.estimacion_resultados (
  id             bigint generated always as identity primary key,
  estimacion_id  uuid not null references public.estimaciones (id) on delete cascade,
  algoritmo      text not null,
  config         jsonb not null,
  -- ids de estimacion_anotaciones usadas, escalas por foto y referencias anatómicas vigentes
  anotaciones    bigint[] not null,
  escalas        jsonb not null,
  referencias    jsonb not null,
  componentes    jsonb not null check (jsonb_typeof(componentes) = 'array'),
  faltantes      text[] not null default '{}',
  bruta          int not null check (bruta between 0 and 4000),
  bruta_min      numeric(7, 3) not null,
  bruta_max      numeric(7, 3) not null,
  incompleta     boolean not null,
  creado_por     uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_at      timestamptz not null default now()
);
create index estimacion_resultados_estimacion on public.estimacion_resultados (estimacion_id, id desc);

alter table public.estimaciones
  add constraint estimaciones_resultado_original_fk foreign key (resultado_original_id) references public.estimacion_resultados (id);

-- El resultado original se fija una sola vez, y debe ser de la misma estimación.
create or replace function public.estimaciones_proteger_original() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and old.resultado_original_id is not null
     and new.resultado_original_id is distinct from old.resultado_original_id then
    raise exception 'El resultado original de una estimación no se puede cambiar';
  end if;
  if new.resultado_original_id is not null and not exists (
    select 1 from public.estimacion_resultados r where r.id = new.resultado_original_id and r.estimacion_id = new.id
  ) then
    raise exception 'El resultado original debe ser de esta estimación';
  end if;
  new.actualizado_at := now();
  return new;
end $$;
create trigger estimaciones_proteger_original before insert or update on public.estimaciones
  for each row execute function public.estimaciones_proteger_original();

-- Solo admin. Corridas, anotaciones y resultados: se agregan y se leen, nunca se editan.
alter table public.calibracion_referencias enable row level security;
alter table public.estimaciones enable row level security;
alter table public.estimacion_fotos enable row level security;
alter table public.estimacion_corridas_ia enable row level security;
alter table public.estimacion_anotaciones enable row level security;
alter table public.estimacion_resultados enable row level security;

create policy calibracion_referencias_admin on public.calibracion_referencias for all to authenticated
  using (public.es_admin()) with check (public.es_admin());
create policy estimaciones_admin on public.estimaciones for all to authenticated
  using (public.es_admin()) with check (public.es_admin());
create policy estimacion_fotos_admin on public.estimacion_fotos for all to authenticated
  using (public.es_admin()) with check (public.es_admin());

create policy estimacion_corridas_leer on public.estimacion_corridas_ia for select to authenticated using (public.es_admin());
create policy estimacion_corridas_agregar on public.estimacion_corridas_ia for insert to authenticated with check (public.es_admin());
create policy estimacion_anotaciones_leer on public.estimacion_anotaciones for select to authenticated using (public.es_admin());
create policy estimacion_anotaciones_agregar on public.estimacion_anotaciones for insert to authenticated with check (public.es_admin());
create policy estimacion_resultados_leer on public.estimacion_resultados for select to authenticated using (public.es_admin());
create policy estimacion_resultados_agregar on public.estimacion_resultados for insert to authenticated with check (public.es_admin());

grant select, insert, update on public.calibracion_referencias to authenticated;
grant select, insert, update, delete on public.estimaciones, public.estimacion_fotos to authenticated;
grant select, insert on public.estimacion_corridas_ia, public.estimacion_anotaciones, public.estimacion_resultados to authenticated;
