# Charting the map

The charting procedure for `sp:wayfinder` (protocol step "Chart the Map"). Charting IS one
session's work: create the map and stop; ticket resolution happens in later sessions.

0. **Worktree first.** Run `/sp:dev-find-way` so the runtime isolates the investigation on its own
   branch (`sp/wayfind-<slug>-<short-id>`). Never `git checkout -b` in a shared tree: it switches
   the checkout under every other agent using it. The `corpus.ungraduated-fog` gate measures
   `merge-base(origin/main, HEAD)..(working tree)`, so it cannot fire at all on the default branch
   — how the 2026-08-07 incident shipped.
1. **Name the destination.** Run a discovery interview (one question at a time, always with a
   recommendation) to pin down what this map is finding its way to — the spec, decision, or
   change. The destination fixes the scope, so settle it first; verify it is one concrete
   sentence before proceeding.
2. **Map the frontier breadth-first.** Fan out across the whole space rather than deep on any one
   thread, surfacing open decisions and the first steps takeable now. Use the decision-brief
   format for each HITL choice (`../../spur-dev/references/decision-brief.md`).
3. **Create the map as a spur feature.** `spur feature create "<destination>"`. The feature body
   carries these sections:
   - `## Destination` — the one-line destination statement
   - `## Notes` — domain context, skills every session consults, standing preferences. Fog and
     scope cuts live **under** Notes as `###` subsections, not as standalone `##` sections — the
     `corpus.ungraduated-fog` gate matches `### Not yet specified` and `### Out of scope` (nested
     under Notes), so a top-level `##` heading the gate cannot see is a defect.
   - `## Open questions` — sharp decisions that need the operator's judgment (never tasks). Each
     carries the question, why only the operator can settle it, and what it blocks. Resolve in
     conversation, then move the answer to Decisions so far.
   - `## Decisions so far` — empty on creation; one line per resolved question or ticket (the
     decision, or WBS + title + one-line gist).
   - `### Not yet specified` — the fog of war: in-scope questions you can sense but cannot yet
     phrase sharply enough to ticket. Nested under `## Notes`.
   - `### Out of scope` — work consciously ruled beyond this destination. Nested under `## Notes`.
   - Tag the feature as a wayfinder map: `spur feature update <id> --field tags --value wayfinder-map`.
     The `wayfinder-map` tag tells `spur feature check` to skip BDD AC validation — maps carry a
     prose no-AC disclaimer instead of Gherkin scenarios, so without the tag the checker flags a
     false error. Validate the tag with `spur feature show <id> --json` before moving on.
4. **Create child tasks only for executable investigations.** `spur task create "<title>" --feature <feature-id>`
   for each sharp question **an implementer can answer without the operator** — research,
   prototype, inventory, measurement. Questions needing the operator's judgment go to
   `## Open questions` instead. Ticket types (see `working-the-map.md § Ticket Types`) determine
   which skill resolves each task.
5. **Wire blocking edges.** After all tickets exist (they need IDs before they reference each
   other), set dependencies via `spur task update`. Wiring sorts tickets into the frontier (open,
   unblocked, unclaimed) and the blocked set.
6. **Populate the fog.** Everything you cannot yet specify stays in `### Not yet specified` —
   sketch it as loosely or fully as the view allows. Keep fog patches whole; do not pre-slice a
   patch into ticket-sized pieces, since one patch may graduate into several tickets, or none.
7. **Stop.** Charting is one session's work: verify the map checks clean, then hand off.

## Charting verification

- [ ] The session ran in its own worktree + branch (`git rev-parse --git-dir` ≠
      `--git-common-dir`; branch is not the default).
- [ ] Destination is a single, concrete sentence (not a paragraph, not a vague noun phrase).
- [ ] Map feature exists (`spur feature show <id>` returns clean).
- [ ] Feature description has all six sections: Destination, Notes, Open questions, Decisions so
      far (empty), Not yet specified, Out of scope.
- [ ] No task's deliverable is a decision — every ticket is executable by an implementer without
      the operator. Decisions sit in `## Open questions`.
- [ ] Every specifiable question has a child task with a sharp, answerable question in its body.
- [ ] Blocking edges are wired (tasks that depend on others list them in their dependency graph).
- [ ] No ticket pre-slices fog — every ticket's question is precise enough to answer in one
      session.
- [ ] No two tickets would be answered by the same investigation — every pair passed the cohesion
      test (`fog-and-scope.md` § Fog of War, test 2).
- [ ] The operator's primary subjects are covered by a frontier ticket, not deferred behind one.
