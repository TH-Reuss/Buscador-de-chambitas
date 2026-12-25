import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { crearAlmacenLocal } from '../src/almacen/local';
import { Almacen } from '../src/almacen/puerto';
import { obtenerAlmacen } from '../src/almacen';
import { Oferta } from '../src/tipos';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'almacen-test-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function oferta(id: string, cambios: Partial<Oferta> = {}): Oferta {
  return {
    fuente: 'test', titulo: `T${id}`, empresa: 'Acme', ubicacion: 'Santiago', remoto: false,
    url: `https://x.cl/${id}`, salario: '', descripcion: '', tags: [], id, puntaje: 3,
    coincidencias: [], estado: 'nueva', encontrada_en: '2026-01-01T00:00:00.000Z',
    actualizada_en: '2026-01-01T00:00:00.000Z', ...cambios,
  };
}

describe('almacén local — perfil YAML', () => {
  test('devuelve null si no existe el archivo', async () => {
    assert.equal(await crearAlmacenLocal(undefined, dir).leerPerfilYaml(), null);
  });

  test('guardar y leer: ida y vuelta en profile.yaml', async () => {
    const a = crearAlmacenLocal(undefined, dir);
    await a.guardarPerfilYaml('nombre: Ana\n');
    assert.equal(fs.readFileSync(path.join(dir, 'profile.yaml'), 'utf8'), 'nombre: Ana\n');
    assert.equal(await a.leerPerfilYaml(), 'nombre: Ana\n');
  });

  test('al reemplazar un perfil distinto deja la copia anterior en .bak; si es idéntico o nuevo, no', async () => {
    const a = crearAlmacenLocal(undefined, dir);
    await a.guardarPerfilYaml('nombre: Uno\n');
    assert.equal(fs.existsSync(path.join(dir, 'profile.yaml.bak')), false);
    await a.guardarPerfilYaml('nombre: Uno\n');
    assert.equal(fs.existsSync(path.join(dir, 'profile.yaml.bak')), false);
    await a.guardarPerfilYaml('nombre: Dos\n');
    assert.equal(fs.readFileSync(path.join(dir, 'profile.yaml.bak'), 'utf8'), 'nombre: Uno\n');
    assert.equal(fs.readFileSync(path.join(dir, 'profile.yaml'), 'utf8'), 'nombre: Dos\n');
  });

  test("perfil 'qa' usa profile.qa.yaml", async () => {
    const a = crearAlmacenLocal('qa', dir);
    await a.guardarPerfilYaml('nombre: QA\n');
    assert.ok(fs.existsSync(path.join(dir, 'profile.qa.yaml')));
    assert.equal(await crearAlmacenLocal(undefined, dir).leerPerfilYaml(), null);
  });

  test('un nombre no vacío que queda vacío al sanear se rechaza (no cae al perfil por defecto)', () => {
    assert.throws(() => crearAlmacenLocal('!!!', dir), /perfil/i);
    assert.throws(() => crearAlmacenLocal('../', dir), /perfil/i);
    assert.equal(fs.readdirSync(dir).length, 0);
  });

  test('nombre vacío o solo espacios = perfil por defecto', async () => {
    await crearAlmacenLocal('  ', dir).guardarPerfilYaml('a: 1\n');
    assert.ok(fs.existsSync(path.join(dir, 'profile.yaml')));
  });

  test('el nombre de perfil se sanea (sin rutas ni símbolos)', async () => {
    const a = crearAlmacenLocal('../Evil/x', dir);
    await a.guardarPerfilYaml('a: 1\n');
    assert.ok(fs.existsSync(path.join(dir, 'profile.evilx.yaml')));
  });
});

describe('almacén local — ofertas', () => {
  test('archivo ausente → []', async () => {
    assert.deepEqual(await crearAlmacenLocal(undefined, dir).cargarOfertas(), []);
  });

  test('JSON inválido → lanza (no se pisa con una lista vacía)', async () => {
    fs.mkdirSync(path.join(dir, 'data'));
    fs.writeFileSync(path.join(dir, 'data', 'ofertas.json'), '{roto');
    await assert.rejects(crearAlmacenLocal(undefined, dir).cargarOfertas());
  });

  test("perfil 'qa' usa data/ofertas.qa.json", async () => {
    await crearAlmacenLocal('qa', dir).guardarOfertas([oferta('a')]);
    assert.ok(fs.existsSync(path.join(dir, 'data', 'ofertas.qa.json')));
    assert.deepEqual(await crearAlmacenLocal(undefined, dir).cargarOfertas(), []);
  });

  test('guardarOfertas: reemplaza por id, agrega nuevas al final y no toca el resto', async () => {
    const a = crearAlmacenLocal(undefined, dir);
    await a.guardarOfertas([oferta('1'), oferta('2'), oferta('3')]);
    await a.guardarOfertas([oferta('2', { estado: 'postulada' }), oferta('4')]);
    const r = await a.cargarOfertas();
    assert.deepEqual(r.map((o) => o.id), ['1', '2', '3', '4']);
    assert.equal(r[1].estado, 'postulada');
    assert.equal(r[0].estado, 'nueva');
  });

  test('relee antes de escribir: lo escrito entre cargar y guardar se conserva', async () => {
    const a = crearAlmacenLocal(undefined, dir);
    await a.guardarOfertas([oferta('1')]);
    const cargadas = await a.cargarOfertas();
    // otro proceso agrega la oferta 9 mientras tanto
    await crearAlmacenLocal(undefined, dir).guardarOfertas([oferta('9')]);
    cargadas[0].estado = 'guardada';
    await a.guardarOfertas([cargadas[0]]);
    const r = await a.cargarOfertas();
    assert.deepEqual(r.map((o) => o.id), ['1', '9']);
    assert.equal(r[0].estado, 'guardada');
  });

  test('formato: JSON con sangría de 2 y sin archivos temporales sobrantes', async () => {
    const a = crearAlmacenLocal(undefined, dir);
    await a.guardarOfertas([oferta('1')]);
    const ruta = path.join(dir, 'data', 'ofertas.json');
    assert.equal(fs.readFileSync(ruta, 'utf8'), JSON.stringify([oferta('1')], null, 2));
    assert.deepEqual(fs.readdirSync(path.join(dir, 'data')), ['ofertas.json']);
  });

  test('guardar una lista vacía no crea ni cambia nada', async () => {
    const a = crearAlmacenLocal(undefined, dir);
    await a.guardarOfertas([]);
    assert.equal(fs.existsSync(path.join(dir, 'data', 'ofertas.json')), false);
  });
});

describe('obtenerAlmacen()', () => {
  test('por ahora devuelve el adaptador local (cumple el puerto)', async () => {
    const a: Almacen = obtenerAlmacen('__no_existe_test__');
    assert.deepEqual(await a.cargarOfertas(), []);
    assert.equal(await a.leerPerfilYaml(), null);
  });
});

describe('almacén local — listarPerfiles', () => {
  const crear = (...nombres: string[]) => nombres.forEach((n) => fs.writeFileSync(path.join(dir, n), 'nombre: x\n'));

  test('sin archivos de perfil → lista vacía', async () => {
    assert.deepEqual(await crearAlmacenLocal(undefined, dir).listarPerfiles(), []);
  });

  test('lista profile.yaml como "" y profile.<x>.yaml por nombre, ordenados con "" primero', async () => {
    crear('profile.yaml', 'profile.zeta.yaml', 'profile.qa.yaml', 'profile.a_b-1.yaml');
    assert.deepEqual(await crearAlmacenLocal('qa', dir).listarPerfiles(), ['', 'a_b-1', 'qa', 'zeta']);
  });

  test('sin profile.yaml el default no aparece', async () => {
    crear('profile.qa.yaml');
    assert.deepEqual(await crearAlmacenLocal(undefined, dir).listarPerfiles(), ['qa']);
  });

  test('ignora .bak, .example, .nube.bak y nombres que no cumplen la regla', async () => {
    crear(
      'profile.yaml', 'profile.example.yaml', 'profile.yaml.bak', 'profile.qa.yaml.bak', 'profile.qa.nube.bak',
      'profile.nube.bak', 'profile.MAYUS.yaml', 'profile..yaml', 'profile.con espacio.yaml', 'profile.a.b.yaml',
      'otro.yaml', 'profile.yaml.tmp-123', 'profile.ok.yaml'
    );
    fs.mkdirSync(path.join(dir, 'profile.carpeta.yaml'));
    assert.deepEqual(await crearAlmacenLocal(undefined, dir).listarPerfiles(), ['', 'ok']);
  });
});
