import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { Oferta, Estado } from './tipos';

// Guardamos todo en un simple archivo JSON. Nada de bases de datos ni Docker.
const DIR_DATA = path.join(process.cwd(), 'data');

// Cada perfil tiene su propio archivo de datos (así no se mezclan las listas).
//   rutaDatos()      → data/ofertas.json        (perfil por defecto)
//   rutaDatos('qa')  → data/ofertas.qa.json
function rutaDatos(perfil?: string): string {
  const archivo = perfil ? `ofertas.${perfil}.json` : 'ofertas.json';
  return path.join(DIR_DATA, archivo);
}

function asegurarDir(): void {
  if (!fs.existsSync(DIR_DATA)) fs.mkdirSync(DIR_DATA, { recursive: true });
}

// ID estable a partir de la fuente + URL, para detectar duplicados entre corridas.
export function generarId(fuente: string, url: string): string {
  return crypto.createHash('sha1').update(`${fuente}::${url}`).digest('hex').slice(0, 12);
}

// Huella de CONTENIDO (título + empresa, sin tildes/mayúsculas/símbolos), para
// detectar la MISMA oferta publicada en páginas distintas (misma chamba en
// GetOnBoard y en Trabajando = distinto id, pero misma huella → no duplicar).
export function claveContenido(titulo: string, empresa: string): string {
  const norm = (s: string) =>
    (s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '') // tildes
      // Fuera TODO lo que no sea letra o número, sin dejar espacio: así
      // "Acme S.A." y "ACME SA" quedan iguales (antes daban "acme s a" vs
      // "acme sa" y la misma empresa no se detectaba como duplicada).
      .replace(/[^a-z0-9]+/g, '');
  return `${norm(titulo)}|${norm(empresa)}`;
}

export function cargar(perfil?: string): Oferta[] {
  asegurarDir();
  const ruta = rutaDatos(perfil);
  if (!fs.existsSync(ruta)) return [];
  try {
    return JSON.parse(fs.readFileSync(ruta, 'utf8')) as Oferta[];
  } catch {
    return [];
  }
}

export function guardar(ofertas: Oferta[], perfil?: string): void {
  asegurarDir();
  fs.writeFileSync(rutaDatos(perfil), JSON.stringify(ofertas, null, 2), 'utf8');
}

// Ids de las ofertas guardadas que ya tienen fecha de publicación EXACTA. Trabajo.org lo usa
// para no pedir el detalle de lo que ya está resuelto (y sí el de lo guardado sin fecha o con
// fecha solo aproximada, p. ej. la inferida por el filtro de "último día": así se completa la real).
export function idsConFecha(perfil?: string): Set<string> {
  return new Set(cargar(perfil).filter((o) => o.publicada_en && !o.fecha_aproximada).map((o) => o.id));
}

// Completa la fecha de una oferta ya guardada con la que trae otra copia (misma oferta
// vista de nuevo, o la misma chamba en otra página). Solo llena si falta, o si la guardada
// es aproximada y la nueva es exacta; no toca estado, puntaje, visitada ni actualizada_en.
function completarFecha(guardada: Oferta, nueva: Oferta): boolean {
  if (!nueva.publicada_en) return false;
  const faltaba = !guardada.publicada_en;
  const mejora = !!guardada.fecha_aproximada && !nueva.fecha_aproximada;
  if (!faltaba && !mejora) return false;
  guardada.publicada_en = nueva.publicada_en;
  if (nueva.fecha_aproximada) guardada.fecha_aproximada = true;
  else delete guardada.fecha_aproximada;
  return true;
}

// Agrega solo las ofertas realmente nuevas. Descarta dos tipos:
//  - las ya vistas (mismo id = misma fuente+url, de una corrida anterior), y
//  - las repetidas de otra página (misma huella de contenido título+empresa).
// En ambos casos, si la guardada no tenía fecha de publicación (o la tenía aproximada) y
// la copia nueva sí, se le completa la fecha ("backfill"). Ojo: el filtro de `dias` de
// match.ts corre antes, así que una copia más vieja que el límite no llega hasta acá.
// Devuelve cuántas se agregaron, cuántas se saltaron por ser duplicado entre páginas y
// a cuántas ya guardadas se les completó la fecha.
export function agregarNuevas(
  nuevas: Oferta[],
  perfil?: string
): {
  agregadas: number;
  total: number;
  duplicadas: number;
  fechasCompletadas: number;
} {
  const actuales = cargar(perfil);
  const porId = new Map(actuales.map((o) => [o.id, o]));
  const porClave = new Map<string, Oferta>();
  for (const o of actuales) {
    const c = claveContenido(o.titulo, o.empresa);
    if (!porClave.has(c)) porClave.set(c, o);
  }
  // Copias nuevas ya aceptadas en esta corrida, por huella de contenido.
  const nuevasPorClave = new Map<string, Oferta>();
  const completadas = new Set<string>();

  const aAgregar: Oferta[] = [];
  let duplicadas = 0;
  for (const o of nuevas) {
    const guardada = porId.get(o.id);
    if (guardada) {
      // ya la teníamos (misma fuente+url): solo se le completa la fecha si corresponde.
      if (completarFecha(guardada, o)) completadas.add(guardada.id);
      continue;
    }
    const clave = claveContenido(o.titulo, o.empresa);
    const gemela = porClave.get(clave);
    const gemelaNueva = nuevasPorClave.get(clave);
    if (gemela || gemelaNueva) {
      duplicadas++; // misma oferta que otra ya guardada (o recién aceptada), pero en otra página.
      if (gemela && completarFecha(gemela, o)) completadas.add(gemela.id);
      // Si la copia aceptada en esta misma corrida no tenía fecha, la toma de esta.
      if (gemelaNueva) completarFecha(gemelaNueva, o);
      continue;
    }
    nuevasPorClave.set(clave, o);
    aAgregar.push(o);
  }

  const combinadas = [...actuales, ...aAgregar];
  guardar(combinadas, perfil);
  return { agregadas: aAgregar.length, total: combinadas.length, duplicadas, fechasCompletadas: completadas.size };
}

export function cambiarEstado(id: string, estado: Estado, perfil?: string): boolean {
  const ofertas = cargar(perfil);
  const oferta = ofertas.find((o) => o.id === id);
  if (!oferta) return false;
  oferta.estado = estado;
  // Al decidir (postular/descartar/volver), ya no está "pendiente de confirmar".
  oferta.visitada = false;
  oferta.actualizada_en = new Date().toISOString();
  guardar(ofertas, perfil);
  return true;
}

// Marca (o desmarca) que el usuario abrió la oferta, para luego preguntarle
// "¿postulaste?" al volver al panel.
export function marcarVisitada(id: string, visitada: boolean, perfil?: string): boolean {
  const ofertas = cargar(perfil);
  const oferta = ofertas.find((o) => o.id === id);
  if (!oferta) return false;
  oferta.visitada = visitada;
  guardar(ofertas, perfil);
  return true;
}
