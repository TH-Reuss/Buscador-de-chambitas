# CLAUDE.md — Contexto del proyecto para Claude

> Este archivo lo lee Claude Code automáticamente al abrir el proyecto.
> Sirve para que, en cualquier PC, entienda de una qué es esto y cómo trabajar.
> (Está en español porque el dueño trabaja en español.)

## Qué es este proyecto

**Buscador de Chambitas**: herramienta personal de línea de comandos para buscar
ofertas de empleo en varias páginas, filtrarlas por palabras clave según un perfil,
y llevar registro de a cuáles ya se postuló. Es para uso propio del dueño y de
amigos, no un producto comercial.

**Dueño:** Matías Pino. Ingeniero Civil Informático, Full Stack, en Chile. Stack real
(según su CV): PHP/Laravel, JavaScript, TypeScript, Node.js, Java, Python, MySQL,
PostgreSQL, HTML/CSS, Docker, Git, Scrum, APIs REST. (NO React.) Busca cargos
Backend / Full Stack, remoto o en Santiago; Concepción/Biobío también le sirve. Habla en español, estilo relajado ("bro", "hermano").
Prefiere que le expliquen las cosas y a veces quiere aprender a hacerlas él mismo
(ej. los comandos de Git) en vez de que se los haga automáticamente.

## Principios de diseño (IMPORTANTES — no romper esto)

Este proyecto nació de un plan sobre-diseñado (Clean Architecture + PostgreSQL +
Docker + API de Claude para scoring). **Se descartó a propósito por complejo.** Las
reglas ahora son:

- ❌ **SIN APIs de pago / SIN IA.** El matching es por palabras clave local. Nunca
  reintroducir `@anthropic-ai/sdk`, OpenAI, ni pedir API keys.
- ❌ **SIN base de datos.** Todo se guarda en `data/ofertas.json` (un archivo).
- ❌ **SIN Docker.**
- ❌ **SIN descargar navegador.** Playwright usa el Edge/Chrome ya instalado vía
  `channel` (msedge → chrome → chromium como fallback).
- ✅ Todo debe **correr fácil en Windows** con solo Node instalado. Simplicidad > todo.
- ✅ Config del usuario en español, sin tocar código (`profile.yaml`).

Si alguna vez se propone "mejorar" con IA, DB o Docker: **confirmar primero**, porque
va contra la decisión explícita del dueño.

## Cómo se usa

- `npm run scrapear` → scrapea las fuentes, filtra por perfil, guarda las ofertas
  nuevas en `data/ofertas.json`.
- `npm run panel` → levanta un servidor HTTP local (puerto 4321) y abre una página
  web con las ofertas y botones Postular / Guardar / Descartar. El panel tiene
  buscador de texto y botón "⬇ Excel" (endpoint `/api/exportar`).
- `npm run exportar` → genera `data/ofertas.csv` (separador `;` + BOM para Excel es-CL,
  columnas N°/Título/Empresa/Fuente/Ubicación/Puntaje/Estado/¿Postulaste?/Link; sin
  descartadas). Código en `src/exportar.ts` (`generarCsv()`, reusado por el panel).

Config en `profile.yaml` (copiar desde `profile.example.yaml` la primera vez).

### Perfiles múltiples (tipo "por usuario")

Se puede tener más de un perfil, cada uno con su **propia lista de ofertas** (no se
mezclan). Se elige con `--perfil <nombre>`:

- `npm run scrapear` → `profile.yaml` + `data/ofertas.json` (el default).
- `npm run scrapear -- --perfil qa` → `profile.qa.yaml` + `data/ofertas.qa.json`.
- `npm run panel -- --perfil qa` → sirve solo esa lista.

El parseo del argumento vive en `src/args.ts` (`perfilArg()`), y tanto `perfil.ts`
como `store.ts` reciben el nombre para armar la ruta del archivo. El nombre se
sanea a `[a-z0-9_-]` (no se aceptan rutas ni símbolos raros). El panel corre en el
puerto fijo 4321, así que se usa **un panel a la vez** (no dos perfiles en paralelo).

## Estructura del código (`src/`)

- `buscar.ts` — orquestador de `npm run scrapear`. Corre las fuentes activas, filtra, guarda.
- `panel.ts` — servidor HTTP local del panel; endpoints `/`, `/api/ofertas`, `/api/accion`.
- `html.ts` — genera el HTML del panel (todo inline, sin dependencias externas).
  Las pestañas se definen en `VISTAS`, cada una con un predicado `ok(oferta)` (no
  es un simple filtro por `estado`): las ofertas `nueva` se parten en **✨ Nuevas**
  (`puntaje >= UMBRAL_BUENAS`, hoy 3) y **📋 Otras nuevas** (el resto). Así no se
  descarta nada al buscar y la lista principal queda revisable. Hay un selector de
  orden (mejor calce / más recientes / título / empresa); en Postuladas "más
  recientes" usa `actualizada_en` (cuándo postuló), en el resto `encontrada_en`.
  También filtra por fecha de publicación en el cliente (select "Publicadas: ..." +
  checkbox "Ocultar sin fecha", `pasaFecha()`/`diasPublicada()`, mismo día local que
  `textoPublicacion`): se combina con pestañas y buscador, y los conteos de las
  pestañas y el contador de resultados respetan el filtro de fecha (no el de texto).
  Por defecto "cualquier fecha" y las sin fecha se muestran (regla de no descartar).
- `perfil.ts` — carga y valida `profile.yaml`. `dias_maximos` es opcional (entero
  positivo; si es inválido se ignora con aviso).
- `fecha.ts` — funciones puras de fechas (con "ahora" inyectable para tests): parsea
  texto relativo en español ("Hace 2 días", "Ayer", "Publicada hoy", "Actualizado hace
  más de 15 días" = N+1 días), ISO, unix y dd-mm-yyyy; `diasDesde()` y `elegirTramo()`.
  Fechas como texto ISO `YYYY-MM-DD` en hora local.
- `match.ts` — el filtrado/scoring por palabras clave (sin IA). 3 filtros: `evitar`,
  `solo_remoto`, `puntaje_minimo`, más el filtro de fecha (`dias_maximos`, ver abajo). En título las skills valen 2, en cuerpo 1.
  Las `skills` del perfil incluyen a propósito palabras de ROL (Desarrollador,
  Full Stack, Backend, Programador...), no solo tecnologías: muchos portales
  (Laborum, Computrabajo) muestran un resumen corto sin stack, y un aviso perfecto
  como "Desarrollador Full Stack Junior" sacaba 0 puntos y se botaba. Con las
  palabras de rol pasó de botar 48 de 90 a botar 0.
  **Cuidado con skills de 2-3 letras o que sean palabras comunes en español.**
  Ejemplo medido: poner `TI` daba 136 matches sobre 2.412 ofertas, pero 107 eran el
  pronombre "ti" ("este desafío es para ti"), no informática. Para esos casos usar
  la forma compuesta (`Soporte TI`, `Ingeniero TI`), que es inequívoca. El matcher
  soporta frases de varias palabras.
  **`evitar` mira SOLO el título del cargo** (a propósito): cuando revisaba todo el
  aviso botaba chambas buenas ("Desarrollador Back-end Junior") solo porque la
  descripción mencionaba de pasada "el área comercial". No volver a aplicarlo al cuerpo.
- `store.ts` — lee/escribe `data/ofertas.json`. El ID de cada oferta es un hash
  `sha1(fuente + url)`; una oferta es "nueva" si su ID no está aún en el archivo.
  Además hace **dedupe entre páginas**: `claveContenido()` = `título + empresa`
  normalizados (sin tildes/mayúsculas/símbolos); si esa huella ya existe, no se
  agrega aunque venga de otra fuente (la misma chamba en GetOnBoard y Trabajando
  se guarda una sola vez). Es dedupe hacia adelante: no borra lo ya guardado.
  **Backfill de fecha:** si una oferta ya guardada no tiene `publicada_en` (o la tiene
  `fecha_aproximada` y la nueva es exacta), `agregarNuevas()` la completa cuando una búsqueda
  la vuelve a traer (mismo id) o trae su duplicado de otra página (misma huella), y devuelve
  `fechasCompletadas`. No toca estado, puntaje, visitada ni `actualizada_en`. Limitación: el
  filtro de `dias` de `match.ts` corre ANTES del store, así que copias más viejas que el
  límite no llegan al backfill; y solo se completa lo que la búsqueda vuelve a encontrar.
- `tipos.ts` — tipos compartidos.

- `fuentes/` — un scraper por página:
  - `getonboard.ts` — API pública JSON gratis. La más confiable.
    Pide `expand=["company","location_cities"]`: sin expandir las ciudades la API solo manda
    ids, y `location_cities` viene como relación `{data: [...]}` (a veces vacía). La ubicación
    sale de `ubicacionDesde()` (ciudades → si no países, + "Remoto"); `textoDesde()` nunca
    devuelve "[object Object]". Ojo: `remote_modality: "no_remote"` contiene "remote" (`esRemoto()`).
  - `computrabajo.ts` — Playwright (selector `article.box_offer`). **Pagina** con `?p=2,3...`
    hasta `MAX_PAGINAS` (5 = ~100 por término) reusando UN navegador para todas las
    búsquedas. Sin paginar traía solo 20 por término y se perdía casi todo (una
    búsqueda como "desarrollador" tiene cientos de resultados).
    Dominio: usar el canónico `www.computrabajo.cl` (NO `cl.computrabajo.com` ni
    `www.computrabajo.com` fijos: cuál sirve depende de la red del usuario, y un host
    fijo da 404 en algunas). Los links de oferta se guardan sobre `.cl` y sin el
    fragmento `#lc=...`.
  - `chiletrabajos.ts` — Playwright. URL de búsqueda: `/encuentra-un-empleo?2=<q>` (la del
    formulario del sitio; el parámetro se llama literalmente `2`). NO usar `/empleos?q=`:
    responde 200 con 30 avisos pero ignora la palabra clave, y así se perdían ofertas buenas
    sin ningún aviso. **Pagina** de a 30 con el desplazamiento en la ruta
    (`/encuentra-un-empleo/30?2=<q>`), hasta `MAX_PAGINAS` (4 = ~120 por término), con un solo
    navegador. Card: título/link en `h2.title a`, empresa+ciudad en el primer `h3.meta`, fecha
    ("30 de Diciembre de 2026") en el `h3.meta` con el ícono `.fa-calendar`. El sitio corta los
    títulos largos con "…" y ahí se perdían skills (y palabras de `evitar`): `completarTitulo()`
    recupera el resto desde el slug de la URL.
  - `trabajando.ts` — Playwright. El sitio es Nuxt (ofertas renderizadas por JS),
    selector `div.result-box-container` (título en `h2 a`, empresa `.type`,
    ubicación `.location`, descripción `.description`). Busca en
    `/trabajo-empleo/<slug>`.
  - `trabajoorg.ts` — Playwright. Agregador `cl.trabajo.org` con muchísimas ofertas
    de todo Chile (lo que Google muestra en su widget). Navegar directo a la URL de
    resultados lo BLOQUEA (anti-bot); hay que **buscar vía formulario** (`sKeyword` +
    Enter) reusando un solo navegador para todas las búsquedas. Card: `li.job-item`
    con `data-url` (link), `h3` (título) y spans (ubicación/empresa/jornada).
  - `laborum.ts` — Playwright. Laborum (grupo Bumeran). Sus clases CSS son hashes de
    styled-components (`sc-gnEqpY`) que cambian en cada despliegue: NO anclarse a
    clases, sino a los links `/empleos/<slug>-<id>.html`. La tarjeta se lee por sus
    líneas de texto ([fecha, título, empresa, "Ciudad, Región", modalidad]); hay que
    filtrar badges ("Nuevo", "Destacado") o se cuelan como título. Pagina `?page=N`.
  - `bebee.ts` — Playwright. AGREGADOR (junta avisos de Laborum y otros portales),
    así que se solapa con las demás fuentes; el dedupe de `store.ts` lo maneja.
    Ventaja: trae descripción larga (~300 chars) en el listado, mucho mejor que
    Computrabajo (118) o LinkedIn (43), así que matchea más skills. Links de oferta
    llevan el marcador `--ss-cl-`. Pagina con `&page=N` (`&p=N` NO sirve, repite la 1).
    La tarjeta a veces viene SIN ciudad, y ahí la empresa se colaba como ubicación:
    por eso se detecta si la 2ª línea es un lugar chileno antes de asignarla.
  - `linkedin.ts` — endpoint público `jobs-guest` vía fetch (sin login). **Pagina**
    `start=0,25,50...` hasta `MAX_PAGINAS` (4 = ~100 por término). Si LinkedIn tira
    429, guarda lo que alcanzó y corta (no insiste). NUNCA usar login/credenciales:
    LinkedIn banea cuentas automatizadas (el dueño lo ofreció; se rechazó a propósito).
    Las descripciones vienen "peladas" (solo título), por eso muchas se filtran.
  - `navegador.ts` — helper que abre Edge/Chrome instalado.

### Filtro por fecha de publicación

`dias_maximos` (perfil) o `--dias N` (CLI, manda sobre el perfil; `leerDias()` en
`args.ts`, un valor inválido es error y `buscar` sale con código 1) → `buscar.ts` lo pasa a cada scraper (`dias?: number`) y lo deja en
`perfil.dias_maximos` para `match.ts`. Sin ninguno, el comportamiento es idéntico al
anterior. Las ofertas guardan `publicada_en` (ISO) y `fecha_aproximada?`.
- Filtro local (`match.ts`): descarta solo ofertas CON `publicada_en` más vieja que el
  límite; **las sin fecha nunca se descartan**.
- Filtro por URL (`fuentes/filtrofecha.ts`): regla de tramos = el tramo MÁS CHICO >= N;
  si N supera el mayor tramo, sin filtro en la URL. LinkedIn `f_TPR=r86400|r604800|r2592000`,
  Computrabajo `pubdate=1|3|7|15|30`, beBee `postedWithin=24h|3d|7d|14d|30d`,
  Trabajo.org `fresh=1|3|7`, Laborum slug en la RUTA (`paramLaborum`):
  `/empleos-publicacion-menor-a-<3|4|5|6|7|15>-dias-busqueda-<q>.html` o
  `publicacion-menor-a-1-mes` (=30); "1 dia" y "30-dias" devuelven 0, por eso 1-3 → 3.
  Con paginación: `...-busqueda-<q>.html?page=N` (verificado en vivo; `urlListado()`).
- Fecha por fuente: GetOnBoard `published_at` (unix); ChileTrabajos texto largo en español (`parseFechaLarga()`); LinkedIn y beBee `time[datetime]`
  (el texto puede venir vacío); Computrabajo texto relativo en `p.fs13.fc_aux`;
  Trabajando `.date` dentro de `.result-box-container`; Trabajo.org lee `datePosted` del JSON-LD `JobPosting` en el DETALLE de cada oferta nueva (`fechaDesdeDetalle()`);
  Laborum "Actualizado ..." = fecha APROXIMADA (`fecha_aproximada: true`); "Publicado/Publicada ..."
  (tarjetas con filtro de URL) = fecha real (`esFechaAproximada()`).
- `fecha.ts`: ISO con hora y zona (`...T02:00:00Z`) se convierte al día calendario LOCAL;
  sin zona se toma la fecha tal cual. Textos relativos aceptan "un/una" ("hace un día").
  Los tests fijan `process.env.TZ = 'America/Santiago'` para ser deterministas.
- Trabajo.org: ir directo a `?fresh=N` da 429 (anti-bot); funciona disparando el click
  (por JS, la píldora está oculta) del link `a.results-filter-pill` tras buscar por formulario.
  Vuelve a los resultados sin filtrar (con aviso) SOLO si falló el click/navegación, hubo HTTP >= 400
  o la página vacía no trae el texto "Ahora no hay ofertas de ..." (anti-bot). Con ese texto es un
  "sin resultados" legítimo (verificado en vivo con `fresh=1`): se devuelve [] y se respeta la ventana
  (`elegirResultados()`, `paginaSinResultados()`). `completarFechas()` recibe `pedirDetalle`/`esperar`
  inyectados para probarlo sin red.
- Trabajo.org, fechas: las tarjetas no traen fecha. Solo para ofertas sin fecha (`buscar.ts`
  pasa `idsConFecha()`: ids guardados que YA tienen fecha, así también se piden las guardadas sin fecha), se hace `fetch` del detalle desde la página de resultados, de a una,
  con pausa de 2 s y tope `MAX_DETALLES` (30) por corrida. Ante 429/no-200/anti-bot/timeout se corta
  y el resto queda sin fecha (nunca se descarta). Se hace siempre (no solo con `--dias`) porque la fecha se ve en el panel.
  Limitación: ofertas descartadas por el perfil o duplicadas por contenido no se guardan, así que se re-piden en cada corrida (cuentan para el tope).
- Fecha inferida por "último día" (`inferirFechaPorTramo()` en `filtrofecha.ts`): si el tramo
  del filtro es exactamente 1 día (`--dias 1`: LinkedIn `r86400`, Computrabajo `pubdate=1`, beBee
  `24h`, Trabajo.org `fresh=1`) y el filtro SÍ se aplicó a la petición que trajo la oferta, las que
  siguen sin `publicada_en` reciben hoy (local) con `fecha_aproximada: true`. Aplicado = LinkedIn
  respuesta OK con f_TPR; Computrabajo/beBee URL con el parámetro y HTTP < 400; Trabajo.org solo la
  rama filtrada de `elegirResultados` (no el fallback), y se infiere DESPUÉS de leer los detalles.
  Límites: nunca pisa una fecha extraída; no con tramos > 1 día; no en GetOnBoard/Trabajando (sin
  filtro del portal) ni Laborum (mínimo 3 días). `idsConFecha()` ignora fechas aproximadas, así
  Trabajo.org vuelve a pedir la fecha exacta, y el store reemplaza aproximada por exacta.
- El HTML crudo puede traer espacios dobles ("Hace  2  días"): el parser normaliza.
- En los scrapers con navegador, el texto de fecha se lee dentro de `$$eval` y se
  interpreta fuera (el código del navegador no puede importar `fecha.ts`).

## Estados de una oferta

`nueva` → `guardada` / `postulada` / `descartada`. Nunca se borran del archivo; solo
cambia el campo `estado`. Por eso lo postulado/descartado no reaparece en "Nuevas" ni
se re-agrega en la próxima búsqueda (su ID ya existe).

## Cosas frágiles / gotchas

- Los scrapers con navegador dependen del HTML de cada sitio. Si un sitio cambia su
  diseño, su scraper deja de traer ofertas (devuelve `[]` y avisa, no rompe el resto).
  Se arregla ajustando selectores en `src/fuentes/<sitio>.ts`.
- `data/ofertas.json` y `profile.yaml` están en `.gitignore` (datos personales, no se
  suben). En cada PC la "memoria de vistas" es local y no se sincroniza.
- El `empresa` de Computrabajo se saca de `p.fs16 a` (NO de `.fc_base`: el <a> del
  título lleva esa misma clase y se guardaba el título como empresa; ya arreglado).
- Una fuente solo corre si su clave está en `profile.yaml → fuentes` (ej. `trabajando:
  true`). Si falta la clave, `buscar` la salta en silencio (por eso Trabajando daba 0
  hasta que se agregó la línea). El `profile.example.yaml` las lista todas.
- Requiere Node 18+ (usa `fetch` global).

## Estado actual

Funciona de punta a punta con las 5 fuentes activas. Verificado con corridas reales.
Stack: Node + TypeScript + ts-node + Playwright + js-yaml. ~26 paquetes npm.

## Ideas pendientes (si se retoma)

- Agendar `npm run scrapear` con el Programador de tareas de Windows.
- Respaldo automático de `data/ofertas.json`.
- Arreglar el `empresa` duplicado de Computrabajo.
- Laborum: fecha real de publicación vía su API interna `POST /api/avisos/searchV2` (hoy se usa la fecha aproximada de "Actualizado hace N días").
