---
schema_version: 1
name: Run Improvement Review durably and connect the daily schedule
status: todo
template: feature-impl
created_at: 2026-12-08T05:06:21.668Z
updated_at: "2026-12-08T05:06:24.642Z"
feature_id: I627
priority: P1

dependencies: ["1556"]
---

## 1557. Run Improvement Review durably and connect the daily schedule

### Background

After the reusable contract exists, add the coordinator workflow and connect the tracked daily history job under daily-improvement-review. Preserve the literal history import chain so job-exclusion prevents overlap with history-refresh, preserve timeout and single-flight behavior, and never auto-apply or auto-activate RSI. Require explicit approval, idempotent decisions, stale-target rejection, bounded direct-fix routing, and one meta task only when needed. Rubric: E3 D2 L2 C2 R2 = 11 -> decompose.

### Requirements

- [ ] R1. Add a durable improvement-review workflow that validates source/report identity, consumes typed proposals when present, records absent or malformed sidecars as ingestion gaps, and emits a review receipt when no action exists.
- [ ] R2. Pause or otherwise require explicit per-action operator approval before any direct fix or task write; never infer consent from automatic workflow profiles or DecisionMaker state.
- [ ] R3. Preserve review decisions across retries, reject stale source/target hashes, and serialize updates so concurrent runs cannot duplicate direct fixes or umbrella tasks.
- [ ] R4. Apply only eligible approved low-impact documentation/skill edits through owner lifecycle and checks; route all other accepted work to one CLI-created meta task or an existing active task.
- [ ] R5. Rename tracked history-daily-report to daily-improvement-review while retaining literal history import, timeout, history-refresh exclusion and no duplicate old job.
- [ ] R6. Provide E2E evidence for successful report, no-findings no-task, absent/malformed sidecar gap, explicit approval, stale target refusal, and scheduler behavior.

### Acceptance Criteria

- [ ] AC1 — Missing or malformed proposal data is visible (req: R1)
- [ ] AC2 — Approval is explicit and identity-bound (req: R2)
- [ ] AC3 — Stale approved work is refused (req: R3)
- [ ] AC4 — Safe approved documentation work may be applied directly (req: R4)
- [ ] AC5 — Complex approved work is grouped once (req: R4)
- [ ] AC6 — Existing tasks prevent duplicate filing (req: R4)
- [ ] AC7 — Daily scheduling preserves history exclusion and single flight (req: R5)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Compose existing history import and history-anatomy with a coordinator state machine. Keep helpers on existing workflow/app surfaces and use run-scoped receipts plus CLI-gated corpus writes. Retain history import visibly so historyProducerExclusiveKeyFor excludes overlap. Do not revive rsi-loop.

### Plan

- [ ] Add config/workflows/improvement-review.yaml with source validation, proposal reconciliation, approval pause, disposition persistence and bounded routing.
- [ ] Add deterministic helper/action wiring for idempotent receipt/task routing and stale-hash safety.
- [ ] Rename tracked .spur/config.yaml job preserving import chain, timeout and no duplicate.
- [ ] Add focused E2E/CLI tests for receipts, task/no-task routing, malformed sidecar, stale approvals and scheduler exclusion.
- [ ] Run targeted tests, workflow validation, spur-check and task verification.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
