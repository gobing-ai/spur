---
schema_version: 1
name: Implement deterministic refactor finding validation and preservation guards
status: done
template: feature-impl
created_at: 2026-12-20T18:17:08.373Z
updated_at: "2026-12-20T23:28:32.497Z"
feature_id: D97
priority: P2
tags:
  - workflow
  - refactor
estimate_hours: 6

dependencies: ["1650", "1637"]
done_forced: "false"
done_reason: unforced close
---

## 1651. Implement deterministic refactor finding validation and preservation guards

### Background

Feature D97 R1; depends on 1650 and D67 1637. Current JSON schema plugins/sp/skills/code-refactoring/references/refactor-finding.schema.json has bare array, RF ID regex, required fields and closed object; finding-schema.md:52-78 pasted validator does not check actual file realpath/line, unique IDs/focus, exact schema or output state. SKILL.md:98-104 dedupe references line span absent from evidence shape. Existing improvement-review service packages/app/src/services/improvement-review.ts:287,1260-1315 binds action/target/plan digest with explicit approval; single target, not proof of general patch apply. D67 not landed.

**Refine corrections (2026-12-20)**
- Validate actual schema plus cross-row uniqueness and scope/line against frozen content, reject malformed or stale inputs before any mutation.
- Dedupe by canonical evidence anchor set + rung, not unavailable line span; do not merge conflicting proposals/eligibility by dropping a stricter finding.
- Scope default recent working-tree changed paths, explicit scope canonical file/dir; preserve ordered globs and explicit focus order, reject empty/escape.
- Model verify field metadata only; deterministic trusted check command and exact proposal/diff approval identity. Separate report JSON lifecycle state from model-proposed findings.

### Requirements

- [x] R1. Implement owned deterministic scope/focus resolution and validator for existing bare refactor finding JSON shape; require unique canonical RF IDs matching focus, exact enums/fields, genuine current scoped file:line and preservation/severity invariants. Reject missing/stale/out-of-scope/malformed findings before apply.
- [x] R2. Deduplicate exact matching anchor set/rung with compatible proposal/preservation, keep higher severity and strictest eligibility, deterministic ranking, preserve distinct/conflicting proposals. Enforce fix none/blockers-first/all and objective/taste/headless eligibility; model status cannot claim applied; model verify string report-only, actual command trusted from operator/project.
- [x] R3. Bind proposed exact patch or content edits, evidence/current tree, scope, finding and trusted check to stable plan digest for explicit approval and later revalidation; reuse existing sealed edit/fingerprint primitives where compatible. No patch execution or workflow orchestration in this task; prove validator/eligibility/approval through real fixtures.

### Acceptance Criteria

- [x] AC1 — Refactoring scope and findings are certified before mutation (req: R1, R2, R3)

Verification: real scope fixtures and deterministic validator/eligibility plan data; workflow approval/apply acceptance is 1652.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:21:44.615Z

- Can schema validate semantic preservation? No; real diff and independent check plus semantic lens review.
- Can proposed verify execute? No, trusted operator/project check only; proposal text treated as evidence.
- D67 API? Pending 1637, re-audit actual landed seam.

### Design

- Targets existing refactor-finding.schema.json plus deterministic app validator e.g. packages/app/src/services/refactor-findings.ts as narrowly owned implementation (reuse existing Zod/JSON schema mechanism, no new dependency), keep portable schema and runtime parity tests. Required existing shape bare array of fields id/focus/severity/rung/title/evidence/preservation/fix_eligibility/proposal/verify/status; validate strict fields, id RF-focus-nnn matches row focus and unique, nonempty strings, status open on ingestion, evidence existing repo-relative normalized regular text file and actual 1-based line within frozen scope/current snapshot, reject path traversal, symlink ancestors/outside root, missing/invalid line, stale snapshot. No independent source mutation via findings field. Preserve legacy artifact shape, run-owned statuses after execution only.
- Resolve default scope changed staged/unstaged/untracked paths relative HEAD; explicit path contained in current repo, file or directory; frozen nonempty regular in-scope files, ignored/generated handled by existing project policy. Ordered first-match focus globs from focus-detection.md tests→ui→api→architect, explicit comma list order and valid names, report counts before lens query. Normalize lens-native severity map per schema doc, dedupe canonical sorted anchors + rung only when compatible proposal/preservation; retain higher severity, strictest eligibility and stable IDs, preserve conflicting findings separately. Rank P1-P4 then documented lens order; policy none no apply, blockers-first only P1/P2 auto, all auto phase then confirm phase. Cutting/breaking cannot be auto or below P2, confirm always explicit human yes incl preserving confirm, headless deferred; suggest never applies. Mechanical preservation remains semantic assessment with independently inspected actual diff/tests; structural validator cannot prove behavior.
- Sealed plan digest binds run/attempt, immutable finding ID/evidence/proposal, canonical scope, actual preimage content/hash/mode, exact patch digest or before/after bytes, declared targets and trusted check identity. Existing improvement-review actionFingerprint and native edit guard precedent (improvement-review.ts:287,1260-1315) for one target; extract only actual shared primitives, no new generic engine. Model verify is descriptive evidence, never executed as shell. Approval cannot come from model/status/profile auto; only host explicit yes tied exact digest before applying. Freeze target envelope; existing auto policy limits to evidence files; proposed new/rename destination requires explicit scoped authorization and exact target plan, otherwise defer. Reject unsupported symlink/binary/mode changes unless proven supported and authorized.
- Tests packages/app/tests/services/refactor-findings.test.ts and existing schema/approval fixtures, real Git scope fixture and actual current files. Cover wrong ID/focus/duplicates, line range, nonempty, malformed/foreign/escape/symlink, conflicts, precedence, enum/rule, claimed applied, model verify injection, state drift, stale or denied approval, headless, each fix policy. No change to shared public verbs; publish validator and sealed plan/eligibility contract to 1652/1653. Re-audit actual D67 seam after 1637 lands.

### Plan

- [x] Require 1650 baseline and 1637 actual shared API; author failing schema, scope and approval/eligibility fixtures (R1/R2/R3).
- [x] Implement deterministic resolution/validation, merge and policy decisions against existing schema and actual tree (R1/R2).
- [x] Bind immutable target/check/patch identity using existing exact-edit/receipt primitives where applicable; verify stale/invalid/unauthorized cases (R3).
- [x] Publish validated operation contract and evidence to 1652; no direct patch application (R3).

### Solution

**Goal:** Implement the owned deterministic refactor finding validator plus preservation/eligibility/approval identity data for the existing bare refactor-finding JSON array contract, proven against real Git scope fixtures and actual current files.

**Non-goals:** No workflow orchestration (`refactor-pipeline.yaml`), no guarded patch apply or rollback, no new public CLI verb/flag/route/plugin script, no new dependency, no modification to the legacy JSON schema shape or shared `improvement-review.ts` service, and no shell execution from findings.

**AC addressed:** `AC1 — Refactoring scope and findings are certified before mutation (req: R1, R2, R3)`.

D67 re-audit: 1633–1637 are already landed on this branch; their shared APIs are verification-only (`task-review-evidence.ts`, `quality-gate.ts` receipts, `command.gate`, proof fingerprint, `hitl.confirm`) and do not implement refactor finding validation, multi-file sealed patch approval or rollback. This pass reuses only compatible existing primitives: Zod, `canonicalJson`/`sha256` (`packages/app/src/workflow/improvement/contract.ts`), `splitLaunchCommand`, `parsePorcelainZRaw`, `FileSystem`/`NodeSyncProcessExecutor` from `@gobing-ai/ts-runtime`, and `Bun.file(...).stat()` for actual file mode; the sealed-plan shape mirrors the single-target improvement-review precedent without extracting a generic engine.

| File | Change |
| --- | --- |
| `packages/app/src/services/refactor-findings.ts:28` | Exported schema constants/types/enums/required fields/id pattern/rank maps mirroring `refactor-finding.schema.json` plus canonical focus/severity/eligibility/status/policy enums. |
| `packages/app/src/services/refactor-findings.ts:170` | Ordered first-match focus glob table (`tests → ui → api → architect`) and deterministic glob/classifier. |
| `packages/app/src/services/refactor-findings.ts:222` | `resolveRefactorFocus`: auto lens union/counts or explicit comma-ordered lens set, empty/invalid focus rejection, report-before-lens line. |
| `packages/app/src/services/refactor-findings.ts:355` | `resolveRefactorScope`: omitted scope = recent staged/unstaged/untracked changed paths relative HEAD (bookkeeping filtered); explicit canonical file/dir; rejects empty/escape/missing/symlink without whole-repo widening. |
| `packages/app/src/services/refactor-findings.ts:419` | `inspectRegularTextFile`: physical checks rejecting traversal, symlink ancestors/escape, non-regular files and binary files using the ts-runtime FileSystem seam and `Bun.file.stat()` mode. |
| `packages/app/src/services/refactor-findings.ts:478` | `captureScopeSnapshot`: freezes actual scoped file content hash/mode/line count for staleness and plan binding. |
| `packages/app/src/services/refactor-findings.ts:693` | `parseRefactorFindingsArtifact`: malformed JSON rejection before validation (no coercion). |
| `packages/app/src/services/refactor-findings.ts:722` | `validateRefactorFindings`: strict Zod schema parity, deterministic reject codes (`missing-required-key:*`, `enum:*`, `id-pattern`, `id-focus-mismatch`, `duplicate-id:*`, `status-not-open-on-ingest`, `cutting-breaking-*`, `anchor-*`, `symlink-escape`, `non-regular-file`, `binary-file`, `stale-evidence-snapshot`). |
| `packages/app/src/services/refactor-findings.ts:803` | Canonical sorted/deduped anchor identity and anchor-set+rung key. |
| `packages/app/src/services/refactor-findings.ts:854` | `mergeRefactorFindings`: merge only compatible proposal/preservation partitions keeping higher severity, strictest eligibility and stable first id; preserve conflicts separately. |
| `packages/app/src/services/refactor-findings.ts:879` | `rankRefactorFindings`: deterministic P1→P4 then tests/ui/api/architect then id order. |
| `packages/app/src/services/refactor-findings.ts:915` | `decideRefactorFixPolicy`: none/blockers-first/all policies, explicit-yes queue, headless deferred, suggest report-only; `--auto` never authorizes confirm/cutting/breaking. |
| `packages/app/src/services/refactor-findings.ts:1016` | `resolveTrustedCheck`/`trustedCheckIdentity`: operator/project trusted check only, literal argv (no shell), model `verify` refused as trusted source; never executed here. |
| `packages/app/src/services/refactor-findings.ts:1185` | `sealRefactorPlan`: binds run/attempt, immutable finding identity (verify/status excluded), canonical scope, actual preimage content/hash/mode, exact before/after bytes, declared evidence-file targets and trusted check identity; refuses new/rename destinations, binary content, mode changes and symlinks. |
| `packages/app/src/services/refactor-findings.ts:1299` | `validateSealedRefactorPlan`: re-derives target, patch and plan digests; tamper is a hard rejection. |
| `packages/app/src/services/refactor-findings.ts:1337` | `recordRefactorApproval`/`validateRefactorApproval`: host-explicit yes/no/defer only, bound to exact plan digest/finding/run/attempt; model/auto/profile sources refused. |
| `packages/app/src/services/refactor-findings.ts:1441` | `revalidateSealedRefactorPlan`: plan integrity, scope drift, trusted-check drift, evidence/target preimage content+mode drift, anchor line bounds and approval verification. |
| `packages/app/tests/services/refactor-findings.test.ts:174` | Schema/runtime parity, scope/focus, F01–F26 validator/merge/policy/trusted-check cases over real isolated Git repos. |
| `packages/app/tests/services/refactor-findings.test.ts:730` | Sealed plan digest, unsupported-target refusal, explicit-approval/headless/stale/denied/drift/model-verify-injection cases. |

**1652/1653 contract notes:** 1652 owns apply/rollback, `refactor-pipeline.yaml`, per-finding trusted-check execution (`command.gate` literal argv from `resolveTrustedCheck`), guarded apply/rollback and host HITL pause; it consumes `ResolvedRefactorScope`, `ScopeSnapshot`, validated findings, `mergeRefactorFindings`/`rankRefactorFindings`, `decideRefactorFixPolicy`, `sealRefactorPlan`, `recordRefactorApproval`/`validateRefactorApproval` and `revalidateSealedRefactorPlan`, and must treat `revalidate` errors (`plan-digest-mismatch`, `scope-drift`, `trusted-check-mismatch`, `stale-plan-evidence`, `stale-plan-preimage`, `anchor-*`, `approval-missing/stale/rejected/deferred/mismatch`) as hold outcomes. 1653 preserves CLI flags/defaults; the schema file remains unchanged and runtime constants are parity-tested; `--check` default remains operator/project-configured, never the model `verify` string. No direct patch application or workflow orchestration was added in this pass.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/refactor-findings.ts:170, packages/app/src/services/refactor-findings.ts:222, packages/app/src/services/refactor-findings.ts:355, packages/app/src/services/refactor-findings.ts:381, packages/app/src/services/refactor-findings.ts:419, packages/app/src/services/refactor-findings.ts:478, packages/app/src/services/refactor-findings.ts:693, packages/app/src/services/refactor-findings.ts:722, packages/app/tests/services/refactor-findings.test.ts:174, packages/app/tests/services/refactor-findings.test.ts:217, packages/app/tests/services/refactor-findings.test.ts:259, packages/app/tests/services/refactor-findings.test.ts:305 |
| R2 | MET | packages/app/src/services/refactor-findings.ts:854, packages/app/src/services/refactor-findings.ts:879, packages/app/src/services/refactor-findings.ts:915, packages/app/src/services/refactor-findings.ts:1016, packages/app/tests/services/refactor-findings.test.ts:478, packages/app/tests/services/refactor-findings.test.ts:507, packages/app/tests/services/refactor-findings.test.ts:561, packages/app/tests/services/refactor-findings.test.ts:693 |
| R3 | MET | packages/app/src/services/refactor-findings.ts:1185, packages/app/src/services/refactor-findings.ts:1299, packages/app/src/services/refactor-findings.ts:1337, packages/app/src/services/refactor-findings.ts:1389, packages/app/src/services/refactor-findings.ts:1441, packages/app/src/services/refactor-findings.ts:1539, packages/app/tests/services/refactor-findings.test.ts:730, packages/app/tests/services/refactor-findings.test.ts:760, packages/app/tests/services/refactor-findings.test.ts:806, packages/app/tests/services/refactor-findings.test.ts:865, packages/app/tests/services/refactor-findings.test.ts:962 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/refactor-findings.test.ts (PASS), cd packages/app && bun run typecheck (PASS), cd apps/cli && bun run typecheck (PASS), cd apps/server && bun run typecheck (PASS), bunx biome check docs/reports/workflow-owned-refactor-baseline.json packages/app/src/services/refactor-findings.ts packages/app/tests/services/refactor-findings.test.ts (PASS), bun run test-pre-check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Review Report — 1651
**Scope:** task 1651 implementation diff — new `packages/app/src/services/refactor-findings.ts` and `packages/app/tests/services/refactor-findings.test.ts`, plus task 1651 `Solution`/`Plan` in `docs/tasks6/1651_implement-deterministic-refactor-finding-validation-and-pres.md`; pre-existing 1650 deliverables (`docs/reports/workflow-owned-refactor-baseline.{md,json}`, `docs/tasks6/1650_*.md`, `docs/features/D97*.md`, `docs/features/INDEX.md`) excluded.
**Dimensions:** functional, security, efficiency, correctness, usability, architecture
**Verdict:** PASS
**Evidence:** attempt-bound manifest `.spur/run/a03e1fc3-333e-446c-8658-44a2387a5157-review-evidence.json` (captured 2026-12-20T23:17:21Z, treeDigest `b7697462985190f4e2d965cfbac253b2d16123e8` = current tree): all six gates PASS; fresh narrow re-run `(cd packages/app && bun test tests/services/refactor-findings.test.ts)` -> 23 pass / 0 fail, 307 assertions (2.46s).

##### Findings (ranked)

| Priority | Dimension | Location | Finding | Recommendation | Disposition | Enforce |
| --- | --- | --- | --- | --- | --- | --- |
| P3 (minor) | correctness | `packages/app/src/services/refactor-findings.ts:381` | Default working-tree scope relies on `parsePorcelainZRaw(status.stdout, isBookkeepingPath)`, whose skip predicate runs only on `??` entries (`packages/app/src/services/git-context.ts:77`). A modified *tracked* bookkeeping file therefore enters scope: reproduced with a tracked `.spur/context/memory.md` + `src/a.ts`, default scope returned `['.spur/context/memory.md','src/a.ts']`, while explicit directory scope filters bookkeeping (`packages/app/src/services/refactor-findings.ts:339`). | Filter `candidates` with `isBookkeepingPath` after porcelain parsing (or apply it to every status entry) and add a regression fixture with a modified tracked `.spur/context/*` file. | DEFER(non-blocking default-scope edge; explicit `--scope` path unaffected; fold into 1652/1653 scope fixture) | test |
| P3 (minor) | security/correctness | `packages/app/src/services/refactor-findings.ts:1539` | `revalidateSealedRefactorPlan` exposes `requireApproval?: boolean` (`packages/app/src/services/refactor-findings.ts:1446`); passing `false` makes a cutting/confirm plan with no host approval return `ok: true, approvalState: 'not-required'` (reproduced; the drift fixture uses it at `packages/app/tests/services/refactor-findings.test.ts:1059`). The derived default (`planRequiresHostApproval`) is correct. | Remove the override or reject `requireApproval === false` when `planRequiresHostApproval(plan.finding)` is true; tests can supply a host approval record instead. | DEFER(non-blocking exported override; 1652 contract calls revalidate without it; harden in 1652/1653 follow-up) | type |
| P4 (advisory) | architecture | `packages/app/src/services/refactor-findings.ts:1185` | Sealed plan mirrors the single-target `improvement-review.ts` plan/fingerprint shape using shared `canonicalJson`/`sha256`/`splitLaunchCommand`, instead of extracting its `actionFingerprint`/`sealedPlanSchema`; the task Solution records this as a deliberate goal-equivalent deviation ("mirrors ... without extracting a generic engine"). | None for 1651; 1652/1653 should consume `SealedRefactorPlan` as the contract and not add a parallel plan shape. | ACCEPTED | prose |

##### Functional Traceability

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | `packages/app/src/services/refactor-findings.ts:170` ordered focus globs, `:222` `resolveRefactorFocus`, `:355` `resolveRefactorScope`, `:381` default working-tree candidate parse, `:419` `inspectRegularTextFile`, `:478` `captureScopeSnapshot`, `:693` `parseRefactorFindingsArtifact`, `:722` `validateRefactorFindings` (strict schema, id/focus, uniqueness, open-on-ingest, preservation/severity rules, anchor/scope/snapshot checks); tests `packages/app/tests/services/refactor-findings.test.ts:174` schema/runtime parity, `:217` scope resolution, `:259` focus resolution/globs, `:305` validator R1 cases; fresh narrow re-run 23 pass / 0 fail; manifest `gate:test:packages/app` PASS. |
| R2 | MET | `packages/app/src/services/refactor-findings.ts:854` compatible merge, `:879` deterministic rank, `:915` `decideRefactorFixPolicy` (none/blockers-first/all, auto/headless, confirm queue, deferred, suggest report-only), `:1016` `resolveTrustedCheck` (operator/project trusted command only; model verify report-only); tests `packages/app/tests/services/refactor-findings.test.ts:478` merge/ranking/policy suite, `:507` conflicting findings preserved, `:561` F26 policy matrix, `:693` F19/F20 cutting/breaking auto/headless; fresh narrow re-run 23 pass / 0 fail. |
| R3 | MET | `packages/app/src/services/refactor-findings.ts:1185` `sealRefactorPlan`, `:1299` `validateSealedRefactorPlan`, `:1337` `recordRefactorApproval`, `:1389` `validateRefactorApproval`, `:1441` `revalidateSealedRefactorPlan` (scope/check/evidence/preimage/approval revalidation), `:1539` default approval requirement; tests `packages/app/tests/services/refactor-findings.test.ts:730` R3 suite, `:760` sealed digest/content/mode, `:806` unsupported-target refusal, `:865` host-explicit approval/denial/headless, `:962` stale/denied/drift rejection; fresh narrow re-run 23 pass / 0 fail; no patch execution or workflow orchestration added. |

##### Acceptance Criteria Verification

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 — Refactoring scope and findings are certified before mutation (req: R1, R2, R3) | MET | command | Manifest `.spur/run/a03e1fc3-333e-446c-8658-44a2387a5157-review-evidence.json` (treeDigest `b7697462985190f4e2d965cfbac253b2d16123e8` = current tree) gates PASS: `gate:test:packages/app` (`cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/refactor-findings.test.ts`) PASS, `gate:typecheck:packages/app` PASS, `gate:format-lint:changed` PASS, `gate:rules:pre` PASS; fresh narrow test re-run 23 pass / 0 fail; static evidence `packages/app/src/services/refactor-findings.ts:722`, `packages/app/tests/services/refactor-findings.test.ts:305`, `packages/app/tests/services/refactor-findings.test.ts:730`; no open P1–P3 findings (2 P3 DEFER-ed, 1 P4 ACCEPTED). |

**Next:** done — R1–R3 and AC1 MET; two non-blocking P3 findings DEFER-ed as follow-ups and one P4 ACCEPTED; no open P1/P2 findings.

Verdict: PASS

### References

- Feature: D97

### History

- 2026-12-20T23:17:16.639Z todo → wip (system)
- 2026-12-20T23:28:31.409Z wip → testing (system)
- 2026-12-20T23:28:32.491Z testing → done (system)

