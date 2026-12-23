import { elegirTramo, hoyISO } from '../fecha';
import { OfertaCruda } from '../tipos';

// Parámetro de URL de cada portal para "publicadas en los últimos N días".
// Los portales solo ofrecen tramos fijos: se pide el MÁS CHICO que cubra N días
// (el filtro local de match.ts recorta lo que sobre). Si N excede el mayor tramo
// (o no hay N) devuelve undefined: no se agrega ningún parámetro a la URL.

// LinkedIn: f_TPR=r<segundos> (1 día, 7 días, 30 días).
export const tramoLinkedIn = (dias?: number) => elegirTramo(dias, [1, 7, 30]);
export function paramLinkedIn(dias?: number): string | undefined {
  const t = tramoLinkedIn(dias);
  return t === undefined ? undefined : `r${t * 86400}`;
}

// Computrabajo: pubdate=<días> (1, 3, 7, 15, 30).
export const tramoComputrabajo = (dias?: number) => elegirTramo(dias, [1, 3, 7, 15, 30]);
export function paramComputrabajo(dias?: number): string | undefined {
  const t = tramoComputrabajo(dias);
  return t === undefined ? undefined : String(t);
}

// beBee: postedWithin=24h|3d|7d|14d|30d.
export const tramoBeBee = (dias?: number) => elegirTramo(dias, [1, 3, 7, 14, 30]);
export function paramBeBee(dias?: number): string | undefined {
  const t = tramoBeBee(dias);
  if (t === undefined) return undefined;
  return t === 1 ? '24h' : `${t}d`;
}

// Trabajo.org: fresh=<días> (1, 3, 7).
export const tramoTrabajoOrg = (dias?: number) => elegirTramo(dias, [1, 3, 7]);
export function paramTrabajoOrg(dias?: number): string | undefined {
  const t = tramoTrabajoOrg(dias);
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

// Si el portal filtró por "último día" (tramo de 1 día) y ese filtro SÍ se aplicó a la
// petición que trajo estas ofertas, toda oferta que sigue sin fecha es de hoy como máximo
// 1 día atrás: se le asigna hoy (local) marcada como aproximada. Reglas:
//  - solo tramo de 1 día (con tramos mayores se quedan sin fecha: no se exagera la frescura);
//  - solo con `filtroAplicado` (no con el fallback sin filtrar, un click/HTTP fallido, anti-bot);
//  - nunca pisa una fecha ya extraída (exacta o aproximada).
// Devuelve cuántas ofertas recibieron fecha inferida.
export function inferirFechaPorTramo(
  ofertas: OfertaCruda[],
  tramoDias: number | undefined,
  filtroAplicado: boolean,
  ahora: Date = new Date()
): number {
  if (tramoDias !== 1 || !filtroAplicado) return 0;
  let n = 0;
  for (const o of ofertas) {
    if (o.publicada_en) continue;
    o.publicada_en = hoyISO(ahora);
    o.fecha_aproximada = true;
    n++;
  }
  return n;
}
