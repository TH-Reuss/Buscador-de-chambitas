import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { paginaHtml } from '../src/html';

// "Ahora" fijo del sandbox: el script del panel llama a `new Date()` / `Date.now()`,
// así que inyectamos un Date que sin argumentos devuelve siempre este instante.
// Evita que el test falle si corre justo al cruzar la medianoche local.
const AHORA = new Date(2026, 11, 23, 12, 0, 0);
class FechaFija extends Date {
  constructor(...args: any[]) {
    if (args.length === 0) super(AHORA.getTime());
    else super(...(args as [any]));
  }
  static now() {
    return AHORA.getTime();
  }
}

// Ejecuta el JS del panel en un contexto aislado con un DOM falso (sin red ni navegador)
// para probar la lógica de fechas y orden de la lista.
function cargarPanel(ofertas: any[]) {
  const html = paginaHtml();
  // la barra de navegación y la lógica de la lista van en <script> separados: se ejecutan juntos
  const script = [...html.matchAll(/<script>([^]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  const elementos: Record<string, any> = {};
  const el = (id: string) => (elementos[id] ??= { innerHTML: '', textContent: '', value: '' });
  const ctx = vm.createContext({
    document: { getElementById: el },
    fetch: async () => ({ json: async () => ofertas }),
    window: { open() {} },
    Date: FechaFija,
    console,
  });
  vm.runInContext(script, ctx);
  return { ctx, elementos };
}

const hoy = AHORA;
const iso = (diasAtras: number) => {
  const d = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - diasAtras);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function oferta(id: string, extra: any = {}) {
  return {
    id, fuente: 'test', titulo: 'Oferta ' + id, empresa: 'Emp', ubicacion: 'Santiago', remoto: false,
    url: 'https://x/' + id, salario: '', descripcion: '', tags: [], puntaje: 5, coincidencias: [],
    estado: 'nueva', encontrada_en: new Date().toISOString(), actualizada_en: new Date().toISOString(),
    ...extra,
  };
}

describe('panel — fecha de publicación', () => {
  test('muestra "publicada hace N días" y la marca aproximada', () => {
    const { ctx } = cargarPanel([]);
    const f = (o: any) => vm.runInContext(`textoPublicacion(${JSON.stringify(o)})`, ctx);
    assert.equal(f({ publicada_en: iso(0) }), 'publicada hoy');
    assert.equal(f({ publicada_en: iso(1) }), 'publicada ayer');
    assert.equal(f({ publicada_en: iso(3) }), 'publicada hace 3 días');
    assert.equal(f({ publicada_en: iso(3), fecha_aproximada: true }), 'publicada hace 3 días (aprox.)');
  });

  test('sin fecha muestra "fecha de publicación desconocida"', () => {
    const { ctx } = cargarPanel([]);
    assert.equal(vm.runInContext('textoPublicacion({})', ctx), 'fecha de publicación desconocida');
  });

  test('la tarjeta incluye la fecha de publicación y mantiene "en tu lista"', () => {
    const { ctx } = cargarPanel([]);
    const h = vm.runInContext(`tarjeta(${JSON.stringify(oferta('a', { publicada_en: iso(2) }))})`, ctx) as string;
    assert.match(h, /publicada hace 2 días/);
    assert.match(h, /en tu lista/);
  });

  test('orden "publicación más reciente": con fecha primero (más nueva arriba), sin fecha al final', () => {
    const datos = [
      oferta('sin', { puntaje: 9 }),
      oferta('vieja', { publicada_en: iso(10) }),
      oferta('nueva', { publicada_en: iso(1) }),
    ];
    const { ctx, elementos } = cargarPanel(datos);
    vm.runInContext(`todas = ${JSON.stringify(datos)}; setOrden('publicacion');`, ctx);
    const html: string = elementos['lista'].innerHTML;
    const pos = (t: string) => html.indexOf('Oferta ' + t);
    assert.ok(pos('nueva') < pos('vieja'), 'la más nueva va antes');
    assert.ok(pos('vieja') < pos('sin'), 'la sin fecha va al final');
  });
});

describe('panel — filtro por fecha de publicación', () => {
  // Una oferta por cada borde de ventana + una sin fecha. Títulos únicos para ubicarlas en el HTML.
  const datos = [
    oferta('hoy', { titulo: 'Hoy', publicada_en: iso(0) }),
    oferta('d3', { titulo: 'Tres', publicada_en: iso(3) }),
    oferta('d4', { titulo: 'Cuatro', publicada_en: iso(4) }),
    oferta('d7', { titulo: 'Siete', publicada_en: iso(7) }),
    oferta('d8', { titulo: 'Ocho', publicada_en: iso(8) }),
    oferta('d14', { titulo: 'Catorce', publicada_en: iso(14) }),
    oferta('d30', { titulo: 'Treinta', publicada_en: iso(30) }),
    oferta('d31', { titulo: 'Treintaiuno', publicada_en: iso(31) }),
    oferta('sin', { titulo: 'Sinfecha' }),
  ];
  // Devuelve los títulos visibles en la lista tras aplicar el código dado.
  function visibles(codigo: string): string[] {
    const { ctx, elementos } = cargarPanel([]);
    vm.runInContext(`todas = ${JSON.stringify(datos)}; ${codigo}`, ctx);
    const html: string = elementos['lista'].innerHTML;
    return datos.map((d) => d.titulo).filter((t) => html.includes('>' + t + '<'));
  }

  test('por defecto ("cualquier fecha") muestra todo, también las sin fecha', () => {
    assert.equal(visibles('render();').length, datos.length);
  });

  test('cada ventana incluye su borde y excluye lo más viejo', () => {
    assert.deepEqual(visibles("setFechaMax('0');"), ['Hoy', 'Sinfecha']);
    assert.deepEqual(visibles("setFechaMax('3');"), ['Hoy', 'Tres', 'Sinfecha']);
    assert.deepEqual(visibles("setFechaMax('7');"), ['Hoy', 'Tres', 'Cuatro', 'Siete', 'Sinfecha']);
    assert.deepEqual(visibles("setFechaMax('14');"), ['Hoy', 'Tres', 'Cuatro', 'Siete', 'Ocho', 'Catorce', 'Sinfecha']);
    assert.deepEqual(visibles("setFechaMax('30');"), ['Hoy', 'Tres', 'Cuatro', 'Siete', 'Ocho', 'Catorce', 'Treinta', 'Sinfecha']);
  });

  test('"Ocultar sin fecha" esconde solo las sin fecha', () => {
    const r = visibles('setSinFecha(true);');
    assert.ok(!r.includes('Sinfecha'));
    assert.equal(r.length, datos.length - 1);
  });

  test('ventana + ocultar sin fecha se combinan', () => {
    assert.deepEqual(visibles("setFechaMax('3'); setSinFecha(true);"), ['Hoy', 'Tres']);
  });

  test('se combina con el buscador de texto', () => {
    assert.deepEqual(visibles("setFechaMax('7'); setBuscar('tres');"), ['Tres']);
    assert.deepEqual(visibles("setFechaMax('3'); setBuscar('siete');"), []);
  });

  test('los contadores de pestañas y de resultados respetan el filtro de fecha', () => {
    const { ctx, elementos } = cargarPanel([]);
    vm.runInContext(`todas = ${JSON.stringify(datos)}; setFechaMax('3');`, ctx);
    assert.match(elementos['tabs'].innerHTML, /✨ Nuevas <span class="n">3<\/span>/);
    assert.match(elementos['contador'].textContent, /^3 resultado\(s\)/);
    vm.runInContext("setBuscar('tres');", ctx);
    assert.equal(elementos['contador'].textContent, '1 resultado(s) para "tres"');
  });

  test('sin filtros activos el contador queda vacío', () => {
    const { ctx, elementos } = cargarPanel([]);
    vm.runInContext(`todas = ${JSON.stringify(datos)}; render();`, ctx);
    assert.equal(elementos['contador'].textContent, '');
  });
});
