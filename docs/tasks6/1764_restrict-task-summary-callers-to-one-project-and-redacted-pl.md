---
schema_version: 1
name: Restrict task summary callers to one project and redacted planning events
status: done
template: standard
created_at: 2026-12-31T06:15:07.349Z
updated_at: "2026-12-31T06:41:49.994Z"

done_forced: "false"
done_reason: unforced close
---

## 1764. Restrict task summary callers to one project and redacted planning events

### Background

ADR-168 downstream readers need task summaries without possession of a general API credential. Project binding alone still permits unrelated operations.

### Requirements

- [x] R1. Issue a dedicated single-project tasks:read caller without any other authority.
- [x] R2. Limit direct and gateway reads to task identity, name and status and payload-free task notifications. Refuse session exchange, other projects, unrelated reads and mutations.
- [x] R3. End streams on revocation or expiry and preserve existing callers.

### Acceptance Criteria

- [x] AC1. Given a caller issuance request, when tasks:read lacks a single registered project or has other authority, then issuance fails (R1).
- [x] AC2. Given a project-bound reader, when using either API ingress, then only wbs, name, status and task event names are returned and unrelated operations fail (R2).
- [x] AC3. Given an open stream, when the caller is revoked or expires, then access ends while existing API callers retain full responses (R3).

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use an exclusive tasks:read registry scope with one normalized project. Match exact GET operations at both ingress points. Project the task list and event names before output, with fresh authorization on stream activity. A connector-only filter would leave the underlying credential overprivileged.

### Plan

1. Prove credential constraints and direct and gateway isolation with a failing integration test.
2. Enforce scoped reads and redaction and document the boundary.
3. Run focused regressions and the repository gate.

### Solution

| Location | Change |
| --- | --- |
| packages/app/src/services/caller-registry.ts:176 | Validate exclusive single-project tasks:read scope at issuance and registry load. |
| packages/app/src/services/api-auth.ts:156 | Allow only two project GET operations and enforce canonical project matching. |
| packages/app/src/services/project-gateway.ts:2243 | Authorize the unprefixed path before forwarding. |
| apps/server/src/middleware/api-auth.ts:111 | Reuse the same request facts for admission and stream revalidation. |
| apps/server/src/modules/task/index.ts:13 | Return only wbs, name and status. |
| apps/server/src/modules/events/index.ts:287 | Filter subscriptions and revalidate before sending task event names. |
| apps/server/tests/unified-auth.test.ts:710 | Exercise direct and gateway authorization, session denial and revocation. |
| apps/server/src/middleware/error-handler.ts:292 | Return only a safe error code and status message to task readers, even on development servers. |
| packages/contracts/src/task.ts:174 and packages/contracts/src/index.ts:97 | Export the restricted response DTO and HTTP list variants. |
| apps/server/src/openapi.ts:14 | Publish both GET response shapes while preserving the typed Board procedure. |
| apps/server/tests/openapi.test.ts:5 | Verify both field sets and reject unexpected fields in the reader schema. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/caller-registry.ts:176 enforces the scope binding. apps/server/tests/unified-auth.test.ts:743 rejects unbound, multi-project and mixed callers. |
| R2 | MET | apps/server/tests/unified-auth.test.ts:710 exercises direct and prefixed access, protected fields and denial of session upgrades. apps/server/tests/openapi.test.ts:5 checks both response shapes. |
| R3 | MET | apps/server/tests/unified-auth.test.ts:803 verifies full operator output and revocation during a stream. Additional isolated server checks closed idle streams on expiry and rotation. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | apps/server/tests/unified-auth.test.ts:743 passed issuance and scope rejection cases. |
| AC2 | MET | test | apps/server/tests/unified-auth.test.ts:769 passed direct and gateway restrictions and redaction. Isolated source and bundled CLI runs returned 200 for summaries and 403 for details. |
| AC3 | MET | test | apps/server/tests/unified-auth.test.ts:808 passed task-only SSE, removal of listeners and rejection after revocation. Idle expiry and rotation also passed with a 25 ms test keepalive. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

Final `bun run spur-check` passed in an isolated checkout of ec2e1299e3 with the same task diff and stock project configuration. 16,322 tests passed with coverage certification and both post-checks. See `.spur/run/1764-spur-check.log`. The main tree run passed tests but certification refused a concurrent `.spur/config.yaml` change. Six Board browser tests, the Worker test, the CLI bundle and a disposable project smoke test also passed.

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P2 | apps/server/src/openapi.ts:14 | The full task schema required filePath for restricted readers. | Fixed by publishing both HTTP shapes, covered in apps/server/tests/openapi.test.ts:5. |
| P2 | apps/server/src/middleware/error-handler.ts:292 | Development errors could reveal filesystem paths. | Fixed with status-only diagnostics, verified by apps/server/tests/unified-auth.test.ts:804. |
| P3 | docs/design/unified-auth-and-pairing.md:89 | Older processes can reject the shared registry after a new scope is issued. | Upgrade all consumers before issuance. |

### References

ADR-164 amendment and ADR-168 in docs/00_ADR.md. Contract in docs/design/unified-auth-and-pairing.md under Project task reader. Baseline in docs/reports/downstream-board-compatibility.md.

### History

- 2026-12-31T06:15:27.404Z backlog → todo (system)
- 2026-12-31T06:15:33.097Z todo → wip (system)
- 2026-12-31T06:41:42.819Z wip → testing (system)
- 2026-12-31T06:41:44.519Z testing → done (system)

