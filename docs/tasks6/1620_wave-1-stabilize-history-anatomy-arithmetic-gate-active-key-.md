---
schema_version: 1
name: "Wave 1: Stabilize history-anatomy arithmetic gate, active key reuse, and Phase 1 Option A E2E"
status: done
template: feature-impl
created_at: 2026-12-18T21:26:03.523Z
updated_at: "2026-12-19T01:02:58.537Z"
feature_id: I628
priority: P1
tags:
  - self-improvement
  - history-anatomy
  - wave-1

estimate_hours: 5
done_forced: "false"
done_reason: unforced close
---

## 1620. Wave 1: Stabilize history-anatomy arithmetic gate, active key reuse, and Phase 1 Option A E2E

### Background

Wave 1 builds on the shipped host executor precedence and detached async worker behavior. The code already has arithmetic tolerance, inline calc extraction, Positive patterns auditing, and an active queued-proposal snapshot. The remaining contract gap is that the enrich prompt never reads that snapshot and the structural gate cannot identify an explicitly empty proposal sidecar that contradicts eligible remediation options. The correction loop currently allows only candidate.md writes, so a new repairable sidecar check must also authorize repair of exactly that run's sidecar.

**Refine corrections (2026-12-18)**
- R1/R2 baseline already implemented: workflow-run-vars.ts:55-71 preserves YAML executor host; actions/improvement-review.ts:47-51 refuses non-host; history-anatomy.ts:354-459,590-598 implements 1e-4 tolerance, extraction and both-section audit. Existing workflow-run-vars.test.ts:83-88 and history-anatomy.test.ts:1252-1315 exercise these. Retain feature AC1/AC2 as regression and ship evidence, avoid duplicate implementation. Confirmed executable repro: evaluateCalcAssertion("10 / 2 = 5.0001") returns true while a rounded non-integer ratio passes as intended; pin exact integer-result relations per report contract.
- R3 valid: history-anatomy.yaml:239-244 writes active-proposals.json, but input at 255 names only SIM; require explicit read and key reuse. checkReportStructure at history-anatomy.ts:510 and runCacheCli check at history-anatomy-cli.ts:101 accept Markdown only; YAML 290/400/412 lacks sidecar-aware validation/repair. No daily-improvement-review.yaml exists: the daily job is config/config.example.yaml:55-60 and .spur/config.yaml, invoking history-anatomy then improvement-review asynchronously.
- R4 valid verification work: yesterday resolves previous local calendar day (history-anatomy.ts:735-798); daylight transitions can yield 23/25 hours. Detached launcher and host gate are baseline behavior, not new changes. Live evidence from previous run not independently retrieved; require a bounded fixture with proposals and an actual completed-day run, with no fabricated findings if the live day has none.
- 1492 AC5 explicitly covers missing AND malformed sidecars and cache hits. Restrict the new blocking finding to a syntactically valid empty array contradicting a deterministically eligible keyed option. All other sidecar ingestion remains advisory. Current dirty tree contains unrelated task 1619 and planning changes; no WIP tasks at audit. Preserve concurrent edits; isolate implementation.

### Requirements

- [x] R1. Preserve and verify Option A: declared executor host survives fleet defaults, explicit non-host is refused by the builtin, and neither direct mutation nor task creation occurs before sealed explicit approval.
- [x] R2. Verify arithmetic on Findings and Positive patterns with inline backticked calc expressions and 1e-4 non-integer tolerance; exact integer-result relations reject off-by-one and near-integer false results. Preserve existing grammar and missing-evidence diagnostics.
- [x] R3. Enrich consumes the existing run-scoped active queued finding keys. Add optional sidecar consistency validation for a valid [] paired with at least one non-suppressed, keyed §7 remediation; preserve missing/malformed sidecar, cache-hit and genuinely empty/suppressed publication behavior. Correct stage can repair only candidate and its sibling sidecar.
- [x] R4. Prove the bounded daily chain over yesterday's completed local calendar window publishes a validated report and hands off to a detached host-only review. A fixture with qualifying proposals must pause with a durable receipt and no effects; the live run may have no proposals and must record that observed outcome without manufacturing findings.

### Acceptance Criteria

- [x] AC1 — Improvement review enforces Option A human approval across all waves (req: R1)
- [x] AC2 — History-anatomy arithmetic gate audits Findings and Positive patterns with 1e-4 tolerance and inline calc extraction (req: R2)
- [x] AC3 — History-anatomy enrich receives active queued finding keys and flags non-empty remediations paired with an empty sidecar (req: R3)
- [x] AC4 — Phase 1 Option A daily loop completes end-to-end on a completed 24h window (req: R4)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-18T22:44:50.475Z

- Closed: existing working arithmetic and host routing are regression baselines; only confirmed residual fixes are new implementation. 1492 AC5 missing/malformed/cache behavior stays advisory.
- Closed: use explicit keyed §7 metadata and snapshot-grounded suppression; correct stage can write precisely candidate and run sidecar. No live approval or application in verification.

### Design

**Existing baselines and remaining changes.** Preserve fleetDefaultExecutorVar declared-var precedence (workflow-run-vars.ts) and host check in ImprovementReviewActionRunner. Arithmetic: reuse evaluateCalcAssertion/extractCalcAssertions/auditArithmetic in history-anatomy.ts; retain 1e-4 * max(abs(actual),abs(expected),1) for non-integers, check exact mathematical integer results of integer operands even after division, and keep invalid grammar distinct from false assertions. No new evaluator or executor path.

**Guard seam.** Freeze optional checkReportStructure second argument { proposals?: unknown; simMemory?: EvolutionMemoryResult; now?: Date } and CLI syntax anatomy-check <candidate.md> [--proposals <path>] [--sim-memory <path>]. The transport is the existing argv passthrough in apps/cli/src/commands/history/anatomy.ts; update synopsis/reference and runCacheCli('check') flag parsing. Only when a parsed sidecar is exactly [] evaluate a new §7 guard, with code remediation-sidecar-empty:<findingKey>. No blocking finding for absent/malformed/non-array/omitted sidecar; leave publish ingestion advisory. Do not gate cache-hit refresh, which does not re-enrich. Extract finding keys from existing §4 parser, inspect only §7 (stop at next level-2 heading), and freeze a documented per-option markdown block with labels **finding key:** (backticked §4 key), **target path:** (backticked concrete path), **hypothesis:** (text), plus the four existing remediation fields. Newly authored §7 keyed options must provide the machine-readable key/target/hypothesis; unkeyed options need no sidecar. Treat an option as suppressed only when the supplied run snapshot contains an active cooldown for exact (key,path) or a matching normalized negative hypothesis; a distinct new hypothesis with explicit overrideHypothesis follows EvolutionService's existing rule. Missing/malformed SIM snapshot confers no exemption. Share the existing pure normalization/suppression comparison where practical, never write ledger on check. If report explicitly has no qualifying keyed option, [] passes. A nonempty sidecar is still validated on ingest under 1492; full per-item reconciliation is out of scope.

**Workflow wiring.** Existing active-proposals.json snapshot in enrich is the SSOT; use existing proposals --status queued --limit 1000 --json (default is only 100), validate it is an array or use []; if the page reaches the cap, report snapshot bounded rather than infer that unlisted keys do not exist; explicitly list this run's active-proposals.json and SIM memory in enrich input so same target/key can be reused. Add --proposals and --sim-memory to structure-gate command.gate; in correct input describe repair of the exact candidate and sidecar when empty contradiction is found, add sidecar to correct-clean --expect and keep other paths forbidden. Preserve composition caps, correction budget, typed status and publish order. Update history-anatomy report-contract/operations and owning CLI/design references. No new noun/verb.

**Observability.** Existing packages/app/tests/services/history-anatomy.test.ts and history-anatomy-cli.test.ts: valid [] with eligible option fails, genuine empty/suppressed/missing/malformed pass, false suppression fails, multiple inline calc assertions and integer division boundary; run actual YAML structure/correct actions in existing workflow contracts. Existing workflow-run-vars tests and apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts cover host/approval/async handoff on explicit fixture. Use config/config.example.yaml daily job contract, source-local CLI and yesterday selector (previous calendar day, DST-aware). Record report bounds, provenance run ID, sidecar availability and review trace/receipt under .spur/run/ and .spur/memory/improvement-reviews/; no approval or mutation in E2E. A live zero-proposal day is valid, positive fixture supplies pause proof. No feature status change. Wave 2 assumes validated report/key grammar and exact local-day bounds.

### Plan

1. Inspect current source/linked CLI provenance, preserve unrelated dirty files in a clean implementation lane. Before edits run existing arithmetic, host and async regressions; write failing integer-division and valid-empty-sidecar guard cases using repo fixtures and no live mutation.
2. Implement optional check arguments and deterministic §7 eligibility/suppression matching, preserve 1492 AC5 missing/malformed/cache paths, update CLI synopsis and report grammar. Wire active-proposals snapshot read plus structure/correct sidecar repair paths; execute real shell/command fixture checks.
3. Run focused history-anatomy, workflow-run-vars, improvement-review CLI and contract tests; source-local workflow validate and composition checks, lint/typecheck, link/rebuild bundled CLI and bun run spur-check. Verify no scope drift to operator effect stages.
4. Run existing positive-case E2E fixture, then bounded live daily Option A on completed yesterday selector with no approvals. Capture actual run IDs, report/provenance and receipt, verify detached worker survives and pauses if proposals present; if no live proposals, record actual no-op and fixture proof. Record evidence through task pipeline.

### Solution

**Change map (all line numbers at the wip write, execution worktree `spur-new-runall-i628-cd97`)**

| Site | Change |
| --- | --- |
| `packages/app/src/services/history-anatomy.ts:397-470` | `evaluateCalcAssertion` folds integer operands as exact fractions (`exactRational`, BigInt) so an integer-valued relation stays exact through `/` — `10 / 2 = 5.0001` is a contradiction — while a genuinely non-integer result keeps the 1e-4 relative tolerance. |
| `packages/app/src/services/history-anatomy.ts:548-696` | `SimMemorySnapshot` + `ReportStructureOptions` (`proposals?`, `simMemory?`, `now?`), the §7 keyed-block parser (`parseKeyedRemediationOptions`), the `EvolutionService`-equivalent suppression check (`isOptionSuppressed`), and `auditRemediationSidecar` which flags `remediation-sidecar-empty:<findingKey>` only for a parsed `[]` sidecar beside an eligible (section-4 keyed, target path, hypothesis) non-suppressed option. |
| `packages/app/src/services/history-anatomy.ts:700-703,795` | `checkReportStructure(report, options?)` invokes the sidecar audit after `auditProjectedCandidates`; absent, malformed, non-array, omitted or non-empty sidecars add no finding. |
| `packages/app/src/services/history-anatomy.ts:225-236` | `parseProvenance` reads an explicitly empty rendered `coverage:` block as `[]`, so a zero-source window round-trips `validatedAt`/`runId` for improvement-review (defect found by the live daily run below). |
| `packages/app/src/services/history-anatomy-cli.ts:37-45,107-121` | `runCacheCli('check')` parses `--proposals <path>` and `--sim-memory <path>`; a missing or malformed JSON file reads as absent evidence. |
| `apps/cli/src/commands/history/anatomy.ts:19` | `anatomy-check` verb synopsis lists the two optional flags. |
| `config/workflows/history-anatomy.yaml:242-245` | Enrich snapshots queued proposals with `--limit 1000` and writes `-proposals-snapshot-bounded.txt` when the page reaches the cap. |
| `config/workflows/history-anatomy.yaml:255,290,400-415` | Enrich prompt names the snapshot + SIM memory read; structure-gate passes `--proposals <runId>-anatomy-proposals.json` and `--sim-memory <runId>-sim-memory.json`; correct may repair only the candidate and its own sidecar (`expectFiles`, `correct-clean --expect`). |
| `plugins/sp/skills/history-anatomy/references/report-contract.md:182-231` | Frozen keyed remediation option block (`**finding key:**`, `**target path:**`, `**hypothesis:**`, optional `**override hypothesis:**`) and the empty-sidecar gate grammar. |
| `plugins/sp/skills/history-anatomy/references/operations.md:55-68,115-118` | Enrich rubric step 6 and validate rubric carry the snapshot read, keyed block, and sidecar consistency rule. |
| `docs/design/history-anatomy.md:165-176` | Surface reference documents the gate's two flags and the `remediation-sidecar-empty:<key>` code. |
| `docs/design/closed-loop-self-improvement.md:24-35` | Wave 1 design reflects the shipped exact-integer rule, bounded snapshot, and sidecar repair scope. |
| `packages/app/tests/services/history-anatomy.test.ts:1328-1384,1385-1566,1568-1586` | Integer-division boundary, multiple inline assertions, the sidecar guard matrix (fail / no-evidence / cooldown / negative trial / override / false suppression), zero-source provenance round-trip. |
| `packages/app/tests/services/history-anatomy-cli.test.ts:937-1059` | CLI flag transport (module + process) and the graceful-degradation matrix. |
| `packages/app/tests/workflow/catalog-outcome-wiring.test.ts:367-452` | Pins the YAML `--proposals`/`--sim-memory`/`--expect` wiring and runs the YAML's own `anatomy-check` argv through the adapter (`[]` fails, repaired sidecar passes). |

**Scope boundary.** No new `spur` noun/verb; no evaluator or executor change; per-option reconciliation of a non-empty sidecar stays with 1492; the n=1 Option A host approval, arithmetic baseline, and detached launcher were already shipped and are kept as verified regressions.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/tests/services/workflow-run-vars.test.ts:82`; `apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts:166`; App focused suite: 320 passed, exit 0; CLI heavy E2E: 10 passed, exit 0 |
| R2 | MET | `packages/app/tests/services/history-anatomy.test.ts:1329`; App focused suite: 320 passed, exit 0 |
| R3 | MET | `packages/app/tests/services/history-anatomy.test.ts:1443`; `packages/app/tests/services/history-anatomy-cli.test.ts:985`; `packages/app/tests/workflow/catalog-outcome-wiring.test.ts:374`; App focused suite: 320 passed, exit 0 |
| R4 | MET | Historical closed-day provenance and publish PASS independently read from .spur/run/43de983f-1d00-435b-a6ac-d9f4f447279c-provenance.json and -anatomy-publish.status; source-local anatomy-check on candidate and sidecar returned PASS, exit 0; .spur/run/2bab5f12-4bb0-4e1a-a0e1-ac17b36f6805-summary.md prepare/done passed; CLI heavy E2E: 10 passed, exit 0 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | `packages/app/tests/services/workflow-run-vars.test.ts:82`; `apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts:166`; App focused suite: 320 passed, exit 0; CLI heavy E2E: 10 passed, exit 0 |
| AC2 | MET | command | `packages/app/tests/services/history-anatomy.test.ts:1329`; App focused suite: 320 passed, exit 0 |
| AC3 | MET | command | `packages/app/tests/services/history-anatomy.test.ts:1443`; `packages/app/tests/services/history-anatomy-cli.test.ts:985`; `packages/app/tests/workflow/catalog-outcome-wiring.test.ts:374`; App focused suite: 320 passed, exit 0 |
| AC4 | MET | command | Historical closed-day provenance and publish PASS independently read from .spur/run/43de983f-1d00-435b-a6ac-d9f4f447279c-provenance.json and -anatomy-publish.status; source-local anatomy-check on candidate and sidecar returned PASS, exit 0; .spur/run/2bab5f12-4bb0-4e1a-a0e1-ac17b36f6805-summary.md prepare/done passed; CLI heavy E2E: 10 passed, exit 0 |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

**Verdict:** PASS — all four requirements and four ACs trace to verified evidence; no P1–P3 findings.

| Priority | Dimension | Finding | Location | Disposition | Enforce |
| --- | --- | --- | --- | --- | --- |
| P4 (advisory) | Robustness | A zero-source daily window rendered a bare `coverage:` frontmatter line that `parseProvenance` read as an empty object, so improvement-review refused the published report ("lacks validated publication provenance"); fixed in `parseProvenance` to treat the explicitly empty rendered list as `[]` and pinned by a round-trip test. | `packages/app/src/services/history-anatomy.ts:225-236` | ACCEPTED | test |

**Functional traceability**

- **R1 (MET).** Option A baseline preserved: `packages/app/src/workflow/actions/improvement-review.ts:47` refuses a non-host executor, `packages/app/src/services/workflow-run-vars.ts:55` keeps a workflow-declared `executor: host` over fleet defaults, and the fixture E2E (`apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts`) proves pause-with-receipt and no effects before approval (10/10 pass, receipt `.spur/run/improvement-review-cli-e2e-receipt.json`).
- **R2 (MET).** `evaluateCalcAssertion` folds integer operands as exact fractions (`exactRational`, `packages/app/src/services/history-anatomy.ts:442`), so an integer-valued relation stays exact through `/` while a genuinely non-integer result keeps the 1e-4 relative tolerance; Findings and Positive patterns are both audited with inline backticked assertion extraction (`history-anatomy.test.ts:1328`).
- **R3 (MET).** Enrich reads the bounded queued-proposal snapshot (`--limit 1000` + `-proposals-snapshot-bounded.txt` marker) and SIM memory; `auditRemediationSidecar` (`history-anatomy.ts:677`) flags `remediation-sidecar-empty:<key>` only for a valid `[]` beside an eligible non-suppressed keyed §7 option using the `EvolutionService` suppression rule; structure-gate receives `--proposals`/`--sim-memory` and correct may repair only the candidate and its own sibling sidecar (`config/workflows/history-anatomy.yaml:290,400-415`); missing/malformed/non-array/non-empty sidecars and cache-hit paths stay advisory.
- **R4 (MET).** Live bounded daily chain over the completed `2026-12-17` local day (baseline `2026-12-16`): host-executor `history-anatomy` run `43de983f-1d00-435b-a6ac-d9f4f447279c` published a validated report (`docs/report/2026-12-17-history-anatomy.md`) with `[]` sidecar (zero imported records in the worktree DB — recorded, no findings manufactured), and `improvement-review.yaml --async` run `2bab5f12-4bb0-4e1a-a0e1-ac17b36f6805` finished `done` (review `ir-997684da4c5b694a7f7490ade`, no task, no effects). Fixture-with-proposals handoff covered by the heavy E2E suite.

**Architecture / SECUA notes**

- No new `spur` noun/verb; the gate stays in the deterministic core with a structural `SimMemorySnapshot` so the standalone-bundled module never imports the domain/service graph; suppression mirrors `EvolutionService` rather than duplicating it in the workflow.
- Composition: `workflow validate history-anatomy.yaml --json` valid with zero errors (pre-existing prompt/shell warnings only); every `agent.run` prompt stays under the 1000-char cap; the structure gate remains a `command.gate` with `softFail` true and the correction budget stays at two passes.

### References

- Feature: I628

### History

- 2026-12-18T23:24:12.178Z todo → wip (system)
- 2026-12-18T23:31:40.322Z wip → testing (system)
- 2026-12-18T23:31:41.424Z testing → done (system)

