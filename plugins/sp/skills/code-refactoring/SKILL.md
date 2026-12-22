---
name: code-refactoring
description: "Refactoring coordinator with a preservation contract: routes the four taste lenses (api, architect, tests, ui), normalizes findings to a shared schema and P1–P4 severities, gates applies, runs a fix ladder with revert-on-regression. Use for 'dev-refactor', 'safe refactor', 'refactor while keeping every feature'."
requires: [cli:spur, local-fs]
license: Apache-2.0
metadata:
  author: spur
  version: "1.0"
  platforms: "claude-code,codex,openclaw,opencode,antigravity"
  category: execution
  interactions:
    - technique
  operations:
    - refactor
  openclaw:
    emoji: "♻️"
see_also:
  - sp:taste-refactoring-api
  - sp:taste-refactoring-architect
  - sp:taste-refactoring-tests
  - sp:taste-refactoring-ui
  - sp:code-simplification
  - sp:code-review
---

# code-refactoring — the workflow-backed lens-routed refactoring coordinator

Backs `/sp:dev-refactor`. Authority: [dev-refactor-command.md](../../../../docs/design/dev-refactor-command.md)
(surface, flags, artifacts) and
[workflow-owned-refactor.md](../../../../docs/design/workflow-owned-refactor.md) (workflow, lens and
proposal ownership).

The command is a thin wrapper (ADR-032) that routes its existing flags through
`refactor-pipeline.yaml`. The workflow owns deterministic control flow and host receipts: frozen
scope/focus, trusted baseline check, finding validation/merge/ranking, objective and taste gates,
sealed approval, guarded apply, independent trusted check, verified own-hunk rollback and the final
report. This skill owns only the two semantic model work items the workflow dispatches: the
consolidated lens review (`analyze`) and the scoped patch proposal (`prepare-patch`).

The product is **analysis first, edits second**: with the default `--fix none` a green run writes both
artifacts and performs no edit; one trusted baseline check still runs (a red baseline writes the
report only).

## Inputs

| Input | Meaning | Default |
| --- | --- | --- |
| `--scope <path>` | Path bound; no edit may land outside it. Empty = recent changed paths relative HEAD. | working tree (recent changes) |
| `--focus <api\|architect\|tests\|ui\|auto>` | Lens set; comma list allowed in operator order. | `auto` |
| `--fix <none\|blockers-first\|all>` | Apply policy. | `none` |
| `--check <cmd>` | Trusted baseline and per-finding verification command (literal argv). | configured project gate (wrapper-bound literal, e.g. `spur self exec check`; unbound stops `trusted-check-missing`) |
| `--auto` | Skips **objective** gates only. | off |
| free-text description | Steering for the lenses (e.g. "pagination consistency"). | — |

## Workflow loop (execution surface)

- Apply the [inline-default execution-surface contract](../spur-dev/references/cross-cutting.md#inline-default-execution-surface).
- Resolve workflow vars from the flags: `description`, `scope`, `focus`, `fixPolicy`, `checkCommand`
  (omitted = wrapper passes the bound project-gate literal; unbound stops `trusted-check-missing`, no
  guessed command), `auto`, `mode`, `executor`, `agent`.
- Omitted/`--agent inline` (default) runs the graph on the host executor:
  `spur workflow run refactor-pipeline.yaml --vars '{"executor":"host",...}' --json`. Perform the
  returned host work item, write its JSON receipt `.spur/run/<runId>/receipts/<state>.json`, and
  advance with `spur workflow continue <run-id> --answer-text <receipt-path> --json` until terminal.
- `--agent auto` or a named executor launches the same definition as a subprocess (omit `executor`,
  pass `agent`; headless mode). No silent fallback, no recursive dispatch, no separate gate owner.
- Never re-implement the workflow's deterministic steps (scope/focus resolution, validation/merge/
  rank, gates, apply/check/rollback/report) in prose. Report host outcomes truthfully.
- Human confirmations are the workflow's own `hitl.confirm` pauses: answer with
  `spur workflow continue <run-id> --answer yes|no`. `--auto` skips objective gates only; headless
  defers taste findings; cutting/breaking/confirm need an explicit host yes bound to the sealed plan
  digest.

## Work item 1 — `analyze` (consolidated semantic review)

The workflow's `agent.run` analyze work item names the frozen scope, resolved lens set, operator
description, backing skill/schema pointer (`sp:code-refactoring` `references/finding-schema.md`) and
declared `expectFile` (`.spur/run/<runId>-refactor-findings.candidate.json`). Perform it:

1. For each resolved lens, apply its native skill (`sp:taste-refactoring-api|architect|tests|ui`) and
   read its `## Spur contract` section. Keep the lens principles, rubric, pass order and native
   output unchanged.
2. Emit each lens's **preserved-behavior inventory** (endpoints / modules / test-protected
   behaviors / UI controls in scope) before its proposals, then map native findings into the shared
   schema ([finding-schema.md](./references/finding-schema.md)).
3. Write the bare findings array to the declared `expectFile`. Findings enter with `status: open`;
   `evidence` is `{file,line}` inside the frozen scope; `verify` is descriptive metadata only —
   never execute it. `cutting`/`breaking` is never below P2 and never `fix_eligibility: auto`.
   For simplification intent, apply the [code-simplification technique](../code-simplification/SKILL.md)
   to each proposal: any cutting or breaking finding has `fix_eligibility: suggest`, and
   over-engineering removal or cross-file consolidation has `fix_eligibility: confirm` even when
   preserving. Use the existing workflow approval and rollback for eligible preserving changes.
4. Never edit the live tree, never merge/rank/validate/gate/apply on model authority, never dispatch
   another workflow or lens recursively, and never claim host receipts or statuses. The host
   validator is the only authority for schema/anchor/scope/staleness/merge/eligibility and owns all
   statuses.

## Work item 2 — `prepare-patch` (scoped proposal only)

The workflow's `agent.run` prepare-patch work item names the frozen finding, attempt, scope, operator
description, validated findings artifact (`.spur/run/<runId>-refactor-findings.json`), backing
skill/reference pointer and declared `expectFile`. Perform it:

1. Read the finding's actual evidence in the current tree and write the exact scoped proposal
   `{"findingId":"<id>","edits":[{"path":"<repo-relative>","afterContent":"<complete file bytes>"}]}`
   to the declared `expectFile` (run scratch only); the host seals preimage/evidence and validates
   the plan, so emit only the exact proposal.
2. Target only existing evidence files inside the declared scope/preimage. Never change file modes,
   introduce symlinks or binary content, stage or commit, or edit live source files from this stage.
3. The host re-validates and seals the plan digest, takes exact approval, applies guarded postimage
   bytes, runs the independent trusted check and rolls back only its own verified edit on red (see
   [fix-ladder.md](./references/fix-ladder.md)). If no safe patch exists, fail truthfully and let
   the host defer.

## Workflow-enforced policy (model must not override)

- `--fix none` (default): report only — zero edits and one trusted baseline check; on a green
  baseline both artifacts are written.
- `--fix blockers-first`: P1/P2 `fix_eligibility: auto` only. `--fix all`: every `auto`, then queues
  every `confirm` for explicit host approval. `suggest` never applies.
- Red baseline is a hard stop: the report is written only (findings artifact absent); no repair, no
  edit.
- `--auto` skips objective gates only; taste approval always requires an explicit host yes for
  cutting/breaking/confirm; headless defers; declined findings are `rejected`, never silently
  dropped.

## Stop rules (design §11 — non-negotiable)

1. **No edit outside `--scope`; no edit before a green baseline.**
2. **`cutting` / `breaking` / `confirm` findings are applied only after an explicit operator `yes`
   bound to the sealed plan.**
3. **Tests are never removed or weakened by an `auto` fix.**
4. **Every finding carries `file:line` evidence inside scope.**
5. **The command file contains no orchestration logic** — the workflow owns deterministic
   gates/apply/rollback/report; the skill supplies only the semantic work items.

Violating any stop rule ends the run as a failure; do not "finish" a partial apply.

## Artifacts and report

The host writes, keyed by the enclosing workflow `<runId>` (never a model-chosen id):

1. `.spur/run/<runId>-refactor-findings.json` — the bare findings array (validated schema, host-owned
   statuses).
2. `.spur/run/<runId>-refactor-report.md` — resolved **lens set** (and per-file counts for `auto`), a
   **P1–P4 findings table** with `file:line`, a **preservation summary** (preserving / cutting /
   breaking counts), and **applied / reverted / deferred / rejected / blocked** lists.
3. Run ledger and per-attempt evidence: `-refactor-run.json`, `-refactor-plan.json`,
   `-refactor-objective.json`, `-attempt-N-*` sealed plan/approval/check/rollback receipts.

A green `--fix none` run writes both primary artifacts; a red baseline writes the report only
(findings artifact absent). `<runId>` is the enclosing workflow run id.

## Cheaper executor — minimum reading

A reduced-context executor may run this skill with exactly these files:

1. this `SKILL.md` (workflow loop, work items, stop rules),
2. [finding-schema.md](./references/finding-schema.md) (fields, severity map, validator boundary),
3. [fix-ladder.md](./references/fix-ladder.md) (policy, sealed apply/check/rollback boundary),
4. [focus-detection.md](./references/focus-detection.md) (globs, order, report-before-run),
5. each selected lens's `## Spur contract` section only.

Do not skip the host boundary or the stop rules; the workflow enforces them and no model step may
replace them.
