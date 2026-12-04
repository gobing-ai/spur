---
schema_version: 1
name: Resolve and persist qualified improvement profiles
status: todo
template: feature-impl
created_at: 2026-12-04T18:47:09.858Z
updated_at: "2026-12-04T18:47:09.914Z"
feature_id: I64
priority: P2
tags:
  - measured-improvement
  - goal-first
estimate_hours: 6

---

## 1531. Resolve and persist qualified improvement profiles

### Background

Implements: R1 — Resolve profile settings reproducibly. First independently verifiable slice: a versioned profile plus project/run bindings resolves to managed artifacts without invoking an evaluator. Own packages/config improvement schema/init projection, bundled profile manifests, application resolver and shared contract-normalization seam. Do not implement goal orchestration or scenario scoring here. Prerequisite: existing I63 JSON/YAML runtime and schema. Premises: config/workflows/measured-improvement.yaml:12 currently exposes contractPath; packages/app/src/workflow/actions/measured-improvement.ts:674 owns initialization; plugins/sp/skills/measured-improvement/references/contract-guide.md:9 states narrative fields are ignored. Rubric: E6 D1 L2 C0 R1 = 10; keep cohesive 6h vertical slice. Whole I64: E30 D4 L3 C1 R2 = 40, force split above 16h; adapters and user-entry have distinct verification boundaries.

### Requirements

- [ ] R1. Resolve profile settings reproducibly: apply typed profile/project/run precedence and immutable policy caps, emit versioned effective-contract and resolution identities, preserve explicit JSON/YAML/custom evaluator semantics, and reject profile or source drift without hidden evaluator/model subprocesses.

### Acceptance Criteria

- [ ] AC1 — Resolve profile settings reproducibly (req: R1)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Use docs/design/goal-first-measured-improvement.md sections 3–5. Add optional improvement.profiles config with versioned defaults/bindings and portable init/schema projection. Reuse/extract the existing normalizer; do not duplicate validation or add public CLI verbs. A pure resolver returns ready/needs-input/unavailable/invalid with reason codes; ready means prepared for calibration only. An effectful adapter writes managed contract/resolution artifacts bound to run identity. Hash canonical immutable inputs separately from timestamps. Explicit contracts do not receive profile defaults; reject conflicting semantic modes. No new dependency, database or model execution. Rejected alternative: skill-authored defaults as the only authority.

### Plan

1. Write failure-first resolver/config and filesystem E2E cases for precedence, version/type errors, missing bindings, cap refusal, protected paths and deterministic hashes before production changes.
2. Implement typed profile/catalog and optional project schema plus init-template parity using existing config ownership.
3. Reuse contract normalization and implement deterministic resolution, reason codes, immutable manifest/contract writes and original explicit-file hash binding.
4. Prove equivalent JSON/YAML/custom argv behavior, no hidden subprocesses and replay refusal on profile/config/fixture drift with retained evidence.
5. Run scoped checks then required task gate; review the diff and synchronize owning schemas/design/skill references.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
