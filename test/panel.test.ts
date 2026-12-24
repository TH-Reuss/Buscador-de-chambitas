import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import http from 'http';
import { crearServidorPanel, contarOfertas } from '../src/panelserver';
import { crearAlmacenLocal } from '../src/almacen/local';
import { Almacen } from '../src/almacen/puerto';
import { Oferta } from '../src/tipos';

let dir: string;
let servidor: http.Server;
let base: string;

function oferta(id: string, cambios: Partial<Oferta> = {}): Oferta {
  return {
    fuente: 'test', titulo: `T${id}`, empresa: 'Acme', ubicacion: 'Santiago', remoto: false,
    url: `https://x.cl/${id}`, salario: '', descripcion: '', tags: [], id, puntaje: 3,
    coincidencias: [], estado: 'nueva', encontrada_en: '2026-01-01T00:00:00.000Z',
    actualizada_en: '2026-01-01T00:00:00.000Z', ...cambios,
  };
}

async function levantar(almacen: Almacen) {
  servidor = crearServidorPanel(almacen);
  await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
}

const post = (ruta: string, cuerpo: string) =>
  fetch(base + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: cuerpo });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-test-'));
});
afterEach(async () => {
  await new Promise<void>((ok) => (servidor ? servidor.close(() => ok()) : ok()));
  fs.rmSync(dir, { recursive: true, force: true });
});

// Un almacén que cuenta los accesos: validar debe ocurrir ANTES de tocar el almacén.
function almacenEspia() {
  const accesos = { cargar: 0, guardar: 0 };
  const a: Almacen = {
    async leerPerfilYaml() { return null; },
    async guardarPerfilYaml() {},
    async cargarOfertas() { accesos.cargar++; return [oferta('1')]; },
    async guardarOfertas() { accesos.guardar++; },
  };
  return { a, accesos };
}

describe('panel — validación de cuerpos', () => {
  for (const ruta of ['/api/accion', '/api/visitar']) {
    for (const cuerpo of ['null', '42', '"texto"', '[]', '{}', '{"id":5}', '{"id":""}']) {
      test(`${ruta} con ${cuerpo} → 400, sin tocar el almacén`, async () => {
        const { a, accesos } = almacenEspia();
        await levantar(a);
        const r = await post(ruta, cuerpo);
        assert.equal(r.status, 400);
        assert.equal(accesos.cargar, 0);
        assert.equal(accesos.guardar, 0);
      });
    }
    test(`${ruta} con JSON roto → 400`, async () => {
      await levantar(almacenEspia().a);
      assert.equal((await post(ruta, '{roto')).status, 400);
    });
  }

  test('/api/accion con estado inválido → 400', async () => {
    const { a, accesos } = almacenEspia();
    await levantar(a);
    assert.equal((await post('/api/accion', '{"id":"1","estado":"volando"}')).status, 400);
    assert.equal((await post('/api/accion', '{"id":"1"}')).status, 400);
    assert.equal(accesos.cargar, 0);
  });

  test('/api/visitar sin booleano → 400', async () => {
    const { a } = almacenEspia();
    await levantar(a);
    assert.equal((await post('/api/visitar', '{"id":"1","visitada":"si"}')).status, 400);
    assert.equal((await post('/api/visitar', '{"id":"1"}')).status, 400);
  });
});

describe('panel — flujo normal', () => {
  test('accion cambia el estado y lo guarda en el almacén', async () => {
    const almacen = crearAlmacenLocal(undefined, dir);
    await almacen.guardarOfertas([oferta('1')]);
    await levantar(almacen);
    const r = await post('/api/accion', '{"id":"1","estado":"postulada"}');
    assert.equal(r.status, 200);
    assert.equal((await almacen.cargarOfertas())[0].estado, 'postulada');
  });

  test('visitar marca la oferta', async () => {
    const almacen = crearAlmacenLocal(undefined, dir);
    await almacen.guardarOfertas([oferta('1')]);
    await levantar(almacen);
    assert.equal((await post('/api/visitar', '{"id":"1","visitada":true}')).status, 200);
    assert.equal((await almacen.cargarOfertas())[0].visitada, true);
  });

  test('id inexistente → 404', async () => {
    await levantar(crearAlmacenLocal(undefined, dir));
    assert.equal((await post('/api/accion', '{"id":"nada","estado":"guardada"}')).status, 404);
  });

  test('si el almacén falla → 500 (no 400)', async () => {
    const a: Almacen = { ...almacenEspia().a, cargarOfertas: async () => { throw new Error('nube caída'); } };
    await levantar(a);
    const r = await post('/api/accion', '{"id":"1","estado":"guardada"}');
    assert.equal(r.status, 500);
    assert.match((await r.json()).error, /nube caída/);
  });

  test('GET /api/ofertas devuelve la lista por puntaje', async () => {
    const almacen = crearAlmacenLocal(undefined, dir);
    await almacen.guardarOfertas([oferta('1', { puntaje: 1 }), oferta('2', { puntaje: 9 })]);
    await levantar(almacen);
    const lista = (await (await fetch(base + '/api/ofertas')).json()) as Oferta[];
    assert.deepEqual(lista.map((o) => o.id), ['2', '1']);
  });
});

describe('contarOfertas()', () => {
  test('devuelve la cantidad', async () => {
    assert.equal(await contarOfertas(almacenEspia().a, () => {}), 1);
  });

  test('si el almacén falla, registra el mensaje real y devuelve null (no 0 en silencio)', async () => {
    const a: Almacen = { ...almacenEspia().a, cargarOfertas: async () => { throw new Error('JSON dañado'); } };
    const avisos: string[] = [];
    assert.equal(await contarOfertas(a, (m) => avisos.push(m)), null);
    assert.equal(avisos.length, 1);
    assert.match(avisos[0], /JSON dañado/);
  });
});
