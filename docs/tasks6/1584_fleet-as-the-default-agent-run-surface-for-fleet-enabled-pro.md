---
schema_version: 1
name: Fleet as the default agent.run surface for fleet-enabled projects
status: todo
template: feature-impl
created_at: 2026-12-14T06:45:40.746Z
updated_at: "2026-12-14T06:59:02.646Z"
feature_id: G84
priority: P2
tags:
  - G84
  - a2a
  - fleet
estimate_hours: 2

---

## 1584. Fleet as the default agent.run surface for fleet-enabled projects

### Background

Readiness follow-up: fleet is opt-in via `vars.agent=fleet` (workflow-run-vars.ts:40). docs/design/spur-op-dispatch.md §4.6.

**Refine corrections (2026-12-13)**

- Path correction: `mapFleetExecutorVar` lives at `packages/app/src/services/workflow-run-vars.ts:39` (not `workflow/`); its only caller is `WorkflowRunOps` at `packages/app/src/services/workflow-run-ops.ts:103`, where caller vars are merged over `resolveDefaultAgentVar` (config default). Surface selection is `normalizeAgentInvocation` (packages/app/src/workflow/actions/agent-run.ts:2280): `executor==='fleet' ? 'fleet' : selectsHostExecutor ? 'host' : 'subprocess'`.
- The default belongs at the run-ops seam (has `spurConfig`, caller vars win), not in agent-run.ts (no config access there).
- Recursion guard: member stage runs use `engine.run` directly with `executor: 'subprocess'` (packages/app/src/services/workflow-member-runner.ts:~119), so they bypass run-ops. A member session that itself calls `spur workflow run` would go through run-ops; supervised member children carry `SPUR_SPEC_ID` (agent-run-executor.ts:150, supervisor-service.ts:357), which the default must honor.
- Fleet switch is `agent.fleet.enabled` (fleet-dispatch.ts:359–367).

### Requirements

- [ ] R1. In `WorkflowRunOps` (workflow-run-ops.ts:103), when `spurConfig.agent.fleet.enabled === true` and the merged caller vars set neither `executor` nor `agent`, inject `executor: 'fleet'` at config precedence (caller vars still override).
- [ ] R2. No injection when `SPUR_SPEC_ID` is set in the process env (running inside a fleet member), when `executor` is explicit (incl. `host`, `subprocess`), or when the fleet is disabled/undeclared; fleet-less projects keep subprocess. Subprocess-path removal is out of scope.
- [ ] R3. The run's effective vars record the injected `executor: 'fleet'` so `spur workflow trace` shows why the fleet surface was chosen.

### Acceptance Criteria

- [ ] AC1 — A fleet-enabled project delegates agent.run stages to the fleet by default (req: R1, R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T06:58:31.671Z

- Q: Where does the default live? A: The run-ops var seam (config available, caller wins). Rejected: agent-run.ts (no config) and changing `normalizeAgentInvocation`.
- Q: Remove the subprocess path? A: Deferred; needs separate operator consent.

### Design

**WHAT.** A config-tier default for `executor` at the single run-ops var seam.

**WHY.** One line at the seam every run passes through; `normalizeAgentInvocation` already maps `executor: 'fleet'` to the fleet surface, so no stage code changes.

**Frozen names.** Helper `fleetDefaultExecutorVar(config, callerVars, env): Record<string, string>` in `workflow-run-vars.ts`, merged beside `resolveDefaultAgentVar` (same precedence tier).

**Anti-patterns.** No change in agent-run.ts surface selection; no removal of subprocess; never inject inside a member (`SPUR_SPEC_ID`); never override an explicit caller executor.

**Files.** `packages/app/src/services/workflow-run-vars.ts`, `workflow-run-ops.ts` (:117–123 merge). Satellite: spur-op-dispatch.md §4.6 and the agent-run surface note in `docs/design/workflow-execution-foundation.md`.

**Handoffs.** Independent of 1580–1583. Interactive `/sp:dev-*` passes `executor: host` explicitly and is unaffected.

### Plan

1. Failing tests first (run-ops with a stub engine capturing vars): fleet enabled + no executor → `executor: fleet`; explicit `host`/`subprocess` → unchanged; `agent=fleet` → existing mapping; fleet disabled → none; `SPUR_SPEC_ID` set → none; effective vars persisted.
2. Implement `fleetDefaultExecutorVar`; merge at :117–123.
3. Satellite notes; `bun run spur-check`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T06:59:02.646Z backlog → todo (system)

