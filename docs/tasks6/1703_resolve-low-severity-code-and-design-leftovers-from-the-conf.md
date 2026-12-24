---
schema_version: 1
name: Resolve low-severity code and design leftovers from the conflict audit
status: done
template: standard
created_at: 2026-12-23T23:17:29.343Z
updated_at: "2026-12-24T00:53:31.581Z"

feature_id: I628
ac_altitude: task-local
ac_numbering: task-local
priority: P3
estimate_hours: 2
done_forced: "false"
done_reason: unforced close
---

## 1703. Resolve low-severity code and design leftovers from the conflict audit

### Background

Leftovers from the 2026-12-23 conflict audit: documents and comments that describe retired or finished work as current, an import rule the repository does not follow everywhere, and one obsolete filter.

**Refine corrections (2026-12-23)**

- "Check each ADR-160 gap against code and file tasks" → task 1555 (done) closed them; its R1–R15 are all MET. The performance target was missed, and Robin retired that shipping promise in task 1558 on 2026-12-09. No gap needs a task, so R1 is now a documentation correction.
- "Establish what now settles canary watches" → the server's history-refresh hook does (`apps/server/src/serve.ts`, `settleEvolutionCanaries`), best-effort. Nothing in production opens a watch today: `openWatch` and `capture` are called only by tests.
- "Remove the canary code if unused" is not in this task: task 1609 decided to keep it.
- "`config/workflow-candidates.json:43` is a stale reference" → wrong. It is the retirement record; leave it.
- `RSI_LOOP_RESOURCE = 'rsi-loop'` is a persisted lease name, not a reference to the workflow; leave it.
- `docs/help/cmd_migrate.md:5` also mentions the missing `_legacy_reference` directory; added to R4.
- The title says "code and design leftovers"; most of the work is now text. The CLI cannot rename a task.

### Requirements

- [x] R1. ADR-160 and `docs/design/unified-mcp-a2a-orchestration.md` describe the 0.4.58 review gaps as closed by task 1555 and the performance target as retired by task 1558, including the measured miss.
- [x] R2. Comments no longer describe the retired `rsi-loop` workflow as running, and they name the server refresh hook as the canary settlement caller.
- [x] R3. The import rule states its exemption for repository scripts and tests that inspect app internals no package exports, and `repo-wide-tests/a94-shipped-surface.test.ts` imports `SDLC_PRESET_ACTIONS` from `@gobing-ai/spur-config`.
- [x] R4. Neither the transition-shim scan nor `docs/help/cmd_migrate.md` mentions `_legacy_reference`.

**Out of scope:** deleting or rewiring canary code; renaming the lease; exporting app internals; a new lint rule for imports; `config/workflow-candidates.json`; any runtime behavior change.

### Acceptance Criteria

```gherkin
Scenario: AC1 — The orchestration documents match the finished work (req: R1)
  Given tasks 1555 and 1558 are done
  When a reader opens ADR-160 and the orchestration design
  Then neither lists the 0.4.58 gaps as remaining
  And both state that the performance target was missed and its shipping promise retired

Scenario: AC2 — Comments describe the live settlement path (req: R2)
  Given the rsi-loop workflow is retired
  When packages/app/src and apps/server/src are searched for rsi-loop
  Then every remaining match is the lease name or an explicit statement that the workflow is retired

Scenario: AC3 — The import rule and the tree agree (req: R3)
  Given AGENTS.md and docs/03_ARCHITECTURE.md state the exemption
  When deep relative cross-workspace imports are searched for
  Then every match falls under the exemption
  And the a94 shipped-surface test passes with the package import

Scenario: AC4 — The obsolete filter is gone (req: R4)
  Given no _legacy_reference directory exists in the tree
  When packages/app/src and docs/help are searched for _legacy_reference
  Then there is no match
  And the transition-shim tests pass
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-23T23:25:51.211Z

**Q1. Fix every deep import or state an exemption? — Closed: exemption.** The offenders are one repository script and tests that read command registration or plugin and server internals. Exporting those would widen package surfaces only for tests. The one import with a public equivalent is fixed.

**Q2. Delete the unused canary code? — Closed: no.** Task 1609 kept it on purpose and I626 lists server settlement as retained. Removing it would be a new decision for Robin.

### Design

**What:** text corrections plus two one-line code edits. No new API and no behavior change.
**Why:** the behavior is right; the descriptions are not.

| Item | File targets |
| --- | --- |
| R1 | `docs/00_ADR.md` (ADR-160 status), `docs/design/unified-mcp-a2a-orchestration.md` §1 items 2–4 and the §3 introduction |
| R2 | comments in `packages/app/src/services/history-refresh-service.ts` (64, 299, 439), `packages/app/src/evolution/canary-watch.ts` (11, 132), `packages/app/src/workflow/actions/evolution.ts` (44), `apps/server/src/serve.ts` (1405) |
| R3 | `AGENTS.md` (Stack & layout), `docs/03_ARCHITECTURE.md` (import rule), `repo-wide-tests/a94-shipped-surface.test.ts:16` |
| R4 | `packages/app/src/rules/transition-shims.ts:45`, `docs/help/cmd_migrate.md:5` |

**Facts to state**
- R1: the first comparison measured ratio 0.663 and overhead 11.9%; the final one 0.632 and 17.0%; the targets were at most 0.60 and under 5%. Cite tasks 1555 and 1558.
- R2: settlement is best-effort after a server history refresh, and no production code opens a watch today. Do not call it a guarantee.

**Do not** touch code next to the comments, rename the lease, or edit the generated `apps/cli/spur.js`.

**Concurrency:** another writer has uncommitted changes in `apps/server/src/serve.ts`. Edit that comment only after those changes land. Line numbers above are from 2026-12-23; locate by text.

**Handoff:** I628 can close only after this task and 1702.

### Plan

- [x] 1. Update ADR-160 and the orchestration design. (R1)
- [x] 2. Correct the comments; leave `serve.ts` until the other writer's change lands. (R2)
- [x] 3. State the import exemption in both documents and fix the a94 import. (R3)
- [x] 4. Remove the filter entry and the help-page mention. (R4)
- [x] 5. Run the searches in AC2–AC4, the existing transition-shim and a94 tests, then `bun run spur-check`. No new tests: behavior does not change.

### Solution

| File | Change |
| --- | --- |
| `docs/00_ADR.md:3173` | ADR-160 is implemented; its gaps were closed by 1555 and the performance promise retired by 1558. |
| `docs/design/unified-mcp-a2a-orchestration.md:26`, `docs/design/unified-mcp-a2a-orchestration.md:52` | Gaps shown as resolved, with the measured miss (0.663 and 11.9%, then 0.632 and 17.0%). |
| `packages/app/src/services/history-refresh-service.ts:65`, `packages/app/src/services/history-refresh-service.ts:300`, `packages/app/src/services/history-refresh-service.ts:439` | Comments name the refresh job as the only settlement caller, best effort. |
| `packages/app/src/evolution/canary-watch.ts:11`, `packages/app/src/workflow/actions/evolution.ts:44`, `apps/server/src/serve.ts:1405` | Comments state that `rsi-loop` is retired. |
| `AGENTS.md:142`, `docs/03_ARCHITECTURE.md:86` | State the import exemption. |
| `repo-wide-tests/a94-shipped-surface.test.ts:15` | Imports `SDLC_PRESET_ACTIONS` from `@gobing-ai/spur-config`. |
| `packages/app/src/rules/transition-shims.ts:44`, `docs/help/cmd_migrate.md:4` | `_legacy_reference` removed. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `docs/00_ADR.md:3173`; `docs/design/unified-mcp-a2a-orchestration.md:26` |
| R2 | MET | `packages/app/src/services/history-refresh-service.ts:65`; `apps/server/src/serve.ts:1405` |
| R3 | MET | `AGENTS.md:142`; `docs/03_ARCHITECTURE.md:86`; `repo-wide-tests/a94-shipped-surface.test.ts:15` |
| R4 | MET | `packages/app/src/rules/transition-shims.ts:44`; `docs/help/cmd_migrate.md:4` |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — The orchestration documents match the finished work (req: R1) | MET | command | `sed -n 3173p docs/00_ADR.md` and `sed -n 26,52p docs/design/unified-mcp-a2a-orchestration.md` show the gaps closed and the performance promise retired |
| AC2 — Comments describe the live settlement path (req: R2) | MET | command | `rg -n rsi-loop packages/app/src apps/server/src` returns only the lease name and "retired" statements |
| AC3 — The import rule and the tree agree (req: R3) | MET | test | `repo-wide-tests/a94-shipped-surface.test.ts:15` passes; the remaining deep imports are all in tests |
| AC4 — The obsolete filter is gone (req: R4) | MET | command | `rg _legacy_reference packages/app/src docs/help` returns no match; transition-shim tests pass |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Priority | Dimension | Location | Finding |
| --- | --- | --- | --- |
| P4 | — | — | No findings. Text corrections, one import and one unused filter entry; no behavior change. |

Reviewed inline by the implementing session, not by an independent reviewer.

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-23T23:26:07.018Z backlog → todo (system)
- 2026-12-24T00:35:08.886Z todo → wip (system)
- 2026-12-24T00:53:30.713Z wip → testing (system)
- 2026-12-24T00:53:31.484Z testing → done (system)

