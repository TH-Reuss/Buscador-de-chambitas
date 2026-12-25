-- Perfiles (profile*.yaml) del Buscador de Chambitas, uso personal.
-- Un perfil por nombre ('' = profile.yaml). Solo la Edge Function (service_role) accede.
create table if not exists public.perfiles (
  nombre text primary key,
  contenido text not null,
  modificado_en timestamptz not null default now()
);

alter table public.perfiles enable row level security;
revoke all on public.perfiles from anon, authenticated;
grant all on public.perfiles to service_role;
