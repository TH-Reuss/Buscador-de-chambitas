import { Page } from 'playwright';
import { OfertaCruda } from '../tipos';
import { fechaOferta } from '../fecha';
import { conNavegador } from './navegador';

// ChileTrabajos. Sin API pública; leemos el HTML del buscador.
// Best-effort: si cambian los selectores, devuelve [] y avisa.
const BASE = 'https://www.chiletrabajos.cl';

// El listado trae 30 avisos por página.
const POR_PAGINA = 30;
export const MAX_PAGINAS = 4;

// OJO: la búsqueda real es la del formulario del sitio, cuyo parámetro se llama "2".
// `/empleos?q=` también responde 200 con avisos, pero ignora la palabra clave.
export function urlListado(query: string, pagina: number): string {
  const desde = pagina > 1 ? `/${(pagina - 1) * POR_PAGINA}` : '';
  return `${BASE}/encuentra-un-empleo${desde}?2=${encodeURIComponent(query)}`;
}

function slug(texto: string): string {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// El listado corta los títulos largos con "…", y con ellos se pierden justo las skills
// (y las palabras de `evitar`). La URL trae el título entero: /trabajo/<titulo>-<id>.
export function completarTitulo(titulo: string, url: string): string {
  if (!/(…|\.\.\.)$/.test(titulo)) return titulo;
  const visible = titulo.replace(/(…|\.\.\.)$/, '').trim();
  const completo = url.match(/\/trabajo\/(.+)-\d+\/?$/)?.[1] ?? '';
  const inicio = slug(visible);
  if (!inicio || !completo.startsWith(inicio)) return titulo;
  return visible + completo.slice(inicio.length).replace(/-/g, ' ');
}

async function leerPagina(page: Page, query: string, pagina: number): Promise<OfertaCruda[]> {
  const res = await page.goto(urlListado(query, pagina), { waitUntil: 'domcontentloaded', timeout: 30000 });
  if (res && res.status() >= 400) throw new Error(`HTTP ${res.status()}`);
  await page.waitForSelector('.job-item', { timeout: 12000 }).catch(() => {});

  const crudas = await page.$$eval('.job-item', (nodos, base) => {
    return nodos
      .map((n) => {
        // Título y link: <h2 class="title"><a href="...">TÍTULO</a></h2>
        const a = n.querySelector('h2.title a, h2 a, a[href]') as HTMLAnchorElement | null;
        const titulo = a?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
        // Empresa + ciudad: <h3 class="meta">Empresa, <a>Ciudad</a></h3>
        const meta = n.querySelector('h3.meta, .meta');
        const ciudad = meta?.querySelector('a')?.textContent?.trim() ?? '';
        let empresa = (meta?.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (ciudad) empresa = empresa.replace(ciudad, '');
        empresa = empresa.replace(/[,\s]+$/, '').trim();
        // Fecha: otro <h3 class="meta"> con ícono de calendario. Se interpreta fuera del navegador.
        const fechaTexto = n.querySelector('.meta .fa-calendar')?.parentElement?.textContent ?? '';
        const desc = (n.querySelector('.description, .descripcion, p')?.textContent ?? '')
          .replace(/\s*Ver más\s*$/, '')
          .trim();
        const href = a?.getAttribute('href') ?? '';
        return {
          fuente: 'chiletrabajos',
          titulo,
          empresa: empresa || 'Empresa no informada',
          ubicacion: ciudad || 'Chile',
          remoto: /remoto|teletrabajo|home ?office/i.test(`${ciudad} ${desc} ${titulo}`),
          url: href.startsWith('http') ? href : base + href,
          salario: '',
          descripcion: desc,
          tags: [] as string[],
          fechaTexto,
        };
      })
      .filter((o) => o.titulo && o.url);
  }, BASE);
  return crudas.map(({ fechaTexto, ...o }) => ({
    ...o,
    titulo: completarTitulo(o.titulo, o.url),
    ...fechaOferta(fechaTexto),
  }));
}

// Recorre términos y páginas. `leer` se inyecta para poder probarlo sin red.
export async function recolectar(
  busquedas: string[],
  leer: (query: string, pagina: number) => Promise<OfertaCruda[]>
): Promise<OfertaCruda[]> {
  const porUrl = new Map<string, OfertaCruda>();
  for (const q of busquedas) {
    // Las repetidas se cuentan por término: si se mirara el total, un término cuya
    // página 1 ya salió con otro término no llegaría nunca a su página 2.
    const vistas = new Set<string>();
    for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
      try {
        const nuevas = (await leer(q, pagina)).filter((o) => !vistas.has(o.url));
        if (nuevas.length === 0) break; // no hay más páginas, o el sitio repite la misma
        for (const o of nuevas) {
          vistas.add(o.url);
          porUrl.set(o.url, o);
        }
      } catch (e: any) {
        console.warn(`   ⚠ ChileTrabajos falló con "${q}" (pág ${pagina}): ${e.message}`);
        break;
      }
    }
  }
  return [...porUrl.values()];
}

// El sitio no ofrece filtro por fecha en la URL: el recorte lo hace match.ts con `publicada_en`.
export async function scrapeChileTrabajos(busquedas: string[], _dias?: number): Promise<OfertaCruda[]> {
  try {
    // Un solo navegador para todas las búsquedas y páginas.
    return await conNavegador((page) => recolectar(busquedas, (q, pagina) => leerPagina(page, q, pagina)));
  } catch (e: any) {
    console.warn(`   ⚠ ChileTrabajos no pudo abrir el navegador: ${e.message}`);
    return [];
  }
}
