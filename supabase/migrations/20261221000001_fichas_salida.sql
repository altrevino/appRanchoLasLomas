-- =============================================================================
-- Fichas de salida (cuenta del cazador al irse) y tarifas. SOLO ADMIN.
-- =============================================================================
-- Montos en dólares (USD) salvo los que indican su moneda. La app calcula los
-- totales y los guarda aquí para la lista; la ficha guarda una copia de las
-- tarifas con que se hizo, para que un cambio de precios no la altere.

create table public.tarifas (
  id              int primary key default 1 check (id = 1),
  valores         jsonb not null,
  actualizado_por uuid references public.perfiles (id) on delete set null,
  actualizado_at  timestamptz not null default now()
);
insert into public.tarifas (id, valores) values (1, '{
  "cuota_cazador": 150,
  "cuota_invitado": 175,
  "venado_base": 3000,
  "venado_base_hasta": 140,
  "venado_pulgada": 100,
  "borrego_rojo_irani": 3500,
  "oryx_cimitarra": 3500
}'::jsonb);
alter table public.tarifas enable row level security;
create policy tarifas_admin on public.tarifas for all to authenticated
  using (public.es_admin()) with check (public.es_admin());
grant select, insert, update on public.tarifas to authenticated;

-- animales = [{ "especie": "venado"|"borrego_rojo_irani"|"oryx_cimitarra",
--               "medicion_id": uuid|null, "puntuacion": octavos|null, "precio": usd }]
-- otros    = [{ "concepto": text, "monto": numeric, "moneda": "USD"|"MXN" }]
create table public.fichas_salida (
  id               uuid primary key default gen_random_uuid(),
  folio            int generated always as identity unique,
  cazador          text not null check (length(trim(cazador)) between 1 and 80),
  fecha            date not null,
  tipo_cambio      numeric(10, 4) not null check (tipo_cambio > 0),
  tc_fuente        text check (tc_fuente is null or length(tc_fuente) <= 120),
  dias_cazador     numeric(4, 1) not null default 0 check (dias_cazador between 0 and 60),
  invitados        int not null default 0 check (invitados between 0 and 30),
  dias_invitado    numeric(4, 1) not null default 0 check (dias_invitado between 0 and 60),
  animales         jsonb not null default '[]'::jsonb check (jsonb_typeof(animales) = 'array'),
  otros            jsonb not null default '[]'::jsonb check (jsonb_typeof(otros) = 'array'),
  anticipo         numeric(12, 2) not null default 0 check (anticipo >= 0),
  anticipo_moneda  text not null default 'MXN' check (anticipo_moneda in ('MXN', 'USD')),
  notas            text check (notas is null or length(notas) <= 1000),
  tarifas          jsonb not null,
  total_usd        numeric(12, 2),
  saldo_usd        numeric(12, 2),
  creado_por       uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_at        timestamptz not null default now(),
  actualizado_at   timestamptz not null default now()
);
create index fichas_salida_fecha on public.fichas_salida (fecha desc);
alter table public.fichas_salida enable row level security;
create policy fichas_salida_admin on public.fichas_salida for all to authenticated
  using (public.es_admin()) with check (public.es_admin());
grant select, insert, update, delete on public.fichas_salida to authenticated;
