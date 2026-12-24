import fs from 'fs';
import path from 'path';

export interface OpcionesEnv {
  dir?: string; // carpeta donde buscar el .env (por defecto, la actual)
  cargar?: (ruta: string) => void; // por defecto, process.loadEnvFile
  avisar?: (msg: string) => void;
}

// Carga el archivo .env (si existe) a process.env. Necesita Node 20.12+; en
// Node 18 simplemente no hace nada y las variables se exportan a mano.
// No pisa variables que ya estén definidas. Nunca lanza error, pero si el .env
// existe y no se pudo leer lo avisa (si no, el error parecería "faltan variables").
export function cargarEnv(opts: OpcionesEnv = {}): void {
  const avisar = opts.avisar ?? ((m: string) => console.warn(m));
  const nativo = (process as any).loadEnvFile as ((ruta?: string) => void) | undefined;
  const cargar = opts.cargar ?? (typeof nativo === 'function' ? (ruta: string) => nativo.call(process, ruta) : undefined);
  const ruta = path.join(opts.dir ?? process.cwd(), '.env');
  if (!cargar || !fs.existsSync(ruta)) return;
  try {
    cargar(ruta);
  } catch (e) {
    avisar(`⚠️  No pude leer .env: ${e instanceof Error ? e.message : e}`);
  }
}
