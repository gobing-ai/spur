---
schema_version: 1
name: "ts-db ResourceLeaseDao: cross-process lease admission with TTL reclaim (upstream release)"
status: todo
template: feature-impl
created_at: 2026-11-29T01:27:15.199Z
updated_at: "2026-11-29T03:38:02.472Z"
feature_id: D95
priority: P2
tags:
  - ts-db
  - upstream
  - D95
estimate_hours: 5

dependencies: []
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
- [ ] R4. Release prep: lockstep ts-libs bump to 0.9.0 (`bun run bump-ver`), with a CHANGELOG section and a README section on `ResourceLeaseDao`. Publishing means pushing the tag `@gobing-ai/ts-db-v0.9.0`, which Trusted Publishing then releases; that push needs explicit operator authorization at execution time.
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

- [ ] Failure list first in `ts-libs/packages/db/tests/resource-lease-dao.test.ts`:
  - two acquires at max 1 → one admitted;
  - re-entry renews the caller's own slot;
  - an expired row is reclaimed and reported;
  - renew after loss → false;
  - double release → true then false;
  - releaseByOwner counts the rows it removes;
  - invalid max/ttl → RangeError;
  - list hides expired rows.
- [ ] Schema file + `src/index.ts` export + embedded migration `0015_resource_leases` (append, with SHA-256)
- [ ] DAO implementation
- [ ] Contention test: 8 `Bun.spawn` processes acquire `max=2` on one temp file DB; assert exactly 2 admitted and ≤2 live rows
- [ ] `bun run check` in `ts-libs/packages/db`; CHANGELOG + README
- [ ] `bun run bump-ver` to 0.9.0 + build; commit release prep. Ask the operator before pushing the tag, then record the published version in Solution.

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

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
