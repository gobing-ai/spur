---
kind: plan
title: Change-set secret rule and fail-closed oversized scans — brainstorm
status: proposed
created_at: 2026-12-22
updated_at: 2026-12-22
related:
  - docs/design/harness-surface-governance.md
  - docs/tasks6/1677_consolidate-git-utility-safety-and-change-set-evidence.md
tags: [plan, brainstorm, rules, security, plugin]
needs_design: true
run_id: ab0d511c-830a-4c0c-bac7-a4ceb958e045
---

# Change-set secret rule and fail-closed oversized scans — brainstorm

## Overview

Two linked defects:

1. `/sp:dev-gitmsg` detects secrets with a hand-written `SECRET_RE` in its gather block
   (`plugins/sp/skills/spur-dev/references/dev-operations.md:769`). `/sp:dev-changelog` tells the agent
   to copy that assignment (`dev-operations.md:671`). The rule engine already owns this concern
   through the `secrets-scanner` evaluator.
2. `scanFiles` in `@gobing-ai/ts-rule-engine` 0.9.7 drops files over 2,000,000 bytes with a bare
   `continue` (ts-libs `packages/rule-engine/src/evaluators/file-discovery.ts:68,114`). ts-libs task
   0060 R15 asked for "skip + diagnostic"; only the skip shipped, and its test asserts the silence.

The second makes the first unsafe: a large capture would pass unscanned.

## Measurements (2026-12-22, HEAD 28d9e08c53, synthetic tokens only)

| Probe | Result |
|---|---|
| Built-in categories on a bare `ghp_` token | missed; no `github_pat_` pattern either |
| Built-ins + GitHub patterns, no scope, committed tree | 530 findings (mostly `docs/tasks*`; unanchored `sk-` matches `task-…`) |
| gitmsg patterns as `customPatterns`, committed tree | 39 findings |
| Same, assigned-credential pattern case-insensitive | 60 findings |
| Last 100 non-merge commits that would stop: whole changed files / diff lines | about 7 / 1 |
| Last 300 non-merge commits, diff lines: current / fully case-insensitive | 4 / 8 |
| Token after 1.15 MB / 3.15 MB of filler | found / **no finding, exit 0 path** |
| Missing preset, missing rule id, missing file | exit 1 |
| Bundled preset listed from a directory outside the repo | resolves |
| One `spur rule run` on a small directory | about 0.4 s |

Oversized files already sit inside Spur's own `apps/` rule scope on a built working tree:
`apps/cli/spur.js`, `apps/cli/web/_astro/BoardApp.*.js`, `apps/*/.pi-lens/cache/*.json.gz`.
A fail-closed engine therefore needs matching, justified exclusions in Spur at bump time.

## Approaches

### Part 1 — where detection lives

**A. Dedicated rule + preset, shell keeps the capture (recommended).** Patterns move to YAML; the
gather block writes `path<TAB>line` records to a private directory and runs the preset there.
Pros: one pattern source, engine-owned matching, project override through rule layers.
Cons: about 0.4 s and a runtime dependency on `spur`, which `dev-gitmsg` already declares
(`requires: [cli:spur, …]`).

**B. Widen `no-hardcoded-secrets` to the whole tree.** Pros: no new file. Cons: 530 findings, scans
the working tree instead of the frozen capture, and stops commits for old lines.

**C. Keep the regex, share it from a plugin file.** Pros: smallest diff. Cons: still a second
detection engine beside the rule engine; does not address the complaint.

### Part 2 — oversized files

**A. Report every skip; fail closed for secrets (recommended).** `scanFiles` returns skipped paths;
`secrets-scanner` turns each into a `kind: error` finding (which already forces exit 1 in
`packages/app/src/services/rule-service.ts`), other evaluators emit an `info` diagnostic.
Pros: completes 0060 R15 and keeps the memory bound. Cons: projects with large in-scope artifacts
must exclude them explicitly.

**B. Stream large files.** Pros: no skip. Cons: the `FileSystem` port reads whole files, and
whole-content evaluators (`regex` require mode) cannot use it. Larger change for rare inputs.

**C. Raise the cap.** Moves the hole; does not close it.

## Recommendation

Part 1 A with Part 2 A. They can ship independently: the shell splits its input below the cap, so
Part 1 is safe on engine 0.9.7.

## Design Summary

- **Rule:** `config/rules/security/change-set-secrets.yaml`, evaluator `secrets-scanner`,
  `categories: []`, three `customPatterns`: `provider-token`, `private-key`,
  `assigned-credential`. **Preset:** `config/rules/change-set-secrets.yaml` extending `security`.
  Neither joins `recommended-pre-check`, `recommended-post-check` or `strict-check`.
- **Pattern parity first.** Port the current expression without changing what it matches. Known gap:
  the assigned-credential part is case-sensitive, so `PASSWORD="…"` is missed today. Closing it
  roughly doubles stops (4 → 8 per 300 commits, upper bound), so it is a separate calibration.
- **Scan input:** the existing awk projection (`path<TAB>changed line`) is written to numbered parts
  rotated on line boundaries under 1,000,000 bytes. A single record above 1,900,000 bytes stops.
- **Verdict:** exit 0 *and* parseable JSON with `ruleCount >= 1` and no findings continues. Anything
  else stops: findings, evaluator error, missing `spur`, missing preset, bad JSON.
- **Reporting:** a finding's `filePath` + `line` selects a record; only its path field is printed,
  and a path that itself matches is withheld. Matched text is never printed.
- **Subjects:** recent subjects (gitmsg) and range subjects (changelog) go through the same preset as
  one file; lines with findings are dropped or replaced by the existing redaction marker.
- **Layering:** the run sets `SPUR_RULES_PATH` to the repository's `.spur/rules` when present, so a
  project can override the preset; otherwise the bundled copy applies.
- **Engine:** internal `scanFiles` result becomes `{ files, skipped }`; the public evaluator contract
  is unchanged. Released from ts-libs, then bumped in Spur with justified exclusions.

## Next Steps

System design records the contract; decomposition yields the engine fix, the Spur bump, the rule with
gitmsg, and changelog.
