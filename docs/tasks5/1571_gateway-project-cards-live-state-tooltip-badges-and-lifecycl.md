---
schema_version: 1
name: "Gateway project cards: live state, tooltip badges and lifecycle icon buttons"
status: todo
template: feature-impl
created_at: 2026-12-11T06:45:10.527Z
updated_at: "2026-12-11T06:45:50.722Z"
feature_id: K47
priority: P2
estimate_hours: 4

dependencies: ["1570"]
---

## 1571. Gateway project cards: live state, tooltip badges and lifecycle icon buttons

### Background

Implements: R11 — Gateway project cards show name, live state and the Board link at a glance; R12 — Secondary project facts are icon badges with tooltips; R13 — Card icon buttons start, stop and restart a local project through guarded gateway endpoints; R14 — Lifecycle buttons are accessible and give feedback.

Today cards show only name, prefix and path plus a remove button (packages/app/src/services/project-gateway-html.ts:157-197), and `/api/health` reports `running: entry.port > 0` (project-gateway.ts:622), which is registry state rather than liveness. Design: docs/design/project-gateway.md §11; visual tokens in root DESIGN.md.

### Requirements

- [ ] R1. Cards render name (Board link) and status dot + Running/Stopped text from a loopback liveness probe; `/api/health` uses the same probe.
- [ ] R2. Port (pinned marker), prefix and path render as icon badges whose tooltip and accessible name carry the full value; remote cards show host:port.
- [ ] R3. POST `/api/projects/{start,stop,restart}` reuse start/stop services behind `gatewayGuard`, coalesce with the lazy-start in-flight map, and refuse remote/unknown entries with actionable 4xx.
- [ ] R4. Local cards show start (stopped) or stop+restart (running) icon buttons; remote cards show none.
- [ ] R5. Buttons have aria-labels, are keyboard reachable, disable with a busy indicator in flight, show endpoint errors inline, and refresh card state on success.

### Acceptance Criteria

- [ ] AC1 — Gateway project cards show name, live state and the Board link at a glance
- [ ] AC2 — Secondary project facts are icon badges with tooltips
- [ ] AC3 — Card icon buttons start, stop and restart a local project through guarded gateway endpoints
- [ ] AC4 — Lifecycle buttons are accessible and give feedback

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Chosen: extend the existing zero-dependency server-rendered page and its inline script, matching the remove-button pattern (modal-free, fetch + inline state), because the gateway must work offline under strict CSP. Rejected: moving cards into the Astro Board (the gateway home must not depend on any project serve). Invariants: mutation endpoints share the remove endpoint's guard; restart = stop then start; no page reload on success.

### Plan

- [ ] Liveness probe in index() and health()
- [ ] Lifecycle endpoints + guard + coalescing
- [ ] Card markup: status, badges with title/aria, icon buttons; CSS per DESIGN.md tokens
- [ ] Inline script: click handlers, busy state, inline error, state refresh
- [ ] Tests in packages/app/tests/services/project-gateway*.test.ts; browser-check the page

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
