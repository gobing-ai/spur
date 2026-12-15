---
schema_version: 1
name: Retire eligible zero-caller hidden plumbing verbs after one release
status: todo
template: feature-impl
created_at: 2026-12-15T04:48:20.000Z
updated_at: "2026-12-15T05:01:26.834Z"
feature_id: A371

dependencies: ["1517", "1518", "1595"]
priority: P2
estimate_hours: 2.5
---

## 1602. Retire eligible zero-caller hidden plumbing verbs after one release

### Background

A371 tracks C1-b, the follow-up to hiding the A37 plumbing commands in task 1517. The objective is to remove an obsolete entry point once the compatibility window, caller proof and per-verb consent all support it.

**Refine corrections (2026-12-14)**
- Generic release precondition → 0.4.55 is the first checked-in release tag containing the hide change (`734f12adb`), and 0.4.64 is a later published release. The npm records for both versions report Git heads matching their local annotated tags (`d8ba2a320` and `4f8c82df0`). The compatibility window has elapsed.
- Open-ended retirement list → the current visibility fixture and Commander registration leave 44 hidden C1 verbs after the earlier builder retirement and the two A372 visibility changes. Seven have explicit A372 retain decisions. A literal scan of workflow, plugin, repository script and package entry points found `history anatomy-digest` as the only remaining verb with no matching invocation or operating instruction. Broader token and registration searches found its help, tests, and implementation, plus no MCP route. This task covers that candidate alone. Other verbs are outside this slice.
- Generic removal authority → the governance ledger records C1 hiding and A372 visibility decisions. C1-b is listed as a proposed consent item, with no per-verb approval found for `history anatomy-digest`. Record explicit ADR-051 approval before editing the runtime registration.

### Requirements

- [ ] R1. Record a passing compatibility-release check, a fresh zero-caller proof, and explicit ADR-051 consent for `spur history anatomy-digest` before removing its registration, help entries, and generated inventory row. A failed or missing prerequisite leaves the verb registered.
  - Keep the remaining `history anatomy-*` registrations hidden and callable and preserve the shared digest behavior and package entry point.
  - Scope excludes other C1 or C7-b candidates, MCP changes and workflow YAML edits.

### Acceptance Criteria

- [ ] AC1 — Only hidden verbs with eligible release and caller evidence are removed (req: R1)

  Given the compatibility release elapsed and the recorded caller sweep and ADR-051 decision approve this exact verb,
  when the source-local CLI is rebuilt,
  then `history anatomy-digest --help` fails as an unknown command, the generated inventory and both help documents omit that verb, and the remaining cache verbs and digest outputs retain their behavior.
  If any prerequisite is absent, the removal does not proceed. Verify through the CLI anatomy and visibility suites, the app history-anatomy CLI suite, help parity, and the generated inventory check.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-15T05:00:59.509Z

- Scope is frozen to `history anatomy-digest`, the only clear candidate in the refined sweep. A later candidate requires its own review and proof.
- The compatibility window is satisfied. The operator owns the per-verb C1-b authorization. Treat its documented grant as an execution prerequisite while keeping specification readiness separate.

### Design

**WHAT / WHY.** Retire the standalone `spur history anatomy-digest` transport. The history-anatomy workflow uses other cache operations. The digest itself is still part of cache provenance.

**Preconditions.** In Solution, record the checked Git SHA, published tag and npm Git-head evidence, exact and decomposed search commands, and per-hit classification. Search `config/workflows`, `plugins/sp`, `scripts`, CI configuration and package scripts for the full spelling, separate command tokens and dynamic `anatomy-` dispatch. Check the live Commander surface and `packages/app/src/services/mcp-builtin-tools.ts`. Classify registration, test, help and historical references separately from real callers. Stop if any caller remains or an ambiguous reference cannot be resolved. Obtain and reference the operator’s exact-verb C1-b consent in the ADR-051 surface ledger before changing the registration.

**WHERE.** Remove the `digest` entry from `OPS` in `apps/cli/src/commands/history/anatomy.ts`. Preserve the other seven entries and the `runCacheCli(['digest', ...])` adapter exposed by the app package, along with the domain digest implementation and provenance callers. No new API or replacement alias. Update `docs/help/cmd_history.md` and `docs/help2/history.md`; regenerate the history inventory using `bun scripts/spur-dev.ts reference-inventory`. Keep unrelated generated rows and contract text intact.

**Verification seam.** In `apps/cli/tests/commands/history/anatomy.test.ts`, exercise the retired verb at normal CLI dispatch and assert an unknown-command result. In `apps/cli/tests/commands/surface-visibility.test.ts`, remove only the retired entry from the keep-hidden fixture. In `packages/app/tests/services/history-anatomy-cli.test.ts`, move the retired subprocess parity case to the retained `runCacheCli` seam with the same digest equality assertion. Retain the real CLI subprocess coverage for the remaining cache operations.

### Plan

1. (R1) Recheck the published release receipts and current candidate, scan and classify callers, and record the per-verb ADR-051 decision. Hold the implementation if any prerequisite fails.
2. (R1) Add the CLI rejection check and preserve digest equality at the retained app seam before removing the registration.
3. (R1) Remove the one registration, update both help documents and the visibility fixture, and regenerate the history reference.
4. (R1) Run the focused CLI anatomy, visibility and help parity tests from `apps/cli`, the history-anatomy CLI suite from `packages/app`, and `bun run reference-inventory-check`. Confirm the final diff is limited to this retirement and run the applicable task gate.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

- A371 and predecessor tasks 1517 (hidden surface), 1518 (generated inventory), and 1595 (retained visibility decisions).
- `docs/plans/2026-12-02-capability-convergence-simplification.md` §C1 and §5. `docs/design/harness-surface-governance.md` §4. ADR-051 and ADR-079.
- Published releases `@gobing-ai/spur@0.4.55` and `@gobing-ai/spur@0.4.64`, matched to tags `@gobing-ai/spur-v0.4.55` and `@gobing-ai/spur-v0.4.64`.

### History

- 2026-12-15T05:01:11.825Z backlog → todo (system)

