---
schema_version: 1
name: Retire rsi-loop.yaml, settle decision outcomes, and remove legacy typesafe-only fallbacks
status: done
template: feature-impl
created_at: 2026-12-17T23:12:27.674Z
updated_at: "2026-12-18T00:19:20.498Z"
feature_id: D96
priority: P1
tags:
  - workflows
  - decisions
  - cleanup
estimate_hours: 4

dependencies: ["1606"]
done_forced: "false"
done_reason: unforced close
---

## 1609. Retire rsi-loop.yaml, settle decision outcomes, and remove legacy typesafe-only fallbacks

### Background

`config/workflows-optional/rsi-loop.yaml` still calls retired `evolution.cycle` (always returns `skipped: 'evolution-not-configured'`) and carries an inert entry in `config/pipeline-budgets.json`. Separately, `decision-readiness.ts` and `defaultDecisionMaker()` in `decision-hitl-responder.ts` still hardcode `typesafe` / `TYPESAFE_API_KEY` instead of `DecisionService`, and `task-evidence-support`/`gate-evidence` lack outcome settlement while 3 catalog entries omit explicit `parameters` blocks.

**Refine corrections (2026-12-17)**
- Dependencies → added `dependencies: ["1606"]` because both `1606` and `1609` update `packages/app/tests/workflow/catalog-outcome-wiring.test.ts` and `history-anatomy` decision wiring.
- `rsi-loop.yaml` callers & tests → verified 3 test files read `config/workflows-optional/rsi-loop.yaml` directly (`rsi-loop-definition.test.ts`, `workflow-engine-evolution.test.ts:68`, `actions/evolution.test.ts:106`), plus `plugins/sp/commands/dev-rsi.md:11-14,40-56` + `plugins/sp/tests/skill-structure.test.ts:2714,2720`. Verified `promotion-commands.ts:373-375` checks `workflows-optional` generically (`promotion-commands-coverage.test.ts:623`, `command-contract.test.ts:384`) → keep generic optional-layer support (just update the stale comment), and keep `canary-watch.ts` / `proposal-ingest` / `workflow memory` (used by `serve.ts` and `history-anatomy.yaml`).
- `decision-readiness.ts` & `self-status.ts` traps → verified: (a) `packages/app/package.json:15` exports `"./decision-readiness"` (must be removed); (b) `apps/cli/src/commands/self/status.ts:78` + 3 test suites (`apps/cli/tests/commands/status.test.ts:53-115`, `self/status.test.ts:270`, `packages/app/tests/services/self-status.test.ts:100-108`) depend on `aggregate.decisionMaker.{enabled, state, credentialPresent}`; (c) `DecisionService.create` (`decision-service.ts:245`) reads ambient `getEnvVars()` ignoring `ctx.env` (must thread optional `env`); (d) `IMPLICIT_MAKER = 'kev-local'` is `staticConfigured: true` even with `env: {}`, changing the old `TYPESAFE_API_KEY`-missing expectation unless `decisions.maker: typesafe` is configured.
- `defaultDecisionMaker()` callers → verified 3 tests explicitly assert `defaultDecisionMaker()` with `TYPESAFE_API_KEY` (`decision-hitl-responder.test.ts:11,121-137`, `decide.test.ts:88-108`, `decide.heavy.test.ts:1-47`) → keep `deps.decisionMaker` injectable for unit tests, return `degraded('no-backend')` / defer cleanly when omitted, and update those 3 test files.
- `gate-evidence` settlement gap → verified `decision-hitl-responder.ts:579-627` currently drops `served.invocationId` (not in `DecisionProvenance`, not in `hitl-confirm.ts`), AND `catalog-outcome-wiring.test.ts:60-68` explicitly asserts `expect(map['gate-evidence']).toBeUndefined()` → add `invocationId?: string | null` to `DecisionProvenance`, settle on interactive operator override / task completion, map in `.spur/config.yaml` + `config.{global,example}.yaml`, and update `catalog-outcome-wiring.test.ts:66`.
- Decision `parameters` gotcha → verified in `decision-service.ts:469` (`resolveDecisionInput`) that any parameter WITHOUT `default:` is required (throws `decision.rejected` if omitted), and `decide.ts:513` forbids `params.instructions` → every added parameter on `idea-recommendation`, `needs-design`, `anatomy-validation-verdict` MUST include `default: ""` (matching `config/decisions/executor.yaml:41`).

### Requirements

- [x] R1. Retire `config/workflows-optional/rsi-loop.yaml`: delete the YAML, remove `"rsi-loop"` from `config/pipeline-budgets.json:74-80` and the commented schedule from `config/config.example.yaml:70-73`, add a retirement record in `config/workflow-candidates.json`, update `plugins/sp/commands/dev-rsi.md` + `plugins/sp/tests/skill-structure.test.ts:2714` + `promotion-commands.ts:373` comment, and update/retire `rsi-loop-definition.test.ts`, `workflow-engine-evolution.test.ts:68`, and `actions/evolution.test.ts:106`.
- [x] R2. Retire `packages/app/src/workflow/decision-readiness.ts` (and its `packages/app/package.json:15` `./decision-readiness` export + `decision-readiness.test.ts`) and `defaultDecisionMaker()` in `packages/app/src/workflow/decision-hitl-responder.ts:331-344`: thread optional `env` into `DecisionService.create` / `getDecisionService`, derive `SelfStatusAggregate.decisionMaker` in `packages/app/src/services/self-status.ts:548-584` from `DecisionService.status()`, degrade/defer cleanly when no maker/service is injected in `decide.ts` / `decision-hitl-responder.ts`, and update `status.test.ts`, `self-status.test.ts`, `decide.test.ts`, `decide.heavy.test.ts`, and `decision-hitl-responder.test.ts`.
- [x] R3. Wire outcome settlement for `task-evidence-support` (in `task-pipeline.yaml` `done`/`failed` against task verification outcome) and `gate-evidence` (expose `invocationId?: string | null` on `DecisionProvenance` in `decision-hitl-responder.ts:50-62`, settle interactive operator overrides / downstream completion, update `.spur/config.yaml` + `config.{global,example}.yaml` `outcomeMap` + `catalog-outcome-wiring.test.ts:66`), add optional (`default: ""`) `parameters` blocks to `idea-recommendation`, `needs-design`, and `anatomy-validation-verdict`, and rebuild `apps/cli/config/`.

**Out of scope / Non-goals:** Removing `canary-watch.ts`, `proposal-ingest`, or `workflow memory` (actively used by `serve.ts` and `history-anatomy.yaml`); removing generic `workflows-optional` layer discovery from `promotion-commands.ts`.

### Acceptance Criteria

- [x] AC1 — Retired rsi-loop workflow is removed cleanly across config, docs, and tests (req: R1)
- [x] AC2 — Decision outcomes settle and legacy typesafe-only decision paths are retired (req: R2, R3)

### Q&A

- **Closed decision (1609-Q1):** Keep `canary-watch.ts`, `proposal-ingest`, `workflow memory`, and generic `workflows-optional` layer check in `promotion-commands.ts` (updating comment only) while deleting `config/workflows-optional/rsi-loop.yaml`.
- **Closed decision (1609-Q2):** Keep `deps.decisionMaker` injectable in `decide.ts` / `decision-hitl-responder.ts` for unit tests, removing only the hardcoded `createTypesafeProvider` `defaultDecisionMaker()` fallback.
- **Closed decision (1609-Q3):** Every new `parameters` entry on `idea-recommendation`, `needs-design`, and `anatomy-validation-verdict` MUST declare `default: ""` so `--evidence`-only callers never fail `resolveDecisionInput`.

### Design

- **WHAT / WHY / WHERE:** Complete retirement of the no-op `rsi-loop` workflow, unify all decision readiness/fallback surfaces onto `DecisionService`, and close the remaining decision reliability outcome loops.
- **Frozen names & contracts:**
  - `DecisionService.create(config, cwd, sharedRoot?, embeddedSchemas?, env?)` — when custom `env` is supplied to `getDecisionService`, bypass process-wide cache so `collectSelfStatus(ctx)` tests with synthetic `ctx.env` stay isolated.
  - `SelfStatusAggregate.decisionMaker` preserves `{ enabled, state, credentialPresent, provider }` where `provider` is `status.effectiveDefaultMaker.name` (no longer hardcoded `'typesafe'`).
  - `DecisionProvenance` (`packages/app/src/workflow/decision-hitl-responder.ts:50-62`): add `invocationId?: string | null`.
  - `outcomeMap` additions (`.spur/config.yaml`, `config/config.global.yaml`, `config/config.example.yaml`):
    - `task-evidence-support`: `supports: [passed]`, `contradicts: [failed]`.
    - `gate-evidence`: `yes: [passed, operator-yes]`, `no: [failed, operator-no]`.
  - Optional parameters with `default: ""` on `config/decisions/idea-pipeline.yaml` (`idea-recommendation`, `needs-design`: `featureId: { type: string, default: "" }`) and `config/decisions/history-anatomy.yaml` (`anatomy-validation-verdict`: `runId: { type: string, default: "" }`).
- **Anti-patterns (do NOT implement):** Do NOT delete `canary-watch.ts` or `proposal-ingest`; do NOT add required parameters (without `default:`) to `--evidence`-driven decision catalogs; do NOT mutate `process.env` in `self-status.ts`; do NOT add >5-line shell blocks in `task-pipeline.yaml` `done`/`failed` (respect ADR-115 `shell-lines` cap).
- **Primary file targets:** `config/workflows-optional/rsi-loop.yaml` (delete), `config/pipeline-budgets.json`, `config/workflow-candidates.json`, `config/config.{example,global}.yaml`, `.spur/config.yaml`, `config/decisions/{idea-pipeline,history-anatomy}.yaml`, `config/workflows/task-pipeline.yaml`, `plugins/sp/commands/dev-rsi.md`, `packages/app/package.json`, `packages/app/src/decision/decision-service.ts`, `packages/app/src/services/self-status.ts`, `packages/app/src/workflow/{decision-readiness.ts,decision-hitl-responder.ts,decide.ts,promotion-commands.ts}`, and tests named in R1–R3.
- **Dependencies:** Assumes `1606` has landed its `catalog-outcome-wiring.test.ts` and `history-anatomy.yaml` updates; leaves clean `task-pipeline.yaml` / `idea-pipeline.yaml` for `1608`.

### Plan

- [ ] R1: Delete `config/workflows-optional/rsi-loop.yaml`, update `pipeline-budgets.json`, `workflow-candidates.json`, `config.example.yaml`, `dev-rsi.md`, `promotion-commands.ts:373`, `skill-structure.test.ts:2714`, and the 3 RSI test files.
- [ ] R2: Thread optional `env` into `DecisionService.create`/`getDecisionService`; migrate `self-status.ts:548-584` to `DecisionService.status()`; delete `decision-readiness.ts`, its `package.json` export, and `decision-readiness.test.ts`; remove `defaultDecisionMaker()` from `decision-hitl-responder.ts` & `decide.ts`; update `status.test.ts`, `self-status.test.ts`, `decide.test.ts`, `decide.heavy.test.ts`, and `decision-hitl-responder.test.ts`.
- [ ] R3: Add `invocationId` to `DecisionProvenance`, wire `gate-evidence` and `task-evidence-support` settlement + `outcomeMap` entries + `catalog-outcome-wiring.test.ts:66`, and add `default: ""` `parameters` to `idea-recommendation`, `needs-design`, and `anatomy-validation-verdict`.
- [ ] Rebuild `apps/cli/config/` via `build:bundle` and verify with `workflow-promotion-check`, `workflow-cost-check`, `packages/app/tests/decision/`, `packages/app/tests/workflow/`, `apps/cli/tests/commands/{status,self/status}.test.ts`, and `bun run plugin-smoke`.

### Solution

1609 R1–R3:

- **R1 (rsi-loop retired)** — deleted `config/workflows-optional/rsi-loop.yaml`, `packages/app/tests/workflow/rsi-loop-definition.test.ts` and `decide.heavy.test.ts`; removed the `rsi-loop` budget entry (`config/pipeline-budgets.json`), the commented schedule (`config/config.example.yaml`), the heavy-lane row (`config/test-lanes.json`) and the `spur workflow validate rsi-loop` line in `plugins/sp/commands/dev-rsi.md` (now discloses the retired definition; `plugins/sp/tests/skill-structure.test.ts` updated). Added the retirement record to `config/workflow-candidates.json`; `packages/app/src/workflow/promotion-commands.ts` optional-layer comment made generic. The two tests that read the deleted YAML now carry inline fixtures of the exact slice they exercised (`workflow-engine-evolution.test.ts` canary settle, `actions/evolution.test.ts` lease-blocked graph).
- **R2 (decision readiness unified on DecisionService)** — deleted `packages/app/src/workflow/decision-readiness.ts` + its `packages/app/package.json` export + its test. `DecisionService.create`/`getDecisionService` take an optional `env` (a custom env bypasses the process-wide cache) and the instance resolves makers against `this.env`. `SelfStatusAggregate.decisionMaker` (`packages/app/src/services/self-status.ts`) is now `DecisionMakerReadiness { enabled, provider, credentialPresent, state }` derived from `DecisionService.status()`: `provider = effectiveDefaultMaker.name`, `credentialPresent` = that maker's `staticConfigured`, gated on the HITL switch. `defaultDecisionMaker()` removed from `decision-hitl-responder.ts` (also dropped from `decide.ts`): an uninjected maker degrades (`no-backend` in decide, `provider-unavailable` + legacy delegate / evidence defer in the responder). Tests updated: `apps/cli/tests/commands/status.test.ts`, `apps/cli/tests/commands/self/status.test.ts`, `packages/app/tests/services/self-status.test.ts`, `decide.test.ts`, `decision-hitl-responder.test.ts`.
- **R3 (outcome settlement + params)** — `DecisionProvenance.invocationId?: string | null` carries the catalog serve's ledger key; `hitl.confirm` publishes it as the run var `__decisionInvocationId`. `config/workflows/task-pipeline.yaml` settles: `gate-evidence` on an interactive operator override in `review`, both `task-evidence-support` and `gate-evidence` at the terminal states (`done` → `passed`, `failed` → `failed`, `--source task-completion`). `outcomeMap` entries added in `.spur/config.yaml`, `config/config.global.yaml`, `config/config.example.yaml` (`task-evidence-support: supports→[passed]/contradicts→[failed]`; `gate-evidence: yes→[passed, operator-yes]/no→[failed, operator-no]`) with `catalog-outcome-wiring.test.ts` updated. Optional `parameters` with `default: ""` added to `idea-recommendation`/`needs-design` (`featureId`) and `anatomy-validation-verdict` (`runId`). Ratchet + structural pins updated (`pipeline-action-budget.test.ts` 47→50, `task-pipeline-proof-chain.test.ts`).
- `apps/cli/config/` regenerated via `bun run --filter @gobing-ai/spur build:bundle`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/decision/decision-service.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/workflow-engine-evolution.test.ts tests/workflow/actions/decide-catalog.test.ts tests/workflow/actions/decide-optional-catalog.test.ts tests/workflow/actions/evolution.test.ts tests/workflow/actions/hitl-confirm.test.ts tests/workflow/capability-preflight.test.ts tests/workflow/catalog-outcome-wiring.test.ts tests/workflow/decide-validate-catalog.test.ts tests/workflow/decide.test.ts tests/workflow/decision-hitl-responder.test.ts tests/workflow/delegate-workflow-hardening.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/promotion-commands-coverage.test.ts tests/workflow/promotion-commands.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS), cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS), cd packages/app && bun run typecheck (PASS) |
| R2 | MET | packages/app/src/services/self-status.ts:560, packages/app/src/workflow/decision-hitl-responder.ts:61 |
| R3 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/decision/decision-service.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/workflow-engine-evolution.test.ts tests/workflow/actions/decide-catalog.test.ts tests/workflow/actions/decide-optional-catalog.test.ts tests/workflow/actions/evolution.test.ts tests/workflow/actions/hitl-confirm.test.ts tests/workflow/capability-preflight.test.ts tests/workflow/catalog-outcome-wiring.test.ts tests/workflow/decide-validate-catalog.test.ts tests/workflow/decide.test.ts tests/workflow/decision-hitl-responder.test.ts tests/workflow/delegate-workflow-hardening.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/promotion-commands-coverage.test.ts tests/workflow/promotion-commands.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/self/status.test.ts tests/commands/status.test.ts tests/workflow-decision-scan.test.ts (PASS), cd packages/app && bun run typecheck (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/decision/decision-service.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/workflow-engine-evolution.test.ts tests/workflow/actions/decide-catalog.test.ts tests/workflow/actions/decide-optional-catalog.test.ts tests/workflow/actions/evolution.test.ts tests/workflow/actions/hitl-confirm.test.ts tests/workflow/capability-preflight.test.ts tests/workflow/catalog-outcome-wiring.test.ts tests/workflow/decide-validate-catalog.test.ts tests/workflow/decide.test.ts tests/workflow/decision-hitl-responder.test.ts tests/workflow/delegate-workflow-hardening.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/promotion-commands-coverage.test.ts tests/workflow/promotion-commands.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS), cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/decision/decision-service.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/workflow-engine-evolution.test.ts tests/workflow/actions/decide-catalog.test.ts tests/workflow/actions/decide-optional-catalog.test.ts tests/workflow/actions/evolution.test.ts tests/workflow/actions/hitl-confirm.test.ts tests/workflow/capability-preflight.test.ts tests/workflow/catalog-outcome-wiring.test.ts tests/workflow/decide-validate-catalog.test.ts tests/workflow/decide.test.ts tests/workflow/decision-hitl-responder.test.ts tests/workflow/delegate-workflow-hardening.test.ts tests/workflow/pipeline-action-budget.test.ts tests/workflow/promotion-commands-coverage.test.ts tests/workflow/promotion-commands.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/self/status.test.ts tests/commands/status.test.ts tests/workflow-decision-scan.test.ts (PASS), cd packages/app && bun run typecheck (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | rsi-loop.yaml, rsi-loop-definition.test.ts and decide.heavy.test.ts deleted; budgets/example/test-lanes/dev-rsi.md/skill-structure updated; retirement recorded in config/workflow-candidates.json; inline fixtures in the two tests that read the YAML |
| R2 | MET | packages/app/src/services/self-status.ts:89/:560 — DecisionMakerReadiness from DecisionService.status(); decision-readiness.ts + export + test deleted; defaultDecisionMaker removed; optional `env` threaded into DecisionService |
| R3 | MET | packages/app/src/workflow/decision-hitl-responder.ts:61 (DecisionProvenance.invocationId), __decisionInvocationId run var from hitl.confirm, task-pipeline review/done/failed settlement shells, outcomeMap in .spur/config.yaml + config.global/example, `default: ""` parameters on the three catalogs |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 | MET | command | gate:test:packages/app, gate:test:plugins/sp |
| AC2 | MET | command | gate:test:packages/app, gate:test:apps/cli, gate:typecheck:packages/app |

**Findings**
- P3 (open, non-blocking): gate-evidence operator-override settlement fires only on interactive answers; under `profile=auto` the terminal states settle passed/failed — a maker yes that still fails records as an incorrect sample (intended).
- P4: `decisionMaker` dropped `connectivity`/`inlineSupport`; no consumer read them.

Residual risk: settlement shells are covered structurally/unit-level, not by a live terminal-state pipeline run.

Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-18T00:18:39.534Z todo → wip (system)
- 2026-12-18T00:19:19.491Z wip → testing (system)
- 2026-12-18T00:19:20.494Z testing → done (system)

