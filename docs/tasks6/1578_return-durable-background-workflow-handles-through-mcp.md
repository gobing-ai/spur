---
schema_version: 1
name: Return durable background workflow handles through MCP
status: done
template: standard
created_at: 2026-12-13T21:54:27.356Z
updated_at: "2026-12-14T05:42:31.901Z"

done_forced: "false"
done_reason: unforced close
feature_id: B91
---

## 1578. Return durable background workflow handles through MCP

### Background

Captured from the creation title: "Return durable background workflow handles through MCP".

### Requirements

- [x] R1. Offer opt-in detached workflow execution through MCP and return the registered run ID.
- [x] R2. Keep existing synchronous calls and reject an unsupported background request before execution.

### Acceptance Criteria

- [x] AC1 — A background request returns its registered run ID before the workflow finishes
- [x] AC2 — Unsupported background requests never fall back to synchronous execution

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Add an opt-in background argument to the existing workflow MCP tool. Local serve uses its configured CLI invocation, project cwd and database to obtain the existing detached launch acknowledgement. Return only the registered run identity, preserve ordinary inline calls and refuse unsupported combinations before launch.

### Plan

- [ ] Reuse the CLI detached launcher and verify status and interrupted-run recovery through a disposable server.

### Solution

sp_workflow_run with background true uses the source-local detached CLI launcher and returns the registered run ID. The same ID works through MCP status after the request returns. The unchanged synchronous call path handles ordinary requests. Unsupported hosts, malformed background values and background dry runs return errors before a workflow starts.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `apps/server/src/modules/mcp/tools-workflow.ts:132-136` opt-in background branch; `apps/server/tests/modules/mcp-module.test.ts:691` returns started + runId with no inline run — passed this run |
| R2 | MET | `apps/server/src/modules/mcp/tools-workflow.ts:129-135` type, dryRun and launcher refusals before launch; `apps/server/tests/modules/mcp-module.test.ts:671` sync path unchanged — passed this run (101/101) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `apps/server/tests/modules/mcp-module.test.ts:691` — passed this run; live receipt `.spur/run/mcp-background-recovery-pilot.json` status=started |
| AC2 | MET | test | `apps/server/tests/modules/mcp-module.test.ts:716` table asserts zero inline calls for each refusal — passed this run |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History

- 2026-12-13T21:59:41.386Z backlog → todo (system)
- 2026-12-13T21:59:42.099Z todo → wip (system)
- 2026-12-13T22:01:35.442Z wip → testing (system)
- 2026-12-13T22:01:36.071Z testing → done (system)

