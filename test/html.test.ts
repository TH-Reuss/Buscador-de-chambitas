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
  const script = html.match(/<script>([^]*)<\/script>/)![1];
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
