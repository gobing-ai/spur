# Task 1555 verification

Verdict: **FAIL**. G83 is **not shippable** on this evidence. The implementation at
`66e448a8d` and the combined working tree do not satisfy all fifteen requirements.
Task Testing/Review and `.spur/run/1555-verdict.json` own the final gate results.

## Scope

This is the inline `sp-dev-verify 1555 --auto --agent inline --next --force --focus all --fix all`
pass. Existing implementation claims were checked against production callers, real SQLite/HTTP
probes, focused suites and regression failures. No paid agents were invoked. The task remains
the single owner of unfinished work; no follow-up task was created and no completion override
was used.

Concurrent changes appeared in `config/workflows/task-pipeline.yaml`, its escalation/proof-chain
tests, plugin resilience tests and handoff tag-error handling. They were preserved and included
in verification; they are not attributed to this verifier. This pass did not edit workflow YAML.

## Corrections made during verification

Each correction below was preceded by a failing executable check.

- Expire the long-lived doctor provider's memory cache after 60 seconds.
- Reject non-ISO and impossible receipt timestamps through the installed Zod validator.
- Keep the feature-completion recovery trigger when the completion guard declines.
- Validate inline receipt shape, exclusive answer forms and actual host-pause eligibility before
  external-job settlement or receipt persistence.
- Reserve dispatch time for HTTP polling after a silent SSE stream.
- Resolve failover delivery keys to the original stage execution contract.
- Require an orchestrator claim and GTD strategy instead of treating a writer claim as a consumer;
  reject historical run rows as evidence of a new handoff's acceptance.
- Record an escalated action as an unknown receipt outcome rather than `done`.
- Carry context through native HTTP sends, storage and task projection; native continuation sends
  both task/context IDs. Unsupported local continuation is refused before enqueue, rather than
  creating unrelated work. This is a fail-closed repair, not completed continuation support.
- Measure parallel member time as the union of actual member intervals; persist interval endpoints
  in fixture receipts instead of subtracting summed configured sleeps from parallel wall time.

The real HTTP/database probe now preserves supplied contexts. It still receives HTTP 400 for
same-task local continuation: R7 is explicitly incomplete.

## Requirement traceability

| Requirement | Status | Evidence and remaining obligation |
| --- | --- | --- |
| R1 | MET | Pool/dispatcher lease tests and CLI loop session tests exercise active-turn retention and settlement. |
| R2 | MET | `FleetService.effectiveMembers` supplies resolve, generated specs and member addresses; the real service projection suite passes. |
| R3 | PARTIAL | Cache expiry is fixed, but `fleet-executor-health.ts:73` still converts probe failures to an unexplained empty roster; production diagnostic evidence is missing. |
| R4 | PARTIAL | Recovery retries a declined callback, but `apps/cli/src/commands/agent/shared.ts:580` still supplies neither feature sync nor completion to the runtime. Recovery completion markers also identify only the feature, not a reopening/landing generation. |
| R5 | PARTIAL | Structured handoffs exist; accepted host receipts do not write a settled handoff, paused artifacts overwrite the per-state path, and verdict/attempt propagation remains incomplete. |
| R6 | PARTIAL | Escalated receipts no longer say done; `A2aTaskService.task` still derives only submitted/working/terminal states, so real local input-required escalation has no successful engine round trip. |
| R7 | PARTIAL | Native client identities and receiver refusal are fixed. The receiver still has no same-task resume port, and duplicate/multi-question/restart continuation has no production proof. |
| R8 | PARTIAL | Consumer and historical-run checks are improved. `handoff-dispatch.ts` still does not enforce `autoEligible`, fresh task readiness or exact request identity; successful acceptance tests inject a fake acceptance predicate. |
| R9 | PARTIAL | The real silent-stream test now proves polling occurs. `token()` does not forward its abort signal to the credential subprocess; a real subscription probe took 315 ms despite a 20 ms abort. A 401 refresh also reuses the original relative helper timeout. |
| R10 | PARTIAL | Send storage and protocol task projection preserve context. `GlobalAgentBar.tsx:455` still sends without retaining context; timeline reads still filter by `threadId`, so project/member-scoped conversation grouping remains incomplete. |
| R11 | PARTIAL | Shape/eligibility validation now precedes writes. `workflow-resume-ops.ts:261` still mutates pause metadata and writes the receipt before `svc.resumeRun` takes engine ownership; a losing concurrent resume has no no-write proof. |
| R12 | MET | Canonical strict parsing rejects malformed nested receipts, timestamps, enums, IDs and answer conflicts; strict receipt and actual resume suites pass. |
| R13 | UNMET | Interval arithmetic is corrected. `fleet-e2e.ts:2047` still invokes fixture-only batch mode without real-agent settings; there is no real qualification receipt, measured token corpus or proven target result. |
| R14 | PARTIAL | Selection uses timestamps/attempt numbers, not persisted action order. `stage-handoff.ts:38` accepts arbitrary timestamp strings and same-state retry records are excluded. |
| R15 | PARTIAL | Distinct keys now reach the execution envelope. Candidate order still determines the first key and no durable selected-member identity is restored on restart. |

## Remaining findings, by severity

All items stay within task 1555's existing requirements and acceptance criteria.

| Severity | Requirement | Required next implementation and proof |
| --- | --- | --- |
| P2 major | R6/R7 | Implement correlated local input-required projection and receiver resume. Prove implement/review/remediate questions, two answers, duplicate/restarted answers and lane retention through the real engine and service/HTTP storage path. |
| P2 major | R11 | Place receipt and pause-metadata persistence behind the actual engine ownership claim; race two continuations and prove the loser writes nothing. |
| P2 major | R4 | Bind the existing guarded FeatureService sync/verification path in production composition, including receipt ports; scope recovery markers to the landing generation and prove last-task completion, reopened features and post-landing restart recovery with real lifecycle guards. |
| P2 major | R5 | Write truthful settled host handoffs on receipt acceptance, preserve earlier settled attempts, and propagate verdict/questions/files and native attempt identity across all executors. |
| P2 major | R8 | Enforce automatic eligibility, fresh readiness, declared authorized consumer identity and exact accepted request identity. Prove actual dispatch instead of injected acceptance; keep rest/offline/manual/partial outcomes truthful. |
| P2 major | R10 | Retain/reset Board context at project/member boundaries and prove conversation isolation plus independent planning-task linkage through real sends. |
| P2 major | R13 | Implement real-agent batch flag plumbing and measurement, collect raw model/gate/token provenance, run authorized real calibration, and bind the real verdict/exit status to every qualification target rather than the ratio-only `pass` field. Fixture arithmetic alone cannot clear this AC. |
| P2 major | R15 | Persist/reload the selected member and its delivery key independently of roster ordering; prove reordered restart reattachment with actual InboxService/A2aTaskService storage. |
| P2 major | R3 | Surface actionable doctor refresh failures and prove bounded liveness refresh in production composition without model/auth probes. |
| P2 major | R9 | Propagate cancellation to credential subprocesses, including subscription token acquisition, and charge a 401 refresh against the remaining absolute deadline. Existing body/SSE tests pass but do not cover this live-helper failure. |
| P3 minor | R14 | Order handoffs by persisted native action/attempt identity; validate legacy timestamps and report ambiguity. Prove equal timestamps, retries and more than three stages using real persisted action rows. |

## Evidence and limits

Focused application verification passed 348 tests across 17 files at that checkpoint; server
verification passed 92 tests and CLI session verification passed 10 tests. Later fixes have their
own red/green logs. The final project gate and any changed totals are recorded through the task
harness, not inferred from these checkpoints.

The final targeted heavy suite failed the batch ratio assertion (`receipt.pass` was false);
its foreground-convergence scenario passed. This is a fresh failure, not classified as an
existing failure or waived as timing noise. The pure interval/qualification suite passed 15 tests.

The project gate passed lint/typecheck and all 49 pre-check rules, then reported **13,989 passed,
2 failed**. The concurrent workflow change had left a stale action index in the composition
fixture; it was corrected and its five tests pass. The same-gateway remote-dialog failure did
not reproduce in isolation (one test passed). The full-gate failure remains recorded; no green
whole-tree certificate is claimed after these focused checks. Raw coverage was 99.07% functions
and 98.90% lines; failed tests prevented a successful project gate/post-check result.

`bun run build` and `bun run test-cf` passed. The first project-gate attempt was blocked by a
live SQLite writer; the retry cleared that lock. No importer or server was stopped.

`spur feature check G83 --as done --strict --json` returned FAIL: the feature's old completion
receipt is stale and task 1555 is incomplete. G83 remains `active`; 1555 remains `testing`.
`task verdict` and `task record` persisted FAIL with all fifteen requirement and AC rows.

Reproduction artifacts are under `.spur/run/1555-verify/`, including
`protocol-probe.ts`, `protocol-probe.json`, `token-budget-probe.ts`, `token-budget-probe.json`,
regression red/green logs and focused suite logs.
The probe uses in-memory migrated SQLite and the real Hono module; it starts no agent or daemon.
The runtime receipt `docs/reports/1555-runtime-e2e-receipt.json` records partial evidence and source
hashes; its existence must not be read as a passing qualification receipt.

The bounded verification fix policy is: “if a fix doesn't move a requirement to MET after one
retry, report the residual and stop” (`sp-code-verification/SKILL.md`, Step 12). Failed criteria
block `--next`; they are not waived by `--auto` or `--force`.
