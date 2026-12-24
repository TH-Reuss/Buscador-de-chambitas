// Edge Function "chambitas": API de sincronización del Buscador de Chambitas (uso personal).
// Autenticación propia: header `x-api-key` = secret CHAMBITAS_SYNC_KEY (no requiere JWT).
//   POST /chambitas/ofertas            {perfil?, ofertas: Oferta[]} → {ofertas} fusionadas (atómico, en Postgres)
//   GET  /chambitas/perfil?nombre=X    → YAML del perfil + Last-Modified (404 si no existe)
//   PUT  /chambitas/perfil?nombre=X    cuerpo = YAML → lo guarda en Storage (bucket "chambitas")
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
const BUCKET = 'chambitas';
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

function archivoPerfil(nombre: string): string {
  return nombre ? `profile.${nombre}.yaml` : 'profile.yaml';
}

async function storage(metodo: string, ruta: string, cuerpo?: string): Promise<Response> {
  const headers: Record<string, string> = { apikey: CLAVE_SERVICIO, Authorization: `Bearer ${CLAVE_SERVICIO}` };
  let url = `${URL_PROYECTO}/storage/v1/object/authenticated/${BUCKET}/${ruta}`;
  if (metodo === 'POST') {
    url = `${URL_PROYECTO}/storage/v1/object/${BUCKET}/${ruta}`;
    headers['Content-Type'] = 'text/yaml';
    headers['x-upsert'] = 'true';
  }
  return fetch(url, { method: metodo, headers, body: cuerpo });
}

Deno.serve(async (req) => {
  if (!claveOk(req.headers.get('x-api-key'))) return json({ error: 'no autorizado' }, 401);

  const url = new URL(req.url);
  const ruta = url.pathname.replace(/^.*\/chambitas/, '') || '/';

  try {
    if (ruta === '/ofertas' && req.method === 'POST') {
      const cuerpo = await req.json().catch(() => null);
      const perfil = typeof cuerpo?.perfil === 'string' ? cuerpo.perfil : '';
      if (!NOMBRE_VALIDO.test(perfil)) return json({ error: 'perfil inválido' }, 400);
      if (!Array.isArray(cuerpo?.ofertas)) return json({ error: 'ofertas debe ser un arreglo' }, 400);
      const { data, error } = await admin.rpc('sincronizar_ofertas', { p_perfil: perfil, p_ofertas: cuerpo.ofertas });
      if (error) return json({ error: `base de datos: ${error.message}` }, 500);
      return json({ ofertas: data ?? [] });
    }

    if (ruta === '/perfil') {
      const nombre = url.searchParams.get('nombre') ?? '';
      if (!NOMBRE_VALIDO.test(nombre)) return json({ error: 'nombre inválido' }, 400);
      const archivo = archivoPerfil(nombre);

      if (req.method === 'GET') {
        const res = await storage('GET', archivo);
        // Storage responde 400 con statusCode "404" en el cuerpo cuando el objeto no existe;
        // cualquier otro 400 es un error real y no se disfraza de "no existe".
        if (res.status === 404) return json({ error: 'no existe' }, 404);
        if (res.status === 400) {
          const cuerpo = await res.text();
          if (/"statusCode"\s*:\s*"?404/.test(cuerpo) || /not.?found/i.test(cuerpo)) return json({ error: 'no existe' }, 404);
          return json({ error: 'storage HTTP 400' }, 502);
        }
        if (!res.ok) return json({ error: `storage HTTP ${res.status}` }, 502);
        const headers: Record<string, string> = { 'Content-Type': 'text/yaml; charset=utf-8' };
        const lm = res.headers.get('last-modified');
        if (lm) headers['Last-Modified'] = lm;
        return new Response(await res.text(), { status: 200, headers });
      }

      if (req.method === 'PUT') {
        const res = await storage('POST', archivo, await req.text());
        if (!res.ok) return json({ error: `storage HTTP ${res.status}` }, 502);
        return json({ ok: true });
      }
    }

    return json({ error: 'ruta no encontrada' }, 404);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
