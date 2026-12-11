---
schema_version: 1
name: Repurpose /sp:dev-gtd as GTD sweep and closeout controller with --all and subset selectors
status: done
template: feature-impl
created_at: 2026-12-11T00:38:25.298Z
updated_at: "2026-12-11T01:38:19.437Z"
feature_id: G68

done_forced: "false"
done_reason: unforced close
ac_altitude: task-local
ac_numbering: task-local
---

## 1566. Repurpose /sp:dev-gtd as GTD sweep and closeout controller with --all and subset selectors

### Background

Captured from the creation title: "Repurpose /sp:dev-gtd as GTD sweep and closeout controller with --all and subset selectors".

### Requirements

- [x] R1. Repurpose `plugins/sp/commands/dev-gtd.md` (`role: planner`, `requires: [cli:spur, local-fs]`) and author `plugins/sp/skills/spur-dev/references/gtd-sweep.md` for default kicked-off sweep, `--all` domain widening, and subset selectors (`--feature`, `--tasks`, `--status`, `--dry-run`, `--auto`, `--agent`, `--max-items`).
- [x] R2. Update `plugins/sp/references/roles.md`, `flag-glossary.md`, `README.md`, `dev-gitmsg.md`, `dev-operations.md`, `docs/help/how_to_use_dev_slash_commands_for_daily_software_development.md`, `docs/design/planning-command-contracts.md`, `AGENTS.md`, and `config/templates/AGENTS.md` with zero stale `/sp:dev-gtd --no-push` references.
- [x] R3. Add standalone contract tests in `plugins/sp/tests/gtd-sweep-contract.test.ts`, align `command-flag-parity.test.ts` and `runtime-requires.test.ts`, and sync installed host adapters via `superskill install sp`.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Default sweep targets kicked-off unfinished work only (req: R1)
  Given features across backlog, active, verifying, and done and tasks across backlog, todo, wip, testing, and blocked
  When /sp:dev-gtd runs without --all or explicit selectors
  Then it targets only kicked-off unfinished features and orphaned wip or testing tasks in closest-to-done order

Scenario: AC2 — Domain widening with --all and subset selectors (req: R1)
  Given pending features and tasks across multiple statuses
  When /sp:dev-gtd runs with --all and optional --feature, --tasks, or --status filters
  Then --all widens to all non-terminal pending work and explicit selectors intersect the frozen candidate set

Scenario: AC3 — Single-owner fleet dispatch, safe holds, and resumable closeout (req: R1)
  Given a sweep set with ready tasks, testing tasks, verifying features, and held items
  When /sp:dev-gtd executes
  Then it writes a resumable job-dump handoff, routes eligible execution under the single-owner rule, requires recorded verification evidence, and holds blocked or outcome-unknown items

Scenario: AC4 — Plugin metadata, docs, and contract tests stay in parity (req: R2, R3)
  Given the updated dev-gtd command, gtd-sweep reference, roles, glossary, and docs
  When plugin contract tests, command-contract tests, help-docs-parity, and plugin-smoke run
  Then all suites pass with zero stale /sp:dev-gtd --no-push cross-references
```

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Keep `/sp:dev-gtd` as a thin inline command wrapper (`role: planner`, `requires: [cli:spur, local-fs]`) delegating its controller protocol to `plugins/sp/skills/spur-dev/references/gtd-sweep.md`. Compose existing `spur` CLI verbs, fleet `strategy: gtd` (`fleet:auto`), and `/sp:dev-*` commands rather than introducing a second pipeline FSM or new TypeScript runtime code. Preserve plugin standalone constraints and `flag-glossary.md` parity.

### Plan

1. [x] Author `plugins/sp/skills/spur-dev/references/gtd-sweep.md` and rewrite `plugins/sp/commands/dev-gtd.md`.
2. [x] Update `roles.md`, `flag-glossary.md`, `README.md`, `docs/help/`, `docs/design/planning-command-contracts.md`, `dev-gitmsg.md`, `dev-operations.md`, `AGENTS.md`, and `config/templates/AGENTS.md`.
3. [x] Add `plugins/sp/tests/gtd-sweep-contract.test.ts` and update `command-flag-parity.test.ts` and `runtime-requires.test.ts`.
4. [x] Verify with plugin tests, `command-contract.test.ts`, `help-docs-parity.test.ts`, `plugin-smoke`, `bun run lint`, and `superskill install sp`.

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

