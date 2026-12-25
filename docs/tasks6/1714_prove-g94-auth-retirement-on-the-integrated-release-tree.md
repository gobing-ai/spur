---
schema_version: 1
name: Prove G94 auth retirement on the integrated release tree
status: done
template: standard
created_at: 2026-12-24T01:38:50.553Z
updated_at: "2026-12-25T18:50:32.301Z"
ac_altitude: task-local
ac_numbering: task-local
feature_id: G94
priority: P2
estimate_hours: 4

dependencies: ["1713"]
done_forced: "false"
done_reason: unforced close
---

## 1714. Prove G94 auth retirement on the integrated release tree

### Background

Implements feature R7 and owns integrated acceptance evidence for R1–R6. Existing repeatable harness `scripts/commands/a2a-two-install-e2e.ts:40` and package command `package.json:104`. Contract: docs/design/unified-auth-and-pairing.md §4 G94 integrated acceptance proof.

Prerequisite: task 1711 verified. The original requirement for an earlier shipped release containing G93 was waived by operator decision A2 (2026-12-25): G93 and G94 ship in the same release. Manual handoff only.

Whole feature sizing: E12 D3 L3 C2 R2 = 22; decompose because config/compatibility retirement, request policy and integrated release certification have distinct review and proof boundaries. Auto planning approved; no implementation dispatch.

**Refine corrections (2026-12-23)**

- The current harness `scripts/commands/a2a-two-install-e2e.ts:138` uses isolated homes and a2a tooling and writes its own receipt. Bun pin 1.4.3, ts-runtime 0.9.9 and a2a 0.4.0 were checked in this checkout; real-browser availability and the landed G93 fixture must still be recorded at execution.
- The original plan did not separate reference release evidence from local task completion and feature verification. Require 1711 PASS before 1712 starts (the release tag condition was waived by A2); repeat that check in 1714 and run feature verification only after task closure.
- 1713 is todo and 1712 and 1711 are transitively open. Keep exact 1712 redacted, pre-cache/injected-env cases and 1713 401/403/zero-side-effect matrix in the release-tree receipt.

### Requirements

- [x] R1. Verify task 1711 PASS, record operator decision A2 (2026-12-25) that G93 and G94 ship in one release without a separate warning release, and verify that upgrade guidance states this, the new local credential default, and every retired setting with its replacement.
- [x] R2. Extend the existing two-install E2E lane to use isolated synthetic config, actual server/gateway operations, retired-config startup failures, preserved fleet authEnv and real browser direct/gateway session and event stream. Observe the denial/mutation and warming matrix from 1713.
- [x] R3. Capture R1–R7 results, token redaction, observation counts, built-surface audit and sanitized browser evidence in the durable receipt. Complete normal task verification and run feature verification on the verified integrated tree once all tasks are eligible.

### Acceptance Criteria

```gherkin
Scenario: AC1 — G93 and G94 ship in one release with upgrade guidance (req: R1)
  Given task 1711 PASS and the recorded decision to ship without a separate G93 warning release
  When the upgrade guidance is inspected on the integrated tree
  Then it states that there is no warning release, that local API calls need a credential, and names every retired setting and its replacement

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

#### Q&A entry — 2026-12-25T17:35:17.295Z

Operator decision A2 (2026-12-25) supersedes the release prerequisite recorded under A1: G93 and G94 ship in the same release, with no separate G93 warning release. Tradeoff accepted: users upgrading from v0.4.78 or earlier get no warning period; retired settings stop startup with upgrade guidance and local API calls need a credential immediately.

### Design

- Extend the existing `bun run a2a-two-install-e2e` entry point on the integrated tree with a G94 case using temporary HOME/config/ports and synthetic credentials. Preserve existing G93 coverage and its original receipt, and make G94 output `docs/reports/g94-auth-retirement-e2e-receipt.json` plus sanitized browser evidence under `.spur/run/`. Before running record installed Bun, a2a, browser and release tree identity. Record the 1711 verdict, decision A2 and the migration instructions; no earlier G93 release is required. Keep earlier receipts distinct from the new result.
- As the per-scenario acceptance owner, exercise direct and prefixed gateway HTTP and gateway controls under omitted default, explicit `require`, explicit `warn`, invalid credentials, wrong scope/project, tunnel and public exceptions. Take before/after state and warm counters, check 401/403 and one existing deprecation event per defined unit, and prove authorized credentials work. Use a real browser for sign-in/action/event stream/session expiry or sign-out at direct and prefixed gateway origins. Build Board assets before browser checks. Verify local/tunnel conditions from the actual G93 classifier without starting live operator services.
- Run each exact retired key in each config layer plus combined entries, absent/mixed/no-file/cache/injected env test paths as observable through 1712's targeted fixtures and isolated process startup. Distinguish actual refusal before bind from process failure; scan diagnostics, logs and events for synthetic values. Exercise a real declared fleet member outbound credential and inspect built JSON schema, Settings UI, templates, snippets, help and migration text for exact removed fields. Preserve sanitized partial failures and per-scenario observations, not only a pass count.
- Report integrated observations as 1714 task evidence. `spur feature check G94 --verify` belongs after task closure and its normal verification prerequisites. No new public CLI command, changes to live config or release actions from this task.

### Plan

- [x] 1. Verify recorded 1712 prerequisites, 1711 PASS and G93 publication/commit/tag/migration evidence; verify 1712 and 1713 shipped contract targets are present on the integrated tree. Record runtime/browser capability. *(1711 PASS verified; the earlier G93 release was waived by operator decision A2, 2026-12-25; migration guidance and Bun/a2a/browser/tree identity recorded in the G94 receipt.)*
- [x] 2. Extend the existing isolated lane and fixture checks. Build assets, run actual project/gateway HTTP and browser scenarios, startup refusals and outbound fleet auth. Record state/warm counters, outputs and screenshots with synthetic credential redaction.
- [x] 3. Inspect exact generated schema/Board/help/template surfaces; run focused checks plus `bun run a2a-two-install-e2e`, `bun run test-cf` and `bun run build`. Save sanitized per-scenario receipt and failures.
- [ ] 4. Complete task gate and normal task status closure with receipt. Run `spur feature check G94 --verify` through the feature lifecycle only once its tasks are eligible. *(pipeline gate/verify and feature verification follow this implement pass.)*

### Solution

**Goal.** Prove G94 auth retirement on the integrated release tree with a repeatable isolated two-install lane, real server/gateway startup refusals, actual fleet authEnv compatibility, and a real browser over the direct/gateway Board and Settings views; close the gap where actual service startup swallowed retired-config rejections into env-only defaults.

**Non-goals.** No release tag/merge/publish actions, no live operator config edits, no new public CLI noun/verb, no automatic config rewrite, and no feature verification before task closure.

**ACs addressed.** AC2–AC7 functional scenarios; AC1 records the 1711 PASS, the waiver of a separate G93 release (operator decision A2) and the upgrade guidance check.

**Prerequisite state.** Task 1711 verified PASS (`.spur/run/1711-verdict.json`, task file status done). No release containing G93 has shipped (latest tag `@gobing-ai/spur-app-v0.4.78` predates it); operator decision A2 (2026-12-25) waived that condition, so G93 and G94 ship in the same release. Migration guidance verified in `docs/install.md`, `docs/help/environment_variables.md`, `config/config.example.yaml`, `.env.example`, and CLI references.

**Change map**

| Site | Change |
| --- | --- |
| `scripts/commands/a2a-two-install-e2e.ts:42` | Writes `docs/reports/g94-auth-retirement-e2e-receipt.json` (preserves the original G93 `docs/reports/a2a-two-install-e2e-receipt.json` untouched); strips operator `SPUR_*` overrides and uses isolated `HOME` per install; runs the G94 lane and embeds its scenarios, prerequisite, secret scan and screenshot artifact paths in the receipt while keeping G93 coverage. |
| `scripts/commands/g94-auth-retirement-lane.ts:1` | New integrated G94 lane (R1–R7): omitted-default/explicit-require project+gateway 401/403/state/warm matrix with real browser direct+gateway Board sessions, explicit-warn local-only/deprecation/external matrix, 12 isolated retired-YAML startup refusals across both raw layers/combined/gateway, both retired env selectors empty/secret service startup plus warm-cache/no-file/injected-env fixture, real Spur fleet receiver accepting declared `authEnv` through normal A2A transport, generated schema/config/help/plugin audit plus real Settings General/Agents browser view, and sanitized secret scan. |
| `scripts/commands/peer-auth-lane.ts:500` | Adapts the G93 lane to the G94 release tree: removes the retired `server.allowUnauthenticatedApi` from the external-listener fixture and makes R2 assert retired legacy config startup refusal instead of the retired warning window; exports browser/helper utilities with per-lane `evidenceDir` for the G94 browser evidence. |
| `packages/config/src/index.ts:64` | Adds typed `RetiredServerAuthConfigError` and `isRetiredServerAuthConfigError`; retired env selectors throw the typed class. |
| `packages/config/src/loader.ts:403` | Retired raw YAML keys throw the typed class while retaining aggregated file/path/replacement-only diagnostics. |
| `apps/server/src/serve.ts:1014` | Treats retired server-auth config failures as fatal before the runtime/listener starts instead of env-only degradation; ordinary broken config keeps the 1449 R1 diagnostic fallback. |
| `apps/cli/src/commands/self/serve.ts:98` | Gateway startup rethrows retired server-auth config errors before binding; ordinary config failures still degrade with a diagnostic. |
| `apps/cli/src/index.ts:62` | The tolerant CLI project-config accessor rethrows the retired server-auth class so the gateway path never masks it as `null`. |
| `apps/cli/tests/commands/self/serve.test.ts:203` | Regression test: gateway exits before launch on a retired server-auth config while ordinary broken config still launches. |
| `docs/design/unified-auth-and-pairing.md:15` | Links the new G94 integrated proof receipt beside the G93 receipt. |
| `docs/reports/g94-auth-retirement-e2e-receipt.json` | Durable sanitized receipt: R1–R7 scenario observations (R7 = decision A2 plus upgrade guidance), built-surface audit, Settings/browser observations, token scan and `.spur/run/1714-auth/` screenshot paths. |
| `docs/reports/a2a-two-install-e2e-receipt.json` | Preserved original G93 receipt, untouched and distinct from the G94 result. |
| `apps/cli/config/config.example.yaml` | Generated bundle copy refreshed via `builder bundle-config` to match the source `config/config.example.yaml` (`localApi: require`); ignored artifact, present on the integrated build tree. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | docs/reports/g94-auth-retirement-e2e-receipt.json:798, docs/design/unified-auth-and-pairing.md:225, docs/install.md:138, scripts/commands/g94-auth-retirement-lane.ts:474 |
| R2 | MET | scripts/commands/a2a-two-install-e2e.ts:590, scripts/commands/g94-auth-retirement-lane.ts:553, scripts/commands/g94-auth-retirement-lane.ts:1574, scripts/commands/g94-auth-retirement-lane.ts:1741 |
| R3 | MET | docs/reports/g94-auth-retirement-e2e-receipt.json:301, scripts/commands/g94-auth-retirement-lane.ts:1886, scripts/commands/g94-auth-retirement-lane.ts:474 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC3 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC4 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC5 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC6 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC7 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History

- 2026-12-24T20:03:24.445Z todo → wip (system)
- 2026-12-25T18:50:31.078Z wip → testing (system)
- 2026-12-25T18:50:31.939Z testing → done (system)

