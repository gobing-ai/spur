---
schema_version: 1
name: Compose dogfood workflow and guarded ledger publication
status: done
template: feature-impl
created_at: 2026-12-20T18:15:23.529Z
updated_at: "2026-12-20T23:33:31.774Z"
feature_id: H41
priority: P2
tags:
  - workflow
  - dogfood
estimate_hours: 6

dependencies: ["1638", "1637"]
done_forced: "false"
done_reason: unforced close
---

## 1639. Compose dogfood workflow and guarded ledger publication

### Background

Feature H41 R2/R3; depends on 1638 baseline (which depends on completed 1655) and D67 1637. Current report validator packages/app/src/services/dogfood/report.ts:223 checks shape/cost/executed rows but not frozen plan, unique step identities, actual run status or mirror path; read-only probe validates partial plan/duplicate labels/mismatched path/running. Existing skill Phase 4 sets status before validate; tracked proof window freezes mirror, drift hash is porcelain-only; run path date+slug can collide. Workflow nested guard apps/cli/src/commands/workflow/run.ts:61-69 rejects engine subprocess descendants; current parent host work item receipt allows independent testee invocation after pause. Current 1655 corrected explicit review and fix command cases, remaining aliases/mutators confirmed by 1638. D67 1637 still todo.

**Refine corrections (2026-12-20)**
- Legacy report validation is shape only: require actual planned stable step/attempt IDs, observed evidence, plan coverage and two-path run identity plus existing validator before authoritative complete. Complete does not imply testee PASS (unresolved rows are allowed).
- Atomic dual publication impossible as single rename: per-file atomic validated candidate publication, canonical live ledger, durable intent/digest and final dual-readback receipt; recover mirror and no false terminal claim on interruption. Collision-safe reservation.
- Driver must be host executor; testee --agent scoped only. Execute actual documented user-facing invocation once per authorized attempt when parent engine paused; derive observation labels from artifacts, never replay a whole pipeline per label or clear nested-run guard.
- Content fingerprint instead of porcelain-only, run-attributed observed writes and unknown outcome handling; no blind retry of mutating testee. Separate step cursor from retry attempts and chained/drift documentary rows.
- Extend corrected classifier for additional documented omitted modes/aliases confirmed by baseline, preserve 1655/legacy signals and no unsupported claim arbitrary shell is read-only.

### Requirements

- [x] R1. Compose canonical config/workflows/dogfood-pipeline.yaml with host-only driver, deterministic normalized admission, frozen testee invocation and executable step/observation plan, bounded step cursor/attempts, actual outcome receipts and explicit no-progress/unknown/cap behavior. Use existing detector, expand confirmed residual aliases/mutation modes with regression cases; preserve 1655 diagnostics and default 2/explicit retry policy/driver-only observe.
- [x] R2. Record actual testee invocation and per-attempt status/log/evidence/usage, distinguish driver repairs and testee mutations from external/unknown drift, preserve proof-window mirror freeze and chain-follow read-only. Resume via actual work-item and child run receipts; never replay settled or uncertain mutating testee, never dispatch nested engine or fabricate model evidence; continue independent observable steps on exhausted ordinary failure as existing protocol permits.
- [x] R3. Independently finalize actual frozen plan and ledger, require validated candidate report identity/shape/cost and matching live/tracked content before authoritative complete receipt; per-file atomic publication and resumable mirror sync after proof window. Record aborted/incomplete truthfully, reserve unique report identity, no duplicate task sink or false complete. Preserve report schema @1.2 and legacy validator compatibility; workflow proof additional.

### Acceptance Criteria

- [x] AC1 — Dogfood work items and retries are bounded and resumable (req: R1, R2)
- [x] AC2 — Dogfood report publication is atomic and evidence certified (req: R3)

Verification: actual engine and isolated real workflow/shell testee fixture trace; stable attempts, drift/proof-window, retry/cap and dual-readback publication receipts; classifier and command parity also tested in 1640.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:27:51.099Z

- Driver executor? Always host; testee runs independent actual entry after pause. Preserve nested-run refusal.
- Complete means all testees pass? No, validated finalized report may truthfully include unresolved issues.
- Atomic pair? Per-file atomic writes plus one authoritative dual-readback receipt; recover interrupted publication, no false completion.
- D67 shared API? Pending 1637 landing; re-audit.

### Design

- Graph dogfood-pipeline.yaml kind state-machine, host-only driver. preflight → plan → select/execute → diagnose/repair → retry or settle → monitor → next → finalize → publish → done|aborted|blocked. Freeze runId, exact testee string/normalized argv, classification, testeeAgent (omitted forwards nothing), maxRetry (default 2 only when gate permits; validated explicit nonnegative int), chainFollow, save noop, full, task; separate driver executor=host. Resolve actual testee kind slash/skill/shell and supported invocation; no new public flags or engine. Existing command gate evaluateDogfoodGate and CLI result (pipelineDriving, mutatingFix, refuse, advisory). Normalize outer single-dash alias only, preserve quoted inner argv; cannot let inner max-retry satisfy outer. Reuse 1655 and add verified missing command/flag aliases from 1638, conservative explicit acknowledgement for unresolved potentially mutating testees; distinguish known read-only/diagnostic/help/dry-run from mutation and heavy advice, no blanket unsafe bypass. Preserve existing diagnostic precedence; unknown arbitrary shell/skill cannot be certified non-mutating by regex, require explicit policy when potential mutation unclassified, no extra mutation permissions. --max-retry 0 forbids driver repairs, not authorized testee writes, reporting or explicit --task sink.
- Plan run-scoped immutable step IDs/sequence and invocation group IDs. Derive semantic labels from testee contract; if whole command owns workflow stages invoke actual entry once and observe artifacts/trace, no split into invented executable steps; independently executable steps may be split only with documented entry and scope. Driver host work item pauses parent engine, then current session invokes actual workflow testee as independent top-level run without clearing SPUR_WORKFLOW_RUN_ACTIVE. Testee --agent forwarded only when supported, never selects driver; bind child run/session identity and actual observed output. Parent replay guard refusal respected. Default --next attribution boundary testing; --chain-follow only reads existing leg evidence, never executes missing leg. For unknown outcome reconcile child run/receipt/tree before retry; completed/mutating ambiguous attempt not replayed; ordinary failed step can use authorized driver fix and rerun same documented step within maxRetry fixes. Stable cursor and attempt IDs, initial attempt=1, retries maxRetry; stop unchanged/no-actionable progress; ordinary unresolved advances independent planned steps, blocked ownership/dependency holds affected steps with honest N/A/abort. No duplicate full workflow/gate or testee execution due to reporting.
- Durable ledger: .spur/run/dogfood/<runId>.md live, structured run/plan/attempt evidence .spur/run/<runId>-dogfood-*.json/log, report docs/dogfood/YYYY-MM-DD-<slug>-dogfood.md (first free historical path, same-run resume same reserved path; append run suffix on collision, never overwrite unrelated report). Preserve @1.2 report array/cardinality: executed step rows keyed frozen stable IDs, retries aggregated per row; drift:external documentary excluded, chained rows explicitly bound to observed chained legs and cardinality per existing protocol (not extra executions), N/A explicit. Keep per-attempt raw outcomes and provenance, relative paths and redacted untrusted logs. For mutating runs capture content-aware workspace before/after relevant path/HEAD/index proof using existing fingerprint primitives, not only git status. Bind observed owned changes; unexplained changes incl already dirty path content become P2 drift/unknown, never credit without evidence. Check before driver repair and finalize, and reconcile interrupted/mutating testee attempts. Preserve existing dirty tree advisory and proof-window tracked report freeze from first proof capture through final sensitive action; live only during window, do not sync while proof active. Unknown window or drift blocks mutation and false claims; avoid extra probes on pure observe-only read-only path.
- Publication: generate canonical final candidate from frozen plan and observed ledger, require all planned rows settled/N/A for complete, unique IDs/attempt binding, matching run and reserved paths, explicit final status, both footer paths, cost arithmetic/unknown provenance. Existing validateReport/CLI shape checker remains compatible (running candidate may validate shape); additional workflow gate certifies actual plan/ledger and candidate digest. Validate candidate before publishing complete, atomic rename each file after proof window closes, durable publication intent/digest; final authoritative complete receipt only after both paths read back identical validated bytes. Partial publish recover from canonical live candidate, do not claim terminal success until both validated/readback; invalid/missing evidence produces aborted/incomplete result. Complete means finalized report, result PASS/FIXED/UNRESOLVED separately. Mandatory six headings and footer even sparse, --full expands narrative; cost estimates clearly heuristic and unknown excluded. Optional task sink exactly once via existing task create review template and receipt/reuse, not attach to testee WBS; ambiguous create reconcile, no duplicate task. No nested workflow or generic new engine.
- Targets config/workflows/dogfood-pipeline.yaml, packages/app/src/services/dogfood/{pipeline-detect,report,gate-cli,validate-cli}.ts plus narrow owned publication/ledger service if needed, apps/cli/src/commands/agent/dogfood.ts, existing proof/receipt/host/workflow APIs (actual D67 1637 must land); tests packages/app/tests/services/dogfood/ and packages/app/tests/workflow/dogfood-pipeline.test.ts with actual engine and controlled local testee, existing plugin proof-window/contract fixtures. Test aliases/mutators/negative/retry zero, unknown/read-only, missing/partial/duplicate plan, interrupted attempt after possible mutation, drift already dirty same path, proof-window freeze, collision, failed/partial dual publication recovery, cost arithmetic unknown, actual workflow testee one top-level launch, chain-follow no dispatch, task sink dedup. Validate/dry-run and budget rationale; handoff graph/receipt and admission contract to 1640.

### Plan

- [x] Require 1638 baseline/1655 proof and landed 1637 actual shared API; author failing admission, identity, host and publication fixtures (R1-R3).
- [x] Compose host workflow, normalized detector/admission and frozen plan/cursor/actual testee receipt flow; reuse existing operations and explicit unknown classification (R1/R2).
- [x] Implement content-aware drift/proof-window, per-attempt transitions, bounded repair/resume and independent dual publication gate; prove actual engine and receipt recovery (R2/R3).
- [x] Validate/dry-run and composition budget; publish typed graph/ledger/admission contract and fixture results for 1640, no command activation here (R3).

### Solution

Goal: compose the host-only dogfood workflow with normalized admission, frozen testee plan/cursor, content-aware drift and guarded dual report publication (no command activation; 1640 follows).
Non-goals: wiring /sp:dev-dogfood or the legacy skill prose to the workflow, new workflow engine code, public CLI flags or nouns.
Addresses AC1 (R1, R2), AC2 (R3).

| Site | Change |
| --- | --- |
| `config/workflows/dogfood-pipeline.yaml:1` | Canonical state machine: preflight → plan → select → execute → diagnose → repair → monitor → next → finalize → publish → done/aborted/blocked; host-only driver, two host work items (execute/repair), route-token transitions, no nested workflow launch. |
| `apps/cli/config/workflows/dogfood-pipeline.yaml:1` | Generated bundled twin (`bun run bundle:config`). |
| `packages/app/src/services/dogfood/workflow.ts:1` | New deterministic run service: frozen plan + collision-safe report reservation (`createOrLoadDogfoodPlan`:455), content-aware snapshots/diffs (`captureWorkspaceSnapshot`:532), bounded attempts/repair/no-progress/unknown (`recordAttempt`:727), drift monitoring (`monitorRun`:880), @1.2 candidate + workflow certification (`buildReportCandidate`:1008, `finalizeDogfoodReport`:1215), per-file atomic publication + dual readback + proof-window freeze + task-sink dedup (`publishDogfoodReport`:1282), outer argv normalization. |
| `packages/app/src/services/dogfood/workflow-cli.ts:112` | Hidden `dogfood-run --action` transport (one logical command per YAML shell; writes route tokens + select vars files). |
| `packages/app/src/services/dogfood/pipeline-detect.ts:109` | Confirmed residual mutation modes (`dev-unit`, `dev-simplify`, `dev-debug`, `dev-gtd`, `dev-feature-change --apply`, `dev-gitmsg --commit/--squash`, `dev-pr-review fix`), installed `sp-*`/batch-scope aliases; 1655 diagnostics and read-only negatives preserved. |
| `packages/app/src/services/dogfood/pipeline-detect.ts:183` | `isUnclassifiedMutation` + `UNCLASSIFIED_MUTATION_REFUSE_MESSAGE`: arbitrary shell whose mutation cannot be ruled out requires the explicit retry policy; known read-only markers stay admitted. |
| `packages/app/src/services/dogfood/index.ts:10` | Export the new service, transport and admission symbols. |
| `apps/cli/src/commands/agent/dogfood.ts:68` | Register the hidden `spur agent dogfood-run` verb. |
| `apps/cli/tests/commands/surface-visibility.test.ts:46` | Hidden-verb set includes `dogfood-run`. |
| `packages/app/tests/services/dogfood/admission-residual.test.ts:1` | Residual mutation/alias/unclassified/outer-argv regression fixtures. |
| `packages/app/tests/services/dogfood/workflow.test.ts:1` | Service fixtures: reservation collision, bounded repair/no-progress/unknown, content drift on dirty path, certification, proof-window/partial-publication recovery, task-sink once. |
| `packages/app/tests/services/dogfood/workflow-cli.test.ts:1` | Hidden transport action cycles against a real temp git repo (healthy chain-follow, repair, missing-plan routes). |
| `packages/app/tests/workflow/dogfood-pipeline.test.ts:1` | Definition structure + actual engine host-executor E2E on a temp git project (healthy, chain-follow N/A, unknown, proof-window abort + resume, refused admission, non-host blocked). |
| `docs/design/workflow-owned-dogfood.md:58` | Landed contract §7 (graph, ledger, admission extension, publication gate, fixture ownership for 1640). |
| `docs/04_DESIGN.md:37` | Design index row updated to the landed composition + baseline link. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/dogfood/pipeline-detect.ts:109, packages/app/src/services/dogfood/workflow.ts:461, config/workflows/dogfood-pipeline.yaml:1 |
| R2 | MET | packages/app/src/services/dogfood/workflow.ts:538, packages/app/src/services/dogfood/workflow.ts:733, docs/design/workflow-owned-dogfood.md:58 |
| R3 | MET | packages/app/src/services/dogfood/workflow.ts:1221, packages/app/src/services/dogfood/workflow.ts:1288, docs/design/workflow-owned-dogfood.md:58 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | bun run test-pre-check (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/workflow-run-log-sink.test.ts tests/services/dogfood/admission-residual.test.ts tests/services/dogfood/pipeline-detect.test.ts tests/services/dogfood/workflow-cli.test.ts tests/services/dogfood/workflow.test.ts tests/services/workflow-cancel-external-service.test.ts tests/services/workflow-cancel-external.test.ts tests/services/workflow-catalog-scan.test.ts tests/services/workflow-clean-ops.test.ts tests/services/workflow-engine-continuation-production.test.ts tests/services/workflow-engine-evolution.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-handoff-dispatch.test.ts tests/services/workflow-handoff-production.test.ts tests/services/workflow-host-executor.test.ts tests/services/workflow-inspect-ops.test.ts tests/services/workflow-member-runner.test.ts tests/services/workflow-receipt-claim-race.test.ts tests/services/workflow-resume-ops.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-run-vars.test.ts tests/services/workflow-service.test.ts tests/services/workflow-trace-projection.test.ts tests/services/workflow-worktree-lease.test.ts tests/workflow/dogfood-pipeline.test.ts tests/workflow/workflow-catalog-parity.test.ts tests/workflow/workflow-eval-improvement-e2e.test.ts tests/workflow/workflow-inventory.test.ts tests/workflow/workflow-resolver.test.ts (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/workflow-run-log-sink.test.ts tests/services/dogfood/admission-residual.test.ts tests/services/dogfood/pipeline-detect.test.ts tests/services/dogfood/workflow-cli.test.ts tests/services/dogfood/workflow.test.ts tests/services/workflow-cancel-external-service.test.ts tests/services/workflow-cancel-external.test.ts tests/services/workflow-catalog-scan.test.ts tests/services/workflow-clean-ops.test.ts tests/services/workflow-engine-continuation-production.test.ts tests/services/workflow-engine-evolution.test.ts tests/services/workflow-engine-factory.test.ts tests/services/workflow-handoff-dispatch.test.ts tests/services/workflow-handoff-production.test.ts tests/services/workflow-host-executor.test.ts tests/services/workflow-inspect-ops.test.ts tests/services/workflow-member-runner.test.ts tests/services/workflow-receipt-claim-race.test.ts tests/services/workflow-resume-ops.test.ts tests/services/workflow-run-ops.test.ts tests/services/workflow-run-recording.test.ts tests/services/workflow-run-vars.test.ts tests/services/workflow-service.test.ts tests/services/workflow-trace-projection.test.ts tests/services/workflow-worktree-lease.test.ts tests/workflow/dogfood-pipeline.test.ts tests/workflow/workflow-catalog-parity.test.ts tests/workflow/workflow-eval-improvement-e2e.test.ts tests/workflow/workflow-inventory.test.ts tests/workflow/workflow-resolver.test.ts (PASS), cd packages/app && bun run typecheck (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Review Report — 1639

**Scope:** task 1639 diff (dogfood-pipeline.yaml, dogfood workflow services/CLI transport, admission extension, tests, design contract)
**Dimensions:** functional, security, efficiency, correctness, usability, architecture (focus all)
**Verdict:** PASS

##### Findings (ranked)

| # | Priority | Dimension | Finding | Location | Disposition | Enforce |
|---|----------|-----------|---------|----------|-------------|---------|
| 1 | P2 (major) | functional | Execute host work item prompt froze the testee invocation but omitted the testee-scoped `--agent` forwarding instruction; the frozen plan recorded `testeeAgent` while the host prompt could not apply it. | `config/workflows/dogfood-pipeline.yaml:178` | RESOLVED (prompt now forwards testee-scoped `--agent` only when non-empty; twin regenerated; re-certified on the new tree `37140a05…`) | test |
| 2 | P4 (advisory) | correctness | Host work-item prompt is not a slash command (composition advisory `agent-run-chars` warn only); the engine composes it verbatim from vars and the frozen invocation string stays the exact testee string. | `config/workflows/dogfood-pipeline.yaml:178` | ACCEPTED | prose |

##### Functional Traceability

| Req | Status | Evidence |
|-----|--------|----------|
| R1 | MET | `packages/app/src/services/dogfood/pipeline-detect.ts:109` residual mutation/alias classifier; `packages/app/src/services/dogfood/workflow.ts:461` frozen plan/cursor; `config/workflows/dogfood-pipeline.yaml:1` host-only graph |
| R2 | MET | `packages/app/src/services/dogfood/workflow.ts:538` content-aware snapshot/diff; `packages/app/src/services/dogfood/workflow.ts:733` bounded attempt/no-progress/unknown; `docs/design/workflow-owned-dogfood.md:58` landed contract |
| R3 | MET | `packages/app/src/services/dogfood/workflow.ts:1221` finalize + certification; `packages/app/src/services/dogfood/workflow.ts:1288` guarded dual publication; `docs/design/workflow-owned-dogfood.md:58` |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 — Dogfood work items and retries are bounded and resumable | MET | command | bun run test-pre-check (PASS) (`gate:rules:pre`); gate test packages/app (PASS) (`gate:test:packages/app`) |
| AC2 — Dogfood report publication is atomic and evidence certified | MET | command | gate test packages/app (PASS) (`gate:test:packages/app`); gate typecheck packages/app (PASS) (`gate:typecheck:packages/app`) |

**Next:** none — review certified PASS on the current tree; approval decision point closes the task.

Verdict: PASS

### References

- Feature: H41

### History

- 2026-12-20T21:53:12.344Z todo → wip (system)
- 2026-12-20T22:01:49.549Z wip → testing (system)
- 2026-12-20T22:01:50.885Z testing → done (system)

