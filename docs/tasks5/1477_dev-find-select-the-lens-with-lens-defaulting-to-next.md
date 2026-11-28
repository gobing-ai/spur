---
schema_version: 1
name: "dev-find: select the lens with --lens, defaulting to next"
status: done
template: standard
created_at: 2026-11-28T05:50:44.581Z
updated_at: "2026-11-28T06:01:54.287Z"

done_forced: "true"
done_reason: Agent-skill change made directly per operator instruction (no task pipeline); verification evidence recorded in the Testing section
---

## 1477. dev-find: select the lens with --lens, defaulting to next

### Background

Captured from the creation title: "dev-find: select the lens with --lens, defaulting to next".

### Requirements

- [ ] R1. `/sp:dev-find` selects its lens with `--lens <conflict|issue|next|way>`; omitting it runs `next`. The positional lens is removed (no dual spelling).
- [ ] R2. Dispatch strips `--lens <value>` from anywhere in the arguments and forwards the rest verbatim (`$ARGS_WITHOUT_LENS`), including inside the way-lens worktree; an unknown lens value prints the lens table and stops.
- [ ] R3. Live references (plugin README, skills, references, glossary, help, authority docs, design satellites, tests) use `/sp:dev-find --lens <lens>`; historical records (tasks, plans, reports, feature records, ADRs) stay unchanged.

### Acceptance Criteria

<!-- Number items AC1, AC2, … (never R<n> — that is the Requirements namespace). Preferred: `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then, declaring both `ac_altitude: task-local` and `ac_numbering: task-local` for task-local regression criteria (altitude skips only the feature-subset check; numbering makes `(req: R<n>)` count toward requirement coverage). Parsed checkbox rows `- [ ] AC1 — <title>` are supported but never bind requirements — only `Scenario:` titles read `(req: R<n>)`. Bare `- AC1` bullets are legacy unparsed records, not a traceability bypass. Requirements use `- [ ] R1. <text>`, checked at close. Keep empty if this task has no objective AC yet. -->

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

<!-- Chosen approach, key tradeoffs, invariants, and impacted surfaces. Keep snippets short. -->

### Plan

<!-- Ordered implementation checklist. Fill before moving to todo/wip. -->

### Solution

- `plugins/sp/commands/dev-find.md`: lens is `[--lens <conflict|issue|next|way>]`, default `next`; dispatch strips the flag from anywhere and forwards `$ARGS_WITHOUT_LENS` (the way-lens worktree call now uses it too, not `$ARGUMENTS`); an unknown or empty value prints the lens table and stops.
- `flag-glossary.md`: new `--lens` entry (`#flag-lens`); `dev-operations.md` row 12b argument column updated.
- 27 live files rewritten from `dev-find <lens>` to `dev-find --lens <lens>` (plugin README, skills, references, help docs, `01_PRD`, `04_DESIGN`, design satellites, tests). Historical records (tasks, plans, reports, feature records, ADR) unchanged.
- `issue-finding/SKILL.md` + `examples/expected-findings.json`: the "shipped command" / smoke claimed `/sp:dev-find issue` reached this legacy skill; it routes to `sp:history-anatomy`, so they now show direct `Skill(skill="sp:issue-finding", …)` invocation. Trimmed wayfinder wording to stay within the R44 body budget (no baseline raised).

### Testing

- `(cd plugins/sp && bun test)`: 1303 pass, 0 fail (new R1b pins `--lens` hint, `next` default, no `$ARGUMENTS` forwarding).
- `bun test scripts/commands`: 326 pass, 0 fail (flag-contract real-tree gate included).
- `bun run lint` (biome + typecheck): exit 0. `spur rule run`: 52 rules, 0 violations.

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History

- 2026-11-28T05:57:40.266Z backlog → todo (system)
- 2026-11-28T05:57:40.928Z todo → wip (system)
- 2026-11-28T05:57:42.573Z wip → testing (system)
- 2026-11-28T06:01:54.053Z testing → done (system)

