---
schema_version: 1
name: Compose standalone fixall workflow and bounded targeted recovery
status: done
template: feature-impl
created_at: 2026-12-20T18:16:00.226Z
updated_at: "2026-12-20T20:50:07.154Z"
feature_id: D68
priority: P2
tags:
  - workflow
  - fixall
estimate_hours: 6

dependencies: ["1642", "1637"]
done_forced: "false"
done_reason: unforced close
---

## 1643. Compose standalone fixall workflow and bounded targeted recovery

### Background

Feature D68 R1/R3; depends on 1642 and 1637. qualityGateMain at packages/app/src/services/quality-gate.ts:1821 requires WBS; runQualityGate :1512 writes WBS receipts; command.gate at packages/app/src/workflow/actions/command-gate.ts:25,228-297 maps exit 0/1/other to PASS/FAIL/BLOCKED. Arbitrary custom commands can exit 2 on real failure. Current D67 API is not available until separate worktree lands.

**Refine corrections (2026-12-20)**
- Only --gate-log selects leaf; findings alone remains standalone. Command/leaf AC belongs to 1644.
- WBS/tree receipt cannot certify arbitrary standalone command; use host run-scoped evidence including command and relevant inputs, including authorized corpus files.
- Raw nonzero custom command and transport refusal differ; preserve actual exit/log through scoped adapter, retain existing command.gate taxonomy.
- Freeze state vars, progress and attempt budget, scope and current proof guards; no unchanged duplicate gate.

### Requirements

- [x] R1. Compose config/workflows/fixall-pipeline.yaml using existing engine, trusted preflight and bounded run-scoped gate→repair→recheck→report; no synthetic WBS or duplicate gate owner. Actual terminal outcome, no model-authored PASS.
- [x] R2. Enforce canonical workspace/scope, unrelated edit preservation, trusted exact command, complete log/exit/coverage, timeout/lock and current relevant input identity; reject missing/stale proof, scope escape and transport failure. Only current actual successful gate yields PASS.
- [x] R3. Default three repair attempts, zero disables repair; actual repair counts once, new actionable red continues within cap, unchanged identical failure stops without duplicate full gate. Persist attempt and recovery state; prove host/subprocess engine cases with real fixture commands.

### Acceptance Criteria

- [x] AC1 — Standalone fixall owns a bounded quality-gate repair workflow (req: R1, R3)
- [x] AC2 — Fixall scope and gate evidence are enforced (req: R2, R3)

Verification: real graph engine fixtures, actual gate exit/log, scope proof and gate/repair count; repair-only command parity belongs to 1644.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:11:52.225Z

- Synthetic WBS? No: shared run-scoped operation if needed.
- Raw custom exit 2? Distinguish real completed failure from transport/refusal without changing command.gate global semantics.
- D67 API? Pending 1637; re-audit actual names/seams on landing.

### Design

- Graph name fixall-pipeline, kind state-machine, preflight → gate → repair → recheck → report → done|failed|blocked; frozen validationCommand, scope, maxRetry=3, initialFindings, spurBin, executor and engine runId. Bound iterations above legal path; guards read recorded outcomes. No new user flags/verbs.
- D67 dependency 1637 must land; reuse actual shared gate/diagnostic operations or minimal non-task run-context seam. Existing task gate requires WBS; no synthetic task IDs. Preserve command.gate 0/1/other typed contract: normalize actual completed custom nonzero where diagnostic evidence is repairable via trusted shell/exec seam, distinguish usage/launch/timeout/signal as blocked; preserve raw exit and complete log. Existing lock/timeout/process-group mechanisms, no new scheduler. Never interpolate model command text.
- Run artifacts .spur/run/<runId>-fixall-<attempt>-gate.log, gate.status, findings.json, repair.json and summary. Reuse command.gate logFile, extractFindings and scanCoverageShortfalls. Bind trusted command+actual relevant inputs/contents; task tree capture excludes corpus by default, so use appropriate proof-input fingerprint excludeGlobs including relevant corpus or conservatively disallow reuse. Scope normalize file/dir, symlink containment, preserve unrelated pre-existing edits and detect drift. No destructive rollback. Fail closed on unavailable identity, stale evidence or unauthorized change.
- Red routes to focused repair work item with full log, scope and diagnostics, targeted probes. On actual changed inputs/evidence recheck once; repeated identical failure with unchanged input stops; existing transient retries remain separate bounded policy. Return real PASS only from authoritative current gate. 1644 owns activation and repair-only leaf, not graph recursion.
- Tests: actual engine fixtures in packages/app/tests/workflow/fixall-pipeline.test.ts; existing command-gate.test.ts, quality-gate-timeout/tree-receipt/lock tests. Cover healthy one full gate/no model; exit 2, coverage zero-test-fail, custom command with spaces, missing evidence, scope/symlink, dirty tree, no-progress, novel red, cap 0/3, interrupted/resume, timeout, lock. Validate/dry-run and composition budget decision; publish exact graph/vars contract to 1644.

### Plan

1. Require 1642 baseline and landed 1637; map actual API and author fail-first fixtures (R1/R2).
2. Compose graph and narrow reusable non-task gate seam, prove raw execution and diagnostics (R1/R2).
3. Add attempt/progress/scope/freshness and terminal guards; real engine/host/subprocess recovery proof (R2/R3).
4. Validate/dry-run and budget rationale, publish activation and fixture evidence to 1644 (R3).

### Solution

**Intent (1563):** goal — compose the standalone fixall workflow (`fixall-pipeline`) over the existing engine with one narrow non-task gate seam, bounded repair and changed-input recheck. non-goals — no new public CLI verb/flag, no wrapper/skill migration (1644), no engine fork, no `command.gate` semantics change. **AC1** (req: R1, R3), **AC2** (req: R2, R3).

**Change map**

| File | Change |
| --- | --- |
| `config/workflows/fixall-pipeline.yaml:1` | New state machine `fixall-pipeline` (`preflight → gate → repair → recheck → report → done|failed|blocked`, bound 64): trusted `validationCommand` var, `scope`, `maxRetry` default 3 (0 disables repair), `initialFindings`; one `fixall.gate` action per gate/recheck visit; one `agent.run` repair query; route tokens derived from the recorded gate route + cap; truthful summary/report artifacts; terminal `done|failed|blocked` with declared `terminalReason`s. |
| `packages/app/src/services/standalone-gate.ts:211` | Non-task gate seam `runStandaloneGate`: `.spur/run/` confined artifacts (complete log, status, raw `exit.json`, findings JSON, route, progress), scope normalization `normalizeStandaloneScope` (`:104`), completed-failure classification `classifyStandaloneGate` (`:87`), alternate-tree proof digest INCLUDING corpus via `createGitAlternateTree(cwd, [])`, no-progress skip on unchanged inputs, scope-drift rejection vs the pre-existing snapshot, host gate lock (`acquireGateLock`, `lock-timeout` BLOCKED), bounded process-group execution via the injected `ProcessExecutor`, `requireFiles` missing-proof rejection. |
| `packages/app/src/workflow/actions/standalone-gate.ts:32` | `fixall.gate` action runner: validates options and confines every artifact path beneath `.spur/run/` (`resolveRunArtifactPath`, 0785 R2) before any write/dispatch, forwards `childProcessEnv(context.vars)`, returns the seam outcome data. |
| `packages/app/src/workflow/builtins.ts:239` | Registers `StandaloneGateActionRunner` beside `CommandGateActionRunner` (shared executor + boundary). |
| `packages/app/tests/workflow/fixall-pipeline.test.ts:1` | Definition shape/topology, one query/no nested workflow, trusted command default, composition advisory errors empty + self-contained violations empty; seam helper probes (classification incl. completed exit 2 → FAIL vs timeout/signal BLOCKED; scope escapes/traversal/symlink; porcelain parsing); 7 real engine fixtures through `WorkflowAppService` + temp git repos + real `/bin/sh -c` commands: healthy (1 gate, 0 agent), completed exit 2 with cap 0, repair→PASS, no-progress skip (1 command run), cap 3 (4 gate runs, 3 repairs), scope escape (blocked, 1 run), timeout blocked (0 repairs). 14 pass / 0 fail. |
| `config/pipeline-budgets.json:85` | `fixall-pipeline` budget: `modelQueries: 1` (repair), `wallClockMs`/`tokenCostUsd` null (unmeasured until 1645), decision recorded (wbs 1643). |
| `packages/app/tests/workflow/replay-matrix.test.ts:78` | Registered `fixall-pipeline` as a canonical definition (`resumeRerunStates: []`, `pauseGates: []`, `entryClass: 'repeatable'`). |
| `config/test-lanes.json:453` | Registered the new test file as a direct test-lane entry. |
| `docs/design/workflow-owned-fixall.md:60` | §7 records the implemented graph/vars/seam/artifact/route/report contract and handoff to 1644 (focused skill path, wrapper entry, repair-only leaf). |
| `docs/03_ARCHITECTURE.md:253` | §6 entry for the shipped fixall workflow and its non-task gate seam. |
| `docs/04_DESIGN.md:36` | Index row updated to shipped graph + baseline report pointer. |
| `config/rules/strict/runtime-boundaries.yaml:139` | `no-direct-fs-io` exemption for `packages/app/src/services/standalone-gate.ts` (synchronous gate artifacts beside the host gate lock + realpath scope containment; mirrors `quality-gate.ts`). |
| `packages/app/tests/services/standalone-gate.test.ts:1` | Seam probes: exit classification (incl. completed exit 2 FAIL vs timeout/signal BLOCKED), scope containment (traversal/absolute/missing/symlink escape), porcelain parsing, missing-proof blocks without running the command. |
| `packages/app/tests/workflow/actions/standalone-gate.test.ts:1` | `fixall.gate` runner validation + `.spur/run/` confinement before any write/dispatch + one real gate attempt on a temp git repo. |

**Verification run this pass**

- `cd packages/app && bun test tests/workflow/fixall-pipeline.test.ts` → 14 pass, 0 fail, 4.35 s.
- `cd packages/app && bun test tests/workflow/{replay-matrix,composition-baseline,composition-lint,composition-advisory,run-cost-budget,builtins}.test.ts tests/rules/test-lanes.test.ts` → 106 pass, 0 fail, 1.4 s.
- `bun apps/cli/src/index.ts workflow validate config/workflows/fixall-pipeline.yaml --no-logo` → `workflow valid: fixall-pipeline`; composition advisories warn-only, zero errors.
- `bun run --filter @gobing-ai/spur-app typecheck` → exit 0; `bun run bundle:config` regenerated `apps/cli/config/workflows/fixall-pipeline.yaml`.
- `bun apps/cli/src/index.ts rule run --preset recommended-pre-check --fail-on warning --no-logo` → `All 49 rules passed — no violations found.` (after the gate-lane remediation).
- `cd packages/app && bun test tests/services/standalone-gate.test.ts tests/workflow/actions/standalone-gate.test.ts tests/workflow/fixall-pipeline.test.ts tests/rules/test-lanes.test.ts` → 45 pass, 0 fail.
- No full gate run inside implement (R4, task 0483); the pipeline `gate` state owns the deciding run.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/design/workflow-owned-fixall.md:60, config/workflows/fixall-pipeline.yaml:1 |
| R2 | MET | packages/app/src/services/standalone-gate.ts:211, packages/app/src/workflow/actions/standalone-gate.ts:32 |
| R3 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-fixall-baseline.test.ts tests/services/standalone-gate.test.ts tests/workflow/actions/standalone-gate.test.ts tests/workflow/builtins.test.ts tests/workflow/fixall-pipeline.test.ts tests/workflow/replay-matrix.test.ts (PASS), bun run test-pre-check (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-fixall-baseline.test.ts tests/services/standalone-gate.test.ts tests/workflow/actions/standalone-gate.test.ts tests/workflow/builtins.test.ts tests/workflow/fixall-pipeline.test.ts tests/workflow/replay-matrix.test.ts (PASS) |
| AC2 | MET | command | bun run test-pre-check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| ID | Severity | Finding | Disposition |
|----|----------|---------|-------------|
| P1 | — | None | — |
| P2 | — | None | — |
| P3 | — | None | — |
| P4 | Advisory | `workflow validate` reports five warn-level composition advisories (logical-command counts and a non-slash repair prompt) and zero errors; the repair prompt names the focused skill path authored by task 1644 and `/sp:dev-fixall` entry routing is 1644's scope. | Accepted; 1644 refines the wrapper/skill contract against §7 of the design doc. |

Verdict: PASS (R1 MET, R2 MET, R3 MET, AC1 MET, AC2 MET). Evidence: `packages/app/tests/workflow/fixall-pipeline.test.ts:304` (14 pass), `bun run rule run --preset recommended-pre-check` (49 rules pass).

### References

- Feature: D68

### History

- 2026-12-20T20:46:33.154Z todo → wip (system)
- 2026-12-20T20:50:05.602Z wip → testing (system)
- 2026-12-20T20:50:07.142Z testing → done (system)

