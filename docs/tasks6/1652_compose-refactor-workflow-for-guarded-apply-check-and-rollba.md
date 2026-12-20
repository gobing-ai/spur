---
schema_version: 1
name: Compose refactor workflow for guarded apply, check and rollback
status: todo
template: feature-impl
created_at: 2026-12-20T18:17:08.373Z
updated_at: "2026-12-20T19:21:49.369Z"
feature_id: D97
priority: P2
tags:
  - workflow
  - refactor
estimate_hours: 4

dependencies: ["1651"]
---

## 1652. Compose refactor workflow for guarded apply, check and rollback

### Background

Feature D97 R2/R3; depends on 1651 deterministic validator and transitive 1637. Current fix-ladder.md:33-46 directs reverse own hunks but no restored snapshot/independent recheck; code-refactoring SKILL.md:106-145 requires objective/taste approvals and final bare array/report. Existing host hitl.confirm packages/app/src/workflow/actions/hitl-confirm.ts:31-71 can pause with host; auto bound decisions cannot authorize taste. Existing improvement-review exact edit claims are single-target; commit guard observes start dirty paths and staging, not rollback. D67 pending.

**Refine corrections (2026-12-20)**
- Approval before exact diff insufficient → model prepares patch in run scratch, host validates target/content and seals digest before apply; explicit yes bound to exact plan/current tree, headless confirm deferred.
- Reverse own hunks must verify pre/post snapshots and preserve staged/unstaged same-file prior edits; never checkout entire files, no blind reverse on drift. Recheck restored pre-finding tree before continuing.
- Freeze graph/current input proof, one baseline and independent changed finding checks, no report-only source edit or missing proof claim; explicit blocked on unknown interruption.
- Existing apply policy auto then confirm queue, blockers-first only P1/P2 auto; use 1651 policy and actual D67 gate seam, no nested verification workflow.

### Requirements

- [ ] R1. Compose config/workflows/refactor-pipeline.yaml using existing engine, scope/focus preflight, real green baseline, semantic lens work item(s), deterministic findings gate and policy approval. Run report-only without source edits; enforce headless defer and explicit human approval for confirm/cutting/breaking even under --auto, bound exact sealed plan.
- [ ] R2. Apply individual validated patch through host-owned guarded operation only after current proof/input/scope/approval; verify actual changed tree independently with trusted check, preserve previous staged/unstaged and applied findings; no source writes from untrusted proposal generation, unauthorized scope or model commands.
- [ ] R3. If check fails, reverse only exact owned edit with verified pre/post state and recheck restored state before next finding. Detect external drift/unknown outcome and hold safely; no replay of completed mutations, no force/reset/checkout, no fabricated applied/reverted status. Persist run evidence and actual final report/state, bounded findings and resume.

### Acceptance Criteria

- [ ] AC1 — Preservation and operator gates control the apply ladder (req: R1, R2)
- [ ] AC2 — Per-finding verification and rollback preserve existing work (req: R2, R3)

Verification: actual engine/host approval receipts, real Git snapshot/diff and index proofs, checks and rollback/resume artifact ledger.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:21:49.368Z

- Can auto/headless approve cutting/breaking? No; explicit host yes or defer.
- Revert on drift? No unconditional reversal; hold if exact owned postimage cannot be established, preserve residual.
- Baseline red? Stop, no repair or source mutation. Report-only still baseline per existing contract.

### Design

- Definition refactor-pipeline.yaml, kind state-machine: resolve → baseline → analyze → validate → select → prepare-patch → approve|defer → apply → check → rollback|record → next → report → done|failed|blocked. Freeze scope (canonical recent set or explicit path), focus set/order, description, fixPolicy, trusted checkCommand, auto objective only, executor, engine runId and snapshot. Use 1651 validator/policy; one baseline even report-only (existing contract), no edit before green, no repair of red baseline. Lens work items merged where compatible, preserve native rubric and independent author/certifier; no extra gate dispatch for unchanged inputs. Cursor over finite frozen findings, iteration bound sized to safe actual count or chunk as existing engine supports; no infinite replan. Record statuses only from host receipts, unknown as blocked report, no fake applied/reverted.
- Approval: prepare patch/content plan in attempt-scoped scratch, no source mutation until gate. Native validator checks all patch paths/realpath, exact target envelope and before bytes/hash/mode, no unsafe paths, rejects unsupported file types/symlink/binary/mode unless explicitly supported and authorized. Use existing exact-edit sealing and owner claim where compatible; multi-file patch uses existing Git/process primitives, no new generic rollback platform. Check patch applies to exact preimage; for auto only preserving auto-eligible findings, objective approval skipped only under auto. For confirm explicit host HITL yes bound to current finding+patch digest+scope+trusted check and current tree (hitl-confirm action no automatic evidence decision for taste); --auto never authorizes confirm; headless defer, no model status or inferred approval. Stale approval/finding/patch after earlier changes requires fresh validate and exact new consent if applicable or defer. Suggest never applies. New targets outside existing evidence require explicit plan/authorization or defer.
- Apply/rollback: host captures exact pre-attempt working bytes/mode/existence and index state for allowed paths and root content fingerprint; preserve dirty prior edits and previous applied changes. Apply sealed patch with checked path set and exact before/after; do not stage/commit, keep index unchanged (including pre-staged hunks). Atomic checked operation or verify full postimage; if failure/interruption reconcile intent+actual data, never assume applied. If red and only owned postimage still matches, reverse exact hunks or restore exact owned preimage/destination existence with precondition, verify byte/mode/index/tree restored and run independent trusted check. Do not overwrite concurrent edits or reverse unverified hunks; on drift/ambiguous ownership hold and preserve exact residual diff, no file-level checkout/hard reset. Recheck restored gate before next finding; if still red/unknown stop. Host gate uses existing D67 shared operations once landed; run-scope proof binds trusted command and relevant inputs (including scope corpus), not arbitrary WBS receipt. Scope drift includes side-effect of check command on relevant files; blocked if proof changes.
- Artifacts existing .spur/run/<runId>-refactor-findings.json bare array and -refactor-report.md plus per-finding attempt sealed plan, approval, pre/post snapshots/digests, patch, gate log/status, rollback receipt. Publish report from validated status, verify final tree and outcomes; interrupted pre/post intent readback, never automatic rerun-enter mutating action. Tests packages/app/tests/workflow/refactor-pipeline.test.ts actual engine and isolated Git fixtures, existing hitl-confirm/command-gate/replay/host receipt tests, real same-file staged+unstaged prior edit and earlier applied finding, red baseline, none/headless/confirm, stale approval/patch, scope escape, check mutation, rollback conflict, interrupted apply/rollback. Validate/dry-run/budget, handoff graph/artifact contract 1653.

### Plan

1. Consume 1651 actual validator/approval plan and landed D67 seam; author fail-first actual engine/Git fixture matrix (R1-R3).
2. Compose baseline/analyze/validate/select/approval graph and patch preparation isolated from product writes (R1/R2).
3. Apply sealed scoped edits, actual independent checks, verified own-hunk rollback and current-state recovery, terminal report (R2/R3).
4. Validate/dry-run and budget rationale; publish activation contract and proof to 1653 (R3).

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: D97

### History
