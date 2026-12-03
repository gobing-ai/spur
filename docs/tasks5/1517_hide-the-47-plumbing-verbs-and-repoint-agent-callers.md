---
schema_version: 1
name: Hide the 47 plumbing verbs and repoint agent callers
status: todo
template: feature-impl
created_at: 2026-12-03T00:29:30.301Z
updated_at: "2026-12-03T00:29:59.134Z"
feature_id: A37
priority: P2
tags:
  - cli
  - surface
  - a37

dependencies: ["1516"]
---

## 1517. Hide the 47 plumbing verbs and repoint agent callers

### Background

Implements: R1 — The 47 plumbing verbs are hidden from default help and stay callable; R5 — Agent callers point at a real MCP tool or at the hidden CLI verb; R6 — The surface change is recorded under ADR-051 and decision verbs are untouched

The 47: task verdict, verifyall-aggregate, wrapup, record, run-link, diffstat, batch-plan-children, refresh-roster, scaffold-tests, migrate; workflow commit-guard-start/stage/check, persist-out/check, promote-check/evaluate/resolve, proposals, proposal-ingest, memory, trial-record; history anatomy-digest/check/paths/assert-clean/probe/stamp/refresh/publish (one OPS loop, apps/cli/src/commands/history/anatomy.ts:22-30); agent dogfood-gate, dogfood-validate-report, doctor-hosts; rule check-shims, certify-coverage, check-coverage-cert; feature verify; builder build-cli, build-server, build-binaries, bundle-config, bundle-web, bundle-plugins, bundle-laya-worker, emit-board-types, emit-migration-sql, verify-pack. Stay visible: task gate, preflight, batch-plan; workflow progress, summary, cost, profile, eval. Blocked on consent C1 (ADR-051).

Design: docs/design/harness-surface-governance.md §4 (A37 row, proposed, pending consent C1); eval report .spur/run/d08b4955-f1ac-44eb-a96b-53aea806a9fb-idea-eval-report.md.

### Requirements

- [ ] R1. Add { hidden: true } at the registration site of each of the 47 verbs; no argument, JSON, exit-code or docs/help page change.
- [ ] R2. Extend apps/cli/tests/commands/agent/help-visibility.test.ts (or a sibling) to assert all 47 are absent from noun help and each runs --help by name.
- [ ] R3. Update reference rows in plugins/sp/skills/spur-cli/references to mark the 47 hidden (gates from the snapshot task must pass).
- [ ] R4. Repoint workflow/skill prose: name an sp_* tool only where one exists for that verb, else the hidden CLI spelling; add no MCP tool.
- [ ] R5. Move the A37 row in docs/design/harness-surface-governance.md §4 from proposed to granted once consent C1 is recorded; spur decision help and verbs byte-identical.

### Acceptance Criteria

- [ ] AC1 — The 47 plumbing verbs are hidden from default help and stay callable
- [ ] AC2 — Agent callers point at a real MCP tool or at the hidden CLI verb
- [ ] AC3 — The surface change is recorded under ADR-051 and decision verbs are untouched

Task-local checks: spur <noun> --help lists none of the 47; git diff apps/cli/src/commands/decision is empty.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: commander hidden attribute (prior art agent join/loop and the hidden mcp noun). Rejected: deletion now (task verdict has 41 plugin references, task record 48 — follow-up A371), a plumbing noun (ADR-051 depth rule). Reversible by removing the attribute.

### Plan

1. Write the visibility test listing all 47 and the kept-visible set first.
2. Add hidden attributes noun by noun.
3. Update reference rows; run parity gates.
4. Repoint prose pointers.
5. Record consent C1 in the governance row.
6. bun run spur-check.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
