import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { diasArg, perfilArg } from '../src/args';

describe('diasArg()', () => {
  test('sin --dias devuelve undefined', () => {
    assert.equal(diasArg([]), undefined);
    assert.equal(diasArg(['--perfil', 'qa']), undefined);
  });

  test('acepta --dias N y --dias=N', () => {
    assert.equal(diasArg(['--dias', '7']), 7);
    assert.equal(diasArg(['--dias=14']), 14);
    assert.equal(diasArg(['--perfil', 'qa', '--dias', '3']), 3);
  });

  test('rechaza valores que no son enteros positivos', () => {
    assert.equal(diasArg(['--dias', '0']), undefined);
    assert.equal(diasArg(['--dias', '-5']), undefined);
    assert.equal(diasArg(['--dias', 'abc']), undefined);
    assert.equal(diasArg(['--dias', '2.5']), undefined);
    assert.equal(diasArg(['--dias']), undefined);
    assert.equal(diasArg(['--dias=']), undefined);
  });
});

describe('perfilArg()', () => {
  test('sigue funcionando junto a --dias', () => {
    assert.equal(perfilArg(['--dias', '7', '--perfil', 'QA']), 'qa');
  });
});
