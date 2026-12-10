---
schema_version: 1
name: Drive daily idea delivery through tiered handoffs and integrated verification
status: done
template: standard
created_at: 2026-12-10T19:41:32.794Z
updated_at: "2026-12-10T23:22:53.243Z"

ac_altitude: task-local
ac_numbering: task-local
feature_id: G83
done_forced: "false"
done_reason: unforced close
---

## 1565. Drive daily idea delivery through tiered handoffs and integrated verification

### Background

Robin currently supervises planning, implementation, verification and landing across different coding agents. Preserve the benefits of a capable planning session and a cheaper writer while removing repeated handoffs.

### Requirements

- [x] R1. Plan every in-scope feature, freeze task membership and refine missing readiness evidence before dispatch.
- [x] R2. Make --skip-run stop at planning and dev-wrap --worktree <path> recover only a retained tree with verified provenance.
- [x] R3. Resolve configurable executors by tier, render the receiving host command correctly and document explicit, natural-language and shell invocation.
- [x] R4. Reuse the project server GTD strategy for authorized ready work when eligible. Respect dependencies, ownership, tier and lane constraints, and reconcile accepted work before fallback.
- [x] R5. Require integrated task and feature evidence, independent verification and a passing project gate before marking delivery complete.
- [x] R6. Install the revised plugin through Superskill globally for Claude Code, Codex, pi and omp and check the installed artifacts.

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

Enabled the project GTD fleet with one isolated writer and role-based executor resolution. The original coder pin was disabled. A live standard-tier request found the first eligible provider out of credits, so this project excludes that profile and the served coder now resolves to the next working standard executor. The outbound cross-project peer remains disabled for local delivery. The previous closeout stopped at testing after a repository gate and skipped verdict generation and recording. The delivery controller now requires per-task record and guarded done readback. The portable activation procedure is in docs/design/fleet-config-declaration.md.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | Real idea follow-up ledger positive and missing-row rejection passed (apps/cli/tests/workflow/idea-followup-ledger-e2e.heavy.test.ts:196). In a separate host preparation run, two frozen tasks across A and B passed strict readiness after refinement with recorded digests, and the unrelated C task stayed byte-identical (.spur/run/1565-multifeature-proof.json). |
| R2 | MET | Live pi executor refused the missing retained worktree during --dry-run with base HEAD unchanged (.spur/run/1565-provider-probe-2.json). Manual handoff dispatched zero tasks in packages/app/tests/workflow/actions/handoff-dispatch.test.ts. |
| R3 | MET | Capable-tier workflow 3412e21d-133e-46c6-9032-506f2622275e read back both frozen IDs and the exclusion. The standard-tier pi receiver executed the translated dev-wrap command (.spur/run/1565-provider-probe-2.json). Source and installed command expose explicit and natural-language invocation (plugins/sp/commands/dev-idea.md). |
| R4 | MET | Managed dispatch, in-flight suppression, keyed receipts and partial acceptance passed in packages/app/tests/services/strategy-runtime.test.ts and packages/app/tests/workflow/actions/handoff-dispatch.test.ts. Project server reports bound-online with a single writer lane. |
| R5 | MET | Failing integration gate retained the worktree and left the base unchanged in packages/app/tests/services/fleet-integration-queue.test.ts:172. Final bun run gate exited 0 with certified coverage and passing post-check rules (/tmp/1565-verified-gate.log). |
| R6 | MET | Superskill installed four global targets. Readback verified both flags and the new record requirement on Claude and omp native plugins plus the Codex/pi shared skill directory (plugins/sp/commands/dev-idea.md and plugins/sp/commands/dev-wrap.md). |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| Scenario: AC1 — Multi-feature scope is frozen (req: R1) | MET | test | Real idea follow-up ledger positive and missing-row rejection passed (apps/cli/tests/workflow/idea-followup-ledger-e2e.heavy.test.ts:196). In a separate host preparation run, two frozen tasks across A and B passed strict readiness after refinement with recorded digests, and the unrelated C task stayed byte-identical (.spur/run/1565-multifeature-proof.json). |
| Scenario: AC2 — Consistent flags (req: R2) | MET | command | Live pi executor refused the missing retained worktree during --dry-run with base HEAD unchanged (.spur/run/1565-provider-probe-2.json). Manual handoff dispatched zero tasks in packages/app/tests/workflow/actions/handoff-dispatch.test.ts. |
| Scenario: AC3 — Receiver-specific invocation (req: R3) | MET | command | Capable-tier workflow 3412e21d-133e-46c6-9032-506f2622275e read back both frozen IDs and the exclusion. The standard-tier pi receiver executed the translated dev-wrap command (.spur/run/1565-provider-probe-2.json). Source and installed command expose explicit and natural-language invocation (plugins/sp/commands/dev-idea.md). |
| Scenario: AC4 — One implementation owner (req: R4) | MET | test | Managed dispatch, in-flight suppression, keyed receipts and partial acceptance passed in packages/app/tests/services/strategy-runtime.test.ts and packages/app/tests/workflow/actions/handoff-dispatch.test.ts. Project server reports bound-online with a single writer lane. |
| Scenario: AC5 — Shippability requires evidence (req: R5) | MET | test | Failing integration gate retained the worktree and left the base unchanged in packages/app/tests/services/fleet-integration-queue.test.ts:172. Final bun run gate exited 0 with certified coverage and passing post-check rules (/tmp/1565-verified-gate.log). |
| Scenario: AC6 — Global adapters reflect the source (req: R6) | MET | command | Superskill installed four global targets. Readback verified both flags and the new record requirement on Claude and omp native plugins plus the Codex/pi shared skill directory (plugins/sp/commands/dev-idea.md and plugins/sp/commands/dev-wrap.md). |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

The project currently disables its GTD fleet. Production-composition checks exercise the scheduler and landing against an isolated Git repository; they do not establish live provider availability. An ambiguous tagged task stays with its original owner. Unattended polling of unrelated tasks and features is outside the frozen scope.

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History

- 2026-12-10T22:11:09.793Z backlog → todo (system)
- 2026-12-10T22:11:11.070Z todo → wip (system)
- 2026-12-10T22:11:12.824Z wip → testing (system)
- 2026-12-10T23:22:52.749Z testing → done (system)

