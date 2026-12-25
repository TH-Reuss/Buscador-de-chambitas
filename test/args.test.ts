import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { leerDias, perfilArg, resolverDias, nombrePerfil, valorOpcion, tieneBandera } from '../src/args';

describe('leerDias()', () => {
  test('sin --dias: sin filtro y sin error', () => {
    assert.deepEqual(leerDias([]), {});
    assert.deepEqual(leerDias(['--perfil', 'qa']), {});
  });

  test('acepta --dias N y --dias=N', () => {
    assert.deepEqual(leerDias(['--dias', '7']), { dias: 7 });
    assert.deepEqual(leerDias(['--dias=14']), { dias: 14 });
    assert.deepEqual(leerDias(['--perfil', 'qa', '--dias', '3']), { dias: 3 });
  });

  test('valores que no son enteros positivos dan un error explícito', () => {
    assert.equal(leerDias(['--dias', 'abc']).error, '--dias debe ser un entero positivo (recibí "abc")');
    assert.equal(leerDias(['--dias', '0']).error, '--dias debe ser un entero positivo (recibí "0")');
    assert.equal(leerDias(['--dias', '-3']).error, '--dias debe ser un entero positivo (recibí "-3")');
    assert.equal(leerDias(['--dias', '2.5']).error, '--dias debe ser un entero positivo (recibí "2.5")');
    assert.equal(leerDias(['--dias=abc']).error, '--dias debe ser un entero positivo (recibí "abc")');
    assert.equal(leerDias(['--dias=']).error, '--dias debe ser un entero positivo (recibí "")');
    assert.equal(leerDias(['--dias']).error, '--dias debe ser un entero positivo (no indicaste un valor)');
    assert.equal(leerDias(['--dias', '--perfil', 'qa']).error, '--dias debe ser un entero positivo (no indicaste un valor)');
  });

  test('un error nunca trae dias', () => {
    assert.equal(leerDias(['--dias', '0']).dias, undefined);
  });
});

describe('perfilArg()', () => {
  test('sigue funcionando junto a --dias', () => {
    assert.equal(perfilArg(['--dias', '7', '--perfil', 'QA']), 'qa');
  });
});

describe('resolverDias()', () => {
  test('solo --dias (CLI)', () => {
    assert.equal(resolverDias(7, undefined), 7);
  });
  test('solo dias_maximos del perfil', () => {
    assert.equal(resolverDias(undefined, 14), 14);
  });
  test('con ambos manda --dias de la CLI', () => {
    assert.equal(resolverDias(3, 14), 3);
  });
  test('sin ninguno no hay filtro (undefined)', () => {
    assert.equal(resolverDias(undefined, undefined), undefined);
  });
});

describe('nombrePerfil()', () => {
  test('sin nombre o vacío → undefined (perfil por defecto)', () => {
    assert.equal(nombrePerfil(undefined), undefined);
    assert.equal(nombrePerfil(''), undefined);
    assert.equal(nombrePerfil('   '), undefined);
  });

  test('sanea el nombre', () => {
    assert.equal(nombrePerfil(' QA '), 'qa');
    assert.equal(nombrePerfil('../Evil/x'), 'evilx');
  });

  test('un nombre no vacío que queda vacío al sanear se rechaza', () => {
    assert.throws(() => nombrePerfil('!!!'), /perfil/i);
    assert.throws(() => nombrePerfil('../'), /perfil/i);
  });
});

describe('valorOpcion() y tieneBandera()', () => {
  test('valorOpcion: "--x v" y "--x=v"; ausente → undefined', () => {
    assert.equal(valorOpcion(['--horas', '48'], '--horas'), '48');
    assert.equal(valorOpcion(['--horas=12'], '--horas'), '12');
    assert.equal(valorOpcion(['--todas'], '--horas'), undefined);
  });

  test('valorOpcion: sin valor o seguido de otra opción → undefined', () => {
    assert.equal(valorOpcion(['--horas'], '--horas'), undefined);
    assert.equal(valorOpcion(['--horas', '--todas'], '--horas'), undefined);
  });

  test('tieneBandera', () => {
    assert.equal(tieneBandera(['--todas'], '--todas'), true);
    assert.equal(tieneBandera(['--perfil', 'qa'], '--todas'), false);
  });
});
