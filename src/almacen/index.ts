import { Almacen } from './puerto';
import { crearAlmacenLocal } from './local';

export { Almacen } from './puerto';

// Punto único para obtener el almacén. Por ahora siempre es el local.
export function obtenerAlmacen(perfil?: string): Almacen {
  return crearAlmacenLocal(perfil);
}
