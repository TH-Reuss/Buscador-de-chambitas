import type { Page } from 'playwright';
import { OfertaCruda } from '../tipos';
import { conNavegador } from './navegador';
import { paramTrabajoOrg, tramoTrabajoOrg, inferirFechaPorTramo } from './filtrofecha';
import { parseFechaISO } from '../fecha';
import { generarId } from '../store';

// Trabajo.org (cl.trabajo.org) — agregador con MUCHAS ofertas de todo Chile
// (es una de las fuentes que Google muestra en su widget de empleos).
// OJO: navegar directo a la URL de resultados lo bloquea (anti-bot: exige venir
// del formulario). Por eso hacemos la búsqueda llenando el buscador y enviándolo.
// Card: <li class="job-item" data-url="..."> con h3 (título) y spans (ubicación,
// empresa, tipo de jornada).
// Filtro por fecha: la página de resultados trae píldoras "Últimas 24h / 3 días / 7 días"
// (`?fresh=1|3|7`). Navegar directo a esa URL da 429 (anti-bot), pero disparar el click
// de la píldora (navegación con referer) sí funciona. No hay fecha por oferta (solo un
// badge "Nuevo"), así que la fecha se lee del DETALLE de cada oferta (ver más abajo).
//
// Fecha de publicación: las tarjetas no traen fecha, pero la página de detalle de cada
// oferta (`data-url`, sin redirección) incluye un JSON-LD `JobPosting` con `datePosted`.
// Se pide con `fetch` desde la misma página de resultados (mismas cookies), SOLO para
// ofertas sin fecha exacta (nuevas o ya guardadas sin fecha), de a una, con pausa y con un
// tope por corrida. Se hace SIEMPRE (no solo con `dias`): la fecha también se ve en el panel.
// Si el sitio responde 429 / no-200 / anti-bot / timeout, se deja de pedir detalles en
// esa corrida; las ofertas restantes quedan sin fecha (nunca se descartan por eso).
const BASE = 'https://cl.trabajo.org';

// Tope de detalles por corrida y pausa entre pedidos (verificado en vivo hasta 12 seguidos
// a ~1,8 s sin 429; el tope es conservador para no abusar del sitio).
export const MAX_DETALLES = 30;
const PAUSA_DETALLE_MS = 2000;

// Trabajo.org publica `datePosted` como medianoche UTC ("2026-12-21T00:00:00+00:00"): es una
// fecha sin hora real, así que se toma tal cual en vez de convertirla a hora local (en Chile
// quedaría un día antes). Cualquier otra hora sí se convierte al día local (parseFechaISO).
function fechaPosted(texto?: string): string | undefined {
  const t = (texto ?? '').trim();
  return parseFechaISO(t.replace(/^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.0+)?(?:Z|[+-]00:?00)$/i, '$1'));
}

// Lee `datePosted` del JSON-LD `JobPosting` del detalle. Tolera varios bloques ld+json,
// arreglos, `@graph`, `@type` como arreglo y JSON mal formado (rescata con regex).
export function fechaDesdeDetalle(html: string): string | undefined {
  const bloques = (html ?? '').matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const [, texto] of bloques) {
    let fecha: string | undefined;
    try {
      fecha = buscarDatePosted(JSON.parse(texto));
    } catch {
      // JSON roto: si habla de un JobPosting, intento rescatar el campo con regex.
      if (/JobPosting/.test(texto)) {
        fecha = fechaPosted(texto.match(/"datePosted"\s*:\s*"([^"]+)"/)?.[1]);
      }
    }
    if (fecha) return fecha;
  }
  return undefined;
}

function buscarDatePosted(nodo: any): string | undefined {
  if (Array.isArray(nodo)) {
    for (const n of nodo) {
      const f = buscarDatePosted(n);
      if (f) return f;
    }
    return undefined;
  }
  if (!nodo || typeof nodo !== 'object') return undefined;
  const tipos = ([] as unknown[]).concat(nodo['@type']);
  if (tipos.includes('JobPosting') && typeof nodo.datePosted === 'string') {
    return fechaPosted(nodo.datePosted);
  }
  return buscarDatePosted(nodo['@graph']);
}

// ¿La respuesta del detalle indica bloqueo (429, no-200 o página anti-bot)?
// Un detalle legítimo trae el JobPosting; una página anti-bot (200 con captcha/desafío) no.
export function detalleBloqueado(status: number, html: string): boolean {
  if (status !== 200) return true;
  if (/"JobPosting"/.test(html)) return false;
  return /captcha|just a moment|cf-challenge|access denied|unusual traffic|are you a robot/i.test(html);
}

// Verificado en vivo (fresh=1 con una palabra que tiene ofertas pero ninguna de las últimas
// 24 h): responde 200, sin `.job-item`, con "Ahora no hay ofertas de <q>. Recíbelas por email...".
// Ese texto es la señal de un "sin resultados" legítimo; una página anti-bot no lo trae.
export function paginaSinResultados(texto: string): boolean {
  return /ahora no hay ofertas de/i.test(texto ?? '');
}

// Cómo terminó el intento de aplicar el filtro `fresh`.
export interface EstadoFiltro {
  aplicado: boolean; // false = falló el click o la navegación
  status?: number;
  textoPagina?: string; // texto visible de la página filtrada
}

// Decide qué resultados usar tras intentar el filtro `fresh`. Se vuelve a los sin filtrar
// SOLO si el filtro falló (click/navegación), hubo HTTP >= 400 o la página filtrada vacía no
// es un "sin resultados" real (p. ej. anti-bot/captcha). Si la página dice que no hay ofertas,
// el resultado vacío es legítimo (ventana corta) y se respeta: nunca se mezclan ofertas viejas.
export function elegirResultados<T>(
  filtradas: T[],
  sinFiltrar: T[],
  estado: EstadoFiltro
): { ofertas: T[]; fallback: boolean; motivo?: string } {
  if (filtradas.length > 0) return { ofertas: filtradas, fallback: false };
  let motivo: string | undefined;
  if (!estado.aplicado) motivo = 'no pude aplicarlo';
  else if ((estado.status ?? 200) >= 400) motivo = `el sitio respondió HTTP ${estado.status}`;
  else if (!paginaSinResultados(estado.textoPagina ?? '')) motivo = 'no trajo ofertas ni el aviso de "sin resultados"';
  if (!motivo) return { ofertas: [], fallback: false };
  return { ofertas: sinFiltrar, fallback: sinFiltrar.length > 0, motivo };
}

// Ofertas a las que vale la pena pedirles el detalle: sin fecha y que el perfil aún no
// tenga guardadas CON fecha (las nuevas, y también las guardadas que quedaron sin fecha:
// así se completan solas). id = fuente + url, igual que el store. Hasta `max`.
export function planearDetalles<T extends { url: string; publicada_en?: string }>(
  ofertas: T[],
  conFecha: Set<string>,
  max: number = MAX_DETALLES
): T[] {
  return ofertas.filter((o) => !o.publicada_en && !conFecha.has(generarId('trabajoorg', o.url))).slice(0, max);
}

// Lee las tarjetas de la página de resultados abierta.
function leerTarjetas(page: Page): Promise<OfertaCruda[]> {
  return page.$$eval('.job-item', (nodos) => {
    const badge = /^(premium|nuevo|nueva|destacada|destacado)$/i;
    const jornada = /jornada|tiempo completo|media jornada|parcial|part.?time|por hora|turno/i;
    return nodos
      .map((n) => {
        const el = n as HTMLElement;
        const url = el.getAttribute('data-url') || '';
        let titulo = (el.querySelector('h3, h2')?.textContent || '').replace(/\s+/g, ' ').trim();
        titulo = titulo.replace(/\s*(Premium|Nuevo|Nueva|Destacada|Destacado)\s*$/i, '').trim();
        if (!titulo) titulo = (el.getAttribute('title') || '').split(/ en /)[0].trim();
        const spans = Array.from(el.querySelectorAll('span'))
          .map((s) => (s.textContent || '').replace(/\s+/g, ' ').trim())
          .filter(Boolean);
        const ubic = spans.find((t) => /,\s*(chile|.*regi[oó]n)/i.test(t)) || 'Chile';
        const empresa =
          spans.find((t) => !badge.test(t) && t !== ubic && !jornada.test(t) && t.length < 60) ||
          'Empresa no informada';
        return {
          fuente: 'trabajoorg',
          titulo,
          empresa,
          ubicacion: ubic,
          remoto: /remoto|teletrabajo|home ?office|h[ií]brido/i.test(`${ubic} ${titulo}`),
          url,
          salario: '',
          descripcion: titulo,
          tags: [],
        };
      })
      .filter((o) => o.titulo && o.url);
  });
}

// Dependencias de completarFechas (inyectables para probar sin red ni esperas reales).
export interface DepsDetalle {
  // null = el pedido falló o venció (timeout).
  pedirDetalle(url: string): Promise<{ status: number; html: string } | null>;
  esperar(ms: number): Promise<void>;
}

// Pide el detalle de una oferta con `fetch` desde la página abierta (mismas cookies).
function pedirDetalleEnPagina(page: Page, url: string): Promise<{ status: number; html: string } | null> {
  return page.evaluate(async (u) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetch(u, { credentials: 'include', signal: ctl.signal });
      return { status: r.status, html: r.status === 200 ? await r.text() : '' };
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  }, url);
}

// Completa `publicada_en` leyendo el detalle de las ofertas sin fecha exacta. Se detiene al primer
// bloqueo o error; las que queden sin fecha se mantienen (nunca se descartan por eso).
export async function completarFechas(ofertas: OfertaCruda[], conFecha: Set<string>, deps: DepsDetalle): Promise<void> {
  const nuevas = planearDetalles(ofertas, conFecha, Infinity).length;
  const pendientes = planearDetalles(ofertas, conFecha);
  if (pendientes.length === 0) return;
  console.log(`   Trabajo.org: leyendo la fecha de ${pendientes.length} ofertas sin fecha (~${Math.ceil((pendientes.length * PAUSA_DETALLE_MS) / 1000)} s)...`);
  if (nuevas > pendientes.length) {
    console.warn(`   ⚠ Trabajo.org: ${nuevas - pendientes.length} ofertas quedan sin fecha (tope de ${MAX_DETALLES} por corrida).`);
  }
  let leidas = 0;
  for (const [i, o] of pendientes.entries()) {
    if (i > 0) await deps.esperar(PAUSA_DETALLE_MS);
    try {
      const r = await deps.pedirDetalle(o.url);
      if (!r) {
        console.warn(`   ⚠ Trabajo.org: un detalle no respondió; dejo de leer fechas. Quedaron ${pendientes.length - i} ofertas sin fecha.`);
        return;
      }
      if (detalleBloqueado(r.status, r.html)) {
        console.warn(`   ⚠ Trabajo.org: el sitio frenó los pedidos (HTTP ${r.status}); dejo de leer fechas. Quedaron ${pendientes.length - i} ofertas sin fecha.`);
        return;
      }
      const fecha = fechaDesdeDetalle(r.html);
      if (fecha) {
        o.publicada_en = fecha;
        leidas++;
      }
    } catch (e: any) {
      console.warn(`   ⚠ Trabajo.org: no pude leer un detalle (${e.message}); dejo de leer fechas.`);
      return;
    }
  }
  console.log(`   Trabajo.org: ${leidas}/${pendientes.length} ofertas con fecha de publicación.`);
}

// `conFecha`: ids (generarId) de las ofertas ya guardadas del perfil que YA tienen fecha; a esas NO se
// les pide el detalle (las guardadas sin fecha sí, dentro del tope MAX_DETALLES).
export async function scrapeTrabajoOrg(
  busquedas: string[],
  dias?: number,
  conFecha: Set<string> = new Set()
): Promise<OfertaCruda[]> {
  const fresh = paramTrabajoOrg(dias);
  const porUrl = new Map<string, OfertaCruda>();
  // URLs que salieron de la página CON el filtro `fresh` aplicado (no del fallback sin filtrar).
  const delFiltro = new Set<string>();
  try {
    await conNavegador(async (page) => {
      for (const q of busquedas) {
        try {
          await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
          await page.fill('input[name="sKeyword"]', q);
          await page.keyboard.press('Enter');
          await page.waitForSelector('.job-item', { timeout: 12000 }).catch(() => {});

          let ofertas = await leerTarjetas(page);

          // La píldora está oculta en un menú: se dispara el click por JS, sin esperar visibilidad.
          // Si el filtro falla (click/navegación, 429, página sin tarjetas) se usa lo sin filtrar.
          if (fresh) {
            let filtradas: OfertaCruda[] = [];
            const estado: EstadoFiltro = { aplicado: false };
            try {
              const [resp] = await Promise.all([
                page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }),
                page
                  .locator(`a.results-filter-pill[href*="fresh=${fresh}"]`)
                  .first()
                  .evaluate((a) => (a as HTMLElement).click(), undefined, { timeout: 5000 }),
              ]);
              estado.aplicado = true;
              estado.status = resp?.status() ?? 200;
              if (estado.status < 400) {
                await page.waitForSelector('.job-item', { timeout: 12000 }).catch(() => {});
                filtradas = await leerTarjetas(page);
                if (filtradas.length === 0) estado.textoPagina = await page.locator('body').innerText().catch(() => '');
              }
            } catch {
              estado.aplicado = false;
            }
            const r = elegirResultados(filtradas, ofertas, estado);
            if (r.fallback) console.warn(`   ⚠ Trabajo.org: el filtro de fecha ${r.motivo} en "${q}"; uso los resultados sin filtrar.`);
            ofertas = r.ofertas;
            if (!r.fallback) for (const o of ofertas) delFiltro.add(o.url);
          }
          for (const o of ofertas) porUrl.set(o.url, o);
        } catch (e: any) {
          console.warn(`   ⚠ Trabajo.org falló con "${q}": ${e.message}`);
        }
      }
      try {
        // fetch necesita estar en el origen del sitio para compartir cookies.
        if (!page.url().startsWith(BASE)) await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
        await completarFechas([...porUrl.values()], conFecha, {
          pedirDetalle: (url) => pedirDetalleEnPagina(page, url),
          esperar: (ms) => page.waitForTimeout(ms),
        });
      } catch (e: any) {
        console.warn(`   ⚠ Trabajo.org: no pude leer las fechas: ${e.message}`);
      }
      // Tras leer los detalles: lo que siga sin fecha y vino del filtro `fresh=1` es de las últimas 24 h.
      // Basta con que la URL haya salido en UN resultado con el filtro confirmado: eso prueba que es de
      // las últimas 24 h, aunque en otra búsqueda haya salido sin filtrar.
      inferirFechaPorTramo([...porUrl.values()].filter((o) => delFiltro.has(o.url)), tramoTrabajoOrg(dias), !!fresh);
    });
  } catch (e: any) {
    console.warn(`   ⚠ Trabajo.org no pudo abrir el navegador: ${e.message}`);
  }
  return [...porUrl.values()];
}
