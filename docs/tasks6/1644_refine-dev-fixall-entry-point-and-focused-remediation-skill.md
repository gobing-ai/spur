---
schema_version: 1
name: Refine dev-fixall entry point and focused remediation skill
status: todo
template: feature-impl
created_at: 2026-12-20T18:16:00.226Z
updated_at: "2026-12-20T19:11:56.649Z"
feature_id: D68
priority: P2
tags:
  - workflow
  - fixall
estimate_hours: 4

dependencies: ["1643"]
---

## 1644. Refine dev-fixall entry point and focused remediation skill

### Background

Feature D68 R2/R4; depends on 1643 and transitive D67. Current public wrapper plugins/sp/commands/dev-fixall.md:15-35 has no --agent/--auto flag; parent task-pipeline.yaml:598-656 passes command, log and findings, including empty anchors and non-PASS review appended to green log. Existing callers daily-delivery.md:82, gtd-sweep.md:130, next-router/references/routing-table.md:118, dev-fixgha.md:68, verify-remediation.md:34.

**Refine corrections (2026-12-20)**
- Preserve actual flag vocabulary and inline default; do not add executor flags by assumption.
- --gate-log only leaf; --findings alone standalone; missing log blocks, empty anchors and review-lane appended log are valid.
- Freeze focused skill role, input/output and caller parity, independent final gate; R2 feature AC belongs here.

### Requirements

- [ ] R1. Route standalone dev-fixall through 1643 graph, preserve positional validation command, --max-retry, --scope, --gate-log and --findings, existing host default and caller/report behavior. No new public flags/verbs or silent subprocess fallback.
- [ ] R2. Gate-log leaf reads anchors/log first, handles empty anchors/green review-lane log, performs scoped targeted fixes/checks and returns evidence to parent without standalone workflow/full suite. Findings-only seeds standalone with final gate. Respect parent stop and mutation policy.
- [ ] R3. Author focused semantic repair skill and concise command/reference contracts, exact evidence/inputs, root cause, scope-safe formatting, test-first, coverage/rule failure, retry and truthful residual; no weakening or duplicate orchestration. Prove actual command/adapter/caller compatibility.

### Acceptance Criteria

- [ ] AC1 — Pipeline remediation delegates targeted fixes without a duplicate full gate (req: R2)
- [ ] AC2 — Fixall command and focused repair skill retain flexible behavior (req: R1, R2, R3)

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

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: D68

### History
