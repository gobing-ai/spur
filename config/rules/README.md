# Spur Rules

This directory is the **single source of truth** for Spur's quality-gate ruleset.
`spur rule run` resolves rule roots in priority order: `SPUR_RULES_PATH` →
local `.spur/rules` (symlinked here in this repo) → global (`SPUR_GLOBAL_RULES_DIR` /
`~/.config/spur/rules`) → bundled `config/rules` → engine bundled defaults.

## Categories

| Category | Dir | Purpose |
|---|---|---|
| `typescript` | `typescript/` | TypeScript tooling, output boundaries, biome/eslint-suppression ban, test-mock hygiene |
| `strict` | `strict/` | Strict runtime and HTTP boundaries (included in `recommended-pre-check`; also runnable via `strict-check`) |
| `boundary` | `boundary/` | Architectural boundaries (DAO, config-loading, env-var hygiene, planning-folder, plugin-standalone, runtime-path, script-placement, test-subpath, transition-shims) |
| `structure` | `structure/` | File layout, protected files, no focused/skipped tests |
| `security` | `security/` | Change-set evidence screening (`change-set-secrets`): provider tokens, private keys, assigned credentials. Dedicated preset only; never in a standing gate |
| `quality` | `quality/` | Post-test gates (coverage) |
| `surface` | `surface/` | CLI surface consistency (registerXxxCommand wiring, --json serialization) |
| `migration` | `migration/` | Transitional helpers for the regex → `rg` evaluator move (`rg-dialect`) |
| `ui` | `ui/` | Web UI seam boundaries (import seam, daisyUI class leak) |
| `docs` | `docs/` | Sourced API/library claims in markdown — same-line citation anchor (no confidence level, ADR-138). Advisory (`info`), and deliberately **not** in a preset: see the file header for its calibration audit. |

## Presets

| Preset | When | Extends |
|---|---|---|
| `recommended-pre-check` | Before tests | `typescript`, `structure`, `boundary`, `surface`, `ui`, `strict` |
| `recommended-post-check` | After tests | `quality` |
| `strict-check` | Opt-in single-category cherry-pick (strict only) | `strict` |
| `rg-migration` | On-demand during the regex → `rg` evaluator migration | `migration` |
| `change-set-secrets` | On-demand evidence screen inside the gitmsg/changelog gather blocks (never a standing gate) | `security/change-set-secrets` |

The `change-set-secrets` preset is deliberately excluded from every standing preset. The
`/sp:dev-gitmsg` and `/sp:dev-changelog` gather blocks run it inside a private temporary scan
directory to screen captured diff records and commit subjects; it is evidence screening, not a
quality gate. See `docs/design/change-set-secret-scan.md`.

## Relationship to ts-libs

Rules originally authored in `ts-libs/.spur/rules/` were **absorbed and adapted**
(here, not copied verbatim). Each absorbed file carries an `Absorbed from
ts-libs/.spur/rules/...` header documenting what was re-scoped, omitted, or
tuned for Spur's app-repo layout. After absorption, ts-libs and spur-new
maintain their rulesets independently.

## Transitional helpers

- `migration/rg-dialect` (category `migration/`) and the `rg-migration` preset
  are **shipped and live**: run `spur rule run --preset rg-migration` on demand
  during the regex → `rg` evaluator migration. They are intentionally excluded
  from the standing pre/post-check gates (transitional, not a permanent gate).

## Not absorbed (Spur-irrelevant)

- `typescript/esm-build-conventions` — governs ts-libs' library publish/dist
  flow. Spur apps don't publish libraries this way.
