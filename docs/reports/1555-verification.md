# Task 1555 verification

Verdict: **FAIL** until R13/AC13 has a successful real-agent qualification receipt.
The implementation now has executable evidence for the other fourteen requirements.
Task 1555 Testing/Review and `.spur/run/1555-verdict.json` own final whole-tree gate results.

## Current scope

The current pass closes the G82/G83 runtime findings on top of `907ea234c372b254ba60ea1f8347ef1d768cdd03`.
The previous failed verification remains historical evidence under `.spur/run/1555-verify/`.
No completion waiver, root commit, staging, push or release is used.

## Requirement traceability

| Requirement | Status | Executable evidence |
| --- | --- | --- |
| R1 | MET | `packages/app/tests/services/warm-turn-dispatch.test.ts:154` — entry-bound active-turn lease and settlement paths |
| R2 | MET | `packages/app/tests/services/fleet-service.test.ts:135` — same effective roster for resolution, launch specs and addresses |
| R3 | MET | `apps/cli/tests/commands/agent/fleet-synthesis.test.ts:9` — actual CLI doctor composition, unknown-auth eligibility and visible failure; server context regressions |
| R4 | MET | `packages/app/tests/services/strategy-runtime-feature-production.test.ts:332` — real Git landing and guarded FeatureService; receipt-gated completion and restart reconciliation |
| R5 | MET | `packages/app/tests/services/workflow-resume-ops.test.ts:190` — real host settlement before downstream action; immutable native action handoffs across surfaces |
| R6 | MET | `packages/app/tests/services/workflow-member-runner.test.ts:102` — natural lane-pinned nested workflow, two questions, restarted service and cancellation |
| R7 | MET | `packages/app/tests/services/a2a-remote-continuation.test.ts:323` — real native HTTP direct and proxy continuation, distinct identities, answer replay and lost terminal response |
| R8 | MET | `packages/app/tests/services/workflow-handoff-production.test.ts:288` — registered engine action through real task readiness, GTD consumer, Inbox and lane execution |
| R9 | MET | `packages/app/tests/services/a2a-deadline.heavy.test.ts:183` — real token child cancellation, remaining-budget 401 refresh, silent SSE and hanging body |
| R10 | MET | `apps/web/tests/conversation-context.heavy.test.ts:1` — built Board in Chromium: confirmed context reuse/reset, late-response isolation and duplicate-send guard; real server SQLite threads |
| R11 | MET | `packages/app/tests/services/workflow-receipt-claim-race.test.ts:89` — actual ownership CAS, same-token winner and stale A-to-B rejection; physical confinement, cancellation and external settlement |
| R12 | MET | `apps/server/tests/modules/mcp/tools-workflow.test.ts:60` — real MCP/application boundary refuses malformed inline receipts before writes; valid inline and legacy receipt continuation |
| R13 | UNMET | `scripts/commands/fleet-e2e-batch-perf.test.ts:13` — real native Claude runs exposed verified runtime/fixture repairs; 46 deterministic tests pass; all-target qualification is blocked by the native CLI session quota |
| R14 | MET | `packages/app/tests/workflow/stage-handoff.test.ts:21` — native persisted action order, equal timestamps, same-state retries, strict legacy correlation and visible missing evidence |
| R15 | MET | `packages/app/tests/workflow/fleet-dispatch-native-loopback.test.ts:237` — real HTTP and SQLite failover, selected-route restart and unknown-outcome no replay |

Each AC1–AC15 maps to its corresponding requirement above. The machine receipt records all
fifteen AC rows independently in `1555-runtime-e2e-receipt.json`.

## Corrections verified

- Production member execution uses a durable nested workflow and retains its writing lane through questions.
- CLI local continuation binds the member workflow and returns captured output/artifacts after repeated questions.
- Server address lookup and continuation share one fleet service, including a read-only disk-cache path.
- Direct and proxy continuations preserve both identity levels and safely reattach duplicate answers after restart.
- Member-scoped attempt delivery and persisted routing prevent uncertain or paused work from failing over.
- Host receipt persistence follows an owner-epoch CAS; rejected paths and losing submissions write nothing.
- External-job preparation is read-only; only the winning resume commits settlement.
- Handoffs preserve immutable attempts and use actual persisted action order.
- Real feature services, consumer readiness and doctor health are bound in production composition.
- The Board retains scoped confirmed contexts and ignores stale send responses.
- GTD preserves configured full gates, supplies the canonical fallback, and defers shared feature sync to serialized integration.
- Scheduling preserves in-flight lanes; missing keyed lanes refuse execution without a root fallback.
- Host receipt guidance and CLI help describe the complete JSON continuation contract.

## Repeatable evidence

- `.spur/run/1555-build/cli-final-composition-coverage.log`: 466 pass; 0 fail; 1828 expect() calls; Ran 466 tests across 47 files. [248.03s].
- `.spur/run/1555-build/cli-production-final.log`: 7 pass; 0 fail; 95 expect() calls; Ran 7 tests across 4 files. [3.21s].
- `.spur/run/1555-build/cli-agent-coverage-final.log`: 152 pass; 0 fail; 602 expect() calls; Ran 152 tests across 22 files. [15.52s].
- `.spur/run/1555-build/app-workflow-coverage-final.log`: 346 pass; 0 fail; 1215 expect() calls; Ran 346 tests across 21 files. [6.55s].
- `.spur/run/1555-build/improvement-review-heavy-green.log`: 10 pass; 0 fail; 58 expect() calls; Ran 10 tests across 1 file. [49.62s].
- `.spur/run/1555-build/turn-perf-serial-green.log`: 2 pass; 0 fail; 202 expect() calls; Ran 2 tests across 1 file. [16.45s].
- `.spur/run/1555-build/repo-wide-final.log`: 64 pass; 0 fail; 805 expect() calls; Ran 64 tests across 6 files. [3.20s].
- `.spur/run/1555-build/factory-production-final.log`: 8 pass; 0 fail; 43 expect() calls; Ran 8 tests across 2 files. [634.00ms].
- `.spur/run/1555-build/server-continuation-production-root.log`: 42 pass; 0 fail; 144 expect() calls; Ran 42 tests across 2 files. [12.01s].
- `.spur/run/1555-build/member-cli-continuation-green.log`: 1 pass; 0 fail; 31 expect() calls.
- `.spur/run/1555-build/cli-generation-green.log`: 2 pass; 0 fail; 21 expect() calls; Ran 2 tests across 1 file. [1.98s].
- `.spur/run/1555-build/handoff-production-coverage-root.log`: 28 pass; 0 fail; 69 expect() calls; Ran 28 tests across 3 files. [743.00ms].
- `.spur/run/1555-build/external-job-production-root.log`: 42 pass; 0 fail; 136 expect() calls; Ran 42 tests across 2 files. [27.68s].
- `.spur/run/1555-build/serve-doctor-production.log`: 1 pass; 0 fail; 3 expect() calls.
- `.spur/run/1555-build/protocol-final-root.log`: 72 pass; 0 fail; 338 expect() calls; Ran 72 tests across 10 files. [2.53s].
- `.spur/run/1555-build/remaining-focused-root-green.log`: 297 pass; 0 fail; 833 expect() calls; Ran 297 tests across 14 files. [16.60s].
- `.spur/run/1555-build/server-final-root.log`: 109 pass; 0 fail; 308 expect() calls; Ran 109 tests across 4 files. [12.22s].
- `.spur/run/1555-build/cli-final-root.log`: 12 pass; 0 fail; 70 expect() calls; Ran 12 tests across 2 files. [1425.00ms].
- `.spur/run/1555-build/domain-final-root.log`: 29 pass; 0 fail; 104 expect() calls; Ran 29 tests across 2 files. [386.00ms].
- `.spur/run/1555-build/perf-deterministic-final.log`: 44 pass; 0 fail; 146 expect() calls; Ran 44 tests across 2 files. [14.14s].
- `.spur/run/1555-build/security-final-root.log`: 125 pass; 0 fail; 425 expect() calls; Ran 125 tests across 9 files. [888.00ms].
- `.spur/run/1555-build/full-gate-regressions-green.log`: 182 pass; 0 fail; 577 expect() calls; Ran 182 tests across 3 files. [5.99s].
- `.spur/run/1555-build/feature-service-root-final.log`: 144 pass; 0 fail; 1934 expect() calls; Ran 144 tests across 2 files. [1188.00ms].
- `.spur/run/1555-build/feature-receipts-root-green.log`: 81 pass; 0 fail; 1328 expect() calls; Ran 81 tests across 2 files. [10.96s].
- `.spur/run/1555-build/builtins-root-repeat-green.log`: 13 pass; 0 fail; 52 expect() calls; Ran 13 tests across 1 file. [164.00ms].
- `.spur/run/1555-build/feature-project-binding-root.log`: 2 pass; 0 fail; 24 expect() calls; Ran 2 tests across 1 file. [1364.00ms].
- `.spur/run/1555-build/batch-heavy.log`: 2 pass; 0 fail; 17 expect() calls; Ran 2 tests across 1 file. [67.17s].
- `.spur/run/1555-build/deadline-heavy.log`: 3 pass; 0 fail; 15 expect() calls; Ran 3 tests across 1 file. [2.56s].
- `.spur/run/1555-build/perf-receipt-guidance-green.log`: 46 pass; 0 fail; 171 expect() calls; Ran 46 tests across 2 files. [25.95s].
- `.spur/run/1555-build/turn-timing-retention-green.log`: 61 pass; 0 fail; 2756 expect() calls; Ran 61 tests across 2 files. [290.00ms].
- `.spur/run/1555-build/default-integration-gate-green.log`: 3 pass; 0 fail; 27 expect() calls; Ran 3 tests across 1 file. [4.27s].
- `.spur/run/1555-build/cli-receipt-guidance-green.log`: 2 pass; 0 fail; 23 expect() calls; Ran 2 tests across 1 file. [404.00ms].
- `.spur/run/1555-build/deferred-feature-dispatch-green.log`: 44 pass; 0 fail; 154 expect() calls; Ran 44 tests across 2 files. [5.17s].
- `.spur/run/1555-build/inflight-lane-race-green.log`: 83 pass; 0 fail; 267 expect() calls; Ran 83 tests across 4 files. [19.72s].
- `.spur/run/1555-build/cli-gate-override-green.log`: 7 pass; 0 fail; 95 expect() calls; Ran 7 tests across 4 files. [5.79s].
- `.spur/run/1555-build/default-gate-override-green.log`: 46 pass; 0 fail; 158 expect() calls; Ran 46 tests across 2 files. [8.64s].
- `.spur/run/1555-build/startup-reconciliation-quiet.log`: 58 pass; 0 fail; 203 expect() calls; Ran 58 tests across 4 files. [12.40s].
- `.spur/run/1555-build/mcp-input-green.log`: 31 pass; 0 fail; 106 expect() calls; Ran 31 tests across 3 files. [5.05s].
- `.spur/run/1555-build/cli-startup-recovery-green.log`: 7 pass; 0 fail; 95 expect() calls; Ran 7 tests across 4 files. [3.03s].

The Chromium artifact is `.spur/run/1555-build/board-conversation.json` with its screenshot.
The deadline process artifact is `.spur/run/1555-a2a-deadline-heavy.json`.
The JSON receipt records source and log SHA-256 hashes. Final project/feature checks are recorded
through the harness after this report is frozen; focused results alone are not a shippable claim.

## Remaining acceptance

R13/AC13 requires actual installed-agent serial/parallel runs, overhead <5%, ratio <=0.60,
at least two writers, full gates per landing <=1.2, finite measured input tokens and linear landings.
The runner enforces these targets and exits nonzero for missing evidence or a miss.
Qualified Claude Code 2.1.308 is installed under ignored `.spur/run`; actual attempts executed.
The CLI session quota is exhausted and reports a 1:10 p.m. Los Angeles reset. All live retries
were stopped. Evidence: `.spur/run/1555-build/claude-session-limit.json`. No passing batch
qualification exists; resuming after quota availability must still meet every original target.
Fixtures cannot substitute for that run. Task 1555 stays testing and G83 stays unshippable until it passes.

Earlier Dsh probes and an initial heavy run timed out. A later complete canonical feature run
passed the Dsh integration without any external tool patch. These diagnostics remain historical
reliability evidence; no assertion, timeout or skip was weakened.
