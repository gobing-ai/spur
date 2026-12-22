---
schema_version: 1
name: Persist long-running investigations across sessions
status: testing
template: standard
created_at: 2026-12-22T08:12:06.077Z
updated_at: "2026-12-22T08:44:14.046Z"
feature_id: I34

---

## 1676. Persist long-running investigations across sessions

### Background

Captured from the creation title: "Persist long-running investigations across sessions".

### Requirements

- [ ] R1. Reuse the canonical session checkpoint and job-handoff artifacts for reverse-engineering, conflict-audit, Wayfinder, and architecture investigations, recording one frozen investigation scope, source revision, evidence-artifact list, open questions, and next actions without introducing a second lifecycle state machine.
- [ ] R2. On resume, reconcile the frozen scope and source revision in the recorded execution worktree before selecting work; report source drift or missing artifacts as stale and never silently rediscover completed scope.
- [ ] R3. Preserve incomplete or unverifiable evidence as unverified remaining work, with a named artifact or recovery action, across job-dump/job-continue and indexed-context handoffs.

### Acceptance Criteria

- [ ] AC1 — Given an investigation handoff/checkpoint with a frozen scope and evidence artifacts, when it is resumed, the system reuses that scope and verifies the recorded source revision/artifacts before taking the next action.
- [ ] AC2 — Given a changed source revision or missing evidence artifact, when the investigation is resumed, the system reports stale evidence with the mismatched identity and leaves the affected evidence unverified.
- [ ] AC3 — Given incomplete evidence and open questions in an investigation, when job-dump/job-continue or indexed-context continuation is used, the system preserves those items and presents them as remaining next actions without creating a second state machine.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use the existing `spur` session-checkpoint frontmatter and job-dump Markdown plus its optional `spur.handoff/v1` twin as the single continuation envelope. Add an optional investigation payload to the typed handoff schema and a shared skill reference that requires scope identity, source revision, evidence paths, open questions, next actions, and an explicit resume policy. Reuse `checkpointStaleness` for source/artifact freshness and keep workflow/task state authoritative; investigation status remains the existing workflow/checkpoint state.

The payload is optional so existing idea/task handoffs remain backward compatible. Investigation writers may use either a checkpoint body or job handoff, but must carry the same payload keys and validate the source revision and artifacts before resuming. A missing or stale artifact is reported as unverified and blocks only the affected continuation, not hidden or silently replaced by a fresh scan.

### Plan

Read current handoff and context contracts. Identify one shared durable artifact shape already used by job continuation. Route investigative skills to it with minimal prose changes and add a resume contract fixture. Run handoff, context and plugin tests.

### Solution

| File | Change |
| --- | --- |
| `packages/app/src/workflow/investigation-resume.ts:1-137` | Adds the typed `spur.investigation-resume/v1` envelope, bounded Markdown parser, and scope/source/artifact freshness checks that retain unverified evidence. |
| `packages/app/src/workflow/handoff-schema.ts:32-43` | Adds the optional investigation payload to the existing `spur.handoff/v1` twin without changing its schema identity. |
| `packages/app/src/workflow/checkpoint-contract.ts:98-199` | Accepts investigation-owned checkpoints and validates payload/frontmatter identity plus scope and artifact freshness through the existing checkpoint gate. |
| `plugins/sp/skills/spur-dev/references/investigation-continuation.md:1-73` | Defines the shared frozen-scope, source-revision, evidence, open-question, and next-action continuation contract. |
| `plugins/sp/commands/dev-find.md:78-80`, `plugins/sp/commands/dev-reverse.md:34`, `plugins/sp/commands/dev-arch.md:32`, `plugins/sp/commands/dev-job-{dump,continue,resume}.md`, `plugins/sp/commands/dev-handover.md` | Routes investigation surfaces through the shared contract while preserving the issue-lens owner. |
| `plugins/sp/skills/{conflict-finding,indexed-context,reverse-engineering,sys-architecture,wayfinder}/SKILL.md` and `plugins/sp/skills/spur-dev/references/{cross-cutting,dev-operations}.md` | Makes durable identity and unverified-evidence obligations discoverable at each investigation and continuation surface. |
| `packages/app/tests/workflow/{investigation-resume,checkpoint-contract,handoff-schema}.test.ts` | Covers payload validation, Markdown fallback, identity drift, missing/digest-drift artifacts, additive handoff parsing, and checkpoint ownership. |

### Testing

- `cd packages/app && bun test tests/workflow/handoff-schema.test.ts tests/workflow/checkpoint-contract.test.ts tests/workflow/investigation-resume.test.ts` — PASS, 31 tests / 0 failures / 73 expect calls; focused aggregate coverage 96.26%.
- `cd packages/app && bun run typecheck` — PASS.
- `bun run lint` — PASS; Biome checked 2245 files and workspace typecheck completed.
- `bun run apps/cli/src/index.ts rule run --preset recommended-pre-check --fail-on warning --no-logo` — PASS, all 50 rules.
- `bun run --filter @gobing-ai/spur build:bundle` — PASS; generated CLI config/bundle required by plugin parity tests.
- `cd plugins/sp && bun test tests` — PASS, 1328 tests / 0 failures / 5824 expect calls across 42 files.
- `spur task check 1676 --as testing --json` — PASS with no findings.
- `bun run spur-check` — pre-check, lint, and workspace typecheck passed; its heavy parallel repository test phase was interrupted with SIGINT after disk space became critical, so the full repository gate is not claimed as PASS.
- Setup note: `bun install --frozen-lockfile` installed dependencies but its prepare hook reported the inherited root `core.hooksPath`; no source checks were affected.

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- `plugins/sp/skills/spur-dev/references/investigation-continuation.md` — shared continuation contract and resume protocol.
- `packages/app/src/workflow/checkpoint-contract.ts` — canonical session-checkpoint parser/staleness gate extended additively.
- `packages/app/src/workflow/handoff-schema.ts` — canonical typed handoff twin extended additively.
- `docs/03_ARCHITECTURE.md` and `plugins/sp/skills/spur-dev/references/cross-cutting.md` — existing checkpoint/workflow authority and projection conventions.

### History

- 2026-12-22T08:22:35.171Z backlog → todo (system)
- 2026-12-22T08:22:35.602Z todo → wip (system)
- 2026-12-22T08:40:45.818Z wip → testing (system)

