---
schema_version: 1
name: Authorize bounded artifact publication and retrieval
status: done
template: standard
created_at: 2026-12-29T20:18:16.261Z
updated_at: "2026-12-30T04:23:32.065Z"
feature_id: G95
priority: P0
complexity: complex

dependencies: ["1751", "1752"]
estimate_hours: 12
done_forced: "false"
done_reason: unforced close
---

## 1753. Authorize bounded artifact publication and retrieval

### Background

SP-FLEET-006 · Feature G95 R10. The existing projection bounds artifact counts. Refer to stored content by scoped handle rather than embedding unbounded payloads. See packages/app/src/services/a2a-task-service.ts:204 and docs/design/universal-agent-fleet.md:68.

**Refine corrections (2026-12-29)**

- Projection limits do not authorize transfer → a2a-task-service.ts:205–208 caps local result files only → validate both publication and every read independently.
- Title-only criteria → structural checks accepted missing fixtures → bind each local requirement to its G95 scenario and observable test.

### Requirements

- [x] R1. Validate task-bound artifact exchange. When they call bot_artifact_put and bot_artifact_get and then test a wrong digest, expired reference and revoked access, only the authorized intact transfer succeeds and the task records its opaque reference.

Scope boundary. Use a private temporary workspace store for proof. No cloud backend, path inputs, arbitrary URLs or provider credentials.

### Acceptance Criteria

- [x] AC1 — Validate task-bound artifact exchange (req: R1)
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

Change map (G95 1753 — bounded task-bound artifact exchange):

| Site | Change |
| --- | --- |
| packages/domain/src/dao/bot-artifact-dao.ts | `bot_artifacts` metadata ledger: get/listByTask/put/revoke (opaque reference, creator, project, task, recipient, size, digest, mediaType, expiry, revocation). |
| packages/domain/src/migrations.ts:2098 + drizzle/0077 | `bot_artifacts` table created with the project-scoped key. |
| packages/app/src/services/artifact-exchange.ts:150 | `ArtifactExchangeService` — strict base64 + 256 KiB bound, declared-size/digest/media-type/finite-expiry validation BEFORE storage; opaque random `art_<hex>` reference; server-owned key `<project>/.spur/artifacts/<ref>.bin` (no caller path); staged bytes verified on readback then metadata published atomically; failed write cleans up. |
| packages/app/src/services/artifact-exchange.ts:230 | `get` re-checks access (creator, intended recipient or bound recipient worker), expiry, revocation, size and digest before returning bounded bytes; `listForTask` suppresses inaccessible/expired/revoked references; `revoke` creator-only. |
| apps/server/src/modules/mcp/tools-bot.ts:101 | `bot_artifact_put` / `bot_artifact_get` descriptors; handlers bind the task-bound producer, resolve the intended recipient member, enforce the managed policy's artifact write right, reuse the mutation ledger (identical replay returns the same reference, altered reuse refused), and read via the shared service. `bot_task_get` now projects the task's visible artifact references. |
| packages/app/src/services/mcp-builtin-tools.ts | Reserves `bot_artifact_put`/`bot_artifact_get` (ten scoped tools total). |
| tests | `apps/server/tests/modules/mcp/managed-bot.test.ts` (R1 boundary round trip, digest/size/oversize/malformed refusals, task reference record, recipient read, outsider refusal, tampered bytes, revocation, expiry, ten bot tools), `packages/app/tests/services/artifact-exchange.test.ts`, `packages/domain/tests/dao/bot-artifact-dao.test.ts`, descriptor-count updates. |

Verification: server mcp suite 187 pass; domain dao 421 pass; app artifact-exchange 3 pass; typecheck clean (domain, app, server).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/artifact-exchange.ts:136, packages/app/src/services/artifact-exchange.ts:223, apps/server/src/modules/mcp/tools-bot.ts:808, apps/server/src/modules/mcp/tools-bot.ts:883 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/mcp-module.test.ts tests/modules/mcp/managed-bot.test.ts tests/modules/mcp/tools-bot.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P3 | apps/server/src/modules/mcp/tools-bot.ts:808 | The artifact put mutation ledger digest covers the declared metadata (task, recipient, size, digest, mediaType, expiry) but not the raw base64 bytes; a replay with identical metadata and different bytes is refused by the put digest check only if the declared digest is unchanged — content is bound by the digest itself. | Acceptable: SHA-256 binds content. |
| P4 | packages/app/src/services/artifact-exchange.ts:248 | Task artifact references are projected only through `bot_task_get`; the A2A task projection still shows local run artifacts only. | Extend the A2A projection in 1755's operator read if needed. |

No blocker or major findings. Round trip at the 256 KiB bound, digest/size/oversize/malformed refusals, outsider/tamper/revoke/expiry checks all pass.

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-29T21:54:20.314Z feature_id N → G95 (system)
- 2026-12-30T04:22:23.849Z todo → wip (system)
- 2026-12-30T04:23:27.724Z wip → testing (system)
- 2026-12-30T04:23:32.046Z testing → done (system)

