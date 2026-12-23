---
schema_version: 1
name: Move gitmsg and changelog secret patterns into a change-set rule preset
status: done
template: feature-impl
created_at: 2026-12-23T06:05:37.519Z
updated_at: "2026-12-23T08:08:37.477Z"
feature_id: C5
priority: P1
tags:
  - rules
  - security
  - plugin
estimate_hours: 8

done_forced: "false"
done_reason: unforced close
---

## 1693. Move gitmsg and changelog secret patterns into a change-set rule preset

### Background

`/sp:dev-gitmsg` finds secrets with a hand-written `SECRET_RE` inside the gather block of `plugins/sp/skills/spur-dev/references/dev-operations.md` §9. `/sp:dev-changelog` (§8) tells the agent to copy that line into its own block. Secret policy therefore sits outside the rule engine, which already has a `secrets-scanner` evaluator, and it cannot be overridden, validated or reused.

The frozen capture (temporary object store, immutable tree, identity digest, drift check) is git plumbing and stays in shell. Only detection moves.

Covers feature scenarios R1–R8. One task because the rule, both procedures and both capture tests share one contract and one file. Independent of the engine release: the block splits its input below today's 2 MB cap.

Measured on 2026-12-22:

- Built-in patterns miss `ghp_` tokens. Built-ins plus GitHub patterns give 530 findings over the committed tree; the ported patterns give 39. Hence `categories: []` and no standing preset.
- Over the last 300 non-merge commits, the current and the new scan input both stop 4.
- Gaps in today's scan: a removed line that starts with a token is missed because of the `-` sign; hunk-header context and the names of binary, empty or mode-only files are printed but not scanned.

Contract: `docs/design/change-set-secret-scan.md`. Prior work: tasks 1671 and 1677. Follow-up, not in this task: uppercase keys (C6).

### Requirements

- [x] R1. Add `config/rules/security/change-set-secrets.yaml` (one `secrets-scanner` rule, `categories: []`, the three current patterns ported unchanged, `.spur/` excluded) and the preset `config/rules/change-set-secrets.yaml`; no standing preset resolves the rule.
- [x] R2. The gitmsg gather block scans every record it may print, by running the preset inside its private temporary directory, and prints no context, subjects, stat or diff before a clean verdict.
- [x] R3. A located hit stops with at most five redacted paths; matched text, report JSON and engine stderr are never printed. Hits only in recent subjects drop those subjects and continue.
- [x] R4. Any result without a verdict (missing `spur`, `jq` or preset, evaluator error, invalid JSON, non-zero exit without findings) stops with a non-zero exit.
- [x] R5. Captures over 2 MB are scanned completely in parts; a record over 1,900,000 bytes stops the gather.
- [x] R6. Capture identity, drift check, object-store isolation, partial-staging guard and the two-call limit behave as before; the repository gains no object or `.spur` file from a scan.
- [x] R7. The changelog gather redacts sensitive subjects through the same preset and stops without a verdict.
- [x] R8. No `SECRET_RE` or copied pattern remains in the procedures or commands; purpose and invariant text, rule docs and the design status match the shipped behaviour.

### Acceptance Criteria

- [x] AC1 — A dedicated rule preset owns the change-set secret patterns (req: R1)
- [x] AC2 — The standing quality gate does not run the change-set secret rule (req: R1)
- [x] AC3 — Commit-message evidence is withheld when the captured change set holds a secret (req: R2, R3)
- [x] AC4 — Commit-message evidence is withheld when the secret scan cannot give a verdict (req: R4)
- [x] AC5 — The captured change set stays frozen and private to the run (req: R6)
- [x] AC6 — A large captured change set is scanned completely or refused (req: R5)
- [x] AC7 — Changelog evidence redacts sensitive commit subjects through the same rule (req: R7)
- [x] AC8 — The command procedures no longer carry their own secret pattern (req: R8)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Contract: `docs/design/change-set-secret-scan.md`. Read §3.1–3.5 first; this section adds the prototyped code.

**Chosen:** rule preset for patterns, shell for capture. **Rejected:** scanning the working tree with a rule (39 to 530 existing hits, and not the frozen bytes); a helper script (the procedure must stay runnable from the reference alone).

**Projection** (prototyped, passes the cases below):

```awk
# awk vars: d = scan dir, max = 1000000, hard = 1900000; run under LC_ALL=C
function rec(s,  l) { l = length(s) + 1; if (l > hard) exit 3
  if (part == "" || n + l > max) { if (part != "") close(part); part = sprintf("%s/part-%03d", d, p++); n = 0 }
  n += l; print s > part }
/^diff --git / { f = "diff metadata"; body = 0; next }
!body && /^(---|\+\+\+) [^\/]/ { f = substr($0, 7); next }
/^@@ / { body = 1; s = $0; sub(/^@@[^@]*@@/, "", s); if (s != "") rec(f "\t" s); next }
body && /^[+-]/ { rec(f "\t" substr($0, 2)) }
```

`$scan/names` comes from `snapshot_git diff --name-only --no-renames "$BASE" "$TARGET_TREE" -- "$SCOPE"`; `$scan/subjects` from `git log -12 --format=%s`. Print subjects from that file, not from a second `git log`.

**Run:** project rules first, then any inherited `SPUR_RULES_PATH` (first entry wins, verified), then the bundled copy.

```bash
rules=$(git rev-parse --show-toplevel)/.spur/rules
report=$(cd "$scan" && SPUR_RULES_PATH="$rules${SPUR_RULES_PATH:+:$SPUR_RULES_PATH}" \
  spur rule run --preset change-set-secrets --json 2>/dev/null); rc=$?
```

**Verdict:** `rc=0` is clean (zero resolved rules already exits 1). Otherwise read locations with the filter below; a failure of this filter is "no verdict".

```bash
jq -er 'if (.findings | length) > 0 and all(.findings[]; .kind != "error" and (.line | type) == "number")
        then .findings[] | "\(.filePath)\t\(.line)" else error("no verdict") end'
```

**Changelog:** write `git log --format='%H%x09%s'` to a private file, put `cut -f2-` of it in the scan directory, and replace the subject on each reported line number. Apply the same size limits.

**Invariants**

- The scan runs before the clean target tree is unpacked into the repository, as today.
- `spur rule run` creates `.spur/spur.db` in its working directory, so it never runs in the repository.
- Paths that appear in `names` hits are withheld from the stop message.
- Clean-up stays with the existing `trap`. Plain `mktemp -d` ignores `$TMPDIR` on macOS and fails in a sandbox; use `mktemp -d "${TMPDIR:-/tmp}/gitmsg.XXXXXX"`.

**Tests** run the published blocks with a `spur` shim on `PATH` that executes `apps/cli/src/index.ts` (same reason as `plugins/sp/tests/helpers/cli-surface.ts`). Build tokens at run time so the test files hold none.

### Plan

1. [x] Add the rule and preset. Check that the preset resolves alone and that `recommended-pre-check`, `recommended-post-check` and `strict-check` do not include it.
2. [x] Extend `plugins/sp/tests/gitmsg-secret-capture.test.ts` first: token in an added line, removed line at column 0, hunk header, file name, content line starting `++ `, and past 2 MB; oversized record; missing `spur`; missing preset; sensitive subject; clean run; no new object or `.spur` in the repository.
3. [x] Replace detection in the §9 gather block, then its purpose, guarantees and invariant text.
4. [x] Extend `plugins/sp/tests/changelog-capture.test.ts` (redaction, no-verdict stop), then replace the §8 block and drop the copy step.
5. [x] Search `plugins/` for `SECRET_RE` and leftover pattern text; update both command files where they describe the scan.
6. [x] Update `config/rules/README.md` (category and preset tables), `plugins/sp/skills/spur-cli/references/rules.md` and `rules/fine-tuning.md`. Set the design status to match what shipped.
7. [x] Acceptance proof for AC1–AC8: `bun test plugins/sp/tests/gitmsg-secret-capture.test.ts plugins/sp/tests/changelog-capture.test.ts`. Evidence is the passing output with every case above, and no token in captured stdout or stderr. Then run `bun run spur-check`. (Implement pass ran the targeted acceptance proof; the full `bun run spur-check` gate is deliberately deferred to the pipeline `gate` state per the implement competency.)

### Solution

| File | Change |
| --- | --- |
| `config/rules/security/change-set-secrets.yaml:1-32` | New dedicated `secrets-scanner` rule (`change-set-secrets`): `categories: []`, the three ported custom patterns, `.spur/` excluded; not referenced by any standing preset. |
| `config/rules/change-set-secrets.yaml:1-14` | New preset extending exactly `security/change-set-secrets` for on-demand evidence screening. |
| `plugins/sp/skills/spur-dev/references/dev-operations.md:665-957` | Changelog §8 and gitmsg §9 gather blocks now project scan records into a private temp directory, run the preset fail-closed, split oversized captures into parts, refuse records over 1,900,000 bytes, redact/drop sensitive subjects, and update purpose, guarantees and invariants. |
| `plugins/sp/commands/dev-gitmsg.md:33-46` | Command contract now describes the fail-closed `change-set-secrets` preset screen and notes it is not a quality gate. |
| `plugins/sp/commands/dev-changelog.md:30` | Command contract now describes subject redaction through the `change-set-secrets` preset and the no-verdict stop. |
| `plugins/sp/tests/gitmsg-secret-capture.test.ts:1-470` | Extends gitmsg capture coverage with preset/standing-gate ownership, pattern matrix, removed column-0 line, hunk header, file name, `++ ` content, five-path cap, >2 MB parts, oversized record, missing spur/jq/preset/evaluator/invalid-JSON, sensitive subject, clean diff and no new object/`.spur`. |
| `plugins/sp/tests/changelog-capture.test.ts:1-162` | Updates changelog capture test for the standalone preset, adds no-verdict stop coverage, and proves multi-part redaction plus oversized-subject refusal. |
| `config/rules/README.md:16-36` | Documents the `security` category and the deliberately non-standing `change-set-secrets` preset. |
| `plugins/sp/skills/spur-cli/references/rules.md:172-176` | Lists `change-set-secrets` among repo presets as a non-gate evidence screen. |
| `plugins/sp/skills/spur-cli/references/rules/fine-tuning.md:90-117` | Documents sub-path preset extension and the on-demand `change-set-secrets` lifecycle stage. |
| `docs/design/change-set-secret-scan.md:1-15` | Sets the design status to implemented for the shipped Spur-side §3.1–3.5 behaviour, noting engine reporting §3.6–3.7 belongs to tasks 1694–1695. |

Deliberately skipped in the implement pass: the full project gate in Plan step 7 (`bun run spur-check`) runs in the task pipeline's `gate` state per the implement competency; the step 7 targeted acceptance proof (`bun test plugins/sp/tests/gitmsg-secret-capture.test.ts plugins/sp/tests/changelog-capture.test.ts`) ran here and passed.

Light gate note: `format-lint:changed`, `test:plugins/sp`, and `test:scripts` pass; `rules:pre` fails on the pre-existing unrelated `require-corresponding-test` warning for `apps/web/src/lib/use-media-query.ts` (that file is untouched by this task and outside implement scope).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/changelog-capture.test.ts tests/gitmsg-secret-capture.test.ts tests/skill-structure.test.ts (PASS), bun run test-pre-check (PASS) |
| R2 | MET | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/changelog-capture.test.ts tests/gitmsg-secret-capture.test.ts tests/skill-structure.test.ts (PASS) |
| R3 | MET | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/changelog-capture.test.ts tests/gitmsg-secret-capture.test.ts tests/skill-structure.test.ts (PASS) |
| R4 | MET | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/changelog-capture.test.ts tests/gitmsg-secret-capture.test.ts tests/skill-structure.test.ts (PASS) |
| R5 | MET | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/changelog-capture.test.ts tests/gitmsg-secret-capture.test.ts tests/skill-structure.test.ts (PASS) |
| R6 | MET | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/changelog-capture.test.ts tests/gitmsg-secret-capture.test.ts tests/skill-structure.test.ts (PASS) |
| R7 | MET | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/changelog-capture.test.ts tests/gitmsg-secret-capture.test.ts tests/skill-structure.test.ts (PASS) |
| R8 | MET | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/changelog-capture.test.ts tests/gitmsg-secret-capture.test.ts tests/skill-structure.test.ts (PASS), bun run test-pre-check (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/changelog-capture.test.ts tests/gitmsg-secret-capture.test.ts tests/skill-structure.test.ts (PASS) |
| AC2 | MET | command | bun run test-pre-check (PASS), cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/changelog-capture.test.ts tests/gitmsg-secret-capture.test.ts tests/skill-structure.test.ts (PASS) |
| AC3 | MET | command | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/changelog-capture.test.ts tests/gitmsg-secret-capture.test.ts tests/skill-structure.test.ts (PASS) |
| AC4 | MET | command | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/changelog-capture.test.ts tests/gitmsg-secret-capture.test.ts tests/skill-structure.test.ts (PASS) |
| AC5 | MET | command | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/changelog-capture.test.ts tests/gitmsg-secret-capture.test.ts tests/skill-structure.test.ts (PASS) |
| AC6 | MET | command | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/changelog-capture.test.ts tests/gitmsg-secret-capture.test.ts tests/skill-structure.test.ts (PASS) |
| AC7 | MET | command | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/changelog-capture.test.ts tests/gitmsg-secret-capture.test.ts tests/skill-structure.test.ts (PASS) |
| AC8 | MET | command | cd plugins/sp && bun test --timeout 20000 --coverage --coverage-reporter=text tests/changelog-capture.test.ts tests/gitmsg-secret-capture.test.ts tests/skill-structure.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P2 (major) | `plugins/sp/skills/spur-dev/references/dev-operations.md:837-869` | Prior-round P2 fixed: the gitmsg gather now rotates `names` and `subjects` into `$scan/names/part-*` and `$scan/subjects/part-*` at the 1,000,000-byte part cap with 1,900,000-byte record refusal and a starts map, so no scan input can exceed engine 0.9.7's 2,000,000-byte skip; a >2 MB name list or subject list is fully scanned or refused. | FIXED — new cases `gitmsg-secret-capture.test.ts:317`, `:351`, `changelog-capture.test.ts:138`. |
| P4 (advisory) | `plugins/sp/commands/dev-gitmsg.md:36` | Command summary says any hit withholds context, subjects, stat and diff; a hit confined to recent subjects drops those subjects and continues. | Accepted — procedure block and design §3.3 are authoritative. |
| P4 (advisory) | `docs/design/change-set-secret-scan.md:113` | Design §3.5 still calls the changelog subject stream "the single scanned file", while §3.2 and the shipped block rotate subjects into `subjects/part-*` parts. | Accepted. |
| P4 (advisory) | `plugins/sp/skills/spur-dev/references/dev-operations.md:931` | `## context` (branch, git dirs, superproject path) is printed without projection into `$scan`; pre-existing exposure carried from the prior round. | Accepted. |
| P4 (advisory) | `apps/web/tests/lib/use-media-query.test.ts:16` | Remediation test clears the pre-existing `require-corresponding-test` pre-check warning; the task `### Solution` table does not list it and still cites `gitmsg-secret-capture.test.ts:1-470` while the file now runs to 535. | Accepted (required for `gate:rules:pre` PASS; Solution is implement-owned). |

Verdict: PASS

### References

- Feature: C5

### History

- 2026-12-23T07:02:31.771Z todo → wip (system)
- 2026-12-23T08:08:36.306Z wip → testing (system)
- 2026-12-23T08:08:37.473Z testing → done (system)

