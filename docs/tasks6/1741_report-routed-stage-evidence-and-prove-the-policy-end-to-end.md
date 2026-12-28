---
schema_version: 1
name: Report routed stage evidence and prove the policy end to end
status: todo
template: feature-impl
created_at: 2026-12-28T22:04:20.162Z
updated_at: "2026-12-28T22:26:32.689Z"
feature_id: B22
priority: P2
tags:
  - routing
  - evidence
  - e2e
estimate_hours: 7

dependencies: ["1737", "1738", "1739", "1740"]
---

## 1741. Report routed stage evidence and prove the policy end to end

### Background

Without per-stage evidence the policy cannot be judged. This also runs the integrated acceptance proof for the whole feature, after every behaviour has landed.

Implements:
- R19 — each stage reports model, tokens and repairs

Feature contract: docs/design/stage-model-routing.md (section numbers below refer to it).

Rubric: E7 D1 L3 C1 R1 = 13; separate because it proves the combined behaviour.

**Refine corrections (2026-12-28)**

- The trace already distinguishes absent telemetry (trace.ts:425). The original CLI sketch omitted required run variables and did not cover every B22 scenario through R19. Specify isolated inputs and a scenario matrix.

### Requirements

- [ ] R1. Record the routed stage, floor, tier used, model, vendor, account and reason for each `agent.run`, and show them in `spur workflow trace --json`.
- [ ] R2. Show token usage from the existing run-to-session mapping, or an explicit `unmeasured` mark when no session matches; never show zero for unknown.
- [ ] R3. Show the task's repair count and list the batch's climbs from the recorded events.
- [ ] R4. Prove the policy end to end through the real CLI entry with stub agents, and leave a repeatable evidence file.

### Acceptance Criteria

- [ ] AC1 — each stage reports model, tokens and repairs (req: R1; R2; R3)

Proof command: `(cd apps/cli && bun test tests/commands/workflow/stage-routing.heavy.test.ts)`. A failed case is a defect in the owning task, not a reason to relax the case.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Approach (section 3.7): add routing fields to the existing action trace; reuse its token cost join.

Integrated acceptance proof (R1-R19): `apps/cli/tests/commands/workflow/stage-routing.heavy.test.ts` runs `bun apps/cli/src/index.ts workflow run task-pipeline.yaml` in a temporary project with its own HOME, config and database, and stub `claude`, `codex` and `pi` binaries on PATH.

Cases: no policy; simple, normal and complex; P1 approval pause; second repair climbs; same CLI on another account; one account through two CLIs; P1 climb; P2 near and unknown reset; cap used; other-vendor verification.

Evidence: `.spur/run/b22-routing-proof.json`, with executor, tier and reason per stage.

Rejected: a new reporting command, because trace already owns run evidence.

Invariants: no real provider is called; operator config and database are never read or written. UI: none, so no browser proof applies.

Recheck 1737 approvals, 1738 actual vendors, 1739 lane counts and 1740 durable batch events. Extend WorkflowAppService.trace and CLI JSON additively with routeStage, floor, tierUsed, model, vendor, account, reason and usageStatus per routed attempt. Preserve measured zero and distinguish missing telemetry. Count repairs once per lane increment, join climbs by batchId and retain legacy trace readability. Use the absolute source entry and workflow paths, isolated git fixture, string --vars including wbs, agent and implementAgent set to auto for both selectors, isolated config, DB and stub-only provider resolution. Collect trace JSON and stub invocations keyed by scenario and run. Write the sanitized matrix to the source checkout’s .spur/run/b22-routing-proof.json before fixture cleanup for 1742.

### Plan

1. Map B22 R1–R19 to explicit assertions, adding layered config, rejection, availability round trip, both design scopes, stale approval, complexity override, independent reviewer, quota floor and missing versus zero usage. Check legacy JSON in apps/cli/tests/commands/workflow/trace.test.ts and run the heavy proof twice from clean fixtures.
2. Write the end-to-end cases against the landed behaviour.
3. Add routing fields, the unmeasured mark and the repair count to trace.
4. Run the proof and save the decision matrix.
5. Update the satellite status from proposed to implemented where proven.
6. Run `bun run test:heavy`, then `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: B22

### History
