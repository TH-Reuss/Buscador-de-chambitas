process.env.TZ = 'America/Santiago';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { filtrarOfertas } from '../supabase/functions/_shared/filtros';

const AHORA = Date.parse('2026-12-24T12:00:00.000Z'); // 09:00 en Santiago, día 24
const hace = (horas: number) => new Date(AHORA - horas * 3600e3).toISOString();

type O = Record<string, unknown>;
function oferta(id: string, cambios: O = {}): O {
  return {
    fuente: 'test', titulo: `T${id}`, empresa: 'Acme', ubicacion: 'Santiago', remoto: false,
    url: `https://x.cl/${id}`, salario: '', descripcion: 'desc', tags: [], id, puntaje: 3,
    coincidencias: ['php'], estado: 'nueva', encontrada_en: hace(1), actualizada_en: hace(1), ...cambios,
  };
}
const ids = (r: { ofertas: { url: string }[] }) => r.ofertas.map((o) => o.url.split('/').pop());

describe('filtrarOfertas()', () => {
  test('por defecto solo estado "nueva" y todas las fechas', () => {
    const r = filtrarOfertas([oferta('1'), oferta('2', { estado: 'postulada' }), oferta('3', { encontrada_en: hace(500) })], { ahora: AHORA });
    assert.deepEqual(ids(r), ['1', '3']);
    assert.equal(r.total, 2);
  });

  test('estados explícitos y "todos"', () => {
    const lista = [oferta('1'), oferta('2', { estado: 'postulada' }), oferta('3', { estado: 'descartada' })];
    assert.deepEqual(ids(filtrarOfertas(lista, { estados: ['postulada', 'descartada'] })).sort(), ['2', '3']);
    assert.equal(filtrarOfertas(lista, { estados: ['todos'] }).total, 3);
  });

  test('texto: todas las palabras, sin mayúsculas ni tildes, en título+empresa+descripción+ubicación', () => {
    const lista = [
      oferta('1', { titulo: 'Desarrollador PHP', descripcion: 'Trabajo REMOTO en Laravel' }),
      oferta('2', { titulo: 'Desarrollador PHP' }),
      oferta('3', { empresa: 'Compañía', ubicacion: 'Concepción', descripcion: 'laravel' }),
    ];
    assert.deepEqual(ids(filtrarOfertas(lista, { texto: 'php laravel' })), ['1']);
    assert.deepEqual(ids(filtrarOfertas(lista, { texto: 'compania concepcion' })), ['3']);
  });

  test('fuentes, remoto y min_puntaje', () => {
    const lista = [
      oferta('1', { fuente: 'getonboard', remoto: true, puntaje: 5 }),
      oferta('2', { fuente: 'linkedin', remoto: true, puntaje: 1 }),
      oferta('3', { fuente: 'GetOnBoard', puntaje: 4 }),
    ];
    assert.deepEqual(ids(filtrarOfertas(lista, { fuentes: ['getonboard'] })), ['1', '3']);
    assert.deepEqual(ids(filtrarOfertas(lista, { remoto: true })), ['1', '2']);
    assert.deepEqual(ids(filtrarOfertas(lista, { min_puntaje: 4 })), ['1', '3']);
  });

  test('publicadas_dias: 1 = hoy (día local), sin fecha no entra y se cuenta en el resumen', () => {
    const lista = [
      oferta('1', { publicada_en: '2026-12-24' }),
      oferta('2', { publicada_en: '2026-12-23' }),
      oferta('3'),
      oferta('4', { publicada_en: '2026-12-22' }),
    ];
    const hoy = filtrarOfertas(lista, { publicadas_dias: 1, ahora: AHORA });
    assert.deepEqual(ids(hoy), ['1']);
    assert.match(hoy.resumen, /1 sin fecha de publicación/);
    assert.deepEqual(ids(filtrarOfertas(lista, { publicadas_dias: 3, ahora: AHORA })).sort(), ['1', '2', '4']);
  });

  test('horas filtra por encontrada_en', () => {
    const lista = [oferta('1', { encontrada_en: hace(2) }), oferta('2', { encontrada_en: hace(30) })];
    assert.deepEqual(ids(filtrarOfertas(lista, { horas: 24, ahora: AHORA })), ['1']);
  });

  test('orden por puntaje desc y luego publicada_en desc; total antes del límite', () => {
    const lista = [
      oferta('1', { puntaje: 3, publicada_en: '2026-12-20' }),
      oferta('2', { puntaje: 5 }),
      oferta('3', { puntaje: 3, publicada_en: '2026-12-23' }),
    ];
    const r = filtrarOfertas(lista, { limite: 2 });
    assert.deepEqual(ids(r), ['2', '3']);
    assert.equal(r.total, 3);
  });

  test('límite por defecto 20 y máximo 100', () => {
    const lista = Array.from({ length: 150 }, (_, i) => oferta(String(i)));
    assert.equal(filtrarOfertas(lista, {}).ofertas.length, 20);
    assert.equal(filtrarOfertas(lista, { limite: 100 }).ofertas.length, 100);
    assert.throws(() => filtrarOfertas(lista, { limite: 101 }), /limite/);
  });

  test('oferta compacta: campos acotados y descripción de 300 caracteres', () => {
    const r = filtrarOfertas([oferta('1', { descripcion: 'x'.repeat(500), publicada_en: '2026-12-23', fecha_aproximada: true, salario: 'secreto' })], {});
    const o = r.ofertas[0] as unknown as Record<string, unknown>;
    assert.equal((o.descripcion as string).length, 300);
    assert.equal(o.fecha_aproximada, true);
    assert.deepEqual(Object.keys(o).sort(), ['descripcion', 'empresa', 'estado', 'fecha_aproximada', 'fuente', 'id', 'publicada_en', 'puntaje', 'remoto', 'titulo', 'ubicacion', 'url'].sort());
  });

  test('oferta compacta incluye el id', () => {
    assert.equal(filtrarOfertas([oferta('42')], {}).ofertas[0].id, '42');
  });

  test('resumen describe filtros y conteos', () => {
    const r = filtrarOfertas([oferta('1', { remoto: true, titulo: 'Dev PHP' })], { texto: 'php', remoto: true, min_puntaje: 2 });
    assert.match(r.resumen, /1 de 1/);
    assert.match(r.resumen, /texto "php"/);
    assert.match(r.resumen, /remoto/);
    assert.match(r.resumen, /puntaje >= 2/);
  });

  test('entradas inválidas lanzan Error en español', () => {
    assert.throws(() => filtrarOfertas([], { estados: ['rara'] }), /estado/);
    assert.throws(() => filtrarOfertas([], { publicadas_dias: 0 }), /publicadas_dias/);
    assert.throws(() => filtrarOfertas([], { horas: -1 }), /horas/);
    assert.throws(() => filtrarOfertas([], { min_puntaje: NaN }), /min_puntaje/);
    assert.throws(() => filtrarOfertas([], { texto: '   ' }), /texto/);
  });
});

describe('filtrarOfertas() — zona horaria', () => {
  // 2026-12-25 02:00 UTC = 2026-12-24 23:00 en Santiago (UTC-3). La Edge Function corre en UTC.
  const tarde = Date.parse('2026-12-25T02:00:00.000Z');
  const o = { id: 'x', estado: 'nueva', puntaje: 1, publicada_en: '2026-12-24', titulo: 't', empresa: 'e', fuente: 'f', url: 'u' };

  test('"hoy" es el día de Chile aunque el servidor esté en UTC', () => {
    const r = filtrarOfertas([o], { publicadas_dias: 1, ahora: tarde, zona: 'America/Santiago' });
    assert.equal(r.total, 1);
  });

  test('la zona se respeta: en UTC ya es 25, así que la del 24 no es de hoy', () => {
    const r = filtrarOfertas([o], { publicadas_dias: 1, ahora: tarde, zona: 'UTC' });
    assert.equal(r.total, 0);
  });

  test('por defecto usa America/Santiago', () => {
    assert.equal(filtrarOfertas([o], { publicadas_dias: 1, ahora: tarde }).total, 1);
  });
});
