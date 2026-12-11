---
schema_version: 1
name: "Gateway project cards: live state, tooltip badges and lifecycle icon buttons"
status: todo
template: feature-impl
created_at: 2026-12-11T06:45:10.527Z
updated_at: "2026-12-11T06:55:30.969Z"
feature_id: K47
priority: P2
estimate_hours: 4

dependencies: ["1570"]
---

## 1571. Gateway project cards: live state, tooltip badges and lifecycle icon buttons

### Background

Implements: R11 — Gateway project cards show name, live state and the Board link at a glance; R12 — Secondary project facts are icon badges with tooltips; R13 — Card icon buttons start, stop and restart a local project through guarded gateway endpoints; R14 — Lifecycle buttons are accessible and give feedback.

Today cards show only name, prefix and path plus a remove button (packages/app/src/services/project-gateway-html.ts:157-197), and `/api/health` reports `running: entry.port > 0` (project-gateway.ts:622), which is registry state rather than liveness. Design: docs/design/project-gateway.md §11; visual tokens in root DESIGN.md.

**Refine corrections (2026-12-10)**
- Named the probe: `isPortLive(port, 200)` (packages/app/src/services/project-process.ts:232). Probes run with `Promise.all`, not serially, so N stopped entries cost ~200 ms, not N×200 ms.
- `GatewayDeps` is shared by the CLI gateway (apps/cli/src/commands/self/serve.ts:139-160) and apps/server/src/gateway.ts:46. Start reuses the existing `deps.ensureUpstream` (already passes the gateway port as reserved) through the closure's in-flight map (project-gateway.ts:534). Stop needs a new optional `deps.stopProject(entry)`; when absent the endpoint answers 501 like `removeProject` (project-gateway.ts:784). Wire it in serve.ts to `stopRegisteredProject` + `setPort(…,0)`.
- Verified: `stopRegisteredProject` ownership is path identity, not starter identity, so the gateway can stop CLI-started serves; mutation endpoints are already CSRF/host-checked by `gatewayGuard` (project-gateway.ts:228) for non-safe methods.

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

Chosen: extend the existing zero-dependency server-rendered page and its inline script, matching the remove-button pattern (fetch + inline state, no modal), because the gateway must work with no project serve running. Rejected: moving cards into the Astro Board (the gateway home must not depend on any project serve).

Contract:
- Liveness: `live = isLocalHost(host) && port>0 && await isPortLive(port)`; computed with `Promise.all` in both `index()` and `health()`; remote entries keep registry state labelled as such.
- Endpoints `POST /api/projects/{start,stop,restart}` body `{path, host?}`: 405 non-POST; 400 bad JSON/missing path; 404 unknown entry; 409 remote entry ("lifecycle is local-only"); start → closure `ensureUpstream(entry)` → `{ok, port}`; stop → `deps.stopProject(entry)` → refusal = 409 with service reason; restart = stop then start, aborting on refused stop; 501 when the dep is absent; thrown start error → 500 with message. Same `{ok, error}` shape as remove.
- Card: name link + status dot with text "Running"/"Stopped" (text, not color only); badges port (pin marker when `preferredPort` set), prefix, path — each with `title` and `aria-label` carrying the full value; remote cards show host:port and no lifecycle buttons.
- Buttons: start when stopped; stop + restart when running; remove kept. `<button type=button aria-label="Start <name>">`, disabled + `aria-busy` while in flight, inline `role=status` error text, re-fetch `/api/health` and re-render the card on success.

### Plan

- [ ] Write tests first in packages/app/tests/services/project-gateway-lifecycle.test.ts with stub upstreams/deps: liveness true/false, endpoint status matrix (405/400/404/409/501/200), restart abort on refused stop, coalescing with a concurrent proxied first request (one ensureUpstream call)
- [ ] Liveness probe in index() and health()
- [ ] Lifecycle endpoints + optional stopProject dep; wire it in apps/cli/src/commands/self/serve.ts
- [ ] Card markup, badges, icon buttons; CSS per DESIGN.md tokens; extend project-gateway-html.test.ts for markup/aria
- [ ] Inline script: handlers, busy state, inline error, card refresh; browser-check the running gateway page

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
