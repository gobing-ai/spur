---
schema_version: 1
name: Make the task-pipeline review lane run-scoped and the AC evidence contract explicit
status: done
template: feature-impl
created_at: 2026-12-18T18:18:03.734Z
updated_at: "2026-12-18T21:36:31.588Z"
feature_id: D96

priority: P1
estimate_hours: 5
ac_altitude: task-local
done_forced: "false"
done_reason: unforced close
---

## 1619. Make the task-pipeline review lane run-scoped and the AC evidence contract explicit

### Background

Reported during a knowledge-kit worktree batch on 2026-12-17 (installed Spur 0.4.69; tasks 0556–0561, eight launches, twenty review rounds, eleven remediation hops). The external run IDs and counts are historical operator observations; their original logs were not independently retrieved during this audit. The current checkout independently confirms the three defects.

1. R1 — the two cap guards in `config/workflows/task-pipeline.yaml:1087-1088,1158-1159` read the WBS-scoped `-test-fix-attempt` file; the shared remediation entry increments it at line 607. `runQualityGate` resets it only on mode `run` (`packages/app/src/services/quality-gate.ts:1524-1537`). A deferred visit instead calls `runDeferredGate` (line 1851). Thus a new deferred run can inherit another run's exhausted budget. Reported symptom: fresh run 0b9c1105 for 0558 failed after the previous run 277485bf exhausted the review cap; 0559 behaved similarly.
2. R2 — typed validation projects canonical AC IDs and emits a blocker only when its rejection list is nonempty (`packages/app/src/services/task-review-evidence.ts:293-404`). A resolving static-ref MET AC can pass that validator; `finalizeVerdictRows` then downgrades it to PARTIAL (`task-verdict.ts:100-129,384-404`). The existing test at `packages/app/tests/services/task-review-evidence.test.ts:261` explicitly pins this behavior. Task 1592 records the executable-evidence requirement and the deferred receipt evidence gap in Review. The inline pipeline contract lists evidence types without the MET restriction (YAML lines 717-725), although the reviewer agent already states it (lines 248-252).
3. R3 — gate and review routing share a cap despite representing independent failed stages; the gate guard is at YAML 1087 and review guard at 1158. The shared remediate action has a run-bound gate outcome (`<runId>-gate.status`) used already at lines 610-626 to select review input. A deferred successful gate also emits typed PASS, with a separate WBS token DEFERRED (lines 1057-1064). Review repairs can consume the entire budget before a red recheck appears.

Out of scope: the reported abandoned G87 feature-verification RUNNING receipt and deferred/light-tier evidence capture gap recorded in 1592; changes to standalone gate execution/receipt semantics, review approval order, and feature linkage.

**Refine corrections (2026-12-18)**
- R1 valid: gate-visit.txt contains the numeric visit index, not deferred; gate-mode.txt contains deferred. The visit index is overwritten from the run-ID visit counter on each gate entry, so no owner stamp is required there. A run-ID-specific pair of attempt paths eliminates WBS collisions without a two-file owner protocol or generic workflow-start cleanup; standalone gate's legacy reset remains compatible.
- R2 valid: reviewer Output Format already describes the shared rule; clarify typed rejection and inline prompt rather than introducing a second rule. Existing typed test expects PARTIAL; the new blocker intentionally changes typed aggregate to FAIL while Markdown retains its existing diagnostic/downgrade. Canonical AC IDs expose an exemption bug: normalizeTitle strips bare AC1 to empty while taskAcExemptions stores normalized full titles. Bind author-tagged exemptions to canonical ID as well as title; preserve original title matching and prevent answer-only exemptions. A static anchor cannot simply be relabeled command; a real captured passing command/test ref is required.
- R3 valid: original Design reversed the guard locations; gate is 1087, review 1158. Classify the shared increment using the run-scoped typed gate outcome (PASS includes deferred); count FAIL separately, keep BLOCKED/approval/stop ordering. Exactly two repair hops are allowed, with the next non-PASS exit exhausting that lane.
- R4 test targets corrected: existing triage routing, proof-chain, guard parity baseline, typed validation and CLI verdict tests exercise these seams. D96 is the existing owner; no dependency added. WIP list empty and git worktree list contains only main at audit; existing project-start edits are unrelated and must be preserved. Bun 1.4.3 matches package.json, installed Spur 0.4.70; use source-local CLI and regenerate embedded config for implementation verification.

### Requirements

- [x] R1. Both pipeline remediation counts are isolated by workflow run ID. A new run starts both counts at zero despite legacy WBS artifacts, including deferred gates; subsequent visits and continue of the same run preserve accumulated attempts. Standalone task gate behavior remains compatible.
- [x] R2. A typed MET AC without a task-authored executable-evidence exemption must cite a captured passing test or command. A non-executable type (including omitted/n/a) yields an explicit ac-evidence-type rejection code identifying the canonical AC and allowed types in the existing typed-review-rejected blocker, prevents validatedReview/PASS, and preserves Markdown's current downgrade and diagnostics. Task-authored exemptions work for canonical IDs and declared aliases; answer-only tags confer no exemption. Both review prompt and reviewer Output Format explain the rule and actual evidence repair.
- [x] R3. Independent run-scoped gate and review counters have caps qualityGateMaxFixAttempts and reviewGateMaxFixAttempts (both default 2). An actual red-gate repair consumes only gate attempts; a non-PASS review following a successful full or deferred gate consumes only review attempts. Preserve BLOCKED, approval denial, escalation, stop and retry-exhausted routing order.
- [x] R4. Regression proofs execute the actual transition guards and increment action for fresh/continued run IDs, deferred/full paths, independent caps and typed/Markdown AC evidence. Workflow validation/composition lint, relevant tests and the task gate pass. No receipt-policy or generic workflow-engine change.

### Acceptance Criteria

- [x] AC1 — Given a legacy WBS attempt file containing 2, a stale deferred gate-mode file and an exhausted prior run, when a different run reaches review after a deferred gate, then its first non-PASS review routes to remediate, writes only its own review count of 1, and subsequent same-run routing retains that count (req: R1).
- [x] AC2 — Given a valid current typed cert with a resolving static-ref MET behavior AC, when submitted, then the persisted verdict has a typed-review-rejected blocker with ac-evidence-type, canonical AC ID and allowed test/command types, FAIL and no validatedReview; a real captured passing test/command or task-authored exempt static-ref passes, while an answer-only exemption does not. Markdown downgrade remains PARTIAL and both prompts state the executable-evidence contract (req: R2).
- [x] AC3 — Given either a full PASS or deferred-success gate, when review repairs occur twice, then the third non-PASS review exits retry-exhausted with two review hops and no gate count change; an exhausted gate budget does not prevent a review repair and an exhausted review budget does not prevent a red-gate repair. Approval denial and blocked/stop gate routes retain precedence (req: R3).
- [x] AC4 — Workflow validation reports valid with no new composition finding, focused workflow/typed/CLI/prompt checks pass, generated config is synchronized and the task-local spur-check passes (req: R4).

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-18T18:46:51.990Z

- Closed R1/R3: use run-ID files for both pipeline counters, preserve the legacy standalone gate artifact, and classify remediation by the typed run-scoped gate status. No general run-start cleanup or WBS owner stamp.
- Closed R2: use the existing typed rejection blocker with an explicit ac-evidence-type code; Markdown keeps its downgrade. Exemptions are task-author controlled and must survive canonicalization.
- Closed AC altitude: these are task-local regression criteria under existing D96, not additional feature ship scenarios. No feature lifecycle/link change.

### Design

**R1/R3 — run-scoped paths and lane selection.** In `config/workflows/task-pipeline.yaml`, freeze `.spur/run/<runId>-gate-fix-attempt` and `.spur/run/<runId>-review-fix-attempt` (missing means 0). Use quoted paths with $__runId throughout; first visit needs no destructive reset. Keep qualityGateMaxFixAttempts and add reviewGateMaxFixAttempts: "2" beside it. Gate cap guard (1087) reads only gate count; review cap guard (1158) reads only review count. In remediate onEnter's attempt increment (607), choose review file when this run's `<runId>-gate.status` is PASS (including DEFERRED); choose gate file when FAIL. Unexpected gate outcome must fail closed, preserving existing policy check before mutation. Increment selected counter once per entered repair action, then the existing gate re-entry and visit counter select run/recheck/deferred. Same-run continue resumes the existing action cursor/count; no reset on stage re-entry. No new action kind, public CLI, state or shared owner stamp. Preserve preceding approval/stop/BLOCKED/escalation guards and terminal reasons. Update comments describing the shared budget and the run record contract if it describes these active paths. Leave the legacy WBS attemptFile reset/return in quality-gate.ts for standalone compatibility; the pipeline ceases to read/write it. Existing WBS gate-visit file is a transient projection overwritten each gate visit; no stamp.

**R2 — shared evidence predicate and explicit rejection.** In `packages/app/src/services/task-verdict.ts` share the existing exemption predicate and evidence-type rule with `task-review-evidence.ts`. Extend taskAcExemptions to also store a distinct canonical AC identity key (e.g. `id:AC1`) for author-tagged numbered checklist/scenario entries, while preserving normalized titles. requiresExecutableEvidence checks the exact bare canonical key for typed rows and existing title matching for Markdown; never derive exemptions from cert-supplied tags. Reuse existing normalization and declaredCriteria/canonicalRowId (including feature ordinal aliases). In validateTypedReview, check the projected normalized AC rows before assembling checks: for each MET non-exempt row whose type is not test/command, append `ac-evidence-type:<canonical-id>:expected test or command` to rejections. Existing typed-review-rejected blocker lists codes and dominates aggregate; CLI verdict.ts already omits validatedReview on rejections and persists finalized rows. Keep finalizeVerdictRows downgrade as shared defense and preserve Markdown diagnostics. No new cert schema or verdict aggregate. Correct the existing typed non-exempt static-ref test from PARTIAL to FAIL with explicit rejection. Cover author exemptions on canonical ID and alias (checkbox and Scenario form), a forged exemption and actual captured command/test passing refs. A claimed command with only a source anchor is still rejected by resolveRefs.

In the YAML agent.run input (717ff) add a short sentence within the existing 1000-char composition cap: MET ACs require test/command unless task-tagged exempt; cite actual manifest refs. Update the already-present Output Format at `plugins/sp/agents/super-reviewer.md:248` and owning `plugins/sp/skills/code-verification/references/verdict-schema.md` to distinguish typed blocker from Markdown downgrade. Keep review answer contract/table/identities and typed schema intact. Deferred receipt capture is a separate recorded defect (1592).

**R4 — observable verification surfaces.** `packages/app/tests/workflow/task-pipeline-triage-routing.test.ts` executes actual first-passing guards; extend its staged variables/paths and run both lane caps independently. `task-pipeline-proof-chain.test.ts` executes gate-mode and remediate shells: seed legacy count + old run files, execute visit/action twice in same run, then with second run ID; confirm full/deferred successful path and red recheck use correct count. Adapt `task-pipeline-gate-bounds-and-lint-retry.test.ts` if its fixture defaults need the new cap. `guard-parity.test.ts` and fixtures/guard-parity-baseline.json: update artifact/variable inventory and only the two intentional guard command baselines per documented baseline protocol (lines 304-309); retain topology and other parity assertions. `packages/app/tests/services/task-review-evidence.test.ts` and `apps/cli/tests/commands/task/verdict.test.ts` cover validator/real CLI artifact including marker absence and Markdown parity; `plugins/sp/tests/super-reviewer-output-contract.test.ts` pins prompt and output text; check other affected fixtures/callers. Rebuild bundled CLI config from SSOT via build:bundle (generated output is not tracked). Use source-local CLI for validation. Run existing focused checks in each workspace with preload, then bun run spur-check. Save real command outputs and run identity/count assertions in Testing; do not use 1619's own live pipeline scratch as test fixtures. No external run required for reproduction; use temporary directories and production YAML commands. Existing unrelated dirty project-start edits need an isolated clean task implementation tree.

Resume boundary: ordinary host continue/replay uses the same run ID and never initializes or clears either count. A deliberate escalation return to remediate is a new onEnter dispatch (YAML 1010-1015), unlike continuing a paused action cursor. Preserve existing accounting of dispatched repair entries, including that re-entry, and exercise this case to ensure the same lane is charged; escalation itself retains its separate existing cap. Use parseChecklist's requirementId for author-tagged checkbox identity (including bold IDs), and the same Scenario/Scenario Outline ID grammar as declaredCriteria for author-tagged scenario identity.

### Plan

1. Establish source checkout and installed Bun/lockfile consistency; use source-local CLI, record current git status and isolate implementation from unrelated edits. Before changing code, extend existing proof-chain, triage-routing, validator and CLI verdict suites with failing R1–R3 cases from Design; capture their pre-fix failures using temporary fixtures.
2. Implement R1/R3 together in pipeline YAML: run paths, new default cap, result-based increment, guard predicates and comments. Exercise exact gate mode/guard/increment shells with seeded stale WBS/prior-run files and two run IDs, both deferred and full gate modes, then exhaust each lane independently. Update only intended guard baseline entries and inventory.
3. Implement R2's shared exemption/evidence predicate and typed rejections, preserve existing source-ref verification and Markdown behavior; update prompt, reviewer Output Format and verdict schema documentation. Verify canonical ID and alias exemption, forged tag, real captured command/test, no validatedReview on rejected cert.
4. Execute focused workflow/typed service/CLI/prompt tests in their workspaces and source-local workflow validate config/workflows/task-pipeline.yaml --json; ensure composition findings do not increase. Build bundle/link as repo requires for CLI changes and run bun run spur-check. Record file:line change map in Solution and repeatable evidence in Testing; defer feature-wide gate to feature lifecycle.

### Solution

**Goal:** make the task-pipeline review and gate repair lanes run-scoped with independent caps, and make the typed AC executable-evidence contract explicit. **Non-goals:** receipt policy, generic workflow-engine change, new cert schema, or feature linkage changes. **ACs addressed:** AC1, AC2, AC3, AC4.

| Changed site | What / why |
| --- | --- |
| `config/workflows/task-pipeline.yaml:43-44,171-177` | Declare `reviewGateMaxFixAttempts` (default 2) beside the gate cap; document both run-scoped counters. |
| `config/workflows/task-pipeline.yaml:593-617` | Remediate description + increment action now charge `.spur/run/<runId>-review-fix-attempt` on this run's typed PASS gate and `-gate-fix-attempt` on FAIL; any other/missing status exits non-zero (fail-closed). Five logical commands stay within ADR-115's warn cap (no composition finding). |
| `config/workflows/task-pipeline.yaml:718-737` | Review prompt states the MET AC executable-evidence rule and manifest-ref citation; total 972 chars ≤ 1000-char cap. |
| `config/workflows/task-pipeline.yaml:1091-1097,1162-1168` | Gate and review retry-exhausted guards read their own run-scoped counter and cap. |
| `packages/app/src/services/task-verdict.ts:370-425` | Shared AC exemption predicate and executable-evidence-type rule: `taskAcExemptions` also stores canonical `id:AC1` keys for author-tagged checkbox/Scenario items; `requiresExecutableEvidence` and `isExecutableEvidenceType` reused by both intakes. |
| `packages/app/src/services/task-review-evidence.ts:320,360-368` | `validateTypedReview` rejects a non-exempt MET AC whose type is not test/command with `ac-evidence-type:<canonical-id>:expected test or command` in the existing `typed-review-rejected` blocker. |
| `packages/app/src/services/task-record.ts:345-361` | `acRowProves` normalizes tags/`(req: …)` clauses (via `normalizeTitle`) before alias matching so task-tagged AC items still resolve through declared aliases; spaced-hyphen behavior preserved. |
| `packages/app/src/services/quality-gate.ts:1524-1526` | Comment: the legacy WBS `-test-fix-attempt` reset/return stays for standalone `spur task gate`; the pipeline no longer reads/writes it. |
| `packages/app/src/services/project-start.ts:5,415-425,429` | Prerequisite base fix: route the loopback foreign-listener probe through the centralized `APIClient` instead of direct `fetch`, clearing the base tree's `no-direct-fetch` pre-check warning that blocked every gate; add the missing TSDoc on `startRegisteredProject` (post-check); probe behavior and its tests are unchanged. |
| `packages/app/tests/services/task-review-evidence.test.ts:296-380` | Typed R2 cases: canonical-ID and Scenario-form author exemptions, declared alias exemptions, forged cert tag, omitted/n/a types, anchor-only `command` rejection, rejected static-ref → FAIL. |
| `packages/app/tests/services/task-verdict.test.ts:720-744` | Markdown canonical `AC1` row is exempt only when the task item is tagged; untagged still downgrades. |
| `apps/cli/tests/commands/task/verdict.test.ts:277-302` | Real CLI typed cert with non-exempt static-ref fails with `ac-evidence-type:AC2` blocker and no `validatedReview`. |
| `packages/app/tests/workflow/task-pipeline-triage-routing.test.ts:175-184,319-333,377-430` | Executes the live guards for run-scoped counters, independent gate/review caps, and lane-selected increment/fail-closed behavior. |
| `packages/app/tests/workflow/task-pipeline-proof-chain.test.ts:313-440,632` | Executes gate visit/remediate shells across late WBS, stale mode, prior-run exhaustion, deferred success, same-run continuity and a fresh run ID. |
| `packages/app/tests/workflow/guard-parity.test.ts:89-92,132-134` | Guard-parity artifact/variable inventory adds the run-scoped counters and review cap. |
| `packages/app/tests/workflow/fixtures/guard-parity-baseline.json:80-89,130-139` | Refreshes only the two intentional cap-guard baseline entries. |
| `apps/cli/tests/commands/verification-evidence-evaluation.e2e.test.ts:136-139` | Ambiguous fixture cases are submitted as PARTIAL (a non-exempt MET static-ref AC is now rejected, not downgraded); evaluation accounting preserved. |
| `apps/cli/tests/fixtures/verification-evidence-evaluation.json:3` | Fixture note reflects the typed rejection rule. |
| `plugins/sp/agents/super-reviewer.md:247-254` | Output Format distinguishes typed `ac-evidence-type` blocker/no `validatedReview` from Markdown `evidence-rule-failed` downgrade and names actual evidence repair. |
| `plugins/sp/skills/code-verification/references/verdict-schema.md:84-99` | Owning schema documents the rejection code, downgrade parity and repair rule. |
| `plugins/sp/tests/super-reviewer-output-contract.test.ts:1-15,36-51` | Pins the new reviewer/schema contract text. |
| `docs/design/planning-workflow-contracts.md:120-122` | Adds `reviewGateMaxFixAttempts` to the pipeline var list. |
| `docs/design/run-record-contract.md:189` | Notes run-scoped gate/review repair counters beside the legacy WBS counter. |

Verification run in the execution worktree: `bun apps/cli/src/index.ts workflow validate config/workflows/task-pipeline.yaml --json` → valid with zero composition findings; `bun run bundle:config` → `apps/cli/config: ok`; focused suites (`task-review-evidence`, `task-verdict`, `task-record`, `project-start`, CLI `verdict`, `verification-evidence-evaluation.e2e`, `task-pipeline-proof-chain`, `task-pipeline-triage-routing`, `task-pipeline-gate-bounds-and-lint-retry`, `guard-parity`, `super-reviewer-output-contract`) pass; `spur task gate 1619 light` PASS (20 files). The full `bun run spur-check` belongs to the pipeline `gate` state.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `config/workflows/task-pipeline.yaml:171-177`, `packages/app/tests/workflow/task-pipeline-proof-chain.test.ts:353` — executed actual gate-mode, transition and increment shells with legacy, exhausted prior-run and retained same-run counts; final focused run 50 pass, 0 fail (`.spur/run/1619-review-fix-final.log:56-60`). |
| R2 | MET | `packages/app/src/services/task-review-evidence.ts:360-368`, `packages/app/src/services/task-verdict.ts:379-425`, `packages/app/tests/services/task-review-evidence.test.ts:320`, `apps/cli/tests/commands/task/verdict.test.ts:277` — current typed rejection, author exemption/aliases, forged tag, omitted type, resolution and Markdown cases; app 374/0, CLI 19/0, plugin 110/0. |
| R3 | MET | `config/workflows/task-pipeline.yaml:614-615`, `packages/app/tests/workflow/task-pipeline-triage-routing.test.ts:391` — independent caps and exact, fail-closed lane selection. Reproduced corrupt multi-line PASS status accepting a repair, fixed selector to match whole token via jq, extended failing-before regression at line 421; 50 workflow tests pass after fix. |
| R4 | MET | Primary-tree feature stages 1–5 PASS: lint/types, 49 pre-check rules, 14,647 tests pass with 0 fail, and three post-check rules pass (`.spur/run/run_7ff954e1-e0a0-4daf-b098-6c526c1a4355-feature-verification.log:748-755`). Previous task-isolated spur-check also PASS, 14,635/0. Fixed the async worker pre-check issue at `apps/cli/src/commands/workflow/shared.ts:104` via the existing process-group boundary `packages/app/src/services/parallel-supervisor.ts:43`; 110 focused CLI workflow tests pass (`.spur/run/1619-async-workflow-tests.log`). Workflow valid, zero composition findings, bundled config synchronized. D96 all 13 stages PASS including heavy and strict completion, receipt run run_7ff954e1-e0a0-4daf-b098-6c526c1a4355. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/tests/workflow/task-pipeline-proof-chain.test.ts:353` actual YAML commands; final 50 workflow tests passed including the fresh/deferred and same-run counter assertions (`.spur/run/1619-review-fix-final.log:56-60`). |
| AC2 | MET | test | `packages/app/tests/services/task-review-evidence.test.ts:263`, `apps/cli/tests/commands/task/verdict.test.ts:277`, `plugins/sp/tests/super-reviewer-output-contract.test.ts:39`; app 374 pass, CLI 19 pass, plugin 110 pass. Evidence logs `.spur/run/1619-verify-app.log:408-411`, `.spur/run/1619-verify-cli.log:26-29`, `.spur/run/1619-verify-plugin.log:117-120`. |
| AC3 | MET | test | `packages/app/tests/workflow/task-pipeline-triage-routing.test.ts:404` and `packages/app/tests/workflow/task-pipeline-proof-chain.test.ts:353`. Invalid BLOCKED, multiline PASS/corrupt, PASS/FAIL and empty status fail with both counts unchanged. Both independent counters and deferred/full paths passed (`.spur/run/1619-review-fix-final.log:56-60`). |
| AC4 | MET | command | Workflow validate valid with zero composition findings (`.spur/run/1619-verify-workflow.json:952-954`), bundle config comparison exit 0; primary-tree feature stages 1–5 PASS, including 14,647 tests and all 52 pre/post rules (`.spur/run/run_7ff954e1-e0a0-4daf-b098-6c526c1a4355-feature-verification.log:748-755`); task-isolated spur-check exit 0 (14,635/0). D96 full feature verification PASS, all 13 stages; heavy end of log `.spur/run/run_7ff954e1-e0a0-4daf-b098-6c526c1a4355-feature-verification.log:837-844`; strict completion PASS. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

**Verdict:** PASS — all four requirements and four ACs trace to verified evidence; no P1–P3 findings.

| Priority | Dimension | Finding | Location | Disposition | Enforce |
| --- | --- | --- | --- | --- | --- |
| P4 (advisory) | Scope / Correctness | Base-tree prerequisite repair: the previously committed project-start loopback probe used direct `fetch` (blocking the repo-wide `no-direct-fetch` pre-check) and lacked TSDoc on `startRegisteredProject` (post-check); routed through the existing centralized `APIClient` and added the doc comment, behavior and project-start tests unchanged. | `packages/app/src/services/project-start.ts:415-427` | ACCEPTED | prose |

**Functional traceability**

- **R1 — run-scoped review/gate budgets (MET).** `config/workflows/task-pipeline.yaml:171-177` declares `reviewGateMaxFixAttempts` beside `qualityGateMaxFixAttempts`; the cap guards at `1091-1097` and `1162-1168` read only `.spur/run/<runId>-gate-fix-attempt` / `-review-fix-attempt`. `packages/app/tests/workflow/task-pipeline-proof-chain.test.ts:353` executes the actual visit, mode and increment shells against legacy WBS counters, stale deferred mode, an exhausted prior run, a same-run second repair and a fresh run ID; the increment command is 5 logical commands (within the ADR-115 cap) and `workflow validate --json` reports valid with zero composition findings.
- **R2 — explicit typed AC evidence (MET).** `task-verdict.ts:379-425` shares `taskAcExemptions`/`requiresExecutableEvidence`/`isExecutableEvidenceType`; tagged canonical checkbox/Scenario items get `id:AC<n>` keys while title matching is preserved, and `acRowProves` (`task-record.ts:345-361`) normalizes tags/`(req: …)` so declared aliases still resolve. `task-review-evidence.ts:320,360-368` appends `ac-evidence-type:<canonical-id>:expected test or command` for non-exempt MET ACs with omitted/n/a/static-ref types, which produces a blocker and omits `validatedReview` via the CLI verdict path; Markdown keeps its `PARTIAL` downgrade and diagnostics. Prompt and reviewer/schema docs state the rule and repair, pinned by `super-reviewer-output-contract.test.ts:39-51`.
- **R3 — independent lane counters (MET).** `config/workflows/task-pipeline.yaml:613-616` charges the review counter on this run's typed gate `PASS` (including deferred) and the gate counter on `FAIL`, exiting non-zero on any other/missing status. `task-pipeline-triage-routing.test.ts:377-430` executes both caps and the increment shell, proving BLOCKED/approval ordering survives and an exhausted gate budget does not block a review repair (and vice versa).
- **R4 — verification (MET).** `bun apps/cli/src/index.ts workflow validate config/workflows/task-pipeline.yaml --json` → valid, findings `[]`; `bun run bundle:config` → ok; focused suites in their workspaces pass; `spur task gate 1619 light` PASS; full `bun run spur-check` → 14635 pass, 0 fail, post-check 3 rules passed.

**SECUA / architecture notes**

- Security: no new input trust boundary; the lane selector maps only PASS/FAIL to fixed run-scoped filenames and fails closed otherwise. Exemption sources stay task-author-only; cert-supplied tags never exempt.
- Efficiency: gate/review counters are small flat files; no extra process or model calls. `workflow validate` keeps composition findings at zero.
- Architecture: the shared predicate stays in `task-verdict.ts` and is reused by `task-review-evidence.ts` rather than duplicated; config stays SSOT with regenerated bundled config.
- Tests: guard-parity inventory/baseline updated only for the two intentional cap guards; the evaluation e2e submits its ambiguous fixture rows as `PARTIAL` because a non-exempt MET static-ref AC is now rejected rather than downgraded.

### References

- Feature: D96

### History

- 2026-12-18T18:18:44.520Z backlog → todo (system)
- 2026-12-18T19:23:41.067Z todo → wip (system)
- 2026-12-18T19:35:09.882Z wip → testing (system)
- 2026-12-18T19:35:10.891Z testing → done (system)

