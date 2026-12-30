process.env.TZ = 'America/Santiago';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { urlListado, recolectar, completarTitulo, MAX_PAGINAS } from '../src/fuentes/chiletrabajos';
import { parseFecha } from '../src/fecha';
import { OfertaCruda } from '../src/tipos';

function oferta(n: number | string): OfertaCruda {
  return {
    fuente: 'chiletrabajos', titulo: `Oferta ${n}`, empresa: 'X', ubicacion: 'Chile', remoto: false,
    url: `https://www.chiletrabajos.cl/trabajo/oferta-${n}`, salario: '', descripcion: '', tags: [],
  };
}

describe('ChileTrabajos: urlListado()', () => {
  it('usa la búsqueda del formulario del sitio (parámetro 2), no /empleos?q=', () => {
    assert.equal(urlListado('Full Stack', 1), 'https://www.chiletrabajos.cl/encuentra-un-empleo?2=Full%20Stack');
  });
  it('pagina con el desplazamiento en la ruta, de a 30', () => {
    assert.equal(urlListado('DevOps', 2), 'https://www.chiletrabajos.cl/encuentra-un-empleo/30?2=DevOps');
    assert.equal(urlListado('DevOps', 4), 'https://www.chiletrabajos.cl/encuentra-un-empleo/90?2=DevOps');
  });
});

describe('ChileTrabajos: recolectar()', () => {
  it('corta en la página vacía', async () => {
    const pedidas: number[] = [];
    const r = await recolectar(['a'], async (_q, p) => { pedidas.push(p); return p <= 2 ? [oferta(p)] : []; });
    assert.deepEqual(pedidas, [1, 2, 3]);
    assert.equal(r.length, 2);
  });
  it('corta cuando el sitio repite la misma página', async () => {
    let n = 0;
    await recolectar(['a'], async () => { n++; return [oferta(1)]; });
    assert.equal(n, 2);
  });
  it('respeta el tope de páginas', async () => {
    let n = 0;
    await recolectar(['a'], async (_q, p) => { n++; return [oferta(p)]; });
    assert.equal(n, MAX_PAGINAS);
  });
  it('sigue paginando un término aunque su página 1 ya haya salido con otro término', async () => {
    const r = await recolectar(['a', 'b'], async (q, p) => {
      if (p === 1) return [oferta('comun')];
      return q === 'b' && p === 2 ? [oferta('solo-b')] : [];
    });
    assert.deepEqual(r.map((o) => o.titulo), ['Oferta comun', 'Oferta solo-b']);
  });
  it('si un término falla, conserva lo encontrado y sigue con los demás', async () => {
    const r = await recolectar(['a', 'b'], async (q, p) => {
      if (q === 'a' && p === 2) throw new Error('timeout');
      return p === 1 ? [oferta(q)] : [];
    });
    assert.equal(r.length, 2);
  });
});

describe('fecha larga en español', () => {
  it('interpreta "30 de  Diciembre de 2026" con espacios dobles', () => {
    assert.equal(parseFecha(' 30 de  Diciembre de 2026 '), '2026-12-30');
    assert.equal(parseFecha('1 de septiembre de 2026'), '2026-09-01');
  });
  it('rechaza meses y días que no existen', () => {
    assert.equal(parseFecha('30 de Brumario de 2026'), undefined);
    assert.equal(parseFecha('31 de Febrero de 2026'), undefined);
  });
});

describe('ChileTrabajos: completarTitulo()', () => {
  const B = 'https://www.chiletrabajos.cl/trabajo/';
  it('recupera desde la URL lo que el listado cortó con "…"', () => {
    assert.equal(
      completarTitulo('Técnico Informático en Desarrollo Full Stack…', B + 'tecnico-informatico-en-desarrollo-full-stack-linux-docker-y-devops-3956701'),
      'Técnico Informático en Desarrollo Full Stack linux docker y devops'
    );
  });
  it('ignora los símbolos del título al compararlo con la URL', () => {
    assert.equal(
      completarTitulo('Desarrollador/a Senior Fullstack Cloud (AWS) AI…', B + 'desarrollador-a-senior-fullstack-cloud-aws-ai-assisted-development-3957182'),
      'Desarrollador/a Senior Fullstack Cloud (AWS) AI assisted development'
    );
  });
  it('no toca un título completo ni uno que no calza con la URL', () => {
    assert.equal(completarTitulo('Analista TI', B + 'analista-ti-senior-123'), 'Analista TI');
    assert.equal(completarTitulo('Otra cosa…', B + 'analista-ti-123'), 'Otra cosa…');
  });
});
