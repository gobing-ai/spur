---
kind: design
title: "Active session review"
status: implemented
created_at: 2026-08-27
updated_at: 2026-12-26
related: ["0913"]
tags: [system, plugin]
doc: design/session-review
owns: SURFACE — active-session review command, evidence boundary, and compact report contract
authority: derived
---

# Active session review

**Area:** `/sp:dev-review-session` and `sp:session-review`.
**Status:** built (ADR-089; triage exception clarified 2026-09-22, task 0913).

## Operator surface

```text
/sp:dev-review-session [<focus>] [--fix <none|auto|all>] [--triage]
```

`--fix` defaults to `none` (report-only); `--triage` is an alias of `--fix auto`, and an explicit
`--fix` wins when both are passed.

`focus` changes ordering only. The command runs in the active host session and delegates once to
`sp:session-review`; it exposes no `--agent` selector because subprocess or subagent execution would
discard the evidence plane being reviewed.

## Ownership

| Surface | Owns | Excludes |
| --- | --- | --- |
| `/sp:dev-review-session` | Discoverability, optional focus, one inline skill invocation | Review logic, history import, persistence |
| `sp:session-review` | Evidence rules, issue-state classification, compact report contract | Workflow launch, delegation, mutation |
| `sp:history-anatomy` / `/sp:dev-find-issue` | Imported-history daily/ad-hoc forensics | Active-conversation review |
| `wrapup-pipeline.yaml` / `/sp:dev-wrap` | Task lifecycle wrap-up | Arbitrary session review |

## Evidence and report contract

The active conversation is the primary evidence plane. Read-only repository checks may confirm a
material claim; existing session results are reused before rerunning a command. `resolved` requires
symptom, root cause, applied resolution, and verification evidence. Missing evidence renders `not
available`; unsupported causality is a hypothesis with a confirmation path.

The report has six sections in order: Outcome; Time breakdown; Resolved issues; Open issues and
risks; Process and environment improvements; Next actions. The time breakdown uses non-overlapping
stages measured from the host transcript by the read-only `spur history timeline`
(the visible conversation carries no timestamps or token usage): per stage, work time, operator wait,
tool calls and tokens (total / non-cached, where non-cached excludes cache reads; deduplicated by
message id). The sibling `spur workflow summary` reuses the same measurement (`packages/app/src/workflow/transcript.ts`)
for the `/sp:dev-run` (single and `--all`) execution summary, windowed by the workflow progress projection's attempts. Durations render
as `M:SS` below one hour and `H:MM:SS` at one hour or above; unavailable measurements render `n/a`.
Operator waits remain separate from execution bottlenecks. Improvements use the shared
environment-improvement placement rule and remain proposals only.

Transcript lookup uses `--transcript`, `CLAUDE_CODE_SESSION_ID`, `PI_SESSION_FILE`, then
`CODEX_SESSION_ID`. Pi supplies the exact path because its timestamped filename cannot be
derived from its session ID. If no transcript resolves, the measurement
reports `available:false` with a reason. A pi `role:"user"` row whose first text block opens with
`<skill name="X"` is the OPERATOR'S own `/skill` invocation (pi injects no skill bodies as user
rows), so it opens a segment rendered `/X` followed by the text after the closing `</skill>` — or
`/X` alone when no arguments follow it. The wrapper body never appears in the prompt excerpt.
A zero-segment result is always `available:false` naming what was detected — the format and row
count for a recognised transcript, or a top-5 row-type census for an unrecognised one — so
a transcript that parses to nothing can never render as an authoritative all-zero timeline.

In Claude Code, rows the host writes outside a turn (recaps, local-command records, injected meta
rows and the next turn's request row) are not activity, so the gap they fall in stays operator
wait. Local-command output opens no segment. Time between a finished turn and a background task's
notification counts as work, because the transcript cannot tell a running gate from a watcher that is
waiting for someone else; the review names a long watch in that stage's assessment.

In Codex, completed operator-message items start segments, and per-response usage is counted
once by response ID. Time between turns is measured separately. Inline approval time stays in
work when the rollout contains no synchronous question-and-answer pair to attribute it.

## Boundaries

- No workflow YAML, subprocess, subagent, history import, baseline, cache, or atomic publication.
- Report-only by default: no source/doc edit, no corpus task creation, and no indexed-context
  append, except the explicit bounded `--fix` exception (shipped as `--triage`, documented here
  since task 0913). `--fix auto` permits exactly two mutation classes — pure-doc / one-to-two-line direct fixes
  applied inline with re-verification, and one or more implement-ready triage tasks created
  through the CLI-gated corpus surface (one per cohesive unit, under existing features; the filing
  rule is shared with `/sp:dev-review --triage`, `plugins/sp/skills/spur-dev/references/dev-operations.md`
  § 2. review). `--fix all` defers nothing and permits one class — every actionable finding fixed
  inline with re-verification, no task filed; decisions are asked, not deferred. Anything else
  stays a proposal.
- Under `--fix all`, a Spur source checkout handles each root cause once with no extra Spur prompt.
  In another project, finish local remediation first and ask once before editing a separate
  Spur checkout for confirmed defects. Show the target path and require explicit approval.
- No recurrence or trend claim from one session.
- Ended sessions, cross-agent windows, and quantitative forensics route to history-anatomy.
