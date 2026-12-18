# Task 1618 — portable-evidence qualification against Superskill promotion requirements

Feature **I651**. Depends on task 1617 (done). Offline report and contract qualification: no
production source, API, schema, shared runtime, Superskill edit or model run. Zero model calls, no
network — the checker runs in well under a second.

## Verdict

| Question | Answer |
| --- | --- |
| Does the 1617 bundle carry evidence a Superskill consumer could accept today? | **insufficient** — mandatory near-miss assertions failed in 6/6 near-miss rows, the "candidate" is byte-identical to the source (no candidate change to qualify), and there is no measured-improvement workflow receipt (only a direct adapter envelope) |
| Does Superskill have predicates for the fields Spur already produces (full-source/candidate digests, execution identity, trace availability)? | **No** — `runGate` (`../superskill/apps/cli/src/operations/evolve.ts:456`) takes scores, margin, a frontmatter anchor and a skeptic; its baseline anchor hashes only frontmatter + negative constraints (`:389-403`) |
| Is a portable contract needed? | **Yes, minimal and additive** — one optional `evidenceBinding` field on the existing `receipt.json` boundary, old receipts read as *unavailable*, never as passing (see `field-matrix.md`) |
| Can this evidence authorise promotion or apply? | **No** — a `sufficient` verdict is review input only; adoption (I66) is absent pre-adoption by design, and the standalone Superskill gate remains the owner of review and apply |

Actual-bundle predicates: P1 digest pass, P2 source pass, P3 candidate pass, P4 matrix complete,
P5 identity pass, P6 traces complete, **P7 mandatory outcome fail**, P8 activation signal pass,
**P9 workflow receipt fail**, P10 candidate distinct fail (no bound baseline/winner receipt), P11
adoption absent.

Synthetic positive control: `sufficient` — it is labeled `synthetic` in every result row and can
never qualify a real host.

## Files

```text
docs/reports/1618-portable-evidence/
  README.md           this report (decision, limits, how to replay)
  field-matrix.md     field-by-field mapping + minimal additive extension + ownership map
  cases.json          synthetic fixtures (positive + single-field negatives) and the actual case
  qualify.py          deterministic offline checker (predicates P1–P11, no I/O beyond the files)
  results.json        verdict per case (19 cases, all matching their declared expectation)
  run.sh              repeatable command: bash run.sh
```

## Commands

```bash
# repeatable offline run (writes results.json)
bash docs/reports/1618-portable-evidence/run.sh

# the 1617 bundle it reads (read-only)
bash docs/reports/1617-native-skill-pilot/run.sh --offline
```

Limits: offline execution bound 15 minutes (observed < 1 s); zero model calls; inputs read-only. If
any required 1617 artifact is absent the checker records a missing-input bundle and returns
`insufficient` instead of qualifying.

## Case matrix (`results.json`)

| Case | Source | Expectation | Verdict |
| --- | --- | --- | --- |
| `synthetic-positive` | synthetic | sufficient | sufficient |
| `missing-base` | synthetic | insufficient | insufficient |
| `missing-candidate` | synthetic | insufficient | insufficient |
| `mutated-source` | synthetic | insufficient | insufficient |
| `mutated-candidate` | synthetic | insufficient | insufficient |
| `identity-drift` | synthetic | insufficient | insufficient |
| `mandatory-failure` | synthetic | insufficient | insufficient |
| `incomplete-pair` | synthetic | insufficient | insufficient |
| `unknown-trace` | synthetic | unsupported | unsupported |
| `changed-evidence-digest` | synthetic | insufficient | insufficient |
| `missing-receipt` | synthetic | insufficient | insufficient |
| `actual-1617-pilot` | actual | insufficient | insufficient |

## Predicates the checker applies

| Predicate | Meaning | Failure verdict |
| --- | --- | --- |
| P1 | bundle digest recomputes from the manifest/results identities | insufficient |
| P2 | source bytes recompute to the recorded source hashes | insufficient |
| P3 | candidate bytes recompute to the recorded emitted hashes; arm manifests present | insufficient |
| P4 | 12 rows present, one per arm × case × repetition (paired) | insufficient |
| P5 | model + host version match the frozen identity in every row | insufficient |
| P6 | every row has a complete trace | unsupported |
| P7 | every row's mandatory assertion passed | insufficient |
| P8 | an `activation: loaded` claim carries a load event (never inferred from outcome) | insufficient |
| P9 | genuine measured-improvement workflow receipt with calibration + finalValidation pass and contract/source/baseline/incumbent hash maps | insufficient |
| P10 | candidate bytes differ from baseline/incumbent | insufficient |
| P11 | adoption evidence present | recorded as `absent` — a limit, never a qualification |

## Recommendation

1. Accept `field-matrix.md` as the portable-evidence field mapping; no schema or adapter change is
   made here.
2. If the operator wants a consumer-side contract, the smallest justified change is the optional
   `evidenceBinding` field on `receipt.json` (producer: Spur I63–I66; consumer: Superskill
   `runGate`), with old receipts reading the field as unavailable. That is separately proposed work,
   not part of this task.
3. Do **not** re-run the 1617 matrix to rescue qualification from this bundle: a fresh run needs a
   re-frozen near-miss expectation (normalization rule) and a real candidate edit before anything
   is promotable.
4. Superskill's standalone local gate (`evolve.ts` deterministic → delta/prune → empirical replay
   → anchor → skeptic) remains the owner of review and apply; a Spur receipt is evidence for a
   prospective consumer, never a substitute for those gates.

Verification hardening: missing candidate bytes, duplicate row IDs, failed final baseline, wrong receipt winner, unknown activation, trace digest mismatch and changed row content each have independent negative controls. The checker binds receipt hash maps to supplied bytes and replays native traces. The actual bundle has only the comparator entry snapshot; full historical emitted-tree bytes and an externally anchored bundle digest remain unavailable. Qualification stays insufficient.
