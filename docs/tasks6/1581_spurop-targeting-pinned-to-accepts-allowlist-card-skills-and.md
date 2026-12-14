---
schema_version: 1
name: "SpurOp targeting: pinned to, accepts allowlist, card skills and remote mutation guard"
status: done
template: feature-impl
created_at: 2026-12-14T06:45:40.745Z
updated_at: "2026-12-14T07:48:12.582Z"
feature_id: G84
priority: P1
tags:
  - G84
  - a2a
  - fleet
estimate_hours: 6

dependencies: ["1580"]
done_forced: "false"
done_reason: unforced close
---

## 1581. SpurOp targeting: pinned to, accepts allowlist, card skills and remote mutation guard

### Background

G84 targeting so one action can run on one instance across machines without a central registry. docs/design/spur-op-dispatch.md §4.3.

**Refine corrections (2026-12-13)**

- Remote-write refusal already exists and is reused, not rebuilt: `a2aMutationReason(work, writeFenced)` (packages/app/src/services/a2a-task-service.ts:56) refuses expectFile(s)/requireDiff/ownedSections unless the target is write-fenced; the remote turn applies it with the card write-fencing extension (a2a-member-transport.ts ~:1509), stage dispatch at fleet-dispatch.ts:554. `writeFenced` on the server (apps/server/src/modules/a2a/index.ts:156) is false for any `remote` member. Gap: the inbound HTTP route calls `tasks.send` with **no `work`**, so it applies no mutation check at all. Fix: derive `work` from the row's mutation class.
- "Until task 1579" is already the effect of the above: remote members are never write-fenced, so code rows to them are refused; 1579 changes that predicate, this task does not.
- Peer addressing needs no new field: members already carry `a2a` / `project` / `member` / `authEnv` (`FleetMemberSchema`, packages/config/src/index.ts:540; resolver `FleetService.memberAddresses`).
- GTD member selection is its own predicate (strategy-runtime.ts:320–326, assignee or role `coder`), separate from `resolveMembers` (fleet-dispatch.ts:284); both need the accepts filter.

### Requirements

- [x] R1. A pinned `to` resolves through `FleetService.memberAddresses` (local `instanceId`, local member id, or a member declared with `a2a`/`project`); an unknown target or a refusal by the pinned receiver fails the op with the receiver's reason and never falls back to another member.
- [x] R2. `FleetMemberSchema` gains optional `accepts: string[]` of globs over `<type>.<action>` (matched with `Bun.Glob`); absent means accept every registered row (today's behavior). An entry matching no registry row fails config load with the offending glob named.
- [x] R3. Untargeted selection (GTD predicate at strategy-runtime.ts:320 and `resolveMembers` in fleet-dispatch.ts:284) skips members whose `accepts` excludes the row; the hold/unavailable diagnostic names each skipped member and the row.
- [x] R4. `A2aTaskService.send` with an op refuses `op.not-accepted` pre-enqueue when the recipient's `accepts` excludes the row; `card()` (a2a-task-service.ts:658) lists one skill per accepted, non-internal row, id `spur.op:<type>.<action>`.
- [x] R5. `workForRow(row)` (`mutation: 'code'` → `{requireDiff: true}`) is applied on exactly two cross-machine paths: the inbound HTTP route (with `writeFenced(instanceId)`) and the remote-member turn (a2a-member-transport.ts ~:1509, when `options.work` is absent and an op is present). The existing `a2aMutationReason` then refuses a code row to any non-fenced member; local in-project sends (GTD, stage dispatch) keep today's behavior, so a non-lane GTD `task.run` is not newly refused.

### Acceptance Criteria

- [x] AC1 — A pinned target that refuses fails without rerouting (req: R1)
- [x] AC2 — An untargeted SpurOp resolves through roles, capabilities and accepts (req: R3)
- [x] AC3 — A peer on another machine is addressed through its existing a2a card field (req: R1)
- [x] AC4 — A receiver enforces its accepts allowlist and advertises it on its Agent Card (req: R2, R4)
- [x] AC5 — A remote peer refuses a mutating action until remote write landing exists (req: R5)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T06:58:22.941Z

- Q: New `url` field for peers on other machines? A: No; members already declare `a2a` (Agent Card URL) + `authEnv`. Reuse.
- Q: Rebuild remote read-only enforcement? A: No; derive `work` from the row and reuse `a2aMutationReason` + `writeFenced`. Remote members are never fenced until 1579 changes the predicate.
- Q: accepts semantics when absent? A: Accept all registered rows, preserving current fleets.

### Design

**WHAT.** Targeting = existing member address + a receiver-enforced `accepts` allowlist; mutation fencing = the existing `a2aMutationReason`, fed by the row's mutation class.

**WHY.** No central registry and no new address field; globs survive new types, bitmasks renumber. The receiver is authoritative because a card can be stale.

**Frozen names.** Config `members[].accepts?: string[]`. Helper `acceptsRow(accepts: readonly string[] | undefined, row: SpurOpRow): boolean` in `spur-op.ts`. `workForRow(row): A2aWorkShape | undefined` in `spur-op.ts`. Refusal code `op.not-accepted`. Card skill id `spur.op:<type>.<action>`.

**Anti-patterns.** No rerouting of a pinned op; no sender-only enforcement; no new `url` field (use `a2a`); no change to `writeFenced` semantics (that is 1579); never derive `work` on local in-project sends (it would refuse non-lane GTD).

**Files.** `packages/config/src/index.ts` (:540 schema + load-time glob check); `spur-op.ts` (helpers); `a2a-task-service.ts` (`A2aMember` gains `accepts`, send refusal, card skills); `fleet-service.ts` (`memberAddresses` carries `accepts`); `strategy-runtime.ts` (:320 predicate + hold detail); `workflow/fleet-dispatch.ts` (:284 filter + diagnostic); `apps/server/src/modules/a2a/index.ts` (pass `work` from row). Satellite: `a2a-member-transport.md` member table, spur-op-dispatch.md §4.3.

**Handoffs.** Depends on 1580's `send(op)`; 1583 relies on R3 so GTD skips non-accepting members.

### Plan

1. Failing E2E first (server tests, two declared members): (a) pinned `to` whose accepts excludes `task.run` → refused `op.not-accepted`, zero inbox rows, no second member contacted; (b) untargeted GTD tick with member A `accepts: [task.verify]`, B `accepts: [task.*]` → B dispatched, hold detail names A; (c) card of B lists `spur.op:task.run`; (d) HTTP send of `task.run` to a non-fenced member → refused by mutation reason, `task.verify` accepted; (d2) local GTD `task.run` with lanes off still dispatches (regression guard); (e) member declared with `a2a:` URL resolves as the pinned target; (f) config with `accepts: [nope.*]` fails load naming the glob.
2. Config schema + load-time validation against `SPUR_OP_REGISTRY`.
3. `acceptsRow` / `workForRow` in spur-op.ts.
4. Thread `accepts` through `memberAddresses` → `A2aMember`; send-time refusal; card skills.
5. Inbound route and remote-member turn pass `work: workForRow(row)`; local sends unchanged; existing guard does the rest.
6. Selection filters in strategy-runtime.ts:320 and fleet-dispatch.ts:284 with named diagnostics.
7. Docs rows; `bun run spur-check`.

### Solution

**What changed.** Targeting = the existing member address plus a receiver-enforced `accepts` allowlist; mutation fencing = the existing `a2aMutationReason`, fed by the row's mutation class.

| File | Change | Why |
| --- | --- | --- |
| `packages/app/src/services/spur-op.ts:258-317` | `opSkillId`, `acceptsRow` (Bun.Glob over `<type>.<action>`), `validateAcceptGlobs`, `workForRow`, `parseStoredSpurOp` | One place decides eligibility, card skills, write shape and stored-op reading; absent allowlist accepts every row |
| `packages/config/src/index.ts:577-581` | `FleetMemberSchema.accepts?: string[]` | Declared capability, not inferred |
| `packages/app/src/services/fleet-service.ts:40,532,584,680,700` | load-time glob validation; `memberAddresses` and all three `resolve` branches carry `accepts` | A glob that can never match fails load naming the glob; every read path serves the same declaration |
| `packages/app/src/services/a2a-task-service.ts:290-297` | `A2aMember.accepts`; `send` refuses `op.not-accepted` before admit and before any write | The RECEIVER is authoritative — a card can be stale |
| `a2a-task-service.ts:720-737` | `card()` advertises one `spur.op:<type>.<action>` skill per accepted, non-internal row | A sender can discover eligibility without a speculative send |
| `packages/app/src/services/strategy-runtime.ts:81,244,335,342` | GTD candidate filter + `member-does-not-accept` hold | Untargeted selection never queues work a member declared it does not take, and the hold names who was skipped |
| `packages/app/src/workflow/fleet-dispatch.ts:14,300-315,405` | `resolveMembers` accepts filter + skipped-member diagnostic; stage dispatch passes `findSpurOpRow('stage','run')` | Same rule for workflow stage dispatch |
| `apps/server/src/modules/a2a/index.ts:277-337` | validate the op at the boundary; `OP_NOT_ACCEPTED` before `OP_NOT_WRITABLE`; mutation guard via `workForRow` + `writeFenced(instanceId)` | A malformed op answers its own code; a member that refuses hears that, not a fencing reason; a `code` row on an unfenced (remote) member is refused |
| `packages/app/src/services/a2a-member-transport.ts:1522-1527` | remote turn derives `workForRow(row)` when the caller passed no work | The other cross-machine path applies the same rule; local in-project sends keep today's behavior |
| `packages/app/src/index.ts` | export the new helpers | Facade parity |
| `apps/server/tests/modules/a2a/spur-op-targeting.test.ts` (new) | 6 E2E cases | allowlist refusal without rerouting, card skills, `OP_NOT_WRITABLE` for a code row, peer addressed through its card |
| `packages/app/tests/services/spur-op.test.ts` | +6 cases | acceptsRow / validateAcceptGlobs / workForRow / opSkillId / parseStoredSpurOp |
| `packages/app/tests/services/fleet-service.test.ts` | +2 cases | declaration carried through addresses and resolve; bad glob fails load |
| `packages/app/tests/workflow/fleet-dispatch.test.ts` | +1 case | a member excluding `stage.run` is skipped and named, never dispatched |
| `apps/server/tests/modules/a2a/routes.test.ts` | card assertion widened | The role skill stays first and the SpurOp skills follow (intended surface change) |
| `docs/design/spur-op-dispatch.md` §4.3, `docs/design/a2a-member-transport.md` | landed-status note, member-declaration row | T3 satellites describe the shipped rule |

**Notes.** `writeFenced` semantics are untouched (remote members stay unfenced until task 1579). `stage.run` is never advertised. Rejecting `task.*` for `feature.refine` is intended: a task-wide glob is not a catch-all.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/services/fleet-service.ts:584,680,700` carry the pre-existing `a2a`/`project`/`member` address fields through addresses and resolve; `packages/app/src/services/a2a-task-service.ts:296` refuses `op.not-accepted` for the addressed member and never falls back; `apps/server/tests/modules/a2a/spur-op-targeting.test.ts` — "a member that excludes the row refuses it and enqueues nothing" asserts the second member's inbox stays empty |
| R2 | MET | `packages/config/src/index.ts:581` `accepts?: string[]`; `packages/app/src/services/fleet-service.ts:532` validates every glob at load; `packages/app/src/services/spur-op.ts:268` `acceptsRow` (Bun.Glob), `:281` `validateAcceptGlobs`; `packages/app/tests/services/fleet-service.test.ts` — "an accepts glob that matches no registered row fails load naming the glob"; `packages/app/tests/services/spur-op.test.ts` — accepts/exact/glob/absent cases |
| R3 | MET | `packages/app/src/services/strategy-runtime.ts:244,335,342` GTD filter + `member-does-not-accept` hold naming the member and the row; `packages/app/src/workflow/fleet-dispatch.ts:300-315,405` `resolveMembers` filter + `no candidate accepts <row>` diagnostic; `packages/app/tests/workflow/fleet-dispatch.test.ts` — "a member whose accepts excludes stage.run is skipped and named, never dispatched" |
| R4 | MET | `packages/app/src/services/a2a-task-service.ts:296` pre-enqueue `op.not-accepted`; `:720-737` `card()` advertises one `spur.op:<type>.<action>` skill per accepted, non-internal row; `apps/server/src/modules/a2a/index.ts:305-318` answers `OP_NOT_ACCEPTED` first; `apps/server/tests/modules/a2a/spur-op-targeting.test.ts` — card skill cases |
| R5 | MET | `apps/server/src/modules/a2a/index.ts:320-337` mutation guard via `workForRow` + `writeFenced`; `packages/app/src/services/a2a-member-transport.ts:1522-1527` derives the same work shape on the remote turn when the caller passed none; `packages/app/src/services/spur-op.ts:299` `workForRow`; `apps/server/tests/modules/a2a/spur-op-targeting.test.ts` — "task.run is refused by the mutation reason, and a corpus row is accepted" |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `apps/server/tests/modules/a2a/spur-op-targeting.test.ts` — "a member that excludes the row refuses it and enqueues nothing" (no second member contacted) |
| AC2 | MET | test | `packages/app/tests/workflow/fleet-dispatch.test.ts` — "a member whose accepts excludes stage.run is skipped and named"; `packages/app/tests/services/spur-op.test.ts` — accepts-row resolution cases |
| AC3 | MET | test | `packages/app/tests/services/fleet-service.test.ts` — "addresses and resolution carry the declared accepts" over the existing `a2a`/`project` address fields; `apps/server/tests/modules/a2a/spur-op-targeting.test.ts` — "a remote peer is addressed through its declared card and stays read-only for code" |
| AC4 | MET | test | `apps/server/tests/modules/a2a/spur-op-targeting.test.ts` — "the receiver enforces its allowlist" + "the card advertises one skill per accepted, non-internal row" |
| AC5 | MET | test | `apps/server/tests/modules/a2a/spur-op-targeting.test.ts` — "a code row is refused for an unfenced member"; `apps/server/tests/modules/a2a/spur-op-routes.test.ts` — same over the wire |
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

- 2026-12-14T06:59:01.238Z backlog → todo (system)
- 2026-12-14T07:42:44.550Z todo → wip (system)
- 2026-12-14T07:48:01.435Z wip → testing (system)
- 2026-12-14T07:48:12.568Z testing → done (system)

