---
name: idea-evaluation
description: >-
  Template SSOT for the post-discovery idea-evaluation report used by idea-pipeline's
  idea-eval taste gate. Brainstorm fills an instance at .spur/run/<run-id>-idea-eval-report.md.
see_also:
  - spur-dev
  - brainstorm
  - decision-brief
---

# Idea Evaluation Report Template

The idea-evaluation report is the operator-facing artifact between **discovery** and
**feature-create** on `/sp:dev-idea`. It follows [decision-brief](decision-brief.md) norms:
recommendation is mandatory, stakes in plain English, and approve/reject is the terminal choice.

**Authorship:** `sp:brainstorm` (discovery) fills a concrete instance to
`.spur/run/<run-id>-idea-eval-report.md`. The pipeline `idea-eval` state is HITL-only — it does not
re-author the report.

**Sidecar rule:** The enhanced idea does **not** overwrite `vars.idea`. Feature-create reads both
the original idea and this report. The operator's verbatim ask of record is the run's
`.spur/run/<run-id>-idea-input.md` (persisted by the pipeline `start` state on every executor surface
before any processing); the `## Requirement inventory` items trace back to it.

## Template

```markdown
# Idea Evaluation Report

## Enhanced Idea
<one-paragraph refined statement of what the idea actually requires — the "real requirement" after discovery sharpens the vague input>

## Requirement inventory
<mandatory — the coverage gate (`feature check --inventory`) parses this section, so keep the exact `- I<n> — ` item form>
- I1 — <requirement stated as an ask, not shortened> (source: "<the operator's statement, copied verbatim and in full from the run's idea-input artifact>")
- I2 — <next requirement>
- I<n> — <optional: something the operator ruled out> [deferred: excluded — <reason>]
- I<n> — <optional: work the idea calls for that belongs in its own feature> [deferred: follow-up — <feature title>]
- I<n> — <optional: a gap discovery found outside the ask> (source: discovery — <path:line evidence>) [deferred: follow-up — <feature title>]
- I<n> — <optional: an ambiguous ask> [unclear: <why it is ambiguous>] — an unclear marker does not exempt the item; it still needs coverage or an explicit deferral

## Input context
<statements of the ask that request nothing (background, thanks, examples), each quoted verbatim with why it asks for nothing; "None" when there are none>
- "<quoted statement>" — <why it asks for nothing>

## Scores

| Dimension | Score (0–5) | Rationale |
|-----------|-------------|-----------|
| **Urgency** — how soon must this ship? | <0–5> | <one sentence: what breaks or degrades without it; 0 = no time pressure, 5 = blocking users/pipeline now> |
| **Necessity** — does the product need this at all? | <0–5> | <one sentence: what gap this fills vs workaround quality; 0 = nice-to-have with easy workaround, 5 = core functionality missing> |

Score guide:
- 0 = no signal / not applicable
- 1 = minimal — workaround is fine for the foreseeable future
- 2 = low — improves quality of life, not blocking
- 3 = moderate — noticeable gap; workaround exists but costs effort
- 4 = high — significant pain point; workaround is fragile or expensive
- 5 = critical — blocking users, pipeline, or a committed deliverable

## Premises
<bulleted list of assumptions the idea rests on — things that must be true for the idea to deliver value; if any premise is false, the idea collapses or must be reshaped>

## Pros
<bulleted list of concrete benefits — what ships, what improves, what risk is reduced>

## Cons
<bulleted list of costs — complexity added, maintenance burden, scope risk, opportunity cost>

## Better Alternatives
<bulleted list of alternative approaches (if any) that could achieve a similar outcome with lower cost or risk; "None identified" if the idea is the best known approach>

## Recommendation
<proceed | reshape | drop> — <one-line rationale linking scores, premises, and pros/cons>
<!-- the first line under this heading MUST start with exactly one of proceed / reshape / drop — `--auto` routes on it -->

Stakes: <plain-English cost of proceeding vs not; reversibility; blast radius>

---

**Approve** this evaluation to continue to feature-create.
**Reject** to cancel the run (no feature created).
```

**Deferral dispositions (follow-up ledger).** A `[deferred:]` marker exempts an item from *this*
feature's AC coverage. It does not let the item vanish. Every deferral names one of two
dispositions:

- `excluded — <reason>`: the operator ruled it out. It is never filed. The handoff report lists it
  with its reason.
- `follow-up — <title>`: the work is real but belongs in another feature. feature-create files it
  (or links an existing feature) and records it in the run's follow-up ledger.

A bare `[deferred: <reason>]` with neither prefix is treated as `follow-up`, so a missing
disposition files a feature rather than silently dropping work. Discovery findings that fall outside
the ask (a gap found while verifying premises, a stale doc, an unproven claim) are inventory items
too, sourced `(source: discovery — <path:line>)`. Give each one a disposition; never leave a finding
only in prose.

## Input coverage

Later stages read the inventory, not the ask, so text missing here is lost for good. The discovery
state's `idea.check` compares the two: each sentence, list line and fenced block of the idea-input
artifact must appear, copied word for word, under `## Requirement inventory` or `## Input context`.
Several items may split one statement, and one item may quote several. Never merge or summarize
statements to shorten the list. A fenced block may be quoted in part.

**Input coverage retry.** When `.spur/run/<run-id>-idea-input-check.md` exists, the previous report lost
the statements it lists, and the run re-entered discovery. Start from
`.spur/run/<run-id>-idea-eval-report-prev.md`, keep its items and their numbers, and add each listed
statement as a new item, to an existing item's source, or under `## Input context` with the reason. Do
not file a real request as context. The third failed attempt ends the run.

## Pipeline contract

| Item | Value |
|------|--------|
| Filled instance path | `.spur/run/<run-id>-idea-eval-report.md` |
| Template home | this file |
| Requirement inventory | mandatory `## Requirement inventory` section (0887 R3); consumed by the `feature check --inventory` coverage gate (R4) |
| Input coverage | every statement of the ask quoted in the inventory or `## Input context`; checked by `idea.check` on leaving discovery |
| HITL state | `idea-eval` in `idea-pipeline.yaml` |
| Approve | continue → `feature-create` |
| Reject / cancel | → `cancelled` (no feature) |
| `--auto` (`idea_approved=true`) | `proceed`/`reshape` → `feature-create`; `drop` → `cancelled`; missing/unparseable recommendation → pauses |
