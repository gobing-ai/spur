---
schema_version: 1
name: Delegate explicit manifest effects to scoped project MCP callers
status: done
template: standard
created_at: 2026-12-24T02:32:48.067Z
updated_at: "2026-12-25T18:49:23.608Z"
ac_altitude: graduating
ac_numbering: task-local
feature_id: B94
priority: P2
estimate_hours: 5

dependencies: ["1704"]
done_forced: "false"
done_reason: unforced close
---

## 1715. Delegate explicit manifest effects to scoped project MCP callers

### Background

Feature R1–R4, R7, R8. Runtime manifest schema and hints `packages/app/src/services/mcp-manifest-tools.ts:47`, `packages/app/src/services/mcp-manifest-tools.ts:56`; current execution `apps/server/src/modules/mcp/index.ts:301`, blanket refusal `apps/server/src/modules/mcp/index.ts:471`, credential expiry `packages/app/src/services/caller-registry.ts:325`; merged child env `packages/app/src/workflow/actions/child-env.ts:17`. Schema mirror `apps/cli/schemas/mcp-tools.schema.json`. This task delivers direct project calls.

Execution prerequisite: G93 task 1704 (unified principal, expiry and general project restrictions), currently planned. Refresh file targets against its landed contract before implementation; G93 release/pairing is outside B94. Manual handoff. Contract: docs/design/embedded-mcp-server.md § Scoped manifest delegation; ADR-152 and proposed ADR-162 amendment. Whole sizing E13 D3 L3 C2 R2 = 23; split distinct manifest execution, gateway authorization and integrated proof boundaries. Auto planning selected.

**Refine corrections (2026-12-23)**

- Current authorization reads manifest identity at `apps/server/src/modules/mcp/index.ts:407` and the dispatcher looks up the executable again at `:516`. Require one fresh resolved object across both operations and test an intervening manifest change without using a second resolution.
- The direct failure event is sanitized at `apps/server/src/modules/mcp/index.ts:439`, but the original error then travels to `apps/server/src/modules/mcp/protocol.ts:502`. Freeze safe error construction before either path sees child output. Keep the existing returned-payload cap rather than claiming it bounds subprocess memory.
- Bun 1.4.3 and installed ts-runtime 0.9.9 match `package.json:25` and `bun.lock:439`. G93 1704 remains todo; recheck its canonical project restriction, credential resolution and configured token-name sources when it lands.

### Requirements

- [x] R1. Add optional `effect: read | write` to version-1 runtime and JSON schema. Validate exact effect/hint combinations per entry and preserve valid siblings. An absent effect does not delegate a scoped call.
- [x] R2. Require the exact independent scope and applicable project restriction from the verified principal before dispatch. Preserve the existing operator and anonymous listener policy. Filter direct manifest discovery for scoped callers using the same policy after the existing discovery prerequisite.
- [x] R3. Resolve and authorize the same manifest entry that runs. Revalidate current credential and definition on subsequent requests; preserve dispatch precedence and collisions.
- [x] R4. Preserve typed fixed argv, cwd, timeout and output-response bounds. Exclude configured active operator token env values and inbound bearer, and keep manifest validation and child failure responses and audit records free of credential values and raw child output.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Manifest authors explicitly declare a scoped authorization effect (req: R1)
  Given a trusted project manifest declares one read tool, one write tool and one legacy tool without an effect
  When Spur resolves the manifest
  Then read and write effects are available to the authorization policy
  And the legacy entry remains valid with no scoped delegation
  And its MCP behavior hints alone grant no access

Scenario: AC2 — Read and write scopes authorize delegated tools independently (req: R2)
  Given a delegated read tool and a delegated write tool
  When callers with read-only, write-only, both scopes, or only worker or a2a scopes call each tool by name
  Then each read call succeeds only for callers holding mcp:read
  And each write call succeeds only for callers holding mcp:write
  And every insufficient-scope call returns the existing forbidden_scope refusal before any subprocess starts

Scenario: AC3 — Unclassified tools remain unavailable to scoped callers (req: R1; R2)
  Given a legacy manifest tool with readOnlyHint true and no explicit effect
  When a caller holding both MCP scopes attempts to invoke it
  Then the call is refused before spawning a process
  And the authenticated operator can still invoke it using the existing policy

Scenario: AC4 — Invalid authorization declarations fail closed without hiding valid siblings (req: R1)
  Given a manifest has an unknown effect, a read effect paired with destructive or non-read-only hints, or a write effect paired with read-only hints
  When the resolver reads the manifest
  Then the invalid tool is withheld and a diagnostic names its entry and required correction
  And valid sibling tools remain discoverable and callable according to their effects

Scenario: AC5 — Every call rechecks the current manifest and credential (req: R3)
  Given a caller discovered a delegated read tool when its token was valid
  When the effect is removed or changed to write, or the credential is revoked or expires under the active credential model
  Then subsequent calls use the current manifest and current credential state, and one in-flight call executes only the resolved entry already authorized
  And a now-unauthorized call is refused without execution or operator fallback

Scenario: AC6 — Authorized manifest calls retain bounded and typed execution (req: R4)
  Given an authorized manifest tool declares fixed command arguments and typed parameters
  When the caller sends valid input, then malformed or undeclared input, then invokes a timing-out or oversized-output fixture
  Then only valid input reaches the fixed argv executor in the selected project directory
  And invalid input is refused before spawning and timeout or output breaches produce bounded errors
  And no caller or configured operator credential is passed into the child environment or returned in errors
  And the real HTTP error and manifest audit event expose neither raw child diagnostics nor argument values
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-24T03:13:16.697Z

Closed: `effect` is separate from hints. The approved boundary covers execution authorization, sanitized outcomes and existing response limits; it does not introduce a subprocess sandbox or a streaming output redesign.

### Design

- Use `ManifestTool` and `manifestToolEntrySchema` in `packages/app/src/services/mcp-manifest-tools.ts` and mirror `apps/cli/schemas/mcp-tools.schema.json`. Optional `effect` admits exactly `read` (requires readOnlyHint true and destructiveHint false) or `write` (requires readOnlyHint false); idempotentHint stays descriptive. Malformed/contradictory effects produce `invalid-manifest` for the entry without suppressing siblings. Keep version 1 and legacy `sp_plugin_smoke` unclassified. Avoid deriving authorization from MCP annotations or exposing internal effects on public descriptors.
- Define the app-owned manifest policy over the resolved effect, verified principal and canonical project target from 1704. Reads need `mcp:read`, writes need `mcp:write`, and both observe the independent project limit; no effect and unrelated scopes deny scoped access. Existing direct list requires `mcp:read`; filter manifest entries by the same policy after that gate and use filtered counts. Existing operator/anonymous, built-in/workflow/resource rules and name precedence remain. Credentials resolve in the existing mount per request. In `apps/server/src/modules/mcp/index.ts`, pass the resolved manifest object through authorization and dispatch, instead of looking it up again. A later call sees updated manifest and registry state. Hand the resolved effect/policy and denial classification to 1716.
- At the existing `callManifestTool` boundary, keep discrete validated argv, existing executor, cwd, timeout and 1 MiB returned stdout cap. Do not promise a streaming memory limit from the post-run cap. Blank configured unified and still-supported legacy operator token variable names in the actual child environment after its merge. Never add the inbound caller bearer. Classify invalid args and subprocess outcome into fixed sanitized response text plus stable kind. Do not pass raw stderr, invalid JSON content, thrown executor diagnostics or caller argument values to the MCP protocol. Manifest audit rows contain authoritative project/caller identity, vetted tool and argument key metadata, and outcome; omit request/result-derived correlation values for manifest tools, keep existing built-in/workflow correlation behavior. Trusted plugin executables and their allowed parameter semantics remain operator-owned; no sandbox or new policy registry.

### Plan

- [x] 1. Verify 1704's landed canonical project/credential contract and inventory all manifest identity/dispatch/list callers. Check token-env merge behavior against the installed executor.
- [x] 2. Add failing resolver and mirrored JSON-schema tests in `packages/app/tests/services/mcp-manifest-tools.test.ts`, and direct/no-spawn, half-change resolution and redaction tests in `apps/server/tests/modules/mcp-module.test.ts` and HTTP protocol fixtures. Exercise legacy manifests, contradictory hints, exact scopes, direct filtering and expiry/revocation.
- [x] 3. Add effect field and shared policy. Reuse one resolved entry per call, preserve name precedence and return stable, sanitized protocol outcomes before generic wrapping. Verify filtered discovery, no added secret in the executor environment and no unsafe value in response or event.
- [x] 4. Run focused app/server workspace checks and task gate; sync owned schema/manifest contract and hand off shared policy to 1716. 1717 owns integrated evidence.

### Solution

Goal: delegate direct project manifest MCP tools only when the trusted entry declares an explicit `read`/`write` effect and the verified principal holds that exact scope plus its project restriction, with one resolved entry per call and sanitized outcomes. Non-goals: gateway manifest discovery/routing (1716), integrated end-to-end receipt (1717), subprocess sandbox or streaming-output redesign, new public protocol codes/descriptor fields, or automatic migration of legacy tools. ACs addressed: AC1, AC2, AC3, AC4, AC5, AC6 (R1–R4).

| Changed file | What changed and why |
| --- | --- |
| `packages/app/src/services/mcp-manifest-tools.ts:9-398` | Adds optional `effect` (`read`/`write`) to version-1 entries, validates effect/hint combinations per entry without discarding valid siblings, and exports the shared `authorizeManifestTool`/`manifestEffectScope` policy over resolved effect, verified principal scopes and normalized project target. |
| `packages/app/src/index.ts:389-400` | Exports the manifest policy, effect type and decision/denial classifications for the project dispatcher and the 1716 gateway handoff. |
| `apps/cli/schemas/mcp-tools.schema.json:32-140` | Mirrors optional `effect` and its `read`/`write` annotation constraints in the published JSON schema. |
| `apps/server/src/modules/mcp/index.ts:120-620` | Resolves one tool target per call (manifest object reused for authorization and dispatch), enforces the shared manifest policy before spawn, filters direct scoped discovery with the same policy and filtered counts, blanks the configured operator token env name, and maps invalid arguments/subprocess outcomes to fixed sanitized protocol errors with manifest audit rows omitting request/result correlation. |
| `apps/server/src/modules/mcp/protocol.ts:94-166` | Adds `projects` to the verified MCP principal shape and admits the stable `tool_error` classification for sanitized manifest failures. |
| `packages/app/tests/services/mcp-manifest-tools.test.ts:242-530` | Adds resolver/effect, invalid-entry-sibling, policy matrix/project-restriction and mirrored JSON-schema tests. |
| `apps/server/tests/modules/mcp-module.test.ts:2061-2790` | Updates manifest fixtures/expectations for sanitized errors and adds direct delegation, discovery filtering, project restriction, half-change/credential revalidation, single-resolution and subprocess-redaction tests. |
| `docs/00_ADR.md:2985` | Records the B94 1715 direct manifest effect-delegation amendment. |
| `docs/design/embedded-mcp-server.md:177-300` | Syncs the manifest schema, sanitized failure, access-telemetry and scoped-delegation contract notes. |

Steps deliberately skipped: full project gate / `spur task gate` was not run inside implement (the pipeline `gate` state owns it); changed-path probes were `bun test` on the two affected workspaces, the three workspace typechecks, and `spur rule run --preset recommended-pre-check --fail-on warning`.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/mcp-manifest-tools.ts:132, apps/cli/schemas/mcp-tools.schema.json:35, packages/app/tests/services/mcp-manifest-tools.test.ts:278, packages/app/tests/services/mcp-manifest-tools.test.ts:337 |
| R2 | MET | packages/app/src/services/mcp-manifest-tools.ts:369, apps/server/src/modules/mcp/index.ts:201, packages/app/tests/services/mcp-manifest-tools.test.ts:366, apps/server/tests/modules/mcp-module.test.ts:2547 |
| R3 | MET | apps/server/src/modules/mcp/index.ts:353, apps/server/tests/modules/mcp-module.test.ts:2647, apps/server/tests/modules/mcp-module.test.ts:2346 |
| R4 | MET | packages/app/src/services/mcp-manifest-tools.ts:428, packages/app/tests/services/mcp-manifest-tools.test.ts:466, apps/server/tests/modules/mcp-module.test.ts:2705 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC3 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC4 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC5 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC6 | MET | command | ${spurBin:-spur} self exec check (PASS) |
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

- 2026-12-24T20:59:33.586Z todo → wip (system)
- 2026-12-24T21:35:51.129Z wip → testing (system)
- 2026-12-24T21:35:51.796Z testing → done (system)

