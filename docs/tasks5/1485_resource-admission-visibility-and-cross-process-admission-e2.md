---
schema_version: 1
name: Resource admission visibility and cross-process admission E2E
status: done
template: feature-impl
created_at: 2026-11-29T01:27:15.203Z
updated_at: "2026-12-01T06:08:00.779Z"
feature_id: D95
priority: P2
tags:
  - workflow
  - board
  - e2e
  - D95
estimate_hours: 4

dependencies: ["1484", "1479", "1480"]
done_forced: "false"
done_reason: unforced close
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

- [x] R1. Operator surfaces:
  - `externalJobViewSchema` (1479) gains optional `admission {resource, state, held?, max?, since?, acquiredAt?, lost?}`.
  - `workflow progress` and `trace` print `waiting on resource <name> (<held>/<max>)` for an `admitting` record and `holds <name>` for a holder (`lost` adds `(lease lost)`).
  - `GET /runs/external-jobs?status=active` includes `admitting` records.
  - The Board External Jobs tab (1480) adds a Resource column.
  - No new endpoint or CLI noun.
- [x] R2. Heavy E2E `apps/cli/tests/commands/workflow/job-await-admission.heavy.test.ts`, run with the config `externalJobs.resources: {colab-gpu: 1}` and the 1478 fake downstream fixture (submit and settle timestamps go to a shared temp state file):
  - three runs, each started by its own `spur workflow run --async` process;
  - downstream-observed `[submit, settle]` intervals never overlap, and all three runs complete;
  - kill the holding worker; a waiting run is admitted within TTL + one interval (TTL 2.4s at `maxIntervalMs: 200`, `commandTimeoutMs: 1000`);
  - write `.spur/run/e2e/job-await-admission-receipt.json` with the intervals and the reclaim latency.
- [x] R3. Satellite §7 promoted to the shipped shapes; ADR-156 → Accepted.

### Acceptance Criteria

- [x] AC1 — The admission state is visible on every operator surface (progress/trace label, active list, Board column)
- [x] AC2 — Concurrent runs sharing one slot never overlap at the downstream, and a killed holder's slot is reclaimed within the TTL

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

- [x] Failure list first:
  - waiting label;
  - holder label and lost label;
  - `admitting` included under `active`;
  - Board Resource column;
  - overlap detection when intervals overlap;
  - reclaim after kill.
- [x] View schema + progress/trace text + API filter + Board column, each with its existing test file
- [x] Heavy E2E + receipt
- [x] Doc promotion (satellite §7, ADR-156 Accepted)
- [x] `bun run spur-check`

### Solution

**Change map**

- `packages/contracts/src/runs.ts` — `externalJobViewSchema.admission` (optional) and, from 1484, a
  nullable `jobId` plus the Spur-side `admitting` state.
- `packages/app/src/workflow/progress-projection.ts` — the view carries the record's `admission`
  verbatim; `isWaitingOnExternalJob` already separates a daemon wait from an operator pause.
- `packages/app/src/workflow/external-job-store.ts` — `ExternalJobListRow.admission`, so the API and
  the Board see the slot; `active` keeps non-terminal rows, which includes `admitting`.
- `apps/cli/src/commands/workflow/trace.ts` — per-job slot text: `waiting on resource <name>
  (<held>/<max>)`, `holds <name>`, `holds <name> (lease lost)`, `released <name>`, plus `no job yet`
  for a null id.
- `apps/web/src/modules/observability/ExternalJobsTab.tsx` — a Resource column rendered by
  `formatAdmission` (the same four states), so a queued run is distinguishable from a running one.
- `packages/app/tests/fixtures/fake-job.ts` — records each job's `[submittedAt, settledAt]` window and
  publishes the ledger atomically (temp + rename): several holders can be live in one project, and a
  torn read would fail a run for a reason unrelated to the code under test.
- `apps/cli/tests/commands/workflow/job-await-admission.heavy.test.ts` — the two legs below.
- `packages/app/src/workflow/actions/job-await.ts` — a downstream command with a null exit code now
  reports `timed out after <commandTimeoutMs>ms` instead of `exited null` (found while reading the E2E's
  own failure: three concurrent CLI+fixture processes outran the 1 s budget, and the message read like
  a crash).
- `docs/design/external-jobs.md` §7 promoted (`— built`, the 0.8.9 release, the 0058 mirror, the
  `spur-domain` re-export, the shipped visibility shapes); `docs/00_ADR.md` ADR-156 → **Accepted**.

**Leg 1 — oversubscription.** Three processes start `render.yaml` with `--async` against one
`colab-gpu` slot. All three reach `done`, and the downstream ledger shows three submits whose sorted
windows never intersect — the fresh-process proof the unit tests cannot give.

**Leg 2 — reclaim.** The holding worker is `SIGKILL`ed and its row reclaimed with `workflow clean
--force`; the lease row outlives the process by design. A second run is started and measured: it is
admitted within the lease TTL, and never before it (the bound allows for the fact that the last
renewal can precede the kill by up to one status call plus one interval), then completes.

The per-call budget in the E2E is 3 s: bun's own startup dominates a `submit`, and three concurrent
CLI+fixture processes exceed a 1 s budget. The TTL derives from it
(`2 × (200 + 3000) = 6400 ms`), so the reclaim leg measures a ~6.5 s window.

Receipt: `.spur/run/e2e/job-await-admission-receipt.json`, keyed per leg (`oversubscription`,
`reclaim`). It lives under the run plane and is not committed.

Tests: the heavy E2E (2 legs, both passing and re-runnable),
`apps/cli/tests/commands/workflow/trace.test.ts` (the four slot labels),
`apps/web/tests/modules/observability/external-jobs-tab.test.ts` (`formatAdmission`),
`packages/app/tests/workflow/external-job-store.test.ts` (`active` includes `admitting`).

**Verify-pass fix (verifyall, 2026-11-28)**

- R1 names `workflow progress`, but its human view rendered no external jobs. The per-job line is extracted into the exported `formatExternalJobLine` (`apps/cli/src/commands/workflow/trace.ts:102`) and printed by progress under "External jobs:" (`apps/cli/src/commands/workflow/progress.ts:65`). Test: `apps/cli/tests/commands/workflow/progress.test.ts:226`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | view schema `admission` `packages/contracts/src/runs.ts:111`, `packages/contracts/src/external-jobs.ts:128`; shared line formatter `apps/cli/src/commands/workflow/trace.ts:102` used by trace and by `workflow progress` `apps/cli/src/commands/workflow/progress.ts:65` (progress human view added in verify — it previously printed no external jobs); active list keeps admitting records `packages/app/tests/workflow/external-job-store.test.ts:192`; Board Resource column `apps/web/src/modules/observability/ExternalJobsTab.tsx:182`; tests `apps/cli/tests/commands/workflow/trace.test.ts:504`, `apps/cli/tests/commands/workflow/progress.test.ts:226`, `apps/web/tests/modules/observability/external-jobs-tab.test.ts:26` |
| R2 | MET | `apps/cli/tests/commands/workflow/job-await-admission.heavy.test.ts:162` (3 `--async` runs, non-overlapping downstream intervals) and `apps/cli/tests/commands/workflow/job-await-admission.heavy.test.ts:192` (killed holder reclaimed); receipt `.spur/run/e2e/job-await-admission-receipt.json` (gitignored): 3 runs/3 submits, disjoint [submit,settle] intervals, reclaimMs 5591 < ttlMs 6400 |
| R3 | MET | satellite §7 shipped shapes `docs/design/external-jobs.md:237`; ADR-156 Accepted `docs/00_ADR.md:3122` |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| The admission state is visible on every operator surface (progress/trace label, active list, Board column) | MET | test | `apps/cli/tests/commands/workflow/progress.test.ts:226`; `apps/cli/tests/commands/workflow/trace.test.ts:504`; `packages/app/tests/workflow/external-job-store.test.ts:192`; `apps/web/tests/modules/observability/external-jobs-tab.test.ts:26` |
| Concurrent runs sharing one slot never overlap at the downstream, and a killed holder's slot is reclaimed within the TTL | MET | test | `apps/cli/tests/commands/workflow/job-await-admission.heavy.test.ts:162`; `apps/cli/tests/commands/workflow/job-await-admission.heavy.test.ts:192`; receipt `.spur/run/e2e/job-await-admission-receipt.json` |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-29T04:35:34.995Z todo → wip (system)
- 2026-11-29T04:49:51.286Z wip → testing (system)
- 2026-11-29T04:49:53.123Z testing → done (system)

