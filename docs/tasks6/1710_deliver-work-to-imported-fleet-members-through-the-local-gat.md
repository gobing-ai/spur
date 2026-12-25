---
schema_version: 1
name: Deliver work to imported fleet members through the local gateway
status: done
template: feature-impl
created_at: 2026-12-24T01:24:59.744Z
updated_at: "2026-12-24T13:11:17.982Z"
feature_id: G93
priority: P1
tags:
  - auth
  - fleet
estimate_hours: 5

dependencies: ["1709"]
ac_altitude: graduating
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
---

## 1710. Deliver work to imported fleet members through the local gateway

### Background

The tracked `macmini-coder` declaration references `MACMINI_A2A_URL` and `SPUR_A2A_TOKEN`; the deployed token value is not a planning premise. After pairing, its members should be usable without either variable.

Contract: `docs/design/unified-auth-and-pairing.md`. Decision: ADR-164.

Rubric: E5 D1 L2 C1 R1 = 10 → decompose; changes the fleet, not the gateway.

Verified premises (2026-12-23):

- The tracked Mac mini member references an outbound token variable: `.spur/config.yaml:308`
- Member addresses resolve in one place: `packages/app/src/services/a2a-member-address.ts:66`
- The transport has one injectable fetch: `packages/app/src/services/a2a-member-transport.ts:356`
- `authEnv` is a member field: `packages/config/src/index.ts:585`

**Refine corrections (2026-12-23)**

- The tracked declaration confirms credential variable names (`.spur/config.yaml:308`) only; runtime token equality is unverified and unnecessary. Replace the background claim and use synthetic two-install delivery evidence.
- Address resolution currently rejects remote project entries (`packages/app/src/services/a2a-member-address.ts:66`), and the transport owns not-started vs outcome-unknown (`packages/app/src/services/a2a-member-transport.ts:1649`). Use the new imported projection without changing declared routes. Await 1709 route identity and status contract.

### Requirements

- [x] R1. Members in a peer's inventory appear in fleet listings with their origin and availability.
- [x] R2. Work sent to an imported member goes through the local gateway route with the machine-local token and returns results like a declared remote member.
- [x] R3. Declared members, including `a2aEnv` with `authEnv`, behave as before and win name conflicts.
- [x] R4. An unavailable peer fails the send with a clear reason and never resends work whose outcome is unknown.
- [x] R5. The docs show how to replace a `MACMINI_A2A_URL` style declaration; Spur does not edit the operator's config.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Peer projects and members appear and stay current (req: R1; R2; R3; R4; R5)
  Given two isolated installs with an imported member, a conflicting declared entry, and no migration environment variables
  When the operator lists members, sends/cancels actual work, then triggers an unavailable peer and a lost response
  Then declared precedence holds, routed delivery uses the gateway, ambiguous sends are not retried, and the documented migration requires no config rewrite
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- Consume 1709's imported member projection with peer origin, authoritative owning project route identity, stable member instance ID and availability. Merge it at fleet resolution/listing reads; declared IDs win, ambiguity refuses dispatch. Never write fleet declarations or user environment. Resolve imported members in `packages/app/src/services/a2a-member-address.ts` only to the known local gateway route, using the existing card URL grammar `/<alias>/a2a/members/<encoded instance id>/.well-known/agent-card.json` as applicable to the landed card suffix. Preserve ordinary declared `a2a`/`a2aEnv`/`project` and member `authEnv` behavior.
- Use the 1705 loopback credential helper on the local gateway hop only. Never expose peer bearer/host to the member transport or rewrite declared auth; the gateway substitutes its pair credential under 1709's policy. Preserve transport task identity and outcome semantics (`packages/app/src/services/a2a-member-transport.ts`). Clearly unavailable before an actual send yields not-started; after acceptance or an ambiguous send, report outcome-unknown and do not resend. Results/cancel/status use the same resolved route. No alternate A2A transport, duplicate inbox claim or fleet state owner.
- `docs/design/fleet-config-declaration.md` and `a2a-member-transport.md` document the optional `MACMINI_A2A_URL` migration and retain manually declared members. Hand event and sanitized delivery receipt to 1711; never assert the user's current secret values.

### Plan

- [x] 1. Confirm landed 1709 inventory/route contract. Add failing resolution, collision, unavailable and outcome-unknown checks in `packages/app/tests/services/a2a-member-address.test.ts` and `packages/app/tests/services/a2a-member-transport.test.ts`.
- [x] 2. Merge projection into fleet resolution/status (`packages/app/src/services/peer-imports.ts`, `packages/app/src/services/fleet-service.ts`, `packages/app/src/services/member-dispatch.ts`, `apps/cli/src/commands/agent/shared.ts`, `apps/cli/src/commands/agent/status.ts`, `apps/cli/src/commands/agent/list.ts`) and wire imported local gateway card route with correct local client auth. Keep declared auth unchanged; verify no request bypasses the gateway or forwards a local bearer to the peer.
- [x] 3. Run actual two-install A2A dispatch, status, cancel and lost-response cases with legacy URL/token variables absent; capture actual task IDs, outcome-unknown/no-resend and sanitized observations for 1711.
- [x] 4. Update migration docs (`docs/design/fleet-config-declaration.md`, `docs/design/a2a-member-transport.md`), add listing coverage in `apps/cli/tests/commands/agent/status.test.ts`, run focused app/CLI tests and the task gate.

### Solution

Goal: project paired-peer fleet members into this install's fleet roster and listing with peer origin and availability, resolve an imported member's card URL only to the local gateway route with the machine-local loopback credential on that hop, and keep declared members and declared auth unchanged.
Non-goals: editing the operator's config or environment, gateway/peer pairing changes, a second A2A transport or fleet state store, and release-level two-install certification (1711).
ACs addressed this pass: AC1 (R1; R2; R3; R4; R5).

| Site | Change |
| --- | --- |
| `packages/app/src/services/peer-imports.ts:246` | `resolveImportedMembersForFleet` merges imported rows into the fleet roster: a declared instance/local id wins and is dropped, two imported rows sharing an instance id become `alias-ambiguous`. |
| `packages/app/src/services/peer-imports.ts:269` | `importedMemberUnavailableReason` gives each unavailable/missing/ambiguous row a peer-naming reason used before any send. |
| `packages/app/src/services/fleet-service.ts:175` | `ResolvedFleetMember.imported` carries the peer inventory row (origin, owning project prefix, availability) on the resolved member. |
| `packages/app/src/services/fleet-service.ts:1091` | `listFleetMembers` appends imported rows (local declaration/registry conflicts filtered) to the declared roster. |
| `packages/app/src/services/fleet-service.ts:1063` | `listAgentSpecs` lists imported members as `fleet:imported` a2a specs with `config.origin`/`config.available`, never shadowing local specs; `specs()` stays declaration-only so autostart is unaffected. |
| `packages/app/src/services/member-dispatch.ts:129` | `memberDelivery` routes an available imported member remote through the local gateway and refuses an unavailable/ambiguous one with its peer-named reason. |
| `packages/app/src/services/a2a-member-address.ts:81` | `resolveImportedMemberCardTarget` resolves only to `http://localhost:<gateway.port>/<peer>-<prefix>/a2a/members/<encoded id>/.well-known/agent-card.json`, refusing shadowed, ambiguous, unavailable or missing members and a gateway that is not answering. |
| `packages/app/src/services/a2a-member-address.ts:247` | `envProjectCardRefResolver` routes imported members through the imported resolver and keeps the declared project-member resolver unchanged. |
| `packages/app/src/services/a2a-member-transport.ts:48` | `A2aMemberRef.imported` lets the client recognise an imported target; `withCardRef` (`:921`) resolves it per dispatch like a project-addressed member. |
| `packages/app/src/services/a2a-member-transport.ts:527` | The outbound request attaches the 1705 loopback machine-local token only for an imported member on the loopback hop; declared `authEnv`/`tokenCommand` behaviour is untouched. |
| `packages/app/src/services/a2a-member-transport.ts:572` | An answered non-2xx error carries `a2aStatus`, so a gateway refusal stays distinguishable from a lost response. |
| `packages/app/src/services/a2a-member-transport.ts:1986` | After an imported send was attempted, a thrown non-status error settles the claim `accepted` and returns `outcome-unknown` (never a not-started retry); a gateway or peer refusal stays not-started. |
| `packages/app/src/services/a2a-member-transport.ts:1595` | `doctor` reports `loopback` credential readiness for an imported member and probes the gateway-resolved card instead of a member variable. |
| `apps/cli/src/commands/agent/shared.ts:177` | `specOrigin` reports `{source:'imported', origin, available}` for `fleet:imported` specs. |
| `apps/cli/src/commands/agent/status.ts:57` | `spur agent status` JSON rows carry `source`/`origin`/`available`; text rows append `imported from <peer>` with `(unavailable)` when needed. |
| `apps/cli/src/commands/agent/list.ts:66` | `spur agent list --specs` JSON and text carry the same imported origin and availability. |
| `packages/app/tests/services/a2a-member-address.test.ts:168` | Imported resolution checks: gateway route, unavailable peer, missing entry, ambiguous peers, declared-conflict shadowing, no gateway, env resolver wiring. |
| `packages/app/tests/services/a2a-member-transport.test.ts:937` | Imported delivery over a real local HTTP stub: gateway prefix, machine-local token on every hop, no peer credential, unavailable refusal, lost-response outcome-unknown/no-resend, answered-refusal not-started, doctor readiness. |
| `packages/app/tests/services/imported-fleet-members.test.ts:1` | Fleet roster/listing merge: origin and availability, declared precedence, ambiguous and unavailable peer delivery. |
| `apps/cli/tests/commands/agent/status.test.ts:98` | CLI listing proof: imported row carries origin/availability, declared member wins the collided id. |
| `docs/design/fleet-config-declaration.md:164` | Optional `MACMINI_A2A_URL` / `SPUR_A2A_TOKEN` replacement steps through pairing; Spur never edits operator config. |
| `docs/design/a2a-member-transport.md:371` | Imported-member contract: local gateway-only address, loopback credential on that hop, outcome semantics, listing/doctor fields, migration pointer. |

Verification evidence: `.spur/run/1710-delivery/receipt.json` (two-install dispatch/status/cancel/lost-response probe with real gateways, pairing and peer listener; task id `task-1`, `outcome-unknown` with zero resends, upstream saw only the peer gateway credential, legacy variables absent), `.spur/run/1710-public-surface-probe.txt` (CLI listing probe over a throwaway home), `.spur/run/1710-light-gate.log` + `.spur/run/1710-check-receipt.json` (`bun apps/cli/src/index.ts task gate 1710 light` PASS).
Handoff to 1711: imported member `alpha-coder` from peer `beta-peer`; dispatch through `/beta-peer-alpha/a2a/members/alpha-coder/*`; local gateway hop carries the machine-local token, the peer sees only its own gateway credential; unavailable pre-send is `not-started` naming the peer, lost response is `outcome-unknown` and never resent; `spur agent status` shows `source: "imported"`, `origin`, `available`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-member-address.test.ts tests/services/a2a-member-transport.test.ts tests/services/a2a-remote-dialog.test.ts tests/services/agent-process-status.test.ts tests/services/api-auth.test.ts tests/services/board-session.test.ts tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/fleet-service.test.ts tests/services/gateway-daemon.test.ts tests/services/hub-profile-doctor.test.ts tests/services/imported-fleet-members.test.ts tests/services/local-ingress.test.ts tests/services/local-token.test.ts tests/services/loopback-client.test.ts tests/services/member-dispatch.test.ts tests/services/peer-certificate.test.ts tests/services/peer-imports.test.ts tests/services/peer-pairing.test.ts tests/services/peer-store.test.ts tests/services/peer-sync.test.ts tests/services/project-gateway-api-auth.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway-session.test.ts tests/services/project-gateway.test.ts tests/services/project-start-identity.test.ts tests/services/project-start.test.ts tests/services/project-stop.test.ts tests/services/projects-summary.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/session-rate-limit.test.ts tests/settings/noun-status.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/agent/caller.test.ts tests/commands/agent/list.test.ts tests/commands/agent/shared.test.ts tests/commands/agent/status.test.ts tests/commands/mcp-gateway.test.ts tests/commands/mcp.test.ts tests/commands/projects-all.test.ts tests/commands/projects-list-url.test.ts tests/commands/projects-port.test.ts tests/commands/projects-prefix.test.ts tests/commands/projects-signals.test.ts tests/commands/projects.test.ts tests/commands/self/serve.test.ts tests/commands/serve-gateway.heavy.test.ts tests/commands/serve-gateway.test.ts tests/commands/shared-options.test.ts tests/commands/status-command-tree.test.ts tests/commands/status-gateway.test.ts tests/mcp-agent-interop.test.ts tests/services/peer-ssh.test.ts tests/shared-option-parity.test.ts tests/status-runner.test.ts (PASS) |
| R2 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-member-address.test.ts tests/services/a2a-member-transport.test.ts tests/services/a2a-remote-dialog.test.ts tests/services/agent-process-status.test.ts tests/services/api-auth.test.ts tests/services/board-session.test.ts tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/fleet-service.test.ts tests/services/gateway-daemon.test.ts tests/services/hub-profile-doctor.test.ts tests/services/imported-fleet-members.test.ts tests/services/local-ingress.test.ts tests/services/local-token.test.ts tests/services/loopback-client.test.ts tests/services/member-dispatch.test.ts tests/services/peer-certificate.test.ts tests/services/peer-imports.test.ts tests/services/peer-pairing.test.ts tests/services/peer-store.test.ts tests/services/peer-sync.test.ts tests/services/project-gateway-api-auth.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway-session.test.ts tests/services/project-gateway.test.ts tests/services/project-start-identity.test.ts tests/services/project-start.test.ts tests/services/project-stop.test.ts tests/services/projects-summary.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/session-rate-limit.test.ts tests/settings/noun-status.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/peer-import-health.test.ts tests/peer-import-sync.test.ts tests/peer-listener.test.ts tests/peer-proxy.test.ts tests/peers-ssh-rotate-unpair.test.ts tests/peers.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS) |
| R3 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-member-address.test.ts tests/services/a2a-member-transport.test.ts tests/services/a2a-remote-dialog.test.ts tests/services/agent-process-status.test.ts tests/services/api-auth.test.ts tests/services/board-session.test.ts tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/fleet-service.test.ts tests/services/gateway-daemon.test.ts tests/services/hub-profile-doctor.test.ts tests/services/imported-fleet-members.test.ts tests/services/local-ingress.test.ts tests/services/local-token.test.ts tests/services/loopback-client.test.ts tests/services/member-dispatch.test.ts tests/services/peer-certificate.test.ts tests/services/peer-imports.test.ts tests/services/peer-pairing.test.ts tests/services/peer-store.test.ts tests/services/peer-sync.test.ts tests/services/project-gateway-api-auth.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway-session.test.ts tests/services/project-gateway.test.ts tests/services/project-start-identity.test.ts tests/services/project-start.test.ts tests/services/project-stop.test.ts tests/services/projects-summary.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/session-rate-limit.test.ts tests/settings/noun-status.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/agent/caller.test.ts tests/commands/agent/list.test.ts tests/commands/agent/shared.test.ts tests/commands/agent/status.test.ts tests/commands/mcp-gateway.test.ts tests/commands/mcp.test.ts tests/commands/projects-all.test.ts tests/commands/projects-list-url.test.ts tests/commands/projects-port.test.ts tests/commands/projects-prefix.test.ts tests/commands/projects-signals.test.ts tests/commands/projects.test.ts tests/commands/self/serve.test.ts tests/commands/serve-gateway.heavy.test.ts tests/commands/serve-gateway.test.ts tests/commands/shared-options.test.ts tests/commands/status-command-tree.test.ts tests/commands/status-gateway.test.ts tests/mcp-agent-interop.test.ts tests/services/peer-ssh.test.ts tests/shared-option-parity.test.ts tests/status-runner.test.ts (PASS) |
| R4 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-member-address.test.ts tests/services/a2a-member-transport.test.ts tests/services/a2a-remote-dialog.test.ts tests/services/agent-process-status.test.ts tests/services/api-auth.test.ts tests/services/board-session.test.ts tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/fleet-service.test.ts tests/services/gateway-daemon.test.ts tests/services/hub-profile-doctor.test.ts tests/services/imported-fleet-members.test.ts tests/services/local-ingress.test.ts tests/services/local-token.test.ts tests/services/loopback-client.test.ts tests/services/member-dispatch.test.ts tests/services/peer-certificate.test.ts tests/services/peer-imports.test.ts tests/services/peer-pairing.test.ts tests/services/peer-store.test.ts tests/services/peer-sync.test.ts tests/services/project-gateway-api-auth.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway-session.test.ts tests/services/project-gateway.test.ts tests/services/project-start-identity.test.ts tests/services/project-start.test.ts tests/services/project-stop.test.ts tests/services/projects-summary.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/session-rate-limit.test.ts tests/settings/noun-status.test.ts (PASS) |
| R5 | MET | docs/design/fleet-config-declaration.md:164, docs/design/a2a-member-transport.md:371 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/a2a-member-address.test.ts tests/services/a2a-member-transport.test.ts tests/services/a2a-remote-dialog.test.ts tests/services/agent-process-status.test.ts tests/services/api-auth.test.ts tests/services/board-session.test.ts tests/services/caller-registry.test.ts tests/services/exposure-guard.test.ts tests/services/fleet-service.test.ts tests/services/gateway-daemon.test.ts tests/services/hub-profile-doctor.test.ts tests/services/imported-fleet-members.test.ts tests/services/local-ingress.test.ts tests/services/local-token.test.ts tests/services/loopback-client.test.ts tests/services/member-dispatch.test.ts tests/services/peer-certificate.test.ts tests/services/peer-imports.test.ts tests/services/peer-pairing.test.ts tests/services/peer-store.test.ts tests/services/peer-sync.test.ts tests/services/project-gateway-api-auth.test.ts tests/services/project-gateway-counters.test.ts tests/services/project-gateway-dial.test.ts tests/services/project-gateway-edge.test.ts tests/services/project-gateway-events.test.ts tests/services/project-gateway-exposure.test.ts tests/services/project-gateway-forwarded.test.ts tests/services/project-gateway-html.test.ts tests/services/project-gateway-lifecycle.test.ts tests/services/project-gateway-mcp.test.ts tests/services/project-gateway-session.test.ts tests/services/project-gateway.test.ts tests/services/project-start-identity.test.ts tests/services/project-start.test.ts tests/services/project-stop.test.ts tests/services/projects-summary.test.ts tests/services/self-status-gateway.test.ts tests/services/self-status.test.ts tests/services/session-rate-limit.test.ts tests/settings/noun-status.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/agent/caller.test.ts tests/commands/agent/list.test.ts tests/commands/agent/shared.test.ts tests/commands/agent/status.test.ts tests/commands/mcp-gateway.test.ts tests/commands/mcp.test.ts tests/commands/projects-all.test.ts tests/commands/projects-list-url.test.ts tests/commands/projects-port.test.ts tests/commands/projects-prefix.test.ts tests/commands/projects-signals.test.ts tests/commands/projects.test.ts tests/commands/self/serve.test.ts tests/commands/serve-gateway.heavy.test.ts tests/commands/serve-gateway.test.ts tests/commands/shared-options.test.ts tests/commands/status-command-tree.test.ts tests/commands/status-gateway.test.ts tests/mcp-agent-interop.test.ts tests/services/peer-ssh.test.ts tests/shared-option-parity.test.ts tests/status-runner.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/peer-import-health.test.ts tests/peer-import-sync.test.ts tests/peer-listener.test.ts tests/peer-proxy.test.ts tests/peers-ssh-rotate-unpair.test.ts tests/peers.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature: G93

### History

- 2026-12-24T13:10:10.244Z todo → wip (system)
- 2026-12-24T13:11:17.698Z wip → testing (system)
- 2026-12-24T13:11:17.977Z testing → done (system)

