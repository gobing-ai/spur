# Working through the map

The one-ticket resolution procedure for `sp:wayfinder` (protocol step "Work Through the Map").
Invoked when a map already exists (operator provides the feature ID). A ticket is optional — without
one, pick the next frontier ticket, not the operator's preference.

0. **Worktree first.** Same rule as charting (`sp/wayfind-<wbs>-<short-id>`): steps 6 and 7 remove
   fog from the map, and the gate that checks the removal measures the branch, not the commit. The
   `wip` claim lands only in the worktree until the merge, so `/sp:dev-find-way` excludes tickets
   held by other active `dev-find-way` worktree markers when picking the frontier.
1. **Load the map** — the feature description (the low-res view), not every task body. Read the
   destination and Decisions-so-far to orient; verify the map is the one the operator named. On
   resume, reconcile the recorded branch, revision and marker against the current tree before
   acting — the handoff points at evidence and never replaces the tree or the source records
   (https://aaronstovall.com/blog/building-handoff-artifacts-for-agents-that-work-across-sessions/).
2. **Pick the first frontier ticket.** Query: `spur task list --feature <id> --status todo` — the
   first open, unblocked, unclaimed task. If the operator named one, use it instead. Verify the
   chosen ticket is not held by another session's active marker.
3. **Claim it.** `spur task update <wbs> wip` — before any work.
4. **Resolve it per its type.** Zoom only for the evidence the ticket names: read related or closed
   ticket bodies on demand, and consult the skills the feature's `## Notes` block names.

   | Ticket Type | Resolution method | Records |
   |---|---|---|
   | **Research** | Fact-finding, doc reading, API exploration. Delegate to `sp:brainstorm` or deep-research via `spur agent run`. | Linked summary as a task artifact |
   | **Prototype** | Sketch, outline, pseudocode, or similar research artifact to react to. | Linked artifact |
   | **Task** | Literal manual work — nothing to prototype or research. Moving data, provisioning access. | Checklist in task body; resolved once every checklist item is done |

   Keep each ticket a timeboxed investigation: stop as soon as the ticket's question is answered,
   and discard throwaway scratch work once the answer is recorded (https://www.jamesshore.com/v2/books/aoad1/spike_solutions).

   **Search routing** (ADR-147). For concept or cross-file questions, use
   `spur self search "<query>" --mode fuzzy --json` against the worktree. Use `rg` for
   literal or exhaustive searches and when fuzzy search reports a skipped reason.

   An open question from the map is **not** resolved this way. Settle it with the operator in
   conversation (`AskUserQuestion` where available) and record the answer directly in
   `## Decisions so far` — no task is claimed, and it does not consume the session's one ticket.

   **Boundary.** A resolution authors research/specification sections — it never implements, so
   never invoke `/sp:dev-run` or `/sp:dev-run --all` from one. File executable prototypes as
   separate implementation tasks with their own acceptance criteria and lifecycle. Use local reads
   and the `spur` CLI; no network search, no MCP tools. Write Solution/Testing/Review with
   `spur task update <wbs> --section <name> --from-file <path>`, keeping the existing Requirements
   and AC.

   **Evidence anchors.** Resolve every cited line for real — `grep -n "^## <wbs> " <evidence-file>`
   — and never copy a line number from another ticket's example. Re-read each cited line before
   finishing, verify it names the requirement's subject, and cite the exact `path:line` in the
   resolution.

5. **Record and verify.** Save the answer and evidence. Run `spur task update <wbs> testing`,
   then `/sp:dev-verify <wbs>`. With recorded PASS and status `testing`, run
   `spur task update <wbs> done`. Report denied transitions. Once `done`, link the answer
   from `## Decisions so far`.
6. **Graduate fog into new tickets.** Any fog the answer has made specifiable becomes fresh child
   tasks (create-then-wire). Clear each graduated patch from `### Not yet specified` so it lives
   only as its new ticket. Keep both actions together — deleting the fog without creating the
   ticket destroys the only record the work was ever identified; the `corpus.ungraduated-fog`
   sweep retired in 0775, so enforcement is review-time discipline.
7. **Rule out mis-scoped tickets.** If the answer reveals a ticket sits beyond the destination,
   close it and add one line to `### Out of scope` (the gist + why it is out of scope, linking the
   closed ticket). A scope boundary is not a step on the route — it stays out of
   `## Decisions so far`.
8. **Stop after ONE ticket.** Never resolve more than one per session.

## Ticket Types

Each ticket carries its type in the task body or a tag, signaling which skill resolves it. **Every
type here is executable by an implementer** — that is what makes it a task at all. Decisions are
not on this list; they live in the map's `## Open questions`.

| Type | Label | Resolved by | When to use |
|------|-------|-------------|-------------|
| Research | `wayfinder:research` | `sp:brainstorm` / `spur agent run` | Knowledge outside the current working directory is required |
| Prototype | `wayfinder:prototype` | Research artifact | "How should it look/behave?" is the key question |
| Task | `wayfinder:task` | Manual checklist | Literal work with nothing to decide, prototype, or research |

## Resolution verification

- [ ] The session ran in its own worktree + branch (`git rev-parse --git-dir` ≠
      `--git-common-dir`; branch is not the default).
- [ ] Exactly one ticket was resolved this session.
- [ ] The ticket was claimed (`wip`) before work began.
- [ ] The resolution is recorded in the task body (not just a status transition — the answer is
      written down).
- [ ] The map's `## Decisions so far` has one new line: WBS + title + one-line gist.
- [ ] Any graduated fog was removed from `### Not yet specified` and created as new child tasks.
- [ ] Any mis-scoped tickets were closed and recorded in `### Out of scope`.
