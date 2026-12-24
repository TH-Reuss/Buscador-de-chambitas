# 💼 Job Hunter — buscador personal de chambas

Busca ofertas de empleo en varias páginas, las filtra según tu perfil y te deja
marcar cuáles ya postulaste. **Sin APIs de pago, sin base de datos, sin Docker.**

## Cómo funciona

1. `npm run buscar` → entra a las páginas, trae ofertas, las filtra por tus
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
npm.cmd run buscar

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
npm run buscar -- --dias 7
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
npm run buscar
npm run panel

# Otro perfil llamado "qa": profile.qa.yaml → data/ofertas.qa.json
npm run buscar -- --perfil qa
npm run panel -- --perfil qa
```

Para crear un perfil nuevo, copia `profile.example.yaml` a `profile.qa.yaml`
(o el nombre que quieras) y edítalo. La primera vez que corras `buscar` con ese
perfil, se crea su `data/ofertas.<nombre>.json` solo. Cambiar las skills de un
perfil **no toca** las listas de los otros.

> El panel usa el puerto fijo 4321, así que revisa **un perfil a la vez**.

## Respaldo en la nube (opcional)

Si quieres correr `buscar` agendado en otra máquina (ej. en la nube), puedes
respaldar tus ofertas y tu perfil en **Supabase Storage** (plan gratis). Es
totalmente opcional: sin configurarlo, nada cambia.

**Configuración (una sola vez):**

1. Crea un proyecto gratis en [supabase.com](https://supabase.com).
2. En *Storage* crea un bucket **privado** llamado `chambitas`.
3. Crea un archivo `.env` en la carpeta del proyecto con tus datos
   (*Project Settings → API Keys*, la clave `secret` que empieza con `sb_secret_`):

   ```
   SUPABASE_URL=https://TU-PROYECTO.supabase.co
   SUPABASE_SECRET_KEY=sb_secret_...
   # SUPABASE_BUCKET=chambitas   (opcional, ese es el valor por defecto)
   ```

   Esa clave se salta las políticas: no la compartas. `.env` está en `.gitignore`, no se sube.

> Con Node 20.12+ el `.env` se lee solo. En Node 18 exporta las variables a mano.

### Modo Edge Function (recomendado para la nube)

En vez de la `SUPABASE_SECRET_KEY` (que puede todo en tu proyecto) puedes usar una
llave propia que **solo llega a la API de sincronización** (la Edge Function `chambitas`):

```
SUPABASE_URL=https://TU-PROYECTO.supabase.co
CHAMBITAS_SYNC_KEY=tu-llave-larga-y-aleatoria
```

`CHAMBITAS_SYNC_KEY` debe ser el mismo valor que guardaste como secreto de la función
(*Supabase → Edge Functions → Secrets*, nombre `CHAMBITAS_SYNC_KEY`). Si está definida,
`npm run respaldo` usa este modo; si no, usa Storage con `SUPABASE_SECRET_KEY`.
En este modo las ofertas viven en la tabla `ofertas` de Postgres (y el perfil lo guarda la función).

Preparación (una vez):

1. Aplica la migración `supabase/migrations/20261224220000_ofertas.sql` (SQL Editor o `supabase db push`).
2. Despliega la función **sin verificación JWT** (se autentica con `x-api-key`, no con JWT):
   `supabase functions deploy chambitas --no-verify-jwt`. Con JWT activo, todo responde 401.
3. Crea el secreto `CHAMBITAS_SYNC_KEY` (ej. `openssl rand -hex 32`).
4. Si venías del modo Storage, corre `npm run respaldo` primero **desde el PC que tiene la
   lista completa**: así la tabla arranca con todo el historial antes de que otra máquina sincronice.

**Uso:**

```powershell
npm run respaldo                   # perfil por defecto
npm run respaldo -- --perfil qa    # perfil "qa"
```

Para una corrida agendada en la nube, la secuencia recomendada es:
`npm run respaldo` → `npm run buscar` → `npm run respaldo`
(baja lo último, busca, y sube el resultado).

**Cómo se fusiona:** se unen las ofertas de ambos lados por id. Si una oferta está
en los dos, gana la de `actualizada_en` más reciente (así no pierdes lo que
cambiaste en el panel en otro PC). Nunca se borran ofertas. Con el `profile.yaml`
gana el más reciente: si lo editaste en este PC se sube; si lo cambiaste en otro, se baja.
Si se reemplaza tu perfil local, el anterior queda en `profile.yaml.bak` (por si acaso:
la fecha de la nube es cuándo se subió, no cuándo se editó).

## Comandos

```powershell
npm run buscar   # busca ofertas nuevas (perfil por defecto)
npm run panel    # abre el panel para revisarlas
npm run respaldo # (opcional) respalda/sincroniza con Supabase

npm run buscar -- --perfil <nombre>   # usa profile.<nombre>.yaml
npm run buscar -- --dias 7            # solo ofertas de los últimos 7 días
npm run panel  -- --perfil <nombre>   # revisa esa lista aparte
```

> Nota: si una página cambia su diseño, su scraper puede dejar de traer ofertas.
> No rompe nada — las demás siguen funcionando y solo hay que ajustar los
> selectores de esa página en `src/fuentes/`.
