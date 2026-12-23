// Lee el argumento --perfil <nombre> (o --perfil=<nombre>, o -p <nombre>) de la
// línea de comandos. Sirve para tener perfiles separados tipo "por usuario":
// cada uno con su profile.<nombre>.yaml y su data/ofertas.<nombre>.json.
//
// Sin --perfil se devuelve undefined = el perfil por defecto (profile.yaml).
//
// Uso:  npm run buscar -- --perfil qa      → profile.qa.yaml
//       npm run panel  -- --perfil amigo   → data/ofertas.amigo.json

// Deja el nombre seguro para usarlo como parte de un nombre de archivo
// (solo minúsculas, números, guion y guion bajo; nada de rutas ni símbolos raros).
function sanear(nombre: string): string | undefined {
  const limpio = nombre.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return limpio || undefined;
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
// Debe ser un entero positivo; si no, se ignora (undefined = sin filtro).
//
// Uso:  npm run buscar -- --dias 7
export function diasArg(argv: string[] = process.argv.slice(2)): number | undefined {
  const aEntero = (texto?: string): number | undefined => {
    if (!texto || !/^\d+$/.test(texto.trim())) return undefined;
    const n = Number(texto);
    return n > 0 ? n : undefined;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dias') return aEntero(argv[i + 1]);
    if (a.startsWith('--dias=')) return aEntero(a.slice('--dias='.length));
  }
  return undefined;
}

// Días máximos efectivos: --dias de la línea de comandos manda sobre dias_maximos del perfil.
// undefined = sin filtro por fecha.
export function resolverDias(cli?: number, perfil?: number): number | undefined {
  return cli ?? perfil;
}
