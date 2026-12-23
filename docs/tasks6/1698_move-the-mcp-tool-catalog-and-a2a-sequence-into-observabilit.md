---
schema_version: 1
name: Move the MCP tool catalog and A2A sequence into Observability
status: todo
template: feature-impl
created_at: 2026-12-23T06:42:54.778Z
updated_at: "2026-12-23T06:42:55.320Z"
feature_id: A89
priority: P2
tags:
  - web
  - observability
estimate_hours: 8

---

## 1698. Move the MCP tool catalog and A2A sequence into Observability

### Background

Observability › MCP and › A2A already show outcomes. The Integrations module shows the same tools and requests again, plus the catalog, the cooperation sequence and diagnostics. This task moves the unique parts into Observability.

Implements: R5, R6, R7, R8, R12 (Observability tabs). Design: `docs/design/integrations-module-retirement.md` §3.1, §3.2.

Rubric: E8 D1 L1 C1 R1 = 12 → separate task: one module, one review.

### Requirements

- [ ] R1. Tool Detail lists every advertised tool joined by name with the operational summary: origin, read or write class, outcomes, latency, last call. Uncalled tools are listed even when the range has no calls.
- [ ] R2. Each advertised tool's input schema opens from its row. Called tools missing from a loaded catalog are marked unadvertised.
- [ ] R3. Exposure findings are visible with file, reason and remedy.
- [ ] R4. A collapsed MCP Diagnostics section holds resource templates and reads, repeated failures, recent calls and calls by actor.
- [ ] R5. Observability › A2A gains a Cooperation sequence section with the existing lifelines, filters and tooltips, and the no-inbound-member warning.
- [ ] R6. A collapsed A2A Diagnostics section holds intake by member, auth refusals, A2A tasks with trace and inbox links, and recent events.
- [ ] R7. Added sections follow the shell time range; an `a2a.since` filter still wins for the sequence.
- [ ] R8. Each added section loads and fails on its own; the tab's existing data still renders.
- [ ] R9. Update `docs/design/observability-contracts.md`.

### Acceptance Criteria

- [ ] AC1 — Observability MCP lists the full tool catalog in one table (req: R1; R2)
- [ ] AC2 — Observability MCP keeps the remaining MCP diagnostics (req: R3; R4; R7; R9)
- [ ] AC3 — Observability A2A shows the cooperation sequence as its own section (req: R5; R7)
- [ ] AC4 — Observability A2A keeps the A2A activity diagnostics (req: R6; R7)
- [ ] AC5 — A failed read affects only its own section (req: R8)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

**Chosen:** extend the two existing tabs. Move `A2aSequence` and its model from `modules/integrations/` to `modules/observability/`; move shared link, table-sort and format helpers to `apps/web/src/lib/`. The old module imports them from the new place until it is removed.

- `A2aSequence` takes `since?: string` instead of `window?: UsageWindow`. The old tab passes `sinceForWindow(window)`. Memoize the value per range selection, so a render does not refetch.
- The tool table is the union of catalog and summary rows. When the catalog read fails, show called tools with no unadvertised marks.
- Collapsed sections are native `<details>`; their reads start on first open.

**Rejected:** a second catalog table beside Tool Detail (repeats every tool name); keeping `useIntegrations` as one shared loader (one failure would blank unrelated sections).

**Invariants:** no contract change; semantic tokens and the module kit only (`DESIGN.md`).

### Plan

1. List failure cases, then write failing component tests for the merged table (uncalled, called, unadvertised, catalog failed, zero calls in range).
2. Move the helpers and the sequence with their tests; keep the old module working.
3. Build the merged Tool Detail and exposure findings.
4. Add the sequence section and the no-inbound warning.
5. Add both Diagnostics sections with their own reads.
6. Update `docs/design/observability-contracts.md`.
7. Exercise both tabs in a real browser at desktop and phone width in both themes. The repeatable proof is owned by the removal task.
8. Run `bun run spur-check` and `(cd apps/web && bun test tests/a2a-sequence.heavy.test.ts)`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: A89

### History
