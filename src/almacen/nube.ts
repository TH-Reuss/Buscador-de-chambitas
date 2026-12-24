import { Oferta } from '../tipos';
import { nombrePerfil } from '../args';
import { Almacen } from './puerto';

// Adaptador nube: habla con la Edge Function `chambitas` de Supabase usando una llave
// propia (x-api-key) que solo llega a esa API.
//   GET  /ofertas?perfil=   → todas las ofertas del perfil
//   PUT  /ofertas           → upsert por id (la más reciente gana; una vieja nunca pisa)
//   POST /ofertas           → fusiona y devuelve la lista completa (migración)
//   GET/PUT /perfil?nombre= → YAML del perfil
// Solo usa `fetch` (Node 18+); el tercer parámetro permite reemplazarlo en los tests.

export interface ConfigNube {
  url: string; // https://<proyecto>.supabase.co
  key: string; // CHAMBITAS_SYNC_KEY
}

// Lo que el puerto no cubre y la migración necesita.
export interface AlmacenNube extends Almacen {
  // Manda las ofertas y devuelve la lista completa fusionada del servidor (nunca borra).
  fusionarOfertas(ofertas: Oferta[]): Promise<Oferta[]>;
  // Fecha (ms) de la última modificación del perfil en la nube; null si no existe o no se sabe.
  fechaPerfil(): Promise<number | null>;
}

const ESPERA_MS = 30_000;

export function crearAlmacenNube(config: ConfigNube, perfil?: string, fetchFn: typeof fetch = fetch): AlmacenNube {
  const nombre = nombrePerfil(perfil) ?? '';
  const base = `${config.url.replace(/\/+$/, '')}/functions/v1/chambitas`;
  const urlOfertas = `${base}/ofertas`;
  const urlPerfil = `${base}/perfil?nombre=${encodeURIComponent(nombre)}`;

  // Nunca dejar la llave en un mensaje de error (ni la de un cuerpo que la repita).
  const limpiar = (texto: string) => (config.key ? texto.split(config.key).join('***') : texto);

  async function pedir(accion: string, url: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await fetchFn(url, {
        ...init,
        headers: { 'x-api-key': config.key, ...(init.headers as Record<string, string> | undefined) },
        signal: AbortSignal.timeout(ESPERA_MS),
      });
    } catch (e) {
      throw new Error(limpiar(`${accion}: no pude conectar con la nube (${e instanceof Error ? e.message : e})`));
    }
  }

  async function fallo(accion: string, res: Response): Promise<Error> {
    const cuerpo = (await res.text().catch(() => '')).slice(0, 200);
    return new Error(limpiar(`${accion} falló (HTTP ${res.status}): ${cuerpo}`));
  }

  async function listaDe(accion: string, res: Response): Promise<Oferta[]> {
    if (!res.ok) throw await fallo(accion, res);
    const datos = (await res.json().catch(() => null)) as { ofertas?: unknown } | null;
    if (!datos || !Array.isArray(datos.ofertas)) {
      throw new Error(`${accion}: la nube respondió algo que no es una lista de ofertas.`);
    }
    return datos.ofertas as Oferta[];
  }

  const JSON_ = { 'Content-Type': 'application/json' };

  return {
    async cargarOfertas() {
      const res = await pedir('cargar ofertas', `${urlOfertas}?perfil=${encodeURIComponent(nombre)}`);
      return listaDe('cargar ofertas', res);
    },
    async guardarOfertas(cambiadas) {
      if (cambiadas.length === 0) return;
      const res = await pedir('guardar ofertas', urlOfertas, {
        method: 'PUT',
        headers: JSON_,
        body: JSON.stringify({ perfil: nombre, ofertas: cambiadas }),
      });
      if (!res.ok) throw await fallo('guardar ofertas', res);
    },
    async fusionarOfertas(ofertas) {
      const res = await pedir('fusionar ofertas', urlOfertas, {
        method: 'POST',
        headers: JSON_,
        body: JSON.stringify({ perfil: nombre, ofertas }),
      });
      return listaDe('fusionar ofertas', res);
    },
    async leerPerfilYaml() {
      const res = await pedir('leer el perfil', urlPerfil);
      if (res.status === 404) return null;
      if (!res.ok) throw await fallo('leer el perfil', res);
      return res.text();
    },
    async guardarPerfilYaml(yaml) {
      const res = await pedir('guardar el perfil', urlPerfil, {
        method: 'PUT',
        headers: { 'Content-Type': 'text/yaml' },
        body: yaml,
      });
      if (!res.ok) throw await fallo('guardar el perfil', res);
    },
    async fechaPerfil() {
      const res = await pedir('revisar la fecha del perfil', urlPerfil);
      if (res.status === 404) return null;
      if (!res.ok) throw await fallo('revisar la fecha del perfil', res);
      const t = Date.parse(res.headers.get('last-modified') ?? '');
      return Number.isNaN(t) ? null : t;
    },
  };
}
