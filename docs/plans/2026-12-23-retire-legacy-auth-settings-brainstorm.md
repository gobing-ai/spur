---
kind: plan
title: "Brainstorm: Retire legacy auth settings"
status: proposed
created_at: 2026-12-23
updated_at: 2026-12-23
related: [G94, G93]
tags: [brainstorm, G94, auth, config]
needs_design: true
run_id: 9199b9ad-02b9-40ae-9b31-074eb22564e3
---

# Brainstorm: Retire legacy auth settings

## Overview

G93 keeps the old settings for one release with a warning (`docs/design/unified-auth-and-pairing.md` §4).
G94 removes them and refuses uncredentialed local `/api/*` calls by default. The config schema strips
unknown keys, so plain deletion would drop an operator's auth settings without a word.

## Approaches

### A. Refuse the config load and name the replacement (recommended)
Check each parsed layer for the retired keys, as `assertNoRetiredTeamKey` does
(`packages/config/src/loader.ts:310`), and refuse the retired env variables the same way.
- Pro: no silent change of access; one place; existing pattern.
- Con: an unmigrated install does not start until its config is edited.

### B. Ignore the keys and warn
- Pro: nothing stops working at load.
- Con: clients using an old token get 401 with the cause only in a log.

### C. Rewrite the operator's config automatically
- Pro: least manual work.
- Con: edits host files, and two different tokens cannot be merged safely.

## Recommendation

A. Auth changes should fail visibly, and G93 gives one release of warnings first.

## Design Summary

- One guard in the config loader rejects `server.mcp.authEnv`, `server.a2a.authEnv`, both
  `allowUnauthenticated` flags and `server.allowUnauthenticatedApi` in either layer. It reports every
  retired key at once, with file and replacement (`server.auth.tokenEnv`), and never a value.
- `SPUR_MCP_AUTH_ENV` and `SPUR_A2A_AUTH_ENV` (`packages/config/src/env-registry.ts`) are refused the same way.
- `server.auth.localApi` defaults to `require`. `warn` stays as an explicit local-only choice.
- A non-loopback listener needs an operator token; no setting opens one without a credential.
- Fleet members' own `authEnv` under `agent.fleet` is a different key and stays.
- Legacy branches leave the guard, gateway, settings, integrations DTO, Board and client snippets.
- Schema, templates, help, references and design satellites change in the same work.
- Start only after a release containing G93 has shipped.
