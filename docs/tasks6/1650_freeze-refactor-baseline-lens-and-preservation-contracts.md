---
schema_version: 1
name: Freeze refactor baseline, lens and preservation contracts
status: done
template: feature-impl
created_at: 2026-12-20T18:17:08.368Z
updated_at: "2026-12-20T22:54:11.428Z"
feature_id: D97
priority: P2
tags:
  - workflow
  - refactor
estimate_hours: 4

done_forced: "false"
done_reason: unforced close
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

- [x] R1. Freeze current command flag/default scope/focus, ordered glob precedence, fix policies and objective/taste/headless rules, green/red baseline, finding schema/severity/eligibility, artifact shape and actual existing legacy gaps.
- [x] R2. Pin reproducible isolated real Git fixture cases for report-only, malformed/duplicate/foreign/stale/out-of-scope ID/anchor, symlink scope, trusted check vs model verify string, exact approval, red baseline, same-file prior/staged edits, apply failure/rollback and interrupted drift. Capture actual legacy invocation outcomes, model/check counts, elapsed and available cost.
- [x] R3. Publish reusable validator, proof, approval and scope/rollback seam map (D67 pending); record pinned baseline and fixture oracle for 1651–1654. No feature implementation in this task.

### Acceptance Criteria

- [x] AC1 — Legacy dev-refactor behavior and baseline are frozen before migration (req: R1, R2, R3)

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

- [x] Pin current direct command/skill and installed provenance; trace lens, schema, policy and actual approval/rollback callers (R1/R3).
- [x] Author independent real Git and malformed evidence fixture oracle before change (R1/R2).
- [x] Execute legacy command on isolated matched fixtures, capture actual outcomes/counts/cost available (R2).
- [x] Publish baseline and source-backed operation/gap map, distinguish pending D67 API (R3).

### Solution

**Goal:** Freeze the legacy `/sp:dev-refactor` command/skill/schema/policy contract, an independent real-Git fixture oracle, actual executed deterministic and model-driven legacy observations and a verified source-anchored seam map before D97 migration.
**Non-goals:** No production code, workflow, skill, command, plugin, public verb/flag, or tracked test outside `docs/reports/` changes; no feature implementation (validator/workflow belong to 1651/1652); D67 implementation untouched.
**AC addressed:** `AC1 — Legacy dev-refactor behavior and baseline are frozen before migration (req: R1, R2, R3)`.

| File | Change |
| --- | --- |
| `docs/reports/workflow-owned-refactor-baseline.md:1` | Durable baseline report: pinned provenance, R1 frozen-behaviour table with source anchors, G1–G18 legacy gaps, expected-vs-observed F01–F27 matrix, executed deterministic observations (§3.1), actual n=3 model observation table with honest variance/unexercised notes (§4), R3 seam map, 1651–1654 notes, reproducibility. |
| `docs/reports/workflow-owned-refactor-baseline.json:1` | Durable machine-readable baseline: provenance/source digests, frozenBehaviour, legacyGaps, full fixtureOracle inputs/F01–F27 expected outcomes/observed legacy results, deterministic observations plus observations.legacyModelDriven with the 3 actual model runs (runs, paths, elapsed wall/internal + p50, modelCalls, checks, findings, edits, fixture hashes, null tokens/cost reasons), verified seamMap, downstreamNotes, repro/digests. |
| `.spur/run/D97-baseline/fixture-inputs.json:1` | Scratch mirror of fixture definitions/expected oracle and real-Git repo snapshots (gitignored ADR-131; durable copy embedded in JSON report). |
| `.spur/run/D97-baseline/actual-outputs.json:1` | Scratch mirror of executed deterministic legacy structural-check results (27 fixtures + 3 healthy samples), trusted-check/rollback probes, static contract samples and repo state hashes. |
| `.spur/run/D97-baseline/legacy-snippet.txt:1` | Verbatim extracted legacy `bun -e` structural check from `finding-schema.md:47-70` used for deterministic and model-observation findings validation. |
| `.spur/run/D97-baseline/replay-fixtures.mjs:1` | Scratch-only deterministic fixture builder/observer: builds real Git repos, writes findings fixtures, executes legacy snippet/check probes, records outputs/digests. |
| `.spur/run/D97-baseline/digests.json:1` | Scratch digest index for snippet, fixture inputs, actual outputs and findings files. |
| `.spur/run/D97-baseline/fixtures/findings/F01.findings.json:1` | Scratch findings fixtures F01–F27 (representative row; all 27 files mirrored under `.spur/run/D97-baseline/fixtures/findings/`). |
| `.spur/run/D97-baseline/fixtures/finding-apply-fail.patch:1` | Scratch finding patch used by deterministic apply-fail/rollback feasibility probe (baseline PASS → post-apply FAIL → restored recheck PASS). |
| `.spur/run/D97-baseline/fixtures/outside-secret.ts:1` | Scratch outside-repo target proving `src/link.ts` symlink escape in `git-symlink-escape` fixture. |
| `.spur/run/D97-baseline/legacy-observations/run-1/observation.json:1` | Scratch model observation mirror for run-1/run-2/run-3 (`observation.json`/`.md` + fixture repo `.spur/run/*-refactor-{findings.json,report.md}`), integrated into report §4 and JSON `observations.legacyModelDriven` + `digests.legacyModelObservations`. |

**Model-observation note (Plan step 3):** The model-driven legacy direct invocation was executed as three native-subagent observations on isolated real-Git fixture copies (default flags: `--focus auto --fix none --check bun check.mjs --agent inline`, interactive, `--auto` off). All three resolved `src/sum.ts`, `architect` lens, 0 edits, 1 baseline check + 1 structural check each, tracked `MM src/sum.ts` and index unchanged; findings varied 2/1/2 and classification varied (legacyValue preserving/P4 vs cutting/P2). Apply/rollback/taste approval remained unexercised because `--fix none` is report-only; deterministic oracle pins those paths. Elapsed wall p50 327000 ms (n=3; orchestrator child wall ~337s/327s/292s); internal observation totals 139549/128255/235000 ms (different boundaries); tokens/cost `null` (no telemetry).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/reports/workflow-owned-refactor-baseline.md:24, docs/reports/workflow-owned-refactor-baseline.md:40, docs/reports/workflow-owned-refactor-baseline.md:65, docs/reports/workflow-owned-refactor-baseline.json:9, docs/reports/workflow-owned-refactor-baseline.json:75, docs/reports/workflow-owned-refactor-baseline.json:179, docs/reports/workflow-owned-refactor-baseline.json:231 |
| R2 | MET | docs/reports/workflow-owned-refactor-baseline.md:83, docs/reports/workflow-owned-refactor-baseline.md:92, docs/reports/workflow-owned-refactor-baseline.md:118, docs/reports/workflow-owned-refactor-baseline.md:120, docs/reports/workflow-owned-refactor-baseline.md:143, docs/reports/workflow-owned-refactor-baseline.json:289, docs/reports/workflow-owned-refactor-baseline.json:1973 |
| R3 | MET | docs/reports/workflow-owned-refactor-baseline.md:209, docs/reports/workflow-owned-refactor-baseline.md:225, docs/reports/workflow-owned-refactor-baseline.md:234, docs/reports/workflow-owned-refactor-baseline.json:2704, docs/reports/workflow-owned-refactor-baseline.json:2777, docs/reports/workflow-owned-refactor-baseline.json:2790 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | bunx biome check docs/reports/workflow-owned-refactor-baseline.json (PASS), bun run test-pre-check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

#### Review Report — 1650
**Scope:** task 1650 working tree (modified `docs/tasks6/1650_freeze-refactor-baseline-lens-and-preservation-contracts.md` via CLI; new `docs/reports/workflow-owned-refactor-baseline.md` and `docs/reports/workflow-owned-refactor-baseline.json`; gitignored scratch mirror `.spur/run/D97-baseline/**`)
**Dimensions:** functional, security, efficiency, correctness, usability, architecture
**Verdict:** PASS

##### Findings (ranked)

| Priority | Dimension | Location | Finding | Recommendation | Disposition | Enforce |
| --- | --- | --- | --- | --- | --- | --- |
| P3 (minor) | correctness | `docs/reports/workflow-owned-refactor-baseline.md:225`, `docs/reports/workflow-owned-refactor-baseline.json:2777` | Stale seam anchor `packages/app/src/workflow/host-executor.ts:204` (file has 173 lines) in the receipt/host primitives seam row. | Fixed in remediation: both owner cells now cite `host-executor.ts:25,144`; this attempt verified `packages/app/src/workflow/host-executor.ts:25` is `selectsHostExecutor` and `:144` is `attachHostPause`. | RESOLVED (remediation + attempt-2 verification) | rule |
| P3 (minor) | correctness | `docs/reports/workflow-owned-refactor-baseline.json:231` | Legacy gap G9 `source` cited `finding-schema.md:83` (file has 74 lines). | Fixed in remediation: source now reads `finding-schema.md:23; docs/design/dev-refactor-command.md:83; observed F17`; verified `plugins/sp/skills/code-refactoring/references/finding-schema.md:23` is the `verify` field row and `docs/design/dev-refactor-command.md:83` exists. | RESOLVED (remediation + attempt-2 verification) | rule |
| P3 (minor) | functional/docs | `docs/reports/workflow-owned-refactor-baseline.md:24` | Provenance labelled base commit `5172f7d5…` as `(main)` (`main` is `57c2c463ea`, 6 commits ahead). | Fixed in remediation: row pins `5172f7d5ead4…` from `.spur/run/1650-base.sha` on `sp/runall-d97-59aa` HEAD and notes `main` advanced to `57c2c463ea` (6 commits ahead); verified with `git show-ref` and `git rev-list --count 5172f7d5…main` = 6. | RESOLVED (remediation + attempt-2 verification) | prose |
| P4 (advisory) | reproducibility | `docs/reports/workflow-owned-refactor-baseline.md:138`, `docs/reports/workflow-owned-refactor-baseline.json:2359` | Staged index blob carries two digests (`indexSumSha256` hashes trimmed stdout, `fileHashesSha256` hashes raw blob bytes). | Documented in the §3.1 digest convention note and JSON `repoSnapshotDigestConvention`; no action for 1650. | ACCEPTED | prose |
| P4 (advisory) | architecture/design | `docs/reports/workflow-owned-refactor-baseline.md:32`, `docs/reports/workflow-owned-refactor-baseline.json:21` | Design asked to pin a temporary legacy installed adapter/CLI version; baseline pins the source-local plugin and CLI `0.4.72` and records that no installed adapter was created. | None for 1650; 1653 owns installed-adapter parity. | ACCEPTED | prose |

##### Functional Traceability

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | `docs/reports/workflow-owned-refactor-baseline.md:24` (provenance pinned to `.spur/run/1650-base.sha` = branch `sp/runall-d97-59aa` HEAD `5172f7d5ead4…`; `main` 6 commits ahead at `57c2c463ea`), `docs/reports/workflow-owned-refactor-baseline.md:40` (17 frozen-behaviour rows + source anchors), `docs/reports/workflow-owned-refactor-baseline.md:65` (gaps G1–G18 summary), `docs/reports/workflow-owned-refactor-baseline.json:9` (`provenance`), `docs/reports/workflow-owned-refactor-baseline.json:75` (`frozenBehaviour`), `docs/reports/workflow-owned-refactor-baseline.json:179` (`legacyGaps`), `docs/reports/workflow-owned-refactor-baseline.json:231` (G9 source fixed); fresh checks: 15/15 `provenance.sourceDigests` sha256 match current files; anchor sweep over both reports found 0 out-of-range/missing of 237 `path:line` refs. |
| R2 | MET | `docs/reports/workflow-owned-refactor-baseline.md:83` F01–F27 expected oracle, `docs/reports/workflow-owned-refactor-baseline.md:92` F01, `docs/reports/workflow-owned-refactor-baseline.md:118` F27, `docs/reports/workflow-owned-refactor-baseline.md:120` §3.1 deterministic observations, `docs/reports/workflow-owned-refactor-baseline.md:143` §4 n=3 model observations; JSON `docs/reports/workflow-owned-refactor-baseline.json:289` (`fixtureOracle`), `docs/reports/workflow-owned-refactor-baseline.json:1973` (`observations`). Re-run this attempt: legacy snippet over 27 findings fixtures → 23 accept / 4 reject (only F02,F03,F09,F10); 3 observation repos each `MM src/sum.ts`, HEAD `7526169bde`, index sha256 prefix `894ff099`, `editsApplied=0`, statuses open, tokens/cost `null`. |
| R3 | MET | `docs/reports/workflow-owned-refactor-baseline.md:209` 12-row source-anchored seam map, `docs/reports/workflow-owned-refactor-baseline.md:225` fixed receipt/host row, `docs/reports/workflow-owned-refactor-baseline.md:234` downstream notes 1651–1654; JSON `docs/reports/workflow-owned-refactor-baseline.json:2704` (`seamMap`), `docs/reports/workflow-owned-refactor-baseline.json:2777` fixed owner cell, `docs/reports/workflow-owned-refactor-baseline.json:2790` (`downstreamNotes`). Fixed anchors verified in source: `packages/app/src/workflow/host-executor.ts:25` `selectsHostExecutor`, `packages/app/src/workflow/host-executor.ts:144` `attachHostPause`, `packages/app/src/workflow/decision-hitl-responder.ts:204` `hostHitlPause`; no feature implementation in the change. |

##### Acceptance Criteria Verification

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 — Legacy dev-refactor behavior and baseline are frozen before migration (req: R1, R2, R3) | MET | command | Manifest gates PASS (`.spur/run/70d1f74e-70ee-41fd-b7f1-39b2454cb92f-review-evidence.json`, captured 2026-12-20T22:45:46Z, treeDigest `d0e9350e1a197beb4e8d4f81bc50f4efec011e8f` = current tree): `gate:format-lint:changed` (`bunx biome check docs/reports/workflow-owned-refactor-baseline.json`) PASS — re-run this attempt exit 0; `gate:rules:pre` (`bun run test-pre-check`) PASS. Static deliverable evidence in R1–R3 rows (`docs/reports/workflow-owned-refactor-baseline.md:40`, `:83`, `:225`; `docs/reports/workflow-owned-refactor-baseline.json:231`, `:2777`); no open P1–P3 findings. |

**Next:** done — all prior P1–P3 findings RESOLVED and verified; P4 advisories ACCEPTED.

### References

- Feature: D97

### History

- 2026-12-20T22:23:36.275Z todo → wip (system)
- 2026-12-20T22:54:09.454Z wip → testing (system)
- 2026-12-20T22:54:11.422Z testing → done (system)

