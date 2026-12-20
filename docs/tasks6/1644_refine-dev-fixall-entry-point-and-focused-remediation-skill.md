---
schema_version: 1
name: Refine dev-fixall entry point and focused remediation skill
status: done
template: feature-impl
created_at: 2026-12-20T18:16:00.226Z
updated_at: "2026-12-20T21:50:52.483Z"
feature_id: D68
priority: P2
tags:
  - workflow
  - fixall
estimate_hours: 4

dependencies: ["1643"]
done_forced: "false"
done_reason: unforced close
---

## 1644. Refine dev-fixall entry point and focused remediation skill

### Background

Feature D68 R2/R4; depends on 1643 and transitive D67. Current public wrapper plugins/sp/commands/dev-fixall.md:15-35 has no --agent/--auto flag; parent task-pipeline.yaml:598-656 passes command, log and findings, including empty anchors and non-PASS review appended to green log. Existing callers daily-delivery.md:82, gtd-sweep.md:130, next-router/references/routing-table.md:118, dev-fixgha.md:68, verify-remediation.md:34.

**Refine corrections (2026-12-20)**
- Preserve actual flag vocabulary and inline default; do not add executor flags by assumption.
- --gate-log only leaf; --findings alone standalone; missing log blocks, empty anchors and review-lane appended log are valid.
- Freeze focused skill role, input/output and caller parity, independent final gate; R2 feature AC belongs here.

### Requirements

- [x] R1. Route standalone dev-fixall through 1643 graph, preserve positional validation command, --max-retry, --scope, --gate-log and --findings, existing host default and caller/report behavior. No new public flags/verbs or silent subprocess fallback.
- [x] R2. Gate-log leaf reads anchors/log first, handles empty anchors/green review-lane log, performs scoped targeted fixes/checks and returns evidence to parent without standalone workflow/full suite. Findings-only seeds standalone with final gate. Respect parent stop and mutation policy.
- [x] R3. Author focused semantic repair skill and concise command/reference contracts, exact evidence/inputs, root cause, scope-safe formatting, test-first, coverage/rule failure, retry and truthful residual; no weakening or duplicate orchestration. Prove actual command/adapter/caller compatibility.

### Acceptance Criteria

- [x] AC1 — Pipeline remediation delegates targeted fixes without a duplicate full gate (req: R2)
- [x] AC2 — Fixall command and focused repair skill retain flexible behavior (req: R1, R2, R3)

Verification: actual source/installed adapter parity and gate counts, parent gate-log/empty anchor/review lane, findings-only confirmation and packaging.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:11:56.648Z

- New executor flags? No, preserve existing command and parent executor.
- Final gate owner? Standalone graph or existing parent, never focused repair skill.

### Design

- Targets plugins/sp/commands/dev-fixall.md and dev-operations.md §10, new focused plugins/sp/skills/quality-gate-remediation/SKILL.md (coder), cross-cutting/flag glossary only affected facts. Use existing host run/continue from dev-idea/dev-run; current parent invokes leaf under its configured executor. No new --agent/--auto flags. Validate exact trusted command and scope/args; no commit/push.
- Leaf inputs supplied log/findings, scope, trusted command, remaining budget and parent policy; output attempt-scoped changed paths, actual targeted commands/exits, unresolved findings and blocker. Inspect complete log, coverage and rule failures when no anchors; apply existing targeted test-first and scope-safe formatter, parity sweep. Missing log blocks. Never claim final PASS from model, parent decides recheck. Standalone graph invokes focused work item; no recursive command/workflow. Findings-only seeds initial diagnosis, final authoritative gate still required.
- Preserve pure-slash parent task-pipeline input and real landed D67 call sites; daily-delivery/GTD/router/dev-fixgha/gitmsg remain compatible. No --next router re-entry. Scope guard and task mutationPolicy preserved. Use current least-privilege tool metadata and CLI dependency, temporary superskill Codex adapter only.
- Tests scripts/commands/{command-contract,executor-selection-contract}.test.ts, plugins/sp/tests/{skill-structure,command-flag-parity,bootstrap-budget}.test.ts, packages/app/tests/workflow/task-pipeline-proof-chain.test.ts, actual source/temporary adapter fixtures incl custom quoted command, scope, findings-only, gate-log +/- anchors, missing log, green review lane, healthy zero repair and zero leaf full gate. Bundle/plugin smoke. Handoff actual adapter and parity artifacts to 1645.

### Plan

1. Consume 1643 graph and current parent/D67/caller evidence; freeze compatibility fixtures (R1/R2).
2. Route standalone and leaf, author focused semantic skill and exact proof contract (R1/R2/R3).
3. Reconcile command/reference and caller guard tests, no recursive dispatch (R2/R3).
4. Execute source and temporary installed adapter matrix, bundle/plugin validation and publish proof (R3).

### Solution

**Intent (1563):** goal — route standalone `dev-fixall` through the D68 `fixall-pipeline` graph and author the focused semantic remediation skill, keeping the five-flag surface and parent repair-only leaf intact. non-goals — no new public flags/verbs, no executor selector, no engine change, no recursive workflow, no release/global install. **AC1** (req: R2), **AC2** (req: R1, R2, R3).

**Change map**

| File | Change |
| --- | --- |
| `plugins/sp/skills/quality-gate-remediation/SKILL.md:1` | New focused coder skill: input contract (complete log path, findings/anchors, trusted command, scope, remaining budget, initial seed), output contract (`changedPaths`, `probes`, `residuals`, `blocker`; `repair.json`), 8-step procedure (log-first diagnosis, root cause, targeted-test-first probes, scope-safe formatter, coverage-only red, rule failures, preserve unrelated edits, bounded progress + truthful residuals), boundaries (no full gate, no recursive command/workflow, no side effects outside the repair, no weakening), red flags. |
| `plugins/sp/commands/dev-fixall.md:1` | Thin workflow-owned entry: preserved five-flag argument-hint (no `--agent`/`--auto`/`--next`); repair-only leaf (`--gate-log` present: missing/unreadable log blocks, empty anchors and green review-lane log valid, scoped fixes + targeted checks only, no standalone workflow/full gate, evidence returned to parent); standalone (`--gate-log` absent: `spur workflow run fixall-pipeline.yaml` with `"executor":"host"` → `repair` work item through the focused skill → `spur workflow continue`), flag→var map (`validationCommand`, `maxRetry`, `scope`, `initialFindings`), `--findings`-only retains the final gate, healthy input one gate/zero repair dispatch, report artifact paths. |
| `plugins/sp/skills/spur-dev/references/dev-operations.md:741` | §10 fixall rewritten to the workflow-owned contract (purpose, inputs, backing, repair-only leaf vs standalone behaviour, invariants) — replaces the legacy prose 7-phase/retry-loop instructions. |
| `plugins/sp/README.md:366` | Skill index row for `quality-gate-remediation` (plugin README index invariant). |
| `docs/design/workflow-owned-fixall.md:104` | §7 notes the delivered focused skill path/contract. |
| `scripts/commands/command-contract.test.ts:1279` | D68 1644 contract fixtures: unchanged flag surface, custom quoted command var map, scope default/escape rejection, findings-only standalone + final gate, gate-log ± anchors repair-only leaf, missing/unreadable log blocks, green review-lane appended evidence valid, healthy one gate/zero repair, focused-skill distinct contract + no full gate/recursion. |
| `plugins/sp/tests/skill-structure.test.ts:2770` | Structural/contract assertions for the new skill (name/frontmatter/coder role, mandatory contract terms, never-the-gate/no-weakening boundaries). |
| `plugins/sp/tests/command-flag-parity.test.ts:600` | Pins dev-fixall's five-flag hint and absence of `--agent`/`--auto`/`--next`. |
| `packages/app/tests/workflow/task-pipeline-proof-chain.test.ts:1100` | Parent `remediate` keeps the pure-slash fixall leaf (`--gate-log` + `--findings`, never the graph); fixall-pipeline `repair` state carries one shell counter + one coder `agent.run` only (no `/sp:dev-fixall`, `dev-run`, `fixall-pipeline`, `task-pipeline`, no self-exec gate); only `gate`/`recheck` run the trusted seam. |

**Verification run this pass**

- `bun run validate-commands` → 40 commands pass all 5 thin-wrapper gates.
- `bun run plugin-smoke` → `plugin-install-smoke PASS`.
- `cd scripts/commands && bun test command-contract.test.ts executor-selection-contract.test.ts` → 72 + 79 pass, 0 fail.
- `cd plugins/sp && bun test tests/skill-structure.test.ts tests/command-flag-parity.test.ts tests/bootstrap-budget.test.ts` → 220 pass, 0 fail.
- `cd packages/app && bun test tests/workflow/task-pipeline-proof-chain.test.ts --test-name-pattern "D68 1644"` → 3 pass.
- `bun run --filter @gobing-ai/spur build:bundle` → exit 0.
- Temporary Codex adapter (temp HOME + `--no-global`, then removed): `superskill install sp --marketplace … --targets codex --no-global` generated `sp-quality-gate-remediation` skill and `sp-dev-fixall` command (always-on 20491/20500).
- No full gate run inside implement (R4, task 0483); the pipeline `gate` state owns the deciding run.

**Gate-lane remediation (this run):** `dev-operations.md:744` §10 Inputs aligned to the command-table default tokens (`default: project gate` / `3` / `entire working tree` / `none`) and the banned `config/` path prefix removed (`fixall-pipeline.yaml`); `dev-fixall.md:20` validation-command default cell simplified to `project gate`; `quality-gate-fixall-fixtures.json:111,188` F08/F15 quote anchors updated to the new §10 text; `command-contract.test.ts` expectations aligned; `build:bundle` refreshed `apps/cli/plugins/sp`. Re-checks: 128 + 6 + 223 tests pass, `rule run --preset recommended-pre-check` 49/49.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | plugins/sp/commands/dev-fixall.md:1 |
| R2 | MET | plugins/sp/commands/dev-fixall.md:34, plugins/sp/skills/spur-dev/references/dev-operations.md:741 |
| R3 | MET | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/command-flag-parity.test.ts tests/skill-structure.test.ts (PASS), cd scripts && bun test --timeout 20000 --coverage --coverage-reporter=text commands/flag-contract-parity.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/quality-gate-fixall-baseline.test.ts tests/services/standalone-gate.test.ts tests/workflow/actions/standalone-gate.test.ts tests/workflow/builtins.test.ts tests/workflow/fixall-pipeline.test.ts tests/workflow/replay-matrix.test.ts tests/workflow/task-pipeline-proof-chain.test.ts (PASS) |
| AC2 | MET | command | cd scripts && bun test --timeout 20000 --coverage --coverage-reporter=text commands/flag-contract-parity.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| ID | Severity | Finding | Disposition |
|----|----------|---------|-------------|
| P1 | — | None | — |
| P2 | — | None | — |
| P3 | — | None | — |
| P4 | Advisory | The live repair work item in `config/workflows/fixall-pipeline.yaml` still carries a non-slash prompt string (composition warn) naming the skill path; 1645 measures the candidate and may tighten it. | Accepted; skill path and contract are pinned in `quality-gate-remediation/SKILL.md`. |

Verdict: PASS (R1 MET, R2 MET, R3 MET, AC1 MET, AC2 MET). Evidence: `scripts/commands/command-contract.test.ts:1282` (72 pass), `plugins/sp/tests/skill-structure.test.ts:2767`, `packages/app/tests/workflow/task-pipeline-proof-chain.test.ts:1101`.

### References

- Feature: D68

### History

- 2026-12-20T21:47:25.708Z todo → wip (system)
- 2026-12-20T21:50:50.695Z wip → testing (system)
- 2026-12-20T21:50:52.476Z testing → done (system)

