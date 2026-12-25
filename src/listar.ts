import { obtenerAlmacen } from './almacen';
import { cargarEnv } from './env';
import { perfilArg, valorOpcion, tieneBandera } from './args';
import { Oferta, Estado } from './tipos';
import { diasDesde } from './fecha';

// Lista ofertas como TSV compacto (para que lo lea un LLM o un script).
//   npm run listar -- [--estado nueva|guardada|postulada|descartada|todos] [--texto "palabras"]
//     [--fuente X] [--remoto] [--min-puntaje N] [--horas N] [--todas] [--publicadas N] [--perfil X]
// Sin filtros: ofertas en estado "nueva" encontradas en las últimas 24 h; si no hay ninguna, la
// última tanda de búsqueda. --todas muestra todas las fechas. --publicadas N filtra por fecha de
// PUBLICACIÓN (1 = hoy, día local; las sin fecha no entran).
// --estado, --fuente se pueden repetir o separar por comas. --texto exige TODAS las palabras
// (sin importar mayúsculas ni tildes) en titulo + empresa + descripcion + ubicacion.
// Regla de la ventana: las 24 h por defecto se aplican SOLO si no se pidió ningún filtro
// (estado/texto/fuente/remoto/min-puntaje) ni --horas ni --publicadas; con algún filtro y sin
// --horas/--publicadas se listan todas las fechas (si no, un filtro escondería resultados).
// Con un estado distinto de solo "nueva" se agrega la columna `estado` (después de puntaje).
// Solo lee; funciona en modo local y nube.

const ESTADOS: Estado[] = ['nueva', 'guardada', 'postulada', 'descartada'];

export interface OpcionesListar {
  horas: number;
  todas: boolean;
  publicadas?: number; // días, contando hoy
  estados?: Estado[]; // por defecto ["nueva"]
  texto?: string;
  fuentes?: string[];
  remoto?: boolean;
  minPuntaje?: number;
  ahora?: number; // ms; solo para los tests
}

type Leidas = Omit<OpcionesListar, 'ahora'> & { error?: string };

// Valores de una opción repetible (--x a,b --x=c). undefined = no se pidió.
function valoresOpcion(argv: string[], nombre: string): string[] | undefined {
  const crudos: (string | undefined)[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === nombre) {
      const v = argv[i + 1];
      crudos.push(v === undefined || v.startsWith('--') ? undefined : v);
    } else if (a.startsWith(`${nombre}=`)) crudos.push(a.slice(nombre.length + 1));
  }
  if (crudos.length === 0) return undefined;
  return crudos.flatMap((c) => (c ?? '').split(',').map((x) => x.trim()).filter(Boolean));
}

const pidio = (argv: string[], nombre: string) => argv.some((a) => a === nombre || a.startsWith(`${nombre}=`));

export function leerOpcionesListar(argv: string[]): Leidas {
  const todas = tieneBandera(argv, '--todas');
  let publicadas: number | undefined;
  if (pidio(argv, '--publicadas')) {
    const crudoPub = valorOpcion(argv, '--publicadas');
    const n = crudoPub !== undefined && crudoPub.trim() !== '' ? Number(crudoPub) : NaN;
    if (!Number.isInteger(n) || n <= 0) {
      return { horas: 24, todas, error: `--publicadas debe ser un entero positivo de días (recibí ${crudoPub === undefined ? 'nada' : `"${crudoPub}"`})` };
    }
    publicadas = n;
  }
  const r: Leidas = leerHoras(argv, todas);
  if (r.error) return r;
  if (publicadas !== undefined) r.publicadas = publicadas;

  if (pidio(argv, '--estado')) {
    const vals = valoresOpcion(argv, '--estado') ?? [];
    const set = new Set<Estado>();
    for (const v of vals.map((x) => x.toLowerCase())) {
      if (v === 'todos') ESTADOS.forEach((e) => set.add(e));
      else if ((ESTADOS as string[]).includes(v)) set.add(v as Estado);
      else return { ...r, error: `--estado inválido "${v}": usa nueva, guardada, postulada, descartada o todos` };
    }
    if (set.size === 0) return { ...r, error: '--estado necesita un valor: nueva, guardada, postulada, descartada o todos' };
    r.estados = ESTADOS.filter((e) => set.has(e));
  }
  if (pidio(argv, '--texto')) {
    const t = (valorOpcion(argv, '--texto') ?? '').trim();
    if (!t) return { ...r, error: '--texto necesita una o más palabras (ej. --texto "laravel remoto")' };
    r.texto = t;
  }
  if (pidio(argv, '--fuente')) {
    const f = valoresOpcion(argv, '--fuente') ?? [];
    if (f.length === 0) return { ...r, error: '--fuente necesita el nombre de una fuente (ej. --fuente getonboard)' };
    r.fuentes = f;
  }
  if (tieneBandera(argv, '--remoto')) r.remoto = true;
  if (pidio(argv, '--min-puntaje')) {
    const crudo = valorOpcion(argv, '--min-puntaje');
    const n = crudo !== undefined && /^\d+$/.test(crudo.trim()) ? Number(crudo.trim()) : NaN;
    if (!Number.isInteger(n)) {
      return { ...r, error: `--min-puntaje debe ser un entero mayor o igual a 0 (recibí ${crudo === undefined ? 'nada' : `"${crudo}"`})` };
    }
    r.minPuntaje = n;
  }
  const hayFiltro = r.estados || r.texto !== undefined || r.fuentes || r.remoto || r.minPuntaje !== undefined;
  if (hayFiltro && !pidio(argv, '--horas') && publicadas === undefined) r.todas = true;
  return r;
}

function leerHoras(argv: string[], todas: boolean): Leidas {
  const crudo = valorOpcion(argv, '--horas');
  if (!pidio(argv, '--horas')) return { horas: 24, todas };
  const horas = crudo !== undefined && crudo.trim() !== '' ? Number(crudo) : NaN;
  if (!Number.isFinite(horas) || horas <= 0) {
    return { horas: 24, todas, error: `--horas debe ser un número positivo (recibí ${crudo === undefined ? 'nada' : `"${crudo}"`})` };
  }
  return { horas, todas };
}

const normal = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const limpio = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export function listarOfertas(ofertas: Oferta[], opts: OpcionesListar): string[] {
  const estados = opts.estados ?? ['nueva'];
  const soloNueva = estados.length === 1 && estados[0] === 'nueva';
  const todosEstados = estados.length === ESTADOS.length;
  const pool = ofertas.filter((o) => estados.includes(o.estado));
  const palabras = opts.texto ? normal(opts.texto).split(/\s+/).filter(Boolean) : [];
  const fuentes = (opts.fuentes ?? []).map(normal);
  const hayFiltro = !soloNueva || palabras.length > 0 || fuentes.length > 0 || !!opts.remoto || opts.minPuntaje !== undefined;

  let lista = pool;
  let ventana = hayFiltro ? '' : 'todas las nuevas';
  let nota = '';
  if (opts.publicadas !== undefined) {
    const ahora = new Date(opts.ahora ?? Date.now());
    lista = pool.filter((o) => o.publicada_en && diasDesde(o.publicada_en, ahora) < opts.publicadas!);
    ventana = opts.publicadas === 1 ? 'publicadas hoy' : `publicadas en los últimos ${opts.publicadas} días`;
    const sinFecha = pool.filter((o) => !o.publicada_en).length;
    if (sinFecha) nota = `; ${sinFecha} sin fecha de publicación no se incluyen`;
  } else if (!opts.todas) {
    const desde = (opts.ahora ?? Date.now()) - opts.horas * 3600e3;
    lista = pool.filter((o) => Date.parse(o.encontrada_en) >= desde);
    ventana = `encontradas en las últimas ${opts.horas} h`;
    // La caída a la última tanda es solo para la consulta por defecto (sin filtros): con filtros, la
    // ventana pedida se respeta aunque quede vacía.
    if (!hayFiltro && lista.length === 0 && pool.length > 0) {
      const ultima = Math.max(...pool.map((o) => Date.parse(o.encontrada_en) || 0));
      lista = pool.filter((o) => Date.parse(o.encontrada_en) >= ultima - 3600e3);
      ventana = `de la última búsqueda (${new Date(ultima).toISOString().slice(0, 16)})`;
    }
  }
  if (palabras.length) {
    lista = lista.filter((o) => {
      const pajar = normal([o.titulo, o.empresa, o.descripcion, o.ubicacion].join(' '));
      return palabras.every((p) => pajar.includes(p));
    });
  }
  if (fuentes.length) lista = lista.filter((o) => fuentes.includes(normal(o.fuente)));
  if (opts.remoto) lista = lista.filter((o) => o.remoto);
  if (opts.minPuntaje !== undefined) lista = lista.filter((o) => o.puntaje >= opts.minPuntaje!);

  const ordenada = [...lista].sort(
    (a, b) => b.puntaje - a.puntaje || String(b.publicada_en ?? '').localeCompare(String(a.publicada_en ?? ''))
  );
  const filtros: string[] = [];
  if (!soloNueva) filtros.push(`estado ${todosEstados ? 'todos' : estados.join(', ')}`);
  if (palabras.length) filtros.push(`texto "${opts.texto!.trim()}"`);
  if (fuentes.length) filtros.push(`fuente ${opts.fuentes!.join(', ')}`);
  if (opts.remoto) filtros.push('remoto');
  if (opts.minPuntaje !== undefined) filtros.push(`min-puntaje ${opts.minPuntaje}`);
  const de = todosEstados ? 'todos los estados' : `estado "${estados.join(', ')}"`;
  const columnas = ['puntaje', 'titulo', 'empresa', 'ubicacion', 'remoto', 'publicada', 'fuente', 'coincidencias', 'url', 'descripcion'];
  if (!soloNueva) columnas.splice(1, 0, 'estado');
  const lineas = [
    `# ${ordenada.length} ofertas${ventana ? ' ' + ventana : ''}${filtros.map((f) => ' · ' + f).join('')} (de ${pool.length} en ${de}${nota})`,
    columnas.join('\t'),
  ];
  for (const o of ordenada) {
    const pub = o.publicada_en ? o.publicada_en + (o.fecha_aproximada ? '~' : '') : '';
    const campos: (string | number)[] = [
      o.puntaje, limpio(o.titulo, 90), limpio(o.empresa, 40), limpio(o.ubicacion, 40), o.remoto ? 'si' : '',
      pub, o.fuente, (o.coincidencias || []).join(','), o.url, limpio(o.descripcion, 220),
    ];
    if (!soloNueva) campos.splice(1, 0, o.estado);
    lineas.push(campos.join('\t'));
  }
  return lineas;
}

async function main() {
  cargarEnv();
  const argv = process.argv.slice(2);
  const { error, ...opts } = leerOpcionesListar(argv);
  if (error) {
    console.error(`❌ ${error}`);
    process.exit(1);
  }
  const ofertas = await obtenerAlmacen(perfilArg(argv)).cargarOfertas();
  console.log(listarOfertas(ofertas, opts).join('\n'));
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`❌ ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}
