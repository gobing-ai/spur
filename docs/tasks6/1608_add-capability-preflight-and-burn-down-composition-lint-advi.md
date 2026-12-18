---
schema_version: 1
name: Add capability preflight and burn down composition-lint advisories across shipped workflows
status: done
template: feature-impl
created_at: 2026-12-17T23:12:27.674Z
updated_at: "2026-12-18T00:51:20.118Z"
feature_id: D96
priority: P2
tags:
  - workflows
  - hygiene
estimate_hours: 4

dependencies: ["1606", "1607", "1609"]
done_forced: "false"
done_reason: unforced close
---

## 1608. Add capability preflight and burn down composition-lint advisories across shipped workflows

### Background

Only `task-pipeline.yaml` currently declares `requiresCapabilities`, leaving tree-mutating `agent.run` steps in `idea-pipeline.yaml`, `wrapup-pipeline.yaml`, and `measured-improvement.yaml` unguarded by `capability-preflight.ts`. Additionally, `collectCompositionAdvisory` reports 46 warning-level ADR-115 findings across shipped workflows (32 `shell-lines`, 2 `guard-lines`, 12 `agent-run-chars`), and `wrapup-pipeline.yaml` / `idea-pipeline.yaml` still use unbounded shell steps where `command.gate` or `run.artifact` apply.

**Refine corrections (2026-12-17)**
- Dependencies → added `dependencies: ["1606", "1607", "1609"]` because `1608` touches `history-anatomy.yaml`, `delegate-*.yaml`, `task-pipeline.yaml`, and `idea-pipeline.yaml` after those tasks complete.
- False premise on `agent-run-chars` 500-char threshold → verified `packages/app/src/workflow/composition-lint.ts:936-966` (`COMPOSITION_CAPS.agentRunInput = { lowSeverityBelow: 200, charsErrorAbove: 1000 }`): there is NO 500-char threshold; **every** non-slash `agent.run` prompt warns regardless of length, and protocol-pinned prompts (`delegate-*` `delegated-from:` prefix, `history-anatomy` prompts pinned in `skill-structure.test.ts:1191-1196` & `history-anatomy-cli.test.ts:832-840,922-934`) cannot start with `/` → revised R3 to burn down all **34 deterministic `shell-lines` (32) + `guard-lines` (2)** advisories to **0**, and convert slash-eligible prompts only where no protocol/test pin forbids it, explicitly accounting for the remaining non-slash protocol warnings.
- False premise on `feature-lifecycle.yaml:51-53` → verified `env -u __runId $spurBin feature check $featureId --verify --no-logo` is load-bearing (task 1246 R2, `feature-verification-scope.test.ts:315`), `command.gate` cannot unset env vars, and `feature-lifecycle.yaml` already has 0 advisories → removed `feature-lifecycle.yaml` from R2.
- False premise on `wrapup-pipeline.yaml` `doc-tripwire` → verified `wrapup-pipeline.yaml:180-183` executes an arbitrary user-configured shell string via `sh -c "$docTripwireCmd"` (`command.gate` rejects shell strings; `wrapup-pipeline.test.ts:909-912,975` pins `shellOf`) → removed `doc-tripwire` from R2; kept `metrics-record` (`command.gate` + updating `wrapup-pipeline.test.ts:314`).
- Guard parity baseline → verified `packages/app/tests/workflow/guard-parity.test.ts:256-315` freezes transitions + guards for `task-pipeline` and `idea-pipeline` (`fixtures/guard-parity-baseline.json`) → tightening `idea-pipeline.yaml` `ac-generate` guards MUST preserve boolean parity or regenerate `guard-parity-baseline.json` in the same commit.

### Requirements

- [x] R1. Add `requiresCapabilities: { fsWrite: available, processSpawn: available }` to all tree-mutating `agent.run` stages in `config/workflows/idea-pipeline.yaml` (`discovery`, `feature-create`, `ac-generate`, `system-design`, `decompose`, `ready-prepare`), `config/workflows/wrapup-pipeline.yaml` (`doc-sync`), and `config/workflows/measured-improvement.yaml` (`negative-control`, `candidate`).
- [x] R2. Convert deterministic CLI hops in `config/workflows/wrapup-pipeline.yaml` (`metrics-record`, updating `wrapup-pipeline.test.ts:314`) and `config/workflows/idea-pipeline.yaml` (`feature update`, `task batch-create`) to `command.gate`, and adopt `run.artifact` for key `.spur/run/` outputs in `wrapup-pipeline.yaml` (learnings/metrics) and `task-pipeline.yaml` (verdict/receipts).
- [x] R3. Burn down all **34** deterministic `collectCompositionAdvisory` warnings across `config/workflows/` (`32 shell-lines` across `task-pipeline` [17], `idea-pipeline` [7], `wrapup-pipeline` [5], `history-anatomy` [3], plus `2 guard-lines` in `idea-pipeline` `ac-generate`), preserve or regenerate `packages/app/tests/workflow/fixtures/guard-parity-baseline.json`, document any remaining non-slash protocol `agent-run-chars` warnings, and rebuild `apps/cli/config/`.

**Out of scope / Non-goals:** Converting `feature-lifecycle.yaml:51-53` (`env -u __runId` invariant) or `wrapup-pipeline.yaml` `doc-tripwire` (`sh -c "$docTripwireCmd"`) to `command.gate`; rewriting `composition-lint.ts` ADR-115 thresholds; changing `delegate-*` `delegated-from:` or `history-anatomy` test-pinned non-slash prompts.

### Acceptance Criteria

- [x] AC1 — Tree-mutating workflow stages declare capability preflight and burn down composition advisories (req: R1, R2, R3)

### Q&A

- **Closed decision (1608-Q1):** Target 0 `shell-lines` and 0 `guard-lines` advisories (burning down all 34 deterministic warnings); leave protocol/test-pinned non-slash `agent.run` prompts intact and documented rather than breaking `delegate-*` or `history-anatomy` pins.
- **Closed decision (1608-Q2):** Keep `feature-lifecycle.yaml:51-53` (`env -u __runId`) and `wrapup-pipeline.yaml` `doc-tripwire` (`sh -c "$docTripwireCmd"`) as `shell` actions.

### Design

- **WHAT / WHY / WHERE:** Complete capability-preflight coverage and eliminate all 34 multi-line shell/guard composition advisories across shipped `config/workflows/*.yaml`.
- **Frozen names & caps:**
  - `COMPOSITION_CAPS` (`packages/app/src/workflow/composition-lint.ts`): `shell-lines` ≤ 5 logical commands; `guard-lines` ≤ 3 logical commands; `agent-run-chars` warns on any non-slash prompt.
  - `requiresCapabilities`: `{ fsWrite: available, processSpawn: available }` (skipped automatically for `executor: host` / `fleet` per `1607`, enforced for subprocess executors).
  - `run.artifact` paths MUST remain confined under `.spur/run/` (`run-artifact.ts:182-187`).
- **Algorithm / Tactics for 34-warning burndown:**
  1. Where a multi-line `shell` step checks a file or reads a var, replace with `file.exists` / `file.read.into-var` / `command.gate` / `run.artifact`.
  2. Where a `shell` step exceeds 5 logical commands due to boilerplate (`mkdir -p`, multiple `echo`/variable assignments), split into focused <=5-command actions or route through an existing `spur` CLI subcommand (never add new public nouns/verbs without operator consent per `AGENTS.md`).
  3. For `idea-pipeline.yaml` `ac-generate` guards (4 commands each → ≤3), simplify to read a single status/counter check written during `ac-generate:onEnter`, and verify `packages/app/tests/workflow/guard-parity.test.ts` (regenerating `fixtures/guard-parity-baseline.json` if guard text changes).
- **Anti-patterns (do NOT implement):** Do NOT weaken `COMPOSITION_CAPS` or add an advisory suppression list (banned by ADR-108 / `composition-advisory.test.ts:385-408`); do NOT touch `feature-lifecycle.yaml:51-53` or `wrapup-pipeline.yaml` `doc-tripwire`; do NOT shorten `agent.run` prompts expecting `agent-run-chars` to disappear (only `/` prefix clears it).
- **Primary file targets:** `config/workflows/{task-pipeline,idea-pipeline,wrapup-pipeline,measured-improvement,history-anatomy}.yaml`, `packages/app/tests/workflow/wrapup-pipeline.test.ts`, `packages/app/tests/workflow/fixtures/guard-parity-baseline.json` (if regenerated), `apps/cli/config/` (via `build:bundle`).
- **Dependencies:** Depends on `1606`, `1607`, and `1609` so all workflow structural edits settle before the final advisory sweep.

### Plan

- [ ] Run a baseline snapshot of `collectCompositionAdvisory` across `config/workflows/*.yaml` after `1606`, `1607`, `1609` land.
- [ ] R1: Add `requiresCapabilities: { fsWrite: available, processSpawn: available }` to `idea-pipeline.yaml`, `wrapup-pipeline.yaml`, and `measured-improvement.yaml`.
- [ ] R2: Convert `wrapup-pipeline.yaml` `metrics-record` (+ update `wrapup-pipeline.test.ts:314`) and `idea-pipeline.yaml` deterministic CLI hops (`feature update`, `task batch-create`) to `command.gate`, and add `run.artifact` registrations in `wrapup-pipeline.yaml` and `task-pipeline.yaml`.
- [ ] R3: Burn down every remaining `shell-lines` and `guard-lines` advisory to 0 across `task-pipeline.yaml`, `idea-pipeline.yaml`, `wrapup-pipeline.yaml`, and `history-anatomy.yaml`; update `guard-parity-baseline.json` if needed.
- [ ] Rebuild `apps/cli/config/` via `build:bundle` and verify with `packages/app/tests/workflow/{composition-lint,composition-advisory,composition-baseline,guard-parity,wrapup-pipeline,idea-pipeline-routing}.test.ts` and `spur workflow validate` on all shipped workflows.

### Solution

1608 R1–R3:

- **R1 capability declarations** — `requiresCapabilities: { fsWrite: available, processSpawn: available }` added to the tree-mutating `agent.run` stages: `config/workflows/idea-pipeline.yaml` (`discovery`, `feature-create`, `ac-generate`, `system-design`, `decompose`, `ready-prepare`), `wrapup-pipeline.yaml` (`doc-sync`), `measured-improvement.yaml` (`negative-control`, `candidate`).
- **R2 gates + artifacts** — `wrapup-pipeline.yaml` `metrics-record` became a `command.gate` (`task wrapup metrics --no-logo`, `softFail: true`, `timeoutMs: 120000`, `logFile`) plus a `run.artifact` for the run-scoped tasks capture; a `run.artifact` (`wrapup-learnings`, `requireExisting: false`) registers the learnings capture in `learnings-append`. `idea-pipeline.yaml` `feature-create` now writes Goal/Scope through two `command.gate`s (`goal-section`, `scope-section`) behind a precondition shell; its follow-up ledger shell is separate. `task-pipeline.yaml` `done` registers `run.artifact` for `.spur/run/<wbs>-verdict.json` (`task-verdict`) and `-check-receipt.json` (`task-check-receipt`, `requireExisting: false`). `task batch-create` (idea-pipeline `batch-create-run`) stays a shell: its stdout IS the JSON payload the next stage and tests consume (the gate's `logFile` conflates stderr), so it was split into focused actions instead — documented as a deliberate deviation.
- **R3 burndown to 0** — every shipped workflow now reports **0 `shell-lines` and 0 `guard-lines`** advisories (was 36 + 2): `task-pipeline` (20) — warnings/base-sha split, route writer trio, gate visit/mode projections via `jq`, approval + review status folds via `jq`, settlement loops, inline single-use vars, `${var:-default}` replaced by `case`/`$((n))` (the `${...}` form collides with engine template interpolation); `idea-pipeline` (9) — inlined vars, single-line `jq` predicates (no `;`), ac-generate route/readiness split, batch-create-run split, guard commands reduced to 3 (boolean parity preserved, `guard-parity` green); `wrapup-pipeline` (5) — inlined paths, `awk` for the learnings append; `history-anatomy` (4) — normalize is one `jq` pass, writer/append/settlement rewritten. Remaining **12 `agent-run-chars` warnings** are documented in `composition-advisory.test.ts` (5 protocol/test-pinned non-slash prompts; 7 slash-eligible with no slash command to pin to).
- Test pins updated: `idea-pipeline-definition.test.ts`, `task-pipeline-proof-chain.test.ts`, `task-pipeline-proportional-routing.test.ts`, `wrapup-pipeline.test.ts`, `pipeline-action-budget.test.ts` (idea 39→45, task 50→58), `skill-structure.test.ts` (approval fold + gate mode), `apps/cli/tests/workflow-decision-scan.test.ts` (history-anatomy rescue anchors); `apps/cli/config/` rebuilt via `build:bundle`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | config/workflows/idea-pipeline.yaml:98, config/workflows/wrapup-pipeline.yaml:64, config/workflows/measured-improvement.yaml:59 |
| R2 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/decision/decision-service.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/workflow-engine-evolution.test.ts tests/workflow/actions/decide-catalog.test.ts tests/workflow/actions/decide-optional-catalog.test.ts tests/workflow/actions/evolution.test.ts tests/workflow/actions/hitl-confirm.test.ts tests/workflow/capability-preflight.test.ts tests/workflow/catalog-outcome-wiring.test.ts tests/workflow/composition-advisory.test.ts tests/workflow/decide-validate-catalog.test.ts tests/workflow/decide.test.ts tests/workflow/decision-hitl-responder.test.ts tests/workflow/delegate-workflow-hardening.test.ts tests/workflow/idea-pipeline-definition.test.ts tests/workflow/idea-pipeline-routing.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/promotion-commands-coverage.test.ts tests/workflow/promotion-commands.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/task-pipeline-proportional-routing.test.ts tests/workflow/wrapup-pipeline.test.ts (PASS) |
| R3 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/decision/decision-service.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/workflow-engine-evolution.test.ts tests/workflow/actions/decide-catalog.test.ts tests/workflow/actions/decide-optional-catalog.test.ts tests/workflow/actions/evolution.test.ts tests/workflow/actions/hitl-confirm.test.ts tests/workflow/capability-preflight.test.ts tests/workflow/catalog-outcome-wiring.test.ts tests/workflow/composition-advisory.test.ts tests/workflow/decide-validate-catalog.test.ts tests/workflow/decide.test.ts tests/workflow/decision-hitl-responder.test.ts tests/workflow/delegate-workflow-hardening.test.ts tests/workflow/idea-pipeline-definition.test.ts tests/workflow/idea-pipeline-routing.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/promotion-commands-coverage.test.ts tests/workflow/promotion-commands.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/task-pipeline-proportional-routing.test.ts tests/workflow/wrapup-pipeline.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/self/status.test.ts tests/commands/status.test.ts tests/workflow-decision-scan.test.ts (PASS), cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/decision/decision-service.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/workflow-engine-evolution.test.ts tests/workflow/actions/decide-catalog.test.ts tests/workflow/actions/decide-optional-catalog.test.ts tests/workflow/actions/evolution.test.ts tests/workflow/actions/hitl-confirm.test.ts tests/workflow/capability-preflight.test.ts tests/workflow/catalog-outcome-wiring.test.ts tests/workflow/composition-advisory.test.ts tests/workflow/decide-validate-catalog.test.ts tests/workflow/decide.test.ts tests/workflow/decision-hitl-responder.test.ts tests/workflow/delegate-workflow-hardening.test.ts tests/workflow/idea-pipeline-definition.test.ts tests/workflow/idea-pipeline-routing.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/promotion-commands-coverage.test.ts tests/workflow/promotion-commands.test.ts tests/workflow/task-pipeline-proof-chain.test.ts tests/workflow/task-pipeline-proportional-routing.test.ts tests/workflow/wrapup-pipeline.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/self/status.test.ts tests/commands/status.test.ts tests/workflow-decision-scan.test.ts (PASS), cd packages/app && bun run typecheck (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | idea-pipeline (6 stages), wrapup-pipeline doc-sync and measured-improvement (2 stages) declare `requiresCapabilities: { fsWrite: available, processSpawn: available }` |
| R2 | MET | wrapup metrics-record → `command.gate` + `run.artifact`; idea feature-create Goal/Scope → two `command.gate`s behind a precondition shell; task-pipeline done → verdict + check-receipt `run.artifact`; batch-create-run kept a shell (stdout IS the JSON payload) and split into three actions |
| R3 | MET | 0 `shell-lines` / 0 `guard-lines` advisories across every shipped workflow (was 36 + 2); guard-parity baseline green; 12 `agent-run-chars` documented in composition-advisory.test.ts |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 | MET | command | gate:test:packages/app, gate:test:apps/cli, gate:test:plugins/sp, gate:typecheck:packages/app |

**Findings**
- P2 (accepted deviation): `task batch-create` stays a shell — `command.gate` `logFile` concatenates stdout+stderr, so it cannot own a parseable JSON payload.
- P2: action ratchets rose as the named change record (idea 39→45, task 50→58).
- P3 (residual): the `jq` one-liners are harder to read than the former shells; each is covered by a behavioral pin.

Residual risk: validated by unit/behavioral tests, not a live full run of task-pipeline after the edits.

Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-18T00:49:59.654Z todo → wip (system)
- 2026-12-18T00:51:18.431Z wip → testing (system)
- 2026-12-18T00:51:20.108Z testing → done (system)

