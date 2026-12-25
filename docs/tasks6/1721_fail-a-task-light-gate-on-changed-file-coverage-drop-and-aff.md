---
schema_version: 1
name: Fail a task light gate on changed-file coverage drop and affected heavy-proof breakage
status: todo
template: feature-impl
created_at: 2026-12-25T02:05:42.545Z
updated_at: "2026-12-25T02:09:37.772Z"
feature_id: H16

ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 5
---

## 1721. Fail a task light gate on changed-file coverage drop and affected heavy-proof breakage

### Background

The task gate's first visit runs the affected-scope *light* tier (`spur task gate <wbs> light`; task 1322; actions `lint-changed`, `typecheck-changed`, `test-changed` in `.spur/config.yaml`). With the shipped `deferQualityGate: true` default (task 1111 / D65 1239), the full project gate (`bun run spur-check`) and the heavy proofs (`test-heavy`) run only at the integrated batch boundary / `spur feature check <id> --verify` (chain: gate-preflight → test-lanes-check → lint → rules-pre → test → test-post-check → check-deps → … → test-repo-wide → test-heavy).

**Observed gap (2026-12-24 G93/G94/B94 batch; record `.spur/run/worktree-runall-g93-g94-b94-9dc2-batch-report.md` §Deferred integrated gate).** All 13 completed tasks passed their per-task light gates, then the integrated boundary failed twice:

1. `bun run spur-check` exited 1 with **15724 pass / 0 fail** because three measured source files fell below the root `bunfig.toml` `coverageThreshold = { lines = 0.9, functions = 0.9 }` floor: `apps/cli/src/commands/projects.ts` 83.72 % funcs / 69.49 % lines; `apps/server/src/modules/observability/index.ts` 89.33 / 96.04; `packages/app/src/services/peer-store.ts` 88.24 / 93.88. Repaired by adding/extending 9 test files (15743 pass on re-run).
2. `spur feature check G93 --verify` failed in step 14 `test-heavy`: first `apps/cli/tests/workflow/dsh-executor-e2e.heavy.test.ts` (operator-env coupling; fixed separately), then four browser proofs that pass at base `573fecb366` but were red on the batch tree because their fixtures predated the G93/G94 auth contract — `apps/web/tests/board-base-path.heavy.test.ts`, `apps/web/tests/modules/protocol-surfaces-browser.heavy.test.ts`, `apps/web/tests/modules/files-browser.heavy.test.ts`, `apps/web/tests/operation-trace-browser.heavy.test.ts` — repaired by fixture updates (real sign-in exchange / unified env), after which feature verify went PASS in 13m43 and was reused for G94/B94.

Net cost: two integrated-boundary cycles after the task work was considered finished (~45 min), plus a deferred-gate batch losing its single-gate advantage. Grounding: H43/task 1322 owns the light tier and task 1239 (D65) the seven-state gate; H16 keeps the per-file 90/90 floor and measures the default path.

### Requirements

- [ ] R1. When a task's change leaves any changed source file below the per-file coverage floor (`bunfig.toml` `coverageThreshold = { lines = 0.9, functions = 0.9 }`) as measured by the covering tests for that file, the task gate's light visit fails naming the file and both ratios — before the integrated boundary.
- [ ] R2. When a task's change breaks an *affected* heavy proof (heavy test file whose loaded sources intersect the task's changed files), the light visit runs that affected heavy subset (bounded) and fails naming the test — instead of waiting for `test-heavy` at feature verify.
- [ ] R3. The light tier's cost stays bounded: no full-suite and no full `test-heavy` run per task; heavy files whose sources do not intersect the changed files do not run; record light-gate latency before/after on unchanged paths and keep the current budget (task 1322).
- [ ] R4. Attribution limits are explicit: a regression in shared inputs that no changed-path mapping attributes to this task stays at the integrated/feature-verify boundary and is reported there; the light receipt must not claim heavy coverage it did not run.
- [ ] R5. Tests cover the selection (changed-file coverage evaluation, affected-heavy subset, no-attribution fallback) and the failure messages; the gate reference documents the two added checks and their boundedness.

### Acceptance Criteria

```gherkin
Scenario: AC1 — A changed-file coverage drop fails the light gate by name (req: R1)
  Given a task whose changed source file's covering tests leave it under 90/90 per-file coverage
  When the task gate light visit runs
  Then it exits non-zero naming the file with its line and function ratios

Scenario: AC2 — An affected heavy proof fails the light gate (req: R2)
  Given a task that changes a source file a heavy proof loads
  When the task gate light visit runs
  Then the affected heavy test file is executed once and a failure is named with the test

Scenario: AC3 — The light tier stays bounded and unchanged paths are not charged (req: R3)
  Given a task whose changed files do not intersect any heavy proof's loaded sources
  When the task gate light visit runs
  Then no heavy file runs and the light latency stays within the recorded budget

Scenario: AC4 — Unattributed shared-input failures stay at the integrated boundary (req: R4; R5)
  Given a heavy-proof regression no changed-path attribution maps to the task
  When the batch reaches the integrated gate or feature verify
  Then the failure is reported there and the light receipt does not claim heavy passed
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

**Chosen approach.** Extend `spur task gate <wbs> light` (the affected-scope light tier) with two diff-derived checks: (a) for each changed measured source file, run its covering tests with coverage and compare against the per-file bunfig thresholds; (b) resolve the affected heavy test files via the changed-path → heavy-file mapping (config/test-lanes.json already enumerates the test lanes; use the same affected-path attribution the light tier uses) and run only those with `bun test --timeout 20000`. Reason: both failures observed on 2026-12-24 were attributable to the task diff and would have been caught inside the task's own gate.

**Rejected alternatives.**
- Run the full `test-heavy` per task: violates the bounded cost (H16 moved heavy proofs off the default path precisely for wall time); rejected.
- Leave both to the integrated boundary (current behaviour): costs a second 10-20 min gate cycle and breaks the deferred-gate single-pass contract; rejected.
- Lower the coverage floor or ignore the low files: violates H16's fixed 90/90 floor; rejected.
- A separate `heavy-changed` command: new public surface without need; reuse the light tier instead.

**Open design point to settle at implementation.** Where the heavy→source mapping comes from (existing lane registry vs a small manifest keyed by heavy file). When attribution is unknown, fall back to the integrated boundary (R4), fail-closed — the light receipt marks the heavy check as skipped/not-applicable instead of passed.

**Invariants.** Per-file 90/90 floor unchanged; `deferQualityGate` policy untouched; no new public noun/verb; light-tier time budget (task 1322) respected.

**Targets (read at implementation).** `packages/app/src/services/quality-gate*.ts` and the `task gate` command module; `.spur/config.yaml` light actions; `config/test-lanes.json` (heavy lane listing); root `bunfig.toml` thresholds; the gate reference doc `docs/design/…` (gate receipt contract, task 1322).

### Plan

- [ ] 1. Trace `spur task gate <wbs> light` selection (services + `.spur/config.yaml` actions + lanes config) and how heavy test files and their loaded sources are enumerated; record baseline light-gate latency on a clean tree.
- [ ] 2. Add changed-file coverage evaluation (per measured changed source file, covering tests with coverage vs bunfig thresholds) to the light visit with named findings.
- [ ] 3. Add affected-heavy selection and bounded execution (only heavy files whose sources intersect the changed files; skip with an explicit receipt status when attribution is unavailable).
- [ ] 4. Tests: unit for the selection + fixture for one low-coverage file and one affected heavy file; measure light latency before/after; document the checks and R4 gap; run the repo gate once.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: H16

### History

- 2026-12-25T02:09:37.772Z backlog → todo (system)

