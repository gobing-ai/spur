---
schema_version: 1
name: Converge simplification onto workflow-owned preservation paths
status: testing
template: standard
created_at: 2026-12-22T08:25:39.227Z
updated_at: "2026-12-22T08:32:11.348Z"
feature_id: I34

---

## 1679. Converge simplification onto workflow-owned preservation paths

### Background

Captured from the creation title: "Converge simplification onto workflow-owned preservation paths".

### Requirements

- [ ] R1. Map the existing `dev-simplify` recent/all/path, check, agent and auto inputs onto the existing preservation-safe workflow for compatible initialized projects (`plugins/sp/commands/dev-simplify.md`).
- [ ] R2. Preserve exact behavior; cutting/breaking findings remain suggestions; over-engineering and cross-file consolidation retain explicit confirmation (`plugins/sp/skills/code-refactoring/SKILL.md`, `plugins/sp/skills/code-simplification/SKILL.md`).
- [ ] R3. Keep standalone technique for incompatible repositories with a trusted native check and make the dependency inventory, design contract, and regression check consistent (`docs/design/dev-refactor-command.md`, `plugins/sp/README.md`, `plugins/sp/tests/runtime-requires.test.ts`, `plugins/sp/tests/simplification-workflow-contract.test.ts`).

### Acceptance Criteria

- [ ] AC1 — Confirmed command and skill contracts stay aligned (req: R1, R2, R3)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Reuse the existing refactor-pipeline workflow through its code-refactoring skill. Translate scope aliases and forward original operator check/executor/auto settings. The semantic description limits changes to behavior-preserving simplification; existing finding eligibility (suggest/confirm/auto) and sealed workflow gates own approval, apply and rollback. Preserve the direct technique for standalone projects and task implementation. No new CLI verb, workflow engine or schema.

### Plan

- [x] Inspect the existing refactor scope, finding eligibility and workflow routing; reproduce missing convergence in contract test.
- [x] Route compatible simplifications and preserve approval requirements; update owned docs and runtime requirements.
- [x] Run command validation, contract tests and type checks.

### Solution

- `plugins/sp/commands/dev-simplify.md`: maps recent/all/path and existing flags into the existing workflow-backed code-refactoring skill, with guarded standalone fallback.
- `plugins/sp/skills/code-refactoring/SKILL.md`: maps strict simplification findings to suggest/confirm eligibility and existing sealed proposal lifecycle.
- `plugins/sp/skills/code-simplification/SKILL.md`: clarifies use as semantic technique in workflow stages.
- `docs/design/dev-refactor-command.md`, `plugins/sp/README.md`, `plugins/sp/tests/runtime-requires.test.ts`: synchronize surface and runtime dependency inventory.
- `plugins/sp/tests/simplification-workflow-contract.test.ts`: red-green verification of workflow routing and preservation/approval requirements.

### Testing

- PASS: focused simplification contract, runtime requirements and skill structure: 114 tests, zero failures.
- PASS: command validation, 40 commands all five gates.
- Coverage N/A (prompt/doc contract changes). Live model behavior is not established by static route checks.

- PASS: existing refactor pipeline/action/service suites under the declared Bun 1.4.3 runtime — 35 tests, zero failures. Plugin typecheck and scoped Biome passed. This checks the reused backend rather than claiming a live simplification session was performed.

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-22T08:30:36.317Z backlog → todo (system)
- 2026-12-22T08:30:37.074Z todo → wip (system)
- 2026-12-22T08:30:38.478Z wip → testing (system)

