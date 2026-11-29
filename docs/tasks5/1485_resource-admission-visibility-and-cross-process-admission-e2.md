---
schema_version: 1
name: Resource admission visibility and cross-process admission E2E
status: todo
template: feature-impl
created_at: 2026-11-29T01:27:15.203Z
updated_at: "2026-11-29T01:33:30.186Z"
feature_id: D95
priority: P2
tags:
  - workflow
  - board
  - e2e
  - D95
estimate_hours: 4

dependencies: ["1484", "1479", "1480"]
---

## 1485. Resource admission visibility and cross-process admission E2E

### Background

Implements: R8 — Operators can see admission state and holders; R9 — Concurrent runs in separate processes never oversubscribe.

Design authority: docs/design/external-jobs.md §7.4, §8; ADR-156. Depends on the admission task, D93 1479 (progress/trace `externalJobs`) and 1480 (Board External Jobs tab).


**Refine corrections (2026-11-28)**
- "Add `admission` to the record schema on `workflowProgressProjectionSchema`" → the projection embeds 1479's `externalJobViewSchema`, and the stored shape is 1478's `externalJobRecordSchema` (`docs/tasks5/1479_*` R3 and Dependencies) → the field is added to the view schema. 1484 owns the record field.
- The status filter on `GET /runs/external-jobs` was unstated for waiting runs → 1480's `active` means non-terminal records (`docs/tasks5/1480_*` R1) → the new `admitting` state counts as active, so waiting runs appear.
- Crash-reclaim timing → with 1484's TTL `2 × (maxIntervalMs + commandTimeoutMs)`, the E2E sets `maxIntervalMs: 200` and `commandTimeoutMs: 1000`, a TTL of 2.4s, so the proof runs in seconds with no test-only knob.

### Requirements

- [ ] R1. Operator surfaces:
  - `externalJobViewSchema` (1479) gains optional `admission {resource, state, held?, max?, since?, acquiredAt?, lost?}`.
  - `workflow progress` and `trace` print `waiting on resource <name> (<held>/<max>)` for an `admitting` record and `holds <name>` for a holder (`lost` adds `(lease lost)`).
  - `GET /runs/external-jobs?status=active` includes `admitting` records.
  - The Board External Jobs tab (1480) adds a Resource column.
  - No new endpoint or CLI noun.
- [ ] R2. Heavy E2E `apps/cli/tests/commands/workflow/job-await-admission.heavy.test.ts`, run with the config `externalJobs.resources: {colab-gpu: 1}` and the 1478 fake downstream fixture (submit and settle timestamps go to a shared temp state file):
  - three runs, each started by its own `spur workflow run --async` process;
  - downstream-observed `[submit, settle]` intervals never overlap, and all three runs complete;
  - kill the holding worker; a waiting run is admitted within TTL + one interval (TTL 2.4s at `maxIntervalMs: 200`, `commandTimeoutMs: 1000`);
  - write `.spur/run/e2e/job-await-admission-receipt.json` with the intervals and the reclaim latency.
- [ ] R3. Satellite §7 promoted to the shipped shapes; ADR-156 → Accepted.

Out of scope: a resources endpoint or CLI noun; fairness ordering.

### Acceptance Criteria

- [ ] AC1 — R8 — Operators can see admission state and holders
- [ ] AC2 — R9 — Concurrent runs in separate processes never oversubscribe

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T01:27:49.412Z

- **Q: New resources endpoint or CLI noun?** Closed: no; holders are records with `admission.state = held` on the existing external-jobs endpoint (no public-surface change).
- **Q: How to prove no oversubscription?** Closed: interval-overlap assertion over downstream-observed submit/settle timestamps.

### Design

**Reuse.** 1479's `externalJobViewSchema` and projection, 1480's `listExternalJobs` and Board tab. Holders are the records whose `admission.state` is `held`; there is no separate holder query.

**E2E shape.** Follow 1478's `job-await.heavy.test.ts`: temp project, `run --async`, fake downstream. Oversubscription is checked by asserting that sorted intervals do not overlap. Reclaim is checked by SIGKILL to the holder's worker pid, then timing until the next downstream submit.

**Anti-patterns.**
- Do not read `resource_leases` from the test to infer admission; assert on what the downstream observed.
- No fixed sleeps; wait on the state file with a bounded timeout.
- Do not add a TTL override knob.

**Budget.** 4h. The heavy test gets an explicit timeout of 60s or less.

### Plan

- [ ] Failure list first:
  - waiting label;
  - holder label and lost label;
  - `admitting` included under `active`;
  - Board Resource column;
  - overlap detection when intervals overlap;
  - reclaim after kill.
- [ ] View schema + progress/trace text + API filter + Board column, each with its existing test file
- [ ] Heavy E2E + receipt
- [ ] Doc promotion (satellite §7, ADR-156 Accepted)
- [ ] `bun run spur-check`

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
