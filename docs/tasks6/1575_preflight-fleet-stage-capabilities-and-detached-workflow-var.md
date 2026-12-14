---
schema_version: 1
name: Preflight fleet stage capabilities and detached workflow variables before dispatch
status: done
template: standard
created_at: 2026-12-13T20:36:35.303Z
updated_at: "2026-12-14T05:28:43.077Z"

done_forced: "false"
done_reason: unforced close
feature_id: G761
---

## 1575. Preflight fleet stage capabilities and detached workflow variables before dispatch

### Background

Captured from the creation title: "Preflight fleet stage capabilities and detached workflow variables before dispatch".

### Requirements

- [x] R1. Reject invalid workflow variable types before launching a detached worker.
- [x] R2. Skip unattested local members when selecting a new workflow stage and report unmet capability axes when no local candidate qualifies. Preserve resumed delivery identity and receiver-side validation.
- [x] R3. Preserve coder executor evidence under the parent stage for distinct fresh review, and prove the handoff from MCP through the fleet inbox in the Integrations fixture.

### Acceptance Criteria

- [x] AC1 — Invalid detached workflow variables report the type error before spawning
- [x] AC2 — Unattested local candidates receive no request and an attested candidate can complete
- [x] AC3 — The Integrations fixture completes an MCP-initiated fleet handoff to an independent reviewer

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Validate CLI variable overrides before the sync and detached execution paths diverge. Carry the existing executor capability attestation through local fleet resolution and reuse the existing runtime comparison before sending a new candidate delivery. Keep receiver validation and persisted delivery pins. Extend the Integrations fixture to drive an addressed coder and a fresh reviewer using separate executor profiles, the real server, and the inbox.

### Plan

- [ ] Reproduce both dispatch failures and verify the fixes in the CLI and fleet suites.

### Solution

Validate workflow variables before asynchronous launch. Screen fresh local fleet candidates against stage requirements before enqueue while retaining the receiver check and accepted identities. Translate successful member routing evidence back to the parent stage so a P1 reviewer can enforce executor independence. The Integrations fixture runs a supervised coder and reviewer with separate executor profiles, verifies the shared artifact, and retains the existing A2A cancellation and member-survival checks.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | apps/cli/tests/commands/workflow/run.test.ts passed all 56 tests including invalid overrides before worker launch |
| R2 | MET | packages/app/tests/workflow/fleet-dispatch.test.ts passed, including local pre-enqueue refusal, attested fallback and refusal of implicit subprocess fallback for a project-addressed peer |
| R3 | MET | The Integrations browser E2E exited 0 and recorded mcp-fleet-handoff PASS with a P1 review under run 2434b447-8373-4b63-98ff-fd8398f78dd7 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | apps/cli/tests/commands/workflow/run.test.ts proves the invalid launch creates no worker |
| AC2 | MET | test | packages/app/tests/workflow/fleet-dispatch.test.ts proves the unknown-capability member receives no request |
| AC3 | MET | test | .spur/run/integrations-proof/integrations-e2e-receipt.json records a completed handoff with separate stub executor profiles |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Findings

| Priority | Dimension | Location | Finding |
| --- | --- | --- | --- |
| P4 | Correctness | packages/app/src/workflow/actions/agent-run.ts:551 | The caller can consume executor routing from the member's internal execute state while keeping project-addressed peers on the remote path. Focused fleet checks and the browser harness pass. |

The initial verdict contained a formatting diagnostic caused by adjacent evidence tables. The regenerated verdict parses all requirements and acceptance criteria with passing evidence checks. Remaining live roster and scheduling readiness is tracked in docs/reports/2026-12-13-fleet-orchestration-readiness.md.

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History

- 2026-12-13T20:41:06.935Z backlog → todo (system)
- 2026-12-13T20:44:38.828Z todo → wip (system)
- 2026-12-13T20:45:18.479Z wip → testing (system)
- 2026-12-13T20:47:13.973Z testing → done (system)

