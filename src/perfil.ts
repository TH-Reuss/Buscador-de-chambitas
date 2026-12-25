import yaml from 'js-yaml';
import { Perfil } from './tipos';
import { obtenerAlmacen } from './almacen';

// dias_maximos debe ser un entero positivo; si no, se ignora (sin filtro por fecha).
export function normalizarDiasMaximos(valor: unknown): number | undefined {
  if (valor === undefined || valor === null || valor === '') return undefined;
  // Solo números o textos numéricos: `true` no debe convertirse en 1.
  const n = typeof valor === 'number' || typeof valor === 'string' ? Number(valor) : NaN;
  if (!Number.isInteger(n) || n <= 0) {
    console.warn(`⚠️  dias_maximos="${valor}" no es un entero positivo; se ignora.`);
    return undefined;
  }
  return n;
}

// Valida (suavemente) el texto YAML de un perfil y completa los valores por defecto.
export function parsearPerfil(texto: string): Perfil {
  const bruto = (yaml.load(texto) ?? {}) as Partial<Perfil>;

  return {
    nombre: bruto.nombre ?? 'Sin nombre',
    busquedas: bruto.busquedas ?? [],
    skills: bruto.skills ?? [],
    evitar: bruto.evitar ?? [],
    preferencias: {
      solo_remoto: bruto.preferencias?.solo_remoto ?? false,
      ubicaciones: bruto.preferencias?.ubicaciones ?? [],
    },
    puntaje_minimo: bruto.puntaje_minimo ?? 1,
    fuentes: bruto.fuentes ?? { getonboard: true },
    dias_maximos: normalizarDiasMaximos(bruto.dias_maximos),
  };
}

// Lee el perfil desde el almacén y lo valida.
//   cargarPerfil()        → profile.yaml
//   cargarPerfil('qa')    → profile.qa.yaml
export async function cargarPerfil(perfil?: string): Promise<Perfil> {
  const texto = await obtenerAlmacen(perfil).leerPerfilYaml();
  if (texto === null) {
    const archivo = perfil ? `profile.${perfil}.yaml` : 'profile.yaml';
    throw new Error(
      `No encontré ${archivo}. Copia profile.example.yaml a ${archivo} y edítalo.`
    );
  }
  return parsearPerfil(texto);
}
