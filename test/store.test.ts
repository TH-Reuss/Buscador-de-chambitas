import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { generarId, claveContenido, agregarNuevas, cargar, cambiarEstado, marcarVisitada, idsConFecha } from '../src/store';
import { Oferta, OfertaCruda } from '../src/tipos';
import { puntuar, aOfertaGuardable } from '../src/match';

// IMPORTANTE: todos los tests que escriben usan el perfil "__test", así tocan
// data/ofertas.__test.json y nunca la lista real del usuario.
const PERFIL = '__test';
const RUTA = path.join(process.cwd(), 'data', `ofertas.${PERFIL}.json`);

function limpiar() {
  if (fs.existsSync(RUTA)) fs.unlinkSync(RUTA);
}
afterEach(limpiar);

function oferta(cambios: Partial<Oferta> = {}): Oferta {
  const base: Oferta = {
    fuente: 'test',
    titulo: 'Desarrollador PHP',
    empresa: 'Acme SpA',
    ubicacion: 'Santiago',
    remoto: false,
    url: 'https://ejemplo.cl/1',
    salario: '',
    descripcion: '',
    tags: [],
    id: '',
    puntaje: 3,
    coincidencias: [],
    estado: 'nueva',
    encontrada_en: new Date().toISOString(),
    actualizada_en: new Date().toISOString(),
    ...cambios,
  };
  base.id = base.id || generarId(base.fuente, base.url);
  return base;
}

describe('generarId()', () => {
  test('es estable: la misma fuente y url dan siempre el mismo id', () => {
    assert.equal(generarId('getonboard', 'https://x.cl/1'), generarId('getonboard', 'https://x.cl/1'));
  });

  test('cambia si cambia la url o la fuente', () => {
    assert.notEqual(generarId('getonboard', 'https://x.cl/1'), generarId('getonboard', 'https://x.cl/2'));
    assert.notEqual(generarId('getonboard', 'https://x.cl/1'), generarId('linkedin', 'https://x.cl/1'));
  });
});

describe('claveContenido()', () => {
  test('ignora tildes, mayúsculas y símbolos', () => {
    assert.equal(
      claveContenido('Programador Sénior', 'Acme S.A.'),
      claveContenido('programador senior', 'ACME SA')
    );
  });

  test('distingue ofertas realmente distintas', () => {
    assert.notEqual(claveContenido('Backend', 'Acme'), claveContenido('Frontend', 'Acme'));
  });
});

describe('agregarNuevas()', () => {
  test('guarda las ofertas nuevas', () => {
    const r = agregarNuevas([oferta()], PERFIL);
    assert.equal(r.agregadas, 1);
    assert.equal(r.total, 1);
    assert.equal(cargar(PERFIL).length, 1);
  });

  test('no vuelve a agregar una oferta ya vista (mismo id)', () => {
    agregarNuevas([oferta()], PERFIL);
    const r = agregarNuevas([oferta()], PERFIL); // la misma de nuevo
    assert.equal(r.agregadas, 0);
    assert.equal(r.total, 1);
  });

  test('duplicados en la misma corrida: la copia con fecha completa a la que se guarda', () => {
    const sinFecha = oferta({ fuente: 'getonboard', url: 'https://a.cl/1' });
    const conFecha = oferta({ fuente: 'laborum', url: 'https://b.cl/9', publicada_en: '2026-12-20' });
    const r = agregarNuevas([sinFecha, conFecha], PERFIL);
    assert.equal(r.agregadas, 1);
    assert.equal(r.duplicadas, 1);
    const [guardada] = cargar(PERFIL);
    assert.equal(guardada.fuente, 'getonboard');
    assert.equal(guardada.publicada_en, '2026-12-20');
  });

  // La misma chamba publicada en dos portales: distinta url (distinto id) pero
  // mismo título + empresa. Debe guardarse una sola vez.
  test('dedupe entre portales: misma chamba, distinta fuente', () => {
    agregarNuevas([oferta({ fuente: 'getonboard', url: 'https://a.cl/1' })], PERFIL);
    const r = agregarNuevas([oferta({ fuente: 'laborum', url: 'https://b.cl/9' })], PERFIL);
    assert.equal(r.agregadas, 0);
    assert.equal(r.duplicadas, 1);
    assert.equal(r.total, 1);
  });
});

describe('cambiarEstado() y marcarVisitada()', () => {
  test('cambiar estado lo persiste y limpia la marca de visitada', () => {
    const o = oferta();
    agregarNuevas([o], PERFIL);
    marcarVisitada(o.id, true, PERFIL);
    assert.equal(cargar(PERFIL)[0].visitada, true);

    assert.equal(cambiarEstado(o.id, 'postulada', PERFIL), true);
    const guardada = cargar(PERFIL)[0];
    assert.equal(guardada.estado, 'postulada');
    assert.equal(guardada.visitada, false, 'al decidir ya no queda pendiente de confirmar');
  });

  test('devuelve false si el id no existe', () => {
    assert.equal(cambiarEstado('noexiste', 'postulada', PERFIL), false);
  });
});

describe('persistencia de la fecha de publicación', () => {
  const cruda: OfertaCruda = {
    fuente: 'laborum',
    titulo: 'Desarrollador PHP',
    empresa: 'Acme SpA',
    ubicacion: 'Santiago',
    remoto: false,
    url: 'https://ejemplo.cl/fecha',
    salario: '',
    descripcion: 'PHP',
    tags: [],
    publicada_en: '2026-12-20',
    fecha_aproximada: true,
  };

  test('aOfertaGuardable conserva publicada_en y fecha_aproximada', () => {
    const perfil = {
      nombre: 'T', busquedas: ['php'], skills: ['PHP'], evitar: [],
      preferencias: { solo_remoto: false, ubicaciones: ['Chile'] },
      puntaje_minimo: 0, fuentes: {},
    } as any;
    const o = aOfertaGuardable(cruda, puntuar(cruda, perfil));
    assert.equal(o.publicada_en, '2026-12-20');
    assert.equal(o.fecha_aproximada, true);
  });

  test('sobreviven a guardar y volver a cargar el archivo', () => {
    agregarNuevas([oferta({ url: cruda.url, publicada_en: '2026-12-20', fecha_aproximada: true })], PERFIL);
    const [guardada] = cargar(PERFIL);
    assert.equal(guardada.publicada_en, '2026-12-20');
    assert.equal(guardada.fecha_aproximada, true);
  });
});

describe('agregarNuevas() — completa la fecha de ofertas ya guardadas', () => {
  test('una oferta guardada sin fecha recibe publicada_en sin tocar el resto', () => {
    const vieja = oferta({
      url: 'https://ejemplo.cl/b1', puntaje: 7, estado: 'postulada', visitada: true,
      encontrada_en: '2026-01-01T00:00:00.000Z', actualizada_en: '2026-02-02T00:00:00.000Z',
    });
    agregarNuevas([vieja], PERFIL);
    const r = agregarNuevas(
      [oferta({ url: 'https://ejemplo.cl/b1', puntaje: 1, publicada_en: '2026-12-20' })],
      PERFIL
    );
    assert.equal(r.agregadas, 0);
    assert.equal(r.fechasCompletadas, 1);
    const [g] = cargar(PERFIL);
    assert.equal(g.publicada_en, '2026-12-20');
    assert.equal(g.estado, 'postulada');
    assert.equal(g.visitada, true);
    assert.equal(g.puntaje, 7);
    assert.equal(g.encontrada_en, '2026-01-01T00:00:00.000Z');
    assert.equal(g.actualizada_en, '2026-02-02T00:00:00.000Z');
  });

  test('una fecha aproximada se reemplaza por una exacta (y deja de ser aproximada)', () => {
    agregarNuevas([oferta({ url: 'https://ejemplo.cl/b2', publicada_en: '2026-12-10', fecha_aproximada: true })], PERFIL);
    const r = agregarNuevas([oferta({ url: 'https://ejemplo.cl/b2', publicada_en: '2026-12-18' })], PERFIL);
    assert.equal(r.fechasCompletadas, 1);
    const [g] = cargar(PERFIL);
    assert.equal(g.publicada_en, '2026-12-18');
    assert.ok(!g.fecha_aproximada);
  });

  test('una fecha inferida (hoy, aproximada) se reemplaza por la exacta cuando llega', () => {
    agregarNuevas([oferta({ url: 'https://ejemplo.cl/b6', publicada_en: '2026-12-23', fecha_aproximada: true })], PERFIL);
    const r = agregarNuevas([oferta({ url: 'https://ejemplo.cl/b6', publicada_en: '2026-12-22' })], PERFIL);
    assert.equal(r.fechasCompletadas, 1);
    const [g] = cargar(PERFIL);
    assert.equal(g.publicada_en, '2026-12-22');
    assert.ok(!g.fecha_aproximada);
  });

  test('idsConFecha() no cuenta las fechas aproximadas (así Trabajo.org vuelve a pedir la exacta)', () => {
    agregarNuevas([oferta({ titulo: 'Exacta', url: 'https://ejemplo.cl/c1', publicada_en: '2026-12-20' })], PERFIL);
    agregarNuevas([oferta({ titulo: 'Inferida', url: 'https://ejemplo.cl/c2', publicada_en: '2026-12-23', fecha_aproximada: true })], PERFIL);
    const [exacta] = cargar(PERFIL).filter((o) => o.titulo === 'Exacta');
    assert.deepEqual([...idsConFecha(PERFIL)], [exacta.id]);
  });

  test('sin fecha nueva, exacta sobre exacta y aproximada sobre aproximada no se tocan', () => {
    agregarNuevas([oferta({ titulo: 'Oferta B3', url: 'https://ejemplo.cl/b3', publicada_en: '2026-12-10' })], PERFIL);
    agregarNuevas([oferta({ titulo: 'Oferta B4', url: 'https://ejemplo.cl/b4', publicada_en: '2026-12-10', fecha_aproximada: true })], PERFIL);
    agregarNuevas([oferta({ titulo: 'Oferta B5', url: 'https://ejemplo.cl/b5' })], PERFIL);
    const r = agregarNuevas(
      [
        oferta({ titulo: 'Oferta B3', url: 'https://ejemplo.cl/b3', publicada_en: '2026-12-19' }), // ya tenía exacta
        oferta({ titulo: 'Oferta B4', url: 'https://ejemplo.cl/b4', publicada_en: '2026-12-15', fecha_aproximada: true }), // aprox sobre aprox
        oferta({ titulo: 'Oferta B5', url: 'https://ejemplo.cl/b5' }), // sin fecha nueva
      ],
      PERFIL
    );
    assert.equal(r.fechasCompletadas, 0);
    const g = cargar(PERFIL);
    assert.deepEqual(g.map((o) => o.publicada_en), ['2026-12-10', '2026-12-10', undefined]);
  });

  test('dedupe entre portales: el duplicado con fecha completa a la guardada sin fecha', () => {
    agregarNuevas([oferta({ fuente: 'getonboard', url: 'https://a.cl/1' })], PERFIL);
    const r = agregarNuevas(
      [oferta({ fuente: 'laborum', url: 'https://b.cl/9', publicada_en: '2026-12-21', fecha_aproximada: true })],
      PERFIL
    );
    assert.equal(r.agregadas, 0);
    assert.equal(r.duplicadas, 1);
    assert.equal(r.fechasCompletadas, 1);
    const [g] = cargar(PERFIL);
    assert.equal(g.publicada_en, '2026-12-21');
    assert.equal(g.fecha_aproximada, true);
  });

  test('el mismo id no se cuenta dos veces aunque llegue repetido', () => {
    agregarNuevas([oferta({ url: 'https://ejemplo.cl/b6' })], PERFIL);
    const r = agregarNuevas(
      [oferta({ url: 'https://ejemplo.cl/b6', publicada_en: '2026-12-20' }), oferta({ url: 'https://ejemplo.cl/b6', publicada_en: '2026-12-20' })],
      PERFIL
    );
    assert.equal(r.fechasCompletadas, 1);
  });

  test('idsConFecha() lista solo las guardadas con publicada_en', () => {
    const a = oferta({ url: 'https://ejemplo.cl/c1', publicada_en: '2026-12-20', titulo: 'A' });
    const b = oferta({ url: 'https://ejemplo.cl/c2', titulo: 'B' });
    agregarNuevas([a, b], PERFIL);
    assert.deepEqual([...idsConFecha(PERFIL)], [a.id]);
  });
});
