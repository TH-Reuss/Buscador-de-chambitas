// Lee el argumento --perfil <nombre> (o --perfil=<nombre>, o -p <nombre>) de la
// línea de comandos. Sirve para tener perfiles separados tipo "por usuario":
// cada uno con su profile.<nombre>.yaml y su data/ofertas.<nombre>.json.
//
// Sin --perfil se devuelve undefined = el perfil por defecto (profile.yaml).
//
// Uso:  npm run scrapear -- --perfil qa      → profile.qa.yaml
//       npm run panel  -- --perfil amigo   → data/ofertas.amigo.json

// Deja el nombre seguro para usarlo como parte de un nombre de archivo
// (solo minúsculas, números, guion y guion bajo; nada de rutas ni símbolos raros).
export function sanear(nombre: string): string | undefined {
  const limpio = nombre.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return limpio || undefined;
}

// Nombre de perfil listo para usar. Sin nombre (o solo espacios) → undefined (perfil por
// defecto). Un nombre que sí se dio pero queda vacío al sanear (ej. "!!!") es un error:
// caer en silencio al perfil por defecto podría tocar los datos equivocados.
export function nombrePerfil(perfil?: string): string | undefined {
  if (perfil === undefined || perfil.trim() === '') return undefined;
  const limpio = sanear(perfil);
  if (!limpio) {
    throw new Error(`El nombre de perfil "${perfil}" no es válido: usa letras, números, guion o guion bajo.`);
  }
  return limpio;
}

export function perfilArg(argv: string[] = process.argv.slice(2)): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--perfil' || a === '-p') {
      return argv[i + 1] ? sanear(argv[i + 1]) : undefined;
    }
    if (a.startsWith('--perfil=')) {
      return sanear(a.slice('--perfil='.length));
    }
  }
  return undefined;
}

// Lee --dias N (o --dias=N): solo ofertas publicadas hace N días o menos.
// Debe ser un entero positivo. Si el usuario lo pidió pero el valor no sirve, se devuelve
// un `error` (en vez de ignorarlo en silencio y buscar sin límite). Sin --dias → {}.
//
// Uso:  npm run scrapear -- --dias 7
export function leerDias(argv: string[] = process.argv.slice(2)): { dias?: number; error?: string } {
  const evaluar = (texto?: string): { dias?: number; error?: string } => {
    if (texto === undefined || texto.startsWith('--')) {
      return { error: '--dias debe ser un entero positivo (no indicaste un valor)' };
    }
    const limpio = texto.trim();
    const n = /^\d+$/.test(limpio) ? Number(limpio) : 0;
    return n > 0 ? { dias: n } : { error: `--dias debe ser un entero positivo (recibí "${texto}")` };
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dias') return evaluar(argv[i + 1]);
    if (a.startsWith('--dias=')) return evaluar(a.slice('--dias='.length));
  }
  return {};
}

// Días máximos efectivos: --dias de la línea de comandos manda sobre dias_maximos del perfil.
// undefined = sin filtro por fecha.
export function resolverDias(cli?: number, perfil?: number): number | undefined {
  return cli ?? perfil;
}

// Valor de una opción: "--horas 48" o "--horas=48". undefined si no está, no trae valor
// o lo que sigue es otra opción.
export function valorOpcion(argv: string[], nombre: string): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === nombre) {
      const v = argv[i + 1];
      return v === undefined || v.startsWith('--') ? undefined : v;
    }
    if (a.startsWith(`${nombre}=`)) return a.slice(nombre.length + 1);
  }
  return undefined;
}

export function tieneBandera(argv: string[], nombre: string): boolean {
  return argv.includes(nombre);
}
