---
schema_version: 1
name: Prove scoped manifest MCP delegation end to end
status: done
template: standard
created_at: 2026-12-24T02:32:48.072Z
updated_at: "2026-12-25T18:49:49.141Z"
ac_altitude: graduating
ac_numbering: task-local
feature_id: B94
priority: P2
estimate_hours: 4

dependencies: ["1716"]
done_forced: "false"
done_reason: unforced close
---

## 1717. Prove scoped manifest MCP delegation end to end

### Background

Feature R10 and integrated verification R1–R9. Existing actual HTTP direct, prefixed and root fixture `apps/server/tests/gateway-mcp-routing.test.ts:288`; manifest executor fixture `apps/server/tests/modules/mcp-module.test.ts:2045`; mirrored schema parity `packages/app/tests/services/mcp-manifest-tools.test.ts:289`. Use real HTTP and synthetic subprocess markers. No production or operator files.

Execution prerequisite: G93 task 1704 (unified principal, expiry and general project restrictions), currently planned. Refresh file targets against its landed contract before implementation; G93 release/pairing is outside B94. Manual handoff. Contract: docs/design/embedded-mcp-server.md § Scoped manifest delegation; ADR-152 and proposed ADR-162 amendment. Whole sizing E13 D3 L3 C2 R2 = 23; split distinct manifest execution, gateway authorization and integrated proof boundaries. Auto planning selected.

**Refine corrections (2026-12-23)**

- Current `apps/server/tests/gateway-mcp-routing.test.ts:288` is real HTTP but does not exercise actual manifest subprocesses. The existing subprocess lane lists `apps/server/tests/mcp-e2e.test.ts` and `apps/server/tests/modules/mcp-module.test.ts` in `config/test-lanes.json:218`; register the extended routing test if the real marker fixture lives there.
- One HTTP harness must separately observe warm, forwarding and spawn, redacted response and audit, and fresh-definition behavior. Root effect denial is pre-warm; prefixed remains upstream-authorized before spawn with target binding checked before warm. Task 1716 and its transitive 1715/1704 prerequisites are pending.

### Requirements

- [x] R1. Extend real HTTP fixtures with two temporary distinct namespaces, isolated registry and actual marker subprocesses; verify feature R1–R7 across direct and root MCP and prefixed compatibility with correct warm/forward/spawn assertions.
- [x] R2. Observe R8/R9 through real HTTP and actual child lifecycle. Test bounded responses, invalid argv, role/identity attribution and sanitized outcomes, with per-scenario evidence of no unauthorized effects or synthetic secret disclosure.
- [x] R3. Verify R10 schema, operator/built-in/workflow backwards compatibility and opt-in guidance. Save the integrated receipt for task verification and run feature verification once lifecycle prerequisites hold.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Manifest authors explicitly declare a scoped authorization effect (req: R1)
  Given a trusted project manifest declares one read tool, one write tool and one legacy tool without an effect
  When Spur resolves the manifest
  Then read and write effects are available to the authorization policy
  And the legacy entry remains valid with no scoped delegation
  And its MCP behavior hints alone grant no access

Scenario: AC2 — Read and write scopes authorize delegated tools independently (req: R1)
  Given a delegated read tool and a delegated write tool
  When callers with read-only, write-only, both scopes, or only worker or a2a scopes call each tool by name
  Then each read call succeeds only for callers holding mcp:read
  And each write call succeeds only for callers holding mcp:write
  And every insufficient-scope call returns the existing forbidden_scope refusal before any subprocess starts

Scenario: AC3 — Unclassified tools remain unavailable to scoped callers (req: R1)
  Given a legacy manifest tool with readOnlyHint true and no explicit effect
  When a caller holding both MCP scopes attempts to invoke it
  Then the call is refused before spawning a process
  And the authenticated operator can still invoke it using the existing policy

Scenario: AC4 — Invalid authorization declarations fail closed without hiding valid siblings (req: R1)
  Given a manifest has an unknown effect, a read effect paired with destructive or non-read-only hints, or a write effect paired with read-only hints
  When the resolver reads the manifest
  Then the invalid tool is withheld and a diagnostic names its entry and required correction
  And valid sibling tools remain discoverable and callable according to their effects

Scenario: AC5 — Manifest discovery reflects caller permissions on both MCP entry points (req: R1)
  Given a read-scoped caller and a caller holding both MCP scopes
  When each lists tools at the project or root gateway MCP endpoint
  Then the read-scoped caller sees delegated read manifest tools only
  And the caller holding both scopes sees delegated read and write manifest tools
  And a caller without mcp:read cannot discover delegated manifest tools
  And the operator retains the full valid catalog and existing built-in and workflow discovery semantics

Scenario: AC6 — Gateway calls preserve caller identity and target restrictions (req: R1)
  Given equivalent delegated tools are exposed under unique namespaces by two distinct projects and a scoped caller has an applicable restriction to one project
  When the caller invokes the permitted project and then the forbidden project through the gateway
  Then the permitted call forwards the original bearer and is revalidated upstream
  And the forbidden project is refused before warming at both gateway ingresses; a forbidden root effect never warms and a forbidden prefixed effect never spawns
  And caller-supplied actor metadata cannot replace the verified principal

Scenario: AC7 — Every call rechecks the current manifest and credential (req: R1)
  Given a caller discovered a delegated read tool when its token was valid
  When the effect is removed or changed to write, or the credential is revoked or expires under the active credential model
  Then subsequent calls use the current manifest and current credential state
  And a now-unauthorized call is refused without execution or operator fallback

Scenario: AC8 — Authorized manifest calls retain bounded and typed execution (req: R2)
  Given an authorized manifest tool declares fixed command arguments and typed parameters
  When the caller sends valid input, then malformed or undeclared input, then invokes a timing-out or oversized-output fixture
  Then only valid input reaches the fixed argv executor in the selected project directory
  And invalid input is refused before spawning and timeout or output breaches produce bounded errors
  And no caller or configured operator credential is passed into the child environment or returned in errors

Scenario: AC9 — Audit records identify scoped manifest authorization outcomes (req: R2)
  Given a verified caller invokes one permitted manifest tool and one forbidden manifest tool on a project
  When the calls complete
  Then the existing MCP and authorization events identify the actual caller, target project, tool and outcome
  And root and upstream HTTP refusals preserve the 403 class and the audited forbidden_scope reason with a single authoritative attempt
  And no bearer, argument values or raw child error output are persisted in audit events

Scenario: AC10 — Existing MCP consumers remain compatible during opt-in migration (req: R3)
  Given an unchanged version 1 manifest and the existing built-in and workflow tools
  When an operator upgrades Spur and explicitly opts in one reviewed manifest entry
  Then unchanged operator-facing tool names, schemas and supported calls remain compatible
  And only the opted-in tool becomes accessible to a matching scoped caller
  And the migration guide explains read and write scope behavior, default refusal and trusted-executable assumptions
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-24T03:13:24.074Z

Closed: integrated proof must use real HTTP and child-marker observations, with pre-warm versus pre-spawn assertions appropriate to each gateway hop; prerecorded or mocked receipt evidence is insufficient.

### Design

- Extend `apps/server/tests/gateway-mcp-routing.test.ts`'s existing actual HTTP fixture using local isolated Bun listeners, two unique namespace projects, synthetic caller/operator credentials, temp registry, cold gateway warm/forward counters and real argv marker executables. Never read operator config or actual credentials. Any new concrete subprocess use must be recorded by the test lane policy in `config/test-lanes.json`, then run its registered command as well as focused server tests. Check exact additive Zod and mirrored JSON schema in `packages/app/tests/services/mcp-manifest-tools.test.ts`; build and inspect docs/help for the existing opt-in and trust semantics.
- Attach a labeled observation matrix for R1–R10: legacy valid entry and invalid neighbors, exact read/write/both/worker/A2A-only/operator rights, withheld catalog entries and collision compatibility, two different project identities, correct bearer/actor at upstream, no warm for wrong target on either gateway route, no root warm for unauthorized effect, and no spawn for any denied direct/root/prefixed call. Reclassify a manifest and revoke/expire caller between actual requests; test matching rule/command snapshot in direct fixture alongside end-to-end freshness. Inspect HTTP status and case classification, not merely exception text. Preserve a known write tool call without read/list permission.
- Validate typed argv, real child cwd, timeout, returned stdout size cap, nonzero diagnostic, credential exclusion after environment merge and exactly one authoritative tool attempt with verified caller/project. Use only synthetic secret canaries and assert absence in request-facing errors, audited outcomes and persisted proof without echoing the canaries. Reject any passing result based only on mocked dispatch/warm. Record run/tree/runtime and each scenario with observed results and receipt path `docs/reports/b94-manifest-mcp-e2e-receipt.json`, including failure evidence. No browser required for protocol AC; confirm maintained descriptor consumers through existing parity fixtures. Run feature verification after task closure, no release publish or G93 pairing gate.

### Plan

- [x] 1. Verified 1716 and its transitive exact-object policy and G93 project-binding dependencies (1704, 1715, 1716 all done); validated Bun 1.4.3 against the running test environment and confirmed `bun.lock` unchanged; enumerated the direct project `/mcp`, gateway root `/mcp` and prefixed `/<prefix>/mcp` entry points with per-hop observation hooks (project event bus, gateway events/onMcpCallFailed, ensureUpstream/fetchUpstream counters, marker files).
- [x] 2. Extended the real HTTP fixture and actual temporary marker subprocesses in `apps/server/tests/gateway-mcp-routing.test.ts`; registered it in `config/test-lanes.json` (`direct`, via the real child liveness probe); added the R10 version-1 compatibility and strict mirrored schema parity check in `packages/app/tests/services/mcp-manifest-tools.test.ts`. Covered negative/auth compatibility, reclassification and credential lifecycle, evidence and redaction, typed argv/cwd, timeout, oversized output, nonzero exit and invalid JSON.
- [x] 3. Ran from `apps/server` `bun test tests/gateway-mcp-routing.test.ts tests/modules/mcp-module.test.ts` and from `packages/app` `bun test tests/services/mcp-manifest-tools.test.ts`, plus `bun scripts/spur-dev.ts test-lanes --check` and the registered subprocess-lane launcher command. Captured R1–R10 proof and sanitized failure evidence in `docs/reports/b94-manifest-mcp-e2e-receipt.json`, and aligned supported manifest and migration docs (`docs/design/embedded-mcp-server.md`, `docs/design/unified-mcp-a2a-orchestration.md`, `docs/00_ADR.md`, `docs/install.md`).
- [ ] 4. Run task gate and close the task with the receipt path. Verify B94 via `spur feature check B94 --verify` when eligible through the feature lifecycle.

### Solution

Goal: prove B94 R1–R10 end to end on one real HTTP fixture (direct project `/mcp`, root gateway `/mcp`, prefixed gateway `/<prefix>/mcp`) with two isolated namespace projects, synthetic credentials, an isolated caller registry and actual marker subprocesses; save the integrated receipt at `docs/reports/b94-manifest-mcp-e2e-receipt.json`.

Non-goals: no production server/app behavior change, no G93 release or pairing gate, no operator config/credentials or production listeners.

AC ids this pass addresses: AC1–AC10 (task R1–R3); plan steps 1–3.

#### Change map

| Site | Change |
| --- | --- |
| `apps/server/tests/gateway-mcp-routing.test.ts:914` | B94 integrated fixture block: temp marker executable, manifest generator with valid/invalid effects, project builders with real `mcpModule` HTTP servers, gateway warm/forward counters and observation hooks. |
| `apps/server/tests/gateway-mcp-routing.test.ts:1320` | R1/R3/R4/R5/R10 test: catalog diagnostics for invalid entries, direct/root/prefix discovery filtering by scope, legacy pre-spawn refusal, operator full valid catalog + workflow/built-in compatibility and both project cwds. |
| `apps/server/tests/gateway-mcp-routing.test.ts:1514` | R2/R6/R8/R9 test: scope matrix across direct/root/prefixed, project restriction pre-warm/pre-forward, bearer forwarding and ignored actor header, typed argv/cwd/env redaction, real timeout child reaping, oversized/nonzero/invalid-json bounded errors, audit rows and sanitization. |
| `apps/server/tests/gateway-mcp-routing.test.ts:1872` | R6/R7 test: project binding before warm on root/prefix, manifest effect change/removal freshness, revoked/expired credential refusal, root-forwarded upstream revalidation refusal with a single authoritative attempt. |
| `packages/app/tests/services/mcp-manifest-tools.test.ts:489` | R10 version-1 compatibility + strict mirrored JSON schema parity (optional effect enum, if/then hint constraints, unchanged required/output/timeout/annotation fields). |
| `config/test-lanes.json:218` | Registered `apps/server/tests/gateway-mcp-routing.test.ts` as `direct` via `bun scripts/spur-dev.ts test-lanes` after adding the real child liveness probe; reformatted the manifest to repository Biome style. |
| `docs/design/embedded-mcp-server.md:197` | Marked B94 scope delegation delivered by 1715–1717 with receipt link; added `#### Opt-in migration` documenting read/write behavior, default refusal and ADR-152 trusted-executable assumptions at line 228. |
| `docs/design/unified-mcp-a2a-orchestration.md:101` | Replaced the stale blanket scoped-denial sentence with the delivered explicit-effect rule and updated B94 link. |
| `docs/00_ADR.md:2991` | ADR-152 amendment records gateway/proof landing and receipt; ADR-162 amendment finalized at line 3251 with updated delegation link. |
| `docs/install.md:334` | Operator opt-in migration guidance for manifest entries: explicit effect, matching scope/project limit, default refusal, no automatic migration, trusted-executable assumption. |
| `docs/reports/b94-manifest-mcp-e2e-receipt.json:1` | Integrated R1–R10 pass/fail observation matrix, run/tree/runtime provenance, command results, sanitized failure evidence and receipt path. |

Plan step 4: `spur task gate 1717 light` ran PASS (`.spur/run/1717-check-receipt.json`); full gate, task closure and `spur feature check B94 --verify` remain pipeline/lifecycle-owned and were intentionally not invoked from this implement pass.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | apps/server/tests/gateway-mcp-routing.test.ts:1320, apps/server/tests/gateway-mcp-routing.test.ts:1514, apps/server/tests/gateway-mcp-routing.test.ts:1872 |
| R2 | MET | apps/server/tests/gateway-mcp-routing.test.ts:1514, apps/server/tests/modules/mcp-module.test.ts:2705 |
| R3 | MET | docs/reports/b94-manifest-mcp-e2e-receipt.json:65, packages/app/tests/services/mcp-manifest-tools.test.ts:510, docs/design/embedded-mcp-server.md:228, docs/install.md:338 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC3 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC4 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC5 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC6 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC7 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC8 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC9 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC10 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-24T23:01:59.520Z todo → wip (system)
- 2026-12-24T23:06:57.589Z wip → testing (system)
- 2026-12-24T23:06:57.950Z testing → done (system)

