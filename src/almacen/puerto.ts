import { Oferta } from '../tipos';

// Puerto de almacenamiento: dónde viven el perfil y las ofertas. La lógica de negocio
// (dedupe, estados, etc.) es pura y vive en store.ts; los adaptadores solo leen y escriben.
export interface Almacen {
  // YAML crudo del perfil, o null si todavía no existe.
  leerPerfilYaml(): Promise<string | null>;
  guardarPerfilYaml(yaml: string): Promise<void>;
  // Todas las ofertas guardadas ([] si aún no hay).
  cargarOfertas(): Promise<Oferta[]>;
  // Upsert por `id` de SOLO las ofertas dadas: reemplaza las que existen, agrega las nuevas
  // al final y deja intactas las demás.
  guardarOfertas(cambiadas: Oferta[]): Promise<void>;
  // Nombres de los perfiles que existen en este almacén ('' = el perfil por defecto), ordenados
  // con '' primero. No depende del perfil con el que se creó el almacén.
  listarPerfiles(): Promise<string[]>;
}
