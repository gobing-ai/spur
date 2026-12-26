---
name: code-verification
description: "Verify a task's implementation against requirements and AC; SECUA code review. Produces a PASS/PARTIAL/FAIL verdict with per-requirement evidence. Triggers: \"verify task\", \"verify this\", \"check the requirements\", \"code review\", \"SECUA review\", \"requirements traceability\", \"review the diff\"."
requires: [cli:spur, local-fs]
license: Apache-2.0
metadata:
  author: spur
  review_skills:
    - functional-review
    - code-improvement
  version: "1.0"
  platforms: "claude-code,codex,openclaw,opencode,antigravity"
  interactions:
    - reviewer
    - pipeline
  modes:
    - verify
    - review
  verdicts:
    - PASS
    - PARTIAL
    - FAIL
  openclaw:
    emoji: "🔍"
---

# Spur Code Verification

The **verifier** in the Spur execution loop. A coding agent reports "done" with overconfidence;
this skill is the deterministic counterweight that proves — or disproves — the claim against the
task's own requirements and Acceptance Criteria, then emits the canonical verdict artifact
through CLI verbs (section writes are owned by the review coordinator and the deterministic
`spur task record` close in `done` — F92 0593 R1).

It backs two commands:

| Command | Mode | Input | Output |
|---------|------|-------|--------|
| `/sp:dev-verify <wbs>` | **verify** | a task WBS | `.spur/run/<wbs>-verdict.json`; `record` transcribes `## Testing` |
| `/sp:dev-review --tasks <wbs>` | **review** (coordinator) | a task WBS (diff scope) | merged three-dimensional findings → `## Review` |

The verify mode is the **completion gate's evidence source**: it emits a machine verdict the
`task-pipeline.yaml` workflow reads before allowing `record → done`. A `PASS` clears the gate; a
`PARTIAL`/`FAIL` blocks it. This is what makes "done" mean *verified*, not *self-reported*. The
three `testing → done` gate layers (strict-core + verdict artifact, provenance guard, Review L3)
and their per-layer remediation are owned by
[gate-checklists.md](../spur-dev/references/gate-checklists.md) § done-gate.

## Why this skill exists (the gap it closes)

`spur task check` validates section **presence**, not content — it passes a hollow `## Testing`
heading. So presence-checking alone lets an agent march a task to `done` with empty evidence and an
implementation that doesn't match its AC. This skill supplies the missing **content** verdict:
it reads requirements and AC, maps each to evidence, and refuses to certify what isn't there. The
verdict artifact carries that signal to the pipeline gate (design §B).

## Cross-cutting rules (inherited from sp:spur-dev)

The CLI-gated section-write contract (every mutation via `spur task update --section --from-file`,
never a legacy `tasks` CLI) is the SSOT in
[spur-dev/cross-cutting.md](../spur-dev/references/cross-cutting.md) — this skill adds one rule of
its own: **the verdict artifact is the contract.** `.spur/run/<wbs>-verdict.json` is the machine
signal the workflow guard reads; always write it last, after the verdict is final.

The universal honesty gate — **no "done / passing / fixed / works" claim without fresh, pasted
verification evidence run this turn** — lives in that same file:
[Verification Before Completion](../spur-dev/references/cross-cutting.md#verification-before-completion).
The verify step is where it is enforced hardest: a PASS verdict is a completion claim, so it obeys the gate.

---

## Mode: verify (`/sp:dev-verify`)

The task-oriented path: prove the implementation satisfies the task's requirements + AC.

**Workflow-owned driver (D67).** `/sp:dev-verify` and each batch WBS run
`verify-pipeline.yaml`: the graph owns preflight, the full-tier quality gate, the
attempt-bound evidence manifest, deterministic certification (`spur task verdict` over the typed
cert + the independently observed gate state), bounded repair routing, truthful `spur task record`
and the strict feature shippability check. This skill supplies the model work items the graph
dispatches — one consolidated semantic review per unchanged attempt (Steps 3–9, 12 → the typed
cert with rows and severity-tagged `checks`) and the scoped repair work item
(`references/verify-remediation.md`). Step 10 describes the fix policy the workflow routes on; the
graph's per-lane caps and progress fingerprints bound the loop.

> **MCP tools:** before the first `spur` corpus command below, apply the
> [MCP-first rule](../spur-dev/references/cross-cutting.md#mcp-first-tool-preference-b92-task-1394).

### Step 1 — Load the task and parse flags

```bash
spur task show <wbs> --json
```

The JSON carries `{ wbs, name, status, filePath, content, frontmatter }`. Parse from `content`:

- `## Requirements` — the R-items (the traceability targets).
- `## Acceptance Criteria` / `### Acceptance Criteria` — checklist items and Gherkin scenarios (the
  AC targets). AC evaluation is mandatory when this section is non-empty; `--bdd` only tightens the
  scenario-to-test requirement.

Flags: `--agent <inline|auto|name>` (execution surface — inline default, with named escalation triggers taking precedence — see [cross-cutting.md](../spur-dev/references/cross-cutting.md#inline-default-execution-surface)), `--auto` (no confirmations), `--force` (bypass the terminal-status guard), `--fix <none|blockers-first|all>` (repair policy before the final verdict), `--focus <all|security|efficiency|correctness|usability|architecture>` (SECUA dimensions), `--bdd` (strict Gherkin scenario-to-test check), `--next` (on final PASS, advance through the normal lifecycle; stop on final PARTIAL/FAIL after remediation), `--skip-shippable` (alias `--skip-shipable`) — disable the feature-level **Shippable readiness gate** that otherwise runs when `--fix all` and a feature context exists (see Step 13).

### Step 2 — Status guard

Use `task preflight --operation verify`: skip cancelled tasks and reuse only current `VERIFIED` proof. Re-audit `STALE` or forced terminal tasks without reopening. Under the pipeline (`wip`/`testing`), proceed normally.

**Completion mode (explicit `--force --focus all --fix all --next`).** If a selected task is
`todo`, run `spur task preflight <wbs> --operation run --json`. Only a runnable admission
authorizes implementation. Use the existing guarded full task pipeline (`/sp:dev-run <wbs>`,
preserving the requested execution surface and auto profile, without wrap/commit flags).
Then re-read the task and run standalone verification with the original flags, including
`--force`. If the implementation failed, apply the authorized repair policy to the actual
implemented state; never attempt verify admission on an unstarted task. Backlog, dependency,
permission, or structural blockers remain explicit residuals. Do not reopen terminal tasks,
create new tasks, or expand the frozen scope. Ordinary verify retains its status guard.

### Step 3 — Establish the change scope

Determine which files the task changed. This step is the SSOT scope recipe:
`sp:functional-review` Step 3, `sp:code-improvement` Step 1, and `sp:super-reviewer` "Establish
scope first" defer here and must not restate it.

WBS mode — the union of files changed by the task's implementation commits, identified by the
`(<wbs>)` subject tag (else by commits that touched the task file), excluding the task file itself:

```bash
ROOT=$(git rev-parse --show-toplevel)
TASK_FILE=$(cd "$ROOT" && spur task show <wbs> --json | jq -r .filePath)
COMMITS=$(git log --format='%H %s' | grep -F "(<wbs>)" | cut -d' ' -f1)
# Untagged subjects (e.g. `feat(cli)!: …`): fall back to commits that also touched the task file.
[ -z "$COMMITS" ] && COMMITS=$(git log --format='%H' -- "$TASK_FILE")
for c in $COMMITS; do git diff-tree --no-commit-id --name-only -r "$c"; done \
  | sort -u | grep -vxF "${TASK_FILE#$ROOT/}"
# Empty scope → working-tree diff.
git status --porcelain
```

- No file-extension filter — `.md`/`.yaml` are first-class harness surfaces. Generated/lock files
  (`*.generated.mjs`, `bun.lock`) may be excluded by name, stated in the Scope line.
- Empty scope (no tagged commit, or tagged commits touch only the task file) degrades visibly:
  state `working tree` and the reason in the Scope line.

### Step 3p — Path scope (review mode only)

When the review target is a path, not a WBS, Step 3 does not apply — derive the scope from the
path: the tracked files under it, with the file count reported in the Scope line.

```bash
git ls-files -- <path>
```

Large scopes are fanned out by the review coordinator, not here.

### Step 4 — Requirements traceability gate (Phase 8)

For each `R{n}` in `## Requirements`, find implementation evidence in the changed files / tests and
assign a per-requirement status:

| Per-requirement status | Condition |
| ------------------------ | ----------- |
| **MET** | Concrete evidence (code + test) for the requirement exists in scope |
| **PARTIAL** | Evidence for part of the requirement only |
| **UNMET** | No implementation evidence found |

Record the evidence string (repo-relative `file:line`, command, or test name) per requirement —
this lands in `## Testing`.

**Cite what you actually read.** Evidence must be something you inspected this run and that
supports the requirement; nothing parses or re-checks the cell, so its accuracy is yours.

**External evidence (task 0584 / ADR-062) — legal citation form.** Evidence that lives OUTSIDE this
repository has a frozen non-anchor form: a named origin plus a backticked path with the line number
**outside** the backticks.

```
Evidence: @gobing-ai/ts-llm-jsonl-importer `src/mappers.ts` line 481 — omp call_id write
```

Use this form ONLY when the evidence genuinely lives outside `spur`'s working tree (a `@gobing-ai/ts-*`
source under `~/xprojects/ts-libs`, or a gitignored `.spur/run/**` artifact). In-repo evidence uses the
repo-relative backtick form `` `path:line` `` / `` `path:start-end` ``.

**Concrete anchors:** existing `file:line`s only, never globs or basenames, always repo-root-relative (`references/verdict-schema.md`).

### Step 5 — Acceptance Criteria guard

If the task has a non-empty Acceptance Criteria section, evaluate every checklist item and every
Gherkin scenario independently. This gate runs whether or not `--bdd` is set.

| Per-AC status | Condition |
| --------------- | ----------- |
| **MET** | The AC is satisfied by concrete evidence |
| **PARTIAL** | Some evidence exists, but a material condition is missing or only inferred |
| **UNMET** | No implementation evidence satisfies the AC, or a required scenario fails |
| **N/A** | The AC is explicitly non-applicable with a concrete reason |

Evidence is typed so weak proof is visible. Objective AC cannot be cleared by `llm-judge` alone —
pair qualitative judgment with deterministic or static evidence, or mark the row `PARTIAL`. Full
type list, the core-behavior executable-evidence requirement, and the CLI golden-path rule are the
contract in
[references/verdict-schema.md](references/verdict-schema.md#acceptance-criteria-evidence); apply it
here, don't re-derive it.

When `--bdd` is set, each Gherkin scenario must map to executable evidence (`test` or `command`) or
an explicitly reported missing-test condition. A missing executable mapping is `UNMET` when the
scenario is core to the task and `PARTIAL` only when the scenario is documented as advisory/deferred.

The answer file must include a stable AC table:

```markdown
### Acceptance Criteria Verification

| AC | Status | Evidence Type | Evidence |
|----|--------|---------------|----------|
| Scenario: CLI emits JSON | MET | test | `apps/cli/tests/foo.test.ts:42` |
```

**AC evidence follows the same rule as Step 4:** cite what you inspected this run.

### Step 6 — Design conformance (Phase 7a; Wave C / 0179 R1–R3)

Verify the implementation matches the **approved design**, not just the requirements. The `### Design`
section is the artifact the `refine` HITL gate approves; without this step, an implementation can
diverge completely from the chosen approach and still PASS requirements/AC.

**What to read.** Pull `### Design` from the task content (sub-bullets, chosen approach, invariants,
signatures, rejected alternatives, calibrated tradeoffs). The feature design satellite
`docs/design/<slug>.md` is consulted when one exists (calibration source for SECUA-A: patterns
blessed in DESIGN.md are not flagged).

**Classification.** For each non-trivial design claim, classify against the diff:

| Status | Condition |
| -------- | ----------- |
| **DONE** | The diff implements the claim exactly as written |
| **PARTIAL** | Some but not all sub-aspects of the claim are implemented |
| **NOT DONE** | The claim has no implementation in the diff |
| **CHANGED** | The implementation differs from the written claim |

**Rules.** A claim marked NOT DONE **without** a `### Solution` note is a silent deviation →
major finding, verdict drops to PARTIAL. A claim NOT DONE **with** a `### Solution` note asserting
goal-equivalent intent is a documented deviation → classify CHANGED, PASS-acceptable, no downgrade.
Diff hunks matching no Requirement/AC/Design/Plan item are scope-creep — surface a `scope-creep` row
in `checks[]`; SECUA-A escalates it to a major finding only past 50% of the diff. Patterns blessed in
DESIGN.md (or `docs/design/<slug>.md`) calibrate SECUA-A and are never flagged as drift.

Emit a `design-conformance` row into the verdict `checks[]`:

```markdown
| Check | Status | Evidence |
|-------|--------|----------|
| design-conformance | pass | 4/5 claims DONE; 1 CHANGED (Solution §3) |
```

### Step 7 — SECUA + quality review (Phase 7)

Review the changed code across the `--focus` dimensions (default all): **S**ecurity (secrets,
injection, unsafe input), **E**fficiency, **C**orrectness (null/edge handling, logic), **U**sability
(API clarity, error messages), **A**rchitecture (module depth, seam placement, coupling, locality).
Rank findings by severity (blocker / major / minor). See
[references/secu-review.md](references/secu-review.md). For review *depth* — structural remedies,
change sizing, honesty/anti-sycophancy, dead-code hygiene, and dependency discipline — the SSOT is
[code-review/references/review-lenses.md](../code-review/references/review-lenses.md); apply it here
rather than restating it.

When review exposes broader architecture friction rather than a localized defect, use
[references/code-improvement.md](references/code-improvement.md) to frame follow-up candidates
instead of silently expanding the current fix. LLM-as-judge reasoning is useful as a blind-spot
finder, but actionable findings must cite files, severity, and verification feasibility.

### Step 8 — Strict BDD scenario lens (if `--bdd`)

Apply the stricter mapping rules from Step 5 to Gherkin scenarios. Passed executable scenario →
MET; failed executable scenario → UNMET; no executable evidence → UNMET for core scenarios or
PARTIAL only when explicitly advisory/deferred. Fold the AC statuses into the aggregate verdict.

### Step 9 — Aggregate the preliminary verdict

Apply the aggregation rule in
[references/verdict-schema.md](references/verdict-schema.md#aggregation-rule): core UNMET or a
blocker finding → FAIL; core PARTIAL or an unresolved major finding (no FAIL) → PARTIAL; everything
MET or justified N/A → PASS. Minor/advisory findings do not block. Only `PASS` clears the pipeline
completion gate. Treat this aggregate as preliminary until Step 10 has applied the selected
fix policy and checked every required gate.

### Step 10 — Fix pass and required gate evidence

Read and execute [verify-remediation.md](references/verify-remediation.md) now. Run the selected
fix policy and resolve required gate failures before emitting a final verdict. Under
`verify-pipeline.yaml` the graph selects the policy route (`fixPolicy` none / blockers-first / all)
and the bounded repair hop; the work item repairs only the findings the route dispatched. With `--fix all`,
act on authorized repairs in this invocation, including a known red quality gate, and recheck
the final tree. A preliminary non-PASS result triggers repair, not chain termination.

### Step 11 — Emit the verdict artifact (the only verify output)

After Step 10 resolves the fix policy and gate status, assemble the evidence and **emit the
canonical verdict artifact** — verification writes no task section (F92 0593 R1). Under the pipeline **you** write
`.spur/run/<wbs>-verify-answer.txt` (0726 R3: host `expectFile`, never captured/overwritten); a
deterministic shell step derives `.spur/run/<wbs>-verdict.json`, and `record`
transcribes `## Testing` from it.

**Standalone** (`/sp:dev-verify` outside the pipeline), write the artifact yourself, then invoke
the deterministic Testing writer `spur task record` (section authorship never happens here):

```bash
# write .spur/run/<wbs>-verdict.json (shape in references/verdict-schema.md), then:
spur task record <wbs> --verdict-file .spur/run/<wbs>-verdict.json  # renders ## Testing, flips proven boxes
```

> **Corrections: the answer file is the source of truth.** `spur task record` re-transcribes
> `## Testing` from the verdict artifact — direct `--section Testing` writes are futile. Fix
> `.spur/run/<wbs>-verify-answer.txt` → `spur task verdict <wbs> --from-answer <file>` → re-record.

> **Keying rule for feature-linked tasks.** Key AC rows by the exact feature scenario title
> (`R1 — …`) or `AC-N`, so `record` can tick the aliased AC line.

> **Do not write `## Review` directly, ever.** The `## Review` section is owned by the
> `review` coordinator (`/sp:dev-review` → `sp:super-reviewer`), which merges
> `functional-review` + `code-verification` review mode + `code-improvement` fragments. The
> `spur task record` close backfills `## Review` from the verdict artifact **only** if the section is bare
> (`sectionIsBare` guard, `task-section-bodies.ts`) — a standalone compatibility fallback, never an
> overwrite of authored Review. Writing `## Review` here destroys the review step's
> three-dimensional findings.

### Step 12 — State the verdict and hand off (the gate contract)

Emit the final per-task verdict after remediation. Continue through Step 13 and Step 14 before
ending the invocation; the per-task line remains parseable for the pipeline:

```
Verdict: PASS    (or PARTIAL / FAIL)
```

**Answer-File Schema Contract (R2 / 0478).** The verify answer file (`.spur/run/<wbs>-verify-answer.txt`) MUST follow this exact structure so `spur task verdict --from-answer` can parse it:

```markdown
Verdict: PASS

### Per-Requirement Traceability
| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | `packages/app/src/foo.ts:42` |

### Acceptance Criteria Verification
| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| Scenario: CLI emits JSON | MET | test | `apps/cli/tests/foo.test.ts:42` |

### SECUA Review
| Priority | Dimension | Location | Finding |
| --- | --- | --- | --- |
| P4 | — | — | No findings (verify verdict PASS) |
```

The per-requirement traceability table MUST use `| Req | Status | Evidence |` (exactly this header, no `R#`/`R`/`Requirement` variant — `Status` in column 2 — and no extra columns between Req and Status). The Acceptance Criteria table MUST use `| AC | Status | Evidence Type | Evidence |`.
Cite a source for external API/library claims in the SAME evidence cell (repo `path:line`, the external named-origin form, or a URL) — reviewer-enforced, not linted.
**MUST NOT:** place a `Severity` column between `Req` and `Status`. The parser tolerates variants
as defense-in-depth; this contract is canonical.

Under the pipeline, the verifier owns the answer file `.spur/run/<wbs>-verify-answer.txt` (0726
R3): `Verdict: PARTIAL` first, append one row at a time, replace the verdict line only when all
rows are certified — interruptions leave usable partial rows; retries fill only missing IDs.
Host: `spur task verdict --from-answer` derives the verdict from the answer file, then runs
`spur task check` (R9). Vocabularies and the AC identity rule: `references/verdict-schema.md`. Sections follow the
Step 11 contract.

**Standalone** (outside the pipeline — no host derive step), write the answer file and
artifact yourself; shape and field-by-field contract in
[references/verdict-schema.md](references/verdict-schema.md):

```bash
mkdir -p .spur/run
jq -n --arg wbs "<wbs>" --arg v "<PASS|PARTIAL|FAIL>" \
  '{wbs:$wbs, verdict:$v, requirements:[...], checks:[...]}' \
  > .spur/run/<wbs>-verdict.json
```

For documentation-only, configuration-only, or skill-doc verification where no runtime coverage
measurement applies, include an explicit coverage line in the Testing evidence
(`Coverage: N/A (documentation-only change; no runtime code path added).`) — this satisfies the task
checker without pretending a coverage percentage was measured.

### Step 13 — Shippable readiness gate (feature-level)

Per-task PASS is **not** the same as “this feature is ready to ship.” After Steps 10–12, when the
gate is **active**, evaluate feature AC satisfaction via the existing CLI.

**When active**

| Condition | Gate |
| ----------- | ------ |
| `--fix all` **and** feature context **and** **not** `--skip-shippable` / `--skip-shipable` | **ON** |
| `--fix` is `none` or `blockers-first` | **OFF** (optional note: shippable not evaluated) |
| No feature context | **N/A** |

**Feature context**

- Single verify: task frontmatter `feature_id` (or `feature-id`).
- verifyall: explicit feature union or one shared `feature_id` (one strict check per feature); otherwise `Shippable: N/A`.

**Procedure (must run when active)**

1. Write verdicts only to **repo-root** `.spur/run/<wbs>-verdict.json` (CLI SSOT; never
   `docs/.spur/run` or other nested `.spur` trees). Ephemeral scratch may use `/tmp` or
   `/private/tmp`. Requirement / AC row `id`s in the verdict MUST match feature scenario titles
   (or `AC-N` aliases) so satisfaction can mark MET.
   **Writes first, one verification pass last.** The strict check reuses a feature-verification
   receipt only while its digest matches. Task/feature corpus (`docs/tasks*`, `docs/features*`)
   is cheap: a feature-spec or `.spur/context/learnings.md` edit stales `inputDigest`, but
   `spur feature check <id> --verify` reuses the code-suite PASS recorded over the identical
   `treeDigest` in seconds. Every other tracked or untracked file (design docs, config, source)
   changes `treeDigest` and forces a rerun of un-reused stages. Land every such write (fix-pass
   edits, residual closures, doc rows) before the first `spur feature check <id> --verify`; after
   it, write only task/feature corpus or learnings. A full rerun after `L4.feature-receipt-stale`
   means a code/config write slipped past this line: batch any remaining writes, then rerun once.
   Validate edited workflows before that pass. When a previous run found an independent failing
   gate such as `spur workflow cost --budget config/pipeline-budgets.json`, rerun that exact check
   on the current inputs before launching the full suite again. A persistent failure blocks
   shippability until it is resolved.
2. With `--next`, record the final PASS and perform the guarded current-task `testing → done`
   hop before this feature check (the batch does this for each task). A terminal re-audit needs no
   transition. A guard refusal remains a blocker; do not force completion.

   Run (0568 R6 monorepo-safe: SPUR_BIN env > local CLI > PATH):

   ```bash
   SPUR_BIN="${SPUR_BIN:-$([ -f apps/cli/src/index.ts ] && echo 'bun apps/cli/src/index.ts' || echo spur)}"
   $SPUR_BIN feature check <featureId> --as done --strict --json
   $SPUR_BIN task list --feature <featureId> --json
   ```

   If the only missing/stale evidence is the feature-verification receipt, run
   `spur feature check <featureId> --verify --json` using the declared feature gate, inspect the
   returned PASS/FAIL receipt, then repeat the strict check. Under `--fix all`, fix actionable
   failures of this gate in the authorized scope, recheck them narrowly, refresh affected task
   verdict evidence, and rerun the feature verification after the last repair. Other tasks'
   unfinished requirements remain explicit ship blockers rather than a reason to expand this task
   implicitly.

3. Classify **Shippable: PASS** only if **all** of:
   - Strict completion exits 0: PASS feature-verification receipts and required dogfood evidence.
     Projection changes no status; active-state checks are insufficient.
   - No finding whose code/message indicates **linked but unverified** scenarios
     (`L4_SCENARIO_UNVERIFIED`).
   - No **orphan / uncovered** feature scenarios (`L4_ORPHAN_SCENARIOS`,
     `L4_UNCOVERED_FEATURE_SCENARIO` / no covering task).
   - No **incomplete** linked tasks: every task with this `feature_id` is `done` or `cancelled`
     (always under this gate — not only when the feature status is `verifying`).
4. Emit a fixed block (answer file + operator summary). Examples:

   ```
   Shippable: PASS
   Feature: I1
   ```

   ```
   Shippable: FAIL
   Feature: I1
   Reasons:
   - scenario "R1 — …" linked but unverified (covering 0360)
   - incomplete tasks: 0364
   Recovery:
   - Graduate/implement work for unverified ship AC and re-verify those WBS, or
   - Align task AC titles to feature scenarios + ensure PASS+MET verdict rows, or
   - Use --skip-shippable only if this run is deliberately non-ship (research map only)
   ```

5. **Outcome folding**
   - **FAIL shippable:** the run is **not clean**. verifyall batch rollup must be at least
     **PARTIAL** (or **FAIL** if any task already FAIL). Include `"shippable": false` in `--json`
     batch summaries. Single verify: keep the per-task `Verdict: PASS|…` line, but always print
     `Shippable: FAIL` — do not present the session as feature-ready; if `--next` is set, state that
     feature ship is still blocked.
   - **PASS shippable:** print `Shippable: PASS`; per-task verdicts unchanged. With `--next`,
     after all selected task runs completed successfully and all linked tasks are done/cancelled,
     execute `spur feature advance <featureId> --to done --json`. Require exit zero and returned
     `status: done`; report the observed feature status and any guard refusal. For a single
     workflow-owned run the ship state performs this hop; the batch coordinator performs it once.
     Advance only with feature context, shippability enabled, and all selected tasks and feature checks PASS.
   - **N/A / skipped:** print `Shippable: N/A …` or `Shippable: SKIPPED (--skip-shippable)`.

**`--fix all` repairs** actionable gate findings, verdict id mismatches and in-task Testing gaps
for WBS in scope before reporting a residual ship blocker. Do not auto-create implementation
tasks for uncovered feature scope; report the specific Recovery required.

**verifyall:** run this step **once** after all per-task verifies (and their fix passes), not once
per WBS.

Full flag matrix and ops notes: [spur-dev/references/dev-operations.md](../spur-dev/references/dev-operations.md)
§ verify / verifyall.

### Step 14 — Report

Show the per-task verdict, per-requirement table, gate outcome (cleared/blocked), and the
**Shippable:** line from Step 13 when applicable. Under the pipeline the done-gate consumes the
verdict; for a direct `/sp:dev-verify` invocation the full report is the operator's summary.
With `--next`, invoke the router only after the final verdict, required gates and applicable
shippability have cleared; report an actual residual blocker after the authorized recovery, not
the first preliminary failure. Read the run-scoped result: `status: failed` is a residual
even if the canonical task verdict is PASS (for example an unresolved minor finding under
`--fix all` or feature advancement refusal). Include the certification and ship status in the
summary and do not route onward.

**`--next` on a terminal task (no-op surfacing).** The transition cannot fire; the verify report
line MUST state the no-op itself (e.g. `--next: no-op - task already terminal (<status>)`). The CLI
print is the machine signal, the report line the operator summary — both must agree so a terminal
re-audit is never misread as a successful `testing -> done` (dev-verify.md `--next` chain).

---

## Mode: review (`/sp:dev-review`)

The source-oriented path: SECUA review of a task's diff without the full traceability verdict. Runs
Step 3 (WBS target) or Step 3p (path target — a path target never derives scope from Step 3) plus
Step 7, and returns a **review fragment**. The `standalone-review` workflow persists the surrounding
`review-manifest/v1` artifact described by `/sp:dev-review`; the fragment itself remains report-only
and does not write a verdict, task section, or `done` transition (F92 0593 R1).

Flags: `--agent <inline|auto|name>` (execution surface — inline default, with named escalation triggers taking precedence), `--auto` (no confirmations), and `--focus <all|functional|security|efficiency|correctness|usability|architecture>` (review dimensions — **the single review `--focus` vocabulary is declared here (SSOT)**: `functional` routes to `sp:functional-review`, `architecture` to `sp:code-improvement` + SECUA-A, the SECUA lenses to Step 7; `dev-review.md`, `dev-operations.md` §2 and `flag-glossary.md#flag-focus` link here instead of restating a second list). Apply the [central contract](../spur-dev/references/cross-cutting.md#inline-default-execution-surface) before starting the review.

---

## Common Rationalizations

| Rationalization | Reality |
| --- | --- |
| "The AC is obviously met — I can see it in the diff." | Seeing code is not evidence. An AC is met only when a command or test tied to it exited 0 **this run**; paste it, or the AC is UNVERIFIED. |
| "All tests pass, so the verdict is PASS." | Green tests prove the suite's assertions, not that every AC has coverage. Map each AC to its evidence; an AC with no test is not covered by a passing suite. |
| "The implementer reported it works — I'll trust the summary." | A subagent success report is a claim, not a verdict. Verification **re-runs** the check; trusting the report is skipping the gate you were asked to be. |
| "It's a small diff, one AC — full traceability is overkill." | Diff size does not scale the honesty bar. Every AC gets a row in the traceability table regardless of diff size. |
| "This objective AC reads fine — `llm-judge` can clear it." | Objective AC (a test exists, a command exits 0, a file contains X) cannot be cleared by judgment alone; it needs the literal command evidence. |
| "PARTIAL is close enough to ship." | PARTIAL/FAIL leave the task at `testing` and surface to the operator. Rounding PARTIAL up to PASS is the exact dishonesty this gate exists to catch. |
| "All tasks PASS — the feature is shippable." | Per-task PASS can be research-only. Under `--fix all`, Step 13 must run `spur feature check`; missing implement cover ⇒ `Shippable: FAIL`. |
| "I'll skip feature check; the map looks done." | Without `--skip-shippable`, shippable is mandatory when `--fix all` + feature context. Omitting Step 13 is a gate skip. |

## Red Flags

- A PASS verdict with no per-AC evidence column, or evidence that is a description rather than a pasted command + exit status.
- Clearing an objective AC (`file exists`, `command exits 0`, `test named X passes`) with `llm-judge` instead of the literal check.
- A requirements table using `| R# | ... |` or placing `Severity` between `Req` and `Status` — the authoring contract is `| Req | Status | Evidence |`.
- A verdict authored from the implementer's summary without independently re-running the gate.
- Softening a FAIL to PARTIAL, or PARTIAL to PASS, to avoid surfacing to the operator.
- Skipping `spur task check <wbs> --strict-core` because "it passed last run" — stale evidence is not evidence.
- Findings written as "looks good" with no `file:line` anchor.
- `verifyall --feature … --fix all` reporting all-task PASS without a `Shippable:` line.
- Treating research/grilling tickets as ship cover for feature AC scenarios they do not implement.

## When to use

- **Verify a task before `done`** — the pipeline's `review` state certifies it (`spur task verdict`), or a manual `/sp:dev-verify`.
- **Audit completed work** — `--force` re-verifies a `done` task (compliance, post-merge).
- **Focused code review** — `/sp:dev-review` for SECUA findings on a diff.

Do **not** use this skill for:

- Driving the pipeline — that's `/sp:dev-run` → `sp:spur-dev` (execution half).
- Running tests / coverage — that's `/sp:dev-unit`.
- Constraint-rule gating — that's `sp:spur-cli` (deterministic, complementary).

---

## Gotchas

1. **Presence ≠ content.** `spur task check` passing is **not** a PASS verdict. This skill is the
   content gate; never conflate the two.
2. **Write the verdict artifact last.** The workflow guard reads it; a stale/partial file fails the
   gate misleadingly. Emit it only after the verdict is final (Step 12).
3. **Never direct-write the task file.** All findings go through `spur task update --section`.
4. **`PASS` is the only clear.** `PARTIAL` blocks the gate — there is no "good enough" pass.
5. **Bounded fix loop.** Repair and recheck using Step 10. Report persistent residuals when the
   bounded recovery makes no progress.
6. **Task PASS ≠ feature shippable.** When Step 13 is active, emit `Shippable:` and fold FAIL into
   batch cleanliness. Never auto-create implement tasks to clear shippable.

---

## Additional Resources

- [references/verdict-schema.md](references/verdict-schema.md) — the `VerifyVerdict` artifact shape
  and the per-requirement aggregation rule.
- [references/secu-review.md](references/secu-review.md) — the SECUA dimensions and finding-severity
  rubric.
- `plugins/sp/references/roles.md` — the Layer-1 role→tier table; this skill's verify/review modes
  run under the `reviewer` role (0538 R4: this file points at roles.md, it does not restate tiers).
- `task-pipeline.yaml` — the `review → done` gate that consumes the verdict.
- **`sp:spur-dev`** — the execution-half umbrella that drives the pipeline this skill gates.
- [references/code-improvement.md](references/code-improvement.md) — architecture-improvement lens
  for module depth, seam placement, locality, coupling, and testability.
- **`sp:functional-review`** — requirements-traceability peer review (R{n} → file:line,
  per-requirement MET/PARTIAL/UNMET). Dispatch when the `review` dimension needs functional
  traceability, not just SECUA: [../functional-review/SKILL.md](../functional-review/SKILL.md).
- **`sp:code-improvement`** — architectural-deepening peer review (5 signals, severity
  blocker/major/minor/advisory). Dispatch for structural friction rather than localized
  defects: [../code-improvement/SKILL.md](../code-improvement/SKILL.md).

---

## Platform Notes

### Claude Code

`spur` CLI via the Bash tool. Invoke via the `/sp:dev-verify` / `/sp:dev-review` commands, or
directly: `Skill(skill="sp:code-verification", args="verify <wbs> --fix all")`.

### Codex / OpenClaw / OpenCode / Antigravity

Run `spur` CLI via Bash; parse `--json`. Invoke the skill directly — the skill is the SSOT; the
commands are thin wrappers.
