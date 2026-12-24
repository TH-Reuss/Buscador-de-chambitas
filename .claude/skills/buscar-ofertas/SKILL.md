---
name: buscar-ofertas
description: "Trigger: buscar ofertas, correr búsqueda, tarea programada, scheduled search. Run the job search in the cloud, storing results directly in Supabase."
license: Apache-2.0
metadata:
  author: "TH-Reuss"
  version: "2.0"
---

## Activation Contract

Load when a scheduled (cloud) task or the user asks to run the job search: "buscar ofertas", "corre la búsqueda", "busca las de los últimos N días". Not for summarizing offers already stored.

## Hard Rules

- Work from the repository root. Never commit, push, or open PRs; never edit source code or create `profile.yaml` / `data/` by hand.
- Never print or echo `CHAMBITAS_SYNC_KEY` or `.env` contents.
- In the cloud always run in cloud storage mode (`CHAMBITAS_ALMACENAMIENTO=nube`): profile and offers live in Supabase, there are no local files to sync.
- No AI analysis of offers here; that belongs to a separate on-demand step.

## Decision Gates

| Situation | Action |
|---|---|
| `SUPABASE_URL` or `CHAMBITAS_SYNC_KEY` missing | STOP: report that the cloud environment needs both variables |
| `buscar` says the profile does not exist | STOP: report it; the profile is created with the `editar-perfil` skill or `npm run migrar -- --a nube` |
| Prompt asks for N days ("últimos 3 días") | Add `-- --dias N` |
| Prompt names a profile | Add `--perfil <name>` |

## Execution Steps

1. Check both variables exist (presence only, e.g. `[ -n "$SUPABASE_URL" ] && [ -n "$CHAMBITAS_SYNC_KEY" ]`).
2. Install: `npm ci`, then `npx playwright install --with-deps chromium`; if that fails, retry `npx playwright install chromium`.
3. `CHAMBITAS_ALMACENAMIENTO=nube npm run buscar -- [--dias N] [--perfil X]` — takes ~8 min; let it finish. Offers are saved to Supabase as they are merged.

## Output Contract

Reply in Spanish, short:
- Line 1: `✅ Búsqueda completa` or `⚠️ Búsqueda parcial` or `❌ No se pudo buscar` + reason.
- Totals from `buscar`: found, matched, NEW, duplicates, dates completed.
- Each source that failed or was blocked (e.g. LinkedIn 429).
- Last line: `Para ver el análisis, pregunta en tu Mac: "¿qué ofertas nuevas hay?"`

## References

- `README.md` — section "Modo de almacenamiento: local o nube" and the date filter (`--dias`).
