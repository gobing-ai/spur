---
schema_version: 1
name: "Wave 1: Stabilize history-anatomy arithmetic gate, active key reuse, and Phase 1 Option A E2E"
status: todo
template: feature-impl
created_at: 2026-12-18T21:26:03.523Z
updated_at: "2026-12-18T22:49:07.605Z"
feature_id: I628
priority: P1
tags:
  - self-improvement
  - history-anatomy
  - wave-1

estimate_hours: 5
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

- [ ] R1. Preserve and verify Option A: declared executor host survives fleet defaults, explicit non-host is refused by the builtin, and neither direct mutation nor task creation occurs before sealed explicit approval.
- [ ] R2. Verify arithmetic on Findings and Positive patterns with inline backticked calc expressions and 1e-4 non-integer tolerance; exact integer-result relations reject off-by-one and near-integer false results. Preserve existing grammar and missing-evidence diagnostics.
- [ ] R3. Enrich consumes the existing run-scoped active queued finding keys. Add optional sidecar consistency validation for a valid [] paired with at least one non-suppressed, keyed §7 remediation; preserve missing/malformed sidecar, cache-hit and genuinely empty/suppressed publication behavior. Correct stage can repair only candidate and its sibling sidecar.
- [ ] R4. Prove the bounded daily chain over yesterday's completed local calendar window publishes a validated report and hands off to a detached host-only review. A fixture with qualifying proposals must pause with a durable receipt and no effects; the live run may have no proposals and must record that observed outcome without manufacturing findings.

### Acceptance Criteria

- [ ] AC1 — Improvement review enforces Option A human approval across all waves (req: R1)
- [ ] AC2 — History-anatomy arithmetic gate audits Findings and Positive patterns with 1e-4 tolerance and inline calc extraction (req: R2)
- [ ] AC3 — History-anatomy enrich receives active queued finding keys and flags non-empty remediations paired with an empty sidecar (req: R3)
- [ ] AC4 — Phase 1 Option A daily loop completes end-to-end on a completed 24h window (req: R4)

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

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: I628

### History
