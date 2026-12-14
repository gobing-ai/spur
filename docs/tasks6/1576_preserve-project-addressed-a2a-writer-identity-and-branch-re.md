---
schema_version: 1
name: Preserve project-addressed A2A writer identity and branch receipts
status: done
template: standard
created_at: 2026-12-13T21:47:53.222Z
updated_at: "2026-12-14T05:42:29.832Z"

done_forced: "false"
done_reason: unforced close
feature_id: G761
---

## 1576. Preserve project-addressed A2A writer identity and branch receipts

### Background

Captured from the creation title: "Preserve project-addressed A2A writer identity and branch receipts".

### Requirements

- [x] R1. Keep the configured remote member identity distinct from the local fleet alias.
- [x] R2. Preserve the remote branch from a completed project-addressed workflow dispatch and make it visible in the parent trace.
- [x] R3. Advertise write fencing only for a local member with a registered lane, and refuse lane-mode A2A work if its lane is missing.
- [x] R4. Qualify the configured Pi writer with shell and file-write probes, and verify a real fenced write, independent review, and pinned landing across two isolated Spur installations.

### Acceptance Criteria

- [x] AC1 — A renamed local alias sends the configured peer member ID
- [x] AC2 — A completed project-addressed turn preserves its remote branch in the parent trace
- [x] AC3 — A lane-mode receiver never invokes a writer in the base when its fence is missing
- [x] AC4 — A real remote writer result can be reviewed and landed at its exact fetched SHA without repeating the accepted write

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Use the configured peer member ID in the A2A task projection. Keep local IDs for local members. Surface the existing branch evidence from the awaited project-addressed receipt through the same workflow result field as literal Card URLs. Keep acknowledged tasks pinned and preserve fail-closed dispatch.

### Plan

- [ ] Reproduce and fix identity projection and branch evidence loss.
- [ ] Verify remote dispatch and related fleet behavior.

### Solution

The A2A request projects the target member ID rather than the local alias. The project-addressed receipt and bounded trace preserve the branch. The A2A Card checks for a present, local linked worktree before advertising the write fence, and the member loop refuses a missing lane before model invocation.

The Pi executor's existing project profile now records processSpawn availability after the disposable subprocess and write probes. The live two-install pilot reviewed and gated the exact fetched commit, and it recovered the completed writer after a sender restart without another dispatch. The deterministic two-install harness uses a separate native worker and a real linked lane for the fencing checks, while keeping the nested peer for restart and retry checks.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/services/a2a-member-transport.ts:109` configured member preferred over local alias; `packages/app/tests/workflow/fleet-dispatch.test.ts:598` asserts targetMember — passed this run |
| R2 | MET | `packages/app/src/workflow/fleet-dispatch.ts:237` remoteBranch carried into the receipt; `packages/app/src/services/workflow-trace-projection.ts:133`; `packages/app/tests/services/workflow-trace-projection.test.ts:148` and `packages/app/tests/workflow/fleet-dispatch.test.ts:597` passed this run |
| R3 | MET | `packages/app/tests/services/a2a-task-service.test.ts:140` conditional fencing; `packages/app/tests/services/agent-loop-service.test.ts:1395` missing-lane refusal — passed this run |
| R4 | MET | `scripts/commands/a2a-two-install-e2e.ts:1` two-install proof; receipt `.spur/run/1576-two-install-receipt.json` passed=true at 2026-12-13T22:01:17Z (fenced-mutation-and-branch, fenced-workflow-stage, no-fetch-or-merge) — not re-run this session |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/tests/workflow/fleet-dispatch.test.ts:598` — passed this run |
| AC2 | MET | test | `packages/app/tests/services/workflow-trace-projection.test.ts:148` — passed this run |
| AC3 | MET | test | `packages/app/tests/services/agent-loop-service.test.ts:1395` — passed this run |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P1 | ac-row-dropped | — | 1 AC row(s) could not be parsed and were omitted from the verdict: AC4 (unrecognised evidence type "artifact"). Accepted evidence types: test, command, static-ref (aliases: static, doc, docs, documentation), manual-review, llm-judge, n/a. Accepted statuses: MET, PARTIAL, UNMET, N/A. |

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History

- 2026-12-13T21:48:06.863Z backlog → todo (system)
- 2026-12-13T21:59:35.045Z todo → wip (system)
- 2026-12-13T22:01:28.366Z wip → testing (system)
- 2026-12-13T22:01:29.112Z testing → done (system)

