---
schema_version: 1
name: Admit maintained registry and contract-doc surfaces in the implement scope guard
status: todo
template: feature-impl
created_at: 2026-12-25T02:05:41.759Z
updated_at: "2026-12-25T02:09:35.382Z"
feature_id: F53

ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 3
---

## 1720. Admit maintained registry and contract-doc surfaces in the implement scope guard

### Background

Task 0487 R1 (this feature, F53) added the implement scope guard: after an `implement` `agent.run`, non-corpus changes outside the files / explicit directory-or-glob prefixes the task body backticks fail the step by name. Code: `packages/app/src/workflow/actions/agent-run.ts:1969` (failure message) and the scope computation near `:2848`; unit tests in `packages/app/tests/workflow/actions/agent-run.test.ts` (scope-guard cases around `:1250-1300`). The only bypass is the run var `implementScopeGuard: "off"`.

**Observed defect (2026-12-24 batch, task 1705, run `410729ff-ab7a-4059-a0db-5353845683a0`).** The implement stage completed its implementation in 43 min and was then rejected solely because it also updated three *maintained* repo surfaces that its work legitimately requires and that no task author can foresee listing in backticks:
- `config/test-lanes.json` — registers the two new test files; the maintained `test-lanes --check` step fails unless every tracked test file is listed;
- `docs/help/cmd_agent.md` and `docs/help2/agent.md` — maintained CLI help text parity for the `api` scope, `--expires-in` and `--project` changed in this task's own surface.
Guard message: `agent.run 'implement' (pi-dsv4.1-flash-cc) changed files outside task 1705's declared surfaces: config/test-lanes.json, docs/help/cmd_agent.md, docs/help2/agent.md`.
Cost: a wasted 43-minute implement pass (re-run `982ca1e2…` another 16 min) and the rest of the batch (13 tasks) had to run with `implementScopeGuard: "off"`, disabling the guard for genuine scope violations. Batch record: `.spur/run/worktree-runall-g93-g94-b94-9dc2-batch-report.md` row 1705; task file `docs/tasks6/1705_require-credentials-on-the-project-api-and-gateway-controls.md`.

### Requirements

- [ ] R1. The scope guard admits a named, documented set of maintained registry and contract-doc surfaces independently of the task body's backticks: at minimum `config/test-lanes.json`, `docs/help/**`, `docs/help2/**`, `docs/reports/**` (final list settled at implementation from what maintained checks write to).
- [ ] R2. The scope-guard failure message names the admitted maintained surfaces in addition to the offending out-of-scope files, so an implementer reading the error knows what is always allowed.
- [ ] R3. Any change outside both the task's declared surfaces and the maintained allowlist still fails the step by name exactly as today; `implementScopeGuard: "off"` stays the only bypass; `requireDiff` and new-sibling-file admission are unchanged.
- [ ] R4. Unit tests cover: a maintained registry/doc file admitted without being backticked; an arbitrary source file outside the backticks still rejected; a new sibling file beside a declared file still admitted; the message lists admitted surfaces and offending files.
- [ ] R5. The scope-guard paragraph in the task-pipeline / driver reference is updated to state the admission rule (surface-based, not backtick-based for the allowlist).

### Acceptance Criteria

```gherkin
Scenario: AC1 — A maintained registry edit no longer fails the step (req: R1; R2)
  Given an implement stage whose task body does not backtick config/test-lanes.json
  When the implementer registers a new test file in config/test-lanes.json
  Then the scope guard admits the file and the step succeeds
  And the guard message names the admitted maintained surfaces

Scenario: AC2 — Genuine out-of-scope source edits still fail (req: R3)
  Given the same stage
  When the implementer edits a source file outside the task's backticked surfaces and outside the maintained allowlist
  Then the step fails naming that file exactly as before

Scenario: AC3 — Allowlist, rejection and sibling admission are pinned by tests (req: R4; R5)
  Given the scope-guard unit tests in packages/app/tests/workflow/actions/agent-run.test.ts
  When they run against the changed guard
  Then maintained-surface admission, arbitrary-source rejection and sibling-file admission are each asserted
  And the driver reference states the admission rule
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

**Chosen approach.** Compute the admitted scope as `declaredSurfaces(taskBody) ∪ MAINTAINED_SCOPE_ALLOWLIST`, where the allowlist is an exported constant next to the scope computation in `packages/app/src/workflow/actions/agent-run.ts` (~:2848), holding repo-relative path globs/prefixes for maintained surfaces only: `config/test-lanes.json`, `docs/help/**`, `docs/help2/**`, `docs/reports/**` (settle exactly at implementation by grepping which maintained checks/registries a task routinely must touch). Update the failure message at :1969 to append the admitted surface list. Reason: the allowlist is task-independent metadata that maintained checks enforce, so no task author can list it up front; admitting by surface keeps the guard's anti-creep purpose for source changes.

**Rejected alternatives.**
- Require task authors to backtick every registry/doc path in advance: brittle (new test files, new reports), and a decomposition step cannot foresee all generated/registered surfaces; rejected.
- Keep `implementScopeGuard: "off"` for whole batches (2026-12-24 workaround): disables the guard for genuine creep; rejected.
- Allowlist by file extension (`.json`, `.md`): would admit arbitrary out-of-scope edits; rejected.
- Admit based on the task's feature rather than surfaces: the guard is per-task; a feature-level rule is a different contract; rejected.

**Invariants.** Guard reads stay metadata-only; `implementScopeGuard: "off"` remains the bypass; `requireDiffAllowCleanCheck` and the new-sibling-beside-declared-file rule unchanged; no workflow YAML edit and no new run var.

**Targets.**
- `packages/app/src/workflow/actions/agent-run.ts:1969` (message), `:2848` (scope computation and the `declaredSurfaces` helper).
- `packages/app/tests/workflow/actions/agent-run.test.ts` (~:1250-1300 scope-guard cases, plus `outside task 0486's declared surfaces` / `changes confined to the declared surfaces`).
- Driver/reference paragraph documenting the 0487 scope guard (find at implementation; `plugins/sp/skills/sp-spur-dev/references/` or the ADR).

### Plan

- [ ] 1. Read the scope-guard implementation in `packages/app/src/workflow/actions/agent-run.ts` (~:1969, :2848) and its tests (~:1250-1300); confirm how the task body's surfaces are parsed and where maintained surfaces are referenced elsewhere.
- [ ] 2. Add the exported `MAINTAINED_SCOPE_ALLOWLIST` constant and union it into the admitted set; update the failure message to name the admitted surfaces alongside the offending files.
- [ ] 3. Extend `packages/app/tests/workflow/actions/agent-run.test.ts` with the three admission/rejection/sibling cases (AC1-AC3); run the package test file and the affected workflow tests.
- [ ] 4. Update the 0487 scope-guard reference paragraph to document the allowance; run the repo gate once and record the receipt in Testing.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: F53

### History

- 2026-12-25T02:09:35.382Z backlog → todo (system)

