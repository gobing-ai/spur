---
schema_version: 1
name: projects start --gateway through the supervisor path
status: todo
template: feature-impl
created_at: 2026-12-03T00:34:21.932Z
updated_at: "2026-12-03T04:53:02.087Z"
feature_id: K46
priority: P3
tags:
  - cli
  - process
  - surface
  - k46

dependencies: ["1520"]
estimate_hours: 4
---

## 1522. projects start --gateway through the supervisor path

### Background

Implements: R6 — projects start --gateway starts the gateway only after consent C5-b

Blocked on consent C5-b (plan docs/plans/2026-12-02-capability-convergence-simplification.md, consent table). Adding a flag to a public verb needs an ADR-051 row in docs/design/harness-surface-governance.md §4. self serve --gateway stays the foreground primitive.

Design: docs/design/project-switcher.md §15 (K46, proposed); eval report .spur/run/5a5ebee3-d663-4d63-93c6-43a468a80e5b-idea-eval-report.md.

**Refine corrections (2026-12-02)**

- Consent C5-b is confirmed as pending in the plan's consent table (`docs/plans/2026-12-02-capability-convergence-simplification.md:341`). The governance row goes in `docs/design/harness-surface-governance.md` §4.
- Gap closed: 1519's ledger is per project (`<project>/.spur/run`) with kinds `project-server|member`. The gateway has no project, and the launchd gateway is read-only (1520). This task adds a `gateway` kind stored in the user config ledger `~/.config/spur/run/supervised.json` (next to `~/.config/spur/logs`, `apps/cli/src/commands/self/serve.ts:26`), and spawns a detached `spur self serve --gateway` through the same nohup path as project servers.
- It refuses when the LaunchAgent gateway is loaded (`gatewayDaemonStatus`), so launchd stays the sole owner when installed. This is consistent with feature K46's Out: "respawning the gateway outside launchd".
- Environment: the working tree carries an uncommitted ts-libs 0.9.0 bump (task 1528) that does not boot (`packages/app/src/workflow/decide.ts:1`). Start from a tree clean of other tasks' changes, with the CLI booting.

### Requirements

- [ ] R1. Do not start until C5-b is recorded. Record it as an ADR-051 row in `docs/design/harness-surface-governance.md` §4.
- [ ] R2. `spur projects start --gateway` spawns a detached `spur self serve --gateway` through `project-start.ts`'s nohup path, records a `gateway` entry (owner `null`) in `~/.config/spur/run/supervised.json`, and the entry appears in `supervised()`. It refuses with the daemon status when the LaunchAgent gateway is loaded, or when a recorded gateway entry is live.
- [ ] R3. `spur self serve --gateway` behaviour and output are unchanged.
- [ ] R4. The spur-cli `projects` reference (`plugins/sp/skills/spur-cli/references/projects.md`) and `docs/help` are updated for the flag, and the help-docs parity passes.

### Acceptance Criteria

- [ ] AC1 — projects start --gateway starts the gateway only after consent C5-b (req: R1, R2, R3, R4)
  Given C5-b is recorded and no LaunchAgent is loaded, when `spur projects start --gateway` runs with a fake executor, then a detached `self serve --gateway` is spawned and a `gateway` ledger entry is listed. With the LaunchAgent loaded, or a live gateway entry, the command exits nonzero with the daemon status and spawns nothing. Tests: `apps/cli/tests/commands/projects.test.ts`, `plugins/sp/tests/help-docs-parity.test.ts`, `plugins/sp/tests/cli-surface-parity.test.ts`.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T04:36:56.146Z

- **Consent C5-b:** pending, owner Robin. It blocks the whole task (R1).
- **Where does the gateway entry live?** In the user config ledger `~/.config/spur/run/supervised.json`, because the gateway belongs to no project. The ledger module from 1519 takes a path, so it is reused unchanged.
- **Start the launchd gateway?** No. When the LaunchAgent is installed, this command refuses; `self install` stays the launchd entry.

#### Q&A entry — 2026-12-03T04:53:02.086Z

**Operator consent (2026-12-02): C5-b granted.** `projects start --gateway` is the canonical gateway entry; `self serve --gateway` stays as a hidden alias (plan §5). The block on C5-b is lifted.

### Design

Chosen: a flag on the existing `projects start` verb that reuses `project-start.ts`'s detached spawn helper and 1519's ledger module, at a user-level path, with kind `gateway`. The flag is guarded by `gatewayDaemonStatus`.

Rejected:
- Moving `self serve --gateway` (foreground use would break).
- A new gateway noun (ADR-051 depth).
- Starting or bootstrapping the LaunchAgent (K46 Out).

Invariant: the LaunchAgent install path is untouched.

### Plan

1. Step 0: confirm C5-b is recorded, 1520 is done, the tree is clean and the CLI boots. Write the failure cases as tests first: gateway entry already live, LaunchAgent loaded (refuse with status), port busy.
2. Record the governance row (R1).
3. Add the flag, the gateway ledger path and the `gateway` kind (R2).
4. Update the `projects` reference and `docs/help` (R4).
5. Run `(cd apps/cli && bun test tests/commands/projects.test.ts)` and `(cd plugins/sp && bun test tests/help-docs-parity.test.ts tests/cli-surface-parity.test.ts)`, then `bun run spur-check`; after the CLI change, `bun link` and `build:bundle`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

- Feature K46 (R6); plan consent C5-b (`docs/plans/2026-12-02-capability-convergence-simplification.md:341`); ADR-051; `docs/design/harness-surface-governance.md` §4.
- Depends on 1520.

### History
