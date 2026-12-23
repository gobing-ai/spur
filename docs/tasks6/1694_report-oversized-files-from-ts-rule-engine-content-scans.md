---
schema_version: 1
name: Report oversized files from ts-rule-engine content scans
status: todo
template: feature-impl
created_at: 2026-12-23T06:05:37.522Z
updated_at: "2026-12-23T06:35:15.962Z"
feature_id: C5
priority: P1
tags:
  - rules
  - security
  - upstream
estimate_hours: 4

---

## 1694. Report oversized files from ts-rule-engine content scans

### Background

`scanFiles` in `@gobing-ai/ts-rule-engine` skips any file over 2,000,000 bytes with a bare `continue`. A `secrets-scanner` rule therefore passes on content it never read: a token after 1.15 MB is found, the same token in a 3.15 MB file gives no finding and exit 0. ts-libs task 0060 R15 asked for "skip + diagnostic"; only the skip shipped, and `file-discovery.test.ts` asserts the silence.

**The code is in the sibling repository `/Users/robin/xprojects/ts-libs`, package `packages/rule-engine`.** Follow that repository's `AGENTS.md` and gate. Run this task from a session in ts-libs, not with `/sp:dev-run` from spur-new: the pipeline gate checks the repository it runs in, so it would not test this change. No Spur file changes here. The release is cut by the operator; "Adopt the reporting rule engine and exclude oversized generated files" needs it.

Covers feature scenarios R9 and R10. Contract: `docs/design/change-set-secret-scan.md`. See §3.6.

### Requirements

- [ ] R1. `scanFiles` returns the scanned files and the files skipped for size, with path and size.
- [ ] R2. `secrets-scanner` reports each skipped in-scope file as a `kind: 'error'` finding at rule severity, so a consumer cannot read the run as clean.
- [ ] R3. `regex`, `hedge-phrases`, `tsdoc-export`, `forbidden-import` and `import-boundary` report each skipped in-scope file once, at severity `info`.
- [ ] R4. Each finding has code `scan:oversized`, the file path, no line, and a message with the file size and the cap.
- [ ] R5. The cap, evaluator configuration, finding schema and results for files under the cap are unchanged.

### Acceptance Criteria

- [ ] AC1 — A secret scan reports an oversized file instead of passing it silently (req: R1, R2, R4)
- [ ] AC2 — Other content rules disclose oversized files without failing (req: R1, R3, R4, R5)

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

1. In ts-libs, change the silence assertion in `tests/evaluators/file-discovery.test.ts` to expect the skipped entry; add a failing `secrets-scanner` case with a token in an oversized file.
2. Change `scanFiles`, add the helper, and update all seven call sites.
3. Add one oversized case per evaluator, including an `import-boundary` file outside every scope (no finding) and both `forbidden-import` configuration forms.
4. Document the cap and the `scan:oversized` finding in `packages/rule-engine/README.md`, with the compatibility note for the release.
5. Acceptance proof for AC1–AC2: in ts-libs run `bun test packages/rule-engine`, then `bun run spur-check` and `bun run build`. Evidence is the passing output naming the oversized cases.
6. Hand the release to the operator; record the released version in this task.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: C5

### History
