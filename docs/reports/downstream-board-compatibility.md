---
kind: report
title: Downstream Board compatibility and local authority
status: assessment
created_at: 2026-12-30
tags: [board, gateway, downstream]
---

# Downstream Board compatibility

A downstream host can evaluate the Board using the existing Spur package. The 0.4.89
general API credential grants broader authority than a summary reader needs. The subsequent
[source change](../design/unified-auth-and-pairing.md#project-task-reader) adds an exclusive
reader credential. A pinned 0.4.89 installation cannot issue it. This assessment supports [ADR-168](../00_ADR.md#adr-168-keep-hosted-services-downstream-of-standalone-spur)
and introduces no new API or compatibility guarantee.

## What works today

| Question | Evidence | Implication |
| --- | --- | --- |
| Is a separate Board package required? | The [CLI package](../../apps/cli/package.json) ships `web/`. The 0.4.89 npm archive contains 85 Board files including `web/index.html` and hashed assets. | Pin the published package, verify its integrity and extract the complete static tree. Pair it with the same CLI release first. |
| Can the Board run under a project prefix? | The [gateway](../../packages/app/src/services/project-gateway.ts) rebases HTML and injects `spur-base`. The [web client](../../apps/web/src/components/base-path.ts) resolves same-origin API paths. | Test asset loads, deep links, refresh and project switching. A static file copy alone does not implement routing. |
| Does OpenAPI describe everything? | The [generator](../../apps/server/src/openapi.ts) uses `0.0.0` for the document version. [Task listing](../../packages/contracts/src/task.ts) is a contract route. [Planning events](../../apps/server/src/modules/events/index.ts) are a separately mounted stream. | Pin by package version. Check the stream and session lifecycle separately from generated HTTP contracts. |
| Can proxy login enforce viewer access? | [Reverse-proxy sign-in](../design/unified-auth-and-pairing.md#reverse-proxy-board-sign-in) grants operator access. The [Board](../../apps/web/src/components/BoardApp.tsx) uses the proxy marker to adjust session UI. | Keep this mode for trusted operators. Never use it as a viewer permission or forward its operator credential to a hosted service. |

## Baseline and criteria for external use

In 0.4.89 the [caller registry](../../packages/app/src/services/caller-registry.ts) supports project binding,
but the [API guard](../../packages/app/src/services/api-auth.ts) checks the general `api` scope.
A connector can restrict operations and filter responses, yet possession of its local API
credential can permit more than those two operations. A project binding limits **which project**,
not **which operations within it**.

For a controlled prototype, use an isolated fixture project and a dedicated, revocable caller.
For wider use, require a local enforcement test using the credential directly, outside the
connector. A proposal for narrower access should satisfy all of the following before adoption.

1. Permit only the bound project's task summaries and task-change notifications. Define allowed
   response fields and event payloads. A general task list or planning stream can carry extra data.
2. Reject other projects, unrelated reads, mutations, file access, process controls and attempts
   to exchange the credential for a broader session. Test direct and gateway requests.
3. End active streams on revocation or expiry. Reject reconnection with the old credential.
4. Keep existing operator, caller, session and standalone behavior covered. Obtain explicit
   contract approval before changing any public credential schema or CLI surface.

Defer a new artifact format until a released package fails the packaging check. Consider version
negotiation when supporting mismatched releases. Add generic UI capability controls only when
a supported read-only view needs them. Private enrollment, relay and billing remain downstream.

## Reproduction and limits

The archive check compared the cached tarball with npm's SHA-512 integrity for
`@gobing-ai/spur@0.4.89`. The Board tree SHA-256 was
`615ce79eb58bf6a6dde3909d2567d37f243913469b37346466f8729ba6f76598`.
For each regular file in sorted relative-path order, hash its UTF-8 path relative to
`web/`, a zero byte and the raw SHA-256 digest of its contents into one running SHA-256.

The following tests ran against source revision `ec2e1299e3` with 22 server and 6 browser
tests passing. They exercise local builds, gateway routing, browser sessions, proxy sign-in,
live events and sign-out. They do not exercise a deployed relay or establish hosted isolation.

```sh
npm view @gobing-ai/spur@0.4.89 dist.integrity --json
(cd apps/server && bun test tests/openapi.test.ts tests/gateway.test.ts tests/gateway-edge.test.ts tests/unified-auth.test.ts)
(cd apps/web && bun test tests/board-base-path.heavy.test.ts tests/board-session-browser.heavy.test.ts)
```
