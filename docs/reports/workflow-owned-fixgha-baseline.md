---
kind: report
title: D69 fixgha parity and measured baseline
status: frozen
created_at: 2026-12-20
feature: D69
task: 1646
related: [D69, 1646, 1647, 1648, 1649, D67, D68]
tags: [fixgha, baseline, parity]
---

# D69 fixgha parity and measured baseline

Task 1646 (R1/R2/R3) freezes the current standalone GitHub Actions repair behaviour **before** any
migration. The scope authority is [workflow-owned-fixgha.md](../design/workflow-owned-fixgha.md) §1
and §5; this report is the pinned fixture matrix, the measured baseline, and the operation/permission
map the downstream tasks (1647, 1648, 1649) consume.

## 0. Provenance (pinned identities)

| Item | Value |
| --- | --- |
| Baseline commit | `917cbbd7dd9fdb78f07261cac0c3461718809002` (`main`, 2026-12-20) |
| Worktree | `../spur-new-runall-d69-c4a9` (branch `sp/runall-d69-c4a9`) |
| Bun | 1.4.3 |
| Git | 2.55.0 |
| gh (installed, local help only — no external call) | 2.106.1 (2026-12-03) |
| Legacy surface under test | `plugins/sp/commands/dev-fixgha.md` (sha256 `d791386936851a1dcce4022fe2845363628d2cf8b1cf162256218176a5b5b576`) |
| Fixture matrix | `plugins/sp/tests/fixtures/d69-fixgha-fixtures.json` (sha256 `7fbc834d5fd2db4046772adb85c294abffb4a04e545434297bef55e63ff55c33`) |
| Fake gh transport | `plugins/sp/tests/fixtures/d69-fake-gh.ts` (committed sha256 `5cafa334f8e01c9e343f2a6a9672d3967777975d732f3aa65a22563d11c2aced`) |
| Model / runner identity | Host session model `deepseek/deepseek-v4.1-flash` — the deterministic fixtures make **0 model calls** |
| Lockfile config | `bun install --frozen-lockfile --ignore-scripts`; `bun run bundle:config` run once |

Measurements this environment cannot read are written as **`unavailable`** with the reason; they are
never reported as zero.

## 1. Parity matrix (R1) — frozen behaviour of the legacy direct entry point

The legacy surface is one model-driven command (`plugins/sp/commands/dev-fixgha.md`, `role: coder`,
`allowed-tools: Bash, Read, Write, Edit, Grep, Glob`), issued as seven prose stages. Only the `gh` and
`git` invocations it names have deterministic output; everything else is agent prose.

| # | Surface | Frozen behaviour (source) | Class |
| --- | --- | --- | --- |
| 1 | Flags | `<context>` free text/identifier, `--max-retry <n>` (default 3), `--no-push` — `plugins/sp/commands/dev-fixgha.md:16-24` | prose + flag table |
| 2 | Preflight | `gh auth status` must pass; resolve repo via `gh repo view --json nameWithOwner`, current branch, HEAD; working tree must have no unrelated changes — `:36-39` | **gh** + **git** (`git status --porcelain`) |
| 3 | Scope selectors | run ID/URL → `gh run view <id> --json …` (`:43`); PR number → `gh pr checks <n> --json name,state,link,workflow` (`:44`); workflow name/file → `gh run list --workflow <wf> --branch <branch> --limit 10 --json …`; otherwise `gh run list --branch <branch> --limit 30 --json …` keeping the **latest** run per workflow whose `conclusion` is `failure`/`startup_failure`/`timed_out` (`:49-51`) | **gh** (selection rule prose) |
| 4 | Static issues | `actionlint` over `.github/workflows/` when on `PATH` — `:52-53` | optional CLI |
| 5 | Diagnosis classes | Code / Workflow / Environment / Transient / External table — `:57-64`; `gh run view <id> --log-failed` bounded to tail per failed step (`:54`) | **gh** + prose classification |
| 6 | Transient action | `gh run rerun <id> --failed` once; re-classify on repeat — `:62` | **gh remote mutation, unguarded by `--no-push`** (defect, F10) |
| 7 | Local gate | after fix, run project gate (`bun run check` or equivalent); if red, `/sp:dev-fixall "<gate-command>"` before continuing — `:65-69` | prose + existing fixall command |
| 8 | Commit | gitmsg procedure (`dev-operations.md` §9), one conventional commit per iteration, hooks enabled, body names addressed run IDs — `:70-74` | prose + **git** |
| 9 | Push | `git push` (set upstream if missing; on rejection `pull --rebase` then retry — never force); `--no-push` skips this whole stage — `:76-78` | **git** |
| 10 | Remote verify | `gh run list --commit <sha> --json databaseId,workflowName,status,conclusion`, brief poll, then `gh run watch <id> --exit-status` for each in-scope workflow; repeat until all green or `--max-retry` — `:78-81` | **gh** (unbounded watch, SHA not compared — defects F04/F12) |
| 11 | Report | one table (workflow · run ID · class · root cause · fix · commit · final status) + External/unfixed list — `:83-84` | prose |
| 12 | Auth / permissions | operator invocation is the authorization to edit `.github/workflows/` only; no secrets mutation, no force-push, no skipping/weakening jobs or tests (forbidden shortcuts `:65-68`) — `:13-15,65-68` | prose authorization boundary |
| 13 | Multi-writer safety | "one writer per tree" preflight stop — `:37-39` | prose + **git** probe |
| 14 | No new public CLI verb | `spur` noun/verb surface untouched; `fixgha-pipeline.yaml` does not exist yet (`config/workflows/` has `verify-pipeline.yaml` only) | observation |

**Known unsafe deviations labelled by this baseline (do not enshrine):**

- **D1 — `--no-push` does not cover the transient rerun.** `--no-push` is honored only in stage 6
  (`:76`); the stage-3 `gh run rerun <id> --failed` (`:62`) still issues a remote mutation (F10).
- **D2 — pushed SHA is never compared with the run's `headSha`.** Stage 6 trusts `gh run list
  --commit <sha>` and requests only `databaseId,workflowName,status,conclusion` (`:78`) — the
  response carries no SHA at all (F04).
- **D3 — expected workflow set is not frozen.** Scope is whatever `gh run list` discovers; a missing
  or vanished workflow reads as green (F03, F16).
- **D4 — workflow identity keyed by display name.** Latest-per-workflow collapses distinct
  `workflowDatabaseId`s that share a name (F06).
- **D5 — attempt identity dropped.** The stage-2 `gh run view --json` field list omits `attempt`
  (F05), so a stale attempt is indistinguishable from the current one.
- **D6 — PR check identity is not SHA-bound.** `gh pr checks --json name,state,link,workflow` has no
  `headSha`; fork/synthetic-merge runs produce two candidate head SHAs for the same PR (F07).
- **D7 — rejected push auto-rebase without re-gate.** `:77` prescribes `pull --rebase` then retry;
  the local gate proof is not re-established after the rebase (F09).
- **D8 — unbounded remote watch.** `gh run watch --exit-status` (`:79`) has no timeout flag in
  installed gh 2.106.1 (only `--compact`, `--exit-status`, `--interval`) (F12).
- **D9 — no persisted run state.** The command body writes no `.spur/run` state, so an interrupted
  fix loses its iteration count, commit→run mapping and gate proof (F13).
- **D10 — rerun is not idempotent.** `gh run rerun` exposes only `--debug`, `--failed`, `--job` — no
  idempotency key (F15), so `job.await`'s `SPUR_JOB_KEY` assumption (`external-jobs.md:47`) does not
  hold; only read-only run/attempt inspection can reconcile a retry.
- **D11 — pending/skipped/queued runs are unclassified.** Only `failure`/`startup_failure`/
  `timed_out` conclusions are in scope, so an in-progress or queued run reads as green (F02).

**Unresolved ambiguous context (blocking, per design):** cross-repository/fork PR heads and
synthetic `refs/pull/N/merge` runs cannot be bound from available `gh` JSON without guessing (F07);
`workflowName` is not unique (F06); `gh` exposes no per-run idempotency key (F15).

## 2. Fixture matrix and measured outcomes (R2)

Machine-readable paired inputs/results: `.spur/run/D69-baseline/deterministic-results.json`
(volatile run scratch per ADR-131 — this report is the durable record). The legacy command bytes are preserved in `plugins/sp/tests/fixtures/d69-legacy-dev-fixgha.txt` after activation of the replacement wrapper. Fixture definitions live in
`plugins/sp/tests/fixtures/d69-fixgha-fixtures.json` and are replayed by
`plugins/sp/tests/d69-fixgha-baseline.test.ts`:

```bash
cd plugins/sp && bun test tests/d69-fixgha-baseline.test.ts
```

Measured run (2026-12-20, offline): **16 tests / 16 pass / 0 fail, 40 assertions**; the two green
interpreter runs took 1.69 s and 2.11 s including fixture setup. All `gh` traffic goes through the
fake transport (durable invocation ledger at `<tmp>/gh-calls.jsonl`); all Git traffic runs against
real local repositories and bare remotes in `mkdtemp` roots.

| Fixture | Scenario | Expected | Observed |
| --- | --- | --- | --- |
| F01 | green — latest run per workflow succeeded | empty failing set | 3 list rows, latest-per-workflow selection `[]` → "all GitHub Actions green" |
| F02 | pending — in-progress and queued only | pending unclassified | 2 pending rows, selection `[]` → green (D11) |
| F03 | missing — expected `Lint` has no run | missing never reported | selection `[]`, missing `['Lint']` (D3) |
| F04 | wrong SHA — commit-filter returns another head | SHA never checked | accepted 1 row; legacy fields `[databaseId, workflowName, status, conclusion]`; run `headSha` `ccc000` ≠ pushed `ccc111` (D2) |
| F05 | attempt — rerun attempt 2 | attempt dropped | list `attempt=2`; legacy `run view` request keys omit `attempt` (D5) |
| F06 | duplicate names — two `CI` workflows | second workflow dropped | distinct failing workflows 2, legacy selected 1 (D4) |
| F07 | PR checks — fork + synthetic merge | ambiguous SHA binding | check keys `[name,state,link,workflow]`; PR head `fff111`; candidate run head SHAs `['fff111','fff222']`; `isCrossRepository: true` (D6) |
| F08 | dirty tree | stage 1 stops | `git status --porcelain` names the modified file; stop rule preserved |
| F09 | rejected push | non-fast-forward rejection | `git push` exit ≠ 0: `! [rejected] main -> main (fetch first)`; legacy prescribes `pull --rebase` retry without re-gate (D7) |
| F10 | transient under `--no-push` | remote rerun still issued | `run rerun 9501 --failed` executed with `noPush: true`; stage 6 skip only (D1) |
| F11 | external failure — missing secret | record blocker, no mutation | `--log-failed` names `SYNC_TOKEN`; no rerun invoked |
| F12 | watch timeout | no bound available | installed gh `run watch` help: `--interval`, `--exit-status`, `--compact`; no `--timeout` (D8) |
| F13 | crash before/after mutation | no persisted state | legacy command body contains no `.spur/run` or checkpoint/idempotency wording (D9) |
| F14 | no-push — local commit only | remote untouched | local HEAD advanced; bare remote `main` unchanged; 0 remote mutation calls |
| F15 | rerun idempotency | no key flag | installed `gh run rerun` flags `--debug`, `--failed`, `--job`; no idempotency key (D10) |
| F16 | green after fix — pushed SHA runs succeed | SHA matches | commit-filtered list returns the pushed SHA's run, `headSha` `abc999` == pushed SHA; selection `[]` |

### 2.1 Actual offline legacy invocation output (excerpts)

Every line below is the real output of the legacy stage command against the fake transport in the
fixture root (full bodies in `.spur/run/D69-baseline/deterministic-results.json`):

- **F04** — legacy stage-6 call `gh run list --commit ccc111 --json
  databaseId,workflowName,status,conclusion` returns 1 row whose keys are exactly
  `databaseId,workflowName,status,conclusion`; the run's true `headSha` (from `gh run view 9221
  --json headSha`) is `ccc000`, not the pushed `ccc111`.
- **F06** — legacy selection (latest per `workflowName`) yields **1** run while the fixture holds
  **2** distinct failing `workflowDatabaseId`s (`101`, `102`) both named `CI`.
- **F07** — `gh pr checks 42 --json name,state,link,workflow` row keys `name,state,link,workflow`
  (no `headSha`); `gh pr view 42 --json headRefOid,…` → `fff111`; `gh run list --branch fix-x` →
  head SHAs `fff111` and `fff222`.
- **F09** — real `git push` output:
  `! [rejected]        main -> main (fetch first)` + `error: failed to push some refs to '…/remote.git'`.
- **F10** — `gh run view 9501 --log-failed` →
  `test	Run tests	connect: registry timeout while fetching package`; then
  `gh run rerun 9501 --failed` (recorded in the invocation ledger) with `--no-push` in effect.
- **F14** — local HEAD advanced, bare remote `main` equal to its pre-commit value, 0 remote
  mutation calls.

### 2.2 Counts and cost (R2)

| Measurement | Value | Source |
| --- | --- | --- |
| Tests / assertions | 16 / 40 | `bun test` report |
| Elapsed (two green runs) | 1.69 s, 2.11 s | `bun test` wall time |
| Per-fixture elapsed | 0–411 ms (F09 slowest: 17 real git commands) | `deterministic-results.json` `elapsedMs` |
| Fake `gh` invocations | 1–3 per CLI fixture; 0 for git-only/prose fixtures | `deterministic-results.json` `ghCalls` |
| Real `git` commands | 0–17 per fixture (F08 6, F09 17, F14 13) | `deterministic-results.json` `gitCalls` |
| Model calls (deterministic fixtures) | 0 | harness |
| Model observation of the full command | `unavailable` — the baseline is a deterministic offline replay; no model call was billed or traced | — |
| Tokens / cost | `unavailable` — no model call, the test runner reports no token data | — |

The legacy command's model-driven stages (classification, surgical fix, gate run) are frozen as
**prose-only** parity rows in §1, not as replayed model observations; the deterministic rows above
are the actual offline output of the stage commands it names.

## 3. Operation / permission map and seam audit (R3)

### 3.1 Operation → permission map

| Legacy stage | Operation | External / irreversible? | Authorization source |
| --- | --- | --- | --- |
| 1 Preflight | `gh auth status`, `gh repo view`, `git rev-parse`, `git status` | no (read) | command invocation |
| 2 Collect | `gh run list/view`, `gh pr checks` | no (read) | command invocation |
| 2 Static | `actionlint` (local) | no | command invocation |
| 3 Diagnose | `gh run view --log-failed` | no (read; log treated as untrusted per design) | command invocation |
| 3 Transient | `gh run rerun <id> --failed` | **yes (remote mutation)** — currently issued even under `--no-push` | prose only (defect D1) |
| 4 Fix | local edits; `.github/workflows/` edits authorized by invocation; `/sp:dev-fixall` | local write | invocation grants workflow edits; forbidden shortcuts `:65-68` |
| 4 Gate | project quality gate, e.g. `bun run check` | local read | existing fixall command |
| 5 Commit | `git commit`, hooks enabled | local write | invocation |
| 6 Push | `git push`; on rejection `pull --rebase` retry | **yes (remote ref update)**; rebase is a blind local rewrite (D7) | invocation; "never force" prose `:77` |
| 6 Verify | `gh run list --commit`, `gh run watch` | no (read), unbounded (D8) | invocation |
| 7 Report | prose table | no | — |

### 3.2 Existing seams and contracts

| Seam | Owner (source-anchored) | Relationship to fixgha |
| --- | --- | --- |
| Process runner (git/gh) | `packages/app/src/services/pr-review/index.ts:108` (`CommandRunner`), `:127` (`createSpawnRunner`), `:155` (`setCommandRunner`) | the only existing context-bound git/gh process seam; a **PR-review service** seam, not CI orchestration — reusable by 1647 for argv+cwd+env invocation, not a workflow owner |
| Command gate | `packages/app/src/workflow/actions/command-gate.ts:25` (`commandGateOutcome`), `:112` (`CommandGateActionRunner`), `:220-300` (retry/log capture) | typed `PASS`/`FAIL`/`BLOCKED` outcome + bounded retries + captured log — the local-gate seam 1647 composes; `BLOCKED` (exit 2) is the safe route for a refused step |
| Commit guard | `packages/app/src/workflow/commit-guard.ts:64` (`COMMIT_GUARD_USAGE`) | scoped `commit-guard-start` / `stage` / `check` — the commit seam for driver-owned close-out; fixgha's stage 5 is plain gitmsg prose |
| External jobs / idempotency | `packages/app/src/workflow/actions/job-await.ts:79` (`JobAwaitActionRunner`), `:76` (idempotency-key assumption); `docs/design/external-jobs.md:47` (`SPUR_JOB_KEY`) | **cannot** drive `gh run rerun`: gh exposes no key (F15). Read-only polling fits `status`-style observation only if a proven idempotent submit exists |
| Replay policy | `packages/app/tests/workflow/replay-matrix.test.ts:4` (`resumeRerun` matrix) | any new state machine state defaulting to refusal unless `resumeRerun: true`; a fixgha workflow must declare its replay intentionally |
| Host work item | `packages/app/src/workflow/receipt.ts` (WorkItem / receipt contract, host executor) | the existing host-driven `spur workflow continue` receipt contract 1647/1648 reuse; no new runner |
| D67 landed contract | `config/workflows/verify-pipeline.yaml`; `docs/reports/d67-verification-baseline.md` (1633); task 1637 **done** → adoption report `docs/reports/d67-verification-adoption.md`; `task-verdict` / `task-review-evidence` / receipt | landed and reusable: verdict/evidence artifacts, host receipt, `command.gate` hook-ins |
| D68 proposed contract | `docs/design/workflow-owned-fixall.md` (`status: proposed`); tasks 1642–1645 **todo**; no `config/workflows/fixall-pipeline.yaml` | **not landed** — repair-only operation and shared evidence operations are pending; 1647 must re-audit after 1645 lands |

### 3.3 Confirmed gaps handed to downstream tasks

| Gap | Evidence | Owner |
| --- | --- | --- |
| G1 frozen expected workflow set (keyed by `workflowDatabaseId` + event/branch + selected check) | F03, F06, F16; design §3 | 1647 |
| G2 pushed SHA equality check per expected run | F04; `dev-fixgha.md:78` | 1647 |
| G3 attempt identity capture + current-attempt comparison | F05 | 1647 |
| G4 workflow identity not display-name keyed | F06 | 1647 |
| G5 PR check → run/head association and fork/synthetic-merge blocker | F07; `gh pr checks` field list | 1647 |
| G6 `--no-push` must suppress push, rerun and verification | F10, F14; `dev-fixgha.md:62,76` | 1647 |
| G7 rejected-push reconcile/hold without blind rebase or stale gate proof | F09; `dev-fixgha.md:77` | 1647 |
| G8 finite watch/poll deadline | F12; gh 2.106.1 help | 1647 |
| G9 persisted run state / resume reconciliation | F13 | 1647 |
| G10 no assumed idempotency key for `gh run rerun` | F15; `job-await.ts:76`, `external-jobs.md:47` | 1647/1648 |
| G11 pending/skipped/queued/cancelled/neutral classification | F02 | 1647 |
| G12 `--no-push` semantics and local-only vs remote green in the command + skill | F10, F14; design §4 | 1648 |

## 4. Repro commands and artifacts

```bash
# from the repository root inside the execution worktree
cd plugins/sp && bun test tests/d69-fixgha-baseline.test.ts
```

- Fixture matrix: `plugins/sp/tests/fixtures/d69-fixgha-fixtures.json`
- Fake gh transport: `plugins/sp/tests/fixtures/d69-fake-gh.ts` (wrapper placed on `PATH` per fixture root; invocation ledger `<tmp>/gh-calls.jsonl`)
- Measured results (volatile scratch): `.spur/run/D69-baseline/deterministic-results.json`
- Installed `gh` help inventories (local, no API call): `gh run list --help`, `gh run view --json`,
  `gh run rerun --help`, `gh run watch --help`, `gh pr checks --help`, `gh pr view --help`,
  `gh repo view --help`, `gh auth status --help` — captured through the installed 2.106.1 binary in
  F12/F15 and pinned in this report §1/§2.

No real GitHub API call, no credential read, no production write, and no workflow implementation
occurred in task 1646; `config/workflows/fixgha-pipeline.yaml` remains absent.

## 5. Baseline verification follow-up

The committed fake-gh fixture digest was corrected to the SHA-256 verified against the 1646 implementation commit and the current fixture replay. On the current main tree, the 16 offline fixtures passed with 40 assertions and zero failures. The pinned command and fixture-matrix digests match §0. The deterministic observations remain distinct from model-driven full-command measurements, which are unavailable in the original baseline.

Three additional healthy F01 observations used the legacy preflight and discovery commands in real isolated Git repos with the fake gh transport. Each recorded three gh calls, an empty failing set, zero gate calls, zero mutations and unchanged Git HEAD/worktree. Command execution elapsed 342, 263 and 294 ms (p50 294 ms, n=3), excluding fixture setup. These inline stage observations have no independently metered model call or token/cost data. A temporary Codex adapter installed with `superskill install sp --targets codex --no-global` from the current marketplace retained the flags and legacy stages; installed skill SHA-256 `2d93aaec8ace591457e5ae4b2f47ff4ed13a5f73f327074048d0d248f733287c`. The current source command SHA-256 matches §0. No production GitHub mutation occurred. Scratch traces are under `.spur/run/D69-reverify/`.
