---
schema_version: 1
name: Prove G94 auth retirement on the integrated release tree
status: todo
template: standard
created_at: 2026-12-24T01:38:50.553Z
updated_at: "2026-12-24T03:05:19.580Z"
ac_altitude: graduating
ac_numbering: task-local
feature_id: G94
priority: P2
estimate_hours: 4

dependencies: ["1713"]
---

## 1714. Prove G94 auth retirement on the integrated release tree

### Background

Implements feature R7 and owns integrated acceptance evidence for R1–R6. Existing repeatable harness `scripts/commands/a2a-two-install-e2e.ts:40` and package command `package.json:104`. Contract: docs/design/unified-auth-and-pairing.md §4 G94 integrated acceptance proof.

Prerequisite: verify task 1711 and record the tag of a shipped release containing G93 before implementation. G93 is currently planned, so refresh source premises at execution. Manual handoff only.

Whole feature sizing: E12 D3 L3 C2 R2 = 22; decompose because config/compatibility retirement, request policy and integrated release certification have distinct review and proof boundaries. Auto planning approved; no implementation dispatch.

**Refine corrections (2026-12-23)**

- The current harness `scripts/commands/a2a-two-install-e2e.ts:138` uses isolated homes and a2a tooling and writes its own receipt. Bun pin 1.4.3, ts-runtime 0.9.9 and a2a 0.4.0 were checked in this checkout; real-browser availability and the landed G93 fixture must still be recorded at execution.
- The original plan did not separate reference release evidence from local task completion and feature verification. Require release tag and provenance plus 1711 PASS before 1712 starts; repeat those checks in 1714 and run feature verification only after task closure.
- 1713 is todo and 1712 and 1711 are transitively open. Keep exact 1712 redacted, pre-cache/injected-env cases and 1713 401/403/zero-side-effect matrix in the release-tree receipt.

### Requirements

- [ ] R1. Verify task 1711 PASS and independently documented shipped G93 warning-release evidence, including the actual release tag, merge/release provenance and migration guidance. Record the prerequisite in 1712 before implementation and cite it again in 1714.
- [ ] R2. Extend the existing two-install E2E lane to use isolated synthetic config, actual server/gateway operations, retired-config startup failures, preserved fleet authEnv and real browser direct/gateway session and event stream. Observe the denial/mutation and warming matrix from 1713.
- [ ] R3. Capture R1–R7 results, token redaction, observation counts, built-surface audit and sanitized browser evidence in the durable receipt. Complete normal task verification and run feature verification on the verified integrated tree once all tasks are eligible.

### Acceptance Criteria

```gherkin
Scenario: AC1 — G94 starts after the G93 transition release (req: R1)
  Given the G93 warning release and its migration materials
  When the implementer checks the recorded prerequisite and 1711 verification
  Then published release provenance and the 1711 PASS are both recorded before implementation is accepted

Scenario: AC2 — Local API credentials are required by default (req: R2; R3)
  Given an isolated project and gateway at default require plus an actual browser
  When missing, malformed, forbidden and authorized requests exercise protected operations and streams
  Then 401 or 403 leaves state and start counts unchanged while authorized API and sessions work

Scenario: AC3 — Explicit warn mode remains local only (req: R2; R3)
  Given an isolated install explicitly selects warn
  When strictly local and forwarded requests omit credentials
  Then only strictly local traffic passes and the deprecation event is observed

Scenario: AC4 — Retired server auth keys fail config loading with upgrade guidance (req: R2; R3)
  Given every retired YAML key in each isolated raw layer and combined entries
  When the actual services load configuration
  Then a redacted diagnostic lists all files, keys and replacements and no listener binds

Scenario: AC5 — Retired environment settings fail with upgrade guidance (req: R2; R3)
  Given each retired selector, including set empty values
  When isolated startup or the effective environment fixture loads configuration
  Then the defined selector is refused without its value and recognized before any warm-cache or no-file return

Scenario: AC6 — Fleet member authentication remains compatible (req: R2; R3)
  Given a declared fleet member with an outbound authEnv and a real isolated receiver
  When the normal member transport authenticates
  Then the receiver accepts the configured credential

Scenario: AC7 — Shipped surfaces expose only unified server auth settings (req: R2; R3)
  Given the integrated build and real Settings view
  When maintained shipped surfaces and migration instructions are inspected
  Then they offer unified configuration and retained fleet support, and name retired settings only in migration guidance
```

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-24T03:05:18.936Z

Closed: 1714 verifies the already recorded G93 release prerequisite. It owns integrated evidence and retains failed observations; feature verification follows task closure and cannot substitute for release proof.

### Design

- Extend the existing `bun run a2a-two-install-e2e` entry point on the integrated tree with a G94 case using temporary HOME/config/ports and synthetic credentials. Preserve existing G93 coverage and its original receipt, and make G94 output `docs/reports/g94-auth-retirement-e2e-receipt.json` plus sanitized browser evidence under `.spur/run/`. Before running record installed Bun, a2a, browser and release tree identity. A local tag alone does not prove shipment; link published release evidence, ancestry of the G93 verification and the migration instructions. If the evidence is missing, keep implementation readiness pending, and keep earlier release receipts distinct from the new result.
- As the per-scenario acceptance owner, exercise direct and prefixed gateway HTTP and gateway controls under omitted default, explicit `require`, explicit `warn`, invalid credentials, wrong scope/project, tunnel and public exceptions. Take before/after state and warm counters, check 401/403 and one existing deprecation event per defined unit, and prove authorized credentials work. Use a real browser for sign-in/action/event stream/session expiry or sign-out at direct and prefixed gateway origins. Build Board assets before browser checks. Verify local/tunnel conditions from the actual G93 classifier without starting live operator services.
- Run each exact retired key in each config layer plus combined entries, absent/mixed/no-file/cache/injected env test paths as observable through 1712's targeted fixtures and isolated process startup. Distinguish actual refusal before bind from process failure; scan diagnostics, logs and events for synthetic values. Exercise a real declared fleet member outbound credential and inspect built JSON schema, Settings UI, templates, snippets, help and migration text for exact removed fields. Preserve sanitized partial failures and per-scenario observations, not only a pass count.
- Report integrated observations as 1714 task evidence. `spur feature check G94 --verify` belongs after task closure and its normal verification prerequisites. No new public CLI command, changes to live config or release actions from this task.

### Plan

- [ ] 1. Verify recorded 1712 prerequisites, 1711 PASS and G93 publication/commit/tag/migration evidence; verify 1712 and 1713 shipped contract targets are present on the integrated tree. Record runtime/browser capability.
- [ ] 2. Extend the existing isolated lane and fixture checks. Build assets, run actual project/gateway HTTP and browser scenarios, startup refusals and outbound fleet auth. Record state/warm counters, outputs and screenshots with synthetic credential redaction.
- [ ] 3. Inspect exact generated schema/Board/help/template surfaces; run focused checks plus `bun run a2a-two-install-e2e`, `bun run test-cf` and `bun run build`. Save sanitized per-scenario receipt and failures.
- [ ] 4. Complete task gate and normal task status closure with receipt. Run `spur feature check G94 --verify` through the feature lifecycle only once its tasks are eligible.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
