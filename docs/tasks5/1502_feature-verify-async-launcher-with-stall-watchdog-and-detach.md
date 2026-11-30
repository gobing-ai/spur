---
schema_version: 1
name: "Feature verify: async launcher with stall watchdog and detached mode"
status: done
template: issue
created_at: 2026-11-30T00:00:28.847Z
updated_at: "2026-11-30T16:04:31.581Z"

feature_id: H16
ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 4
done_forced: "false"
done_reason: unforced close
---

## 1502. Feature verify: async launcher with stall watchdog and detached mode

### Background

`runFeatureVerification` launches the check through a synchronous seam (`packages/app/src/workflow/feature-verification-run.ts:99-109` `LaunchLike`, default `spawnSync` at `:398`) with only the 4-hour ceiling (`FEATURE_VERIFICATION_TIMEOUT_MS`, `:52`). While it blocks, nothing can notice a hung child. In `run_54c2a805` (2026-11-29) the suite hit `could not create directory of '.git/worktrees/worktree': Operation not permitted` (`.spur/run/run_54c2a805-…-feature-verification.log:203`) and then produced no further output for 38+ minutes until the operator stopped it.

**Refine corrections (2026-11-29)**
- R1 "heartbeat (`heartbeatAt` in the receipt)" → verified: owner liveness now exists (`ownerPid`/`ownerHost` and `receiptOwnerLiveness` in `feature-verification-receipt.ts`, added 2026-11-29, uncommitted at refine time). It reports a dead owner on the same host. A hung owner cannot heartbeat-fail while its event loop runs, and a hung *child* is covered by the watchdog (R2). → resolution: heartbeat dropped as `already-fixed` for the same host. The cross-host case stays `unknown` and is not worth a periodic receipt write. R4 (which existed only to justify the heartbeat) was dropped with it.
- R3 "`feature verify --detach`" → a new public flag needs explicit operator consent with design context (AGENTS.md "Public-surface consent"), which `--auto` refine cannot grant. → resolution: deferred to the operator and removed from this task's scope (see Q&A). The title still names "detached mode"; the CLI cannot rename a task, so this line records it.

### Requirements

- [x] R1. The launcher seam becomes asynchronous: `LaunchLike` returns `Promise<LaunchResultLike>` with `status` and `signal`, and the default launcher uses `node:child_process` `spawn` with `detached: true` (own process group) writing to the same log fd.
- [x] R2. A stall watchdog polls the log file size. When it is unchanged for `stallMs` (default `FEATURE_VERIFICATION_STALL_MS = 15 * 60_000`), it sends SIGTERM to the process group, then SIGKILL after 10s, and the receipt completes `FAIL` with `failureReason: 'STALLED'`. The message names the silent window.
- [x] R3. Hitting the 4h ceiling also kills the process group and records `failureReason: 'TIMEOUT'`. A normal exit records no `failureReason`.
- [x] R4. The single-live-pass guard, receipt lifecycle (RUNNING → PASS/FAIL), digest comparison and reuse paths are unchanged.

Out of scope: `feature verify --detach` (deferred, needs operator consent); a heartbeat field; a configurable stall window in `spur` config (the `stallMs` input exists for tests only).

### Acceptance Criteria

```gherkin
Scenario: AC1 — A silent child is killed and recorded STALLED (req: R1, R2)
  Given a check command that prints once and then sleeps longer than stallMs
  When feature verify runs with a small stallMs
  Then the child's process group is terminated, the receipt is FAIL with failureReason STALLED, and the message names the window

Scenario: AC2 — A child that keeps writing is not killed (req: R2)
  Given a check command that writes a line every stallMs/4 for 2×stallMs and then exits 0
  When feature verify runs
  Then the receipt is PASS with no failureReason

Scenario: AC3 — The ceiling records TIMEOUT (req: R3)
  Given a launcher whose child exceeds the timeout
  When feature verify runs with a small timeout
  Then the process group is killed and the receipt is FAIL with failureReason TIMEOUT

Scenario: AC4 — Existing lifecycle tests still pass on the async seam (req: R4)
  Given the existing feature-verification-run test suite
  When it runs against the async LaunchLike
  Then every existing case passes unchanged except for the launcher stub's return type
```

### Q&A

<!-- Clarifications and triage decisions. Keep empty if none. -->

#### Q&A entry — 2026-11-30T00:15:30.005Z

- Deferred (refine 2026-11-29, owner: operator): `feature verify --detach` is a new public flag and needs public-surface consent with design context (AGENTS.md). Removed from scope; file a follow-up under H16 if approved.
- Closed: heartbeat field → dropped; same-host owner liveness (`receiptOwnerLiveness`) already detects a dead owner, and the watchdog detects a hung child.
- Closed: stall window → 15 minutes (constant). The `stallMs` input exists for tests only; there is no config key.

### Design

**What:** async launcher + log-silence watchdog. **Why:** a hung suite blocks for up to 4h with no signal. **Where:** `packages/app/src/workflow/feature-verification-run.ts` (seam, default launcher, watchdog), `packages/app/src/workflow/feature-verification-receipt.ts` (optional `failureReason`), `docs/design/workflow-execution-economy.md`.

**Frozen names:** `export const FEATURE_VERIFICATION_STALL_MS = 15 * 60_000;` `LaunchLike = (command, args, options: { cwd; stdio; timeout: number; stallMs: number; logPath: string }) => Promise<LaunchResultLike>`; `LaunchResultLike { status?: number | null; signal?: NodeJS.Signals | null; failureReason?: 'STALLED' | 'TIMEOUT' }`; input `FeatureVerificationRunInput.stallMs?: number`; receipt field `failureReason?: 'STALLED' | 'TIMEOUT'` (optional, parser-validated, schema stays v1).

**Algorithm (default launcher):** `spawn(command, args, { cwd, stdio, detached: true })`. Every `min(30_000, stallMs / 4)` ms, `stat(logPath).size`; if it grew, reset `lastGrowthAt`. If `now - lastGrowthAt >= stallMs` → `kill(-pid, 'SIGTERM')`, then `kill(-pid, 'SIGKILL')` after 10s if still alive → resolve `{ status: null, failureReason: 'STALLED' }`. The same kill path runs at `timeout` → `'TIMEOUT'`. Clear timers on `exit`. Do not call `child.unref()`: the verifier must wait.

**Why 15 minutes:** the longest silent link today is the typecheck (about 1–2 minutes); the `dots` reporter writes continuously during tests.

**Anti-patterns:** do not pipe child output through JS (keep the fd, so a large log costs nothing); do not poll the receipt; do not kill by bare pid (kills the npm/bun wrapper and leaves the grandchildren); do not add a CLI flag or config key.

**Caveat:** `detached: true` means a SIGKILLed verifier leaves the child group running. That is already true with `spawnSync` today; owner liveness then reports the orphan.

**Concurrency:** 1500 adds a per-stage loop in the same function; it must call this seam. Rebase onto whichever lands first.

**Deferred decision:** `--detach` needs the operator's public-surface consent (owner: operator). If approved, file it as a follow-up under H16 that builds on this seam.

### Plan

1. Write the failing tests first (`packages/app/tests/workflow/feature-verification-run.test.ts`): AC1 and AC2 with real short-lived `bun -e` children and a small `stallMs`; AC3 with a small timeout.
2. Make `LaunchLike` async and adapt the call site and existing stubs (R1, AC4).
3. Implement the default spawn launcher with the process-group watchdog (R2, R3).
4. Add `failureReason` to the receipt type, parser and `complete()` path; update the design doc (R2, R3).
5. Verify: focused app tests, `bun run spur-check`.

### Root Cause

The default launcher is `spawnSync` (`feature-verification-run.ts:398`), which blocks the verifier's event loop for the child's whole lifetime, so no timer can observe the log. Only the 4h `timeout` option (`:538`) bounds a hang.

### Solution

| File | Lines | Change |
| --- | --- | --- |
| `packages/app/src/workflow/feature-verification-receipt.ts` | 138, 255, 280, 377 | Added optional `failureReason?: 'STALLED' \| 'TIMEOUT'` to `FeatureVerificationReceipt`, `CompleteFeatureReceiptOptions`, `completeFeatureVerificationReceipt`, and `parseFeatureVerificationReceipt`. |
| `packages/app/src/workflow/feature-verification-run.ts` | 56, 104-116, 166-168, 466-548, 616-718 | Converted `LaunchLike` to async, added `FEATURE_VERIFICATION_STALL_MS`, implemented `defaultSpawnLauncher` with `detached: true`, log-size stall watchdog (`SIGTERM` → `SIGKILL` to `-pid`), and timeout ceiling, and propagated `failureReason` to the receipt and message. |
| `docs/design/workflow-execution-economy.md` | 354 | Documented optional `failureReason` (`STALLED` \| `TIMEOUT`) in `feature-verification-receipt/v1`. |
| `packages/app/tests/workflow/feature-verification-run.test.ts` | 67, 602, 645, 684, 698-756 | Updated `launch:` stubs to async and added AC1–AC3 tests for `STALLED`, active log growth, and `TIMEOUT`. |

#### Forced verification repair — 2026-11-30

`packages/app/src/workflow/feature-verification-run.ts:506` retains the SIGKILL escalation while descendants remain alive after the process-group leader exits, and waits for cleanup rather than unreferencing its timer. `packages/app/tests/workflow/feature-verification-run.test.ts:699` runs a real shell leader and SIGTERM-resistant grandchild. The regression failed before the fix (grandchild still alive after the grace period) and passes afterward. All 34 feature-verification-run tests pass; commit `0c627f8a1`. Reproducible proof: named origin Spur local evidence `.spur/run/h16-verification/h16-watchdog-green.junit.xml` line 1; red/green logs remain under `.spur/`.

The remaining composite ceiling was repaired in commit `80f658656` after rebasing onto the current main tree. `packages/app/src/workflow/feature-verification-run.ts:692` establishes one pass deadline, and `packages/app/src/workflow/feature-verification-run.ts:714` gives each launched stage only the remaining budget (no launch after exhaustion). `packages/app/tests/workflow/feature-verification-run.test.ts:699` drives two real half-second stages against one 750ms budget: it incorrectly returned PASS before the fix and returns FAIL/TIMEOUT afterward. All 35 feature-run cases pass. App and CLI typechecks and changed-file Biome pass. Red/green proof: Spur local evidence `.spur/run/h16-verification/composite-timeout-red.log` and `.spur/run/h16-verification/feature-run-final.junit.xml` line 1.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/workflow/feature-verification-run.ts:474` uses asynchronous detached spawn; real launcher/receipt integration and all 35 feature-run tests pass. |
| R2 | MET | `packages/app/src/workflow/feature-verification-run.ts:506` retains the SIGKILL escalation after leader exit. `packages/app/tests/workflow/feature-verification-run.test.ts:719` failed before the fix and passes with a real SIGTERM-resistant grandchild; all 35 feature-run tests pass. |
| R3 | MET | `packages/app/src/workflow/feature-verification-run.ts:692` establishes a shared deadline; line 714 refuses to launch after exhaustion and passes only remainingMs to each stage. `packages/app/tests/workflow/feature-verification-run.test.ts:699` failed before the fix (two 500ms stages incorrectly PASSed a 750ms ceiling), then passed with FAIL/TIMEOUT; all 35 feature-run tests pass. Individual timeout/kill remains proven at `packages/app/tests/workflow/feature-verification-run.test.ts:787`. Commit 80f658656. |
| R4 | MET | `packages/app/tests/workflow/feature-verification-run.test.ts:94` and lines 271,585 execute lifecycle, whole-pass reuse and stage reuse on the asynchronous seam. All 35 pass; fresh CLI verify tests also pass. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/src/workflow/feature-verification-run.ts:506` retains the SIGKILL escalation after leader exit. `packages/app/tests/workflow/feature-verification-run.test.ts:719` failed before the fix and passes with a real SIGTERM-resistant grandchild; all 35 feature-run tests pass. |
| AC2 | MET | test | `packages/app/src/workflow/feature-verification-run.ts:506` retains the SIGKILL escalation after leader exit. `packages/app/tests/workflow/feature-verification-run.test.ts:719` failed before the fix and passes with a real SIGTERM-resistant grandchild; all 35 feature-run tests pass. |
| AC3 | MET | test | `packages/app/src/workflow/feature-verification-run.ts:692` establishes a shared deadline; line 714 refuses to launch after exhaustion and passes only remainingMs to each stage. `packages/app/tests/workflow/feature-verification-run.test.ts:699` failed before the fix (two 500ms stages incorrectly PASSed a 750ms ceiling), then passed with FAIL/TIMEOUT; all 35 feature-run tests pass. Individual timeout/kill remains proven at `packages/app/tests/workflow/feature-verification-run.test.ts:787`. Commit 80f658656. |
| AC4 | MET | test | `packages/app/tests/workflow/feature-verification-run.test.ts:94` and lines 271,585 execute lifecycle, whole-pass reuse and stage reuse on the asynchronous seam. All 35 pass; fresh CLI verify tests also pass. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- `.spur/run/run_54c2a805-c9fa-40ed-a309-aee8a10863e1-feature-verification.log:203` — the hang's last error.
- AGENTS.md "Public-surface consent" — why `--detach` is deferred.
- Related: 1500 (stage loop in the same function), 1503 (preflight catches the same root failure earlier).

### History

- 2026-11-30T00:33:33.426Z todo → wip (system)
- 2026-11-30T00:35:48.594Z wip → testing (system)
- 2026-11-30T00:35:50.918Z testing → done (system)

