---
schema_version: 1
name: Freeze refactor baseline, lens and preservation contracts
status: todo
template: feature-impl
created_at: 2026-12-20T18:17:08.368Z
updated_at: "2026-12-20T19:21:39.414Z"
feature_id: D97
priority: P2
tags:
  - workflow
  - refactor
estimate_hours: 4

---

## 1650. Freeze refactor baseline, lens and preservation contracts

### Background

Feature D97 R6. Existing command plugins/sp/commands/dev-refactor.md:15-31 and docs/design/dev-refactor-command.md:49-167 define public flags, ordered focus globs, preservation/eligibility and green baseline. code-refactoring SKILL.md:61-145 delegates lens merge, checks and rollback to model. JSON schema references/refactor-finding.schema.json requires ID pattern; documented snippet finding-schema.md:52-78 only checks presence/enums and basic anchor shape. fix-ladder.md:33-46 says reverse only own hunks; it does not prove restored snapshot or recheck. Existing improvement-review exact-edit approval service packages/app/src/services/improvement-review.ts:287,1260-1315 and docs/design/improvement-review.md provide precedent; no multi-file rollback claim. D67 1637 todo, separate worktree active; no D97 wip observed.

**Refine corrections (2026-12-20)**
- Default scope wording differs: command says working tree, original design says recent changes. Freeze observed behavior and specify recent staged/unstaged/untracked changed paths relative HEAD when omitted; empty scope resolve error, no implicit whole repo.
- Schema requires RF ID and file line only, but snippet omits uniqueness, actual existence/line/scope and claims dedupe by span absent from schema; baseline covers malformed and adversarial findings, define canonical anchor identity not invented spans.
- Rollback prose has no restored-state proof; capture real Git staged/unstaged same-file prior edits, consecutive findings and concurrent drift. Existing exact-edit service is single-target precedent; reuse confirmed primitives, no assumption multi-file API.
- Existing workflow eval seeds YAML tasks; pin actual legacy direct invocation separately; do not wait for D67 baseline to land.

### Requirements

- [ ] R1. Freeze current command flag/default scope/focus, ordered glob precedence, fix policies and objective/taste/headless rules, green/red baseline, finding schema/severity/eligibility, artifact shape and actual existing legacy gaps.
- [ ] R2. Pin reproducible isolated real Git fixture cases for report-only, malformed/duplicate/foreign/stale/out-of-scope ID/anchor, symlink scope, trusted check vs model verify string, exact approval, red baseline, same-file prior/staged edits, apply failure/rollback and interrupted drift. Capture actual legacy invocation outcomes, model/check counts, elapsed and available cost.
- [ ] R3. Publish reusable validator, proof, approval and scope/rollback seam map (D67 pending); record pinned baseline and fixture oracle for 1651–1654. No feature implementation in this task.

### Acceptance Criteria

- [ ] AC1 — Legacy dev-refactor behavior and baseline are frozen before migration (req: R1, R2, R3)

Verification: actual legacy fixture observations and pinned inputs/expected outcomes, source-anchored seam map, baseline report; candidate measurement 1654.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:21:39.414Z

- Default scope? Recent working-tree changed paths relative HEAD, explicit scope optional; empty scope error. Record divergence if legacy agent behaves differently.
- D67 shared APIs? Pending 1637; baseline independent.

### Design

- Pin main SHA, source and temporary legacy installed adapter/CLI version, Bun/lockfile, fixture worktree and trusted check command/model/executor. Run actual legacy direct command against isolated real Git fixtures; workflow eval YAML only when comparable. At least three matched healthy observations per available surface; report actual model calls, full check counts, targeted probes, elapsed p50 and optional tokens/cost, null with reason. Separate deterministic oracle from actual model outcomes.
- Sources: docs/design/dev-refactor-command.md:49,68,102,120,129,164; plugins/sp/skills/code-refactoring/references/{focus-detection,fix-ladder,finding-schema}.md and refactor-finding.schema.json; existing skill contracts/lens native outputs; packages/app/src/services/improvement-review.ts:287,1260-1315 (fingerprints and sealed single-target edit), workflow/commit-guard.ts:45,151, proof-input-fingerprint.ts:49, actions/hitl-confirm.ts:31-71, command-gate.ts:25. Verify file path and actual API before reuse; no generic rollback service assumed. Inventory report-only vs mutating policy; current schema evidence anchored line only. Include out-of-range, duplicate id, id/focus mismatch, malicious verify, scope/path symlink, proof freshness, prior staged/unstaged changes, unknown rollback.
- Artifact docs/reports/workflow-owned-refactor-baseline.md and .spur/run/D97-baseline/ machine-readable fixture inputs, actual outputs and repro/digests. 1651 consumes guard/schema oracle, 1652 graph uses approval/rollback cases, 1653 command parity, 1654 paired comparison. No D67 requirement for baseline.

### Plan

1. Pin current direct command/skill and installed provenance; trace lens, schema, policy and actual approval/rollback callers (R1/R3).
2. Author independent real Git and malformed evidence fixture oracle before change (R1/R2).
3. Execute legacy command on isolated matched fixtures, capture actual outcomes/counts/cost available (R2).
4. Publish baseline and source-backed operation/gap map, distinguish pending D67 API (R3).

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: D97

### History
