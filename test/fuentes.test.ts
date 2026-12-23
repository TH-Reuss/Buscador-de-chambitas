import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fechaDeTarjeta } from '../src/fuentes/linkedin';
import { urlListado, descripcionTarjeta } from '../src/fuentes/computrabajo';
import { ubicacionDesde, textoDesde, esRemoto } from '../src/fuentes/getonboard';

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

describe('GetOnBoard — ubicación', () => {
  // Muestras reales de la API (search/jobs con expand=["company","location_cities"]).
  const remotoSinCiudad = { countries: ['Remote'], location_cities: { data: [] }, remote: true, remote_modality: 'remote_local' };
  const hibridoSantiago = {
    countries: ['Chile'],
    location_cities: { data: [{ id: '1', type: 'tenant_city', attributes: { name: 'Santiago', country: 'Chile' } }] },
    remote: false,
    remote_modality: 'hybrid',
  };
  const variasCiudades = {
    countries: ['Chile', 'Uruguay'],
    location_cities: {
      data: [
        { id: '272', type: 'tenant_city', attributes: { name: 'Montevideo', country: 'Uruguay' } },
        { id: '1', type: 'tenant_city', attributes: { name: 'Santiago', country: 'Chile' } },
      ],
    },
    remote: false,
    remote_modality: 'hybrid',
  };
  // Sin expand de location_cities la API solo manda ids.
  const soloIds = { countries: ['Chile'], location_cities: { data: [{ id: 1, type: 'location_city' }] }, remote: false, remote_modality: 'no_remote' };

  test('remoto sin ciudades: "Remoto", nunca "[object Object]"', () => {
    assert.equal(ubicacionDesde(remotoSinCiudad), 'Remoto');
  });

  test('usa el nombre de la ciudad cuando viene expandida', () => {
    assert.equal(ubicacionDesde(hibridoSantiago), 'Santiago');
    assert.equal(ubicacionDesde(variasCiudades), 'Montevideo, Santiago');
  });

  test('sin nombres de ciudad cae a los países', () => {
    assert.equal(ubicacionDesde(soloIds), 'Chile');
  });

  test('remoto con ciudad o país: los junta con "Remoto"', () => {
    assert.equal(ubicacionDesde({ ...hibridoSantiago, remote: true }), 'Santiago · Remoto');
    assert.equal(ubicacionDesde({ countries: ['Chile'], location_cities: { data: [] }, remote: true }), 'Chile · Remoto');
  });

  test('sin datos útiles usa "Chile" como antes', () => {
    assert.equal(ubicacionDesde({}), 'Chile');
    assert.equal(ubicacionDesde({ location_cities: null, countries: null, remote: false }), 'Chile');
  });

  test('"no_remote" no cuenta como remoto', () => {
    assert.equal(esRemoto(soloIds), false);
    assert.equal(esRemoto({ remote: false, remote_modality: 'hybrid' }), false);
    assert.equal(esRemoto({ remote: false, remote_modality: 'fully_remote' }), true);
    assert.equal(esRemoto(remotoSinCiudad), true);
  });

  test('textoDesde nunca devuelve "[object Object]"', () => {
    assert.equal(textoDesde({ data: [] }), '');
    assert.equal(textoDesde({ data: 'Acme' }), 'Acme');
    assert.equal(textoDesde({ data: [{ id: 1, type: 'x' }] }), '');
    assert.equal(textoDesde({ data: { attributes: { name: 'Acme' } } }), 'Acme');
    assert.equal(textoDesde([{ attributes: { name: 'A' } }, { attributes: { name: 'B' } }]), 'A, B');
    assert.equal(textoDesde({ algo: 1 }), '');
    assert.equal(textoDesde(42), '42');
  });
});
