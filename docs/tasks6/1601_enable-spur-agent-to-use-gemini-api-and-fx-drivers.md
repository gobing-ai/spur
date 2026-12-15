---
schema_version: 1
name: Enable spur agent to use gemini-api and fx drivers
status: done
template: standard
created_at: 2026-12-14T22:17:38.803Z
updated_at: "2026-12-15T01:37:23.057Z"

ac_altitude: task-local
ac_numbering: task-local
priority: P2
estimate_hours: 2
feature_id: B82
done_forced: "false"
done_reason: unforced close
---

## 1601. Enable spur agent to use gemini-api and fx drivers

### Background

`@gobing-ai/ts-ai-runner` in `ts-libs` now provides first-class tier-1 shims, session capability metadata, and authentication probes for both:
- `gemini-api` (`gemini-api 0.5.0`, alias `gemini-api-cli`, `https://aistudio.google.com/docs/cli`) — added in `ts-libs` feature `A5` / task `0135`.
- `fx` (`fx 0.0.20`, `https://fx.sh/docs/using-fx/cli`) — added in `ts-libs` feature `A6` / task `0136`.
`spur-new` needs to wire `gemini-api` and `fx` into `spur agent` (CLI option parsing, config schema, `agent-service`, doctor/readiness, and any agent-list / integration surfaces) once the updated `@gobing-ai/ts-ai-runner` package is bumped/linked.
**Refine corrections (2026-12-14)**
- **Blocker: the release is not on npm.** `ts-libs` tagged `@gobing-ai/ts-ai-runner-v0.9.3` (commits `a92ff2e2` shims, `6812c551` fx auth fix), but registry `latest` is `0.9.2` (registry.npmjs.org checked 2026-12-14). Spur pins `0.9.2` in the root catalog (`package.json:32`). The task cannot start until 0.9.3 (or later) is published; publishing is operator-run.
- **Most of the listed wiring is automatic.** Spur takes its agent set from ts-ai-runner, not from local lists: `AgentName` / `isAgentName` / `resolveAgentName` are imported in `agent-service.ts:12`, `apps/cli/src/commands/agent/run.ts:12,41,100`, `agent/shared.ts:33,420`, `agent-run-executor.ts:21,728` and `member-session.ts:16`. After the bump, `spur agent run --agent gemini-api|gemini-api-cli|fx` and `spur agent doctor` pick both up through the shims, auth probes and `DISPLAY_ORDER` (`ts-libs .../shims.ts:766-790,794-823`). No `agent-service.ts` code change is expected.
- **Wrong citations dropped.** `shared-options.ts:71` is the `history --source` list, an importer-source list unrelated to coding agents; neither CLI writes importer sessions. `spur-config.schema.json:300` is a free-string `agent` field with only a stale description (no enum), so only the description text changes.
- **Out of scope, dropped:**
  - `agent-mcp-readiness.ts` and `apps/web/src/modules/integrations/helpers.ts` cover agents with a verified MCP config format; neither CLI has one verified.
  - `apps/web/src/modules/history/` and `run-session-observer.ts:16`: the `Partial<Record<AgentName, …>>` map needs no entry for an agent with no importer source (same as `hermes`).
  - `process-identity.ts:40-48`: host-ancestor detection for interactive hosts.
  No exhaustive `Record<AgentName,…>` or `never` switch exists in spur, so the bump typechecks without them.
- **Stale patch noted, not touched.** `package.json:149` patches `ts-ai-runner@0.9.1`, which no longer resolves (installed 0.9.2). Remove that entry and the `patches/` file only if `bun install` warns after the bump.

**Feature link (2026-12-14).** Linked to B82 ("Gemini API CLI (gemini-api) and fx as wrapped coding agents", child of B8, the upstream runner capability matrix), following the per-agent precedent of B81 (dsh). Linked at the operator's request. ACs were renamed to B82's scenario titles.

**Alignment scope added (2026-12-14).** `config/config.global.yaml:79-81` and `config/config.example.yaml:109-111` state they mirror ts-ai-runner `DISPLAY_ORDER`, but they stop at `deepseek`. They miss `gemini-api` and `fx`, and also `fm`, which is canonical since 0.9.2 (`ts-libs` 00307f37). R3 now covers both comments and the schema description. Requirements were renumbered: old R4 (tests) folded into R1 and R2. Estimate unchanged at 2h.

### Requirements

- [x] R1. Bump the root catalog entry `@gobing-ai/ts-ai-runner` (`package.json:32`) to the first published release that exports the `gemini-api` and `fx` shims (≥ 0.9.3). `bun install` resolves it, `bun run typecheck` passes, and `spur agent doctor --json` lists `gemini-api` and `fx` rows, proven by an end-to-end test in `apps/cli/tests/commands/agent/doctor.test.ts` driven through `main()`.
- [x] R2. `spur agent run --agent gemini-api-cli` resolves to the canonical `gemini-api`, proven by an end-to-end test in `apps/cli/tests/commands/agent/run.test.ts` that does not spawn the real binary.
- [x] R3. The canonical-agent lists match ts-ai-runner `DISPLAY_ORDER` (claude, codex, gemini, gemini-api, pi, omp, opencode, antigravity-cli, openclaw, hermes, grok, deepseek, fx, fm) in each of these:
  - the `agent` description in `apps/cli/schemas/spur-config.schema.json` (~line 300)
  - the comment at `config/config.global.yaml:79-81`
  - the comment at `config/config.example.yaml:109-111`

  Regenerate `apps/cli/config/` with `bun run --filter @gobing-ai/spur build:bundle`; never hand-edit it.

### Acceptance Criteria

- [x] AC1 — Doctor reports gemini-api and fx after the runner bump (req: R1)
- [x] AC2 — The gemini-api-cli alias resolves through agent run (req: R2)
- [x] AC3 — Canonical agent lists match the runner display order (req: R3)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T22:32:53.118Z

- **Why so little code?** Spur is a consumer: ts-ai-runner is the single source of agent identity (ADR: reusable engines live in `@gobing-ai/ts-*`; fix the facade, not Spur). Local lists cover other concerns (importer sources, MCP formats, host detection) that these CLIs don't participate in.
- **Who publishes 0.9.3?** The operator, via the ts-libs release flow. This task waits.

### Design

**Dependency bump plus proof.** The behaviour comes from `@gobing-ai/ts-ai-runner`. Spur changes only:
- the catalog pin (`package.json:32`)
- `bun.lock`
- the canonical-agent lists: the schema description and two config comments
- E2E tests

**Test seam.** Use the existing `main()`-driven pattern in `apps/cli/tests/commands/agent/doctor.test.ts`, with `_resetAgentServiceShimsForTest` in `beforeEach` and the 30s `slowTest`.
- Doctor: assert on agent ids only, not on installed or auth state. The host may or may not have the binaries.
- Run (AC2): assert the selector resolves without spawning the real binary. Reuse the resolve path in `run.ts:41,100` that the existing unknown-agent tests in `run.test.ts` exercise; don't spawn.

**Invariants.**
- No new local agent-id list in Spur.
- No `agent-service.ts` edit unless typecheck after the bump demands it. If it does, record the reason in Solution.

**Anti-patterns.**
- Don't link `ts-libs` locally to get past the npm blocker; that leaves the lockfile unreproducible.
- Don't add `gemini-api` or `fx` to history sources or MCP client lists.

### Plan

1. Confirm that `curl -s https://registry.npmjs.org/@gobing-ai%2fts-ai-runner | jq -r '."dist-tags".latest'` is ≥ 0.9.3. If not, stop and report blocked.
2. Bump `package.json:32`, run `bun install`, and check `node_modules/@gobing-ai/ts-ai-runner/package.json`. Drop the stale 0.9.1 `patchedDependencies` entry only if install warns.
3. `bun run typecheck`. Expect it to be clean.
4. Update the schema `agent` description and the two config comments to the full DISPLAY_ORDER list (R3); run `bun run --filter @gobing-ai/spur build:bundle`.
5. Add the AC1 test to `doctor.test.ts` and the AC2 test to `run.test.ts`, then run them in the workspace: `(cd apps/cli && bun test tests/commands/agent/doctor.test.ts tests/commands/agent/run.test.ts)`.
6. Run `bun run spur-check`.

### Solution

| File | Lines | What / why |
| --- | --- | --- |
| `apps/cli/schemas/spur-config.schema.json` | 300 | `agent` description lists the full ts-ai-runner 0.9.3 DISPLAY_ORDER — adds `gemini-api`, `fx`, `fm` and the missing `grok`/`deepseek` (R3) |
| `config/config.global.yaml` | 79-83 | canonical-agent comment matches the runner display order (R3) |
| `config/config.example.yaml` | 109-113 | same comment in the shipped example config (R3) |
| `docs/design/cli-contracts.md` | 638-642 | `agent list` canonical list synced to DISPLAY_ORDER and names the `gemini-api-cli` alias (T3 surface doc) |
| `apps/cli/tests/commands/agent/doctor.test.ts` | 168-220 | R1 end-to-end through `main()`: a no-executor project's `agent doctor --json` lists `gemini-api` and `fx` rows (detector stubbed, no host probe) |
| `apps/cli/tests/commands/agent/run.test.ts` | 480-498 | R2 end-to-end: `--agent gemini-api-cli` resolves to canonical `gemini-api` with a mocked runner, no real binary spawned |

Notes: the catalog pin in `package.json:32` was already `@gobing-ai/ts-ai-runner` 0.9.3 on the base ref, so R1's bump needed no change; Spur takes the agent set from the runner (doctor walks `DISPLAY_ORDER`). `apps/cli/config/` was regenerated with `bun run --filter @gobing-ai/spur build:bundle`. The stale `ts-ai-runner@0.9.1` patch entry (`package.json:149`) was left untouched — `bun install --frozen-lockfile` reports no warning.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `package.json:32` and the installed runner both report 0.9.3. The main-driven test at `apps/cli/tests/commands/agent/doctor.test.ts:168` passed for gemini-api and fx. Repository typecheck passed. |
| R2 | MET | `apps/cli/tests/commands/agent/run.test.ts:480` passed through main with a runner stub that resolves gemini-api-cli to gemini-api. |
| R3 | MET | The ordered 14-name DISPLAY_ORDER comparison against the installed runner passed for `apps/cli/schemas/spur-config.schema.json:300`, `config/config.global.yaml:79` and `config/config.example.yaml:109`. Receipt: .spur/run/verify-1597-1598-1601-evidence.json. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R1 — Doctor reports gemini-api and fx after the runner bump | MET | test | `package.json:32` and the installed runner both report 0.9.3. The main-driven test at `apps/cli/tests/commands/agent/doctor.test.ts:168` passed for gemini-api and fx. Repository typecheck passed. |
| R2 — The gemini-api-cli alias resolves through agent run | MET | test | `apps/cli/tests/commands/agent/run.test.ts:480` passed through main with a runner stub that resolves gemini-api-cli to gemini-api. |
| R3 — Canonical agent lists match the runner display order | MET | command | The ordered 14-name DISPLAY_ORDER comparison against the installed runner passed for `apps/cli/schemas/spur-config.schema.json:300`, `config/config.global.yaml:79` and `config/config.example.yaml:109`. Receipt: .spur/run/verify-1597-1598-1601-evidence.json. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History

- 2026-12-14T22:32:59.914Z backlog → todo (system)
- 2026-12-14T22:56:21.063Z todo → wip (system)
- 2026-12-14T23:50:41.344Z wip → testing (system)
- 2026-12-14T23:50:43.324Z testing → done (system)

