import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';

const RAIZ = path.resolve(__dirname, '..');

// Corre buscar de verdad en una carpeta temporal (sin red: el perfil no activa ninguna fuente).
function correrBuscar(dir: string) {
  return spawnSync(process.execPath, ['--require', require.resolve('ts-node/register'), path.join(RAIZ, 'src', 'buscar.ts')], {
    cwd: dir,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, TS_NODE_PROJECT: path.join(RAIZ, 'tsconfig.json') },
    timeout: 60_000,
  });
}

describe('buscar — falla rápido si la lista guardada está dañada', () => {
  test('con data/ofertas.json roto, sale con error ANTES de empezar a buscar', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buscar-test-'));
    try {
      fs.writeFileSync(path.join(dir, 'profile.yaml'), 'nombre: T\nbusquedas:\n  - php\nskills:\n  - PHP\nfuentes: {}\n');
      fs.mkdirSync(path.join(dir, 'data'));
      fs.writeFileSync(path.join(dir, 'data', 'ofertas.json'), '{roto');
      const r = correrBuscar(dir);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /Error/);
      assert.ok(!r.stdout.includes('Buscando'), 'no debe haber empezado a buscar');
      assert.equal(fs.readFileSync(path.join(dir, 'data', 'ofertas.json'), 'utf8'), '{roto');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('con la lista sana y sin fuentes, termina bien y muestra el modo', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buscar-test-'));
    try {
      fs.writeFileSync(path.join(dir, 'profile.yaml'), 'nombre: T\nbusquedas:\n  - php\nskills:\n  - PHP\nfuentes: {}\n');
      const r = correrBuscar(dir);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /Almacenamiento: local \(archivos\)/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
