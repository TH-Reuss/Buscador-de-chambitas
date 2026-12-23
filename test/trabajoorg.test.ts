// Zona fija para que la conversión a día local sea determinista (cada archivo corre en su proceso).
process.env.TZ = 'America/Santiago';

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fechaDesdeDetalle, detalleBloqueado, elegirResultados, planearDetalles } from '../src/fuentes/trabajoorg';
import { generarId } from '../src/store';

const ld = (json: string) => `<html><head><script type="application/ld+json">${json}</script></head><body></body></html>`;

describe('fechaDesdeDetalle() (Trabajo.org)', () => {
  test('medianoche UTC es una fecha sin hora: no retrocede un día; otras horas sí se pasan a local', () => {
    assert.equal(fechaDesdeDetalle(ld('{"@type":"JobPosting","datePosted":"2026-12-21T00:00:00Z"}')), '2026-12-21');
    assert.equal(fechaDesdeDetalle(ld('{"@type":"JobPosting","datePosted":"2026-12-21T02:00:00Z"}')), '2026-12-20');
  });

  test('lee datePosted de un JobPosting simple', () => {
    const html = ld('{"@context":"https://schema.org","@type":"JobPosting","datePosted":"2026-12-21T00:00:00+00:00","validThrough":"2027-01-20T00:00:00+00:00"}');
    assert.equal(fechaDesdeDetalle(html), '2026-12-21');
  });

  test('JSON-LD como arreglo', () => {
    const html = ld('[{"@type":"BreadcrumbList"},{"@type":"JobPosting","datePosted":"2026-12-19"}]');
    assert.equal(fechaDesdeDetalle(html), '2026-12-19');
  });

  test('JSON-LD dentro de @graph', () => {
    const html = ld('{"@context":"https://schema.org","@graph":[{"@type":"WebSite"},{"@type":"JobPosting","datePosted":"2026-12-18T10:00:00-03:00"}]}');
    assert.equal(fechaDesdeDetalle(html), '2026-12-18');
  });

  test('@type como arreglo', () => {
    assert.equal(fechaDesdeDetalle(ld('{"@type":["Thing","JobPosting"],"datePosted":"2026-12-17"}')), '2026-12-17');
  });

  test('varios bloques ld+json: usa el que es JobPosting', () => {
    const html =
      '<script type="application/ld+json">{"@type":"Organization","name":"X"}</script>' +
      "<script type='application/ld+json'>{\"@type\":\"JobPosting\",\"datePosted\":\"2026-12-16\"}</script>";
    assert.equal(fechaDesdeDetalle(html), '2026-12-16');
  });

  test('un bloque roto no impide leer el siguiente', () => {
    const html =
      '<script type="application/ld+json">{no es json</script>' +
      '<script type="application/ld+json">{"@type":"JobPosting","datePosted":"2026-12-15"}</script>';
    assert.equal(fechaDesdeDetalle(html), '2026-12-15');
  });

  test('JSON de JobPosting mal formado: rescata datePosted con regex', () => {
    const html = ld('{"@type":"JobPosting","title":"Dev "senior"","datePosted":"2026-12-14T00:00:00+00:00"}');
    assert.equal(fechaDesdeDetalle(html), '2026-12-14');
  });

  test('sin JobPosting, sin fecha o fecha inválida → undefined', () => {
    assert.equal(fechaDesdeDetalle('<html></html>'), undefined);
    assert.equal(fechaDesdeDetalle(ld('{"@type":"Organization"}')), undefined);
    assert.equal(fechaDesdeDetalle(ld('{"@type":"JobPosting"}')), undefined);
    assert.equal(fechaDesdeDetalle(ld('{"@type":"JobPosting","datePosted":"ayer"}')), undefined);
    assert.equal(fechaDesdeDetalle(ld('{"@type":"JobPosting","datePosted":"2026-02-31"}')), undefined);
    assert.equal(fechaDesdeDetalle(ld('{"@type":"JobPosting","datePosted":20261214}')), undefined);
    assert.equal(fechaDesdeDetalle(''), undefined);
  });
});

describe('detalleBloqueado() (Trabajo.org)', () => {
  test('429 y otros status no-200 bloquean', () => {
    assert.equal(detalleBloqueado(429, ''), true);
    assert.equal(detalleBloqueado(403, '<html></html>'), true);
    assert.equal(detalleBloqueado(500, ''), true);
  });

  test('200 con página anti-bot (sin JobPosting) bloquea', () => {
    assert.equal(detalleBloqueado(200, '<title>Just a moment...</title>'), true);
    assert.equal(detalleBloqueado(200, '<div class="g-recaptcha"></div> captcha'), true);
  });

  test('200 normal no bloquea, tenga o no fecha', () => {
    assert.equal(detalleBloqueado(200, ld('{"@type":"JobPosting","datePosted":"2026-12-21"}')), false);
    assert.equal(detalleBloqueado(200, '<html><body>Oferta sin datos</body></html>'), false);
  });

  test('un JobPosting real no se considera bloqueo aunque mencione "captcha"', () => {
    const html = ld('{"@type":"JobPosting","description":"Manejo de captcha","datePosted":"2026-12-21"}');
    assert.equal(detalleBloqueado(200, html), false);
  });
});

describe('elegirResultados() (fallback del filtro fresh)', () => {
  const a = { url: 'a' } as any;
  const b = { url: 'b' } as any;

  test('con tarjetas filtradas usa las filtradas', () => {
    assert.deepEqual(elegirResultados([a], [a, b]), { ofertas: [a], fallback: false });
  });

  test('filtrado vacío (429 o página sin tarjetas) vuelve a las sin filtrar', () => {
    assert.deepEqual(elegirResultados([], [a, b]), { ofertas: [a, b], fallback: true });
  });

  test('ambos vacíos: sin fallback útil', () => {
    assert.deepEqual(elegirResultados([], []), { ofertas: [], fallback: false });
  });
});

describe('planearDetalles() (qué ofertas pedir al detalle)', () => {
  const mk = (n: number) => ({ url: `https://cl.trabajo.org/oferta-x-${n}` }) as any;

  test('omite las ya guardadas (mismo id fuente+url)', () => {
    const conocidas = new Set([generarId('trabajoorg', mk(1).url)]);
    assert.deepEqual(planearDetalles([mk(1), mk(2)], conocidas, 10), [mk(2)]);
  });

  test('respeta el tope y el orden', () => {
    const r = planearDetalles([mk(1), mk(2), mk(3)], new Set(), 2);
    assert.deepEqual(r, [mk(1), mk(2)]);
  });

  test('omite las que ya traen fecha', () => {
    const con = { url: 'u', publicada_en: '2026-12-20' } as any;
    assert.deepEqual(planearDetalles([con, mk(1)], new Set(), 5), [mk(1)]);
  });
});
