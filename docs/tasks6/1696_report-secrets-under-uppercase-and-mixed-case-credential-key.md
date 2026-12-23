---
schema_version: 1
name: Report secrets under uppercase and mixed-case credential keys
status: todo
template: feature-impl
created_at: 2026-12-23T06:16:24.422Z
updated_at: "2026-12-23T06:16:38.844Z"
feature_id: C6
priority: P2
tags:
  - rules
  - security
estimate_hours: 2

dependencies: ["1693"]
---

## 1696. Report secrets under uppercase and mixed-case credential keys

### Background

The change-set secret rule (C5, task 1693) ports today's `assigned-credential` pattern unchanged. That pattern is case-sensitive, so `PASSWORD="…"`, `API_KEY: "…"` and `apiKey: "…"` pass the scan. Uppercase is the usual form for environment-style keys.

Making the pattern fully case-insensitive doubles the stops here, nearly all from test fixtures such as `API_KEY: 'test-key-not-real'`. A second pattern that skips word-only values keeps the stop count level.

Commits that would stop, measured 2026-12-22 with a regex prototype of all C5 patterns over added, removed and hunk-header text:

| Repository | Commits | Today | Plain case-insensitive | Chosen |
|---|---|---|---|---|
| spur-new | 300 | 4 | 9 | 4 |
| spur-new | 2000 | 16 | 32 | 16 |
| ts-libs | 1000 | 8 | 13 | 8 |
| knowledge-kit | 1000 | 1 | 4 | 3 |
| superskill | 863 | 1 | 1 | 1 |
| surfdash | 651 | 0 | 2 | 1 |
| ts-base | 384 | 0 | 2 | 2 |

Starts after task 1693, which creates the rule file. Covers all C6 scenarios. One task: one pattern, its fixtures and its measurement.

### Requirements

- [ ] R1. Add a pattern `assigned-credential-any-case` to `config/rules/security/change-set-secrets.yaml` that reports the existing credential keys in any case with a quoted value of 12 or more characters.
- [ ] R2. Leave the existing `assigned-credential` pattern unchanged, so nothing reported today is lost.
- [ ] R3. The new pattern skips values made only of words or numbers of up to four digits joined by `-`, `_` or `.`.
- [ ] R4. Count stops over the last 2000 non-merge commits before and after; at most 5 more commits stop, and both counts are recorded in this task and the design satellite.

### Acceptance Criteria

- [ ] AC1 — A secret under an uppercase or mixed-case key is reported (req: R1)
- [ ] AC2 — Values reported under lowercase keys are still reported (req: R2)
- [ ] AC3 — Plain-word placeholder values under uppercase keys do not stop the run (req: R3)
- [ ] AC4 — The stop rate on real history does not rise materially (req: R4)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

**Chosen:** a second custom pattern beside the unchanged one. The engine folds a leading `(?i)` into the JavaScript `i` flag and runs each pattern per line, so no engine change is needed.

```yaml
- name: assigned-credential-any-case
  pattern: '(?i)(password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)["'']?\s*[:=]\s*["''](?!(?:[a-z]+|\d{1,4})(?:[-_.](?:[a-z]+|\d{1,4}))+["''])[^"''\s]{12,}'
```

**Rejected**

- `(?i)` on the existing pattern: 32 stops instead of 16 over 2000 commits.
- Requiring a digit in the value: 20 stops, and it misses about 12% of random 12-character passwords and every letters-only one.
- Moving the word exclusion into the existing pattern: loses `password="correct-horse-battery-staple"`, which is caught today.

**Known limits:** word-only passphrases under uppercase or mixed-case keys and unquoted values stay unmatched. State both in the satellite.

**Expected results** (checked with the prototype)

| Line | Reported |
|---|---|
| uppercase or camelCase key, random 12-character value | yes |
| `password="correct-horse-battery-staple"` | yes, by the existing pattern |
| `API_KEY: "test-key-not-real"` | no |
| `SECRET="short"` | no |

**Counting stops:** read the patterns from the rule file and test them in one process over `git log --no-merges -2000 -p -U0 --no-renames --no-ext-diff`, using added, removed and hunk-header text without the diff sign. Running the rule once per commit would take far too long. This is a one-off measurement; do not add a script to the repository.

**Docs:** update the pattern list in `docs/design/change-set-secret-scan.md` §3.1 and its "Uppercase credential keys" limit.

### Plan

1. Confirm task 1693 is done and count stops with the rule as shipped.
2. Add the four expected-result lines as cases to `plugins/sp/tests/gitmsg-secret-capture.test.ts`; build secret-like values at run time so the test file holds none. The random-value cases must fail first.
3. Add the pattern and run `spur rule validate` on the rule file.
4. Count stops again over the same commits. If more than 5 extra commits stop, review the new matches and tighten the exclusion before continuing.
5. Update the design satellite with the pattern, the limits and both counts.
6. Acceptance proof for AC1–AC3: `bun test plugins/sp/tests/gitmsg-secret-capture.test.ts`, which runs the published gather block against a scratch repository. Evidence for AC4 is the two counts. Then run `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: C6

### History
