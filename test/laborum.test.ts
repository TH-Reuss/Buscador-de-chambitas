import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { esLineaFecha, esFechaAproximada, parsearTarjeta, urlListado } from '../src/fuentes/laborum';

describe('esLineaFecha() (Laborum)', () => {
  test('reconoce las variantes de "actualizado/publicado"', () => {
    for (const t of [
      'Actualizado hace 5 días',
      'Actualizado hace más de 15 días',
      'Actualizado hoy',
      'Actualizado ayer',
      'Publicada hace 3 días',
      'Publicado hoy',
      'Publicada ayer',
    ]) {
      assert.equal(esLineaFecha(t), true, t);
    }
  });

  test('no confunde títulos ni empresas con una fecha', () => {
    for (const t of ['Desarrollador Backend', 'Publicidad Digital SpA', 'Actualizaciones Chile', 'Nuevo']) {
      assert.equal(esLineaFecha(t), false, t);
    }
  });
});

describe('parsearTarjeta() (Laborum)', () => {
  const BASE = 'https://www.laborum.cl';
  const href = '/empleos/backend-dev-1234567.html';

  test('"Actualizado hoy" se captura como fecha y no como título ni empresa', () => {
    const o = parsearTarjeta(
      ['Actualizado hoy', 'Backend Developer', 'ACME SpA', 'Santiago, Región Metropolitana', 'Híbrido'],
      href,
      BASE
    )!;
    assert.equal(o.fechaTexto, 'Actualizado hoy');
    assert.equal(o.titulo, 'Backend Developer');
    assert.equal(o.empresa, 'ACME SpA');
    assert.equal(o.url, BASE + href);
    assert.equal(o.remoto, true);
  });

  test('"Publicada hace 2 días" y "Actualizado ayer" también se excluyen del título', () => {
    for (const fecha of ['Publicada hace 2 días', 'Actualizado ayer']) {
      const o = parsearTarjeta([fecha, 'Nuevo', 'Dev Node', 'Beta Ltda', 'Presencial'], href, BASE)!;
      assert.equal(o.fechaTexto, fecha);
      assert.equal(o.titulo, 'Dev Node');
      assert.equal(o.empresa, 'Beta Ltda');
    }
  });

  test('sin línea de fecha deja fechaTexto vacío; sin líneas útiles devuelve undefined', () => {
    assert.equal(parsearTarjeta(['Dev', 'Empresa'], href, BASE)!.fechaTexto, '');
    assert.equal(parsearTarjeta(['Actualizado hoy', '4.0'], href, BASE), undefined);
  });
});

describe('urlListado() (Laborum)', () => {
  test('sin dias: URL de siempre, con y sin página', () => {
    assert.equal(urlListado('Desarrollador', 1), 'https://www.laborum.cl/empleos-busqueda-desarrollador.html');
    assert.equal(urlListado('Desarrollador', 2), 'https://www.laborum.cl/empleos-busqueda-desarrollador.html?page=2');
  });

  test('con dias: el slug de fecha va antes de "busqueda"', () => {
    assert.equal(
      urlListado('Backend Dev', 1, 7),
      'https://www.laborum.cl/empleos-publicacion-menor-a-7-dias-busqueda-backend-dev.html'
    );
    assert.equal(
      urlListado('Backend Dev', 3, 7),
      'https://www.laborum.cl/empleos-publicacion-menor-a-7-dias-busqueda-backend-dev.html?page=3'
    );
  });

  test('con dias > 30: sin filtro', () => {
    assert.equal(urlListado('qa', 1, 90), 'https://www.laborum.cl/empleos-busqueda-qa.html');
  });
});

describe('esFechaAproximada() (Laborum)', () => {
  test('"Actualizado ..." es aproximada (es la última edición, no la publicación)', () => {
    for (const t of ['Actualizado hace 5 días', 'Actualizado hoy', 'Actualizado ayer']) {
      assert.equal(esFechaAproximada(t), true, t);
    }
  });

  test('"Publicado/Publicada ..." es la fecha real: no es aproximada', () => {
    for (const t of ['Publicada hace 3 días', 'Publicado hoy', 'Publicada ayer']) {
      assert.equal(esFechaAproximada(t), false, t);
    }
  });
});
