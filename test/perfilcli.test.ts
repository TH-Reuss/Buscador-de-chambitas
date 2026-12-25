import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { leerComandoPerfil, verPerfil, guardarPerfil, validarPerfilYaml, mensajeGuardado } from '../src/perfilcli';
import { crearAlmacenLocal } from '../src/almacen/local';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perfilcli-test-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const VALIDO = 'nombre: Ana\nbusquedas:\n  - php\nskills:\n  - PHP\n';

describe('leerComandoPerfil()', () => {
  test('ver', () => {
    assert.deepEqual(leerComandoPerfil(['ver']), { comando: 'ver' });
    assert.deepEqual(leerComandoPerfil(['ver', '--perfil', 'qa']), { comando: 'ver' });
  });
  test('guardar <archivo>, con --perfil antes o después', () => {
    assert.deepEqual(leerComandoPerfil(['guardar', 'p.yaml']), { comando: 'guardar', archivo: 'p.yaml' });
    assert.deepEqual(leerComandoPerfil(['--perfil', 'qa', 'guardar', 'p.yaml']), { comando: 'guardar', archivo: 'p.yaml' });
    assert.deepEqual(leerComandoPerfil(['guardar', '--perfil=qa', 'p.yaml']), { comando: 'guardar', archivo: 'p.yaml' });
  });
  test('guardar sin archivo, comando desconocido o ausente → error', () => {
    assert.ok(leerComandoPerfil(['guardar']).error);
    assert.ok(leerComandoPerfil(['borrar']).error);
    assert.ok(leerComandoPerfil([]).error);
  });
});

describe('verPerfil()', () => {
  test('devuelve el YAML guardado', async () => {
    const a = crearAlmacenLocal(undefined, dir);
    await a.guardarPerfilYaml(VALIDO);
    assert.equal(await verPerfil(a), VALIDO);
  });
  test('sin perfil → error claro', async () => {
    await assert.rejects(verPerfil(crearAlmacenLocal(undefined, dir)), /no hay perfil/i);
  });
});

describe('validarPerfilYaml()', () => {
  test('acepta un perfil razonable', () => {
    assert.doesNotThrow(() => validarPerfilYaml(VALIDO));
  });
  test('rechaza YAML mal formado', () => {
    assert.throws(() => validarPerfilYaml('nombre: [sin cerrar\n'), /YAML/);
  });
  test('rechaza lo que no es un mapa (texto suelto o lista)', () => {
    assert.throws(() => validarPerfilYaml('solo texto'), /mapa|objeto|clave/i);
    assert.throws(() => validarPerfilYaml('- a\n- b\n'), /mapa|objeto|clave/i);
    assert.throws(() => validarPerfilYaml(''), /mapa|objeto|clave|vac/i);
  });
  test('rechaza busquedas/skills que no sean listas', () => {
    assert.throws(() => validarPerfilYaml('busquedas: php\n'), /busquedas/);
    assert.throws(() => validarPerfilYaml('skills: PHP\n'), /skills/);
  });
});

describe('guardarPerfil()', () => {
  test('valida y guarda por el puerto', async () => {
    const archivo = path.join(dir, 'nuevo.yaml');
    fs.writeFileSync(archivo, VALIDO);
    const a = crearAlmacenLocal('qa', dir);
    await guardarPerfil(a, archivo);
    assert.equal(fs.readFileSync(path.join(dir, 'profile.qa.yaml'), 'utf8'), VALIDO);
  });

  test('YAML inválido: se rechaza y no se escribe nada', async () => {
    const archivo = path.join(dir, 'malo.yaml');
    fs.writeFileSync(archivo, 'nombre: [roto\n');
    const a = crearAlmacenLocal(undefined, dir);
    await a.guardarPerfilYaml(VALIDO);
    await assert.rejects(guardarPerfil(a, archivo), /YAML/);
    assert.equal(await a.leerPerfilYaml(), VALIDO, 'el perfil anterior queda intacto');
  });

  test('archivo inexistente → error y nada escrito', async () => {
    const a = crearAlmacenLocal(undefined, dir);
    await assert.rejects(guardarPerfil(a, path.join(dir, 'no-existe.yaml')), /no pude leer/i);
    assert.equal(await a.leerPerfilYaml(), null);
  });
});

describe('guardarPerfil() — respaldo en modo nube', () => {
  const ahora = () => new Date('2026-12-24T10:15:30.000Z');
  const memoria = (previo: string | null) => {
    let yaml = previo;
    const a = {
      async leerPerfilYaml() { return yaml; },
      async guardarPerfilYaml(y: string) { yaml = y; },
      async cargarOfertas() { return []; },
      async guardarOfertas() {},
      async listarPerfiles() { return []; },
    };
    return { a, actual: () => yaml };
  };

  test('guarda una copia del perfil anterior en el tmp y devuelve su ruta', async () => {
    const archivo = path.join(dir, 'nuevo.yaml');
    fs.writeFileSync(archivo, VALIDO);
    const m = memoria('nombre: Viejo\n');
    const r = await guardarPerfil(m.a, archivo, { modo: 'nube', perfil: 'qa', dirRespaldo: dir, ahora });
    assert.ok(r.respaldo);
    assert.equal(path.dirname(r.respaldo!), dir);
    assert.match(path.basename(r.respaldo!), /^chambitas-perfil-qa-.*\.yaml$/);
    assert.equal(fs.readFileSync(r.respaldo!, 'utf8'), 'nombre: Viejo\n');
    assert.equal(m.actual(), VALIDO);
  });

  test('perfil por defecto se llama "default"; usa os.tmpdir() si no se indica carpeta', async () => {
    const archivo = path.join(dir, 'nuevo.yaml');
    fs.writeFileSync(archivo, VALIDO);
    const r = await guardarPerfil(memoria('a: 1\n').a, archivo, { modo: 'nube', ahora });
    try {
      // Va en una subcarpeta privada (mkdtemp) del tmp, no con un nombre predecible en el tmp compartido.
      assert.equal(path.dirname(path.dirname(r.respaldo!)), os.tmpdir());
      assert.match(path.basename(r.respaldo!), /^chambitas-perfil-default-/);
    } finally {
      if (r.respaldo) fs.rmSync(path.dirname(r.respaldo), { recursive: true, force: true });
    }
  });

  test('si guardar en la nube falla, el error dice dónde quedó la copia', async () => {
    const archivo = path.join(dir, 'nuevo.yaml');
    fs.writeFileSync(archivo, VALIDO);
    const m = memoria('nombre: Viejo\n');
    m.a.guardarPerfilYaml = async () => { throw new Error('timeout'); };
    await assert.rejects(guardarPerfil(m.a, archivo, { modo: 'nube', dirRespaldo: dir, ahora }), (e: Error) => {
      assert.match(e.message, /timeout/);
      const ruta = /copia del perfil anterior: ([^)\s]+)/.exec(e.message)?.[1];
      assert.ok(ruta, e.message);
      assert.equal(fs.readFileSync(ruta!, 'utf8'), 'nombre: Viejo\n');
      return true;
    });
  });

  test('no pisa un archivo que ya existe con el mismo nombre (creación exclusiva)', async () => {
    const archivo = path.join(dir, 'nuevo.yaml');
    fs.writeFileSync(archivo, VALIDO);
    const primera = await guardarPerfil(memoria('a: 1\n').a, archivo, { modo: 'nube', dirRespaldo: dir, ahora });
    const segunda = await guardarPerfil(memoria('b: 2\n').a, archivo, { modo: 'nube', dirRespaldo: dir, ahora });
    assert.notEqual(primera.respaldo, segunda.respaldo);
    assert.equal(fs.readFileSync(primera.respaldo!, 'utf8'), 'a: 1\n');
    assert.equal(fs.readFileSync(segunda.respaldo!, 'utf8'), 'b: 2\n');
  });

  test('sin perfil previo en la nube no hay respaldo', async () => {
    const archivo = path.join(dir, 'nuevo.yaml');
    fs.writeFileSync(archivo, VALIDO);
    const r = await guardarPerfil(memoria(null).a, archivo, { modo: 'nube', dirRespaldo: dir, ahora });
    assert.equal(r.respaldo, undefined);
    assert.deepEqual(fs.readdirSync(dir), ['nuevo.yaml']);
  });

  test('YAML inválido: no se crea respaldo ni se toca la nube', async () => {
    const archivo = path.join(dir, 'malo.yaml');
    fs.writeFileSync(archivo, 'nombre: [roto\n');
    const m = memoria('a: 1\n');
    await assert.rejects(guardarPerfil(m.a, archivo, { modo: 'nube', dirRespaldo: dir, ahora }), /YAML/);
    assert.deepEqual(fs.readdirSync(dir), ['malo.yaml']);
    assert.equal(m.actual(), 'a: 1\n');
  });

  test('modo local: no escribe respaldo en el tmp (lo hace el adaptador con .bak)', async () => {
    const archivo = path.join(dir, 'nuevo.yaml');
    fs.writeFileSync(archivo, VALIDO);
    const r = await guardarPerfil(memoria('a: 1\n').a, archivo, { modo: 'local', dirRespaldo: dir, ahora });
    assert.equal(r.respaldo, undefined);
    assert.deepEqual(fs.readdirSync(dir), ['nuevo.yaml']);
  });
});

describe('mensajeGuardado()', () => {
  test('nombra el almacén activo', () => {
    assert.equal(mensajeGuardado({}), '✅ Perfil guardado (local: archivos).');
    assert.equal(mensajeGuardado({ CHAMBITAS_ALMACENAMIENTO: 'nube' }), '✅ Perfil guardado (nube: Supabase).');
  });
});

