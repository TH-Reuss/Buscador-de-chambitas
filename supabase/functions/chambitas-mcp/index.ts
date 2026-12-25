// Edge Function "chambitas-mcp": conector MCP para la app de Claude (uso personal).
// Herramientas: `buscar_ofertas` y `ver_perfil` (lectura); `guardar_perfil` y `cambiar_estado` (escritura:
// la clave permite modificar el perfil —con copia previa en `perfiles_historial`— y el estado de las ofertas).
// Autenticación propia: `Authorization: Bearer <clave>` o `x-api-key` = secret CHAMBITAS_MCP_KEY (no requiere JWT; desplegar con
// --no-verify-jwt). Es una clave distinta de CHAMBITAS_SYNC_KEY y nunca se acepta en la URL.
import { createMcpHandler, McpServer } from 'npm:@modelcontextprotocol/server@^2.0.0';
import { z } from 'npm:zod@^4.3.6';
import { createClient } from 'npm:@supabase/supabase-js@2';
import yaml from 'npm:js-yaml@4';
import { filtrarOfertas } from '../_shared/filtros.ts';
import { aplicarEstado, resumenCambiosPerfil, validarPerfil } from '../_shared/acciones.ts';
import { claveRecibida, claveValida } from '../_shared/auth.ts';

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
const MAX_YAML = 100 * 1024; // bytes

const admin = createClient(URL_PROYECTO, CLAVE_SERVICIO, { auth: { persistSession: false } });

function json(cuerpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(cuerpo), { status, headers: { 'Content-Type': 'application/json' } });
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
  '(ofertas nuevas, publicadas hoy, mejores calces, a cuáles postuló). Esta herramienta solo lee. Sin filtros devuelve las ' +
  'ofertas nuevas con mejor puntaje. Devuelve JSON con resumen, total (antes del límite) y ofertas; cada oferta ' +
  'trae su `id`, que se usa con cambiar_estado.';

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

const perfilEntrada = z.string().regex(NOMBRE_VALIDO).default('').describe('Perfil del usuario; vacío = el perfil por defecto.');

type Resultado = { content: { type: 'text'; text: string }[]; isError?: boolean };
const ok = (cuerpo: unknown): Resultado => ({ content: [{ type: 'text', text: JSON.stringify(cuerpo) }] });
// Mensaje en español, sin stack ni claves.
const fallo = (prefijo: string, e: unknown): Resultado => ({
  isError: true,
  content: [{ type: 'text', text: `${prefijo}: ${e instanceof Error ? e.message : 'error desconocido'}` }],
});

async function leerPerfil(nombre: string): Promise<{ contenido: string; modificado_en: string } | null> {
  const { data, error } = await admin.from('perfiles').select('contenido, modificado_en').eq('nombre', nombre).maybeSingle();
  if (error) throw new Error('no pude leer el perfil de la base de datos');
  return data;
}

const handler = createMcpHandler(() => {
  const server = new McpServer({ name: 'chambitas', version: '0.2.0' });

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
        return fallo('No pude buscar ofertas', e);
      }
    }
  );

  server.registerTool(
    'ver_perfil',
    {
      title: 'Ver perfil de búsqueda',
      description:
        'Devuelve el perfil de búsqueda del usuario (el YAML que guía qué ofertas se buscan y cómo se puntúan) y ' +
        'cuándo se modificó por última vez. Llámala siempre antes de guardar_perfil. Solo lee.',
      inputSchema: z.object({ perfil: perfilEntrada }),
      annotations: { readOnlyHint: true },
    },
    async ({ perfil }) => {
      try {
        const fila = await leerPerfil(perfil);
        if (!fila) return { isError: true, content: [{ type: 'text' as const, text: `El perfil "${perfil || 'por defecto'}" no existe todavía.` }] };
        return ok({ nombre: perfil, modificado_en: fila.modificado_en, yaml: fila.contenido });
      } catch (e) {
        return fallo('No pude ver el perfil', e);
      }
    }
  );

  server.registerTool(
    'guardar_perfil',
    {
      title: 'Guardar perfil de búsqueda',
      description:
        'REEMPLAZA el perfil de búsqueda del usuario por el YAML completo que le pases. Antes de usarla: (1) llama a ' +
        'ver_perfil; (2) cambia solo lo que el usuario pidió, conservando el resto tal cual; (3) muéstrale los cambios ' +
        'que harás; (4) llama a guardar_perfil SOLO después de que el usuario confirme explícitamente. El perfil anterior ' +
        'queda respaldado en el historial. El YAML debe ser un mapa; busquedas, skills y evitar deben ser listas. Máximo 100 KB.',
      inputSchema: z.object({
        perfil: perfilEntrada,
        yaml: z.string().min(1).describe('Contenido YAML COMPLETO del perfil (no solo los cambios).'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ perfil, yaml: texto }) => {
      try {
        if (new TextEncoder().encode(texto).length > MAX_YAML) throw new Error('el YAML supera los 100 KB');
        let bruto: unknown;
        try {
          bruto = yaml.load(texto);
        } catch (e) {
          throw new Error(`El YAML del perfil no es válido: ${e instanceof Error ? e.message.split('\n')[0] : 'error de sintaxis'}`);
        }
        validarPerfil(bruto);
        const previo = await leerPerfil(perfil);
        if (previo) {
          const { error } = await admin.from('perfiles_historial').insert({ nombre: perfil, contenido: previo.contenido });
          if (error) throw new Error('no pude respaldar el perfil anterior; no se guardó nada');
        }
        const { error } = await admin.from('perfiles').upsert({ nombre: perfil, contenido: texto, modificado_en: new Date().toISOString() });
        if (error) throw new Error('no pude guardar el perfil en la base de datos');
        return ok({ guardado: true, resumen: resumenCambiosPerfil(previo?.contenido ?? null, texto), respaldo: 'perfiles_historial' });
      } catch (e) {
        return fallo('No pude guardar el perfil', e);
      }
    }
  );

  server.registerTool(
    'cambiar_estado',
    {
      title: 'Cambiar estado de ofertas',
      description:
        'Cambia el estado (nueva, guardada, postulada o descartada) de una o más ofertas guardadas, de 1 a 50 por llamada. ' +
        'Usa los `id` que devuelve buscar_ofertas. Confirma con el usuario antes de descartar muchas ofertas. ' +
        'Devuelve cuántas se cambiaron y qué ids no se encontraron.',
      inputSchema: z.object({
        perfil: perfilEntrada,
        ids: z.array(z.string().min(1).max(200)).min(1).max(50).describe('Ids de las ofertas (campo `id` de buscar_ofertas), sin repetir.'),
        estado: z.enum(['nueva', 'guardada', 'postulada', 'descartada']).describe('Nuevo estado.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ perfil, ids, estado }) => {
      try {
        const ofertas = await cargarOfertas(perfil);
        const { cambiadas, noEncontradas } = aplicarEstado(ofertas, ids, estado, new Date().toISOString());
        if (cambiadas.length) {
          const { error } = await admin.rpc('guardar_ofertas', { p_perfil: perfil, p_ofertas: cambiadas });
          if (error) throw new Error('no pude guardar los cambios en la base de datos');
        }
        return ok({ cambiadas: cambiadas.length, no_encontradas: noEncontradas });
      } catch (e) {
        return fallo('No pude cambiar el estado', e);
      }
    }
  );

  return server;
});

Deno.serve((req) => {
  if (!claveValida(claveRecibida(req.headers), CLAVE_MCP)) return json({ error: 'no autorizado' }, 401);
  return handler.fetch(req);
});
