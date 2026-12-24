import { spawn } from 'child_process';
import { obtenerAlmacen, textoModo } from './almacen';
import { cargarEnv } from './env';
import { perfilArg } from './args';
import { crearServidorPanel, contarOfertas } from './panelserver';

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

const servidor = crearServidorPanel(almacen, PERFIL);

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

servidor.listen(PUERTO, async () => {
  const url = `http://localhost:${PUERTO}`;
  const total = await contarOfertas(almacen, console.error);
  console.log(`\n🖥️  Panel abierto en ${url}`);
  console.log(`   ${textoModo()}`);
  if (PERFIL) console.log(`   Perfil: ${PERFIL} (data/ofertas.${PERFIL}.json)`);
  console.log(total === null ? `   No pude contar las ofertas (ver el aviso de arriba).` : `   ${total} ofertas en tu lista.`);
  console.log(`   (Deja esta ventana abierta mientras usas el panel. Ctrl+C para cerrar.)\n`);
  abrirNavegador(url);
});
