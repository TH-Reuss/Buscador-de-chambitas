import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { escribirCsv } from '../src/exportar';
import { Oferta } from '../src/tipos';

function oferta(id: string): Oferta {
  return {
    fuente: 'test', titulo: `T${id}`, empresa: 'Acme', ubicacion: 'Santiago', remoto: false,
    url: `https://x.cl/${id}`, salario: '', descripcion: '', tags: [], id, puntaje: 3,
    coincidencias: [], estado: 'nueva', encontrada_en: '2026-01-01T00:00:00.000Z',
    actualizada_en: '2026-01-01T00:00:00.000Z',
  };
}

describe('escribirCsv()', () => {
  test('crea data/ si no existe (checkout nuevo) y escribe el CSV', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exportar-test-'));
    try {
      const r = escribirCsv([oferta('1'), oferta('2')], undefined, dir);
      assert.equal(r.ruta, path.join(dir, 'data', 'ofertas.csv'));
      assert.equal(r.cuantas, 2);
      assert.match(fs.readFileSync(r.ruta, 'utf8'), /T1/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('con perfil usa ofertas.<perfil>.csv', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exportar-test-'));
    try {
      assert.equal(escribirCsv([oferta('1')], 'qa', dir).ruta, path.join(dir, 'data', 'ofertas.qa.csv'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
