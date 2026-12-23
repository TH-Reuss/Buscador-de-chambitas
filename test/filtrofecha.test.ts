import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  paramLinkedIn,
  paramComputrabajo,
  paramBeBee,
  paramTrabajoOrg,
  paramLaborum,
  inferirFechaPorTramo,
  tramoLinkedIn,
  tramoComputrabajo,
  tramoBeBee,
  tramoTrabajoOrg,
} from '../src/fuentes/filtrofecha';
import { OfertaCruda } from '../src/tipos';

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

describe('inferirFechaPorTramo (portal filtró por el último día)', () => {
  const ahora = new Date(2026, 11, 23, 15, 0, 0); // 2026-12-23 local
  const cruda = (extra: Partial<OfertaCruda> = {}): OfertaCruda => ({
    fuente: 'x', titulo: 't', empresa: 'e', ubicacion: 'u', remoto: false,
    url: 'https://x/1', salario: '', descripcion: '', tags: [], ...extra,
  });

  test('tramo de 1 día con filtro aplicado: las sin fecha quedan con hoy, aproximada', () => {
    const [o] = [cruda()];
    const n = inferirFechaPorTramo([o], 1, true, ahora);
    assert.equal(n, 1);
    assert.equal(o.publicada_en, '2026-12-23');
    assert.equal(o.fecha_aproximada, true);
  });

  test('nunca pisa una fecha extraída (exacta ni aproximada)', () => {
    const exacta = cruda({ publicada_en: '2026-12-22' });
    const aprox = cruda({ publicada_en: '2026-12-21', fecha_aproximada: true });
    assert.equal(inferirFechaPorTramo([exacta, aprox], 1, true, ahora), 0);
    assert.equal(exacta.publicada_en, '2026-12-22');
    assert.ok(!exacta.fecha_aproximada);
    assert.equal(aprox.publicada_en, '2026-12-21');
  });

  test('sin filtro aplicado, con tramo mayor a 1 día o sin tramo: no infiere', () => {
    for (const [tramo, aplicado] of [[1, false], [3, true], [7, true], [undefined, true]] as const) {
      const o = cruda();
      assert.equal(inferirFechaPorTramo([o], tramo, aplicado, ahora), 0);
      assert.equal(o.publicada_en, undefined);
      assert.equal(o.fecha_aproximada, undefined);
    }
  });

  test('tramoLinkedIn/Computrabajo/BeBee/TrabajoOrg: --dias 1 da tramo 1; otros no', () => {
    for (const f of [tramoLinkedIn, tramoComputrabajo, tramoBeBee, tramoTrabajoOrg]) {
      assert.equal(f(1), 1);
      assert.equal(f(2) === 1, false);
      assert.equal(f(undefined), undefined);
    }
  });
});
