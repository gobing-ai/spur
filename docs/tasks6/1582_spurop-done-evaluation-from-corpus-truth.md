---
schema_version: 1
name: SpurOp done evaluation from corpus truth
status: done
template: feature-impl
created_at: 2026-12-14T06:45:40.745Z
updated_at: "2026-12-14T07:53:12.576Z"
feature_id: G84
priority: P1
tags:
  - G84
  - a2a
  - fleet
estimate_hours: 3

dependencies: ["1580"]
done_forced: "false"
done_reason: unforced close
---

## 1582. SpurOp done evaluation from corpus truth

### Background

G84: an A2A terminal state only means the turn ended. Done must be the corpus, as with coding agents today. docs/design/spur-op-dispatch.md §4.4.

**Refine corrections (2026-12-13)**

- "Sender-side evaluator" is replaced by evaluation in the A2A task projection (a2a-task-service.ts ~:993–1023), which every sender (CLI, MCP, remote peer, GTD) already reads; a sender-only evaluator would need one copy per sender.
- No new receipt schema confirmed: the result is one additive `A2aTaskMetadata` field (a2a-task-mapping.ts:82), beside the existing `outcome`.
- Corpus readers to reuse: task status via the tasks service; verdict via `readVerdict` (packages/app/src/services/task-record.ts:154, default `.spur/run/<wbs>-verdict.json`); readiness via the task check service. GTD already decides landing/feature completion from fresh corpus status (strategy-runtime.ts:1174–1181), so this matches existing practice.

### Requirements

- [x] R1. `evaluateSpurOpDone(op, deps)` in `spur-op.ts` evaluates the row's `done` condition through existing services: task.run → task status `done`; task.refine → `task check --as todo` passes; task.verify → `readVerdict` PASS; task.review → `## Review` section non-placeholder; feature.refine → no task of the feature in `backlog`; stage.run → not evaluated (pipeline owns it).
- [x] R2. When an op task is A2A-completed, the projection sets additive `metadata.opDone: 'done' | 'turn-finished-not-done'` plus `metadata.opDoneDetail` naming the observed corpus fact (e.g. `task 1580 status testing`); non-op and non-completed tasks carry neither field. Evaluation errors yield `turn-finished-not-done` with the error as detail, never `done`.

### Acceptance Criteria

- [x] AC1 — Done is read from the corpus, not from the turn ending (req: R1, R2)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T06:58:25.896Z

- Q: Sender-side or projection? A: Projection — one implementation every sender reads. Rejected: per-sender evaluators.
- Q: Persist the verdict? A: No; evaluate on read so a later landing is reflected without a writer.

### Design

**WHAT.** A pure-ish evaluator keyed by registry row, invoked lazily when the A2A task projection renders a completed op task.

**WHY.** Same truth coding agents use today (status / verdict / check). Lazy evaluation on read means no write path, no schema, and the answer is always current (a task that lands later flips to `done` on the next get).

**Frozen names.** `evaluateSpurOpDone(op: SpurOp, deps: SpurOpDoneDeps): Promise<{done: boolean; detail: string}>`; `SpurOpDoneDeps = {taskStatus(wbs), taskReady(wbs), verdictPass(wbs), reviewWritten(wbs), featureHasBacklog(id)}` built from existing services in the server/app context. Metadata keys `opDone`, `opDoneDetail`.

**Anti-patterns.** Never map A2A `COMPLETED` to done; never persist the evaluation; never fail-open on an evaluator error.

**Files.** `spur-op.ts`; `a2a-task-service.ts` projection; `a2a-task-mapping.ts` metadata type; deps wiring where `A2aTaskService` is constructed (`apps/server/src/modules/a2a/index.ts` taskService). Satellite spur-op-dispatch.md §4.4.

**Handoffs.** Consumes 1580 rows/op column; GTD keeps its own corpus reads (no change).

### Plan

1. Failing E2E first: op `task.run` for a fixture task, member turn completes while task status is `testing` → GET task shows `opDone: turn-finished-not-done` + detail; set status `done` via the task service → same GET shows `opDone: done`; a text-only task has no `opDone`; a verdict file with FAIL → not done; evaluator throwing → not done with detail.
2. Implement `evaluateSpurOpDone` with injected deps.
3. Wire deps from existing services; call in projection only for completed op tasks.
4. Metadata type + satellite; `bun run spur-check`.

### Solution

**What changed.** An op task's *done* is read from Spur's corpus, lazily, on the A2A task projection — never from the turn ending.

| File | Change | Why |
| --- | --- | --- |
| `packages/app/src/services/spur-op.ts:320-395` | `SpurOpDoneDeps`, `SpurOpDoneResult`, `evaluateSpurOpDone` (one switch over `row.done`: task status, structural check as todo, verdict PASS, `## Review` written, feature backlog, stage owned by its pipeline; a throwing reader is `done: false` with the reason) | One evaluator every sender reads; injection keeps this module free of I/O and lets the server wire real services |
| `packages/app/src/services/a2a-task-service.ts:187-193` | `A2aTaskServiceDeps.opDone` | A receiver without corpus readers reports nothing instead of guessing |
| `a2a-task-service.ts:1078-1096` | evaluates only for a stored op task in `TASK_STATE_COMPLETED`; sets `metadata.opDone` + `opDoneDetail` | Evaluated on read, so a task that lands later flips without a writer; a terminal turn alone never claims done |
| `packages/app/src/services/a2a-task-mapping.ts:96-105` | `A2aTaskMetadata.opDone` / `opDoneDetail` | Additive projection field beside `outcome`/`remoteBranch`; `A2ATask` unchanged |
| `apps/server/src/modules/a2a/index.ts:104-152` | `buildOpDoneDeps` from the context's own services (`taskService().show/list`, `checkService().check({asStatus:'todo'})`, `readVerdict`, `## Review` reader); each reader degrades to not-done | No new store, no new service; an unreadable corpus never reports completion |
| `packages/app/tests/services/spur-op.test.ts` | +4 cases | Every row's condition, `stage.run` claiming nothing, a throwing reader |
| `packages/app/tests/services/a2a-task-service.test.ts` | +3 cases | `turn-finished-not-done` flips to `done` on land, an evaluator error is never done, text-only and reader-less tasks carry no `opDone` |
| `docs/design/spur-op-dispatch.md` §4.4 | landed-status note | T3 satellite |

**Notes.** Nothing is persisted: the answer is always current, which is why no writer and no schema were added. `stage.run` is deliberately unevaluated (its pipeline guard owns it).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/services/spur-op.ts:344` `evaluateSpurOpDone` covers all six `row.done` conditions (`task-done`, `task-ready`, `verify-pass`, `review-written`, `feature-refined`, `stage-result`); `:317` `SpurOpDoneDeps`; `packages/app/tests/services/spur-op.test.ts` — one case per condition, `stage.run` claiming nothing, and a throwing reader |
| R2 | MET | `packages/app/src/services/a2a-task-service.ts:1082` evaluates only for a completed op task; `packages/app/src/services/a2a-task-mapping.ts:101-103` `opDone`/`opDoneDetail`; `apps/server/src/modules/a2a/index.ts:112` wires real readers; `packages/app/tests/services/a2a-task-service.test.ts` — "a finished turn with the task still in testing is turn-finished-not-done, and flips on land", "an evaluator error is never done and names the error", "a text-only task and a receiver without corpus readers carry no opDone" |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/tests/services/a2a-task-service.test.ts` — the turn-finished case asserts `opDone: 'turn-finished-not-done'` with `opDoneDetail` naming `testing`, then `done` after the corpus status lands; the error case asserts the error text, never `done` |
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

- 2026-12-14T06:59:01.671Z backlog → todo (system)
- 2026-12-14T07:52:24.780Z todo → wip (system)
- 2026-12-14T07:53:10.507Z wip → testing (system)
- 2026-12-14T07:53:12.571Z testing → done (system)

