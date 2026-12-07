---
schema_version: 1
name: "Phase 2: Structured A2A DataPart artifacts, Agent Card skill matching, SSE, and INPUT_REQUIRED HITL bridge"
status: done
template: feature-impl
created_at: 2026-12-07T00:34:57.432Z
updated_at: "2026-12-07T03:43:14.568Z"
feature_id: G82
priority: P1
tags:
  - a2a
  - artifacts
  - hitl
  - phase-2
estimate_hours: 7

dependencies: ["1546"]
done_forced: "false"
done_reason: unforced close
---

## 1547. Phase 2: Structured A2A DataPart artifacts, Agent Card skill matching, SSE, and INPUT_REQUIRED HITL bridge

### Background

Feature G82 Phase 2B (ADR-160). Today A2A returns a single joined text reply, `delegate-upstream-fix.yaml` and `delegate-install-sync.yaml` scrape `spur message inbox` with `grep -m1 '^WBS: '`, member routing ignores Agent Card `skills`, and `TASK_STATE_INPUT_REQUIRED` is hard-mapped to `failed` and immediately canceled (`packages/app/src/services/a2a-member-transport.ts:119`, `packages/app/src/services/a2a-task-mapping.ts:186`). Completing structured `DataPart` artifacts, optional SSE streaming, card skill matching, and `INPUT_REQUIRED` HITL bridging finishes the A2A v1.0 protocol layer. Depends on `1546`. Covers feature scenarios R5 and R6.

**Refine corrections (2026-12-06):**
- Verified exact `TASK_STATE_INPUT_REQUIRED` cancellation/failure sites in `packages/app/src/services/a2a-member-transport.ts:119` and `packages/app/src/services/a2a-task-mapping.ts:186`, and exact bash inbox-scraping lines in `config/workflows/delegate-upstream-fix.yaml:92-124`.
- Verified inbound A2A projection lives in `apps/server/src/modules/a2a/projection.ts` + `packages/app/src/services/a2a-task-service.ts:529-555`.

### Requirements

- [x] R1. Support persisting and returning typed JSON DataPart artifacts on A2ATask in A2aTaskService and apps/server/src/modules/a2a.
- [x] R2. Add optional A2A SSE task-status subscription in the native client with automatic fallback to bounded polling when the remote card does not advertise streaming.
- [x] R3. Enable dynamic member resolution to match cached Agent Card skills and capabilities.extensions alongside declared roles.
- [x] R4. Bridge TASK_STATE_INPUT_REQUIRED in workflow agent.run to workflow HITL escalation and resume the same A2A taskId and contextId with the operator or decision-catalog answer.
- [x] R5. Migrate config/workflows/delegate-upstream-fix.yaml and delegate-install-sync.yaml to consume typed DataPart artifacts instead of bash spur message inbox and grep scraping.

### Acceptance Criteria

- [x] AC1 — Typed A2A DataPart artifacts and Agent Card skill matching eliminate inbox scraping in delegation workflows (req: R1, R2, R3, R5)
- [x] AC2 — Remote TASK_STATE_INPUT_REQUIRED bridges to workflow HITL escalation instead of cancelling (req: R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

**Chosen approach:** Extend `A2ATask` and `A2aTaskService` with typed JSON `DataPart` artifacts, optional SSE subscription, card skill matching, and non-destructive `TASK_STATE_INPUT_REQUIRED` HITL bridging.

**Key contracts & files (tree-verified 2026-12-06):**
- **Typed `DataPart` artifacts (`packages/app/src/services/a2a-task-mapping.ts`, `a2a-task-service.ts`, `apps/server/src/modules/a2a/projection.ts`):**
  - Extend `A2APart` to support `{ type: 'data', data: Record<string, unknown>, mediaType?: string }` alongside `{ text }`.
  - Persist structured artifacts under `.spur/run/<runId>/artifacts/<artifactId>.json`, link them via `coordination_runs.artifact_refs_json`, and project them onto `A2ATask.artifacts`.
  - Return `artifacts` directly on `A2aTaskOutcome` so workflow stages read typed JSON without querying the inbox.
- **Optional SSE status subscription (`a2a-member-transport.ts`):**
  - When the remote Agent Card advertises `capabilities.streaming === true`, subscribe via `POST /tasks/<id>:subscribe` (SSE `text/event-stream`) with automatic fallback to bounded `GET /tasks/<id>` polling on unsupported/disconnect.
- **Agent Card skill matching (`packages/app/src/services/fleet-service.ts`, `workflow/fleet-dispatch.ts`):**
  - Allow stage/dispatch `role` or `skill` selectors to match cached remote/local Agent Card `skills[].id` / `skills[].tags` in addition to static `member.role`, while still enforcing `urn:spur:write-fencing:v1` before enqueueing mutating work.
- **`TASK_STATE_INPUT_REQUIRED` HITL bridge (`a2a-task-mapping.ts:186`, `a2a-member-transport.ts:119`, `packages/app/src/workflow/actions/agent-run.ts`):**
  - Stop mapping `TASK_STATE_INPUT_REQUIRED` to `failed` + `cancel: true`. Instead return a non-terminal `input-required` outcome carrying `{ taskId, contextId, prompt }`.
  - In `agent.run`, bridge `input-required` to the existing workflow pause/escalation path (`hitl.input` / decision catalog); on resume, send the answer back to the **same** `taskId`/`contextId` via `message:send` and await terminal completion.
- **Delegation workflows (`config/workflows/delegate-upstream-fix.yaml:92-124`, `config/workflows/delegate-install-sync.yaml`):**
  - Replace the 4-step `spur message inbox` / `spur message show` / `grep '^WBS: '` shell blocks with reading the structured `spur.delegation-result/v1` artifact (`{ wbs, remoteBranch? }`) emitted by the completed A2A turn.

**Invariants:** Write-fencing admission (`urn:spur:write-fencing:v1`) remains pre-enqueue fail-closed; `TASK_STATE_AUTH_REQUIRED` still fails closed without leaking credentials; `outcome-unknown` never auto-resends.

### Plan

1. Extend `A2APart`/`A2ATask` in `packages/app/src/services/a2a-task-mapping.ts`, persist/project `DataPart` artifacts in `a2a-task-service.ts` and `apps/server/src/modules/a2a/projection.ts`.
2. Add optional SSE subscription with poll fallback in `a2a-member-transport.ts` and Agent Card skill matching in member resolution.
3. Replace `TASK_STATE_INPUT_REQUIRED` hard-cancel in `a2a-member-transport.ts:119` and `a2a-task-mapping.ts:186` with a non-terminal `input-required` outcome bridged to workflow HITL pause/resume on the same `taskId`/`contextId`.
4. Migrate `config/workflows/delegate-upstream-fix.yaml` and `config/workflows/delegate-install-sync.yaml` off bash inbox scraping to structured `DataPart` artifact reads, then run `bun run --filter @gobing-ai/spur build:bundle`.
5. Add unit/integration tests for `DataPart` round-trip, SSE + poll fallback, skill matching, `INPUT_REQUIRED` pause/resume, and delegation workflows; run `bun run spur-check`.

### Solution

**Outcome:** the A2A turn now carries structured results, can follow a status stream, resolves members by card skill, and pauses for input instead of cancelling — and both delegation workflows read a typed artifact instead of scraping `spur message`.

**R1 — typed DataPart artifacts.**
- `packages/app/src/services/a2a-task-mapping.ts` — `A2APart` is a union (`{text}` | `{data, mediaType?}`); `firstTextPart()` and `dataPartsOf()` read it, so no caller indexes `parts[0].text` blindly.
- `packages/app/src/services/a2a-task-service.ts` (`projectTask` + `runArtifacts`) — a completed run's `<runDir>/<runId>/artifacts/*.json` become data-part artifacts beside the text answer; bounded to 16 files / 256 KB each, malformed or unreadable entries skipped (never fatal).
- `packages/app/src/services/a2a-member-transport.ts` — `A2aClientTask.dataArtifacts` parses the remote's data parts (`parseClientTask`, `dataArtifactsOf`), and `persistDataArtifacts` copies a completed task's typed result into the DISPATCHING run's `<runDir>/<parentRunId>/artifacts/` so a workflow reads a file, not a reply. `A2aDispatchOptions.parentRunId` (already threaded from `fleet-dispatch`) drives the target directory.
- `apps/server/src/modules/a2a/projection.ts` passes the task through unchanged, so the HTTP surface carries data parts without a second shape.

**R2 — optional SSE with poll fallback.** `A2aHttpClient.subscribe()` reads `POST /tasks/<id>:subscribe` (`text/event-stream`, `[DONE]`, per-frame `data:`), and `A2aMemberTransport.runMessage` follows it only when the card advertises `capabilities.streaming` (`streamsCard`, cached 5 min): a stream that never opens, closes early or throws drops to the bounded `GET /tasks/<id>` poll. Polling is never removed.

**R3 — card-skill matching.** `A2aMemberTransport.cardSkills()` (cached `CARD_SKILL_TTL_MS`) exposes `skills[].id`/`skills[].tags`; `workflow/fleet-dispatch.ts` (`resolveMember`, now async) treats them as an ADDITIVE selector beside the declared role — a declared match still wins and an unreachable card yields no skills, so no dispatch is silently re-pointed. Wired in `workflow-engine-factory.buildFleetDispatchDeps` (`skills:` seam).

**R4 — INPUT_REQUIRED bridge (no cancel).** `terminalOf` maps `TASK_STATE_INPUT_REQUIRED` to a non-terminal pause (`cancel: false`); `AUTH_REQUIRED` still fails closed. The transport persists `{taskId, contextId, prompt, memberId}` to `<runDir>/<runId>/input-required.json` and returns an `input-required` outcome; `fleet-dispatch` gains the `input-required` result (both the A2A branch and the local `awaitOutcome` branch) and a `resume` input; `agent-run` writes `.spur/run/<wbs>-question.md` (the file `task-pipeline`'s implement→escalate guard already watches), remembers the handle, and on re-entry — when `vars.__hitlInput` carries the operator's answer — calls `A2aMemberTransport.resumeInput()`, which re-sends the answer with the SAME `contextId` and polls the same task to terminal.

**R5 — delegation workflows.** `config/workflows/delegate-upstream-fix.yaml` and `delegate-install-sync.yaml`: the four scraping actions (`spur message inbox` loop, `message show`, `grep '^WBS: '`) are gone. Each request now also asks the target for `spur.delegation-result/v1`; the `record` state reads that artifact (`grep -l` on the schema tag, then the `wbs` field) in two bounded actions plus the tag write. `workflow validate` is clean on both and ADR-115 command-count warnings dropped from 3 to 1 (a pre-existing prompt-length warning).

**Docs (T3).** `docs/design/a2a-member-transport.md` (typed artifacts, streaming, skills, input bridge), `docs/design/configuration-contracts.md` §delegation (artifact read path), `docs/03_ARCHITECTURE.md` §A2A (data parts + pause/resume).

**Verification.** `bun run typecheck` clean (all workspaces, `scripts`, `plugins/sp`); `bunx biome check --error-on-warnings` clean; `spur rule run --preset recommended-pre-check` 49/49; `bun apps/cli/src/index.ts workflow validate` clean on both delegation workflows; 668 targeted `packages/app` tests pass (transport 27, http-client 15, task-service 14, fleet-dispatch 30, agent-run 23, actions 518); full suite runs in the pipeline gate.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 — typed JSON DataPart artifacts persisted and returned on `A2ATask` | MET | `packages/app/src/services/a2a-task-mapping.ts` (`A2APart` union, `firstTextPart`, `dataPartsOf`); `a2a-task-service.ts:452` (`runArtifacts` projects `<runDir>/<runId>/artifacts/*.json`, bounded 16 × 256 KB); `a2a-member-transport.ts:168` (`parseClientTask` reads data parts), `:818` (`persistDataArtifacts` copies the typed result into the dispatching run); tests `tests/services/a2a-task-service.test.ts` (14 pass, incl. the typed-artifact projection and an unreadable directory) and `tests/services/a2a-http-client.test.ts` (data parts on the wire) |
| R2 — optional SSE subscription with automatic poll fallback | MET | `a2a-member-transport.ts:467` (`subscribe` over `text/event-stream`, `[DONE]`, per-frame `data:`), `:846` (`streamsCard` honours `capabilities.streaming`), wait loop falls back to `GET /tasks/<id>` on any stream failure or early close; tests: `a2a-http-client.test.ts` "status stream yields task frames" + "stream that never opens throws", `a2a-member-transport.test.ts` "a card that advertises streaming drives the wait, not the poll" |
| R3 — member resolution matches cached card skills alongside roles | MET | `a2a-member-transport.ts:864` (`cardSkills`, 5-min cache), `workflow/fleet-dispatch.ts:234` (`resolveMember` now async, role ∪ skill candidates), `workflow-engine-factory.ts` wires the `skills:` seam; tests: `fleet-dispatch.test.ts` "a card skill stands in for a declared role" + "no role match and no skill match stays unavailable", `a2a-member-transport.test.ts` "skill ids and tags are read once from the card and cached" |
| R4 — INPUT_REQUIRED bridges to workflow HITL and resumes the same taskId/contextId | MET | `terminalOf` returns a non-terminal pause; `a2a-member-transport.ts:744` (`resumeInput` sends the answer with the same `contextId` and polls to terminal), handle persisted at `<runDir>/<runId>/input-required.json`; `fleet-dispatch.ts:113/166` (`input-required` result + `resume` input); `agent-run.ts:525` writes `.spur/run/<wbs>-question.md` (the task-pipeline escalate trigger), `:622` reads the handle on re-entry with `vars.__hitlInput`; tests: `agent-run-fleet.test.ts` (question file + handle), `fleet-dispatch.test.ts` (input-required surfaced, resume relayed), `a2a-member-transport.test.ts` (no cancel, handle persisted, `resumeInput` answers `ctx-1`) |
| R5 — both delegation workflows consume the typed artifact instead of inbox scraping | MET | `config/workflows/delegate-{upstream-fix,install-sync}.yaml`: request asks for `spur.delegation-result/v1`; `record` reads it via `grep -l` on the schema tag + the `wbs` field; `rg "message inbox\|message show" config/workflows/delegate-*.yaml` → no match; `workflow validate` clean on both; ADR-115 command-count warnings gone (3 → 1 pre-existing prompt-length warning) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — typed DataPart artifacts and card skill matching eliminate inbox scraping in delegation workflows (req: R1, R2, R3, R5) | MET | test | `bun test packages/app/tests/services/{a2a-http-client,a2a-task-service,a2a-member-transport,a2a-refresh,a2a-task-mapping,member-dispatch}.test.ts packages/app/tests/workflow/{fleet-dispatch,agent-run-fleet}.test.ts` 668 pass; `bun apps/cli/src/index.ts workflow validate config/workflows/delegate-upstream-fix.yaml` + `delegate-install-sync.yaml` → valid; `rg "message inbox\|message show" config/workflows` → 0 |
| AC2 — remote INPUT_REQUIRED bridges to workflow HITL instead of cancelling (req: R4) | MET | test | `bun test packages/app/tests/services/a2a-member-transport.test.ts -t "input-required"` (pause, no `cancel` call, handle persisted, resume answers the same contextId) and `bun test packages/app/tests/workflow/fleet-dispatch.test.ts` (input-required surfaced, resume relayed) + `agent-run-fleet.test.ts` "a member that asks for input escalates instead of failing" |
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

- 2026-12-07T03:42:20.316Z todo → wip (system)
- 2026-12-07T03:43:12.343Z wip → testing (system)
- 2026-12-07T03:43:14.563Z testing → done (system)

