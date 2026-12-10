---
schema_version: 1
name: Promote recurring mistakes into rules and prune enforced AGENTS.md lines
status: done
template: feature-impl
created_at: 2026-12-10T03:58:12.192Z
updated_at: "2026-12-10T04:38:35.894Z"
feature_id: I69

ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 1
dependencies: ["1562"]
done_forced: "false"
done_reason: unforced close
---

## 1564. Promote recurring mistakes into rules and prune enforced AGENTS.md lines

### Background

Feature I69: rules should come from mistakes that actually recur, and AGENTS.md should drop lines a check already enforces. Consolidates former tasks 1568 and 1569. Depends on task 1562's Enforce cell, which supplies the recurrence evidence.

**Refine corrections (2026-12-09)**

- R1 premise checked: `plugins/sp/skills/spur-cli/references/rules/operations.md` §add (lines 120–150) and the fixture convention (22–44). When no fixture exists, it currently says to "synthesize a fire fixture from the rule's own pattern". That is exactly the made-up-fixture gap R1 closes. No citation step exists yet.
- R2 audit seeded so the implementer doesn't re-derive it (enforcers checked in the tree):
  - `AGENTS.md:266` (plugin standalone): fully enforced by `config/rules/boundary/sp-plugin-standalone.yaml` (its header carries the 0.3.81–0.3.88 incident) and `bun run plugin-smoke`. Shorten it to a pointer.
  - `AGENTS.md:250-252` (Conventional Commits, cog rejects `merge`): enforced by the `lefthook.yml` commit-msg `cog verify` hook and its prepare-commit-msg rewriter for default merge messages. Shorten it to one clause.
  - `AGENTS.md:253` (no force-push, `--hard`, `.env*`, workflows): `protected-files.yaml` scans file content, not agent actions, so the line is not fully enforced. Keep.
  - `AGENTS.md:254` (`vendors/` read-only): no write guard exists (`protected-files` only excludes `vendors/` from scanning). Keep.
  - `AGENTS.md:141` (`@gobing-ai/*` over deep relative imports): no rule found. Keep, and treat it as a rule candidate under R1 once 2 occurrences exist.
  - `AGENTS.md:53-61` (non-negotiables 1–6): routing and judgment. Keep. Item 1 is only partly guarded (MCP `sp_*` guard, CLI), since raw edits stay possible.
- Background was a placeholder capture, now replaced. AC, Design and Plan were blank and are now filled.

### Requirements

- [x] R1. The rule-add procedure (spur-cli rules/operations.md, Add) requires the FIRE fixture to reproduce a real incident and the rule to cite at least two occurrences of its mistake class: task Review rows whose Enforce cell names rule or lint, buglog entries or fix commits. With fewer than two cited occurrences the class stays a candidate and no rule is written. No schema change. Covers AC7 — R7 New rules are proven on recurring real mistakes.
- [x] R2. Audit every AGENTS.md non-negotiable for its enforcer (spur rule, hook, test, CLI or MCP guard). Remove or shorten each line whose enforcer already makes the mistake impossible; keep only routing and irreducible judgment; add no enforcer table, since a hand-kept table drifts. Evidence: before/after byte count, superskill magent evaluate with no enforceable_as findings, spur-check green. Covers AC8 — R8 AGENTS.md keeps only unenforced judgment.

### Acceptance Criteria

```gherkin
Feature: I69 task 1564

  Scenario: AC1 — New rules are proven on recurring real mistakes (req: R1)
    Given the rule-add procedure in spur-cli rules/operations.md
    When an agent follows it for a mistake class with fewer than two cited real occurrences
    Then no rule is written and the class is reported as a candidate; with two or more, the FIRE fixture reproduces one cited occurrence

  Scenario: AC2 — AGENTS.md keeps only unenforced judgment (req: R2)
    Given the audited AGENTS.md
    When superskill magent evaluate runs on it and bun run spur-check runs
    Then no enforceable_as finding remains, every removed or shortened line names its enforcer in the Solution, and the gate passes
```

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

**R1: rule-add evidence step** (prose in one file; no schema, CLI or engine change)

- **Where:** `plugins/sp/skills/spur-cli/references/rules/operations.md`. Add a step between §add step 1 (Clarify intent) and step 2 (Reconcile), named **Cite occurrences**:
  - list at least 2 real occurrences of the mistake class, each as a task `## Review` row whose Enforce cell is `rule` or `lint` (WBS plus row #), a `.spur/context/buglog.md` entry, or a `fix:` commit sha;
  - with fewer than 2, stop and report the class as a candidate, with the evidence found so far.
- **Fixture convention (§Fixture convention):** when the task is rule-add, the should-fire fixture is the smallest excerpt of a cited occurrence. Synthesizing from the rule's own pattern stays allowed only for `refine` and `scan`.
- **Output contract:** add `citations[]` to the add output contract (prose list, not a schema field).
- **Callers:** `/sp:rule-add` (`plugins/sp/commands/rule-add.md`) delegates to this file, so it needs no change unless it restates the steps. The implementer checks this with a grep, and edits the command only if it duplicates them.

**R2: AGENTS.md prune**

- Apply the seeded audit in Background. Shorten line 266 to: "Plugin standalone contract: enforced by `sp-plugin-standalone` and `bun run plugin-smoke`." Shorten lines 250–252 to: "Conventional Commits (`cog` hook; `BREAKING CHANGE:` footer for breaks)."
- Re-audit the remaining non-negotiables and Conventions lines with the same test. A line goes only when a named rule, hook, test or CLI/MCP guard makes the mistake impossible; partial guards stay.
- **Invariants:**
  - no enforcer table;
  - the routing table and harness-first contract stay;
  - init templates (`config/templates/**/AGENTS*`) get the same change only if they carry the removed lines (portable change rule).

**Budget:** small, under 1 h. Documentation-only diff: two files, plus templates only if they match.

### Plan

0. Precondition: the `superskill` on PATH must include the enforceable-claim detector (superskill commit 417b72f, unreleased as of 0.3.50). Check it with `printf 'Use 2-space indentation.\n' > $TMPDIR/probe.md && superskill magent evaluate $TMPDIR/probe.md --json | grep -q enforceable_as`. If it fails, use the source CLI (`bun run ~/xprojects/superskill/apps/cli/src/index.ts magent evaluate …`), because an older binary reports no findings and the check would pass falsely.
1. Step 0: record `wc -c AGENTS.md` (baseline 15_431) and `superskill magent evaluate AGENTS.md --json` before any edit.
2. R1: edit `rules/operations.md` §add (new Cite occurrences step, renumber the later steps inside that section only) and §Fixture convention (real-occurrence fire fixture for add). Grep `plugins/sp/commands/rule-add.md` for restated steps and align it if any exist.
3. R2: apply the seeded shortenings, then re-audit the remaining lines. Record each removed or shortened line with its enforcer in the Solution. Mirror the change to init templates only where the same text exists.
4. Verify: `superskill magent evaluate AGENTS.md --json` shows no `enforceable_as` findings, record the after byte count, and run `(cd plugins/sp && bun test)`, `bun run lint` and `bun run spur-check`.

### Solution

Goal: Require real-occurrence citations and real-incident fire fixtures in rule-add, and prune AGENTS.md lines already enforced by hooks/rules.
Non-goals: Adding an enforcer table to AGENTS.md, changing rule YAML schemas, or editing `config/templates/AGENTS.md` (which does not carry the Spur-repo-specific lines).
ACs addressed: AC1 (R1), AC2 (R2).

- `plugins/sp/skills/spur-cli/references/rules/operations.md:33-37,124-156` — Added `2. Cite occurrences` step to `## add` requiring >= 2 real occurrences (`## Review` Enforce=`rule`/`lint` row, `.spur/context/buglog.md` entry, or `fix:` commit SHA; fewer than 2 stops and reports candidate), updated `## Fixture convention` so `add` uses the smallest excerpt of a cited occurrence for `should-fire` (synthesizing remains for `refine`/`scan`), and added `citations[]` to the `add` output contract. `plugins/sp/commands/rule-add.md` delegates via `Skill(skill="sp:spur-cli", args="rule add $ARGUMENTS")` and restates no steps, so no edit needed.
- `AGENTS.md:250,264` — Pruned lines fully enforced by hooks/rules (15,431 bytes -> 15,055 bytes, -376 bytes):
  - `AGENTS.md:250` (Conventional Commits / `cog` rejects `merge`): shortened to `Conventional Commits (\`cog\` hook; \`BREAKING CHANGE:\` footer for breaks).` — enforced by `lefthook.yml` commit-msg `cog verify` hook and prepare-commit-msg rewriter.
  - `AGENTS.md:264` (Plugin standalone contract): shortened to `Plugin standalone contract: enforced by \`sp-plugin-standalone\` and \`bun run plugin-smoke\`.` — enforced by `config/rules/boundary/sp-plugin-standalone.yaml` and `bun run plugin-smoke`.
  - Kept partial-guard and routing/judgment lines (`protected-files.yaml` scans content not actions; `vendors/` has no write guard; `@gobing-ai/*` has no rule yet; non-negotiables 1–6 are routing/judgment).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `plugins/sp/skills/spur-cli/references/rules/operations.md:33-37,124-156` |
| R2 | MET | `AGENTS.md:250,264` (15,431 -> 15,055 bytes), `superskill magent evaluate AGENTS.md --json`, `bun run spur-check` |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — New rules are proven on recurring real mistakes | MET | test | `(cd plugins/sp && bun test)`, `plugins/sp/skills/spur-cli/references/rules/operations.md:33-37,124-156` |
| AC2 — AGENTS.md keeps only unenforced judgment | MET | command | `superskill magent evaluate AGENTS.md --json`, `wc -c AGENTS.md`, `AGENTS.md:250,264` |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: `docs/features/I69_pstack-absorption-enforce-over-prose-harness.md` (scenarios R7–R8)
- Depends on: task 1562 (Enforce cell in super-reviewer findings)
- Enforcers cited: `config/rules/boundary/sp-plugin-standalone.yaml`, `config/rules/structure/protected-files.yaml`, `lefthook.yml`

### History

- 2026-12-10T04:05:01.035Z backlog → todo (system)
- 2026-12-10T04:37:55.726Z todo → wip (system)
- 2026-12-10T04:38:33.368Z wip → testing (system)
- 2026-12-10T04:38:35.889Z testing → done (system)

