---
name: history-anatomy
description: "Independent owner of diagnostic interpretation over already-imported history — the daily/ad-hoc mode contract, a closed finding taxonomy, the twelve-section report contract, and the enrich/validate rubrics. Triggers: history-anatomy, run the daily report, ad-hoc diagnosis, find issues over history."
requires: [local-fs]
license: Apache-2.0
version: 1.0.0
metadata:
  author: spur
  platforms: "claude-code,codex,openclaw,opencode,antigravity,pi"
  category: analysis-core
  interactions:
    - pipeline
    - inversion
  pipeline_steps:
    - report
    - identify
    - propose
    - generate
  openclaw:
    emoji: "🩺"
see_also:
  - sp:issue-finding
  - sp:spur-cli
  - sp:spur-dev
---

# sp:history-anatomy

Owns **interpretation only** over already-imported history. It decides which arguments are legal
in which mode, what counts as evidence, how findings are keyed and graded, and what a published
report must contain, plus the rubrics its `enrich` and `validate` operations follow. It reads the
artifact plane only and leaves raw history files, the corpus, docs, and sources unchanged; all
orchestration lives in `history-anatomy.yaml` (0660).

The workflow is the typed artifact producer: every current and baseline result has an explicit run-scoped artifact path and source, selector, and artifact provenance. Reports cite those exact
paths as evidence identity and never use `latest.json` as evidence identity.

This body routes to the three references; the procedure lives there (the BODY_BUDGET shape — a
fresh skill stays outside the BASELINE exemption map).

**Choose the mode first.** The single entry is `--mode daily|ad-hoc` (default `daily`):
`references/modes.md`.

**Then hold the report to the contract.** Every report must contain the twelve sections and every
finding the full field set, with evidence rules and an explicit comparability verdict:
`references/report-contract.md`.

**Then apply the operations.** The workflow calls `enrich` to author the model half, and
`validate` to gate a candidate report; neither operation launches a workflow:
`references/operations.md`. Enrich also emits the typed proposal sidecar the publish stage
ingests into the RSI proposal queue (feature I622), after reading Self-Improvement Memory so a
dead end is not re-proposed — [report-contract.md § Typed proposal sidecar](references/report-contract.md#typed-proposal-sidecar-i622--1492-r5).

## Primary directive

### Evidence rules

- Treat the forensics artifact as the only evidence plane. When the artifact cannot support a
  dimension, report a **telemetry gap** as `not available`; read raw history files only through
  their importer path.
- Every causal claim requires **two independent signals**, or a labelled hypothesis with a
  confirmation path. Every finding must carry at least one evidence anchor; state each finding
  with its anchor.
- Support every trend, delta, or percentage with a comparable baseline. State `not comparable`
  when the baseline is insufficient or materially different, and reserve every comparison for a
  supported baseline.
- Verify every cited anchor against the artifact before publishing; cross-check each claim
  against the evidence ledger and cite the source artifact or `path:line`.
- Key findings on a **stable key** so rewording preserves recurrence identity.
- Attribute each finding to a systemic owner surface; the report evaluates systems and processes
  rather than individuals.

### Proposal rules

- Present remediation as **proposals only**: an owner surface, expected impact, a verification
  method, and reversibility. Validate each proposal against the report contract and document
  every unsupported claim as a telemetry gap.
- Keep the report free of applied changes, diffs, or commands it claims to have run.

## Read the references

| Reference | Owns |
| --- | --- |
| [`references/modes.md`](references/modes.md) | The daily/ad-hoc mode matrix, bounds normalization, the DST-aware calendar-day rule, and the fail-loud message shape. |
| [`references/report-contract.md`](references/report-contract.md) | The twelve sections (in order), the per-finding field set, the closed category vocabulary, the stable-key grammar, the evidence rules, comparison semantics, recurrence classes, and the positive-pattern / remediation standards. |
| [`references/operations.md`](references/operations.md) | The `enrich` and `validate` operation rubrics; neither launches a workflow. |
