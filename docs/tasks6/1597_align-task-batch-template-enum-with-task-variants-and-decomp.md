---
schema_version: 1
name: Align task-batch template enum with TASK_VARIANTS and decomposition docs
status: done
template: issue
created_at: 2026-12-14T07:54:01.354Z
updated_at: "2026-12-15T01:37:21.896Z"

ac_altitude: task-local
ac_numbering: task-local
priority: P3
estimate_hours: 2
done_forced: "false"
done_reason: unforced close
---

## 1597. Align task-batch template enum with TASK_VARIANTS and decomposition docs

### Background

Three sources disagree on task template variants:

- `packages/domain/src/planning/schema.ts:124` declares `TASK_VARIANTS`: standard, feature-impl, issue, review, meta, brainstorm.
- `apps/cli/schemas/task-batch.schema.json` (the shipped batch schema the docs cite) accepts only feature-impl, issue, review and meta.
- `plugins/sp/skills/spec-decomposition/references/decomposition.md:175` and `:579`, and `plugins/sp/skills/spur-dev/references/gate-checklists.md:59`, tell agents to use `default` or the four-value list.

Observed in idea run e30927a1 (feature A372), 2026-12-14. A decomposition batch that followed the docs (`template: "default"`) failed `batch-create-run`. The idea pipeline recorded only a `.failed` sentinel and re-entered decompose, which deletes the batch file. The cause was therefore not visible, and one decompose round was lost.

**Refine corrections (2026-12-14)**

- The runtime gate is already correct. `spur task batch-create` validates with the Zod `taskBatchItemSchema` (`packages/domain/src/planning/schema.ts:~424`, `template: z.enum(TASK_VARIANTS)`), not the JSON schema. Probed: a two-item batch with `template: "default"` in item 1 exits 1 with `batch validation failed: [1.template] Invalid option: expected one of "standard"|"feature-impl"|"issue"|"review"|"meta"|"brainstorm"`. The original R3 (CLI must name the item index and allowed values) already holds, so it is replaced.
- The real cause of the lost round is in `config/workflows/idea-pipeline.yaml`. `batch-create-run` captures the CLI's `--json` output in `$P-result.json.tmp`, then on failure deletes it (`rm -f "$P-result.json.tmp"`, line ~384) before writing `.failed`. The error envelope above is thrown away, and the decompose retry prompt has nothing to read. New R3 keeps it and points the retry at it.
- The JSON schema is a stale hand-copy of the Zod schema, not just of the enum. Besides the template enum, it already gained `estimate_hours` and richer field descriptions after the copy was made. R1 adds a parity test on the enum and the property-key set, following `apps/cli/tests/config/spur-config-schema-parity.test.ts`.
- `config/workflows/@gobing-ai/spur/schemas/` is not a third source: it is a gitignored local leftover (`.gitignore:218`, dated Sep 4) that nothing reads. `$schema` specifiers resolve through the `./schemas/*` package export to `apps/cli/schemas/`. Out of scope.
- `gate-checklists.md:59` carries the same stale four-value list; added to R2. `decomposition.md:109` and `spur-cli/references/tasks/verbs.md:40,158` are already correct.

### Requirements

- [x] R1. `apps/cli/schemas/task-batch.schema.json`'s `items.properties.template.enum` equals `TASK_VARIANTS` (`packages/domain/src/planning/schema.ts:124`) in order, and its `items.properties` key set equals `taskBatchItemSchema`'s shape keys; a parity test fails when either drifts.
- [x] R2. `plugins/sp/skills/spec-decomposition/references/decomposition.md:175,579` and `plugins/sp/skills/spur-dev/references/gate-checklists.md:59` name the same six variants, with `standard` (not `default`) as the unlinked default.
- [x] R3. When `spur task batch-create` fails inside idea-pipeline `batch-create-run`, its `--json` error output is kept at `.spur/run/<runId>-idea-batch-create-error.json`, survives the decompose re-entry cleanup, and the decompose prompt tells the retry to read it and fix the named items.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Batch schema template enum matches TASK_VARIANTS (req: R1)
  Given apps/cli/schemas/task-batch.schema.json and taskBatchItemSchema
  When the parity test runs
  Then the schema's template enum equals TASK_VARIANTS in order
  And the schema's item property keys equal the Zod item shape keys

Scenario: AC2 — Decomposition guidance names the six variants (req: R2)
  Given decomposition.md and gate-checklists.md
  When an agent reads the template guidance
  Then both list standard, feature-impl, issue, review, meta and brainstorm
  And neither mentions a `default` variant

Scenario: AC3 — A failed idea batch keeps its error for the retry (req: R3)
  Given an idea-pipeline run whose task batch has an item with template "default"
  When batch-create-run fails and the run re-enters decompose
  Then .spur/run/<runId>-idea-batch-create-error.json holds the CLI error naming "[<i>.template]"
  And the decompose onEnter cleanup does not delete it
  And the decompose agent input references that file
```

### Q&A

<!-- Clarifications and triage decisions. Keep empty if none. -->

#### Q&A entry — 2026-12-14T22:50:00.290Z

- Q: Generate the JSON schema from Zod instead of a parity test? A: No. The hand-written field descriptions are agent guidance the generator would drop; a parity test catches drift at the same cost.
- Q: Keep the rejected batch file too? A: No. The error names item index and field; keeping the batch adds a second stale artifact for the retry to confuse with its own output.

### Design

**R1 — parity test, not generation.** Keep the hand-authored JSON schema (its field descriptions are agent guidance that `z.toJSONSchema` would not produce) and fix the enum to the six variants. Add the parity assertions next to the existing schema test at `packages/app/tests/workflow/idea-pipeline-definition.test.ts:622` (it already reads `apps/cli/schemas/task-batch.schema.json`, and `packages/app` can import `TASK_VARIANTS` and `taskBatchItemSchema` from `@gobing-ai/spur-domain`; `apps/cli` has no direct domain dependency). Compare `schema.items.properties.template.enum` to `[...TASK_VARIANTS]` and `Object.keys(schema.items.properties).sort()` to `Object.keys(taskBatchItemSchema.shape).sort()`.

**R2 — doc edits only.** `decomposition.md:175` → "otherwise `standard`"; `:579` → the six-value list; `gate-checklists.md:59` → the six-value list.

**R3 — keep the error, not the batch.** In `batch-create-run`'s failure branch, replace `rm -f "$P-result.json.tmp"` with `mv "$P-result.json.tmp" "$P-error.json"`, and clear `$P-error.json` on the success branch. Do not add `idea-batch-create-error.json` to decompose's onEnter `rm -f` list, so it survives re-entry; the next `batch-create-run` success removes it. Add one sentence to the decompose `agent.run` input: if `.spur/run/${vars.__runId}-idea-batch-create-error.json` exists, the previous batch was rejected; read it and fix the named items. The deleted batch file stays deleted (the error names the item index and field, which is enough to regenerate). Register the new file in the run-scoped artifact list at `idea-pipeline-definition.test.ts:~195`.

**Out of scope:** the gitignored `config/workflows/@gobing-ai/spur/schemas/` leftover; generating the JSON schema from Zod; the CLI error format (already correct).

**Execution budget:** ~2h; source edits in one YAML, one JSON schema, two docs, one test file. Run `bun run --filter @gobing-ai/spur build:bundle` after the YAML change.

### Plan

1. Add the R1 parity assertions in `packages/app/tests/workflow/idea-pipeline-definition.test.ts` and confirm they fail against the current schema.
2. Fix `apps/cli/schemas/task-batch.schema.json` template enum to the six variants; rerun until green.
3. Add AC3 assertions to the same test file: the failure branch moves the tmp file to `idea-batch-create-error.json`, decompose onEnter does not remove it, and the decompose input names it; confirm they fail.
4. Edit `config/workflows/idea-pipeline.yaml` (`batch-create-run` failure/success branches, decompose input) and register the file in the run-scoped artifact list; rerun until green.
5. Edit `decomposition.md:175,579` and `gate-checklists.md:59` (R2).
6. Run `bun run --filter @gobing-ai/spur build:bundle`, then `(cd packages/app && bun test tests/workflow/idea-pipeline-definition.test.ts)` and `(cd plugins/sp && bun test tests/skill-structure.test.ts)`, then `bun run spur-check`.

### Root Cause

Two independent defects, both reproduced 2026-12-14:

1. **Stale hand-copied enum.** `apps/cli/schemas/task-batch.schema.json` `items.properties.template.enum` is `["feature-impl","issue","review","meta"]`, while the runtime gate (`taskBatchItemSchema`, `packages/domain/src/planning/schema.ts`, `template: z.enum(TASK_VARIANTS)`) accepts six values. Nothing ties the two, so `standard`/`brainstorm` were added to `TASK_VARIANTS` without the schema or `decomposition.md:175,579` / `gate-checklists.md:59` following; the docs invented `default`.
2. **Error discarded on failure.** `config/workflows/idea-pipeline.yaml` `batch-create-run` writes the CLI's `--json` output to `$P-result.json.tmp`, and on a non-zero exit runs `rm -f "$P-result.json.tmp"` before writing `.failed`. The CLI's message (`[1.template] Invalid option: expected one of ...`, exit 1) is deleted, and decompose's onEnter then removes the batch file, so the retry has neither the error nor the input.

### Solution

**Change map**

- `apps/cli/schemas/task-batch.schema.json:61` — `items.properties.template.enum` is `["standard","feature-impl","issue","review","meta","brainstorm"]`, the `TASK_VARIANTS` order; the item key set already matched `taskBatchItemSchema.shape`.
- `packages/app/tests/workflow/idea-pipeline-definition.test.ts:663` — parity test: the schema's `template.enum` equals `[...TASK_VARIANTS]` and its `items.properties` key set equals `taskBatchItemSchema.shape` keys, so either drift fails.
- `packages/app/tests/workflow/idea-pipeline-definition.test.ts:516` — R3 assertions: the failure branch moves `$P-result.json.tmp` to `$P-error.json`, decompose's re-entry cleanup does not delete it, and the decompose prompt names the error file. The error artifact is registered in the run-scoped artifact list (`:190`).
- `config/workflows/idea-pipeline.yaml:378,382,385` — `batch-create-run` clears `$P-error.json` on entry, moves the tmp capture to `.spur/run/$__runId-idea-batch-create-error.json` on failure instead of deleting it, and removes it on success; `:347` (decompose input) tells the retry to read the error file and fix the named items. Decompose's onEnter `rm -f` list is unchanged, so the error survives re-entry.
- `plugins/sp/skills/spec-decomposition/references/decomposition.md:175,579` and `plugins/sp/skills/spur-dev/references/gate-checklists.md:59` — name the six variants, with `standard` as the unlinked default.

**Notes**

The runtime gate (`taskBatchItemSchema`, Zod) was already correct; only the editor/CI JSON schema and the docs drifted. The kept error file is replaced on the next `batch-create-run` attempt and removed on success, so a stale error never outlives the attempt that produced it.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/tests/workflow/idea-pipeline-definition.test.ts:669` passed and compares the ordered enum and exact property-key set against the Zod item schema. |
| R2 | MET | `plugins/sp/skills/spec-decomposition/references/decomposition.md:175`, `plugins/sp/skills/spec-decomposition/references/decomposition.md:578` and `plugins/sp/skills/spur-dev/references/gate-checklists.md:59` passed the six-name and standard-default assertions in .spur/run/verify-1597-1598-1601.ts. |
| R3 | MET | `packages/app/tests/workflow/idea-pipeline-definition.test.ts:517` passed. The real workflow shell in `config/workflows/idea-pipeline.yaml:384` invoked the source CLI in a temporary project; it recorded [0.template], wrote the failure sentinel, and preserved the same bytes through decompose cleanup. Receipt: .spur/run/verify-1597-1598-1601-evidence.json. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — Batch schema template enum matches TASK_VARIANTS | MET | test | `packages/app/tests/workflow/idea-pipeline-definition.test.ts:669` passed and compares the ordered enum and exact property-key set against the Zod item schema. |
| AC2 — Decomposition guidance names the six variants | MET | command | `plugins/sp/skills/spec-decomposition/references/decomposition.md:175`, `plugins/sp/skills/spec-decomposition/references/decomposition.md:578` and `plugins/sp/skills/spur-dev/references/gate-checklists.md:59` passed the six-name and standard-default assertions in .spur/run/verify-1597-1598-1601.ts. |
| AC3 — A failed idea batch keeps its error for the retry | MET | test+command | `packages/app/tests/workflow/idea-pipeline-definition.test.ts:517` passed. The real workflow shell in `config/workflows/idea-pipeline.yaml:384` invoked the source CLI in a temporary project; it recorded [0.template], wrote the failure sentinel, and preserved the same bytes through decompose cleanup. Receipt: .spur/run/verify-1597-1598-1601-evidence.json. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Verdict: PASS

| Req | Status | Evidence |
|---|---|---|
| R1 | MET | `apps/cli/schemas/task-batch.schema.json:59` enum equals `TASK_VARIANTS` in order; parity test `packages/app/tests/workflow/idea-pipeline-definition.test.ts:663` pins enum and item-key parity with `taskBatchItemSchema.shape` |
| R2 | MET | `plugins/sp/skills/spec-decomposition/references/decomposition.md:175,579` and `plugins/sp/skills/spur-dev/references/gate-checklists.md:59` name the six variants with `standard` as the unlinked default |
| R3 | MET | `config/workflows/idea-pipeline.yaml:385` moves the failed `--json` capture to `$P-error.json` (`.spur/run/<runId>-idea-batch-create-error.json`), decompose cleanup leaves it and `:346` tells the retry to read it; pinned by `packages/app/tests/workflow/idea-pipeline-definition.test.ts:516` |

| AC | Status | Evidence Type | Evidence |
|----|--------|---------------|----------|
| AC1 — Batch schema template enum matches TASK_VARIANTS (req: R1) | MET | command | `bun test tests/workflow/idea-pipeline-definition.test.ts` passed (55 tests, incl. parity test at `:663`) |
| AC2 — Decomposition guidance names the six variants (req: R2) | MET | command | `bun test tests/workflow/self-contained-stage.test.ts` and `bun test tests/commands/workflow/index.test.ts` passed (workflow validate + self-contained rules) |
| AC3 — A failed idea batch keeps its error for the retry (req: R3) | MET | command | `bun test tests/workflow/idea-pipeline-definition.test.ts` passed (R3 test at `:516`) |

No P1–P3 findings. SECUA: the failure branch keeps error handling (tmp file is always created by the redirect, so `mv` is safe; success clears the error), no secrets, no new dependency, no API break. Architecture: parity lives beside the existing schema test and the workflow error capture stays inside the one shell action that owns `$P`.

### References

<!-- Links to failing logs, related issues, tasks, docs, or external references. -->

### History

- 2026-12-14T23:24:10.166Z todo → wip (system)
- 2026-12-15T00:40:20.563Z wip → testing (system)
- 2026-12-15T00:40:21.818Z testing → done (system)

