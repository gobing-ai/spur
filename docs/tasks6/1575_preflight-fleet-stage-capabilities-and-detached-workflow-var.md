---
schema_version: 1
name: Preflight fleet stage capabilities and detached workflow variables before dispatch
status: done
template: standard
created_at: 2026-12-13T20:36:35.303Z
updated_at: "2026-12-14T05:42:28.893Z"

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
| R1 | MET | `apps/cli/src/commands/workflow/run.ts:462-463` parseVars before the async branch; `apps/cli/tests/commands/workflow/run.test.ts:1211` passed this run (56/56) |
| R2 | MET | `packages/app/src/workflow/fleet-dispatch.ts:448-460` new local deliveries screened, resume/persisted member exempt; `packages/app/tests/workflow/fleet-dispatch.test.ts:121` passed this run |
| R3 | MET | `packages/app/src/workflow/actions/agent-run.ts:556-561` member execute routing re-keyed under the parent stage; `scripts/commands/integrations-e2e.ts:514` mcp-fleet-handoff ok this run (run 120a9113-3576-48d1-afec-bb55cb83c691 status=done) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `apps/cli/tests/commands/workflow/run.test.ts:1211` — passed this run |
| AC2 | MET | test | `packages/app/tests/workflow/fleet-dispatch.test.ts:121` — passed this run |
| AC3 | MET | test | `apps/web/tests/modules/integrations-browser.heavy.test.ts:63` driving `scripts/commands/integrations-e2e.ts:514` — mcp-fleet-handoff ok this run |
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

