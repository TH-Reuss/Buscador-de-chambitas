---
name: editar-perfil
description: "Trigger: editar perfil, agrega skill, saca ubicación, cambia palabras clave, crear perfil, nuevo perfil. Edit or create a Buscador de Chambitas search profile through the storage port."
license: Apache-2.0
metadata:
  author: "TH-Reuss"
  version: "1.0"
---

## Activation Contract

Load when the user asks to change what the search looks for ("agrega Go a mis skills", "saca Valparaíso", "sube el puntaje mínimo", "evita los de ventas") or to create a new profile ("crea un perfil qa"). Not for changing an offer's state.

## Hard Rules

- Read and save ONLY with `npm run perfil` (it goes to local files or Supabase depending on `CHAMBITAS_ALMACENAMIENTO`). Never edit `profile*.yaml` directly, never write to the database by other means.
- Change only what the user asked; keep every other key, comment and order intact.
- Never print `.env` or keys. Never invent skills the user did not mention.
- `evitar` matches the job TITLE only; avoid 2-3 letter skills or common Spanish words (e.g. `TI`): use compound forms (`Soporte TI`).

## Decision Gates

| Situation | Action |
|---|---|
| User names a profile | Add `--perfil <name>` to both commands |
| `ver` says the profile does not exist and the user asked to create it | Start from `profile.example.yaml` and fill it with what the user said |
| `ver` says it does not exist and the user did NOT ask to create it | STOP and ask whether to create it |
| `guardar` rejects the YAML | Fix the YAML and retry once; if it fails again, report the error |
| The request is ambiguous (which list, add vs replace) | Ask one question before editing |

## Execution Steps

1. `npm run -s perfil -- ver [--perfil X] > "$TMPDIR/perfil.yaml"` (`-s` keeps npm banners out of the YAML) (outside the repo).
2. Edit that temp file with the requested change.
3. Show the user a short diff (only changed lines).
4. `npm run -s perfil -- guardar "$TMPDIR/perfil.yaml" [--perfil X]`; delete the temp file.

## Output Contract

Reply in Spanish, short: the changed lines (before → after), where it was saved (local or nube, from the `✅ Perfil guardado (...)` line), the backup path if the output has a `Copia del perfil anterior:` line (cloud mode only; local mode leaves `profile*.yaml.bak` next to the file), and that the next `npm run scrapear` uses it.

## References

- `profile.example.yaml` — all keys with comments.
- `CLAUDE.md` — matching rules (`skills`, `evitar`, `puntaje_minimo`, `dias_maximos`).
