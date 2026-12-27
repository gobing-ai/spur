---
schema_version: 1
name: Review, evaluate and refine /sp:dev-find-conflict
status: done
template: feature-impl
created_at: 2026-12-27T05:31:28.904Z
updated_at: "2026-12-27T06:12:54.047Z"
feature_id: H86

dependencies: ["1729"]
priority: P2
estimate_hours: 3
done_forced: "false"
done_reason: unforced close
---

## 1730. Review, evaluate and refine /sp:dev-find-conflict

### Background

Refine the split `/sp:dev-find-conflict` command and its `sp:conflict-finding` skill after 1729 restored the per-lens commands. Goal: a measurable quality improvement grounded in codebase defects and cited sources, with no change to the public surface unless a defect requires it.

**Refine corrections (2026-12-26)**
- Background was a title-only capture → replaced with an audited baseline and scope.
- R1/R2 assumed `superskill command|skill evaluate/refine` exist → verified via `superskill command --help` / `superskill skill --help`; kept.
- Missing dependency on 1729 (the command file is created there) → added with `spur task deps`.

**Baseline (2026-12-26, `superskill … evaluate --json`, aggregate / grade / verdict)**
- `plugins/sp/commands/dev-find-conflict.md`: 0.911 / A / PASS
- `plugins/sp/skills/conflict-finding`: 0.873 / B / PASS (303-line SKILL.md, 4 references)
Weakest dimensions: skill anti-hallucination 0.50, conciseness 0.76.

### Requirements

- [x] R1. Review `/sp:dev-find-conflict` and `sp:conflict-finding` (SKILL.md + references) against the current tree and research the lens topics from primary sources; record defects (`file:line`) and sources (URL → claim). Covers AC1 — Each lens is refined from evidence.
- [x] R2. Refine via `superskill` evaluate/refine plus cited manual edits until the stop condition in Design holds; every change appears in the Solution Change ledger with its citation. Covers AC1 — Each lens is refined from evidence.
- [x] R3. Raise the skill's anti-hallucination dimension (0.50) by tightening evidence/verification language where the skill makes or reports claims, without weakening the existing `false_positive_check` evidence bar. Covers AC1 — Each lens is refined from evidence.
- Out of scope: new lenses, renaming the command, new `spur` verbs, numeric changes to the R42b budget, edits to other lenses' skills.

### Acceptance Criteria

- [x] AC1 — Each lens is refined from evidence (req: R1, R2, R3)

```gherkin
Scenario: AC1 — Each lens is refined from evidence
  Given /sp:dev-find-conflict and sp:conflict-finding with the baseline scores recorded in Background
  When the review, evaluate and refine pass completes
  Then every Change ledger row in Solution cites a file:line defect, an evaluator finding or a fetched source URL
  And superskill evaluate shows aggregate >= baseline, no dimension drop and verdict PASS for each touched file
  And the focused tests, the plugins/sp suite and bun run plugin-smoke pass
```

Test layer: `superskill … evaluate --json` output (before/after recorded in Solution) plus the named bun suites; the parity suites observe the command surface directly.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-27T05:46:00.183Z

- Closed (2026-12-26): retain the finding-contract schema — consumers depend on it; changing it is out of scope.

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

**Lens specifics — conflict**
- Keep the finding contract (`references/finding-contract.md`) schema and the owner-routing of confirmed repairs unchanged; downstream consumers read it.
- The 1729 split already removed the expired positional selector; do not reintroduce it.

**Primary files:** `plugins/sp/commands/dev-find-conflict.md`, `plugins/sp/skills/conflict-finding/SKILL.md`, `plugins/sp/skills/conflict-finding/references/*.md`
**Focused tests:** `plugins/sp/tests/command-flag-parity.test.ts`, `plugins/sp/tests/skill-structure.test.ts`; `packages/app/tests/workflow/actions/agent-run.test.ts:1196-1208` uses the command path only as fixture text (must stay green, no change expected).
**Research topics:** spec/doc–code drift detection, docs-as-code consistency checks, requirements traceability, false-positive control in automated audits.

### Plan

- [x] Precondition: 1729 is landed (`plugins/sp/commands/dev-find-conflict.md` exists, `dev-find.md` absent). Re-run the baseline evaluations; if they differ from Background, record the new baseline in Solution first.
- [x] Review: read the command, `SKILL.md` and every reference end to end; list defects with `file:line` (stale names, contradictions with dev-operations/design docs, vague done-conditions, unverifiable claims).
- [x] Research: fetch the primary sources for the research topics; record URL → claim.
- [x] Evaluate: `superskill command evaluate` / `superskill skill evaluate --json`; `superskill … refine --dry-run`.
- [x] Apply cited changes: evaluator low-risk fixes, anti-hallucination wording, conciseness only by moving detail into existing references (no new reference file unless a section exceeds the reference it would join).
- [x] Re-evaluate; repeat 4 until the stop condition holds or no cited change remains.
- [x] Verify: focused tests, `(cd plugins/sp && bun test)`, `bun test scripts/commands`, `bun run plugin-smoke`, Biome on any changed `.ts`.
- [x] Write the Change ledger and before/after scores into Solution.

### Solution

Goal: refine `/sp:dev-find-conflict` and `sp:conflict-finding` from evidence with no public-surface change (AC1). Non-goals: new lenses/verbs/dependencies, finding-contract schema change, numeric R42b budget change, edits to other lenses' skills.

**Baseline vs after (`superskill … evaluate --json`)**
- `plugins/sp/commands/dev-find-conflict.md`: 0.911 / A / PASS → 0.911 / A / PASS (unchanged; no command defect found, refine dry-run's only auto-apply items were unverified CLI dependency and escaping-link false positives, not applied).
- `plugins/sp/skills/conflict-finding`: 0.873 / B / PASS → 0.949 / A / PASS; anti-hallucination 0.50 → 1.00, conciseness 0.770 → 0.780, no dimension drop.

**Research (URL → claim)**
- https://www.iso.org/standard/72089.html — ISO/IEC/IEEE 29148:2018 §6.4.3.5 requires bidirectional requirement traceability to verification entities and uses it for coverage/compliance analysis; supports citing source anchors and cross-checking both sides.
- https://www.sei.cmu.edu/library/static-analysis-alert-audits-lexicon-rules/ — shared audit rules and a lexicon make different auditors reach the same determination on an alert; supports keeping the challenge/false-positive bar explicit.
- https://pagebeam.dev/documentation-drift — documentation checks must separate proven findings from review candidates; supports verifying anchors against the current tree before citing them.
- https://codeknife.robertguss.com/blades/docs/ — a docs path that does not exist is a stale-reference rule (`CK_DOC_DEAD_PATH`); supports fixing the hardcoded task-folder path.

**Change ledger (file:line → defect/source → change)**
- `plugins/sp/skills/conflict-finding/SKILL.md:68` (removed row) → defect: command `plugins/sp/commands/dev-find-conflict.md:6` declares no positional selector and 1729 dropped the expired alias → removed the `[<wbs|path>]` argument row.
- `plugins/sp/skills/conflict-finding/SKILL.md:100-110` → same defect → target selection no longer treats a positional as a second selector kind; a bare positional is refused with the explicit-flag remedy.
- `plugins/sp/skills/conflict-finding/SKILL.md:145,152,159,178,185` → evaluator finding: anti-hallucination 0.50 (R3) + ISO 29148 / CMU SEI / pagebeam sources → verify tool results and anchors against the current tree, cite `path:line` or a structural anchor, cross-check candidate claims on both sides, cross-check the four challenges, and cite source anchors in the report; `false_positive_check` bar unchanged.
- `plugins/sp/skills/conflict-finding/references/comparison-protocol.md:38` → defect: hardcoded stale task folder `docs/tasks3/<wbs>_<slug>.md` (live tasks are created under `docs/tasks6/`, e.g. 1729/1730) + CodeKnife dead-path rule → generalized to `docs/tasks*/<wbs>_<slug>.md`.
- `plugins/sp/skills/spur-dev/references/flag-glossary.md:350,370` → defect: duplicated rename artifact `(formerly \`dev-find-conflict\`)` and `--pillar` described as "pillar pair" while the flag bounds one pillar (`plugins/sp/commands/dev-find-conflict.md:22`) → rewrote both rows against the command surface.
- `plugins/sp/skills/spur-dev/references/flag-glossary.md:406` → defect: the shared `--mode` entry omitted `dev-find-conflict`'s `adaptive|full` mode even though the mode homonym motivated the 1729 split → added it.

**Verification (this pass)**
- `(cd plugins/sp && bun test tests/command-flag-parity.test.ts tests/skill-structure.test.ts)` — 215 pass, 0 fail.
- `(cd plugins/sp && bun test)` — 1404 pass, 0 fail.
- `bun test scripts/commands` — 292 pass, 0 fail.
- `bun run plugin-smoke` — PASS.
- No `.ts` changed in this task, so Biome applies to none of the edits (markdown paths are ignored by `biome.json`).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/tasks6/1730_review-evaluate-and-refine-sp-dev-find-conflict.md:101, docs/tasks6/1730_review-evaluate-and-refine-sp-dev-find-conflict.md:108 |
| R2 | MET | docs/tasks6/1730_review-evaluate-and-refine-sp-dev-find-conflict.md:97, docs/tasks6/1730_review-evaluate-and-refine-sp-dev-find-conflict.md:107 |
| R3 | MET | docs/tasks6/1730_review-evaluate-and-refine-sp-dev-find-conflict.md:99, plugins/sp/skills/conflict-finding/SKILL.md:145 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/command-flag-parity.test.ts tests/skill-structure.test.ts (PASS), env -u SPUR_MCP_AUTH_ENV -u SPUR_A2A_AUTH_ENV -u SPUR_MCP_ENABLED -u SPUR_A2A_ENABLED -u SPUR_AUTH_TOKEN_ENV -u SPUR_AUTH_LOCAL_API SPUR_SKIP_GLOBAL_CONFIG=true bun run test-pre-check (PASS) |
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
- 2026-12-27T06:11:55.446Z backlog → wip (system)
- 2026-12-27T06:12:52.227Z wip → testing (system)
- 2026-12-27T06:12:54.040Z testing → done (system)

