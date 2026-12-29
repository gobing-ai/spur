---
schema_version: 1
name: Enforce sender and delegation restrictions on both protocols
status: todo
template: standard
created_at: 2026-12-29T20:18:16.260Z
updated_at: "2026-12-29T22:08:44.759Z"
feature_id: G95
priority: P0
complexity: complex

dependencies: ["1748", "1749"]
estimate_hours: 14
---

## 1750. Enforce sender and delegation restrictions on both protocols

### Background

SP-FLEET-003 · Feature G95 R4, R5. Current worker authorization requires a member binding. Preserve it when adding destination and delegated-operation checks. See apps/server/src/modules/mcp/index.ts:517 and docs/design/universal-agent-fleet.md:44.

**Refine corrections (2026-12-29)**

- Binding alone is insufficient → MCP authorizeCall checks worker scope and binding, while A2A attributes the sender at index.ts:437 → enforce the same destination policy before reads and writes.
- Title-only criteria → structural checks accepted missing fixtures → bind each local requirement to its G95 scenario and observable test.

### Requirements

- [ ] R1. Reject forged identities and unauthorized destinations. When the caller attempts impersonation, cross-project reads or a forbidden free-text or typed request over MCP and A2A, every denied request creates no assignment and discloses no hidden member data.
- [ ] R2. Enforce delegation and approval constraints. When a worker attempts a cycle, another hop or an unapproved write, Spur denies each attempt and records the actor and reason without storing credentials.

Scope boundary. Keep G84 operation validation and G92 bindings. Tool publication belongs to 1751 and artifact transport to 1753.

### Acceptance Criteria

- [ ] AC1 — Reject forged identities and unauthorized destinations (req: R1)
  Given two isolated projects and a caller allowed to contact only its own chief
  When the caller attempts impersonation, cross-project reads or a forbidden free-text or typed request over MCP and A2A
  Then every denied request creates no assignment and discloses no hidden member data
  Verify in apps/server/tests/modules/a2a/spur-op-routes.test.ts and apps/server/tests/modules/mcp/tools-pull-claim.test.ts.

- [ ] AC2 — Enforce delegation and approval constraints (req: R2)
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

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-29T21:54:20.314Z feature_id N → G95 (system)

