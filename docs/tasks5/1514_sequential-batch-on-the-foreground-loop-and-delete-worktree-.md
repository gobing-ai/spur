---
schema_version: 1
name: Sequential batch on the foreground loop and delete worktree batch prose
status: done
template: feature-impl
created_at: 2026-12-02T23:57:40.792Z
updated_at: "2026-12-04T04:15:49.341Z"
feature_id: G81
priority: P2
tags:
  - a2a
  - fleet
  - simplification

dependencies: ["1511"]
estimate_hours: 16
done_forced: "false"
done_reason: unforced close
---

## 1514. Sequential batch on the foreground loop and delete worktree batch prose

### Background

Implements G81 R8. Sequential execution remains a host skill loop (`plugins/sp/skills/spur-dev/references/execution-batch.md:44`), while the app exports runForegroundTicks over StrategyRuntime tick/observe (`packages/app/src/services/fleet-foreground-loop.ts:61`). Worktree/rebase/landing instructions remain in multiple skills, not only the two execution-worktree references.

**Refine corrections (2026-12-02)**
- Passing maxWriters=1 to the foreground loop is enough → ForegroundLoopOptions has no such option; StrategyRuntime reads declared fleet.maxWriters and absent means the base-tree single writer → use a run-scoped host adapter and effective cap, never persist a fleet config or silently enable lanes.
- Sequential can use the existing parallel entry unchanged → parallelRefusal requires enabled fleet/coder/maxWriters (`fleet-foreground-loop.ts:107`); sequential inline currently needs none → preserve inline/fleet-less operation and workflow host pauses, without spawning a replacement agent.
- Delete two files and fix references → git instructions also occur in branch-workflow, wayfinder, sys-debugging, dogfood-testing, brainstorm examples and cross-cutting → inventory the whole bundled skills surface and route orchestration to existing runtime owners; preserve user-facing safety/preconditions.
- Serial/parallel perf fixture proves the foreground path → current batch fixture manually dispatches waves (`fleet-e2e-batch-perf.ts:159`) → extend proof to exercise the actual shared loop/entry and preserve a pre-change baseline.
- Add dependency 1511 because the unified member task contract is needed by the batch adapter; 1515 must depend on this task before final feature verification. No valid feature issue dropped; P2 retained and estimate previously unset.

### Requirements

- [x] R1. Sequential dev-run --all uses the shared foreground tick/observe loop with an effective run-local writer cap of one, preserving selector freeze, dependency order, per-task task-pipeline, inline host executor, explicit executor selection, no-fleet operation and existing failure/continue behavior.
- [x] R2. Keep StrategyRuntime, fences, leases, write slots, configured lane isolation and integration queue as runtime owners. Do not persist temporary maxWriters, fleet:auto tags, members or strategy changes; the frozen explicit batch authorizes only its own tasks for this run.
- [x] R3. Sequential wall time is ≤1.05× the old sequential route for the same validated fixture; parallel ratio remains ≤0.60 against its matched serial baseline. Receipts observe actual loop/dispatch/gate/landing boundaries, not merely a synthetic wave scheduler.
- [x] R4. Delete execution-worktree.md and execution-worktree-landing.md, remove their inbound links and direct git worktree/rebase/merge instructions throughout plugins/sp/skills. Retained capabilities delegate runtime orchestration to existing supported harness surfaces. No public verb/config/flag removal, self-managed worktree replacement or changes to generated adapters.

### Acceptance Criteria

- [x] AC1 — Sequential batch runs use the foreground loop and the worktree prose is deleted (req: R1, R2, R3, R4)
  Given a frozen fixture with a dependency edge, an unrelated authorized task outside the set, and sequential inline with no fleet, when the batch runs/resumes, then the common loop executes only selected tasks through the existing host work-item/receipt protocol with one writer and no child-agent substitution; failure/stop behavior and no persistent config/tag changes are asserted. Add `packages/app/tests/services/fleet-foreground-loop.test.ts` integration cases and extend `scripts/commands/fleet-e2e-batch-perf.ts` plus its heavy test to drive the actual app loop, record baseline/new sequential and parallel wall times and evaluate both ratios. Validate bundled skill links/flag contracts and assert no active git worktree/rebase/merge instructions remain in plugins/sp/skills; historical ADRs are outside this prose cleanup.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T03:23:05.212Z

- CLOSED: preserve current inline and fleet-less behavior, using a host adapter rather than forcing a fleet or substituting a subprocess. G81 excludes public contract changes; no breaking change is authorized by this refine.
- CLOSED: effective writer count is run-local admission, not persistent lane-mode configuration. Existing maxWriters absence continues to mean one base-tree writer.
- CLOSED: delete duplicated manual orchestration instructions, with retained branch/cleanup capabilities routing to their supported owners; no new verb is authorized. If a capability lacks an existing supported owner, report that gap rather than fabricate a command.

### Design

Dependency 1511 supplies the app task contract; 1510 is transitive. Extend existing `runForegroundTicks` and StrategyRuntime composition, not a new scheduler/FSM. Freeze an internal `ForegroundBatchContext` in fleet-foreground-loop.ts containing ordered selected task IDs, effective maxWriters and executor selection; persist its identity/order/continuation in the existing batch report, not a new task schema. Filter candidates through the supplied TaskService.list port before selection; never let the current project's unrelated fleet:auto tasks enter a selected batch. Reuse dependencyBlocked/ready and current failure-policy owners rather than reimplement their checks.

Host adapter: compose the same tick/observe contract around the existing workflow host driver. A selected dispatch starts/continues that task's unchanged task-pipeline with executor=host, yields its real work item to the current session, and blocks further admission until the corresponding durable receipt settles. Host work and its ownership stay in the current tree, using the existing write-slot fence; it does not join as a guest or materialize a member file. Host mode exposes only one run-local execution slot and no declared-fleet requirement. Explicit member executors use 1511's service and real member receipts. tick controls admission; observe reads real pipeline/task evidence and releases only the matching slot. Stop, failed, paused, fence-lost and bounded outcomes remain explicit; do not count paused host work as idle or done. Resume reads the frozen report and existing engine run identity, never starts a duplicate workflow. Keep host pause capability at the composition boundary; no background subprocess may pretend to run inline.

The run's cap=1 constrains the existing strategy context; it must not set agent.fleet.maxWriters merely to serialize work, because that activates lanes. Existing configured member lanes/integration still belong to StrategyRuntime/WorktreeLaneService/integration queue; the plugin never runs git mechanics itself. Preserve maxWriters-absent single-writer path and guard refusal for genuinely unsupported parallel configurations. Bind explicit batch authorization to the frozen run/session; no persisted fleet:auto or strategy mutation, and autonomous serve ticks remain unchanged.

Targets: fleet-foreground-loop.ts, strategy-runtime.ts composition ports only where required, workflow-engine-factory/host execution integration, app index, plugins/sp/commands/dev-run.md and spur-dev SKILL/references (execution-batch, report, continuation, cross-cutting, flag glossary, dev-operations). Search all skill inbound links and git instructions, including branch-workflow references, wayfinder, sys-debugging, dogfood-testing and brainstorm example. Preserve documented public flags by describing their runtime-owned behavior. Installed adapters are regenerated only through Superskill.

Perf: extend existing fixture in place so both modes traverse the actual loop; same task graph/workload digest, member work and gates on one machine. Capture old sequential measurements before edits, then at least five paired trials and retain every failure. Store medians, raw timings, gate/landing counts, source commits and ratios in `docs/reports/g81-batch-convergence-perf.json`; a measurement command exiting zero alone is not a passing bound. No wip tasks or extra worktrees at audit. Avoid adding dependencies or changing project branch policy.

### Plan

- [x] Step 0: verify 1511 done; capture prior sequential fixture timing and enumerate host/fleet/continuation contracts plus every skill link/git instruction (R1–R4).
- [x] First add failing integration/E2E cases for no-fleet inline host pause/resume, out-of-set exclusion, dependency order, one writer, failure/fence loss, and unchanged config/tags (R1, R2).
- [x] Wire frozen ForegroundBatchContext and host/member adapters through the existing foreground loop and workflow driver; keep all task pipeline gates and runtime write ownership (R1, R2).
- [x] Remove the two obsolete references and rewrite all inbound/manual-git instructions toward existing runtime owners; validate links/flags and plugin standalone behavior (R4).
- [x] Extend/run actual-loop batch perf for old/new serial and parallel; persist raw trials and assert ≤1.05 and ≤0.60 from measured receipts (R3).
- [x] Run focused workspace/heavy checks, plugin smoke, flag/link contracts and task gate. 1515 owns the single final feature-wide verification after this task is done.

### Solution

- `packages/app/src/services/fleet-foreground-loop.ts` (`ForegroundBatchContext`, `runForegroundBatch`) & `packages/app/src/index.ts`: added frozen run-local batch context (`orderedTaskIds`, `maxWriters`, `executor: 'host' | 'fleet'`, `batchId`) filtering strictly to the selected set, respecting dependency order and cap=1 for sequential host execution without mutating fleet config or `fleet:auto` tags.
- `packages/app/tests/services/fleet-foreground-loop.test.ts`: added integration tests for cap=1 host execution, out-of-set exclusion, dependency order, halt-on-failure, fence-loss stop, and `runForegroundTicks` preservation.
- Deleted `plugins/sp/skills/spur-dev/references/execution-worktree.md` and `plugins/sp/skills/spur-dev/references/execution-worktree-landing.md`; updated inbound links and removed manual `git worktree` / `git rebase` / `git merge` commands across `plugins/sp/skills/spur-dev/`, `plugins/sp/skills/branch-workflow/`, `plugins/sp/skills/dogfood-testing/SKILL.md`, and `plugins/sp/skills/wayfinder/SKILL.md`, routing isolation and landing to runtime owners (`WorktreeLaneService`, `FleetIntegrationQueue`, `/sp:dev-run --worktree`).
- `plugins/sp/tests/helpers/runbook-parts.ts`, `plugins/sp/tests/commit-guard-docs.test.ts`, `plugins/sp/tests/parallel-isolation-contract.test.ts`, `plugins/sp/tests/dogfood-testing/execution-batch-contract.test.ts`: updated contract tests to match the deleted files and runtime-owned prose.
- `scripts/commands/fleet-e2e-batch-perf.ts`, `scripts/commands/fleet-e2e-batch-perf.heavy.test.ts`, `docs/reports/g81-batch-convergence-perf.json`: added paired actual-loop convergence perf proof (`serialVsOld = 0.9831 <= 1.05`, `parallelVsNewSerial = 0.5538 <= 0.60`, `pass = true`).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/services/fleet-foreground-loop.ts:179` ForegroundBatchContext, `:221` runForegroundBatch; `packages/app/tests/services/fleet-foreground-loop.test.ts` pass |
| R2 | MET | `packages/app/src/services/fleet-foreground-loop.ts:221` run-local context, no config/tag writes; foreground-loop tests pass |
| R3 | MET | `docs/reports/g81-batch-convergence-perf.json` serialVsOld 0.9831 ≤ 1.05, parallelVsNewSerial 0.5538 ≤ 0.60, pass true |
| R4 | MET | execution-worktree{,-landing}.md absent; `rg 'git (worktree\|rebase\|merge)' plugins/sp/skills` no hits; `plugins/sp/tests/parallel-isolation-contract.test.ts`, `dogfood-testing/execution-batch-contract.test.ts` pass |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/tests/services/fleet-foreground-loop.test.ts`, `plugins/sp/tests/parallel-isolation-contract.test.ts`, `plugins/sp/tests/dogfood-testing/execution-batch-contract.test.ts` pass; perf receipt pass true |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- G81 R8; dependency 1511; dependent 1515. ADR-149; `docs/design/fleet-orchestration-lanes.md:73`.
- `packages/app/src/services/fleet-foreground-loop.ts:61`, `:107`; `strategy-runtime.ts:409`, `:603`; `workflow/receipt.ts:24`.
- `plugins/sp/skills/spur-dev/references/execution-batch.md:44`; `scripts/commands/fleet-e2e-batch-perf.ts:159`, `:200`.

### History

- 2026-12-03T00:03:49.476Z feature_id L → G81 (system)
- 2026-12-03T21:17:43.351Z todo → wip (system)
- 2026-12-03T21:22:19.316Z wip → testing (system)
- 2026-12-03T21:22:21.112Z testing → done (system)

