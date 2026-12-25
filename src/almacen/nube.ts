import { Oferta } from '../tipos';
import { nombrePerfil } from '../args';
import { Almacen } from './puerto';

// Adaptador nube: habla con la Edge Function `chambitas` de Supabase usando una llave
// propia (x-api-key) que solo llega a esa API.
//   GET  /ofertas?perfil=   → todas las ofertas del perfil
//   PUT  /ofertas           → upsert por id (la más reciente gana; una vieja nunca pisa)
//   POST /ofertas           → fusiona y devuelve la lista completa (migración)
//   GET/PUT /perfil?nombre= → YAML del perfil
//   GET  /perfiles          → { perfiles: string[] } nombres de los perfiles guardados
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
// Reintentos: 3 intentos en total, con 1 s y 3 s de espera entre ellos.
const ESPERAS_REINTENTO_MS = [1000, 3000];

export interface OpcionesNube {
  // Reemplaza la espera entre reintentos (los tests la inyectan para no esperar de verdad).
  esperar?: (ms: number) => Promise<void>;
}

// Un fallo que vale la pena reintentar (red, timeout, 5xx, 429, cuerpo cortado).
class ErrorTransitorio extends Error {}

export function crearAlmacenNube(
  config: ConfigNube,
  perfil?: string,
  fetchFn: typeof fetch = fetch,
  opciones: OpcionesNube = {}
): AlmacenNube {
  const nombre = nombrePerfil(perfil) ?? '';
  const base = `${config.url.replace(/\/+$/, '')}/functions/v1/chambitas`;
  const urlOfertas = `${base}/ofertas`;
  const urlPerfiles = `${base}/perfiles`;
  const urlPerfil = `${base}/perfil?nombre=${encodeURIComponent(nombre)}`;
  const esperar = opciones.esperar ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));

  // Nunca dejar la llave en un mensaje de error (ni la de un cuerpo que la repita).
  const limpiar = (texto: string) => (config.key ? texto.split(config.key).join('***') : texto);
  const causa = (e: unknown) => (e instanceof Error ? e.message : String(e));

  async function una<T>(accion: string, url: string, init: RequestInit, procesar: (res: Response) => Promise<T>): Promise<T> {
    let res: Response;
    try {
      res = await fetchFn(url, {
        ...init,
        headers: { 'x-api-key': config.key, ...(init.headers as Record<string, string> | undefined) },
        signal: AbortSignal.timeout(ESPERA_MS),
      });
    } catch (e) {
      throw new ErrorTransitorio(limpiar(`${accion}: no pude conectar con la nube (${causa(e)})`));
    }
    if (res.status >= 500 || res.status === 429) throw new ErrorTransitorio((await fallo(accion, res)).message);
    return procesar(res);
  }

  // Todas las peticiones de este adaptador son idempotentes (GET, PUT por id y la fusión POST),
  // así que repetirlas es seguro. Un 4xx (salvo 429) o un contenido inválido no se reintenta.
  async function pedir<T>(accion: string, url: string, init: RequestInit, procesar: (res: Response) => Promise<T>): Promise<T> {
    for (let intento = 0; ; intento++) {
      try {
        return await una(accion, url, init, procesar);
      } catch (e) {
        if (!(e instanceof ErrorTransitorio) || intento >= ESPERAS_REINTENTO_MS.length) throw e;
        await esperar(ESPERAS_REINTENTO_MS[intento]);
      }
    }
  }

  // Lee el cuerpo completo; si la conexión se corta a mitad de lectura es un fallo de red, no de contenido.
  async function leerTexto(accion: string, res: Response): Promise<string> {
    try {
      return await res.text();
    } catch (e) {
      throw new ErrorTransitorio(limpiar(`${accion}: se cortó la conexión al leer la respuesta de la nube (${causa(e)})`));
    }
  }

  async function fallo(accion: string, res: Response): Promise<Error> {
    // Se oculta la llave en el cuerpo ENTERO y recién después se trunca (si no, un trozo de ella podría sobrevivir).
    const cuerpo = limpiar(await res.text().catch(() => '')).slice(0, 200);
    return new Error(limpiar(`${accion} falló (HTTP ${res.status}): ${cuerpo}`));
  }

  async function listaDe(accion: string, res: Response): Promise<Oferta[]> {
    if (!res.ok) throw await fallo(accion, res);
    const texto = await leerTexto(accion, res);
    let datos: { ofertas?: unknown } | null = null;
    try {
      datos = JSON.parse(texto) as { ofertas?: unknown } | null;
    } catch {
      datos = null;
    }
    if (!datos || !Array.isArray(datos.ofertas)) {
      throw new Error(`${accion}: la nube respondió algo que no es una lista de ofertas.`);
    }
    return datos.ofertas as Oferta[];
  }

  const exito = (accion: string) => async (res: Response): Promise<void> => {
    if (!res.ok) throw await fallo(accion, res);
  };

  const JSON_ = { 'Content-Type': 'application/json' };

  return {
    async cargarOfertas() {
      return pedir('cargar ofertas', `${urlOfertas}?perfil=${encodeURIComponent(nombre)}`, {}, (res) => listaDe('cargar ofertas', res));
    },
    async guardarOfertas(cambiadas) {
      if (cambiadas.length === 0) return;
      await pedir(
        'guardar ofertas',
        urlOfertas,
        { method: 'PUT', headers: JSON_, body: JSON.stringify({ perfil: nombre, ofertas: cambiadas }) },
        exito('guardar ofertas')
      );
    },
    async fusionarOfertas(ofertas) {
      return pedir(
        'fusionar ofertas',
        urlOfertas,
        { method: 'POST', headers: JSON_, body: JSON.stringify({ perfil: nombre, ofertas }) },
        (res) => listaDe('fusionar ofertas', res)
      );
    },
    async leerPerfilYaml() {
      return pedir('leer el perfil', urlPerfil, {}, async (res) => {
        if (res.status === 404) return null;
        if (!res.ok) throw await fallo('leer el perfil', res);
        return leerTexto('leer el perfil', res);
      });
    },
    async guardarPerfilYaml(yaml) {
      await pedir(
        'guardar el perfil',
        urlPerfil,
        { method: 'PUT', headers: { 'Content-Type': 'text/yaml' }, body: yaml },
        exito('guardar el perfil')
      );
    },
    async listarPerfiles() {
      return pedir('listar los perfiles', urlPerfiles, {}, async (res) => {
        if (!res.ok) throw await fallo('listar los perfiles', res);
        let datos: { perfiles?: unknown } | null = null;
        try {
          datos = JSON.parse(await leerTexto('listar los perfiles', res)) as { perfiles?: unknown } | null;
        } catch {
          datos = null;
        }
        const l = datos?.perfiles;
        if (!Array.isArray(l) || !l.every((x) => typeof x === 'string')) {
          throw new Error('listar los perfiles: la nube respondió algo que no es una lista de perfiles.');
        }
        return l as string[];
      });
    },
    async fechaPerfil() {
      return pedir('revisar la fecha del perfil', urlPerfil, {}, async (res) => {
        if (res.status === 404) return null;
        if (!res.ok) throw await fallo('revisar la fecha del perfil', res);
        const t = Date.parse(res.headers.get('last-modified') ?? '');
        return Number.isNaN(t) ? null : t;
      });
    },
  };
}
