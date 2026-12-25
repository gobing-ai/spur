---
schema_version: 1
name: Admit maintained registry and contract-doc surfaces in the implement scope guard
status: done
template: feature-impl
created_at: 2026-12-25T02:05:41.759Z
updated_at: "2026-12-25T04:57:07.579Z"
feature_id: F53

ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 4
done_forced: "false"
done_reason: unforced close
---

## 1720. Admit maintained registry and contract-doc surfaces in the implement scope guard

### Background

Task 0487 R1 (feature F53) fails the implement step when it changes non-corpus files outside the paths the task body backticks. The only bypass is the run var `implementScopeGuard: "off"`.

**Observed (2026-12-24, task 1705, run 410729ff).** The implement stage finished in 43 min and was rejected only for three files its work required: the test-lane registry (a gate step fails unless every heavy or isolated test is listed) and two CLI help pages. The re-run cost 16 min, and the remaining 13 tasks ran with the guard off, so real scope violations went unchecked. In the same batch, commit 9f9d94a0b0 also wrote end-to-end receipts under docs/reports. Record: .spur/run/worktree-runall-g93-g94-b94-9dc2-batch-report.md, row 1705.

**Code today** (`packages/app/src/workflow/actions/agent-run.ts`):
- `extractTaskScopeAllowlist` (~:2815) turns backticked tokens into file or prefix rules.
- `isInScope` (~:2839) also admits a **new sibling** of any exact-file rule.
- `findOutOfScopeChanges` (~:2862) returns no violations when the task names no paths (fail-open), and its outer `catch` also fails open.
- The failure message is at ~:1969.

**Why configuration.** These paths belong to this repository, while the app package ships to other projects. A constant in the package would open paths in every downstream repo.

### Requirements

- [x] R1. New optional project config key `workflows.implementScopeAllowlist`: a list of repo-relative entries, each an exact file or a `dir/**` prefix. Absent or empty means today's behaviour.
- [x] R2. The guard admits a changed path that matches this list even when the task body does not name it. An exact-file entry admits that file only: it does **not** admit new siblings.
- [x] R3. The list is applied only after the existing fail-open check, so a task body that names no paths still fails open. The config file `.spur/config.yaml` itself is never admitted through the list, so an implementer cannot widen its own scope.
- [x] R4. This repository declares exactly: `config/test-lanes.json`, `docs/help/**`, `docs/help2/**`, `docs/reports/**`.
- [x] R5. Any other change outside the task's declared surfaces still fails by name. When the list is non-empty the failure message adds `Always allowed here (workflows.implementScopeAllowlist): <entries>`.
- [x] R6. An unreadable or invalid config counts as an empty list: once the task file is found, the guard stays strict and does not fall into the outer fail-open `catch`. (Existing limit, unchanged: with an unreadable config only the legacy task folders are searched, so a task stored elsewhere is not found and the guard fails open.) An entry that is absolute, contains `..`, or uses `*` anywhere except a final `/**` is a config error.
- [x] R7. `implementScopeGuard: "off"`, `requireDiff`, the pre-dispatch snapshot and the sibling rule for task-declared files are unchanged. The three documents that describe the guard state the new rule.

### Acceptance Criteria

```gherkin
Scenario: AC1 — A configured maintained path is admitted (req: R1; R2; R4)
  Given a project whose config lists config/test-lanes.json and docs/help/**
  And a task body that names neither
  When the implement step changes config/test-lanes.json and docs/help/cmd_agent.md
  Then the step succeeds

Scenario: AC2 — An undeclared source change still fails and the message helps (req: R5)
  Given the same project and task
  When the implement step also changes an undeclared source file
  Then the step fails naming only that source file as the violation
  And the message lists the always-allowed entries

Scenario: AC3 — An exact entry does not open its folder (req: R2)
  Given the config lists config/test-lanes.json
  When the implement step creates a new file config/other.json
  Then the step fails naming config/other.json

Scenario: AC4 — The list cannot weaken the guard's other rules (req: R3; R6; R7)
  Given a task body that names no paths
  Then the guard still fails open
  Given a list entry that would match .spur/config.yaml
  When the implement step changes .spur/config.yaml
  Then the step fails naming that file
  Given an unreadable config and a task file in a legacy task folder
  When an undeclared source file changes
  Then the step still fails

Scenario: AC5 — Invalid entries are config errors (req: R6)
  Given an entry that is absolute, contains "..", or is "docs/*/x.md"
  When the config is loaded
  Then loading fails naming workflows.implementScopeAllowlist and the entry index
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

**Approach.** Config key → loader function → one extra admission test in the guard.

1. **Schema.** `packages/config/src/index.ts`, `WorkflowsConfigSchema` (~:1047): add `implementScopeAllowlist`, an optional string array with the R6 validation. Use `workflows`, not `builder`: this is run policy beside the other workflow switches, and typed `builder` literals across the repo would all need the new key.
2. **Loader.** `packages/config/src/loader.ts`: export `resolveImplementScopeAllowlist(cwd)` beside `resolveDecideDecisionMakerEnabled` (~:273), same shape: load the merged config and return the list, or `[]`.
3. **Guard.** `packages/app/src/workflow/actions/agent-run.ts`, `findOutOfScopeChanges`:
   - after the `allowlist.length === 0` return, call the loader inside **its own** `try` that yields `[]` on failure;
   - filter the remaining violations with a small predicate: equality for a file entry, `startsWith(dir + '/')` for `dir/**`, and always false for `.spur/config.yaml`. Do not push the entries into the task rules and do not reuse `isInScope`, because that would add sibling admission;
   - return the entries with the violations so the message at ~:1969 can print them without a second read.
4. **Why not pass it through the runner's `agentConfig`.** The runner is built in two places (workflow builtins and the fleet work item, which serializes its inputs). The guard already reads project config at this point for the task folders, so one read here covers both.

**Files.**

| File | Change |
| --- | --- |
| `packages/config/src/index.ts`, `packages/config/src/loader.ts` | key, validation, loader function |
| `apps/cli/schemas/spur-config.schema.json` | mirror the key under `workflows` (hand-maintained, ~:629) |
| `config/config.example.yaml` | commented example under `workflows` (~:180) |
| `.spur/config.yaml` | the four entries of R4 under `workflows` (~:166) |
| `packages/app/src/workflow/actions/agent-run.ts` | guard, message, and the option doc comment (~:228) |
| `packages/config/tests/loader.test.ts` | schema, loader and JSON-schema mirror cases, beside the `decideDecisionMaker` ones (~:1087) |
| `packages/app/tests/workflow/actions/agent-run.test.ts` | guard cases, using `seedConflationRepo` (~:1225-1330) |
| `docs/design/configuration-contracts.md` | the key's contract |
| `docs/design/planning-workflow-contracts.md`, `plugins/sp/skills/spur-dev/references/execution-workflow.md`, `plugins/sp/skills/code-implementation/SKILL.md` | the admission rule, one sentence each where the 0487 guard is described |

**Note.** Until this task lands, the guard still applies to its own run, which is why every target above is named exactly.

**Rejected.** A constant in the app package (opens paths downstream); asking authors to backtick every registry and help page (cannot be foreseen); admitting by extension (too wide); keeping the guard off for batches (removes the protection).

### Plan

- [ ] 1. Add the failing guard cases to `agent-run.test.ts`: admitted exact file and prefix, undeclared source rejected with the new message, `config/other.json` rejected, prose-only body still fails open, `.spur/config.yaml` rejected, unreadable config stays strict (use the fixture's default legacy folder; with a configured-only folder the task is not found).
- [ ] 2. Add the schema key, validation and loader function, with loader tests for valid, absent and invalid entries; update the JSON schema and the example config.
- [ ] 3. Implement the guard change and the message; the step 1 cases pass and the existing scope-guard cases are unchanged.
- [ ] 4. Declare the four entries in `.spur/config.yaml`.
- [ ] 5. Update the four documents.
- [ ] 6. Run both test files in their workspaces, then the task gate once; record the output in Testing.

### Solution

**Change map**

| File | Where | Change |
| --- | --- | --- |
| `packages/config/src/index.ts` | `:1042` | New `ImplementScopeAllowlistEntrySchema`: non-empty, repo-relative, no `..`, `*` only as a final `/**` (R6). |
| `packages/config/src/index.ts` | `:1072` | `WorkflowsConfigSchema.implementScopeAllowlist` optional string array (R1). |
| `packages/config/src/loader.ts` | `:284` | `resolveImplementScopeAllowlist(cwd, opts)` projects the list from a merged load; any load failure returns `[]` (R6). |
| `packages/app/src/workflow/actions/agent-run.ts` | `:5`, `:2855-2867` | Guard imports the loader; `IMPLEMENT_SCOPE_CONFIG_PATH` and `isAlwaysAllowed(path, entries)` (exact match, `dir/**` prefix, `.spur/config.yaml` always false). |
| `packages/app/src/workflow/actions/agent-run.ts` | `:2900-2917` | `findOutOfScopeChanges` keeps the fail-open return first, reads the project list in its own try, and returns `{ rogue, allowed }` filtered by the task rules plus `isAlwaysAllowed`. |
| `packages/app/src/workflow/actions/agent-run.ts` | `:1964-1978` | Failure message adds `Always allowed here (workflows.implementScopeAllowlist): <entries>` when the list is non-empty. |
| `apps/cli/schemas/spur-config.schema.json` | `:639` | JSON Schema mirror of the key under `workflows`. |
| `config/config.example.yaml` | `:185` | Commented example under `workflows`. |
| `.spur/config.yaml` | `:169` | Declares exactly `config/test-lanes.json`, `docs/help/**`, `docs/help2/**`, `docs/reports/**` (R4). |
| `packages/config/tests/loader.test.ts` | `:1108`, `:1131`, `:1144`, `:1153` | Schema valid/invalid entries, loader projection + invalid-as-empty, load fails naming `workflows.implementScopeAllowlist[1]`, JSON-schema mirror. |
| `packages/app/tests/workflow/actions/agent-run.test.ts` | `:1376-1495` | Guard cases AC1–AC4: admitted exact+prefix, undeclared source fails naming only it + the allowlist line, exact entry does not open `config/other.json`, `.spur/config.yaml` never admitted, prose-only body still fails open, invalid config stays strict. |
| `docs/design/configuration-contracts.md` | `:107`, `:129` | Example line + the key's contract paragraph. |
| `docs/design/planning-workflow-contracts.md` | `:180` | Diff-scope guard paragraph states the admission rule, `.spur/config.yaml` exclusion and message line. |
| `plugins/sp/skills/spur-dev/references/execution-workflow.md` | `:406` | Guard paragraph names `workflows.implementScopeAllowlist` and the config-file exclusion. |
| `plugins/sp/skills/code-implementation/SKILL.md` | `:98` | Scope-gate paragraph names the list and the config-file exclusion. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/loader-layers.test.ts tests/loader.test.ts (PASS) |
| R2 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/agent-run-fleet.test.ts (PASS) |
| R3 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/agent-run-fleet.test.ts (PASS) |
| R4 | MET | .spur/config.yaml:169 |
| R5 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/agent-run-fleet.test.ts (PASS) |
| R6 | MET | cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/loader-layers.test.ts tests/loader.test.ts (PASS), cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/agent-run-fleet.test.ts (PASS) |
| R7 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/agent-run-fleet.test.ts (PASS), cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/skill-structure.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/agent-run-fleet.test.ts (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/agent-run-fleet.test.ts (PASS) |
| AC3 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/agent-run-fleet.test.ts (PASS) |
| AC4 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/observability/agent-run-log.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-run-flags.test.ts tests/services/agent-run-preflight.test.ts tests/workflow/actions/agent-run-admission.test.ts tests/workflow/actions/agent-run-completion.test.ts tests/workflow/actions/agent-run-receipt.test.ts tests/workflow/actions/agent-run.test.ts tests/workflow/agent-run-fleet.test.ts (PASS), cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/loader-layers.test.ts tests/loader.test.ts (PASS) |
| AC5 | MET | command | cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/loader-layers.test.ts tests/loader.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| — | — | No P1–P4 findings. Requirements R1–R7 and AC1–AC5 all MET (verdict PASS, `.spur/run/1720-verdict.json`); one gate-remediate visit fixed the R44 skill-body budget by condensing the rule inside budget (20_019 B ≤ 20_050 B). | — |

**Verification:** `packages/config` loader suite 86 pass / 0 fail; `packages/app` agent-run suite 173 pass / 0 fail; CLI schema parity + shipped-config alignment 9 pass / 0 fail; `plugins/sp` skill-structure 109 pass / 0 fail; `bun run lint` (biome + typecheck) exit 0.

### References

- Feature: F53

### History

- 2026-12-25T02:09:35.382Z backlog → todo (system)
- 2026-12-25T04:54:12.734Z todo → wip (system)
- 2026-12-25T04:57:06.255Z wip → testing (system)
- 2026-12-25T04:57:07.573Z testing → done (system)

