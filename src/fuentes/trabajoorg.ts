import { OfertaCruda } from '../tipos';
import { conNavegador } from './navegador';
import { paramTrabajoOrg } from './filtrofecha';

// Trabajo.org (cl.trabajo.org) — agregador con MUCHAS ofertas de todo Chile
// (es una de las fuentes que Google muestra en su widget de empleos).
// OJO: navegar directo a la URL de resultados lo bloquea (anti-bot: exige venir
// del formulario). Por eso hacemos la búsqueda llenando el buscador y enviándolo.
// Card: <li class="job-item" data-url="..."> con h3 (título) y spans (ubicación,
// empresa, tipo de jornada).
// Filtro por fecha: la página de resultados trae píldoras "Últimas 24h / 3 días / 7 días"
// (`?fresh=1|3|7`). Navegar directo a esa URL da 429 (anti-bot), pero disparar el click
// de la píldora (navegación con referer) sí funciona. No hay fecha por oferta (solo un
// badge "Nuevo"), así que publicada_en queda sin definir.
const BASE = 'https://cl.trabajo.org';

export async function scrapeTrabajoOrg(busquedas: string[], dias?: number): Promise<OfertaCruda[]> {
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

          // La píldora está oculta en un menú: se dispara el click por JS, sin esperar visibilidad.
          if (fresh) {
            try {
              await Promise.all([
                page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }),
                page
                  .locator(`a.results-filter-pill[href*="fresh=${fresh}"]`)
                  .first()
                  .evaluate((a) => (a as HTMLElement).click(), undefined, { timeout: 5000 }),
              ]);
              await page.waitForSelector('.job-item', { timeout: 12000 }).catch(() => {});
            } catch {
              console.warn(`   ⚠ Trabajo.org: no pude aplicar el filtro de fecha en "${q}"; uso los resultados sin filtrar.`);
            }
          }

          const ofertas = await page.$$eval('.job-item', (nodos) => {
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
          for (const o of ofertas) porUrl.set(o.url, o);
        } catch (e: any) {
          console.warn(`   ⚠ Trabajo.org falló con "${q}": ${e.message}`);
        }
      }
    });
  } catch (e: any) {
    console.warn(`   ⚠ Trabajo.org no pudo abrir el navegador: ${e.message}`);
  }
  return [...porUrl.values()];
}
