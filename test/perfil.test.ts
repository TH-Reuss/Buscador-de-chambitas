import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { normalizarDiasMaximos } from '../src/perfil';

describe('normalizarDiasMaximos()', () => {
  test('acepta enteros positivos', () => {
    assert.equal(normalizarDiasMaximos(14), 14);
    assert.equal(normalizarDiasMaximos('7'), 7);
  });

  test('ausente o inválido da undefined (sin filtro)', () => {
    assert.equal(normalizarDiasMaximos(undefined), undefined);
    assert.equal(normalizarDiasMaximos(null), undefined);
    assert.equal(normalizarDiasMaximos(0), undefined);
    assert.equal(normalizarDiasMaximos(-3), undefined);
    assert.equal(normalizarDiasMaximos(2.5), undefined);
    assert.equal(normalizarDiasMaximos('abc'), undefined);
  });

  test('los booleanos no se convierten en número (true no es 1)', () => {
    assert.equal(normalizarDiasMaximos(true), undefined);
    assert.equal(normalizarDiasMaximos(false), undefined);
  });
});
