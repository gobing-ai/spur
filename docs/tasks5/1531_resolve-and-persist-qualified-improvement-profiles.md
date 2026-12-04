---
schema_version: 1
name: Resolve and persist qualified improvement profiles
status: todo
template: feature-impl
created_at: 2026-12-04T18:47:09.858Z
updated_at: "2026-12-04T19:12:37.518Z"
feature_id: I64
priority: P2
tags:
  - measured-improvement
  - goal-first
estimate_hours: 6

ac_numbering: task-local
---

## 1531. Resolve and persist qualified improvement profiles

### Background

Implements: R1 — Resolve profile settings reproducibly. First independently verifiable slice: a versioned profile plus project/run bindings resolves to managed artifacts without invoking an evaluator. Own packages/config improvement schema/init projection, bundled profile manifests, application resolver and shared contract-normalization seam. Do not implement goal orchestration or scenario scoring here. Prerequisite: existing I63 JSON/YAML runtime and schema. Premises: config/workflows/measured-improvement.yaml:12 currently exposes contractPath; packages/app/src/workflow/actions/measured-improvement.ts:674 owns initialization; plugins/sp/skills/measured-improvement/references/contract-guide.md:9 states narrative fields are ignored. Rubric: E6 D1 L2 C0 R1 = 10; keep cohesive 6h vertical slice. Whole I64: E30 D4 L3 C1 R2 = 40, force split above 16h; adapters and user-entry have distinct verification boundaries.

**Refine corrections (2026-12-04)**

- Unfrozen generic profile/resolver interfaces → current config has no improvement root and the normalizer is private → freeze schemas, method names, file owners, precedence and failure outcomes in design §8.1; reuse the existing loader and normalizer.
- Identical contract hashes across runs → generated paths include run ids and the engine hashes actual path-bearing contracts → separate stable semantic resolutionIdentity from materialized engine hashes (§8.2).
- Reject any live profile/config change on resume → the engine validates consumed frozen files, not unused future defaults → protect generated resolution/bindings/adapter/cases and resume the frozen run without rediscovery.
- Provenance in a loose sidecar → the current runner does not enforce arbitrary narrative metadata → declare profile-mode resolution/bindings as protected inputPaths; leave explicit contracts unmodified.
- Installed assets and configuration origins were implicit → bundle-config copies assets and ADR-027 returns merged config → use bundledConfigRoot and injected merged-config provenance, not a second loader or invented per-layer attribution.
- Scope triage: all retained issues are valid and unimplemented; none dropped or cancelled. Existing priority, estimate, feature link and dependency graph are unchanged. No wip task or other worktree overlaps this scope at audit time.

### Requirements

- [ ] R1. Resolve profile settings reproducibly through the frozen typed profile/request/result API and bundled -> merged-config -> explicit override precedence, with existing caps enforced and no model/evaluator subprocesses.
- [ ] R2. Materialize versioned, atomic, idempotent managed artifacts and protected profile provenance; distinguish stable semantic identity from path-bearing runtime hashes and reject changed frozen artifacts without rediscovering live defaults.
- [ ] R3. Preserve explicit JSON/YAML/custom argv semantics, original source identity, strict field validation and installed config/schema/init compatibility without new public verbs, dependencies or configuration loaders.

### Acceptance Criteria

- [ ] AC1 — Resolve profile settings reproducibly (req: R1; R2; R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-04T19:07:52.352Z

Closed during ready-depth refinement on 2026-12-04: use the named future contracts in docs/design/goal-first-measured-improvement.md §8; no new public CLI verb/dependency/model platform. All retained work is valid and not implemented. 1531 owns typed preparation and identities; later tasks own production adapters and user entry. Existing task priority and estimate are retained. No feature link or task lifecycle is changed.

### Design

Own the proposed API/config/identity boundary in docs/design/goal-first-measured-improvement.md §8.1–8.2. This is future behavior, not an existing API. Primary files: packages/config/src/improvement.ts and index.ts; packages/app/src/workflow/improvement/contract.ts and prepare.ts; apps/cli/schemas/spur-config.schema.json and config/config.example.yaml. Extract the current private normalizer while preserving action-module type exports and all old explicit-contract behavior. Export ImprovementProfileDefinition, ImprovementPreparationRequest/Result and resolveImprovement/prepareImprovement with the frozen fields, strict numeric validation, merge rules, statuses and reason codes. Config arrives from the ADR-027 composition root; no app-side loadSpurConfig call.

The pure resolver and filesystem-only preparer must never spawn a model, evaluator, version probe or health check. A fixture catalog makes this slice verifiable before production profiles arrive from 1532/1533. Generated effective-contract, bindings, adapter and resolution artifacts use canonical relative paths, atomic writes and a last-published manifest; identical same-run requests reuse validated artifacts and inconsistent artifacts fail closed. Stable semantic resolutionIdentity excludes run ids/physical roots/timestamps; engine contract hashes still bind materialized paths. Profile snapshots, bindings and resolution become protected inputs; live config changes after freeze do not rewrite the run. Explicit JSON/YAML contracts retain the original path/hash and receive no injected files or defaults. Partial or inconsistent existing artifacts and unsafe paths return artifact-drift; recovery uses a new run, with no silent in-place evidence repair.

No dependency or execution changes are required from predecessor tasks. Handoff to 1532/1533 is the profile schema, manifest/asset layout, canonical resolver API and fixture-proven filesystem behavior; 1534 alone owns workflow/command invocation. Do not implement scenario scoring, new public verbs, a plugin registry, a second normalizer or framework-level model calls. Existing monetary-cap refusal remains. Verify the current loader/schema/init/bundle seams at implementation start; do not overwrite live user configuration.

### Plan

1. Step 0: recheck clean scope, no concurrent callers/worktrees, installed toolchain and current ADR-027/bundle/schema seams; do not upgrade dependencies or edit live config.
2. Before production code, write resolver and filesystem/engine E2E failure cases in packages/app/tests/workflow/improvement-preparation-e2e.test.ts and config-layer cases in packages/config/tests/improvement.test.ts: explicit modes, numeric/key/version errors, array replacement, missing bindings/assets, existing caps, hash/path drift, partial writes and duplicate preparation.
3. Extract/reuse normalization with original action exports preserved, add frozen config schemas/published schema/example parity, and implement the pure resolveImprovement plus filesystem-only prepareImprovement API. Use a fixture catalog until the adapter tasks add real production manifests.
4. Materialize/hash protected profile artifacts and semantic identity; prove same-run idempotence, stable cross-run semantic identity with run-specific runtime hashes, original explicit-file binding and frozen resume behavior. Spy on executors to prove zero subprocesses during preparation.
5. Run workspace E2E/config checks and applicable gates, review shared callers and update design/schema/reference parity. Leave workflow/goal wiring to 1534 and do not alter execution-owned task sections.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
