# Hub client profile and pull-lane worker loop (task 1656 R3/R6)

A versioned hub client profile lets any local or remote coding agent reach a Spur hub through one
outbound client configuration. It names the hub MCP endpoint, the project, optional A2A contact
cards and **exactly one** credential source; the worker loop is the same for every agent.

## Profile — schemaVersion 1

```json
{
  "schemaVersion": 1,
  "hubMcpUrl": "http://hub.example:3000/mcp",
  "project": "/path/to/hub-project",
  "a2aContacts": [{ "member": "hub-coder", "cardUrl": "https://hub.example/proj/a2a/members/hub-coder/.well-known/agent-card.json" }],
  "credentialEnv": "SPUR_HUB_TOKEN"
}
```

- `credentialEnv` names an environment variable holding the bearer token, **or** `credentialHelper`
  is an argv array using the Bazel credential helper protocol (`<argv> get`, URI JSON on stdin, JSON
  `{"headers":{"Authorization":["Bearer …"]}}` on stdout). The two are mutually exclusive; a
  malformed profile or a `schemaVersion` other than 1 is refused.
- Secrets are supplied only through the environment or the helper — never inline in the profile,
  command arguments, receipts or logs.

## Worker loop (pull-lane member)

1. `claim` — `spur worker_claim` (`sp_worker_claim`) with the `member` the credential is bound to;
   the response is `null` when nothing is eligible or `{taskId, runId, attemptToken, expiresAt, message}`.
2. `heartbeat` every ~40s while working (`sp_worker_heartbeat` / `POST /a2a/members/<id>/worker/heartbeat`). A response with `cancelRequested: true` requests a stop; acknowledge stopped work with `outcome: failed`. A completed result after cancellation is refused.
3. Work the claimed request.
4. `complete` with `outcome: completed | failed` and artifacts (`sp_worker_complete` /
   `POST /a2a/members/<id>/worker/complete`), or `spur task release` for a corpus claim.

A lease is one active claim per member (120s server-clock TTL). Expiry after claim finalizes
`outcome-unknown`: the request fails in the inbox and is never resent. An exact duplicate completion is
idempotent; a conflicting payload is refused; a stale token never completes. Worker identity is
derived from the verified bearer and its exact project/member binding, never from the request body. The inbox claim and running coordination receipt commit together; the sender and worker identity are recorded separately.

## Worker-only corpus claim

`spur task claim <wbs>` / `sp_task_claim` takes an owner-bound `task_claims` lease (the same service
behind CLI and MCP), returns an opaque `attemptToken`, and transitions a fresh `todo` task to `wip`
through the guarded transition. Claimed mutations (transition, section write, record, heartbeat,
release) must present that token; another caller's live claim refuses with `already-claimed`/`stale-claim`.
Expired or released managed wip tasks are claimable again with a new fence and their evidence intact.

## Read-only diagnosis — `spur agent doctor --hub-profile <path>`

Opt-in, read-only, bounded probes: one unauthenticated `GET /api/health` (reachability + host policy)
then one `tools/call sp_hub_status` (authenticated). Statuses are distinct — `healthy`, `unreachable`,
`host-rejected`, `unauthenticated`, `insufficient-scopes` — and the report carries only the caller's
own callerId/scopes/binding: no token, no hash, no mutation (never send/claim/complete).
