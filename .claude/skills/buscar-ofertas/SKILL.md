---
name: buscar-ofertas
description: "Trigger: buscar ofertas, correr búsqueda, tarea programada, scheduled search. Run the job search in the cloud with Supabase backup before and after."
license: Apache-2.0
metadata:
  author: "TH-Reuss"
  version: "1.0"
---

## Activation Contract

Load when a scheduled (cloud) task or the user asks to run the job search: "buscar ofertas", "corre la búsqueda", "busca las de los últimos N días". Not for summarizing offers already stored.

## Hard Rules

- Work from the repository root. Never commit, push, or open PRs; never edit source code, `profile.yaml`, or `data/` by hand.
- Never print or echo `CHAMBITAS_SYNC_KEY`, `SUPABASE_SECRET_KEY` or `.env` contents.
- If the FIRST `npm run respaldo` fails, STOP and report: searching without the cloud list would lose history.
- If `npm run buscar` fails or is partial, STILL run the final `npm run respaldo` (the merge never deletes offers).
- No AI analysis of offers here; that belongs to a separate on-demand step.

## Decision Gates

| Situation | Action |
|---|---|
| `SUPABASE_URL` missing, or neither `CHAMBITAS_SYNC_KEY` (preferred) nor `SUPABASE_SECRET_KEY` set | STOP: report that the cloud environment needs `SUPABASE_URL` plus one of those keys |
| Prompt asks for N days ("últimos 3 días") | Run `npm run buscar -- --dias N` |
| No window given | Run `npm run buscar` (profile's `dias_maximos`, if any) |
| Prompt names a profile | Add `--perfil <name>` to every command |

## Execution Steps

1. Check `SUPABASE_URL` and one of `CHAMBITAS_SYNC_KEY` / `SUPABASE_SECRET_KEY` exist (test presence only, e.g. `[ -n "$SUPABASE_URL" ]`).
2. Install: `npm ci`, then `npx playwright install --with-deps chromium`; if that fails, retry `npx playwright install chromium`.
3. `npm run respaldo` (downloads offer list + profile).
4. `npm run buscar [-- --dias N]` — takes ~8 min; let it finish.
5. `npm run respaldo` (uploads the merged result).

## Output Contract

Reply in Spanish, short:
- Line 1: `✅ Búsqueda completa` or `⚠️ Búsqueda parcial` or `❌ No se pudo buscar` + reason.
- Totals from `buscar`: found, matched, NEW, duplicates, dates completed.
- Each source that failed or was blocked (e.g. LinkedIn 429).
- Final sync line from `respaldo` (total offers in the cloud).
- Last line: `Para ver el análisis, pregunta en tu Mac: "¿qué ofertas nuevas hay?"`

## References

- `README.md` — sections "Respaldo en la nube (opcional)" and the date filter (`--dias`).
