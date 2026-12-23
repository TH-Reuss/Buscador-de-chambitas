import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  paramLinkedIn,
  paramComputrabajo,
  paramBeBee,
  paramTrabajoOrg,
  paramLaborum,
} from '../src/fuentes/filtrofecha';

describe('filtros de fecha por URL (tramo más chico que cubre N días)', () => {
  test('LinkedIn: f_TPR en segundos (1d, 7d, 30d)', () => {
    assert.equal(paramLinkedIn(1), 'r86400');
    assert.equal(paramLinkedIn(2), 'r604800');
    assert.equal(paramLinkedIn(7), 'r604800');
    assert.equal(paramLinkedIn(8), 'r2592000');
    assert.equal(paramLinkedIn(30), 'r2592000');
  });

  test('Computrabajo: pubdate = 1|3|7|15|30', () => {
    assert.equal(paramComputrabajo(1), '1');
    assert.equal(paramComputrabajo(2), '3');
    assert.equal(paramComputrabajo(10), '15');
    assert.equal(paramComputrabajo(30), '30');
  });

  test('beBee: postedWithin = 24h|3d|7d|14d|30d', () => {
    assert.equal(paramBeBee(1), '24h');
    assert.equal(paramBeBee(3), '3d');
    assert.equal(paramBeBee(8), '14d');
    assert.equal(paramBeBee(30), '30d');
  });

  test('Trabajo.org: fresh = 1|3|7', () => {
    assert.equal(paramTrabajoOrg(1), '1');
    assert.equal(paramTrabajoOrg(5), '7');
    assert.equal(paramTrabajoOrg(7), '7');
  });

  test('si N excede el mayor tramo o no hay N, no hay filtro', () => {
    assert.equal(paramLinkedIn(31), undefined);
    assert.equal(paramComputrabajo(45), undefined);
    assert.equal(paramBeBee(90), undefined);
    assert.equal(paramTrabajoOrg(8), undefined);
    assert.equal(paramLinkedIn(undefined), undefined);
    assert.equal(paramBeBee(undefined), undefined);
  });
});

describe('Laborum: slug dias_fecha_publicacion en la ruta', () => {
  test('tramo más chico >= N (3, 4, 5, 6, 7, 15 días; 30 = 1 mes)', () => {
    assert.equal(paramLaborum(1), 'publicacion-menor-a-3-dias'); // "1 día" devuelve 0 en Laborum
    assert.equal(paramLaborum(3), 'publicacion-menor-a-3-dias');
    assert.equal(paramLaborum(4), 'publicacion-menor-a-4-dias');
    assert.equal(paramLaborum(6), 'publicacion-menor-a-6-dias');
    assert.equal(paramLaborum(7), 'publicacion-menor-a-7-dias');
    assert.equal(paramLaborum(10), 'publicacion-menor-a-15-dias');
    assert.equal(paramLaborum(16), 'publicacion-menor-a-1-mes');
    assert.equal(paramLaborum(30), 'publicacion-menor-a-1-mes');
  });

  test('sin dias o más de 30: sin filtro', () => {
    assert.equal(paramLaborum(undefined), undefined);
    assert.equal(paramLaborum(31), undefined);
  });
});
