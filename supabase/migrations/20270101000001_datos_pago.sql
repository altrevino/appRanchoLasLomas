-- Datos para el pago que ve el cliente en su enlace y en su PDF.
-- Una sola fila (id = 1). Solo el administrador la lee y la edita; el portal
-- la lee con la llave de servicio. Los datos se capturan desde la app, no aquí.
create table public.datos_pago (
  id             int primary key default 1 check (id = 1),
  banco          text not null check (length(banco) between 1 and 60),
  titular        text not null check (length(titular) between 1 and 120),
  clabe          text not null check (clabe ~ '^[0-9]{18}$'),
  cuenta         text check (cuenta is null or cuenta ~ '^[0-9]{6,20}$'),
  notas          text check (notas is null or length(notas) <= 300),
  actualizado_at timestamptz not null default now(),
  actualizado_por uuid references public.perfiles (id) on delete set null default auth.uid()
);
alter table public.datos_pago enable row level security;
create policy datos_pago_admin on public.datos_pago for all to authenticated using (public.es_admin()) with check (public.es_admin());
grant select, insert, update on public.datos_pago to authenticated;
create trigger auditar after insert or update on public.datos_pago for each row execute function public.auditar();
