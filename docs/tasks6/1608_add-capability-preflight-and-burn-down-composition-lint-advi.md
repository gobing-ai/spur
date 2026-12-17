---
schema_version: 1
name: Add capability preflight and burn down composition-lint advisories across shipped workflows
status: todo
template: feature-impl
created_at: 2026-12-17T23:12:27.674Z
updated_at: "2026-12-17T23:12:27.855Z"
feature_id: D96
priority: P2
tags:
  - workflows
  - hygiene
estimate_hours: 4

---

## 1608. Add capability preflight and burn down composition-lint advisories across shipped workflows

### Background

Only task-pipeline.yaml currently declares `requiresCapabilities`, leaving tree-mutating agent.run steps in idea-pipeline.yaml, wrapup-pipeline.yaml, and measured-improvement.yaml unguarded by capability-preflight.ts. Additionally, collectCompositionAdvisory reports 46 warning-level ADR-115 findings (shell-lines, agent-run-chars, guard-lines) across shipped workflows, and feature-lifecycle.yaml/wrapup-pipeline.yaml/idea-pipeline.yaml still use unbounded shell steps where command.gate or run.artifact apply.

### Requirements

- [ ] R1. Add `requiresCapabilities` to all tree-mutating `agent.run` steps across `idea-pipeline.yaml`, `wrapup-pipeline.yaml`, and `measured-improvement.yaml`.
- [ ] R2. Convert deterministic CLI hops (`feature-lifecycle.yaml:51-53` `feature check --verify`, `wrapup-pipeline.yaml` `doc-tripwire`/`metrics-record`, `idea-pipeline.yaml` `feature update`/`task batch-create`) to `command.gate`, and adopt `run.artifact` for learnings/verdict outputs.
- [ ] R3. Reduce `collectCompositionAdvisory` warnings across `config/workflows/` from 46 to 0 (splitting/tightening oversized `shell-lines`, `agent-run-chars`, and `guard-lines`) and rebuild `apps/cli/config/`.

### Acceptance Criteria

- [ ] AC1 — Tree-mutating workflow stages declare capability preflight and burn down composition advisories (req: R1, R2, R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

- **Approach:** Consolidate multi-line shell glue into single bounded CLI calls or typed actions (`command.gate`, `file.exists`, `run.artifact`) and trim verbose non-slash `agent.run` prompts under the 500-char ADR-115 threshold.
- **Verification:** `composition-advisory.test.ts`, `composition-lint.test.ts`, `composition-baseline.test.ts`, and `spur workflow validate` across all shipped YAMLs.

### Plan

- [ ] Audit the 46 `collectCompositionAdvisory` warnings per workflow file.
- [ ] Add `requiresCapabilities`, `command.gate`, and `run.artifact` across `idea-pipeline`, `wrapup-pipeline`, `measured-improvement`, `feature-lifecycle`, and `task-pipeline`.
- [ ] Tighten oversized shell blocks, guards, and prompts until `collectCompositionAdvisory` returns 0 warnings.
- [ ] Rebuild `apps/cli/config/` and run all workflow lint/parity tests.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
