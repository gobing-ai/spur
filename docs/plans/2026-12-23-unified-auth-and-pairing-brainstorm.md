---
kind: plan
title: "Brainstorm: Unified Spur auth and machine pairing"
status: proposed
created_at: 2026-12-23
updated_at: 2026-12-23
related: [G92, G9, G91]
tags: [brainstorm, G92, auth, gateway]
needs_design: true
run_id: 746fe329-3618-4199-9f86-1404cee15320
---

# Brainstorm: Unified Spur auth and machine pairing

## Overview

MCP, A2A and the gateway already share one bearer guard and one per-caller registry
(`apps/server/src/middleware/bearer-guard.ts`, `packages/app/src/services/caller-registry.ts`), but
each surface still names its own operator token variable, and `/api/*` has no authentication at all
(`packages/app/src/services/exposure-guard.ts`). Connecting two machines is manual: export a URL
variable, share a token variable, and declare each remote member by hand (`.spur/config.yaml`,
`MACMINI_A2A_URL`). This machine's operator token is currently also the credential sent to the Mac mini.

The goal: one credential model for every surface, then one approval per machine pair, after which
projects and fleet members appear and stay current without further setup.

## Approaches

### Approach 1: Extend the caller registry, add a TLS peer listener ⭐ Recommended

**Description:** Keep opaque scoped tokens. Add `server.auth`, an `api` scope and a Board session.
The gateway gains a second, TLS-only listener for paired machines, using a self-signed certificate
whose fingerprint is pinned while pairing. The loopback listener stays as it is.

**Trade-offs:**
- **Pros:** reuses the guard, digest storage and revocation; a plain LAN IP works without Tailscale or
  a public certificate; the open gateway pages are never reachable from another machine.
- **Cons:** Spur owns a certificate and its renewal; Bun certificate pinning needs a proof first.

**Implementation notes:** the invite code carries the certificate fingerprint, so an interceptor on
the LAN cannot pose as the peer. With SSH, the fingerprint is read over SSH.

**Sources:** `packages/app/src/services/caller-registry.ts`, `docs/00_ADR.md` ADR-162,
`packages/app/src/services/project-gateway.ts`. Bun pinning support: not verified yet.

### Approach 2: Same credentials, require an existing encrypted path

**Description:** As approach 1, without the TLS listener. `pair` accepts only HTTPS addresses, a
Tailscale peer, or an SSH tunnel, and refuses plain HTTP to any other address.

**Trade-offs:**
- **Pros:** least code; no certificate lifecycle.
- **Cons:** `--host 192.168.1.20` is refused unless the operator installs something first, which works
  against the goal of removing setup; the gateway's own listener must be bound externally.

**Sources:** `packages/config/src/projects.ts` (remote URLs are plain `http://` today).

### Approach 3: OAuth 2.1 or mTLS

**Description:** Run an authorization server, or issue client certificates to every caller.

**Trade-offs:**
- **Pros:** standard for hosted third-party MCP clients.
- **Cons:** an identity service or CA for a single operator; every local agent needs reconfiguring.

**Sources:** design judgment; no external documentation checked.

## Recommendations

Approach 1. It is the only one where a known IP and port is enough for the operator, and it narrows
external exposure instead of widening it. If the Bun pinning proof fails, fall back to approach 2:
the credential, pairing and sync work is unchanged.

## Design Summary

**1. Credentials**
- `server.auth.tokenEnv` names the operator token for every surface. When unset, Spur creates a
  random machine-local operator token in a 0600 file that same-user CLI and server processes read.
- `server.mcp.authEnv`, `server.a2a.authEnv` and their `allowUnauthenticated` flags keep working for
  one release with a deprecation warning. An old token keeps only the surface it had.
- New scope `api` covers `/api/*`. New credentials expire after 90 days by default. A caller can be
  limited to named projects on every scope.
- A project-limited record is written under a new registry schema version: today's parser drops
  unknown fields, so an older process would otherwise treat a limited caller as unlimited.
- Only liveness stays public: `/api/health` with no project detail, and A2A agent cards.
- The Board signs in once with the operator token and receives an HttpOnly, SameSite=Strict session
  cookie. The cookie is needed because `EventSource` cannot send an Authorization header. CSRF stays on
  for cookie requests.
- Spur's own API callers (project start and stop, self status, remote dialog, e2e scripts) send the
  machine-local token.

**2. Pairing**
- `spur projects pair --host <h> [--port <n>] [--code <c>] [--scope <s>]... [--name <n>] [--dry-run] [--json]`,
  `spur projects pair --invite`, `spur projects unpair --host <h>`. No positional arguments.
- Approval is SSH access to the peer, or an invite code: random, single use, short-lived, attempt-limited,
  and carrying the certificate fingerprint. Discovery alone never grants trust.
- Each side issues the other one scoped token. Default scopes are `a2a:send` and `mcp:read`; `api` must
  be requested. Tokens travel only over SSH or the pinned connection, and are never printed or logged.
- Outbound peer credentials live in a 0600 peers file. Inbound ones stay as digests in the registry.
- Re-running `pair` for a paired host refreshes it. A peer that cannot connect back is reported as one-way.
- `unpair` always revokes locally, removes imported entries, and tells the peer when it is reachable.

**3. Import, sync and routing**
- A paired caller may read one inventory: the peer's own projects and fleet members. Entries the peer
  imported from elsewhere are not included, so trust never spreads past the pair.
- The gateway refreshes inventory, health and expiring tokens. A missing or offline project is marked
  unavailable, not deleted. Hand-written entries are never overwritten.
- The gateway routes a remote project under its own prefix. It checks the local caller's scope first,
  removes local cookies and tokens, then attaches the peer credential.
- Imported members replace declarations such as `MACMINI_A2A_URL`; the old form still works.

**Order:** credentials, then pairing, then import and routing. No external listener opens before
`/api/*` is authenticated. A new ADR amends ADR-151's "remote entries never proxied" and "no Spur-side
access control" decisions and extends ADR-162.

**Operator decisions (2026-12-23)**
- Proceed with the full scope, planning only.
- Encryption: the Spur-managed TLS listener with pinning; approach 2 is the fallback if the proof fails.
- Local `/api/*`: the first release warns about calls without a credential on loopback, and the next
  release refuses them. Calls from other machines are refused from the first release.

## Next Steps

1. Prove certificate generation and pinning in Bun.
2. Create the feature, acceptance criteria and design satellite.
3. Decompose into tasks in the order above.

---

**Generated by:** sp:brainstorm
