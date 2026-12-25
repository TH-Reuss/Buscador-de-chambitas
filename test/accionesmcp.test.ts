import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { aplicarEstado, validarPerfil, resumenCambiosPerfil } from '../supabase/functions/_shared/acciones';

const AHORA = '2026-12-24T12:00:00.000Z';
type O = Record<string, unknown>;
const of = (id: string, extra: O = {}): O => ({ id, estado: 'nueva', visitada: true, actualizada_en: '2026-12-01T00:00:00.000Z', titulo: `T${id}`, ...extra });

describe('aplicarEstado()', () => {
  test('cambia estado, visitada y actualizada_en sin mutar la entrada', () => {
    const entrada = [of('a'), of('b')];
    const r = aplicarEstado(entrada, ['a'], 'postulada', AHORA);
    assert.equal(r.cambiadas.length, 1);
    assert.deepEqual(r.cambiadas[0], { ...of('a'), estado: 'postulada', visitada: false, actualizada_en: AHORA });
    assert.deepEqual(r.noEncontradas, []);
    assert.equal(entrada[0].estado, 'nueva');
    assert.equal(entrada[0].visitada, true);
  });

  test('ids inexistentes van a noEncontradas', () => {
    const r = aplicarEstado([of('a')], ['a', 'zzz'], 'descartada', AHORA);
    assert.deepEqual(r.cambiadas.map((o) => o.id), ['a']);
    assert.deepEqual(r.noEncontradas, ['zzz']);
  });

  test('valida estado, cantidad y unicidad de ids', () => {
    assert.throws(() => aplicarEstado([], ['a'], 'borrada', AHORA), /estado/i);
    assert.throws(() => aplicarEstado([], [], 'nueva', AHORA), /id/i);
    assert.throws(() => aplicarEstado([], Array.from({ length: 51 }, (_, i) => `i${i}`), 'nueva', AHORA), /50/);
    assert.throws(() => aplicarEstado([], ['a', 'a'], 'nueva', AHORA), /repetid|únic/i);
    assert.throws(() => aplicarEstado([], ['a', ''], 'nueva', AHORA), /id/i);
  });
});

describe('validarPerfil()', () => {
  test('acepta un mapa válido', () => {
    assert.doesNotThrow(() => validarPerfil({ nombre: 'Ana', busquedas: ['php'], skills: [], evitar: [] }));
  });
  test('rechaza no-mapas', () => {
    for (const malo of [null, undefined, 'texto', 3, ['a']]) assert.throws(() => validarPerfil(malo), /mapa/i);
  });
  test('busquedas/skills/evitar deben ser listas', () => {
    assert.throws(() => validarPerfil({ busquedas: 'php' }), /busquedas/);
    assert.throws(() => validarPerfil({ skills: 'PHP' }), /skills/);
    assert.throws(() => validarPerfil({ evitar: {} }), /evitar/);
  });
});

describe('resumenCambiosPerfil()', () => {
  test('perfil nuevo', () => {
    assert.match(resumenCambiosPerfil(null, 'a\nb\n'), /nuevo/i);
  });
  test('cuenta líneas agregadas y quitadas', () => {
    assert.equal(resumenCambiosPerfil('a\nb\nc\n', 'a\nx\ny\nz\n'), '+3 líneas, −2 líneas');
    assert.equal(resumenCambiosPerfil('a\nb\n', 'a\n'), '+0 líneas, −1 línea');
  });
  test('sin cambios', () => {
    assert.match(resumenCambiosPerfil('a\n', 'a\n'), /sin cambios/i);
  });
});
