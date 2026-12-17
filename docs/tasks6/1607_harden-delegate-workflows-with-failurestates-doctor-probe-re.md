---
schema_version: 1
name: Harden delegate workflows with failureStates, doctor.probe, requiresCapabilities, and command.gate
status: todo
template: feature-impl
created_at: 2026-12-17T23:12:27.673Z
updated_at: "2026-12-17T23:29:27.667Z"
feature_id: D96
priority: P1
tags:
  - workflows
  - safety
estimate_hours: 2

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

- [ ] R1. Add `failureStates: [failed]` and explicit transitions into `failed` with canonical `TERMINAL_REASONS` (`failed-check`, `failed-agent`) to both `config/workflows/delegate-install-sync.yaml` and `config/workflows/delegate-upstream-fix.yaml`.
- [ ] R2. Add `initialState: precheck` with `doctor.probe` (`agent: "${vars.member}"`, `role: coder`, `resultFile: .spur/run/${vars.__runId}-delegate-precheck.status`) routing `PASS -> request` and fallback `-> failed` (`failed-check`), add `requiresCapabilities: { fsWrite: available, processSpawn: available }` on `request`'s `agent.run`, and update `collectAgentStageRequirements` (`packages/app/src/workflow/capability-preflight.ts:81-95`) to skip local preflight when `merged.executor === 'host' || merged.executor === 'fleet'`.
- [ ] R3. Declare `targetWbs: ''` in `vars:`, populate it in `record` via `file.read.into-var` from `.spur/run/${vars.wbs}-delegation-target.txt`, replace the raw `spur task update` shell step in `record` with a bounded `command.gate` (`timeoutMs: 120000`, `softFail: true`, `retry` on `["sqlite-busy", "ENOENT", "EBUSY", "ENOTEMPTY"]`) routing `PASS -> done` and fallback `-> failed` (`failed-check`), and rebuild `apps/cli/config/`.

**Out of scope / Non-goals:** Changing the fleet delegation prompt sentinel (`delegated-from:${vars.senderSlug}:${vars.wbs}`); modifying A2A fleet transport or member-side pre-spawn capability checks.

### Acceptance Criteria

- [ ] AC1 — Delegate workflows declare failure states, preflight capabilities, and bounded record gates (req: R1, R2, R3)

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
