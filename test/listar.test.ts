import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { listarNuevas, leerOpcionesListar } from '../src/listar';
import { Oferta } from '../src/tipos';

const AHORA = Date.parse('2026-12-24T12:00:00.000Z');
const hace = (horas: number) => new Date(AHORA - horas * 3600e3).toISOString();

function oferta(id: string, cambios: Partial<Oferta> = {}): Oferta {
  return {
    fuente: 'test', titulo: `T${id}`, empresa: 'Acme', ubicacion: 'Santiago', remoto: false,
    url: `https://x.cl/${id}`, salario: '', descripcion: 'desc', tags: [], id, puntaje: 3,
    coincidencias: ['php'], estado: 'nueva', encontrada_en: hace(1),
    actualizada_en: hace(1), ...cambios,
  };
}

const filas = (l: string[]) => l.slice(2);
const ids = (l: string[]) => filas(l).map((f) => f.split('\t')[8].replace('https://x.cl/', ''));

describe('listarNuevas()', () => {
  test('encabezado y columnas, en el orden del script original', () => {
    const l = listarNuevas([oferta('1', { puntaje: 5, remoto: true, publicada_en: '2026-12-23', fecha_aproximada: true })], { horas: 24, todas: false, ahora: AHORA });
    assert.equal(l[0], '# 1 ofertas encontradas en las últimas 24 h (de 1 en estado "nueva")');
    assert.equal(l[1], ['puntaje', 'titulo', 'empresa', 'ubicacion', 'remoto', 'publicada', 'fuente', 'coincidencias', 'url', 'descripcion'].join('\t'));
    assert.equal(l[2], ['5', 'T1', 'Acme', 'Santiago', 'si', '2026-12-23~', 'test', 'php', 'https://x.cl/1', 'desc'].join('\t'));
  });

  test('solo estado "nueva"', () => {
    const l = listarNuevas([oferta('1'), oferta('2', { estado: 'postulada' }), oferta('3', { estado: 'descartada' }), oferta('4', { estado: 'guardada' })], { horas: 24, todas: false, ahora: AHORA });
    assert.deepEqual(ids(l), ['1']);
    assert.match(l[0], /de 1 en estado "nueva"/);
  });

  test('ventana por horas sobre encontrada_en', () => {
    const l = listarNuevas([oferta('1', { encontrada_en: hace(2) }), oferta('2', { encontrada_en: hace(30) })], { horas: 24, todas: false, ahora: AHORA });
    assert.deepEqual(ids(l), ['1']);
    const l48 = listarNuevas([oferta('1', { encontrada_en: hace(2) }), oferta('2', { encontrada_en: hace(30) })], { horas: 48, todas: false, ahora: AHORA });
    assert.deepEqual(ids(l48).sort(), ['1', '2']);
  });

  test('sin nada en la ventana: cae a la última tanda (hasta 1 h antes de la más reciente)', () => {
    const l = listarNuevas(
      [oferta('1', { encontrada_en: hace(100) }), oferta('2', { encontrada_en: hace(100.5) }), oferta('3', { encontrada_en: hace(110) })],
      { horas: 24, todas: false, ahora: AHORA }
    );
    assert.deepEqual(ids(l).sort(), ['1', '2']);
    assert.match(l[0], /^# 2 ofertas de la última búsqueda \(2026-12-20T08:00\) \(de 3 en estado "nueva"\)$/);
  });

  test('--todas ignora la ventana', () => {
    const l = listarNuevas([oferta('1'), oferta('2', { encontrada_en: hace(500) })], { horas: 24, todas: true, ahora: AHORA });
    assert.deepEqual(ids(l).sort(), ['1', '2']);
    assert.match(l[0], /^# 2 ofertas todas las nuevas \(de 2 en estado "nueva"\)$/);
  });

  test('sin ofertas nuevas: solo encabezados', () => {
    const l = listarNuevas([oferta('1', { estado: 'postulada' })], { horas: 24, todas: false, ahora: AHORA });
    assert.equal(l.length, 2);
    assert.match(l[0], /^# 0 ofertas/);
  });

  test('orden: puntaje descendente y luego publicada_en descendente', () => {
    const l = listarNuevas(
      [oferta('a', { puntaje: 3, publicada_en: '2026-12-01' }), oferta('b', { puntaje: 9 }), oferta('c', { puntaje: 3, publicada_en: '2026-12-20' })],
      { horas: 24, todas: true, ahora: AHORA }
    );
    assert.deepEqual(ids(l), ['b', 'c', 'a']);
  });

  test('limpia espacios/tabs/saltos y recorta título 90, empresa 40, ubicación 40, descripción 220', () => {
    const o = oferta('1', {
      titulo: 'A\tB\nC  ' + 'x'.repeat(200), empresa: 'E'.repeat(60), ubicacion: 'U'.repeat(60),
      descripcion: 'linea1\n\nlinea2\t' + 'd'.repeat(300),
    });
    const campos = filas(listarNuevas([o], { horas: 24, todas: true, ahora: AHORA }))[0].split('\t');
    assert.equal(campos.length, 10);
    assert.equal(campos[1].length, 90);
    assert.ok(campos[1].startsWith('A B C x'));
    assert.equal(campos[2].length, 40);
    assert.equal(campos[3].length, 40);
    assert.equal(campos[9].length, 220);
    assert.ok(campos[9].startsWith('linea1 linea2 d'));
  });

  test('no modifica la lista de entrada', () => {
    const entrada = [oferta('1', { puntaje: 1 }), oferta('2', { puntaje: 9 })];
    listarNuevas(entrada, { horas: 24, todas: true, ahora: AHORA });
    assert.deepEqual(entrada.map((o) => o.id), ['1', '2']);
  });
});

describe('leerOpcionesListar()', () => {
  test('por defecto 24 h y no todas', () => {
    assert.deepEqual(leerOpcionesListar([]), { horas: 24, todas: false });
  });
  test('--horas N, --horas=N y --todas', () => {
    assert.deepEqual(leerOpcionesListar(['--horas', '48']), { horas: 48, todas: false });
    assert.deepEqual(leerOpcionesListar(['--horas=6', '--todas']), { horas: 6, todas: true });
    assert.deepEqual(leerOpcionesListar(['--perfil', 'qa', '--todas']), { horas: 24, todas: true });
  });
  test('--horas inválido → error explícito', () => {
    for (const v of ['abc', '0', '-2']) {
      assert.match(leerOpcionesListar(['--horas', v]).error ?? '', /--horas/);
    }
    assert.match(leerOpcionesListar(['--horas']).error ?? '', /--horas/);
  });
});
