---
kind: design
title: Change-set secret scan
status: implemented
created_at: 2026-12-22
updated_at: 2026-12-23
related: [C5, C6, "1671", "1677", docs/plans/2026-12-22-change-set-secret-rule-brainstorm.md]
tags: [contract, rules, security, plugin]
---

# Change-set secret scan

## 1. Issue and scope

**Status:** implemented in Spur (feature C5; the change-set rule, preset and gather blocks in §3.1–3.5 shipped by task 1693; uppercase and mixed-case credential keys added by C6, task 1696). Engine reporting §3.6 is implemented in the ts-libs source by task 1694 but not yet released (`@gobing-ai/ts-rule-engine` remains 0.9.7); Spur adoption §3.7 is pending task 1695.

- Before task 1693, `/sp:dev-gitmsg` detected secrets with a `SECRET_RE` shell pattern, and
  `/sp:dev-changelog` copied it by hand. Secret policy lived outside the rule engine that owns it
  elsewhere.
- `scanFiles` in the released `@gobing-ai/ts-rule-engine` 0.9.7 drops files over 2,000,000 bytes
  without any report, so a secrets rule can pass content it never read (§3.6 fixes this in the
  ts-libs source; it reaches Spur with the release and §3.7).

Out of scope: redaction code (`scrubSecrets` and similar), `spur builder pr-check` hygiene patterns,
and new public verbs or flags.

## 2. Context and constraints

- The frozen capture (temporary object store, immutable tree, identity digest) is git plumbing a rule
  cannot express. It stays in the gather block of `dev-operations.md` §9.
- The two commands already declare `cli:spur`. The plugin ships inside the `spur` package, so the
  preset and the procedure version together.
- `spur rule run` creates `.spur/spur.db` in its working directory, so it must run inside the private
  temporary directory, never in the repository.
- The memory bound behind the 2 MB cap is deliberate (ts-libs task 0060 R15). The same requirement
  asked for a diagnostic, which did not ship in 0.9.7 (implemented in the ts-libs source by task
  1694, §3.6, awaiting release).

## 3. Solution

### 3.1 Rule and preset (Spur `config/rules/`)

| File | Content |
|---|---|
| `security/change-set-secrets.yaml` | one rule `change-set-secrets`, severity `error`, evaluator `secrets-scanner` |
| `change-set-secrets.yaml` | preset extending exactly `security/change-set-secrets` |

```yaml
config:
  categories: []            # built-ins match task slugs through an unanchored sk- pattern
  customPatterns:
    - name: provider-token
      pattern: '(^|[^A-Za-z0-9_-])(ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16})'
    - name: private-key
      pattern: 'BEGIN [A-Z ]*PRIVATE KEY'
    - name: assigned-credential
      pattern: '(password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)["'']?\s*[:=]\s*["''][^"''\s]{12,}'
    - name: assigned-credential-any-case
      pattern: '(?i)(password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)["'']?\s*[:=]\s*["''](?!(?:[a-z]+|\d{1,4})(?:[-_.](?:[a-z]+|\d{1,4}))+["''])[^"''\s]{12,}'
  scope:
    exclude: [".spur/"]     # the run's own scratch database
```

No standing preset (`recommended-pre-check`, `recommended-post-check`, `strict-check`) includes it:
over a whole tree these patterns report 39 existing lines.

### 3.2 Scan input (gather block)

The block writes everything it may later print into `$tmp/scan`:

| File | Records |
|---|---|
| `part-NNN` | `<path><TAB><text>` for each added or removed line and each non-empty hunk-header context |
| `names/part-NNN` | one changed path per line, from the captured trees, rotated on record boundaries |
| `subjects/part-NNN` | the 12 recent subjects, in print order, rotated on record boundaries |

- The leading `+`/`-` is removed. With it, a removed token at column 0 follows a `-` and escapes the
  boundary class, which is a miss today.
- Hunk-header context, and names of binary, empty or mode-only files, are printed today but not
  scanned. Including them makes "scan the bytes that would be emitted" true.
- File headers are recognised only before a file's first hunk. An added line that itself starts with
  `++ ` otherwise looks like a header and becomes the reported path. The old path is used for a
  deleted file.
- Every scan input — diff records, changed names and recent subjects — rotates into parts on record
  boundaries before 1,000,000 bytes, counted under `LC_ALL=C`; subject parts carry a starts map so
  findings map back to subject lines. A single record over 1,900,000 bytes stops the gather. Both sit
  below the engine cap, so the scan is complete on engine 0.9.7 and later.

### 3.3 Run and verdict

```bash
rules=$(git rev-parse --show-toplevel)/.spur/rules
report=$(cd "$tmp/scan" && SPUR_RULES_PATH="$rules${SPUR_RULES_PATH:+:$SPUR_RULES_PATH}" \
  spur rule run --preset change-set-secrets --json 2>/dev/null); rc=$?
```

The project directory comes first so a project can replace the preset; a missing directory falls
through to the bundled copy.

| Result | gitmsg | changelog |
|---|---|---|
| exit 0 | continue | continue |
| non-zero, every finding has a numeric `line` and no `kind: error` | hit in `part-*` or `names/part-*`: `STOP`; hits only in `subjects/part-*`: drop those lines and continue | replace those subjects with `[redacted sensitive subject]` |
| anything else: `spur` or `jq` missing, preset missing, evaluator error, invalid JSON, no findings | `STOP secret scan gave no verdict` | same, non-zero exit |

A run resolving zero rules already exits 1, so exit 0 is sufficient for clean. `jq` is used only on
the non-zero path, to read `filePath` and `line`; when absent, the result is a stop.

### 3.4 Reporting

A hit selects a record by file and line; only the text before the first tab is printed, at most five
unique paths, each followed by `: [redacted]`. A path listed among the `names/part-*` hits is withheld.
Matched text, the report JSON and the engine's stderr are never printed.

### 3.5 Changelog

The range is written once to a private file as `<hash><TAB><subject>`; its subjects, in the same
order, are written to `subjects/part-*` (§3.2), rotated on record boundaries with a starts map so
findings map back to commits. The same size limits apply. The `SECRET_RE` copy step and its guard
are removed.

### 3.6 Engine (ts-libs `packages/rule-engine`)

Implemented in the ts-libs source by task 1694; awaiting the operator's package release. It is not
in released 0.9.7, so Spur does not yet run this behavior.

`scanFiles` is internal and has seven call sites in six evaluators. It returns both lists:

```ts
export interface SkippedFile { readonly file: string; readonly size: number }
export interface ScanResult { readonly files: ScannedFile[]; readonly skipped: SkippedFile[] }
```

One shared helper turns `skipped` into findings with code `scan:oversized`, `filePath` set, no `line`,
and a message naming the size and the cap:

| Evaluator | Finding |
|---|---|
| `secrets-scanner` | rule severity, `kind: 'error'` |
| `regex`, `hedge-phrases`, `tsdoc-export`, `forbidden-import`, `import-boundary` | severity `info` |

`import-boundary` walks without an include, so it reports a skipped file only when a boundary scope
selects it, once per file. `createFinding` inherits rule severity by contract, so the helper overrides
it on the result. The cap, the public evaluator contract and the finding schema are unchanged.

### 3.7 Adoption in Spur

`RuleService` already exits 1 on `kind: error`, so no service change is needed. The version bump lands
with `no-hardcoded-secrets` exclusions for generated files over the cap on a built tree:
`apps/cli/spur.js`, `apps/cli/web/` and `.pi-lens/`, each with its reason. No source path is excluded.

## 4. Contract and compatibility

- **Fail closed:** no path prints the diff, stat, context or subjects unless the scan gave a verdict.
- **Two Bash calls** for gitmsg are unchanged; the commit-time identity probe scans again.
- **Requirements text:** "Git and Bash only — no helper script" becomes "Git, Bash and
  `spur rule run`; no helper script". "No quality gate" stays true: this preset is evidence
  screening, not a gate, and the text says so.
- **Independent delivery:** the rule work does not wait for the engine release.
- **Consumers of the engine:** a project whose secrets rule covers an oversized file starts failing
  until it excludes or shrinks that file. The release notes state this.
- **Cost:** about 0.4 s per scan.

### Acceptance proof

Run on the integrated tree, in throwaway git repositories with synthetic tokens assembled at run time:

```bash
bun test plugins/sp/tests/gitmsg-secret-capture.test.ts plugins/sp/tests/changelog-capture.test.ts
bun run build && spur rule run --preset recommended-pre-check --json
```

The tests execute the published blocks, not copies, with `spur` resolved to the source-local CLI
through a shim on `PATH`. Expected: token in an added line, a removed line, a hunk header, a file name
and the last part of a capture over 2 MB each stop with no token in stdout or stderr; an oversized
record, missing `spur` and missing preset each stop; a sensitive subject is dropped or redacted; the
clean case prints the diff; the repository gains no object or `.spur` file. Evidence is the test
output recorded in the owning tasks.

## 5. Tradeoffs and open questions

- **Whole-tree rule instead:** rejected. 530 findings with built-ins, and it reads the working tree
  rather than the frozen capture.
- **Streaming large files in the engine:** rejected. The `FileSystem` port reads whole files and
  whole-content evaluators cannot stream; a report is enough to fail closed.
- **Project override can weaken the scan.** Accepted: rule layers are project policy, reviewed in the
  repository like any other rule.
- **No ADR.** This restores existing ownership (rules own constraint policy) and completes a specified
  diagnostic; it sets no new cross-module boundary (constitution §6.1).
- **Uppercase credential keys:** `assigned-credential-any-case` (C6, task 1696) reports quoted values
  of 12 or more characters under `password`, `passwd`, `secret`, `api[_-]?key`, `access[_-]?token` and
  `auth[_-]?token` in any case, while skipping values made only of words or up to four-digit numbers
  joined by `-`, `_` or `.` (such as `API_KEY: "test-key-not-real"`). `assigned-credential` stays
  unchanged, so lowercase-key passphrases (word-only quoted values) are still reported; the
  exclusion applies only to the new pattern. Known limits: word-only passphrases under uppercase or
  mixed-case keys and unquoted values stay unmatched. Stops over the last 2000 non-merge commits: 17
  before and 17 after (measured 2026-12-23; a fully case-insensitive pattern was rejected at 32 stops
  over 2000 commits).
