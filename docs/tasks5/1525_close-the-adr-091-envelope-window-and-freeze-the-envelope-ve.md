---
schema_version: 1
name: Close the ADR-091 envelope window and freeze the envelope verb set
status: todo
template: feature-impl
created_at: 2026-12-03T00:42:58.292Z
updated_at: "2026-12-03T00:42:58.374Z"
feature_id: F951
priority: P3
tags:
  - cli
  - contract
  - adr
  - f951

---

## 1525. Close the ADR-091 envelope window and freeze the envelope verb set

### Background

Implements: R1 — ADR-091's migration window is closed by a dated amendment; R2 — Raw JSON output is unchanged; R3 — A new verb that declares --json-envelope fails the inventory guard

Blocked on consent JE (plan docs/plans/2026-12-02-capability-convergence-simplification.md). ADR-091 (docs/00_ADR.md:1416) leaves default flipping open after a migration window; the verb count declaring SHARED_OPTIONS.jsonEnvelope grew 66 to 98 (apps/cli/tests/json-envelope-inventory.test.ts:274-300). Raw byte-identity is pinned by packages/app/tests/fixtures/json-raw-baseline.json.

Design: docs/design/data-output-contracts.md §4.2 (F951, proposed); eval report .spur/run/1519edf4-87b2-404c-99d4-33970faa606e-idea-eval-report.md.

### Requirements

- [ ] R1. Record consent JE before editing ADR-091.
- [ ] R2. Append a dated amendment to ADR-091: raw --json is the permanent default; --json-envelope and SPUR_JSON_ENVELOPE=1 keep working where declared today; MCP sp_* tools are the typed agent interface; new verbs do not declare the flag.
- [ ] R3. Replace the growing count assertion in apps/cli/tests/json-envelope-inventory.test.ts with a frozen ENVELOPE_VERBS set; a verb outside it that declares the option fails naming noun, verb and the amendment; the set may only shrink.
- [ ] R4. docs/design/data-output-contracts.md §4.1 drops the migration-ledger wording; §4.2 status becomes implemented.
- [ ] R5. packages/app/tests/services/json-envelope-adoption.test.ts stays green unchanged; no verb loses --json-envelope; spur decision verbs untouched.

### Acceptance Criteria

- [ ] AC1 — ADR-091's migration window is closed by a dated amendment
- [ ] AC2 — Raw JSON output is unchanged
- [ ] AC3 — A new verb that declares --json-envelope fails the inventory guard

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: amend ADR-091 and freeze the declaring set in the existing inventory test. Rejected: flipping the default (breaking) and removing the flag from existing verbs (breaks opt-in consumers). Invariant: raw output bytes and exit codes unchanged.

### Plan

1. Failure cases first: a new verb added with the flag passes today (count only); a removed verb leaves a stale set entry; the KEPT_RAW allowlist drifts from the set.
2. Capture the current declaring set from collectVerbBlocks() as ENVELOPE_VERBS.
3. Write the ADR-091 amendment and satellite edits.
4. (cd apps/cli && bun test tests/json-envelope-inventory.test.ts); (cd packages/app && bun test tests/services/json-envelope-adoption.test.ts); bun run spur-check.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
