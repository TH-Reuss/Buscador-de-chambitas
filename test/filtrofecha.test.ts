import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  paramLinkedIn,
  paramComputrabajo,
  paramBeBee,
  paramTrabajoOrg,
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
