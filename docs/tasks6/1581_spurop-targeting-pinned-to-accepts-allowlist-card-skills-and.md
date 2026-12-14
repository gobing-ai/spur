---
schema_version: 1
name: "SpurOp targeting: pinned to, accepts allowlist, card skills and remote mutation guard"
status: todo
template: feature-impl
created_at: 2026-12-14T06:45:40.745Z
updated_at: "2026-12-14T06:59:01.238Z"
feature_id: G84
priority: P1
tags:
  - G84
  - a2a
  - fleet
estimate_hours: 6

dependencies: ["1580"]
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

- [ ] R1. A pinned `to` resolves through `FleetService.memberAddresses` (local `instanceId`, local member id, or a member declared with `a2a`/`project`); an unknown target or a refusal by the pinned receiver fails the op with the receiver's reason and never falls back to another member.
- [ ] R2. `FleetMemberSchema` gains optional `accepts: string[]` of globs over `<type>.<action>` (matched with `Bun.Glob`); absent means accept every registered row (today's behavior). An entry matching no registry row fails config load with the offending glob named.
- [ ] R3. Untargeted selection (GTD predicate at strategy-runtime.ts:320 and `resolveMembers` in fleet-dispatch.ts:284) skips members whose `accepts` excludes the row; the hold/unavailable diagnostic names each skipped member and the row.
- [ ] R4. `A2aTaskService.send` with an op refuses `op.not-accepted` pre-enqueue when the recipient's `accepts` excludes the row; `card()` (a2a-task-service.ts:658) lists one skill per accepted, non-internal row, id `spur.op:<type>.<action>`.
- [ ] R5. `workForRow(row)` (`mutation: 'code'` → `{requireDiff: true}`) is applied on exactly two cross-machine paths: the inbound HTTP route (with `writeFenced(instanceId)`) and the remote-member turn (a2a-member-transport.ts ~:1509, when `options.work` is absent and an op is present). The existing `a2aMutationReason` then refuses a code row to any non-fenced member; local in-project sends (GTD, stage dispatch) keep today's behavior, so a non-lane GTD `task.run` is not newly refused.

### Acceptance Criteria

- [ ] AC1 — A pinned target that refuses fails without rerouting (req: R1)
- [ ] AC2 — An untargeted SpurOp resolves through roles, capabilities and accepts (req: R3)
- [ ] AC3 — A peer on another machine is addressed through its existing a2a card field (req: R1)
- [ ] AC4 — A receiver enforces its accepts allowlist and advertises it on its Agent Card (req: R2, R4)
- [ ] AC5 — A remote peer refuses a mutating action until remote write landing exists (req: R5)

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T06:59:01.238Z backlog → todo (system)

