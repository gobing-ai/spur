---
schema_version: 1
name: Retire rsi-loop.yaml, settle decision outcomes, and remove legacy typesafe-only fallbacks
status: todo
template: feature-impl
created_at: 2026-12-17T23:12:27.674Z
updated_at: "2026-12-17T23:12:27.889Z"
feature_id: D96
priority: P1
tags:
  - workflows
  - decisions
  - cleanup
estimate_hours: 4

---

## 1609. Retire rsi-loop.yaml, settle decision outcomes, and remove legacy typesafe-only fallbacks

### Background

config/workflows-optional/rsi-loop.yaml still calls retired evolution.cycle (always returns skipped: evolution-not-configured) and carries an inert entry in config/pipeline-budgets.json. Separately, decision-readiness.ts and defaultDecisionMaker() in decision-hitl-responder.ts still hardcode typesafe / TYPESAFE_API_KEY instead of DecisionService, and task-evidence-support/gate-evidence lack outcome settlement while 3 catalog entries omit explicit parameters blocks.

### Requirements

- [ ] R1. Retire `config/workflows-optional/rsi-loop.yaml`: remove the YAML and its `config/pipeline-budgets.json` entry, record the retirement in `config/workflow-candidates.json`, remove commented schedule from `config/config.example.yaml`, and update `plugins/sp/commands/dev-rsi.md`, `promotion-commands.ts`, and related RSI tests.
- [ ] R2. Retire legacy `typesafe`-only `packages/app/src/workflow/decision-readiness.ts` and `defaultDecisionMaker()` in `packages/app/src/workflow/decision-hitl-responder.ts` so `self status` readiness and gate evaluation route through `DecisionService`.
- [ ] R3. Wire outcome settlement for `task-evidence-support` (against review/verify verdict) and `gate-evidence` (against downstream gate/operator override), and add explicit `parameters` declarations to `idea-recommendation`, `needs-design`, and `anatomy-validation-verdict`.

### Acceptance Criteria

- [ ] AC1 — Retired rsi-loop workflow is removed cleanly across config, docs, and tests (req: R1)
- [ ] AC2 — Decision outcomes settle and legacy typesafe-only decision paths are retired (req: R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Keep `canary-watch.ts`, `proposal-ingest`, and `workflow memory` (used by `serve.ts` and `history-anatomy.yaml`) intact while removing only the retired `rsi-loop.yaml` workflow artifact and dead `evolution.cycle` wiring. Route `self-status.ts` directly to `DecisionService.status()`.
- **Verification:** `workflow-promotion-check`, `workflow-cost-check`, `packages/app/tests/decision/`, `packages/app/tests/workflow/decision-gate-catalog.test.ts`, and `plugins/sp/tests/skill-structure.test.ts`.

### Plan

- [ ] Retire `config/workflows-optional/rsi-loop.yaml`, update `workflow-candidates.json`, `pipeline-budgets.json`, `config.example.yaml`, `dev-rsi.md`, and evolution/RSI tests.
- [ ] Replace `computeDecisionReadiness` and `defaultDecisionMaker()` with `DecisionService`.
- [ ] Add outcome settlement for `task-evidence-support` and `gate-evidence` plus explicit `parameters` in `idea-pipeline.yaml` and `history-anatomy.yaml` decision catalogs.
- [ ] Rebuild `apps/cli/config/` and run workflow + decision + plugin-smoke test suites.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
