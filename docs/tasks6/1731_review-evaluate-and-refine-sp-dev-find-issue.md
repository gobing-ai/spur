---
schema_version: 1
name: Review, evaluate and refine /sp:dev-find-issue
status: done
template: feature-impl
created_at: 2026-12-27T05:31:29.592Z
updated_at: "2026-12-27T06:20:27.762Z"
feature_id: H86

dependencies: ["1729"]
priority: P2
estimate_hours: 4
done_forced: "false"
done_reason: unforced close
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

- [x] R1. Review `/sp:dev-find-issue` and `sp:history-anatomy` (SKILL.md + references) against the current tree and research the lens topics from primary sources; record defects (`file:line`) and sources (URL → claim). Covers AC1 — Each lens is refined from evidence.
- [x] R2. Refine via `superskill` evaluate/refine plus cited manual edits until the stop condition in Design holds; every change appears in the Solution Change ledger with its citation. Covers AC1 — Each lens is refined from evidence.
- [x] R3. Decide the legacy `sp:issue-finding` question by evaluating the bounded-coexistence retirement gate (`plugins/sp/README.md:378-387`): record parity, two-mode adoption evidence and open regressions in Solution, and recommend retire/extend. Do **not** delete or edit `sp:issue-finding`; README:387 makes retirement a separate operator-approved change. Covers AC1 — Each lens is refined from evidence.
- Out of scope: new lenses, renaming the command, new `spur` verbs, numeric changes to the R42b budget, edits to other lenses' skills.

### Acceptance Criteria

- [x] AC1 — Each lens is refined from evidence (req: R1, R2, R3)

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

- [x] Precondition: 1729 is landed (`plugins/sp/commands/dev-find-issue.md` exists, `dev-find.md` absent). Re-run the baseline evaluations; if they differ from Background, record the new baseline in Solution first.
- [x] Review: read the command, `SKILL.md` and every reference end to end; list defects with `file:line` (stale names, contradictions with dev-operations/design docs, vague done-conditions, unverifiable claims).
- [x] Research: fetch the primary sources for the research topics; record URL → claim.
- [x] Evaluate: `superskill command evaluate` / `superskill skill evaluate --json`; `superskill … refine --dry-run`.
- [x] Apply cited changes: fill the completeness gaps the evaluator names, replace vague bounds with decidable done-conditions, strengthen evidence/confidence wording. Then evaluate the issue-finding retirement gate and write the recommendation.
- [x] Re-evaluate; repeat 4 until the stop condition holds or no cited change remains.
- [x] Verify: focused tests, `(cd plugins/sp && bun test)`, `bun test scripts/commands`, `bun run plugin-smoke`, Biome on any changed `.ts`.
- [x] Write the Change ledger and before/after scores into Solution.

### Solution

Goal: refine `/sp:dev-find-issue` and `sp:history-anatomy` from evidence without changing the report schema, mode names, or output paths (AC1). Non-goals: new lenses/verbs/dependencies, report-schema change, deleting/editing `sp:issue-finding`, R42b budget change.

**Baseline vs after (`superskill … evaluate --json`)**
- `plugins/sp/commands/dev-find-issue.md`: 0.878 / B / PASS → 0.878 / B / PASS (no dimension drop; clarity 0.571, tool-references 0.9 unchanged).
- `plugins/sp/skills/history-anatomy`: 0.726 / C / PASS → 0.929 / A / PASS; completeness 0.667 → 1.0, clarity 0.539 → 0.714, anti-hallucination 0.50 → 1.0, trigger-accuracy 1.0 → 1.0, conciseness 1.0 → 1.0.
- `plugins/sp/skills/issue-finding` (legacy, evaluated only, not edited): 0.739 / C / PASS.

**Research (URL → claim)**
- https://github.com/open-telemetry/semantic-conventions-genai/blob/main/model/gen-ai/registry.yaml — `gen_ai.usage.*` distinguishes cache-read from input/output tokens and total input tokens include cached tokens; supports the artifact-plane token-accounting and denominator naming rules.
- https://sre.google/sre-book/postmortem-culture/ — blameless postmortems focus on contributing causes and systemic fixes rather than individuals; supports attributing findings to owner surfaces.
- https://github.com/uw-syfi/TraceLab — agent-trace latency splits observed wall latency from runner-reported internal latency; supports keeping tool-duration denominators separate (already stated in the report contract).

**Change ledger (file:line → source → change)**
- `plugins/sp/skills/history-anatomy/SKILL.md:56-78` → evaluator findings: completeness 0.667 (`Body lacks section headings`), clarity 0.539 (`Steering leans on prohibition`), anti-hallucination 0.50 (`verification language`), plus the Google SRE source → added `### Evidence rules` and `### Proposal rules`, rewrote prohibitions as positive-target rules, attributed findings to systemic owner surfaces, and added verify/cross-check/cite/validate/document wording while keeping the `never use \`latest.json\`` contract and the two-signal evidence bar.
- `plugins/sp/commands/dev-find-issue.md:33` → defect: `--output` default said "run directory" while `packages/app/src/services/history-anatomy.ts:1021`, `plugins/sp/skills/history-anatomy/references/modes.md:46`, and `config/workflows/history-anatomy.yaml:42` default to `docs/report/<date>-history-anatomy.md` → corrected the row and default value.
- `plugins/sp/skills/spur-dev/references/flag-glossary.md:360` → defect: duplicated rename artifact `(formerly \`dev-find-issue\`)` → rewrote as `On \`dev-find-issue\`: …`.

**Legacy `sp:issue-finding` retirement gate (R3; `plugins/sp/README.md:378-387`)**
- Parity fixtures: all eight are covered — typed history analysis (`report-contract.md:7`, `operations.md` enrich/validate), daily and focused range selection (`modes.md`), repeated-work and error reporting (`report-contract.md:77`, failure clusters `report-contract.md:373`), evidence and confidence (`report-contract.md:123`; ADR-138 replaces a confidence label with observation/inference/contradictions/evidenceAnchor), remediation proposals (`report-contract.md:204`, typed sidecar `:268`), performance analysis (`report-contract.md:316`), process observations (`report-contract.md:332`), positive patterns (`report-contract.md:197`). Intentional exclusions (raw history-file parsing, fix-task creation) remain out of scope per `plugins/sp/README.md:383`.
- Adoption evidence: project DB `.spur/spur.db` records 5 `done` `history-anatomy` workflow runs (2026-11-07 … 2026-12-25), all daily mode; `docs/report/` holds 7 daily reports (2026-11-07 … 2026-12-24). Ad-hoc mode has no recorded successful run in this tree's DB, so two-mode adoption is not demonstrated. 17 `history-anatomy` runs failed (16 `failed-agent`, 1 `failed-check`; latest 2026-12-26) — an open reliability signal.
- Gate verdict: NOT MET → recommend **extend**, not retire: one dated extension to 2027-01-26 requiring a recorded ad-hoc success and diagnosis of the recent scheduled failures. `sp:issue-finding` stays untouched; retirement remains a separate operator-approved change (`plugins/sp/README.md:387`).

**Verification (this pass)**
- `(cd plugins/sp && bun test tests/history-diagnostics-contract.test.ts tests/issue-finding-fallback.test.ts tests/skill-structure.test.ts tests/improvement-review-contract.test.ts tests/command-flag-parity.test.ts)` — 240 pass, 0 fail.
- `(cd apps/cli && bun test tests/commands/history/anatomy.test.ts)` — 4 pass, 0 fail.
- `(cd plugins/sp && bun test)` — 1404 pass, 0 fail.
- `bun test scripts/commands` — 292 pass, 0 fail.
- `bun run plugin-smoke` — PASS.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/tasks6/1731_review-evaluate-and-refine-sp-dev-find-issue.md:104, docs/tasks6/1731_review-evaluate-and-refine-sp-dev-find-issue.md:109 |
| R2 | MET | docs/tasks6/1731_review-evaluate-and-refine-sp-dev-find-issue.md:99, docs/tasks6/1731_review-evaluate-and-refine-sp-dev-find-issue.md:109 |
| R3 | MET | docs/tasks6/1731_review-evaluate-and-refine-sp-dev-find-issue.md:114, docs/tasks6/1731_review-evaluate-and-refine-sp-dev-find-issue.md:117 |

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
- 2026-12-27T06:19:46.288Z backlog → wip (system)
- 2026-12-27T06:20:25.962Z wip → testing (system)
- 2026-12-27T06:20:27.754Z testing → done (system)

