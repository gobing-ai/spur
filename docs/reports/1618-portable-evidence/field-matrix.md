# Field-by-field evidence matrix — Spur evidence vs Superskill promotion requirements (task 1618)

Sources pinned for this review: Spur at the execution commit of batch `runall-1617-1618-b818`
(worktree branch `sp/runall-1617-1618-b818`, base `99f810072c`); sibling Superskill at
`b1fa6fbf7093e23ac161ded34cc4a9b11618aacd` (refinement observed `67cb2e93`; the 1617 bundle
recorded `b1fa6fbf`; no diff in `plugins/cc/skills/anti-hallucination`). Evidence bundle:
`docs/reports/1617-native-skill-pilot/`.

Verdict vocabulary: **present** (consumer predicate satisfiable today) · **gap** (no consumer
predicate/field) · **absent** (not produced by this pre-adoption pilot) · **fail** (produced but
fails the predicate).

| # | Semantic requirement | Producer field / path (type) | Consumer predicate / source | Observed value / digest | Verdict | Gap |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Full source bytes identity | `ImprovementState.sourceHashes: Record<string,string>` (`packages/app/src/workflow/actions/measured-improvement.ts:109`, filled at `:849-853`); 1617 `manifest.host.superskillSource.skillFileSha256` | Superskill baselines by `computeBaselineAnchorHash` — a hash of goal-anchoring **frontmatter + negative constraints**, not the full bytes (`../superskill/apps/cli/src/operations/evolve.ts:389-403`, applied at `:1231`) | `f4a3561fa5e9f0e6cf5764bd7ce129cf9bf54e465db974ab3532121a46d6ecaa` (recomputed, predicate P2 pass) | **gap** | No consumer predicate accepts a full-source digest; the anchor is a strict subset |
| 2 | Candidate / emitted bytes identity | `baselineHashes` / `incumbentHashes` (`measured-improvement.ts:110-111`); `ImprovementOutcomeEvidence.adoption.adoptedTargetHashes` (`packages/app/src/workflow/improvement/outcome.ts:32`); 1617 `manifest.emittedFiles` (17 files) + `arms.*.manifestHash` (adapter algorithm) | Superskill apply gate compares replayed candidate/base text (`evolve.ts:456` `runGate`, `:1229` apply path); empirical replay scores text (`../superskill/packages/core/src/quality/replay.ts:14,40,53`); **no digest binding** of candidate bytes | emitted `.claude/skills/anti-hallucination/SKILL.md` = source hash (bundle makes **no candidate edit**); arm hashes recorded | **gap** (consumer) / **absent** (a real candidate) | Consumer must bind full candidate digests; 1617's "candidate" is the unchanged skill, so P10 has nothing to qualify |
| 3 | Outcome assertions (mandatory + score) | `Measurement.score: number`, `passed: boolean`, `samples: RawSample[]` (`measured-improvement.ts:76-84`); adapter `score` / `passed` (`config/improvement/evaluators/loaded-skill-behavior.mjs:563-578`) | Superskill replay `scoreExact` / `scoreRule` / `aggregateHard` (`replay.ts:14,40,53`), `loadEvalCases` (`eval-cases.ts:189`) | 1617: positive 6/6 mandatory pass; near-miss 0/12 (frozen exact-match vs trailing period); I65 comparator candidate 0/1, controls qualified (`i65/final-envelope.json`) | **fail** | Mandatory outcome failed in 12/12 rows; nothing to promote |
| 4 | Execution identity (executor / model / version / settings) | `ImprovementState.executor: string` (`measured-improvement.ts:107`); `ImprovementOutcomeEvidence.measurementContextKey` (`outcome.ts:15-16`); 1617 row `model`, `claudeCodeVersion`, `sessionId`, bridge `executionIdentity.settingsHash` | Superskill gate has **no execution-identity predicate** — `GateInput` carries scores, margin, anchor, skeptic only (`evolve.ts:411-420`) | `claude-opus-5-5`, Claude Code `2.1.352`, settingsHash `5d9e0176…26ac9`, 12 distinct session ids (P5 pass) | **gap** | Consumer cannot refuse a mismatched model/host today |
| 5 | Trace availability and limits | `Measurement.samples: RawSample[]` (`measured-improvement.ts:77-83`); 1617 `results.json` row `tracePath`/`traceDigest`/`traceComplete`, `settings.sessionTimeoutMs`/`totalBudgetMs` | Superskill gate has **no trace or limit predicate** (`evolve.ts:456-540`) | 12/12 traces complete and digest-verified; limits declared in `manifest.settings` (P6 pass) | **gap** | No consumer field for native trace availability |
| 6 | Calibration + finalValidation verdict | `ImprovementState.calibration` (`measured-improvement.ts:128`), `finalValidation.verdict` with `baseline`/`winner` (`:135-146`), persisted `receipt.json` at `.spur/run/<runId>-measured-improvement/` (`:274, :1492`) | Superskill gate requires structural checks, delta/prune, optional empirical replay, anchor and skeptic (`evolve.ts:456-540`) — no calibration concept | 1617: **no workflow receipt**; only a direct adapter envelope (`i65/final-envelope.json`) | **gap** (consumer) / **absent** (producer) | Direct adapter envelopes must never be read as workflow final receipts (P9 fail) |
| 7 | I66 proposal / measurement context + adopted hashes | `ImprovementOutcomeEvidence` (`outcome.ts:14-37`): proposalId, measurementContextKey, adoption.adoptedTargetHashes, postAdoptionVerification | Superskill applies through its own local gate and replay; a Spur outcome is evidence, not an authorisation | Pre-adoption pilot: no adoption, no outcome trial written | **absent** (by design) | Cannot authorise promotion; P11 records the limit |
| 8 | Cost | `Measurement.costUsd: number \| null` (`measured-improvement.ts:78`); 1617 row `costUsd`, `results.summary.perArm.*.costUsd` | Superskill gate has no cost predicate | 12/12 rows reported `total_cost_usd`; total `0.8276` USD; comparator `0.2199866` USD | **present** (unknown-cost allowed explicit) | None |
| 9 | Bundle integrity (evidence is the artefact the manifest names) | `manifest.json` + `results.json` digests; `verification.json` replay | No Superskill consumer reads Spur bundles today | `verify.py` replay: 0 problems, 4/4 negative cases refused | **gap** | Consumer binding point for a portable bundle does not exist |

## Minimal additive extension (proposal only — no schema edit, no adapter implementation)

One additive, versioned field at the existing receipt boundary — `receipt.json`
(`.spur/run/<runId>-measured-improvement/`, `measured-improvement.ts:274)`, schema version bump
only, **never required by old readers**:

```jsonc
"evidenceBinding": {                       // additive, optional, versioned
  "schemaVersion": 1,
  "sourceHashes": { "<path>": "<sha256>" },      // full bytes, not the frontmatter anchor
  "candidateHashes": { "<path>": "<sha256>" },   // the bytes actually evaluated
  "executionIdentity": { "executor": "", "model": "", "version": "", "settingsHash": "" },
  "calibration": "pass|fail|pending",
  "finalValidation": { "verdict": "pass|fail", "baselineScore": 0, "winnerScore": 0 },
  "traceDigests": ["<sha256>"],
  "limits": { "sessionTimeoutMs": 0, "totalBudgetMs": 0 }
}
```

- **Producer owner:** Spur measured-improvement (I63–I66) — `measured-improvement.ts`, `outcome.ts`.
- **Consumer owner:** Superskill `runGate` (`evolve.ts:456`) reads `evidenceBinding` as an additive
  evidence source beside its own anchor/delta/replay/skeptic gates; it never replaces them.
- **Compatibility:** receipts without the field read as *unavailable*, never as *passing*; a
  missing field yields refusal (`insufficient`/`unsupported`), never promotion.
- **Refusal semantics (checker predicates):** P1 changed digest → insufficient; P2/P3 mutated
  source or candidate bytes → insufficient; P5 identity mismatch → insufficient; P6 unavailable
  trace → unsupported for native claims; P7 mandatory outcome failure → insufficient; P9 missing
  workflow receipt → insufficient. A sufficient verdict is review input only and grants no apply or
  promotion permission (P11).

## Capability ownership

| Owner | Scope | Source of record |
| --- | --- | --- |
| **I69** | Enforce-over-prose; routes pruning to Superskill | feature I69 (done) |
| **H85** | Usage-driven surface reduction | feature H85 |
| **J8** | Agent/model/role pairing evidence from history | feature J8 |
| **F5** | Execution pipeline | feature F5 |
| **I63–I66** | Measured-improvement experiment, lineage, outcome validation, receipts | `packages/app/src/workflow/actions/measured-improvement.ts`, `improvement/{prepare,lineage,outcome}.ts`, `docs/design/measured-improvement-lineage.md` §5 |
| **I67** | Proposal admission / campaign (not activated, not needed) | feature I67 |
| **I651 / task 1617** | Native discovery/activation qualification + paired ablation evidence | `docs/reports/1617-native-skill-pilot/` |
| **Superskill** | Skill authoring, evaluation, replay, pruning, apply (standalone local gate) | `../superskill/apps/cli/src/operations/evolve.ts`, `packages/core/src/quality/{eval-cases,replay}.ts` |
