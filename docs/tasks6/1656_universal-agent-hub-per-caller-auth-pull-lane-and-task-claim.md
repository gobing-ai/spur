---
schema_version: 1
name: "Universal agent hub: per-caller auth, pull lane and task claim for any local or remote agent"
status: done
template: standard
created_at: 2026-12-21T01:58:28.953Z
updated_at: "2026-12-21T22:08:51.615Z"

priority: P1
estimate_hours: 56
feature_id: G92
done_forced: "false"
done_reason: unforced close
---

## 1656. Universal agent hub: per-caller auth, pull lane and task claim for any local or remote agent

### Background

The operator wants an always-on Spur gateway on a Mac mini (launchd), serving local coding agents and hosted bots behind NAT through one outbound client profile. The bot-workspace fleet cooperation consumer (robinmin/bot-workspace, operator-supplied context) currently uses assignment tags pending R3/R4/R6.

At audited HEAD d1c8193711, project and gateway listeners accept configurable hosts; bearerGuard resolves only a single env token at mount. Gateway root MCP substitutes its configured upstream bearer and forwards an actor header. Host allowlisting is an origin/rebinding check, independent of authentication. The project-prefix proxy also exposes project protocol routes even when its own upstream binds loopback. The existing A2A service supports warm and ephemeral local turns and remote push; a pull-only member has no driver. Inbox claims exist, but task corpus transitions have no owner-bound lease. Existing A2A CLI E2E covers earlier versions.

**Refine corrections (2026-12-20)**
- Prior serve.ts line references mixed CLI and server paths → current bind owners are apps/server/src/serve.ts:900,1552 and gateway.ts:47–51; enforce at both listener entry points and the gateway proxy's lazy project exposure boundary.
- One token per surface → confirmed bearer-guard.ts:61–85; project-gateway.ts:1209–1244 substitutes a token and forwards actor metadata. Preserve verified caller identity across gateway forwarding and never authorize from actor headers.
- No pull rung → confirmed config FleetMemberSchema and transport design §3.2; existing InboxService claim/sweep is reusable but no-receipt expiration can requeue; create a receipt in the same transaction as pull claim.
- Two transition callers both claim → unproven race assertion replaced by the verified absence of owner-bound acquisition in tools-task.ts:267 and task-transition.ts:208. Corpus Markdown is the status authority, so SQL alone cannot atomically update it; specify recoverable journal and lock.
- Vendor v0.4.0-9 confirmed (git describe v0.4.0-9-g53f9904); installed binary is 0.4.0. Upstream v0.5.0 tag f89a323cb5b0b933afc73e3f7c29d34c11ea5792 verified with git ls-remote. Existing scripts/commands/a2a-serve-e2e.ts uses singular 'task get'/'task cancel'; confirm exact pinned release syntax and credential helper before running. vendors/ is ignored and read-only by project policy; local mirror refresh requires separate operator authorization, while reproducible pinned upstream interop remains part of R5.
- Standard A2A send/get/cancel are retained; pull operations are an explicit Spur extension, not assumed standard A2A methods. The card's HTTP+JSON interface is the interop target.
- Existing task status wip is eligible for interrupted dispatch (strategy-runtime.ts:1027); lease recovery keeps wip and evidence rather than inventing a reverse lifecycle transition.
- No matching competing task in task list title search; no wip tasks at audit. Other worktree sp/runall-d97-59aa at 5172f7d5ea exists; recheck changed paths before implementation. ts-db installed and lockfile both 0.9.7.

Follow-up audit of the pinned upstream v0.5.0 tag confirms singular task commands and the Bazel credential helper protocol (get appended, URI JSON on stdin, response headers on stdout): https://github.com/a2aproject/a2a-cli/blob/v0.5.0/docs/guide/tasks.md and https://github.com/a2aproject/a2a-cli/blob/v0.5.0/docs/reference/credential-helper-protocol.md. D97 worktree has uncommitted docs/04_DESIGN.md and workflow changes; no direct overlap with identified runtime targets in its status. Coordinate docs/04 index merge before implementation.

### Requirements

- [x] R1. Refuse external project or gateway listener startup when an enabled exposed MCP/A2A surface has an unset/empty operator token or allowUnauthenticated=true; refuse unsafe project protocol forwarding through the gateway on exposure, including lazily started projects. Error names surface/config remedy. Keep direct loopback behavior and public A2A card discovery.
- [x] R2. Issue, rotate and revoke machine-local per-caller bearer credentials with callerId, tokenHash, scopes (mcp:read, mcp:write, a2a:send, worker) and optional project-qualified boundMember. Resolve and authorize on every request including gateway forwarding; attribute coordination runs, remote writer receipts and auth events to verified identity; legacy authEnv token remains operator. Reject spoofed identity, expired/revoked credentials and insufficient scope without logging tokens.
- [x] R3. Support remote: pull members without executor/a2a/project/a2aEnv; a bound worker claims keyed inbox requests via MCP or an advertised Spur A2A extension, renews lease and posts an A2aTaskOutcome with artifacts. Lease expiry after claim yields outcome-unknown, never automatic resend. Reuse existing send/get/cancel, ledger, gates and trace.
- [x] R4. Provide owner-bound corpus claim, heartbeat and release through CLI and MCP. Exactly one of concurrent eligible claims wins; others receive already-claimed. Fresh claims transition todo to wip via existing guards; expired/released managed wip tasks can be claimed again with a new fence and evidence intact. Reject stale operations and bypasses via ordinary remote task writes/transitions; preserve existing lifecycle gates.
- [x] R5. Prove upstream a2a-cli v0.5.0 against a real Spur member with card discovery, bearer credential helper, send, task get and cancel, streaming/push disabled, with repeatable redacted artifact. Refresh the read-only local vendor mirror only with separate operator authorization.
- [x] R6. Document versioned hub client profile and worker loop for all agents; extend agent doctor with opt-in, read-only remote reachability, host policy, authentication and scope checks that report statuses only.
- [x] R7. Obtain ADR-051 consent for the concrete proposed public CLI/MCP/extension contracts before implementation; record ADR extending ADR-116/148/143 and update owning design satellites, generated surfaces and config example with implementation.

Out of scope: push notifications, remote SSE streaming, cloud-specific tunnels, hosted worker runtime/launchd configuration, new transport stack, multi-tenant isolation and automatic remote git-write authorization. Existing remote-writer fencing remains required for write-shaped work; unsupported pull write modes refuse before enqueue.

### Acceptance Criteria

- [x] AC1 — External listeners and forwarding fail closed (req: R1)
  Given enabled MCP/A2A with absent token or unauthenticated mode, when binding external or forwarding via gateway, then refuse before protocol execution with surface-specific remedy; valid configuration and direct loopback regressions pass.
- [x] AC2 — Scoped caller identity survives forwarding (req: R2)
  Given two caller credentials, when issuing read/write/send through root and prefixed gateway and direct project routes, then only authorized actions pass, actor spoof fails, rotation/revocation takes effect immediately, distinct caller IDs appear in receipt and events, secrets never appear, and legacy operator works.
- [x] AC3 — Pull member completes through outbound-only worker (req: R3)
  Given pull-only member and keyed sends, when two workers race, then only bound member/caller claims once, heartbeats renew, completion projects existing outcome/artifacts and replay is idempotent; after claim expiry or cancellation race the stale token cannot complete and no resend occurs.
- [x] AC4 — Corpus task claim fences competing workers (req: R4)
  Given eligible todo and concurrent CLI/MCP claims, when they race, then one succeeds and others receive already-claimed; claim recovers after injected crash and expiry, wip/evidence preserved, old owner/fence rejected on write/heartbeat/release and ordinary transition cannot bypass lease; done still requires PASS.
- [x] AC5 — Pinned upstream CLI interop (req: R5)
  Given a fresh local test hub and v0.5.0 with credential helper, when card get/send/task get/cancel execute, then authenticated responses and expected states match the real ledger; card advertises no push/stream and artifact records reproducible redacted proof and vendor disposition.
- [x] AC6 — Portable profile and status-only diagnosis (req: R6)
  Given one documented profile, when CLI doctor probes healthy, bad host, missing credential, wrong scope and unreachable hub, then it reports distinct statuses without mutation or secret disclosure; worker loop interoperates with AC3/AC4.
- [x] AC7 — Approved and documented surface (req: R7)
  Given consent recorded before implementation, when the final diff is reviewed, then approved verbs/tools/routes match generated contracts and ADR/design/config docs; normal gates pass.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-21T03:21:25.045Z

- Closed: use machine-local hashed credentials with per-request revalidation and stable project/member binding; legacy token maps to operator.
- Closed: pull is a Spur A2A extension over existing HTTP+JSON, with shared MCP service and receipt; unknown outcome after claim is never resent.
- Closed: corpus lease recovery keeps managed wip and evidence; pending claim journal reconciles file/DB writes; no automatic status regression.
- Closed: use pinned upstream binary for interop proof, existing vendor tree remains read-only until separately authorized.
- Deferred to operator before implementation: ADR-051 public consent for the exact proposed surfaces, vendor refresh authorization. No feature link granted.

### Design

**Architecture.** Keep A2aTaskService, InboxService, TaskService, existing bearer guard, gateway and existing transports as owners. New public names below are frozen proposals pending R7 operator consent. No implementation may begin before consent; a changed decision requires updating this contract. Use existing application/domain boundaries and source-generated contracts.

**R1 exposure boundary.** Implement a shared listener validation in apps/server/src (serve.ts and gateway.ts call before binding or launching side effects). Recognize localhost, 127/8, ::1 and IPv4-mapped loopback by parsed address; all unknown/wildcard/non-loopback binds count as external. For enabled exposed surfaces require nonempty resolved authEnv and false/absent allowUnauthenticated. Gateway root MCP validates the gateway's own config. In packages/app/src/services/project-gateway.ts check the effective target project config before warming/forwarding protocol routes, even when upstream is loopback; unsafe per-project MCP/A2A requests fail closed with actionable error and no dispatch. Apply even for loopback gateway used as a tunnel ingress (external ingress is not inferred from attacker-controlled Host); public card discovery remains read-only. Preserve existing direct loopback mount behavior. Keep host/CSRF checks and trusted proxy header handling.

**R2 identity.** Machine-local registry ~/.config/spur/callers.json (0600, private parent, schemaVersion: 1, atomic replacement under interprocess lock). CallerRecord = {callerId, tokenHash, scopes, boundMember?: {project, member}}; reserve operator and anonymous; random 256-bit opaque token, SHA-256 digest, timing-safe digest comparison, token only returned once to interactive operator stdout, never persisted raw. Rotate atomically replaces digest; revoke removes entry. Proposed CLI: spur agent caller-issue <callerId> --scope <scope> (repeatable) [--project <id> --member <id>], caller-rotate <callerId>, caller-revoke <callerId>. No token command-line arguments. Re-read registry per authorization (fail closed on malformed/unreadable registry; absent file means legacy only). Resolve project identity from registry host/path identity, not user header; worker binding uses exact resolved project and member IDs. Legacy token maps to operator with all scopes; loopback anonymous compatibility cannot claim, heartbeat or complete. Authenticated principal is internal {callerId, scopes, boundMember?}. mcp:write requires explicit write scope; read requires read scope; A2A standard send/get/cancel require a2a:send; worker-only pull/claim operations require worker and appropriate exact binding. Scoped callers may not invoke generic manifest CLI tools (scope cannot prove their effects). Project gateway forwards original scoped bearer for upstream revalidation, retaining legacy upstream-token rewrite only for verified legacy operator; discard untrusted actor/request identity headers for authorization. Scope enforcement at tools/call and route handler, including direct prefixed routes, before any mutation. Add nullable caller_id to coordination_runs/remote-writer attribution via domain migrations; preserve historical unknown identity; sender and worker identities recorded distinctly (caller_id, worker_caller_id). Stamp verified identity server-side rather than accept receipt-supplied actors. Emit auth.denied plus successful authorization audit with known callerId only; unknown token no identity. Update event catalog, DTOs and redaction. No token outside authentication/config seam or child process environments.

**R3 pull lane.** config FleetMemberSchema adds remote: 'pull', requires explicit id, mutually exclusive with executor, a2a, a2aEnv, project, tokenCommand/authEnv and gtdGitRemote. Extend resolution, admission, scheduling, card and A2aTaskService dispatch paths; pull member uses its own stable instanceId, enqueue keyed request once, no spawned loop or A2A push, return submitted task immediately and use existing get/wait/cancel projection. Advertise urn:spur:worker-pull:v1 only on pull cards. Proposed MCP tools sp_worker_claim, sp_worker_heartbeat, sp_worker_complete; A2A extension POST /a2a/members/<id>/worker/{claim,heartbeat,complete}, same DTOs and application service WorkerPullService. Claim {member} -> null or {taskId, runId, attemptToken, expiresAt, message}; worker identity derived from bearer, never request body. Heartbeat {taskId, attemptToken}; complete {taskId, attemptToken, outcome, artifacts}. One active claim per member; 120s server-clock TTL, heartbeat every 40s; atomic domain transaction claim eligible keyed request and create running coordination receipt with owner, attempt and expiry, no receipt-less gap. Existing claim attempts and receipt projection retained; expiry finalizes unknown, no requeue, old completion refused, exact duplicate completion idempotent while conflicting payload rejected. Cancel before claim uses existing CAS; after claim persist cancellation intent, deliver via heartbeat and settle terminal only on acknowledged stop or expiry unknown. Preserve original request key, artifacts and run/gate identity. Use existing write admission and writer receipt checks; refuse write-shaped work until existing fencing can be demonstrated for pull, no weakening of GTD fences.

**R4 corpus lease.** Proposed CLI spur task claim <wbs>, heartbeat <wbs> --attempt-token <token>, release <wbs> --attempt-token <token>; MCP sp_task_claim, sp_task_heartbeat, sp_task_release. CLI local operator identity obtained from authenticated hub profile for remote use; same project-local service for trusted local invocation, no --caller-id impersonation flag. Shared TaskClaimService uses project-local runtime database for durable task_claims keyed by canonical project path + WBS, with owner callerId, generation/attemptToken, expiresAt, state (pending, active, released), prior status and timestamps. Use existing domain ResourceLeaseDao fencing pattern and canonical project DB resolution; hold a cross-process project/WBS lock shared with TaskService update/status/record paths across CLI/server, GTD admission and workflow dispatch. Under lock check dependencies/status/eligibility; persist pending reservation before guarded todo→wip, activate only after status commit. Recovery under lock reconciles pending with file status, removes failed pending reservations for todo, restores managed wip as claimable when interrupted; never silently adopt unmanaged wip. Existing wip with expired/released managed claim resumes without reverse status transition; evidence never removed. Heartbeat renews only exact current owner+attempt while unexpired. Release marks claim released without demotion; terminal transition closes claim; stale claims and mutations fail typed already-claimed or stale-claim. Worker must send attemptToken on all claimed task writes/transitions/record, validate inside lock; mcp:write alone cannot mutate managed tasks, legacy ordinary CLI/Board paths must respect live claims and cannot silently dispatch claimed work. Trusted local operator recovery permitted only after lease expiry or explicit audited revocation, no forced done bypass. Gate task completion unchanged (verify PASS). Git working tree changes by expired workers are outside lease guarantee, so no remote write authorization without existing fencing.

**R5/R6.** Extend scripts/commands/a2a-serve-e2e.ts and existing package command, run against a fresh temp project/local server with authenticated scoped sender, pinned v0.5.0 binary from upstream release verified checksum/version (use exact command help). Use credential helper with synthetic token via env, no CLI token flags; record version/commit, command names with secrets redacted, exit codes, task states, card capabilities, run IDs and replay/cancel evidence in docs/reports/1656-a2a-cli-interop.json. Vendor refresh is operator-owned and conditional on authorization; avoid changing ignored vendor tree during ordinary implementation. Profile schemaVersion: 1, hubMcpUrl, project, a2aContacts (member/card URL), credentialEnv or credentialHelper argv (exactly one), worker loop claim → heartbeat/work → record/complete → release. Credentials only supplied through env/helper. Proposed doctor flags --hub-profile <path>; extend existing doctor ops/report and CLI, bounded read-only probes (no send/claim); authenticated status probe if needed via proposed sp_hub_status returning own scopes/binding only; no token/hash. Distinguish unreachable, host-rejected, unauthenticated, insufficient scopes, healthy; use existing HTTP status/envelopes, no credential echo.

**Consent brief (R7).** Existing nouns agent/task; additions listed above plus worker extension, profile flags, MCP descriptors, caller registry and additive config/DTO schema. Operator owns approval of public surface and vendor refresh, before code edits. ADR records pull extension, caller trust boundary and Markdown/DB recovery; docs/design/a2a-member-transport.md, unified-mcp-a2a-orchestration.md, project-gateway.md, event-tracking.md and docs/04_DESIGN.md own changed contracts; config example and generated schema/manifest baselines follow owning generators. No feature link is implied by refinement.

Profile credentialHelper uses the documented pinned a2a-cli Bazel credential helper protocol (argv plus get, JSON URI on stdin, JSON headers on stdout); accept only Authorization: Bearer for the configured target origin, execute without shell and bound runtime. This makes the same helper usable by both MCP and A2A clients. Existing fleet tokenCommand raw-stdout contract stays intact. For interop pass --credential-helper with a test helper using only a synthetic env-held bearer and isolated temporary config; use singular a2a task get and a2a task cancel as confirmed in the pinned task guide. Doctor's status tool requires a valid principal (no write scope required) and returns only that principal's own authorized scopes. Lease attempt tokens are opaque fencing IDs, secret values are redacted and never recorded in interop reports.

### Plan

- [ ] Step 0 (R7): present concrete consent brief from Design, record operator approval and ADR before public implementation. Recheck active worktree overlap and corpus ownership; confirm canonical DB configuration, installed dependencies, source/generated manifests, pinned CLI release help and checksum. Separate authorization for read-only vendor refresh.
- [ ] Step 1 (R1): first reproduce external listener/forwarding refusals and loopback compatibility in apps/server/tests/serve.test.ts, gateway.test.ts and gateway-edge.test.ts; implement shared validation at startup and lazy routing.
- [ ] Step 2 (R2): add fail-first authenticated direct/gateway end-to-end cases in apps/server/tests/gateway-mcp-routing.test.ts, modules/mcp-module.test.ts and modules/a2a/routes.test.ts; registry, principal, propagation, scopes, migrations and event/receipt attribution; exercise revoked/rotated tokens and redaction.
- [ ] Step 3 (R4): build fail-first mixed process CLI/server claims proof against one temp project, including interruption between reservation and status write, expiry, stale fences, release, existing gates and local/GTD admission. Extend packages/app/tests/services/task-transition.test.ts and apps/server/tests/modules/task/transition-gate.test.ts for guard regression. Implement TaskClaimService, domain DAO, shared lock, CLI/MCP descriptors and guarded mutation.
- [ ] Step 4 (R3): fail-first transport proof in apps/server/tests/modules/a2a/routes.test.ts and gateway-mcp-routing.test.ts, with actual inbox/receipts and both adapters; extend packages/app/tests/services/inbox-service.test.ts and a2a-task-service.test.ts for expiry, cancellation, replay, admission. Implement pull config/resolution/driver, WorkerPullService and extension; check all existing warm/cold/push callers.
- [ ] Step 5 (R5): extend existing scripts/commands/a2a-serve-e2e.ts; run pinned upstream binary and retain repeatable artifact; record mirror refresh consent/disposition without editing read-only vendors directly.
- [ ] Step 6 (R6): add profile docs and fail-first doctor probe cases in apps/cli/tests/commands/agent/doctor.test.ts and packages/app/tests/services/agent-doctor-ops.test.ts; verify actual profile against test hub; implement doctor report and status tool.
- [ ] Step 7 (R7): sync owning ADR/design docs/config example/generated surfaces, run focused workspace checks, bun run spur-check, bun run test-cf, bun run build and linked CLI bundle verification; run task pipeline verify with evidence before done. No production deployment or consumer repo changes in this task.

### Solution

Implemented R1–R7 for task 1656 (ADR-051 operator consent recorded in `.spur/run/1656-escalation.md` Q1/A1; pinned `a2a-cli` v0.5.0 interop proof in `docs/reports/1656-a2a-cli-interop.json`).

| File | Change |
| --- | --- |
| `packages/app/src/services/exposure-guard.ts` | R1: loopback-only bind classification; external listener refusal for enabled MCP/A2A surface with unset/empty token or `allowUnauthenticated=true`; gateway forwarding refusal on unsafe effective target config (fails closed on invalid config). |
| `apps/server/src/serve.ts`, `apps/server/src/gateway.ts` | R1: `assertSafeListenerExposure` before composing/binding each listener (loopback path unchanged). |
| `packages/app/src/services/project-gateway.ts` | R1: `/mcp` and `/a2a` protocol routes (and lazy built-in tool routing) validate the target project before warm/forward; card discovery stays public; `guard.exposure` event. R2: scoped caller bearer forwarded upstream, actor header dropped for scoped callers. |
| `packages/app/src/services/caller-registry.ts` | R2: machine-local registry `~/.config/spur/callers.json` (0600, digest-only, O_EXCL lock, atomic replace): `issueCaller`/`rotateCaller`/`revokeCaller`/`resolveCallerToken`; scopes, boundMember, expiry, reserved ids, fail-closed reads. |
| `apps/server/src/middleware/bearer-guard.ts` | R2: `authenticate()` returns the verified principal (legacy token → operator with all scopes; anonymous loopback; scoped caller via registry); `authorize()` kept. |
| `apps/server/src/modules/mcp/protocol.ts`, `apps/server/src/modules/mcp/index.ts` | R2: `McpRequestMeta` carries the verified principal/authorization; dispatcher `authorizeCall` scope gate (worker tools → `worker` + bound member; manifest tools refused for scoped callers; read/write via descriptor annotations; `sp_hub_status` open to any authenticated principal). |
| `apps/server/src/modules/a2a/index.ts` | R2: `authorizeA2a` requires `a2a:send` for scoped callers and stamps the verified sender id on A2A sends. R3: worker extension routes `POST /a2a/members/:member/worker/{claim,heartbeat,complete}` gated by `worker` scope + exact project/member binding. |
| `apps/cli/src/commands/agent/caller.ts`, `apps/cli/src/commands/agent/index.ts`, `docs/help/cmd_agent.md`, `docs/help2/agent.md` | R2: `spur agent caller-issue/rotate/revoke` (token shown once; no token argv). |
| `packages/app/src/services/task-claim-service.ts`, `packages/domain/src/dao/task-claim-dao.ts`, `packages/domain/src/migrations.ts` (+`drizzle/0069`), `packages/domain/src/local-files.ts` | R4: durable `task_claims` lease journal under a cross-process per-WBS lock; pending reservation before guarded `todo → wip`, activation after commit; recovery reconciles pending vs file status; expiry/release keep wip + evidence; `assertWritable` fences ordinary writes. |
| `apps/cli/src/commands/task/claim.ts`, `update.ts`, `record.ts`, `shared.ts`, `apps/server/src/context.ts`, `apps/server/src/modules/mcp/tools-task.ts` | R4: `spur task claim/heartbeat/release`; `--attempt-token` required on claimed `update`/`record`/transition; MCP `sp_task_claim/heartbeat/release`, claim fence on `sp_task_update`/`sp_task_transition`. |
| `packages/app/src/services/worker-pull-service.ts`, `packages/domain/src/dao/worker-pull-claim-dao.ts`, `packages/domain/src/migrations.ts` (+`drizzle/0070`) | R3: `claim/heartbeat/complete/sweep` over the existing inbox ledger; one active claim per member (120s TTL), attempt-token fence, expiry → `outcome-unknown` (inbox failed, never resent), duplicate completion idempotent, conflict refused. |
| `packages/config/src/index.ts` | R3: `FleetMemberSchema` gains `remote: 'pull'` (requires explicit `id`; conflicts with executor/a2a/a2aEnv/project/authEnv/tokenCommand/gtdGitRemote); `packages/app/src/services/fleet-service.ts` resolves it without an executor and advertises it; `a2a-task-service.ts` card advertises `urn:spur:worker-pull:v1` only on pull cards. |
| `apps/server/src/modules/mcp/tools-pull-claim.ts`, `packages/app/src/services/mcp-builtin-tools.ts` | R3/R4/R6: MCP `sp_worker_claim/heartbeat/complete`, `sp_task_claim/heartbeat/release`, `sp_hub_status` (own scopes/binding only). |
| `packages/domain/src/migrations.ts` (+`drizzle/0068`) | R2: nullable `caller_id`/`worker_caller_id` attribution columns on `coordination_runs` (sender identity stamped in the A2A route; worker column left for follow-up stamping). |
| `packages/app/src/services/hub-profile-doctor.ts`, `apps/cli/src/commands/agent/doctor.ts` | R6: versioned hub profile parser (one of credentialEnv/credentialHelper), read-only probe (health GET + `sp_hub_status`) with distinct statuses; `--hub-profile <path>` on `spur agent doctor`; credential helper executed through `NodeProcessExecutor`. |
| `scripts/commands/a2a-serve-e2e.ts`, `docs/reports/1656-a2a-cli-interop.json` | R5: `--a2a-bin`/`--credential-helper`/`--interop` support; Bazel credential helper (`get` + URI JSON stdin + JSON headers stdout) over pinned upstream v0.5.0 (sha256 verified); gateway proxy started for card URLs; public card probe fixed; redacted repeatable artifact. |
| `docs/00_ADR.md` (ADR-162), `docs/04_DESIGN.md`, `docs/design/{hub-client-profile,a2a-member-transport,unified-mcp-a2a-orchestration,project-gateway,event-tracking}.md`, `config/config.example.yaml`, `docs/help/spur-cli-matrix.md`, `plugins/sp/skills/spur-cli/references/*`, `apps/cli/schemas/spur-config.schema.json` | R7: consent ADR extending ADR-116/143/148/160; design satellites, config example (`remote: 'pull'`), generated references/matrix/schema, help docs. |

Tests: `packages/app/tests/services/{exposure-guard,caller-registry,task-claim-service,worker-pull-service,hub-profile-doctor,project-gateway-exposure}.test.ts`, `packages/domain/tests/{local-files.test.ts,dao/{task-claim-dao,worker-pull-claim-dao}.test.ts}`, `apps/server/tests/{exposure-policy.test.ts,serve.test.ts,modules/mcp/tools-pull-claim.test.ts,modules/mcp-module.test.ts}`, `apps/cli/tests/commands/{agent/caller,task/claim}.test.ts`; full suite green (15196 pass before docs fixes; re-verified in gate).

**Verification repair (2026-12-21).** Addressed prior review gaps in isolated worktree (then applied the exact patch to current main, preserving concurrent history-board edits). `packages/domain/src/dao/inbox-dao.ts` and migration `drizzle/0071_spur_cli_inbox_verified_caller.sql` retain authenticated ingress identity and atomically insert worker pull journal + running coordination receipt with inbox claim; settlement atomically updates the receipt and inbox. `packages/domain/src/dao/coordination-run-dao.ts` derives sender identity from persisted verified caller evidence and leaves ambiguous/historical origins unknown. `packages/app/src/services/worker-pull-service.ts` rejects foreign caller/member or stale attempts, records post-claim cancellation intent, signals it through heartbeat, settles only on acknowledgement or expiry and prohibits re-delivery. A2A/MCP route handlers enforce owner and member, and `a2a-task-service.ts` projects pull artifacts, run identity and cancellation/expiry. `task-claim-service.ts`, `strategy-runtime.ts`, `workflow-run-ops.ts` and `workflow/actions/agent-run.ts` refuse ordinary dispatch over live claims and prevent mutations with expired tokens. Added regression tests in worker-pull-service, task-claim-service, workflow-run-ops, strategy-runtime and worker-routes tests; updated migration version-count test and owning transport/profile docs. Targeted app suite 125 pass, server worker/MCP suites 12 pass, new HTTP cancellation suite 7 pass, GTD claim test 1 pass, domain migration/coordination 86 pass, app/domain/server typechecks passed in isolated worktree. Full gate and fresh semantic certification remain owned by the running standalone verifier.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | ${spurBin:-spur} self exec check (PASS) |
| R2 | MET | ${spurBin:-spur} self exec check (PASS) |
| R3 | MET | ${spurBin:-spur} self exec check (PASS) |
| R4 | MET | ${spurBin:-spur} self exec check (PASS) |
| R5 | MET | ${spurBin:-spur} self exec check (PASS) |
| R6 | MET | ${spurBin:-spur} self exec check (PASS) |
| R7 | MET | ${spurBin:-spur} self exec check (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC3 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC4 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC5 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC6 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC7 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Final verification run: verifyall-20261221-1656 (2026-12-21).

| Prior finding | Resolution and evidence |
| --- | --- |
| P1 — verified caller/worker attribution | Inbox-owned verified identity and transactional pull journal/coordination receipt; migration 0071; actual scoped gateway/direct MCP regression rejects spoofed attribution and verifies immediate revocation. |
| P1 — cancel after claim | Persisted cancellation intent, heartbeat notification, acknowledgment-only terminal settlement and outcome-unknown on expiry. Worker and A2A regression tests pass. |
| P1 — dispatch bypass of corpus claim | Expired/stale fences are rejected; GTD admission and workflow/agent dispatch reject live external claims before execution. |
| P3 — no live scoped gateway regression | Real HTTP gateway and embedded project MCP covers root, prefixed and direct routes, two scoped credentials, scope denial, revocation, legacy operator and redacted events. |

Full canonical gate: 15,267 tests passed, zero failures; 108 focused gateway/MCP tests passed. Pinned v0.5.0 A2A client interop receipt retained. All R1–R7 and AC1–AC7 independently certified MET; final workflow and canonical verdict PASS.

### References

- Owning feature: G92 — Universal agent hub: authenticated outbound workers and task claims.
- Predecessors: G9 / G91 (cross-machine and gateway delegation), G81 / G82 / G84 (A2A task, orchestration, typed operations), B92 (MCP corpus writes), J94 (auth observability), K41 / K43 / K44 (gateway and MCP config).
- ADR-051, ADR-116, ADR-126, ADR-143, ADR-148, ADR-160; docs/design/a2a-member-transport.md, docs/design/unified-mcp-a2a-orchestration.md, docs/design/project-gateway.md, docs/design/event-tracking.md.
- Upstream pinned release: https://github.com/a2aproject/a2a-cli/tree/v0.5.0.

### History

- 2026-12-21T03:22:00.119Z backlog → todo (system)
- 2026-12-21T18:30:22.770Z todo → wip (system)
- 2026-12-21T22:08:31.981Z wip → testing (system)
- 2026-12-21T22:08:33.925Z testing → done (system)

