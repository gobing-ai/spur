---
schema_version: 1
name: Migrate GTD and stage dispatch to SpurOp
status: todo
template: feature-impl
created_at: 2026-12-14T06:45:40.746Z
updated_at: "2026-12-14T06:59:02.192Z"
feature_id: G84
priority: P1
tags:
  - G84
  - a2a
  - fleet
estimate_hours: 4

dependencies: ["1580", "1581"]
---

## 1583. Migrate GTD and stage dispatch to SpurOp

### Background

G84 migration: GTD sends free text with a prose lane instruction (strategy-runtime.ts:666); stage dispatch names a local sidecar path (fleet-work-item.ts) unreadable by remote peers. docs/design/spur-op-dispatch.md §4.5.

**Refine corrections (2026-12-13)**

- GTD seam confirmed at packages/app/src/services/strategy-runtime.ts:656–670: `dispatch.send({instanceId}, {messageId: requestKey, from, body}, {requestKey, taskId: wbs})`, body `/sp:dev-run ${wbs} --auto[ --continue]` + the lane line when `lanes !== null`.
- Stage work item: written as a JSON file (`paths(cwd, key).input`, `*.execution.json`) and read back by `fleet-work-item.ts:376`; routing/result also live in sibling files (:258, :313). Only the input moves into the payload; routing and result files stay local (remote writers are 1579 scope).
- Byte-identity: because 1580 renders the op to the same body, the member-side behavior of GTD is unchanged; the change is that the inbox row now carries the typed op.

### Requirements

- [ ] R1. GTD (strategy-runtime.ts:656–670) sends `op: {schema: 'spur.op/v1', type: 'task', id: wbs, action: 'run', payload: {flags: {continue: resumeHint}, vars: lanes === null ? undefined : {deferFeatureSync: 'true'}}}` with the same messageId/requestKey/taskId; the rendered body is byte-identical to today's string for all four (continue × lane) combinations.
- [ ] R2. Stage dispatch (`dispatchToMember`, packages/app/src/workflow/fleet-dispatch.ts:532) attaches `op` `stage.run` with `payload.workItem` = the same `FleetWorkItem` JSON it writes to the input file; the receiver (`fleet-work-item.ts:366–376`) prefers `payload.workItem` when present and falls back to the file. Routing/result files are unchanged.
- [ ] R3. Text-only (legacy) GTD and stage messages remain accepted for one release; the fallback carries a code comment naming this task and its removal condition (Q&A).

### Acceptance Criteria

- [ ] AC1 — GTD dispatches a task as a task.run SpurOp with lane variables in the payload (req: R1, R3)
- [ ] AC2 — Stage dispatch carries its work item inside the SpurOp payload (req: R2, R3)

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T06:59:02.192Z backlog → todo (system)

