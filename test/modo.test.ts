import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { obtenerAlmacen, leerModo, textoModo, leerConfigNube } from '../src/almacen';

const CLAVE = 'llave-super-secreta-123';
const nube = { CHAMBITAS_ALMACENAMIENTO: 'nube', SUPABASE_URL: 'https://abc.supabase.co/', CHAMBITAS_SYNC_KEY: CLAVE };

describe('leerModo()', () => {
  test('sin variable o vacía → local', () => {
    assert.equal(leerModo({}), 'local');
    assert.equal(leerModo({ CHAMBITAS_ALMACENAMIENTO: '' }), 'local');
    assert.equal(leerModo({ CHAMBITAS_ALMACENAMIENTO: '  ' }), 'local');
  });

  test('local y nube, sin importar mayúsculas ni espacios', () => {
    assert.equal(leerModo({ CHAMBITAS_ALMACENAMIENTO: 'local' }), 'local');
    assert.equal(leerModo({ CHAMBITAS_ALMACENAMIENTO: ' Nube ' }), 'nube');
  });

  test('otro valor → error que lista los valores válidos', () => {
    assert.throws(() => leerModo({ CHAMBITAS_ALMACENAMIENTO: 'nubee' }), (e: Error) => {
      assert.match(e.message, /CHAMBITAS_ALMACENAMIENTO/);
      assert.match(e.message, /local/);
      assert.match(e.message, /nube/);
      return true;
    });
  });
});

describe('leerConfigNube()', () => {
  test('devuelve url sin barras finales y la llave', () => {
    assert.deepEqual(leerConfigNube(nube), { url: 'https://abc.supabase.co', key: CLAVE });
  });

  test('faltan variables: nombra las que faltan, nunca valores', () => {
    assert.throws(() => leerConfigNube({ SUPABASE_URL: 'https://abc.supabase.co' }), (e: Error) => {
      assert.match(e.message, /CHAMBITAS_SYNC_KEY/);
      assert.ok(!e.message.includes('SUPABASE_URL'));
      assert.ok(!e.message.includes('abc.supabase.co'));
      return true;
    });
    assert.throws(() => leerConfigNube({ CHAMBITAS_SYNC_KEY: CLAVE }), (e: Error) => {
      assert.match(e.message, /SUPABASE_URL/);
      assert.ok(!e.message.includes(CLAVE));
      return true;
    });
    assert.throws(() => leerConfigNube({}), /SUPABASE_URL.*CHAMBITAS_SYNC_KEY/s);
  });

  test('valores solo con espacios cuentan como faltantes', () => {
    assert.throws(() => leerConfigNube({ SUPABASE_URL: '  ', CHAMBITAS_SYNC_KEY: CLAVE }), /SUPABASE_URL/);
  });
});

describe('obtenerAlmacen() — selector de modo', () => {
  test('sin variable → local (archivos)', async () => {
    const a = obtenerAlmacen('__no_existe_test__', {});
    assert.deepEqual(await a.cargarOfertas(), []);
    assert.equal(await a.leerPerfilYaml(), null);
  });

  test("'local' explícito → local", async () => {
    const a = obtenerAlmacen('__no_existe_test__', { CHAMBITAS_ALMACENAMIENTO: 'local' });
    assert.equal(await a.leerPerfilYaml(), null);
  });

  test("'nube' → adaptador nube (hace peticiones a la función)", async () => {
    const original = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = (async (u: string) => {
      urls.push(String(u));
      return new Response(JSON.stringify({ ofertas: [] }), { status: 200 });
    }) as typeof fetch;
    try {
      const a = obtenerAlmacen('qa', nube);
      assert.deepEqual(await a.cargarOfertas(), []);
    } finally {
      globalThis.fetch = original;
    }
    assert.deepEqual(urls, ['https://abc.supabase.co/functions/v1/chambitas/ofertas?perfil=qa']);
  });

  test("'nube' sin variables → error claro", () => {
    assert.throws(() => obtenerAlmacen(undefined, { CHAMBITAS_ALMACENAMIENTO: 'nube' }), /SUPABASE_URL.*CHAMBITAS_SYNC_KEY/s);
  });

  test('valor inválido → error', () => {
    assert.throws(() => obtenerAlmacen(undefined, { CHAMBITAS_ALMACENAMIENTO: 'x' }), /local.*nube/s);
  });
});

describe('textoModo()', () => {
  test('describe el modo activo', () => {
    assert.equal(textoModo({}), 'Almacenamiento: local (archivos)');
    assert.equal(textoModo(nube), 'Almacenamiento: nube (Supabase)');
  });
});
