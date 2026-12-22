---
schema_version: 1
name: Make testing guidance portable across Rust, Java, and unknown stacks
status: done
template: standard
created_at: 2026-12-22T08:26:06.372Z
updated_at: "2026-12-22T17:51:13.862Z"
feature_id: I34

done_forced: "false"
done_reason: unforced close
---

## 1680. Make testing guidance portable across Rust, Java, and unknown stacks

### Background

Captured from the creation title: "Make testing guidance portable across Rust, Java, and unknown stacks".

### Requirements

- [x] R1. Route Rust and Java/JVM manifests to installed test adapters; retain Bun/TS, Python and Go routing (`plugins/sp/skills/code-testing/SKILL.md`, `plugins/sp/skills/code-testing/references/unit-testing.md`).
- [x] R2. Prefer project-configured bindings, existing toolchains and native tests; distinguish test results from unavailable numerical coverage and never install a coverage dependency without authorization (`plugins/sp/skills/code-testing/references/stacks/rust.md`, `plugins/sp/skills/code-testing/references/stacks/java.md`).
- [x] R3. Resolve mixed-language and unknown-stack targets through their owning project/module without writing new installed plugin resources; prove the manifest-to-adapter contract (`plugins/sp/tests/downstream-testing-contract.test.ts`).

### Acceptance Criteria

- [x] AC1 — Confirmed command and skill contracts stay aligned (req: R1, R2, R3)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Use the existing language-agnostic testing spine, project SDLC action resolver and installed stack-reference model. Add thin Rust/Java adapters that use native or explicitly configured test and existing coverage tools, report unavailable coverage honestly, and avoid toolchain/config changes. For unknown stacks, follow project manifests/docs instead of authoring an adapter at runtime. Test manifest routing; reuse existing CLI initialization and action fixture tests for actual cross-project binding behavior.

### Plan

- [x] Reproduce missing Rust/Java routes and unsupported-stack authoring assumption using contract test.
- [x] Add native adapters and update the language-agnostic stack router.
- [x] Exercise plugin and CLI downstream fixture checks and record environment limits.

### Solution

- `plugins/sp/skills/code-testing/SKILL.md` and `references/unit-testing.md`: route five stack families and unknown/mixed-language targets using declared project commands.
- `plugins/sp/skills/code-testing/references/stacks/rust.md`: Cargo owning crate/workspace, native and configured coverage mechanics, behavior-oriented tests.
- `plugins/sp/skills/code-testing/references/stacks/java.md`: Maven/Gradle owning module and existing wrappers, report-based coverage and test conventions.
- `plugins/sp/tests/downstream-testing-contract.test.ts`: explicit manifest-to-installed-reference regression and unknown-stack fallback.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | plugins/sp/skills/code-testing/SKILL.md:45, plugins/sp/skills/code-testing/references/unit-testing.md:44 |
| R2 | MET | plugins/sp/skills/code-testing/references/stacks/rust.md:13, plugins/sp/skills/code-testing/references/stacks/java.md:13 |
| R3 | MET | plugins/sp/skills/code-testing/references/unit-testing.md:52, plugins/sp/tests/downstream-testing-contract.test.ts:8 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-22T08:31:19.372Z backlog → todo (system)
- 2026-12-22T08:31:19.943Z todo → wip (system)
- 2026-12-22T08:31:22.081Z wip → testing (system)
- 2026-12-22T17:51:13.668Z testing → done (system)

