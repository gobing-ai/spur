---
schema_version: 1
name: Replace harness prose with deterministic checks
status: backlog
template: feature-impl
created_at: 2026-12-10T03:58:10.973Z
updated_at: "2026-12-10T03:58:23.133Z"
feature_id: I69

---

## 1562. Replace harness prose with deterministic checks

### Background

Captured from the creation title: "Replace harness prose with deterministic checks".

### Requirements

- [ ] R1. AGENTS.md stops restating biome.json formatter and linter settings and points to biome.json; Biome enforces object types as interfaces; superskill magent evaluate reports no enforceable_as findings. Covers AC1 — R1 AGENTS.md carries no formatter-enforced prose.
- [ ] R2. The plugin structure test sums plugins/sp model-invocable skill, agent and command descriptions (excluding disable-model-invocation: true) and fails above a recorded ceiling; frontmatter is parsed as YAML so block-scalar descriptions are measured. Covers AC2 — R2 Always-on description budget is gated.
- [ ] R3. super-reviewer findings tables carry an Enforce cell (rule|lint|type|test|prose) naming the cheapest deterministic check that would have caught the finding; the persisted Review rows are the recurrence evidence later rule authoring cites. Covers AC3 — R3 Review findings name their enforcement target.

### Acceptance Criteria

<!-- Number items AC1, AC2, … (never R<n> — that is the Requirements namespace). Preferred: `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then, declaring both `ac_altitude: task-local` and `ac_numbering: task-local` for task-local regression criteria (altitude skips only the feature-subset check; numbering makes `(req: R<n>)` count toward requirement coverage). Parsed checkbox rows `- [ ] AC1 — <title>` are supported but never bind requirements — only `Scenario:` titles read `(req: R<n>)`. Bare `- AC1` bullets are legacy unparsed records, not a traceability bypass. Requirements use `- [ ] R1. <text>`, checked at close. Do not leave placeholder AC here. -->

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

<!-- Chosen implementation approach, key tradeoffs, invariants, and impacted surfaces. -->

### Plan

<!-- Ordered implementation checklist. Fill before moving to todo/wip. -->

### Solution

Consolidates former tasks 1562, 1563 and 1564 (2026-12-09). Merged in eb4083643 and ff0ed4286; rework in b037bec76.

- R1 — `biome.json` `style.useConsistentTypeDefinitions: error`, with an override for three files whose `type` aliases must stay assignable to index-signature constraints (`packages/app/src/workflow/observability.ts`, `packages/app/src/workflow/decision-evidence.ts`, `packages/app/tests/services/event-bridge.test.ts`); about 20 files converted by the Biome autofix. `AGENTS.md` formatter and type lines replaced by one pointer to `biome.json`.
- R2 — `plugins/sp/tests/skill-structure.test.ts`: `frontmatterOf()` uses `Bun.YAML`; the old regex read block-scalar descriptions as 1–2 chars, leaving 6 entries unbudgeted under R42. R42b caps the always-on total at 20_500 (measured 20_366).
- R3 — `plugins/sp/agents/super-reviewer.md`: trailing `Enforce` column in both findings tables plus its paragraph. A wrap-up "Rule candidate" bullet was tried and removed, since an LLM wrap step cannot count recurrence across tasks.

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
