import fs from 'fs';
import { crearAlmacenLocal, rutasLocales } from './almacen/local';
import { crearAlmacenNube, ConfigNube } from './almacen/nube';
import { leerConfigNube } from './almacen';
import { cargarEnv } from './env';
import { perfilArg, valorOpcion } from './args';
import { Oferta } from './tipos';

// Copia perfil y ofertas entre los archivos locales y la nube (Supabase). No depende de
// CHAMBITAS_ALMACENAMIENTO: solo necesita SUPABASE_URL y CHAMBITAS_SYNC_KEY.
//   npm run migrar -- --a nube  [--perfil X]   archivos → nube (fusiona, nunca borra)
//   npm run migrar -- --a local [--perfil X]   nube → archivos (deja .bak de lo que reemplaza)

export type Direccion = 'nube' | 'local';

export function leerDireccion(argv: string[]): { direccion?: Direccion; error?: string } {
  const v = valorOpcion(argv, '--a')?.trim().toLowerCase();
  if (v === 'nube' || v === 'local') return { direccion: v };
  return { error: v === undefined ? 'Falta --a: usa --a nube o --a local.' : `--a debe ser "nube" o "local" (recibí "${v}").` };
}

export interface OpcionesMigrar {
  direccion: Direccion;
  perfil?: string;
  dirBase?: string;
  config: ConfigNube;
  fetchFn?: typeof fetch;
  log?: (msg: string) => void;
}

export interface ResumenMigracion {
  ofertas: { locales: number; nube: number; total: number; escritas: number };
  perfil: 'subido' | 'bajado' | 'igual' | 'sin-perfil-local' | 'sin-perfil-nube' | 'nube-mas-reciente';
}

const tiempo = (o: Oferta) => {
  const t = Date.parse(o.actualizada_en);
  return Number.isNaN(t) ? -Infinity : t;
};

// Ofertas de la nube que hay que escribir en local: las que faltan, las más recientes y
// las de empate que difieren (la nube es el origen). Las locales más nuevas se respetan.
export function ofertasACopiar(local: Oferta[], nube: Oferta[]): Oferta[] {
  const porId = new Map(local.map((o) => [o.id, o]));
  return nube.filter((n) => {
    const l = porId.get(n.id);
    if (!l) return true;
    if (tiempo(n) !== tiempo(l)) return tiempo(n) > tiempo(l);
    return JSON.stringify(n) !== JSON.stringify(l);
  });
}

export async function migrar(opts: OpcionesMigrar): Promise<ResumenMigracion> {
  const log = opts.log ?? (() => {});
  const local = crearAlmacenLocal(opts.perfil, opts.dirBase);
  const nube = crearAlmacenNube(opts.config, opts.perfil, opts.fetchFn);
  const { rutaPerfil, rutaOfertas } = rutasLocales(opts.perfil, opts.dirBase);
  return opts.direccion === 'nube'
    ? haciaNube(local, nube, rutaPerfil, log)
    : haciaLocal(local, nube, rutaPerfil, rutaOfertas, log);
}

async function haciaNube(
  local: ReturnType<typeof crearAlmacenLocal>,
  nube: ReturnType<typeof crearAlmacenNube>,
  rutaPerfil: string,
  log: (m: string) => void
): Promise<ResumenMigracion> {
  // Si el JSON local está roto, lanza aquí antes de hablar con la nube.
  const locales = await local.cargarOfertas();
  let total = 0;
  if (locales.length > 0) {
    total = (await nube.fusionarOfertas(locales)).length;
    log(`Ofertas: ${locales.length} locales enviadas; la nube queda con ${total}.`);
  } else {
    log('Ofertas: no hay ofertas locales para enviar.');
  }

  let perfil: ResumenMigracion['perfil'];
  const yamlLocal = await local.leerPerfilYaml();
  if (yamlLocal === null) {
    perfil = 'sin-perfil-local';
    log('Perfil: no hay perfil local; no toqué el de la nube.');
  } else {
    const yamlNube = await nube.leerPerfilYaml();
    if (yamlNube === null) {
      await nube.guardarPerfilYaml(yamlLocal);
      perfil = 'subido';
      log('Perfil: subido a la nube.');
    } else if (yamlNube === yamlLocal) {
      perfil = 'igual';
      log('Perfil: ya era igual en la nube.');
    } else {
      // Gana el más reciente: mtime del archivo vs. fecha de la nube. Sin fecha de la nube,
      // se conserva la de la nube (no se pisa nada a ciegas).
      const fechaNube = await nube.fechaPerfil();
      if (fechaNube !== null && fs.statSync(rutaPerfil).mtimeMs > fechaNube) {
        fs.writeFileSync(`${rutaPerfil}.nube.bak`, yamlNube, 'utf8');
        await nube.guardarPerfilYaml(yamlLocal);
        perfil = 'subido';
        log(`Perfil: tu perfil local era más reciente y reemplazó al de la nube (la copia anterior quedó en ${rutaPerfil}.nube.bak).`);
      } else {
        perfil = 'nube-mas-reciente';
        log('Perfil: el de la nube es distinto y más reciente (o no tiene fecha); lo dejé como está. Para reemplazarlo, edítalo con npm run perfil -- guardar <archivo>.');
      }
    }
  }
  return { ofertas: { locales: locales.length, nube: total, total, escritas: 0 }, perfil };
}

async function haciaLocal(
  local: ReturnType<typeof crearAlmacenLocal>,
  nube: ReturnType<typeof crearAlmacenNube>,
  rutaPerfil: string,
  rutaOfertas: string,
  log: (m: string) => void
): Promise<ResumenMigracion> {
  // Ambas lecturas primero: si algo falla, no se escribe nada.
  const locales = await local.cargarOfertas();
  const remotas = await nube.cargarOfertas();
  const yamlNube = await nube.leerPerfilYaml();
  const yamlLocal = await local.leerPerfilYaml();

  const copiar = ofertasACopiar(locales, remotas);
  if (copiar.length > 0) {
    if (fs.existsSync(rutaOfertas)) fs.copyFileSync(rutaOfertas, `${rutaOfertas}.bak`);
    await local.guardarOfertas(copiar);
    log(`Ofertas: ${remotas.length} en la nube, ${copiar.length} escritas en local${fs.existsSync(`${rutaOfertas}.bak`) ? ` (copia anterior en ${rutaOfertas}.bak)` : ''}.`);
  } else {
    log(`Ofertas: ${remotas.length} en la nube; el archivo local ya estaba al día.`);
  }
  const total = new Set([...locales, ...remotas].map((o) => o.id)).size;

  let perfil: ResumenMigracion['perfil'];
  if (yamlNube === null) {
    perfil = 'sin-perfil-nube';
    log('Perfil: no hay perfil en la nube; no toqué el local.');
  } else if (yamlNube === yamlLocal) {
    perfil = 'igual';
    log('Perfil: ya era igual en local.');
  } else {
    if (yamlLocal !== null) fs.writeFileSync(`${rutaPerfil}.bak`, yamlLocal, 'utf8');
    await local.guardarPerfilYaml(yamlNube);
    perfil = 'bajado';
    log(`Perfil: bajado de la nube${yamlLocal !== null ? ` (el local anterior quedó en ${rutaPerfil}.bak)` : ''}.`);
  }
  return { ofertas: { locales: locales.length, nube: remotas.length, total, escritas: copiar.length }, perfil };
}

async function main() {
  cargarEnv();
  const argv = process.argv.slice(2);
  const { direccion, error } = leerDireccion(argv);
  if (error || !direccion) {
    console.error(`❌ ${error}\n   Uso: npm run migrar -- --a nube|local [--perfil X]`);
    process.exit(1);
  }
  const perfil = perfilArg(argv);
  const config = leerConfigNube();
  console.log(`\n🚚 Migrando ${direccion === 'nube' ? 'archivos locales → nube' : 'nube → archivos locales'}${perfil ? ` (perfil: ${perfil})` : ''}...`);
  const r = await migrar({ direccion, perfil, config, log: (m) => console.log(`   ${m}`) });
  console.log(`✅ Listo: ${r.ofertas.total} ofertas en total; perfil: ${r.perfil}.\n`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`❌ ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}
