---
schema_version: 1
name: Prove unified auth and pairing end to end and align the contracts
status: todo
template: feature-impl
created_at: 2026-12-24T01:24:59.745Z
updated_at: "2026-12-24T02:57:43.236Z"
feature_id: G93
priority: P1
tags:
  - auth
  - e2e
estimate_hours: 6

dependencies: ["1710"]
ac_altitude: graduating
ac_numbering: task-local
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

- [ ] R1. `bun run a2a-two-install-e2e` includes a pairing lane that covers every feature scenario from the operator's view.
- [ ] R2. The lane uses isolated homes, ports and projects and never reads or changes the operator's gateway, registry, tokens or SSH config.
- [ ] R3. Both installs' logs, events and command output contain none of the issued tokens.
- [ ] R4. CLI, config, gateway, MCP, A2A and server contracts, the generated schema and the command references match the shipped behavior, and existing positional commands still work.
- [ ] R5. An upgrade note covers the Board sign-in, tunnel sign-in, script credentials, deprecated settings and the `macmini-coder` replacement.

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

### Plan

- [ ] 1. Confirm 1710 and transitive tasks applied their contracts, runtime versions match `package.json`/lock, existing `a2a version` works and a browser is available. Locate real implementation and receipts before touching certification status.
- [ ] 2. Add isolated auth/TLS pairing, sync/proxy and fleet delivery cases to the existing harness, covering G93 R1–R14 with expected observations and negative cases. Run actual browser sign-in/write/SSE/logout direct and gateway, save sanitized evidence.
- [ ] 3. Verify fixture isolation and scan streams/output/args/events for synthetic credentials. Save scenario receipt and explicitly record manual two-machine check status.
- [ ] 4. Compare owning CLI, gateway, config, server, MCP, A2A, Board and fleet documents against the landed contracts; regenerate schema/reference artifacts through the existing tooling. Write upgrade and migration instructions and record current implementation status only after relevant proofs pass.
- [ ] 5. Run focused staging checks, the actual lane, `bun run test-cf` and `bun run build`; complete the task gate and record feature verification via `spur feature check G93 --verify` through the lifecycle when eligible.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G93

### History
