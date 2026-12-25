import { obtenerAlmacen } from './almacen';
import { cargarEnv } from './env';
import { perfilArg, valorOpcion, tieneBandera } from './args';
import { Oferta } from './tipos';
import { diasDesde } from './fecha';

// Lista las ofertas en estado "nueva" como TSV compacto (para que lo lea un LLM o un script).
//   npm run listar -- [--horas N] [--todas] [--publicadas N] [--perfil X]
// Por defecto muestra las encontradas en las últimas 24 h; si no hay ninguna, la última tanda
// de búsqueda. --todas muestra todas las nuevas. --publicadas N filtra por fecha de PUBLICACIÓN
// (1 = hoy, día local; las sin fecha no entran). Solo lee; funciona en modo local y nube.

export interface OpcionesListar {
  horas: number;
  todas: boolean;
  publicadas?: number; // días, contando hoy
  ahora?: number; // ms; solo para los tests
}

export function leerOpcionesListar(argv: string[]): { horas: number; todas: boolean; publicadas?: number; error?: string } {
  const todas = tieneBandera(argv, '--todas');
  const pidioPub = argv.some((a) => a === '--publicadas' || a.startsWith('--publicadas='));
  let publicadas: number | undefined;
  if (pidioPub) {
    const crudoPub = valorOpcion(argv, '--publicadas');
    const n = crudoPub !== undefined && crudoPub.trim() !== '' ? Number(crudoPub) : NaN;
    if (!Number.isInteger(n) || n <= 0) {
      return { horas: 24, todas, error: `--publicadas debe ser un entero positivo de días (recibí ${crudoPub === undefined ? 'nada' : `"${crudoPub}"`})` };
    }
    publicadas = n;
  }
  const r = leerHoras(argv, todas);
  return publicadas === undefined ? r : { ...r, publicadas };
}

function leerHoras(argv: string[], todas: boolean): { horas: number; todas: boolean; error?: string } {
  const crudo = valorOpcion(argv, '--horas');
  const pidioHoras = argv.some((a) => a === '--horas' || a.startsWith('--horas='));
  if (!pidioHoras) return { horas: 24, todas };
  const horas = crudo !== undefined && crudo.trim() !== '' ? Number(crudo) : NaN;
  if (!Number.isFinite(horas) || horas <= 0) {
    return { horas: 24, todas, error: `--horas debe ser un número positivo (recibí ${crudo === undefined ? 'nada' : `"${crudo}"`})` };
  }
  return { horas, todas };
}

const limpio = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export function listarNuevas(ofertas: Oferta[], opts: OpcionesListar): string[] {
  const nuevas = ofertas.filter((o) => o.estado === 'nueva');
  let lista = nuevas;
  let ventana = 'todas las nuevas';
  let nota = '';
  if (opts.publicadas !== undefined) {
    const ahora = new Date(opts.ahora ?? Date.now());
    lista = nuevas.filter((o) => o.publicada_en && diasDesde(o.publicada_en, ahora) < opts.publicadas!);
    ventana = opts.publicadas === 1 ? 'publicadas hoy' : `publicadas en los últimos ${opts.publicadas} días`;
    const sinFecha = nuevas.filter((o) => !o.publicada_en).length;
    if (sinFecha) nota = `; ${sinFecha} sin fecha de publicación no se incluyen`;
  } else if (!opts.todas) {
    const desde = (opts.ahora ?? Date.now()) - opts.horas * 3600e3;
    lista = nuevas.filter((o) => Date.parse(o.encontrada_en) >= desde);
    ventana = `encontradas en las últimas ${opts.horas} h`;
    if (lista.length === 0 && nuevas.length > 0) {
      const ultima = Math.max(...nuevas.map((o) => Date.parse(o.encontrada_en) || 0));
      lista = nuevas.filter((o) => Date.parse(o.encontrada_en) >= ultima - 3600e3);
      ventana = `de la última búsqueda (${new Date(ultima).toISOString().slice(0, 16)})`;
    }
  }
  const ordenada = [...lista].sort(
    (a, b) => b.puntaje - a.puntaje || String(b.publicada_en ?? '').localeCompare(String(a.publicada_en ?? ''))
  );
  const lineas = [
    `# ${ordenada.length} ofertas ${ventana} (de ${nuevas.length} en estado "nueva"${nota})`,
    ['puntaje', 'titulo', 'empresa', 'ubicacion', 'remoto', 'publicada', 'fuente', 'coincidencias', 'url', 'descripcion'].join('\t'),
  ];
  for (const o of ordenada) {
    const pub = o.publicada_en ? o.publicada_en + (o.fecha_aproximada ? '~' : '') : '';
    lineas.push(
      [
        o.puntaje, limpio(o.titulo, 90), limpio(o.empresa, 40), limpio(o.ubicacion, 40), o.remoto ? 'si' : '',
        pub, o.fuente, (o.coincidencias || []).join(','), o.url, limpio(o.descripcion, 220),
      ].join('\t')
    );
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
  console.log(listarNuevas(ofertas, opts).join('\n'));
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`❌ ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}
