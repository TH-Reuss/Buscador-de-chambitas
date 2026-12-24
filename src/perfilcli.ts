import fs from 'fs';
import yaml from 'js-yaml';
import { obtenerAlmacen, Almacen } from './almacen';
import { cargarEnv } from './env';
import { perfilArg } from './args';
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

export async function guardarPerfil(almacen: Almacen, archivo: string): Promise<void> {
  let texto: string;
  try {
    texto = fs.readFileSync(archivo, 'utf8');
  } catch (e) {
    throw new Error(`No pude leer ${archivo}: ${e instanceof Error ? e.message : e}`);
  }
  validarPerfilYaml(texto);
  await almacen.guardarPerfilYaml(texto);
}

async function main() {
  cargarEnv();
  const argv = process.argv.slice(2);
  const cmd = leerComandoPerfil(argv);
  if (cmd.error) {
    console.error(`❌ ${cmd.error}`);
    process.exit(1);
  }
  const almacen = obtenerAlmacen(perfilArg(argv));
  if (cmd.comando === 'ver') {
    process.stdout.write(await verPerfil(almacen));
  } else {
    await guardarPerfil(almacen, cmd.archivo!);
    console.log('✅ Perfil guardado.');
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`❌ ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}
