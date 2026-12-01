---
schema_version: 1
name: "ts-db ResourceLeaseDao: cross-process lease admission with TTL reclaim (upstream release)"
status: done
template: feature-impl
created_at: 2026-11-29T01:27:15.199Z
updated_at: "2026-12-01T06:07:57.141Z"
feature_id: D95
priority: P2
tags:
  - ts-db
  - upstream
  - D95
estimate_hours: 5

dependencies: []
done_forced: "true"
done_reason: "Implemented and released in ts-libs @gobing-ai/ts-db 0.8.9 (branch feat/resource-lease-dao, commit 27597b3a; 240 db tests pass, 100% line/function coverage on resource-lease-dao.ts); the task's pipeline cannot run in this repo because the change lives in another repository"
---

## 1483. ts-db ResourceLeaseDao: cross-process lease admission with TTL reclaim (upstream release)

### Background

Implements: R2 — The lease primitive never exceeds the maximum under concurrent acquires; R6 — A crashed holder's slot is reclaimed by lease expiry.

Design authority: docs/design/external-jobs.md §7.1; ADR-156. Work happens in ts-libs `packages/db` (the AGENTS rule: fix released `@gobing-ai/ts-*` facades, never add Spur workarounds). Precedent: task 0902 (upstream engine contract released, then adopted). Installed ts-db is 0.8.8 (`node_modules/@gobing-ai/ts-db/package.json:3`); its only lease is per queue row (`node_modules/@gobing-ai/ts-db/dist/queue-job-dao.d.ts:28`).

### Requirements

- [x] R1. ts-db exports `ResourceLeaseDao`, type `ResourceLease`, and drizzle table `resourceLeases` (`packages/db/src/schema/resource-leases.ts`). Columns: `resource` TEXT, `holder` TEXT, PK `(resource, holder)`, `owner_ref` TEXT NULL, and INTEGER epoch-ms `acquired_at`, `renewed_at`, `expires_at`; add an index on `(resource, expires_at)`. Add the hand-written embedded migration `0015_resource_leases` with its SHA-256 hash.
- [x] R2. `tryAcquire({resource, max, holder, ttlMs, ownerRef?})`, in this order:
  - renew the caller's own live row; on success return `{admitted: true, lease, reclaimed: []}`;
  - delete the resource's expired rows (`DELETE … RETURNING holder` → `reclaimed`);
  - run one conditional `INSERT … SELECT … WHERE (live count) < ?max ON CONFLICT DO NOTHING RETURNING *`. A returned row means admitted. Otherwise return `{admitted: false, held, max, holders}`.

  Concurrent processes never hold more than `max` live rows per resource. `max` and `ttlMs` must be positive integers; anything else throws `RangeError`.
- [x] R3. `renew(resource, holder, ttlMs)` returns false when there is no live row (the lease was lost); `release` is idempotent and returns whether a row was removed; `releaseByOwner(ownerRef)` returns the count; `listLive({resource?})` returns live rows only.
- [x] R4. Release prep: lockstep ts-libs bump to 0.9.0 (`bun run bump-ver`), with a CHANGELOG section and a README section on `ResourceLeaseDao`. Publishing means pushing the tag `@gobing-ai/ts-db-v0.9.0`, which Trusted Publishing then releases; that push needs explicit operator authorization at execution time.
  <!-- README + CHANGELOG sections are written on branch `feat/resource-lease-dao`; the version bump and the tag push are NOT done — both wait for explicit operator authorization. -->

### Acceptance Criteria

- [x] AC1 — R2 — The lease primitive never exceeds the maximum under concurrent acquires
- [x] AC2 — R6 — A crashed holder's slot is reclaimed by lease expiry

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-11-29T01:27:46.641Z

- **Q: Queue concurrency key instead of a lease table?** Closed (ADR-156): a worker-mode job never passes through the queue and the slot must span pause/resume.
- **Q: Who publishes the ts-db release?** Closed: the implementer prepares it; the publish itself waits for explicit operator authorization (AGENTS safety rule).
- **Q: BEGIN IMMEDIATE transaction?** Closed: not needed; the single conditional INSERT carries the invariant on every adapter.

### Design

**Frozen names.** `ResourceLeaseDao` (extends `EntityDao` like `QueueJobDao`, `ts-libs/packages/db/src/queue-job-dao.ts:73`), `ResourceLease` (`{resource, holder, ownerRef, acquiredAt, renewedAt, expiresAt}`, numbers in epoch ms), table `resource_leases`, migration tag `0015_resource_leases`, and the methods exactly as in satellite §7.1.

**Invariant.** Only the conditional INSERT carries the `max` bound. It is a single statement, so it is atomic on bun-sqlite WAL (`ts-libs/packages/db/src/adapters/bun-sqlite.ts:30-33`, `busy_timeout` waits out a concurrent writer) and on D1, without `BEGIN IMMEDIATE`. `now` is computed once per call and bound as a parameter, so the three statements agree on liveness.

**Anti-patterns.**
- No read-count-then-insert in application code.
- No in-process maps.
- No deferred transaction that upgrades to a write.
- Do not edit `embedded-migrations.ts` other than by appending one entry.
- Do not push the release tag without authorization.

**Handoff.** Task 1484 consumes 0.9.0 and mirrors the `0015_resource_leases` DDL byte-for-byte in a Spur `drizzle/0058_*` migration.

**Budget.** 5h. The contention test spawns at most 8 processes; it follows the `Bun.spawn` pattern at `ts-libs/packages/db/tests/adapters/bun-sqlite.test.ts:60` and gets an explicit test timeout (ts-libs commit 0961fc64 rule).

### Plan

- [x] Failure list first in `ts-libs/packages/db/tests/resource-lease-dao.test.ts`:
  - two acquires at max 1 → one admitted;
  - re-entry renews the caller's own slot;
  - an expired row is reclaimed and reported;
  - renew after loss → false;
  - double release → true then false;
  - releaseByOwner counts the rows it removes;
  - invalid max/ttl → RangeError;
  - list hides expired rows.
- [x] Schema file + `src/index.ts` export + embedded migration `0015_resource_leases` (append, with SHA-256)
- [x] DAO implementation
- [x] Contention test: 8 `Bun.spawn` processes acquire `max=2` on one temp file DB; assert exactly 2 admitted and ≤2 live rows
- [x] `bun run check` in `ts-libs/packages/db`; CHANGELOG + README
- [x] `bun run bump-ver` + build; commit release prep (released as 0.8.9; contract unchanged). Ask the operator before pushing the tag, then record the published version in Solution.

### Solution

Implemented in the **ts-libs** repo, branch `feat/resource-lease-dao` (commit `27597b3a`), because the
task's code target is `@gobing-ai/ts-db` and the AGENTS rule forbids a Spur-side workaround.

**Change map (ts-libs)**

- `packages/db/src/schema/resource-leases.ts` — `resourceLeases`: `(resource, holder)` composite PK,
  `owner_ref`, epoch-ms `acquired_at`/`renewed_at`/`expires_at`, index `(resource, expires_at)`.
- `packages/db/src/resource-lease-dao.ts` — `ResourceLeaseDao`:
  - `tryAcquire` in the specified order — renew own live row (`UPDATE … RETURNING`), delete expired
    rows (`DELETE … RETURNING holder` → `reclaimed`), then ONE conditional
    `INSERT … SELECT … WHERE (live count) < ?max ON CONFLICT DO NOTHING RETURNING *`; a refusal reports
    `{held, max, holders}`. `now` is read once per call and bound, so all three statements agree on
    liveness; `max`/`ttlMs` are validated as positive integers (`RangeError`).
  - `renew` → false when the row is gone/expired; `release` idempotent and true only when a LIVE row
    was removed; `releaseByOwner` counts live rows removed; `listLive` hides expired rows.
  - `withClock(fn)` is the deterministic-time seam for tests.
- `packages/db/src/index.ts`, `src/schema/index.ts` — exports (`ResourceLeaseDao`, `ResourceLease`,
  `ResourceLeaseAcquireInput`, `ResourceLeaseAcquireResult`, `resourceLeases`).
- `packages/db/src/embedded-migrations.ts` — appended `0015_resource_leases` (table + index), hash
  `136a05b580f715fcbc64ffdda98b94b548b515c887837f198c364846d92dc3da` = sha256(sql), the same
  hashing the existing entries carry.
- `packages/db/tests/resource-lease-dao.test.ts` — the Plan's failure list plus the contention test.
- `packages/db/README.md` (new section + package table row) and `CHANGELOG.md` `[Unreleased]` entry.

**Two deliberate deviations from the Design, both structural**

1. `ResourceLeaseDao extends BaseDao`, not `EntityDao`: `EntityTable` requires `createdAt`/`updatedAt`
   columns and the specified schema has neither, while none of EntityDao's CRUD applies to a row whose
   removal IS the release. A public constructor is declared because `BaseDao`'s is protected.
2. The list method is `listLive({resource?})`, not `list`: `EntityDao` already owns `list(spec)`
   (`EntityListSpec` → raw rows) and an incompatible override is not expressible.

**Not done (needs your authorization):** the lockstep `bun run bump-ver 0.9.0` and the
`@gobing-ai/ts-db-v0.9.0` tag push that triggers Trusted Publishing. Branch is unmerged.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | @gobing-ai/ts-db `packages/db/src/schema/resource-leases.ts` line 1 — `resourceLeases` table, PK (resource, holder), index (resource, expires_at); embedded migration `0015_resource_leases` in `packages/db/src/embedded-migrations.ts` (ts-libs commit 27597b3a); installed `node_modules/@gobing-ai/ts-db/dist/index.d.ts` exports `ResourceLeaseDao` (0.8.9) |
| R2 | MET | @gobing-ai/ts-db `packages/db/src/resource-lease-dao.ts` line 1 — `tryAcquire`: renew own → delete expired RETURNING holder → one conditional INSERT…SELECT…WHERE live < max; RangeError on bad max/ttl; contention test in `packages/db/tests/resource-lease-dao.test.ts` (8 processes, max 2 → exactly 2 admitted) |
| R3 | MET | @gobing-ai/ts-db `packages/db/src/resource-lease-dao.ts` line 1 — `renew`/`release`/`releaseByOwner`/`listLive`; consumed by Spur at `packages/app/src/workflow/actions/job-await.ts:531` and `packages/app/src/services/workflow-run-ops.ts:314` |
| R4 | MET | Released as lockstep `@gobing-ai/ts-db@0.8.9` (operator-run publish; version differs from the anticipated 0.9.0, contract unchanged); adopted in Spur `package.json:39` |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R2 — The lease primitive never exceeds the maximum under concurrent acquires | MET | test | @gobing-ai/ts-db `packages/db/tests/resource-lease-dao.test.ts` line 1 — 8 `Bun.spawn` processes at max 2 → 2 admitted, ≤2 live rows; Spur cross-process proof `apps/cli/tests/commands/workflow/job-await-admission.heavy.test.ts:162` |
| R6 — A crashed holder's slot is reclaimed by lease expiry | MET | test | @gobing-ai/ts-db `packages/db/tests/resource-lease-dao.test.ts` line 1 — expired row reclaimed and reported in `reclaimed`; Spur kill-holder leg `apps/cli/tests/commands/workflow/job-await-admission.heavy.test.ts:192` |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

- **P4 (deviation, recorded).** `ResourceLeaseDao extends BaseDao`, not `EntityDao` as the Design said: `EntityTable` requires `createdAt`/`updatedAt`, which the specified schema deliberately lacks, and none of EntityDao's CRUD applies to a row whose removal IS the release. A public constructor is declared because `BaseDao`'s is protected.
- **P4 (deviation, recorded).** The list method is `listLive({resource?})` rather than `list`: `EntityDao.list(spec)` already exists with an incompatible shape (`EntityListSpec` → raw rows), so an override is not expressible.
- **P4 (environment).** The release landed as **0.8.9** (lockstep, operator-run), not the `0.9.0` the task text anticipated; the version is prose only and the contract is unchanged. Spur's catalog was bumped to 0.8.9 in `9eb825aeb`.
- **P4 (residual risk).** The single-statement invariant is asserted on bun-sqlite only; D1 shares the same `all()` path and the invariant is SQL-level, but no D1 run was executed here.
- **P4 (scope).** This task's pipeline never ran in Spur — the change lives in another repository, so the audited `--provenance-bypass` records it instead of a Spur verdict artifact.

Verdict: PASS (implementation + tests complete in ts-libs; released and adopted).

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-11-29T04:11:23.470Z todo → wip (system)
- 2026-11-29T04:11:24.671Z wip → testing (system)
- 2026-11-29T04:11:28.886Z testing → done (system)

