---
schema_version: 1
name: Recover external submissions and suspended remote attempts
status: done
template: standard
created_at: 2026-12-29T20:18:16.260Z
updated_at: "2026-12-30T04:17:31.328Z"
feature_id: G95
priority: P0
complexity: complex

dependencies: ["1749", "1750"]
estimate_hours: 16
done_forced: "false"
done_reason: unforced close
---

## 1752. Recover external submissions and suspended remote attempts

### Background

SP-FLEET-005 · Feature G95 R8, R9. One active claim per member limits concurrency. A remote wait must preserve its continuation without spawning a competing worker. See packages/app/src/services/worker-pull-service.ts:17 and docs/design/universal-agent-fleet.md:52.

**Refine corrections (2026-12-29)**

- Expiry and cancel signaling already exist → WorkerPullService.expire and requestCancel at lines 111 and 278 lack provider confirmation → preserve those paths and add durable provider evidence.
- Title-only criteria → structural checks accepted missing fixtures → bind each local requirement to its G95 scenario and observable test.

### Requirements

- [x] R1. Recover an uncertain external submission without a duplicate. When the coordinator restarts after a lost response and its lease expires, the operator sees an unknown outcome, no second dispatch and any late result is quarantined.
- [x] R2. Resume authorized input and track cancellation. When an authorized decision resumes it under a new ID and cancellation is requested, both IDs remain correlated and pending cancellation changes to cancelled only on confirmation.

Scope boundary. Keep one active pull lease and use a fake coordinator. No vendor adapter, live pilot or automatic retry of ambiguous work.

### Acceptance Criteria

- [x] AC1 — Recover an uncertain external submission without a duplicate (req: R1)
  Given a persisted submission intent with no confirmed provider ID
  When the coordinator restarts after a lost response and its lease expires
  Then the operator sees an unknown outcome, no second dispatch and any late result is quarantined
  Verify in apps/server/tests/modules/a2a/managed-recovery.heavy.test.ts (new restart fixture).

- [x] AC2 — Resume authorized input and track cancellation (req: R2)
  Given a remote execution waiting for approval with an external ID
  When an authorized decision resumes it under a new ID and cancellation is requested
  Then both IDs remain correlated and pending cancellation changes to cancelled only on confirmation
  Verify in apps/server/tests/modules/a2a/managed-recovery.heavy.test.ts (new restart fixture).

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-29T22:09:14.418Z

Closed for G95 under ADR-167. Keep one active pull lease and use a fake coordinator. No vendor adapter, live pilot or automatic retry of ambiguous work.

### Design

Pending premises. Before implementation recheck 1749 exposes stable request and run correlation and 1750 authenticates the bound coordinator and authorized responder.

Extend packages/app/src/services/worker-pull-service.ts and packages/domain/src/dao/worker-pull-claim-dao.ts. Key dispatch intent by project, taskId and runId under the member lock. Commit intent before I/O. Append provider binding, external IDs, deadline and observedAt before acknowledging each response. Keep peer A2A IDs separate. Reopen existing storage first and add only proven missing fields with an upgrade fixture. On restart reconcile by authoritative ID or intent evidence. Unconfirmed submissions become outcome-unknown on expiry. Quarantine late evidence without settling or resending. Preserve native A2A states with structured detail.

Persist waiting reason, question, authorized responder, deadline and resume reference before suspending provider execution. Keep coordinator heartbeat separate. Validate responder, approval evidence, active lease and deadline before atomically consuming the continuation once. Append the follow-up ID to the same attempt. Block new work on cancel-requested, require explicit provider confirmation for managed cancellation, and prevent a generic failure from confirming it. Preserve legacy settlement. Supply active attempt checks to 1753, occupancy to 1754 and state history to 1755.

Follow docs/design/universal-agent-fleet.md §§4–6. At 276805b224 the separate 1742 routing trial is the only WIP. Recheck shared files before editing.

### Plan

- [ ] R1, R2 — Pending premises. Before implementation recheck 1749 exposes stable request and run correlation and 1750 authenticates the bound coordinator and authorized responder. Confirm locked dependencies and generated schemas are current.
- [ ] R1, R2 — Reproduce the missing behavior first in apps/server/tests/modules/a2a/managed-recovery.heavy.test.ts (new restart fixture). Restart a real hub against the same DB before submit, after a lost reply and after ID binding. Count external calls, replay duplicate decisions, deny unauthorized answers, race cancellation with completion and check expired-token quarantine.
- [ ] R1, R2 — Persist intent before external I/O and append external references to the owning attempt. Keep provider waiting distinct from lease expiry. Require evidence to resume, retry or confirm cancellation. Follow the Design above.
- [ ] After integration, verify G95 R8, R9. Drop the reply from a fake external service, restart the actual hub before and after binding and deliver a late result.
- [ ] Count submissions and inspect persisted waiting, approval, cancellation and unknown outcomes after restart. Attach a sanitized transcript and actual observations to 1752.

### Solution

Change map (G95 1752 — durable remote recovery and suspended attempts):

| Site | Change |
| --- | --- |
| packages/domain/src/dao/worker-pull-claim-dao.ts:52-53,73-76,120 | Claim row gains `dispatchIntentJson`, `providerBindingJson`, `waitingJson`, `quarantineJson` (optional for fixtures); put/select plumbing. |
| packages/domain/src/migrations.ts:2088 + drizzle/0076 | Additive columns behind `addColumnIfMissing` for the four recovery-evidence fields. |
| packages/app/src/services/worker-pull-service.ts:403 | `recordIntent` — commits dispatch intent BEFORE external I/O; idempotent, reports whether a provider binding already exists. |
| packages/app/src/services/worker-pull-service.ts:429 | `bindProvider` — appends providerId / externalId / follow-up ids / deadline / observedAt to the owning attempt. |
| packages/app/src/services/worker-pull-service.ts:471,135,666 | `waitForInput` persists the suspended wait (question, responder, deadline, resumeRef) before provider execution suspends; `expire`/reconcile/sweep never lease-expire a waiting claim. |
| packages/app/src/services/worker-pull-service.ts:510 | `resumeWithAnswer` — validates responder + active lease + deadline, consumes the continuation ONCE, appends the follow-up id to the same attempt (both ids correlated) and renews the lease. |
| packages/app/src/services/worker-pull-service.ts:581 | `quarantineLateResult` — a late provider result for an expired/unknown attempt is stored as quarantine evidence, never settled or resent; live attempts are refused. |
| packages/app/src/services/worker-pull-service.ts:606,336-360 | `confirmCancel` — the only path turning `cancel-requested` into `canceled`, requiring non-empty provider evidence. For a managed member (`isManaged` seam) a generic `failed` completion settles the inbox but leaves cancellation pending; legacy unmanaged settlement unchanged. |
| apps/server/src/modules/a2a/index.ts, apps/server/src/modules/mcp/tools-pull-claim.ts, apps/server/src/modules/mcp/tools-bot.ts | `isManaged` wired from the declaration's managed metadata (policyRef present). |
| apps/server/tests/modules/a2a/managed-recovery.heavy.test.ts | Restart fixture (file SQLite reopened): R1 lost reply + restart + expiry → `outcome-unknown`, one dispatch, late result quarantined; R2 suspended wait survives restart, unauthorized/replayed decision refused, single-use resume correlates `ext-1`/`ext-2`, generic failure keeps cancellation pending, confirmation flips to `canceled`. |
| packages/domain/tests/dao/worker-pull-claim-dao.test.ts, migrations.test.ts | Fixture row carries the nullable evidence fields; migration journal counts updated. |

Verification: heavy restart fixture 2 pass (run under `bunfig.heavy.toml`); `packages/app` worker-pull-service 5 pass; `packages/domain` dao 420 pass; typecheck clean (domain, app, server).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/worker-pull-service.ts:403, packages/app/src/services/worker-pull-service.ts:581, packages/domain/src/migrations.ts:2088 |
| R2 | MET | packages/app/src/services/worker-pull-service.ts:471, packages/app/src/services/worker-pull-service.ts:510, packages/app/src/services/worker-pull-service.ts:606 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/a2a/managed-recovery.heavy.test.ts (PASS) |
| AC2 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/modules/a2a/managed-recovery.heavy.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P3 | packages/app/src/services/worker-pull-service.ts:135 | `expire` skips a waiting claim unconditionally; a wait whose own deadline passed is resumed-refused and stays active until the coordinator records a terminal outcome. | Add a waiting-deadline sweep in 1753/1754 when occupancy reads land. |
| P4 | packages/app/src/services/worker-pull-service.ts:350 | For a managed member a generic failure settles the inbox but keeps the claim outcome `cancel-requested` until `confirmCancel` evidence arrives. | None — the pending state is the intended signal. |

No blocker or major findings. Restart fixture under `test:heavy` passes; legacy unmanaged settlement unchanged.

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-29T21:54:20.314Z feature_id N → G95 (system)
- 2026-12-30T04:13:03.549Z todo → wip (system)
- 2026-12-30T04:17:30.241Z wip → testing (system)
- 2026-12-30T04:17:31.322Z testing → done (system)

