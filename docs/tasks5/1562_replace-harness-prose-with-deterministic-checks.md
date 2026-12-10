---
schema_version: 1
name: Replace harness prose with deterministic checks
status: done
template: feature-impl
created_at: 2026-12-10T03:58:10.973Z
updated_at: "2026-12-10T04:33:58.122Z"
feature_id: I69

ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 0.5
done_forced: "false"
done_reason: unforced close
---

## 1562. Replace harness prose with deterministic checks

### Background

Feature I69 (pstack absorption, re-evaluated for the RSI and simplification direction): replace prose that a deterministic check can enforce with that check. Consolidates former tasks 1562–1564. The work merged in eb4083643 and ff0ed4286, with rework in b037bec76. What remains is to verify it and close.

**Refine corrections (2026-12-09)**

- Premises re-checked against the tree: `biome.json:52` (`useConsistentTypeDefinitions: error`) and `:59-66` (override for 3 files); `AGENTS.md:148` (pointer to `biome.json`); `plugins/sp/tests/skill-structure.test.ts:884-907` (R42b, `ALWAYS_ON_BUDGET = 20_500`); `plugins/sp/agents/super-reviewer.md:184,209,270` (Enforce paragraph and columns). All present, no drift.
- Scope: implementation is complete. The remaining work is verification and close, with no new edits.
- Background was a placeholder capture, now replaced. AC, Design and Plan were blank and are now filled.

### Requirements

- [x] R1. AGENTS.md stops restating biome.json formatter and linter settings and points to biome.json; Biome enforces object types as interfaces; superskill magent evaluate reports no enforceable_as findings. Covers AC1 — R1 AGENTS.md carries no formatter-enforced prose.
- [x] R2. The plugin structure test sums plugins/sp model-invocable skill, agent and command descriptions (excluding disable-model-invocation: true) and fails above a recorded ceiling; frontmatter is parsed as YAML so block-scalar descriptions are measured. Covers AC2 — R2 Always-on description budget is gated.
- [x] R3. super-reviewer findings tables carry an Enforce cell (rule|lint|type|test|prose) naming the cheapest deterministic check that would have caught the finding; the persisted Review rows are the recurrence evidence later rule authoring cites. Covers AC3 — R3 Review findings name their enforcement target.

### Acceptance Criteria

```gherkin
Feature: I69 task 1562

  Scenario: AC1 — AGENTS.md carries no formatter-enforced prose (req: R1)
    Given the current AGENTS.md and biome.json
    When superskill magent evaluate runs on AGENTS.md and bun run lint runs on the repo
    Then no enforceable_as finding names a formatter or type-definition claim, and lint passes with useConsistentTypeDefinitions at error

  Scenario: AC2 — Always-on description budget is gated (req: R2)
    Given the plugins/sp skill, agent and command frontmatter
    When the plugin structure test runs
    Then R42b sums model-invocable descriptions parsed as YAML and fails if the total exceeds 20_500

  Scenario: AC3 — Review findings name their enforcement target (req: R3)
    Given plugins/sp/agents/super-reviewer.md
    When a reviewer fills either findings table
    Then each row has an Enforce cell from rule|lint|type|test|prose
```

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

As built; no further design.

- **R1:** Biome owns formatting and type style. `AGENTS.md` keeps a single pointer line. `useConsistentTypeDefinitions` turns the old "objects use interface" prose into a lint error. The 3 override files keep `type` aliases because interfaces do not satisfy index-signature constraints there.
- **R2:** The budget is a test (R42b in `plugins/sp/tests/skill-structure.test.ts`), not a `spur rule`. The test already parses every frontmatter, so a rule would add a second parser. The ceiling sits just above the measured 20_366 and is raised only by an edit that is visible in review.
- **R3:** The Enforce cell is reviewer judgment recorded in the persisted `## Review` rows. Nothing counts recurrence automatically. Task 1564 makes rule-add cite these rows.
- **Invariant:** none of these change a public `spur` surface or schema.

### Plan

0. Precondition: the `superskill` on PATH must include the enforceable-claim detector (superskill commit 417b72f, unreleased as of 0.3.50). Check it with `printf 'Use 2-space indentation.\n' > $TMPDIR/probe.md && superskill magent evaluate $TMPDIR/probe.md --json | grep -q enforceable_as`. If it fails, use the source CLI (`bun run ~/xprojects/superskill/apps/cli/src/index.ts magent evaluate …`), because an older binary reports no findings and the check would pass falsely.
1. Verify R1: `superskill magent evaluate AGENTS.md --json` reports no `enforceable_as` finding about formatter or type definitions, and `bun run lint` passes.
2. Verify R2: `(cd plugins/sp && bun test tests/skill-structure.test.ts)` passes. Temporarily lower `ALWAYS_ON_BUDGET` below the measured total and confirm R42b fails, then restore it.
3. Verify R3: both findings tables in `super-reviewer.md` end in `Enforce`, and the paragraph lists the five values.
4. Close through `/sp:dev-verify 1562`, recording the evidence in Testing.

### Solution

Consolidates former tasks 1562, 1563 and 1564 (2026-12-09). Merged in eb4083643 and ff0ed4286; rework in b037bec76.

- R1 — `biome.json` `style.useConsistentTypeDefinitions: error`, with an override for three files whose `type` aliases must stay assignable to index-signature constraints (`packages/app/src/workflow/observability.ts`, `packages/app/src/workflow/decision-evidence.ts`, `packages/app/tests/services/event-bridge.test.ts`); about 20 files converted by the Biome autofix. `AGENTS.md` formatter and type lines replaced by one pointer to `biome.json`.
- R2 — `plugins/sp/tests/skill-structure.test.ts`: `frontmatterOf()` uses `Bun.YAML`; the old regex read block-scalar descriptions as 1–2 chars, leaving 6 entries unbudgeted under R42. R42b caps the always-on total at 20_500 (measured 20_366).
- R3 — `plugins/sp/agents/super-reviewer.md`: trailing `Enforce` column in both findings tables plus its paragraph. A wrap-up "Rule candidate" bullet was tried and removed, since an LLM wrap step cannot count recurrence across tasks.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `biome.json:52` (`useConsistentTypeDefinitions: error`), `biome.json:59-66`, `AGENTS.md:148`, `bun run lint` |
| R2 | MET | `plugins/sp/tests/skill-structure.test.ts:884-909` (`ALWAYS_ON_BUDGET = 20_500`, 106/106 pass) |
| R3 | MET | `plugins/sp/agents/super-reviewer.md:184,209,270` (`Enforce` column and five values) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — AGENTS.md carries no formatter-enforced prose | MET | command | `AGENTS.md:148`, `biome.json:52`, `bun run lint` |
| AC2 — Always-on description budget is gated | MET | test | `plugins/sp/tests/skill-structure.test.ts:884-909` |
| AC3 — Review findings name their enforcement target | MET | command | `rg -n 'Enforce' plugins/sp/agents/super-reviewer.md`, `plugins/sp/agents/super-reviewer.md:184,209,270` |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: `docs/features/I69_pstack-absorption-enforce-over-prose-harness.md` (scenarios R1–R3)
- Commits: eb4083643, ff0ed4286, b037bec76, deebd9fc2 (consolidation)
- Consumer: task 1564 (rule-add cites the Enforce rows)

### History

- 2026-12-10T04:04:59.833Z backlog → todo (system)
- 2026-12-10T04:32:03.332Z todo → wip (system)
- 2026-12-10T04:33:46.954Z wip → testing (system)
- 2026-12-10T04:33:58.117Z testing → done (system)

