---
schema_version: 1
name: "Feature verify: async launcher with stall watchdog and detached mode"
status: todo
template: issue
created_at: 2026-11-30T00:00:28.847Z
updated_at: "2026-11-30T00:15:30.669Z"

feature_id: H16
ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 4
---

## 1502. Feature verify: async launcher with stall watchdog and detached mode

### Background

`runFeatureVerification` launches the check through a synchronous seam (`packages/app/src/workflow/feature-verification-run.ts:99-109` `LaunchLike`, default `spawnSync` at `:398`) with only the 4-hour ceiling (`FEATURE_VERIFICATION_TIMEOUT_MS`, `:52`). While it blocks, nothing can notice a hung child. In `run_54c2a805` (2026-11-29) the suite hit `could not create directory of '.git/worktrees/worktree': Operation not permitted` (`.spur/run/run_54c2a805-…-feature-verification.log:203`) and then produced no further output for 38+ minutes until the operator stopped it.

**Refine corrections (2026-11-29)**
- R1 "heartbeat (`heartbeatAt` in the receipt)" → verified: owner liveness now exists (`ownerPid`/`ownerHost` and `receiptOwnerLiveness` in `feature-verification-receipt.ts`, added 2026-11-29, uncommitted at refine time). It reports a dead owner on the same host. A hung owner cannot heartbeat-fail while its event loop runs, and a hung *child* is covered by the watchdog (R2). → resolution: heartbeat dropped as `already-fixed` for the same host. The cross-host case stays `unknown` and is not worth a periodic receipt write. R4 (which existed only to justify the heartbeat) was dropped with it.
- R3 "`feature verify --detach`" → a new public flag needs explicit operator consent with design context (AGENTS.md "Public-surface consent"), which `--auto` refine cannot grant. → resolution: deferred to the operator and removed from this task's scope (see Q&A). The title still names "detached mode"; the CLI cannot rename a task, so this line records it.

### Requirements

- [ ] R1. The launcher seam becomes asynchronous: `LaunchLike` returns `Promise<LaunchResultLike>` with `status` and `signal`, and the default launcher uses `node:child_process` `spawn` with `detached: true` (own process group) writing to the same log fd.
- [ ] R2. A stall watchdog polls the log file size. When it is unchanged for `stallMs` (default `FEATURE_VERIFICATION_STALL_MS = 15 * 60_000`), it sends SIGTERM to the process group, then SIGKILL after 10s, and the receipt completes `FAIL` with `failureReason: 'STALLED'`. The message names the silent window.
- [ ] R3. Hitting the 4h ceiling also kills the process group and records `failureReason: 'TIMEOUT'`. A normal exit records no `failureReason`.
- [ ] R4. The single-live-pass guard, receipt lifecycle (RUNNING → PASS/FAIL), digest comparison and reuse paths are unchanged.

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: regression command(s), outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

- `.spur/run/run_54c2a805-c9fa-40ed-a309-aee8a10863e1-feature-verification.log:203` — the hang's last error.
- AGENTS.md "Public-surface consent" — why `--detach` is deferred.
- Related: 1500 (stage loop in the same function), 1503 (preflight catches the same root failure earlier).

### History
