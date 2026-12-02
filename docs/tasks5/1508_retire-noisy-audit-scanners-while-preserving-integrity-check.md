---
schema_version: 1
name: Retire noisy audit scanners while preserving integrity checks
status: done
template: feature-impl
created_at: 2026-12-02T03:46:56.227Z
updated_at: "2026-12-02T04:56:50.674Z"
feature_id: H11

ac_altitude: task-local
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
---

## 1508. Retire noisy audit scanners while preserving integrity checks

### Background

Captured from the creation title: "Retire noisy audit scanners while preserving integrity checks".

### Requirements

- [x] R1. Replace the broad surface inventory with focused MCP CLI-map and feature-update operand contract tests, then remove its scanner, route and obsolete parser tests.
- [x] R2. Retire checkbox/order/scope-label presentation diagnostics; narrow heading, historical ownership/section and cancelled/group traceability checks while preserving parse, reference, readiness and completion integrity.
- [x] R3. Synchronize owning contracts and verify the unsuppressed corpus audit, affected consumers and task pipeline without rewriting historical corpus records.

### Acceptance Criteria

```gherkin
Scenario: AC1 — focused parity replaces the broad inventory (req: R1)
  Given explicit MCP CLI mappings and feature update recipes
  When focused parity tests inspect live CLI contracts
  Then current recipes pass and known invalid commands, flags, positional forms and metadata section operands fail
  And the broad scanner and its dispatcher route no longer exist

Scenario: AC2 — historical presentation stops generating repair obligations (req: R2)
  Given terminal history, alternate section ordering, readable requirement items and nested evidence headings
  When the owning task and feature checks run
  Then presentation alone does not create a repair finding
  And live ownership, parser visibility, broken declared references and required completion evidence remain enforced
  And cancelled or group features do not demand leaf implementation tasks

Scenario: AC3 — retirement is verified without historical rewrites (req: R3)
  Given unchanged historical task and feature bodies
  When affected checks and the unsuppressed corpus audit run
  Then results and surviving advisories are recorded with repeatable commands
  And owning contracts describe the reduced checks without a suppression baseline
```

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-02T03:47:21.000Z

Robin approved the retirement-first assessment and cleanup on 2026-12-01. Keep essential integrity checks and useful contract coverage; retire redundant probes and presentation-only obligations. Existing historical findings are not permission to rewrite historical evidence or guess feature ownership. No paid latency experiment or external agent execution is needed.

### Design

Use existing parity tests and shared help captures; remove the generic surface crawler after preserving its useful explicit-map and metadata-operand checks. No new framework, dependency, cache or scanner. Keep hidden plumbing support in the existing helper.

At the owning planning checks, remove presentation-only diagnostics for section order, requirement checkboxes and lexical scope labels. Preserve normalization and explicit structural repair. Keep required section/parse checks, authored section vocabulary, declared reference resolution, live ownership and completion guards. Only diagnose wrong-level canonical headings when the required section is absent; suppress no real parse failure. Terminal history does not acquire new feature assignments or cosmetic section obligations. Cancelled/deprecated/group features are not leaf implementation obligations. Classify BDD warnings and cancellation explanation before changing either policy.

Scope: `scripts/commands/surface-drift-inventory.ts`, its test and `scripts/spur-dev.ts`; `plugins/sp/tests/cli-surface-parity.test.ts`; `packages/app/src/services/{planning-check-base,structural-repair,task-check,feature-check,task-update-ops,finding-codes}.ts` and their existing tests; affected CLI check/write tests; owning `docs/design/` satellites and `plugins/sp/README.md`. Historical task/feature bodies remain unchanged except this task's harness-owned evidence. Tests are authored before production changes. Mutation policy: scoped source/docs; no workflows or environment files.

The scope also includes `plugins/sp/tests/helpers/cli-surface.ts` (retain raw help from the existing batch capture), `plugins/sp/skills/spur-cli/references/mcp-tools.md` (a confirmed stale decision parameter recipe), `packages/domain/src/bdd/validate.ts` and `packages/domain/tests/bdd/validate.test.ts` (retire only the multi-action scenario splitting hint; retain syntax diagnostics), `repo-wide-tests/a94-shipped-surface.test.ts` and the active ownership inventory `docs/reports/A94-script-ownership.json` (remove deleted scanner entries; preserve the frozen A93 report).

Budget: one implementation pass, focused tests while iterating, one explicit unsuppressed corpus audit after checker-policy edits, pipeline-owned quality gate and review. Persist evidence under `.spur/run/1508-*`; keep the isolated worktree if integration would overwrite concurrent edits. No live external agents.

### Plan

- [x] Preserve focused contract coverage and prove known bad recipes are rejected.
- [x] Add failure cases for advisory retirement and surviving integrity guards.
- [x] Remove obsolete scanner and update owning checks and documents.
- [x] Run focused tests, corpus audit, pipeline gate and review.

### Solution

| File | Change and reason |
| --- | --- |
| `plugins/sp/tests/cli-surface-parity.test.ts:53` and `plugins/sp/tests/helpers/cli-surface.ts:45` | Preserve explicit MCP recipe paths, flags and positional forms plus wayfinder metadata/section operands using the existing batch capture; known bad recipes are rejected. |
| `scripts/spur-dev.ts:64` | Delete the broad surface scanner and its parser tests (2,303 lines); remove the dispatcher registration without adding a replacement command. |
| `packages/app/src/services/structural-repair.ts:134` and `packages/app/src/services/planning-check-base.ts:287` | Retire order/checkbox audits, diagnose only hidden required headings, and stop cosmetic section demands on terminal history. Normalization and explicit repairs remain intact. |
| `packages/app/src/services/task-check.ts:420` and `packages/app/src/services/feature-check.ts:707` | Keep live ownership and declared-reference integrity; terminal tasks need no invented feature links, and cancelled/deprecated/group features need no leaf tasks. Remove lexical scope-label checks. |
| `packages/domain/src/bdd/validate.ts:193` | Remove the scenario-splitting preference only; syntax, missing-action and parser diagnostics survive. |
| `plugins/sp/skills/spur-cli/references/mcp-tools.md:62` | Correct another stale recipe detected by the retained coverage: decision parameters use repeatable --param key=value, not --params JSON. |
| `docs/design/essential-workflow-checks.md:77` and `docs/design/plugin-surface-parity.md:36` | Synchronize owning policy and live surface references; remove deleted entries from the active A94 ownership inventory. No historical task/feature body was rewritten. |

Tests were changed before production edits; 14 targeted cases reproduced obsolete findings and the active leaf traceability case prevents blanket retirement. The preserved recipe tests reject the original invalid examples. The unsuppressed corpus audit records 0 errors / 3 warnings in `.spur/run/1508-corpus.json`: blocked experiment 1331, E4 missing Notes, and this task temporarily keeping H11 verifying-incomplete. No baseline or severity suppression was introduced.

Repeatable actual CLI proof: `bun .spur/run/1508-cli-proof.ts`; retained fixture root `.tmp/1508-cli-project`, JSON observations `.spur/run/1508-cli-proof.json`. Focused suites and the pipeline gate/review provide final execution evidence. The source worktree is isolated from unrelated main-tree changes.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `plugins/sp/tests/cli-surface-parity.test.ts:54`: explicit recipes reject bad verbs, flags, positional forms and metadata section operands. Focused parity: 34/0; helper/parity combined: 51/0. Scanner and its parser tests are deleted; dispatcher registration removed; active A94 ownership checks 24/0. |
| R2 | MET | `packages/app/src/services/planning-check-base.ts:290`, `packages/app/src/services/structural-repair.ts:137`, `packages/app/src/services/task-check.ts:417`, `packages/app/src/services/feature-check.ts:707`: presentation retirement is at owning emitters, not result suppression. App suites 387/0; BDD 29/0; CLI check/sections 37/0. Existing normalization, required parsing, live ownership, broken-reference and completion tests pass. |
| R3 | MET | `docs/design/essential-workflow-checks.md:77` and `docs/design/plugin-surface-parity.md:37`: policy and live references synchronized. Unsuppressed corpus audit: 0 errors/3 warnings, no baseline. Actual CLI proof has eight passing cases and retained fixture/JSON. Pipeline incremental gate: lint, 52 rules, all affected typechecks and 435 related tests pass. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `plugins/sp/tests/cli-surface-parity.test.ts:54`; parity 34/0, including eight bad-recipe cases and current MCP/wayfinder mappings. Ownership checks 24/0. Actual dispatcher invocation returns its normal unknown-command failure after removal. |
| AC2 | MET | test | App suites 387/0 and BDD 29/0; actual CLI proof verifies terminal readable history, live ownership warning, broken declared reference failure, required completion section failure, leaf orphan warning, group delegation and retained cancellation Notes diagnostic. |
| AC3 | MET | command | `docs/design/essential-workflow-checks.md:77`; `bun run apps/cli/src/index.ts task check --corpus --json` exits 0 with 0 errors/3 warnings in `.spur/run/1508-corpus.json`. `bun .spur/run/1508-cli-proof.ts` exits 0 and records eight cases in `.spur/run/1508-cli-proof.json`. Historical terminal records were not rewritten; H11/INDEX were refreshed by the task pipeline. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

# Review — task 1508

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| — | — | No open P1–P4 findings. | — |

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | `plugins/sp/tests/cli-surface-parity.test.ts:54`: explicit recipes reject bad verbs, flags, positional forms and metadata section operands. Focused parity: 34/0; helper/parity combined: 51/0. Scanner and its parser tests are deleted; dispatcher registration removed; active A94 ownership checks 24/0. |
| R2 | MET | `packages/app/src/services/planning-check-base.ts:290`, `packages/app/src/services/structural-repair.ts:137`, `packages/app/src/services/task-check.ts:417`, `packages/app/src/services/feature-check.ts:707`: presentation retirement is at owning emitters, not result suppression. App suites 387/0; BDD 29/0; CLI check/sections 37/0. Existing normalization, required parsing, live ownership, broken-reference and completion tests pass. |
| R3 | MET | `docs/design/essential-workflow-checks.md:77` and `docs/design/plugin-surface-parity.md:37`: policy and live references synchronized. Unsuppressed corpus audit: 0 errors/3 warnings, no baseline. Actual CLI proof has eight passing cases and retained fixture/JSON. Pipeline incremental gate: lint, 52 rules, all affected typechecks and 435 related tests pass. |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 | MET | test+command | `plugins/sp/tests/cli-surface-parity.test.ts:54`; parity 34/0, including eight bad-recipe cases and current MCP/wayfinder mappings. Ownership checks 24/0. Actual dispatcher invocation returns its normal unknown-command failure after removal. |
| AC2 | MET | test+command | App suites 387/0 and BDD 29/0; actual CLI proof verifies terminal readable history, live ownership warning, broken declared reference failure, required completion section failure, leaf orphan warning, group delegation and retained cancellation Notes diagnostic. |
| AC3 | MET | command+static-ref | `docs/design/essential-workflow-checks.md:77`; `bun run apps/cli/src/index.ts task check --corpus --json` exits 0 with 0 errors/3 warnings in `.spur/run/1508-corpus.json`. `bun .spur/run/1508-cli-proof.ts` exits 0 and records eight cases in `.spur/run/1508-cli-proof.json`. Historical terminal records were not rewritten; H11/INDEX were refreshed by the task pipeline. |

| Check | Status | Evidence |
| --- | --- | --- |
| design-conformance | pass | Existing owners and capture helper reused; no new crawler, dependency, baseline, schema or public verb. Explicit repairs and normalization survive. Only the BDD splitting preference was deleted; syntax diagnostics and cancellation rationale remain. |
| security | pass | Changes remove read-only heuristics; no authentication, process authorization, secrets, environment or trust-boundary controls changed. |
| correctness | pass | Terminal/live and cancelled/group distinctions have positive/negative tests. The active leaf orphan case caught and prevented an overbroad exemption during implementation. |
| efficiency | pass | Removed 2,303 scanner/parser-test lines and duplicate probes; shared CLI batch capture retained. No persistent cache or new scan pass. |
| architecture | pass | Emission policy stays in owning services; the corpus aggregator remains unsuppressed. Domain BDD retains parsing ownership. Test-only recipe checks share canonical section names. |
| usability | pass | Genuine warnings remain actionable; explicit MCP decision recipe corrected to repeatable --param key=value. |
| quality-gate | pass | Incremental gate passed: lint, 52 pre-rules, six affected workspace typechecks, app 267/0 + domain 29/0 + plugin 139/0 = 435 related tests. Token DEFERRED truthfully reserves full-feature verification. |

Residual limits: full feature-wide/heavy/browser/Cloudflare/build verification was not run. The original run lost its worker and could not rerun-enter implement; it was finalized failed, and this recovery run owns certification. `git diff --check` reports an owner-generated trailing blank line in H11; this is presentation-only and was not hand-edited around the corpus owner. The only pre-existing corpus advisories are blocked experiment 1331 and E4 missing cancellation Notes; the audit's third warning was this in-progress task under H11.

Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-02T03:47:21.370Z backlog → todo (system)
- 2026-12-02T03:57:39.904Z todo → wip (system)
- 2026-12-02T04:56:11.462Z wip → testing (system)
- 2026-12-02T04:56:13.598Z testing → done (system)

