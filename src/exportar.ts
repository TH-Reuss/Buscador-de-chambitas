import fs from 'fs';
import path from 'path';
import { obtenerAlmacen } from './almacen';
import { cargarEnv } from './env';
import { perfilArg } from './args';
import { Oferta } from './tipos';

// Genera un CSV que Excel (en español) abre directo en columnas.
// Usamos ';' como separador (el que espera el Excel en es-CL) y un BOM al inicio
// para que respete las tildes.

const COLUMNAS = ['N°', 'Título', 'Empresa', 'Fuente', 'Ubicación', 'Puntaje', 'Estado', '¿Postulaste? (SI/NO)', 'Link'];

// Escapa un campo para CSV: si tiene ; " o salto de línea, se encierra en comillas.
function campo(valor: string | number): string {
  const s = String(valor ?? '');
  if (/[;"\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function generarCsv(ofertas: Oferta[]): string {
  // No exportamos las descartadas (no sirven para postular).
  const utiles = ofertas
    .filter((o) => o.estado !== 'descartada')
    .sort((a, b) => b.puntaje - a.puntaje);

  const lineas = [COLUMNAS.join(';')];
  utiles.forEach((o, i) => {
    const yaPostulada = o.estado === 'postulada' ? 'SI' : '';
    lineas.push(
      [
        i + 1,
        campo(o.titulo),
        campo(o.empresa),
        o.fuente,
        campo(o.ubicacion),
        o.puntaje,
        o.estado,
        yaPostulada,
        campo(o.url),
      ].join(';')
    );
  });

  // BOM (﻿) para que Excel lea bien las tildes.
  return '﻿' + lineas.join('\r\n');
}

// Escribe el CSV en <dirBase>/data/ (creando la carpeta si falta: un checkout nuevo no la tiene).
export function escribirCsv(ofertas: Oferta[], perfil?: string, dirBase: string = process.cwd()): { ruta: string; cuantas: number } {
  const csv = generarCsv(ofertas);
  const nombre = perfil ? `ofertas.${perfil}.csv` : 'ofertas.csv';
  const ruta = path.join(dirBase, 'data', nombre);
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  fs.writeFileSync(ruta, csv, 'utf8');
  return { ruta, cuantas: csv.split('\r\n').length - 1 }; // menos la cabecera
}

// Uso por terminal:  npm run exportar   (o  -- --perfil juan)
async function main() {
  cargarEnv();
  const perfil = perfilArg();
  const ofertas = await obtenerAlmacen(perfil).cargarOfertas();
  const { ruta, cuantas } = escribirCsv(ofertas, perfil);
  console.log(`\n📊 Exportadas ${cuantas} ofertas a:`);
  console.log(`   ${ruta}`);
  console.log(`   Ábrelo con Excel (doble clic). Descartadas no se incluyen.\n`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error('\n❌ Error:', e.message);
    process.exit(1);
  });
}
