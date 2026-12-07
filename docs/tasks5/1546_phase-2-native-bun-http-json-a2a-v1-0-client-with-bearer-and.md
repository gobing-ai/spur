---
schema_version: 1
name: "Phase 2: Native Bun HTTP+JSON A2A v1.0 client with bearer and pluggable OIDC tokenCommand"
status: todo
template: feature-impl
created_at: 2026-12-07T00:34:57.428Z
updated_at: "2026-12-07T02:03:17.720Z"
feature_id: G82
priority: P1
tags:
  - a2a
  - transport
  - oidc
  - phase-2
estimate_hours: 6

dependencies: ["1545"]
---

## 1546. Phase 2: Native Bun HTTP+JSON A2A v1.0 client with bearer and pluggable OIDC tokenCommand

### Background

Feature G82 Phase 2A (ADR-160). Currently `packages/app/src/services/a2a-member-transport.ts` shells out to the external `a2a` Go CLI binary per call (`card get`, `send`, `task get`, `task cancel`) and writes temp credential-helper files. Replacing it with a native Bun `fetch` HTTP+JSON A2A v1.0 client removes the external binary prerequisite, eliminates spawn latency, and adds pluggable OIDC `tokenCommand` auth for Google Cloud Run with zero cloud SDK dependencies. Depends on `1545`. Covers feature scenario R4.

**Refine corrections (2026-12-06):**
- Audited `FleetMemberSchema` / `FleetMemberEntrySchema` (`packages/config/src/index.ts:540-640`): `project` entries currently hard-require `authEnv` at line 636; updated Design so `authEnv` and `tokenCommand` are mutually exclusive and either satisfies auth on `a2a`/`project` members.
- Identified `packages/app/tests/services/a2a-cli.test.ts` (external CLI wrapper tests) to retire/replace alongside `a2a-member-transport.test.ts` and `a2a-refresh.test.ts`.

### Requirements

- [ ] R1. Extend FleetMemberSchema in packages/config/src/index.ts with optional tokenCommand (string[] argv, no shell, mutually exclusive with inline secrets) alongside authEnv.
- [ ] R2. Replace external a2a CLI shelling in packages/app/src/services/a2a-member-transport.ts with native Bun fetch for card get, message:send, tasks/<id>, and tasks/<id>:cancel.
- [ ] R3. Execute tokenCommand via ProcessExecutor (no shell) with bounded timeout, in-memory short-TTL caching, and strict redaction from all logs, traces, and receipts.
- [ ] R4. Update spur agent doctor and E2E proofs to verify remote A2A dispatch with no external a2a binary installed.

### Acceptance Criteria

- [ ] AC1 — Native Bun HTTP+JSON A2A client replaces external a2a CLI with bearer and pluggable OIDC token auth (req: R1, R2, R3, R4)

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

#### Plan

### Plan

1. Add `tokenCommand` to `FleetMemberSchema` and `FleetMemberEntrySchema` in `packages/config/src/index.ts:540-645`, update `apps/cli/schemas/spur-config.schema.json`, and add config validation tests in `packages/config/tests/fleet-a2a-member.test.ts`.
2. Implement native Bun `fetch` HTTP+JSON A2A v1.0 methods and `resolveMemberAuthToken` (bearer `authEnv` + cached `tokenCommand` via `ProcessExecutor` + strict redaction) in `packages/app/src/services/a2a-member-transport.ts`, removing temp credential-helper and `a2a` binary shelling.
3. Update `packages/app/src/services/agent-doctor-ops.ts` and `agent-doctor-report.ts` so A2A readiness checks native HTTP card reachability without requiring an `a2a` CLI binary.
4. Retire `packages/app/tests/services/a2a-cli.test.ts` and add comprehensive native HTTP + mock-server tests in `packages/app/tests/services/a2a-member-transport.test.ts` and `a2a-refresh.test.ts` (including bearer, `tokenCommand` OIDC, 401 refresh, redaction, and absent `a2a` binary).
5. Run `(cd packages/config && bun test)`, `(cd packages/app && bun test tests/services/a2a-*.test.ts)`, and `bun run spur-check`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
