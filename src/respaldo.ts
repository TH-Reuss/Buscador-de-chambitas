import fs from 'fs';
import path from 'path';
import { Oferta } from './tipos';
import { perfilArg } from './args';

// Respaldo OPCIONAL en la nube (Supabase). Sirve para que una corrida
// agendada en otra máquina (ej. en la nube) pueda recuperar tu lista de ofertas
// y tu perfil, y dejarlos guardados de vuelta. Sin variables de entorno, esto
// no se usa y el resto del proyecto funciona igual que siempre.
//
// Dos modos:
//  - 'funcion': habla con la Edge Function `chambitas` usando una llave propia
//    (CHAMBITAS_SYNC_KEY) que solo llega a esa API. Recomendado.
//  - 'storage': habla con Supabase Storage usando la secret key del proyecto
//    (SUPABASE_SECRET_KEY), que puede todo. Modo original.
//
// Solo usa `fetch` (Node 18+). Sin dependencias nuevas.

export interface ConfigRespaldo {
  modo: 'funcion' | 'storage';
  url: string;    // https://<proyecto>.supabase.co (sin barra final)
  key: string;    // funcion: CHAMBITAS_SYNC_KEY; storage: secret key (¡nunca compartirla ni subirla!)
  bucket: string; // solo modo storage: bucket privado donde se guardan los archivos ('' en funcion)
}

export interface ClienteStorage {
  bajar(ruta: string): Promise<string | null>; // null = el archivo no existe
  subir(ruta: string, contenido: string, tipo: string): Promise<void>;
  modificado(ruta: string): Promise<number | null>; // fecha (ms) en la nube; null = no existe o no se sabe
}

export function leerConfig(env: NodeJS.ProcessEnv = process.env): ConfigRespaldo | null {
  const url = (env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  if (!url) return null;
  // Si hay llave de la función, manda (aunque también exista la secret key).
  const syncKey = (env.CHAMBITAS_SYNC_KEY ?? '').trim();
  if (syncKey) return { modo: 'funcion', url, key: syncKey, bucket: '' };
  const key = (env.SUPABASE_SECRET_KEY ?? '').trim();
  if (!key) return null;
  return { modo: 'storage', url, key, bucket: (env.SUPABASE_BUCKET ?? '').trim() || 'chambitas' };
}

export interface OpcionesEnv {
  dir?: string; // carpeta donde buscar el .env (por defecto, la actual)
  cargar?: (ruta: string) => void; // por defecto, process.loadEnvFile
  avisar?: (msg: string) => void;
}

// Carga el archivo .env (si existe) a process.env. Necesita Node 20.12+; en
// Node 18 simplemente no hace nada y las variables se exportan a mano.
// No pisa variables que ya estén definidas. Nunca lanza error, pero si el .env
// existe y no se pudo leer lo avisa (si no, el error parecería "faltan variables").
export function cargarEnv(opts: OpcionesEnv = {}): void {
  const avisar = opts.avisar ?? ((m: string) => console.warn(m));
  const nativo = (process as any).loadEnvFile as ((ruta?: string) => void) | undefined;
  const cargar = opts.cargar ?? (typeof nativo === 'function' ? (ruta: string) => nativo.call(process, ruta) : undefined);
  const ruta = path.join(opts.dir ?? process.cwd(), '.env');
  if (!cargar || !fs.existsSync(ruta)) return;
  try {
    cargar(ruta);
  } catch (e) {
    avisar(`⚠️  No pude leer .env: ${e instanceof Error ? e.message : e}`);
  }
}

// Cliente mínimo de Supabase Storage. `fetchFn` se puede reemplazar en los tests.
export function crearCliente(config: Omit<ConfigRespaldo, 'modo'>, fetchFn: typeof fetch = fetch): ClienteStorage {
  const codificar = (ruta: string) => ruta.split('/').map(encodeURIComponent).join('/');
  const auth = { apikey: config.key, Authorization: `Bearer ${config.key}` };

  // Mensaje de error corto, sin la clave.
  async function fallo(accion: string, ruta: string, res: Response): Promise<Error> {
    const cuerpo = (await res.text().catch(() => '')).slice(0, 200);
    return new Error(`${accion} ${ruta} falló (HTTP ${res.status}): ${cuerpo}`);
  }

  return {
    async bajar(ruta) {
      const res = await fetchFn(
        `${config.url}/storage/v1/object/authenticated/${config.bucket}/${codificar(ruta)}`,
        { headers: auth }
      );
      if (res.ok) return res.text();
      // Supabase responde 404, o 400 con {"statusCode":"404"}, si el archivo no existe.
      const cuerpo = await res.text().catch(() => '');
      if (res.status === 404) return null;
      if (res.status === 400 && /"statusCode"\s*:\s*"?404"?/.test(cuerpo)) return null;
      throw new Error(`bajar ${ruta} falló (HTTP ${res.status}): ${cuerpo.slice(0, 200)}`);
    },
    async subir(ruta, contenido, tipo) {
      const res = await fetchFn(`${config.url}/storage/v1/object/${config.bucket}/${codificar(ruta)}`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': tipo, 'x-upsert': 'true' },
        body: contenido,
      });
      if (!res.ok) throw await fallo('subir', ruta, res);
    },
    async modificado(ruta) {
      const res = await fetchFn(
        `${config.url}/storage/v1/object/authenticated/${config.bucket}/${codificar(ruta)}`,
        { method: 'HEAD', headers: auth }
      );
      // "No existe" (404, o 400 como en bajar) → null. Cualquier otro error se
      // lanza: tomarlo como "no sé la fecha" haría ganar al local y pisaría la nube.
      if (res.status === 404 || res.status === 400) return null;
      if (!res.ok) throw new Error(`revisar la fecha de ${ruta} falló (HTTP ${res.status})`);
      const t = Date.parse(res.headers.get('last-modified') ?? '');
      return Number.isNaN(t) ? null : t;
    },
  };
}

// --- Modo Edge Function ---------------------------------------------------

export interface ClienteFuncion {
  // Manda tus ofertas y devuelve la lista completa fusionada del servidor.
  ofertas(perfil: string, ofertas: Oferta[]): Promise<Oferta[]>;
  // El perfil (YAML) con la misma interfaz que Storage, para reusar su lógica.
  perfil: ClienteStorage;
}

export function crearClienteFuncion(config: ConfigRespaldo, fetchFn: typeof fetch = fetch): ClienteFuncion {
  const base = `${config.url}/functions/v1/chambitas`;
  const auth = { 'x-api-key': config.key };

  // Mensaje de error corto, sin la llave.
  async function fallo(accion: string, res: Response): Promise<Error> {
    const cuerpo = (await res.text().catch(() => '')).slice(0, 200);
    return new Error(`${accion} falló (HTTP ${res.status}): ${cuerpo}`);
  }

  // "profile.yaml" → "" (perfil por defecto); "profile.qa.yaml" → "qa".
  function urlPerfil(archivo: string): string {
    const m = /^profile(?:\.(.+))?\.yaml$/.exec(archivo);
    if (!m) throw new Error(`Nombre de perfil no válido: ${archivo}`);
    return `${base}/perfil?nombre=${encodeURIComponent(m[1] ?? '')}`;
  }

  return {
    async ofertas(perfil, ofertas) {
      const res = await fetchFn(`${base}/ofertas`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ perfil, ofertas }),
      });
      if (!res.ok) throw await fallo('sincronizar ofertas', res);
      const datos = (await res.json().catch(() => null)) as { ofertas?: unknown } | null;
      if (!datos || !Array.isArray(datos.ofertas)) throw new Error('La función respondió algo que no es una lista de ofertas.');
      return datos.ofertas as Oferta[];
    },
    perfil: {
      async bajar(archivo) {
        const res = await fetchFn(urlPerfil(archivo), { headers: auth });
        if (res.ok) return res.text();
        if (res.status === 404) return null;
        throw await fallo(`bajar ${archivo}`, res);
      },
      async subir(archivo, contenido, tipo) {
        const res = await fetchFn(urlPerfil(archivo), {
          method: 'PUT',
          headers: { ...auth, 'Content-Type': tipo },
          body: contenido,
        });
        if (!res.ok) throw await fallo(`subir ${archivo}`, res);
      },
      async modificado(archivo) {
        const res = await fetchFn(urlPerfil(archivo), { headers: auth });
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`revisar la fecha de ${archivo} falló (HTTP ${res.status})`);
        const t = Date.parse(res.headers.get('last-modified') ?? '');
        return Number.isNaN(t) ? null : t;
      },
    },
  };
}

// Fecha como número; lo que falte o sea inválido cuenta como "la más vieja".
function tiempo(o: Oferta): number {
  const t = Date.parse(o.actualizada_en);
  return Number.isNaN(t) ? -Infinity : t;
}

// Une dos listas por id. Si una oferta está en ambas gana la de `actualizada_en`
// más reciente (empate → la local). Nunca se borra nada. Orden: primero las
// locales (reemplazadas en su lugar si gana la remota) y luego las solo remotas.
export function fusionar(local: Oferta[], remota: Oferta[]): Oferta[] {
  // Si la remota trae un id repetido, vale la copia más reciente.
  const remotaPorId = new Map<string, Oferta>();
  for (const o of remota) {
    const previa = remotaPorId.get(o.id);
    if (!previa || tiempo(o) > tiempo(previa)) remotaPorId.set(o.id, o);
  }
  const idsLocales = new Set(local.map((o) => o.id));
  const resultado = local.map((o) => {
    const r = remotaPorId.get(o.id);
    return r && tiempo(r) > tiempo(o) ? r : o;
  });
  for (const [id, o] of remotaPorId) if (!idsLocales.has(id)) resultado.push(o);
  return resultado;
}

// Escribe en un temporal y lo renombra: si se corta a la mitad, el archivo
// original queda intacto (nunca un JSON truncado).
function escribirSeguro(ruta: string, contenido: string): void {
  const temporal = `${ruta}.${process.pid}.tmp`;
  fs.writeFileSync(temporal, contenido, 'utf8');
  fs.renameSync(temporal, ruta);
}

// Veces que se vuelve a mirar la nube antes de subir, por si otra máquina
// subió algo mientras tanto.
const MAX_REINTENTOS = 3;

export interface OpcionesSincronizar {
  cliente: ClienteStorage;
  perfil?: string;
  dirBase?: string; // por defecto, la carpeta actual
  log?: (msg: string) => void;
}

export interface ResumenRespaldo {
  ofertas: { local: number; remoto: number; total: number; soloRemotas: number };
  perfil: 'subido' | 'bajado' | 'igual' | 'ausente';
}

// Lee un JSON que debe ser un arreglo; si no existe devuelve []. Si está roto, lanza.
function parsearOfertas(texto: string | null, origen: string): Oferta[] {
  if (texto === null) return [];
  let datos: unknown;
  try {
    datos = JSON.parse(texto);
  } catch {
    throw new Error(`El JSON ${origen} está dañado; no toqué nada.`);
  }
  if (!Array.isArray(datos)) throw new Error(`El JSON ${origen} no es una lista de ofertas; no toqué nada.`);
  return datos as Oferta[];
}

// Perfil: gana el más reciente. Sirve para ambos modos (Storage y Edge Function).
async function sincronizarPerfil(
  cliente: ClienteStorage,
  rutaPerfil: string,
  archivoPerfil: string,
  log: (msg: string) => void
): Promise<ResumenRespaldo['perfil']> {
  // Fecha del archivo local vs. la de la nube.
  // Si solo existe en un lado, se copia al otro. Si son iguales, no se toca.
  // Si no se sabe la fecha de la nube, manda el local (como antes).
  // OJO: la fecha de la nube es cuándo se SUBIÓ, no cuándo se editó. Si editas el
  // perfil en dos PCs sin sincronizar entre medio, puede ganar el equivocado; por
  // eso, antes de reemplazar un perfil local, se guarda una copia en .bak.
  let estadoPerfil: ResumenRespaldo['perfil'];
  const remoto = await cliente.bajar(archivoPerfil);
  const local = fs.existsSync(rutaPerfil) ? fs.readFileSync(rutaPerfil, 'utf8') : null;
  if (local === null && remoto === null) {
    estadoPerfil = 'ausente';
    log(`⚠️  No hay ${archivoPerfil} ni local ni en la nube (cópialo desde profile.example.yaml).`);
  } else if (local === remoto) {
    estadoPerfil = 'igual';
    log(`Perfil: ${archivoPerfil} ya está al día.`);
  } else {
    let bajar = local === null;
    if (local !== null && remoto !== null) {
      const fechaNube = await cliente.modificado(archivoPerfil);
      bajar = fechaNube !== null && fechaNube > fs.statSync(rutaPerfil).mtimeMs;
    }
    if (bajar) {
      if (local !== null) {
        fs.writeFileSync(`${rutaPerfil}.bak`, local, 'utf8');
        log(`⚠️  Reemplacé tu ${archivoPerfil} por el de la nube; el anterior quedó en ${archivoPerfil}.bak.`);
      }
      escribirSeguro(rutaPerfil, remoto!);
      estadoPerfil = 'bajado';
      log(`Perfil: ${archivoPerfil} bajado de la nube (era el más reciente).`);
    } else {
      await cliente.subir(archivoPerfil, local!, 'text/yaml');
      estadoPerfil = 'subido';
      log(`Perfil: ${archivoPerfil} subido.`);
    }
  }
  return estadoPerfil;
}

export async function sincronizar(opts: OpcionesSincronizar): Promise<ResumenRespaldo> {
  const { cliente, perfil } = opts;
  const base = opts.dirBase ?? process.cwd();
  const log = opts.log ?? (() => {});

  const { archivoOfertas, archivoPerfil, rutaOfertas, rutaPerfil } = rutasDe(base, perfil);

  // --- Ofertas: fusionar local + remoto y dejar el resultado en ambos lados ---
  const locales = leerOfertasLocales(rutaOfertas, archivoOfertas);
  let textoRemoto = await cliente.bajar(archivoOfertas);
  let remotas = parsearOfertas(textoRemoto, `remoto (${archivoOfertas})`);
  let fusionadas = fusionar(locales, remotas);
  // Antes de subir, se vuelve a mirar la nube: si otra máquina subió algo en el
  // intertanto, se fusiona también (así no se pisan sus cambios). Queda una
  // ventana mínima entre esta última lectura y la subida.
  for (let i = 0; i < MAX_REINTENTOS; i++) {
    const otraVez = await cliente.bajar(archivoOfertas);
    if (otraVez === textoRemoto) break;
    textoRemoto = otraVez;
    remotas = parsearOfertas(textoRemoto, `remoto (${archivoOfertas})`);
    fusionadas = fusionar(fusionadas, remotas);
  }
  // Justo antes de reemplazar el archivo local se vuelve a leer: si el panel o una
  // búsqueda lo cambió mientras se esperaba a la red, esos cambios se conservan.
  if (fs.existsSync(rutaOfertas)) {
    const ahora = parsearOfertas(fs.readFileSync(rutaOfertas, 'utf8'), `local (${archivoOfertas})`);
    fusionadas = fusionar(ahora, fusionadas);
  }
  const idsLocales = new Set(locales.map((o) => o.id));
  const soloRemotas = fusionadas.filter((o) => !idsLocales.has(o.id)).length;

  const json = JSON.stringify(fusionadas, null, 2);
  fs.mkdirSync(path.dirname(rutaOfertas), { recursive: true });
  escribirSeguro(rutaOfertas, json);
  await cliente.subir(archivoOfertas, json, 'application/json');
  log(
    `Ofertas: ${locales.length} locales, ${remotas.length} en la nube → ${fusionadas.length} en total ` +
      `(${soloRemotas} venían solo de la nube).`
  );

  const estadoPerfil = await sincronizarPerfil(cliente, rutaPerfil, archivoPerfil, log);

  return {
    ofertas: { local: locales.length, remoto: remotas.length, total: fusionadas.length, soloRemotas },
    perfil: estadoPerfil,
  };
}

// Nombres por perfil, los mismos que usan store.ts y perfil.ts.
function rutasDe(base: string, perfil?: string) {
  const archivoOfertas = perfil ? `ofertas.${perfil}.json` : 'ofertas.json';
  const archivoPerfil = perfil ? `profile.${perfil}.yaml` : 'profile.yaml';
  return {
    archivoOfertas,
    archivoPerfil,
    rutaOfertas: path.join(base, 'data', archivoOfertas),
    rutaPerfil: path.join(base, archivoPerfil),
  };
}

function leerOfertasLocales(ruta: string, archivo: string): Oferta[] {
  return fs.existsSync(ruta) ? parsearOfertas(fs.readFileSync(ruta, 'utf8'), `local (${archivo})`) : [];
}

export interface OpcionesFuncion {
  cliente: ClienteFuncion;
  perfil?: string;
  dirBase?: string;
  log?: (msg: string) => void;
}

// Igual que `sincronizar`, pero hablando con la Edge Function: el servidor
// fusiona las ofertas (gana la más reciente, nunca borra) y devuelve la lista.
export async function sincronizarConFuncion(opts: OpcionesFuncion): Promise<ResumenRespaldo> {
  const { cliente, perfil } = opts;
  const log = opts.log ?? (() => {});
  const { archivoOfertas, archivoPerfil, rutaOfertas, rutaPerfil } = rutasDe(opts.dirBase ?? process.cwd(), perfil);

  // Si el JSON local está roto, lanza aquí: no se manda ni se escribe nada.
  const locales = leerOfertasLocales(rutaOfertas, archivoOfertas);
  const remotas = await cliente.ofertas(perfil ?? '', locales);

  // Justo antes de escribir se vuelve a leer: si el panel o una búsqueda cambió el
  // archivo mientras se esperaba a la red, esos cambios se conservan.
  const ahora = leerOfertasLocales(rutaOfertas, archivoOfertas);
  let fusionadas = fusionar(ahora, remotas);
  // Si hubo cambios locales que el servidor no vio, se le mandan (una sola vez).
  if (JSON.stringify(ahora) !== JSON.stringify(locales)) {
    fusionadas = fusionar(fusionadas, await cliente.ofertas(perfil ?? '', fusionadas));
    // Se relee otra vez: lo que cambie durante este segundo envío se conserva en local
    // (y el servidor lo recibe en la próxima sincronización).
    fusionadas = fusionar(leerOfertasLocales(rutaOfertas, archivoOfertas), fusionadas);
  }
  const idsLocales = new Set(locales.map((o) => o.id));
  const soloRemotas = fusionadas.filter((o) => !idsLocales.has(o.id)).length;

  fs.mkdirSync(path.dirname(rutaOfertas), { recursive: true });
  escribirSeguro(rutaOfertas, JSON.stringify(fusionadas, null, 2));
  log(
    `Ofertas: ${locales.length} locales, ${remotas.length} en la nube → ${fusionadas.length} en total ` +
      `(${soloRemotas} venían solo de la nube).`
  );

  const estadoPerfil = await sincronizarPerfil(cliente.perfil, rutaPerfil, archivoPerfil, log);
  return {
    ofertas: { local: locales.length, remoto: remotas.length, total: fusionadas.length, soloRemotas },
    perfil: estadoPerfil,
  };
}

async function main(): Promise<void> {
  cargarEnv();
  const config = leerConfig();
  if (!config) {
    console.error(
      '❌ Falta configurar el respaldo en la nube. Define estas variables de entorno\n' +
        '   (o ponlas en un archivo .env en esta carpeta, una por línea: NOMBRE=valor):\n' +
        '     SUPABASE_URL         → URL de tu proyecto, ej. https://xxxx.supabase.co\n' +
        '   y UNA de estas dos llaves:\n' +
        '     CHAMBITAS_SYNC_KEY   → (recomendada) llave de la Edge Function "chambitas";\n' +
        '                            solo llega a esa API, no al resto del proyecto\n' +
        '     SUPABASE_SECRET_KEY  → secret key del proyecto (modo Storage; puede todo)\n' +
        '   Opcional (solo modo Storage):\n' +
        '     SUPABASE_BUCKET      → nombre del bucket (por defecto "chambitas")'
    );
    process.exit(1);
  }
  const perfil = perfilArg();
  console.log(
    `☁️  Respaldo en Supabase (${config.modo === 'funcion' ? 'Edge Function' : 'Storage'})${perfil ? ` (perfil: ${perfil})` : ''}...`
  );
  const log = (m: string) => console.log(`   ${m}`);
  const r =
    config.modo === 'funcion'
      ? await sincronizarConFuncion({ cliente: crearClienteFuncion(config), perfil, log })
      : await sincronizar({ cliente: crearCliente(config), perfil, log });
  console.log(`✅ Listo: ${r.ofertas.total} ofertas sincronizadas.`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`❌ ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}
