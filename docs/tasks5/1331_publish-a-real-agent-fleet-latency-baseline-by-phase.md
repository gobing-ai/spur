---
schema_version: 1
name: Publish a real-agent fleet latency baseline by phase
status: cancelled
template: feature-impl
created_at: 2026-11-15T03:27:14.741Z
updated_at: "2026-12-11T00:13:07.381Z"
feature_id: G8
priority: P3
tags:
  - fleet
  - performance
  - measurement
estimate_hours: 6

ac_altitude: task-local
---

## 1331. Publish a real-agent fleet latency baseline by phase

### Background

Task-local: not a G8 ship criterion and not a prerequisite for tasks 1333 or 1334 (operator decision 2026-11-14: pipeline performance was addressed in 0.4.34–0.4.35 and is low priority).

`docs/reports/fleet-perf-receipt.md` holds stub numbers only (about 1.5 s dispatch overhead); `docs/plans/2026-10-21-fleet-performance-measurement.md` lists the real-agent lane as not run. This task runs it when a later transport or warm-turn decision needs numbers.

### Requirements

- [ ] R1 — Run one bounded, identical workload through Codex, Claude Code and Pi as fleet members using the existing `fleet-e2e --perf` lane with real agents.
- [ ] R2 — Record queue, start, model, tool and gate wall time per agent, with p50 and p95 and the trial count; failed trials are kept, not dropped.
- [ ] R3 — State the share of wall time attributable to dispatch transport (enqueue to agent start).
- [ ] R4 — Record binary provenance, executor settings and the command line so the run can be repeated.

### Acceptance Criteria

- [ ] AC1 — A real-agent baseline reports where fleet wall time goes

Task-local check: the report names the command that reproduces it and the trial count per agent and mode.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

**2026-11-15 — blocker (batch 1331,1334,1337).** The real-agent lane was attempted for all three
agents; zero trials validated. claude: 5-hour usage limit; pi: `AccountQuotaExceeded` (monthly, resets
2026-11-18); codex: implement + gate ran, `remediate` failed on a missing findings file. Two lane
prerequisites were fixed while diagnosing (scaffold commit under `--real-agents` so the project gate
has a base; a 15-minute real-trial bound instead of the stub's 90 s) and are pinned by
`scripts/commands/fleet-e2e-perf.test.ts`. Full record, reproduction command and the remaining lane
decision (a real-agent gate the scaffold can satisfy): `docs/reports/2026-11-15-fleet-real-agent-latency-baseline-attempt.md`.
Unblock when an executor has quota.

#### Q&A entry — 2026-12-11T00:13:06.666Z

- CLOSED (2026-12-10 cancellation): Cancelled as obsolete / no longer a valid requirement.
  - Task 1331 was explicitly out of scope for G8 ("not a G8 ship criterion and not a prerequisite for tasks 1333 or 1334").
  - Its target `supervised-cold` dispatch path (2026-11-15) was superseded by G81 (ephemeral one-task member loop over A2A Task/inbox) and G82/G83 (task 1558 CLI-first dispatch).
  - Current real-agent and batch performance evidence is already recorded in `docs/reports/g81-ephemeral-turn-perf.json`, `docs/reports/g81-batch-convergence-perf.json`, `docs/reports/g81-real-agent-a2a-receipt.json`, `docs/reports/fleet-perf-batch-2026-12-08.json`, `docs/reports/fleet-perf-batch-2026-12-09.json`, and `docs/reports/1558-native-measurement.md`.
  - Historical attempt record remains preserved in `docs/reports/2026-11-15-fleet-real-agent-latency-baseline-attempt.md`.

### Design

Reuse the existing perf lane and KPI contract; add no new harness. If a phase cannot be separated for an agent, report it as unavailable with the reason rather than estimating. Output is a report under `docs/reports/` plus its JSON receipt, replacing the 'unverified' rows of the measurement plan. Rejected: a new benchmark tool (the lane exists); synthetic model latency (that is what the stub receipt already is). Invariant: this task changes no dispatch code.

### Plan

- [ ] Confirm the three agents are installed and authenticated; record versions.
- [ ] Pick the bounded workload from the KPI plan; run cold, resume and warm modes, at least 5 trials each.
- [ ] Write the JSON receipt and the report with the per-phase table and transport share.
- [ ] Update the measurement plan's unverified rows to point at the report.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-15T08:06:55.187Z todo → wip (system)
- 2026-11-15T08:09:09.316Z wip → blocked (system)
- 2026-12-11T00:13:07.381Z blocked → cancelled (system)

