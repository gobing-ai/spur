---
name: wayfinder
description: "Chart a multi-session investigation map when the destination is too foggy to spec in one session. Creates a spur feature as the map, decomposes specifiable questions into spur tasks, and resolves them one at a time until the route becomes visible. Triggers: wayfind, chart a course, multi-session investigation, /sp:dev-find-way."
requires: [cli:spur, local-fs]
license: Apache-2.0
version: 1.0.0
created_at: 2026-07-06
updated_at: 2026-07-06
type: technique
platform: sp
tags: [wayfinding, investigation, multi-session, fog-of-war, map, exploration, workflow-core]
metadata:
  author: sp
  platforms: "claude-code,codex,antigravity,opencode,openclaw"
  category: workflow-core
  interactions:
    - reviewer
    - pipeline
  severity_levels:
    - high
    - medium
    - low
  pipeline_steps:
    - chart
    - resolve
see_also:
  - sp:brainstorm
  - sp:spur-dev
  - sp:spur-cli
  - sp:spec-decomposition
---

# sp:wayfinder — Multi-Session Investigation Map

When a loose idea is too big and foggy to spec in one session, wayfinding charts a persistent map of
investigation tickets and resolves them one at a time until the route to the destination becomes
visible. Resume with the [investigation continuation contract](../spur-dev/references/investigation-continuation.md).

**Key distinction:**
- **`sp:brainstorm`** = Ideation: generate approaches when the destination IS clear enough to decompose
- **`sp:wayfinder`** = Wayfinding: chart a map when the destination ITSELF is foggy — the spec is the destination, not the input
- **`sp:spur-dev`** = Execution: drive tasks through the pipeline once they're specifiable
- **`sp:spec-decomposition`** = Decomposition: break a clear spec into tasks

## Overview

sp's standard flow is brainstorm → spec → decompose → implement — it assumes the destination is
clear enough to decompose. Wayfinder handles the case where **the spec itself is the destination**,
requiring multiple sessions of investigation to even write. It charts the way as a **spur feature**
(the map) with child **spur tasks** (investigation tickets), then resolves them one at a time until
the route is clear.

The destination varies per effort — a spec to hand off, a decision to lock before planning starts,
or a change made in place such as a data-structure migration. Naming it is the first act of
charting; it shapes every ticket.

## When to Use

Activate sp:wayfinder when:

| Trigger Phrase | Description |
|----------------|-------------|
| "wayfind" / "chart a course" | User explicitly requests wayfinding |
| "this is too big to spec" | The idea exceeds one session's capacity |
| "multi-session investigation" | User expects multiple sessions to reach clarity |
| "find the way to X" | Destination is named but the route is unknown |
| "explore the solution space" | Open-ended exploration before committing |
| `/sp:dev-find-way` | The command entry — charting or one-ticket resolution in an isolated worktree |

**NOT for:**
- A clear spec that just needs decomposition (use `sp:spec-decomposition` instead)
- A well-understood problem needing solution options (use `sp:brainstorm` instead)
- A single-session fix or feature (use `sp:spur-dev` instead)
- Pure research without a destination (use `spur agent run` for research instead)

## Core Principles

1. **The map is a spur feature; decisions are not tasks.** The feature description IS the map body;
   only executable investigations become `spur task` children. A decision needing the operator's
   judgment lives in `## Open questions`, never in a task — apply
   [`../spur-dev/references/cross-cutting.md`](../spur-dev/references/cross-cutting.md) § What
   belongs in a task file to every candidate. Record closed answers in `## Decisions so far`, then
   create tasks for the work an answer implies.
2. **Shippable destinations still owe implementation work.** When the destination lands code, close
   the map only when the feature reaches **`Shippable: PASS`** through
   `/sp:dev-verify --all --feature <id> --fix all` (or `--skip-shippable` for a deliberate non-ship
   audit); per-task research PASS is not enough. See `sp:code-verification` Step 13.
3. **The destination fixes the scope.** State it in one line; every session orients to it before
   choosing a ticket. Work beyond it is out of scope, not fog.
4. **One ticket per session.** **Never resolve more than one ticket per session.** Deliberate,
   bounded investigation steps pair with sp's batch model: the batch driver can loop over frontier
   tickets one per session.
5. **Claim before work.** Transition the ticket to `wip` (`spur task update <wbs> wip`) before any
   work begins so concurrent sessions never collide on the same ticket.
6. **Refer by name.** Address every map and ticket as WBS + title, never a bare WBS number.
7. **The map is an index, not a store.** A decision lives in one place — its ticket or its
   Decisions-so-far line — so the map links and gists it instead of restating it.

## Process

Two modes. Either way, **Never resolve more than one ticket per session.** Verify every cited
anchor against its source file and cite the exact `path:line`; cross-check candidate tickets
against the tests in [`references/fog-and-scope.md`](references/fog-and-scope.md) and validate the
map description sections before stopping.

### Chart the Map

Invoked when the operator has a loose idea and the destination itself is foggy. Charting IS one
session's work — the session ends after the map is built. Full procedure:
[`references/charting.md`](references/charting.md).

0. **Worktree first.** Run `/sp:dev-find-way` so the runtime isolates the investigation on its own
   branch (`sp/wayfind-<slug>-<short-id>`); never `git checkout -b` in a shared tree. The
   `corpus.ungraduated-fog` gate measures the branch.
1. **Name the destination** with a discovery interview (one question at a time, always with a
   recommendation).
2. **Map the frontier breadth-first**; use the decision-brief format for each HITL choice.
3. **Create the map as a spur feature** with these sections: `## Destination`, `## Notes`,
   `## Open questions`, `## Decisions so far`, `### Not yet specified` (under Notes), and
   `### Out of scope` (under Notes). Tag it with
   `spur feature update <id> --field tags --value wayfinder-map` so `spur feature check` skips BDD
   AC validation for the prose map.
4. **Create child tasks** only for executable investigations (`spur task create "<title>" --feature <feature-id>`);
   decisions stay in `## Open questions`.
5. **Wire blocking edges** via `spur task update` so the frontier and blocked set are explicit.
6. **Populate the fog** in `### Not yet specified`; keep patches whole.
7. **Stop** after the map checks clean.

### Work Through the Map

Invoked when a map already exists (operator provides the feature ID). A ticket is optional —
without one, pick the next frontier ticket. Full procedure:
[`references/working-the-map.md`](references/working-the-map.md), including **Ticket Types** and
resolution verification.

0. **Worktree first.** Same isolated-branch rule (`sp/wayfind-<wbs>-<short-id>`); exclude tickets
   held by active `dev-find-way` markers when picking the frontier.
1. **Load the map** — the feature description, not every task body; read the destination and
   Decisions-so-far to orient.
2. **Pick the first frontier ticket** (`spur task list --feature <id> --status todo`) unless the
   operator named one.
3. **Claim it** with `spur task update <wbs> wip` before any work.
4. **Resolve it per its type**, reading the skills `## Notes` names; document open-question
   answers in `## Decisions so far` without claiming a ticket.
5. **Record and verify**: save the answer and evidence, move to `testing`,
   `/sp:dev-verify <wbs>`, then `spur task update <wbs> done` on recorded PASS. Link the answer
   from `## Decisions so far`.
6. **Graduate fog** into new child tickets and remove it from `### Not yet specified`.
7. **Rule out mis-scoped tickets** by closing them and logging one line in `### Out of scope`.
8. **Stop after ONE ticket.**

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "I can spec this now if I just think hard enough." | A foggy destination is a missing-information problem. Chart the map and resolve one ticket for the first missing piece. |
| "Let me resolve a few tickets while I'm here — it's efficient." | Each resolution clears fog that changes what the next ticket asks. Stop after one. |
| "The fog section is vague — skip it and just create tickets for what's clear." | The fog IS the value: it records the known-unknowns for the next session. Empty fog hides them. |
| "I'll auto-escalate to wayfinding when the topic looks big." | Scope judgment needs human confirmation. Always ask before charting. |
| "Making it a task gives the decision a WBS, a status, and a place in the queue." | Those are the reasons not to: a decision with a WBS looks like queued work and gets invented by an implementer. |

Extended excuse → rebuttal rows: [`references/rationalizations.md`](references/rationalizations.md).

## Red Flags

- Resolving more than one ticket in a single session.
- Charting or resolving outside an isolated worktree — on the default branch the branch-scoped
  `corpus.ungraduated-fog` gate never fires; a `git checkout -b` in a shared tree moves every other
  agent's checkout.
- Creating a map without a destination statement — the destination fixes scope.
- Starting wayfinding without operator confirmation.
- An empty or missing `### Not yet specified` section when the destination was described as foggy.
- Skipping the claim step (`spur task update <wbs> wip`) before work.
- Pre-slicing fog into ticket stubs before the questions are sharp.
- Ticketing a question the operator can answer on the spot.
- A ticket whose deliverable is a decision ("decide X", "choose A or B").
- Two tickets that read the same files or the same sources.
- A discovery ticket that omits the operator's primary subjects.
- A first cut above ~5 tickets that skipped the cohesion pair check.
- Referring to tickets by bare WBS number instead of WBS + title.
- Treating wayfinding as a replacement for brainstorming.

## Verification

Charting and resolution checklists live in
[`references/charting.md`](references/charting.md) § Charting verification and
[`references/working-the-map.md`](references/working-the-map.md) § Resolution verification. Before
claiming done:

- [ ] The session ran in its own worktree + branch (branch is not the default).
- [ ] Exactly one ticket was resolved this session (or, for charting, zero).
- [ ] Every citation names a verified anchor (`path:line`) and every decision has a home.
- [ ] Graduated fog became child tasks and mis-scoped tickets were closed into `### Out of scope`.

## Read the references

| File | Owns |
| --- | --- |
| [`references/charting.md`](references/charting.md) | Chart-the-map steps 0–7, map sections and tagging, charting verification checklist |
| [`references/working-the-map.md`](references/working-the-map.md) | Work-through-the-map steps 0–8, ticket types, evidence anchors, resolution verification checklist |
| [`references/fog-and-scope.md`](references/fog-and-scope.md) | Ask/merge/ticket/open-question/fog tests, failure modes, out-of-scope semantics |
| [`references/rationalizations.md`](references/rationalizations.md) | Extended excuse → rebuttal rows |

Also: [`../spur-dev/references/decision-brief.md`](../spur-dev/references/decision-brief.md) —
decision-brief format; [`../spur-dev/references/cross-cutting.md`](../spur-dev/references/cross-cutting.md)
— verification and task-sizing rules; [`../spur-dev/references/execution-batch.md`](../spur-dev/references/execution-batch.md)
— batch execution model.

## Platform Notes

### Claude Code

- Use `Skill(skill="sp:brainstorm", args="dev-brainstorm --context ...")` for research tickets
- Use `AskUserQuestion` to settle the map's open questions — they are conversations, not tickets
- Use `Bash` with `spur` CLI for all task/feature operations
- Use `AskUserQuestion` for the scope-check confirmation

### Other Platforms

- Delegate research via `spur agent run`; delegate task/feature operations via `spur` CLI
- Charting and resolution protocol, and the output markdown, are platform-agnostic

---

**Remember:** Wayfinding is about finding the way, not charging at the destination. Chart
deliberately. Resolve one ticket at a time. The map is the shared artifact that survives session
boundaries — keep it current.
