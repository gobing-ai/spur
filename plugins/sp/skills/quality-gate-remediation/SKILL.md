---
name: quality-gate-remediation
description: "Focused repair for a failing validation gate: diagnose from the complete log, apply scope-safe fixes, run targeted probes, report residuals; never claims PASS."
requires: [cli:spur, local-fs]
license: Apache-2.0
metadata:
  author: spur
  version: "1.0"
  platforms: "claude-code,codex,openclaw,opencode,antigravity,pi"
  category: remediation
  role: coder
---
# Quality-Gate Remediation — focused semantic repair

The **coder** competency invoked by a workflow repair work item (`fixall-pipeline` state `repair`) or
by the parent task-pipeline's repair-only leaf (`/sp:dev-fixall --gate-log …`). It owns diagnosis
and scoped edits only: the **caller** owns the gate, the retry budget and the final verdict.

## Contract — inputs (supplied by the caller)

| Input | Meaning |
| --- | --- |
| Complete gate log path | Authoritative captured output of the trusted validation command; read it fully before touching code. |
| Findings | `file:line` anchors (and coverage shortfalls) extracted from the log; an empty anchor list or a previously green log with appended non-PASS review evidence is valid. |
| Trusted validation command | Config-supplied command text — verbatim, never rewritten or widened by this skill. |
| Scope | File or directory; every write stays inside it. |
| Remaining budget | Repair attempts left (`maxRetry`/cap) and parent policy; respect the parent `stop` and task `mutationPolicy`. |
| Initial findings seed | Optional `--findings` seed for a standalone diagnosis. |

A declared-but-missing or unreadable log **blocks**: report the missing log and stop without edits.

## Contract — outputs (return to the caller)

Write the attempt summary to the caller-named JSON path
(`.spur/run/<runId>-fixall-<attempt>-repair.json` for the standalone graph) and report it:

- `attempt` — the current standalone graph repair attempt number, when supplied by the caller;
- `changedPaths` — repo-relative files actually changed in this attempt (all inside scope);
- `probes` — each targeted command actually run with its real exit code (`cmd`, `exit`);
- `residuals` — unresolved findings, **always truthful**;
- `blocker` — `null` or the concrete blocker that stopped the repair.

**Never claim final PASS.** Only the caller's authoritative gate/recheck decides success. Missing,
malformed or unverified claims fail closed.

## Procedure

1. **Start at the anchors / the complete log.** Read the full log first: failing checks, raw exit,
   coverage table, rule findings, review evidence. Never run the gate to "discover" the failure and
   never re-derive what the log already states.
2. **Diagnose the root cause, not the symptom.** Trace the failure to its source (code, test,
   rule-covered pattern, coverage gap); apply the smallest correct fix. Batch discovered fixes
   instead of one-at-a-time gate cycles.
3. **Targeted-test-first verification.** Run the failing test only (`bun test <file>
   --test-name-pattern "<name>"`), `bunx tsc --noEmit` on the affected package, or `bunx biome check
   <file>`; fix until the narrow target is green. Type/lint/rule/coverage probes stay targeted.
4. **Scope-safe formatting.** Without a scope, use the project formatter; with a scope, pass only
   path operands inside it (Biome: `bunx biome check --write "$SCOPE"`). Never append a path to a
   script that already contains `.` — it still writes the whole repository.
5. **Coverage-only red.** Zero test failures with a coverage shortfall: raise real coverage (add or
   extend a test that exercises the uncovered path) or fix the dead branch; never suppress the
   threshold, never add ignores.
6. **Rule failures.** Fix the source pattern the rule names; never disable rules, add
   `biome-ignore`/`eslint-disable` suppressions, skip/`.skip` tests, or bypass with `--no-verify`.
7. **Preserve unrelated edits.** Pre-existing dirty files and other tasks' work are never reverted,
   reset or overwritten; a scope escape (any changed path outside the declared scope) is rejected
   by the caller's guard — keep every write inside scope.
8. **Bounded progress and truthful residuals.** If repeated fixes fail to change the failing
   outcome, stop, keep the diagnosis, and report the residuals and blocker instead of looping.
   Never let a partial deliverable look complete.

## Boundaries (never do these)

- **No full gate inside this skill**: never run `spur self exec check`, `spur self exec test`,
  `bun run check`, `spur-check`, or any full-suite/project-gate command — the standalone graph's
  gate state or the parent pipeline recheck owns the deciding run.
- **No recursive orchestration**: never invoke `/sp:dev-fixall`, `fixall-pipeline`,
  `task-pipeline`, `/sp:dev-run`, another workflow run, or a nested repair dispatch.
- **No side effects outside the authorised repair**: no commit, push, external messages, or
  destructive rollback (`git reset --hard`, `git checkout --`, `rm -rf`).
- **No weakening**: never suppress findings, narrow assertions, skip tests, or lower coverage
  floors to make a check green.

## Red flags — stop if you think

- "The errors look fixed" — cite the targeted command exit codes actually observed.
- "Most tests pass" — partial success is not a gate outcome; let the caller's gate decide.
- "I'll just run the full gate to check" — forbidden here; targeted probes only.
- "I'll touch this adjacent file while I'm here" — outside scope; report it as a residual instead.

## Platform notes

Invoked as a workflow repair work item over the host/subprocess executor. The caller supplies the
log path, findings, scope, trusted command and remaining budget; the work item writes the attempt
summary file the caller named and never launches a workflow of its own.
