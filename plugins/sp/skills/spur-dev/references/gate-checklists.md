---
name: gate-checklists
description: "Pre-gate verification checklists for the five corpus-mutating gates in the spur-dev lifecycle, plus the terminal `testing → done` gate. Each checklist is what the agent verifies BEFORE entering the gate — additive to the CLI's schema validation, catching intent errors the CLI cannot."
see_also:
  - spur-dev
  - cross-cutting
  - execution-workflow
  - planning-workflow
---

# Gate Checklists

Each gate below mutates the corpus or commits the operator to a path. Verify every checkbox before
entering the gate. A failed checkbox means stop and fix — do not enter the gate hoping the CLI will
catch it (the CLI catches schema violations, not intent errors).

Run each checklist as an actual command sequence, not a mental confirmation:

1. Read the checklist for the gate you are about to enter.
2. Run each verification command (grep, `spur task check`, `spur self exec lint`, etc.).
3. If any checkbox fails: stop, fix, re-run. Do not enter the gate.
4. Only when every checkbox passes: enter the gate (run the CLI verb or trigger the workflow state).

## Task lifecycle transitions

SSOT: `task-lifecycle.yaml`.

    backlog → todo → wip → testing → done

- `wip → done` is **not** an edge. Go through `testing`.
- `done → wip` reopens (warning + mandatory History entry); `cancelled` is terminal.
- `blocked` is bidirectional with `todo`, `wip`, and `testing`.
- The two hard guards sit on `wip → testing` and `testing → done`; what the
  `testing → done` guard requires is in the [done gate](#done-gate-testing--done)
  section below.

## feature-check gate

Entered before `spur feature check <id> --strict` (idea-pipeline `feature-check` state — the
AC-validation gate `/sp:dev-plan` also routes through since D5-K).

- [ ] Feature file has a non-placeholder `## Goal` and `## Scope` section.
- [ ] Acceptance criteria are R-numbered scenarios in Gherkin `Feature/Scenario` form (see `ac-style-guide.md`).
- [ ] Each scenario has a stable title (renaming after task creation breaks traceability).
- [ ] No `TODO`, `TBD`, or `???` placeholders remain in the feature body.
- [ ] The `## Out of Scope` section is present and non-empty (PRD-shaped features only).
- [ ] If `--auto` is set: the AC schema is locally valid against the BDD validator before the gate runs.

## batch-create gate

Entered before `spur task batch-create --file <json>` (idea-pipeline `batch-create` state — the
decomposition gate `/sp:dev-plan` also routes through since D5-K).

- [ ] The batch JSON is a bare array (not an object with a `tasks` key).
- [ ] Each entry uses only `task-batch.schema.json` fields (`additionalProperties: false` — no unknown keys).
- [ ] Each entry has a non-empty `name` (required).
- [ ] `feature_id` matches an existing feature (or is intentionally deferred with operator awareness).
- [ ] `parent_wbs` is set when the task is a child of a decomposition parent.
- [ ] `template` is one of `standard`, `feature-impl`, `issue`, `review`, `meta`, `brainstorm` — chosen per task shape (`standard` is the default).
- [ ] Requirements, AC, Design, and Plan section bodies are filled (not template placeholder comments) — schema permits empty but execution cannot run against empty sections.
- [ ] Dependencies are encoded in Background/Plan prose (the CLI does not expose `dependencies` as a field).
- [ ] On a `batch-create` failure, read the error envelope: it names each rejected item as `[<index>.<field>]` with the allowed values. There is no dry-run; the create is atomic, so a failed call writes nothing and can be retried.

## precheck gate

Entered before `task-pipeline.yaml` `precheck` state runs `spur task check <wbs>`.

- [ ] `spur task check <wbs> --json` returns no `error`-level findings.
- [ ] The task's `feature_id` resolves to an existing feature (or is explicitly deferred with operator awareness).
- [ ] The `## Requirements` section is non-empty and R-numbered.
- [ ] The `## Acceptance Criteria` section has at least one scenario with a verify command.
- [ ] The `## Plan` section is an ordered checklist (not prose).
- [ ] The `## Design` section, if present, does not contradict the parent feature's design.
- [ ] No `TODO`, `TBD`, or `???` placeholders in Requirements, AC, Design, or Plan.
- [ ] The evidence-channel precheck (0726 R2, folded into the pipeline guard by 1002) is
      enforced by `spur task check <wbs> --precheck` — the guard command itself. It parses the
      task content for an exact `evidence-channel: history_tool_call.args_raw[pi]`
      declaration and, when present, counts live pi rows with `args_raw` on
      `.spur/spur.db` via the domain read (fail-closed: unknown declarations, a missing
      database/table, and a zero count error). Tasks without a declaration pass without
      opening the database; size limits (10 R-items / 16 plan items) are checked in the
      same call. Tasks declaring a live-data evidence channel must import real history
      (safe importer, non-dry-run) before implementation begins.

## review gate

Entered before `task-pipeline.yaml` `review` state dispatches `sp:code-verification` (SECUA review).

- [ ] The implementation matches the task's `## Plan` checklist (every checked item maps to a code/test/doc change).
- [ ] `git status` shows only changes traceable to this task's Plan (no drive-by edits).
- [ ] Check receipt current: `spur task gate <wbs> status` reports `reuse: true` for
      `.spur/run/<wbs>-check-receipt.json` at the current digest; run `spur self exec check` only
      when it reports stale or missing (0940 — never re-run the full chain on a reusable receipt).
- [ ] New `biome-ignore` / `eslint-disable` suppressions: none, or each is justified inline.
- [ ] No new `console.*` in scripts (use a project logger if one exists).
- [ ] The `## Solution` section records the file:line change map and rationale.
- [ ] If the change is high-stakes (code/test/infra): raw gate tails are captured for the `## Testing` section.

## verify gate

Entered before the `task-pipeline.yaml` `review` state certifies a task verdict (D65 merged the
former `verify` state into `review`; standalone `/sp:dev-verify` applies the same list).

- [ ] The answer file (`.spur/run/<runId>-review-answer.txt` in the pipeline) is lint-clean before
      verdict derivation: `spur task verdict <wbs> --from-answer …` (0726 R3) lints the
      file first and rejects missing/duplicate/unknown R IDs, AC identities that are not an
      exact task checklist label or linked-feature scenario title, invalid status/evidence-type
      values, and empty evidence on any row. A lint failure fails the verdict step
      (fail-closed) before verdict derivation; an unresolvable task file fails open so
      pre-lint historical runs (8001–8005) stay reproducible.
- [ ] `spur task check <wbs> --as done --json` returns PASS.
- [ ] Every AC scenario has a corresponding verify command that exited 0.
- [ ] The `## Solution` section is filled (not the placeholder comment).
- [ ] The `## Testing` evidence (commands run + outcomes) is present in the verdict artifact —
      `spur task record` transcribes it deterministically (F92 0593 R1).
- [ ] The `## Review` section carries the review coordinator's findings table (or is bare for the
      record fallback) — verify never writes `## Review`.
- [ ] No gate was bypassed with `--no-verify`, `--force`, or a suppression comment.
- [ ] If `--auto` is set: the verdict is `PASS` (not `PARTIAL` or `FAIL`) — `--auto` does not auto-advance a failed verify.
- [ ] The task is ready for `spur task record <wbs>` and legal transition to `done`.

## done gate (`testing → done`)

The terminal chain link: `/sp:dev-verify <wbs> --next` transitions `testing → done` on the
(post-`--fix`) PASS verdict. The transition runs **three** gate layers in the order below; a
failure at any layer stops the transition with that layer's remediation. **No `--no-lifecycle`:**
these guards are the final defense-in-depth check before `done`.

> **Precondition — `/sp:dev-review` must have run first** on a standalone
> `--next` invocation. Verify mode is forbidden from writing `## Review` (code-
> verification SKILL.md Step 10), yet the done-gate's Review L3 layer (see
> below) requires a populated P1–P4 `### Review` table. So a standalone
> `/sp:dev-verify --next` on a task that skipped `/sp:dev-review` cannot reach
> `done` unaided — the stop message will name the missing Review. The Step 10
> write prohibition stays intact; the contract tension is real and intentional.
> Pipeline-driven runs satisfy this automatically (the pipeline's `review`
> state runs `/sp:dev-review` before `verify`).

When `--fix` is set, `--next` acts on the **post-fix** verdict: the fix pass repairs findings, the
skill re-verifies (Step 10's bounded loop), and the **re-verified** verdict drives the transition.
A `--fix all` that turns a FAIL into a PASS therefore reaches `done`; a residual UNMET after the
bounded retry does not.

### The three `testing → done` gate layers

The CLI verdict-artifact check runs first. The lifecycle adapter then checks provenance, Review L3,
and finally the workflow's `task check --as done` shell guard. The table groups the two complementary
done-row/verdict checks as one defense-in-depth layer even though they bracket the adapter checks.
The first denial wins; each denial names its own remediation. In verify-0293, the artifact check
passed, so provenance denied first and Review L3 denied on the retry.

| # | Gate layer | Triggers denial when | Remediation |
|---|------------|----------------------|-------------|
| 1 | **Done-row check + verdict artifact** (`spur task check <wbs> --as done` + `done-transition-guard.ts`) | The done-row check fails, or `.spur/run/<wbs>-verdict.json` is **missing** or has a non-PASS aggregate. **Missing artifact is a deny** (not a silent allow — closes the 0349 "done without verdict" class). The aggregate is recomputed from requirement/AC rows; the harsher of stored and computed wins. | Re-run `/sp:dev-verify <wbs>` until PASS (writes the artifact), or explicitly override with `spur task update <wbs> done --force-done --reason "<why>"`. Docs-only procedures meet the same layer: read-only measured verification
(answer file + `spur task verdict`) writes the standard `.spur/run/<wbs>-verdict.json` artifact
under proof-input digest bracketing; missing or non-PASS evidence is a refusal, never a synthetic
PASS stub. |
| 2 | **Provenance guard** (`lifecycle-adapter.ts`) | No pipeline-kind run link exists for `<wbs>`. | Run `/sp:dev-run <wbs>` through the full pipeline, use `/sp:dev-run <wbs> --mode implement --auto --next` for the explicit step chain, or record the audited bypass with `--provenance-bypass` on `spur task update`. |
| 3 | **Review L3** (`task-check.ts`) | `### Review` is empty, placeholder-only, or lacks a populated P1–P4 findings table. | Run `/sp:dev-review --tasks <wbs>`; verify cannot write Review because of the Step 10 prohibition above. |

When the verdict is **PARTIAL/FAIL**, or any gate layer fails: stop as review-pending — surface
the verdict (or the gate's blocking finding), leave the task at its current status, do NOT
transition to `done`.

> **Already-terminal task (`--force` re-audit):** when the task is already `done`/`cancelled`, a
> PASS verdict has no transition to make — `--next` is a no-op. The CLI prints the honest message
> `<wbs>: already <status> — no transition` (task 0292 R9) and exits 0. Do not expect a
> `testing → done` transition line.

> **Answer-file shape (R3).** The verify step's structured output (`.spur/run/<wbs>-verify-answer.txt`)
> is parsed by `spur task verdict` to derive the artifact. Free-form prose with no markdown
> requirement/AC tables parses to `verdict: "UNKNOWN"` and will deny the done-gate. The expected
> table format (`| Req | Status | Evidence |` and `| AC | Status | Evidence Type | Evidence |`)
> is documented in [sp:spur-cli `tasks/verbs.md` §Answer-file shape](../../spur-cli/references/tasks/verbs.md#answer-file-shape-what---from-answer-parses).
> The verify skill writes this shape automatically — operators only need it when hand-authoring
> an answer file or debugging an UNKNOWN verdict.

> **Focused checks before a full gate.** For every changed workflow definition, run `spur workflow
> validate <path> --json` after the final edit and check schema/template validity and composition
> errors. Exercise the changed shell or agent-input fixture before the repository suite. In Spur
> source, when adding a canonical workflow, register its replay classification and model-query
> budget, then run the existing `packages/app/tests/workflow/replay-matrix.test.ts` and
> `packages/app/tests/workflow/run-cost-budget.test.ts` from the application workspace before
> the full gate. For new native actions, run the matching action test and `bun run
> script-contract-check` from the repository root to catch plugin placement drift. For new proof
> branches, exercise success and invalidation paths
> with focused coverage. In Spur's source repository, a test that adds subprocess use must pass
> `spur self exec test-lanes-check` before the full gate; regenerate the manifest with the
> repository-owned generator if the classification changed.
>
> **Finding-rule discipline (ADR-108).** When checker policy changes, run focused tests and one explicit unsuppressed `bun run corpus-check` audit; record/reconcile essential failures without waivers (T10). Ordinary corpus commit prep checks changed tasks/features and their required linked evidence, not the corpus (T11). The baseline and regenerators remain deleted; tests are not a substitute for the explicit policy-change audit.
>
> **Transition-shim discipline (`transition-shim-check`, task 0541 / ADR-058).** Wired as an early step of `spur-check-feature` (second, after `link-check`) so a shim violation fails in ~0.3 s rather than after the test run. Two-sided against `config/transition-shims.json`: an `@transition-shim(<id>)` marker with no manifest entry fails as a **new unregistered shim**, **and** a listed entry whose marker is gone from source fails as a **stale entry**. Emptying the manifest is the definition of the agent-role transition being complete. A removal condition must be objectively checkable against the repository. Shapes: `docs/04_DESIGN.md` §2.5.

> **Sandbox test baseline (`bun run test` / `spur-check`).** In spur-new's restricted Bash sandbox
> `bun run spur-check` exits **1 regardless of code health**: ~24 tests bind real ports and the
> sandbox denies `listen`, so they fail environmentally. They cluster in seven suites — `spur
> projects CLI`, `startServer`, `createServerContext`, `healthModule`, `rpc client`,
> `project-start`, `ProjectRegistry` — and every one names a port/listen/`ps` error on the line
> above `(fail)`. Reproduce the class in one line:
> `bun -e 'Bun.serve({port:0, fetch:()=>new Response("x")})'`. `bun run test-cf` cannot run at all
> in-sandbox for the same reason.
>
> **Triage without a baseline run:** list the failing test *files*, then grep them for the surface
> you changed. If your change touches `commands/task/` and no failing file references task/lifecycle, the
> failure is not yours. This costs seconds and mutates nothing — do **not** `git stash` to get a
> clean baseline on a shared working tree. Treat any failure that does *not* name a port/listen/`ps`
> cause as yours until proven otherwise; the count is a moving baseline, not a constant.
