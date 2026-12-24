import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { cargarEnv } from '../src/env';

describe('cargarEnv()', () => {
  test('si el .env no se puede leer, avisa en vez de callar', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'env-test-'));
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
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('sin .env no hace nada ni avisa', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'env-test-'));
    const avisos: string[] = [];
    let llamado = false;
    cargarEnv({ dir, cargar: () => { llamado = true; }, avisar: (m) => avisos.push(m) });
    assert.equal(llamado, false);
    assert.equal(avisos.length, 0);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('con .env lo carga con la ruta correcta', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'env-test-'));
    fs.writeFileSync(path.join(dir, '.env'), 'X=1', 'utf8');
    const rutas: string[] = [];
    cargarEnv({ dir, cargar: (r) => rutas.push(r), avisar: () => {} });
    assert.deepEqual(rutas, [path.join(dir, '.env')]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
