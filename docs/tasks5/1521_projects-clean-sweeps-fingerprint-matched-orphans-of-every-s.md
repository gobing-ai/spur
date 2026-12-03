---
schema_version: 1
name: projects clean sweeps fingerprint-matched orphans of every supervised kind
status: todo
template: feature-impl
created_at: 2026-12-03T00:34:21.932Z
updated_at: "2026-12-03T04:36:54.400Z"
feature_id: K46
priority: P2
tags:
  - app
  - cli
  - process
  - k46

dependencies: ["1519", "1520"]
estimate_hours: 8
---

## 1521. projects clean sweeps fingerprint-matched orphans of every supervised kind

### Background

Implements: R4 — projects clean finds zero orphans after kill -9 of each process kind

projects clean today terminates only listeners on ports of removed projects (packages/app/src/services/project-registry.ts:98-113; apps/cli/src/commands/projects.ts:127-208). With the ledger from tasks 1 and 2, it can find every orphaned project server and member.

Design: docs/design/project-switcher.md §15 (K46, proposed); eval report .spur/run/5a5ebee3-d663-4d63-93c6-43a468a80e5b-idea-eval-report.md.

**Refine corrections (2026-12-02)**

- Citations corrected:
  - `project-registry.ts:98-113` is only the `RefreshProjectsResult`/options interface. The port sweep and termination logic is at `project-registry.ts:559-623` (`terminateProcesses` at `:571`, `terminated` at `:599-623`).
  - The CLI verb is `projects clean` (alias `refresh`) at `apps/cli/src/commands/projects.ts:127`, with `--no-terminate-processes` at `:130`.
  - The SIGTERM→SIGKILL ladder at `supervisor-service.ts:329-351` is confirmed.
- Orphan classification follows the per-kind rule frozen in 1519 R4. A `null`-owner (CLI-started) project server is swept only when its project is unregistered or its port is held by another fingerprint.
- The kill -9 fixture follows feature R4: kill the owning parent (a throwaway serve-like owner process), not the child.
- Environment: the working tree carries an uncommitted ts-libs 0.9.0 bump (task 1528) that does not boot (`packages/app/src/workflow/decide.ts:1`). Start from a tree clean of other tasks' changes, with the CLI booting.

### Requirements

- [ ] R1. `projects clean` (`ProjectRegistry` refresh at `project-registry.ts:559`) reads every registered project's ledger, classifies entries with 1519's classifier, and terminates orphans with the `supervisor-service.ts:329-351` SIGTERM→bounded-wait→SIGKILL ladder. The ladder is extracted to one shared function, not copied.
- [ ] R2. Terminated entries are appended to the existing `terminated`/`terminatedProcesses` result and removed from their ledger.
- [ ] R3. An entry whose recorded fingerprint does not match the live pid (pid reused) is never signalled; it is pruned from the ledger. A signal that fails with EPERM is reported, not thrown.
- [ ] R4. `--no-terminate-processes` reports orphans without signalling them or editing the ledger.
- [ ] R5. A heavy fixture covers each kind (project server with a serve-like owner, member with a serve-like owner): SIGKILL the owner, run clean, and assert zero survivors plus one pid-reuse negative case. The existing K3/K4 lanes stay green.

### Acceptance Criteria

- [ ] AC1 — projects clean finds zero orphans after kill -9 of each process kind (req: R1, R2, R3, R4, R5)
  Given a temp registry with one project whose ledger holds a project-server and a member, each spawned under a throwaway owner process, when each owner is SIGKILLed and `projects clean` runs, then both children are terminated and reported in `terminatedProcesses`, and their ledger entries are removed. A ledger entry whose pid now belongs to a different start time leaves that process running. With `--no-terminate-processes`, orphans are reported and nothing is signalled. Tests: `packages/app/tests/services/project-registry.test.ts` (unit, fake signals), `apps/cli/tests/commands/projects.test.ts`, and a new `packages/app/tests/services/supervisor-orphans.heavy.test.ts` (real processes, `bun run test:heavy`).

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T04:36:53.165Z

- **A new `projects sweep` verb?** Rejected: it would add public surface (ADR-051); the existing `clean` path is extended.
- **Ladder reuse:** extract the stop ladder into one exported helper used by both `SupervisorService.stop` and the sweep, so the SIGKILL timing can't drift between them.

### Design

Chosen: extend the existing refresh path with a ledger sweep after the port sweep. A registry entry with no ledger keeps the port-based behaviour. The termination ladder becomes one shared helper. Classification is 1519's classifier, with the registry as the `isRegisteredHolder` callback.

Rejected: a separate verb.

Invariants:
- The port-based removal sweep keeps working for projects with no ledger.
- Output keeps its existing fields, with only appended entries.

### Plan

1. Step 0: confirm 1519 and 1520 are done, the tree is clean and the CLI boots. Write the failure cases as tests first: pid reuse, owner alive, ledger of an unregistered project, EPERM on signal, `--no-terminate-processes`.
2. Extract the stop ladder; add the ledger sweep to refresh (R1, R2, R3, R4).
3. Add the heavy fixture: spawn children under a throwaway owner, SIGKILL the owner, run clean (R5).
4. Run `(cd packages/app && bun test tests/services/project-registry.test.ts tests/services/supervisor-service.test.ts)`, `(cd apps/cli && bun test tests/commands/projects.test.ts)` and `bun run test:heavy`, then `bun run spur-check`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

- Feature K46 (R4); `docs/design/project-switcher.md` §15 decision 5.
- Depends on 1519, 1520.

### History
