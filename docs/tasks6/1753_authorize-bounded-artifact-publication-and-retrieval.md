---
schema_version: 1
name: Authorize bounded artifact publication and retrieval
status: todo
template: standard
created_at: 2026-12-29T20:18:16.261Z
updated_at: "2026-12-29T22:09:19.377Z"
feature_id: G95
priority: P0
complexity: complex

dependencies: ["1751", "1752"]
estimate_hours: 12
---

## 1753. Authorize bounded artifact publication and retrieval

### Background

SP-FLEET-006 · Feature G95 R10. The existing projection bounds artifact counts. Refer to stored content by scoped handle rather than embedding unbounded payloads. See packages/app/src/services/a2a-task-service.ts:204 and docs/design/universal-agent-fleet.md:68.

**Refine corrections (2026-12-29)**

- Projection limits do not authorize transfer → a2a-task-service.ts:205–208 caps local result files only → validate both publication and every read independently.
- Title-only criteria → structural checks accepted missing fixtures → bind each local requirement to its G95 scenario and observable test.

### Requirements

- [ ] R1. Validate task-bound artifact exchange. When they call bot_artifact_put and bot_artifact_get and then test a wrong digest, expired reference and revoked access, only the authorized intact transfer succeeds and the task records its opaque reference.

Scope boundary. Use a private temporary workspace store for proof. No cloud backend, path inputs, arbitrary URLs or provider credentials.

### Acceptance Criteria

- [ ] AC1 — Validate task-bound artifact exchange (req: R1)
  Given an authorized producer and recipient with a bounded artifact
  When they call bot_artifact_put and bot_artifact_get and then test a wrong digest, expired reference and revoked access
  Then only the authorized intact transfer succeeds and the task records its opaque reference
  Verify in apps/server/tests/modules/mcp/managed-bot.test.ts.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-29T22:09:17.834Z

Closed for G95 under ADR-167. Use a private temporary workspace store for proof. No cloud backend, path inputs, arbitrary URLs or provider credentials.

### Design

Pending premises. Before implementation recheck 1751 reserves the bot namespace and reauthorizes mutations, and 1752 identifies live attempts and rejects stale ones.

Add bot_artifact_put and bot_artifact_get to the scoped MCP catalog and delegate to an application service shared with A2A reference projection. Authorize project, task, producer or bound live attempt and intended recipient through 1750. Accept strict base64 content up to 256 KiB decoded (reuse the local per-file bound), declared size, media type, SHA-256 digest, mutation ID and finite expiry. Reject malformed or oversized input before storage. Generate an opaque random reference, stage bytes privately, verify size and digest on readback, then atomically publish metadata and task association. Clean up failed writes and reuse the receipt on identical replay.

Persist creator, project, task, recipient, size, digest, media type and expiresAt. Resolve only server-owned keys. Recheck access, expiry, revocation, size and digest before returning bounded bytes. Suppress inaccessible references in task, history and UI reads. Never expose paths or raw content in logs. Hand authorized evidence to 1755.

Follow docs/design/universal-agent-fleet.md §§4–6. At 276805b224 the separate 1742 routing trial is the only WIP. Recheck shared files before editing.

### Plan

- [ ] R1 — Pending premises. Before implementation recheck 1751 reserves the bot namespace and reauthorizes mutations, and 1752 identifies live attempts and rejects stale ones. Confirm locked dependencies and generated schemas are current.
- [ ] R1 — Reproduce the missing behavior first in apps/server/tests/modules/mcp/managed-bot.test.ts. Test a boundary-sized round trip, interrupted upload, digest mismatch, tampered bytes, expiry, revocation and wrong project/task/recipient. Assert no partial reference, no denied bytes and exactly ten bot tools in the combined authorized catalogs.
- [ ] R1 — Expose bot_artifact_put and bot_artifact_get with opaque references. Verify owner, size and digest before publishing. Reauthorize retrieval and invalidate expired handles. Follow the Design above.
- [ ] After integration, verify G95 R10. Run all ten tools against the project gateway with a temporary storage backend and two members.
- [ ] Capture tool discovery and transfer digests, then prove corrupt, oversized, expired and cross-member reads fail. Attach a sanitized transcript and actual observations to 1753.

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

