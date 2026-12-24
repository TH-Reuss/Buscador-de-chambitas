import fs from 'fs';
import path from 'path';
import { Oferta } from './tipos';
import { perfilArg } from './args';

// Respaldo OPCIONAL en la nube (Supabase Storage). Sirve para que una corrida
// agendada en otra máquina (ej. en la nube) pueda recuperar tu lista de ofertas
// y tu perfil, y dejarlos guardados de vuelta. Sin variables de entorno, esto
// no se usa y el resto del proyecto funciona igual que siempre.
//
// Solo usa `fetch` (Node 18+). Sin dependencias nuevas.

export interface ConfigRespaldo {
  url: string;    // https://<proyecto>.supabase.co (sin barra final)
  key: string;    // secret key del proyecto (¡nunca compartirla ni subirla!)
  bucket: string; // bucket privado donde se guardan los archivos
}

export interface ClienteStorage {
  bajar(ruta: string): Promise<string | null>; // null = el archivo no existe
  subir(ruta: string, contenido: string, tipo: string): Promise<void>;
}

export function leerConfig(env: NodeJS.ProcessEnv = process.env): ConfigRespaldo | null {
  const url = (env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const key = (env.SUPABASE_SECRET_KEY ?? '').trim();
  if (!url || !key) return null;
  return { url, key, bucket: (env.SUPABASE_BUCKET ?? '').trim() || 'chambitas' };
}

// Carga el archivo .env (si existe) a process.env. Necesita Node 20.12+; en
// Node 18 simplemente no hace nada y las variables se exportan a mano.
// No pisa variables que ya estén definidas. Nunca lanza error.
export function cargarEnv(): void {
  try {
    const cargar = (process as any).loadEnvFile as ((ruta?: string) => void) | undefined;
    const ruta = path.join(process.cwd(), '.env');
    if (typeof cargar === 'function' && fs.existsSync(ruta)) cargar.call(process, ruta);
  } catch {
    // Un .env roto no debe tumbar nada: se ignora.
  }
}

// Cliente mínimo de Supabase Storage. `fetchFn` se puede reemplazar en los tests.
export function crearCliente(config: ConfigRespaldo, fetchFn: typeof fetch = fetch): ClienteStorage {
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
  const remotaPorId = new Map(remota.map((o) => [o.id, o]));
  const idsLocales = new Set(local.map((o) => o.id));
  const resultado = local.map((o) => {
    const r = remotaPorId.get(o.id);
    return r && tiempo(r) > tiempo(o) ? r : o;
  });
  for (const o of remota) if (!idsLocales.has(o.id)) resultado.push(o);
  return resultado;
}

export interface OpcionesSincronizar {
  cliente: ClienteStorage;
  perfil?: string;
  dirBase?: string; // por defecto, la carpeta actual
  log?: (msg: string) => void;
}

export interface ResumenRespaldo {
  ofertas: { local: number; remoto: number; total: number; soloRemotas: number };
  perfil: 'subido' | 'bajado' | 'ausente';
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

export async function sincronizar(opts: OpcionesSincronizar): Promise<ResumenRespaldo> {
  const { cliente, perfil } = opts;
  const base = opts.dirBase ?? process.cwd();
  const log = opts.log ?? (() => {});

  // Mismos nombres por perfil que usan store.ts y perfil.ts.
  const archivoOfertas = perfil ? `ofertas.${perfil}.json` : 'ofertas.json';
  const archivoPerfil = perfil ? `profile.${perfil}.yaml` : 'profile.yaml';
  const rutaOfertas = path.join(base, 'data', archivoOfertas);
  const rutaPerfil = path.join(base, archivoPerfil);

  // --- Ofertas: fusionar local + remoto y dejar el resultado en ambos lados ---
  const remotas = parsearOfertas(await cliente.bajar(archivoOfertas), `remoto (${archivoOfertas})`);
  const locales = fs.existsSync(rutaOfertas)
    ? parsearOfertas(fs.readFileSync(rutaOfertas, 'utf8'), `local (${archivoOfertas})`)
    : [];
  const idsLocales = new Set(locales.map((o) => o.id));
  const soloRemotas = new Set(remotas.filter((o) => !idsLocales.has(o.id)).map((o) => o.id)).size;

  const fusionadas = fusionar(locales, remotas);
  const json = JSON.stringify(fusionadas, null, 2);
  fs.mkdirSync(path.dirname(rutaOfertas), { recursive: true });
  fs.writeFileSync(rutaOfertas, json, 'utf8');
  await cliente.subir(archivoOfertas, json, 'application/json');
  log(
    `Ofertas: ${locales.length} locales, ${remotas.length} en la nube → ${fusionadas.length} en total ` +
      `(${soloRemotas} venían solo de la nube).`
  );

  // --- Perfil: si existe local se sube; si no, se intenta bajar ---
  let estadoPerfil: ResumenRespaldo['perfil'];
  if (fs.existsSync(rutaPerfil)) {
    await cliente.subir(archivoPerfil, fs.readFileSync(rutaPerfil, 'utf8'), 'text/yaml');
    estadoPerfil = 'subido';
    log(`Perfil: ${archivoPerfil} subido.`);
  } else {
    const remoto = await cliente.bajar(archivoPerfil);
    if (remoto !== null) {
      fs.writeFileSync(rutaPerfil, remoto, 'utf8');
      estadoPerfil = 'bajado';
      log(`Perfil: ${archivoPerfil} bajado de la nube.`);
    } else {
      estadoPerfil = 'ausente';
      log(`⚠️  No hay ${archivoPerfil} ni local ni en la nube (cópialo desde profile.example.yaml).`);
    }
  }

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
        '   (o ponlas en un archivo .env, mira .env.example):\n' +
        '     SUPABASE_URL         → URL de tu proyecto, ej. https://xxxx.supabase.co\n' +
        '     SUPABASE_SECRET_KEY  → secret key del proyecto\n' +
        '   Opcional:\n' +
        '     SUPABASE_BUCKET      → nombre del bucket (por defecto "chambitas")'
    );
    process.exit(1);
  }
  const perfil = perfilArg();
  console.log(`☁️  Respaldo en Supabase${perfil ? ` (perfil: ${perfil})` : ''}...`);
  const r = await sincronizar({ cliente: crearCliente(config), perfil, log: (m) => console.log(`   ${m}`) });
  console.log(`✅ Listo: ${r.ofertas.total} ofertas sincronizadas.`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`❌ ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}
