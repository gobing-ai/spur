---
schema_version: 1
name: SpurOp envelope, action registry and receiver rendering
status: done
template: feature-impl
created_at: 2026-12-14T06:45:40.738Z
updated_at: "2026-12-14T07:31:34.295Z"
feature_id: G84
priority: P1
tags:
  - G84
  - a2a
  - fleet
estimate_hours: 8

done_forced: "false"
done_reason: unforced close
---

## 1580. SpurOp envelope, action registry and receiver rendering

### Background

G84 foundation. Fleet work is untyped today (GTD free text, stage sidecar path). Introduce the `spur.op/v1` envelope and the closed (type, action) registry per docs/design/spur-op-dispatch.md §4.1–4.2.

**Refine corrections (2026-12-13)**

- Design claimed "inbox row already stores parts" — false. `inbox_messages` (packages/domain/src/schema/inbox-messages.ts) stores only `body` text; `A2aSendMessage` (packages/app/src/services/a2a-task-service.ts:84) has no parts; `send()` (:263) forwards only `body` to `inbox.send`. Fix: one additive nullable `op` TEXT(JSON) column, migration `drizzle/0064_*` (latest is 0063). Still no new table.
- `inbox-service.ts:118` `assertSameRequest` compares from/to/body/kind/taskId/contextId/parentRunId/inReplyTo; the stored op must join it or a replayed messageId with a different op silently dedupes.
- Inbound route `apps/server/src/modules/a2a/index.ts` (~:248) reads only `textParts(message.parts)` and requires a text part; it must accept the op data part.
- Rendering placement: render at accept time (`body := renderSpurOp(op)`) so the existing drains (`agent-loop-service.ts:207` `claimTargetMessage`, CLI drain) consume an ordinary body with zero change. "Receiver renders" therefore means the receiving service renders at enqueue, not the agent loop.
- `/sp:dev-run` has no `--vars` flag; row vars render as the same trailing instruction line GTD emits today (strategy-runtime.ts:666–668), so the migrated body is byte-identical.
- `stage.run` is pipeline-internal: declared in the registry (so 1583 can use it) but refused on the inbound HTTP route.

### Requirements

- [x] R1. New `packages/app/src/services/spur-op.ts` exports `SPUR_OP_SCHEMA_ID = 'spur.op/v1'`, `SPUR_OP_MEDIA_TYPE = 'application/vnd.spur.op+json'`, Zod `SpurOpSchema` `{schema, to?, type, id, action, payload?: {flags?, vars?, workItem?}}`, and const `SPUR_OP_REGISTRY` rows `{type, action, command, flags, vars, mutation: 'none'|'corpus'|'code', done, internal?}` for task.run, task.refine, task.verify, task.review, feature.refine, stage.run (internal).
- [x] R2. `validateSpurOp(input)` refuses an unknown (type, action), an undeclared flag or var, a wrong flag type, or an `id` failing the row's id pattern (WBS `^\d{4}$` for task, feature id `^[A-Z]+\d+$` for feature) with codes `op.unregistered` / `op.invalid`. `renderSpurOp(op)` returns the row command with `{id}` and flags substituted, plus the vars instruction line when vars are present.
- [x] R3. `A2aSendMessage` gains `op?: SpurOp`. `A2aTaskService.send` validates before `admit` and before any inbox/coordination write; on success the stored body is `renderSpurOp(op)` (sender text ignored for execution) and the op JSON is stored in the new `inbox_messages.op` column (migration 0064, nullable), included in `assertSameRequest`.
- [x] R4. The inbound HTTP route accepts a data part with `mediaType: SPUR_OP_MEDIA_TYPE`; with it, a text part is optional. A malformed or refused op answers `400 INVALID_ARGUMENT` and writes nothing; an `internal` row (stage.run) is refused over HTTP. The remote client send (`a2a-member-transport.ts` ~:525) posts the op data part beside the rendered text part.
- [x] R5. The A2A task projection returns the stored op as a data part in the request message and `metadata.op = {type, id, action}` (additive field on `A2aTaskMetadata`, a2a-task-mapping.ts:82). Text-only messages keep today's behavior unchanged.

### Acceptance Criteria

- [x] AC1 — A SpurOp travels as a typed A2A data part beside a readable text part (req: R1, R4, R5)
- [x] AC2 — An unregistered action or an invalid payload is refused before enqueue (req: R2, R3, R4)
- [x] AC3 — A registered SpurOp renders to its row's slash command on the receiving member (req: R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T06:58:20.437Z

- Q: Where is the op rendered? A: In `A2aTaskService.send` at enqueue; drains stay untouched. Rejected: rendering in `claimTargetMessage` (two drains to change, and replays would re-render).
- Q: New table for ops? A: No; one nullable column on `inbox_messages` (migration 0064). The design's "inbox already stores parts" premise was wrong and is corrected in Background.
- Q: Does the sender's text part matter when an op is present? A: Display only; execution uses the rendered row command, so a sender cannot smuggle a different command beside a valid op.
- Deferred: registry rows beyond the six listed need operator consent (public-surface rule); no extension mechanism ships here.

### Design

**WHAT.** A typed envelope + closed registry; the receiving `A2aTaskService` validates and renders it into the ordinary inbox body, and keeps the op JSON beside it.

**WHY.** One coordination plane (ADR-160) with typed work (ADR-161). Rendering at enqueue means every existing drain, receipt and replay path keeps working on `body`; the op column only adds identity and projection.

**Frozen names.** `spur-op.ts`: `SPUR_OP_SCHEMA_ID`, `SPUR_OP_MEDIA_TYPE`, `SpurOpSchema`, `type SpurOp`, `SPUR_OP_REGISTRY`, `type SpurOpRow`, `findSpurOpRow(type, action)`, `validateSpurOp`, `renderSpurOp`. Refusal codes `op.unregistered`, `op.invalid`. Column `inbox_messages.op`. Metadata key `op`.

**Registry rows (command templates).**

| row | command | flags | vars | mutation | done (1582) |
| --- | --- | --- | --- | --- | --- |
| task.run | `/sp:dev-run {id} --auto` | `continue: boolean` → ` --continue` | `deferFeatureSync` | code | task status `done` |
| task.refine | `/sp:dev-refine {id} --auto` | `depth: 'standard'\|'ready'` → ` --depth <v>` | — | corpus | `task check --as todo` passes |
| task.verify | `/sp:dev-verify {id}` | — | — | corpus | verdict file PASS |
| task.review | `/sp:dev-review {id}` | — | — | corpus | `## Review` section non-placeholder |
| feature.refine | `/sp:dev-refine --all --feature {id} --auto` | `depth` | — | corpus | no feature task left `backlog` |
| stage.run | (internal; body unchanged) | — | — | code | stage result file |

Vars line (exact, matches strategy-runtime.ts:667): `\nFleet write lane: set workflow vars {deferFeatureSync: "true"}. Do not sync the shared feature in this lane; the serialized integration queue owns feature sync after landing.`

**Anti-patterns.** No new table; no rendering in the agent loop; no free `command` field in the envelope; no `project` field (the route is the address); never persist an op that failed validation.

**Files.** `packages/app/src/services/spur-op.ts` (new); `a2a-task-service.ts` (:84 type, :263 send, projection ~:993); `a2a-task-mapping.ts` (:82 metadata); `inbox-service.ts` (send signature, :118); `packages/domain/src/schema/inbox-messages.ts` + `drizzle/0064_spur_cli_inbox_messages_op.sql`; `apps/server/src/modules/a2a/index.ts` (~:248) + `projection.ts` (data-part reader beside `textParts`); `a2a-member-transport.ts` (~:525). Export from `packages/app/src/index.ts`.

**Handoffs.** 1581 adds accepts/targeting on the same `send` path; 1582 consumes `row.done`; 1583 switches GTD/stage to `op`. Satellite `docs/design/spur-op-dispatch.md` §4.1–4.2 and `a2a-member-transport.md` Send row update with this task.

### Plan

1. Write the failing E2E first (apps/server tests, real Hono app + in-memory DB): (a) POST `message:send` with an op data part for `task.run` → task created, stored body equals `/sp:dev-run 1234 --auto`, `GET tasks/<id>` shows the op data part and `metadata.op`; (b) unknown action → 400, zero inbox rows; (c) undeclared flag → 400, zero rows; (d) `stage.run` over HTTP → 400; (e) same messageId, different op → 409; (f) text-only send unchanged. Failure modes enumerated before code.
2. `spur-op.ts`: schema, registry table, `findSpurOpRow`, `validateSpurOp`, `renderSpurOp` (byte-exact vars line).
3. Migration 0064 adding nullable `op` to `inbox_messages`; domain schema + DAO pass-through; `assertSameRequest` compares `op`.
4. `A2aSendMessage.op`; `send()` validates first, renders body, stores op; refusal returns the existing not-recorded outcome with the code, before `admit`.
5. Inbound route: read data part via a `dataPart(parts, SPUR_OP_MEDIA_TYPE)` helper in `projection.ts`; refuse `internal` rows; text optional when op present.
6. Projection: emit op data part + `metadata.op`; remote client posts both parts.
7. Update `a2a-member-transport.md` Send row and spur-op-dispatch.md §4.1 status; run `bun run spur-check`.

### Solution

#### What changed

A `spur.op/v1` envelope with a closed `(type, action)` registry, rendered at enqueue into the
ordinary inbox body, and stored beside it so a replay can prove the same request.

| File | Change | Why |
| --- | --- | --- |
| `packages/app/src/services/spur-op.ts:18-260` (new) | `SPUR_OP_SCHEMA_ID`, `SPUR_OP_MEDIA_TYPE`, `SpurOpSchema`/`SpurOpPayloadSchema`, `SPUR_OP_REGISTRY`, `findSpurOpRow`, `validateSpurOp`, `renderSpurOp` | One typed vocabulary; refusal codes `op.unregistered` / `op.invalid`; rendering is the executed contract, so the sender's text cannot become the command |
| `packages/app/src/services/a2a-task-service.ts:97` | `A2aSendMessage.op?: SpurOp` | The one send path carries the op, so every caller (local, CLI, wire) shares it |
| `a2a-task-service.ts:280`, `:1055-1090` | validate before `admit` and before any write; `body = renderSpurOp(op)`; store `JSON.stringify(op)`; `storedOp`/`storedOpParts` helpers | A refusal leaves no inbox row and no run row; drains keep consuming `body` unchanged (Q&A: render at enqueue, not in the claim path) |
| `a2a-task-service.ts:1006`, `:1039` | request message carries the op as a data part; `metadata.op = {type, id, action}` | R5: a sender reads back the work it dispatched |
| `packages/app/src/services/a2a-task-mapping.ts:96` | `A2aTaskMetadata.op` | Additive protocol projection, beside `outcome`/`remoteBranch` |
| `packages/domain/src/migrations.ts:100`, `:1915` + `drizzle/0064_spur_cli_inbox_messages_op.sql` | nullable `inbox_messages.op` TEXT via `addColumnIfMissing` | One column, no new table; the DDL mirror stays byte-compatible (1555 R10 precedent) |
| `packages/domain/src/dao/inbox-dao.ts:173`, `:298` | `op` in `COLUMNS`/`InboxMessage`/`NewInboxMessage`/insert | The DAO stays the only module naming the table |
| `packages/app/src/services/inbox-service.ts:89`, `:124` | `InboxSendInput.op`; `assertSameRequest` compares it | A replayed message id with a different op is a conflict, not a silent dedupe |
| `apps/server/src/modules/a2a/projection.ts:88` | `dataPart(parts, mediaType)` reader | The binding reads a typed part by media type instead of reaching into the array |
| `apps/server/src/modules/a2a/index.ts:254-290` | accept the op data part (text optional beside it); refuse `internal` rows (`OP_INTERNAL`); map `ValidationError` → 400 | R4: the wire admits typed work and never lets a pipeline-internal row out |
| `packages/app/src/services/a2a-member-transport.ts:29`, `:548` | `send(..., {op})` posts the data part beside the rendered text | A remote peer executes the same registry row |
| `packages/app/src/index.ts:362-380` | export the spur-op surface | The server and CLI reach it through the package facade |
| `apps/server/tests/modules/a2a/spur-op-routes.test.ts` (new) | 10 E2E cases over the real Hono module + in-memory DB | AC1/AC2/R5: accepted + rendered + projected, refusals write nothing, text-only unchanged |
| `packages/app/tests/services/spur-op.test.ts` (new) | registry/validate/render cases | AC2/AC3: closed pairs, declared payload only, byte-identical rendering |
| `packages/domain/tests/dao/migrations.test.ts` | migration counts 64→65 etc. | The pinned counts follow the new migration |
| `docs/design/spur-op-dispatch.md` §4.1–4.2, `docs/design/a2a-member-transport.md` §Send | landed-status note, aligned mutation class, Send row | T3: the owning satellites describe the shipped surface |

#### Notes

- `stage.run` is declared but refused over HTTP (pipeline-internal), so task 1583 can use it in-process.
- The vars instruction line is generated from the payload and byte-matches the string GTD emits
  today (`strategy-runtime.ts:667`), which keeps 1583's migration a pure sender change.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/services/spur-op.ts:18` `SPUR_OP_SCHEMA_ID`, `:21` `SPUR_OP_MEDIA_TYPE`, `:153` `SpurOpSchema`, `:78` `SPUR_OP_REGISTRY` (task.run, task.refine, task.verify, task.review, feature.refine, stage.run internal) |
| R2 | MET | `spur-op.ts:187` `validateSpurOp` (op.unregistered / op.invalid; per-type id patterns; declared flags/vars only), `:235` `renderSpurOp` (command + flags + byte-exact vars line) — `packages/app/tests/services/spur-op.test.ts` |
| R3 | MET | `a2a-task-service.ts:97` `A2aSendMessage.op`, `:280` validate before admit and before any write, `:291` stored body = `renderSpurOp(op)`, `:298` op JSON alongside; `packages/domain/src/dao/inbox-dao.ts:173,298` column read/write; `packages/app/src/services/inbox-service.ts:89,124` input + same-request compare |
| R4 | MET | `apps/server/src/modules/a2a/projection.ts:88` `dataPart`, `apps/server/src/modules/a2a/index.ts:254` reads the data part, `:267-283` refuses an internal row, `:262` text optional beside an op; `packages/app/src/services/a2a-member-transport.ts:29,548` posts the data part beside the text |
| R5 | MET | `a2a-task-service.ts:1006` request message carries the op data part, `:1039` `metadata.op`; `packages/app/src/services/a2a-task-mapping.ts:96` additive metadata field; text-only rows unchanged (`a2a-task-service.ts:1002`) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `apps/server/tests/modules/a2a/spur-op-routes.test.ts` — "a task.run op is enqueued with the registry-rendered body and echoed as a data part" (POST then GET `/tasks/{id}` asserts the data part media type + `metadata.op`), plus "a text part is optional beside a valid op" |
| AC2 | MET | test | same file — "an unregistered pair is refused with 400 and enqueues nothing", "an undeclared flag is refused with 400 and enqueues nothing", "a pipeline-internal row is refused over HTTP even when registered", "a reused message id with a different op is a conflict, not a silent dedupe" |
| AC3 | MET | test | same file — "declared flags and vars render byte-identically to the GTD lane body"; `packages/app/tests/services/spur-op.test.ts` — bare/flag/vars/feature renderings |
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

- 2026-12-14T06:59:00.781Z backlog → todo (system)
- 2026-12-14T07:16:25.854Z todo → wip (system)
- 2026-12-14T07:31:31.465Z wip → testing (system)
- 2026-12-14T07:31:34.291Z testing → done (system)

