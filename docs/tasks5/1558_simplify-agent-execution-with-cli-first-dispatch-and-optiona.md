---
schema_version: 1
name: Simplify agent execution with CLI-first dispatch and optional warm adapters
status: wip
template: standard
created_at: 2026-12-08T23:21:45.011Z
updated_at: "2026-12-09T17:40:44.695Z"

priority: P1
ac_numbering: task-local
ac_altitude: task-local
dependencies: ["1555"]
feature_id: G83
estimate_hours: 24
---

## 1558. Simplify agent execution with CLI-first dispatch and optional warm adapters

### Background

Follow-up to task1555 and Robin's accepted owner recommendation on 2026-12-08: simplify Spur around ordinary installed-agent CLI execution; keep native persistent protocols optional only where their value is demonstrated. Robin requested the simplest honest closure of1555 and a new task containing all simplification recommendations. This task owns the future redesign and the unresolved performance work;1555 owns correctness fixes and fail-closed benchmark qualification.

Complete retained Claude measurements remain failed: serial816325.5415ms, parallel541471.813916ms, ratio0.6633037757474113 (target <=0.60), orchestration overhead0.1193 (target <0.05), actual full gates/landing1, median input tokens46, all eight tasks landed. A second complete run also missed ratio/overhead. No performance PASS, universal speed claim, target relaxation or old-Codex installation follows from closing1555. Source: docs/reports/fleet-perf-batch-2026-12-08.json and docs/reports/1555-verification.md.

**Refine corrections (2026-12-08)**
- R1/R3 premise: CLI/resume needs creating → `AgentRunExecutor` already calls `runner.runPromptCommand`, and `MemberSession.start` restores a durable resume ID → reuse these seams; remove any duplicate-executor work.
- R2 valid: keyed local drains automatically construct `createWarmTurnDispatcher`, and CLI loops create `createLoopWarmPool` → change production composition to baseline-first; preserve explicit injected warm execution rather than invent a public toggle.
- R4 preservation work: task1555 already repaired continuation, correlation, leases and uncertainty handling → retain those contracts and add baseline composition proofs; do not reimplement predecessor fixes.
- R5 invalid premise removed: App Server is an SDK-owned Codex subprocess protocol, not another Spur server or replacement for MCP/A2A → no server-removal or new transport work.
- R6 narrowed: `MemberSession` legacy persistent-stdin/resume modes are separate from the correlated SDK warm session → remove automatic pool construction, retain existing CLI session behavior, exported pool helpers and accepted TTL schema for compatibility; no blanket deletion.
- Version premise: installed runner/catalog are 0.9.1; installed Codex reports 0.174.0 while its warm driver qualifies 0.164.0 → baseline capability must be demonstrated, not inferred from warm qualification or achieved by downgrading.
- R7 valid: retained native ratio/overhead miss is real performance debt → keep numeric targets and negative receipts; task closure requires measured success or a subsequent explicit owner decision, never an automatic waiver.
- Open design replaced by the frozen seams and exit conditions below. Priority remains P1; previously unset estimate → 24 hours, including real-agent measurement and full gates (not a promise that targets will be reached).

### Requirements

- [ ] R1. Normal explicit delegated jobs use the existing installed-agent CLI/resume lifecycle; normal CLI member loops neither create a warm pool nor attempt `openTurnSession`. Inline host execution stays inline.
- [ ] R2. Retain native warm adapters only behind the existing explicit `AgentLoopDeps.warmPool` injection seam and SDK capability qualification. No new public command, config field, environment switch, daemon or executor framework is introduced.
- [ ] R3. Prove ordinary execution and native-ID resume with the current installed Codex and configured permissions/hooks, without historical binaries, version spoofing, dependency upgrades or permission bypasses. Unsupported baseline behavior fails visibly.
- [ ] R4. Preserve success/failure, two input-required continuation rounds, fresh review, cancellation/deadline, restart identity, artifact validation and no replay after uncertain acceptance across the baseline and retained injected warm path.
- [ ] R5. Preserve MCP/A2A durable project coordination and SDK ownership of native protocols. Document actual supported interactive/approval limits separately from artifact-based input-required continuation; no claimed equivalence without proof.
- [ ] R6. Remove automatic CLI warm-pool creation/disposal and its dead imports; retain accepted `agent.fleet.warmIdleTtlMs`, exported pool/session helpers and legacy CLI session modes for compatibility. Inventory all affected callers/tests/fixtures/config/exports and retain lease, policy, workspace and fresh-role fencing on injected warm execution.
- [ ] R7. Compare the baseline and retained warm execution using the existing frozen real-agent benchmark, preserving both failed Claude receipts and all original KPI/provenance rules. Close only after meeting those targets or recording a later explicit owner-approved revision/retirement of the performance promise.
- [ ] R8. Align owning design/architecture/help and capability sources/templates with actual default and optional behavior; regenerate adapters through Superskill where needed and pass applicable corpus, code, feature and plugin portability gates.

### Acceptance Criteria

- [ ] AC1 — Given normal CLI member composition with keyed work, when a job executes and resumes, then `runPromptCommand` is used, native session identity persists, and neither `openTurnSession` nor a warm-pool timer is created; the existing action receipt/artifact remains authoritative and inline execution stays inline. Observe in `apps/cli/tests/commands/agent/loop-member-session.test.ts` and `packages/app/tests/services/agent-loop-service.test.ts`. (req: R1)
- [ ] AC2 — Given an explicitly injected warm pool, when capability is qualified it may reuse a fenced session; when unavailable/unqualified before acceptance it falls back once to CLI/resume; after acceptance uncertainty it never replays. Existing `warm-turn-dispatch.test.ts` and `warm-session-pool.test.ts` remain green, with no public opt-in surface added. (req: R2)
- [ ] AC3 — Given the installed Codex executable and configured policy, when a real delegated baseline job runs and resumes by its observed native ID, then both complete with valid artifacts without App Server, older binaries or bypasses. Add `packages/app/tests/workflow/codex-cli-baseline.heavy.test.ts`; retain command/version/model/policy provenance and repeat instructions in its non-secret receipt. (req: R3)
- [ ] AC4 — Given baseline and retained injected execution, production composition proofs cover success, failure, two continuation rounds, fresh review, cancellation, deadline, restart recovery, malformed artifacts and uncertain accepted work without duplicates or identity changes. Extend existing CLI member-continuation and app workflow-engine/external-job continuation production suites; use process fixtures for deterministic failure injection, never mock the behavior being certified. (req: R4)
- [ ] AC5 — Given public fleet answer/MCP/A2A flows, when work pauses and resumes twice, durable task/run/context identities and terminal artifacts remain correct. Existing production continuation/A2A suites pass; a capability table distinguishes live native approval/streaming needs from artifact input-required answers and records unproved/unsupported alternatives explicitly. (req: R5)
- [ ] AC6 — Given a before/after inventory, every production pool caller and affected export/config/session mode has a removed/retained reason. Normal loops own no warm sweeper; existing TTL config still parses and public exports compile; injected-path lease/workspace/policy/fresh-role proofs still pass. Observe CLI loop tests, config tests and app warm suites. (req: R6)
- [ ] AC7 — Given unchanged frozen benchmark workloads and thresholds, baseline/retained-warm real receipts retain executable/model/settings hashes and complete native metrics. Missed targets/missing evidence remain false/nonzero and both original failed Claude receipts remain readable. Verification may PASS only on measured targets or a subsequent explicit Robin decision recorded with owning-document changes; otherwise R7/AC7 remain unmet and task stays open. (req: R7)
- [ ] AC8 — Given the final implementation, applicable task checks, `spur-check`, feature verification, heavy tests, Cloudflare/build and plugin smoke/portability checks pass; documentation and generated adapters describe only proven behavior. Preserve existing failed performance qualification independently of code-gate results. (req: R8)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-08T23:23:15.150Z

Robin accepted the owner recommendation and requested: "use the simplest way ... get task1555 done, then file a new task ... all the recommendations ... simplify spur". This authorizes this follow-up capture and the explicit scope split, not execution of a new toolchain trial, a forced-done override, a benchmark PASS, or automatic implementation of this future task.

#### Q&A entry — 2026-12-09T00:19:46.591Z

Ready refinement closed on2026-12-08: choose existing CLI/resume default plus explicit in-process `AgentLoopDeps.warmPool`, not a new public enablement flag or an SDK rewrite. Preserve legacy stdin session behavior and TTL/export compatibility; larger removal is excluded. No implementation follows this refine command because `--next` was not requested. Performance targets remain binding; a future Robin decision to revise/retire them is an explicitly owned alternative completion condition, not approval already granted. Readiness describes a frozen implementation and exit test, not a guarantee that performance acceptance will pass.

### Design

#### Frozen decision and alternatives

Use the existing CLI/resume executor by default; retain the existing injected pool seam for optional native optimization. This removes production policy/timers without a breaking config/export removal. Keeping automatic capability probing fails the simplification goal; deleting all warm adapters or legacy stdin sessions expands compatibility and SDK scope unnecessarily. No new API, public flag/config/env field, schema migration, dependency or process manager.

#### Dispatch algorithm and file ownership

1. In `apps/cli/src/commands/agent/shared.ts::runAgentLoop`, remove production `createLoopWarmPool` construction, TTL read, `warmPool` injection and its `finally` disposal; remove imports used only there. Preserve other cleanup and all continuation wiring.
2. In `packages/app/src/services/agent-loop-service.ts`, construct `createWarmTurnDispatcher` only when an explicit `deps.warmPool` exists AND today's keyed-local eligibility holds (`runId` present, no A2A lane, no targeted message). Use `warmPoolHolder` in that branch; remove the implicit `MemberSession` warm-holder fallback. Read/settle warm receipts only when the dispatcher exists. With no pool, execute exactly today's `AgentRunExecutor` CLI path, without synthetic warm receipts or fake acceptance timestamps.
3. Preserve `AgentRunExecutor.runPromptCommand`, `MemberSession.resolveMode/start/sessionIdFlag`, durable resume observations and the existing legacy persistent-stdin dispatch. CLI process reuse and correlated SDK turn reuse are distinct mechanisms; this task does not collapse them. Fresh review keeps the existing role-bound session reset/identity rules. If a baseline proof exposes a violation, fix that shared seam with failure-first regression evidence rather than adding a second executor.
4. Retain `AgentLoopDeps.warmPool`, `createLoopWarmPool`, `WarmSessionPool`, `warmPoolHolder`, `createWarmTurnDispatcher`, member warm-slot compatibility methods and current exports. An explicit in-process caller/test must own pool disposal; ordinary CLI users receive the baseline only. SDK `openTurnSession` and its native driver registry remain unchanged. Existing qualification/policy/owner-generation/lease fences and post-acceptance no-replay behavior remain mandatory.
5. Keep `packages/config/src/index.ts::agent.fleet.warmIdleTtlMs` accepted with its existing validation/default; document that normal CLI loops no longer allocate a pool and this compatibility field does not enable one. Do not repurpose TTL as an enable switch. Update CLI loop/config expectations accordingly. No advertised public opt-in is shipped by retaining an internal injection seam.

#### Boundaries, dependency and compatibility

Task1555 is done and supplies the continuation receiver, truthful receipts, qualification guard and native performance evidence; reuse them. This task owns default dispatch composition and its regression/measurement proof, not upstream SDK protocol fixes. All new tests are written before production edits. The new real-Codex heavy proof uses the existing SDK CLI facade and real executable; deterministic boundary fixtures cover rare failure cases. Tests must observe the production collaborator responsible for the claimed behavior. Never claim a mocked runner proves native resume, cancellation or permissions.

Do not infer baseline equivalence for live native approval/input streams. Document only observed support; retain the optional native seam for flows that need it. New public enablement, breaking removals, SDK-repository edits, dependency/toolchain upgrades and protected workflow/environment edits are outside this task's implementation authority and require the applicable explicit consent. No downstream task is required for this frozen change; future public enablement is intentionally uncommitted.

#### Measurement and completion boundary

Reuse `scripts/commands/fleet-e2e.ts` and `fleet-e2e-batch-perf.ts`; do not create a benchmark framework. Record before/after executable/version/model, workload/settings hashes, revision/dirty diff and repeat command. Existing retained deterministic cold/resume/warm samples are useful protocol evidence, not real speed qualification. Compare native real baseline and retained qualified warm execution only where actually available; an unqualified installed adapter is an explicit unavailable comparison, never a reason to install an old binary.

Keep overhead <5%, parallel/serial ratio <=0.60, maxWriters>=2, full gates/landing <=1.2, finite measured median input tokens and successful linear landings. Preserve acceptedAt/terminalAt and interval-union boundaries and both original negative receipts. Prior measured gaps (19683ms initial,18298ms interwave,26606ms tail) are observations, not root-cause proof. Do not reorder integration or patch SDK acceptance from the disproved assumptions that the next wave waited for landing or acceptance waited for assistant text. A missed target leaves R7/AC7 open; Robin alone may later approve revising/retiring a promise. This refinement grants no such approval.

#### Change surface, environment and concurrency

Primary production edits: CLI agent shared composition and app agent-loop service. Callers/compatibility: executor, member-session, warm-turn-dispatch, warm-session-pool, app index exports and config schema. Proofs: CLI loop/member continuation, app agent-loop/executor/member/warm suites, workflow-engine/external-job/A2A continuation, new Codex baseline heavy proof, existing performance suites. Document owners: `docs/design/fleet-task-turn-execution.md`, `docs/design/inter-agent-control-plane.md`, `docs/03_ARCHITECTURE.md`, affected plugin capability sources and init templates only when their facts change. Assess ADR-145 in the owning ADR during implementation before changing its default-reuse commitment; follow the constitution for doc edits.

Audit snapshot: one main worktree; `task list --status wip --json` returned []; task1555 has uncommitted completed work and workflow-test changes are present. Do not revert them. Step 0 must establish a clean implementation baseline through the operator's commit/isolation workflow. Catalog/installed runner both 0.9.1; Codex 0.174.0; warm driver qualification 0.164.0. Re-probe at execution time; no historical installation is needed. Respect any remaining environment/pre-rule blocker without deleting `.env*` or weakening rules. This refinement runs no code implementation/gates.

### Plan

- [ ] Step 0 (R1–R8): Confirm1555 done/PASS, clean implementation baseline, current executable/SDK/catalog versions, applicable instructions and no competing writer; preserve existing receipts and collect caller/config/export/fixture inventory.
- [ ] Step 1 (R1–R6): Before production edits, add failing default-composition tests (no pool/timer/native warm attempt), explicit-pool qualification/fallback/no-replay cases and baseline native-resume failure scenarios at the named test layers. Reuse existing continuation/fresh-review/cancel/restart/artifact proofs and identify only missing scenarios.
- [ ] Step 2 (R1,R2,R6): Remove automatic CLI pool composition and guard app warm dispatch with explicit injected pool; preserve fallback execution, cleanup, TTL parsing, exports and legacy session behavior. Run focused workspace tests and typechecks.
- [ ] Step 3 (R3–R5): Run real installed-Codex baseline/resume heavy proof and production two-round continuation/MCP/A2A proofs; retain reproducible non-secret identity/process/artifact receipts. Diagnose shared-seam regressions without bypassing policy or replaying uncertain work.
- [ ] Step 4 (R7): Use existing frozen benchmark to measure native baseline and qualified optional warm execution with complete provenance; retain unavailable comparisons and misses honestly. Achieve original acceptance or obtain a separate explicit owner decision; otherwise stop closure with R7/AC7 unmet.
- [ ] Step 5 (R5,R6,R8): Finalize deletion/retention inventory and actual capability/approval table; update owning ADR/design/architecture and affected capability sources/templates, regenerate through Superskill as needed, and run required task/code/feature/heavy/CF/build/plugin gates before normal verification.

### Solution

Baseline-first dispatch: an ordinary member loop runs the installed-agent CLI/resume executor and
composes no warm pool; native correlated turns remain reachable only through the explicit
`AgentLoopDeps.warmPool` injection seam.

| File | Change |
| --- | --- |
| `apps/cli/src/commands/agent/shared.ts:705-756` | Removed `createLoopWarmPool` construction, the `warmPool` injection and its `finally` disposal from `runAgentLoop`; dropped the two now-unused imports. Ordinary CLI loops own no sweeper. |
| `packages/app/src/services/agent-loop-service.ts:765-790` | The per-drain warm dispatcher is built only when `deps.warmPool` is injected; the implicit `MemberSession`-holder fallback is gone, so an uninjected loop never attempts `openTurnSession`. |
| `packages/app/src/services/agent-loop-service.ts:187` | `warmPool` doc states the injection IS the warm path and the caller owns disposal. |
| `packages/app/src/services/warm-session-pool.ts:237` | `createLoopWarmPool` retained as an exported helper for injected callers; no production loop calls it. |
| `packages/config/src/index.ts:699` | `agent.fleet.warmIdleTtlMs` kept accepted with its validation/default, documented as compatibility-only (it does not enable a pool). |
| `packages/app/tests/services/agent-loop-service.test.ts:46,555,1210-1240` | New AC1/AC2 proofs (no dispatcher without an injected pool; dispatcher present with one), explicit pool injection in the retained warm fixtures, and a pinned handshake budget so the warm-reuse proof measures reuse rather than scheduler luck. |
| `docs/design/fleet-task-turn-execution.md:75` | §3 baseline-first composition paragraph: default CLI/resume, warm behind the injected seam, TTL field not an enable switch. |

Verification run at this stage: `spur task gate 1558 light` PASS (format/lint, per-workspace
typecheck, related suites) in the execution worktree.

**Not met by this pass (task stays open on them):** AC3 (real installed-Codex baseline/resume heavy
proof `packages/app/tests/workflow/codex-cli-baseline.heavy.test.ts`), AC4 production continuation
proof extension, AC5 public fleet/MCP/A2A two-round capability table, AC7 (frozen real-agent
benchmark comparison against the retained warm path) and the R7 numeric targets. No performance PASS,
speed claim or target revision follows from this change.

**Verification fix pass (2026-12-08).** Added the real installed-Codex CLI/native-ID resume proof in
`packages/app/tests/workflow/codex-cli-baseline.heavy.test.ts:15`, registered its serial heavy lane in
`config/test-lanes.json`, and retained executable/version/model/settings/policy/command evidence at
`.spur/run/1558-codex-cli-baseline-receipt.json`. It uses no App Server or permission/hook override.

Documented actual capability limits and removed/retained surface inventory in
`docs/design/fleet-task-turn-execution.md:85` and `:103`; synchronized the existing inter-agent and
architecture owners and corrected the stale MemberSession warm-holder comment. No capability
adapter source claimed automatic warm composition, so no generated adapter rewrite was needed.

The frozen real-agent benchmark was rerun with the installed Codex and exited 1 before measurement:
`docs/reports/fleet-perf-batch-2026-12-09.json` records the installed 0.174.0 versus qualified 0.164.0
warm-driver refusal. Both original failed Claude receipts are preserved. R7/AC7 remain UNMET;
no target, version or qualification rule was relaxed. Full matrix/canonical feature evidence remains
incomplete, so the verification chain cannot advance the task to done.

#### Completion follow-up — 2026-12-09

- Separated real CLI batch provenance from optional warm-driver version qualification in
  `scripts/commands/fleet-e2e.ts`. Two failure-first provenance regressions pass; missing
  measured native metrics still fail qualification. Existing negative receipts are retained.
- Added a real MCP protocol/dispatcher/SQLite two-artifact round trip with handler recreation;
  run identity and both canonical receipts are asserted. MCP workflow identity and A2A
  member task/context identity remain separate contracts.
- Replaced the Codex replay suite's handwritten holder with the exported real injected pool.
  Added a real member workflow/replay-process composition that pauses twice and resumes
  through recreated workflow services using one pooled session. Existing six action outcomes
  and explicit native cancellation passed through the real pool.
- Added an unchanged-20-second-bound warm deadline regression. It fails: the released SDK's
  `TurnSession.startTurn` implementation ignores declared timeout/signal options. Root cause,
  reproduction and required upstream cases are in `.spur/run/1558-sdk-blocker.md`.
  Permission to extend into ts-libs and prepare a dependency update was requested; no upstream
  edit, upgrade, publication, qualification bypass or KPI waiver occurred.
- The server remote-dialog and latency rejection failures pass in isolation; the live dsh E2E
  also passed on rerun (238 seconds, 13 assertions). Full current-tree verification is still
  required; isolated checks do not certify the feature.
- Frozen foreground convergence still failed (0.6075 > 0.60); exploratory profiling under
  concurrent work is retained as diagnostic evidence only. No threshold/workload was changed.

Task remains open. Neither a feature completion nor an all-PASS shipping claim is authorized
by the current evidence. No commit has been made during this follow-up.

**2026-12-09 P2 shipping-gate repair (supersedes the pending SDK approval/deadline finding).**

The operator's instruction to complete the remaining work authorized the owning SDK repair and Spur dependency wiring. Upstream ts-libs task 0134 implements the already-declared `TurnSession.startTurn` deadline and AbortSignal inputs through native cancellation with the existing bounded grace; pre-abort sends no prompt, and settlement clears timers/listeners. Spur carries the repaired source/runtime through `patches/@gobing-ai%2Fts-ai-runner@0.9.1.patch`, with manifest and lockfile binding. No SDK release, tag, commit or publication occurred.

The unchanged consuming regression first failed at its 20 s test bound (`.spur/run/P2-runner-deadline-proof.log`), then all nine scenarios passed after the SDK patch (`.spur/run/P2-runner-consumer-green.log`:1-17, 125 assertions), including real replay subprocess native cancellation and deadline terminal attribution. SDK tests cover signal, deadline, pre-abort, reuse, cleanup and invalid budgets. Owning design: `docs/design/fleet-task-turn-execution.md` §3.1. This closes the specific deadline defect; it does not by itself replace the complete task-1558 verdict or certify its unrelated performance requirement. P2's final full feature gate is recorded separately.

### Testing

**Pipeline verify results**

- Verdict: FAIL (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `apps/cli/src/commands/agent/shared.ts:708`; `packages/app/src/services/agent-loop-service.ts:770`; fresh CLI/member and app composition tests passed (11 and 38 tests); baseline no-pool assertions at `packages/app/tests/services/agent-loop-service.test.ts:1216`. |
| R2 | MET | `packages/app/src/services/agent-loop-service.ts:770` gates on injected warmPool; `packages/app/tests/services/agent-loop-service.test.ts:1220`; warm-dispatch isolated rerun 17/17 and retained pool/executor tests passed. No public enablement or dependency changes. |
| R3 | MET | `packages/app/tests/workflow/codex-cli-baseline.heavy.test.ts:15` and `:73`; actual installed CLI/resume completed and both artifacts validated. Local verification receipt `.spur/run/1558-codex-cli-baseline-receipt.json` lines 1-46 records executable/version/model/settings hash, command args and same observed native thread ID; no App Server or policy override. |
| R4 | UNMET | Real injected pool plus SDK replay subprocess preserves two member question rounds across workflow recreation: packages/app/tests/workflow/codex-warm-work-item.heavy.test.ts:30; .spur/run/1558-warm-member-rounds-receipt.json. Explicit cancellation and six pooled action scenarios passed. New deadline regression at :326 fails at its unchanged 20 s bound: .spur/run/1558-warm-deadline.log. SDK 0.9.1 src/turn-session.ts:471 ignores declared timeoutMs/signal options. Upstream scope approval is pending; no SDK edit or dependency upgrade occurred. |
| R5 | MET | MCP protocol/dispatcher/SQLite two-artifact round trip after handler recreation passes at apps/server/tests/modules/mcp/tools-workflow.test.ts:62; .spur/run/1558-mcp-two-rounds-receipt.json. Existing CLI/A2A durable task/context continuation tests were included in the full 14,214-test run, whose sole failure was the unrelated remote-dialog availability assertion. docs/design/fleet-task-turn-execution.md:85 separates workflow and task/context identities and records native approval/streaming limits; no interactive equivalence is claimed. |
| R6 | MET | `apps/cli/src/commands/agent/shared.ts:708`; `packages/app/src/services/agent-loop-service.ts:770`; retained inventory `docs/design/fleet-task-turn-execution.md:103`; config tests 22/22 passed. Local verification `.spur/run/1558-verify-compatibility.json` lines 1-5 verifies TTL acceptance/rejection and retained exports. |
| R7 | UNMET | CLI provenance admission now correctly does not require optional warm qualification; two regression cases passed (.spur/run/1558-batch-admission-green.log). Real Codex attempt completed native task 0001 but was interrupted when the preserved ledger showed zero turn-settled intervals and scratch integration was blocked behind the concurrent repository gate. .spur/run/1558-batch-cli-interruption.json and 1558-batch-native-intervals.json record non-qualification, not a completed comparison. Original failed Claude receipts remain unchanged. Frozen foreground fixture still failed at 0.6075 > 0.60 (.spur/run/1558-convergence-repro.log). No KPI/workload/qualification guard or performance promise was waived. |
| R8 | PARTIAL | Build, Cloudflare, plugin smoke, all-workspace typecheck, lane manifest and focused lint/diff checks passed in this follow-up. Canonical repository gate finished exit 1 after 1,384,619 ms: 14,213 pass, 1 fail, 55,070 assertions; same-gateway remoteDialog returned unavailable (.spur/run/1558-final-task-gate.log). Isolated repetitions and import-only monolith checks pass; cause remains unresolved. Last full heavy run failed; new SDK deadline regression also fails, so no final feature verification PASS exists. Some final test/doc edits postdate the gate fingerprint. Task remains open and G83 is not certified shippable. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `apps/cli/src/commands/agent/shared.ts:708`; `packages/app/src/services/agent-loop-service.ts:770`; fresh CLI/member and app composition tests passed (11 and 38 tests); baseline no-pool assertions at `packages/app/tests/services/agent-loop-service.test.ts:1216`. |
| AC2 | MET | test | `packages/app/src/services/agent-loop-service.ts:770` gates on injected warmPool; `packages/app/tests/services/agent-loop-service.test.ts:1220`; warm-dispatch isolated rerun 17/17 and retained pool/executor tests passed. No public enablement or dependency changes. |
| AC3 | MET | test | `packages/app/tests/workflow/codex-cli-baseline.heavy.test.ts:15` and `:73`; actual installed CLI/resume completed and both artifacts validated. Local verification receipt `.spur/run/1558-codex-cli-baseline-receipt.json` lines 1-46 records executable/version/model/settings hash, command args and same observed native thread ID; no App Server or policy override. |
| AC4 | UNMET | test | Real injected pool plus SDK replay subprocess preserves two member question rounds across workflow recreation: packages/app/tests/workflow/codex-warm-work-item.heavy.test.ts:30; .spur/run/1558-warm-member-rounds-receipt.json. Explicit cancellation and six pooled action scenarios passed. New deadline regression at :326 fails at its unchanged 20 s bound: .spur/run/1558-warm-deadline.log. SDK 0.9.1 src/turn-session.ts:471 ignores declared timeoutMs/signal options. Upstream scope approval is pending; no SDK edit or dependency upgrade occurred. |
| AC5 | MET | test | MCP protocol/dispatcher/SQLite two-artifact round trip after handler recreation passes at apps/server/tests/modules/mcp/tools-workflow.test.ts:62; .spur/run/1558-mcp-two-rounds-receipt.json. Existing CLI/A2A durable task/context continuation tests were included in the full 14,214-test run, whose sole failure was the unrelated remote-dialog availability assertion. docs/design/fleet-task-turn-execution.md:85 separates workflow and task/context identities and records native approval/streaming limits; no interactive equivalence is claimed. |
| AC6 | MET | test | `apps/cli/src/commands/agent/shared.ts:708`; `packages/app/src/services/agent-loop-service.ts:770`; retained inventory `docs/design/fleet-task-turn-execution.md:103`; config tests 22/22 passed. Local verification `.spur/run/1558-verify-compatibility.json` lines 1-5 verifies TTL acceptance/rejection and retained exports. |
| AC7 | UNMET | command | CLI provenance admission now correctly does not require optional warm qualification; two regression cases passed (.spur/run/1558-batch-admission-green.log). Real Codex attempt completed native task 0001 but was interrupted when the preserved ledger showed zero turn-settled intervals and scratch integration was blocked behind the concurrent repository gate. .spur/run/1558-batch-cli-interruption.json and 1558-batch-native-intervals.json record non-qualification, not a completed comparison. Original failed Claude receipts remain unchanged. Frozen foreground fixture still failed at 0.6075 > 0.60 (.spur/run/1558-convergence-repro.log). No KPI/workload/qualification guard or performance promise was waived. |
| AC8 | PARTIAL | test | Build, Cloudflare, plugin smoke, all-workspace typecheck, lane manifest and focused lint/diff checks passed in this follow-up. Canonical repository gate finished exit 1 after 1,384,619 ms: 14,213 pass, 1 fail, 55,070 assertions; same-gateway remoteDialog returned unavailable (.spur/run/1558-final-task-gate.log). Isolated repetitions and import-only monolith checks pass; cause remains unresolved. Last full heavy run failed; new SDK deadline regression also fails, so no final feature verification PASS exists. Some final test/doc edits postdate the gate fingerprint. Task remains open and G83 is not certified shippable. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Verdict: PARTIAL (cert: `.spur/run/dev-run-1558-e8bc-review-cert.md`).

- **P1 — R3/AC3 unmet:** no baseline real-installed-Codex proof (heavy test absent, no real run).
- **P1 — R7/AC7 unmet:** the frozen benchmark comparison and the numeric targets (parallel/serial
  ratio ≤ 0.60, overhead < 5%) were not measured; both original failed Claude receipts remain valid.
- **P2 — R5/AC5 unmet:** no capability table separating live native approval/streaming from
  artifact-based input-required continuation; no two-round A2A/MCP proof pair added.
- **P2 — R8/AC8 partial:** per-task gate is DEFERRED by project policy; feature check, heavy,
  Cloudflare/build and plugin-smoke gates unrun.
- **P3 — load-sensitive warm test:** the retained warm-reuse test spawns a real fake-agent child and
  now pins a 60s handshake budget (`packages/app/tests/services/agent-loop-service.test.ts:905`)
  after the 10s default lost the race under coverage load.

Residual risk: with no injected pool, a member loop pays CLI process start-up per drain instead of
reusing a native turn; that cost is the intended simplification and is unmeasured here.

Disposition: the default-composition change (R1/R2/R6) is complete and green at the light tier. The
task stays open on R3/R5/R7 and the repo-wide gates (R8) — it cannot reach `done` on this evidence.

### References

- Predecessor: task1555, Close remaining G82/G83 post-release runtime and orchestration findings.
- docs/reports/1555-verification.md and docs/reports/1555-runtime-e2e-receipt.json.
- docs/reports/fleet-perf-batch-2026-12-08.json; ignored raw copies .spur/run/1555-resume/native-batch-second-fail.json and native-batch-third-complete.json.
- packages/app/src/services/agent-run-executor.ts; agent-loop-service.ts; warm-turn-dispatch.ts; member-session.ts; warm-session-pool.ts.
- docs/design/fleet-task-turn-execution.md; docs/design/inter-agent-control-plane.md; docs/03_ARCHITECTURE.md.
- Installed SDK adapter: node_modules/@gobing-ai/ts-ai-runner/src/turn-drivers/codex-app-server.ts:41; qualify to current SDK sources before implementation.
- OpenAI integration guidance: https://developers.openai.com/blog/codex-as-a-platform .
- Audited seams: apps/cli/src/commands/agent/shared.ts:709; packages/app/src/services/agent-loop-service.ts:767; agent-run-executor.ts:909; member-session.ts:232; warm-session-pool.ts:242; packages/config/src/index.ts:702.
- Baseline SDK shim and capability ownership: node_modules/@gobing-ai/ts-ai-runner/src/agents/shims.ts:189 and :521. The shim's historical verification comment is not proof of the current installed CLI; AC3 supplies that proof.
- Existing regression owners: apps/cli/tests/commands/agent/{loop-member-session,member-continuation-production}.test.ts; packages/app/tests/services/{agent-loop-service,member-session,member-session-warm,warm-session-pool,warm-turn-dispatch,workflow-engine-continuation-production,external-job-continuation-production,a2a-remote-continuation}.test.ts.
- Refine audit/checklist/check artifacts: .spur/run/refine-1558/; starting task snapshot .spur/run/1555-resume/1558-before-refine.json. No wip tasks or extra worktrees at audit time; preserve current uncommitted main changes.

### History

- 2026-12-09T00:19:55.974Z backlog → todo (system)
- 2026-12-09T05:30:18.742Z todo → wip (system)

