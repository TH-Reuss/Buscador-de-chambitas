import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import http from 'http';
import { crearServidorPanel, contarOfertas, lineasInicioPanel, HOST_PANEL } from '../src/panelserver';
import { crearAlmacenLocal } from '../src/almacen/local';
import { Almacen } from '../src/almacen/puerto';
import { Oferta } from '../src/tipos';

let dir: string;
let servidor: http.Server;
let base: string;

function oferta(id: string, cambios: Partial<Oferta> = {}): Oferta {
  return {
    fuente: 'test', titulo: `T${id}`, empresa: 'Acme', ubicacion: 'Santiago', remoto: false,
    url: `https://x.cl/${id}`, salario: '', descripcion: '', tags: [], id, puntaje: 3,
    coincidencias: [], estado: 'nueva', encontrada_en: '2026-01-01T00:00:00.000Z',
    actualizada_en: '2026-01-01T00:00:00.000Z', ...cambios,
  };
}

async function levantar(almacen: Almacen) {
  servidor = crearServidorPanel(almacen);
  await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
}

const post = (ruta: string, cuerpo: string) =>
  fetch(base + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: cuerpo });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-test-'));
});
afterEach(async () => {
  await new Promise<void>((ok) => (servidor ? servidor.close(() => ok()) : ok()));
  fs.rmSync(dir, { recursive: true, force: true });
});

// Un almacén que cuenta los accesos: validar debe ocurrir ANTES de tocar el almacén.
function almacenEspia() {
  const accesos = { cargar: 0, guardar: 0 };
  const a: Almacen = {
    async leerPerfilYaml() { return null; },
    async guardarPerfilYaml() {},
    async cargarOfertas() { accesos.cargar++; return [oferta('1')]; },
    async guardarOfertas() { accesos.guardar++; },
    async listarPerfiles() { return []; },
  };
  return { a, accesos };
}

describe('panel — validación de cuerpos', () => {
  for (const ruta of ['/api/accion', '/api/visitar']) {
    for (const cuerpo of ['null', '42', '"texto"', '[]', '{}', '{"id":5}', '{"id":""}']) {
      test(`${ruta} con ${cuerpo} → 400, sin tocar el almacén`, async () => {
        const { a, accesos } = almacenEspia();
        await levantar(a);
        const r = await post(ruta, cuerpo);
        assert.equal(r.status, 400);
        assert.equal(accesos.cargar, 0);
        assert.equal(accesos.guardar, 0);
      });
    }
    test(`${ruta} con JSON roto → 400`, async () => {
      await levantar(almacenEspia().a);
      assert.equal((await post(ruta, '{roto')).status, 400);
    });
  }

  test('/api/accion con estado inválido → 400', async () => {
    const { a, accesos } = almacenEspia();
    await levantar(a);
    assert.equal((await post('/api/accion', '{"id":"1","estado":"volando"}')).status, 400);
    assert.equal((await post('/api/accion', '{"id":"1"}')).status, 400);
    assert.equal(accesos.cargar, 0);
  });

  test('/api/visitar sin booleano → 400', async () => {
    const { a } = almacenEspia();
    await levantar(a);
    assert.equal((await post('/api/visitar', '{"id":"1","visitada":"si"}')).status, 400);
    assert.equal((await post('/api/visitar', '{"id":"1"}')).status, 400);
  });
});

describe('panel — flujo normal', () => {
  test('accion cambia el estado y lo guarda en el almacén', async () => {
    const almacen = crearAlmacenLocal(undefined, dir);
    await almacen.guardarOfertas([oferta('1')]);
    await levantar(almacen);
    const r = await post('/api/accion', '{"id":"1","estado":"postulada"}');
    assert.equal(r.status, 200);
    assert.equal((await almacen.cargarOfertas())[0].estado, 'postulada');
  });

  test('visitar marca la oferta', async () => {
    const almacen = crearAlmacenLocal(undefined, dir);
    await almacen.guardarOfertas([oferta('1')]);
    await levantar(almacen);
    assert.equal((await post('/api/visitar', '{"id":"1","visitada":true}')).status, 200);
    assert.equal((await almacen.cargarOfertas())[0].visitada, true);
  });

  test('id inexistente → 404', async () => {
    await levantar(crearAlmacenLocal(undefined, dir));
    assert.equal((await post('/api/accion', '{"id":"nada","estado":"guardada"}')).status, 404);
  });

  test('si el almacén falla → 500 (no 400)', async () => {
    const a: Almacen = { ...almacenEspia().a, cargarOfertas: async () => { throw new Error('nube caída'); } };
    await levantar(a);
    const r = await post('/api/accion', '{"id":"1","estado":"guardada"}');
    assert.equal(r.status, 500);
    assert.match((await r.json()).error, /nube caída/);
  });

  test('GET /api/ofertas devuelve la lista por puntaje', async () => {
    const almacen = crearAlmacenLocal(undefined, dir);
    await almacen.guardarOfertas([oferta('1', { puntaje: 1 }), oferta('2', { puntaje: 9 })]);
    await levantar(almacen);
    const lista = (await (await fetch(base + '/api/ofertas')).json()) as Oferta[];
    assert.deepEqual(lista.map((o) => o.id), ['2', '1']);
  });
});

describe('contarOfertas()', () => {
  test('devuelve la cantidad', async () => {
    assert.equal(await contarOfertas(almacenEspia().a, () => {}), 1);
  });

  test('si el almacén falla, registra el mensaje real y devuelve null (no 0 en silencio)', async () => {
    const a: Almacen = { ...almacenEspia().a, cargarOfertas: async () => { throw new Error('JSON dañado'); } };
    const avisos: string[] = [];
    assert.equal(await contarOfertas(a, (m) => avisos.push(m)), null);
    assert.equal(avisos.length, 1);
    assert.match(avisos[0], /JSON dañado/);
  });
});

describe('panel — mutaciones serializadas', () => {
  // Almacén en memoria con latencia (como la nube): cargar devuelve copias, guardar hace upsert.
  function almacenLento() {
    let datos = [oferta('1')];
    let cargas = 0;
    const guardados: Oferta[] = [];
    const pausa = () => new Promise((ok) => setTimeout(ok, 15));
    const a: Almacen = {
      async leerPerfilYaml() { return null; },
      async guardarPerfilYaml() {},
      async cargarOfertas() {
        cargas++;
        const copia = JSON.parse(JSON.stringify(datos)) as Oferta[];
        await pausa();
        return copia;
      },
      async listarPerfiles() { return []; },
      async guardarOfertas(cambiadas) {
        await pausa();
        for (const c of cambiadas) {
          guardados.push(JSON.parse(JSON.stringify(c)));
          datos = datos.map((o) => (o.id === c.id ? JSON.parse(JSON.stringify(c)) : o));
        }
      },
    };
    return { a, leer: () => datos[0], cargas: () => cargas, guardados };
  }

  // Lanza la primera petición y espera a que ya esté dentro de la cola (empezó a cargar) antes de
  // lanzar la segunda: el orden de llegada queda determinado, no depende de las conexiones HTTP.
  async function enOrden<T>(primera: () => Promise<T>, yaEntro: () => boolean, segunda: () => Promise<T>): Promise<[T, T]> {
    const p1 = primera();
    while (!yaEntro()) await new Promise((ok) => setTimeout(ok, 1));
    const p2 = segunda();
    return Promise.all([p1, p2]);
  }

  test('dos clics simultáneos sobre la misma oferta no se pisan con una copia vieja', async () => {
    const { a, leer, cargas, guardados } = almacenLento();
    await levantar(a);
    const [r1, r2] = await enOrden(
      () => post('/api/accion', '{"id":"1","estado":"guardada"}'),
      () => cargas() >= 1,
      () => post('/api/visitar', '{"id":"1","visitada":true}'),
    );
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    // Sin cola, visitar cargaría la copia vieja (estado "nueva") y al guardarse desharía el "guardada".
    assert.equal(guardados.length, 2);
    assert.equal(guardados[1].estado, 'guardada');
    assert.equal(leer().estado, 'guardada');
    assert.equal(leer().visitada, true);
  });

  test('una mutación que falla no bloquea las siguientes', async () => {
    const { a, leer } = almacenLento();
    let falla = true;
    let entro = false;
    const original = a.cargarOfertas.bind(a);
    a.cargarOfertas = async () => {
      entro = true;
      if (falla) { falla = false; await new Promise((ok) => setTimeout(ok, 15)); throw new Error('nube caída'); }
      return original();
    };
    await levantar(a);
    const [r1, r2] = await enOrden(
      () => post('/api/accion', '{"id":"1","estado":"guardada"}'),
      () => entro,
      () => post('/api/accion', '{"id":"1","estado":"postulada"}'),
    );
    assert.equal(r1.status, 500);
    assert.equal(r2.status, 200);
    assert.equal(leer().estado, 'postulada');
  });

  test('las mutaciones no se solapan: cada una carga, modifica y guarda antes de que empiece la siguiente', async () => {
    const eventos: string[] = [];
    const base = almacenLento().a;
    const a: Almacen = {
      ...base,
      async cargarOfertas() { eventos.push('cargar'); return base.cargarOfertas(); },
      async guardarOfertas(c) { await base.guardarOfertas(c); eventos.push('guardar'); },
    };
    await levantar(a);
    await Promise.all([post('/api/accion', '{"id":"1","estado":"guardada"}'), post('/api/accion', '{"id":"1","estado":"postulada"}'), post('/api/visitar', '{"id":"1","visitada":true}')]);
    assert.deepEqual(eventos, ['cargar', 'guardar', 'cargar', 'guardar', 'cargar', 'guardar']);
  });
});

describe('panel — arranque', () => {
  test('la constante HOST_PANEL (que panel.ts pasa a listen) es 127.0.0.1', () => {
    assert.equal(HOST_PANEL, '127.0.0.1');
  });

  test('lineasInicioPanel: en modo local muestra la ruta del archivo de datos', () => {
    const l = lineasInicioPanel({ url: 'http://localhost:4321', modo: 'Almacenamiento: local (archivos)', local: true, perfil: 'qa', total: 3 }).join('\n');
    assert.match(l, /http:\/\/localhost:4321/);
    assert.match(l, /data\/ofertas\.qa\.json/);
    assert.match(l, /3 ofertas/);
  });

  test('lineasInicioPanel: en modo nube NO muestra rutas de archivos', () => {
    const l = lineasInicioPanel({ url: 'http://localhost:4321', modo: 'Almacenamiento: nube (Supabase)', local: false, perfil: 'qa', total: 3 }).join('\n');
    assert.doesNotMatch(l, /ofertas\.qa\.json/);
    assert.match(l, /Perfil: qa/);
  });

  test('lineasInicioPanel: total null avisa que no pudo contar', () => {
    const l = lineasInicioPanel({ url: 'u', modo: 'm', local: true, total: null }).join('\n');
    assert.match(l, /No pude contar/);
  });
});

// ---- Página de portales ----
function almacenPerfil(yamlInicial: string | null) {
  const est = { yaml: yamlInicial, guardados: 0, enCurso: 0, maxEnCurso: 0 };
  const a: Almacen = {
    async leerPerfilYaml() { return est.yaml; },
    async guardarPerfilYaml(t: string) {
      est.enCurso++; est.maxEnCurso = Math.max(est.maxEnCurso, est.enCurso);
      await new Promise((r) => setTimeout(r, 15));
      est.yaml = t; est.guardados++; est.enCurso--;
    },
    async cargarOfertas() { return []; },
    async guardarOfertas() {},
    async listarPerfiles() { return []; },
  };
  return { a, est };
}

const PERFIL_YAML = `# perfil\nnombre: Ana\nfuentes:\n  getonboard: true  # api\n  linkedin: false\nskills: [ts]\n`;

describe('panel — portales', () => {
  test('GET /portales sirve la página HTML sin recursos externos', async () => {
    await levantar(almacenPerfil(PERFIL_YAML).a);
    const r = await fetch(base + '/portales');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type') ?? '', /text\/html/);
    const html = await r.text();
    assert.match(html, /Portales de búsqueda/);
    assert.match(html, /Volver al panel/);
    assert.ok(!/(src|href)=["']https?:/.test(html));
    assert.match(await (await fetch(base + '/')).text(), /href="\/portales"/);
    // el script inline debe ser JavaScript válido
    assert.doesNotThrow(() => new Function(html.split('<script>')[1].split('</script>')[0]));
  });

  test('GET /api/portales lista los 8 portales con su estado y el modo', async () => {
    const { a } = almacenPerfil(PERFIL_YAML);
    servidor = crearServidorPanel(a, undefined, 'Almacenamiento: local (archivos)');
    await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
    const j: any = await (await fetch(base + '/api/portales')).json();
    assert.equal(j.portales.length, 8);
    const act = Object.fromEntries(j.portales.map((p: any) => [p.clave, p.activo]));
    assert.equal(act.getonboard, true);
    assert.equal(act.linkedin, false);
    assert.equal(act.bebee, false);
    assert.equal(j.modo, 'Almacenamiento: local (archivos)');
  });

  test('sin perfil guardado → GET 404 con mensaje claro, POST 502', async () => {
    await levantar(almacenPerfil(null).a);
    const g = await fetch(base + '/api/portales');
    assert.equal(g.status, 404);
    assert.match(((await g.json()) as any).error, /perfil/i);
    assert.equal((await post('/api/portales', '{"fuentes":{"bebee":true}}')).status, 502); // ningún destino guardó
  });

  test('POST cambia solo las líneas de fuentes y devuelve la lista nueva', async () => {
    const { a, est } = almacenPerfil(PERFIL_YAML);
    await levantar(a);
    const r = await post('/api/portales', '{"fuentes":{"linkedin":true,"bebee":true}}');
    assert.equal(r.status, 200);
    const j: any = await r.json();
    assert.equal(j.ok, true);
    assert.equal(j.portales.find((p: any) => p.clave === 'linkedin').activo, true);
    assert.equal(est.yaml, `# perfil\nnombre: Ana\nfuentes:\n  getonboard: true  # api\n  linkedin: true\n  bebee: true\nskills: [ts]\n`);
  });

  test('POST inválido → 400 sin guardar', async () => {
    const { a, est } = almacenPerfil(PERFIL_YAML);
    await levantar(a);
    for (const c of ['{}', '{"fuentes":null}', '{"fuentes":[]}', '{"fuentes":{"xyz":true}}', '{"fuentes":{"bebee":"si"}}', '{"fuentes":{}}', 'null', '{roto']) {
      assert.equal((await post('/api/portales', c)).status, 400, c);
    }
    assert.equal(est.guardados, 0);
    assert.equal(est.yaml, PERFIL_YAML);
  });

  test('POST con fuentes en estilo llaves → 400 con explicación', async () => {
    const { a, est } = almacenPerfil('nombre: Ana\nfuentes: {}\n');
    await levantar(a);
    const r = await post('/api/portales', '{"fuentes":{"bebee":true}}');
    assert.equal(r.status, 502); // ningún destino pudo guardar
    assert.match(((await r.json()) as any).resultados[0].motivo, /bloque/i);
    assert.equal(est.guardados, 0);
  });

  test('las mutaciones se serializan: dos POST seguidos no se pisan', async () => {
    const { a, est } = almacenPerfil(PERFIL_YAML);
    await levantar(a);
    const rs = await Promise.all([
      post('/api/portales', '{"fuentes":{"bebee":true}}'),
      post('/api/portales', '{"fuentes":{"laborum":true}}'),
    ]);
    assert.deepEqual(rs.map((r) => r.status), [200, 200]);
    assert.equal(est.maxEnCurso, 1);
    assert.match(est.yaml!, /bebee: true/);
    assert.match(est.yaml!, /laborum: true/);
  });
});

// ---- Portales en local y en la nube ----
describe('panel — portales en local y nube', () => {
  const YAML_LOCAL = `nombre: Ana\nfuentes:\n  getonboard: true\n  linkedin: false\nskills: [ts]\n`;
  const YAML_NUBE = `nombre: Ana Nube\nfuentes:\n  getonboard: false\n  bebee: false\nubicacion: remoto\n`;
  const BODY = '{"fuentes":{"linkedin":true}}';

  async function levantarDestinos(principal: Almacen, destinos: any[]) {
    servidor = (crearServidorPanel as any)(principal, undefined, 'Almacenamiento: local (archivos)', destinos);
    await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  }
  const fallando = (msg: string): Almacen => ({
    async leerPerfilYaml() { throw new Error(msg); },
    async guardarPerfilYaml() { throw new Error(msg); },
    async cargarOfertas() { return []; },
    async guardarOfertas() {},
    async listarPerfiles() { return []; },
  });

  test('guarda en local y nube, cada uno conserva su contenido', async () => {
    const l = almacenPerfil(YAML_LOCAL);
    const n = almacenPerfil(YAML_NUBE);
    await levantarDestinos(l.a, [{ nombre: 'local', almacen: l.a }, { nombre: 'nube', almacen: n.a }]);
    const r = await post('/api/portales', BODY);
    assert.equal(r.status, 200);
    const j: any = await r.json();
    assert.equal(j.ok, true);
    assert.deepEqual(j.resultados, [{ nombre: 'local', ok: true }, { nombre: 'nube', ok: true }]);
    assert.equal(j.portales.find((p: any) => p.clave === 'linkedin').activo, true);
    assert.equal(l.est.yaml, `nombre: Ana\nfuentes:\n  getonboard: true\n  linkedin: true\nskills: [ts]\n`);
    assert.equal(n.est.yaml, `nombre: Ana Nube\nfuentes:\n  getonboard: false\n  bebee: false\n  linkedin: true\nubicacion: remoto\n`);
  });

  test('nube no disponible → local guardado y aviso', async () => {
    const l = almacenPerfil(YAML_LOCAL);
    await levantarDestinos(l.a, [{ nombre: 'local', almacen: l.a }, { nombre: 'nube', motivo: 'faltan credenciales de Supabase' }]);
    const r = await post('/api/portales', BODY);
    assert.equal(r.status, 200);
    const j: any = await r.json();
    assert.equal(j.ok, true);
    assert.deepEqual(j.resultados, [{ nombre: 'local', ok: true }, { nombre: 'nube', ok: false, motivo: 'faltan credenciales de Supabase' }]);
    assert.match(l.est.yaml!, /linkedin: true/);
  });

  test('GET lista los destinos con su disponibilidad', async () => {
    const l = almacenPerfil(YAML_LOCAL);
    await levantarDestinos(l.a, [{ nombre: 'local', almacen: l.a }, { nombre: 'nube', motivo: 'faltan credenciales de Supabase' }]);
    const j: any = await (await fetch(base + '/api/portales')).json();
    assert.deepEqual(j.destinos, [
      { nombre: 'local', disponible: true },
      { nombre: 'nube', disponible: false, motivo: 'faltan credenciales de Supabase' },
    ]);
    assert.equal(j.portales.length, 8);
  });

  test('perfil inexistente en un destino → ese falla, el otro se guarda', async () => {
    const l = almacenPerfil(YAML_LOCAL);
    const n = almacenPerfil(null);
    await levantarDestinos(l.a, [{ nombre: 'local', almacen: l.a }, { nombre: 'nube', almacen: n.a }]);
    const r = await post('/api/portales', BODY);
    assert.equal(r.status, 200);
    const j: any = await r.json();
    assert.deepEqual(j.resultados, [{ nombre: 'local', ok: true }, { nombre: 'nube', ok: false, motivo: 'no existe el perfil en nube' }]);
    assert.equal(n.est.guardados, 0);
  });

  test('un almacén que lanza no frena al otro (200, sin filtrar el error crudo)', async () => {
    const n = almacenPerfil(YAML_NUBE);
    const l = fallando('boom-secreto');
    await levantarDestinos(l, [{ nombre: 'local', almacen: l }, { nombre: 'nube', almacen: n.a }]);
    const r = await post('/api/portales', BODY);
    assert.equal(r.status, 200);
    const j: any = await r.json();
    assert.equal(j.resultados[0].nombre, 'local');
    assert.equal(j.resultados[0].ok, false);
    assert.match(j.resultados[0].motivo, /no se pudo guardar/i);
    assert.deepEqual(j.resultados[1], { nombre: 'nube', ok: true });
    assert.match(n.est.yaml!, /linkedin: true/);
    assert.equal(j.ok, true);
    assert.equal(j.portales.find((p: any) => p.clave === 'linkedin').activo, true); // del primero que guardó
  });

  test('todos fallan → 502 y ok:false', async () => {
    const a = fallando('x');
    const b = almacenPerfil(null);
    await levantarDestinos(a, [{ nombre: 'local', almacen: a }, { nombre: 'nube', almacen: b.a }]);
    const r = await post('/api/portales', BODY);
    assert.equal(r.status, 502);
    const j: any = await r.json();
    assert.equal(j.ok, false);
    assert.equal(j.resultados.length, 2);
  });

  test('cuerpo inválido → 400 sin tocar ningún almacén', async () => {
    const l = almacenPerfil(YAML_LOCAL);
    const n = almacenPerfil(YAML_NUBE);
    await levantarDestinos(l.a, [{ nombre: 'local', almacen: l.a }, { nombre: 'nube', almacen: n.a }]);
    for (const c of ['{}', '{"fuentes":{"xyz":true}}', '{"fuentes":{"bebee":"si"}}', 'null']) {
      assert.equal((await post('/api/portales', c)).status, 400, c);
    }
    assert.equal(l.est.guardados + n.est.guardados, 0);
  });
});
