---
schema_version: 1
name: Pair over SSH, refresh pairs and unpair
status: done
template: feature-impl
created_at: 2026-12-24T01:24:59.743Z
updated_at: "2026-12-24T11:53:30.130Z"
feature_id: G93
priority: P1
tags:
  - auth
  - pairing
estimate_hours: 6

dependencies: ["1707"]
ac_altitude: graduating
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
---

## 1708. Pair over SSH, refresh pairs and unpair

### Background

With SSH access the operator should not have to copy a code. Pairs also need to be refreshed and ended safely, including when the other machine is off.

Contract: `docs/design/unified-auth-and-pairing.md`. Decision: ADR-164.

Rubric: E6 D2 L2 C1 R1 = 12 → decompose; depends on the exchange but is reviewable alone.

Verified premises (2026-12-23):

- Caller records carry expiry, which rotation uses: `packages/app/src/services/caller-registry.ts:43`
- `projects` has no `unpair` verb today: `apps/cli/src/commands/projects.ts:128`

**Refine corrections (2026-12-23)**

- Current `rotateCaller` replaces the digest immediately (`packages/app/src/services/caller-registry.ts:273`); it cannot implement the proposed overlapping peer-token rotation. Define a peer-only staged generation with bounded overlap and explicit first-use retirement.
- SSH invitation and unpair were covered but SSH diagnostics and interrupted rotation had no executable acceptance mapping. Add the stub and real peer route tests. Await 1707 stable identity, pinned exchange and pending-store contract.

### Requirements

- [x] R1. `spur projects pair --host <h>` without `--code` gets an invite over SSH and completes the exchange with nothing to type beyond what SSH itself asks.
- [x] R2. SSH failure, a missing or incompatible Spur, and a stopped peer gateway each give a distinct message with the next step, including how to use `--code`.
- [x] R3. Pairing a paired host again replaces both tokens and keeps one pair.
- [x] R4. Tokens within 30 days of expiry rotate automatically; the old one works until the new one is first used.
- [x] R5. `spur projects unpair --host <h> [--json]` revokes locally first, removes the peer record, and tells the peer when reachable; otherwise it prints the command to run there.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Pairing by SSH connects two machines with one command (req: R1; R2; R3; R4)
  Given two isolated peers with a fixed-command SSH stub and controllable expiry
  When the operator pairs, repeats pairing, exercises distinct SSH failures and rotates near expiry
  Then one record survives, failures give the correct recovery, and the old token retires on first authorized new-token use or original expiry

Scenario: AC2 — Unpair revokes access even when the peer is offline (req: R5)
  Given a live local gateway paired to an unreachable peer
  When unpair runs locally and the old credential is presented on the next request
  Then local access is revoked, imported entries disappear and output names the remote cleanup step
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-24T02:57:17.941Z

Closed: staged overlap applies only to paired peer credentials, ending on first authorized use of the replacement or the original expiry. Ordinary caller rotation retains its current semantics.

### Design

- Keep SSH in the CLI process under the existing named `spur projects pair` command. Use existing argv executor to invoke the fixed remote `spur projects pair --invite --json` command. Validate host and local options before spawn; no option-shaped host, shell expansion or ambient secret arguments. Preserve OpenSSH host verification and interactive prompts; parse bounded structured output and distinguish SSH failure, missing/incompatible Spur and stopped gateway; provide the existing `--code` route as recovery. Use the same 1707 exchange and approved scopes.
- Re-pair matches the 1707 stable peer identity and updates it in place through the gateway, preserving one record. Rotate peer token generations only inside the authenticated pinned gateway exchange, using private staged storage and shared registry locking. Within 30 days of expiry, stage replacement; accept old token only until successful new-token use or original expiry, whichever comes first. Retire old generation as part of the first authorized new-token path, with retry/restart recovery and no extension past original expiry. Leave ordinary `caller-rotate` behavior out of scope. Reconnect/re-pair cannot keep a revoked generation alive.
- `spur projects unpair --host <h> [--json]` resolves one canonical peer identity; fail ambiguity. Revoke all local peer generations before removing local inventory/state or notifying remote. If notification fails, return local-revoked plus an actionable remote removal command without credentials; subsequent repeats are safe. 1709 sees revocation/removal immediately and never dials a removed record. Keep process stderr and outputs free of invite/bearer values except the explicit invite response already owned by 1707.

### Plan

- [x] 1. Verify 1707 contracts for peer identity, invite response, partial exchange and gateway ownership; write failing positive/negative SSH stub cases and rotation/unpair replay tests.
- [x] 2. Plug fixed SSH argv into the existing pair path, add bounded error handling and verify --code recovery without changing SSH config.
- [x] 3. Implement and exercise overlapping generation rotation and re-pair with injectable clock, partial write, cold restart and old/new credential requests against the peer listener.
- [x] 4. Wire unpair and verify local revocation while unreachable, stale generation refusal and repeated invocations; update the named command reference.
- [x] 5. Run focused CLI/app/server tests and task gate; hand off active identity, expiry and removal handling to 1709.

### Solution

Goal: pair by SSH invite from `spur projects pair --host <h>`, rotate peer credentials with bounded staged overlap, and unpair locally-first through the local gateway.
Non-goals: ordinary `caller-rotate` semantics, peer sync/import/routing (1709), and authenticated remote unpair when the peer listener is unreachable (an explicit remote command is returned instead).
ACs addressed this pass: AC1 (R1-R4) and AC2 (R5).

| Site | Change |
| --- | --- |
| `apps/cli/src/services/peer-ssh.ts:34` | New CLI-process SSH helper: fixed `spur projects pair --invite --json` argv via `NodeProcessExecutor`, bounded output/timeout, validated scope tokens, and distinct SSH/missing-Spur/incompatible-Spur/stopped-gateway classification that names the `--code` recovery route. |
| `apps/cli/src/commands/projects.ts:928` | `projects pair --host` validates host/port/scopes and local gateway before spawn; missing `--code` fetches the invite over SSH and then uses the existing pinned exchange; `--code ''` and option-shaped hosts are refused before any spawn. |
| `apps/cli/src/commands/projects.ts:1072` | New `spur projects unpair --host <h> [--json]` thin client of the local gateway: validates host, requires the local gateway, prints local revocation plus the peer cleanup command when remote notification fails, and reports repeated unpair as `not-paired`. |
| `packages/app/src/services/caller-registry.ts:50` | Peer-only staged generation fields (`pendingTokenHash`/`pendingExpiresAt`), v2 serialization guard, `peerCallerGeneration` view and `stagePeerCallerGeneration` under the shared registry lock; upsert/revoke replace or remove every generation. |
| `packages/app/src/services/caller-registry.ts:637` | `resolveCallerToken` accepts a staged peer digest until its first authorized use or original expiry, retires the old digest atomically on first new-token use (fail closed on write failure), and never extends old-generation expiry. |
| `packages/app/src/services/peer-store.ts:37` | Private `rotationPending` staging on the peer record (`token`+`expiresAt`), parsed fail-closed and round-tripped atomically at 0600. |
| `packages/app/src/services/peer-pairing.ts:50` | New export of `validatePeerHost`, `PEER_UNPAIR_PATH`, rotation window/generation TTLs, and `refreshRotations`/`unpair` service surface. |
| `packages/app/src/services/peer-pairing.ts:847` | Rotation engine: private raw-token-first staging, crash recovery, bounded pinned delivery of the `rotate` exchange phase, idempotent retry and first-use retirement bookkeeping. |
| `packages/app/src/services/peer-pairing.ts:970` | Peer-listener `rotate` and `unpair` handlers (peer-credential authenticated on pinned TLS) and local-first `unpair`: resolve one canonical peer or fail ambiguity, revoke local generation first, remove peer record/pending inventory, then notify remote or return `remoteCleanupCommand`. |
| `packages/app/src/services/peer-pairing.ts:1230` | Route wiring for rotate/unpair on the peer listener and `/api/peers/unpair` on the local gateway route. |
| `packages/app/src/services/project-gateway.ts:1827` | Gateway forwards local `/api/peers/unpair` to the gateway-owned pairing service under existing `/api/*` authorization. |
| `apps/server/src/peer-listener.ts:93` | Listener sync tick also runs `refreshRotations()`, so due peer generations stage and deliver automatically. |
| `packages/app/src/index.ts:212` | Public exports for the new peer registry/rotation/unpair helpers and types. |
| `docs/help/cmd_projects.md:15` | Named command reference documents SSH-invite pairing, automatic peer rotation, re-pair behavior and `projects unpair`. |
| `config/test-lanes.json` | Regenerated test-lane inventory for the new server/CLI test files. |
| `apps/server/tests/peers-ssh-rotate-unpair.test.ts` | Acceptance tests: SSH positive + re-pair, four distinct SSH failure recoveries, staged overlap/first-use retirement/original-expiry bound, partial-write + cold-restart recovery, revoked-generation skip, offline/live unpair, ambiguity, CLI unpair JSON/remote command. |
| `apps/server/tests/peers.test.ts` | Updated 1707 CLI validation case for the new no-`--code` host mode and option-shaped host refusal. |
| `apps/cli/tests/services/peer-ssh.test.ts` | Unit coverage for the fixed SSH argv, scope-token rejection and failure classification. |

Verification evidence: `.spur/run/1708-public-surface-probe.txt` (real CLI pair-by-SSH, re-pair and offline unpair against throwaway installs), `.spur/run/1708-light-gate.log` (task gate light PASS).
Handoff to 1709: active peer records in `peers.json` carry stable identity, granted scopes, inventory, outbound token and optional private `rotationPending`; unpair removes the record synchronously so sync/listing sees removal immediately, and rotation ignores revoked callers.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/agent/caller.test.ts tests/commands/agent/list.test.ts tests/commands/agent/shared.test.ts tests/commands/agent/status.test.ts tests/commands/mcp-gateway.test.ts tests/commands/mcp.test.ts tests/commands/projects-all.test.ts tests/commands/projects-list-url.test.ts tests/commands/projects-port.test.ts tests/commands/projects-prefix.test.ts tests/commands/projects-signals.test.ts tests/commands/projects.test.ts tests/commands/self/serve.test.ts tests/commands/serve-gateway.heavy.test.ts tests/commands/serve-gateway.test.ts tests/commands/shared-options.test.ts tests/commands/status-command-tree.test.ts tests/commands/status-gateway.test.ts tests/mcp-agent-interop.test.ts tests/services/peer-ssh.test.ts tests/shared-option-parity.test.ts tests/status-runner.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/peer-listener.test.ts tests/peers-ssh-rotate-unpair.test.ts tests/peers.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS) |
| R2 | MET | cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/agent/caller.test.ts tests/commands/agent/list.test.ts tests/commands/agent/shared.test.ts tests/commands/agent/status.test.ts tests/commands/mcp-gateway.test.ts tests/commands/mcp.test.ts tests/commands/projects-all.test.ts tests/commands/projects-list-url.test.ts tests/commands/projects-port.test.ts tests/commands/projects-prefix.test.ts tests/commands/projects-signals.test.ts tests/commands/projects.test.ts tests/commands/self/serve.test.ts tests/commands/serve-gateway.heavy.test.ts tests/commands/serve-gateway.test.ts tests/commands/shared-options.test.ts tests/commands/status-command-tree.test.ts tests/commands/status-gateway.test.ts tests/mcp-agent-interop.test.ts tests/services/peer-ssh.test.ts tests/shared-option-parity.test.ts tests/status-runner.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/peer-listener.test.ts tests/peers-ssh-rotate-unpair.test.ts tests/peers.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS) |
| R3 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/peer-listener.test.ts tests/peers-ssh-rotate-unpair.test.ts tests/peers.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS) |
| R4 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/peer-listener.test.ts tests/peers-ssh-rotate-unpair.test.ts tests/peers.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS) |
| R5 | MET | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/peer-listener.test.ts tests/peers-ssh-rotate-unpair.test.ts tests/peers.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/commands/agent/caller.test.ts tests/commands/agent/list.test.ts tests/commands/agent/shared.test.ts tests/commands/agent/status.test.ts tests/commands/mcp-gateway.test.ts tests/commands/mcp.test.ts tests/commands/projects-all.test.ts tests/commands/projects-list-url.test.ts tests/commands/projects-port.test.ts tests/commands/projects-prefix.test.ts tests/commands/projects-signals.test.ts tests/commands/projects.test.ts tests/commands/self/serve.test.ts tests/commands/serve-gateway.heavy.test.ts tests/commands/serve-gateway.test.ts tests/commands/shared-options.test.ts tests/commands/status-command-tree.test.ts tests/commands/status-gateway.test.ts tests/mcp-agent-interop.test.ts tests/services/peer-ssh.test.ts tests/shared-option-parity.test.ts tests/status-runner.test.ts (PASS), cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/peer-listener.test.ts tests/peers-ssh-rotate-unpair.test.ts tests/peers.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS), cd apps/cli && bun run typecheck (PASS), cd apps/server && bun run typecheck (PASS), cd packages/app && bun run typecheck (PASS), bun run test-pre-check (PASS) |
| AC2 | MET | command | cd apps/server && bun test --timeout 20000 --coverage --coverage-reporter=text tests/app.test.ts tests/board-module-api.test.ts tests/board-modules.test.ts tests/bootstrap.test.ts tests/context-launch-workflow.test.ts tests/context.test.ts tests/gateway-edge.test.ts tests/gateway-mcp-routing.test.ts tests/gateway-mcp.test.ts tests/gateway.test.ts tests/middleware/api-auth.test.ts tests/middleware/bearer-guard.test.ts tests/middleware/context-injector.test.ts tests/middleware/pipeline.test.ts tests/modules/events/index.test.ts tests/modules/feature/handlers.test.ts tests/modules/feature/transition-gate.test.ts tests/modules/health.test.ts tests/modules/inbox/handlers.test.ts tests/modules/integrations/handlers.test.ts tests/modules/observability/index.test.ts tests/modules/processes/index.test.ts tests/modules/registry.test.ts tests/modules/session/index.test.ts tests/modules/settings/handlers.test.ts tests/modules/settings/redact.test.ts tests/modules/sse/stream-helpers.test.ts tests/modules/task/readiness.test.ts tests/peer-listener.test.ts tests/peers-ssh-rotate-unpair.test.ts tests/peers.test.ts tests/project-files.e2e.test.ts tests/serve.test.ts tests/server-config.test.ts tests/static-assets.test.ts tests/unified-auth.test.ts (PASS), cd apps/cli && bun run typecheck (PASS), cd apps/server && bun run typecheck (PASS), cd packages/app && bun run typecheck (PASS) |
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

- 2026-12-24T11:52:18.799Z todo → wip (system)
- 2026-12-24T11:53:29.737Z wip → testing (system)
- 2026-12-24T11:53:30.123Z testing → done (system)

