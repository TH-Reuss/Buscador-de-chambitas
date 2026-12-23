import type { Page } from 'playwright';
import { OfertaCruda } from '../tipos';
import { conNavegador } from './navegador';
import { paramTrabajoOrg } from './filtrofecha';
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
// ofertas nuevas (no guardadas aún), de a una, con pausa y con un tope por corrida.
// Se hace SIEMPRE para las nuevas (no solo con `dias`): la fecha también se ve en el panel.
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

// Fallback del filtro `fresh` (R3-001): si tras aplicarlo no hay tarjetas (429, página
// anti-bot, error de render o filtro realmente vacío), usamos los resultados sin filtrar;
// el filtro local por fecha recorta después. Nunca se queda en silencio con 0 ofertas.
export function elegirResultados<T>(filtradas: T[], sinFiltrar: T[]): { ofertas: T[]; fallback: boolean } {
  if (filtradas.length > 0) return { ofertas: filtradas, fallback: false };
  return { ofertas: sinFiltrar, fallback: sinFiltrar.length > 0 };
}

// Ofertas a las que vale la pena pedirles el detalle: sin fecha y aún no guardadas
// (id = fuente + url, igual que el store), hasta `max`.
export function planearDetalles<T extends { url: string; publicada_en?: string }>(
  ofertas: T[],
  conocidas: Set<string>,
  max: number = MAX_DETALLES
): T[] {
  return ofertas.filter((o) => !o.publicada_en && !conocidas.has(generarId('trabajoorg', o.url))).slice(0, max);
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

// Pide el detalle de una oferta con `fetch` desde la página abierta (mismas cookies).
async function pedirDetalle(page: Page, url: string): Promise<{ status: number; html: string }> {
  return page.evaluate(async (u) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetch(u, { credentials: 'include', signal: ctl.signal });
      return { status: r.status, html: r.status === 200 ? await r.text() : '' };
    } finally {
      clearTimeout(t);
    }
  }, url);
}

// Completa `publicada_en` leyendo el detalle de las ofertas nuevas. Se detiene al primer
// bloqueo o error; las que queden sin fecha se mantienen (nunca se descartan por eso).
async function completarFechas(page: Page, ofertas: OfertaCruda[], conocidas: Set<string>): Promise<void> {
  const nuevas = planearDetalles(ofertas, conocidas, Infinity).length;
  const pendientes = planearDetalles(ofertas, conocidas);
  if (pendientes.length === 0) return;
  console.log(`   Trabajo.org: leyendo la fecha de ${pendientes.length} ofertas nuevas (~${Math.ceil((pendientes.length * PAUSA_DETALLE_MS) / 1000)} s)...`);
  if (nuevas > pendientes.length) {
    console.warn(`   ⚠ Trabajo.org: ${nuevas - pendientes.length} ofertas nuevas quedan sin fecha (tope de ${MAX_DETALLES} por corrida).`);
  }
  // fetch necesita estar en el origen del sitio para compartir cookies.
  if (!page.url().startsWith(BASE)) await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  let leidas = 0;
  for (const [i, o] of pendientes.entries()) {
    if (i > 0) await page.waitForTimeout(PAUSA_DETALLE_MS);
    try {
      const { status, html } = await pedirDetalle(page, o.url);
      if (detalleBloqueado(status, html)) {
        console.warn(`   ⚠ Trabajo.org: el sitio frenó los pedidos (HTTP ${status}); dejo de leer fechas. Quedaron ${pendientes.length - i} ofertas sin fecha.`);
        return;
      }
      const fecha = fechaDesdeDetalle(html);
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

// `conocidas`: ids (generarId) de las ofertas ya guardadas del perfil; a esas NO se les pide el detalle.
export async function scrapeTrabajoOrg(
  busquedas: string[],
  dias?: number,
  conocidas: Set<string> = new Set()
): Promise<OfertaCruda[]> {
  const fresh = paramTrabajoOrg(dias);
  const porUrl = new Map<string, OfertaCruda>();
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
            let motivo = 'no trajo ofertas';
            try {
              const [resp] = await Promise.all([
                page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }),
                page
                  .locator(`a.results-filter-pill[href*="fresh=${fresh}"]`)
                  .first()
                  .evaluate((a) => (a as HTMLElement).click(), undefined, { timeout: 5000 }),
              ]);
              const status = resp?.status() ?? 200;
              if (status >= 400) motivo = `el sitio respondió HTTP ${status}`;
              else {
                await page.waitForSelector('.job-item', { timeout: 12000 }).catch(() => {});
                filtradas = await leerTarjetas(page);
              }
            } catch {
              motivo = 'no pude aplicarlo';
            }
            const r = elegirResultados(filtradas, ofertas);
            if (r.fallback) console.warn(`   ⚠ Trabajo.org: el filtro de fecha ${motivo} en "${q}"; uso los resultados sin filtrar.`);
            ofertas = r.ofertas;
          }
          for (const o of ofertas) porUrl.set(o.url, o);
        } catch (e: any) {
          console.warn(`   ⚠ Trabajo.org falló con "${q}": ${e.message}`);
        }
      }
      await completarFechas(page, [...porUrl.values()], conocidas).catch((e) =>
        console.warn(`   ⚠ Trabajo.org: no pude leer las fechas: ${e.message}`)
      );
    });
  } catch (e: any) {
    console.warn(`   ⚠ Trabajo.org no pudo abrir el navegador: ${e.message}`);
  }
  return [...porUrl.values()];
}
