---
schema_version: 1
name: Migrate history-anatomy.yaml to native decide, command.gate, doctor.probe, and run.artifact
status: todo
template: feature-impl
created_at: 2026-12-17T23:12:27.669Z
updated_at: "2026-12-17T23:12:27.758Z"
feature_id: D96
priority: P1
tags:
  - workflows
  - decisions
estimate_hours: 3

---

## 1606. Migrate history-anatomy.yaml to native decide, command.gate, doctor.probe, and run.artifact

### Background

config/workflows/history-anatomy.yaml currently runs 22 unbounded shell steps with zero command.gate actions and shells out to `spur decision run anatomy-validation-verdict` + jq in validate:onEnter:3 (lines 298-318), bypassing workflows.decideDecisionMaker gating and composition-lint checks. It also omits doctor.probe at start and run.artifact on report publication.

### Requirements

- [ ] R1. Replace the `spur decision run anatomy-validation-verdict` shell block in `config/workflows/history-anatomy.yaml` with a native `kind: decide` action referencing catalog ID `anatomy-validation-verdict`, preserving `decision outcome` settlement (`clean`/`dirty`).
- [ ] R2. Convert deterministic CLI gates in `history-anatomy.yaml` (`anatomy-check`, `anatomy-assert-clean`, `anatomy-publish`, `proposal-ingest`) from unbounded `shell` to `command.gate` with explicit `timeoutMs` and typed status handling.
- [ ] R3. Add `doctor.probe` at `start` and `run.artifact` at `publish` for the generated report/provenance, and rebuild `apps/cli/config/` via `build:bundle`.

### Acceptance Criteria

- [ ] AC1 — History anatomy runs validation through native decide and command gates (req: R1, R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Use existing `WorkflowEngine` built-ins (`decide`, `command.gate`, `doctor.probe`, `run.artifact`) already validated by `composition-lint.ts`.
- **Compatibility:** Keep `catalog-outcome-wiring.test.ts` green by recording the `decide` invocation ID into the outcome settlement step.
- **Verification:** `spur workflow validate config/workflows/history-anatomy.yaml --json`, `packages/app/tests/workflow/composition-lint.test.ts`, and `catalog-outcome-wiring.test.ts`.

### Plan

- [ ] Inspect `history-anatomy.yaml` and `catalog-outcome-wiring.test.ts` expectations for `anatomy-validation-verdict`.
- [ ] Convert `validate` decision call to `kind: decide` and deterministic CLI hops to `command.gate`.
- [ ] Add `doctor.probe` at `start` and `run.artifact` at `publish`.
- [ ] Rebuild `apps/cli/config/` and run workflow validation + composition/outcome tests.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
