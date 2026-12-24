---
schema_version: 1
name: Prove unified auth and pairing end to end and align the contracts
status: todo
template: feature-impl
created_at: 2026-12-24T01:24:59.745Z
updated_at: "2026-12-24T01:26:35.702Z"
feature_id: G93
priority: P1
tags:
  - auth
  - e2e
estimate_hours: 6

dependencies: ["1710"]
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

### Requirements

- [ ] R1. `bun run a2a-two-install-e2e` includes a pairing lane that covers every feature scenario from the operator's view.
- [ ] R2. The lane uses isolated homes, ports and projects and never reads or changes the operator's gateway, registry, tokens or SSH config.
- [ ] R3. Both installs' logs, events and command output contain none of the issued tokens.
- [ ] R4. CLI, config, gateway, MCP, A2A and server contracts, the generated schema and the command references match the shipped behavior, and existing positional commands still work.
- [ ] R5. An upgrade note covers the Board sign-in, tunnel sign-in, script credentials, deprecated settings and the `macmini-coder` replacement.

### Acceptance Criteria

- [ ] AC1 — Decisions and contracts match the shipped behavior (req: R4)

Integrated acceptance proof: run `bun run a2a-two-install-e2e` on the integrated tree and keep its receipt and screenshots. Record the two-machine check separately, with its real result.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

- Extend the existing lane in `scripts/commands/a2a-two-install-e2e.ts`. Rejected: a new script entry point.
- Covers feature scenarios R1 to R14. Expected observations are the Then lines of each scenario. Evidence: `docs/reports/a2a-two-install-e2e-receipt.json` and browser screenshots under `.spur/run/`.
- An `ssh` stub on PATH runs the command in the second install, so no real SSH is used.
- The Board part uses a real browser, directly and through the gateway.
- The two-machine check needs the operator, because the stub cannot prove LAN or firewall behavior. Report it as not run until they do it.
- Mark ADR-164 and the design satellite as implemented only after the lane passes.

### Plan

- [ ] 1. Add the pairing lane: SSH, code, reuse, guessing, swapped certificate, dry run, sync, delivery, routing, unpair while the peer is stopped.
- [ ] 2. Add the browser part and the token search.
- [ ] 3. Check contracts against behavior; regenerate the schema and references; update `docs/03_ARCHITECTURE.md` and the design index.
- [ ] 4. Write the upgrade note and the steps for the two-machine check.
- [ ] 5. Run the lane, `bun run test-cf`, `bun run build` and `bun run spur-check-feature`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: G93

### History
