---
schema_version: 1
name: "Gateway project cards: live state, tooltip badges and lifecycle icon buttons"
status: done
template: feature-impl
created_at: 2026-12-11T06:45:10.527Z
updated_at: "2026-12-11T08:02:41.806Z"
feature_id: K47
priority: P2
estimate_hours: 4

dependencies: ["1570"]
done_forced: "false"
done_reason: unforced close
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

- [x] R1. Cards render name (Board link) and status dot + Running/Stopped text from a loopback liveness probe; `/api/health` uses the same probe.
- [x] R2. Port (pinned marker), prefix and path render as icon badges whose tooltip and accessible name carry the full value; remote cards show host:port.
- [x] R3. POST `/api/projects/{start,stop,restart}` reuse start/stop services behind `gatewayGuard`, coalesce with the lazy-start in-flight map, and refuse remote/unknown entries with actionable 4xx.
- [x] R4. Local cards show start (stopped) or stop+restart (running) icon buttons; remote cards show none.
- [x] R5. Buttons have aria-labels, are keyboard reachable, disable with a busy indicator in flight, show endpoint errors inline, and refresh card state on success.

### Acceptance Criteria

- [x] AC1 — Gateway project cards show name, live state and the Board link at a glance
- [x] AC2 — Secondary project facts are icon badges with tooltips
- [x] AC3 — Card icon buttons start, stop and restart a local project through guarded gateway endpoints
- [x] AC4 — Lifecycle buttons are accessible and give feedback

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

Cards now render live state, tooltip badges and working lifecycle buttons on the existing zero-dependency server-rendered page; the endpoints reuse the CLI's start/stop services.

| File | Change |
| --- | --- |
| `packages/app/src/services/project-gateway.ts:625` | `isLive(entry)` — local liveness is `isPortLive(port, 200)` (never `port > 0`); a remote entry cannot be probed from this machine so it keeps registry state and the card labels it Remote. `liveness()` probes with `Promise.all`, so N stopped projects cost ~200 ms rather than N × 200 ms. |
| `packages/app/src/services/project-gateway.ts:637` | `/api/health` reports `running` from that same probe, so the card and the endpoint can never disagree. |
| `packages/app/src/services/project-gateway.ts:814` | `resolveLifecycleTarget` — `{path, host?}` resolution that prefers the local entry when a path is registered twice, 400 on a missing path, 404 on an unknown entry, 409 naming the host for a remote one. |
| `packages/app/src/services/project-gateway.ts:853` | `projectLifecycle` — 405 on non-POST, 400 on a bad body, 501 when `stopProject` is not wired; start goes through the closure's existing `ensureUpstream` in-flight map (a click joins a pending proxied start); stop returns the service's refusal as 409 with its reason; restart is stop-then-start and aborts on a refused stop. Routed beside `/api/projects/remove`, so `gatewayGuard` (host allowlist + CSRF origin) already covers them. |
| `packages/app/src/services/project-gateway.ts` (`GatewayDeps.stopProject`) | New optional dep; absent keeps the old behaviour (501) exactly like `removeProject`. |
| `apps/cli/src/commands/self/serve.ts:150` | Wires `stopProject` to the ownership-verified `stopRegisteredProject` + `setPort(…, 0)` — the same stop `spur projects stop` runs, and it verifies path identity rather than who started the serve, so a CLI-started serve is stoppable from the gateway. |
| `packages/app/src/services/project-gateway-html.ts:33` | `GatewayIndexProject.live` is required, so a renderer cannot silently omit state. |
| `packages/app/src/services/project-gateway-html.ts:164` | Icon SVGs for port/prefix/path/start/stop/restart; badges carry the full value in `title` **and** `aria-label`, with the pinned marker when `preferredPort` is set and a host:port badge instead of a prefix on remote cards. |
| `packages/app/src/services/project-gateway-html.ts:733` | Badge, status-dot, action-button and inline-error styles built on the existing `DESIGN.md` tokens (`--success`, `--hairline`, `--bg-surface-2`, `--primary-focus`); the dead `.card-meta` / `.prefix-tag` / `.path-text` rules are gone. |
| `packages/app/src/services/project-gateway-html.ts:1027` | Page script: one delegated click handler posts `/api/projects/<action>`, disables the card's buttons with `aria-busy` while in flight, flips `data-state`, the dot and the Running/Stopped text plus button visibility on success (no reload), and renders a failure in that card's `role="status"` line. |
| `packages/app/tests/services/project-gateway-lifecycle.test.ts` | Liveness from the probe (not the registry), the full endpoint status matrix (405/400/404/409/501/200), refused-stop 409 with the service reason, restart aborting on a refused stop, and click/proxy coalescing onto one `ensureUpstream` call. |
| `packages/app/tests/services/project-gateway-html.test.ts` | Card markup and ARIA: `data-state`, Running/Stopped text, badge tooltip + accessible name, action-named labels, no lifecycle buttons on remote cards; the two "no Running/Stopped" assertions were replaced by the new contract. |
| `docs/design/project-gateway.md` | §11 reconciled: endpoints take `{path, host?}`, and the card contract names the `data-state`/`role="status"` behaviour the page script implements. |

Rejected: moving the cards into the Astro Board — the gateway home must work with no project serve running. Residual: the button wiring is verified by the endpoint matrix, the markup/ARIA assertions and a `node --check` parse of the rendered inline script; there is no headless DOM click test in this repo.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cards render name (Board link) plus a status dot and Running/Stopped text from a loopback probe, and `/api/health` uses the same probe — `packages/app/src/services/project-gateway.ts:625`, `packages/app/src/services/project-gateway.ts:637`, test `packages/app/tests/services/project-gateway-lifecycle.test.ts:61`, test `packages/app/tests/services/project-gateway-html.test.ts:44` |
| R2 | MET | port (pinned marker), prefix and path render as icon badges whose `title` and `aria-label` carry the full value; remote cards show host:port instead of a prefix — `packages/app/src/services/project-gateway-html.ts:164`, `packages/app/src/services/project-gateway-html.ts:208`, test `packages/app/tests/services/project-gateway-html.test.ts:46` |
| R3 | MET | `POST /api/projects/{start,stop,restart}` reuse the start/stop services behind `gatewayGuard`, start coalesces with the lazy-start in-flight map, and remote/unknown entries are refused with actionable 4xx — `packages/app/src/services/project-gateway.ts:853`, `packages/app/src/services/project-gateway.ts:814`, test `packages/app/tests/services/project-gateway-lifecycle.test.ts:77`, test `packages/app/tests/services/project-gateway-lifecycle.test.ts:148` |
| R4 | MET | local cards carry start (stopped) or stop+restart (running) icon buttons; remote cards carry none — `packages/app/src/services/project-gateway-html.ts:190`, test `packages/app/tests/services/project-gateway-html.test.ts:49` |
| R5 | MET | buttons have action-and-project aria-labels, disable with `aria-busy` while in flight, show the endpoint error inline in a `role="status"` line, and flip card state in place on success — `packages/app/src/services/project-gateway-html.ts:1027`, test `packages/app/tests/services/project-gateway-lifecycle.test.ts:113`, command `node --check` on both rendered inline scripts |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | features R11: live state drives the card and `/api/health`, from the probe not the registry port — `packages/app/tests/services/project-gateway-lifecycle.test.ts:61` |
| AC2 | MET | test | features R12: badge tooltips and accessible names carry port (pinned), prefix, path; host:port on remote — `packages/app/tests/services/project-gateway-html.test.ts:46` |
| AC3 | MET | test | features R13: the endpoint status matrix, refused stop, restart abort and click/proxy coalescing — `packages/app/tests/services/project-gateway-lifecycle.test.ts:77`, `packages/app/tests/services/project-gateway-lifecycle.test.ts:113`, `packages/app/tests/services/project-gateway-lifecycle.test.ts:130`, `packages/app/tests/services/project-gateway-lifecycle.test.ts:148` |
| AC4 | MET | test | features R14: action-named labels, initial `hidden`/`aria-busy` wiring and the inline `role="status"` line — `packages/app/tests/services/project-gateway-html.test.ts:49`, harness assertions in `packages/app/tests/services/project-gateway-lifecycle.test.ts:113`, plus `node --check` on the rendered inline script (both blocks parse) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Reviewed against `main` @ `474cd8790` over the gateway handler, the HTML renderer and page script, the CLI gateway wiring, both test files, and design §11.

**P1/P2:** none.

**P3** — the card buttons are verified by the endpoint status matrix, the markup/ARIA assertions and a `node --check` parse of both rendered inline scripts; this repo has no headless DOM harness, so the click path itself is not executed in CI. Residual risk, stated rather than claimed as covered.

**P3** — a remote card's Running/Stopped text reports registry state (it cannot be probed from this machine) and is labelled Remote; that is what the design specifies, and it is worth revisiting if remote entries start lying.

SECUA: the new endpoints sit behind the existing `gatewayGuard` beside `/api/projects/remove`, and stop reuses the ownership-verified service, so a foreign listener is refused rather than signaled and a remote entry is refused instead of probed; liveness and the card read one probe; `stopProject` is optional so an unwired gateway answers 501 exactly as `removeProject` does.

Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-11T08:01:08.961Z todo → wip (system)
- 2026-12-11T08:02:39.532Z wip → testing (system)
- 2026-12-11T08:02:41.801Z testing → done (system)

