---
schema_version: 1
name: "Phase 2: Native Bun HTTP+JSON A2A v1.0 client with bearer and pluggable OIDC tokenCommand"
status: done
template: feature-impl
created_at: 2026-12-07T00:34:57.428Z
updated_at: "2026-12-07T05:18:57.481Z"
feature_id: G82
priority: P1
tags:
  - a2a
  - transport
  - oidc
  - phase-2
estimate_hours: 6

dependencies: ["1545"]
done_forced: "false"
done_reason: unforced close
---

## 1546. Phase 2: Native Bun HTTP+JSON A2A v1.0 client with bearer and pluggable OIDC tokenCommand

### Background

Feature G82 Phase 2A (ADR-160). Currently `packages/app/src/services/a2a-member-transport.ts` shells out to the external `a2a` Go CLI binary per call (`card get`, `send`, `task get`, `task cancel`) and writes temp credential-helper files. Replacing it with a native Bun `fetch` HTTP+JSON A2A v1.0 client removes the external binary prerequisite, eliminates spawn latency, and adds pluggable OIDC `tokenCommand` auth for Google Cloud Run with zero cloud SDK dependencies. Depends on `1545`. Covers feature scenario R4.

**Refine corrections (2026-12-06):**
- Audited `FleetMemberSchema` / `FleetMemberEntrySchema` (`packages/config/src/index.ts:540-640`): `project` entries currently hard-require `authEnv` at line 636; updated Design so `authEnv` and `tokenCommand` are mutually exclusive and either satisfies auth on `a2a`/`project` members.
- Identified `packages/app/tests/services/a2a-cli.test.ts` (external CLI wrapper tests) to retire/replace alongside `a2a-member-transport.test.ts` and `a2a-refresh.test.ts`.

### Requirements

- [x] R1. Extend FleetMemberSchema in packages/config/src/index.ts with optional tokenCommand (string[] argv, no shell, mutually exclusive with inline secrets) alongside authEnv.
- [x] R2. Replace external a2a CLI shelling in packages/app/src/services/a2a-member-transport.ts with native Bun fetch for card get, message:send, tasks/<id>, and tasks/<id>:cancel.
- [x] R3. Execute tokenCommand via ProcessExecutor (no shell) with bounded timeout, in-memory short-TTL caching, and strict redaction from all logs, traces, and receipts.
- [x] R4. Update spur agent doctor and E2E proofs to verify remote A2A dispatch with no external a2a binary installed.

### Acceptance Criteria

- [x] AC1 — Native Bun HTTP+JSON A2A client replaces external a2a CLI with bearer and pluggable OIDC token auth (req: R1, R2, R3, R4)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

**Chosen approach:** Native Bun `fetch` HTTP+JSON A2A v1.0 client inside `packages/app/src/services/a2a-member-transport.ts`, replacing all external `a2a` Go CLI invocations and temp credential-helper files.

**Key contracts & files (tree-verified 2026-12-06):**
- **Config (`packages/config/src/index.ts:540-645` + `apps/cli/schemas/spur-config.schema.json`):**
  - Add `tokenCommand: z.array(z.string().min(1)).min(1).optional()` to `FleetMemberSchema` (argv array executed without a shell, e.g., `["gcloud", "auth", "print-identity-token", "--audiences=https://..."]`).
  - Enforce `authEnv` and `tokenCommand` are mutually exclusive in `FleetMemberEntrySchema`; on `project` entries allow either `authEnv` or `tokenCommand`.
- **Native HTTP+JSON client (`packages/app/src/services/a2a-member-transport.ts`):**
  - `fetchCard(baseUrl)` → `GET /.well-known/agent-card.json` (unauthenticated public discovery per ADR-148 §3.5).
  - `sendMessage(baseUrl, payload, auth)` → `POST /message:send` (`Content-Type: application/json`, `Authorization: Bearer <token>`).
  - `getTask(baseUrl, taskId, auth)` → `GET /tasks/<taskId>`.
  - `cancelTask(baseUrl, taskId, auth)` → `POST /tasks/<taskId>:cancel`.
  - Parse A2A error envelopes (`google.rpc.ErrorInfo`) and map unreachable/401/5xx cleanly without leaking tokens.
- **Token provider (`resolveMemberAuthToken`):**
  - `authEnv`: read `env[member.authEnv]` (fail closed as `not-started` if unset/empty).
  - `tokenCommand`: run via `ProcessExecutor` (`no shell`, 10s timeout), trim stdout, cache in-memory per `(memberId, argvDigest)` for short TTL (default 5 min, refreshed on 401 once), never write to disk, and redact the resolved token from all error strings/logs/receipts.
- **Doctor (`packages/app/src/services/agent-doctor-ops.ts`, `agent-doctor-report.ts`):** remove the external `a2a` binary PATH/version requirement; probe native HTTP card reachability + auth readiness directly.

**Rejected alternative:** Adding `@google-cloud/auth-library` SDK — adds heavy cloud dependency and ties Spur to one cloud vendor when `tokenCommand` works for GCP OIDC, AWS STS, Vault, or custom helpers uniformly.

**Invariants:** Zero secrets at rest or in logs/receipts; unreachable card or failed `tokenCommand` returns `not-started` and writes zero inbox rows; works on hosts with no `a2a` binary installed.

**Premise audit (2026-12-06, at batch run 2026-12-06T18:00Z — drift corrected):**
- R4's doctor surface is **`A2aMemberTransport.doctor()`** (`packages/app/src/services/a2a-member-transport.ts:509-520`), which today calls `this.cli.version()` (the `a2a` binary) before probing the card. `packages/app/src/services/agent-doctor-ops.ts` and `agent-doctor-report.ts` contain **no** `a2a` code — they are executor/quota doctor plumbing and must not be edited for this task. The member delivery rows come from `apps/cli/src/commands/agent/shared.ts` (`memberDeliveryRows` → `transport.doctor`).
- `A2aCliService.version()` has exactly one production consumer (that same `doctor()`), so removing the binary dependency also removes the last reason for `version()` to exist; `packages/app/tests/services/a2a-cli.test.ts` is its only test.
- The `authEnv`-required refinement for `project` members is at `packages/config/src/index.ts:636`; `AgentFleetSchema` starts at `:677`. Both confirmed.

### Plan

1. Add `tokenCommand` to `FleetMemberSchema` and `FleetMemberEntrySchema` in `packages/config/src/index.ts:540-645`, update `apps/cli/schemas/spur-config.schema.json`, and add config validation tests in `packages/config/tests/fleet-a2a-member.test.ts`.
2. Implement native Bun `fetch` HTTP+JSON A2A v1.0 methods and `resolveMemberAuthToken` (bearer `authEnv` + cached `tokenCommand` via `ProcessExecutor` + strict redaction) in `packages/app/src/services/a2a-member-transport.ts`, removing temp credential-helper and `a2a` binary shelling.
3. Update `packages/app/src/services/agent-doctor-ops.ts` and `agent-doctor-report.ts` so A2A readiness checks native HTTP card reachability without requiring an `a2a` CLI binary.
4. Retire `packages/app/tests/services/a2a-cli.test.ts` and add comprehensive native HTTP + mock-server tests in `packages/app/tests/services/a2a-member-transport.test.ts` and `a2a-refresh.test.ts` (including bearer, `tokenCommand` OIDC, 401 refresh, redaction, and absent `a2a` binary).
5. Run `(cd packages/config && bun test)`, `(cd packages/app && bun test tests/services/a2a-*.test.ts)`, and `bun run spur-check`.

### Solution

**Outcome:** the A2A transport speaks the protocol natively. No external `a2a` binary is spawned on any send/get/cancel/card path, and credentials can be minted by a pluggable argv command instead of a pre-set environment variable.

**Config (R1).**
- `packages/config/src/index.ts:567-574` — `FleetMemberSchema` gains `tokenCommand: z.array(z.string().min(1)).min(1).optional()` (argv, never a shell string).
- `packages/config/src/index.ts:643-658` — `FleetMemberEntrySchema` now rejects `authEnv` + `tokenCommand` together ("mutually exclusive") and requires one of them on a `project` member (message updated from "needs authEnv").
- `apps/cli/schemas/spur-config.schema.json` — the hand-mirrored schema gains the `tokenCommand` property plus the matching `anyOf` entry (project member authenticates by either mechanism) and the `allOf` mutual-exclusion clause, so IDE validation matches the Zod contract.
- `packages/app/src/services/fleet-service.ts:142-146,229-232` — `ResolvedFleetMember`/declared-member projections carry `tokenCommand` through to the transport.

**Native client (R2).**
- `packages/app/src/services/a2a-member-transport.ts:176-397` — `A2aHttpClient` implements the `A2aClient` seam over Bun `fetch`: `GET /.well-known/agent-card.json`, `POST /message:send`, `GET /tasks/<id>`, `POST /tasks/<id>:cancel`, with the A2A error envelope (`error.message`/`error.status`) mapped into a typed failure and non-JSON bodies rejected. Card discovery is unauthenticated (ADR-148 §3.5); every other call carries `Authorization: Bearer <token>`.
- The seam itself was renamed to what it is: `A2aCli`/`A2aCliTask`/`A2aCliService` → `A2aClient`/`A2aClientTask`/`A2aHttpClient`, the dependency key `cli` → `client`, and `version()` is gone (R4 — nothing versions a binary that no longer exists). `A2aMemberTransport` defaults to `A2aHttpClient`, with an injected `process` seam for the token command.

**Token provider (R3).**
- `A2aHttpClient.token()` (`:206-260`) — `authEnv` reads the environment variable (fail closed with the variable name, never the value); `tokenCommand` runs the argv through `ProcessExecutor` **without a shell**, buffered, bounded by `TOKEN_COMMAND_TIMEOUT_MS` (10 s), and takes the trimmed stdout. The value is cached in memory per `(member, argv)` for `TOKEN_TTL_MS` (5 min) and re-minted **once** on a 401. A failed or empty command fails closed with its exit code and never echoes its output; `errorText(...)` redacts the env-held secret everywhere else. Nothing is written to disk (the old generated credential-helper shell file is gone).

**Doctor (R4).**
- `A2aMemberTransport.doctor()` (`:592-620`) now reports `{ cardReachable, protocolVersion?, auth: 'bearer'|'token-command'|'none'|'unready', authReady, reason? }` — credential resolution plus HTTP card discovery, with no binary version probe. `apps/cli/src/commands/agent/shared.ts:555-570` renders `bearer credential ready` / `token-command credential ready` / `credential unready (...)` instead of `a2a 0.4.0`.

**Tests and harnesses.**
- `packages/app/tests/services/a2a-cli.test.ts` retired with the binary adapter; its replacement `packages/app/tests/services/a2a-http-client.test.ts` (11 tests) runs against a **real local HTTP server** and pins the wire shape (paths, bearer header, `message:send` body), the 401 re-mint, the TTL cache, redaction of a leaking token command, an unset `authEnv`, a member with no credential, and a member with no card.
- `packages/app/tests/services/{a2a-member-transport,a2a-refresh,a2a-member-address,a2a-remote-dialog}.test.ts` migrated to the `client` seam and the new doctor shape; `packages/config/tests/fleet-a2a-member.test.ts` gains the argv-only, mutual-exclusion and project-auth rules; both A2A e2e harnesses build `A2aHttpClient` and count protocol calls.

**Docs (T3).** `docs/design/a2a-member-transport.md:139-152` (native client + credential rules + proof pointer), `:234` (topology line), `docs/design/configuration-contracts.md:183-199` (`tokenCommand` alongside `authEnv`).

**Verification.** `bun run typecheck` clean (all workspaces, `scripts`, `plugins/sp`); `bunx biome check . --error-on-warnings` clean; `spur rule run --preset recommended-pre-check` 49/49; `(cd packages/config && bun test)` 380 pass; `apps/cli` config + agent suites 211 pass; `packages/app` A2A suites 77 pass; the full `packages/app` suite runs in the pipeline gate.

#### Testing

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 — `FleetMemberSchema` gains optional `tokenCommand` (argv, no shell), mutually exclusive with inline secrets | MET | `packages/config/src/index.ts:567-574` (field), `:643-658` (mutual exclusion + project-member rule requiring one of `authEnv`/`tokenCommand`); JSON schema mirrors it at `apps/cli/schemas/spur-config.schema.json:441` with the matching `anyOf`/`allOf` clauses; `packages/config/tests/fleet-a2a-member.test.ts` (7 pass) covers argv-only, empty/blank/string rejection, exclusion, and project auth by either mechanism |
| R2 — external `a2a` CLI shelling replaced by native Bun `fetch` for card/send/get/cancel | MET | `packages/app/src/services/a2a-member-transport.ts:192` (`A2aHttpClient`), `:318` (`GET /.well-known/agent-card.json`), `:273` (`request()` — paths/bearer/error envelope); no `a2a` spawn remains (`rg "A2aCliService\|command: 'a2a'"` → none); `packages/app/tests/services/a2a-http-client.test.ts` drives a REAL local HTTP server (11 pass) |
| R3 — `tokenCommand` via `ProcessExecutor` (no shell), bounded, cached, strictly redacted | MET | `:218-260` (resolve/cache/`TOKEN_TTL_MS`), `:273-315` (single 401 re-mint), `a2a-http-client.test.ts` cases: argv executed verbatim, cache reuse inside TTL, re-run past TTL, failing command fails closed without echoing its output, unset `authEnv` fails closed |
| R4 — `spur agent doctor` verifies remote A2A readiness with no external binary | MET | `:590-620` (`doctor()` returns `cardReachable`/`protocolVersion`/`auth`/`authReady`, no `version()`); `apps/cli/src/commands/agent/shared.ts:555-570` renders credential + card state; `a2a-member-transport.test.ts` "R10/1546 R4" asserts the new shape and the redacted card failure |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — native Bun HTTP+JSON client replaces external a2a CLI with bearer and pluggable OIDC token auth (req: R1, R2, R3, R4) | MET | test | `bun test packages/app/tests/services/a2a-http-client.test.ts` 11 pass (wire shape, bearer header, 401 re-mint, TTL cache, redaction, missing credential, missing card); `bun test packages/app/tests/services/a2a-member-transport.test.ts a2a-refresh.test.ts a2a-member-address.test.ts a2a-remote-dialog.test.ts a2a-task-mapping.test.ts` 77 pass; `(cd packages/config && bun test)` 380 pass; `rg "A2aCliService |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-07T02:13:51.618Z todo → wip (system)
- 2026-12-07T02:14:38.350Z wip → testing (system)
- 2026-12-07T02:14:40.528Z testing → done (system)

