import fs from 'fs';
import path from 'path';
import { Oferta } from '../tipos';
import { nombrePerfil } from '../args';
import { Almacen } from './puerto';

// Adaptador local: los mismos archivos de siempre.
//   perfil  → <base>/profile.yaml          | <base>/profile.<x>.yaml
//   ofertas → <base>/data/ofertas.json     | <base>/data/ofertas.<x>.json
export function rutasLocales(perfil?: string, dirBase: string = process.cwd()): { rutaPerfil: string; rutaOfertas: string } {
  const nombre = nombrePerfil(perfil); // rechaza un nombre dado que queda vacío al sanear
  return {
    rutaPerfil: path.join(dirBase, nombre ? `profile.${nombre}.yaml` : 'profile.yaml'),
    rutaOfertas: path.join(dirBase, 'data', nombre ? `ofertas.${nombre}.json` : 'ofertas.json'),
  };
}

export function crearAlmacenLocal(perfil?: string, dirBase: string = process.cwd()): Almacen {
  const { rutaPerfil, rutaOfertas } = rutasLocales(perfil, dirBase);

  // Escritura atómica: archivo temporal al lado y rename, para no dejar un JSON a medias.
  function escribirAtomico(ruta: string, contenido: string): void {
    fs.mkdirSync(path.dirname(ruta), { recursive: true });
    const tmp = `${ruta}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, contenido, 'utf8');
    fs.renameSync(tmp, ruta);
  }

  function leerOfertas(): Oferta[] {
    if (!fs.existsSync(rutaOfertas)) return [];
    // Si el JSON está roto lanza: mejor fallar que pisar la lista con una vacía.
    return JSON.parse(fs.readFileSync(rutaOfertas, 'utf8')) as Oferta[];
  }

  return {
    async leerPerfilYaml() {
      return fs.existsSync(rutaPerfil) ? fs.readFileSync(rutaPerfil, 'utf8') : null;
    },
    async guardarPerfilYaml(yaml) {
      // Si se reemplaza un perfil distinto, la copia anterior queda al lado (.bak).
      if (fs.existsSync(rutaPerfil) && fs.readFileSync(rutaPerfil, 'utf8') !== yaml) {
        fs.copyFileSync(rutaPerfil, `${rutaPerfil}.bak`);
      }
      escribirAtomico(rutaPerfil, yaml);
    },
    async listarPerfiles() {
      // profile.yaml → '' ; profile.<nombre>.yaml → nombre. Los .bak, .example y demás se ignoran.
      const nombres: string[] = [];
      for (const e of fs.readdirSync(dirBase, { withFileTypes: true })) {
        if (!e.isFile()) continue;
        const m = /^profile(?:\.([a-z0-9_-]{1,40}))?\.yaml$/.exec(e.name);
        if (!m) continue;
        const n = m[1] ?? '';
        if (n !== 'example') nombres.push(n);
      }
      return nombres.sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a < b ? -1 : a > b ? 1 : 0));
    },
    async cargarOfertas() {
      return leerOfertas();
    },
    async guardarOfertas(cambiadas) {
      if (cambiadas.length === 0) return;
      // Se relee justo antes de escribir, así no se pierde lo que otro proceso
      // (p. ej. el panel mientras corre una búsqueda) guardó en el intertanto.
      const actuales = leerOfertas();
      const pos = new Map(actuales.map((o, i) => [o.id, i]));
      for (const o of cambiadas) {
        const i = pos.get(o.id);
        if (i === undefined) {
          pos.set(o.id, actuales.length);
          actuales.push(o);
        } else {
          actuales[i] = o;
        }
      }
      escribirAtomico(rutaOfertas, JSON.stringify(actuales, null, 2));
    },
  };
}
