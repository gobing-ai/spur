---
schema_version: 1
name: Document the A2A and MCP token-required auth posture
status: done
template: meta
created_at: 2026-12-14T06:45:40.748Z
updated_at: "2026-12-14T08:21:08.119Z"
feature_id: G84
priority: P2
tags:
  - G84
  - a2a
  - fleet
estimate_hours: 1

done_forced: "false"
done_reason: unforced close
---

## 1588. Document the A2A and MCP token-required auth posture

### Background

Both `server.a2a` and `server.mcp` default to `allowUnauthenticated: true`; with no token any local process can enqueue work. Document only; agents never edit operator config or secrets. docs/design/spur-op-dispatch.md §4.6.

**Refine corrections (2026-12-13)**

- "Owning design satellite" is two places, both verified: `docs/install.md` §2.1 documents the MCP token switch (lines ~51–79) but never mentions `server.a2a`; `docs/design/a2a-member-transport.md:226` Credential row says "`enabled` without `authEnv` fails the config load", which is stale — `packages/config/src/index.ts:1390/1709` accept `allowUnauthenticated: true` as the alternative.
- `docs/design/embedded-mcp-server.md:35–36,70–71` already documents MCP's posture correctly; no change there.
- The shipped global default (`config/config.global.yaml:207–208`) sets MCP `allowUnauthenticated: true`; this task documents the risk, it does not change the default.

### Requirements

- [x] R1. `docs/install.md` §2.1 covers both endpoints: the `server.a2a` block (`authEnv: SPUR_A2A_TOKEN`), the token-required setting (`allowUnauthenticated: false` + token in `~/.config/spur/.env`), and the risk when left on (any local process can enqueue agent work; loopback binding is the only barrier).
- [x] R2. `docs/design/a2a-member-transport.md:226` Credential row states the actual rule: `enabled` needs `authEnv` unless `allowUnauthenticated: true`, citing packages/config/src/index.ts.

### Acceptance Criteria

- [x] AC1 — The A2A and MCP auth posture is documented with the token-required setting (req: R1, R2)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T06:58:37.499Z

- Q: Change the default to token-required? A: No; breaking and operator-owned. Documented risk only.

### Design

**WHAT.** Two doc edits; no code, no config, no secrets.

**WHY.** The A2A posture is undocumented for operators and one satellite row is wrong.

**Files.** `docs/install.md` §2.1; `docs/design/a2a-member-transport.md` Credential row. Rejected: flipping defaults (breaking; needs operator consent); editing `~/.config/spur/*` (operator-owned).

**Anti-patterns.** Never print or generate a real token in docs beyond the existing `openssl rand -hex 32` instruction.

### Plan

1. Edit install.md §2.1: add the `a2a` block beside `mcp`, one paragraph on risk, extend the `.env` snippet with `SPUR_A2A_TOKEN`.
2. Fix a2a-member-transport.md:226 Credential row.
3. Verify: `rg -n "allowUnauthenticated" docs/install.md docs/design/a2a-member-transport.md` shows both; run the docs/contract checks in `bun run spur-check` (mutationPolicy: docs only, no source diff).

### Root Cause

<!-- For issue/bug tasks: the verified underlying cause, with a `file:line` anchor. -->

### Solution

**What changed.** Two documentation edits; no code, no config, no secrets.

| File | Change | Why |
| --- | --- | --- |
| `docs/install.md:54-99` | §2.1's config block gains the `server.a2a` block beside `server.mcp`; the `.env` snippet gains `SPUR_A2A_TOKEN`; a "Why token-required matters" paragraph names what an unauthenticated endpoint allows (any local process can drive an agent or enqueue inbox work) and what closes it (`allowUnauthenticated: false` + a token) | The A2A posture was undocumented for operators; the MCP half was already right |
| `docs/design/a2a-member-transport.md:226` | Credential row states the shipped rule: `enabled: true` requires `authEnv` **unless** `allowUnauthenticated: true`, citing `packages/config/src/index.ts`; points at `docs/install.md` §2.1 | The row claimed `enabled` without `authEnv` always fails the load, which the schema contradicts (`allowUnauthenticated` is the alternative) |

**Notes.** The shipped defaults are unchanged — flipping `allowUnauthenticated` to false is breaking and operator-owned (Q\&A), so this task documents the risk and the switch only. No token value is printed beyond the existing `openssl rand -hex 32` instruction.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `docs/install.md:64-67` (`a2a:` block with `authEnv: SPUR_A2A_TOKEN`), `:82-96` (token-required switch, `.env` line `:89`, risk paragraph `:92-96`) — `grep -n "a2a:" docs/install.md` → `64`; `grep -n "SPUR_A2A_TOKEN" docs/install.md` → `66,89`; `grep -n "allowUnauthenticated" docs/install.md` → `63,67,82,92,95` |
| R2 | MET | `docs/design/a2a-member-transport.md:226` Credential row states `enabled: true` requires `authEnv` unless `allowUnauthenticated: true`, anchored to `packages/config/src/index.ts` where both `superRefine`s enforce exactly that |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | `grep -c "allowUnauthenticated" docs/install.md docs/design/a2a-member-transport.md` → `docs/install.md:5`, `docs/design/a2a-member-transport.md:1`; `grep -n "a2a:" docs/install.md` → `64:`; `grep -n "SPUR_A2A_TOKEN" docs/install.md` → `66:`, `89:` |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to docs, tasks, decisions, or external references. -->

### History

- 2026-12-14T06:59:03.461Z backlog → todo (system)
- 2026-12-14T08:19:35.791Z todo → wip (system)
- 2026-12-14T08:21:05.969Z wip → testing (system)
- 2026-12-14T08:21:08.114Z testing → done (system)

