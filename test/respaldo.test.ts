import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  leerConfig,
  crearCliente,
  crearClienteFuncion,
  fusionar,
  sincronizar,
  sincronizarConFuncion,
  cargarEnv,
  ClienteStorage,
} from '../src/respaldo';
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

describe('leerConfig(): modo', () => {
  const url = 'https://x.supabase.co';

  test('con CHAMBITAS_SYNC_KEY usa la Edge Function (aunque haya secret key)', () => {
    const c = leerConfig({ SUPABASE_URL: url + '/', CHAMBITAS_SYNC_KEY: ' llave ', SUPABASE_SECRET_KEY: CLAVE });
    assert.equal(c?.modo, 'funcion');
    assert.equal(c?.url, url);
    assert.equal(c?.key, 'llave');
  });

  test('solo con SUPABASE_SECRET_KEY usa Storage', () => {
    const c = leerConfig({ SUPABASE_URL: url, SUPABASE_SECRET_KEY: CLAVE });
    assert.equal(c?.modo, 'storage');
    assert.equal(c?.key, CLAVE);
  });

  test('sin URL, o sin ninguna llave, devuelve null', () => {
    assert.equal(leerConfig({ CHAMBITAS_SYNC_KEY: 'k' }), null);
    assert.equal(leerConfig({ SUPABASE_URL: url }), null);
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

describe('modo Edge Function', () => {
  const LLAVE = 'llave-de-sync-secreta';
  const config = { modo: 'funcion' as const, url: 'https://x.supabase.co', key: LLAVE, bucket: '' };
  const BASE = 'https://x.supabase.co/functions/v1/chambitas';
  const viejo = '2026-01-01T00:00:00.000Z';
  const nuevo = '2026-02-01T00:00:00.000Z';
  const silencio = () => {};

  interface Llamada { url: string; init: any }
  function fetchFalso(responder: (l: Llamada, n: number) => Response | Promise<Response>) {
    const llamadas: Llamada[] = [];
    const fn = (async (url: any, init: any) => {
      const l = { url: String(url), init: init ?? {} };
      llamadas.push(l);
      return responder(l, llamadas.length);
    }) as typeof fetch;
    return { fn, llamadas };
  }
  const json = (cuerpo: unknown, status = 200) =>
    new Response(JSON.stringify(cuerpo), { status, headers: { 'Content-Type': 'application/json' } });

  function dirTemporal(): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'respaldo-fn-'));
  }
  function escribirLocal(dir: string, rel: string, contenido: string) {
    const ruta = path.join(dir, rel);
    fs.mkdirSync(path.dirname(ruta), { recursive: true });
    fs.writeFileSync(ruta, contenido, 'utf8');
  }

  test('ofertas: POST /ofertas con x-api-key y JSON {perfil, ofertas}; devuelve la lista del servidor', async () => {
    const { fn, llamadas } = fetchFalso(() => json({ ofertas: [oferta('b', viejo)] }));
    const r = await crearClienteFuncion(config, fn).ofertas('', [oferta('a', viejo)]);
    assert.deepEqual(r.map((o) => o.id), ['b']);
    const l = llamadas[0];
    assert.equal(l.url, `${BASE}/ofertas`);
    assert.equal(l.init.method, 'POST');
    assert.equal(l.init.headers['x-api-key'], LLAVE);
    assert.equal(l.init.headers['Content-Type'], 'application/json');
    const cuerpo = JSON.parse(l.init.body);
    assert.equal(cuerpo.perfil, '');
    assert.deepEqual(cuerpo.ofertas.map((o: Oferta) => o.id), ['a']);
  });

  test('ofertas: 401 y 500 lanzan sin la llave', async () => {
    for (const status of [401, 500]) {
      const { fn } = fetchFalso(() => json({ error: 'malo' }, status));
      await assert.rejects(crearClienteFuncion(config, fn).ofertas('', []), (e: Error) => {
        assert.match(e.message, new RegExp(String(status)));
        assert.ok(!e.message.includes(LLAVE));
        return true;
      });
    }
  });

  test('ofertas: una respuesta sin lista lanza', async () => {
    const { fn } = fetchFalso(() => json({ otra: 1 }));
    await assert.rejects(crearClienteFuncion(config, fn).ofertas('', []));
  });

  test('perfil.bajar: GET /perfil con la llave; 200 → texto, 404 → null', async () => {
    const { fn, llamadas } = fetchFalso(() => new Response('nombre: Yo\n', { status: 200 }));
    assert.equal(await crearClienteFuncion(config, fn).perfil.bajar('profile.yaml'), 'nombre: Yo\n');
    assert.equal(llamadas[0].url, `${BASE}/perfil?nombre=`);
    assert.equal(llamadas[0].init.method ?? 'GET', 'GET');
    assert.equal(llamadas[0].init.headers['x-api-key'], LLAVE);
    const no = fetchFalso(() => new Response('no', { status: 404 }));
    assert.equal(await crearClienteFuncion(config, no.fn).perfil.bajar('profile.yaml'), null);
  });

  test('perfil.bajar: otros errores lanzan sin la llave', async () => {
    const { fn } = fetchFalso(() => new Response('boom', { status: 500 }));
    await assert.rejects(crearClienteFuncion(config, fn).perfil.bajar('profile.yaml'), (e: Error) => {
      assert.match(e.message, /500/);
      assert.ok(!e.message.includes(LLAVE));
      return true;
    });
  });

  test('perfil.modificado: lee Last-Modified; 404 → null; otro error lanza', async () => {
    const ok = fetchFalso(() => new Response('x', { status: 200, headers: { 'Last-Modified': 'Wed, 23 Dec 2026 10:00:00 GMT' } }));
    assert.equal(await crearClienteFuncion(config, ok.fn).perfil.modificado('profile.yaml'), Date.parse('Wed, 23 Dec 2026 10:00:00 GMT'));
    const no = fetchFalso(() => new Response('no', { status: 404 }));
    assert.equal(await crearClienteFuncion(config, no.fn).perfil.modificado('profile.yaml'), null);
    const mal = fetchFalso(() => new Response('x', { status: 401 }));
    await assert.rejects(crearClienteFuncion(config, mal.fn).perfil.modificado('profile.yaml'), /401/);
  });

  test('perfil.subir: PUT /perfil con el YAML en el cuerpo', async () => {
    const { fn, llamadas } = fetchFalso(() => json({ ok: true }));
    await crearClienteFuncion(config, fn).perfil.subir('profile.yaml', 'nombre: Yo\n', 'text/yaml');
    assert.equal(llamadas[0].url, `${BASE}/perfil?nombre=`);
    assert.equal(llamadas[0].init.method, 'PUT');
    assert.equal(llamadas[0].init.body, 'nombre: Yo\n');
    assert.equal(llamadas[0].init.headers['x-api-key'], LLAVE);
    const mal = fetchFalso(() => json({ error: 'x' }, 500));
    await assert.rejects(crearClienteFuncion(config, mal.fn).perfil.subir('profile.yaml', 'a', 'text/yaml'), (e: Error) => {
      assert.ok(!e.message.includes(LLAVE));
      return true;
    });
  });

  test('perfil: "profile.qa.yaml" se manda como nombre=qa', async () => {
    const { fn, llamadas } = fetchFalso(() => new Response('a', { status: 200 }));
    await crearClienteFuncion(config, fn).perfil.bajar('profile.qa.yaml');
    assert.equal(llamadas[0].url, `${BASE}/perfil?nombre=qa`);
  });

  test('sincronizarConFuncion: fusiona la lista del servidor en el archivo local', async () => {
    const dir = dirTemporal();
    escribirLocal(dir, 'data/ofertas.json', JSON.stringify([oferta('a', viejo)]));
    const servidor = [oferta('a', nuevo, { estado: 'postulada' }), oferta('b', viejo)];
    const { fn, llamadas } = fetchFalso((l) => (l.url.endsWith('/ofertas') ? json({ ofertas: servidor }) : new Response('no', { status: 404 })));
    const r = await sincronizarConFuncion({ cliente: crearClienteFuncion(config, fn), dirBase: dir, log: silencio });
    const local = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'ofertas.json'), 'utf8')) as Oferta[];
    assert.deepEqual(local.map((o) => o.id), ['a', 'b']);
    assert.equal(local[0].estado, 'postulada');
    assert.deepEqual(r.ofertas, { local: 1, remoto: 2, total: 2, soloRemotas: 1 });
    assert.equal(llamadas.filter((l) => l.url.endsWith('/ofertas')).length, 1);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'data')), ['ofertas.json']);
  });

  test('sincronizarConFuncion: perfil "qa" manda perfil=qa y usa ofertas.qa.json', async () => {
    const dir = dirTemporal();
    escribirLocal(dir, 'data/ofertas.qa.json', JSON.stringify([oferta('a', viejo)]));
    const { fn, llamadas } = fetchFalso((l) => (l.url.endsWith('/ofertas') ? json({ ofertas: [oferta('a', viejo)] }) : new Response('no', { status: 404 })));
    await sincronizarConFuncion({ cliente: crearClienteFuncion(config, fn), perfil: 'qa', dirBase: dir, log: silencio });
    assert.equal(JSON.parse(llamadas[0].init.body).perfil, 'qa');
    assert.ok(fs.existsSync(path.join(dir, 'data', 'ofertas.qa.json')));
  });

  test('sincronizarConFuncion: sin archivo local manda [] y crea data/', async () => {
    const dir = dirTemporal();
    const { fn, llamadas } = fetchFalso((l) => (l.url.endsWith('/ofertas') ? json({ ofertas: [oferta('b', viejo)] }) : new Response('no', { status: 404 })));
    await sincronizarConFuncion({ cliente: crearClienteFuncion(config, fn), dirBase: dir, log: silencio });
    assert.deepEqual(JSON.parse(llamadas[0].init.body).ofertas, []);
    assert.ok(fs.existsSync(path.join(dir, 'data', 'ofertas.json')));
  });

  test('sincronizarConFuncion: si el local cambia durante la petición, se vuelve a enviar y no se pierde', async () => {
    const dir = dirTemporal();
    const rutaLocal = path.join(dir, 'data', 'ofertas.json');
    escribirLocal(dir, 'data/ofertas.json', JSON.stringify([oferta('a', viejo)]));
    const { fn, llamadas } = fetchFalso((l, n) => {
      if (!l.url.endsWith('/ofertas')) return new Response('no', { status: 404 });
      if (n === 1) fs.writeFileSync(rutaLocal, JSON.stringify([oferta('a', nuevo, { estado: 'postulada' }), oferta('z', nuevo)]));
      const enviadas = JSON.parse(l.init.body).ofertas as Oferta[];
      return json({ ofertas: [...enviadas.filter((o) => o.id === 'a' && n > 1), oferta('b', viejo), ...enviadas.filter((o) => n > 1 && o.id === 'z')] });
    });
    await sincronizarConFuncion({ cliente: crearClienteFuncion(config, fn), dirBase: dir, log: silencio });
    const posts = llamadas.filter((l) => l.url.endsWith('/ofertas'));
    assert.equal(posts.length, 2);
    const segundo = JSON.parse(posts[1].init.body).ofertas as Oferta[];
    assert.deepEqual(segundo.map((o) => o.id).sort(), ['a', 'b', 'z']);
    const local = JSON.parse(fs.readFileSync(rutaLocal, 'utf8')) as Oferta[];
    assert.deepEqual(local.map((o) => o.id).sort(), ['a', 'b', 'z']);
    assert.equal(local.find((o) => o.id === 'a')!.estado, 'postulada');
  });

  test('sincronizarConFuncion: un cambio local durante el segundo envío tampoco se pierde', async () => {
    const dir = dirTemporal();
    const rutaLocal = path.join(dir, 'data', 'ofertas.json');
    escribirLocal(dir, 'data/ofertas.json', JSON.stringify([oferta('a', viejo)]));
    const { fn } = fetchFalso((l, n) => {
      if (!l.url.endsWith('/ofertas')) return new Response('no', { status: 404 });
      const actual = JSON.parse(fs.readFileSync(rutaLocal, 'utf8')) as Oferta[];
      if (n === 1) fs.writeFileSync(rutaLocal, JSON.stringify([...actual, oferta('z', nuevo)]));
      if (n === 2) fs.writeFileSync(rutaLocal, JSON.stringify([...actual, oferta('y', nuevo)]));
      return json({ ofertas: JSON.parse(l.init.body).ofertas });
    });
    await sincronizarConFuncion({ cliente: crearClienteFuncion(config, fn), dirBase: dir, log: silencio });
    const local = JSON.parse(fs.readFileSync(rutaLocal, 'utf8')) as Oferta[];
    assert.deepEqual(local.map((o) => o.id).sort(), ['a', 'y', 'z']);
  });

  test('sincronizarConFuncion: JSON local inválido lanza y no se envía nada', async () => {
    const dir = dirTemporal();
    escribirLocal(dir, 'data/ofertas.json', '{roto');
    const { fn, llamadas } = fetchFalso(() => json({ ofertas: [] }));
    await assert.rejects(sincronizarConFuncion({ cliente: crearClienteFuncion(config, fn), dirBase: dir, log: silencio }));
    assert.equal(llamadas.length, 0);
    assert.equal(fs.readFileSync(path.join(dir, 'data', 'ofertas.json'), 'utf8'), '{roto');
  });

  test('sincronizarConFuncion: 401 lanza sin la llave y no toca el local', async () => {
    const dir = dirTemporal();
    const original = JSON.stringify([oferta('a', viejo)]);
    escribirLocal(dir, 'data/ofertas.json', original);
    const { fn } = fetchFalso(() => json({ error: 'unauthorized' }, 401));
    await assert.rejects(sincronizarConFuncion({ cliente: crearClienteFuncion(config, fn), dirBase: dir, log: silencio }), (e: Error) => {
      assert.ok(!e.message.includes(LLAVE));
      return true;
    });
    assert.equal(fs.readFileSync(path.join(dir, 'data', 'ofertas.json'), 'utf8'), original);
  });

  test('sincronizarConFuncion: el perfil local más nuevo se sube con PUT; si falta local se baja', async () => {
    const dir = dirTemporal();
    escribirLocal(dir, 'profile.yaml', 'nombre: Local\n');
    const t = new Date(nuevo);
    fs.utimesSync(path.join(dir, 'profile.yaml'), t, t);
    const a = fetchFalso((l) => {
      if (l.url.endsWith('/ofertas')) return json({ ofertas: [] });
      if (l.init.method === 'PUT') return json({ ok: true });
      return new Response('nombre: Viejo\n', { status: 200, headers: { 'Last-Modified': new Date(viejo).toUTCString() } });
    });
    const r = await sincronizarConFuncion({ cliente: crearClienteFuncion(config, a.fn), dirBase: dir, log: silencio });
    assert.equal(r.perfil, 'subido');
    assert.equal(a.llamadas.find((l) => l.init.method === 'PUT')?.init.body, 'nombre: Local\n');

    const dir2 = dirTemporal();
    const b = fetchFalso((l) => (l.url.endsWith('/ofertas') ? json({ ofertas: [] }) : new Response('nombre: Nube\n', { status: 200 })));
    const r2 = await sincronizarConFuncion({ cliente: crearClienteFuncion(config, b.fn), dirBase: dir2, log: silencio });
    assert.equal(r2.perfil, 'bajado');
    assert.equal(fs.readFileSync(path.join(dir2, 'profile.yaml'), 'utf8'), 'nombre: Nube\n');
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
