---
schema_version: 1
name: Verify measured improvement evidence against Superskill promotion requirements
status: done
template: standard
created_at: 2026-12-17T23:32:11.993Z
updated_at: "2026-12-18T00:43:54.265Z"
feature_id: I651
priority: P2
estimate_hours: 3

dependencies: ["1617"]
done_forced: "false"
done_reason: unforced close
---

## 1618. Verify measured improvement evidence against Superskill promotion requirements

### Background

I651 requires a portable-evidence qualification decision after 1617 delivers its native activation and paired-ablation pilot. Spur's measured-improvement final receipt persists contract, source/baseline/incumbent hash maps, repeated measurements and final validation (packages/app/src/workflow/actions/measured-improvement.ts:79-147,1492). I66 binds proposal/measurement context and separately verifies adopted target hashes (packages/app/src/workflow/improvement/outcome.ts:14-37). Superskill owns the actual skill lifecycle and apply decision.

**Refine corrections (2026-12-17)**
- Superskill's existing baseline anchor is a hash of goal-anchoring frontmatter and negative constraints, not the complete source bytes (../superskill/apps/cli/src/operations/evolve.ts:389-403). Its optional empirical gate scores replayed candidate/base text. A portable full-source/candidate digest binding is a qualification requirement, not an assertion that Superskill already accepts a Spur receipt.
- I65 declared-body output evidence cannot prove native discovery; task 1617 provides a separately labeled native matrix. Direct evaluator envelopes must not be confused with final workflow receipts. Missing real-host evidence is an explicit gap, never inferred from synthetic fixtures.
- I66 outcome evidence concerns actual adopted bytes and verified settlement; this pilot is pre-adoption and must not manufacture a promotion or write an outcome trial.

### Requirements

- [x] R1. Consume the 1617 bundle and inspect actual I65/I66 receipt formats against Superskill's current local gate and replay source. Produce a field-by-field evidence mapping for source/base, candidate/emitted bytes, outcome assertions, execution identity, trace availability and limits; independently recompute hashes against available bytes.
- [x] R2. Demonstrate qualification/refusal using positive, missing-field, changed-base, changed-candidate, failed mandatory outcome and unsupported-trace examples, preserving standalone Superskill replay. Specify a versioned additive extension only for demonstrated gaps; this task delivers evidence and a proposed contract, with any implementation deferred for operator approval.
- [x] R3. Identify current owners of pstack techniques and the portable handoff, including existing I65/I66/I67/I69 and Superskill replay/apply. Exclude new public API, schema or execution/storage implementation, adoption, promotion and edits to Superskill.

### Acceptance Criteria

- [x] AC1 — Existing receipts support a decision on portable evidence (req: R1, R2, R3)
  - Given 1617's manifest/results, available original and candidate bytes, I65 receipt or explicit refusal, and pinned Superskill source, when an offline checker recomputes identities and applies each required evidence predicate, then the report gives sufficient, insufficient or unsupported with reasons and a source-linked field matrix.
  - Given altered base/candidate bytes, absent evidence, failed required assertions, mismatched model or unavailable trace, when the same checker runs, then the evidence is refused or classified unsupported and cannot authorize promotion. Positive control is accepted only with matching complete evidence; synthetic controls are labeled and cannot qualify a real host.
  - The resulting recommendation specifies only demonstrated missing fields at an existing versioned boundary, names owners, and preserves the standalone Superskill gate and replay path.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-17T23:54:12.293Z

- Closed: use the 1617 bundle as the only pilot evidence source; do not launch another model run or settle an I66 outcome.
- Closed: this task is an offline report/contract qualification. Superskill changes and any receipt extension remain separately proposed work, subject to operator approval.

### Design

#### Inputs and source authority

Dependency 1617 must be done before execution. Consume docs/reports/1617-native-skill-pilot/{README.md,manifest.json,results.json,fixtures/,raw/} plus recorded I65 envelopes/receipt paths and digests; if a required artifact is absent or inaccessible, retain an insufficient/unsupported row and refuse positive qualification. Do not rerun the matrix. Inspect source-local Spur at actual commit and sibling Superskill at actual full commit (67cb2e9 observed at refinement); record versions and any drift. No writes outside Spur.

Use packages/app/src/workflow/actions/measured-improvement.ts ImprovementState/Measurement and layout (receipt.json under .spur/run/<runId>-measured-improvement/), config/improvement/evaluators/loaded-skill-behavior.mjs envelope and manifests, packages/app/src/workflow/improvement/{prepare,lineage,outcome}.ts, docs/design/measured-improvement-lineage.md §5. Compare ../superskill/apps/cli/src/operations/evolve.ts computeBaselineAnchorHash, GateInput, runGate and re-evaluate/apply order (389,411,456,1229); ../superskill/packages/core/src/quality/{eval-cases,replay}.ts. Superskill gate includes structural checks, delta/prune, optional empirical replay, anchor and skeptic; a Spur receipt is evidence for a prospective consumer, not a substitute for those gates. No new API.

#### Offline decision

Report a table with semantic requirement, producer field/path and type, consumer predicate/source, observed value/digest, verdict and gap. Verify exact source tree and emitted variant mapping via manifest paths and SHA-256; compare original source and candidate bytes against sourceHashes/baselineHashes/incumbentHashes where applicable, respecting path scope and canonical manifest hashing (adapter manifestHash algorithm rather than equating unrelated digests). Distinguish reduced candidate from incumbent if no actual candidate won. Require all mandatory results, paired repetitions, actual session model/host/settings identity, trace completeness and limits in native results; require calibration and finalValidation verdict with baseline/winner passed for genuine workflow receipts. Direct adapter envelopes have only their actual available fields. Cross-check contract/evaluator/input identity and I66 proposal/measurement context when present; adopted hashes are checked only against actual adoption evidence, which this pre-adoption pilot does not generate. Unknown cost is allowed and explicit. Missing mandatory evidence or hash/model mismatch fails qualification; unavailable native trace yields unsupported for native claims; complete matching evidence may be sufficient for review but never grants apply permission.

Produce a deterministic offline replay checker (task-local script or documented executable assertions, no shared runtime) and fixtures under docs/reports/1618-portable-evidence/: README.md, field-matrix.md, cases.json and results.json with referenced hashes, commands and positive/negative verdicts. Cases include each single-field failure independently (missing base/candidate, mutated source/emitted tree, identity drift, mandatory outcome failure, incomplete pair, unknown trace, changed evidence digest) and an internally consistent positive fixture. Label synthetic truth separately from the actual pilot verdict. If gap exists, name minimal additive versioned field(s) and producer/consumer owner, compatibility for old receipts (missing fields unavailable) and refusal semantics; no schema edits or adapter implementation. A complete local standalone Superskill gate remains the existing owner of review and apply. Include ownership mapping I69 enforce-over-prose, H85 surface usage, I63–I66 experiment/lineage, I67 campaign, J8 agent/model/role pairing, F5 execution pipeline and Superskill skill replay/pruning/apply, cite feature records and actual source. Evidence-only scope for product code; report and checker artifacts constitute the requested diff (requireDiff). Bound offline execution to 15 minutes and zero model calls; retain partial results if unavailable.

mutationPolicy: none

### Plan

- [ ] R1: Confirm 1617 is done and locate/hash evidence manifest, raw references, fixture and receipt bytes; record missing inputs and pinned source versions. Inspect actual receipt structures and Superskill gate/replay paths.
- [ ] R1/R3: Populate field matrix and ownership map, recomputing identities with the producer's actual hash algorithm. Distinguish source, emitted bytes, workflow incumbent and proposal settlement.
- [ ] R2: Write offline assertion cases before the checker; run positive synthetic and each negative case, then actual 1617 evidence. Record repeatable command, verdict and reason per row, including unknown trace and absent workflow receipt.
- [ ] R2/R3: Write qualification report and smallest justified extension proposal if any, including version compatibility and no automatic application. Run applicable task gate and hand off evidence for operator review through the existing idea process if an implementation is indicated.

### Solution

| File | Change |
| --- | --- |
| `docs/reports/1618-portable-evidence/README.md` | Qualification verdict (`insufficient`), predicate table, case matrix, replay commands, recommendation and limits |
| `docs/reports/1618-portable-evidence/field-matrix.md` | Field-by-field mapping of Spur producer fields to Superskill consumer predicates with observed digests and gaps; minimal additive `evidenceBinding` extension; capability ownership map (I69, H85, J8, F5, I63–I66, I67, I651/1617, Superskill) |
| `docs/reports/1618-portable-evidence/qualify.py` | Deterministic offline checker: predicates P1–P11 over synthetic and actual bundles, zero model calls, no network |
| `docs/reports/1618-portable-evidence/cases.json` | Synthetic positive + eight single-field negatives + the actual-1617 case with declared expectations |
| `docs/reports/1618-portable-evidence/results.json` | Verdict per case (12/12 match expectation), reasons and predicate states |
| `docs/reports/1618-portable-evidence/run.sh` | Repeatable offline command |

Evidence-only scope: no production source, API, schema, shared runtime, Superskill edit or model call. The report and checker artifacts are the requested diff.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/reports/1618-portable-evidence/field-matrix.md:15, docs/reports/1618-portable-evidence/README.md:11 |
| R2 | MET | docs/reports/1618-portable-evidence/results.json:296, docs/reports/1618-portable-evidence/qualify.py:123 |
| R3 | MET | docs/reports/1618-portable-evidence/field-matrix.md:55, docs/reports/1618-portable-evidence/README.md:50 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | bunx biome check docs/reports/1617-native-skill-pilot/fixtures/cases.json docs/reports/1617-native-skill-pilot/i65/bridge-log.jsonl docs/reports/1617-native-skill-pilot/i65/final-envelope.json docs/reports/1617-native-skill-pilot/i65/host-bridge.mjs docs/reports/1617-native-skill-pilot/i65/project/bindings.json docs/reports/1617-native-skill-pilot/i65/project/cases-final.json docs/reports/1617-native-skill-pilot/i65/project/cases-tuning.json docs/reports/1617-native-skill-pilot/i65/run-i65.sh docs/reports/1617-native-skill-pilot/manifest.json docs/reports/1617-native-skill-pilot/pilot.py docs/reports/1617-native-skill-pilot/raw/current-near-miss-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/current-near-miss-r2.stream.jsonl docs/reports/1617-native-skill-pilot/raw/current-positive-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/current-positive-r2.stream.jsonl docs/reports/1617-native-skill-pilot/raw/no-skill-near-miss-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/no-skill-near-miss-r2.stream.jsonl docs/reports/1617-native-skill-pilot/raw/no-skill-positive-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/no-skill-positive-r2.stream.jsonl docs/reports/1617-native-skill-pilot/raw/reduced-near-miss-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/reduced-near-miss-r2.stream.jsonl docs/reports/1617-native-skill-pilot/raw/reduced-positive-r1.stream.jsonl docs/reports/1617-native-skill-pilot/raw/reduced-positive-r2.stream.jsonl docs/reports/1617-native-skill-pilot/results.json docs/reports/1617-native-skill-pilot/run.sh docs/reports/1617-native-skill-pilot/verification.json docs/reports/1617-native-skill-pilot/verify.py docs/reports/1618-portable-evidence/cases.json docs/reports/1618-portable-evidence/qualify.py docs/reports/1618-portable-evidence/results.json docs/reports/1618-portable-evidence/run.sh (PASS), bun run test-pre-check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| ID | Severity | Finding | Disposition |
| --- | --- | --- | --- |
| P3 | medium | The 1617 bundle's "candidate" is byte-identical to the source skill (no candidate edit), so no candidate change exists to qualify (P10/P3 in `qualify.py`) | Recorded as evidence insufficiency; a future run needs a real candidate edit |
| P3 | medium | 1617 near-miss mandatory assertions failed 12/12 (frozen expectation vs trailing period); the actual-bundle verdict is `insufficient` on P7 | Reflected in the verdict; no re-scoring performed here |
| P3 | low | Superskill consumer has no predicates for full-source/candidate digests, execution identity, trace availability or calibration (gaps rows 1–6, 9) | Captured in `field-matrix.md`; additive `evidenceBinding` proposal only, implementation deferred to operator approval |
| P4 | low | Synthetic positive control is fixture truth only and cannot qualify a real host | Labeled `synthetic` in every result row; documented in README |

Residual risk: the checker validates evidence shape and identity, not the truth of the evaluated claims; `sufficient` never grants apply or promotion permission; Superskill source inspected at `b1fa6fbf` (refinement observed `67cb2e93`, no skill-directory diff).

Disposition: PASS — offline report/contract qualification complete; no implementation, no schema edit, no promotion.

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History

- 2026-12-18T00:43:29.218Z todo → wip (system)
- 2026-12-18T00:43:52.709Z wip → testing (system)
- 2026-12-18T00:43:54.256Z testing → done (system)

