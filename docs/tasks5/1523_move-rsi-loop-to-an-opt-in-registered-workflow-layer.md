---
schema_version: 1
name: Move rsi-loop to an opt-in registered workflow layer
status: todo
template: feature-impl
created_at: 2026-12-03T00:38:51.189Z
updated_at: "2026-12-03T04:53:02.394Z"
feature_id: I626
priority: P3
tags:
  - workflow
  - config
  - rsi
  - i626

estimate_hours: 3
dependencies: ["1529"]
---

## 1523. Move rsi-loop to an opt-in registered workflow layer

### Background

Implements: R4 — rsi-loop is opt-in through a registered workflow layer

Blocked on consent EV (plan docs/plans/2026-12-02-capability-convergence-simplification.md, consent table). rsi-loop.yaml lives in the shared layer config/workflows/ and has 7 runs ever. bundle-config copies all of config/ (packages/app/src/builder/bundle-config.ts:45-60), so a folder outside config/workflows/ still ships but is not a shared-layer folder. References: plugins/sp/commands/dev-rsi.md, config/pipeline-budgets.json:56.

Design: docs/design/rsi-cross-project-compounding-and-gepa.md § Freeze to live callers (I626, proposed); eval report .spur/run/fbfe2f9c-a783-424f-b535-38ec4aa1919a-idea-eval-report.md.

**Refine corrections (2026-12-02)**

- Confirmed:
  - `config/workflows/rsi-loop.yaml` exists and `config/workflows-optional/` does not.
  - `bundleConfig` copies all of `config/` (`packages/app/src/builder/bundle-config.ts:40-62`), so the new folder ships under `apps/cli/config/workflows-optional/`, outside the shared layer.
  - The ADR-113 registered layer comes from `workflows.paths` (`docs/00_ADR.md:1758`).
  - The `rsi-loop` budget entry is in `config/pipeline-budgets.json`.
- Missed consumers that hard-code the shared path; they would break on the move:
  - `packages/app/tests/workflow/replay-matrix.test.ts:58,82-84`: `MATRIX` must equal the shared-dir listing exactly, so the `rsi-loop` row must go.
  - `packages/app/tests/workflow/rsi-loop-definition.test.ts:5,26` (`WORKFLOWS_DIR`).
  - `packages/app/tests/services/workflow-engine-evolution.test.ts:67`.
  - `config/config.example.yaml:70-73` (commented cadence `workflow run config/workflows/rsi-loop.yaml`).
  - `plugins/sp/tests/skill-structure.test.ts:2678-2681`, which asserts that `dev-rsi.md` runs `spur workflow run rsi-loop.yaml`. A bare name only resolves once the folder is registered, so the doc and the assertion change together.
- Cross-task note: after 1524, `evolution.cycle` always skips as not-configured. The opt-in workflow still runs lease → canary-settle → release. That is the plan's chosen degraded path (satellite § Freeze to live callers, decision 1), so no scope change.
- Environment: the working tree carries an uncommitted ts-libs 0.9.0 bump (task 1528) that does not boot (`packages/app/src/workflow/decide.ts:1`). Start from a tree clean of other tasks' changes, with the CLI booting.

### Requirements

- [ ] R1. Do not start until consent EV is recorded.
- [ ] R2. Move `config/workflows/rsi-loop.yaml` to `config/workflows-optional/rsi-loop.yaml`. `spur workflow list --json` no longer shows it by default.
- [ ] R3. With `config/workflows-optional` in `workflows.paths`, `spur workflow show rsi-loop.yaml --json` resolves it from the registered layer.
- [ ] R4. `/sp:dev-rsi` documents the opt-in registration and its commands still pass `skill-structure.test.ts`. `config/pipeline-budgets.json` keeps the `rsi-loop` entry, with its `source` naming the new path. The `config/config.example.yaml` cadence comment names the new path.
- [ ] R5. Tests that hard-code the shared path follow the move: the replay-matrix row is removed, and `rsi-loop-definition` and `workflow-engine-evolution` read `config/workflows-optional`.
- [ ] R6. `bun run --filter @gobing-ai/spur build:bundle` regenerates `apps/cli/config` with no `workflows/rsi-loop.yaml`.

### Acceptance Criteria

- [ ] AC1 — rsi-loop is opt-in through a registered workflow layer (req: R1, R2, R3, R4, R5, R6)
  Given the file is moved, when `spur workflow list --json` runs with the default config, then no `rsi-loop` entry appears and `apps/cli/config/workflows/` has no `rsi-loop.yaml` after `build:bundle`. With `config/workflows-optional` added to `workflows.paths`, `spur workflow show rsi-loop.yaml --json` reports layer `registered`. Tests: `packages/app/tests/workflow/replay-matrix.test.ts`, `packages/app/tests/workflow/rsi-loop-definition.test.ts`, `packages/app/tests/services/workflow-engine-evolution.test.ts`, `plugins/sp/tests/skill-structure.test.ts`.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T04:38:07.250Z

- **Why not delete the file?** The plan keeps an opt-in path (option (b)).
- **Does the bundle still ship it?** Yes, under `apps/cli/config/workflows-optional/`, which is outside the shared layer. Operators register the installed path if they want it.

#### Q&A entry — 2026-12-03T04:53:02.394Z

**Operator consent (2026-12-02): EV (freeze, option b) granted.** Move rsi-loop to an opt-in registered workflow layer (plan §5). The block on EV is lifted.

### Design

Chosen: the ADR-113 registered layer, with no new mechanism.

Rejected:
- Deleting `rsi-loop.yaml` (loses the opt-in path the plan keeps).
- A config feature flag (a new switch for one workflow).

Invariants:
- No other workflow moves.
- The `rsi-loop` budget key is unchanged.

### Plan

1. Step 0: confirm consent EV, a clean tree and a booting CLI. Failure cases: replay-matrix exact-set assertion, hard-coded test paths, dev-rsi command assertions, a budget checker that requires the shared layer.
2. Move the file; update the tests (R5), `dev-rsi.md`, the budgets `source` and `config.example.yaml` (R4).
3. Run `bun run --filter @gobing-ai/spur build:bundle` (R6).
4. Run `(cd packages/app && bun test tests/workflow tests/services/workflow-engine-evolution.test.ts)` and `(cd plugins/sp && bun test tests/skill-structure.test.ts)`; run `spur workflow list --json`, then `spur workflow validate config/workflows-optional/rsi-loop.yaml --json`, then `bun run spur-check`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

- Feature I626 (R4); `docs/design/rsi-cross-project-compounding-and-gepa.md` § Freeze to live callers; ADR-113.
- Related: 1524 (cycle deletion).

### History
