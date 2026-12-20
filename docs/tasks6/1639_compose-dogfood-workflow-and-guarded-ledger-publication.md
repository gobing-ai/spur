---
schema_version: 1
name: Compose dogfood workflow and guarded ledger publication
status: todo
template: feature-impl
created_at: 2026-12-20T18:15:23.529Z
updated_at: "2026-12-20T19:27:51.100Z"
feature_id: H41
priority: P2
tags:
  - workflow
  - dogfood
estimate_hours: 6

dependencies: ["1638", "1637"]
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

- [ ] R1. Compose canonical config/workflows/dogfood-pipeline.yaml with host-only driver, deterministic normalized admission, frozen testee invocation and executable step/observation plan, bounded step cursor/attempts, actual outcome receipts and explicit no-progress/unknown/cap behavior. Use existing detector, expand confirmed residual aliases/mutation modes with regression cases; preserve 1655 diagnostics and default 2/explicit retry policy/driver-only observe.
- [ ] R2. Record actual testee invocation and per-attempt status/log/evidence/usage, distinguish driver repairs and testee mutations from external/unknown drift, preserve proof-window mirror freeze and chain-follow read-only. Resume via actual work-item and child run receipts; never replay settled or uncertain mutating testee, never dispatch nested engine or fabricate model evidence; continue independent observable steps on exhausted ordinary failure as existing protocol permits.
- [ ] R3. Independently finalize actual frozen plan and ledger, require validated candidate report identity/shape/cost and matching live/tracked content before authoritative complete receipt; per-file atomic publication and resumable mirror sync after proof window. Record aborted/incomplete truthfully, reserve unique report identity, no duplicate task sink or false complete. Preserve report schema @1.2 and legacy validator compatibility; workflow proof additional.

### Acceptance Criteria

- [ ] AC1 — Dogfood work items and retries are bounded and resumable (req: R1, R2)
- [ ] AC2 — Dogfood report publication is atomic and evidence certified (req: R3)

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

1. Require 1638 baseline/1655 proof and landed 1637 actual shared API; author failing admission, identity, host and publication fixtures (R1-R3).
2. Compose host workflow, normalized detector/admission and frozen plan/cursor/actual testee receipt flow; reuse existing operations and explicit unknown classification (R1/R2).
3. Implement content-aware drift/proof-window, per-attempt transitions, bounded repair/resume and independent dual publication gate; prove actual engine and receipt recovery (R2/R3).
4. Validate/dry-run and composition budget; publish typed graph/ledger/admission contract and fixture results for 1640, no command activation here (R3).

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: H41

### History
