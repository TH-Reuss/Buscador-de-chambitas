import { OfertaCruda } from '../tipos';
import { fechaDesdeUnix } from '../fecha';

// GetOnBoard tiene API pública JSON gratis. Nada de login ni navegador.
// Docs: https://www.getonbrd.com/api
const BASE = 'https://www.getonbrd.com/api/v0';

function limpiarHtml(html: string): string {
  return (html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

// Convierte un valor de la API a texto. Varios campos vienen como string, como
// { data: ... } (relación JSON:API, a veces vacía o con objetos) o como objetos
// { attributes: { name } }. Nunca devuelve "[object Object]": lo que no se entiende da ''.
export function textoDesde(valor: any): string {
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'string') return valor;
  if (typeof valor === 'number' || typeof valor === 'boolean') return String(valor);
  if (Array.isArray(valor)) return valor.map(textoDesde).filter(Boolean).join(', ');
  if (typeof valor === 'object') {
    if ('data' in valor) return textoDesde(valor.data);
    if (valor.attributes && typeof valor.attributes === 'object') return textoDesde(valor.attributes.name);
    if ('name' in valor) return textoDesde(valor.name);
  }
  return '';
}

// "no_remote" también contiene "remote": hay que excluirlo o una oferta presencial se marcaba remota.
export function esRemoto(a: any): boolean {
  const modalidad = textoDesde(a.remote_modality).toLowerCase();
  return a.remote === true || (modalidad.includes('remote') && !modalidad.startsWith('no_'));
}

// Ubicación legible: nombres de ciudades (vienen con expand=["location_cities"]; sin él
// la API solo manda ids), si no los países, más "Remoto" si corresponde. "Remote" como
// país es solo el marcador de remoto, no un lugar.
export function ubicacionDesde(a: any): string {
  const remoto = esRemoto(a);
  const ciudades = textoDesde(a.location_cities);
  const paises = (Array.isArray(a.countries) ? a.countries : [])
    .map(textoDesde)
    .filter((p: string) => p && p.toLowerCase() !== 'remote')
    .join(', ');
  const lugar = ciudades || paises;
  return [lugar, remoto ? 'Remoto' : ''].filter(Boolean).join(' · ') || 'Chile';
}

async function buscarQuery(query: string, porPagina = 50): Promise<OfertaCruda[]> {
  const url = `${BASE}/search/jobs?query=${encodeURIComponent(query)}&per_page=${porPagina}&expand=["company","location_cities"]`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`GetOnBoard HTTP ${res.status}`);

  const json: any = await res.json();
  const items: any[] = json?.data ?? [];

  return items.map((it): OfertaCruda => {
    const a = it.attributes ?? {};
    // El nombre viene en company.data.attributes.name (con expand=["company","location_cities"]).
    const empresa = textoDesde(
      a.company?.data?.attributes?.name ?? a.company?.data?.name ?? a.company?.name ?? a.company
    );
    const remoto = esRemoto(a);

    let salario = '';
    if (a.min_salary || a.max_salary) {
      salario = `USD ${a.min_salary ?? '?'} - ${a.max_salary ?? '?'}`;
    }

    return {
      fuente: 'getonboard',
      titulo: textoDesde(a.title),
      empresa: empresa || 'Empresa no informada',
      ubicacion: ubicacionDesde(a),
      remoto,
      url: it.links?.public_url ?? `https://www.getonbrd.com/jobs/${it.id}`,
      salario,
      descripcion: limpiarHtml(
        [textoDesde(a.description), textoDesde(a.functions), textoDesde(a.desirable)].join(' ')
      ).slice(0, 4000),
      tags: Array.isArray(a.tags) ? a.tags.map((t: any) => textoDesde(t)) : [],
      // published_at viene en segundos unix. La API no tiene filtro por fecha en la URL:
      // el recorte lo hace el filtro local de match.ts.
      publicada_en: fechaDesdeUnix(Number(a.published_at)),
    };
  });
}

// `dias` no se usa en la URL (GetOnBoard no tiene ese filtro); se acepta por uniformidad.
export async function scrapeGetOnBoard(busquedas: string[], _dias?: number): Promise<OfertaCruda[]> {
  const porUrl = new Map<string, OfertaCruda>();
  for (const q of busquedas) {
    try {
      const ofertas = await buscarQuery(q);
      for (const o of ofertas) if (o.url) porUrl.set(o.url, o);
    } catch (e: any) {
      console.warn(`   ⚠ GetOnBoard falló con "${q}": ${e.message}`);
    }
  }
  return [...porUrl.values()];
}
