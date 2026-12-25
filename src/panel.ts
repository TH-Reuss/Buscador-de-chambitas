import { spawn } from 'child_process';
import { obtenerAlmacen, textoModo, leerModo, leerConfigNube } from './almacen';
import { crearAlmacenLocal } from './almacen/local';
import { crearAlmacenNube } from './almacen/nube';
import { cargarEnv } from './env';
import { perfilArg } from './args';
import { crearServidorPanel, DestinoPerfil, FabricaPerfil, ListadoresPerfiles, contarOfertas, lineasInicioPanel, HOST_PANEL } from './panelserver';

const PUERTO = 4321;

// Qué perfil sirve este panel (undefined = el default, data/ofertas.json).
// Se elige con: npm run panel -- --perfil <nombre>
cargarEnv();
const PERFIL = perfilArg();
let almacen: ReturnType<typeof obtenerAlmacen>;
try {
  almacen = obtenerAlmacen(PERFIL);
} catch (e) {
  console.error(`\n❌ ${e instanceof Error ? e.message : e}\n`);
  process.exit(1);
}

function abrirNavegador(url: string) {
  // En Windows: cmd /c start. En Mac: open. En Linux: xdg-open.
  const plat = process.platform;
  if (plat === 'win32') spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore' });
  else if (plat === 'darwin') spawn('open', [url], { detached: true, stdio: 'ignore' });
  else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
}

// Los portales se guardan en local Y en la nube, sea cual sea el modo activo (el activo va primero).
function destinosPortales(perfil: string | undefined, almacen: ReturnType<typeof obtenerAlmacen>): DestinoPerfil[] {
  const local: DestinoPerfil = { nombre: 'local', almacen: leerModo() === 'local' ? almacen : crearAlmacenLocal(perfil) };
  let nube: DestinoPerfil;
  if (leerModo() === 'nube') nube = { nombre: 'nube', almacen };
  else {
    try {
      nube = { nombre: 'nube', almacen: crearAlmacenNube(leerConfigNube(), perfil) };
    } catch {
      nube = { nombre: 'nube', motivo: 'faltan credenciales de Supabase' };
    }
  }
  return leerModo() === 'nube' ? [nube, local] : [local, nube];
}

// Un almacén (y sus destinos de portales) por perfil; '' = el perfil por defecto.
const fabrica: FabricaPerfil = (p) => {
  const perfil = p === '' ? undefined : p;
  const a = obtenerAlmacen(perfil);
  return { almacen: a, destinos: destinosPortales(perfil, a) };
};

// Lista de perfiles del selector: los archivos locales y, si hay credenciales, los de la nube.
function listadores(): ListadoresPerfiles {
  let nube: ListadoresPerfiles['nube'];
  try {
    const cfg = leerConfigNube();
    nube = () => crearAlmacenNube(cfg).listarPerfiles();
  } catch {
    nube = undefined; // sin credenciales: el panel avisa y lista solo los locales
  }
  return { local: () => crearAlmacenLocal().listarPerfiles(), nube };
}

const servidor = crearServidorPanel(fabrica, PERFIL ?? '', textoModo(), listadores());

// Si el puerto ya está ocupado (típico: dejaste otro panel abierto), avisamos
// claro en vez de fallar en silencio y que el navegador muestre el panel viejo.
servidor.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code === 'EADDRINUSE') {
    console.error(
      `\n❌ El puerto ${PUERTO} ya está en uso. Seguramente tienes otro panel abierto.\n` +
        `   Cierra el otro panel (Ctrl+C en su ventana) y vuelve a intentar.\n` +
        `   Recuerda: se usa un panel a la vez, aunque sea de otro perfil.\n`
    );
  } else {
    console.error('\n❌ Error al abrir el panel:', e.message, '\n');
  }
  process.exit(1);
});

servidor.listen(PUERTO, HOST_PANEL, async () => {
  const url = `http://localhost:${PUERTO}`;
  const total = await contarOfertas(almacen, console.error);
  for (const l of lineasInicioPanel({ url, modo: textoModo(), local: leerModo() === 'local', perfil: PERFIL, total })) console.log(l);
  abrirNavegador(url);
});
