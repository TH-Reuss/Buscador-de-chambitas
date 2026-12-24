-- Ofertas del Buscador de Chambitas, una fila por oferta y perfil (uso personal).
-- Sin acceso público: RLS activo y sin políticas; solo service_role (la Edge Function).

create table if not exists public.ofertas (
  perfil         text        not null default '',
  id             text        not null,
  datos          jsonb       not null,
  actualizada_en timestamptz not null,
  creada_en      timestamptz not null default now(),
  orden          bigint      generated always as identity,
  primary key (perfil, id)
);

alter table public.ofertas enable row level security;
revoke all on public.ofertas from anon, authenticated;

-- Fecha tolerante: lo que falte o no se pueda leer cuenta como "la más vieja".
create or replace function public.chambitas_ts(t text)
returns timestamptz
language plpgsql
immutable
set search_path = ''
as $$
begin
  return t::timestamptz;
exception when others then
  return '-infinity';
end
$$;

-- Fusión atómica: inserta las nuevas y reemplaza una existente SOLO si la que llega
-- tiene `actualizada_en` más reciente. Nunca borra. Devuelve la lista completa del perfil.
create or replace function public.sincronizar_ofertas(p_perfil text, p_ofertas jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
begin
  if jsonb_typeof(p_ofertas) is distinct from 'array' then
    raise exception 'p_ofertas debe ser un arreglo JSON';
  end if;

  insert into public.ofertas as o (perfil, id, datos, actualizada_en)
  select p_perfil, s.e ->> 'id', s.e, public.chambitas_ts(s.e ->> 'actualizada_en')
  from (
    -- Si la entrada repite un id, vale la copia más reciente.
    select distinct on (t.e ->> 'id') t.e, t.ord
    from jsonb_array_elements(p_ofertas) with ordinality as t(e, ord)
    where coalesce(t.e ->> 'id', '') <> ''
    order by t.e ->> 'id', public.chambitas_ts(t.e ->> 'actualizada_en') desc, t.ord
  ) s
  order by s.ord
  on conflict (perfil, id) do update
    set datos = excluded.datos,
        actualizada_en = excluded.actualizada_en
    where excluded.actualizada_en > o.actualizada_en;

  return coalesce(
    (select jsonb_agg(datos order by orden) from public.ofertas where perfil = p_perfil),
    '[]'::jsonb
  );
end
$$;

revoke execute on function public.sincronizar_ofertas(text, jsonb) from public, anon, authenticated;
revoke execute on function public.chambitas_ts(text) from public, anon, authenticated;
grant execute on function public.sincronizar_ofertas(text, jsonb) to service_role;
grant execute on function public.chambitas_ts(text) to service_role;
grant all on public.ofertas to service_role;
