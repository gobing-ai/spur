---
schema_version: 1
name: Simplify agent execution with CLI-first dispatch and optional warm adapters
status: done
template: standard
created_at: 2026-12-08T23:21:45.011Z
updated_at: "2026-12-10T01:40:23.469Z"

priority: P1
ac_numbering: task-local
ac_altitude: task-local
dependencies: ["1555"]
feature_id: G83
estimate_hours: 24
done_forced: "false"
done_reason: unforced close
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

- [x] R1. Normal explicit delegated jobs use the existing installed-agent CLI/resume lifecycle; normal CLI member loops neither create a warm pool nor attempt `openTurnSession`. Inline host execution stays inline.
- [x] R2. Retain native warm adapters only behind the existing explicit `AgentLoopDeps.warmPool` injection seam and SDK capability qualification. No new public command, config field, environment switch, daemon or executor framework is introduced.
- [x] R3. Prove ordinary execution and native-ID resume with the current installed Codex and configured permissions/hooks, without historical binaries, version spoofing, dependency upgrades or permission bypasses. Unsupported baseline behavior fails visibly.
- [x] R4. Preserve success/failure, two input-required continuation rounds, fresh review, cancellation/deadline, restart identity, artifact validation and no replay after uncertain acceptance across the baseline and retained injected warm path.
- [x] R5. Preserve MCP/A2A durable project coordination and SDK ownership of native protocols. Document actual supported interactive/approval limits separately from artifact-based input-required continuation; no claimed equivalence without proof.
- [x] R6. Remove automatic CLI warm-pool creation/disposal and its dead imports; retain accepted `agent.fleet.warmIdleTtlMs`, exported pool/session helpers and legacy CLI session modes for compatibility. Inventory all affected callers/tests/fixtures/config/exports and retain lease, policy, workspace and fresh-role fencing on injected warm execution.
- [x] R7. Compare baseline execution and any currently qualified optional warm path using the existing frozen real-agent benchmark. Retain original KPI thresholds, provenance, negative Claude receipts and the complete new native comparison. Missing or missed evidence remains unqualified and nonzero; unavailable optional warm comparisons remain explicit. Task shipping certifies baseline correctness, compatibility and truthful measurement, and makes no hard speedup/overhead promise. Further performance optimization requires its own explicitly agreed scope.
- [x] R8. Align owning design/architecture/help and capability sources/templates with actual default and optional behavior; regenerate adapters through Superskill where needed and pass applicable corpus, code, feature and plugin portability gates.

### Acceptance Criteria

- [x] AC1 — Given normal CLI member composition with keyed work, when a job executes and resumes, then `runPromptCommand` is used, native session identity persists, and neither `openTurnSession` nor a warm-pool timer is created; the existing action receipt/artifact remains authoritative and inline execution stays inline. Observe in `apps/cli/tests/commands/agent/loop-member-session.test.ts` and `packages/app/tests/services/agent-loop-service.test.ts`. (req: R1)
- [x] AC2 — Given an explicitly injected warm pool, when capability is qualified it may reuse a fenced session; when unavailable/unqualified before acceptance it falls back once to CLI/resume; after acceptance uncertainty it never replays. Existing `warm-turn-dispatch.test.ts` and `warm-session-pool.test.ts` remain green, with no public opt-in surface added. (req: R2)
- [x] AC3 — Given the installed Codex executable and configured policy, when a real delegated baseline job runs and resumes by its observed native ID, then both complete with valid artifacts without App Server, older binaries or bypasses. Add `packages/app/tests/workflow/codex-cli-baseline.heavy.test.ts`; retain command/version/model/policy provenance and repeat instructions in its non-secret receipt. (req: R3)
- [x] AC4 — Given baseline and retained injected execution, production composition proofs cover success, failure, two continuation rounds, fresh review, cancellation, deadline, restart recovery, malformed artifacts and uncertain accepted work without duplicates or identity changes. Extend existing CLI member-continuation and app workflow-engine/external-job continuation production suites; use process fixtures for deterministic failure injection, never mock the behavior being certified. (req: R4)
- [x] AC5 — Given public fleet answer/MCP/A2A flows, when work pauses and resumes twice, durable task/run/context identities and terminal artifacts remain correct. Existing production continuation/A2A suites pass; a capability table distinguishes live native approval/streaming needs from artifact input-required answers and records unproved/unsupported alternatives explicitly. (req: R5)
- [x] AC6 — Given a before/after inventory, every production pool caller and affected export/config/session mode has a removed/retained reason. Normal loops own no warm sweeper; existing TTL config still parses and public exports compile; injected-path lease/workspace/policy/fresh-role proofs still pass. Observe CLI loop tests, config tests and app warm suites. (req: R6)
- [x] AC7 — Given unchanged frozen workloads and qualification rules, complete native receipts retain executable/model/settings/source hashes, identities, accepted-to-terminal intervals, per-native-window token facts, full-gate executions and linear landings. Both original failed Claude receipts remain readable and unchanged. Numeric misses remain qualificationPass:false with a nonzero native qualifier; no performance PASS or universal speed claim follows from task closure. Native warm unavailability is reported without historical installs or spoofing. (req: R7)
- [x] AC8 — Given the final implementation, applicable task checks, `spur-check`, feature verification, heavy tests, Cloudflare/build and plugin smoke/portability checks pass; documentation and generated adapters describe only proven behavior. Preserve existing failed performance qualification independently of code-gate results. (req: R8)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-08T23:23:15.150Z

Robin accepted the owner recommendation and requested: "use the simplest way ... get task1555 done, then file a new task ... all the recommendations ... simplify spur". This authorizes this follow-up capture and the explicit scope split, not execution of a new toolchain trial, a forced-done override, a benchmark PASS, or automatic implementation of this future task.

#### Q&A entry — 2026-12-09T00:19:46.591Z

Ready refinement closed on2026-12-08: choose existing CLI/resume default plus explicit in-process `AgentLoopDeps.warmPool`, not a new public enablement flag or an SDK rewrite. Preserve legacy stdin session behavior and TTL/export compatibility; larger removal is excluded. No implementation follows this refine command because `--next` was not requested. Performance targets remain binding; a future Robin decision to revise/retire them is an explicitly owned alternative completion condition, not approval already granted. Readiness describes a frozen implementation and exit test, not a guarantee that performance acceptance will pass.

#### Q&A entry — 2026-12-09T23:56:00.156Z

Robin explicitly approved the prepared performance scope revision on 2026-12-09 at23:55UTC by selecting "Retire shipping promise (Recommended)" in the R7 scope decision. The question disclosed all13 code gates PASS, retained native ratio0.632 versus<=0.60 and overhead17.01% versus<5%. The approved option explicitly retires only the task-shipping hard performance promise: ship verified correctness and compatibility with truthful measurement, preserving every original benchmark threshold, nonzero failure, negative receipt and unavailable warm comparison. This is not a numeric performance PASS, benchmark relaxation, permission/qualification bypass, or commit/publication authorization.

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

#### Owner-approved completion scope — 2026-12-09

Robin explicitly approved the prepared performance scope revision on 2026-12-09 at23:55UTC by selecting "Retire shipping promise (Recommended)" in the R7 scope decision. The question disclosed all13 code gates PASS, retained native ratio0.632 versus<=0.60 and overhead17.01% versus<5%. The approved option explicitly retires only the task-shipping hard performance promise: ship verified correctness and compatibility with truthful measurement, preserving every original benchmark threshold, nonzero failure, negative receipt and unavailable warm comparison. This is not a numeric performance PASS, benchmark relaxation, permission/qualification bypass, or commit/publication authorization.

This later decision supersedes the original task-shipping performance obligation above. The measurement contract and its original numerical targets remain unchanged; the retained native comparison predates the final timeout/header repairs and retains its original source provenance. Final code certification is a separate all13-stage PASS.

### Plan

- [x] Step 0 (R1–R8): Confirm1555 done/PASS, clean implementation baseline, current executable/SDK/catalog versions, applicable instructions and no competing writer; preserve existing receipts and collect caller/config/export/fixture inventory.
- [x] Step 1 (R1–R6): Before production edits, add failing default-composition tests (no pool/timer/native warm attempt), explicit-pool qualification/fallback/no-replay cases and baseline native-resume failure scenarios at the named test layers. Reuse existing continuation/fresh-review/cancel/restart/artifact proofs and identify only missing scenarios.
- [x] Step 2 (R1,R2,R6): Remove automatic CLI pool composition and guard app warm dispatch with explicit injected pool; preserve fallback execution, cleanup, TTL parsing, exports and legacy session behavior. Run focused workspace tests and typechecks.
- [x] Step 3 (R3–R5): Run real installed-Codex baseline/resume heavy proof and production two-round continuation/MCP/A2A proofs; retain reproducible non-secret identity/process/artifact receipts. Diagnose shared-seam regressions without bypassing policy or replaying uncertain work.
- [x] Step 4 (R7): Use existing frozen benchmark to measure native baseline and qualified optional warm execution with complete provenance; retain unavailable comparisons and misses honestly. Achieve original acceptance or obtain a separate explicit owner decision; otherwise stop closure with R7/AC7 unmet.
- [x] Step 5 (R5,R6,R8): Finalize deletion/retention inventory and actual capability/approval table; update owning ADR/design/architecture and affected capability sources/templates, regenerate through Superskill as needed, and run required task/code/feature/heavy/CF/build/plugin gates before normal verification.

All plan steps are complete. Step4 closed through Robin’s explicit owner-approved retirement of the hard shipping promise; the original numeric benchmark remains failed and unchanged.

### Solution

#### Approved completion and readiness

Robin explicitly selected "Retire shipping promise (Recommended)" after reviewing the completed code checks and retained numeric misses. The exact approved R7/AC7 scope is recorded in Requirements, Acceptance Criteria, Q&A, Design and G83 Scope/Notes: verified correctness, compatibility and truthful measurement may ship; only the task-shipping hard performance promise is retired. Every original benchmark target, nonzero qualification failure, negative receipt and warm qualification fence remains unchanged. No numeric performance PASS is claimed, and the retained native comparison keeps its pre-repair measured provenance.

Canonical verdict and merged Review are PASS under that revised contract; every requirement, AC and plan step is complete. Normal task record walked1558 to done through the guards, without force-done or provenance bypass. Task strict-core as-done and G83 strict as-done checks PASS; the all13-stage source PASS was rebound through native same-tree reuse after the corpus approval writes. P2 strict readiness also PASS. All required code/build/CF/plugin evidence is retained in the historical notes below and in Testing. The task-closing approval did not authorize commits, pushes, tags or publication.

#### Historical execution evidence — superseded checkpoints

The following notes preserve the execution history. Their pending, FAIL and wip statements describe earlier checkpoints; the approved completion above and current Testing/Review own the final disposition.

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

##### Completion follow-up — 2026-12-09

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

##### 2026-12-09 native completion follow-up

Repaired CLI session attribution in the existing RunSessionObserver: known foreign-workspace Codex metadata is excluded using canonical paths; unknown metadata remains a candidate and ambiguity remains unresolved. Failure-first observer/member-session proof:44 pass,131 assertions. Added fail-closed native task_started/task_complete interval collection for exactly linked Codex CLI history, and exact-run/native-window token/model attribution so resumed sessions do not repeat whole-session totals. Real SQLite/native-window regressions and existing benchmark rules:63 pass,299 assertions; full lint/typecheck PASS.

Completed the actual installed-Codex frozen four-task serial plus four-task parallel comparison. All eight native tasks completed and landed with exact session mappings. Corrected native receipt: docs/reports/fleet-perf-batch-2026-12-09.json; readable analysis: docs/reports/1558-native-measurement.md. Serial793614.783791ms, parallel501608.2075ms, ratio0.6320550193, orchestration overhead17.01%, full gates/landing1, corrected median input825385. Measurement error:null. Qualification remains false/nonzero because ratio and overhead miss unchanged targets; no benchmark, gate or permission control was weakened. Optional Codex warm comparison is unavailable (.174 installed versus .164 qualified); no historical installation or spoofing occurred.

Post-run re-scoring changed only token/model attribution, preserving native times, intervals, identities, gates, workload, provenance and application runtime. Both original negative Claude receipts and retained raw copies remained byte-identical. G83 Goal/Scope/R1/Notes were aligned through the feature CLI with the already accepted baseline-first/injected-pool design, preserving doctor synthesis and TTL/export compatibility. This is not a performance waiver. R7/AC7 remain unmet pending actual target success or Robin’s explicit scope decision; the proposal is retained at .spur/run/1558-performance-scope-proposal.md.

Full build, CLI bundle, Cloudflare and plugin smoke PASS. Final13-stage G83 source gate is running; no unfinished stage is counted as PASS.

Gitignored fix-pass deliverables (exact modified ranges):
- .spur/run/1558-real-batch-native-initial.json:1-544
- .spur/run/1558-token-attribution-corrections.json:1-78
- .spur/run/1558-real-batch-rescored-summary.json:1-25
- .spur/run/1558-real-cli-native-interval-proof.json:1-13
- .spur/run/1558-current-warm-qualification.json:1-11

##### Final production deadline handoff repair

Review found a separate downstream omission after the SDK repair: AgentRunExecutor calculated the effective timeout for CLI dispatch but omitted it from WarmTurnContext, and the warm dispatcher consequently called SDK startTurn without that budget. The new real-pool/action/replay-process scenario first failed with expected 250ms / received undefined (`.spur/run/1558-warm-action-deadline-red.log`). The minimal fix adds the optional effective budget to the existing context and forwards it at both handoffs; the SDK still owns the timer, native cancellation and bounded settlement. Signal and uncertainty/no-replay fences remain unchanged.

The new scenario uses the actual pooled dispatcher, AgentService, runFleetWorkItem and SDK replay child; it must settle interrupted with native session/turn IDs, fail the action despite the written artifact, launch once, and invoke no CLI fallback. It produces `.spur/run/1558-warm-action-deadline-receipt.json`. Focused executor/dispatcher/replay suites passed:41 tests,262 assertions (`.spur/run/1558-warm-action-deadline-final.log`). The first immediate replay-suite run hit existing 5-second handshake refusals during host contention; the complete focused rerun passed without changing budgets or assertions.

The existing latency E2E fixtures now use 200-call sampling batches with the original 0.9 noise bound, gain requirement, deadlines and assertions. Deliberately noisy input retains its original slow fraction. Per-run proof JSON is persisted before cleanup under `.spur/run/code-latency-e2e/`. A standalone 27-pass/1-fail run correctly refused a final-validation sample with relative spread2.0453; its raw evidence remains `.spur/run/1558-latency-final-drift-failure.json`. Final native heavy verification, rather than an isolated pass, determines code-gate status.

Native run_bbf20820-324f-46bd-a75c-92663a6d414d passed stages1–12 (14238 repository tests,55340 assertions; coverage certified;64 repo-wide tests) before being interrupted for the discovered deadline handoff repair. It is NOT a final-tree feature PASS. A fresh final-source gate must replace it. Build was repeated sequentially after overlapping builds collided in shared Astro output; no source workaround or gate bypass was introduced.

The retained native comparison predates this warm-only handoff repair and keeps its original measured provenance. The human measurement report explicitly states this boundary, and `.spur/run/1558-final-runtime-fingerprint.json` distinguishes the measured and final runtime. No current warm performance result is inferred. Original R7/AC7 remain unmet, the scope proposal is still pending Robin's explicit decision, and no benchmark promise/threshold/negative receipt was waived. No commit or publication.

##### Native metadata ambiguity guard

Failure-first edge fixtures reproduced false exact attribution when an unknown file's first record contained a foreign cwd outside session_meta, or a relative cwd inside session_meta. The workspace filter now trusts only absolute cwd values from actual session_meta records; all other metadata remains a candidate and ambiguity stays unresolved. It reuses the existing isAbsolute/canonical-path helpers. Observer/member-session suites:44 pass,133 assertions (`.spur/run/1558-session-meta-type-green.log`); red traces are `1558-session-meta-type-red.log` and `1558-session-meta-path-red.log`.

This supersedes the last source-freeze checkpoint: native run_fb305dc3-ba38-40f2-87a9-2966627ef30b was interrupted for this bounded guard repair and is not a final code PASS. Its owned process tree was stopped, without touching unrelated processes. The native performance report explicitly retains its pre-repair provenance; no fresh performance result or scope waiver is inferred. The final gate must certify the resulting complete source once all build steps finish sequentially.

##### Final complete-source certification

Native G83 verification run_39076834-07de-4ded-8214-9a43a671a239 passed all13 stages on the final source:14238 repository tests/55343 assertions with certified coverage;64 repo-wide tests/805 assertions; heavy concurrent80 pass/463 assertions plus serial102 pass/1111 assertions, zero failures. The one inverse browser-unavailable sentinel was skipped because actual browser checks ran and passed. Final-source sequential build, CLI bundle and Cloudflare passed; unchanged plugin portability proof remains PASS. No thresholds, assertions, hooks or qualification fences were weakened.

The canonical verifier now marks R1–R6/R8 and AC1–AC6/AC8 MET. Inline functional/SECUA/architecture Review supersedes the earlier missing-native-proof/MCP/deadline/code-gate findings. Task strict-core check passes. P2's feature verification was rebound to the same code PASS and strict as-done readiness passes.

R7/AC7 remain UNMET: the retained complete native comparison misses ratio/overhead, and the optional installed-agent warm comparison is unavailable. No later Robin revision/retirement has been approved. Canonical verdict remains FAIL, task1558 remains wip, and strict G83 as-done readiness fails only with L4.verifying-incomplete-tasks naming1558. No force-done/provenance bypass, commit, tag, push or publication.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `apps/cli/src/commands/agent/shared.ts:708` constructs ordinary loop deps without a pool; `packages/app/src/services/agent-loop-service.ts:770` requires explicit injection; `packages/app/tests/services/agent-loop-service.test.ts:1216` asserts no warm dispatcher. CLI loop/member and executor tests are included in the native repository gate. |
| R2 | MET | `packages/app/src/services/agent-loop-service.ts:770`; `packages/app/tests/services/agent-loop-service.test.ts:1220`; `packages/app/tests/services/warm-turn-dispatch.test.ts:155` and `:394` cover fresh-role fallback and leasing. The real injected pool/replay action composition at `packages/app/tests/workflow/codex-warm-work-item.heavy.test.ts:176` preserves named unqualified fallback and no replay after accepted uncertainty. |
| R3 | MET | `packages/app/tests/workflow/codex-cli-baseline.heavy.test.ts:15` uses the installed executable/configured policy, validates both real artifacts and resumes the observed native thread. Local evidence: `.spur/run/1558-codex-cli-baseline-receipt.json` lines 1-46. The complete real eight-task comparison also records installed Codex 0.174.0 and exact native session mappings at `docs/reports/fleet-perf-batch-2026-12-09.json:98`. |
| R4 | MET | `packages/app/tests/workflow/codex-warm-work-item.heavy.test.ts:30` composes the exported pool, real SDK/replay subprocess, member workflow and recreated services for two answer rounds; `:176` covers success/failure/missing artifacts/uncertainty/fallback; `:359` covers native cancel/deadline. Baseline/restart/fresh-review proofs: `apps/cli/tests/commands/agent/member-continuation-production.test.ts:55`, `packages/app/tests/services/workflow-engine-continuation-production.test.ts:104`, `packages/app/tests/services/agent-run-executor.test.ts:301` and `:337`. The upstream deadline defect was repaired by the already-committed SDK patch, with nine consuming scenarios/125 assertions recorded in `.spur/run/P2-runner-consumer-green.log` lines 1-17. A separate downstream omission is also fixed: `packages/app/src/services/agent-run-executor.ts:879` forwards the effective budget and `packages/app/src/services/warm-turn-dispatch.ts:233` passes it to SDK startTurn. The new real-pool/action deadline scenario at `packages/app/tests/workflow/codex-warm-work-item.heavy.test.ts:231` failed before this handoff fix and now passes; focused three-file suites:41 pass/262 assertions, with native interrupted completion, one launch and no fallback. |
| R5 | MET | `apps/server/tests/modules/mcp/tools-workflow.test.ts:62` exercises real MCP protocol/dispatcher/SQLite with two canonical receipts and handler recreation. `packages/app/tests/services/a2a-remote-continuation.test.ts:1` and CLI member continuation preserve member task/context identity; workflow and member identities remain distinct. `docs/design/fleet-task-turn-execution.md:85` explicitly separates artifact answers from unproved live native approval/input support. |
| R6 | MET | `docs/design/fleet-task-turn-execution.md:119` inventories removed/retained callers, fixtures/config/exports. `packages/config/src/index.ts:704` retains TTL validation and `packages/app/src/index.ts:1321` retains exported pool helpers. `packages/app/tests/services/warm-turn-dispatch.test.ts:239` and `:394` preserve policy/fresh-role/lease fences. Ordinary CLI owns no sweeper. |
| R7 | MET | Robin explicitly approved "Retire shipping promise (Recommended)" on2026-12-09 after disclosure of all13 code gates PASS and the0.632 ratio/17.01% overhead misses. Task Requirements/AC7, Q&A, Design and featureG83 Scope/Notes now record the exact approved boundary: ship verified baseline correctness, compatibility and truthful measurement; retire only the hard task-shipping performance promise. Original benchmark thresholds, negative receipts, false/nonzero qualification and warm-qualification fences remain unchanged. `docs/reports/fleet-perf-batch-2026-12-09.json:76` remains qualificationPass:false; the retained comparison predates the final timeout/header repairs and keeps its original source provenance. Local approval record `.spur/run/1558-owner-approved-scope.md` records the explicit decision. |
| R8 | MET | Native G83 verification run_39076834-07de-4ded-8214-9a43a671a239 passed all13 stages on the complete final source:14238 repository tests/55343 assertions, certified coverage,64 repo-wide tests/805 assertions, and182 heavy tests/1574 assertions/0 failures with one inverse browser-unavailable sentinel skipped (actual browser checks passed). Final build, CLI bundle, Cloudflare and unchanged-plugin smoke passed. Owning docs/inventory/capability limits are aligned; no generated capability source needed changes. Earlier noisy/interrupted attempts remain retained, not relabeled PASS. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/tests/services/agent-loop-service.test.ts:1216`; `apps/cli/src/commands/agent/shared.ts:708`; ordinary CLI/resume composition has no pool/timer/native-warm attempt. |
| AC2 | MET | test | `packages/app/tests/services/agent-loop-service.test.ts:1220`; `packages/app/tests/workflow/codex-warm-work-item.heavy.test.ts:176`; real injected pool/replay composition asserts pre-acceptance fallback and post-acceptance no replay. |
| AC3 | MET | test | `packages/app/tests/workflow/codex-cli-baseline.heavy.test.ts:15`; actual create/resume artifacts and native identity/settings/binary/model receipt; no policy or executable bypass. |
| AC4 | MET | test | `packages/app/tests/workflow/codex-warm-work-item.heavy.test.ts:30`, `:176`, `:359`; real pool plus SDK/replay subprocess, durable workflow recreation, seven action scenarios, native cancellation/deadline. Existing baseline CLI/member/executor production suites cover corresponding boundaries. Replay qualification is fixture evidence, never installed-agent warm performance. |
| AC5 | MET | test | `apps/server/tests/modules/mcp/tools-workflow.test.ts:62`; `packages/app/tests/services/a2a-remote-continuation.test.ts:1`; `apps/cli/tests/commands/agent/member-continuation-production.test.ts:55`; capability/identity limits at `docs/design/fleet-task-turn-execution.md:85`. |
| AC6 | MET | test | `docs/design/fleet-task-turn-execution.md:119`; `packages/config/src/index.ts:704`; `packages/app/src/index.ts:1321`; retained warm fence/lease tests and normal no-pool composition. |
| AC7 | MET | command | Robin explicitly approved "Retire shipping promise (Recommended)" on2026-12-09 after disclosure of all13 code gates PASS and the0.632 ratio/17.01% overhead misses. Task Requirements/AC7, Q&A, Design and featureG83 Scope/Notes now record the exact approved boundary: ship verified baseline correctness, compatibility and truthful measurement; retire only the hard task-shipping performance promise. Original benchmark thresholds, negative receipts, false/nonzero qualification and warm-qualification fences remain unchanged. `docs/reports/fleet-perf-batch-2026-12-09.json:76` remains qualificationPass:false; the retained comparison predates the final timeout/header repairs and keeps its original source provenance. Local approval record `.spur/run/1558-owner-approved-scope.md` records the explicit decision. |
| AC8 | MET | command | All13 final-source G83 code stages PASS (run_39076834-07de-4ded-8214-9a43a671a239), including certified repository coverage, repo-wide checks and heavy182 pass/0 fail/1 inverse browser sentinel skip. Final build/bundle/CF and unchanged-plugin portability PASS. This code PASS is independent of the still-failed performance qualifier; revised R7/AC7 are met through the explicit owner-approved boundary. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Review Report — 1558

**Scope:** committed task-1558 CLI/resume composition, inherited P2 SDK deadline/continuation repairs plus the current effective-budget handoff repair at HEAD 97f4e9489, and this bounded observer/collector/evidence/latency-fixture working-tree diff. Initial tree was clean; no unrelated changes were reverted.

**Dimensions:** functional traceability; security, efficiency, correctness, usability and architecture. Reviewed inline using sp-functional-review, sp-code-verification and sp-code-improvement; coordinator owns this merged section.

Verdict: PASS

##### Findings (ranked)

| # | Priority | Dimension | Finding | Location | Disposition |
| --- | --- | --- | --- | --- | --- |
| 1 | P4 (advisory) | efficiency / acceptance | Native ratio0.6320550193 and overhead17.01% still miss unchanged benchmark targets. Robin explicitly approved the prepared retirement of only the task-shipping hard performance promise. Revised R7/AC7 require verified correctness/compatibility and truthful retained measurement, not numeric success. The comparison retains its original measured source provenance; no post-repair warm performance claim follows. | `docs/reports/fleet-perf-batch-2026-12-09.json:76`; task1558 Q&A/Design and G83 Scope/Notes; local explicit approval `.spur/run/1558-owner-approved-scope.md` | ACCEPTED by explicit owner-approved scope decision; benchmark remains FAIL, not fixed or requalified. |
| 2 | P2 (major) | verification | Final native G83 run_39076834-07de-4ded-8214-9a43a671a239 passed all13 code stages:14238 repository tests/55343 assertions with certified coverage,64 repo-wide tests/805 assertions,182 heavy tests/1574 assertions/0 failures. The one inverse browser-unavailable sentinel was skipped while actual browser checks passed. All latency cases passed with original assertions, thresholds and watchdogs. Earlier noisy failures and interrupted attempts remain retained. | `packages/app/tests/workflow/improvement-code-latency-e2e.heavy.test.ts:1297`; local native result `.spur/run/1558-final-feature-verify-complete-source.json` lines1-9 | RESOLVED — complete final-source native code PASS; build/bundle/CF/plugin portability also passed. |
| 3 | P1 (blocker) | correctness | Earlier R3 finding lacked a real installed-Codex create/resume proof. The live proof now validates both artifacts, actual executable/model/settings provenance and the same native thread, under configured policy. The complete native eight-task comparison also resumes exactly linked sessions. | `packages/app/tests/workflow/codex-cli-baseline.heavy.test.ts:15`; `docs/reports/fleet-perf-batch-2026-12-09.json:98` | RESOLVED — prior absence finding superseded. |
| 4 | P1 (blocker) | correctness | Earlier warm deadline failure came from the SDK ignoring declared timeout/signal inputs. The committed SDK patch supplies native cancellation/settlement with cleanup. Review then caught a downstream omission: Spur did not forward its effective budget. A failure-first real pooled action scenario reproduced undefined instead of 250ms; both executor and dispatcher handoffs now forward the budget. All41 focused executor/dispatcher/replay cases passed, including native interrupted completion after250ms with one launch/no fallback. | `packages/app/tests/workflow/codex-warm-work-item.heavy.test.ts:359`; `docs/design/fleet-task-turn-execution.md:95` | RESOLVED — SDK repair plus consuming handoff fix; no SDK approval remains pending for this fix. |
| 5 | P2 (major) | functional / coordination | Earlier R5 finding lacked a dedicated MCP two-round wire proof and capability limits. Real MCP dispatcher/SQLite handler recreation now preserves run/receipts across two rounds; A2A/CLI retain their own task/context identities. Live native approval/input equivalence remains explicitly unproved. | `apps/server/tests/modules/mcp/tools-workflow.test.ts:62`; `docs/design/fleet-task-turn-execution.md:85` | RESOLVED — artifact continuation has distinct scoped proofs. |
| 6 | P2 (major) | correctness / provenance | Shared Codex roots previously let foreign workspace files obscure exact resume identity; resumed history assigned whole-session tokens to successive tasks. Only absolute cwd in session_meta can exclude a foreign workspace; unknown/malformed records retain ambiguity. Native-window attribution isolates per-run facts; failure-first edge cases and44 observer/member-session tests (133 assertions) pass. Canonical workspace filtering and native-window attribution now reject ambiguity and isolate actual per-run facts. | `packages/app/src/services/run-session-observer.ts:256`; `scripts/commands/fleet-e2e.ts:2348`; `scripts/commands/fleet-e2e-perf.test.ts:83` | RESOLVED — failure-first observer and real SQLite/native-boundary regressions pass. |
| 7 | P4 (advisory) | architecture / compatibility | Ordinary CLI/resume pays process startup; explicit injected warm execution remains available only when qualified. Installed Codex 0.174.0 is outside the optional driver's 0.164.0 qualification. Retained helpers/TTL schema preserve compatibility; no public enablement is added. | `docs/design/fleet-task-turn-execution.md:78`; `docs/reports/1558-native-measurement.md:53` | ACCEPTED limitation — no warm speed or live approval claim. |

##### Functional Traceability

All R1–R8 and AC1–AC8 are MET under the explicitly revised task contract. R7/AC7 close through Robin’s recorded approval, not a measured performance PASS. Final-source all13-stage code verification is PASS. Earlier absent-MCP/native-baseline, pending-SDK-approval and incomplete-code-gate findings are resolved as documented.

##### SECUA and Architecture

Security: exact session/turn boundaries are validated; malformed/missing/ambiguous native records stay unqualified. SQL uses bound values and exact run/session links. No auth policy, hook, executable qualification, replay fence or uncertainty handling was weakened.

Efficiency: the measured KPI miss is open, not relabeled as missing evidence. Native CLI startup and serialized integration/gate gaps are observed costs; no speculative queue reorder or skipped gate was introduced.

Correctness/usability: CLI default and explicit warm injection preserve their traced action/artifact contracts. Native collector errors remain null/nonzero qualification with readable retained evidence. Test proof artifacts are written before fixture cleanup.

Architecture: changes remain in the existing observer and benchmark owners, reuse canonical path normalization, and add no executor framework, transport, dependency, config switch, migration or public command. No additional blocker/major deepening candidate was demonstrated. G83's obsolete automatic-pool wording was aligned through its CLI with the accepted task design, preserving doctor synthesis and compatibility.

##### Disposition

Verdict PASS under Robin’s explicitly approved shipping scope. Proceed through the normal done transition and strict readiness check; no force-done/provenance bypass. Original numerical performance qualification remains FAIL, optional installed-agent warm comparison is unavailable, and timing-based E2E samples can refuse noisy measurements. No commit or publication.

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
- 2026-12-09T23:56:44.607Z wip → testing (system)
- 2026-12-09T23:56:45.485Z testing → done (system)

