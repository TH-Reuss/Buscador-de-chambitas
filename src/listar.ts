import { obtenerAlmacen } from './almacen';
import { cargarEnv } from './env';
import { perfilArg, valorOpcion, tieneBandera } from './args';
import { Oferta } from './tipos';

// Lista las ofertas en estado "nueva" como TSV compacto (para que lo lea un LLM o un script).
//   npm run listar -- [--horas N] [--todas] [--perfil X]
// Por defecto muestra las encontradas en las últimas 24 h; si no hay ninguna, la última tanda
// de búsqueda. --todas muestra todas las nuevas. Solo lee; funciona en modo local y nube.

export interface OpcionesListar {
  horas: number;
  todas: boolean;
  ahora?: number; // ms; solo para los tests
}

export function leerOpcionesListar(argv: string[]): { horas: number; todas: boolean; error?: string } {
  const todas = tieneBandera(argv, '--todas');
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
  if (!opts.todas) {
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
    `# ${ordenada.length} ofertas ${ventana} (de ${nuevas.length} en estado "nueva")`,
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
