// Edge Function "chambitas-mcp": conector MCP de SOLO LECTURA para la app de Claude (uso personal).
// Expone la herramienta `buscar_ofertas` sobre las ofertas guardadas en la tabla `ofertas`.
// Autenticación propia: header `x-api-key` = secret CHAMBITAS_MCP_KEY (no requiere JWT; desplegar con
// --no-verify-jwt). Es una clave distinta de CHAMBITAS_SYNC_KEY y nunca se acepta en la URL.
import { createMcpHandler, McpServer } from 'npm:@modelcontextprotocol/server@^2.0.0';
import { z } from 'npm:zod@^4.3.6';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { filtrarOfertas } from '../_shared/filtros.ts';

const URL_PROYECTO = Deno.env.get('SUPABASE_URL')!;
const CLAVE_SERVICIO = (() => {
  try {
    return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default as string;
  } catch {
    return undefined;
  }
})() ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const CLAVE_MCP = Deno.env.get('CHAMBITAS_MCP_KEY') ?? '';
const NOMBRE_VALIDO = /^[a-z0-9_-]{0,40}$/;

const admin = createClient(URL_PROYECTO, CLAVE_SERVICIO, { auth: { persistSession: false } });

function json(cuerpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(cuerpo), { status, headers: { 'Content-Type': 'application/json' } });
}

// Comparación en tiempo constante (no filtra cuántos caracteres coinciden). Sin secret → siempre false.
function claveOk(recibida: string | null): boolean {
  if (!CLAVE_MCP || !recibida) return false;
  const a = new TextEncoder().encode(recibida);
  const b = new TextEncoder().encode(CLAVE_MCP);
  let dif = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) dif |= (a[i] ?? 0) ^ b[i];
  return dif === 0;
}

// PostgREST corta en 1000 filas por consulta: se pide por páginas.
async function cargarOfertas(perfil: string): Promise<Record<string, unknown>[]> {
  const ofertas: Record<string, unknown>[] = [];
  const PAGINA = 1000;
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await admin
      .from('ofertas').select('datos').eq('perfil', perfil).order('orden').range(desde, desde + PAGINA - 1);
    if (error) throw new Error('no pude leer las ofertas de la base de datos');
    ofertas.push(...(data ?? []).map((f) => f.datos as Record<string, unknown>));
    if (!data || data.length < PAGINA) break;
  }
  return ofertas;
}

const DESCRIPCION =
  'Busca en las ofertas de trabajo GUARDADAS del usuario en Buscador de Chambitas: reúne las ofertas de todos los ' +
  'portales chilenos que ese programa rastrea (Get on Board, LinkedIn, Computrabajo, Laborum, beBee, Trabajando, ' +
  'Trabajo.org, ChileTrabajos), ya puntuadas según su perfil y con su estado (nueva, guardada, postulada, descartada). ' +
  'Úsala de preferencia sobre las herramientas de un solo portal cuando el usuario pregunte por SUS ofertas ' +
  '(ofertas nuevas, publicadas hoy, mejores calces, a cuáles postuló). Es de solo lectura. Sin filtros devuelve las ' +
  'ofertas nuevas con mejor puntaje. Devuelve JSON con resumen, total (antes del límite) y ofertas.';

const entrada = z.object({
  estados: z.array(z.enum(['nueva', 'guardada', 'postulada', 'descartada', 'todos'])).min(1).optional()
    .describe('Estados a incluir. Por defecto solo "nueva"; "todos" incluye todos los estados.'),
  texto: z.string().min(1).max(200).optional()
    .describe('Palabras que deben aparecer todas (sin importar mayúsculas ni tildes) en título, empresa, descripción o ubicación.'),
  fuentes: z.array(z.string().min(1).max(40)).min(1).max(10).optional()
    .describe('Portales: getonboard, linkedin, computrabajo, laborum, bebee, trabajando, trabajoorg, chiletrabajos.'),
  remoto: z.boolean().optional().describe('true = solo ofertas remotas.'),
  min_puntaje: z.number().min(0).optional().describe('Puntaje mínimo de calce con el perfil.'),
  publicadas_dias: z.number().int().min(1).max(3650).optional()
    .describe('Solo ofertas publicadas en los últimos N días (1 = hoy). Las sin fecha de publicación no entran.'),
  horas: z.number().positive().max(100000).optional()
    .describe('Solo ofertas que el buscador encontró en las últimas N horas.'),
  limite: z.number().int().min(1).max(100).default(20).describe('Máximo de ofertas a devolver (1 a 100, por defecto 20).'),
  perfil: z.string().regex(NOMBRE_VALIDO).default('').describe('Perfil del usuario; vacío = el perfil por defecto.'),
});

const handler = createMcpHandler(() => {
  const server = new McpServer({ name: 'chambitas', version: '0.1.0' });

  server.registerTool(
    'buscar_ofertas',
    {
      title: 'Buscar ofertas guardadas',
      description: DESCRIPCION,
      inputSchema: entrada,
      annotations: { readOnlyHint: true },
    },
    async ({ perfil, ...filtros }) => {
      try {
        const ofertas = await cargarOfertas(perfil);
        const { resumen, total, ofertas: encontradas } = filtrarOfertas(ofertas, filtros);
        return { content: [{ type: 'text' as const, text: JSON.stringify({ resumen, total, ofertas: encontradas }) }] };
      } catch (e) {
        // Mensaje en español, sin stack ni claves.
        const mensaje = e instanceof Error ? e.message : 'error desconocido';
        return { isError: true, content: [{ type: 'text' as const, text: `No pude buscar ofertas: ${mensaje}` }] };
      }
    }
  );

  return server;
});

Deno.serve((req) => {
  if (!claveOk(req.headers.get('x-api-key'))) return json({ error: 'no autorizado' }, 401);
  return handler.fetch(req);
});
