---
schema_version: 1
name: Fingerprint identity and a persisted supervisor ledger in SupervisorService
status: done
template: feature-impl
created_at: 2026-12-03T00:34:21.922Z
updated_at: "2026-12-04T07:23:26.461Z"
feature_id: K46
priority: P2
tags:
  - app
  - process
  - k46

estimate_hours: 8
dependencies: ["1529"]
done_forced: "false"
done_reason: unforced close
---

## 1519. Fingerprint identity and a persisted supervisor ledger in SupervisorService

### Background

Implements: R1 — The process matrix is recorded before consolidation; R2 — Every supervised entry carries a pid and start-time fingerprint; R3 — Supervised entries survive a serve crash

SupervisorService keeps entries only in memory (packages/app/src/services/supervisor-service.ts:139-194), so a member is forgotten when serve dies. The only PID-reuse-safe identity, ProcessFingerprint (packages/app/src/services/process-identity.ts:94), has one consumer (guest-lease-renewer.ts) that G81 task 1512 deletes; this task makes SupervisorService its consumer, so 1512 must keep process-identity.ts.

Design: docs/design/project-switcher.md §15 (K46, proposed); eval report .spur/run/5a5ebee3-d663-4d63-93c6-43a468a80e5b-idea-eval-report.md.

**Refine corrections (2026-12-02)**

- Citations corrected:
  - In `process-identity.ts`, `ProcessFingerprint` is the type at `:35` (not `:94`), `createPsProcessIdentityReader` is at `:72` and `sameProcess` at `:96`.
  - The in-memory map is `supervisor-service.ts:148`; `start()` is at `:194`.
- It has two current consumers, not one: `guest-lease-renewer.ts:15` and `apps/cli/src/commands/agent/join.ts:3-4`, plus the `packages/app/src/index.ts:895-901` re-exports. G81 task 1512 deletes both consumers but already preserves the file, its exports and its tests (1512 R1, Q&A).
- Ledger location derived: the supervisor is built with `configDir: ${cwd}/.spur/agents` (`apps/server/src/context.ts:770-774`), so the project root is `dirname(dirname(configDir))`. This is the same derivation already at `supervisor-service.ts:208`.
- Design defect fixed: "owner fingerprint dead ⇒ orphan" is right for `member` entries, whose owner is the serve hosting SupervisorService. It is wrong for `project-server` entries. One of their three spawners is the short-lived `spur projects start` CLI (`apps/cli/src/commands/projects.ts:483`); the others are `apps/server/src/modules/health/index.ts:532` and `apps/cli/src/commands/self/serve.ts:145`. Its owner is dead within seconds by design (§9 detached lifetime), so the rule would make every CLI-started project server an orphan. R1/R4 now record the owner only for long-lived spawners (serve/hub). A CLI-started server records `ownerPid: null` (detached by intent) and is orphaned only when its project is unregistered or its port is held by another fingerprint. This still satisfies feature R4, whose fixture kills a serve-started server's owning parent (Q&A).
- §15 matrix drift was found during audit, for R5 to fix: `project-process.ts:27` is blank (lsof is at `:86`); `project-registry.ts:110` is an option comment (the clean sweep is at `:559-623`); `process-identity.ts:94` should be `:35`/`:96`; `supervisor-service.ts:191` should be `:194`.
- Environment: the working tree carries an uncommitted ts-libs 0.9.0 bump (task 1528) that does not boot (`packages/app/src/workflow/decide.ts:1` imports the removed `DecisionTimeoutError`). Start from a tree clean of other tasks' changes, with `bun run apps/cli/src/index.ts --help` exiting 0.

### Requirements

- [x] R1. Each supervised entry records `{kind, id, pid, startedAt, ownerPid, ownerStartedAt, startedBy}`. Fingerprints are read through `createPsProcessIdentityReader`, and `kind` is `'project-server' | 'member'`. `ownerPid`/`ownerStartedAt` are the long-lived spawner (the serve hosting the supervisor, or the serve/hub that started a project server); a spawner that exits by design (`spur projects start` CLI) records them as `null`. `SupervisorService.start()` records a `member` entry once the child pid is known. `SupervisorService.register(entry)` and `unregister(kind, id)` are exposed for external spawn sites (used by 1520).
- [x] R2. Entries persist to `<project>/.spur/run/supervised.json` through an atomic temp-file-plus-rename write. A clean exit or `stop()` removes the entry. A missing or corrupt ledger reads as empty and logs one warning.
- [x] R3. Liveness uses only `sameProcess()`. A live pid with a different `startedAt` is reported as not this entry.
- [x] R4. On construction, SupervisorService loads the ledger and classifies each entry. A `member` is orphaned when its own fingerprint is live and its owner fingerprint is dead. A `project-server` is orphaned when its own fingerprint is live and either its non-null owner fingerprint is dead, or its project is no longer registered, or its registry port is held by a different fingerprint. A `null`-owner entry is never orphaned by the owner rule. Dead-self entries are pruned.
- [x] R5. The §15 matrix and decisions 2 and 5 in `docs/design/project-switcher.md` are re-checked against the tree and corrected: the drift listed in Background, and the project-server ownership rule.

### Acceptance Criteria

- [x] AC1 — The process matrix is recorded before consolidation (req: R5)
  Given the current tree, when §15 is re-checked, then every matrix `path:line` points at the cited behaviour and decisions 2/5 state the per-kind orphan rule. Evidence: diff of `docs/design/project-switcher.md` plus spot-check output recorded in Solution.
- [x] AC2 — Every supervised entry carries a pid and start-time fingerprint (req: R1, R3)
  Given a started member, when the ledger is read, then the entry has pid, startedAt, ownerPid and ownerStartedAt. Given a recorded entry whose pid is reused by another process with a different start time, when liveness is checked, then it is not alive. Test: `packages/app/tests/services/supervisor-service.test.ts` (fake `ProcessIdentityReader`).
- [x] AC3 — Supervised entries survive a serve crash (req: R2, R4)
  Given a ledger written by a supervisor whose owner fingerprint is now dead and whose member fingerprint is live, when a new SupervisorService is constructed for that project, then the member is reported orphaned. A torn or corrupt ledger reads as empty with one warning. A project-server entry whose project is still registered and holds its port is not orphaned. Test: `packages/app/tests/services/supervisor-service.test.ts` (temp project dir).

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T04:36:47.288Z

- **Who owns a project server?** The long-lived spawner (the serve/hub at `apps/server/src/modules/health/index.ts:532` or `self/serve.ts:145`). The CLI spawner (`projects.ts:483`) exits by design (§9), so it records a `null` owner. Otherwise `projects clean` would kill every healthy CLI-started server. Registry ownership (unregistered project, or port taken by another fingerprint) applies to every project server. Rejected: a pure registry rule, because a serve-started server whose hub was SIGKILLed would never be swept, failing feature R4.
- **New supervisor module or DB table?** No. The ledger is a file next to the project's other `.spur/run` state, because serve may run without owning a DB.
- **`process-identity.ts` vs 1512:** 1512 already preserves it, so neither task needs to run first.

### Design

Chosen: extend SupervisorService with a small ledger module `packages/app/src/services/supervisor-ledger.ts`, which provides read, atomic write and classify. It reuses `process-identity.ts` (`createPsProcessIdentityReader`, `sameProcess`). The ledger path is `join(dirname(dirname(configDir)), '.spur/run/supervised.json')`. SupervisorService takes an optional `identityReader` so tests can inject fingerprints. Registry checks for `project-server` entries go through an optional `isRegisteredHolder(id, fingerprint)` callback. Without one (a serve with no registry), only the owner rule applies.

Rejected:
- A new ProcessSupervisor module (a second supervisor).
- A DB table.
- An owner rule that treats the exiting CLI spawner as the owner (§9 detached lifetime).

Invariants:
- Spawn mechanics and `process.*` events are unchanged; the ledger is bookkeeping only.
- Nothing is signalled in this task. 1521 owns termination.

### Plan

1. Step 0: start from a clean tree with a booting CLI. Write the failure cases as tests first: pid reuse, torn ledger write, owner dead with child alive, ledger missing or corrupt, `null`-owner project server still registered (not orphaned), serve-owned project server whose owner died (orphaned).
2. Add `supervisor-ledger.ts` (types, atomic write, read, classify) (R1, R2, R3).
3. Record fingerprints in `start()`; add `register`/`unregister`; remove the entry on exit and in `stop()` (R1, R2).
4. Load and classify on construction (R4).
5. Re-check and correct the §15 matrix and decisions 2/5 (R5).
6. Run `(cd packages/app && bun test tests/services/supervisor-service.test.ts tests/services/process-identity.test.ts)`, then `bun run spur-check`.

### Solution

1. Added `packages/app/src/services/supervisor-ledger.ts` with `SupervisedEntryKind`, `SupervisedEntry`, `ClassifiedLedger`, `readSupervisorLedger`, `writeSupervisorLedger`, and `classifySupervisorLedger`, and re-exported them from `packages/app/src/index.ts`.
2. Updated `packages/app/src/services/supervisor-service.ts` with `identityReader`, `isRegisteredHolder`, `warn` options, startup ledger classification (`orphanedEntries()`), `register()`, `unregister()`, `start()` fingerprint recording, and `stop()`/normal-exit removal.
3. Updated `docs/design/project-switcher.md` §15 matrix citations and Decisions 2 & 5 per-kind ownership rule.
4. Added K46 1519 tests in `packages/app/tests/services/supervisor-service.test.ts` and verified 44/44 tests in `supervisor-service.test.ts` + `process-identity.test.ts`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/services/supervisor-ledger.ts:16-24` (entry shape), `packages/app/src/services/supervisor-service.ts:225-235` (register), `packages/app/src/services/supervisor-service.ts:237-246` (unregister), `packages/app/src/services/supervisor-service.ts:398-410` (start() records member) |
| R2 | MET | `packages/app/src/services/supervisor-ledger.ts:70-88` (temp+rename), `packages/app/src/services/supervisor-ledger.ts:48-67` (missing/corrupt → []+warn), `packages/app/src/services/supervisor-service.ts:436-439` (normal exit unregister), `packages/app/src/services/supervisor-service.ts:516` (stop unregister); test `packages/app/tests/services/supervisor-ledger.test.ts:18` |
| R3 | MET | `packages/app/src/services/supervisor-ledger.ts:107-112` (sameProcess only; reused pid pruned) |
| R4 | MET | `packages/app/src/services/supervisor-ledger.ts:97-132` (per-kind classify), `packages/app/src/services/supervisor-service.ts:206-215` (load+classify on construct); port-holder rule now applied by the registry callback `packages/app/src/services/project-registry.ts:654-660` (verify fix pass, test `packages/app/tests/services/project-registry.test.ts:1205`) |
| R5 | MET | `docs/design/project-switcher.md:464-505` (§15 matrix, per-kind owner rule incl. null owner at 485-497) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R1 — The process matrix is recorded before consolidation | MET | command | `rg -n "^## 15 |
| R2 — Every supervised entry carries a pid and start-time fingerprint | MET | test | `packages/app/tests/services/supervisor-service.test.ts:901` (bun test supervisor-service.test.ts: pass) |
| R3 — Supervised entries survive a serve crash | MET | test | `packages/app/tests/services/supervisor-service.test.ts:943`, `packages/app/tests/services/supervisor-ledger.test.ts:48` (pass) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature K46 (R1–R3); `docs/design/project-switcher.md` §9, §15; plan `docs/plans/2026-12-02-capability-convergence-simplification.md` C5.
- Successors: 1520, 1521. Related: G81 1512 (preserves `process-identity.ts`).

### History

- 2026-12-03T21:34:52.320Z todo → wip (system)
- 2026-12-03T22:27:24.104Z wip → testing (system)
- 2026-12-03T22:27:26.404Z testing → done (system)

