import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { obtenerAlmacen, leerModo, nombreModo, Almacen, ModoAlmacenamiento } from './almacen';
import { cargarEnv } from './env';
import { perfilArg, nombrePerfil } from './args';
import { parsearPerfil } from './perfil';

// Ver y guardar el perfil (YAML) en el almacén activo (local o nube).
//   npm run perfil -- ver [--perfil X]
//   npm run perfil -- guardar <archivo> [--perfil X]

export interface ComandoPerfil {
  comando?: 'ver' | 'guardar';
  archivo?: string;
  error?: string;
}

// Argumentos sin las opciones de perfil (--perfil X, --perfil=X, -p X).
function posicionales(argv: string[]): string[] {
  const r: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--perfil' || a === '-p') i++;
    else if (!a.startsWith('--perfil=')) r.push(a);
  }
  return r;
}

export function leerComandoPerfil(argv: string[]): ComandoPerfil {
  const [comando, archivo] = posicionales(argv);
  if (comando === 'ver') return { comando };
  if (comando === 'guardar') {
    return archivo ? { comando, archivo } : { error: 'Falta el archivo: npm run perfil -- guardar <archivo> [--perfil X]' };
  }
  return { error: 'Uso: npm run perfil -- ver [--perfil X]  |  npm run perfil -- guardar <archivo> [--perfil X]' };
}

// Rechaza lo que no sirve como perfil. parsearPerfil es permisivo (rellena valores por
// defecto), así que además se exige un mapa YAML y listas donde corresponde.
export function validarPerfilYaml(texto: string): void {
  let bruto: unknown;
  try {
    bruto = yaml.load(texto);
  } catch (e) {
    throw new Error(`El YAML del perfil no es válido: ${e instanceof Error ? e.message.split('\n')[0] : e}`);
  }
  if (bruto === null || typeof bruto !== 'object' || Array.isArray(bruto)) {
    throw new Error('El perfil debe ser un mapa YAML de clave: valor (está vacío o es texto/lista suelta).');
  }
  const mapa = bruto as Record<string, unknown>;
  for (const clave of ['busquedas', 'skills', 'evitar']) {
    if (mapa[clave] !== undefined && !Array.isArray(mapa[clave])) {
      throw new Error(`En el perfil, "${clave}" debe ser una lista.`);
    }
  }
  parsearPerfil(texto);
}

export async function verPerfil(almacen: Almacen): Promise<string> {
  const texto = await almacen.leerPerfilYaml();
  if (texto === null) throw new Error('No hay perfil guardado todavía. Crea uno con: npm run perfil -- guardar <archivo>');
  return texto;
}

export interface OpcionesGuardar {
  modo?: ModoAlmacenamiento;
  perfil?: string; // solo para nombrar el respaldo
  dirRespaldo?: string; // por defecto os.tmpdir()
  ahora?: () => Date;
}

// En modo nube se guarda antes una copia del perfil anterior en la carpeta temporal (el modo local
// ya deja un .bak al lado). Devuelve la ruta de esa copia, si se hizo.
export async function guardarPerfil(almacen: Almacen, archivo: string, opciones: OpcionesGuardar = {}): Promise<{ respaldo?: string }> {
  let texto: string;
  try {
    texto = fs.readFileSync(archivo, 'utf8');
  } catch (e) {
    throw new Error(`No pude leer ${archivo}: ${e instanceof Error ? e.message : e}`);
  }
  validarPerfilYaml(texto);
  let respaldo: string | undefined;
  if (opciones.modo === 'nube') {
    const previo = await almacen.leerPerfilYaml();
    if (previo !== null) {
      const marca = (opciones.ahora?.() ?? new Date()).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
      const nombre = nombrePerfil(opciones.perfil) || 'default';
      // Por defecto, una subcarpeta privada (mkdtemp, 0700) para no usar nombres predecibles en el tmp
      // compartido. Creación exclusiva ('wx'): nunca se pisa ni se sigue un archivo/enlace existente.
      const carpeta = opciones.dirRespaldo ?? fs.mkdtempSync(path.join(os.tmpdir(), 'chambitas-'));
      respaldo = escribirExclusivo(carpeta, `chambitas-perfil-${nombre}-${marca}`, previo);
    }
  }
  try {
    await almacen.guardarPerfilYaml(texto);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Si la petición llegó al servidor pero se perdió la respuesta, el perfil pudo cambiar igual:
    // hay que saber dónde quedó el anterior.
    throw new Error(respaldo ? `${msg} (copia del perfil anterior: ${respaldo})` : msg);
  }
  return { respaldo };
}

function escribirExclusivo(carpeta: string, base: string, contenido: string): string {
  for (let n = 0; ; n++) {
    const ruta = path.join(carpeta, `${base}${n ? `-${n}` : ''}.yaml`);
    try {
      fs.writeFileSync(ruta, contenido, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      return ruta;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n >= 99) throw e;
    }
  }
}

export function mensajeGuardado(env: Record<string, string | undefined> = process.env): string {
  return `✅ Perfil guardado (${nombreModo(env)}).`;
}

async function main() {
  cargarEnv();
  const argv = process.argv.slice(2);
  const cmd = leerComandoPerfil(argv);
  if (cmd.error) {
    console.error(`❌ ${cmd.error}`);
    process.exit(1);
  }
  const perfil = perfilArg(argv);
  const almacen = obtenerAlmacen(perfil);
  if (cmd.comando === 'ver') {
    process.stdout.write(await verPerfil(almacen));
  } else {
    const { respaldo } = await guardarPerfil(almacen, cmd.archivo!, { modo: leerModo(), perfil });
    console.log(mensajeGuardado());
    if (respaldo) console.log(`   Copia del perfil anterior: ${respaldo}`);
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`❌ ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}
