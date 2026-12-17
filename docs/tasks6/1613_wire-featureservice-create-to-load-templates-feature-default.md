---
schema_version: 1
name: Wire FeatureService.create to load templates/feature/default.md with project override
status: todo
template: feature-impl
created_at: 2026-12-17T23:12:27.675Z
updated_at: "2026-12-17T23:12:28.023Z"
feature_id: F98
priority: P2
tags:
  - templates
  - planning
estimate_hours: 2

---

## 1613. Wire FeatureService.create to load templates/feature/default.md with project override

### Background

config/templates/feature/default.md is currently dead at runtime because FeatureService.templateContent (packages/app/src/services/feature-service.ts:1258-1302) hardcodes the feature markdown inline and SCAFFOLD_MANIFEST omits feature/default.md.

### Requirements

- [ ] R1. Update `FeatureService.create` / `templateContent` in `packages/app/src/services/feature-service.ts` to resolve `.spur/templates/feature/default.md` (project override) first, then bundled `config/templates/feature/default.md`, rendering `{{ ID }}`, `{{ NAME }}`, and `{{ GOAL }}` placeholders cleanly.
- [ ] R2. Align `config/templates/feature/default.md` section headings, auto-generated task markers, and default placeholder text with `FEATURE_CANONICAL_SECTIONS` and `DEFAULT_FEATURE_MATRIX`.
- [ ] R3. Add regression tests covering both project-local override and bundled fallback, and rebuild `apps/cli/config/`.

### Acceptance Criteria

- [ ] AC1 — Feature creation loads templates/feature/default.md with project override (req: R1, R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Reuse `bundledConfigRoot()` (same precedence as `loadTemplateBodies` for task templates) so downstream projects can customize `.spur/templates/feature/default.md` while defaulting to bundled `config/templates/feature/default.md`.
- **Verification:** `packages/app/tests/services/feature-service.test.ts` and `spur feature create` + `spur feature check`.

### Plan

- [ ] Write tests in `feature-service.test.ts` asserting bundled template loading and `.spur/templates/feature/default.md` override precedence.
- [ ] Refactor `FeatureService.templateContent` to load and render the template file.
- [ ] Align `config/templates/feature/default.md` and rebuild `apps/cli/config/`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
