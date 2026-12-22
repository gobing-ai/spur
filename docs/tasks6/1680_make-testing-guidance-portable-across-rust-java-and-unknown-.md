---
schema_version: 1
name: Make testing guidance portable across Rust, Java, and unknown stacks
status: testing
template: standard
created_at: 2026-12-22T08:26:06.372Z
updated_at: "2026-12-22T08:31:47.697Z"
feature_id: I34

---

## 1680. Make testing guidance portable across Rust, Java, and unknown stacks

### Background

Captured from the creation title: "Make testing guidance portable across Rust, Java, and unknown stacks".

### Requirements

- [ ] R1. Route Rust and Java/JVM manifests to installed test adapters; retain Bun/TS, Python and Go routing (`plugins/sp/skills/code-testing/SKILL.md`, `plugins/sp/skills/code-testing/references/unit-testing.md`).
- [ ] R2. Prefer project-configured bindings, existing toolchains and native tests; distinguish test results from unavailable numerical coverage and never install a coverage dependency without authorization (`plugins/sp/skills/code-testing/references/stacks/rust.md`, `plugins/sp/skills/code-testing/references/stacks/java.md`).
- [ ] R3. Resolve mixed-language and unknown-stack targets through their owning project/module without writing new installed plugin resources; prove the manifest-to-adapter contract (`plugins/sp/tests/downstream-testing-contract.test.ts`).

### Acceptance Criteria

- [ ] AC1 — Confirmed command and skill contracts stay aligned (req: R1, R2, R3)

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

- PASS: focused downstream contract, runtime requirements and skill structure: 114 tests, zero failures.
- PASS: 98 CLI self init/exec tests for minimal and existing projects, Bun, JS, Python, Go, Cargo and unbound action handling.
- PASS: command validation, 40 commands all five gates.
- Coverage N/A (skill reference changes); Java adapter is structurally verified, Maven/Gradle are absent on the host so a live JVM test was not run.

- PASS: plugin typecheck and scoped Biome after explicitly typing the manifest/adapter fixture tuples; 98 CLI fixture tests also passed using the declared Bun 1.4.3 runtime.

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-22T08:31:19.372Z backlog → todo (system)
- 2026-12-22T08:31:19.943Z todo → wip (system)
- 2026-12-22T08:31:22.081Z wip → testing (system)

