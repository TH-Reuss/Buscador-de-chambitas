import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fechaDeTarjeta } from '../src/fuentes/linkedin';
import { urlListado, descripcionTarjeta } from '../src/fuentes/computrabajo';

describe('LinkedIn — fechaDeTarjeta()', () => {
  test('toma la fecha del atributo datetime aunque el texto del <time> esté vacío', () => {
    const html = `<li><div class="base-card"><time class="job-search-card__listdate" datetime="2026-12-21">
      </time></div></li>`;
    assert.equal(fechaDeTarjeta(html), '2026-12-21');
  });

  test('sin <time> o con datetime inválido da undefined', () => {
    assert.equal(fechaDeTarjeta('<li><span>sin fecha</span></li>'), undefined);
    assert.equal(fechaDeTarjeta('<time datetime="ayer">Ayer</time>'), undefined);
  });
});

describe('Computrabajo — urlListado()', () => {
  test('primera página sin filtro: sin parámetros', () => {
    assert.equal(urlListado('backend dev', 1), 'https://www.computrabajo.cl/trabajo-de-backend-dev');
  });

  test('paginación: ?p=N', () => {
    assert.match(urlListado('qa', 3), /\/trabajo-de-qa\?p=3$/);
  });

  test('filtro de días usa el tramo más chico que cubre: pubdate=M', () => {
    assert.match(urlListado('qa', 1, 5), /\?pubdate=7$/);
    assert.match(urlListado('qa', 2, 5), /\?p=2&pubdate=7$/);
  });

  test('más allá del mayor tramo no agrega pubdate', () => {
    assert.doesNotMatch(urlListado('qa', 1, 90), /pubdate/);
  });
});

describe('descripcionTarjeta() (Computrabajo)', () => {
  test('si la "descripción" es el texto de fecha (la tarjeta no trae resumen) usa el título', () => {
    for (const fecha of ['Hace 5 minutos', 'Hace 7 horas', 'Ayer', 'Hace 3 días', 'Hoy']) {
      assert.equal(descripcionTarjeta(fecha, fecha, 'Desarrollador PHP'), 'Desarrollador PHP', fecha);
    }
  });

  test('descripción vacía usa el título', () => {
    assert.equal(descripcionTarjeta('', '', 'Desarrollador PHP'), 'Desarrollador PHP');
  });

  test('un resumen real se conserva', () => {
    const resumen = 'Buscamos desarrollador con experiencia en Laravel y MySQL para equipo remoto.';
    assert.equal(descripcionTarjeta(resumen, 'Hace 2 días', 'Dev'), resumen);
  });
});
