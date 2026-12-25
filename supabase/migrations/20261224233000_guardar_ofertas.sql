-- Guardado directo de ofertas para el modo "nube" (la base es la única fuente de verdad).
-- Upsert por (perfil, id). A diferencia de sincronizar_ofertas, un timestamp IGUAL también
-- reemplaza: así no se pierden cambios que no tocan actualizada_en (ej. completar la fecha).
-- Un timestamp más viejo nunca pisa uno más nuevo. Devuelve cuántas filas se escribieron.
create or replace function public.guardar_ofertas(p_perfil text, p_ofertas jsonb)
returns integer language plpgsql set search_path = '' as $$
declare n integer;
begin
  if jsonb_typeof(p_ofertas) is distinct from 'array' then
    raise exception 'p_ofertas debe ser un arreglo JSON';
  end if;
  insert into public.ofertas as o (perfil, id, datos, actualizada_en)
  select p_perfil, s.e ->> 'id', s.e, public.chambitas_ts(s.e ->> 'actualizada_en')
  from (
    select distinct on (t.e ->> 'id') t.e, t.ord
    from jsonb_array_elements(p_ofertas) with ordinality as t(e, ord)
    where coalesce(t.e ->> 'id', '') <> ''
    order by t.e ->> 'id', public.chambitas_ts(t.e ->> 'actualizada_en') desc, t.ord desc
  ) s
  order by s.ord
  on conflict (perfil, id) do update
    set datos = excluded.datos, actualizada_en = excluded.actualizada_en
    where excluded.actualizada_en >= o.actualizada_en;
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public.guardar_ofertas(text, jsonb) from public, anon, authenticated;
grant execute on function public.guardar_ofertas(text, jsonb) to service_role;
