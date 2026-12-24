import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { migrar, leerDireccion, ofertasACopiar, textoResumen } from '../src/migrar';
import { Oferta } from '../src/tipos';

const CLAVE = 'llave-super-secreta-123';
const CONFIG = { url: 'https://abc.supabase.co', key: CLAVE };
const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-02-01T00:00:00.000Z';

function oferta(id: string, cambios: Partial<Oferta> = {}): Oferta {
  return {
    fuente: 'test', titulo: `T${id}`, empresa: 'Acme', ubicacion: 'Santiago', remoto: false,
    url: `https://x.cl/${id}`, salario: '', descripcion: '', tags: [], id, puntaje: 3,
    coincidencias: [], estado: 'nueva', encontrada_en: T0, actualizada_en: T0, ...cambios,
  };
}

// Nube falsa con estado: ofertas y un perfil por nombre. Registra las peticiones.
function nubeFalsa(inicial: { ofertas?: Oferta[]; perfil?: string; modificado?: string } = {}) {
  const estado = { ofertas: [...(inicial.ofertas ?? [])], perfil: inicial.perfil as string | undefined, modificado: inicial.modificado };
  const llamadas: { metodo: string; ruta: string; cuerpo?: any }[] = [];
  const fn = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const metodo = init.method ?? 'GET';
    const ruta = u.pathname.replace('/functions/v1/chambitas', '');
    llamadas.push({ metodo, ruta, cuerpo: typeof init.body === 'string' && ruta === '/ofertas' ? JSON.parse(init.body) : init.body });
    if (ruta === '/ofertas' && metodo === 'GET') return new Response(JSON.stringify({ ofertas: estado.ofertas }));
    if (ruta === '/ofertas' && metodo === 'POST') {
      const entrantes: Oferta[] = JSON.parse(String(init.body)).ofertas;
      for (const o of entrantes) {
        const i = estado.ofertas.findIndex((x) => x.id === o.id);
        if (i < 0) estado.ofertas.push(o);
        else if (o.actualizada_en >= estado.ofertas[i].actualizada_en) estado.ofertas[i] = o;
      }
      return new Response(JSON.stringify({ ofertas: estado.ofertas }));
    }
    if (ruta === '/perfil' && metodo === 'GET') {
      if (estado.perfil === undefined) return new Response('{}', { status: 404 });
      return new Response(estado.perfil, { headers: estado.modificado ? { 'last-modified': estado.modificado } : {} });
    }
    if (ruta === '/perfil' && metodo === 'PUT') {
      estado.perfil = String(init.body);
      estado.modificado = new Date().toUTCString();
      return new Response('{"ok":true}');
    }
    return new Response('{}', { status: 400 });
  }) as unknown as typeof fetch;
  return { fn, estado, llamadas };
}

let dir: string;
const rutaOfertas = (n = 'ofertas.json') => path.join(dir, 'data', n);
const rutaPerfil = (n = 'profile.yaml') => path.join(dir, n);
const leerJson = (r: string) => JSON.parse(fs.readFileSync(r, 'utf8')) as Oferta[];
function escribirOfertas(lista: Oferta[], n = 'ofertas.json') {
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.writeFileSync(rutaOfertas(n), JSON.stringify(lista, null, 2));
}
const silencio = () => {};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'migrar-test-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('leerDireccion()', () => {
  test('--a nube|local, con = o espacio, sin importar mayúsculas', () => {
    assert.deepEqual(leerDireccion(['--a', 'nube']), { direccion: 'nube' });
    assert.deepEqual(leerDireccion(['--a=local']), { direccion: 'local' });
    assert.deepEqual(leerDireccion(['--perfil', 'qa', '--a', 'NUBE']), { direccion: 'nube' });
  });
  test('faltante o inválido → error', () => {
    assert.match(leerDireccion([]).error ?? '', /--a/);
    assert.match(leerDireccion(['--a', 'luna']).error ?? '', /nube.*local|local.*nube/);
    assert.match(leerDireccion(['--a']).error ?? '', /--a/);
  });
});

describe('migrar → nube', () => {
  test('manda las ofertas locales con POST /ofertas (fusión) y cuenta', async () => {
    escribirOfertas([oferta('1'), oferta('2')]);
    const nube = nubeFalsa({ ofertas: [oferta('9')] });
    const r = await migrar({ direccion: 'nube', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    const post = nube.llamadas.find((l) => l.metodo === 'POST');
    assert.deepEqual(post?.cuerpo, { perfil: '', ofertas: [oferta('1'), oferta('2')] });
    assert.equal(r.ofertas.locales, 2);
    assert.equal(r.ofertas.total, 3);
    assert.ok(nube.llamadas.every((l) => l.metodo !== 'DELETE'));
  });

  test('sin ofertas locales no manda ofertas', async () => {
    const nube = nubeFalsa();
    const r = await migrar({ direccion: 'nube', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    assert.equal(r.ofertas.locales, 0);
    // Se consulta la nube (para informar cuántas hay), pero no se le manda nada.
    assert.ok(nube.llamadas.every((l) => l.ruta !== '/ofertas' || l.metodo === 'GET'));
  });

  test('JSON local roto: lanza y no hace ninguna petición', async () => {
    fs.mkdirSync(path.join(dir, 'data'));
    fs.writeFileSync(rutaOfertas(), '{roto');
    const nube = nubeFalsa();
    await assert.rejects(migrar({ direccion: 'nube', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio }));
    assert.equal(nube.llamadas.length, 0);
  });

  test('perfil local y la nube no tiene: se sube con PUT', async () => {
    fs.writeFileSync(rutaPerfil(), 'nombre: Ana\n');
    const nube = nubeFalsa();
    const r = await migrar({ direccion: 'nube', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    assert.equal(r.perfil, 'subido');
    assert.equal(nube.estado.perfil, 'nombre: Ana\n');
  });

  test('sin perfil local: no se toca el de la nube', async () => {
    const nube = nubeFalsa({ perfil: 'nombre: Nube\n' });
    const r = await migrar({ direccion: 'nube', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    assert.equal(r.perfil, 'sin-perfil-local');
    assert.equal(nube.estado.perfil, 'nombre: Nube\n');
    assert.ok(nube.llamadas.every((l) => l.metodo !== 'PUT'));
  });

  test('perfil igual en ambos lados: no se sube', async () => {
    fs.writeFileSync(rutaPerfil(), 'nombre: Ana\n');
    const nube = nubeFalsa({ perfil: 'nombre: Ana\n' });
    const r = await migrar({ direccion: 'nube', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    assert.equal(r.perfil, 'igual');
    assert.ok(nube.llamadas.every((l) => l.metodo !== 'PUT'));
  });

  test('perfil distinto y el local es más nuevo: sube y deja la copia de la nube en .nube.bak', async () => {
    fs.writeFileSync(rutaPerfil(), 'nombre: Local\n');
    const nube = nubeFalsa({ perfil: 'nombre: Nube\n', modificado: 'Wed, 01 Jan 2020 00:00:00 GMT' });
    const r = await migrar({ direccion: 'nube', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    assert.equal(r.perfil, 'subido');
    assert.equal(nube.estado.perfil, 'nombre: Local\n');
    assert.equal(fs.readFileSync(rutaPerfil() + '.nube.bak', 'utf8'), 'nombre: Nube\n');
  });

  test('perfil distinto y el de la nube es más nuevo: se conserva el de la nube, sin escribir nada', async () => {
    fs.writeFileSync(rutaPerfil(), 'nombre: Local\n');
    fs.utimesSync(rutaPerfil(), new Date('2020-01-01'), new Date('2020-01-01'));
    const nube = nubeFalsa({ perfil: 'nombre: Nube\n', modificado: 'Wed, 01 Jan 2025 00:00:00 GMT' });
    const r = await migrar({ direccion: 'nube', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    assert.equal(r.perfil, 'nube-mas-reciente');
    assert.equal(nube.estado.perfil, 'nombre: Nube\n');
    assert.ok(nube.llamadas.every((l) => l.metodo !== 'PUT'));
    assert.equal(fs.existsSync(rutaPerfil() + '.nube.bak'), false);
    assert.equal(fs.readFileSync(rutaPerfil(), 'utf8'), 'nombre: Local\n');
  });

  test('perfil distinto y la nube no informa fecha: se conserva el de la nube (nada destructivo)', async () => {
    fs.writeFileSync(rutaPerfil(), 'nombre: Local\n');
    const nube = nubeFalsa({ perfil: 'nombre: Nube\n' });
    const r = await migrar({ direccion: 'nube', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    assert.equal(r.perfil, 'nube-mas-reciente');
    assert.equal(nube.estado.perfil, 'nombre: Nube\n');
  });

  test('--perfil qa usa archivos y perfil de la nube de "qa"', async () => {
    escribirOfertas([oferta('1')], 'ofertas.qa.json');
    fs.writeFileSync(rutaPerfil('profile.qa.yaml'), 'nombre: QA\n');
    const nube = nubeFalsa();
    await migrar({ direccion: 'nube', perfil: 'qa', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    assert.equal(nube.llamadas.find((l) => l.metodo === 'POST')?.cuerpo.perfil, 'qa');
    assert.equal(nube.estado.perfil, 'nombre: QA\n');
  });

  test('la llave nunca aparece en el log', async () => {
    escribirOfertas([oferta('1')]);
    fs.writeFileSync(rutaPerfil(), 'a: 1\n');
    const lineas: string[] = [];
    await migrar({ direccion: 'nube', dirBase: dir, config: CONFIG, fetchFn: nubeFalsa().fn, log: (m) => lineas.push(m) });
    assert.ok(lineas.length > 0);
    assert.ok(lineas.every((l) => !l.includes(CLAVE)));
  });
});

describe('migrar → local', () => {
  test('carpeta vacía: escribe ofertas y perfil, sin .bak ni temporales', async () => {
    const nube = nubeFalsa({ ofertas: [oferta('1'), oferta('2')], perfil: 'nombre: Nube\n' });
    const r = await migrar({ direccion: 'local', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    assert.deepEqual(leerJson(rutaOfertas()).map((o) => o.id), ['1', '2']);
    assert.equal(fs.readFileSync(rutaPerfil(), 'utf8'), 'nombre: Nube\n');
    assert.deepEqual(fs.readdirSync(path.join(dir, 'data')), ['ofertas.json']);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['data', 'profile.yaml']);
    assert.equal(r.ofertas.nube, 2);
    assert.equal(r.ofertas.escritas, 2);
    assert.equal(r.perfil, 'bajado');
  });

  test('ofertas locales existentes: gana la más reciente por id, las solo-locales se conservan y queda .bak', async () => {
    escribirOfertas([oferta('1', { actualizada_en: T0, estado: 'nueva' }), oferta('2', { actualizada_en: T1, estado: 'postulada' }), oferta('L', {})]);
    const antes = fs.readFileSync(rutaOfertas(), 'utf8');
    const nube = nubeFalsa({
      ofertas: [oferta('1', { actualizada_en: T1, estado: 'guardada' }), oferta('2', { actualizada_en: T0, estado: 'nueva' }), oferta('N')],
    });
    await migrar({ direccion: 'local', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    const r = leerJson(rutaOfertas());
    assert.deepEqual(r.map((o) => o.id), ['1', '2', 'L', 'N']);
    assert.equal(r.find((o) => o.id === '1')?.estado, 'guardada', 'la nube era más nueva');
    assert.equal(r.find((o) => o.id === '2')?.estado, 'postulada', 'el local era más nuevo');
    assert.equal(fs.readFileSync(rutaOfertas() + '.bak', 'utf8'), antes);
  });

  test('si no cambia nada en las ofertas, no se reescribe ni se hace .bak', async () => {
    escribirOfertas([oferta('1')]);
    const nube = nubeFalsa({ ofertas: [oferta('1')] });
    const r = await migrar({ direccion: 'local', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    assert.equal(r.ofertas.escritas, 0);
    assert.equal(fs.existsSync(rutaOfertas() + '.bak'), false);
  });

  test('perfil local distinto: se reemplaza y el anterior queda en .bak', async () => {
    fs.writeFileSync(rutaPerfil(), 'nombre: Local\n');
    const nube = nubeFalsa({ perfil: 'nombre: Nube\n' });
    const r = await migrar({ direccion: 'local', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    assert.equal(r.perfil, 'bajado');
    assert.equal(fs.readFileSync(rutaPerfil(), 'utf8'), 'nombre: Nube\n');
    assert.equal(fs.readFileSync(rutaPerfil() + '.bak', 'utf8'), 'nombre: Local\n');
  });

  test('perfil igual: no se toca ni se hace .bak', async () => {
    fs.writeFileSync(rutaPerfil(), 'nombre: Ana\n');
    const nube = nubeFalsa({ perfil: 'nombre: Ana\n' });
    const r = await migrar({ direccion: 'local', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    assert.equal(r.perfil, 'igual');
    assert.equal(fs.existsSync(rutaPerfil() + '.bak'), false);
  });

  test('sin perfil en la nube: el local queda intacto', async () => {
    fs.writeFileSync(rutaPerfil(), 'nombre: Local\n');
    const nube = nubeFalsa({ ofertas: [oferta('1')] });
    const r = await migrar({ direccion: 'local', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    assert.equal(r.perfil, 'sin-perfil-nube');
    assert.equal(fs.readFileSync(rutaPerfil(), 'utf8'), 'nombre: Local\n');
  });

  test('JSON local roto: lanza y no escribe nada', async () => {
    fs.mkdirSync(path.join(dir, 'data'));
    fs.writeFileSync(rutaOfertas(), '{roto');
    const nube = nubeFalsa({ ofertas: [oferta('1')], perfil: 'a: 1\n' });
    await assert.rejects(migrar({ direccion: 'local', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio }));
    assert.equal(fs.readFileSync(rutaOfertas(), 'utf8'), '{roto');
    assert.equal(fs.existsSync(rutaPerfil()), false);
  });

  test('nunca hace PUT/POST/DELETE a la nube', async () => {
    const nube = nubeFalsa({ ofertas: [oferta('1')], perfil: 'a: 1\n' });
    await migrar({ direccion: 'local', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    assert.ok(nube.llamadas.every((l) => l.metodo === 'GET'));
  });
});

describe('migrar → nube — conteos y avisos', () => {
  test('sin ofertas locales igual informa cuántas tiene la nube (nube y total reales)', async () => {
    const nube = nubeFalsa({ ofertas: [oferta('7'), oferta('8'), oferta('9')] });
    const r = await migrar({ direccion: 'nube', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    assert.deepEqual(r.ofertas, { locales: 0, nube: 3, total: 3, escritas: 0 });
  });

  test('con ofertas locales: "nube" es lo que había ANTES de fusionar y "total" lo que queda', async () => {
    escribirOfertas([oferta('1'), oferta('2')]);
    const nube = nubeFalsa({ ofertas: [oferta('2'), oferta('9')] });
    const r = await migrar({ direccion: 'nube', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: silencio });
    assert.deepEqual(r.ofertas, { locales: 2, nube: 2, total: 3, escritas: 0 });
  });

  test('si la nube tiene un perfil más reciente, el aviso dice cómo reemplazarlo', async () => {
    fs.writeFileSync(rutaPerfil(), 'nombre: Local\n');
    fs.utimesSync(rutaPerfil(), new Date('2020-01-01'), new Date('2020-01-01'));
    const nube = nubeFalsa({ perfil: 'nombre: Nube\n', modificado: 'Wed, 01 Jan 2025 00:00:00 GMT' });
    const lineas: string[] = [];
    await migrar({ direccion: 'nube', dirBase: dir, config: CONFIG, fetchFn: nube.fn, log: (m) => lineas.push(m) });
    assert.ok(lineas.some((l) => l.includes('CHAMBITAS_ALMACENAMIENTO=nube npm run perfil -- guardar <archivo>')), lineas.join('\n'));
  });

  test('textoResumen: dice cuántas había en cada lado y cuántas quedan', () => {
    const t = textoResumen({ ofertas: { locales: 2, nube: 5, total: 6, escritas: 1 }, perfil: 'igual' });
    assert.match(t, /2 locales/);
    assert.match(t, /5 en la nube/);
    assert.match(t, /6 en total/);
    assert.match(t, /perfil: igual/);
  });
});

describe('migrar → local — cambios locales durante la migración', () => {
  test('si el archivo local cambia mientras se lee la nube, ese cambio no se pisa', async () => {
    escribirOfertas([oferta('1', { actualizada_en: T0, estado: 'nueva' })]);
    // La nube tiene una versión más nueva que la local del inicio...
    const nube = nubeFalsa({ ofertas: [oferta('1', { actualizada_en: T1, estado: 'guardada' }), oferta('N')] });
    const inner = nube.fn;
    // ...pero mientras responde, el panel marca la oferta como postulada (aún más nueva).
    const fn = (async (url: string, init?: RequestInit) => {
      if (new URL(url).pathname.endsWith('/ofertas') && (init?.method ?? 'GET') === 'GET') {
        escribirOfertas([oferta('1', { actualizada_en: '2026-03-01T00:00:00.000Z', estado: 'postulada' })]);
      }
      return inner(url, init);
    }) as unknown as typeof fetch;
    await migrar({ direccion: 'local', dirBase: dir, config: CONFIG, fetchFn: fn, log: silencio });
    const r = leerJson(rutaOfertas());
    assert.equal(r.find((o) => o.id === '1')?.estado, 'postulada');
    assert.deepEqual(r.map((o) => o.id).sort(), ['1', 'N']);
  });

  test('el .bak guarda el archivo tal como estaba justo antes de escribir', async () => {
    escribirOfertas([oferta('1')]);
    const nube = nubeFalsa({ ofertas: [oferta('N')] });
    const inner = nube.fn;
    const cambiado = [oferta('1', { estado: 'descartada', actualizada_en: T0 })];
    const fn = (async (url: string, init?: RequestInit) => {
      if (new URL(url).pathname.endsWith('/ofertas')) escribirOfertas(cambiado);
      return inner(url, init);
    }) as unknown as typeof fetch;
    await migrar({ direccion: 'local', dirBase: dir, config: CONFIG, fetchFn: fn, log: silencio });
    assert.deepEqual(leerJson(rutaOfertas() + '.bak'), cambiado);
  });

  test('el total cuenta con la lista local fresca', async () => {
    escribirOfertas([oferta('1')]);
    const nube = nubeFalsa({ ofertas: [oferta('N')] });
    const inner = nube.fn;
    const fn = (async (url: string, init?: RequestInit) => {
      if (new URL(url).pathname.endsWith('/ofertas')) escribirOfertas([oferta('1'), oferta('2')]);
      return inner(url, init);
    }) as unknown as typeof fetch;
    const r = await migrar({ direccion: 'local', dirBase: dir, config: CONFIG, fetchFn: fn, log: silencio });
    assert.equal(r.ofertas.total, 3);
    assert.equal(r.ofertas.locales, 2);
  });
});

describe('ofertasACopiar()', () => {
  test('toma las de la nube que faltan, son más nuevas o difieren en empate; no las más viejas ni idénticas', () => {
    const local = [oferta('1', { actualizada_en: T1 }), oferta('2', { actualizada_en: T0 }), oferta('3'), oferta('4', { actualizada_en: T0, estado: 'nueva' })];
    const nube = [
      oferta('1', { actualizada_en: T0 }), // más vieja → no
      oferta('2', { actualizada_en: T1 }), // más nueva → sí
      oferta('3'), // idéntica → no
      oferta('4', { actualizada_en: T0, estado: 'guardada' }), // empate distinto → sí (la nube manda)
      oferta('5'), // falta → sí
    ];
    assert.deepEqual(ofertasACopiar(local, nube).map((o) => o.id), ['2', '4', '5']);
  });

  test('un empate idéntico con las claves en otro orden NO cuenta como diferente', () => {
    const a = oferta('1');
    const reordenada = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(a).reverse()))) as Oferta;
    reordenada.tags = [];
    assert.deepEqual(ofertasACopiar([a], [reordenada]), []);
  });

  test('la igualdad ignora el orden de claves también en objetos anidados, pero no el de las listas', () => {
    const l = { ...oferta('1'), extra: { a: 1, b: 2 } } as Oferta;
    const igual = { ...oferta('1'), extra: { b: 2, a: 1 } } as Oferta;
    assert.deepEqual(ofertasACopiar([l], [igual]), []);
    const otroOrden = { ...oferta('1'), tags: ['y', 'x'] } as Oferta;
    const base = { ...oferta('1'), tags: ['x', 'y'] } as Oferta;
    assert.deepEqual(ofertasACopiar([base], [otroOrden]).map((o) => o.id), ['1']);
    assert.deepEqual(ofertasACopiar([base], [{ ...otroOrden, actualizada_en: T1 }]).map((o) => o.id), ['1']);
  });
});
