# 💼 Job Hunter — buscador personal de chambas

Busca ofertas de empleo en varias páginas, las filtra según tu perfil y te deja
marcar cuáles ya postulaste. **Sin APIs de pago, sin base de datos, sin Docker.**

## Cómo funciona

1. `npm run scrapear` → entra a las páginas, trae ofertas, las filtra por tus
   palabras clave y guarda las **nuevas** en `data/ofertas.json`.
2. `npm run panel` → abre una página web local donde ves las ofertas y las
   marcas: **Postular** (abre el link y la marca como postulada), **Guardar** o
   **Descartar**. Lo que descartas o postulas no vuelve a salir en "Nuevas".

Corres `buscar` cada cierto tiempo y solo te aparecen las que no habías visto.

## Instalar (una sola vez)

```powershell
.\scripts\setup.ps1
```

Eso instala dependencias y crea tu `profile.yaml`. No descarga ningún navegador:
usa el **Edge o Chrome** que ya tienes en Windows.

### Si PowerShell no te deja correr npm

Si al correr `npm` te sale *"la ejecución de scripts está deshabilitada en este
sistema"*, es porque Windows viene con los scripts bloqueados y `npm` en Windows
es un script (`npm.ps1`). Dos salidas:

```powershell
# A) Sin cambiar nada: usa la versión .cmd
npm.cmd run scrapear

# B) Arreglo definitivo (solo tu usuario, no necesita admin). Confirma con S:
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
```

`RemoteSigned` deja correr scripts locales como npm, pero sigue exigiendo firma a
los que vengan de internet. Es el nivel que Microsoft recomienda para desarrollo.

## Configurar qué buscas

Edita **`profile.yaml`** (no necesitas tocar código):

- `busquedas`: los cargos/tecnologías a buscar (Laravel, PHP, Backend…).
- `skills`: cada una que aparezca en una oferta le suma puntaje.
- `evitar`: palabras que descartan una oferta automáticamente.
- `puntaje_minimo`: cuántas skills debe tener al menos para guardarla.
- `fuentes`: prende/apaga cada página (`true`/`false`).
- `dias_maximos` (opcional): solo ofertas publicadas hace N días o menos. Si no
  lo pones, no se filtra por fecha. Ver [Filtrar por fecha](#filtrar-por-fecha-de-publicación).

## Fuentes

| Página        | Cómo    | Estado                                              |
|---------------|---------|-----------------------------------------------------|
| GetOnBoard    | API     | ✅ La más confiable (tech/remoto).                  |
| Computrabajo  | Navegador | ✅ Funciona (mucha oferta en Chile).              |
| ChileTrabajos | Navegador | ⚠️ Funciona pero su buscador es impreciso; el filtro limpia el ruido. |
| Trabajando.com | Navegador | ✅ Funciona (oferta local en Chile).             |
| Trabajo.org   | Navegador | ✅ Agregador con mucha oferta de todo Chile. Hay que buscar por su formulario (bloquea la URL directa). La fecha se lee de la página de cada oferta nueva (~2 s extra por oferta, máx. 30 por corrida). |
| Laborum       | Navegador | ✅ Funciona (grupo Bumeran).                      |
| beBee         | Navegador | ✅ Agregador. Es el que trae descripciones más largas, así que matchea mejor. |
| LinkedIn      | Web pública (endpoint jobs-guest, sin login) | ✅ Funciona y trae ofertas muy relevantes. Ojo: si lo corres muchas veces seguidas te puede dar error 429 (LinkedIn limita peticiones). Para un par de corridas al día, va bien. |

> **Facebook Marketplace / login en LinkedIn:** descartados a propósito. No tienen
> puerta pública y habría que usar tu cuenta real, que esas plataformas banean si
> detectan automatización. Si un portal solo funciona con login, no se usa.

## Filtrar por fecha de publicación

Para no revisar ofertas viejas, define `dias_maximos: 14` en `profile.yaml` o usa
`--dias` en una corrida (la opción de la línea de comandos manda sobre el perfil):

```powershell
npm run scrapear -- --dias 7
```

Si `--dias` no es un entero positivo (`abc`, `0`, `-3`, `2.5` o sin valor), `buscar`
muestra un error y termina con código 1 sin scrapear nada.

Cada página lo soporta distinto:

| Página         | Filtro en la búsqueda (URL)             | Fecha de cada oferta                  |
|----------------|-----------------------------------------|---------------------------------------|
| GetOnBoard     | no                                      | sí (exacta)                           |
| LinkedIn       | sí (1, 7 o 30 días)                     | sí (exacta)                           |
| Computrabajo   | sí (1, 3, 7, 15 o 30 días)              | sí (texto relativo, "Hace 2 días")    |
| beBee          | sí (1, 3, 7, 14 o 30 días)              | sí (exacta)                           |
| Trabajando.com | no                                      | sí (texto relativo)                   |
| Trabajo.org    | sí (1, 3 o 7 días)                      | sí, exacta (del detalle; solo ofertas nuevas, máx. 30 por corrida) |
| Laborum        | sí (3, 4, 5, 6, 7, 15 días o 1 mes)     | aproximada (ver abajo)                |
| ChileTrabajos  | no                                      | no                                    |

- Donde el portal solo ofrece tramos fijos se pide el tramo **más chico que cubra**
  tus días (con `--dias 5` en LinkedIn se pide 7). Si pides más que el tramo mayor,
  no se agrega filtro a la URL.
- Además, cuando la oferta trae fecha, se descarta localmente si es más antigua que
  el límite (así el filtro es exacto aunque el portal use tramos).
- **Las ofertas sin fecha conocida nunca se descartan por fecha.**
- Con `--dias 1`, si el portal aplicó su filtro de "últimas 24 h" (LinkedIn, Computrabajo,
  beBee, Trabajo.org), las ofertas que aun así no traen fecha se marcan como publicadas hoy
  (aprox.). No pasa con otros plazos, ni si el filtro no se pudo aplicar, ni en GetOnBoard,
  Trabajando o Laborum. Si luego llega la fecha exacta, reemplaza a la aproximada.

- **Laborum** sin filtro solo muestra "Actualizado hace N días", que no es la fecha de
  publicación: se usa como fecha **aproximada** (el panel la marca "aprox."). Con el
  filtro de fecha en la URL las tarjetas dicen "Publicado hace N días": esa sí es la fecha
  real y no se marca como aproximada. "Más de
  N días" se toma como N+1 días. El filtro de la URL sí es del portal (por fecha de
  publicación); "1 día" no existe en Laborum, así que 1-3 días piden "menor a 3 días".
- En el panel cada oferta muestra "publicada hace X días" (o "fecha de publicación
  desconocida") y puedes ordenar por "Publicación más reciente".
- El panel también filtra por fecha ("Publicadas: hoy / últimos 3, 7, 14 o 30 días"),
  combinable con las pestañas y el buscador, y los números de las pestañas respetan ese
  filtro. Las ofertas sin fecha se muestran igual, salvo que marques "Ocultar sin fecha".
- Las ofertas que ya tenías guardadas sin fecha (de antes de esta función) la reciben
  automáticamente cuando una búsqueda las vuelve a encontrar; `buscar` avisa cuántas.

## Tests

```powershell
npm test
```

Cubren lo que no depende de internet: el filtrado y puntaje (`match.ts`), el
guardado/deduplicación (`store.ts`), el parser de fechas (`fecha.ts`) y el panel. No tocan tu lista real — usan un perfil
`__test` aparte. Corren solos en cada push con GitHub Actions.

## Perfiles múltiples (opcional, tipo "por usuario")

Puedes tener varios perfiles, **cada uno con su propia lista** de ofertas (no se
mezclan entre sí). Útil para separar búsquedas (ej. "Backend" vs "QA") o para un
amigo. Se elige con `--perfil <nombre>`:

```powershell
# Perfil por defecto (como siempre): profile.yaml → data/ofertas.json
npm run scrapear
npm run panel

# Otro perfil llamado "qa": profile.qa.yaml → data/ofertas.qa.json
npm run scrapear -- --perfil qa
npm run panel -- --perfil qa
```

Para crear un perfil nuevo, copia `profile.example.yaml` a `profile.qa.yaml`
(o el nombre que quieras) y edítalo. La primera vez que corras `buscar` con ese
perfil, se crea su `data/ofertas.<nombre>.json` solo. Cambiar las skills de un
perfil **no toca** las listas de los otros.

> El panel usa el puerto fijo 4321, pero puedes cambiar de perfil sin reiniciarlo (ver abajo).

### Barra de navegación y selector de perfil

Arriba de cada página del panel hay una barra con **📋 Ofertas** y **⚙️ Portales** (la
página actual va resaltada) y un selector **Perfil**. El selector lista los perfiles locales
(`profile.<nombre>.yaml`) y los de la nube, marcados `(local)`, `(nube)` o `(local y nube)`;
al elegir uno, la página se recarga con ese perfil. El perfil viaja en la URL como
`?perfil=<nombre>` (por ejemplo `http://localhost:4321/?perfil=qa`; `?perfil=` vacío es el
perfil por defecto). Sin `?perfil=` se usa el que pasaste a `npm run panel -- --perfil`.
Un nombre inválido da error 400. Si la nube no responde, el selector muestra solo los locales con un aviso.

## Elegir en qué portales buscar (panel)

En el panel, la pestaña **⚙️ Portales** de la barra de navegación abre `/portales`: una lista
de los 8 portales con un interruptor cada uno. Al darle **Guardar** se editan solo las líneas
de `fuentes:` de tu perfil (el resto del archivo y tus comentarios quedan igual). Los cambios
aplican a la **próxima** `npm run scrapear`. El cambio se guarda **en local y en la nube
(Supabase) a la vez**, sin importar el modo activo, así la búsqueda programada en la nube y
la de tu máquina quedan iguales. Cada lado conserva el resto de su perfil. Si faltan
`SUPABASE_URL` / `CHAMBITAS_SYNC_KEY`, o el perfil no existe en uno de los lados, ese lado se
omite y la página lo avisa (⚠️) bajo el botón; mientras se guarde en al menos uno, el cambio vale. Si tu `fuentes:` está escrito con llaves en una
sola línea (`fuentes: { ... }`), pásalo a formato de bloque para poder editarlo desde aquí.

## Modo de almacenamiento: local o nube

El perfil y las ofertas viven en **un solo lugar**, que eliges con la variable
`CHAMBITAS_ALMACENAMIENTO` (en tu entorno o en un archivo `.env` en la carpeta del proyecto):

| Valor | Dónde viven los datos |
|---|---|
| sin definir, o `local` | Archivos de siempre: `profile.yaml` y `data/ofertas.json` (por defecto) |
| `nube` | Solo en Supabase (Edge Function `chambitas`); no se escriben archivos locales |

Al iniciar, `buscar` y `panel` muestran el modo activo (`Almacenamiento: local (archivos)` o
`nube (Supabase)`). Un valor distinto de `local`/`nube` da un error que lista los válidos.

El modo `nube` necesita estas dos variables (si falta alguna, el error te dice cuál):

```
CHAMBITAS_ALMACENAMIENTO=nube
SUPABASE_URL=https://TU-PROYECTO.supabase.co
CHAMBITAS_SYNC_KEY=tu-llave-larga-y-aleatoria
```

`.env` está en `.gitignore`, no se sube. Con Node 20.12+ se lee solo; en Node 18 exporta
las variables a mano. La llave nunca se imprime. **El modo nube necesita internet**: sin
conexión, `buscar`, `panel` y los demás comandos fallan con un error claro (no se usa copia local).
Los fallos de red, timeouts y errores 5xx/429 se reintentan hasta 3 veces (esperas de 1 s y 3 s) antes de fallar.

### Preparar Supabase (una vez)

1. Aplica las migraciones de `supabase/migrations/` (SQL Editor o `supabase db push`).
2. Despliega la función **sin verificación JWT** (se autentica con `x-api-key`, no con JWT):
   `supabase functions deploy chambitas --no-verify-jwt`. Con JWT activo, todo responde 401.
3. Crea el secreto `CHAMBITAS_SYNC_KEY` (ej. `openssl rand -hex 32`) en *Edge Functions → Secrets*.
   Debe ser el mismo valor que pones en tu `.env`.

> **Cambio respecto al respaldo anterior:** el perfil en la nube ya no está en el bucket de
> Storage sino en la tabla `perfiles`. Si tenías un perfil guardado **solo** en Storage,
> vuelve a subirlo una vez desde el PC que tiene `profile.yaml`: `npm run migrar -- --a nube`.
> `npm run respaldo` ya no existe: `migrar` lo reemplaza.

### Pasar datos de un modo al otro: `npm run migrar`

No necesita `CHAMBITAS_ALMACENAMIENTO` (solo `SUPABASE_URL` y `CHAMBITAS_SYNC_KEY`):

```powershell
npm run migrar -- --a nube                 # archivos locales → nube
npm run migrar -- --a local                # nube → archivos locales
npm run migrar -- --a nube --perfil qa     # solo el perfil "qa"
```

- **A la nube:** las ofertas se fusionan por id (gana la de `actualizada_en` más reciente) y
  **nunca se borra nada**. El perfil se sube si no existe en la nube; si ya hay uno distinto,
  se queda el más reciente (fecha del archivo vs. fecha de la nube). Si el local es más nuevo y
  reemplaza al de la nube, la copia anterior queda en `profile.yaml.nube.bak`.
- **A local:** se escriben los archivos de forma segura (sin dejar JSON a medias). Las ofertas
  se fusionan por id (gana la más reciente; las que solo tienes en local se conservan). Antes de
  reemplazar tu perfil o tu `data/ofertas.json` se guarda una copia `.bak` al lado.
- Al final imprime cuántas ofertas había en cada lado (locales y en la nube, antes de migrar) y cuántas quedan en total.

### Leer y editar desde la terminal (funcionan en ambos modos)

```powershell
npm run listar                       # ofertas "nueva" de las últimas 24 h (TSV)
npm run listar -- --horas 48         # otra ventana
npm run listar -- --todas            # todas las nuevas
npm run listar -- --publicadas 1     # publicadas hoy (por fecha de publicación; las sin fecha no entran)
npm run listar -- --estado postulada  # por estado: nueva|guardada|postulada|descartada|todos (repetible o con comas)
npm run listar -- --texto "laravel"   # todas las palabras en título, empresa, descripción o ubicación (sin tildes ni mayúsculas)
npm run listar -- --fuente getonboard # por fuente (repetible o con comas)
npm run listar -- --remoto --min-puntaje 5   # solo remotas, con puntaje >= 5
# Con cualquier filtro (y sin --horas/--publicadas) se listan todas las fechas; sin filtros, las últimas 24 h.
npm run perfil -- ver                # imprime el perfil (YAML)
npm run perfil -- guardar mi.yaml    # valida el YAML y lo guarda; si es inválido, no escribe nada
                                     # (copia del anterior: .bak al lado en local; en la carpeta temporal en nube, con su ruta impresa)
```

Todos aceptan `--perfil <nombre>`. `listar` solo lee: si no hay ofertas muestra el encabezado con 0.

## Conector para la app de Claude

Una Edge Function (`supabase/functions/chambitas-mcp`) expone tus ofertas guardadas como un
conector MCP. Así puedes preguntarle a Claude "¿qué ofertas nuevas hay hoy?" y consulta todos
los portales a la vez, o pedirle que ajuste tu perfil. Requiere el modo nube (Supabase).

Herramientas:
- `buscar_ofertas`: busca tus ofertas guardadas (mismos filtros que `npm run listar`); cada oferta trae su `id`.
- `ver_perfil`: muestra el YAML de tu perfil y cuándo se modificó.
- `guardar_perfil`: reemplaza el perfil por el YAML completo que le pase Claude. Valida el YAML y
  guarda antes el perfil anterior en la tabla `perfiles_historial`. Claude debe mostrarte los cambios y
  esperar tu confirmación.
- `cambiar_estado`: cambia el estado (nueva, guardada, postulada, descartada) de 1 a 50 ofertas por `id`.

> **Ojo:** la clave `CHAMBITAS_MCP_KEY` ahora **permite escribir** (perfil y estado de las ofertas), no solo leer.
> Trátala como una contraseña. Antes de desplegar, aplica la migración `supabase/migrations/20261225010000_perfiles_historial.sql`
> (crea `perfiles_historial`, accesible solo para `service_role`).

1. Crea el secret `CHAMBITAS_MCP_KEY`, distinto de `CHAMBITAS_SYNC_KEY` (esta solo lee):
   ```bash
   supabase secrets set CHAMBITAS_MCP_KEY=$(openssl rand -hex 32)
   ```
   Guarda el valor en un lugar seguro: lo necesitas en el paso 3. Sin el secret, la función responde 401 siempre.
2. Despliega (la función valida la clave ella misma, por eso sin JWT):
   ```bash
   supabase functions deploy chambitas-mcp --no-verify-jwt
   ```
   URL: `https://<proyecto>.supabase.co/functions/v1/chambitas-mcp`
3. En claude.ai: **Settings → Connectors → Add custom connector**, pega la URL, elige autenticación
   por **API key** (se envía como `Authorization: Bearer`; también se acepta el header `x-api-key`). La clave nunca va en la URL.

Funciona en web, escritorio y móvil.

## Comandos

```powershell
npm run scrapear   # busca ofertas nuevas (perfil por defecto)
npm run panel    # abre el panel para revisarlas
npm run exportar # exporta las ofertas a data/ofertas.csv (Excel)
npm run migrar -- --a nube|local   # pasa perfil y ofertas entre local y nube
npm run listar   # lista las ofertas nuevas (TSV)
npm run perfil -- ver|guardar <archivo>

npm run scrapear -- --perfil <nombre>   # usa profile.<nombre>.yaml
npm run scrapear -- --dias 7            # solo ofertas de los últimos 7 días
npm run panel  -- --perfil <nombre>   # revisa esa lista aparte
```

> Nota: si una página cambia su diseño, su scraper puede dejar de traer ofertas.
> No rompe nada — las demás siguen funcionando y solo hay que ajustar los
> selectores de esa página en `src/fuentes/`.
