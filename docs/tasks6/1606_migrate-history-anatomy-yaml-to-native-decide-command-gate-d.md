---
schema_version: 1
name: Migrate history-anatomy.yaml to native decide, command.gate, doctor.probe, and run.artifact
status: todo
template: feature-impl
created_at: 2026-12-17T23:12:27.669Z
updated_at: "2026-12-17T23:29:25.647Z"
feature_id: D96
priority: P1
tags:
  - workflows
  - decisions
estimate_hours: 3

---

## 1606. Migrate history-anatomy.yaml to native decide, command.gate, doctor.probe, and run.artifact

### Background

config/workflows/history-anatomy.yaml currently runs 22 unbounded shell steps with zero `command.gate` actions and shells out to `spur decision run anatomy-validation-verdict` + `jq` in `validate:onEnter:3` (lines 298-318), bypassing `workflows.decideDecisionMaker` gating and `composition-lint` checks. It also omits `doctor.probe` at `start` and `run.artifact` on report publication.

**Refine corrections (2026-12-17)**
- `vars.agent` default → verified `history-anatomy.yaml:97` defaults to `"claude"` (not `"auto"`), and `doctor-probe.ts:88-93` errors on reserved selectors (`auto`/`inline`) unless `role` is declared → require `role: reviewer` on `doctor.probe` and add `start -> resolve-paths` (`PASS`) + `start -> failed` (`terminalReason: failed-check`) guards because `doctor.probe` is a soft probe (`ok: true`).
- Naive `kind: decide` in `validate:onEnter` → verified `validate:onEnter:3` is rescue-only (1098 AC1: zero maker calls on deterministic PASS/FAIL) and `plugins/sp/tests/skill-structure.test.ts:1168` pins `validate->stamp` topology → keep topology intact by writing `.spur/run/${vars.__runId}-validation-ambiguous.txt` (empty on clear PASS/FAIL) and using `kind: decide` with `skipWhenEvidenceEmpty: true` (`decide.ts:523-531`), updating `apps/cli/tests/workflow-decision-scan.test.ts:20-25,59-92` (which currently forbids `kind: decide` in `history-anatomy.yaml`).
- `command.gate` targets → verified `command.gate` cannot source `paths.txt` and puts stderr/stdout into `logFile` (not `resultFile`) → extract `targetPath` var via `file.read.into-var` for `anatomy-publish`, point `correct:onEnter:2` prompt at `-structure-gate.log`, use `softFail: true` on `validate` `anatomy-assert-clean` so `clean`/`dirty` outcome settlement still runs before exiting 1, and update `catalog-outcome-wiring.test.ts:84-100`. Keep `proposal-ingest` presence-guarded on cache-hit (verified pinned by `history-anatomy-cli.test.ts:842-888`).
- `run.artifact` confinement → verified `run-artifact.ts:182-187` strictly confines paths under `.spur/run/` (cannot register `$HA_TARGET` under `docs/report/`) → register `.spur/run/${vars.__runId}-publishable.md` (`history-anatomy-report`) and `.spur/run/${vars.__runId}-provenance.json` (`history-anatomy-provenance`).

### Requirements

- [ ] R1. Replace the `spur decision run anatomy-validation-verdict` shell block in `config/workflows/history-anatomy.yaml` (`validate:onEnter`) with a rescue-only `kind: decide` action referencing catalog ID `anatomy-validation-verdict` with `skipWhenEvidenceEmpty: true` over `.spur/run/${vars.__runId}-validation-ambiguous.txt`, preserving 1098 AC1 (zero maker calls on clear PASS or deterministic FAIL), the `validate -> stamp` topology, and `decision outcome` settlement (`clean`/`dirty`).
- [ ] R2. Convert deterministic CLI gates in `config/workflows/history-anatomy.yaml` (`anatomy-check` in `structure-gate`, `anatomy-assert-clean` in `enrich`/`validate`/`correct`, and `anatomy-publish` in `publish` via a declared `targetPath` var) to `command.gate` with explicit `timeoutMs` and typed `PASS`/`FAIL`/`BLOCKED` status files, keeping `proposal-ingest` cache-hit-safe (no ingest call when sidecar is absent).
- [ ] R3. Add `doctor.probe` (`role: reviewer`) to `start` with guarded transitions `start -> resolve-paths` (`PASS`) and `start -> failed` (`terminalReason: failed-check`), add `run.artifact` registrations in `publish` for `.spur/run/${vars.__runId}-publishable.md` and `.spur/run/${vars.__runId}-provenance.json`, update affected test pins (`workflow-decision-scan.test.ts`, `catalog-outcome-wiring.test.ts`), and rebuild `apps/cli/config/` via `build:bundle`.

**Out of scope / Non-goals:** Changing `sp:history-anatomy` skill prompts or 12-section report contract; altering `validate -> stamp` state-machine topology; burning down remaining `shell-lines` / `agent-run-chars` advisories (owned by `1608`).

### Acceptance Criteria

- [ ] AC1 — History anatomy runs validation through native decide and command gates (req: R1, R2, R3)

### Q&A

- **Closed decision (1606-Q1):** Keep `validate -> stamp` topology unchanged using `skipWhenEvidenceEmpty: true` on `kind: decide` over a rescue-only ambiguous file, rather than adding a `validate-rescue` state. Preserves 1098 AC1 and `plugins/sp/tests/skill-structure.test.ts:1168`.
- **Closed decision (1606-Q2):** Keep `proposal-ingest` presence-guarded so cache-hit runs without a proposal sidecar never invoke `workflow proposal-ingest` (preserves AC5 and `history-anatomy-cli.test.ts:842-888`).
- **Closed decision (1606-Q3):** Register `.spur/run/${vars.__runId}-publishable.md` and `-provenance.json` in `run.artifact` (staying inside `.spur/run/` confinement per `run-artifact.ts:182-187`).

### Design

- **WHAT / WHY / WHERE:** Migrate `config/workflows/history-anatomy.yaml` onto native `WorkflowEngine` actions (`doctor.probe`, `decide`, `command.gate`, `run.artifact`) so `workflows.decideDecisionMaker`, `composition-lint`, timeouts, and artifact provenance govern the daily report pipeline.
- **Frozen names & vars:**
  - New declared workflow var in `config/workflows/history-anatomy.yaml`: `targetPath: ""` (populated in `resolve-paths` via `file.read.into-var` from `.spur/run/${vars.__runId}-target.txt`).
  - Status/artifact paths under `.spur/run/`: `${vars.__runId}-doctor-probe.status`, `${vars.__runId}-validation-ambiguous.txt`, `${vars.__runId}-anatomy-verdict.decision`, `${vars.__runId}-structure-gate.txt` + `-structure-gate.log`, `${vars.__runId}-validate-clean.status`.
  - `run.artifact` kinds: `history-anatomy-report` (`.spur/run/${vars.__runId}-publishable.md`, `requireExisting: false` on hit path or register `-provenance.json` unconditionally + `-publishable.md` when present) and `history-anatomy-provenance` (`.spur/run/${vars.__runId}-provenance.json`, `requireExisting: true`).
- **Algorithm / Precedence:**
  1. `start`: initialize run dir → `doctor.probe` (`agent: "${vars.agent}"`, `role: reviewer`, `spurBin: "${vars.spurBin}"`, `resultFile: .spur/run/${vars.__runId}-doctor-probe.status`) → guard `grep -q '^PASS$'` to `resolve-paths`, fallback `always` to `failed` (`terminalReason: failed-check`).
  2. `structure-gate`: `command.gate` (`softFail: true`, `args: ["--no-logo", "history", "anatomy-check", ".spur/run/${vars.__runId}-candidate.md"]`, `resultFile: ...-structure-gate.txt`, `logFile: ...-structure-gate.log`). Update `correct:onEnter:2` prompt to read `-structure-gate.log`.
  3. `validate`: normalize validation file → write `-validation-ambiguous.txt` ONLY when neither deterministic `Verdict: FAIL` nor final-line `Verdict: PASS` holds (otherwise truncate to 0 bytes) → `kind: decide` (`decision: anatomy-validation-verdict`, `evidence: .spur/run/${vars.__runId}-validation-ambiguous.txt`, `skipWhenEvidenceEmpty: true`, `resultFile: .spur/run/${vars.__runId}-anatomy-verdict.decision`) → tiny shell appends `Verdict: PASS|FAIL` when ambiguous file non-empty → `command.gate` (`softFail: true`) for `anatomy-assert-clean` (`resultFile: ...-validate-clean.status`) → settlement shell records `clean`/`dirty` via `spur decision outcome` from `-anatomy-verdict.decision` `.invocationId` and exits 1 if status != `PASS`.
  4. `publish`: `mkdir -p "$(dirname "$targetPath")"` (if `publishAtomically` doesn't create parent dirs) → `command.gate` for `anatomy-publish` using `${vars.targetPath}` → presence-guarded `proposal-ingest` (preserving `history-anatomy-cli.test.ts:842-888` AC5 semantics) → `run.artifact` for `-publishable.md` and `-provenance.json`.
- **Anti-patterns (do NOT implement):** Do NOT drop `kind: decide` unconditionally without `skipWhenEvidenceEmpty: true` (breaks 1098 AC1); do NOT add a new `validate-rescue` → `stamp` edge (breaks `skill-structure.test.ts:1168`); do NOT pass `$HA_TARGET` outside `.spur/run/` to `run.artifact` (fails confinement); do NOT run `proposal-ingest` unconditionally when sidecar is absent.
- **Primary file targets:** `config/workflows/history-anatomy.yaml`, `apps/cli/tests/workflow-decision-scan.test.ts`, `packages/app/tests/workflow/catalog-outcome-wiring.test.ts`, `packages/app/tests/services/history-anatomy-cli.test.ts` (if `targetPath` or `structure-gate.log` checks need alignment), `apps/cli/config/` (via `build:bundle`).
- **Handoff to dependents:** `1609` (depends on `1606`) updates `config/decisions/history-anatomy.yaml` parameters and `catalog-outcome-wiring.test.ts`; `1608` (depends on `1606`) burns down any remaining `shell-lines` advisories in `history-anatomy.yaml`.

### Plan

- [ ] R3: Add `doctor.probe` (`role: reviewer`) to `start` with `start -> resolve-paths` (`PASS`) and `start -> failed` (`terminalReason: failed-check`) transitions.
- [ ] R2: Export `HA_TARGET` to `.spur/run/${vars.__runId}-target.txt` + `file.read.into-var` (`targetPath`) in `resolve-paths`; convert `anatomy-check`, `anatomy-assert-clean` (`enrich`/`validate`/`correct`), and `anatomy-publish` to `command.gate`; update `correct` prompt to read `-structure-gate.log`.
- [ ] R1: Replace `validate:onEnter:3` shell `decision run` with rescue-only `-validation-ambiguous.txt` + `kind: decide` (`anatomy-validation-verdict`, `skipWhenEvidenceEmpty: true`) + verdict append + `softFail: true` `anatomy-assert-clean` + `clean`/`dirty` settlement.
- [ ] R3: Add `run.artifact` steps in `publish` for `.spur/run/${vars.__runId}-publishable.md` and `-provenance.json`.
- [ ] Update `apps/cli/tests/workflow-decision-scan.test.ts` and `packages/app/tests/workflow/catalog-outcome-wiring.test.ts` to assert the native `kind: decide` + `command.gate` wiring.
- [ ] Rebuild `apps/cli/config/` via `bun run --filter @gobing-ai/spur build:bundle` and verify with `spur workflow validate config/workflows/history-anatomy.yaml --json`, `packages/app/tests/workflow/{composition-lint,catalog-outcome-wiring}.test.ts`, `packages/app/tests/services/history-anatomy-cli.test.ts`, `apps/cli/tests/workflow-decision-scan.test.ts`, and `plugins/sp/tests/skill-structure.test.ts`.

### Solution

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
