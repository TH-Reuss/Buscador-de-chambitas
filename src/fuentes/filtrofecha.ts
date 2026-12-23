import { elegirTramo } from '../fecha';

// Parámetro de URL de cada portal para "publicadas en los últimos N días".
// Los portales solo ofrecen tramos fijos: se pide el MÁS CHICO que cubra N días
// (el filtro local de match.ts recorta lo que sobre). Si N excede el mayor tramo
// (o no hay N) devuelve undefined: no se agrega ningún parámetro a la URL.

// LinkedIn: f_TPR=r<segundos> (1 día, 7 días, 30 días).
export function paramLinkedIn(dias?: number): string | undefined {
  const t = elegirTramo(dias, [1, 7, 30]);
  return t === undefined ? undefined : `r${t * 86400}`;
}

// Computrabajo: pubdate=<días> (1, 3, 7, 15, 30).
export function paramComputrabajo(dias?: number): string | undefined {
  const t = elegirTramo(dias, [1, 3, 7, 15, 30]);
  return t === undefined ? undefined : String(t);
}

// beBee: postedWithin=24h|3d|7d|14d|30d.
export function paramBeBee(dias?: number): string | undefined {
  const t = elegirTramo(dias, [1, 3, 7, 14, 30]);
  if (t === undefined) return undefined;
  return t === 1 ? '24h' : `${t}d`;
}

// Trabajo.org: fresh=<días> (1, 3, 7).
export function paramTrabajoOrg(dias?: number): string | undefined {
  const t = elegirTramo(dias, [1, 3, 7]);
  return t === undefined ? undefined : String(t);
}

// Laborum: filtro `dias_fecha_publicacion` en la RUTA del listado
// (`/empleos-<slug>-busqueda-<q>.html`). Tramos verificados en vivo: 3, 4, 5, 6, 7 y
// 15 días, y "1 mes" (se trata como 30). "1 día" y "30 días" devuelven 0 resultados,
// por eso 1-3 días piden "menor a 3 días".
export function paramLaborum(dias?: number): string | undefined {
  const t = elegirTramo(dias === undefined ? undefined : Math.max(dias, 3), [3, 4, 5, 6, 7, 15, 30]);
  if (t === undefined) return undefined;
  return t === 30 ? 'publicacion-menor-a-1-mes' : `publicacion-menor-a-${t}-dias`;
}
