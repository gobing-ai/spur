---
schema_version: 1
name: "Wave 1: Stabilize history-anatomy arithmetic gate, active key reuse, and Phase 1 Option A E2E"
status: todo
template: feature-impl
created_at: 2026-12-18T21:26:03.523Z
updated_at: "2026-12-18T21:26:03.589Z"
feature_id: I628
priority: P1
tags:
  - self-improvement
  - history-anatomy
  - wave-1

---

## 1620. Wave 1: Stabilize history-anatomy arithmetic gate, active key reuse, and Phase 1 Option A E2E

### Background

Phase 0 repaired fleet executor override on host-only workflows, async worker session detachment under bounded process groups, and yesterday's completed 24h daily window; core Wave 1 arithmetic tolerance (1e-4), Positive patterns auditing, inline backticked calc extraction, and active queued findingKey snapshotting are staged in the tree.

This task completes Wave 1 by adding the deterministic section 7 remediation vs. empty anatomy-proposals.json sidecar guard in anatomy-check (preserving 1492 AC5 when no sidecar path is given or all options are SIM-suppressed), syncing docs/design/closed-loop-self-improvement.md, and running a clean end-to-end Phase 1 Option A verification over a completed 24h window.

Covers feature I628 scenarios: R1, R2, R3, R9.

### Requirements

- [ ] R1. Preserve Option A human approval in improvement-review.yaml (executor=host preserved even when agent.fleet.enabled=true; no unattended direct edit or task handoff).
- [ ] R2. Enforce 1e-4 non-integer calc relative tolerance, inline backticked calc extraction, and deterministic arithmetic auditing across both Findings and Positive patterns in checkReportStructure.
- [ ] R3. Snapshot active queued evolution_proposals into .spur/run/<runId>-active-proposals.json for enrich key reuse and add an optional --proposals <path> check to anatomy-check that flags non-empty section 7 remediations paired with an empty [] sidecar (while respecting SIM suppression and 1492 AC5).
- [ ] R4. Verify the Phase 1 Option A daily loop end-to-end on a completed 24h window (date=yesterday inside a bounded process group) producing a published report, populated proposals, and a paused improvement-review receipt.

### Acceptance Criteria

- [ ] AC1 — Improvement review enforces Option A human approval across all waves
- [ ] AC2 — History-anatomy arithmetic gate audits Findings and Positive patterns with 1e-4 tolerance and inline calc extraction
- [ ] AC3 — History-anatomy enrich receives active queued finding keys and flags non-empty remediations paired with an empty sidecar
- [ ] AC4 — Phase 1 Option A daily loop completes end-to-end on a completed 24h window

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- Chosen approach: Keep math verification deterministic in packages/app/src/services/history-anatomy.ts (evaluateCalcAssertion 1e-4 tolerance, extractCalcAssertions for inline backticks, auditArithmetic on Findings + Positive patterns) and add an optional --proposals flag to runCacheCli('check') in packages/app/src/services/history-anatomy-cli.ts wired from config/workflows/history-anatomy.yaml structure-gate.
- Rejected alternatives: Hard-failing report publication when the sidecar file is missing (violates task 1492 AC5 graceful degradation); keeping 1e-9 tolerance in LLM validate (causes repeated 5-minute correct retries on 9th-decimal rounding).
- Invariants: Integers remain exact in calc assertions; missing sidecars still publish reports; Option A executor=host is never overridden by fleetDefaultExecutorVar.
- Key surfaces: packages/app/src/services/history-anatomy.ts, packages/app/src/services/history-anatomy-cli.ts, packages/app/src/services/workflow-run-vars.ts, apps/cli/src/commands/workflow/shared.ts, config/workflows/history-anatomy.yaml, plugins/sp/skills/history-anatomy/references/{report-contract,operations}.md.

### Plan

1. Add failing unit tests in packages/app/tests/services/history-anatomy.test.ts and history-anatomy-cli.test.ts for --proposals section 7 remediation vs. empty sidecar consistency (including SIM-suppressed and omitted-flag cases).
2. Implement optional proposals-sidecar check in checkReportStructure / runCacheCli('check') and wire --proposals in config/workflows/history-anatomy.yaml structure-gate + correct-clean expect list.
3. Run packages/app, apps/cli, and plugins/sp targeted tests, bun run lint, bun run typecheck, spur workflow validate, and rebuild CLI bundle.
4. Run live Phase 1 Option A E2E on a clean tree over date=yesterday inside a bounded process group and verify published report + paused improvement-review receipt.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: I628

### History
