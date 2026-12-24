import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { leerConfig, crearCliente, fusionar, sincronizar, cargarEnv, ClienteStorage } from '../src/respaldo';
import { Oferta } from '../src/tipos';

const CLAVE = 'sb_secret_SUPER_SECRETA';

function oferta(id: string, actualizada_en: string, cambios: Partial<Oferta> = {}): Oferta {
  return {
    fuente: 'test',
    titulo: `Oferta ${id}`,
    empresa: 'Acme',
    ubicacion: 'Santiago',
    remoto: false,
    url: `https://ejemplo.cl/${id}`,
    salario: '',
    descripcion: '',
    tags: [],
    id,
    puntaje: 3,
    coincidencias: [],
    estado: 'nueva',
    encontrada_en: '2026-01-01T00:00:00.000Z',
    actualizada_en,
    ...cambios,
  };
}

describe('leerConfig()', () => {
  test('sin URL o sin clave devuelve null', () => {
    assert.equal(leerConfig({}), null);
    assert.equal(leerConfig({ SUPABASE_URL: 'https://x.supabase.co' }), null);
    assert.equal(leerConfig({ SUPABASE_SECRET_KEY: CLAVE }), null);
  });

  test('quita la barra final de la URL', () => {
    const c = leerConfig({ SUPABASE_URL: 'https://x.supabase.co/', SUPABASE_SECRET_KEY: CLAVE });
    assert.equal(c?.url, 'https://x.supabase.co');
  });

  test('el bucket por defecto es "chambitas" y se puede cambiar', () => {
    const base = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SECRET_KEY: CLAVE };
    assert.equal(leerConfig(base)?.bucket, 'chambitas');
    assert.equal(leerConfig({ ...base, SUPABASE_BUCKET: 'otro' })?.bucket, 'otro');
  });
});

describe('crearCliente()', () => {
  const config = { url: 'https://x.supabase.co', key: CLAVE, bucket: 'chambitas' };

  function fetchFalso(respuesta: { status: number; body: string }) {
    const llamadas: { url: string; init: any }[] = [];
    const fn = (async (url: any, init: any) => {
      llamadas.push({ url: String(url), init });
      return new Response(respuesta.body, { status: respuesta.status });
    }) as typeof fetch;
    return { fn, llamadas };
  }

  test('bajar: GET autenticado, devuelve el texto en 200', async () => {
    const { fn, llamadas } = fetchFalso({ status: 200, body: 'hola' });
    const texto = await crearCliente(config, fn).bajar('ofertas.json');
    assert.equal(texto, 'hola');
    assert.equal(llamadas[0].url, 'https://x.supabase.co/storage/v1/object/authenticated/chambitas/ofertas.json');
    assert.equal(llamadas[0].init.method ?? 'GET', 'GET');
    assert.equal(llamadas[0].init.headers.apikey, CLAVE);
    assert.equal(llamadas[0].init.headers.Authorization, `Bearer ${CLAVE}`);
  });

  test('bajar: codifica cada segmento de la ruta', async () => {
    const { fn, llamadas } = fetchFalso({ status: 200, body: '' });
    await crearCliente(config, fn).bajar('a b/c#d.json');
    assert.ok(llamadas[0].url.endsWith('/chambitas/a%20b/c%23d.json'));
  });

  test('bajar: 400 con statusCode "404" en el cuerpo → null', async () => {
    const { fn } = fetchFalso({ status: 400, body: '{"statusCode":"404","error":"not_found"}' });
    assert.equal(await crearCliente(config, fn).bajar('x.json'), null);
  });

  test('bajar: 404 simple → null', async () => {
    const { fn } = fetchFalso({ status: 404, body: 'no' });
    assert.equal(await crearCliente(config, fn).bajar('x.json'), null);
  });

  test('bajar: 500 lanza error sin la clave', async () => {
    const { fn } = fetchFalso({ status: 500, body: 'boom' });
    await assert.rejects(crearCliente(config, fn).bajar('x.json'), (e: Error) => {
      assert.match(e.message, /500/);
      assert.ok(!e.message.includes(CLAVE));
      return true;
    });
  });

  test('modificado: HEAD autenticado, lee Last-Modified; inexistente → null', async () => {
    const llamadas: { url: string; init: any }[] = [];
    const fn = (async (url: any, init: any) => {
      llamadas.push({ url: String(url), init });
      return new Response(null, { status: 200, headers: { 'Last-Modified': 'Wed, 23 Dec 2026 10:00:00 GMT' } });
    }) as typeof fetch;
    const t = await crearCliente(config, fn).modificado('profile.yaml');
    assert.equal(t, Date.parse('Wed, 23 Dec 2026 10:00:00 GMT'));
    assert.equal(llamadas[0].init.method, 'HEAD');
    assert.equal(llamadas[0].url, 'https://x.supabase.co/storage/v1/object/authenticated/chambitas/profile.yaml');
    const no = (async () => new Response(null, { status: 400 })) as typeof fetch;
    assert.equal(await crearCliente(config, no).modificado('profile.yaml'), null);
  });

  test('modificado: un error que no es "no existe" lanza (no se toma como "gana el local")', async () => {
    for (const status of [401, 429, 500]) {
      const fn = (async () => new Response(null, { status })) as typeof fetch;
      await assert.rejects(crearCliente(config, fn).modificado('profile.yaml'), new RegExp(String(status)));
    }
  });

  test('subir: POST con auth, tipo y upsert', async () => {
    const { fn, llamadas } = fetchFalso({ status: 200, body: '{}' });
    await crearCliente(config, fn).subir('ofertas.json', '[]', 'application/json');
    const l = llamadas[0];
    assert.equal(l.url, 'https://x.supabase.co/storage/v1/object/chambitas/ofertas.json');
    assert.equal(l.init.method, 'POST');
    assert.equal(l.init.body, '[]');
    assert.equal(l.init.headers['Content-Type'], 'application/json');
    assert.equal(l.init.headers['x-upsert'], 'true');
    assert.equal(l.init.headers.apikey, CLAVE);
    assert.equal(l.init.headers.Authorization, `Bearer ${CLAVE}`);
  });

  test('subir: error lanza sin la clave', async () => {
    const { fn } = fetchFalso({ status: 403, body: 'prohibido' });
    await assert.rejects(crearCliente(config, fn).subir('x.json', '[]', 'application/json'), (e: Error) => {
      assert.match(e.message, /403/);
      assert.ok(!e.message.includes(CLAVE));
      return true;
    });
  });
});

describe('fusionar()', () => {
  const viejo = '2026-01-01T00:00:00.000Z';
  const nuevo = '2026-02-01T00:00:00.000Z';

  test('ids repetidos en la remota quedan una sola vez (la más reciente)', () => {
    const r = fusionar([], [oferta('b', viejo), oferta('b', nuevo, { estado: 'postulada' })]);
    assert.equal(r.length, 1);
    assert.equal(r[0].estado, 'postulada');
  });

  test('une por id: locales primero y luego las solo remotas', () => {
    const r = fusionar([oferta('a', viejo)], [oferta('b', viejo)]);
    assert.deepEqual(r.map((o) => o.id), ['a', 'b']);
  });

  test('gana la remota si es más reciente (en la posición de la local)', () => {
    const r = fusionar(
      [oferta('a', viejo), oferta('b', viejo)],
      [oferta('a', nuevo, { estado: 'postulada' })]
    );
    assert.deepEqual(r.map((o) => o.id), ['a', 'b']);
    assert.equal(r[0].estado, 'postulada');
  });

  test('gana la local si es más reciente', () => {
    const r = fusionar([oferta('a', nuevo, { estado: 'guardada' })], [oferta('a', viejo)]);
    assert.equal(r[0].estado, 'guardada');
  });

  test('empate → local', () => {
    const r = fusionar([oferta('a', viejo, { estado: 'guardada' })], [oferta('a', viejo, { estado: 'postulada' })]);
    assert.equal(r[0].estado, 'guardada');
  });

  test('fecha inválida o ausente cuenta como la más vieja', () => {
    const r1 = fusionar([oferta('a', 'basura', { estado: 'guardada' })], [oferta('a', viejo, { estado: 'postulada' })]);
    assert.equal(r1[0].estado, 'postulada');
    const sinFecha = { ...oferta('a', viejo, { estado: 'guardada' }), actualizada_en: undefined } as unknown as Oferta;
    const r2 = fusionar([sinFecha], [oferta('a', viejo, { estado: 'postulada' })]);
    assert.equal(r2[0].estado, 'postulada');
    // ambas inválidas → empate → local
    const r3 = fusionar([oferta('a', 'x', { estado: 'guardada' })], [oferta('a', 'y', { estado: 'postulada' })]);
    assert.equal(r3[0].estado, 'guardada');
  });

  test('no modifica los arreglos de entrada', () => {
    const local = [oferta('a', viejo)];
    const remota = [oferta('b', viejo)];
    fusionar(local, remota);
    assert.equal(local.length, 1);
    assert.equal(remota.length, 1);
  });
});

describe('sincronizar()', () => {
  // Cliente en memoria: guarda los "archivos" del bucket en un Map.
  // `fechas` = cuándo se modificó cada archivo en la nube (ms); por defecto, ahora.
  function clienteFalso(inicial: Record<string, string> = {}, fechas: Record<string, number> = {}) {
    const archivos = new Map(Object.entries(inicial));
    const modificados = new Map(Object.entries(fechas));
    const subidas: { ruta: string; tipo: string }[] = [];
    const cliente: ClienteStorage = {
      async bajar(ruta) {
        return archivos.get(ruta) ?? null;
      },
      async subir(ruta, contenido, tipo) {
        archivos.set(ruta, contenido);
        modificados.set(ruta, Date.now());
        subidas.push({ ruta, tipo });
      },
      async modificado(ruta) {
        return archivos.has(ruta) ? modificados.get(ruta) ?? Date.now() : null;
      },
    };
    return { cliente, archivos, subidas };
  }

  function dirTemporal(): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'respaldo-test-'));
  }

  function escribirLocal(dir: string, rel: string, contenido: string) {
    const ruta = path.join(dir, rel);
    fs.mkdirSync(path.dirname(ruta), { recursive: true });
    fs.writeFileSync(ruta, contenido, 'utf8');
  }

  const viejo = '2026-01-01T00:00:00.000Z';
  const nuevo = '2026-02-01T00:00:00.000Z';
  const silencio = () => {};

  test('sin remoto: sube las ofertas locales', async () => {
    const dir = dirTemporal();
    escribirLocal(dir, 'data/ofertas.json', JSON.stringify([oferta('a', viejo)]));
    const { cliente, archivos, subidas } = clienteFalso();
    const r = await sincronizar({ cliente, dirBase: dir, log: silencio });
    assert.deepEqual(JSON.parse(archivos.get('ofertas.json')!).map((o: Oferta) => o.id), ['a']);
    assert.equal(subidas.find((s) => s.ruta === 'ofertas.json')?.tipo, 'application/json');
    assert.equal(r.ofertas.local, 1);
    assert.equal(r.ofertas.remoto, 0);
    assert.equal(r.ofertas.total, 1);
    assert.equal(r.ofertas.soloRemotas, 0);
  });

  test('ofertas solo remotas se fusionan en el archivo local', async () => {
    const dir = dirTemporal();
    escribirLocal(dir, 'data/ofertas.json', JSON.stringify([oferta('a', viejo)]));
    const remota = [oferta('a', nuevo, { estado: 'postulada' }), oferta('b', viejo)];
    const { cliente, archivos } = clienteFalso({ 'ofertas.json': JSON.stringify(remota) });
    const r = await sincronizar({ cliente, dirBase: dir, log: silencio });
    const local = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'ofertas.json'), 'utf8')) as Oferta[];
    assert.deepEqual(local.map((o) => o.id), ['a', 'b']);
    assert.equal(local[0].estado, 'postulada');
    assert.equal(archivos.get('ofertas.json'), JSON.stringify(local, null, 2));
    assert.equal(fs.readFileSync(path.join(dir, 'data', 'ofertas.json'), 'utf8'), JSON.stringify(local, null, 2));
    assert.equal(r.ofertas.soloRemotas, 1);
    assert.equal(r.ofertas.total, 2);
  });

  test('si la nube cambió durante la sincronización, vuelve a fusionar antes de subir', async () => {
    const dir = dirTemporal();
    escribirLocal(dir, 'data/ofertas.json', JSON.stringify([oferta('a', viejo)]));
    const versiones = [JSON.stringify([oferta('b', viejo)]), JSON.stringify([oferta('b', viejo), oferta('c', viejo)])];
    let subido = '';
    const cliente: ClienteStorage = {
      async bajar(ruta) {
        if (ruta !== 'ofertas.json') return null;
        return versiones.length > 1 ? versiones.shift()! : versiones[0];
      },
      async subir(ruta, contenido) {
        if (ruta === 'ofertas.json') subido = contenido;
      },
      async modificado() {
        return null;
      },
    };
    const r = await sincronizar({ cliente, dirBase: dir, log: silencio });
    assert.deepEqual(JSON.parse(subido).map((o: Oferta) => o.id), ['a', 'b', 'c']);
    assert.equal(r.ofertas.total, 3);
  });

  test('escribe el archivo local sin dejar temporales', async () => {
    const dir = dirTemporal();
    escribirLocal(dir, 'data/ofertas.json', JSON.stringify([oferta('a', viejo)]));
    const { cliente } = clienteFalso();
    await sincronizar({ cliente, dirBase: dir, log: silencio });
    assert.deepEqual(fs.readdirSync(path.join(dir, 'data')), ['ofertas.json']);
  });

  test('crea data/ si no existe', async () => {
    const dir = dirTemporal();
    const { cliente } = clienteFalso({ 'ofertas.json': JSON.stringify([oferta('b', viejo)]) });
    await sincronizar({ cliente, dirBase: dir, log: silencio });
    assert.ok(fs.existsSync(path.join(dir, 'data', 'ofertas.json')));
  });

  test('JSON remoto inválido o que no es arreglo: lanza y no toca nada', async () => {
    for (const malo of ['{no es json', '{"a":1}']) {
      const dir = dirTemporal();
      const original = JSON.stringify([oferta('a', viejo)]);
      escribirLocal(dir, 'data/ofertas.json', original);
      const { cliente, subidas } = clienteFalso({ 'ofertas.json': malo });
      await assert.rejects(sincronizar({ cliente, dirBase: dir, log: silencio }));
      assert.equal(fs.readFileSync(path.join(dir, 'data', 'ofertas.json'), 'utf8'), original);
      assert.equal(subidas.length, 0);
    }
  });

  test('JSON local inválido: lanza y no sube nada', async () => {
    const dir = dirTemporal();
    escribirLocal(dir, 'data/ofertas.json', '{roto');
    const { cliente, subidas } = clienteFalso({ 'ofertas.json': '[]' });
    await assert.rejects(sincronizar({ cliente, dirBase: dir, log: silencio }));
    assert.equal(fs.readFileSync(path.join(dir, 'data', 'ofertas.json'), 'utf8'), '{roto');
    assert.equal(subidas.length, 0);
  });

  test('perfil: sube profile.yaml si existe localmente', async () => {
    const dir = dirTemporal();
    escribirLocal(dir, 'profile.yaml', 'nombre: Yo\n');
    const { cliente, archivos, subidas } = clienteFalso();
    const r = await sincronizar({ cliente, dirBase: dir, log: silencio });
    assert.equal(archivos.get('profile.yaml'), 'nombre: Yo\n');
    assert.equal(subidas.find((s) => s.ruta === 'profile.yaml')?.tipo, 'text/yaml');
    assert.equal(r.perfil, 'subido');
  });

  test('perfil: lo baja si falta localmente', async () => {
    const dir = dirTemporal();
    const { cliente } = clienteFalso({ 'profile.yaml': 'nombre: Remoto\n' });
    const r = await sincronizar({ cliente, dirBase: dir, log: silencio });
    assert.equal(fs.readFileSync(path.join(dir, 'profile.yaml'), 'utf8'), 'nombre: Remoto\n');
    assert.equal(r.perfil, 'bajado');
  });

  test('perfil distinto y el local es más nuevo: lo sube', async () => {
    const dir = dirTemporal();
    escribirLocal(dir, 'profile.yaml', 'nombre: Local\n');
    const { cliente, archivos } = clienteFalso({ 'profile.yaml': 'nombre: Viejo\n' }, { 'profile.yaml': Date.parse(viejo) });
    const r = await sincronizar({ cliente, dirBase: dir, log: silencio });
    assert.equal(archivos.get('profile.yaml'), 'nombre: Local\n');
    assert.equal(r.perfil, 'subido');
  });

  test('perfil distinto y el de la nube es más nuevo: lo baja (no lo pisa)', async () => {
    const dir = dirTemporal();
    escribirLocal(dir, 'profile.yaml', 'nombre: Local viejo\n');
    const t = new Date(viejo);
    fs.utimesSync(path.join(dir, 'profile.yaml'), t, t);
    const { cliente, archivos, subidas } = clienteFalso({ 'profile.yaml': 'nombre: Nube\n' }, { 'profile.yaml': Date.parse(nuevo) });
    const r = await sincronizar({ cliente, dirBase: dir, log: silencio });
    assert.equal(fs.readFileSync(path.join(dir, 'profile.yaml'), 'utf8'), 'nombre: Nube\n');
    assert.equal(archivos.get('profile.yaml'), 'nombre: Nube\n');
    assert.ok(!subidas.some((x) => x.ruta === 'profile.yaml'));
    assert.equal(r.perfil, 'bajado');
    // El local reemplazado queda respaldado, por si era el bueno.
    assert.equal(fs.readFileSync(path.join(dir, 'profile.yaml.bak'), 'utf8'), 'nombre: Local viejo\n');
  });

  test('perfil igual en ambos lados: no sube ni baja', async () => {
    const dir = dirTemporal();
    escribirLocal(dir, 'profile.yaml', 'nombre: Yo\n');
    const { cliente, subidas } = clienteFalso({ 'profile.yaml': 'nombre: Yo\n' });
    const r = await sincronizar({ cliente, dirBase: dir, log: silencio });
    assert.ok(!subidas.some((x) => x.ruta === 'profile.yaml'));
    assert.equal(r.perfil, 'igual');
  });

  test('ofertas: si el archivo local cambia durante la sincronización, no se pierde', async () => {
    const dir = dirTemporal();
    const rutaLocal = path.join(dir, 'data', 'ofertas.json');
    escribirLocal(dir, 'data/ofertas.json', JSON.stringify([oferta('a', viejo)]));
    let primera = true;
    let subido = '';
    const cliente: ClienteStorage = {
      async bajar(ruta) {
        if (ruta !== 'ofertas.json') return null;
        if (primera) {
          primera = false;
          // Mientras tanto, el panel marca algo y una búsqueda agrega una oferta.
          fs.writeFileSync(rutaLocal, JSON.stringify([oferta('a', nuevo, { estado: 'postulada' }), oferta('z', nuevo)]));
        }
        return JSON.stringify([oferta('b', viejo)]);
      },
      async subir(ruta, contenido) {
        if (ruta === 'ofertas.json') subido = contenido;
      },
      async modificado() {
        return null;
      },
    };
    await sincronizar({ cliente, dirBase: dir, log: silencio });
    const local = JSON.parse(fs.readFileSync(rutaLocal, 'utf8')) as Oferta[];
    assert.deepEqual(local.map((o) => o.id).sort(), ['a', 'b', 'z']);
    assert.equal(local.find((o) => o.id === 'a')!.estado, 'postulada');
    assert.equal(subido, fs.readFileSync(rutaLocal, 'utf8'));
  });

  test('perfil: sin local ni remoto avisa pero no falla', async () => {
    const dir = dirTemporal();
    const { cliente } = clienteFalso();
    const mensajes: string[] = [];
    const r = await sincronizar({ cliente, dirBase: dir, log: (m) => mensajes.push(m) });
    assert.equal(r.perfil, 'ausente');
    assert.ok(mensajes.some((m) => m.includes('profile.yaml')));
  });

  test('perfil "qa" usa nombres por perfil, local y remoto', async () => {
    const dir = dirTemporal();
    escribirLocal(dir, 'data/ofertas.qa.json', JSON.stringify([oferta('a', viejo)]));
    escribirLocal(dir, 'profile.qa.yaml', 'nombre: QA\n');
    const { cliente, archivos } = clienteFalso();
    await sincronizar({ cliente, perfil: 'qa', dirBase: dir, log: silencio });
    assert.ok(archivos.has('ofertas.qa.json'));
    assert.equal(archivos.get('profile.qa.yaml'), 'nombre: QA\n');
    assert.ok(!archivos.has('ofertas.json'));
    assert.ok(!archivos.has('profile.yaml'));
  });
});

describe('cargarEnv()', () => {
  test('si el .env no se puede leer, avisa en vez de callar', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'respaldo-env-'));
    fs.writeFileSync(path.join(dir, '.env'), 'X=1', 'utf8');
    const avisos: string[] = [];
    cargarEnv({
      dir,
      cargar: () => {
        throw new Error('EACCES: permiso denegado');
      },
      avisar: (m) => avisos.push(m),
    });
    assert.equal(avisos.length, 1);
    assert.match(avisos[0], /EACCES/);
  });

  test('sin .env no hace nada ni avisa', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'respaldo-env-'));
    const avisos: string[] = [];
    let llamado = false;
    cargarEnv({ dir, cargar: () => { llamado = true; }, avisar: (m) => avisos.push(m) });
    assert.equal(llamado, false);
    assert.equal(avisos.length, 0);
  });
});
