// Zona fija para que la conversión a día local sea determinista (cada archivo corre en su proceso).
process.env.TZ = 'America/Santiago';

import { test, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  fechaDesdeDetalle,
  detalleBloqueado,
  elegirResultados,
  paginaSinResultados,
  planearDetalles,
  completarFechas,
  MAX_DETALLES,
} from '../src/fuentes/trabajoorg';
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

describe('paginaSinResultados() (Trabajo.org)', () => {
  test('reconoce la página real de "sin resultados" (verificado en vivo con fresh=1)', () => {
    const texto = 'Últimas 24h | × Limpiar filtros | Ahora no hay ofertas de Mainframe. Recíbelas por email en cuanto aparezcan';
    assert.equal(paginaSinResultados(texto), true);
  });

  test('una página anti-bot o de error no cuenta como "sin resultados"', () => {
    assert.equal(paginaSinResultados('Just a moment... Checking your browser'), false);
    assert.equal(paginaSinResultados(''), false);
  });
});

describe('elegirResultados() (fallback del filtro fresh)', () => {
  const a = { url: 'a' } as any;
  const b = { url: 'b' } as any;
  const okVacia = { aplicado: true, status: 200, textoPagina: 'Ahora no hay ofertas de Mainframe. Recíbelas por email' };

  test('con tarjetas filtradas usa las filtradas', () => {
    assert.deepEqual(elegirResultados([a], [a, b], { aplicado: true, status: 200, textoPagina: '' }), { ofertas: [a], fallback: false });
  });

  test('filtro aplicado y página real de "sin resultados": respeta la ventana (devuelve [])', () => {
    assert.deepEqual(elegirResultados([], [a, b], okVacia), { ofertas: [], fallback: false });
  });

  test('el click/navegación falló: vuelve a las sin filtrar', () => {
    const r = elegirResultados([], [a, b], { aplicado: false });
    assert.deepEqual([r.ofertas, r.fallback], [[a, b], true]);
    assert.match(r.motivo!, /no pude aplicarlo/);
  });

  test('HTTP >= 400: vuelve a las sin filtrar', () => {
    const r = elegirResultados([], [a, b], { aplicado: true, status: 429, textoPagina: okVacia.textoPagina });
    assert.deepEqual([r.ofertas, r.fallback], [[a, b], true]);
    assert.match(r.motivo!, /HTTP 429/);
  });

  test('página anti-bot / sin señal de "sin resultados": vuelve a las sin filtrar', () => {
    const r = elegirResultados([], [a, b], { aplicado: true, status: 200, textoPagina: 'Just a moment...' });
    assert.deepEqual([r.ofertas, r.fallback], [[a, b], true]);
  });

  test('ambos vacíos: sin fallback útil', () => {
    assert.deepEqual(elegirResultados([], [], { aplicado: false }).ofertas, []);
    assert.equal(elegirResultados([], [], { aplicado: false }).fallback, false);
  });
});

describe('planearDetalles() (qué ofertas pedir al detalle)', () => {
  const mk = (n: number) => ({ url: `https://cl.trabajo.org/oferta-x-${n}` }) as any;

  test('omite las ya guardadas (mismo id fuente+url)', () => {
    const conocidas = new Set([generarId('trabajoorg', mk(1).url)]);
    assert.deepEqual(planearDetalles([mk(1), mk(2)], conocidas, 10), [mk(2)]);
  });

  test('pide el detalle de una oferta guardada que sigue sin fecha (backfill): el set trae solo las que ya tienen fecha', () => {
    const conFecha = new Set([generarId('trabajoorg', mk(1).url)]); // mk(2) está guardada pero sin fecha: no está en el set
    assert.deepEqual(planearDetalles([mk(1), mk(2)], conFecha, 10), [mk(2)]);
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

describe('completarFechas() (orquestación del detalle)', () => {
  const JSONLD = (f: string) => `<script type="application/ld+json">{"@type":"JobPosting","datePosted":"${f}"}</script>`;
  const mk = (n: number) => ({ fuente: 'trabajoorg', url: `https://cl.trabajo.org/oferta-${n}`, titulo: `T${n}` }) as any;

  function armar(respuestas: Array<{ status: number; html: string } | null | Error>) {
    const pedidas: string[] = [];
    const pausas: number[] = [];
    let i = 0;
    return {
      pedidas,
      pausas,
      deps: {
        pedirDetalle: async (url: string) => {
          pedidas.push(url);
          const r = respuestas[i++];
          if (r instanceof Error) throw r;
          return r ?? null;
        },
        esperar: async (ms: number) => {
          pausas.push(ms);
        },
      },
    };
  }

  test('escribe la fecha en cada oferta y pausa entre pedidos (no antes del primero)', async () => {
    const ofertas = [mk(1), mk(2), mk(3)];
    const { deps, pausas } = armar([
      { status: 200, html: JSONLD('2026-12-20') },
      { status: 200, html: JSONLD('2026-12-19') },
      { status: 200, html: JSONLD('2026-12-18') },
    ]);
    await completarFechas(ofertas, new Set(), deps);
    assert.deepEqual(ofertas.map((o) => o.publicada_en), ['2026-12-20', '2026-12-19', '2026-12-18']);
    assert.equal(pausas.length, 2);
  });

  test('no pide las que ya están guardadas con fecha ni las que ya traen fecha', async () => {
    const ofertas = [mk(1), mk(2), { ...mk(3), publicada_en: '2026-12-01' }];
    const { deps, pedidas } = armar([{ status: 200, html: JSONLD('2026-12-20') }]);
    await completarFechas(ofertas, new Set([generarId('trabajoorg', mk(1).url)]), deps);
    assert.deepEqual(pedidas, [mk(2).url]);
    assert.equal(ofertas[0].publicada_en, undefined);
    assert.equal(ofertas[2].publicada_en, '2026-12-01');
  });

  const casosCorte: Array<[string, any]> = [
    ['HTTP 429', { status: 429, html: '' }],
    ['HTTP 500', { status: 500, html: '' }],
    ['página anti-bot con 200', { status: 200, html: '<html>Just a moment...</html>' }],
    ['timeout / fallo (null)', null],
    ['excepción', new Error('boom')],
  ];
  for (const [nombre, falla] of casosCorte) {
    test(`corta al primer bloqueo (${nombre}); lo anterior queda y las oferta sin fecha se mantienen`, async () => {
      const ofertas = [mk(1), mk(2), mk(3), mk(4)];
      const { deps, pedidas } = armar([{ status: 200, html: JSONLD('2026-12-20') }, falla, { status: 200, html: JSONLD('2026-12-18') }]);
      const warn = mock.method(console, 'warn', () => {});
      try {
        await completarFechas(ofertas, new Set(), deps);
      } finally {
        warn.mock.restore();
      }
      assert.equal(pedidas.length, 2, 'no sigue pidiendo después del bloqueo');
      assert.equal(ofertas[0].publicada_en, '2026-12-20');
      assert.deepEqual(ofertas.slice(1).map((o) => o.publicada_en), [undefined, undefined, undefined]);
      assert.equal(ofertas.length, 4);
      assert.ok(warn.mock.callCount() >= 1, 'avisa del corte');
    });
  }

  test('detalle sin JSON-LD: la oferta queda sin fecha y sigue con las demás', async () => {
    const ofertas = [mk(1), mk(2)];
    const { deps, pedidas } = armar([
      { status: 200, html: '<html><body>sin ld+json</body></html>' },
      { status: 200, html: JSONLD('2026-12-17') },
    ]);
    await completarFechas(ofertas, new Set(), deps);
    assert.equal(pedidas.length, 2);
    assert.deepEqual(ofertas.map((o) => o.publicada_en), [undefined, '2026-12-17']);
  });

  test('tope MAX_DETALLES: avisa y las que sobran quedan sin fecha (pero se mantienen)', async () => {
    const total = MAX_DETALLES + 3;
    const ofertas = Array.from({ length: total }, (_, i) => mk(i + 1));
    const { deps, pedidas } = armar(Array.from({ length: total }, () => ({ status: 200, html: JSONLD('2026-12-20') })));
    const warn = mock.method(console, 'warn', () => {});
    const log = mock.method(console, 'log', () => {});
    try {
      await completarFechas(ofertas, new Set(), deps);
    } finally {
      warn.mock.restore();
      log.mock.restore();
    }
    assert.equal(pedidas.length, MAX_DETALLES);
    assert.equal(ofertas.filter((o) => o.publicada_en).length, MAX_DETALLES);
    assert.equal(ofertas.length, total);
    assert.equal(ofertas[total - 1].publicada_en, undefined);
    assert.ok(warn.mock.calls.some((c) => /tope de 30/.test(String(c.arguments[0])) && /3 ofertas/.test(String(c.arguments[0]))));
  });

  test('sin pendientes no pide nada', async () => {
    const { deps, pedidas } = armar([]);
    await completarFechas([{ ...mk(1), publicada_en: '2026-12-01' }], new Set(), deps);
    assert.equal(pedidas.length, 0);
  });
});
