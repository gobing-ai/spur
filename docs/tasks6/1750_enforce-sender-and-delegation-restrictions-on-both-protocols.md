---
schema_version: 1
name: Enforce sender and delegation restrictions on both protocols
status: todo
template: standard
created_at: 2026-12-29T20:18:16.260Z
updated_at: "2026-12-29T21:55:01.657Z"
feature_id: G95
priority: P0
complexity: complex

dependencies: ["1748", "1749"]
---

## 1750. Enforce sender and delegation restrictions on both protocols

### Background

SP-FLEET-003 · Feature G95 R4, R5. Current worker authorization requires a member binding. Preserve it when adding destination and delegated-operation checks. See apps/server/src/modules/mcp/index.ts:517 and docs/design/universal-agent-fleet.md:44.

### Requirements

- [ ] R1. Reject forged identities and unauthorized destinations. When the caller attempts impersonation, cross-project reads or a forbidden free-text or typed request over MCP and A2A, every denied request creates no assignment and discloses no hidden member data.
- [ ] R2. Enforce delegation and approval constraints. When a worker attempts a cycle, another hop or an unapproved write, Spur denies each attempt and records the actor and reason without storing credentials.

### Acceptance Criteria

- [ ] AC1 — Reject forged identities and unauthorized destinations
- [ ] AC2 — Enforce delegation and approval constraints

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Enforce one policy at service entry for text and typed calls. Derive the actor from authentication, validate project and receiver, then check ancestor depth and write permissions before dispatch. The main review risk is authorization across protocols.

Integrated proof for R4, R5 on the assembled tree before certification. Exercise two principals across two projects through real A2A and MCP routes including denied direct calls. Record redacted denials and unchanged queue counts, plus one permitted request.

### Plan

- [ ] Start from apps/server/src/modules/mcp/index.ts:517. Add a failing fixture for authorization across protocols and capture the baseline.
- [ ] Enforce one policy at service entry for text and typed calls. Derive the actor from authentication, validate project and receiver, then check ancestor depth and write permissions before dispatch.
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

