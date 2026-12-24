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

## Fuentes

| Página        | Cómo    | Estado                                              |
|---------------|---------|-----------------------------------------------------|
| GetOnBoard    | API     | ✅ La más confiable (tech/remoto).                  |
| Computrabajo  | Navegador | ✅ Funciona (mucha oferta en Chile).              |
| ChileTrabajos | Navegador | ⚠️ Funciona pero su buscador es impreciso; el filtro limpia el ruido. |
| Trabajando.com | Navegador | ✅ Funciona (oferta local en Chile).             |
| Trabajo.org   | Navegador | ✅ Agregador con mucha oferta de todo Chile. Hay que buscar por su formulario (bloquea la URL directa). |
| Laborum       | Navegador | ✅ Funciona (grupo Bumeran).                      |
| beBee         | Navegador | ✅ Agregador. Es el que trae descripciones más largas, así que matchea mejor. |
| LinkedIn      | Web pública (endpoint jobs-guest, sin login) | ✅ Funciona y trae ofertas muy relevantes. Ojo: si lo corres muchas veces seguidas te puede dar error 429 (LinkedIn limita peticiones). Para un par de corridas al día, va bien. |

> **Facebook Marketplace / login en LinkedIn:** descartados a propósito. No tienen
> puerta pública y habría que usar tu cuenta real, que esas plataformas banean si
> detectan automatización. Si un portal solo funciona con login, no se usa.

## Tests

```powershell
npm test
```

Cubren lo que no depende de internet: el filtrado y puntaje (`match.ts`) y el
guardado/deduplicación (`store.ts`). No tocan tu lista real — usan un perfil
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
npm run panel  -- --perfil <nombre>   # revisa esa lista aparte
```

> Nota: si una página cambia su diseño, su scraper puede dejar de traer ofertas.
> No rompe nada — las demás siguen funcionando y solo hay que ajustar los
> selectores de esa página en `src/fuentes/`.
