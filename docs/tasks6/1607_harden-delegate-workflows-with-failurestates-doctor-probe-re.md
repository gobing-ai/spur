---
schema_version: 1
name: Harden delegate workflows with failureStates, doctor.probe, requiresCapabilities, and command.gate
status: done
template: feature-impl
created_at: 2026-12-17T23:12:27.673Z
updated_at: "2026-12-18T00:07:08.004Z"
feature_id: D96
priority: P1
tags:
  - workflows
  - safety
estimate_hours: 2

done_forced: "false"
done_reason: unforced close
---

## 1607. Harden delegate workflows with failureStates, doctor.probe, requiresCapabilities, and command.gate

### Background

config/workflows/delegate-install-sync.yaml and config/workflows/delegate-upstream-fix.yaml omit `failureStates: [failed]` (bypassing `collectTerminalReasonViolations`), omit `doctor.probe` and `requiresCapabilities` before `agent.run`, and run 3 raw shell steps (`grep`/`sed`/`spur task update`) in `record` without `command.gate` or `sqlite-busy` retries.

**Refine corrections (2026-12-17)**
- `requiresCapabilities` on `executor: fleet` → verified `apps/cli/src/commands/workflow/run.ts:806` only skips run-start local capability preflight for `executor === 'host'`, NOT `executor === 'fleet'` (and `eval.ts:47-53` doesn't check `executor` at all). Because both delegate workflows set `vars.executor: fleet` and `agent: ${vars.member}` (`superskill`/`tslibs`, a fleet member ID, not a local executor or role), `preflightAgentCapabilities` (`capability-preflight.ts:133-184`) would fail closed with `"selector 'superskill' matches no configured executor and no role"` → fix `collectAgentStageRequirements` (`packages/app/src/workflow/capability-preflight.ts:81-95`) to return `[]` when `merged.executor === 'host' || merged.executor === 'fleet'` (member-side pre-spawn guard still enforces `requiresCapabilities` per `agent-run.ts:98-99,368-439`).
- `doctor.probe` placement → verified `doctor-probe.ts:139-157` supports `executor: fleet` (`PASS
` or `FAIL: executor fleet is not wired`) and is a soft probe (`ok: true`) → place `doctor.probe` in a dedicated `initialState: precheck` state with transitions `precheck -> request` (`PASS`) and `precheck -> failed` (`terminalReason: failed-check`).
- `record` `command.gate` argument expansion → verified `command.gate` passes `args` directly without shell expansion (`$(cat ...)` fails) → add declared var `targetWbs: ''`, read `.spur/run/${vars.wbs}-delegation-target.txt` via `file.read.into-var`, then pass `--add-tag delegated-to:${vars.member}:${vars.targetWbs}` to `command.gate`.

### Requirements

- [x] R1. Add `failureStates: [failed]` and explicit transitions into `failed` with canonical `TERMINAL_REASONS` (`failed-check`, `failed-agent`) to both `config/workflows/delegate-install-sync.yaml` and `config/workflows/delegate-upstream-fix.yaml`.
- [x] R2. Add `initialState: precheck` with `doctor.probe` (`agent: "${vars.member}"`, `role: coder`, `resultFile: .spur/run/${vars.__runId}-delegate-precheck.status`) routing `PASS -> request` and fallback `-> failed` (`failed-check`), add `requiresCapabilities: { fsWrite: available, processSpawn: available }` on `request`'s `agent.run`, and update `collectAgentStageRequirements` (`packages/app/src/workflow/capability-preflight.ts:81-95`) to skip local preflight when `merged.executor === 'host' || merged.executor === 'fleet'`.
- [x] R3. Declare `targetWbs: ''` in `vars:`, populate it in `record` via `file.read.into-var` from `.spur/run/${vars.wbs}-delegation-target.txt`, replace the raw `spur task update` shell step in `record` with a bounded `command.gate` (`timeoutMs: 120000`, `softFail: true`, `retry` on `["sqlite-busy", "ENOENT", "EBUSY", "ENOTEMPTY"]`) routing `PASS -> done` and fallback `-> failed` (`failed-check`), and rebuild `apps/cli/config/`.

**Out of scope / Non-goals:** Changing the fleet delegation prompt sentinel (`delegated-from:${vars.senderSlug}:${vars.wbs}`); modifying A2A fleet transport or member-side pre-spawn capability checks.

### Acceptance Criteria

- [x] AC1 — Delegate workflows declare failure states, preflight capabilities, and bounded record gates (req: R1, R2, R3)

### Q&A

- **Closed decision (1607-Q1):** Skip run-start local capability preflight in `collectAgentStageRequirements` when merged `executor` is `host` or `fleet` because local executor profiles cannot attest remote fleet member IDs (`superskill`/`tslibs`); member-side `agent-run.ts` continues to enforce `requiresCapabilities`.
- **Closed decision (1607-Q2):** Keep `replay-matrix.test.ts:55-56` (`entryClass: 'repeatable'`) satisfied by keeping `precheck` side-effect-free (read-only `doctor.probe`).

### Design

- **WHAT / WHY / WHERE:** Bring `delegate-install-sync.yaml` and `delegate-upstream-fix.yaml` up to `task-pipeline.yaml`'s preflight, failure-state, and bounded corpus-write standards, while fixing the `capability-preflight.ts` gap for `executor: fleet` workflows.
- **Frozen names & enums:**
  - `TERMINAL_REASONS` (`packages/app/src/workflow/terminal-reason.ts:7-17`): use `failed-check` (precheck/record failure) and `failed-agent` (request failure).
  - `requiresCapabilities` (`packages/config/src/index.ts:230-318`): `{ fsWrite: available, processSpawn: available }`.
  - New workflow state: `initialState: precheck`.
  - New workflow var: `targetWbs: ''`.
  - `command.gate` retry block: `{ maxAttempts: 2, delayMs: 2000, on: ["sqlite-busy", "ENOENT", "EBUSY", "ENOTEMPTY"] }`.
- **Algorithm / Precedence:**
  1. In `packages/app/src/workflow/capability-preflight.ts:81-95` (`collectAgentStageRequirements`), after merging `workflow.vars` + runtime `vars`, return `[]` when `merged.executor === 'host' || merged.executor === 'fleet'` (remote/host executors do not attest against local executor profiles; `agent-run.ts:368-439` forwards `requiresCapabilities` to the fleet member).
  2. In both delegate YAMLs: `precheck` (`doctor.probe`) → `request` (keep `senderSlug` compute + `agent.run` with `requiresCapabilities`, optional `onError: continue` + `action-ok` guard to `record` vs `failed` with `failed-agent`) → `record` (extract target WBS to file → `file.read.into-var` `targetWbs` → `command.gate` `task update` with retry) → `done` (on `PASS`) or `failed` (`failed-check`).
- **Anti-patterns (do NOT implement):** Do NOT put `doctor.probe` in `request:onEnter` (it returns `ok: true` on FAIL and won't block `agent.run`); do NOT pass `$(cat ...)` inside `command.gate` `args`; do NOT strip the `delegated-from:` prompt prefix (required by fleet delegation protocol).
- **Primary file targets:** `packages/app/src/workflow/capability-preflight.ts`, `packages/app/tests/workflow/capability-preflight.test.ts`, `config/workflows/delegate-install-sync.yaml`, `config/workflows/delegate-upstream-fix.yaml`, `apps/cli/config/` (via `build:bundle`).
- **Handoff to dependents:** `1608` (depends on `1607`) verifies zero `shell-lines`/`guard-lines` advisories on both delegate workflows.

### Plan

- [ ] R2: Write failing unit test in `packages/app/tests/workflow/capability-preflight.test.ts` verifying `collectAgentStageRequirements` returns `[]` for `executor: 'fleet'` (including when `executor: 'fleet'` comes from workflow default `vars`).
- [ ] R2: Update `collectAgentStageRequirements` in `packages/app/src/workflow/capability-preflight.ts:81-95` to skip when `merged.executor === 'host' || merged.executor === 'fleet'`.
- [ ] R1/R2/R3: Update `config/workflows/delegate-install-sync.yaml` and `config/workflows/delegate-upstream-fix.yaml` (`failureStates: [failed]`, `initialState: precheck` with `doctor.probe`, `requiresCapabilities` on `agent.run`, `targetWbs` + `file.read.into-var` + `command.gate` with `sqlite-busy` retry in `record`, explicit `terminalReason` transitions).
- [ ] Rebuild `apps/cli/config/` via `build:bundle` and verify with `spur workflow validate`, `packages/app/tests/workflow/{capability-preflight,composition-lint,terminal-reason,replay-matrix}.test.ts`.

### Solution

Delegate workflow hardening (1607 R1–R3):

- `packages/app/src/workflow/capability-preflight.ts:90` — `collectAgentStageRequirements` returns `[]` when the merged executor is `host` or `fleet`: neither is a local executor profile, so a fleet member id (`superskill`/`tslibs`) would fail closed here. Member-side `agent-run.ts` still enforces `requiresCapabilities`.
- `config/workflows/delegate-install-sync.yaml` and `config/workflows/delegate-upstream-fix.yaml`:
  - R1 — `failureStates: [failed]` (:35) plus explicit edges into `failed`: `precheck -> failed` (`failed-check`), `request -> failed` (`failed-agent`), `record -> failed` (`failed-check`).
  - R2 — `initialState: precheck` (:57) with a read-only `doctor.probe` (:64; `agent: "${vars.member}"`, `role: coder`, `resultFile: .spur/run/${vars.__runId}-delegate-precheck.status`) routing `PASS -> request` (anchored status guard) or `-> failed`/`failed-check`; the `request` `agent.run` gains `requiresCapabilities: { fsWrite: available, processSpawn: available }` (:94) and `onError: continue` so the `action-ok` guard routes a failed turn to `failed-agent`.
  - R3 — declared var `targetWbs: ''`, read by `file.read.into-var` (:144) from `.spur/run/${vars.wbs}-delegation-target.txt`; the raw `spur task update` shell is replaced by `command.gate` id `record-tag` (:150; `timeoutMs: 120000`, `softFail: true`, retry on `sqlite-busy`/`ENOENT`/`EBUSY`/`ENOTEMPTY`, `args` carrying `delegated-to:${vars.member}:${vars.targetWbs}`) with `record -> done` on a PASS status and `record -> failed`/`failed-check` otherwise. The `delegated-from:` prompt sentinel is untouched.
- Tests — `packages/app/tests/workflow/capability-preflight.test.ts` (fleet/host skip, definition-default and runtime var), new `packages/app/tests/workflow/delegate-workflow-hardening.test.ts` (both workflows: failure states/reasons, read-only precheck + edges, dispatch capabilities + failed-agent routing, bounded retried record gate).
- `apps/cli/config/` regenerated via `bun run --filter @gobing-ai/spur build:bundle`.

Rationale: the precheck must be a separate entry state (a soft probe never blocks a same-state `agent.run`), and `command.gate` cannot expand `$(cat …)`, so the parsed target id reaches it through a declared var.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | config/workflows/delegate-install-sync.yaml:35, config/workflows/delegate-upstream-fix.yaml:37 |
| R2 | MET | config/workflows/delegate-install-sync.yaml:57, config/workflows/delegate-install-sync.yaml:64, config/workflows/delegate-install-sync.yaml:94, packages/app/src/workflow/capability-preflight.ts:90 |
| R3 | MET | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/workflow/capability-preflight.test.ts tests/workflow/catalog-outcome-wiring.test.ts tests/workflow/delegate-workflow-hardening.test.ts (PASS), cd packages/app && bun run typecheck (PASS) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/workflow/capability-preflight.test.ts tests/workflow/catalog-outcome-wiring.test.ts tests/workflow/delegate-workflow-hardening.test.ts (PASS), cd apps/cli && bun test --timeout 20000 --coverage --coverage-reporter=text tests/workflow-decision-scan.test.ts (PASS), cd packages/app && bun run typecheck (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Req | Status | Evidence |
| --- | --- | --- |
| R1 | MET | config/workflows/delegate-install-sync.yaml:35 — `failureStates: [failed]`; every edge into `failed` carries `failed-check` / `failed-agent` (:177,:189,:203) |
| R2 | MET | config/workflows/delegate-install-sync.yaml:57/:64 — `precheck` + `doctor.probe`, `PASS -> request`, `-> failed`; :94 `requiresCapabilities`; packages/app/src/workflow/capability-preflight.ts:90 skips local preflight for `host`/`fleet` |
| R3 | MET | config/workflows/delegate-install-sync.yaml:144/:150 — `targetWbs` via `file.read.into-var`, `record-tag` `command.gate` (timeoutMs 120000, softFail, retry on sqlite-busy/ENOENT/EBUSY/ENOTEMPTY), `record -> done` on PASS else `-> failed` |

| AC | Status | Evidence Type | Evidence |
| --- | --- | --- | --- |
| AC1 | MET | command | gate:test:packages/app, gate:test:apps/cli, gate:typecheck:packages/app |

**Findings**
- P3 (open, non-blocking): `request -> record` relies on `onError: continue` + `action-ok`; a turn that succeeds but writes no result artifact fails later in `record` as `failed-check` — intended split.
- P4: `precheck` passes `spurBin` beyond the task's minimum option list so the probe uses the run's own binary.

Residual risk: live fleet-dispatch behavior (doctor.probe `PASS` for a wired fleet) is not exercised by a real fleet run here.

Verdict: PASS

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-18T00:06:43.059Z todo → wip (system)
- 2026-12-18T00:07:06.994Z wip → testing (system)
- 2026-12-18T00:07:08.000Z testing → done (system)

