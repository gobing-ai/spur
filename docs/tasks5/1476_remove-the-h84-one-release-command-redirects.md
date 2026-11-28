---
schema_version: 1
name: Remove the H84 one-release command redirects
status: done
template: standard
created_at: 2026-11-28T04:50:35.495Z
updated_at: "2026-11-28T06:01:51.705Z"

done_forced: "true"
done_reason: Agent-skill change made directly per operator instruction (no task pipeline); verification evidence recorded in the Testing section
---

## 1476. Remove the H84 one-release command redirects

### Background

Captured from the creation title: "Remove the H84 one-release command redirects".

### Requirements

- [ ] R1. Delete the eight redirect commands H84 shipped for one release (added for 0.4.39, still shipping in 0.4.51): dev-find-conflict, dev-find-issue, dev-find-next, dev-find-way, dev-runall, dev-refineall, dev-verifyall, dev-wrapall. Operator authorized 2026-11-27 (conflict audit finding F2).
- [ ] R2. Update live references: plugins/sp/README.md, plugins/sp/references/roles.md, spur-dev references, conflict-finding skill, command contract/parity tests, docs/01_PRD.md and docs/04_DESIGN.md.
- [ ] R3. Keep historical records (ADRs, plans, reports, tasks) and the dogfood pipeline-detect tokens that classify older transcripts.

### Acceptance Criteria

<!-- Number items AC1, AC2, … (never R<n> — that is the Requirements namespace). Preferred: `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then, declaring both `ac_altitude: task-local` and `ac_numbering: task-local` for task-local regression criteria (altitude skips only the feature-subset check; numbering makes `(req: R<n>)` count toward requirement coverage). Parsed checkbox rows `- [ ] AC1 — <title>` are supported but never bind requirements — only `Scenario:` titles read `(req: R<n>)`. Bare `- AC1` bullets are legacy unparsed records, not a traceability bypass. Requirements use `- [ ] R1. <text>`, checked at close. Keep empty if this task has no objective AC yet. -->

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

<!-- Chosen approach, key tradeoffs, invariants, and impacted surfaces. Keep snippets short. -->

### Plan

<!-- Ordered implementation checklist. Fill before moving to todo/wip. -->

### Solution

- Deleted the 8 H84 redirects: `plugins/sp/commands/dev-find-{conflict,issue,next,way}.md`, `dev-{run,refine,verify,wrap}all.md` (36 command files remain).
- Live references updated: `plugins/sp/README.md`, `plugins/sp/references/roles.md`, `skills/spur-dev/references/{dev-operations,flag-glossary}.md`, `skills/conflict-finding/SKILL.md`, `docs/01_PRD.md`, `docs/04_DESIGN.md`, `docs/design/dev-command-argument-contract.md`, source comments in `packages/app` / `apps/cli`.
- Tests retargeted to `dev-find.md` / `--all`: plugin `command-flag-parity`, `skill-structure`, `shipping-readiness-contract`, `runtime-requires`, `issue-finding-fallback`; `scripts/commands/{command-contract,executor-selection-contract}`.
- Kept: ADR/plan/report/task history, the `"command": "dev-find-conflict"` JSON schema label, and dogfood `pipeline-detect` tokens (detect older transcripts).

### Testing

- `(cd plugins/sp && bun test)`: 1291 pass, 0 fail.
- `bun test scripts/commands`: 326 pass, 0 fail (includes the real-tree flag-contract validate gate).
- `bun run lint`: biome + typecheck clean; `spur rule run`: 52 rules, 0 violations.
- `bun run spur-check`: 13560 pass, 15 fail — none in touched surfaces. 2 are `apps/cli/tests/commands/projects.test.ts` (operator's intentional uncommitted stop-message removal); 13 are sandbox-only (worktree/`git init` EPERM, PID/process-group signalling).

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History

- 2026-11-28T05:12:06.607Z backlog → todo (system)
- 2026-11-28T05:12:07.051Z todo → wip (system)
- 2026-11-28T05:12:08.205Z wip → testing (system)
- 2026-11-28T06:01:50.852Z testing → done (system)

