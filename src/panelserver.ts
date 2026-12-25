import http from 'http';
import { cambiarEstado, marcarVisitada } from './store';
import { Almacen } from './almacen';
import { Estado } from './tipos';
import { paginaHtml, paginaPortalesHtml } from './html';
import { PORTALES, estadoPortales, actualizarFuentesYaml } from './portales';
import { parsearPerfil } from './perfil';
import { generarCsv } from './exportar';

// El panel solo escucha en la máquina local (la URL que se imprime sigue siendo localhost).
export const HOST_PANEL = '127.0.0.1';

const ESTADOS: Estado[] = ['nueva', 'guardada', 'postulada', 'descartada'];

function enviarJson(res: http.ServerResponse, data: unknown, codigo = 200) {
  res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

// Si el almacén falla (p. ej. JSON roto o nube caída), responde 500 en vez de dejar la petición colgada.
function enviarError(res: http.ServerResponse, e: unknown) {
  enviarJson(res, { ok: false, error: e instanceof Error ? e.message : String(e) }, 500);
}

// Lee el cuerpo JSON y lo valida ANTES de tocar el almacén. Un JSON válido que no sirve
// (null, número, lista, sin id...) es un error del cliente: 400, no 500.
function leerCuerpo<T>(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  validar: (datos: Record<string, unknown>) => T | string,
  usar: (datos: T) => Promise<void>
) {
  let cuerpo = '';
  req.on('data', (c) => (cuerpo += c));
  req.on('end', async () => {
    let datos: unknown;
    try {
      datos = JSON.parse(cuerpo);
    } catch {
      enviarJson(res, { ok: false, error: 'JSON inválido' }, 400);
      return;
    }
    if (datos === null || typeof datos !== 'object' || Array.isArray(datos)) {
      enviarJson(res, { ok: false, error: 'El cuerpo debe ser un objeto JSON' }, 400);
      return;
    }
    const valido = validar(datos as Record<string, unknown>);
    if (typeof valido === 'string') {
      enviarJson(res, { ok: false, error: valido }, 400);
      return;
    }
    try {
      await usar(valido);
    } catch (e) {
      enviarError(res, e);
    }
  });
}

const idValido = (d: Record<string, unknown>) => typeof d.id === 'string' && d.id !== '';

const SIN_PERFIL = 'No encontré el perfil guardado. Crea tu profile.yaml (copia profile.example.yaml) y vuelve a abrir esta página.';

// Valida el cuerpo de POST /api/portales: { fuentes: { clave: boolean, ... } } con claves conocidas.
function validarFuentes(d: Record<string, unknown>): { fuentes: Record<string, boolean> } | string {
  const f = d.fuentes;
  if (f === null || typeof f !== 'object' || Array.isArray(f)) return 'Se necesita fuentes: un objeto { portal: true/false }';
  const entradas = Object.entries(f as Record<string, unknown>);
  if (entradas.length === 0) return 'No hay cambios que guardar';
  const claves = PORTALES.map((p) => p.clave);
  for (const [k, v] of entradas) {
    if (!claves.includes(k)) return `Portal desconocido: "${k}". Los válidos son: ${claves.join(', ')}`;
    if (typeof v !== 'boolean') return `El valor de "${k}" debe ser true o false`;
  }
  return { fuentes: f as Record<string, boolean> };
}

// Dónde se guardan los portales: cada destino tiene su propio YAML de perfil. Sin `almacen`
// el destino no está disponible y `motivo` dice por qué (nunca incluye credenciales).
export interface DestinoPerfil {
  nombre: 'local' | 'nube';
  almacen?: Almacen;
  motivo?: string;
}

export interface ResultadoDestino {
  nombre: string;
  ok: boolean;
  motivo?: string;
}

// Guarda el cambio de fuentes en un destino. Nunca lanza: devuelve el resultado y, si guardó, el YAML nuevo.
async function guardarEnDestino(d: DestinoPerfil, fuentes: Record<string, boolean>): Promise<{ r: ResultadoDestino; yaml?: string }> {
  if (!d.almacen) return { r: { nombre: d.nombre, ok: false, motivo: d.motivo ?? 'no disponible' } };
  try {
    const texto = await d.almacen.leerPerfilYaml();
    if (texto === null) return { r: { nombre: d.nombre, ok: false, motivo: `no existe el perfil en ${d.nombre}` } };
    let nuevo: string;
    try {
      nuevo = actualizarFuentesYaml(texto, fuentes);
      parsearPerfil(nuevo); // el resultado tiene que seguir siendo un perfil válido
    } catch (e) {
      return { r: { nombre: d.nombre, ok: false, motivo: e instanceof Error ? e.message : String(e) } };
    }
    await d.almacen.guardarPerfilYaml(nuevo);
    return { r: { nombre: d.nombre, ok: true }, yaml: nuevo };
  } catch {
    // El error crudo del almacén puede traer URLs o detalles internos: no se expone.
    return { r: { nombre: d.nombre, ok: false, motivo: `no se pudo guardar en ${d.nombre}` } };
  }
}

// El servidor HTTP del panel (sin escuchar todavía). `perfil` solo cambia el nombre del CSV;
// `modo` es el texto del almacenamiento activo. `destinos` son los perfiles donde guarda la
// página de portales, el activo primero (sin definir: solo el almacén principal, como "local").
export function crearServidorPanel(almacen: Almacen, perfil?: string, modo?: string, destinos?: DestinoPerfil[]): http.Server {
  const destinosPortales: DestinoPerfil[] = destinos ?? [{ nombre: 'local', almacen }];
  // Cola de mutaciones: cada clic carga, modifica y guarda dentro de la cola, así dos clics
  // seguidos nunca guardan una copia vieja encima de la del otro. Un fallo no frena la cola.
  let cola: Promise<unknown> = Promise.resolve();
  const enCola = <T>(tarea: () => Promise<T>): Promise<T> => {
    const r = cola.then(tarea);
    cola = r.catch(() => {});
    return r;
  };

  return http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(paginaHtml());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/portales') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(paginaPortalesHtml());
      return;
    }

    // Portales de búsqueda = claves de `fuentes:` del perfil.
    if (req.method === 'GET' && url.pathname === '/api/portales') {
      almacen
        .leerPerfilYaml()
        .then((texto) =>
          texto === null
            ? enviarJson(res, { ok: false, error: SIN_PERFIL }, 404)
            : enviarJson(res, {
                ok: true,
                modo: modo ?? null,
                portales: estadoPortales(texto),
                destinos: destinosPortales.map((d) => ({ nombre: d.nombre, disponible: !!d.almacen, ...(d.almacen ? {} : { motivo: d.motivo ?? 'no disponible' }) })),
              })
        )
        .catch((e) => enviarError(res, e));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/portales') {
      leerCuerpo(req, res, validarFuentes, ({ fuentes }) =>
        enCola(async () => {
          const resultados: ResultadoDestino[] = [];
          let yamlGuardado: string | undefined; // del primer destino que guardó (el activo va primero)
          for (const d of destinosPortales) {
            const { r, yaml } = await guardarEnDestino(d, fuentes);
            resultados.push(r);
            if (yaml !== undefined && yamlGuardado === undefined) yamlGuardado = yaml;
          }
          if (yamlGuardado === undefined) return enviarJson(res, { ok: false, error: 'No se pudo guardar en ningún destino', resultados }, 502);
          enviarJson(res, { ok: true, modo: modo ?? null, portales: estadoPortales(yamlGuardado), resultados });
        })
      );
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/ofertas') {
      almacen
        .cargarOfertas()
        .then((ofertas) => enviarJson(res, ofertas.sort((a, b) => b.puntaje - a.puntaje)))
        .catch((e) => enviarError(res, e));
      return;
    }

    // Descargar Excel (CSV) con las ofertas.
    if (req.method === 'GET' && url.pathname === '/api/exportar') {
      almacen
        .cargarOfertas()
        .then((ofertas) => {
          const csv = generarCsv(ofertas);
          const nombre = perfil ? `ofertas.${perfil}.csv` : 'ofertas.csv';
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${nombre}"`,
          });
          res.end(csv);
        })
        .catch((e) => enviarError(res, e));
      return;
    }

    // Marcar que abrió la oferta (para preguntarle "¿postulaste?" al volver).
    if (req.method === 'POST' && url.pathname === '/api/visitar') {
      leerCuerpo(
        req,
        res,
        (d) => (idValido(d) && typeof d.visitada === 'boolean' ? { id: d.id as string, visitada: d.visitada } : 'Se necesita id (texto) y visitada (true/false)'),
        ({ id, visitada }) =>
          enCola(async () => {
            const cambiada = marcarVisitada(await almacen.cargarOfertas(), id, visitada);
            if (cambiada) await almacen.guardarOfertas([cambiada]);
            enviarJson(res, { ok: !!cambiada }, cambiada ? 200 : 404);
          })
      );
      return;
    }

    // Cambiar estado de una oferta (postular / guardar / descartar / volver a nueva)
    if (req.method === 'POST' && url.pathname === '/api/accion') {
      leerCuerpo(
        req,
        res,
        (d) => (idValido(d) && ESTADOS.includes(d.estado as Estado) ? { id: d.id as string, estado: d.estado as Estado } : `Se necesita id (texto) y estado (${ESTADOS.join(', ')})`),
        ({ id, estado }) =>
          enCola(async () => {
            const cambiada = cambiarEstado(await almacen.cargarOfertas(), id, estado);
            if (cambiada) await almacen.guardarOfertas([cambiada]);
            enviarJson(res, { ok: !!cambiada }, cambiada ? 200 : 404);
          })
      );
      return;
    }

    res.writeHead(404);
    res.end('No encontrado');
  });
}

// Cantidad de ofertas para el mensaje de inicio. Si el almacén falla, lo registra con su
// mensaje real y devuelve null (en vez de aparentar que hay 0).
export async function contarOfertas(almacen: Almacen, avisar: (msg: string) => void): Promise<number | null> {
  try {
    return (await almacen.cargarOfertas()).length;
  } catch (e) {
    avisar(`⚠️  No pude leer las ofertas: ${e instanceof Error ? e.message : e}`);
    return null;
  }
}

// Líneas que imprime el panel al abrir. La ruta del archivo de datos solo existe en modo local.
export function lineasInicioPanel(o: { url: string; modo: string; local: boolean; perfil?: string; total: number | null }): string[] {
  const lineas = ['', `🖥️  Panel abierto en ${o.url}`, `   ${o.modo}`];
  if (o.perfil) lineas.push(`   Perfil: ${o.perfil}${o.local ? ` (data/ofertas.${o.perfil}.json)` : ''}`);
  lineas.push(o.total === null ? `   No pude contar las ofertas (ver el aviso de arriba).` : `   ${o.total} ofertas en tu lista.`);
  lineas.push(`   (Deja esta ventana abierta mientras usas el panel. Ctrl+C para cerrar.)`, '');
  return lineas;
}
