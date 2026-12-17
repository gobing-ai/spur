---
schema_version: 1
name: Qualify native skill activation and paired outcome ablation through existing experiments
status: todo
template: standard
created_at: 2026-12-17T23:32:11.989Z
updated_at: "2026-12-17T23:32:12.043Z"
feature_id: I651
priority: P2
estimate_hours: 5

---

## 1617. Qualify native skill activation and paired outcome ablation through existing experiments

### Background

I65 already verifies declared loaded skill manifests and frozen execution identity; native discovery and action proof are explicitly outside its contract (docs/design/measured-improvement-evaluator-catalog.md:125,168). I69 already covers enforce-over-prose. A paired real-host pilot is needed before pruning shipped skills.

### Requirements

- [ ] R1. Exercise positive and near-miss prompts through isolated actual host discovery with pinned emitted skill bytes; collect activation evidence or explicit unsupported outcomes.
- [ ] R2. Compare current, reduced and no-skill variants against frozen representative inputs with independently checkable task outcomes, repeats, actual executor/model/host identity, variant hash, cost or unknown cost, and declared run limits.
- [ ] R3. Retain the existing experiment runtime, configured executors and history ownership. Document which existing capabilities satisfy each pstack technique.

### Acceptance Criteria

- [ ] AC1 — Native activation and non-activation are observable (req: R1)
- [ ] AC2 — Paired ablation trials produce bounded comparable evidence (req: R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Use the existing I65 loaded-skill profile, measured-improvement contracts and I67 bounded campaign where applicable. Qualify the native discovery control separately from prompt-body replay. Use host-supported tracing and external artifact assertions; report unsupported rather than inventing a trace. Run a minimal pilot on a representative first-party skill and a supported host, with a second host where already available. A new profile is justified only if the pilot records a gap.

### Plan

- [ ] Read existing I65 profile, I67 campaign and trace contracts; select a shared representative skill fixture with Superskill owner.
- [ ] Freeze activation/non-activation cases, variants, outcome assertions, identities and repetitions; run negative and positive controls.
- [ ] Run bounded paired trials through the current executor and capture data, cost and trace availability.
- [ ] Produce repeatable command, artifact paths and assessment of remaining gaps; run applicable checks.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History
