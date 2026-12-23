---
schema_version: 1
name: Report secrets under uppercase and mixed-case credential keys
status: done
template: feature-impl
created_at: 2026-12-23T06:16:24.422Z
updated_at: "2026-12-23T18:33:32.107Z"
feature_id: C6
priority: P2
tags:
  - rules
  - security
estimate_hours: 2

dependencies: ["1693"]
done_forced: "false"
done_reason: unforced close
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

- [x] R1. Add a pattern `assigned-credential-any-case` to `config/rules/security/change-set-secrets.yaml` that reports the existing credential keys in any case with a quoted value of 12 or more characters.
- [x] R2. Leave the existing `assigned-credential` pattern unchanged, so nothing reported today is lost.
- [x] R3. The new pattern skips values made only of words or numbers of up to four digits joined by `-`, `_` or `.`.
- [x] R4. Count stops over the last 2000 non-merge commits before and after; at most 5 more commits stop, and both counts are recorded in this task and the design satellite.

### Acceptance Criteria

- [x] AC1 — A secret under an uppercase or mixed-case key is reported (req: R1)
- [x] AC2 — Values reported under lowercase keys are still reported (req: R2)
- [x] AC3 — Plain-word placeholder values under uppercase keys do not stop the run (req: R3)
- [x] AC4 — The stop rate on real history does not rise materially (req: R4) [non-behavior]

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

1. [x] Confirm task 1693 is done and count stops with the rule as shipped.
2. [x] Add the four expected-result lines as cases to `plugins/sp/tests/gitmsg-secret-capture.test.ts`; build secret-like values at run time so the test file holds none. The random-value cases must fail first.
3. [x] Add the pattern and run `spur rule validate` on the rule file.
4. [x] Count stops again over the same commits. If more than 5 extra commits stop, review the new matches and tighten the exclusion before continuing.
5. [x] Update the design satellite with the pattern, the limits and both counts.
6. [x] Acceptance proof for AC1–AC3: `bun test plugins/sp/tests/gitmsg-secret-capture.test.ts`, which runs the published gather block against a scratch repository. Evidence for AC4 is the two counts. Then run `bun run spur-check`. (Implement pass ran the narrow acceptance proof and counts; the full `bun run spur-check` gate is deliberately deferred to the pipeline `gate` state per the implement competency.)

### Solution

Goal: report secrets assigned to uppercase or mixed-case credential keys while keeping the stop rate on real history level. Non-goals: engine or CLI changes, and changing any existing pattern. ACs addressed: AC1, AC2, AC3, AC4.

| Site | Change |
| --- | --- |
| `config/rules/security/change-set-secrets.yaml:30-31` | Added custom pattern `assigned-credential-any-case` (`(?i)`, quoted value of 12+ characters, negative lookahead skipping word-only values); existing `assigned-credential` is unchanged. |
| `config/rules/security/change-set-secrets.yaml:8-11` | Updated the rule header comment to describe the fourth pattern and its exclusion. |
| `plugins/sp/tests/gitmsg-secret-capture.test.ts:126-130` | Added run-time value builders (`randomValue`, `wordPassphrase`, `placeholderValue`, `shortValue`) so the test file holds no secret-like literals. |
| `plugins/sp/tests/gitmsg-secret-capture.test.ts:212-228` | AC1: uppercase and mixed-case keys with a random 12-character value stop the gather with a redacted path and no printed value. |
| `plugins/sp/tests/gitmsg-secret-capture.test.ts:230-241` | AC2: a lowercase-key word-separated passphrase is still reported by the unchanged existing pattern. |
| `plugins/sp/tests/gitmsg-secret-capture.test.ts:243-257` | AC3: a word-only placeholder and a short value under uppercase keys do not stop the gather. |
| `docs/design/change-set-secret-scan.md:55-56` | Added `assigned-credential-any-case` to the §3.1 pattern list. |
| `docs/design/change-set-secret-scan.md:183-191` | Replaced the uppercase-key limit with the new pattern's behavior, both known limits (word-only passphrases under uppercase or mixed-case keys, unquoted values) and both stop counts. |
| `docs/design/change-set-secret-scan.md:15` | Noted the C6/task 1696 credential-key addition in the status line. |
| `docs/design/change-set-secret-scan.md:23` | Removed pattern widening (C6) from the out-of-scope list. |

Stop counts (R4, `git log --no-merges -2000 -p -U0 --no-renames --no-ext-diff`, added/removed/hunk-header text): before **17**, after **17** (0 new stops; limit is 5). Measured 2026-12-23 on branch `sp/runall-1693-1694-1695-1696-0455`; the Background table's 2026-12-22 prototype predicted 16 before and 16 after over the then-current 2000-commit window.

Plan note: step 6's `bun run spur-check` was deliberately skipped in implement — the pipeline gate state owns the full project check. The narrow test (`plugins/sp/tests/gitmsg-secret-capture.test.ts`) and `spur task gate 1696 light` were run instead.

**Fresh history verification:** At pinned HEAD `26f61c2ce16a4d226b38524dc98079121c3ff784`, re-evaluated exactly 2,000 non-merge commits with the current rule patterns using the added, removed and hunk-header text projection. Before: 17 stops. After: 17 stops. Delta: 0 (limit 5). `.spur/run/1696-history-proof.json` records the counts and commit anchor; no matched text was emitted.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | config/rules/security/change-set-secrets.yaml:30, plugins/sp/tests/gitmsg-secret-capture.test.ts:212 |
| R2 | MET | config/rules/security/change-set-secrets.yaml:28, plugins/sp/tests/gitmsg-secret-capture.test.ts:230 |
| R3 | MET | plugins/sp/tests/gitmsg-secret-capture.test.ts:243 |
| R4 | MET | docs/design/change-set-secret-scan.md:197, docs/tasks6/1696_report-secrets-under-uppercase-and-mixed-case-credential-key.md:120 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC3 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC4 | MET | static-ref | docs/design/change-set-secret-scan.md:197, docs/tasks6/1696_report-secrets-under-uppercase-and-mixed-case-credential-key.md:120 |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 (advisory) | `config/rules/security/change-set-secrets.yaml:31` | No P1–P3 findings. Attempt-1 P2 (AC4 evidence gap) closed by the `[non-behavior]` tag on AC4; AC4 rests on recorded 17-before/17-after stop counts. Lookahead's `+` separator group leaves a single 12+ char word under an uppercase key reported, matching R3's "joined by" wording. | Accepted. |

Verdict: PASS

### References

- Feature: C6

### History

- 2026-12-23T09:03:56.803Z todo → wip (system)
- 2026-12-23T09:35:17.536Z wip → testing (system)
- 2026-12-23T09:35:18.607Z testing → done (system)

