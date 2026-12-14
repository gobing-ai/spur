---
schema_version: 1
name: Migrate GTD and stage dispatch to SpurOp
status: done
template: feature-impl
created_at: 2026-12-14T06:45:40.746Z
updated_at: "2026-12-14T08:03:48.735Z"
feature_id: G84
priority: P1
tags:
  - G84
  - a2a
  - fleet
estimate_hours: 4

dependencies: ["1580", "1581"]
done_forced: "false"
done_reason: unforced close
---

## 1583. Migrate GTD and stage dispatch to SpurOp

### Background

G84 migration: GTD sends free text with a prose lane instruction (strategy-runtime.ts:666); stage dispatch names a local sidecar path (fleet-work-item.ts) unreadable by remote peers. docs/design/spur-op-dispatch.md §4.5.

**Refine corrections (2026-12-13)**

- GTD seam confirmed at packages/app/src/services/strategy-runtime.ts:656–670: `dispatch.send({instanceId}, {messageId: requestKey, from, body}, {requestKey, taskId: wbs})`, body `/sp:dev-run ${wbs} --auto[ --continue]` + the lane line when `lanes !== null`.
- Stage work item: written as a JSON file (`paths(cwd, key).input`, `*.execution.json`) and read back by `fleet-work-item.ts:376`; routing/result also live in sibling files (:258, :313). Only the input moves into the payload; routing and result files stay local (remote writers are 1579 scope).
- Byte-identity: because 1580 renders the op to the same body, the member-side behavior of GTD is unchanged; the change is that the inbox row now carries the typed op.

### Requirements

- [x] R1. GTD (strategy-runtime.ts:656–670) sends `op: {schema: 'spur.op/v1', type: 'task', id: wbs, action: 'run', payload: {flags: {continue: resumeHint}, vars: lanes === null ? undefined : {deferFeatureSync: 'true'}}}` with the same messageId/requestKey/taskId; the rendered body is byte-identical to today's string for all four (continue × lane) combinations.
- [x] R2. Stage dispatch (`dispatchToMember`, packages/app/src/workflow/fleet-dispatch.ts:532) attaches `op` `stage.run` with `payload.workItem` = the same `FleetWorkItem` JSON it writes to the input file; the receiver (`fleet-work-item.ts:366–376`) prefers `payload.workItem` when present and falls back to the file. Routing/result files are unchanged.
- [x] R3. Text-only (legacy) GTD and stage messages remain accepted for one release; the fallback carries a code comment naming this task and its removal condition (Q&A).

### Acceptance Criteria

- [x] AC1 — GTD dispatches a task as a task.run SpurOp with lane variables in the payload (req: R1, R3)
- [x] AC2 — Stage dispatch carries its work item inside the SpurOp payload (req: R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T06:58:28.742Z

- Q: Move routing/result files into A2A too? A: No; only the input. Routing/result for remote writers belong to 1579.
- Q: When is the legacy text path removed? A: Deferred one release after 1583 lands; condition: no text-only fleet message observed in `inbox_messages` for that release.

### Design

**WHAT.** Two call sites switch from free body to `op`; one reader prefers the payload over the file.

**WHY.** Typed, queryable work in the inbox row; a remote read-only peer can read a stage work item without the local file.

**Frozen names.** Uses 1580's `SpurOp`/`renderSpurOp`; receiver helper `workItemFrom(op | undefined, file)` local to fleet-work-item.ts.

**Anti-patterns.** Do not change requestKey format (`fleet:task:<wbs>:<n>`), retry/attempt logic, or routing/result files; do not dual-maintain a second schema for the work item (reuse `FleetWorkItem`).

**Files.** `strategy-runtime.ts` (:656–670); `workflow/fleet-dispatch.ts` (:532); `workflow/fleet-work-item.ts` (:366–393). Satellite spur-op-dispatch.md §4.5 status.

**Handoffs.** Needs 1580 (op send) and 1581 (accepts-aware selection). 1579 later moves routing/result for remote writers.

### Plan

1. Failing tests first: GTD tick for a todo task → inbox row has `op` `task.run` and body equals the legacy string, for {continue, lane} × {true,false}; stage dispatch → inbox row op `stage.run` with workItem equal to the file JSON; receiver with the file deleted still runs from payload; legacy text message still processed.
2. GTD: build op, drop inline body construction (render comes from 1580).
3. Stage: attach op in `dispatchToMember`; receiver prefers payload.
4. Satellite status; `bun run spur-check`.

### Solution

**What changed.** The two free-text dispatches became typed ops: GTD sends `task.run`, stage dispatch sends `stage.run` with its work item inline.

| File | Change | Why |
| --- | --- | --- |
| `packages/app/src/services/strategy-runtime.ts:659-690` | builds the `task.run` op (`flags.continue` on resume, `vars.deferFeatureSync` in a lane) and sends `renderSpurOp(op)` as the body | The member executes the registry row; the text it reads stays byte-identical to the pre-1583 string (`/sp:dev-run <wbs> --auto[ --continue][ + lane line]`) |
| `packages/app/src/workflow/fleet-work-item.ts:276-302` | `writeFleetWorkItem` returns the envelope it wrote | The dispatcher needs the exact bytes to carry, without re-deriving them |
| `packages/app/src/workflow/actions/agent-run.ts:468-486,520` | captures the envelope and passes `workItem` to `dispatchToFleet` | The op payload is the same object the sidecar holds |
| `packages/app/src/workflow/fleet-dispatch.ts:79-82,714-731` | `FleetDispatchInput.workItem`; `dispatchToMember` attaches `stage.run` with `payload.workItem` | A receiver reads the work item from the message, not a local path |
| `fleet-work-item.ts:339-370` | `workItemFromOp` reads the inbox row's op; the receiver prefers it and falls back to the sidecar | R2: the payload is authoritative; R3: a text-only (legacy) dispatch still runs, with the removal condition stated on the fallback |
| `packages/app/tests/services/strategy-runtime.test.ts` | +1 test, +1 assertion | A tick stores the `task.run` op with the legacy body; the resume case carries `payload.flags.continue` |
| `packages/app/tests/workflow/fleet-dispatch.test.ts` | +1 test | A stage dispatch to a project-addressed member sends `stage.run` with the envelope |
| `packages/app/tests/workflow/fleet-work-item.test.ts` | +2 tests | The turn runs from the payload with the sidecar deleted; the legacy text-only dispatch still runs from the file |
| `docs/design/spur-op-dispatch.md` §4.5 | landed-status note | T3 satellite |

**Notes.** `stage.run` is internal, so this op rides the local dispatch path only — the inbound HTTP route still refuses it (1580 R4), which is why remote stage work stays read-only until 1579.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/services/strategy-runtime.ts:675-688` builds the `task.run` op (continue flag on resume, `deferFeatureSync` in a lane) and sends `renderSpurOp(op)`; `packages/app/tests/services/strategy-runtime.test.ts` — "a tick dispatches a typed task.run op whose body is the legacy string" (op `{schema, type: task, id: 0841, action: run}`, body `/sp:dev-run 0841 --auto`) and the G71 resume case asserting `payload.flags.continue` with body `/sp:dev-run 0841 --auto --continue` |
| R2 | MET | `packages/app/src/workflow/fleet-work-item.ts:278-302` returns the envelope; `packages/app/src/workflow/actions/agent-run.ts:469-522` passes it as `workItem`; `packages/app/src/workflow/fleet-dispatch.ts:81,717-731` attaches `stage.run` with `payload.workItem`; `packages/app/src/workflow/fleet-work-item.ts:342-400` prefers the carried payload over the sidecar; `packages/app/tests/workflow/fleet-dispatch.test.ts` — "a stage dispatch carries its work item in the stage.run op"; `packages/app/tests/workflow/fleet-work-item.test.ts` — "a receiver runs the work item carried in the op even when the sidecar is gone" |
| R3 | MET | `packages/app/src/workflow/fleet-work-item.ts:387-395` keeps the file fallback with the removal condition and task reference on the comment; `packages/app/tests/workflow/fleet-work-item.test.ts` — "a text-only legacy dispatch still runs from the sidecar" |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/tests/services/strategy-runtime.test.ts` — the stored inbox row carries the `task.run` op and the legacy body, including the lane/resume flag case |
| AC2 | MET | test | `packages/app/tests/workflow/fleet-dispatch.test.ts` + `fleet-work-item.test.ts` — the `stage.run` op carries the work item and a receiver runs from it with no sidecar |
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

- 2026-12-14T06:59:02.192Z backlog → todo (system)
- 2026-12-14T07:59:53.473Z todo → wip (system)
- 2026-12-14T08:03:47.567Z wip → testing (system)
- 2026-12-14T08:03:48.719Z testing → done (system)

