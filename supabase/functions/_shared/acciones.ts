// Acciones de ESCRITURA del conector MCP. TypeScript PURO: sin APIs de Deno ni de Node y sin imports
// externos, para que lo usen tanto la Edge Function como los tests de Node.

const ESTADOS = ['nueva', 'guardada', 'postulada', 'descartada'];
const MAX_IDS = 50;

type Oferta = Record<string, unknown>;

// Mismas reglas que store.cambiarEstado (estado, visitada=false, actualizada_en), pero sobre copias:
// no muta la entrada. Los ids que no existen se devuelven aparte.
export function aplicarEstado(
  ofertas: Oferta[],
  ids: string[],
  estado: string,
  ahoraIso: string
): { cambiadas: Oferta[]; noEncontradas: string[] } {
  if (!ESTADOS.includes(estado)) throw new Error(`estado inválido "${estado}": usa nueva, guardada, postulada o descartada`);
  if (!Array.isArray(ids) || ids.length === 0) throw new Error('ids necesita al menos un id de oferta');
  if (ids.length > MAX_IDS) throw new Error(`ids admite como máximo ${MAX_IDS} ofertas por llamada`);
  if (ids.some((i) => typeof i !== 'string' || i === '')) throw new Error('cada id debe ser un texto no vacío');
  if (new Set(ids).size !== ids.length) throw new Error('ids tiene ids repetidos: cada id debe ser único');

  const porId = new Map(ofertas.map((o) => [String(o.id), o]));
  const cambiadas: Oferta[] = [];
  const noEncontradas: string[] = [];
  for (const id of ids) {
    const o = porId.get(id);
    if (!o) noEncontradas.push(id);
    else cambiadas.push({ ...o, estado, visitada: false, actualizada_en: ahoraIso });
  }
  return { cambiadas, noEncontradas };
}

// Reglas de src/perfilcli.ts (validarPerfilYaml) sobre un objeto ya leído del YAML.
export function validarPerfil(obj: unknown): void {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('El perfil debe ser un mapa YAML de clave: valor (está vacío o es texto/lista suelta).');
  }
  const mapa = obj as Record<string, unknown>;
  for (const clave of ['busquedas', 'skills', 'evitar']) {
    if (mapa[clave] !== undefined && !Array.isArray(mapa[clave])) {
      throw new Error(`En el perfil, "${clave}" debe ser una lista.`);
    }
  }
}

const lineas = (t: string) => t.split('\n').map((l) => l.trimEnd()).filter((l) => l !== '');
const plural = (n: number) => `${n} ${n === 1 ? 'línea' : 'líneas'}`;

// Resumen corto de lo que cambia (diferencia simple de conjuntos de líneas, sin orden).
export function resumenCambiosPerfil(anterior: string | null, nuevo: string): string {
  if (anterior === null) return `perfil nuevo (${plural(lineas(nuevo).length)})`;
  const antes = new Set(lineas(anterior));
  const ahora = new Set(lineas(nuevo));
  let mas = 0;
  let menos = 0;
  for (const l of ahora) if (!antes.has(l)) mas++;
  for (const l of antes) if (!ahora.has(l)) menos++;
  if (mas === 0 && menos === 0) return 'sin cambios en el contenido';
  return `+${plural(mas)}, −${plural(menos)}`;
}
