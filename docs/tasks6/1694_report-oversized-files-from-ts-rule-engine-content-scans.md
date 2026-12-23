---
schema_version: 1
name: Report oversized files from ts-rule-engine content scans
status: done
template: feature-impl
created_at: 2026-12-23T06:05:37.522Z
updated_at: "2026-12-23T19:14:23.937Z"
feature_id: C5
priority: P1
tags:
  - rules
  - security
  - upstream
estimate_hours: 4

done_forced: "false"
done_reason: unforced close
---

## 1694. Report oversized files from ts-rule-engine content scans

### Background

`scanFiles` in `@gobing-ai/ts-rule-engine` skips any file over 2,000,000 bytes with a bare `continue`. A `secrets-scanner` rule therefore passes on content it never read: a token after 1.15 MB is found, the same token in a 3.15 MB file gives no finding and exit 0. ts-libs task 0060 R15 asked for "skip + diagnostic"; only the skip shipped, and `file-discovery.test.ts` asserts the silence.

**The code is in the sibling repository `/Users/robin/xprojects/ts-libs`, package `packages/rule-engine`.** Follow that repository's `AGENTS.md` and gate. Run this task from a session in ts-libs, not with `/sp:dev-run` from spur-new: the pipeline gate checks the repository it runs in, so it would not test this change. No Spur file changes here. The release is cut by the operator; "Adopt the reporting rule engine and exclude oversized generated files" needs it.

Covers feature scenarios R9 and R10. Contract: `docs/design/change-set-secret-scan.md`. See §3.6.

### Requirements

- [x] R1. `scanFiles` returns the scanned files and the files skipped for size, with path and size.
- [x] R2. `secrets-scanner` reports each skipped in-scope file as a `kind: 'error'` finding at rule severity, so a consumer cannot read the run as clean.
- [x] R3. `regex`, `hedge-phrases`, `tsdoc-export`, `forbidden-import` and `import-boundary` report each skipped in-scope file once, at severity `info`.
- [x] R4. Each finding has code `scan:oversized`, the file path, no line, and a message with the file size and the cap.
- [x] R5. The cap, evaluator configuration, finding schema and results for files under the cap are unchanged.

### Acceptance Criteria

- [x] AC1 — A secret scan reports an oversized file instead of passing it silently (req: R1, R2, R4)
- [x] AC2 — Other content rules disclose oversized files without failing (req: R1, R3, R4, R5)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Contract: `docs/design/change-set-secret-scan.md`. §3.6.

**Chosen:** return skipped files from `scanFiles` and let each evaluator report them. **Rejected:** a logger warning (JSON consumers and exit codes never see it); streaming (the `FileSystem` port reads whole files and whole-content evaluators cannot stream); raising the cap (moves the blind spot and drops the memory bound).

```ts
export interface SkippedFile { readonly file: string; readonly size: number }
export interface ScanResult { readonly files: ScannedFile[]; readonly skipped: SkippedFile[] }
```

- `src/evaluators/file-discovery.ts`: cap at line 68, skip at line 114. `scanFiles` is not exported from `src/index.ts`, so its return shape is free to change.
- One shared helper builds the findings. `createFinding` (`src/types.ts:218`) takes severity from the rule and does not accept an override, so set `severity: 'info'` on its result.
- `forbidden-import` has two configuration forms, each with its own `scanFiles` call: report from both.
- `import-boundary` scans everything and applies each boundary's scope afterwards: filter skipped files by those scopes too, once per file.
- Severity split: a secrets rule claims absence, so an unread file is a failed evaluation. The other rules are style and structure checks where generated bundles are common, and an error there would break consumers for no safety gain.

**Compatibility:** a project whose secrets rule covers an oversized file starts failing until it excludes or shrinks the file. State this in the release notes.

### Plan

1. [x] In ts-libs, change the silence assertion in `tests/evaluators/file-discovery.test.ts` to expect the skipped entry; add a failing `secrets-scanner` case with a token in an oversized file.
2. [x] Change `scanFiles`, add the helper, and update all seven call sites.
3. [x] Add one oversized case per evaluator, including an `import-boundary` file outside every scope (no finding) and both `forbidden-import` configuration forms.
4. [x] Document the cap and the `scan:oversized` finding in `packages/rule-engine/README.md`, with the compatibility note for the release.
5. [x] Acceptance proof for AC1–AC2: in ts-libs run `bun test packages/rule-engine`, then `bun run spur-check` and `bun run build`. Evidence is the passing output naming the oversized cases.
6. [x] Published as @gobing-ai/ts-rule-engine 0.9.8 (upstream release commit 06fd2621, GitHub Actions run 51414481416; npm exact version lookup PASS).

### Solution

**Goal:** every content evaluator reports files that `scanFiles` skips over the 2,000,000-byte cap as `scan:oversized` findings instead of passing silently. **Non-goals:** no release cut or publish (operator-run), no cap/config/schema change, no results change for under-cap files. **ACs:** AC1, AC2.

#### Change map (ts-libs `packages/rule-engine`)

| File | Change |
| --- | --- |
| Evidence: @gobing-ai/ts-rule-engine `src/evaluators/file-discovery.ts` line 63 | ts-libs packages/rule-engine/src/evaluators/file-discovery.ts — `SkippedFile` + `ScanResult` types, exported `MAX_SCANNED_FILE_BYTES` (unchanged 2_000_000), `scanFiles` returns `{ files, skipped }` with path and size for over-cap files (lines 64-84, 121-138). |
| Evidence: @gobing-ai/ts-rule-engine `src/evaluators/oversized-file-findings.ts` line 29 | ts-libs packages/rule-engine/src/evaluators/oversized-file-findings.ts — new shared `oversizedFileFindings(rule, skipped, { severity, kind? })`: one `scan:oversized` finding per skipped file with `filePath`, no `line`, message naming size and cap; applies the requested severity override on `createFinding`'s inherited rule severity. |
| Evidence: @gobing-ai/ts-rule-engine `src/evaluators/file-utils.ts` line 22 | ts-libs packages/rule-engine/src/evaluators/file-utils.ts — barrel re-exports `MAX_SCANNED_FILE_BYTES`, `ScanResult`, `SkippedFile` beside `scanFiles`. |
| Evidence: @gobing-ai/ts-rule-engine `src/evaluators/secrets-scanner-evaluator.ts` line 75 | ts-libs packages/rule-engine/src/evaluators/secrets-scanner-evaluator.ts — reports each skipped in-scope file at rule severity with `kind: 'error'` (R2). |
| Evidence: @gobing-ai/ts-rule-engine `src/evaluators/regex-evaluator.ts` line 44 | ts-libs packages/rule-engine/src/evaluators/regex-evaluator.ts — reports skipped in-scope files at severity `info` (R3). |
| Evidence: @gobing-ai/ts-rule-engine `src/evaluators/hedge-phrases-evaluator.ts` line 62 | ts-libs packages/rule-engine/src/evaluators/hedge-phrases-evaluator.ts — reports skipped in-scope files at severity `info` (R3). |
| Evidence: @gobing-ai/ts-rule-engine `src/evaluators/tsdoc-export-evaluator.ts` line 68 | ts-libs packages/rule-engine/src/evaluators/tsdoc-export-evaluator.ts — reports skipped in-scope files at severity `info` (R3). |
| Evidence: @gobing-ai/ts-rule-engine `src/evaluators/forbidden-import-evaluator.ts` line 68 | ts-libs packages/rule-engine/src/evaluators/forbidden-import-evaluator.ts — simple form (line 68) and structured form (line 111) each report skipped in-scope files at severity `info` (R3). |
| Evidence: @gobing-ai/ts-rule-engine `src/evaluators/import-boundary-evaluator.ts` line 38 | ts-libs packages/rule-engine/src/evaluators/import-boundary-evaluator.ts — explicit constructor for function coverage; per-boundary scope filter reports skipped files at severity `info` once per file (lines 59-71) (R3). |
| Evidence: @gobing-ai/ts-rule-engine `README.md` line 396 | ts-libs packages/rule-engine/README.md — documents the 2,000,000-byte cap, the `scan:oversized` finding, the secrets-error vs info split, and the release compatibility note. |
| Evidence: @gobing-ai/ts-rule-engine `tests/evaluators/file-discovery.test.ts` line 81 | ts-libs packages/rule-engine/tests/evaluators/file-discovery.test.ts — callers use `{ files }`; cap test now asserts `skipped` carries `{ file: 'huge.ts', size: 2_000_001 }`. |
| Evidence: @gobing-ai/ts-rule-engine `tests/evaluators/oversized-file-findings.test.ts` line 1 | ts-libs packages/rule-engine/tests/evaluators/oversized-file-findings.test.ts — new direct helper coverage: empty input, `scan:oversized` shape/no-line/message size+cap, severity+kind overrides. |
| Evidence: @gobing-ai/ts-rule-engine `tests/evaluators/secrets-scanner-evaluator.test.ts` line 101 | ts-libs packages/rule-engine/tests/evaluators/secrets-scanner-evaluator.test.ts — token hidden in a 2,000,031-byte file yields one `kind: 'error'` `scan:oversized` finding at rule severity (warning rule yields warning) instead of a silent pass (AC1). |
| Evidence: @gobing-ai/ts-rule-engine `tests/evaluators/regex-evaluator.test.ts` line 68 | ts-libs packages/rule-engine/tests/evaluators/regex-evaluator.test.ts — oversized in-scope file yields one `info` `scan:oversized` finding, no violating-line findings. |
| Evidence: @gobing-ai/ts-rule-engine `tests/evaluators/hedge-phrases-evaluator.test.ts` line 107 | ts-libs packages/rule-engine/tests/evaluators/hedge-phrases-evaluator.test.ts — oversized in-scope markdown file disclosed at `info` even under a warning rule. |
| Evidence: @gobing-ai/ts-rule-engine `tests/evaluators/tsdoc-export-evaluator.test.ts` line 209 | ts-libs packages/rule-engine/tests/evaluators/tsdoc-export-evaluator.test.ts — oversized in-scope `.ts` file disclosed at `info`. |
| Evidence: @gobing-ai/ts-rule-engine `tests/evaluators/forbidden-import-evaluator.test.ts` line 95 | ts-libs packages/rule-engine/tests/evaluators/forbidden-import-evaluator.test.ts — both simple (line 95) and structured (line 118) config forms disclose oversized files at `info`. |
| Evidence: @gobing-ai/ts-rule-engine `tests/evaluators/import-boundary-evaluator.test.ts` line 196 | ts-libs packages/rule-engine/tests/evaluators/import-boundary-evaluator.test.ts — overlapping boundaries report an oversized file once (line 196); an oversized file outside every boundary scope yields no finding (line 227). |

#### Acceptance evidence (AC1, AC2)

**Narrow targeted tests (ts-libs):**
- `bun test packages/rule-engine/tests/evaluators/{file-discovery,secrets-scanner-evaluator,regex-evaluator,hedge-phrases-evaluator,tsdoc-export-evaluator,forbidden-import-evaluator,import-boundary-evaluator}.test.ts` → 69 pass / 0 fail; includes `SecretsScannerEvaluator oversized files > reports a token in an oversized file as a kind error finding instead of passing it silently`, `RegexEvaluator > discloses an oversized in-scope file at info severity without failing the rule`, `HedgePhrasesEvaluator > discloses an oversized in-scope file at info severity`, `TsdocExportEvaluator > discloses an oversized in-scope file at info severity`, `ForbiddenImportEvaluator > simple config: …` and `> structured config: …`, `ImportBoundaryEvaluator > discloses an oversized in-scope file once at info severity` and `> does not report an oversized file outside every boundary scope`, and `scanFiles > returns oversized files in skipped instead of buffering them (0060 R15 / 1694 R1)`.
- `bun test packages/rule-engine/tests/evaluators/oversized-file-findings.test.ts packages/rule-engine/tests/evaluators/import-boundary-evaluator.test.ts` → 16 pass / 0 fail.
- `bun test packages/rule-engine` → 362 pass / 0 fail across 39 files (subset run exits 1 only because the root coverage threshold spans sibling packages not exercised by this subset); rule-engine measured files at 100% functions / >=92.86% lines, `oversized-file-findings.ts` 100%/100%.

**ts-libs gate:**
- `bun run spur-check` → exit 0: biome + all 10 package typechecks clean; `recommended-pre-check --fail-on warning`: "All 52 rules passed — no violations found."; full suite 3329 pass / 0 fail across 256 files (All files 99.47% funcs / 99.20% lines); `recommended-post-check --fail-on warning`: "All 7 rules passed — no violations found."; `verify-rule-fixtures`: all 7 fixture sets PASS.
- `bun run build` → exit 0 for all 10 packages including `@gobing-ai/ts-rule-engine`.

**Public-surface probe (built package, throwaway /tmp root):**
`cd /tmp && bun /tmp/1694-probe.ts` (imports `packages/rule-engine/dist/index.js`, evaluates a secrets-scanner rule over `huge.txt` containing an `sk-*` token after 2,000,001 bytes, a regex rule over `src/huge.ts`, and `src/small.ts`) → probe_rc=0; observations:
- `{ruleId:"probe-secrets", severity:"error", message:"File not scanned: 2000031 bytes exceeds the 2000000-byte scan cap", filePath:"huge.txt", code:"scan:oversized", kind:"error"}` (no `line`).
- `{ruleId:"probe-regex", severity:"info", message:"File not scanned: 2000012 bytes exceeds the 2000000-byte scan cap", filePath:"src/huge.ts", code:"scan:oversized"}` (no `line`, no `kind`).
- `{ruleId:"probe-regex", severity:"error", message:"forbidden pattern found: forbidden", filePath:"src/small.ts", line:1, code:"regex:found"}` — under-cap results unchanged (R5).
No public surface changed (`scanFiles` stays internal; finding schema and evaluator config untouched); this probe is the built-package API check.

**Changed-path static self-check:** ts-libs `bun run test-pre-check` (`spur rule run --preset recommended-pre-check --fail-on warning`) → All 52 rules passed; `bun run test-post-check` (`recommended-post-check` + `verify-rule-fixtures`) → All 7 rules passed, 7 fixture sets PASS.

#### Release / compatibility (Plan step 6 — pending operator action)

- No release was cut or published here. Plan step 6 remains unchecked: hand the release to the operator; record the released version once published.
- Compatibility note for the release: a project whose secrets rule covers an oversized file starts failing until it excludes (e.g. generated bundles in rule `exclude`) or shrinks the file.

**Fresh upstream verification:** In `../ts-libs` the `bun run spur-check` command exited 0 (3,329 tests passed, zero failures; pre-check 52 rules; post-check 7 rules; 60/60 rule-fixture pairs). `bun run build` exited 0 for all packages. The oversized-file helper and all evaluator tests remain present in the local upstream change set. Raw logs: `/tmp/ts-libs-1694-verify.log`, `/tmp/ts-libs-1694-build.log`. npm reported version 0.9.7, so release and downstream adoption remain pending.

**Release completed:** Upstream implementation commit `33fff9ec`, release commit `06fd2621`, aggregate tag `@gobing-ai/ts-libs-v0.9.8`. GitHub Actions Publish run 51414481416 completed successfully. `npm view @gobing-ai/ts-rule-engine@0.9.8 version --prefer-online --json` returned `0.9.8` after registry propagation. Plan step 6 is complete.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/tasks6/1694_report-oversized-files-from-ts-rule-engine-content-scans.md:83, docs/tasks6/1694_report-oversized-files-from-ts-rule-engine-content-scans.md:93 |
| R2 | MET | docs/tasks6/1694_report-oversized-files-from-ts-rule-engine-content-scans.md:86, docs/tasks6/1694_report-oversized-files-from-ts-rule-engine-content-scans.md:95 |
| R3 | MET | docs/tasks6/1694_report-oversized-files-from-ts-rule-engine-content-scans.md:87, docs/tasks6/1694_report-oversized-files-from-ts-rule-engine-content-scans.md:100 |
| R4 | MET | docs/tasks6/1694_report-oversized-files-from-ts-rule-engine-content-scans.md:84, docs/tasks6/1694_report-oversized-files-from-ts-rule-engine-content-scans.md:94 |
| R5 | MET | docs/tasks6/1694_report-oversized-files-from-ts-rule-engine-content-scans.md:77, docs/tasks6/1694_report-oversized-files-from-ts-rule-engine-content-scans.md:127 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 (advisory) | `docs/tasks6/1694_report-oversized-files-from-ts-rule-engine-content-scans.md:24` | Implementation and tests live in the sibling `ts-libs` repo (`packages/rule-engine`), not this worktree, so the attempt manifest carries only `gate:rules:pre`; the typed cert cites `gate:rules:pre` for AC1–AC2 while the executable proof is the implement-stage ts-libs run recorded in Solution. | Accepted. |
| P4 (advisory) | `docs/tasks6/1694_report-oversized-files-from-ts-rule-engine-content-scans.md:125-127` | `### Testing` still holds its placeholder comment while acceptance evidence sits under `### Solution`; the record path owns that section. | Accepted. |
| P4 (advisory) | `docs/tasks6/1694_report-oversized-files-from-ts-rule-engine-content-scans.md:108` | Solution summary says `verify-rule-fixtures` reported "all 7 fixture sets PASS"; actual output lists six sets (60/60 pairs); `7` is the post-check rule count. | Accepted. |
| P4 (advisory) | `docs/tasks6/1694_report-oversized-files-from-ts-rule-engine-content-scans.md:71` | Plan step 6 (operator-owned release) stays unchecked and ts-libs `@gobing-ai/ts-rule-engine` is still `0.9.7`; stated explicitly in the task. | Accepted. |

Verdict: PASS

### References

- Feature: C5

### History

- 2026-12-23T08:32:07.855Z todo → wip (system)
- 2026-12-23T08:49:34.118Z wip → testing (system)
- 2026-12-23T08:49:35.042Z testing → done (system)

