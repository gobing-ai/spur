---
schema_version: 1
name: Review, evaluate and refine /sp:dev-find-feature
status: done
template: feature-impl
created_at: 2026-12-27T05:31:30.263Z
updated_at: "2026-12-27T06:25:31.485Z"
feature_id: H86

dependencies: ["1729"]
priority: P2
estimate_hours: 3
done_forced: "false"
done_reason: unforced close
---

## 1732. Review, evaluate and refine /sp:dev-find-feature

### Background

Refine the split `/sp:dev-find-feature` command and its `sp:next-feature` skill after 1729 restored the per-lens commands. Goal: a measurable quality improvement grounded in codebase defects and cited sources, with no change to the public surface unless a defect requires it.

**Refine corrections (2026-12-26)**
- Background was a title-only capture → replaced with an audited baseline and scope.
- R1/R2 assumed `superskill command|skill evaluate/refine` exist → verified via `superskill command --help` / `superskill skill --help`; kept.
- Missing dependency on 1729 (the command file is created there) → added with `spur task deps`.

**Baseline (2026-12-26, `superskill … evaluate --json`, aggregate / grade / verdict)**
- `plugins/sp/commands/dev-find-feature.md`: 0.893 / B / PASS
- `plugins/sp/skills/next-feature`: 0.722 / C / PASS (131-line SKILL.md, 4 references)
Weakest dimensions: skill anti-hallucination 0.375, completeness 0.66, clarity 0.64.

### Requirements

- [x] R1. Review `/sp:dev-find-feature` and `sp:next-feature` (SKILL.md + references) against the current tree and research the lens topics from primary sources; record defects (`file:line`) and sources (URL → claim). Covers AC1 — Each lens is refined from evidence.
- [x] R2. Refine via `superskill` evaluate/refine plus cited manual edits until the stop condition in Design holds; every change appears in the Solution Change ledger with its citation. Covers AC1 — Each lens is refined from evidence.
- [x] R3. Fix the known stale handoff text: `plugins/sp/skills/next-feature/SKILL.md:99-100` still says "refineall only" (the `refineall` command was folded into `/sp:dev-refine --all`), and align the command's handoff (`dev-find-feature.md:42`, `/sp:dev-refine --feature <id> …`) with the skill's `/sp:dev-refine --all --feature <id> …` form so both name the same invocation. Covers AC1 — Each lens is refined from evidence.
- Out of scope: new lenses, renaming the command, new `spur` verbs, numeric changes to the R42b budget, edits to other lenses' skills.

### Acceptance Criteria

- [x] AC1 — Each lens is refined from evidence (req: R1, R2, R3)

```gherkin
Scenario: AC1 — Each lens is refined from evidence
  Given /sp:dev-find-feature and sp:next-feature with the baseline scores recorded in Background
  When the review, evaluate and refine pass completes
  Then every Change ledger row in Solution cites a file:line defect, an evaluator finding or a fetched source URL
  And superskill evaluate shows aggregate >= baseline, no dimension drop and verdict PASS for each touched file
  And the focused tests, the plugins/sp suite and bun run plugin-smoke pass
```

Test layer: `superskill … evaluate --json` output (before/after recorded in Solution) plus the named bun suites; the parity suites observe the command surface directly.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-27T05:46:07.628Z

- Closed (2026-12-26): numeric prioritization scores remain out of scope (design §1.3.2).

### Design

**Shared frozen contract for 1730–1733 (refine tasks).**
- **No public-surface change by default.** Command name, `argument-hint` flags and the skill name stay as 1729 left them. A flag change is allowed only to fix a cited defect, and must update the lens's own row in `plugins/sp/skills/spur-dev/references/dev-operations.md` / `flag-glossary.md` in the same change so `command-flag-parity.test.ts` stays green.
- **Description budget.** `skill-structure.test.ts` R42b caps all always-on descriptions at 20500 chars (1729 left it just under). Net description length must not grow.
- **Lifecycle.** Measure with `superskill command evaluate <path> --json` and `superskill skill evaluate <dir> --json` (verified verbs, superskill CLI `--help`). Use `superskill <noun> refine <path> --dry-run` to see the tool's low-risk fixes, apply the ones that hold with `--auto`, then make semantic edits by hand in the repo source (`plugins/sp/...`; never `apps/cli/plugins/`, which `build:bundle` regenerates).
- **Evidence rule.** Every change is one row in a Change ledger in `### Solution`: `file:line` touched → defect (`file:line` in the current tree, evaluator finding, or failing test) **or** source URL fetched during this task → change. A change with neither is not made. "Best practice" with no cited source is not a reason.
- **Research.** Fetch and read primary sources for the lens topics below; record each URL with the one claim it supports. A source that contradicts the current design is reported in Q&A, not silently applied.
- **Stop condition.** Evaluator aggregate ≥ baseline for every touched command/skill, no dimension score drops, skill verdict PASS, every Change ledger row cited, focused tests + plugin suite + `bun run plugin-smoke` green.
- **Anti-patterns.** No new skill/command/agent, no new `spur` verb, no new dependency, no rewrite for style alone, no edits to another lens's files except its own shared-table row, no hand edits to generated adapters.
- **Concurrency.** `spur task list --status wip` was empty at refine time. 1730–1733 share `plugins/sp/README.md`, `dev-operations.md` and `flag-glossary.md`; run them sequentially (default `/sp:dev-run --all` order), not in parallel lanes.
- **Dependency.** Depends on 1729 (the per-lens command files must exist and be landed first).

**Lens specifics — feature**
- **Ordinal tiers stay.** `docs/design/planning-command-contracts.md` §1.3.2 deliberately forbids numeric scores (the corpus has no value/effort estimates; `priority` is degenerate). Research on WSJF/RICE may sharpen tier criteria or evidence wording; it must not introduce numeric scoring. If research argues otherwise, record it in Q&A as a proposal.
- The skill creates no tasks and performs no `spur feature move`; keep that.

**Primary files:** `plugins/sp/commands/dev-find-feature.md`, `plugins/sp/skills/next-feature/SKILL.md`, `plugins/sp/skills/next-feature/references/*.md`, `docs/design/planning-command-contracts.md` §1.3.2 (only if behaviour wording changes)
**Focused tests:** `plugins/sp/tests/command-flag-parity.test.ts`, `plugins/sp/tests/evals/scenarios.ts` (next-feature scenarios), `plugins/sp/tests/skill-structure.test.ts`.
**Research topics:** WSJF / cost of delay, RICE, ordinal vs cardinal prioritization when estimates are missing, evidence-backed backlog ranking.

### Plan

- [x] Precondition: 1729 is landed (`plugins/sp/commands/dev-find-feature.md` exists, `dev-find.md` absent). Re-run the baseline evaluations; if they differ from Background, record the new baseline in Solution first.
- [x] Review: read the command, `SKILL.md` and every reference end to end; list defects with `file:line` (stale names, contradictions with dev-operations/design docs, vague done-conditions, unverifiable claims).
- [x] Research: fetch the primary sources for the research topics; record URL → claim.
- [x] Evaluate: `superskill command evaluate` / `superskill skill evaluate --json`; `superskill … refine --dry-run`.
- [x] Apply cited changes: the R3 stale-text fix, evaluator completeness/anti-hallucination gaps, research-backed tier-criteria wording.
- [x] Re-evaluate; repeat 4 until the stop condition holds or no cited change remains.
- [x] Verify: focused tests, `(cd plugins/sp && bun test)`, `bun test scripts/commands`, `bun run plugin-smoke`, Biome on any changed `.ts`.
- [x] Write the Change ledger and before/after scores into Solution.

### Solution

Goal: refine `/sp:dev-find-feature` and `sp:next-feature` from evidence without changing the public surface (AC1). Non-goals: numeric prioritization scores, new lenses/verbs/dependencies, task creation or `spur feature move` in the skill, R42b budget change.

**Baseline vs after (`superskill … evaluate --json`)**
- `plugins/sp/commands/dev-find-feature.md`: 0.893 / B / PASS → 0.893 / B / PASS (no dimension drop).
- `plugins/sp/skills/next-feature`: 0.722 / C / PASS → 0.971 / A / PASS; completeness 0.667 → 1.0, clarity 0.643 → 0.929, anti-hallucination 0.375 → 1.0, trigger-accuracy 1.0 → 1.0, conciseness 0.925 → 0.925.

**Research (URL → claim)**
- https://framework.scaledagile.com/wsjf — WSJF divides relative cost of delay (value, time criticality, risk reduction) by relative job duration/size; it needs those estimates.
- https://www.intercom.com/blog/rice-simple-prioritization-for-product-managers — RICE = (Reach × Impact × Confidence) / Effort; it needs reach/impact/effort estimates and is an input to judgment, not a replacement for it.
- https://doi.org/10.1145/1159733.1159782 — ordinal-scale requirements selection decisions agree substantially with ratio-scale decisions at lower estimation cost (Karlsson, Höst & Regnell, 2006).
- No research source argued against the ordinal-tier design; no Q&A proposal needed.

**Change ledger (file:line → source → change)**
- `plugins/sp/skills/next-feature/SKILL.md:50-55` → evaluator completeness 0.667 (`Body lacks section headings`) → added `### Use for` and `### Do not use for` subheadings.
- `plugins/sp/skills/next-feature/SKILL.md:81,90,95` → evaluator anti-hallucination 0.375 (`verify`/`source`/`cross-check`/`validate`/`document` absent) and clarity 0.643 → verify each signal against its frozen capture and cite its source, cross-check proposals against the challenge classes, validate against the map schema (the `false_positive_check` is required), and document rejected signals with their spread.
- `plugins/sp/skills/next-feature/SKILL.md:106` → R3 defect: `T1 → refineall only` referenced the retired `refineall` command → replaced with `/sp:dev-refine --all --feature <id> --auto --depth ready`.
- `plugins/sp/commands/dev-find-feature.md:42` → R3 defect: T3 handoff named `/sp:dev-refine --feature <id> --auto --depth ready`, missing `--all` versus `handoff-routing.md:62` → aligned to `/sp:dev-refine --all --feature <id> --auto --depth ready`.
- `plugins/sp/skills/spur-dev/references/flag-glossary.md:433-437` → defect: the `--task` bullet for `dev-find-feature` omitted `--feature <id>` from the refine invocation → aligned the T3/T1 invocations with the skill.
- `plugins/sp/skills/next-feature/references/ranking-rubric.md:5` → SAFe WSJF, Intercom RICE, and Karlsson et al. sources → recorded why ordinal tiers stay instead of a numeric score.

**Verification (this pass)**
- `(cd plugins/sp && bun test tests/command-flag-parity.test.ts tests/skill-structure.test.ts)` — 215 pass, 0 fail.
- `(cd plugins/sp && bun test tests/evals)` — 24 pass, 0 fail.
- `(cd plugins/sp && bun test)` — 1404 pass, 0 fail.
- `bun test scripts/commands` — 292 pass, 0 fail.
- `bun run plugin-smoke` — PASS.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/tasks6/1732_review-evaluate-and-refine-sp-dev-find-feature.md:101, docs/tasks6/1732_review-evaluate-and-refine-sp-dev-find-feature.md:107 |
| R2 | MET | docs/tasks6/1732_review-evaluate-and-refine-sp-dev-find-feature.md:97, docs/tasks6/1732_review-evaluate-and-refine-sp-dev-find-feature.md:107 |
| R3 | MET | docs/tasks6/1732_review-evaluate-and-refine-sp-dev-find-feature.md:110, docs/tasks6/1732_review-evaluate-and-refine-sp-dev-find-feature.md:111, docs/tasks6/1732_review-evaluate-and-refine-sp-dev-find-feature.md:112 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/command-flag-parity.test.ts tests/skill-structure.test.ts (PASS), cd scripts && bun test --timeout 20000 --coverage --coverage-reporter=text commands/command-contract.test.ts commands/flag-contract-parity.test.ts (PASS), env -u SPUR_MCP_AUTH_ENV -u SPUR_A2A_AUTH_ENV -u SPUR_MCP_ENABLED -u SPUR_A2A_ENABLED -u SPUR_AUTH_TOKEN_ENV -u SPUR_AUTH_LOCAL_API SPUR_SKIP_GLOBAL_CONFIG=true bun run test-pre-check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: H86

### History

- 2026-12-27T05:42:35.794Z feature_id N → H86 (system)
- 2026-12-27T06:24:50.704Z backlog → wip (system)
- 2026-12-27T06:25:29.660Z wip → testing (system)
- 2026-12-27T06:25:31.477Z testing → done (system)

