import { cargarPerfil } from './perfil';
import { perfilArg, leerDias, resolverDias } from './args';
import { puntuar, aOfertaGuardable } from './match';
import { agregarNuevas, idsConFecha } from './store';
import { obtenerAlmacen, textoModo } from './almacen';
import { cargarEnv } from './env';
import { OfertaCruda, Oferta } from './tipos';
import { scrapeGetOnBoard } from './fuentes/getonboard';
import { scrapeComputrabajo } from './fuentes/computrabajo';
import { scrapeChileTrabajos } from './fuentes/chiletrabajos';
import { scrapeTrabajando } from './fuentes/trabajando';
import { scrapeTrabajoOrg } from './fuentes/trabajoorg';
import { scrapeLaborum } from './fuentes/laborum';
import { scrapeBeBee } from './fuentes/bebee';
import { scrapeLinkedIn } from './fuentes/linkedin';

async function main() {
  cargarEnv();
  // --dias inválido: error explícito antes de scrapear (el usuario pidió un límite).
  const { dias: diasCli, error: errorDias } = leerDias();
  if (errorDias) {
    console.error(`❌ ${errorDias}`);
    process.exit(1);
  }
  const nombrePerfil = perfilArg();
  const perfil = await cargarPerfil(nombrePerfil);
  const almacen = obtenerAlmacen(nombrePerfil);
  console.log(`\n${textoModo()}`);
  // Se carga la lista UNA vez antes de scrapear: si está dañada (o la nube no responde) falla
  // ahora, no después de varios minutos de búsqueda.
  const guardadasAntes = await almacen.cargarOfertas();
  // --dias en la línea de comandos manda sobre dias_maximos del perfil.
  const dias = resolverDias(diasCli, perfil.dias_maximos);
  if (dias) perfil.dias_maximos = dias;
  console.log(`\n🔎 Buscando chambas para ${perfil.nombre}`);
  if (nombrePerfil) console.log(`   Perfil: ${nombrePerfil} (data/ofertas.${nombrePerfil}.json)`);
  console.log(`   Búsquedas: ${perfil.busquedas.join(', ')}`);
  if (dias) console.log(`   Solo ofertas publicadas hace ${dias} días o menos`);
  console.log();

  const crudas: OfertaCruda[] = [];

  // Cada fuente se activa/desactiva desde profile.yaml → fuentes.
  if (perfil.fuentes.getonboard) {
    console.log('→ GetOnBoard...');
    crudas.push(...(await scrapeGetOnBoard(perfil.busquedas, dias)));
  }
  if (perfil.fuentes.computrabajo) {
    console.log('→ Computrabajo...');
    crudas.push(...(await scrapeComputrabajo(perfil.busquedas, dias)));
  }
  if (perfil.fuentes.chiletrabajos) {
    console.log('→ ChileTrabajos...');
    crudas.push(...(await scrapeChileTrabajos(perfil.busquedas, dias)));
  }
  if (perfil.fuentes.trabajando) {
    console.log('→ Trabajando.com...');
    crudas.push(...(await scrapeTrabajando(perfil.busquedas, dias)));
  }
  if (perfil.fuentes.trabajoorg) {
    console.log('→ Trabajo.org...');
    // Se pide la fecha (detalle) de las ofertas nuevas y de las guardadas que aún no la tienen.
    crudas.push(...(await scrapeTrabajoOrg(perfil.busquedas, dias, idsConFecha(guardadasAntes))));
  }
  if (perfil.fuentes.laborum) {
    console.log('→ Laborum...');
    crudas.push(...(await scrapeLaborum(perfil.busquedas, dias)));
  }
  if (perfil.fuentes.bebee) {
    console.log('→ beBee...');
    crudas.push(...(await scrapeBeBee(perfil.busquedas, dias)));
  }
  if (perfil.fuentes.linkedin) {
    console.log('→ LinkedIn...');
    const ubic = perfil.preferencias.ubicaciones[0] ?? 'Chile';
    crudas.push(...(await scrapeLinkedIn(perfil.busquedas, ubic, dias)));
  }

  console.log(`\n📥 ${crudas.length} ofertas encontradas en total. Filtrando...`);

  // Puntuar y quedarnos solo con las que pasan el filtro.
  const aceptadas: Oferta[] = [];
  let descartadas = 0;
  for (const cruda of crudas) {
    const res = puntuar(cruda, perfil);
    if (res.aceptada) aceptadas.push(aOfertaGuardable(cruda, res));
    else descartadas++;
  }

  // Ordenar por puntaje (mejores primero) antes de guardar.
  aceptadas.sort((a, b) => b.puntaje - a.puntaje);

  // La lista se vuelve a leer para fusionar: el panel pudo cambiar estados mientras se
  // buscaba, y guardar encima de una copia vieja los pisaría.
  const { agregadas, total, duplicadas, fechasCompletadas, cambiadas } = agregarNuevas(
    await almacen.cargarOfertas(),
    aceptadas
  );
  await almacen.guardarOfertas(cambiadas);

  console.log(`\n✅ Listo:`);
  console.log(`   ${aceptadas.length} calzaron con tu perfil (${descartadas} descartadas por filtro)`);
  if (duplicadas > 0) {
    console.log(`   ${duplicadas} eran la misma oferta en otra página (no se repiten)`);
  }
  if (fechasCompletadas > 0) {
    console.log(`   ${fechasCompletadas} ofertas ya guardadas recibieron su fecha de publicación`);
  }
  console.log(`   ${agregadas} son NUEVAS (no las habías visto antes)`);
  console.log(`   ${total} ofertas en total en tu lista\n`);
  if (agregadas > 0) {
    console.log('👉 Abre el panel para revisarlas:  npm run panel\n');
  } else {
    console.log('   No hubo ofertas nuevas esta vez. Prueba de nuevo más tarde.\n');
  }
}

main().catch((e) => {
  console.error('\n❌ Error:', e.message);
  process.exit(1);
});
