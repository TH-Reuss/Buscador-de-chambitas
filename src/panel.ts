import http from 'http';
import { spawn } from 'child_process';
import { cambiarEstado, marcarVisitada } from './store';
import { obtenerAlmacen, textoModo } from './almacen';
import { cargarEnv } from './env';
import { perfilArg } from './args';
import { Estado } from './tipos';
import { paginaHtml } from './html';
import { generarCsv } from './exportar';

const PUERTO = 4321;

// Qué perfil sirve este panel (undefined = el default, data/ofertas.json).
// Se elige con: npm run panel -- --perfil <nombre>
cargarEnv();
const PERFIL = perfilArg();
const almacen = obtenerAlmacen(PERFIL);

function abrirNavegador(url: string) {
  // En Windows: cmd /c start. En Mac: open. En Linux: xdg-open.
  const plat = process.platform;
  if (plat === 'win32') spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore' });
  else if (plat === 'darwin') spawn('open', [url], { detached: true, stdio: 'ignore' });
  else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
}

function enviarJson(res: http.ServerResponse, data: unknown, codigo = 200) {
  res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

// Si el almacén falla (p. ej. JSON roto), responde 500 en vez de dejar la petición colgada.
function enviarError(res: http.ServerResponse, e: unknown) {
  enviarJson(res, { ok: false, error: e instanceof Error ? e.message : String(e) }, 500);
}

const servidor = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PUERTO}`);

  // Página principal
  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(paginaHtml());
    return;
  }

  // Lista de ofertas en JSON
  if (req.method === 'GET' && url.pathname === '/api/ofertas') {
    almacen
      .cargarOfertas()
      .then((ofertas) => enviarJson(res, ofertas.sort((a, b) => b.puntaje - a.puntaje)))
      .catch((e) => enviarError(res, e));
    return;
  }

  // Descargar Excel (CSV) con las ofertas.
  if (req.method === 'GET' && url.pathname === '/api/exportar') {
    almacen
      .cargarOfertas()
      .then((ofertas) => {
        const csv = generarCsv(ofertas);
        const nombre = PERFIL ? `ofertas.${PERFIL}.csv` : 'ofertas.csv';
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${nombre}"`,
        });
        res.end(csv);
      })
      .catch((e) => enviarError(res, e));
    return;
  }

  // Marcar que abrió la oferta (para preguntarle "¿postulaste?" al volver).
  if (req.method === 'POST' && url.pathname === '/api/visitar') {
    let cuerpo = '';
    req.on('data', (c) => (cuerpo += c));
    req.on('end', async () => {
      let datos: { id: string; visitada: boolean };
      try {
        datos = JSON.parse(cuerpo);
      } catch {
        enviarJson(res, { ok: false, error: 'JSON inválido' }, 400);
        return;
      }
      try {
        const cambiada = marcarVisitada(await almacen.cargarOfertas(), datos.id, datos.visitada);
        if (cambiada) await almacen.guardarOfertas([cambiada]);
        enviarJson(res, { ok: !!cambiada }, cambiada ? 200 : 404);
      } catch (e) {
        enviarError(res, e);
      }
    });
    return;
  }

  // Cambiar estado de una oferta (postular / guardar / descartar / volver a nueva)
  if (req.method === 'POST' && url.pathname === '/api/accion') {
    let cuerpo = '';
    req.on('data', (c) => (cuerpo += c));
    req.on('end', async () => {
      let datos: { id: string; estado: Estado };
      try {
        datos = JSON.parse(cuerpo);
      } catch {
        enviarJson(res, { ok: false, error: 'JSON inválido' }, 400);
        return;
      }
      try {
        const cambiada = cambiarEstado(await almacen.cargarOfertas(), datos.id, datos.estado);
        if (cambiada) await almacen.guardarOfertas([cambiada]);
        enviarJson(res, { ok: !!cambiada }, cambiada ? 200 : 404);
      } catch (e) {
        enviarError(res, e);
      }
    });
    return;
  }

  res.writeHead(404);
  res.end('No encontrado');
});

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
  const total = (await almacen.cargarOfertas().catch(() => [])).length;
  console.log(`\n🖥️  Panel abierto en ${url}`);
  console.log(`   ${textoModo()}`);
  if (PERFIL) console.log(`   Perfil: ${PERFIL} (data/ofertas.${PERFIL}.json)`);
  console.log(`   ${total} ofertas en tu lista.`);
  console.log(`   (Deja esta ventana abierta mientras usas el panel. Ctrl+C para cerrar.)\n`);
  abrirNavegador(url);
});
