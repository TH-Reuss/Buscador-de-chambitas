import yaml from 'js-yaml';

// Portales de búsqueda: las fuentes que `buscar.ts` sabe consultar y su activación en el
// perfil (`fuentes:` en el YAML). Módulo puro: no toca disco ni red.

export interface Portal {
  clave: string;
  nombre: string;
  nota: string;
}

export interface EstadoPortal extends Portal {
  activo: boolean;
}

// Las claves deben coincidir EXACTO con `perfil.fuentes.<clave>` en buscar.ts.
export const PORTALES: Portal[] = [
  { clave: 'getonboard', nombre: 'Get on Board', nota: 'API pública, la fuente más confiable para perfiles tech.' },
  { clave: 'linkedin', nombre: 'LinkedIn', nota: 'Puede responder 429 (corta y guarda lo que alcanzó) y trae descripciones muy cortas.' },
  { clave: 'computrabajo', nombre: 'Computrabajo', nota: 'Muchos avisos; las descripciones del listado son cortas.' },
  { clave: 'laborum', nombre: 'Laborum', nota: 'Portal chileno del grupo Bumeran.' },
  { clave: 'bebee', nombre: 'beBee', nota: 'Agregador: se solapa con otros portales (se deduplica) pero trae descripciones largas.' },
  { clave: 'trabajando', nombre: 'Trabajando.com', nota: 'Portal chileno generalista.' },
  { clave: 'trabajoorg', nombre: 'Trabajo.org', nota: 'Agregador con muchísimas ofertas de todo Chile.' },
  { clave: 'chiletrabajos', nombre: 'ChileTrabajos', nota: 'Ignora la palabra clave: para perfiles tech aporta casi nada; útil solo para perfiles no técnicos.' },
];

const CLAVES = PORTALES.map((p) => p.clave);
const FIN_LINEA = /\r?\n$/;
const RE_BLOQUE = /^fuentes:[ \t]*(#.*)?$/;
const RE_FUENTES_OTRO = /^fuentes:/;
const RE_CLAVE = /^([ \t]+)([A-Za-z0-9_]+):/;

// Qué portales están activos en el YAML del perfil (lo que falta cuenta como apagado).
export function estadoPortales(perfilYaml: string): EstadoPortal[] {
  const bruto = (yaml.load(perfilYaml) ?? {}) as { fuentes?: Record<string, unknown> };
  const fuentes = bruto.fuentes && typeof bruto.fuentes === 'object' ? bruto.fuentes : {};
  return PORTALES.map((p) => ({ ...p, activo: fuentes[p.clave] === true }));
}

// Edita SOLO el bloque `fuentes:` del texto YAML y deja todo lo demás intacto (comentarios,
// líneas en blanco, orden). Reemplaza el valor de las claves que ya están (conservando su
// comentario en línea) y agrega las que faltan al final del bloque con su misma indentación.
// Sin bloque `fuentes:`, lo agrega al final del archivo.
// Decisión: el estilo flow (`fuentes: {}` o `fuentes: { a: true }`) NO se convierte; se
// rechaza con un error claro para no reescribir líneas que el usuario escribió a propósito.
export function actualizarFuentesYaml(texto: string, cambios: Record<string, boolean>): string {
  for (const [clave, valor] of Object.entries(cambios)) {
    if (!CLAVES.includes(clave)) throw new Error(`Portal desconocido: "${clave}". Los válidos son: ${CLAVES.join(', ')}.`);
    if (typeof valor !== 'boolean') throw new Error(`El valor de "${clave}" debe ser true o false.`);
  }

  const eol = texto.includes('\r\n') ? '\r\n' : '\n';
  const lineas = texto.split(/(?<=\n)/); // conserva el salto de línea de cada línea
  const sinEol = (l: string) => l.replace(FIN_LINEA, '');

  const ini = lineas.findIndex((l) => RE_FUENTES_OTRO.test(l));
  if (ini === -1) {
    const base = texto === '' || FIN_LINEA.test(texto) ? texto : texto + eol;
    const nuevas = Object.entries(cambios).map(([c, v]) => `  ${c}: ${v}${eol}`);
    return base + `fuentes:${eol}` + nuevas.join('');
  }
  if (!RE_BLOQUE.test(sinEol(lineas[ini]))) {
    throw new Error('El bloque "fuentes:" del perfil usa llaves ({ }) en una sola línea. Escríbelo en formato de bloque (una clave por línea, con sangría) para poder editarlo desde el panel.');
  }

  // El bloque termina en la primera línea no vacía que empieza en la columna 0.
  let fin = lineas.length;
  for (let i = ini + 1; i < lineas.length; i++) {
    const l = sinEol(lineas[i]);
    if (l.trim() !== '' && !/^[ \t]/.test(l)) {
      fin = i;
      break;
    }
  }

  const pendientes = new Map(Object.entries(cambios));
  let ultimaClave = ini;
  let sangria = '';
  for (let i = ini + 1; i < fin; i++) {
    const l = sinEol(lineas[i]);
    const m = RE_CLAVE.exec(l);
    if (!m) continue;
    ultimaClave = i;
    sangria = sangria || m[1];
    if (!pendientes.has(m[2])) continue;
    const nuevo = pendientes.get(m[2])!;
    pendientes.delete(m[2]);
    const resto = l.slice(m[0].length);
    const mv = /^([ \t]*)([^\s#]*)(.*)$/.exec(resto)!;
    lineas[i] = `${m[0]}${mv[1] || ' '}${nuevo}${mv[3]}${lineas[i].slice(l.length)}`;
  }

  if (pendientes.size > 0) {
    sangria = sangria || '  ';
    // Si la última línea del bloque no termina en salto de línea (fin de archivo), se lo damos.
    if (!FIN_LINEA.test(lineas[ultimaClave])) lineas[ultimaClave] += eol;
    const nuevas = [...pendientes].map(([c, v]) => `${sangria}${c}: ${v}${eol}`);
    lineas.splice(ultimaClave + 1, 0, ...nuevas);
  }
  return lineas.join('');
}
