---
schema_version: 1
name: Review, evaluate and refine /sp:dev-find-issue
status: todo
template: feature-impl
created_at: 2026-12-27T05:31:29.592Z
updated_at: "2026-12-27T05:59:40.567Z"
feature_id: H86

dependencies: ["1729"]
priority: P2
estimate_hours: 4
---

## 1731. Review, evaluate and refine /sp:dev-find-issue

### Background

Refine the split `/sp:dev-find-issue` command and its `sp:history-anatomy` skill after 1729 restored the per-lens commands. Goal: a measurable quality improvement grounded in codebase defects and cited sources, with no change to the public surface unless a defect requires it.

**Refine corrections (2026-12-26)**
- Background was a title-only capture → replaced with an audited baseline and scope.
- R1/R2 assumed `superskill command|skill evaluate/refine` exist → verified via `superskill command --help` / `superskill skill --help`; kept.
- Missing dependency on 1729 (the command file is created there) → added with `spur task deps`.

**Baseline (2026-12-26, `superskill … evaluate --json`, aggregate / grade / verdict)**
- `plugins/sp/commands/dev-find-issue.md`: 0.878 / B / PASS
- `plugins/sp/skills/history-anatomy`: 0.726 / C / PASS (73-line SKILL.md, 3 references)
- `plugins/sp/skills/issue-finding` (legacy, evaluated for the retirement decision only): 0.739 / C / PASS
Weakest dimensions: history-anatomy completeness 0.66, clarity 0.53 (vague completion bounds), anti-hallucination 0.50.

### Requirements

- [ ] R1. Review `/sp:dev-find-issue` and `sp:history-anatomy` (SKILL.md + references) against the current tree and research the lens topics from primary sources; record defects (`file:line`) and sources (URL → claim). Covers AC1 — Each lens is refined from evidence.
- [ ] R2. Refine via `superskill` evaluate/refine plus cited manual edits until the stop condition in Design holds; every change appears in the Solution Change ledger with its citation. Covers AC1 — Each lens is refined from evidence.
- [ ] R3. Decide the legacy `sp:issue-finding` question by evaluating the bounded-coexistence retirement gate (`plugins/sp/README.md:378-387`): record parity, two-mode adoption evidence and open regressions in Solution, and recommend retire/extend. Do **not** delete or edit `sp:issue-finding`; README:387 makes retirement a separate operator-approved change. Covers AC1 — Each lens is refined from evidence.
- Out of scope: new lenses, renaming the command, new `spur` verbs, numeric changes to the R42b budget, edits to other lenses' skills.

### Acceptance Criteria

- [ ] AC1 — Each lens is refined from evidence (req: R1, R2, R3)

```gherkin
Scenario: AC1 — Each lens is refined from evidence
  Given /sp:dev-find-issue and sp:history-anatomy with the baseline scores recorded in Background
  When the review, evaluate and refine pass completes
  Then every Change ledger row in Solution cites a file:line defect, an evaluator finding or a fetched source URL
  And superskill evaluate shows aggregate >= baseline, no dimension drop and verdict PASS for each touched file
  And the focused tests, the plugins/sp suite and bun run plugin-smoke pass
```

Test layer: `superskill … evaluate --json` output (before/after recorded in Solution) plus the named bun suites; the parity suites observe the command surface directly.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-27T05:46:03.913Z

- Closed (2026-12-26): `sp:issue-finding` is not retired in this task — `plugins/sp/README.md:387` requires a dedicated, operator-approved retirement change. This task only produces the gate evidence and a recommendation.
- Closed (2026-12-26): the history-anatomy report schema is frozen here (consumed by improvement-review and the daily job).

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

**Lens specifics — issue**
- `sp:history-anatomy` feeds the `history-anatomy.yaml` workflow, the `daily-improvement-review` scheduler job and `sp:improvement-review`. Its report shape, mode names (`daily`, `ad-hoc`) and output paths are a consumed contract: change wording and structure of instructions only, never the report schema or CLI calls.
- `dev-find-issue` is in `HEADLESS_NO_INLINE_ADVERTISED` (`scripts/commands/executor-selection-contract.test.ts`): keep its `--agent <auto|name>` hint without `inline`.

**Primary files:** `plugins/sp/commands/dev-find-issue.md`, `plugins/sp/skills/history-anatomy/SKILL.md`, `plugins/sp/skills/history-anatomy/references/*.md`
**Focused tests:** `plugins/sp/tests/history-diagnostics-contract.test.ts`, `plugins/sp/tests/issue-finding-fallback.test.ts`, `plugins/sp/tests/skill-structure.test.ts`, `plugins/sp/tests/improvement-review-contract.test.ts`, `scripts/commands/command-contract.test.ts`, `apps/cli/tests/commands/history/anatomy.test.ts`.
**Research topics:** coding-agent trace/session analysis, OpenTelemetry GenAI semantic conventions (agent spans, token usage attributes), post-incident review practice (blameless, evidence-backed findings).

### Plan

0. Precondition: 1729 is landed (`plugins/sp/commands/dev-find-issue.md` exists, `dev-find.md` absent). Re-run the baseline evaluations; if they differ from Background, record the new baseline in Solution first.
1. Review: read the command, `SKILL.md` and every reference end to end; list defects with `file:line` (stale names, contradictions with dev-operations/design docs, vague done-conditions, unverifiable claims).
2. Research: fetch the primary sources for the research topics; record URL → claim.
3. Evaluate: `superskill command evaluate` / `superskill skill evaluate --json`; `superskill … refine --dry-run`.
4. Apply cited changes: fill the completeness gaps the evaluator names, replace vague bounds with decidable done-conditions, strengthen evidence/confidence wording. Then evaluate the issue-finding retirement gate and write the recommendation.
5. Re-evaluate; repeat 4 until the stop condition holds or no cited change remains.
6. Verify: focused tests, `(cd plugins/sp && bun test)`, `bun test scripts/commands`, `bun run plugin-smoke`, Biome on any changed `.ts`.
7. Write the Change ledger and before/after scores into Solution.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: H86

### History

- 2026-12-27T05:42:35.794Z feature_id N → H86 (system)
- 2026-12-27T05:59:40.567Z backlog → todo (system)

