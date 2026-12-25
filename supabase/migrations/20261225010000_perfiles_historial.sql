-- Historial de perfiles: copia del contenido anterior cada vez que el conector MCP guarda un perfil.
-- Solo la Edge Function (service_role) accede.
create table if not exists public.perfiles_historial (
  id bigint generated always as identity primary key,
  nombre text not null,
  contenido text not null,
  guardado_en timestamptz not null default now()
);

create index if not exists perfiles_historial_nombre_guardado_idx
  on public.perfiles_historial (nombre, guardado_en desc);

alter table public.perfiles_historial enable row level security;
revoke all on public.perfiles_historial from anon, authenticated;
grant all on public.perfiles_historial to service_role;
