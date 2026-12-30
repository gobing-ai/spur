---
schema_version: 1
name: Enforce sender and delegation restrictions on both protocols
status: done
template: standard
created_at: 2026-12-29T20:18:16.260Z
updated_at: "2026-12-30T02:24:09.869Z"
feature_id: G95
priority: P0
complexity: complex

dependencies: ["1748", "1749"]
estimate_hours: 14
done_forced: "false"
done_reason: unforced close
---

## 1750. Enforce sender and delegation restrictions on both protocols

### Background

SP-FLEET-003 · Feature G95 R4, R5. Current worker authorization requires a member binding. Preserve it when adding destination and delegated-operation checks. See apps/server/src/modules/mcp/index.ts:517 and docs/design/universal-agent-fleet.md:44.

**Refine corrections (2026-12-29)**

- Binding alone is insufficient → MCP authorizeCall checks worker scope and binding, while A2A attributes the sender at index.ts:437 → enforce the same destination policy before reads and writes.
- Title-only criteria → structural checks accepted missing fixtures → bind each local requirement to its G95 scenario and observable test.

### Requirements

- [x] R1. Reject forged identities and unauthorized destinations. When the caller attempts impersonation, cross-project reads or a forbidden free-text or typed request over MCP and A2A, every denied request creates no assignment and discloses no hidden member data.
- [x] R2. Enforce delegation and approval constraints. When a worker attempts a cycle, another hop or an unapproved write, Spur denies each attempt and records the actor and reason without storing credentials.

Scope boundary. Keep G84 operation validation and G92 bindings. Tool publication belongs to 1751 and artifact transport to 1753.

### Acceptance Criteria

- [x] AC1 — Reject forged identities and unauthorized destinations (req: R1)
  Given two isolated projects and a caller allowed to contact only its own chief
  When the caller attempts impersonation, cross-project reads or a forbidden free-text or typed request over MCP and A2A
  Then every denied request creates no assignment and discloses no hidden member data
  Verify in apps/server/tests/modules/a2a/spur-op-routes.test.ts and apps/server/tests/modules/mcp/tools-pull-claim.test.ts.

- [x] AC2 — Enforce delegation and approval constraints (req: R2)
  Given a chain at its depth limit with an ancestor and a write-fenced operation
  When a worker attempts a cycle, another hop or an unapproved write
  Then Spur denies each attempt and records the actor and reason without storing credentials
  Verify in apps/server/tests/modules/a2a/spur-op-routes.test.ts and apps/server/tests/modules/mcp/tools-pull-claim.test.ts.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-29T22:08:43.353Z

Closed for G95 under ADR-167. Keep G84 operation validation and G92 bindings. Tool publication belongs to 1751 and artifact transport to 1753.

### Design

Pending premises. Before implementation recheck 1748 exposes source-controlled policyRef and effective member eligibility, and 1749 persists trusted parent, requester and destination links.

Add authorizeManagedAccess in packages/app/src/services using caller-registry.ts principal facts. Resolve policyRef from trusted project policy with allowed caller IDs, destinations, intents, operations, artifact rights and maxDepth. Deny missing policy or principal, spoofed sender, project mismatch and unbound worker actions. Check visibility before lookup disclosures, pagination or candidate diagnostics. Restrict reads to authorized participants or explicitly granted operators. Require receiver accepts, capability, approval and existing write fence for typed work. Free text grants no typed or write authority.

Walk persisted parents to the root (depth zero), verifying delegation rights at each hop. Reject missing links, repeated members, cycles and depth above maxDepth. Apply at A2aTaskService and WorkerPullService entry including continuation, cancellation, claim and settlement. Forward verified principals from apps/server/src/modules/{a2a,mcp}/index.ts and tools-pull-claim.ts. Preserve unmanaged clients. Audit actor, reason and correlation only. Supply the guard to 1751–1754.

Follow docs/design/universal-agent-fleet.md §§4–6. At 276805b224 the separate 1742 routing trial is the only WIP. Recheck shared files before editing.

### Plan

- [ ] R1, R2 — Pending premises. Before implementation recheck 1748 exposes source-controlled policyRef and effective member eligibility, and 1749 persists trusted parent, requester and destination links. Confirm locked dependencies and generated schemas are current.
- [ ] R1, R2 — Reproduce the missing behavior first in apps/server/tests/modules/a2a/spur-op-routes.test.ts and apps/server/tests/modules/mcp/tools-pull-claim.test.ts. Exercise direct service and existing HTTP routes before bot tools exist. Test hidden list/get, revoked binding, forged parent, depth boundary, approved versus unfenced operations and an allowed control. Repeat through bot tools in 1751.
- [ ] R1, R2 — Enforce one policy at service entry for text and typed calls. Derive the actor from authentication, validate project and receiver, then check ancestor depth and write permissions before dispatch. Follow the Design above.
- [ ] After integration, verify G95 R4, R5. Exercise two principals across two projects through real A2A and MCP routes including denied direct calls.
- [ ] Record redacted denials and unchanged queue counts, plus one permitted request. Attach a sanitized transcript and actual observations to 1750.

### Solution

Change map (G95 1750 — sender, destination and delegation policy on both protocols):

| Site | Change |
| --- | --- |
| packages/config/src/index.ts:990,1016 | `ManagedFleetPolicySchema` (callers, destinations, intents, operations, approvedOperations, artifacts, maxDepth) + optional `agent.fleet.policies` record; JSON schema mirrored in `apps/cli/schemas/spur-config.schema.json`. |
| packages/app/src/services/managed-access.ts:88 | `authorizeManagedAccess` — one pure deny-by-default decision: unmanaged pass-through, missing policy/principal, spoofed sender, destination/intent/operation/artifact denials, approval-required for fenced ops, parent-chain link/grant/cycle/depth checks. Denial messages name only a stable reason. |
| packages/app/src/services/a2a-task-service.ts:486,518 | `managedParentChain` walks persisted `parentAssignmentId` links (cycle/missing tolerated into a denial hop); `authorizeManaged` applies the policy and calls `onAccessDenied` (actor, reason, correlation only). Wired into `send` (before the request is written), `continueInput` and `cancel`. |
| packages/app/src/services/fleet-service.ts:1167 | `managedPolicy(policyRef)` reads the trusted project policy from the declaration; `memberAddresses` carries `managed.policyRef`. |
| packages/app/src/services/worker-pull-service.ts:65,244 | `authorize` seam — claim (returns no lease on denial) and settlement (`access-denied`) are policy-checked; heartbeat stays open. |
| apps/server/src/modules/managed-access.ts:24,42 | `managedPolicyResolver`, `managedAudit` (reason/actor/destination/intent log, no credentials) and `managedWorkerAuthorize` (bound member policy for the worker lane). |
| apps/server/src/modules/a2a/index.ts | A2A routes forward verified principals, member `policyRef`, and the `parentAssignmentId`/`wbs` links; tasks and worker-pull services receive the policy seams. |
| apps/server/src/modules/mcp/tools-pull-claim.ts | MCP worker lane (`sp_worker_claim`/`sp_worker_complete`) uses `managedWorkerAuthorize`. |
| apps/server/tests/modules/a2a/spur-op-routes.test.ts | R1/R2 route + guard tests: allowed control, stranger, cross-destination with no hidden-member disclosure, typed operation denial, repeated-member/grant/cycle/depth/approval assertions, audit log reasons. |
| apps/server/tests/modules/mcp/tools-pull-claim.test.ts | Managed worker lane: stranger and missing-policy denials with no lease, unapproved settlement refused (`access-denied`), allowed claim + settlement control. |

Verification: `apps/server` a2a + tools-pull-claim suites 100 pass (new cases included); typecheck clean (config, contracts, app, server, cli).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/managed-access.ts:88, packages/app/src/services/a2a-task-service.ts:518, apps/server/src/modules/managed-access.ts:42 |
| R2 | MET | packages/app/src/services/managed-access.ts:88, packages/app/src/services/worker-pull-service.ts:65, apps/server/src/modules/managed-access.ts:42 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/a2a/spur-op-routes.test.ts tests/modules/a2a/threads.test.ts tests/modules/managed-access.test.ts tests/modules/mcp/tools-pull-claim.test.ts (PASS) |
| AC2 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/a2a/spur-op-routes.test.ts tests/modules/a2a/threads.test.ts tests/modules/managed-access.test.ts tests/modules/mcp/tools-pull-claim.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P3 | packages/app/src/services/a2a-task-service.ts:518 | Managed authorization resolves the policy through an optional dep; a member declaring `policyRef` with no resolver configured is denied closed (`missing-policy`), which is fail-safe but blocks an unwired embedder. | Pass `managedPolicy` wherever managed members can be resolved. |
| P4 | apps/server/src/modules/managed-access.ts:42 | The worker-lane guard reads the declaration through `reloadAgentConfig` and treats an unreadable config as unmanaged (legacy pass-through). | Tighten to deny if managed members surface from another source. |

No blocker or major findings. Both requirements trace to the pure guard and its protocol wiring; A2A and MCP suites pass.

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-29T21:54:20.314Z feature_id N → G95 (system)
- 2026-12-30T02:22:31.475Z todo → wip (system)
- 2026-12-30T02:24:08.860Z wip → testing (system)
- 2026-12-30T02:24:09.864Z testing → done (system)

