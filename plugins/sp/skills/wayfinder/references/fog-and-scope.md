# Fog of war and out of scope

The map is **deliberately incomplete**: chart only what the current view supports. Beyond the live
tickets lies the fog of war — the dim view of decisions and investigations you can tell are coming
without being able to pin them down yet, because they hang on questions still open. Resolving a
ticket clears the fog ahead of it, graduating whatever is now specifiable into fresh tickets.

The map's `### Not yet specified` section (nested under `## Notes`) records that dim view: the
suspected question, the area to revisit later. It is the undiscovered frontier toward the
destination — everything there is in scope, just not sharp enough to ticket.

## Ask, merge, ticket, or fog?

Sharpness alone does not earn a ticket — a ticket costs a whole session, so it must also need one
*and* be worth one on its own. Apply these tests in order:

1. **Ask now** when the question is sharp **and the operator already holds the answer** — a
   preference, a scope call, a ruling only they can make. These are decision briefs, not
   investigations. Put them to the operator in the charting session (`AskUserQuestion` where
   available), record the answer directly in `## Decisions so far`, and create no ticket.
2. **Merge** when the question is sharp and needs real work, **but a sibling ticket's session would
   answer it anyway** — same files, same sources, same body of evidence, or one is unreadable
   without the other. Cohesion beats sharpness: two sharp questions answered by one investigation
   are **one ticket**. See [`../../spur-dev/references/cross-cutting.md`](../../spur-dev/references/cross-cutting.md)
   § Task sizing.
3. **Ticket** when the question is sharp, answering it needs real work, no sibling covers it,
   **and an implementer can execute it without the operator** — research, a prototype, a codebase
   inventory, a measurement. Blocked-but-sharp still tickets.
4. **Open question** when it is sharp and needs deciding but the operator holds the judgment and is
   not available right now. It goes to the map's `## Open questions`, never to a task. This is
   test 1's deferred form: the answer still comes from the operator, in a later session.
5. **Not yet specified** when you cannot yet phrase the question sharply. Keep the fog patch whole:
   it is coarser than a ticket, and one patch may graduate into several tickets, or none, once the
   frontier reaches it.

## Three failure modes this prevents

- Charting a map, then watching the operator answer half the tickets in their next message. Those
  were briefs mis-filed as tickets (test 1) — consolidate them and record the answers.
- Charting a map the operator sends back as over-sliced. Those were cohesive investigations split
  across tickets (test 2). Splitting one body of evidence across several sessions is worse than
  merging: each session re-derives the same context, and no session sees the whole picture.
- Filing a decision as a task (test 3 vs 4). It then sits in `spur task list` looking like queued
  work; an implementing agent picks it up and either stalls or invents the decision and calls it
  done. Task files are work to be done, not questions to be answered.

**Sanity check before creating tickets:** count them. A first cut above ~5 is a signal, not a plan
— re-run test 2 across every pair before writing anything. Prefer the coarser map; a ticket that
turns out to hold two questions can be split when the frontier reaches it, but a session spent on
a fragment is spent.

`### Not yet specified` excludes what is already decided (Decisions so far), what is already a live
ticket, and what is out of scope.

## Out of scope

Fog gathers toward the destination. The destination fixes the scope, so work beyond it is out of
scope — it is not fog and does not belong in `### Not yet specified`. It gets its own
`### Out of scope` section on the map (nested under `## Notes`): work consciously ruled out of this
effort.

Out-of-scope work never graduates — the frontier stops at the destination — so it returns only if
the destination is redrawn, and then as a fresh effort, not a resumption.

Ruling something out of scope is a scoping act, not a step on the route. When an existing ticket
turns out to sit past the destination, close it and leave one line in `### Out of scope`: the gist
plus why it is out of scope, linking the closed ticket.
