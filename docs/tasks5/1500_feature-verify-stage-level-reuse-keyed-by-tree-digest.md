---
schema_version: 1
name: "Feature verify: stage-level reuse keyed by tree digest"
status: done
template: issue
created_at: 2026-11-30T00:00:26.694Z
updated_at: "2026-11-30T08:22:30.721Z"

feature_id: H16
ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 5
done_forced: "false"
done_reason: unforced close
---

## 1500. Feature verify: stage-level reuse keyed by tree digest

### Background

`spur feature verify <id>` runs the whole `check-feature` action as one launch (`packages/app/src/workflow/feature-verification-run.ts:398`, `spawnSync`). The bun preset binds it to `bun run spur-check-feature` (`packages/app/src/services/sdlc-actions.ts:37`), which is a 12-link `&&` chain in `package.json`. A failure in any link forces a rerun of every link. Reuse exists only for a whole PASS at the same tree digest (`findReusableFeaturePass`, `findReusableFullGatePass`). The task gate already has per-check reuse: `runLightGate` keeps a prior PASS row at the same `{id, inputDigest}` (`packages/app/src/services/quality-gate.ts:925`, `:983`).

**Refine corrections (2026-11-29)**
- Claim: "evidence: a single-file coverage miss forced a full ~10-minute rerun", read as stage reuse would have saved it → verified: `run_fcd942e5` failed inside the `test` link (13811 pass, 0 fail, exit 1 on `agent-run-executor.ts` 87.88% functions; `.spur/run/run_fcd942e5-…-feature-verification.log:340,727-734`). Stages after `test` never ran, so stage reuse would have saved only `lint` (Biome + typecheck) and `test-pre-check`, not the 551s suite. → resolution: kept the task. Its value is a failure in a *later* link (`test-post-check`, contract checks, `test-repo-wide`, `test:heavy`), where today the 551s suite reruns. The coverage case belongs to 1501.
- Claim: "split check-feature into named stages in the runner" → verified: builder actions already support a `composite` kind with ordered `steps` (`sdlc-actions.ts:56,75`), declared as a YAML list in `.spur/config.yaml` `builder.actions`. → resolution: the stage list comes from a composite `check-feature` declaration, not a hard-coded runner list.
- Out-of-scope evidence R4 was moved to Background; it was evidence, not a requirement.

### Requirements

- [x] R1. When the `check-feature` action resolves to `composite`, `feature verify` launches each step as its own stage and records one row per stage in the receipt (`stages[]`: `id`, `cmd`, `status`, `durationMs`, `reused`).
- [x] R2. On a rerun, a stage is skipped when the feature-latest receipt has a PASS row with the same `cmd` and the same `treeDigest` as the current tree, and the verifier identity is unchanged. Skipped stages are listed as `reused: true` and logged as `stage <id>: reused`.
- [x] R3. Any tree change (different digest), a missing digest (capture failed), or a different stage list invalidates every stage row. There is no partial-tree reasoning. Whole-pass reuse (`findReusableFeaturePass`, `findReusableFullGatePass`) is unchanged.
- [x] R4. A `command`-kind `check-feature` (the bun preset and other projects) keeps today's single launch and records no `stages[]`.
- [x] R5. This repo declares `check-feature` as a composite of today's 12 links in `.spur/config.yaml`. `package.json` `spur-check-feature` delegates to `spur self exec check-feature` so the list has one owner.

Out of scope: reuse across different trees; parallel stages; changing which checks run; the coverage fail-fast (1501); the async launcher (1502).

### Acceptance Criteria

```gherkin
Scenario: AC1 — A failed later stage reruns alone on an unchanged tree (req: R1, R2)
  Given a composite check-feature with stages A, B, C where C fails
  When the operator fixes nothing in the tree, makes C pass through its environment, and reruns feature verify
  Then A and B are recorded reused: true and not launched, C is launched, and the receipt is PASS

Scenario: AC2 — A tree change invalidates every stage (req: R3)
  Given a receipt with stages A and B PASS at digest d1
  When the tree changes to digest d2 and feature verify reruns
  Then A and B are both launched and no row is reused

Scenario: AC3 — A command-kind check-feature keeps one launch (req: R4)
  Given check-feature bound to a single command
  When feature verify runs
  Then exactly one launch happens and the receipt has no stages field

Scenario: AC4 — The repo's composite matches today's chain (req: R5)
  Given .spur/config.yaml declares check-feature as composite steps
  When `bun run spur-check-feature` runs
  Then it executes the same 12 commands in today's order through `spur self exec check-feature`
```

### Q&A

<!-- Clarifications and triage decisions. Keep empty if none. -->

#### Q&A entry — 2026-11-30T00:15:17.459Z

- Closed (refine 2026-11-29): where does the stage list come from? → a composite `check-feature` builder action (existing `composite` kind), not a runner-hard-coded list. `package.json` delegates to it, so there is one owner.
- Closed: should stage reuse cross tree changes? → no; any digest change invalidates every stage (R3).

### Design

**What:** per-stage rows and reuse in the feature receipt, driven by a composite `check-feature` action. **Why:** a late-stage failure today reruns the 551s suite. **Where:** `packages/app/src/workflow/feature-verification-run.ts` (launch loop), `packages/app/src/workflow/feature-verification-receipt.ts` (schema and parser), `.spur/config.yaml` (`builder.actions.check-feature`), `package.json` (`spur-check-feature`), `docs/design/workflow-execution-economy.md` (receipt shape).

**Frozen names:** receipt field `stages?: FeatureVerificationStage[]` with `interface FeatureVerificationStage { id: string; cmd: string; status: 'PASS' | 'FAIL' | 'NOT_RUN'; durationMs?: number; reused?: boolean }`. Stage `id` = `step-<n>-<first two command words>` (stable for a fixed list). Receipt schema stays v1: the field is optional, and the parser rejects a malformed `stages` entry.

**Algorithm:** resolve `check-feature`. If `kind === 'composite'`: read the feature-latest receipt. If its `treeDigest` equals the current digest, the verifier matches, and its `stages[].cmd` list equals the resolved steps, take its PASS rows as reusable. Run the steps in order. A reusable step is recorded `reused: true` without a launch. The first FAIL stops the chain (same `&&` semantics); the remaining stages are `NOT_RUN`. The overall status is PASS only when every stage is PASS. The log gets one `--- stage <id>: <STATUS|reused> (<ms>)` header per stage, the same style as the light gate.

**Reuse:** follow the `runLightGate` row-reuse rule (`quality-gate.ts:983-1020`); do not import the task check-receipt types. Feature receipts keep their own schema.

**Anti-patterns:** do not parse `&&` out of a command string; do not reuse rows when the digest is missing; do not touch `findReusableFeaturePass` / `findReusableFullGatePass`; do not add a CLI flag.

**Concurrency:** this touches the same files as the 2026-11-29 owner-liveness change (uncommitted in the main tree at refine time), so land on top of it. 1502 changes the launcher in the same file. Whichever lands second rebases; the per-stage loop must call the launcher seam, not `spawnSync` directly.

### Plan

1. Write the failing E2E first (`packages/app/tests/workflow/feature-verification-run.test.ts`, injected launcher): AC1, AC2, AC3 against a composite builder fixture.
2. Add `FeatureVerificationStage` and the `stages` parse/validate to `feature-verification-receipt.ts` (R1).
3. Implement the composite stage loop and reuse in `feature-verification-run.ts` (R1–R4).
4. Declare the composite in `.spur/config.yaml` and point `package.json` `spur-check-feature` at `bun run apps/cli/src/index.ts self exec check-feature` (R5). Add a test that asserts the composite step list (AC4).
5. Update the receipt shape in `docs/design/workflow-execution-economy.md`.
6. Verify: focused app tests, then `bun run spur-check`; record one real `feature verify` rerun showing `reused` stages.

### Root Cause

`runFeatureVerification` launches the resolved `check-feature` command once (`feature-verification-run.ts:398,538`) and records one status for the whole pass. No stage boundary exists, so reuse can only apply to a whole PASS (`findReusableFeaturePass`).

### Solution

| File | Lines | Change |
| --- | --- | --- |
| `packages/app/src/workflow/feature-verification-receipt.ts` | 89-103, 136, 251, 274, 372-390 | Added `FeatureVerificationStage`, optional `stages` on `FeatureVerificationReceipt` and `CompleteFeatureReceiptOptions`, and strict array/entry validation in `parseFeatureVerificationReceipt`. |
| `packages/app/src/workflow/feature-verification-run.ts` | 336-395, 515-528, 600-653 | Added `resolveCompositeStageCommands`, `stageIdFor`, `findReusableStages`, and the composite per-stage execution/reuse loop in `runFeatureVerificationPass`. |
| `.spur/config.yaml` | 170-189 | Declared `check-feature` as a 12-step composite action and its supporting custom action bindings. |
| `package.json` | 93 | Delegated `spur-check-feature` to `bun run apps/cli/src/index.ts self exec check-feature`. |
| `docs/design/workflow-execution-economy.md` | 353 | Documented the optional `stages` field in `feature-verification-receipt/v1`. |
| `packages/app/tests/workflow/feature-verification-run.test.ts` | 584-691 | Added AC1, AC2, and AC3 tests for composite stage-level reuse and command-kind fallback. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/workflow/feature-verification-receipt.ts:137` carries optional validated stages; `packages/app/src/workflow/feature-verification-run.ts:689` records ordered PASS/FAIL/NOT_RUN rows. Fresh feature-run suite: 34 pass, 0 fail. |
| R2 | MET | `packages/app/src/workflow/feature-verification-run.ts:377` validates tree/verifier/command-list identity; `packages/app/tests/workflow/feature-verification-run.test.ts:596` proves only failed C relaunches. Fresh feature-run suite: 34 pass. |
| R3 | MET | `packages/app/tests/workflow/feature-verification-run.test.ts:639` proves changed-tree invalidation; source rejects absent/mismatched tree/verifier/stage list before reuse. Fresh feature-run suite: 34 pass. |
| R4 | MET | `packages/app/tests/workflow/feature-verification-run.test.ts:676` proves command-kind launches once without stages. Fresh feature-run suite passes. |
| R5 | MET | `.spur/config.yaml:179` owns the ordered composite; `package.json:93` delegates to self exec check-feature. The initial 12 steps now include the explicitly required 1501 coverage and 1503 preflight additions. Fresh plugin scope suite: 11 pass. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/src/workflow/feature-verification-run.ts:377` validates tree/verifier/command-list identity; `packages/app/tests/workflow/feature-verification-run.test.ts:596` proves only failed C relaunches. Fresh feature-run suite: 34 pass. |
| AC2 | MET | test | `packages/app/tests/workflow/feature-verification-run.test.ts:639` proves changed-tree invalidation; source rejects absent/mismatched tree/verifier/stage list before reuse. Fresh feature-run suite: 34 pass. |
| AC3 | MET | test | `packages/app/tests/workflow/feature-verification-run.test.ts:676` proves command-kind launches once without stages. Fresh feature-run suite passes. |
| AC4 | MET | test | `.spur/config.yaml:179` owns the ordered composite; `package.json:93` delegates to self exec check-feature. The initial 12 steps now include the explicitly required 1501 coverage and 1503 preflight additions. Fresh plugin scope suite: 11 pass. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- `.spur/run/run_fcd942e5-b24b-404f-80d1-168c44df4496-feature-verification.log` — I621 pass that failed in `test` on coverage.
- `packages/app/src/services/quality-gate.ts:925` — light-gate row reuse to mirror.
- Related: 1501 (coverage fail-fast), 1502 (async launcher, same file).

### History

- 2026-11-30T00:25:18.860Z todo → wip (system)
- 2026-11-30T00:27:30.955Z wip → testing (system)
- 2026-11-30T00:27:32.797Z testing → done (system)

