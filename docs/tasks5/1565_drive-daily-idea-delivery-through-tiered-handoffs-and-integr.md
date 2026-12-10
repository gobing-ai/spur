---
schema_version: 1
name: Drive daily idea delivery through tiered handoffs and integrated verification
status: testing
template: standard
created_at: 2026-12-10T19:41:32.794Z
updated_at: "2026-12-10T22:11:29.741Z"

ac_altitude: task-local
ac_numbering: task-local
feature_id: G83
---

## 1565. Drive daily idea delivery through tiered handoffs and integrated verification

### Background

Robin currently supervises planning, implementation, verification and landing across different coding agents. Preserve the benefits of a capable planning session and a cheaper writer while removing repeated handoffs.

### Requirements

- [ ] R1. Plan every in-scope feature, freeze task membership and refine missing readiness evidence before dispatch.
- [ ] R2. Make --skip-run stop at planning and dev-wrap --worktree <path> recover only a retained tree with verified provenance.
- [ ] R3. Resolve configurable executors by tier, render the receiving host command correctly and document explicit, natural-language and shell invocation.
- [ ] R4. Reuse the project server GTD strategy for authorized ready work when eligible. Respect dependencies, ownership, tier and lane constraints, and reconcile accepted work before fallback.
- [ ] R5. Require integrated task and feature evidence, independent verification and a passing project gate before marking delivery complete.
- [ ] R6. Install the revised plugin through Superskill globally for Claude Code, Codex, pi and omp and check the installed artifacts.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Multi-feature scope is frozen (req: R1)
Given an idea with filed follow-ups, when preparation completes, then every in-scope task has readiness evidence and unrelated tasks are excluded.
Scenario: AC2 — Consistent flags (req: R2)
Given a planning-only request or retained tree, when the respective flag is used, then planning stops before dispatch or landing checks the named tree.
Scenario: AC3 — Receiver-specific invocation (req: R3)
Given different producer and receiver hosts, when a stage dispatches, then its executor tier and command syntax match the receiver.
Scenario: AC4 — One implementation owner (req: R4)
Given an eligible GTD fleet, when scoped tasks are enrolled, then no direct writer duplicates them and an unknown receipt pauses recovery.
Scenario: AC5 — Shippability requires evidence (req: R5)
Given a landed implementation, when verification or the integrated gate fails, then delivery remains incomplete until repairs pass.
Scenario: AC6 — Global adapters reflect the source (req: R6)
Given the local plugin source, when installed globally, then the installed command content exposes both new flags.
```

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Use the existing idea controller, ready refinement, task pipeline, worktree landing and verification commands. Planning may run on a user-selected capable executor. Pin implementation to a standard executor and return verification to the chosen capable session. Keep manual engine handoff until the frozen scope is ready. Select exactly one implementation owner: direct executor dispatch or an enabled, tier-compatible project GTD consumer. Use the existing task authorization tag, dependency checks, fenced dispatch and trace evidence. Expose fleet holds and require reconciliation on ambiguous acceptance. Status alone never grants ownership. Existing testing tasks require verification, and verifying features require feature evidence. Project-wide enrollment and a persistent feature-verification controller would be additional lifecycle behavior.

### Plan

1. Reconcile the two command flags and their owner docs.
2. Inspect GTD admission and project server ownership, then compose eligible handoff with the existing direct fallback.
3. Document the supported triggers and limits on feature-level progression.
4. Validate the command catalog, fleet and handoff contracts. Install and inspect global adapters. Keep live fleet execution evidence distinct from installation evidence.

### Solution

Renamed the planning-only and retained-worktree flags to --skip-run and --worktree <path>. Updated command descriptions, glossary and planning design. Daily delivery now selects a single writer path after readiness: project GTD for an enabled, online, standard-tier-compatible fleet with isolated lanes, direct executor dispatch otherwise. The server already implements keyed scheduling, lane integration and guarded final-feature completion. Installed four global host adapters through Superskill.

### Testing

230 plugin role, flag and structure checks passed; 63 command contract checks passed. 72 fleet/handoff tests passed, including the production-composition test with real Git landing, project gate and receipt-backed feature sync. A separate temporary repository demonstrated CLI tag enrollment remains invisible on base until fast-forward (enrollment commit 064da862). Superskill installed the four requested global targets. Live model-driven delivery remains unverified.

### Review

The project currently disables its GTD fleet. Production-composition checks exercise the scheduler and landing against an isolated Git repository; they do not establish live provider availability. An ambiguous tagged task stays with its original owner. Unattended polling of unrelated tasks and features is outside the frozen scope.

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History

- 2026-12-10T22:11:09.793Z backlog → todo (system)
- 2026-12-10T22:11:11.070Z todo → wip (system)
- 2026-12-10T22:11:12.824Z wip → testing (system)

