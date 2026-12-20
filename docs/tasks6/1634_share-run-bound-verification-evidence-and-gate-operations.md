---
schema_version: 1
name: Share run-bound verification evidence and gate operations
status: done
template: feature-impl
created_at: 2026-12-20T08:26:39.256Z
updated_at: "2026-12-20T23:29:08.418Z"
feature_id: D67
priority: P2
tags:
  - verification
  - workflow
estimate_hours: 4

dependencies: ["1633"]
done_forced: "false"
done_reason: unforced close
---

## 1634. Share run-bound verification evidence and gate operations

### Background

Feature D67 R3; depends on 1633 baseline/fixture and seam map. Existing typed capture/validation are real, but apps/cli/src/commands/task/verdict.ts:117-137 binds the manifest/tree and packages/app/src/services/task-review-evidence.ts:294-418 projects requirement and AC rows plus rejection checks. Its optional cert.checks is parsed at :170-179 yet not projected. Markdown derivation intentionally ignores authored checks in the initial aggregate (packages/app/src/services/task-verdict.ts:59-75); completion checks reevaluate later. That leaves a standalone all-MET review susceptible to inconsistent final PASS unless actual gate and semantic findings are independently combined.

**Refine corrections (2026-12-20)**
- Existing certifier was assumed to cover all review findings → typed checks currently do not affect validation/aggregate and Markdown has a later guard → explicitly compose validated findings and real gate status into the final standalone canonical aggregate; preserve old paths and avoid weakening checks.
- Receipt identity was described as generic run binding → grade-specific gate reuse is WBS/current-tree and manifest carries run/tree; capture clears prior cert files → require fresh attempt identity, prevent cross-run and stale artifact reuse, distinguish evidence-only light from full receipt.
- Record gate ambiguously implied all non-PASS outcomes cannot be written → task-record-ops.ts:95-104 records real PARTIAL/FAIL Testing; restrict completion, not truthful final evidence.

### Requirements

- [x] R1. Reuse existing task gate, review-evidence, verdict and record operations, with the smallest shared application seam only where confirmed by 1633. Provide a standalone verification certification path through existing CLI/service operations that resolves exact declared criteria, current attempt/run/WBS/tree evidence and real task/gate check status.
- [x] R2. Reject missing, empty, malformed, stale, foreign, duplicate, missing-ID, or unsupported MET certificates and retain current legacy fallback only when typed input is absent. Ensure all-MET plus blocker/major finding or failed required gate cannot publish PASS; gate failure is blocking, major yields PARTIAL, minor/advisory remains nonblocking. Truthful non-PASS evidence remains recordable without transition.
- [x] R3. Preserve existing task-pipeline artifact paths, Markdown/typed compatibility and task record Testing projection for equivalent valid evidence; do not change general done policy, unrelated review modes or introduce a new public verb.

### Acceptance Criteria

- [x] AC1 — Certification rejects invalid or stale proof (req: R1, R2, R3)

Verification: AC1 covers R1-R3 via real source CLI gate/evidence/verdict/record fixture results, with typed/legacy supported inputs, severity and actual gate cases; task-pipeline compatibility tests confirm no regression.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T08:33:46.706Z

- Are authored findings sufficient for gate status? The gate result must come from the host-owned receipt/check, with semantic review separately validated.
- Can a non-PASS result be recorded? Yes, record final truthful evidence; only current PASS may advance.

### Design

- **Targets:** apps/cli/src/commands/task/{gate,verdict,record}.ts; packages/app/src/services/{quality-gate,task-review-evidence,task-verdict,verify-verdict,task-record-ops}.ts. Use existing `captureGateGitTree`, `readReceiptStatus`/ `readReceiptEvidenceStatus`, `captureReviewEvidence`, `validateTypedReview`, `finalizeVerdictRows` and `aggregateVerifyVerdict`. Existing public flags stay intact; any required additive internal input is narrowly scoped to standalone and documented against actual 1633 seam assessment.
- **Inputs/outputs:** existing `.spur/run/<attemptId>-review-evidence.json`, `-review-cert.json` and optional `-review-cert.md`, with TypedReviewCert v1 and run identity; use a retry-unique attempt ID derived from active workflow run plus visit, and preserve standard `.spur/run/<wbs>-verdict.json` only as final authoritative projection. Host captures manifest and trusted gate result, validates WBS/tree/current criteria before certifying, and rejects missing/invalid data; never allow a previous attempt or a new model-authored gate check to stand in for observed gate status. A light receipt can be evidence but cannot prove standalone full PASS. Provenance validation does not establish semantic relevance: the reviewer must judge whether observed proof supports each criterion. No model score or shadow decision gains completion authority.
- **Aggregation:** explicitly validate/project optional semantic check rows (existing `checks` input, minimal additive severity metadata if needed) into canonical VerdictCheck statuses and severity vocabulary; use shared aggregate with trusted independently observed gate and task-check rows, not an asserted Verdict line. Preserve historical typed certs without optional checks on callers that already allow them; standalone requires a truthful semantic findings result and fails closed if missing/invalid. Keep legacy Markdown fallback on typed absence only; enforce declared criterion coverage and current proof in standalone; do not silently accept rejected typed input or alter existing compatibility paths.
- **Record:** `spur task record <wbs> --verdict-file ...` owns final Testing/Review fallback; record PASS/PARTIAL/FAIL without advancing unless independently guarded PASS. No raw task writes. Avoid separate parser, handbuilt JSON PASS, or bypass of normal record guard. Reuse existing WBS/tree receipt lock; 1635 owns per-run orchestration and gate retries, 1636 owns call sites.
- **Proof:** apps/cli/tests/commands/task/verdict.test.ts, gate.test.ts, record.test.ts and packages/app/tests/services/task-review-evidence.test.ts, quality-gate-tree-receipt.test.ts; source-local CLI fixtures must verify invalid cert cannot overwrite/publish stale PASS, all-MET+red gate/blocker/major/minor outcomes, valid fallback and pipeline-light evidence behavior.

### Plan

1. Read 1633 baseline and map exact caller contracts; write executable regression fixtures before changes, including typed checks projection and all-MET/red gate (R1-R2).
2. Implement minimal reusable certification input/aggregation seam; bind attempts and current tree/declared criteria, preserve existing fallback and gate receipt semantics (R1-R2).
3. Exercise real task verdict/record CLI in isolated fixture projects and existing task-pipeline proof-chain tests; compare valid typed/Markdown Testing, verify rejection/record/transition semantics (R2-R3).
4. Publish shared operation contract and evidence for 1635; no changes to public verbs or unrelated gate owners.

### Solution

**Decision:** close the four confirmed gaps from task 1633 (G1 combined certification, G2 typed `checks` projection, G3 severity input, G4 SECUA priority table) with a minimal additive service seam over the existing gate/evidence/verdict operations — no new public verb, no workflow/engine change, pipeline caller contract preserved.

**Change map**

| File | Change |
| --- | --- |
| `packages/app/src/services/task-review-evidence.ts:63` | `TypedReviewRow.severity?` + `severity` in the cert schema; `ReviewEvidenceManifest.tier?` carries the receipt tier (`full`/`light`) captured from `CaptureReviewEvidenceInput.receipt` (`:59`, `:98`). |
| `packages/app/src/services/task-review-evidence.ts:335` | Gate evidence enforced independently of the row claims: a `gate:missing` entry or any non-`PASS` gate entry rejects (`gate-missing` / `gate-not-passing:<id>`); `requireFullGate` rejects a non-full receipt (`gate-not-full-tier:<tier>`). |
| `packages/app/src/services/task-review-evidence.ts:437` | Typed `checks` projected into `VerdictCheck[]` with canonical severity (`unknown-check-status`, `unknown-severity`, `duplicate-check-id`, `missing-proof`, `check-missing-id` rejections); `resolveCheckRefs` (`:501`) resolves `test:`/`gate:`/`command:` refs against the manifest and `path:line` anchors in-tree. |
| `packages/app/src/services/task-review-evidence.ts:550` | `certifyStandaloneVerification(...)` composes `validateTypedReview({ requireFullGate: true })` with the shared `finalizeVerdictRows` aggregate — the standalone certification path for 1635/1636. |
| `packages/app/src/services/task-verdict.ts:438` | `extractSemanticFindings` maps the legacy Markdown SECUA priority table (P1→blocker, P2→major, P3→minor, P4→advisory) into severity-bearing checks; `deriveVerdict` (`:64`) feeds them into `finalizeVerdictRows`, so an all-MET table carrying a blocker/major finding can no longer publish PASS. |
| `apps/cli/src/commands/task/verdict.ts:257` | `readReceipt` forwards the check receipt's `tier` into the manifest so the standalone path can require a full-tier receipt. |
| `packages/app/tests/services/task-review-evidence.test.ts` | New D67 1634 suite: checks projection/severity, malformed-row rejections, gate-not-passing/gate-missing, light-tier refusal, pipeline caller compatibility, tier capture. |
| `packages/app/tests/services/task-verdict.test.ts` | P1 blocker/major P2/P3 minor/P4 advisory aggregate mapping; SECUA table boundary tests updated to the new contract. |
| `apps/cli/tests/commands/task/d67-verification-baseline.test.ts:214` | Re-pointed F05/F06 to the closed G4 contract (`secua-finding:` projection; F06 now FAIL); added F29–F32 (typed checks blocker/major/minor + red-gate all-MET cert rejected via `gate-missing`). |
| `docs/design/workflow-owned-verification.md:20` | §2 records the resolved seam (1634). |
| `docs/reports/d67-verification-baseline.md:86` | F06 row annotated: gap G4 closed by 1634 (the frozen baseline line stays as the pre-migration record). |

**Evidence:** CLI fixtures F07/F29–F32 via `spur task verdict --from-answer` in the isolated git fixture root; unit tests for `certifyStandaloneVerification`. Probe: not-applicable (no public surface changed — no new verb/flag/route; `TypedReviewCert` gains an optional `severity` field only). Pre-check: `spur rule run --preset recommended-pre-check --fail-on warning` → 49 rules passed; biome clean; typecheck clean in `packages/app` and `apps/cli`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | apps/cli/src/commands/task/verdict.ts:135 wires shared standalone certifier, exact current full receipt and task check; config/workflows/verify-pipeline.yaml:249 binds workflow gate; real d67-final terminal PASS. |
| R2 | MET | 60 CLI tests PASS, 106 quality-gate/receipt tests PASS, d67-red FAIL, d67-process-3 invalid mixed refs FAIL, d67-exhausted FAIL; full-tier typed validation, absent-only fallback, exact coverage, source anchors and retained named test proof. .spur/run/d67-verification-adoption/reuse-manifest.json records named test from reused receipt. |
| R3 | MET | bun test tests/commands/task/verdict.test.ts tests/commands/task/d67-verification-baseline.test.ts tests/commands/task/record.test.ts tests/commands/task/verifyall-aggregate.test.ts (60 PASS); application evidence/aggregate/replay suites 105 PASS; hidden standalone option preserves task-pipeline typed/Markdown defaults. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | 60 focused CLI tests PASS; 106 gate receipt tests PASS; live final, red, invalid-proof and exhausted candidate traces in .spur/run/d67-verification-adoption/paired-results.json. Final repository and heavy stages passed in .spur/run/run_62c19af7-5c30-4d8c-8e6a-9e2113fa8c01-feature-verification.log:838 and :932; all 13 stages PASS, feature receipt invalidated by concurrent H41 merge. A current feature receipt is the separate remaining ship gate. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | secua-finding:1:P4 | — | No unresolved D67 implementation findings. Feature receipt refresh is pending on the concurrent merged tree. |

### References

- Feature: D67

### History

- 2026-12-20T08:29:03.201Z feature_id N → D67 (system)
- 2026-12-20T19:24:33.442Z todo → wip (system)
- 2026-12-20T19:25:24.136Z wip → testing (system)
- 2026-12-20T19:25:26.047Z testing → done (system)

