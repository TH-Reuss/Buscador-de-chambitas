import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { crearAlmacenNube } from '../src/almacen/nube';
import { Oferta } from '../src/tipos';

const CLAVE = 'llave-super-secreta-123';
const CONFIG = { url: 'https://abc.supabase.co', key: CLAVE };

function oferta(id: string, cambios: Partial<Oferta> = {}): Oferta {
  return {
    fuente: 'test', titulo: `T${id}`, empresa: 'Acme', ubicacion: 'Santiago', remoto: false,
    url: `https://x.cl/${id}`, salario: '', descripcion: '', tags: [], id, puntaje: 3,
    coincidencias: [], estado: 'nueva', encontrada_en: '2026-01-01T00:00:00.000Z',
    actualizada_en: '2026-01-01T00:00:00.000Z', ...cambios,
  };
}

interface Llamada { url: string; init: RequestInit }
type Respuesta = { status?: number; cuerpo?: unknown; texto?: string; headers?: Record<string, string> };

// fetch falso: responde en orden y registra cada petición.
function falso(...respuestas: Respuesta[]) {
  const llamadas: Llamada[] = [];
  const fn = (async (url: string | URL, init: RequestInit = {}) => {
    llamadas.push({ url: String(url), init });
    const r = respuestas.shift() ?? {};
    const cuerpo = r.texto ?? JSON.stringify(r.cuerpo ?? {});
    return new Response(cuerpo, { status: r.status ?? 200, headers: r.headers });
  }) as typeof fetch;
  return { fn, llamadas };
}

const cabecera = (l: Llamada, nombre: string) => (l.init.headers as Record<string, string>)[nombre];

describe('almacén nube — ofertas', () => {
  test('cargarOfertas: GET /ofertas?perfil= con x-api-key; perfil por defecto = vacío', async () => {
    const f = falso({ cuerpo: { ofertas: [oferta('1'), oferta('2')] } });
    const r = await crearAlmacenNube(CONFIG, undefined, f.fn).cargarOfertas();
    assert.deepEqual(r.map((o) => o.id), ['1', '2']);
    assert.equal(f.llamadas.length, 1);
    assert.equal(f.llamadas[0].url, 'https://abc.supabase.co/functions/v1/chambitas/ofertas?perfil=');
    assert.equal(f.llamadas[0].init.method ?? 'GET', 'GET');
    assert.equal(cabecera(f.llamadas[0], 'x-api-key'), CLAVE);
  });

  test('cargarOfertas: el perfil va codificado en la URL', async () => {
    const f = falso({ cuerpo: { ofertas: [] } });
    await crearAlmacenNube(CONFIG, 'qa', f.fn).cargarOfertas();
    assert.match(f.llamadas[0].url, /\/ofertas\?perfil=qa$/);
  });

  test('cargarOfertas: una respuesta sin lista lanza', async () => {
    const f = falso({ cuerpo: { otra: 1 } });
    await assert.rejects(crearAlmacenNube(CONFIG, undefined, f.fn).cargarOfertas(), /lista de ofertas/);
  });

  test('guardarOfertas: PUT /ofertas con {perfil, ofertas}', async () => {
    const f = falso({ cuerpo: { guardadas: 2 } });
    await crearAlmacenNube(CONFIG, 'qa', f.fn).guardarOfertas([oferta('1'), oferta('2')]);
    const l = f.llamadas[0];
    assert.equal(l.url, 'https://abc.supabase.co/functions/v1/chambitas/ofertas');
    assert.equal(l.init.method, 'PUT');
    assert.equal(cabecera(l, 'x-api-key'), CLAVE);
    assert.equal(cabecera(l, 'Content-Type'), 'application/json');
    assert.deepEqual(JSON.parse(String(l.init.body)), { perfil: 'qa', ofertas: [oferta('1'), oferta('2')] });
  });

  test('guardarOfertas([]) no hace ninguna petición', async () => {
    const f = falso();
    await crearAlmacenNube(CONFIG, undefined, f.fn).guardarOfertas([]);
    assert.equal(f.llamadas.length, 0);
  });

  test('guardarOfertas: perfil por defecto manda perfil ""', async () => {
    const f = falso({ cuerpo: { guardadas: 1 } });
    await crearAlmacenNube(CONFIG, undefined, f.fn).guardarOfertas([oferta('1')]);
    assert.equal(JSON.parse(String(f.llamadas[0].init.body)).perfil, '');
  });

  test('fusionarOfertas: POST /ofertas y devuelve la lista fusionada', async () => {
    const f = falso({ cuerpo: { ofertas: [oferta('1'), oferta('9')] } });
    const r = await crearAlmacenNube(CONFIG, 'qa', f.fn).fusionarOfertas([oferta('1')]);
    assert.deepEqual(r.map((o) => o.id), ['1', '9']);
    assert.equal(f.llamadas[0].init.method, 'POST');
    assert.deepEqual(JSON.parse(String(f.llamadas[0].init.body)), { perfil: 'qa', ofertas: [oferta('1')] });
  });

  test('fusionarOfertas: respuesta sin lista lanza', async () => {
    const f = falso({ cuerpo: {} });
    await assert.rejects(crearAlmacenNube(CONFIG, undefined, f.fn).fusionarOfertas([oferta('1')]), /lista de ofertas/);
  });
});

describe('almacén nube — perfil', () => {
  test('leerPerfilYaml: GET /perfil?nombre= → texto', async () => {
    const f = falso({ texto: 'nombre: Ana\n' });
    assert.equal(await crearAlmacenNube(CONFIG, 'qa', f.fn).leerPerfilYaml(), 'nombre: Ana\n');
    assert.equal(f.llamadas[0].url, 'https://abc.supabase.co/functions/v1/chambitas/perfil?nombre=qa');
    assert.equal(cabecera(f.llamadas[0], 'x-api-key'), CLAVE);
  });

  test('leerPerfilYaml: perfil por defecto → nombre= vacío', async () => {
    const f = falso({ texto: 'a: 1' });
    await crearAlmacenNube(CONFIG, undefined, f.fn).leerPerfilYaml();
    assert.match(f.llamadas[0].url, /\/perfil\?nombre=$/);
  });

  test('leerPerfilYaml: 404 → null', async () => {
    const f = falso({ status: 404, cuerpo: { error: 'no existe' } });
    assert.equal(await crearAlmacenNube(CONFIG, undefined, f.fn).leerPerfilYaml(), null);
  });

  test('leerPerfilYaml: otro error lanza sin la llave', async () => {
    const f = falso({ status: 500, texto: `boom ${CLAVE}` });
    await assert.rejects(crearAlmacenNube(CONFIG, undefined, f.fn).leerPerfilYaml(), (e: Error) => {
      assert.match(e.message, /HTTP 500/);
      assert.ok(!e.message.includes(CLAVE));
      return true;
    });
  });

  test('guardarPerfilYaml: PUT /perfil?nombre= con el YAML como cuerpo', async () => {
    const f = falso({ cuerpo: { ok: true } });
    await crearAlmacenNube(CONFIG, 'qa', f.fn).guardarPerfilYaml('nombre: Ana\n');
    const l = f.llamadas[0];
    assert.equal(l.url, 'https://abc.supabase.co/functions/v1/chambitas/perfil?nombre=qa');
    assert.equal(l.init.method, 'PUT');
    assert.equal(cabecera(l, 'x-api-key'), CLAVE);
    assert.equal(l.init.body, 'nombre: Ana\n');
  });

  test('guardarPerfilYaml: 401 lanza sin la llave', async () => {
    const f = falso({ status: 401, cuerpo: { error: 'x' } });
    await assert.rejects(crearAlmacenNube(CONFIG, undefined, f.fn).guardarPerfilYaml('a: 1'), (e: Error) => {
      assert.match(e.message, /HTTP 401/);
      assert.ok(!e.message.includes(CLAVE));
      return true;
    });
  });

  test('fechaPerfil: lee Last-Modified; 404 → null; sin cabecera → null', async () => {
    const fecha = 'Wed, 21 Oct 2026 07:28:00 GMT';
    const f = falso({ texto: 'a: 1', headers: { 'last-modified': fecha } }, { status: 404 }, { texto: 'a: 1' });
    const a = crearAlmacenNube(CONFIG, undefined, f.fn);
    assert.equal(await a.fechaPerfil(), Date.parse(fecha));
    assert.equal(await a.fechaPerfil(), null);
    assert.equal(await a.fechaPerfil(), null);
  });
});

describe('almacén nube — errores', () => {
  test('HTTP no OK lanza con el estado y sin la llave, aunque el cuerpo la repita', async () => {
    const f = falso({ status: 500, cuerpo: { error: `fallo interno con ${CLAVE}` } });
    await assert.rejects(crearAlmacenNube(CONFIG, undefined, f.fn).cargarOfertas(), (e: Error) => {
      assert.match(e.message, /HTTP 500/);
      assert.ok(!e.message.includes(CLAVE));
      return true;
    });
  });

  test('401 y 400 lanzan con su estado', async () => {
    for (const status of [401, 400]) {
      const f = falso({ status, cuerpo: { error: 'x' } });
      await assert.rejects(crearAlmacenNube(CONFIG, undefined, f.fn).guardarOfertas([oferta('1')]), new RegExp(`HTTP ${status}`));
    }
  });

  test('un fallo de red lanza sin la llave', async () => {
    const fn = (async () => {
      throw new Error(`conexión rechazada (x-api-key: ${CLAVE})`);
    }) as unknown as typeof fetch;
    await assert.rejects(crearAlmacenNube(CONFIG, undefined, fn).cargarOfertas(), (e: Error) => {
      assert.match(e.message, /conexión rechazada/);
      assert.ok(!e.message.includes(CLAVE));
      return true;
    });
  });

  test('la URL base tolera barras finales', async () => {
    const f = falso({ cuerpo: { ofertas: [] } });
    await crearAlmacenNube({ url: 'https://abc.supabase.co///', key: CLAVE }, undefined, f.fn).cargarOfertas();
    assert.equal(f.llamadas[0].url, 'https://abc.supabase.co/functions/v1/chambitas/ofertas?perfil=');
  });
});
