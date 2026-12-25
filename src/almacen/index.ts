import { Almacen } from './puerto';
import { crearAlmacenLocal } from './local';
import { crearAlmacenNube, ConfigNube } from './nube';

export { Almacen } from './puerto';
export { ConfigNube } from './nube';

export type ModoAlmacenamiento = 'local' | 'nube';

type Env = Record<string, string | undefined>;

// CHAMBITAS_ALMACENAMIENTO: sin definir o 'local' → archivos; 'nube' → Supabase.
export function leerModo(env: Env = process.env): ModoAlmacenamiento {
  const valor = (env.CHAMBITAS_ALMACENAMIENTO ?? '').trim().toLowerCase();
  if (valor === '' || valor === 'local') return 'local';
  if (valor === 'nube') return 'nube';
  throw new Error(`CHAMBITAS_ALMACENAMIENTO tiene un valor no válido. Valores válidos: local, nube (o déjala sin definir para usar local).`);
}

// Variables del modo nube. Los mensajes nombran las variables, nunca sus valores.
export function leerConfigNube(env: Env = process.env): ConfigNube {
  const url = (env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const key = (env.CHAMBITAS_SYNC_KEY ?? '').trim();
  const faltan = [url ? '' : 'SUPABASE_URL', key ? '' : 'CHAMBITAS_SYNC_KEY'].filter(Boolean);
  if (faltan.length > 0) {
    throw new Error(
      `El modo nube necesita estas variables de entorno (o en tu archivo .env): ${faltan.join(', ')}. ` +
        `Defínelas o usa CHAMBITAS_ALMACENAMIENTO=local.`
    );
  }
  return { url, key };
}

// Línea para mostrar al iniciar.
export function textoModo(env: Env = process.env): string {
  return leerModo(env) === 'nube' ? 'Almacenamiento: nube (Supabase)' : 'Almacenamiento: local (archivos)';
}

// Nombre corto del almacén activo, para confirmaciones ("local: archivos" / "nube: Supabase").
export function nombreModo(env: Env = process.env): string {
  return leerModo(env) === 'nube' ? 'nube: Supabase' : 'local: archivos';
}

// Punto único para obtener el almacén según el modo configurado.
export function obtenerAlmacen(perfil?: string, env: Env = process.env): Almacen {
  return leerModo(env) === 'nube' ? crearAlmacenNube(leerConfigNube(env), perfil) : crearAlmacenLocal(perfil);
}
