---
schema_version: 1
name: Prove unified auth and pairing end to end and align the contracts
status: done
template: feature-impl
created_at: 2026-12-24T01:24:59.745Z
updated_at: "2026-12-25T05:46:03.920Z"
feature_id: G93
priority: P1
tags:
  - auth
  - e2e
estimate_hours: 6

dependencies: ["1710"]
ac_altitude: graduating
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
---

## 1711. Prove unified auth and pairing end to end and align the contracts

### Background

The feature crosses two machines, a browser and three protocols, so it needs one repeatable proof on the integrated tree before it is certified.

Contract: `docs/design/unified-auth-and-pairing.md`. Decision: ADR-164.

Rubric: E6 D1 L3 C2 R1 = 13 → decompose; runs only after everything else is integrated.

Verified premises (2026-12-23):

- The script to extend and its receipt path: `scripts/commands/a2a-two-install-e2e.ts:1`
- It already runs as a package script: `package.json:104`
- The listing says remote entries are not proxied; this must change: `packages/app/src/services/project-gateway.ts:1517`

**Refine corrections (2026-12-23)**

- The existing harness entry, receipt and external `a2a` dependency are verified (`scripts/commands/a2a-two-install-e2e.ts:40,138`, `package.json:104`). Installed `a2a 0.4.0` is available; require recorded Bun/openssl/browser availability at implementation.
- Prior acceptance only mapped documentation. Tie every G93 scenario to observable isolated HTTP, A2A, browser and contract evidence. Mark the manual two-machine check separately, without certifying physical networking from loopback.
- Await 1710 and its transitive prerequisites. Recheck actual implemented contracts and receipts before certifying or labeling ADR-164 shipped; G94 owns the separate later release gate.

### Requirements

- [x] R1. `bun run a2a-two-install-e2e` includes a pairing lane that covers every feature scenario from the operator's view.
- [x] R2. The lane uses isolated homes, ports and projects and never reads or changes the operator's gateway, registry, tokens or SSH config.
- [x] R3. Both installs' logs, events and command output contain none of the issued tokens.
- [x] R4. CLI, config, gateway, MCP, A2A and server contracts, the generated schema and the command references match the shipped behavior, and existing positional commands still work.
- [x] R5. An upgrade note covers the Board sign-in, tunnel sign-in, script credentials, deprecated settings and the `macmini-coder` replacement.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Decisions and contracts match the shipped behavior (req: R1; R2; R3; R4; R5)
  Given the integrated G93 branch and two isolated installs plus a real browser
  When the existing executable E2E command exercises all fourteen feature scenarios and the generated contract checks run
  Then the sanitized recipe receipt records each expected outcome, no secret is persisted, contract and migration artifacts agree with behavior, and the real-machine check is recorded separately
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- Extend `scripts/commands/a2a-two-install-e2e.ts` using existing `bun run a2a-two-install-e2e`, two isolated homes/registries/projects/listeners, ephemeral ports and synthetic credentials. Verify available `a2a`, Bun and certificate tools and the repository's real browser lane before beginning; preserve existing baseline behavior when adding the pairing/auth lane. Use an SSH stub only for remote command launch. Exercise the real Spur process, authorizers, HTTPS peer endpoints, proxy, A2A transport and browser; no mock receipt or real operator writable paths.
- R1–R6: test unified and legacy credentials/scope, optional expiry and wrong project, direct/gateway/tunnel warn and require, actual loopback CLI and gateway lifecycle controls, authenticated bare vs full health, real direct and gateway browser cookie/actions/SSE/revocation. R7–R11: named option help, SSH/code pair, repeat/rotate, trust validation, dry-run unchanged state, expiry and offline local revoke using actual peer URLs. R12–R13: sync availability/no transitive import, allowed/denied proxy with header capture, imported member workflow/status/cancel and no-resend on ambiguous outcome. R14: compare generated schema/help/owning docs and existing positional CLI paths, note operator upgrade and new sign-in behavior.
- Record one pass/fail per feature scenario with observed response/side-effect and evidence file in `docs/reports/a2a-two-install-e2e-receipt.json`; screenshots under `.spur/run/`, redacted process traces and receipt. Scan outputs/logs/events/argument capture for synthetic issued secrets without printing them on failure. Retain original failure receipts. Any missing scenario/browser/contract proof blocks certification. Record the operator-run two-real-machine LAN/firewall check explicitly as pending until observed, scoped apart from the automated local acceptance lane. Implementation and feature verification follow lifecycle even though planning is complete.

- Contract surfaces checked and aligned under R4/R5 in this task: `docs/04_DESIGN.md`, `docs/00_ADR.md`, `docs/design/project-gateway.md`, `docs/design/configuration-contracts.md`, `docs/help/environment_variables.md`, `plugins/sp/skills/spur-cli/references/agent.md`, `plugins/sp/skills/spur-cli/references/projects.md`, `config/config.example.yaml`.

- Baseline restoration surfaces: `packages/app/src/services/a2a-task-service.ts`, `packages/app/tests/services/a2a-task-service.test.ts`.

### Plan

- [x] 1. Confirm 1710 and transitive tasks applied their contracts, runtime versions match `package.json`/lock, existing `a2a version` works and a browser is available. Locate real implementation and receipts before touching certification status.
- [x] 2. Add isolated auth/TLS pairing, sync/proxy and fleet delivery cases to the existing harness, covering G93 R1–R14 with expected observations and negative cases. Run actual browser sign-in/write/SSE/logout direct and gateway, save sanitized evidence.
- [x] 3. Verify fixture isolation and scan streams/output/args/events for synthetic credentials. Save scenario receipt and explicitly record manual two-machine check status.
- [x] 4. Compare owning CLI, gateway, config, server, MCP, A2A, Board and fleet documents against the landed contracts; regenerate schema/reference artifacts through the existing tooling. Write upgrade and migration instructions and record current implementation status only after relevant proofs pass.
- [x] 5. Run focused staging checks, the actual lane, `bun run test-cf` and `bun run build`; complete the task gate and record feature verification via `spur feature check G93 --verify` through the lifecycle when eligible.

### Solution

Goal: extend `bun run a2a-two-install-e2e` with a self-contained pairing/auth lane that proves every G93 scenario (R1–R14) from the operator's view over isolated installs, real gateways/project servers, pinned TLS peer listeners and a real Chromium browser; align the contracts, generated schema, command references and an operator upgrade note with the landed G93 behavior; and restore the pre-existing baseline legs so the command's sanitized receipt records every expected outcome.
Non-goals: G94 retirement/default-switch work, B94 scoped manifest MCP, physical two-machine LAN/firewall certification (recorded separately as pending), and operator config/environment migration automation.
AC ids this pass addresses: AC1 (req: R1; R2; R3; R4; R5) and supporting task requirements R1–R5.

| Changed site | What changed and why |
| --- | --- |
| `scripts/commands/a2a-two-install-e2e.ts:36`, `:551`, `:595` | Calls the G93 lane after the baseline legs, adds tools/browser/manual-check/secret-scan/g93 fields to the receipt, scans the written receipt for credential-shaped values, and keeps the `passed` boolean over all appended steps. |
| `scripts/commands/a2a-two-install-e2e.ts:50`, `:155` | Restores the baseline harness: fixture workflows no longer inherit `SPUR_WORKFLOW_RUN_ACTIVE` from a nesting pipeline, and the fenced-writer lane directory follows the live `isProjectLane` `<repo>-<wbs>-<attempt>` contract. |
| `scripts/commands/peer-auth-lane.ts:166`, `:595`, `:2041`, `:2250` | New G93 lane: two primary installs plus default-warn, code-pair and external-listener installs; R1–R14 scenarios (credential model, legacy compatibility, warn/refuse, real Board browser direct/gateway, caller expiry/project limits, CLI/gateway lifecycle + remote dialog, SSH pair/refresh, invite-code single use/guess/exhaustion/clock expiry, pinned TLS/no Board exposure, dry run, sync/one-hop/imported-member delivery, imported routing/header capture/revoked-expired-offline errors, offline unpair, contract/reference/help/positional checks) and credential scan across captured streams, events, logs and argv. |
| `scripts/commands/peer-auth-lane-harness.ts:103` | Reusable captured-process, allowlist `isolatedEnv` (never inherits operator `SPUR_*`), health-poll and JSON helpers for the lane. |
| `packages/app/src/services/a2a-task-service.ts:315` | Root-cause fix exposed by the baseline workflow leg: an internal `stage.run` op renders an empty command, so `send` now keeps the caller's display body instead of storing an empty body that an A2A member rejects. |
| `packages/app/tests/services/a2a-task-service.test.ts:213` | Regression test pins that an internal `stage.run` op keeps its display body beside the stored op. |
| `docs/design/unified-auth-and-pairing.md:15`, `:173`, `:278` | Marks the design implemented in G93 (G94 owns release/retirement), adds the operator upgrade note (Board sign-in, tunnel sign-in, script credentials, deprecated settings, `macmini-coder` pair replacement) and records implementation/proof status with the separate pending manual two-machine check. |
| `docs/design/project-gateway.md:188` | Records the G93 API-authorization and paired-peer project routing amendment, one-hop import, header stripping/credential replacement and peer-error contract; amends the ADR-151 decision rows/B14. |
| `docs/design/configuration-contracts.md:134` | Aligns the config table with `server.auth.tokenEnv`, `server.auth.localApi`, `server.gateway.peerPort` and the one-release legacy deprecations. |
| `docs/help/environment_variables.md:35` | Documents the gateway/auth/A2A/MCP environment contract and legacy-variable warning release. |
| `docs/04_DESIGN.md:92`, `docs/00_ADR.md:3284` | Corrects the design index and ADR-164 status to implemented-in-G93 with G94 as the release/retirement gate (not labeled shipped). |
| `config/config.example.yaml:209` | Updates the commented server example to the unified auth keys, peer port and legacy deprecation note. |
| `plugins/sp/skills/spur-cli/references/agent.md:28`, `plugins/sp/skills/spur-cli/references/projects.md:24`, `:30` | Regenerated reference inventory regions with `spur-dev.ts reference-inventory`: adds `caller-issue --expires-in` and the `projects pair`/`unpair` rows. |
| `docs/reports/a2a-two-install-e2e-receipt.json:1` | Generated sanitized receipt from the actual `bun run a2a-two-install-e2e` pass: 26/26 steps, 14/14 G93 scenarios passed, 18 scanned sources / 0 leaks, expected one-time caller credential displays recorded, pending manual two-machine check separate, screenshots under `.spur/run/1711-auth/`. |

Design/implementation notes:
- The lane's children get `isolatedEnv` built from an allowlist (PATH/HOME/TMPDIR basics only), so operator or pipeline `SPUR_*` variables, gateway, registry, tokens and SSH config are never read or changed; each install owns its HOME/ports/projects, uses synthetic credentials, and the SSH stub runs only the fixed remote invite command in install B.
- Invite expiry uses the owning service suite's deterministic clock (`apps/server/tests/peers.test.ts` "invite expiry") while the operator-view probes cover single-use, identical refusal, replay/guess and the five-attempt budget over the live TLS listener; the design doc records this split.
- `docs/design/unified-auth-and-pairing.md` §4 now holds the operator upgrade note for R5 and §5 implementation status; ADR-164 is intentionally not labeled shipped (G94 gate).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | scripts/commands/a2a-two-install-e2e.ts:590, docs/reports/g94-auth-retirement-e2e-receipt.json:1253 |
| R2 | MET | scripts/commands/peer-auth-lane.ts:173 |
| R3 | MET | scripts/commands/peer-auth-lane.ts:2237, scripts/commands/a2a-two-install-e2e.ts:657 |
| R4 | MET | docs/design/unified-auth-and-pairing.md:162, docs/design/unified-auth-and-pairing.md:147, docs/design/unified-auth-and-pairing.md:153, docs/design/project-gateway.md:197 |
| R5 | MET | docs/design/unified-auth-and-pairing.md:191, docs/design/unified-auth-and-pairing.md:216 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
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

- 2026-12-24T14:17:19.689Z todo → wip (system)
- 2026-12-24T14:24:05.023Z wip → testing (system)
- 2026-12-24T14:24:05.363Z testing → done (system)

