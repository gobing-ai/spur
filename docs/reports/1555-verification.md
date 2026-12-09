# Task1555 verification

Requirements/AC verdict: **PASS for the operator-approved correctness scope**. All15 requirements have executable evidence; task closure does not claim successful performance qualification. Final lifecycle state is owned by the canonical task record.

## Explicit scope decision

Robin accepted the CLI-first/optional-native recommendation and requested the simplest honest1555 closure plus a separate task for all simplification recommendations.1555 Q&A/Design records the decision. The extra ready-stage prerequisite requiring a quantitatively successful native run was transferred to [task1558](../tasks5/1558_simplify-agent-execution-with-cli-first-dispatch-and-optiona.md). Thresholds, code checks, raw measurements and benchmark qualification behavior remain unchanged. No force-done override is used.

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
| R13 | MET | `docs/reports/fleet-perf-batch-2026-12-08.json:1` — complete actual serial/parallel negative acceptance: all eight tasks landed, provenance/tokens/gates complete, ratio0.6633037757474113 and overhead0.1193 correctly produce qualificationPass=false/pass=false and exit1. Operator-approved scope split in1555 Q&A/Design transfers performance/simplification work to1558; no benchmark target or result is changed. |
| R14 | MET | `packages/app/tests/workflow/stage-handoff.test.ts:21` — native persisted action order, equal timestamps, same-state retries, strict legacy correlation and visible missing evidence |
| R15 | MET | `packages/app/tests/workflow/fleet-dispatch-native-loopback.test.ts:237` — real HTTP and SQLite failover, selected-route restart and unknown-outcome no replay |

## Actual performance remains unqualified

[Native report](fleet-perf-batch-2026-12-08.json), SHA-256 `43d35ee83438976ce2ae9b0f5bf72e7cbe5e128193d6800233bf8b69388493a1`.

| Metric | Actual | Qualification target |
| --- | --- | --- |
| Parallel/serial | 0.663304 | <=0.60 |
| Parallel overhead | 11.93% | <5% |
| Actual full gates/landing | 1.0 | <=1.2 |
| Median measured input tokens | 46 | finite positive measurement |
| Tasks landed | serial4 + parallel4 | all frozen tasks |

The complete real run has no measurement error, exact native histories and linear landings. Its qualificationPass and real pass remain false; command exit1 is the correct tested negative result. Both complete failed Claude runs remain retained. Task1558 owns the unresolved performance goals and any future explicit owner decision to revise/retire their promise.

## Verified implementation and code gates

Warm native attribution/lease cleanup, SDK identity presentation, gate execution audit, complete provenance/workloads, exact native terminal retention and lane-disposal safety are covered by the linked failure-first regressions. The frozen runtime passed all13 G83 stages:14,175 regular tests,64 repository-wide tests and178 heavy tests,0 failures and one existing skip.49 pre/3 post rules, coverage certification, lint/typechecks and build passed; Cloudflare checks passed on the same application source.

Runtime sources are unchanged from the complete13-stage code PASS. This approved scope/documentation change uses targeted task/consistency checks and normal completion guards, recorded in task1555 Testing/Review and `.spur/run/1555-resume/approved-split-checks.json`. The JSON report retains source/log hashes. G83 remains active for backlog follow-up1558; this closure does not claim feature completion or successful performance qualification.

Dsh checks use `CHOKIDAR_USEPOLLING=1` because native FSEvents close deadlocks on this macOS host; that upstream limitation is explicit. No global profile, external SDK, dependency or toolchain was changed.

The historical Codex0.164.0 trial is withdrawn. Simplification implementation belongs to1558; it is not advertised as shipped. No root staging, commit, push or release performed.
