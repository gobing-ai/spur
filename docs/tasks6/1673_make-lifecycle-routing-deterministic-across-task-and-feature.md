---
schema_version: 1
name: Make lifecycle routing deterministic across task and feature frontiers
status: done
template: standard
created_at: 2026-12-22T08:12:04.540Z
updated_at: "2026-12-22T17:49:09.027Z"
feature_id: I34

done_forced: "false"
done_reason: unforced close
---

## 1673. Make lifecycle routing deterministic across task and feature frontiers

### Background

Captured from the creation title: "Make lifecycle routing deterministic across task and feature frontiers".

### Requirements

- [x] R1. Expose a deterministic read-only primary task route and feature frontier through existing `spur task preflight --next`, with complete configured-folder roster, dependency-filtered stable ordering, explicit stop reasons, and selection digest, rejecting incompatible overrides (`packages/app/src/services/planning-preflight.ts`, `packages/app/src/workflow/pipeline-steps.ts`, `apps/cli/src/commands/task/preflight.ts`).
- [x] R2. Consume the returned route and frozen frontier in next-router and next-feature, recheck the selection digest before dispatch, preserve operation-aware preflight and checkpoint/light-probe contracts, and rank project-local dogfood evidence without Spur-specific assumptions (`plugins/sp/skills/next-router/SKILL.md`, `plugins/sp/skills/next-router/references/routing-table.md`, `plugins/sp/skills/next-feature/SKILL.md`, `plugins/sp/skills/next-feature/references/signal-derivation.md`).
- [x] R3. Verify route decisions and state handling through the live CLI; update owning surface reference/help docs and skill contract tests (`apps/cli/tests/commands/task/preflight.test.ts`, `plugins/sp/tests/next-router-contract.test.ts`, `plugins/sp/skills/spur-cli/references/tasks.md`, `docs/help/cmd_task.md`, `docs/help2/task.md`, `docs/design/planning-record-contracts.md`).

### Acceptance Criteria

- [x] AC1 — Lifecycle routing is deterministic and resumable (req: R1, R2, R3)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Extend existing public preflight with an additive --next inspection flag, retaining its batch and operation-aware admission contracts. The app planner resolves the primary route and hashes canonical status/dependency/feature inputs; the CLI collects registered folder facts and rejects duplicate WBS or conflicting overrides. The host handles conditional checkpoint and light gates, approved flags and chain dispatch, and runs the same inspection again to reject changing selection. The next-feature diagnostic uses the backend roster while preserving its projected sync status and model-owned product ranking. No new noun or verb and no task/feature schema mutation.

### Plan

- [x] Reuse operation-aware preflight for admission, and reproduce missing primary route/frontier backend in CLI regression.
- [x] Implement deterministic primary route, complete roster, selection digest and explicit stops, wire command skills and owning references.
- [x] Verify live CLI states, feature frontiers, flags, contract tests and typecheck.

### Solution

- `packages/app/src/services/planning-preflight.ts`, `packages/app/src/workflow/pipeline-steps.ts`, `apps/cli/src/commands/task/preflight.ts`: route plan and CLI transport, complete feature roster, dependency gating and stable digest, explicit invalid or stop outcome.
- `plugins/sp/skills/next-router/SKILL.md` and routing-table: use primary plan, preserve conditional host probes and child operation-aware admission, compare digest before dispatch.
- `plugins/sp/skills/next-feature/SKILL.md` and signal-derivation: frozen complete frontier and project-local dogfood evidence; no raw scans of presumed docs/tasks directories.
- `apps/cli/tests/commands/task/preflight.test.ts` and `plugins/sp/tests/next-router-contract.test.ts`: real CLI route regressions including task states, blocked dependencies, taskless/terminal/active feature states, stable digest and invalid overrides.
- `docs/design/planning-record-contracts.md`, CLI help and skill facade inventory: additive --next flag and output contract documented.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/planning-preflight.ts:56, apps/cli/src/commands/task/preflight.ts:53, apps/cli/src/commands/task/preflight.ts:76 |
| R2 | MET | plugins/sp/skills/next-router/SKILL.md:64, plugins/sp/skills/next-router/SKILL.md:79, plugins/sp/skills/next-feature/references/signal-derivation.md:60 |
| R3 | MET | apps/cli/tests/commands/task/preflight.test.ts:70, apps/cli/tests/commands/task/preflight.test.ts:104, plugins/sp/tests/next-router-contract.test.ts:17 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-22T08:38:46.595Z backlog → todo (system)
- 2026-12-22T08:39:11.196Z todo → wip (system)
- 2026-12-22T08:47:58.935Z wip → testing (system)
- 2026-12-22T17:49:08.831Z testing → done (system)

