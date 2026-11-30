---
schema_version: 1
name: "Gate: environment preflight before the feature suite"
status: done
template: issue
created_at: 2026-11-30T00:00:29.888Z
updated_at: "2026-11-30T08:22:36.439Z"

feature_id: H16
ac_altitude: task-local
ac_numbering: task-local
priority: P3
estimate_hours: 2
done_forced: "false"
done_reason: unforced close
---

## 1503. Gate: environment preflight before the feature suite

### Background

The suite needs host capabilities that a sandboxed or read-only checkout can lack, and today a missing one surfaces deep in the run. In `run_54c2a805` (2026-11-29, a sandboxed agent session), the `test` link reported `fixture git init failed: … cannot copy '…/git-core/templates/hooks/commit-msg.sample' to '…/apps/cli/tests/.tmp-feature-inv-sync-…/.git/hooks/commit-msg.sample': Operation not permitted` (`.spur/run/run_54c2a805-…-feature-verification.log:164`) and `fatal: could not create directory of '.git/worktrees/worktree': Operation not permitted` from `packages/app/tests/workflow/pipeline-eval.test.ts:323` (`:203`), several minutes after launch. The run then hung (handled by 1502).

**Refine corrections (2026-11-29)**
- R1 "write .spur/spur.db" → a write probe against the live project database contends with the server writer, which is exactly the failure 1504 investigates. → resolution: probe that a temporary file can be created and removed in `.spur/`, not a database write.
- R1 probe list was incomplete → verified: the same log shows `git init` failing to copy hook templates into a fixture under the repo (`:164`), separate from the worktree failure. → resolution: added a fixture `git init` probe.
- Scope note: the sandboxed agent session is not a supported gate host. The value is turning a mid-suite failure plus hang into a seconds-long, named failure. The preflight does not make the suite pass in a sandbox.
- R3 (evidence) was moved to Background.

### Requirements

- [x] R1. A preflight runs as the first step of `check-feature` and probes, each with cleanup: (a) `git worktree add --detach <tmp> HEAD` then `git worktree remove --force <tmp>`; (b) `git init` of a temporary directory under `apps/cli/tests/` (hook-template copy); (c) create and remove a temporary file under `.spur/`; (d) spawn `bun --version`.
- [x] R2. A failed probe exits non-zero within seconds with one line per failure: `gate preflight: <capability> unavailable — <OS error>`, and no later step runs.
- [x] R3. All probes pass → one line `gate preflight: ok (<n> probes, <ms>ms)` and exit 0. Probe artifacts are removed on both paths, including after a failed probe.

Out of scope: the per-task gate (`spur-check`); sandbox configuration; making tests tolerate a missing capability.

### Acceptance Criteria

```gherkin
Scenario: AC1 — A blocked worktree directory fails preflight by name (req: R1, R2)
  Given a fixture repository whose .git/worktrees cannot be created
  When the preflight runs
  Then it exits non-zero within seconds with "gate preflight: git worktree unavailable" and the OS error

Scenario: AC2 — A healthy host passes and leaves nothing behind (req: R3)
  Given a writable fixture repository
  When the preflight runs
  Then it prints "gate preflight: ok", exits 0, and git worktree list, the tests directory and .spur/ show no probe leftovers

Scenario: AC3 — Cleanup runs after a failed probe (req: R3)
  Given the worktree probe succeeds and the .spur probe fails
  When the preflight runs
  Then the probe worktree is removed and the exit code is non-zero
```

### Q&A

<!-- Clarifications and triage decisions. Keep empty if none. -->

#### Q&A entry — 2026-11-30T00:15:35.001Z

- Closed (refine 2026-11-29): probe `.spur/` writability with a temporary file, never a `spur.db` write (avoids the 1504 contention).
- Closed: scope → `check-feature` only; the per-task gate is unchanged.

### Design

**What:** a seconds-long capability preflight before the feature suite. **Why:** missing host capabilities fail minutes in and can hang. **Where:** new `scripts/commands/gate-preflight.ts`, registered in `scripts/spur-dev.ts` (the `script-contract-check` map entry at `:70` is the pattern), inserted as the first link of `package.json` `spur-check-feature` (or the first composite step if 1500 has landed).

**Placement:** the probe list is this repo's suite contract (which fixtures need worktrees and hook copies), so it is repo policy under ADR-130 `scripts/commands`, not product behavior in `packages/app`.

**Frozen names:** subcommand `gate-preflight`; failure line `gate preflight: <capability> unavailable — <error>` with capabilities `git worktree`, `fixture git init`, `.spur write`, `child spawn`; success line `gate preflight: ok (<n> probes, <ms>ms)`.

**Algorithm:** run the probes in order with `Bun.spawnSync` / `node:fs`, each with a 10s timeout. Record failures and keep probing (all failures reported at once). Cleanup is in `finally` per probe. Exit 1 if any probe failed.

**Anti-patterns:** do not write to `.spur/spur.db`; do not skip tests based on the preflight; do not leave a registered worktree behind (always `git worktree remove --force` plus `git worktree prune` on failure); no CLI flag.

### Plan

1. Write the failing tests first (`scripts/commands/gate-preflight.test.ts`, temporary fixture repos): AC1 (make `.git/worktrees` an unwritable file), AC2, AC3.
2. Implement `gate-preflight.ts` and the `spur-dev.ts` registration (R1–R3).
3. Prepend `bun scripts/spur-dev.ts gate-preflight &&` to `spur-check-feature` (R1).
4. Verify: focused script tests, `bun run spur-check`, and `bun scripts/spur-dev.ts gate-preflight` timing on a normal host.

### Root Cause

`check-feature` starts with lint and typecheck and reaches the fixtures that need `.git/worktrees` and hook-template copies only inside the `test` link (`package.json` `spur-check-feature`; `pipeline-eval.test.ts:323`). No earlier step checks those capabilities.

### Solution

| File | Lines | Change |
| --- | --- | --- |
| `scripts/commands/gate-preflight.ts` | 1-109 | Added capability preflight probing `git worktree`, `fixture git init`, `.spur write` (temp file, never `spur.db`), and `child spawn`, with `finally` cleanup. |
| `scripts/spur-dev.ts` | 75 | Registered `'gate-preflight': 'gate-preflight.ts'` in `DELEGATED`. |
| `.spur/config.yaml` | 170, 180 | Added `gate-preflight` action and prepended it as the first step of `check-feature`. |
| `scripts/commands/gate-preflight.test.ts` | 1-62 | Added AC1–AC3 tests over temporary fixture repos. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `scripts/commands/gate-preflight.ts:90` probes worktree, fixture git init, .spur write and child spawn with cleanup; fresh script suites: 6 pass, 0 fail. Real feature gate preflight also passed all four probes. |
| R2 | MET | `scripts/commands/gate-preflight.test.ts:28` blocks .git/worktrees and asserts named nonzero failure. Fresh script suites: 6 pass. |
| R3 | MET | `scripts/commands/gate-preflight.test.ts:38` verifies clean worktree/tests/.spur after success and line 50 checks cleanup after later failure. Fresh script suites: 6 pass. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `scripts/commands/gate-preflight.test.ts:28` blocks .git/worktrees and asserts named nonzero failure. Fresh script suites: 6 pass. |
| AC2 | MET | test | `scripts/commands/gate-preflight.test.ts:38` verifies clean worktree/tests/.spur after success and line 50 checks cleanup after later failure. Fresh script suites: 6 pass. |
| AC3 | MET | test | `scripts/commands/gate-preflight.test.ts:38` verifies clean worktree/tests/.spur after success and line 50 checks cleanup after later failure. Fresh script suites: 6 pass. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- `.spur/run/run_54c2a805-c9fa-40ed-a309-aee8a10863e1-feature-verification.log:164,203` — both capability failures.
- `scripts/spur-dev.ts:70` — subcommand registration pattern.
- Related: 1502 (stall watchdog for the hang that followed), 1504 (why the probe avoids the database).

### History

- 2026-11-30T00:36:49.872Z todo → wip (system)
- 2026-11-30T00:37:56.422Z wip → testing (system)
- 2026-11-30T00:37:58.727Z testing → done (system)

