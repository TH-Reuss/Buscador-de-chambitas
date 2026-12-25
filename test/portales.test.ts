import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import yaml from 'js-yaml';
import { PORTALES, estadoPortales, actualizarFuentesYaml } from '../src/portales';
import { parsearPerfil } from '../src/perfil';

const BASE = `# Mi perfil
nombre: Ana

skills:
  - ts   # lenguaje

# Portales a consultar
fuentes:
  getonboard: true   # API pública
  # linkedin va apagado por 429
  linkedin: false
  bebee: true

puntaje_minimo: 2
`;

const fuentesDe = (t: string) => (yaml.load(t) as any).fuentes as Record<string, boolean>;

describe('PORTALES', () => {
  test('lista las 8 fuentes conocidas con nombre y nota', () => {
    assert.deepEqual(
      PORTALES.map((p) => p.clave),
      ['getonboard', 'linkedin', 'computrabajo', 'laborum', 'bebee', 'trabajando', 'trabajoorg', 'chiletrabajos']
    );
    for (const p of PORTALES) assert.ok(p.nombre && p.nota);
  });
});

describe('estadoPortales', () => {
  test('activo solo si es true; lo que falta cuenta como apagado', () => {
    const r = estadoPortales(BASE);
    const act = Object.fromEntries(r.map((p) => [p.clave, p.activo]));
    assert.equal(act.getonboard, true);
    assert.equal(act.linkedin, false);
    assert.equal(act.bebee, true);
    assert.equal(act.laborum, false);
    assert.equal(r.length, 8);
  });
  test('sin bloque fuentes → todo apagado', () => {
    assert.ok(estadoPortales('nombre: x\n').every((p) => !p.activo));
  });
});

describe('actualizarFuentesYaml', () => {
  test('reemplaza el valor y conserva el comentario en línea', () => {
    const r = actualizarFuentesYaml(BASE, { getonboard: false });
    assert.ok(r.includes('  getonboard: false   # API pública\n'));
    assert.equal(fuentesDe(r).getonboard, false);
  });

  test('el resto del archivo queda idéntico byte a byte', () => {
    const r = actualizarFuentesYaml(BASE, { linkedin: true });
    assert.equal(r, BASE.replace('  linkedin: false\n', '  linkedin: true\n'));
  });

  test('agrega una clave faltante dentro del bloque con su indentación', () => {
    const r = actualizarFuentesYaml(BASE, { laborum: true });
    assert.ok(r.includes('  bebee: true\n  laborum: true\n\npuntaje_minimo: 2\n'));
    assert.equal(fuentesDe(r).laborum, true);
  });

  test('sin bloque fuentes lo agrega al final', () => {
    const r = actualizarFuentesYaml('nombre: Ana\n', { bebee: true });
    assert.equal(r, 'nombre: Ana\nfuentes:\n  bebee: true\n');
    const sinSalto = actualizarFuentesYaml('nombre: Ana', { bebee: false });
    assert.deepEqual(fuentesDe(sinSalto), { bebee: false });
  });

  test('rechaza claves desconocidas y valores no booleanos', () => {
    assert.throws(() => actualizarFuentesYaml(BASE, { xyz: true }), /desconocid/i);
    assert.throws(() => actualizarFuentesYaml(BASE, { bebee: 'si' as any }), /true o false/);
  });

  test('estilo flow (fuentes: {}) da un error claro', () => {
    assert.throws(() => actualizarFuentesYaml('fuentes: {}\n', { bebee: true }), /bloque|llaves/i);
    assert.throws(() => actualizarFuentesYaml('fuentes: { bebee: true }\n', { bebee: false }), /bloque|llaves/i);
  });

  test('ida y vuelta: parsea con js-yaml y parsearPerfil con los booleanos esperados', () => {
    const r = actualizarFuentesYaml(BASE, { getonboard: false, linkedin: true, trabajando: true });
    assert.deepEqual(fuentesDe(r), { getonboard: false, linkedin: true, bebee: true, trabajando: true });
    assert.equal(parsearPerfil(r).fuentes.trabajando, true);
    assert.equal(parsearPerfil(r).puntaje_minimo, 2);
  });

  test('respeta saltos de línea CRLF', () => {
    const crlf = BASE.replace(/\n/g, '\r\n');
    const r = actualizarFuentesYaml(crlf, { linkedin: true, laborum: true });
    assert.ok(!/[^\r]\n/.test(r));
    assert.equal(fuentesDe(r).laborum, true);
  });
});
