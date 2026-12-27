---
schema_version: 1
name: Review, evaluate and refine /sp:dev-find-way
status: done
template: feature-impl
created_at: 2026-12-27T05:31:30.954Z
updated_at: "2026-12-27T06:33:07.221Z"
feature_id: H86

dependencies: ["1729"]
priority: P2
estimate_hours: 4
done_forced: "false"
done_reason: unforced close
---

## 1733. Review, evaluate and refine /sp:dev-find-way

### Background

Refine the split `/sp:dev-find-way` command and its `sp:wayfinder` skill after 1729 restored the per-lens commands. Goal: a measurable quality improvement grounded in codebase defects and cited sources, with no change to the public surface unless a defect requires it.

**Refine corrections (2026-12-26)**
- Background was a title-only capture → replaced with an audited baseline and scope.
- R1/R2 assumed `superskill command|skill evaluate/refine` exist → verified via `superskill command --help` / `superskill skill --help`; kept.
- Missing dependency on 1729 (the command file is created there) → added with `spur task deps`.

**Baseline (2026-12-26, `superskill … evaluate --json`, aggregate / grade / verdict)**
- `plugins/sp/commands/dev-find-way.md`: 0.911 / A / PASS
- `plugins/sp/skills/wayfinder`: 0.689 / C / **FAIL** (305-line SKILL.md, 25.9k chars, no references/)
Weakest dimensions: skill conciseness 0.27 (body 25902 chars), anti-hallucination 0.375, clarity 0.57 ("as needed"-style completion bounds).

### Requirements

- [x] R1. Review `/sp:dev-find-way` and `sp:wayfinder` (SKILL.md + references) against the current tree and research the lens topics from primary sources; record defects (`file:line`) and sources (URL → claim). Covers AC1 — Each lens is refined from evidence.
- [x] R2. Refine via `superskill` evaluate/refine plus cited manual edits until the stop condition in Design holds; every change appears in the Solution Change ledger with its citation. Covers AC1 — Each lens is refined from evidence.
- [x] R3. Bring `sp:wayfinder` from verdict FAIL to PASS, mainly by progressive disclosure: move detailed procedures from SKILL.md into `references/` files (the only new files this lens may add) and replace vague completion bounds with decidable done-conditions. Covers AC1 — Each lens is refined from evidence.
- Out of scope: new lenses, renaming the command, new `spur` verbs, numeric changes to the R42b budget, edits to other lenses' skills.

### Acceptance Criteria

- [x] AC1 — Each lens is refined from evidence (req: R1, R2, R3)

```gherkin
Scenario: AC1 — Each lens is refined from evidence
  Given /sp:dev-find-way and sp:wayfinder with the baseline scores recorded in Background
  When the review, evaluate and refine pass completes
  Then every Change ledger row in Solution cites a file:line defect, an evaluator finding or a fetched source URL
  And superskill evaluate shows aggregate >= baseline, no dimension drop and verdict PASS for each touched file
  And the focused tests, the plugins/sp suite and bun run plugin-smoke pass
```

Test layer: `superskill … evaluate --json` output (before/after recorded in Solution) plus the named bun suites; the parity suites observe the command surface directly.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-27T05:46:11.345Z

- Closed (2026-12-26): new files are allowed only under `plugins/sp/skills/wayfinder/references/`.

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

**Lens specifics — way**
- The command keeps the worktree preamble and `--wrap` (1729 R1) and the investigation-continuation link.
- Moving text into `references/` must keep every rule reachable from SKILL.md by a relative link; tests that grep SKILL.md for specific strings must be checked and either still pass or follow the text with a recorded reason.
- `runtime-requires.test.ts` derives requires from referenced files: new references must not add a `spur`/`gh` dependency the skill does not already declare.

**Primary files:** `plugins/sp/commands/dev-find-way.md`, `plugins/sp/skills/wayfinder/SKILL.md`, new `plugins/sp/skills/wayfinder/references/*.md`
**Focused tests:** `plugins/sp/tests/command-flag-parity.test.ts`, `plugins/sp/tests/skill-structure.test.ts`, `plugins/sp/tests/runtime-requires.test.ts` (requires closure must not change), `plugins/sp/tests/cli-surface-parity.test.ts`.
**Research topics:** spikes / timeboxed investigation, investigation or discovery maps, multi-session handoff and resumption.

### Plan

- [x] Precondition: 1729 is landed (`plugins/sp/commands/dev-find-way.md` exists, `dev-find.md` absent). Re-run the baseline evaluations; if they differ from Background, record the new baseline in Solution first.
- [x] Review: read the command, `SKILL.md` and every reference end to end; list defects with `file:line` (stale names, contradictions with dev-operations/design docs, vague done-conditions, unverifiable claims).
- [x] Research: fetch the primary sources for the research topics; record URL → claim.
- [x] Evaluate: `superskill command evaluate` / `superskill skill evaluate --json`; `superskill … refine --dry-run`.
- [x] Apply cited changes: split SKILL.md into references with links, decidable done-conditions, evidence wording; keep the 4 trigger branches the evaluator counts.
- [x] Re-evaluate; repeat 4 until the stop condition holds or no cited change remains.
- [x] Verify: focused tests, `(cd plugins/sp && bun test)`, `bun test scripts/commands`, `bun run plugin-smoke`, Biome on any changed `.ts`.
- [x] Write the Change ledger and before/after scores into Solution.

### Solution

Goal: refine `/sp:dev-find-way` and `sp:wayfinder` from evidence, making the wayfinder skill PASS through progressive disclosure and decidable done-conditions (AC1). Non-goals: new lenses, renaming the command, new `spur` verbs, numeric R42b budget change, edits to other lenses' skills.

**Baseline vs after (`superskill … evaluate --json`)**
- `plugins/sp/commands/dev-find-way.md`: 0.911 / A / PASS → 0.911 / A / PASS (no command defect found; unchanged).
- `plugins/sp/skills/wayfinder`: 0.689 / C / **FAIL** → 0.910 / A / PASS; completeness 1.0 → 1.0, clarity 0.568 → 0.714, trigger-accuracy 1.0 → 1.0 (4 trigger branches kept), anti-hallucination 0.375 → 0.875, conciseness 0.273 → 1.0 (body 25,902 → 11,634 chars; file 27,019 → 12,635 bytes, under the 20,050 BODY_BUDGET).

**Research (URL → claim)**
- https://www.jamesshore.com/v2/books/aoad1/spike_solutions — a spike is a small, timeboxed technical investigation; stop as soon as the question is answered and discard throwaway scratch work rather than growing a generic program.
- https://github.com/mattpocock/skills/blob/HEAD/skills/engineering/wayfinder/SKILL.md — a wayfinder map is a decision-ticket index; the fog-or-ticket test is whether the question can be stated precisely now, not whether it can be answered now; out of scope is a boundary, not fog.
- https://aaronstovall.com/blog/building-handoff-artifacts-for-agents-that-work-across-sessions/ — a durable handoff records verified progress, decisions, artifact identity and the next bounded task, and the receiving session reconciles it against current repository state before acting.
- These sources agree with the existing design; no Q&A proposal needed.

**Change ledger (file:line → source → change)**
- `plugins/sp/skills/wayfinder/SKILL.md:45-190` → evaluator: conciseness 0.273 (body 25,902 chars, no `references/`), clarity 0.568 (vague completion bounds "as needed"/"when done", vague term "might"), anti-hallucination 0.375 (missing cite/source/cross-check/validate/document), R3 progressive disclosure → rewrote the 305-line body as an 11.6k dispatcher: kept `## Overview`, `## When to Use` (trigger table intact), core principles, compact chart/work-through steps, 5 rationalization rows, full Red Flags, verification checklist, and reference index; replaced vague bounds and added verify/cite/source/cross-check/validate/document wording.
- `plugins/sp/skills/wayfinder/references/charting.md:1` → evaluator conciseness 0.273; moved Chart-the-Map steps 0–7, map sections and tag recipe, and the charting verification checklist here, linked from `SKILL.md:106`.
- `plugins/sp/skills/wayfinder/references/working-the-map.md:1` → evaluator conciseness 0.273; moved Work-Through-the-Map steps 0–8, ticket types, boundary, evidence anchors and resolution checklist here, linked from `SKILL.md:129`; added the handoff-reconciliation (line 13) and timeboxed-spike (line 29) wording from the fetched sources.
- `plugins/sp/skills/wayfinder/references/fog-and-scope.md:1` → evaluator conciseness 0.273; moved the fog-or-ticket tests, failure modes and out-of-scope semantics here.
- `plugins/sp/skills/wayfinder/references/rationalizations.md:1` → evaluator conciseness 0.273; moved the extended rationalization table here; `SKILL.md:152` keeps 5 rows (load-bearing floor is 3).
- `plugins/sp/tests/skill-structure.test.ts:1025` → R44 ratchet defect: `wayfinder` was still in `BASELINE` at 27_139 while the new body is 12,635 bytes ≤ 20_050, and the test demands a graduated skill drop out of `BASELINE` → removed the `wayfinder` entry, restored/preserved the `issue-finding` baseline comments.

**Verification (this pass)**
- `(cd plugins/sp && bun test tests/command-flag-parity.test.ts tests/skill-structure.test.ts tests/runtime-requires.test.ts tests/cli-surface-parity.test.ts)` — 253 pass, 0 fail.
- `(cd plugins/sp && bun test)` — 1404 pass, 0 fail.
- `bun test scripts/commands` — 292 pass, 0 fail.
- `bun run plugin-smoke` — PASS.
- `bunx biome check plugins/sp/tests/skill-structure.test.ts` — 1 file clean.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/tasks6/1733_review-evaluate-and-refine-sp-dev-find-way.md:102, docs/tasks6/1733_review-evaluate-and-refine-sp-dev-find-way.md:108 |
| R2 | MET | docs/tasks6/1733_review-evaluate-and-refine-sp-dev-find-way.md:98, docs/tasks6/1733_review-evaluate-and-refine-sp-dev-find-way.md:108 |
| R3 | MET | docs/tasks6/1733_review-evaluate-and-refine-sp-dev-find-way.md:100, docs/tasks6/1733_review-evaluate-and-refine-sp-dev-find-way.md:109, docs/tasks6/1733_review-evaluate-and-refine-sp-dev-find-way.md:111 |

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
- 2026-12-27T06:32:30.691Z backlog → wip (system)
- 2026-12-27T06:33:05.411Z wip → testing (system)
- 2026-12-27T06:33:07.213Z testing → done (system)

