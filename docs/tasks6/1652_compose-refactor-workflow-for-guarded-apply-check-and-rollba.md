---
schema_version: 1
name: Compose refactor workflow for guarded apply, check and rollback
status: done
template: feature-impl
created_at: 2026-12-20T18:17:08.373Z
updated_at: "2026-12-21T04:42:06.087Z"
feature_id: D97
priority: P2
tags:
  - workflow
  - refactor
estimate_hours: 4

dependencies: ["1651"]
done_forced: "false"
done_reason: unforced close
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

- [x] R1. Compose config/workflows/refactor-pipeline.yaml using existing engine, scope/focus preflight, real green baseline, semantic lens work item(s), deterministic findings gate and policy approval. Run report-only without source edits; enforce headless defer and explicit human approval for confirm/cutting/breaking even under --auto, bound exact sealed plan.
- [x] R2. Apply individual validated patch through host-owned guarded operation only after current proof/input/scope/approval; verify actual changed tree independently with trusted check, preserve previous staged/unstaged and applied findings; no source writes from untrusted proposal generation, unauthorized scope or model commands.
- [x] R3. If check fails, reverse only exact owned edit with verified pre/post state and recheck restored state before next finding. Detect external drift/unknown outcome and hold safely; no replay of completed mutations, no force/reset/checkout, no fabricated applied/reverted status. Persist run evidence and actual final report/state, bounded findings and resume.

### Acceptance Criteria

- [x] AC1 — Preservation and operator gates control the apply ladder (req: R1, R2)
- [x] AC2 — Per-finding verification and rollback preserve existing work (req: R2, R3)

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

- [x] 1. Consume 1651 actual validator/approval plan and landed D67 seam; author fail-first actual engine/Git fixture matrix (R1-R3).
- [x] 2. Compose baseline/analyze/validate/select/approval graph and patch preparation isolated from product writes (R1/R2).
- [x] 3. Apply sealed scoped edits, actual independent checks, verified own-hunk rollback and current-state recovery, terminal report (R2/R3).
- [x] 4. Validate/dry-run and budget rationale; publish activation contract and proof to 1653 (R3).

### Solution

Goal: compose the refactor-pipeline workflow (`config/workflows/refactor-pipeline.yaml:1`) and its host-owned guarded operations over the 1651 validator/policy/sealed-plan contract so every finding apply is proof-gated, independently checked, verified-rollback capable, and truthfully recorded from host receipts only.

Non-goals: no new public CLI verb/flag/route, no new dependency, no generic rollback platform, no staging/commit, no replay measurement or command/skill migration (1653/1654).

ACs addressed: AC1 — Preservation and operator gates control the apply ladder (req: R1, R2); AC2 — Per-finding verification and rollback preserve existing work (req: R2, R3).

**Change map**

| Site | Change |
| --- | --- |
| `config/workflows/refactor-pipeline.yaml:1` | New state-machine definition: resolve → baseline → analyze → validate → select → prepare-patch → seal → approve\|defer → apply → check → rollback\|record → next → report → done\|failed\|blocked; `iterationBound: 96`, terminal/failure states, declared composer vars and routing tokens. |
| `config/workflows/refactor-pipeline.yaml:148` | Consolidated semantic lens work item (`agent.run`) over the frozen scope/focus set; `verify` descriptive only; deterministic 1651 validator is the independent certifier (no extra model gate). |
| `config/workflows/refactor-pipeline.yaml:301` | Single `hitl.confirm` taste gate (`var: approvalAnswer`, `decision: {mode: never}`) whose prompt binds finding, attempt, sealed plan digest, patch digest, scope, trusted check and tree proof; no automatic evidence decision for taste; headless never routes here (interactive `--auto` pauses taste like any interactive run). |
| `packages/app/src/services/refactor-run.ts:633` | `resolveRefactorRun`: canonical scope/focus/trusted-check/mode/auto frozen with the input proof (scope tree + index + check identity) and run ledger. |
| `packages/app/src/services/refactor-run.ts:721` | `runRefactorBaseline`: one trusted check through shared `command.gate`, cached for unchanged inputs (no extra dispatch), red/blocked baseline hard stop with no repair/mutation, check side-effect scope drift stop. |
| `packages/app/src/services/refactor-run.ts:813` | `validateRefactorRun`: 1651 parse/validate/merge/rank + `decideRefactorFixPolicy`, finite frozen cursor artifact (`-plan.json`), rejects untrusted author tree mutation, caches unchanged validation. |
| `packages/app/src/services/refactor-run.ts:1096` | `selectRefactorFinding`: frozen-cursor selection, headless-only confirm/taste deferral (interactive `--auto` still pauses taste for an explicit host yes) and objective confirmation consumed from 1651 `decision.objectiveGates` (`confirm-scope`/`confirm-batch`), attempt-base snapshot/proof fence before untrusted patch authoring, proof drift stop. |
| `packages/app/src/services/refactor-run.ts:1186` | `sealRefactorFinding`: tree-unchanged fence, fresh 1651 finding validation, native `sealRefactorPlan` (paths/realpath/evidence envelope/preimage bytes+hash+mode, symlink/binary/mode-change rejected) and sealed plan/patch artifacts. |
| `packages/app/src/services/refactor-run.ts:1337` | `recordRefactorFindingApproval`: explicit host answer → 1651 `recordRefactorApproval` bound to the exact sealed plan digest; headless refused (interactive `--auto` asks the host); yes/no/defer recorded truthfully. |
| `packages/app/src/services/refactor-run.ts:1416` | `deferRefactorFinding`: host-recorded deferral for headless taste findings with no patch, model call or edit. |
| `packages/app/src/services/refactor-run.ts:1466` | `applyRefactorFinding`: plan integrity/identity/trusted-check/approval verified before readback/revalidation; interrupted-apply readback never replays a write; current-proof match; exact preimage precondition; exact contents written without staging; full postimage + index byte-unchanged verification; pre/post/intent/residual artifacts. |
| `packages/app/src/services/refactor-run.ts:1822` | `checkRefactorFinding`: one independent trusted check via shared `command.gate` (literal operator argv, never a finding `verify`), gate log/status + input digest cache, check side-effect scope drift hold. |
| `packages/app/src/services/refactor-run.ts:1946` | `rollbackRefactorFinding`: owned-postimage/scope/index drift refusal (hold + residual), exact sealed preimage restore (no checkout/reset/hard), byte/mode/index/tree restoration proof, rollback receipt, interrupted-rollback readback, independent restored-tree check, still-red/unknown stop. |
| `packages/app/src/services/refactor-run.ts:2278` | `recordRefactorOutcome`: single host writer of findings statuses (applied/reverted/deferred/rejected from receipts; blocked stays open), per-attempt outcome artifact, stop routing. |
| `packages/app/src/services/refactor-run.ts:2357` | `advanceRefactorCursor`: bounded finite cursor advance (each finding visited once; no infinite replan). |
| `packages/app/src/services/refactor-run.ts:2373` | `reportRefactorRun`: publishes `-refactor-report.md` from validated host statuses/ledger, verifies final tree against the latest PASS proof, routes done/failed/blocked. |
| `packages/app/src/workflow/actions/refactor-pipeline.ts:55` | `refactor-pipeline` builtin action runner: dispatches the 13 host operations and merges the service route/vars into engine run vars. |
| `packages/app/src/workflow/builtins.ts:215` | Registers `RefactorPipelineActionRunner` in the builtin host (internal workflow action kind; no public CLI surface). |
| `config/pipeline-budgets.json:111` | `refactor-pipeline` budget entry: `modelQueries: 2` (analyze, prepare-patch) guarded by live composition facts; `wallClockMs`/`tokenCostUsd` null (unmeasured, unenforced, never zero). |
| `packages/app/tests/workflow/refactor-pipeline.test.ts:292` | Definition topology/terminal contract, three decision-never `hitl.confirm` gates (objective `confirm-scope`/`confirm-batch` + taste `approve`), and live composition model-query facts. |
| `packages/app/tests/workflow/refactor-pipeline.test.ts:376` | Actual engine + isolated real Git fixtures: report-only, red baseline, prior staged+unstaged same-file edit + index, earlier applied finding, headless/auto/confirm, stale patch, scope escape, author mutation, check side-effect drift, verified own-hunk rollback. |
| `packages/app/tests/workflow/refactor-pipeline.test.ts:1236` | Direct host-operation checks: stale/tampered approval+plan, interrupted apply/rollback readback (completed, partial, unknown), rollback conflict drift, cached receipts, still-red restored-gate stop. |
| `packages/app/tests/services/refactor-run.test.ts:14` | Service mirror: mode derivation and non-repository fail-closed resolve. |
| `packages/app/tests/workflow/actions/refactor-pipeline.test.ts:25` | Action-runner mirror: unknown operation rejection and route/vars dispatch. |

Generated (gitignored) bundle: `bun run bundle:config` refreshed the CLI config copy of the workflow and budgets for source-local CLI/tests.

**Activation and artifact contract (for 1653)**

- Activate with `spur workflow run refactor-pipeline` (definition name) or `run config/workflows/refactor-pipeline.yaml`; vars: `scope` (explicit repo-contained path; empty = recent changed set relative HEAD), `focus` (`auto` or comma list), `fixPolicy` (`none\|blockers-first\|all`), `mode` (`interactive\|headless`; empty derives from `executor`), `auto` (`"true"` skips objective gates only; never authorizes confirm/cutting/breaking), `executor` (`host` pauses for operator gates), `checkCommand` (operator-trusted literal argv; required — a finding's `verify` never becomes the check), `agent`, `description`.
- Run artifacts under `.spur/run/`: `<runId>-refactor-findings.json` (bare array, host statuses), `<runId>-refactor-report.md`, `<runId>-refactor-run.json` (ledger), `<runId>-refactor-plan.json` (frozen cursor/policy), `<runId>-refactor-baseline.{status,log}`, and per attempt `<runId>-refactor-attempt-<n>-{patch.candidate,plan,patch,approval,pre,post,apply-intent,gate.status,gate.log,gate.meta,rollback-intent,rollback,restored-gate.status,restored-gate.log,restored-gate.meta,outcome,residual}.json|log`.
- 1653 should keep the legacy flags/defaults mapped onto these vars, reconcile the `--check` default into `checkCommand`, and point the command/skill at the lens + prepare-patch work items rather than editing source directly.

**Remediation (review attempt 1)**

- Objective gates (AC1/R1): `validateRefactorRun` consumes 1651 `decision.objectiveGates` and routes interactive non-`--auto` runs through `confirm-scope` (`hitl.confirm`, `var: objectiveScopeAnswer`) and, when the apply batch is non-empty, `confirm-batch` (`hitl.confirm`, `var: objectiveBatchAnswer`); both use `decision: {mode: never}`. `confirmRefactorObjectiveScope` / `confirmRefactorObjectiveBatch` write the `-refactor-objective.json` receipt; `--auto` records objective gates skipped/satisfied (`source: auto`), headless skips them, and the taste `approve` gate remains separate and never auto. A declined/deferred scope stops the run with no edits; a declined/deferred batch defers auto-eligible findings without edits. `sealRefactorFinding` / `applyRefactorFinding` refuse an unconfirmed interactive auto-eligible apply (`objective-confirmation-missing`).
- Plan validation order (R2): `applyRefactorFinding` validates the raw sealed plan before deriving `requireApproval` from the validated plan's `finding`, so a malformed/tampered plan routes to structured `apply:plan-malformed` blocked instead of a TypeError.
- Interrupted rollback readback (R3): requires full `snapshotsEqual(current, preSnapshot)` (targets `before`, collateral scope files, index digest/target entries) before recording `restoredSnapshot`; otherwise holds `rollback:interrupted-drift` as `reconciled` with residual preserved.
- Tests: interactive non-auto objective scope/apply-batch confirmation (yes/no scope/batch), `--auto` objective skip with taste deferred, host seal refusal without confirmation, malformed-plan blocked route, interrupted rollback collateral-drift hold.
- **1653 contract remediation (2026-12-20, anchor refresh at merge):** after task 1653's review remediation edited `refactor-run.ts`, `refactor-pipeline.yaml` and `refactor-pipeline.test.ts`, the change-map anchors above were refreshed to the merged tree and the earlier auto/headless wording corrected: taste (confirm/cutting/breaking) deferral is **headless-only** (`--auto` skips objective gates only and still pauses taste for an explicit host yes); objective confirmation is stored/consumed via 1651 `decision.objectiveGates` (`confirm-scope`/`confirm-batch`, receipt `-refactor-objective.json`). See task 1653 Solution `Remediation`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | config/workflows/refactor-pipeline.yaml:132, config/workflows/refactor-pipeline.yaml:172, config/workflows/refactor-pipeline.yaml:196, config/workflows/refactor-pipeline.yaml:279, config/workflows/refactor-pipeline.yaml:183, config/workflows/refactor-pipeline.yaml:208, config/workflows/refactor-pipeline.yaml:291, packages/app/src/services/refactor-run.ts:620, packages/app/src/services/refactor-run.ts:800, packages/app/src/services/refactor-run.ts:964, packages/app/src/services/refactor-run.ts:1012, packages/app/src/services/refactor-run.ts:1231, packages/app/src/services/refactor-run.ts:1527, packages/app/src/services/refactor-findings.ts:972, packages/app/tests/workflow/refactor-pipeline.test.ts:371, packages/app/tests/workflow/refactor-pipeline.test.ts:522, packages/app/tests/workflow/refactor-pipeline.test.ts:594, packages/app/tests/workflow/refactor-pipeline.test.ts:681, packages/app/tests/workflow/refactor-pipeline.test.ts:721 |
| R2 | MET | packages/app/src/services/refactor-run.ts:1171, packages/app/src/services/refactor-run.ts:1451, packages/app/src/services/refactor-run.ts:1500, packages/app/src/services/refactor-run.ts:1507, packages/app/src/services/refactor-run.ts:1674, packages/app/src/services/refactor-run.ts:1807, packages/app/src/services/refactor-findings.ts:1016, packages/app/tests/workflow/refactor-pipeline.test.ts:439, packages/app/tests/workflow/refactor-pipeline.test.ts:478, packages/app/tests/workflow/refactor-pipeline.test.ts:805, packages/app/tests/workflow/refactor-pipeline.test.ts:852, packages/app/tests/workflow/refactor-pipeline.test.ts:884, packages/app/tests/workflow/refactor-pipeline.test.ts:906, packages/app/tests/workflow/refactor-pipeline.test.ts:1118, packages/app/tests/workflow/refactor-pipeline.test.ts:1165, packages/app/tests/workflow/refactor-pipeline.test.ts:1244, packages/app/tests/workflow/refactor-pipeline.test.ts:1273, packages/app/tests/workflow/refactor-pipeline.test.ts:1340 |
| R3 | MET | packages/app/src/services/refactor-run.ts:1931, packages/app/src/services/refactor-run.ts:2053, packages/app/src/services/refactor-run.ts:2089, packages/app/src/services/refactor-run.ts:2120, packages/app/src/services/refactor-run.ts:2195, packages/app/src/services/refactor-run.ts:2263, packages/app/src/services/refactor-run.ts:2342, packages/app/src/services/refactor-run.ts:2358, packages/app/tests/workflow/refactor-pipeline.test.ts:966, packages/app/tests/workflow/refactor-pipeline.test.ts:1390, packages/app/tests/workflow/refactor-pipeline.test.ts:1429, packages/app/tests/workflow/refactor-pipeline.test.ts:1486, packages/app/tests/workflow/refactor-pipeline.test.ts:1550, packages/app/tests/workflow/refactor-pipeline.test.ts:1605, packages/app/tests/workflow/refactor-pipeline.test.ts:1632 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/refactor-findings.test.ts tests/services/refactor-run.test.ts tests/workflow/actions/refactor-pipeline.test.ts tests/workflow/builtins.test.ts tests/workflow/refactor-pipeline.test.ts (PASS), cd packages/app && bun run typecheck (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/refactor-findings.test.ts tests/services/refactor-run.test.ts tests/workflow/actions/refactor-pipeline.test.ts tests/workflow/builtins.test.ts tests/workflow/refactor-pipeline.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Review Report — 1652

**Scope:** task 1652 surfaces — `config/workflows/refactor-pipeline.yaml`, `packages/app/src/services/refactor-run.ts`, `packages/app/src/workflow/actions/refactor-pipeline.ts`, `packages/app/src/workflow/builtins.ts`, `config/pipeline-budgets.json`, tests `packages/app/tests/workflow/refactor-pipeline.test.ts`, `packages/app/tests/services/refactor-run.test.ts`, `packages/app/tests/workflow/actions/refactor-pipeline.test.ts`; 1650/1651 deliverables excluded.
**Dimensions:** functional, security, efficiency, correctness, usability, architecture
**Verdict:** PASS
**Evidence:** attempt-bound manifest `.spur/run/7a46784d-ae7c-4af2-a41c-efad49af586d-review-evidence.json` (captured 2026-12-21T00:23:18Z, treeDigest `5ef8c6fab90bdfda3febf8b84a834b51d4224470` = current tree): all six gates PASS (`gate:format-lint:changed`, `gate:rules:pre`, `gate:typecheck:apps/cli`, `gate:typecheck:apps/server`, `gate:typecheck:packages/app`, `gate:test:packages/app`). Fresh this attempt: `(cd packages/app && bun test --timeout 20000 tests/services/refactor-run.test.ts tests/workflow/actions/refactor-pipeline.test.ts tests/workflow/refactor-pipeline.test.ts)` -> 33 pass / 0 fail, 375 expect() calls; `bun apps/cli/src/index.ts workflow validate config/workflows/refactor-pipeline.yaml --json` -> `ok: true, valid: true` (two medium non-blocking `agent-run-chars` composition warnings); `workflow cost --budget config/pipeline-budgets.json` -> PASS (10 pipelines, 0 violations); `workflow list --json` lists `refactor-pipeline` valid. Design conformance: all 10+ Design claims verified against current source/tests; attempt-1 P1–P3 findings verified RESOLVED; no scope creep (no new CLI verb/flag, no dependency, no generic rollback platform).

##### Findings (ranked)

| Priority | Dimension | File | Finding | Recommendation | Disposition | Enforce |
| --- | --- | --- | --- | --- | --- | --- |
| P4 (advisory) | architecture | `packages/app/src/services/refactor-run.ts:181` | `RefactorHostDeps.fileSystem` is declared and forwarded (`packages/app/src/workflow/actions/refactor-pipeline.ts:47`, `packages/app/src/workflow/builtins.ts:214-218`) but snapshot/artifact helpers construct `createNodeFileSystem` directly (`packages/app/src/services/refactor-run.ts:201`, `:213`, `:385`); only `runTrustedCheck` honors the injected fs (`:458`). | Thread `deps.fileSystem` through the helpers or drop the option. | ACCEPTED | prose |
| P4 (advisory) | correctness/test | `packages/app/src/services/refactor-run.ts:1213` | Untrusted prepare-patch author mutation is guarded by `seal:scope-drift-by-proposal` (`:1212-1216`) but untested — only lens author mutation is tested (`packages/app/tests/workflow/refactor-pipeline.test.ts:906`); the missing-`checkCommand` refusal in `resolveTrustedCheck` (`packages/app/src/services/refactor-findings.ts:1016-1030`) is also untested. | Add a prepare-patch author mutation fixture and a missing-`checkCommand` fixture. | ACCEPTED | test |
| P4 (advisory) | usability/efficiency | `config/workflows/refactor-pipeline.yaml:431` | `workflow run ... --dry-run` stops at `resolve` (all outbound transitions are dynamic `refactorRoute` shell guards with no `always` fallback, `:431-436`); `iterationBound: 96` (`:49`) versus the comment's "5 overhead + 9 per actionable finding" (`:41`) is actually 7 fixed states (with `confirm-scope`, `confirm-batch`, `report`) + 9/finding, capping ~9–10 findings; `captureIndex` serializes the full index via `git ls-files -s -z` on every snapshot (`packages/app/src/services/refactor-run.ts:356`, `:361`). | Add fallback/dry-walkable edges if dry-run coverage is needed; size/chunk the bound to the frozen finding count; scope/cache the index capture. | ACCEPTED | prose |
| P4 (advisory) | workflow-composition | `config/workflows/refactor-pipeline.yaml:144` | `workflow validate` is valid but reports two medium `agent-run-chars` composition warnings: `analyze:onEnter:0` 385 chars (`:144`) and `prepare-patch:onEnter:0` 481 chars (`:247`) are not slash-pinned. | Pin the prompts to a slash command or bounded script if the composition lint is enforced later. | ACCEPTED | lint |
| P4 (advisory) | docs | `docs/tasks6/1652_compose-refactor-workflow-for-guarded-apply-check-and-rollba.md:80` | The Solution change-map anchors predate the remediation insertion and are now stale (e.g. `packages/app/src/services/refactor-run.ts:556` → actual `:620`; `:735` → `:800`; `config/workflows/refactor-pipeline.yaml:126` → `:144`). The Remediation section and code are unaffected. | Refresh the change-map line numbers on the next doc edit. | ACCEPTED | prose |

##### Prior-attempt remediation verification

| Attempt-1 finding | Verified status | Evidence |
| --- | --- | --- |
| Finding #1 (major, functional/design-conformance): no objective operator confirmation for interactive non-`--auto` runs | RESOLVED | `packages/app/src/services/refactor-findings.ts:972` sets `objectiveGates: 'confirm'` for interactive non-auto; `packages/app/src/services/refactor-run.ts:800` freezes the objective receipt (`:915-950`) and routes `confirm-scope`/`confirm-batch` (`:558`); `:964`/`:1012` record explicit answers; `config/workflows/refactor-pipeline.yaml:172`, `:196` add two `hitl.confirm` gates with `decision: {mode: never}`; `packages/app/src/services/refactor-run.ts:1231`, `:1527` refuse unconfirmed auto-eligible applies; tests `packages/app/tests/workflow/refactor-pipeline.test.ts:594`, `:681`, `:1189`. |
| Finding #2 (minor, correctness): `applyRefactorFinding` dereferenced `planRaw.finding` before validating the plan | RESOLVED | `packages/app/src/services/refactor-run.ts:1500` validates the raw plan before `:1507` derives `requireApproval` from the validated `plan.finding`; test `packages/app/tests/workflow/refactor-pipeline.test.ts:1244` asserts structured `apply:plan-malformed` blocked and no write. |
| Finding #3 (minor, correctness): interrupted-rollback readback skipped full snapshot equality/collateral/index proof | RESOLVED | `packages/app/src/services/refactor-run.ts:2053` requires `snapshotsEqual(current, preSnapshot)` and holds `rollback:interrupted-drift` as `reconciled` with residual otherwise; test `packages/app/tests/workflow/refactor-pipeline.test.ts:1486` asserts collateral-drift hold and residual. |

##### Functional Traceability

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | `config/workflows/refactor-pipeline.yaml:132` consolidated lens `agent.run`, `:172` `confirm-scope`, `:196` `confirm-batch`, `:279` taste `approve` (all `hitl.confirm` at `:183`, `:208`, `:291` use `decision: {mode: never}`); `packages/app/src/services/refactor-run.ts:620` resolve/freeze, `:708` green baseline, `:800` validate/policy receipt, `:1083` select deferral, `:1171` seal, `:964`/`:1012` objective confirmations, `:1231`/`:1527` unconfirmed-apply refusal; `packages/app/src/services/refactor-findings.ts:972` objective-gate policy; tests `packages/app/tests/workflow/refactor-pipeline.test.ts:371` report-only no edit, `:414` red baseline stop, `:522` headless defer, `:564`/`:681` `--auto` objective-only skip + taste deferred, `:594` interactive objective scope+batch yes/no, `:721` explicit yes/no/defer bound to sealed plan; `gate:test:packages/app` PASS, `gate:typecheck:packages/app` PASS. |
| R2 | MET | `packages/app/src/services/refactor-run.ts:1171` native seal, `:1451` guarded apply, `:1500` plan validation before `:1507`, `:1674` revalidate sealed plan, `:1807` independent trusted check; `packages/app/src/services/refactor-findings.ts:1016` operator-trusted check resolver; tests `packages/app/tests/workflow/refactor-pipeline.test.ts:439` prior staged+unstaged+index preserved, `:478` earlier applied preserved, `:805` stale patch blocked, `:852`/`:884` unauthorized scope rejected, `:906` untrusted author mutation blocked, `:937` check side-effect drift held, `:1118`/`:1165` stale/tampered approval+plan rejected, `:1244` malformed plan blocked, `:1273`/`:1340` interrupted apply readback; `gate:test:packages/app` PASS, `gate:typecheck:packages/app` PASS. |
| R3 | MET | `packages/app/src/services/refactor-run.ts:1931` verified own-hunk rollback (no `checkout`/`reset`/`--hard`; exact preimage write at `:2089`), `:2053` interrupted-rollback full `snapshotsEqual(current, preSnapshot)` proof, `:2120` index/restored equality, `:2195` restored-check scope-drift guard, `:2263` host-only status writer, `:2342` finite cursor, `:2358` report + final-tree proof; tests `packages/app/tests/workflow/refactor-pipeline.test.ts:966` red check reverse+restore+recheck, `:1390` rollback conflict drift held, `:1429` interrupted rollback reconcile, `:1486` collateral drift hold, `:1550` unrestored preimage hold, `:1605` cached receipts no replay, `:1632` still-red stop; `gate:test:packages/app` PASS. |

##### Acceptance Criteria Verification

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 — Preservation and operator gates control the apply ladder (req: R1, R2) | MET | command | `gate:test:packages/app` PASS: `packages/app/tests/workflow/refactor-pipeline.test.ts:439` prior staged+unstaged + index preserved, `:478` earlier applied preserved, `:522` headless defer, `:564`/`:681` `--auto` skips objective only and never authorizes taste, `:594` interactive non-auto scope+batch gates yes/no, `:721` explicit host yes/no/defer bound to sealed plan, `:805` stale patch blocked, `:852`/`:884` scope escape rejected, `:1189` host seal refuses unconfirmed apply; source `packages/app/src/services/refactor-run.ts:964-1078`, `:1231-1238`, `:1527-1534`; `gate:typecheck:packages/app` PASS. |
| AC2 — Per-finding verification and rollback preserve existing work (req: R2, R3) | MET | command | `gate:test:packages/app` PASS: `packages/app/tests/workflow/refactor-pipeline.test.ts:439` prior edits + index preserved, `:478` earlier applied preserved, `:937` check side-effect drift held, `:966` red check reverses exact owned edit + restored proof + recheck, `:1118`/`:1165` stale/tampered plan, `:1273`/`:1340` interrupted apply readback, `:1390` rollback conflict residual, `:1429` interrupted rollback reconcile, `:1486` interrupted rollback collateral drift hold, `:1550` unrestored preimage hold, `:1632` still-red stops failed; source `packages/app/src/services/refactor-run.ts:1807-2260`. |

**Next:** none — all requirements and ACs are MET on the current tree; proceed to `done` certification. Attempt-1 P1–P3 findings are verified RESOLVED; remaining P4 advisories are ACCEPTED (non-blocking).

Verdict: PASS

### References

- Feature: D97

### History

- 2026-12-20T23:58:13.264Z todo → wip (system)
- 2026-12-21T00:32:48.570Z wip → testing (system)
- 2026-12-21T00:32:50.043Z testing → done (system)

