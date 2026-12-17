---
schema_version: 1
name: Harden delegate workflows with failureStates, doctor.probe, requiresCapabilities, and command.gate
status: todo
template: feature-impl
created_at: 2026-12-17T23:12:27.673Z
updated_at: "2026-12-17T23:12:27.817Z"
feature_id: D96
priority: P1
tags:
  - workflows
  - safety
estimate_hours: 2

---

## 1607. Harden delegate workflows with failureStates, doctor.probe, requiresCapabilities, and command.gate

### Background

config/workflows/delegate-install-sync.yaml and config/workflows/delegate-upstream-fix.yaml omit `failureStates: [failed]` (bypassing collectTerminalReasonViolations), omit `doctor.probe` and `requiresCapabilities` before `agent.run`, and run 3 raw shell steps (grep/sed/spur task update) in `record` without `command.gate` or sqlite-busy retries.

### Requirements

- [ ] R1. Add `failureStates: [failed]` and explicit failure transitions with `terminalReason` to both `config/workflows/delegate-install-sync.yaml` and `config/workflows/delegate-upstream-fix.yaml`.
- [ ] R2. Add `doctor.probe` preflight and `requiresCapabilities` on `agent.run` in both delegate workflows.
- [ ] R3. Replace the raw `spur task update` shell step in `record` with a bounded `command.gate` (with `timeoutMs` and `sqlite-busy` retry matching `task-pipeline.yaml`), and rebuild `apps/cli/config/`.

### Acceptance Criteria

- [ ] AC1 — Delegate workflows declare failure states, preflight capabilities, and bounded record gates (req: R1, R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Align both delegate workflows with `task-pipeline.yaml`'s preflight, failure-state, and bounded corpus-write conventions so `collectTerminalReasonViolations` and `capability-preflight.ts` cover them.
- **Verification:** `spur workflow validate` on both YAMLs plus `terminal-reason.test.ts` and `composition-lint.test.ts`.

### Plan

- [ ] Add `failureStates: [failed]`, explicit error transitions with `terminalReason`, and `doctor.probe` to both delegate YAMLs.
- [ ] Add `requiresCapabilities` to `request` `agent.run` and convert `record` corpus write to `command.gate`.
- [ ] Rebuild `apps/cli/config/` and run workflow validation + composition/terminal-reason tests.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
