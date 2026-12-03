---
schema_version: 1
name: Move rsi-loop to an opt-in registered workflow layer
status: todo
template: feature-impl
created_at: 2026-12-03T00:38:51.189Z
updated_at: "2026-12-03T00:38:51.290Z"
feature_id: I626
priority: P3
tags:
  - workflow
  - config
  - rsi
  - i626

---

## 1523. Move rsi-loop to an opt-in registered workflow layer

### Background

Implements: R4 — rsi-loop is opt-in through a registered workflow layer

Blocked on consent EV (plan docs/plans/2026-12-02-capability-convergence-simplification.md, consent table). rsi-loop.yaml lives in the shared layer config/workflows/ and has 7 runs ever. bundle-config copies all of config/ (packages/app/src/builder/bundle-config.ts:45-60), so a folder outside config/workflows/ still ships but is not a shared-layer folder. References: plugins/sp/commands/dev-rsi.md, config/pipeline-budgets.json:56.

Design: docs/design/rsi-cross-project-compounding-and-gepa.md § Freeze to live callers (I626, proposed); eval report .spur/run/fbfe2f9c-a783-424f-b535-38ec4aa1919a-idea-eval-report.md.

### Requirements

- [ ] R1. Do not start until consent EV is recorded.
- [ ] R2. Move config/workflows/rsi-loop.yaml to config/workflows-optional/rsi-loop.yaml; spur workflow list no longer shows it by default.
- [ ] R3. With config/workflows-optional registered in workflows.paths, spur workflow show rsi-loop.yaml resolves from the registered layer.
- [ ] R4. /sp:dev-rsi documents the opt-in registration; config/pipeline-budgets.json keeps the rsi-loop entry with its new source path.
- [ ] R5. bun run --filter @gobing-ai/spur build:bundle regenerates apps/cli/config without rsi-loop in the shared workflows folder.

### Acceptance Criteria

- [ ] AC1 — rsi-loop is opt-in through a registered workflow layer

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: ADR-113 registered layer, no new mechanism. Rejected: deleting rsi-loop.yaml (loses the opt-in path the plan keeps) and a feature flag in config (new switch for one workflow). Invariant: no other workflow moves.

### Plan

1. Failure cases first: workflow-candidates or a test that expects rsi-loop in the shared layer; budget checker that requires every budget entry to resolve in the shared layer.
2. Move the file and update references.
3. Rebuild the bundle.
4. (cd packages/app && bun test tests/workflow); spur workflow list --json; spur workflow validate config/workflows-optional/rsi-loop.yaml.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
