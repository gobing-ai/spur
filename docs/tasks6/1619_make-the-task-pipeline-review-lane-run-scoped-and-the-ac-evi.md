---
schema_version: 1
name: Make the task-pipeline review lane run-scoped and the AC evidence contract explicit
status: todo
template: feature-impl
created_at: 2026-12-18T18:18:03.734Z
updated_at: "2026-12-18T18:47:10.580Z"
feature_id: D96

priority: P1
estimate_hours: 5
ac_altitude: task-local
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

- [ ] R1. Both pipeline remediation counts are isolated by workflow run ID. A new run starts both counts at zero despite legacy WBS artifacts, including deferred gates; subsequent visits and continue of the same run preserve accumulated attempts. Standalone task gate behavior remains compatible.
- [ ] R2. A typed MET AC without a task-authored executable-evidence exemption must cite a captured passing test or command. A non-executable type (including omitted/n/a) yields an explicit ac-evidence-type rejection code identifying the canonical AC and allowed types in the existing typed-review-rejected blocker, prevents validatedReview/PASS, and preserves Markdown's current downgrade and diagnostics. Task-authored exemptions work for canonical IDs and declared aliases; answer-only tags confer no exemption. Both review prompt and reviewer Output Format explain the rule and actual evidence repair.
- [ ] R3. Independent run-scoped gate and review counters have caps qualityGateMaxFixAttempts and reviewGateMaxFixAttempts (both default 2). An actual red-gate repair consumes only gate attempts; a non-PASS review following a successful full or deferred gate consumes only review attempts. Preserve BLOCKED, approval denial, escalation, stop and retry-exhausted routing order.
- [ ] R4. Regression proofs execute the actual transition guards and increment action for fresh/continued run IDs, deferred/full paths, independent caps and typed/Markdown AC evidence. Workflow validation/composition lint, relevant tests and the task gate pass. No receipt-policy or generic workflow-engine change.

### Acceptance Criteria

- [ ] AC1 — Given a legacy WBS attempt file containing 2, a stale deferred gate-mode file and an exhausted prior run, when a different run reaches review after a deferred gate, then its first non-PASS review routes to remediate, writes only its own review count of 1, and subsequent same-run routing retains that count (req: R1).
- [ ] AC2 — Given a valid current typed cert with a resolving static-ref MET behavior AC, when submitted, then the persisted verdict has a typed-review-rejected blocker with ac-evidence-type, canonical AC ID and allowed test/command types, FAIL and no validatedReview; a real captured passing test/command or task-authored exempt static-ref passes, while an answer-only exemption does not. Markdown downgrade remains PARTIAL and both prompts state the executable-evidence contract (req: R2).
- [ ] AC3 — Given either a full PASS or deferred-success gate, when review repairs occur twice, then the third non-PASS review exits retry-exhausted with two review hops and no gate count change; an exhausted gate budget does not prevent a review repair and an exhausted review budget does not prevent a red-gate repair. Approval denial and blocked/stop gate routes retain precedence (req: R3).
- [ ] AC4 — Workflow validation reports valid with no new composition finding, focused workflow/typed/CLI/prompt checks pass, generated config is synchronized and the task-local spur-check passes (req: R4).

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

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: D96

### History

- 2026-12-18T18:18:44.520Z backlog → todo (system)

