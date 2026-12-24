---
schema_version: 1
name: Delegate explicit manifest effects to scoped project MCP callers
status: todo
template: standard
created_at: 2026-12-24T02:32:48.067Z
updated_at: "2026-12-24T03:13:17.171Z"
ac_altitude: graduating
ac_numbering: task-local
feature_id: B94
priority: P2
estimate_hours: 5

dependencies: ["1704"]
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

- [ ] R1. Add optional `effect: read | write` to version-1 runtime and JSON schema. Validate exact effect/hint combinations per entry and preserve valid siblings. An absent effect does not delegate a scoped call.
- [ ] R2. Require the exact independent scope and applicable project restriction from the verified principal before dispatch. Preserve the existing operator and anonymous listener policy. Filter direct manifest discovery for scoped callers using the same policy after the existing discovery prerequisite.
- [ ] R3. Resolve and authorize the same manifest entry that runs. Revalidate current credential and definition on subsequent requests; preserve dispatch precedence and collisions.
- [ ] R4. Preserve typed fixed argv, cwd, timeout and output-response bounds. Exclude configured active operator token env values and inbound bearer, and keep manifest validation and child failure responses and audit records free of credential values and raw child output.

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

- [ ] 1. Verify 1704's landed canonical project/credential contract and inventory all manifest identity/dispatch/list callers. Check token-env merge behavior against the installed executor.
- [ ] 2. Add failing resolver and mirrored JSON-schema tests in `packages/app/tests/services/mcp-manifest-tools.test.ts`, and direct/no-spawn, half-change resolution and redaction tests in `apps/server/tests/modules/mcp-module.test.ts` and HTTP protocol fixtures. Exercise legacy manifests, contradictory hints, exact scopes, direct filtering and expiry/revocation.
- [ ] 3. Add effect field and shared policy. Reuse one resolved entry per call, preserve name precedence and return stable, sanitized protocol outcomes before generic wrapping. Verify filtered discovery, no added secret in the executor environment and no unsafe value in response or event.
- [ ] 4. Run focused app/server workspace checks and task gate; sync owned schema/manifest contract and hand off shared policy to 1716. 1717 owns integrated evidence.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
