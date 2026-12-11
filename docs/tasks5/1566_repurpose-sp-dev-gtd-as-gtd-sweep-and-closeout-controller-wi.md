---
schema_version: 1
name: Repurpose /sp:dev-gtd as GTD sweep and closeout controller with --all and subset selectors
status: done
template: feature-impl
created_at: 2026-12-11T00:38:25.298Z
updated_at: "2026-12-11T00:57:24.788Z"
feature_id: G68

done_forced: "false"
done_reason: unforced close
---

## 1566. Repurpose /sp:dev-gtd as GTD sweep and closeout controller with --all and subset selectors

### Background

Captured from the creation title: "Repurpose /sp:dev-gtd as GTD sweep and closeout controller with --all and subset selectors".

### Requirements

<!-- One R-item per line, exactly `- [ ] R1. <text>` (checkbox + `R<n>.`); `spur task check` flags any other form. Derive from the linked feature or refined task scope. -->

### Acceptance Criteria

<!-- Number items AC1, AC2, … (never R<n> — that is the Requirements namespace). Preferred: `Scenario: AC1 — <concrete outcome> (req: R1)` blocks with Given/When/Then, declaring both `ac_altitude: task-local` and `ac_numbering: task-local` for task-local regression criteria (altitude skips only the feature-subset check; numbering makes `(req: R<n>)` count toward requirement coverage). Parsed checkbox rows `- [ ] AC1 — <title>` are supported but never bind requirements — only `Scenario:` titles read `(req: R<n>)`. Bare `- AC1` bullets are legacy unparsed records, not a traceability bypass. Requirements use `- [ ] R1. <text>`, checked at close. Do not leave placeholder AC here. -->

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

<!-- Chosen implementation approach, key tradeoffs, invariants, and impacted surfaces. -->

### Plan

<!-- Ordered implementation checklist. Fill before moving to todo/wip. -->

### Solution

Change-map (auto-generated — implement step did not record a Solution).
Each entry cites the first changed line per file (`file:line`).

| Change (`file:line`) |
|----------------------|
| `AGENTS.md:180` |
| `config/templates/AGENTS.md:154` |
| `docs/design/planning-command-contracts.md:220` |
| `docs/help/how_to_use_dev_slash_commands_for_daily_software_development.md:88` |
| `plugins/sp/README.md:154` |
| `plugins/sp/commands/dev-gitmsg.md:41` |
| `plugins/sp/commands/dev-gtd.md:11` |
| `plugins/sp/commands/dev-gtd.md:2` |
| `plugins/sp/commands/dev-gtd.md:20` |
| `plugins/sp/commands/dev-gtd.md:33` |
| `plugins/sp/commands/dev-gtd.md:37` |
| `plugins/sp/references/roles.md:57` |
| `plugins/sp/references/roles.md:65` |
| `plugins/sp/references/roles.md:81` |
| `plugins/sp/references/roles.md:97` |
| `plugins/sp/skills/spur-dev/references/dev-operations.md:634` |
| `plugins/sp/skills/spur-dev/references/dev-operations.md:719` |
| `plugins/sp/skills/spur-dev/references/flag-glossary.md:250` |
| `plugins/sp/skills/spur-dev/references/flag-glossary.md:280` |
| `plugins/sp/skills/spur-dev/references/flag-glossary.md:290` |
| `plugins/sp/skills/spur-dev/references/flag-glossary.md:298` |
| `plugins/sp/skills/spur-dev/references/flag-glossary.md:300` |
| `plugins/sp/skills/spur-dev/references/flag-glossary.md:349` |
| `plugins/sp/skills/spur-dev/references/flag-glossary.md:432` |
| `plugins/sp/skills/spur-dev/references/flag-glossary.md:436` |
| `plugins/sp/skills/spur-dev/references/flag-glossary.md:490` |
| `plugins/sp/skills/spur-dev/references/flag-glossary.md:500` |
| `plugins/sp/tests/command-flag-parity.test.ts:202` |
| `plugins/sp/tests/runtime-requires.test.ts:223` |
| `plugins/sp/tests/runtime-requires.test.ts:225` |
| `docs/features/G68_repurpose-dev-gtd-as-fleet-aware-gtd-sweep-and-closeout-controller.md:1` |
| `plugins/sp/skills/spur-dev/references/gtd-sweep.md:1` |
| `plugins/sp/tests/gtd-sweep-contract.test.ts:1` |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | plugins/sp/commands/dev-gtd.md + plugins/sp/skills/spur-dev/references/gtd-sweep.md implement default kicked-off unfinished sweep, --all domain widening, and --feature/--tasks/--status/--dry-run/--auto/--agent/--max-items |
| R2 | MET | plugins/sp/references/roles.md, flag-glossary.md, README.md, dev-gitmsg.md, dev-operations.md, docs/help/how_to_use_dev_slash_commands_for_daily_software_development.md, docs/design/planning-command-contracts.md, AGENTS.md, config/templates/AGENTS.md updated with zero stale dev-gtd --no-push refs |
| R3 | MET | plugins/sp/tests/gtd-sweep-contract.test.ts added; superskill install sp synced 9 host targets |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| Default sweep targets kicked-off unfinished work only | MET |  | plugins/sp/skills/spur-dev/references/gtd-sweep.md §1-§2 + plugins/sp/tests/gtd-sweep-contract.test.ts |
| Domain widening with --all and subset selectors | MET |  | plugins/sp/commands/dev-gtd.md + gtd-sweep.md §1 + flag-glossary.md + gtd-sweep-contract.test.ts |
| Single-owner fleet dispatch, safe holds, and resumable closeout | MET |  | plugins/sp/skills/spur-dev/references/gtd-sweep.md §3-§4 + gtd-sweep-contract.test.ts |
| Plugin metadata, docs, and contract tests stay in parity | MET |  | 248 plugin contract tests, 63 command-contract tests, 3 help-docs-parity tests, plugin-smoke, biome, typecheck, and 49 pre-check rules all PASS |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | plugin-contract-tests | — | 248 pass / 0 fail across gtd-sweep-contract, roles, command-flag-parity, runtime-requires, bootstrap-budget, skill-structure |
| P4 | command-contract-tests | — | scripts/commands/command-contract.test.ts: 63 pass / 0 fail |
| P4 | help-docs-parity | — | plugins/sp/tests/help-docs-parity.test.ts: 3 pass / 0 fail |
| P4 | plugin-smoke | — | bun run plugin-smoke: PASS |
| P4 | lint-and-typecheck | — | bun run lint (biome 2098 files + monorepo typecheck): PASS |
| P4 | pre-check-rules | — | bun run test-pre-check: All 49 rules passed |

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-11T00:38:55.260Z backlog → todo (system)
- 2026-12-11T00:39:03.993Z todo → wip (system)
- 2026-12-11T00:56:34.694Z wip → testing (system)
- 2026-12-11T00:57:24.702Z testing → done (system)

