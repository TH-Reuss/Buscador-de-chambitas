// Edge Function "chambitas": API de sincronización del Buscador de Chambitas (uso personal).
// Autenticación propia: header `x-api-key` = secret CHAMBITAS_SYNC_KEY (no requiere JWT).
//   GET  /chambitas/ofertas?perfil=X   → {ofertas} todas las del perfil (modo nube)
//   PUT  /chambitas/ofertas            {perfil?, ofertas: Oferta[]} → {guardadas} upsert por id (modo nube)
//   POST /chambitas/ofertas            {perfil?, ofertas: Oferta[]} → {ofertas} fusionadas (migración/sincronización)
//   GET  /chambitas/perfil?nombre=X    → YAML del perfil + Last-Modified (404 si no existe)
//   PUT  /chambitas/perfil?nombre=X    cuerpo = YAML → lo guarda en la tabla perfiles
//   GET  /chambitas/perfiles           → {perfiles} nombres de los perfiles guardados, ordenados
import { createClient } from 'npm:@supabase/supabase-js@2';

const URL_PROYECTO = Deno.env.get('SUPABASE_URL')!;
const CLAVE_SERVICIO = (() => {
  try {
    return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default as string;
  } catch {
    return undefined;
  }
})() ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const CLAVE_API = Deno.env.get('CHAMBITAS_SYNC_KEY') ?? '';
const NOMBRE_VALIDO = /^[a-z0-9_-]{0,40}$/;

const admin = createClient(URL_PROYECTO, CLAVE_SERVICIO, { auth: { persistSession: false } });

function json(cuerpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(cuerpo), { status, headers: { 'Content-Type': 'application/json' } });
}

// Comparación en tiempo constante (no filtra cuántos caracteres coinciden).
function claveOk(recibida: string | null): boolean {
  if (!CLAVE_API || !recibida) return false;
  const a = new TextEncoder().encode(recibida);
  const b = new TextEncoder().encode(CLAVE_API);
  let dif = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) dif |= (a[i] ?? 0) ^ b[i];
  return dif === 0;
}

Deno.serve(async (req) => {
  if (!claveOk(req.headers.get('x-api-key'))) return json({ error: 'no autorizado' }, 401);

  const url = new URL(req.url);
  const ruta = url.pathname.replace(/^.*\/chambitas/, '') || '/';

  try {
    if (ruta === '/ofertas' && req.method === 'GET') {
      const perfil = url.searchParams.get('perfil') ?? '';
      if (!NOMBRE_VALIDO.test(perfil)) return json({ error: 'perfil inválido' }, 400);
      // PostgREST corta en 1000 filas por consulta: se pide por páginas.
      const ofertas: unknown[] = [];
      const PAGINA = 1000;
      for (let desde = 0; ; desde += PAGINA) {
        const { data, error } = await admin
          .from('ofertas').select('datos').eq('perfil', perfil).order('orden').range(desde, desde + PAGINA - 1);
        if (error) return json({ error: `base de datos: ${error.message}` }, 500);
        ofertas.push(...(data ?? []).map((f) => f.datos));
        if (!data || data.length < PAGINA) break;
      }
      return json({ ofertas });
    }

    if (ruta === '/ofertas' && req.method === 'PUT') {
      const cuerpo = await req.json().catch(() => null);
      const perfil = typeof cuerpo?.perfil === 'string' ? cuerpo.perfil : '';
      if (!NOMBRE_VALIDO.test(perfil)) return json({ error: 'perfil inválido' }, 400);
      if (!Array.isArray(cuerpo?.ofertas)) return json({ error: 'ofertas debe ser un arreglo' }, 400);
      const { data, error } = await admin.rpc('guardar_ofertas', { p_perfil: perfil, p_ofertas: cuerpo.ofertas });
      if (error) return json({ error: `base de datos: ${error.message}` }, 500);
      return json({ guardadas: data ?? 0 });
    }

    if (ruta === '/ofertas' && req.method === 'POST') {
      const cuerpo = await req.json().catch(() => null);
      const perfil = typeof cuerpo?.perfil === 'string' ? cuerpo.perfil : '';
      if (!NOMBRE_VALIDO.test(perfil)) return json({ error: 'perfil inválido' }, 400);
      if (!Array.isArray(cuerpo?.ofertas)) return json({ error: 'ofertas debe ser un arreglo' }, 400);
      const { data, error } = await admin.rpc('sincronizar_ofertas', { p_perfil: perfil, p_ofertas: cuerpo.ofertas });
      if (error) return json({ error: `base de datos: ${error.message}` }, 500);
      return json({ ofertas: data ?? [] });
    }

    if (ruta === '/perfiles' && req.method === 'GET') {
      const { data, error } = await admin.from('perfiles').select('nombre').order('nombre');
      if (error) return json({ error: `base de datos: ${error.message}` }, 500);
      return json({ perfiles: (data ?? []).map((f) => f.nombre) });
    }

    if (ruta === '/perfil') {
      const nombre = url.searchParams.get('nombre') ?? '';
      if (!NOMBRE_VALIDO.test(nombre)) return json({ error: 'nombre inválido' }, 400);

      if (req.method === 'GET') {
        const { data, error } = await admin.from('perfiles').select('contenido, modificado_en').eq('nombre', nombre).maybeSingle();
        if (error) return json({ error: `base de datos: ${error.message}` }, 500);
        if (!data) return json({ error: 'no existe' }, 404);
        return new Response(data.contenido, {
          status: 200,
          headers: { 'Content-Type': 'text/yaml; charset=utf-8', 'Last-Modified': new Date(data.modificado_en).toUTCString() },
        });
      }

      if (req.method === 'PUT') {
        const { error } = await admin
          .from('perfiles')
          .upsert({ nombre, contenido: await req.text(), modificado_en: new Date().toISOString() });
        if (error) return json({ error: `base de datos: ${error.message}` }, 500);
        return json({ ok: true });
      }
    }

    return json({ error: 'ruta no encontrada' }, 404);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
