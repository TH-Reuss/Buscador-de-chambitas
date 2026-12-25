// Filtro de ofertas del conector MCP. TypeScript PURO: sin APIs de Deno ni de Node y sin imports
// externos, para que lo usen tanto la Edge Function como los tests de Node.
// Replica las reglas de `npm run listar` (src/listar.ts), salvo la caída a la "última tanda":
// aquí, sin opción de fecha, se incluyen todas las fechas.

const ESTADOS = ['nueva', 'guardada', 'postulada', 'descartada'];
const LIMITE_POR_DEFECTO = 20;
const LIMITE_MAXIMO = 100;
const LARGO_DESCRIPCION = 300;

export interface OpcionesFiltro {
  estados?: string[]; // por defecto ['nueva']; 'todos' = todos los estados
  texto?: string; // todas las palabras, sin importar mayúsculas ni tildes
  fuentes?: string[];
  remoto?: boolean;
  min_puntaje?: number;
  publicadas_dias?: number; // 1 = hoy (día local)
  horas?: number; // por encontrada_en
  limite?: number; // por defecto 20, máximo 100
  ahora?: number; // ms; solo para tests
  zona?: string; // zona horaria para "hoy"; por defecto America/Santiago (el servidor corre en UTC)
}

export interface OfertaCompacta {
  id: string; // para cambiar_estado
  titulo: string;
  empresa: string;
  ubicacion: string;
  remoto: boolean;
  publicada_en?: string;
  fecha_aproximada?: boolean;
  fuente: string;
  puntaje: number;
  estado: string;
  url: string;
  descripcion: string;
}

export interface ResultadoFiltro {
  total: number;
  ofertas: OfertaCompacta[];
  resumen: string;
}

// Forma mínima que se lee de cada oferta guardada (columna `datos` de la tabla `ofertas`).
type Cruda = Record<string, unknown>;

const MS_DIA = 24 * 60 * 60 * 1000;

// Fecha "YYYY-MM-DD" de `ms` en la zona dada (no la del proceso: la Edge Function corre en UTC).
function fechaEnZona(ms: number, zona: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

// Días calendario desde la fecha ISO "YYYY-MM-DD" hasta `hoy` (otra "YYYY-MM-DD"), mínimo 0.
function diasDesde(iso: string, hoy: string): number {
  const utc = (f: string) => {
    const [a, m, d] = f.split('-').map(Number);
    return Date.UTC(a, m - 1, d);
  };
  return Math.max(0, Math.round((utc(hoy) - utc(iso)) / MS_DIA));
}

const normal = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const limpio = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

function validar(op: OpcionesFiltro): void {
  if (op.estados !== undefined) {
    if (!Array.isArray(op.estados) || op.estados.length === 0) throw new Error('estados debe ser una lista con al menos un estado');
    for (const e of op.estados) {
      if (e !== 'todos' && !ESTADOS.includes(e)) throw new Error(`estado inválido "${e}": usa nueva, guardada, postulada, descartada o todos`);
    }
  }
  if (op.texto !== undefined && (typeof op.texto !== 'string' || !op.texto.trim())) {
    throw new Error('texto necesita una o más palabras (ej. "laravel remoto")');
  }
  if (op.fuentes !== undefined && (!Array.isArray(op.fuentes) || op.fuentes.length === 0)) {
    throw new Error('fuentes debe ser una lista con al menos una fuente');
  }
  if (op.min_puntaje !== undefined && (typeof op.min_puntaje !== 'number' || !Number.isFinite(op.min_puntaje) || op.min_puntaje < 0)) {
    throw new Error('min_puntaje debe ser un número mayor o igual a 0');
  }
  if (op.publicadas_dias !== undefined && (!Number.isInteger(op.publicadas_dias) || op.publicadas_dias <= 0)) {
    throw new Error('publicadas_dias debe ser un entero positivo de días (1 = hoy)');
  }
  if (op.horas !== undefined && (typeof op.horas !== 'number' || !Number.isFinite(op.horas) || op.horas <= 0)) {
    throw new Error('horas debe ser un número positivo');
  }
  if (op.limite !== undefined && (!Number.isInteger(op.limite) || op.limite < 1 || op.limite > LIMITE_MAXIMO)) {
    throw new Error(`limite debe ser un entero entre 1 y ${LIMITE_MAXIMO}`);
  }
}

export function filtrarOfertas(ofertas: Cruda[], opciones: OpcionesFiltro = {}): ResultadoFiltro {
  validar(opciones);
  const ahoraMs = opciones.ahora ?? Date.now();
  const hoy = fechaEnZona(ahoraMs, opciones.zona ?? 'America/Santiago');
  const limite = opciones.limite ?? LIMITE_POR_DEFECTO;

  const pedidos = opciones.estados ?? ['nueva'];
  const estados = pedidos.includes('todos') ? ESTADOS : pedidos;
  const todosEstados = estados.length === ESTADOS.length;
  const pool = ofertas.filter((o) => estados.includes(String(o.estado)));

  let lista = pool;
  const filtros: string[] = [];
  let nota = '';
  if (opciones.publicadas_dias !== undefined) {
    const n = opciones.publicadas_dias;
    lista = lista.filter((o) => typeof o.publicada_en === 'string' && o.publicada_en !== '' && diasDesde(o.publicada_en, hoy) < n);
    filtros.push(n === 1 ? 'publicadas hoy' : `publicadas en los últimos ${n} días`);
    const sinFecha = pool.filter((o) => !o.publicada_en).length;
    if (sinFecha) nota = `; ${sinFecha} sin fecha de publicación no se incluyen`;
  }
  if (opciones.horas !== undefined) {
    const desde = ahoraMs - opciones.horas * 3600e3;
    lista = lista.filter((o) => Date.parse(String(o.encontrada_en)) >= desde);
    filtros.push(`encontradas en las últimas ${opciones.horas} h`);
  }
  const palabras = opciones.texto ? normal(opciones.texto).split(/\s+/).filter(Boolean) : [];
  if (palabras.length) {
    lista = lista.filter((o) => {
      const pajar = normal([o.titulo, o.empresa, o.descripcion, o.ubicacion].join(' '));
      return palabras.every((p) => pajar.includes(p));
    });
    filtros.push(`texto "${opciones.texto!.trim()}"`);
  }
  if (opciones.fuentes) {
    const fuentes = opciones.fuentes.map(normal);
    lista = lista.filter((o) => fuentes.includes(normal(o.fuente)));
    filtros.push(`fuente ${opciones.fuentes.join(', ')}`);
  }
  if (opciones.remoto) {
    lista = lista.filter((o) => o.remoto === true);
    filtros.push('remoto');
  }
  if (opciones.min_puntaje !== undefined) {
    const min = opciones.min_puntaje;
    lista = lista.filter((o) => Number(o.puntaje) >= min);
    filtros.push(`puntaje >= ${min}`);
  }

  const ordenada = [...lista].sort(
    (a, b) => Number(b.puntaje) - Number(a.puntaje) || String(b.publicada_en ?? '').localeCompare(String(a.publicada_en ?? ''))
  );
  const devueltas = ordenada.slice(0, limite).map((o): OfertaCompacta => {
    const c: OfertaCompacta = {
      id: String(o.id ?? ''),
      titulo: limpio(o.titulo, 200),
      empresa: limpio(o.empresa, 120),
      ubicacion: limpio(o.ubicacion, 120),
      remoto: o.remoto === true,
      publicada_en: typeof o.publicada_en === 'string' && o.publicada_en ? o.publicada_en : undefined,
      fuente: String(o.fuente ?? ''),
      puntaje: Number(o.puntaje) || 0,
      estado: String(o.estado ?? ''),
      url: String(o.url ?? ''),
      descripcion: limpio(o.descripcion, LARGO_DESCRIPCION),
    };
    if (o.fecha_aproximada === true) c.fecha_aproximada = true;
    return c;
  });

  const de = todosEstados ? 'todos los estados' : `estado "${estados.join(', ')}"`;
  const mostradas = devueltas.length < ordenada.length ? `, se muestran las ${devueltas.length} mejores` : '';
  const resumen =
    `${ordenada.length} ofertas${filtros.map((f) => ' · ' + f).join('')} ` +
    `(${ordenada.length} de ${pool.length} en ${de}${nota}${mostradas})`;
  return { total: ordenada.length, ofertas: devueltas, resumen };
}
