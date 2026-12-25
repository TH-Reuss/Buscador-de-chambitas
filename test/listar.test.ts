process.env.TZ = 'America/Santiago';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { listarOfertas, leerOpcionesListar } from '../src/listar';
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
const ids = (l: string[]) => filas(l).map((f) => f.match(/https:\/\/x\.cl\/([^\t]+)/)![1]);

describe('listarOfertas()', () => {
  test('encabezado y columnas, en el orden del script original', () => {
    const l = listarOfertas([oferta('1', { puntaje: 5, remoto: true, publicada_en: '2026-12-23', fecha_aproximada: true })], { horas: 24, todas: false, ahora: AHORA });
    assert.equal(l[0], '# 1 ofertas encontradas en las últimas 24 h (de 1 en estado "nueva")');
    assert.equal(l[1], ['puntaje', 'titulo', 'empresa', 'ubicacion', 'remoto', 'publicada', 'fuente', 'coincidencias', 'url', 'descripcion'].join('\t'));
    assert.equal(l[2], ['5', 'T1', 'Acme', 'Santiago', 'si', '2026-12-23~', 'test', 'php', 'https://x.cl/1', 'desc'].join('\t'));
  });

  test('solo estado "nueva"', () => {
    const l = listarOfertas([oferta('1'), oferta('2', { estado: 'postulada' }), oferta('3', { estado: 'descartada' }), oferta('4', { estado: 'guardada' })], { horas: 24, todas: false, ahora: AHORA });
    assert.deepEqual(ids(l), ['1']);
    assert.match(l[0], /de 1 en estado "nueva"/);
  });

  test('ventana por horas sobre encontrada_en', () => {
    const l = listarOfertas([oferta('1', { encontrada_en: hace(2) }), oferta('2', { encontrada_en: hace(30) })], { horas: 24, todas: false, ahora: AHORA });
    assert.deepEqual(ids(l), ['1']);
    const l48 = listarOfertas([oferta('1', { encontrada_en: hace(2) }), oferta('2', { encontrada_en: hace(30) })], { horas: 48, todas: false, ahora: AHORA });
    assert.deepEqual(ids(l48).sort(), ['1', '2']);
  });

  test('sin nada en la ventana: cae a la última tanda (hasta 1 h antes de la más reciente)', () => {
    const l = listarOfertas(
      [oferta('1', { encontrada_en: hace(100) }), oferta('2', { encontrada_en: hace(100.5) }), oferta('3', { encontrada_en: hace(110) })],
      { horas: 24, todas: false, ahora: AHORA }
    );
    assert.deepEqual(ids(l).sort(), ['1', '2']);
    assert.match(l[0], /^# 2 ofertas de la última búsqueda \(2026-12-20T08:00\) \(de 3 en estado "nueva"\)$/);
  });

  test('--todas ignora la ventana', () => {
    const l = listarOfertas([oferta('1'), oferta('2', { encontrada_en: hace(500) })], { horas: 24, todas: true, ahora: AHORA });
    assert.deepEqual(ids(l).sort(), ['1', '2']);
    assert.match(l[0], /^# 2 ofertas todas las nuevas \(de 2 en estado "nueva"\)$/);
  });

  test('sin ofertas nuevas: solo encabezados', () => {
    const l = listarOfertas([oferta('1', { estado: 'postulada' })], { horas: 24, todas: false, ahora: AHORA });
    assert.equal(l.length, 2);
    assert.match(l[0], /^# 0 ofertas/);
  });

  test('orden: puntaje descendente y luego publicada_en descendente', () => {
    const l = listarOfertas(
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
    const campos = filas(listarOfertas([o], { horas: 24, todas: true, ahora: AHORA }))[0].split('\t');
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
    listarOfertas(entrada, { horas: 24, todas: true, ahora: AHORA });
    assert.deepEqual(entrada.map((o) => o.id), ['1', '2']);
  });
});

describe('listarOfertas() --publicadas', () => {
  // AHORA = 2026-12-24 09:00 en Santiago.
  test('--publicadas 1 = publicadas hoy (día local), sin importar cuándo se encontraron', () => {
    const l = listarOfertas(
      [
        oferta('hoy', { publicada_en: '2026-12-24', encontrada_en: hace(100) }),
        oferta('ayer', { publicada_en: '2026-12-23' }),
        oferta('sinfecha'),
      ],
      { horas: 24, todas: false, publicadas: 1, ahora: AHORA }
    );
    assert.deepEqual(ids(l), ['hoy']);
    assert.equal(l[0], '# 1 ofertas publicadas hoy (de 3 en estado "nueva"; 1 sin fecha de publicación no se incluyen)');
  });

  test('--publicadas 3 = hoy y los 2 días anteriores; fecha aproximada cuenta y se marca con ~', () => {
    const l = listarOfertas(
      [
        oferta('a', { publicada_en: '2026-12-22', fecha_aproximada: true }),
        oferta('b', { publicada_en: '2026-12-21' }),
        oferta('c', { publicada_en: '2026-12-24', estado: 'postulada' }),
      ],
      { horas: 24, todas: false, publicadas: 3, ahora: AHORA }
    );
    assert.deepEqual(ids(l), ['a']);
    assert.match(l[2], /\t2026-12-22~\t/);
    assert.equal(l[0], '# 1 ofertas publicadas en los últimos 3 días (de 2 en estado "nueva")');
  });

  test('sin coincidencias no cae a la última tanda: lista vacía', () => {
    const l = listarOfertas([oferta('x', { publicada_en: '2026-12-01' })], { horas: 24, todas: false, publicadas: 1, ahora: AHORA });
    assert.deepEqual(filas(l), []);
  });
});

describe('listarOfertas() — ventana explícita con filtros', () => {
  test('con filtros y --horas, si no hay nada en la ventana NO cae a la última tanda', () => {
    const l = listarOfertas(
      [oferta('vieja', { estado: 'postulada', encontrada_en: hace(100) })],
      { horas: 48, todas: false, estados: ['postulada'], ahora: AHORA }
    );
    assert.deepEqual(filas(l), []);
    assert.match(l[0], /encontradas en las últimas 48 h/);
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
  test('--publicadas N y --publicadas=N; inválido → error', () => {
    assert.equal(leerOpcionesListar(['--publicadas', '1']).publicadas, 1);
    assert.equal(leerOpcionesListar(['--publicadas=7']).publicadas, 7);
    assert.equal(leerOpcionesListar([]).publicadas, undefined);
    assert.match(leerOpcionesListar(['--publicadas', '0']).error ?? '', /--publicadas/);
    assert.match(leerOpcionesListar(['--publicadas', '1.5']).error ?? '', /--publicadas/);
  });

  test('--horas inválido → error explícito', () => {
    for (const v of ['abc', '0', '-2']) {
      assert.match(leerOpcionesListar(['--horas', v]).error ?? '', /--horas/);
    }
    assert.match(leerOpcionesListar(['--horas']).error ?? '', /--horas/);
  });
});

describe('listarOfertas() filtros', () => {
  const base = { horas: 24, todas: true, ahora: AHORA };
  const todos = ['nueva', 'guardada', 'postulada', 'descartada'] as const;
  const mezcla = [
    oferta('n1'),
    oferta('p1', { estado: 'postulada', titulo: 'Dev Laravel', remoto: true, fuente: 'GetOnBoard', puntaje: 7, encontrada_en: hace(500) }),
    oferta('p2', { estado: 'postulada', titulo: 'Analista', empresa: 'Café Ñandú', puntaje: 2, encontrada_en: hace(500) }),
    oferta('g1', { estado: 'guardada', descripcion: 'Usa LARAVEL y vue', ubicacion: 'Valparaíso', fuente: 'Chiletrabajos' }),
    oferta('d1', { estado: 'descartada' }),
  ];

  test('estado postulada: columna estado y encabezado', () => {
    const l = listarOfertas(mezcla, { ...base, estados: ['postulada'] });
    assert.deepEqual(l[1].split('\t').slice(0, 2), ['puntaje', 'estado']);
    assert.deepEqual(filas(l).map((f) => f.split('\t')[1]), ['postulada', 'postulada']);
    assert.equal(l[0], '# 2 ofertas · estado postulada (de 2 en estado "postulada")');
  });

  test('varios estados y todos', () => {
    const l = listarOfertas(mezcla, { ...base, estados: ['guardada', 'postulada'] });
    assert.equal(filas(l).length, 3);
    assert.equal(l[0], '# 3 ofertas · estado guardada, postulada (de 3 en estado "guardada, postulada")');
    const t = listarOfertas(mezcla, { ...base, estados: [...todos] });
    assert.equal(filas(t).length, 5);
    assert.equal(t[0], '# 5 ofertas · estado todos (de 5 en todos los estados)');
  });

  test('texto: todas las palabras, sin mayúsculas ni tildes, en titulo+empresa+descripcion+ubicacion', () => {
    const l = listarOfertas(mezcla, { ...base, estados: ['guardada', 'postulada'], texto: 'laravel' });
    assert.deepEqual(ids(l).sort(), ['g1', 'p1']);
    assert.deepEqual(ids(listarOfertas(mezcla, { ...base, estados: ['postulada'], texto: 'cafe nandu' })), ['p2']);
    assert.deepEqual(ids(listarOfertas(mezcla, { ...base, estados: ['guardada'], texto: 'valparaiso vue' })), ['g1']);
    assert.deepEqual(ids(listarOfertas(mezcla, { ...base, estados: ['guardada'], texto: 'valparaiso php' })), []);
    assert.equal(listarOfertas(mezcla, { ...base, estados: ['postulada'], texto: 'laravel' })[0], '# 1 ofertas · estado postulada · texto "laravel" (de 2 en estado "postulada")');
  });

  test('fuente (insensible a mayúsculas, varias), remoto y min-puntaje', () => {
    const o = { ...base, estados: [...todos] };
    assert.deepEqual(ids(listarOfertas(mezcla, { ...o, fuentes: ['getonboard'] })), ['p1']);
    assert.deepEqual(ids(listarOfertas(mezcla, { ...o, fuentes: ['getonboard', 'CHILETRABAJOS'] })).sort(), ['g1', 'p1']);
    assert.deepEqual(ids(listarOfertas(mezcla, { ...o, remoto: true })), ['p1']);
    assert.deepEqual(ids(listarOfertas(mezcla, { ...o, minPuntaje: 7 })), ['p1']);
    assert.match(listarOfertas(mezcla, { ...o, remoto: true, minPuntaje: 7 })[0], / · remoto · min-puntaje 7 /);
  });

  test('estado nueva con otro filtro: sin columna estado', () => {
    const l = listarOfertas(mezcla, { ...base, remoto: true });
    assert.equal(l[1].split('\t')[1], 'titulo');
    assert.equal(l[0], '# 0 ofertas · remoto (de 1 en estado "nueva")');
  });
});

describe('leerOpcionesListar() filtros', () => {
  test('--estado repetible y separado por comas; todos', () => {
    assert.deepEqual(leerOpcionesListar(['--estado', 'postulada']).estados, ['postulada']);
    assert.deepEqual(leerOpcionesListar(['--estado=guardada,Postulada', '--estado', 'guardada']).estados, ['guardada', 'postulada']);
    assert.deepEqual(leerOpcionesListar(['--estado', 'todos']).estados, ['nueva', 'guardada', 'postulada', 'descartada']);
  });
  test('--texto, --fuente, --remoto, --min-puntaje', () => {
    const r = leerOpcionesListar(['--texto', 'Laravel  PHP', '--fuente', 'a,b', '--fuente=c', '--remoto', '--min-puntaje', '4']);
    assert.equal(r.texto, 'Laravel  PHP');
    assert.deepEqual(r.fuentes, ['a', 'b', 'c']);
    assert.equal(r.remoto, true);
    assert.equal(r.minPuntaje, 4);
    assert.equal(r.error, undefined);
  });
  test('con filtro y sin --horas/--publicadas: todas las fechas; con --horas se respeta', () => {
    assert.equal(leerOpcionesListar(['--estado', 'postulada']).todas, true);
    assert.equal(leerOpcionesListar(['--remoto']).todas, true);
    assert.deepEqual(leerOpcionesListar(['--estado', 'postulada', '--horas', '48']), { horas: 48, todas: false, estados: ['postulada'] });
    assert.equal(leerOpcionesListar(['--texto', 'x', '--publicadas', '1']).todas, false);
  });
  test('valores inválidos → error en español', () => {
    assert.match(leerOpcionesListar(['--estado', 'foo']).error ?? '', /--estado.*foo/);
    assert.match(leerOpcionesListar(['--estado']).error ?? '', /--estado/);
    assert.match(leerOpcionesListar(['--texto']).error ?? '', /--texto/);
    assert.match(leerOpcionesListar(['--texto', '  ']).error ?? '', /--texto/);
    assert.match(leerOpcionesListar(['--fuente']).error ?? '', /--fuente/);
    for (const v of ['-1', 'abc', '1.5', '']) {
      assert.match(leerOpcionesListar(['--min-puntaje', v]).error ?? '', /--min-puntaje/);
    }
    assert.match(leerOpcionesListar(['--min-puntaje']).error ?? '', /--min-puntaje/);
  });
});
