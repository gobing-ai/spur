---
schema_version: 1
name: Move gitmsg and changelog secret patterns into a change-set rule preset
status: todo
template: feature-impl
created_at: 2026-12-23T06:05:37.519Z
updated_at: "2026-12-23T06:05:37.562Z"
feature_id: C5
priority: P1
tags:
  - rules
  - security
  - plugin
estimate_hours: 8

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

- [ ] R1. Add `config/rules/security/change-set-secrets.yaml` (one `secrets-scanner` rule, `categories: []`, the three current patterns ported unchanged, `.spur/` excluded) and the preset `config/rules/change-set-secrets.yaml`; no standing preset resolves the rule.
- [ ] R2. The gitmsg gather block scans every record it may print, by running the preset inside its private temporary directory, and prints no context, subjects, stat or diff before a clean verdict.
- [ ] R3. A located hit stops with at most five redacted paths; matched text, report JSON and engine stderr are never printed. Hits only in recent subjects drop those subjects and continue.
- [ ] R4. Any result without a verdict (missing `spur`, `jq` or preset, evaluator error, invalid JSON, non-zero exit without findings) stops with a non-zero exit.
- [ ] R5. Captures over 2 MB are scanned completely in parts; a record over 1,900,000 bytes stops the gather.
- [ ] R6. Capture identity, drift check, object-store isolation, partial-staging guard and the two-call limit behave as before; the repository gains no object or `.spur` file from a scan.
- [ ] R7. The changelog gather redacts sensitive subjects through the same preset and stops without a verdict.
- [ ] R8. No `SECRET_RE` or copied pattern remains in the procedures or commands; purpose and invariant text, rule docs and the design status match the shipped behaviour.

### Acceptance Criteria

- [ ] AC1 — A dedicated rule preset owns the change-set secret patterns (req: R1)
- [ ] AC2 — The standing quality gate does not run the change-set secret rule (req: R1)
- [ ] AC3 — Commit-message evidence is withheld when the captured change set holds a secret (req: R2, R3)
- [ ] AC4 — Commit-message evidence is withheld when the secret scan cannot give a verdict (req: R4)
- [ ] AC5 — The captured change set stays frozen and private to the run (req: R6)
- [ ] AC6 — A large captured change set is scanned completely or refused (req: R5)
- [ ] AC7 — Changelog evidence redacts sensitive commit subjects through the same rule (req: R7)
- [ ] AC8 — The command procedures no longer carry their own secret pattern (req: R8)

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

1. Add the rule and preset. Check that the preset resolves alone and that `recommended-pre-check`, `recommended-post-check` and `strict-check` do not include it.
2. Extend `plugins/sp/tests/gitmsg-secret-capture.test.ts` first: token in an added line, removed line at column 0, hunk header, file name, content line starting `++ `, and past 2 MB; oversized record; missing `spur`; missing preset; sensitive subject; clean run; no new object or `.spur` in the repository.
3. Replace detection in the §9 gather block, then its purpose, guarantees and invariant text.
4. Extend `plugins/sp/tests/changelog-capture.test.ts` (redaction, no-verdict stop), then replace the §8 block and drop the copy step.
5. Search `plugins/` for `SECRET_RE` and leftover pattern text; update both command files where they describe the scan.
6. Update `config/rules/README.md` (category and preset tables), `plugins/sp/skills/spur-cli/references/rules.md` and `rules/fine-tuning.md`. Set the design status to match what shipped.
7. Acceptance proof for AC1–AC8: `bun test plugins/sp/tests/gitmsg-secret-capture.test.ts plugins/sp/tests/changelog-capture.test.ts`. Evidence is the passing output with every case above, and no token in captured stdout or stderr. Then run `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: C5

### History
