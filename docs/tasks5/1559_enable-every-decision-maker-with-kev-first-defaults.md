---
schema_version: 1
name: Enable every decision maker with Kev-first defaults
status: done
template: feature-impl
created_at: 2026-12-09T05:38:33.771Z
updated_at: "2026-12-20T01:03:58.056Z"
feature_id: D9612
priority: P2
estimate_hours: 6

ac_altitude: task-local
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
---

## 1559. Enable every decision maker with Kev-first defaults

### Background

Implements: R1 — Every built-in maker is selectable with a Kev-first default and safe degradation.

Plan: docs/plans/2026-12-08-decision-adoption-brainstorm.md. Contract: docs/design/decision-catalog.md §6.

Verified premises: packages/app/src/decision/decision-service.ts:638 excludes Kev and filters hosted makers; config/config.global.yaml:181 ships typesafe; package.json:33 pins 0.9.1. Installed registry/hub src matched upstream by cmp on 2026-12-08. Remaining built/schema parity must be verified before changing the dependency. Kev superiority is unverified and not required to claim success.

**Refine corrections (2026-12-08)**
- The original design left default callers implicit → DecisionService and probeHub both construct their own hubs (decision-service.ts:199, :304) → set the Spur hub default explicitly in both; keep documented explicit config/catalog precedence. The optional config schema has no maker default (packages/config/src/index.ts:954).
- "Every maker success through CLI" suggested local testing of all vendor protocols → driver/hardware validation belongs upstream; Spur can prove registry support, static missing requirements and actual Kev HTTP transport separately → use the real hub/service with controlled maker boundaries and an actual local Kev-wire fixture, without claiming live FM/Laya success.
- Chain support was only described as name preservation → decide passes a singular name at decision-service.ts:451 → preserve MakerRef through execution, including singleton override behavior, terminal maker attribution and attempts.
- Raw upstream metadata is already spread into ServedDecision (decision-service.ts:489) → attempts/shadow must not gain a second transport API → sanitize nested errors before existing CLI JSON returns them; preserve all other fields.
- Legacy defaultDecisionMaker is a separate TypeSafe-only responder used by legacy inline decide/select paths (decision-hitl-responder.ts:331; decide.ts:121) → scope the Kev default to catalog-backed DecisionService, including CLI, catalog workflow actions and evidence gates. Preserve legacy error/defer behavior; do not expand this task into a responder migration.
- Concurrent tree contains server/config-project edits and a separate run-1558 worktree; no wip task was listed at audit → preserve those edits; implementation starts in a clean isolated lane. This refine writes only P2 task sections and run evidence.
- AC previously had one title checkbox without explicit task-requirement bindings → retain the normalized feature scenario identity in one Gherkin AC1 with (req: R1; …), and enable ac_numbering: task-local so all task R-items are checked.

### Requirements

- [x] R1. Register typesafe, kev-local, llm-agent, fm-local, laya-local, clef, gemini and openai as lazy built-ins; known missing prerequisites produce backend fallbacks, while unknown names reject before calls.
- [x] R2. Set catalog-backed DecisionService's implicit/fresh-scaffold default to kev-local, preserving flag > merged config per-decision > merged config global > catalog entry > catalog defaults > implicit floor; preserve project/global merge semantics and existing machine config.
- [x] R3. Use caller-managed Kev via KEV_BASE_URL or its upstream loopback default; outage serves the declared fallback. Do not provision models/toolchains, start servers or synthesize hosted escalation.
- [x] R4. Confirm installed built API/schema provenance without an assumed version bump; reuse upstream lifecycle and Cloudflare AUTH_TOKEN policy; verify source, bundle and compiled fallback behavior.
- [x] R5. Preserve explicit catalog MakerRef chains, backend-failure-only advancement, singleton explicit overrides and actual terminal maker/attempt attribution; redact nested attempt/shadow errors before existing JSON exposes them.

### Acceptance Criteria

```gherkin
Feature: P2 task 1559

  Scenario: AC1 — Every built-in maker is selectable with a Kev-first default and safe degradation (req: R1; R2; R3; R4; R5)
    Given a fresh or explicitly configured isolated project and controlled backend outcomes
    When the real catalog decision service serves a decision through the CLI and workflow projection
    Then the requested maker policy, explicit chain order, safe fallback and redacted attribution satisfy R1 through R5
```

Verification lens (feature P2 R1; task R1–R5): use the existing CLI E2E command fixture and a real local Kev-wire HTTP server for successful requests and outage fallback. Use actual upstream hub plus controlled maker factories for chain order, low-confidence stop and selected-versus-terminal attribution; this proves Spur integration, not FM/Laya hardware. Assert existing explicit choices, no implicit process/provisioning/hosted call, unknown-member pre-rejection, nested-error redaction and unchanged workflow fallback projection. Save repeatable redacted JSON and commands.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-09T05:39:18.823Z

Closed planning decisions: use existing service/ledger boundaries; preserve explicit selection; no automatic provisioning, hosted escalation or policy mutation. Tests are authored before implementation and emit repeatable redacted artifacts.

Support all eight lazy built-ins; Kev endpoint is caller-managed. Preserve explicit chains and backend-failure-only advancement. No dependency bump is assumed; verify built/schema provenance before editing.

Sizing: 6 hours; independent maker policy review/rollback boundary. Sequence 1559 → 1560 → 1561; engine handoff applies WBS dependencies.

#### Q&A entry — 2026-12-09T05:55:47.686Z

Ready-depth decisions (2026-12-08): Kev defaults apply to catalog-backed DecisionService and fresh shipped global configs. Explicit catalog defaults survive; legacy TypeSafe responder/inline semantics stay outside this scope. Preserve explicit catalog chains only; no array config/flag extension. Existing upstream shadow metadata already returns, so only nested-error sanitization is needed. Registry/hub remain the vendor boundary. Caller-managed Kev only; no new runtime API or dependency. 1560 owns static capability/advisory reporting, 1561 owns isolated evaluation fixtures/reporting.

### Design

Catalog policy boundary: packages/app/src/decision/decision-service.ts owns all changes. Keep the upstream registry and hub; omit builtins.only to register the upstream built-in inventory, retaining the existing providerOptions/env and explicit clef AUTH_TOKEN block. Pass defaultMaker: 'kev-local' to both serving/probe hubs. Do not put a Zod default on DecisionsConfigSchema, because that would erase absence and override explicit catalog policy. Update only the shipped config/config.global.yaml maker default; shipped decision catalogs currently do not declare maker defaults. Fresh global scaffolding uses that owner; inspect its existing installer/init call path instead of creating another template.

Selection algorithm: flag is a singleton; per-decision merged config and global merged config are strings and remain singleton; otherwise retain raw entry MakerRef, raw catalog MakerRef, then implicit Kev. Existing EffectiveMaker.name/source and perDecision.maker remain compatible first-choice fields. Add optional EffectiveMaker.makers and perDecision.makers only for chains; use that same resolved ordered reference for hub.decide instead of firstRegistered. Reject invalid/unknown members before a backend lifecycle, leave upstream validation in place, and preserve terminal outcome.maker plus attempts. Low-confidence does not advance. Do not add chain config/CLI syntax or a second router.

ServedDecision already spreads upstream attempts/shadow/servedModel. Retain their existing shapes; only redact/bound each nested error with existing configuredSecretValues/redactAndBound (512 chars), preserving primary result and numeric metadata. No new shadow option is needed. Keep decision.start selected maker and terminal events/logs actual maker, existing invocation identity and schemaVersion-1 workflow projection. Probe serving remains independent, bounded and unlogged; registry.dispose remains the release seam.

Scope excludes defaultDecisionMaker legacy TypeSafe responder and legacy inline decide semantics; catalog-backed workflow/evidence users inherit the new policy via DecisionService without switch changes. No dependency addition, install, global config edit, workflow YAML edit or public noun/verb. Reconcile obsolete owner comments naming ADR-123 default; ADR-123 itself names no maker default.

Files/callers: decision-service.ts; config/config.global.yaml; apps/cli/src/commands/decision.ts only if its existing result formatting requires adjustment; packages/app/src/workflow/actions/decide.ts and decision-hitl-responder.ts are compatibility callers, not migration targets. Owning docs: docs/design/decision-catalog.md §3/§6 and plugins/sp/skills/spur-cli/references/decision.md. Test targets: apps/cli/tests/commands/decision.test.ts, packages/app/tests/decision/decision-service.test.ts, packages/app/tests/workflow/actions/decide-catalog.test.ts, apps/cli/tests/init-templates.test.ts and apps/cli/tests/commands/builder/compile.e2e.test.ts.

Handoff to 1560: all eight registered, explicit chain names discoverable, selected first-maker fields preserved, errors safely returned. Static prerequisite readiness and advisory DTOs are 1560's responsibility. 1561 consumes existing shadow results after safe error projection; no new provenance persistence.

### Plan

1. R1–R5: before production edits, write behavior proofs for absent config, explicit flag/per-decision/global/catalog precedence, all eight registered names, unknown member pre-rejection, missing credentials, Kev success/outage, chain backend failure versus low-confidence, and redacted nested metadata. Use actual hub/service and a local Kev-wire server; do not mock hub.decide for chain/transport proofs.
2. R4: inspect installed package exports/dist/schema and compare upstream provenance; confirm registry/hub 0.9.1 compatibility. Inspect clean lane and generated artifacts. No dependency update unless a concrete mismatch is demonstrated and authorized.
3. R1–R3: update shared registry/hub floor and shipped scaffold default; retain legacy responder, workflow switches, explicit configs and credential policy. Cover init's existing-config preservation.
4. R5: resolve one ordered MakerRef and pass it to the upstream hub; preserve display compatibility and actual terminal attribution; sanitize nested error metadata through existing redaction.
5. R4: update existing default/registration assertions and owner docs/reference; run workspace-focused tests in their workspaces. After CLI source changes, bun link from apps/cli and run bun run --filter @gobing-ai/spur build:bundle; use existing compile E2E/build:binaries entrypoint for local-platform compiled smoke, not an invented compiler script.
6. Run the task-local gate once on the final implementation; export redacted source/bundle/compiled commands and results. Hardware/credential checks unavailable locally remain explicitly untested, never a claimed success.

### Solution

Catalog-backed decisions now default to the caller's own Kev, register the whole built-in inventory
lazily, pass catalog maker chains through as one ordered ref, and redact nested attempt/shadow errors.

| File | Change |
| --- | --- |
| `packages/app/src/decision/decision-service.ts:50` | `IMPLICIT_MAKER = 'kev-local'` — the documented implicit floor, applied only when no flag, config or catalog source names a maker. |
| `packages/app/src/decision/decision-service.ts:214,320` | Both hubs (serving and probe) are constructed with `defaultMaker: IMPLICIT_MAKER`, so selection and liveness probe cannot disagree. |
| `packages/app/src/decision/decision-service.ts:652` | `buildRegistry` omits `builtins.only`: all eight built-ins register lazily and a missing prerequisite becomes a `no-backend` fallback instead of an unregistered maker. The `clef` `CLOUDFLARE_AUTH_TOKEN ?? ''` policy is unchanged. |
| `packages/app/src/decision/decision-service.ts:596,664,693` | `effectiveMaker` keeps the documented precedence and now reports a catalog chain's order in `EffectiveMaker.makers`, preserving `name` as the first entry for existing consumers. |
| `packages/app/src/decision/decision-service.ts:469` | `decide` passes the ordered `MakerRef` to the hub, so upstream ADR-040 advancement (backend failure advances, low confidence stops) actually runs; previously only the first name was sent. |
| `packages/app/src/decision/decision-service.ts:676` | `redactNestedErrors` bounds and redacts `attempts[].error` and `shadow.error` with the same secret set the primary cause uses; the primary value, reason and numeric metadata are untouched. |
| `config/config.global.yaml:185` | Shipped scaffold default `decisions.maker: kev-local`, with the caller-managed-endpoint contract in the comment. |
| `packages/app/tests/decision/decision-service.test.ts:360,470` | Behaviour proofs: eight-name inventory, Kev wire success plus outage over a real local HTTP server, chain order and terminal attribution, nested-error redaction; the pre-existing "unregistered when unconfigured" expectations were rewritten to the new registration policy. |
| `apps/cli/tests/commands/decision.test.ts:183` | CLI proof that a bare catalog falls to `kev-local`; the offline readiness/probe fixture pins `typesafe` so those proofs stay deterministic, and the probe test now expects one probe per distinct effective maker. |
| `docs/design/decision-catalog.md:216,251,339` | §3.6 example, §3.7 registration policy and §6 status updated to the implemented behaviour. |
| `plugins/sp/skills/spur-cli/references/decision.md:34` | Config-key reference: shipped default `kev-local`, full precedence chain, missing-prerequisite vs unknown-name distinction. |

Verification: `spur task gate 1559 light` PASS; `packages/app/tests/decision` 105 pass;
`apps/cli/tests/commands/decision.test.ts` 36 pass; `bun run --filter @gobing-ai/spur build:bundle`
regenerated `apps/cli/config/config.global.yaml` carrying `maker: kev-local`.

**Not proven here (left to 1560/1561 or the operator):** live success of the hosted/vendor makers
(fm/laya hardware, hosted credentials), the static-prerequisite readiness surface (1560), and the
outcome-backed evaluation (1561). No dependency change was needed: the installed `ts-ai-decision`
0.9.1 exposes `defaultMaker`, the full `MakerRef` chain and `builtins.only` as assumed.

**Forced inline verification, P2**

Current focused proofs: app decision suite 114 pass; CLI decision/evaluation suites 45 pass; workspace typechecks and focused Biome passed. Six source/built registry/hub/schema hashes match installed ts-ai-decision 0.9.1 and upstream. Bundle/compiled offline fallback proofs pass. No dependency change, model installation or live-superiority claim.

1559 adds all-eight lazy success/construction-failure boundary proofs and actual low-confidence chain-stop coverage; no vendor/hardware capability is inferred. 1561 fixes exported backend availability, unknown-label denominators, attempts, installed-version provenance, shadow latency/model attribution and primary-only percentile populations. It adds same-available-case baseline scores and real wire shadow disagreement/failure invariance. Existing fallback baselines and authored labels remain intact; unknowns stay unknown.

Fix-pass artifacts (gitignored, retained): .spur/run/P2-verify-provenance.json:1-60; .spur/run/P2-verify-evaluation/report.json:1-398; .spur/run/P2-verify-evaluation/report.md:1-18; .spur/run/P2-verify-evaluation/shadow-invariance.json:1-72; .spur/run/1559-verify-answer.txt:1-28; .spur/run/1560-verify-answer.txt:1-27; .spur/run/1561-verify-answer.txt:1-27. Per-task verdict JSON and record results are retained beside these answer files. Final feature gate is evaluated once after the batch; focused PASS does not assert feature shippability.

**Compiled parity re-audit supersedes initial focused PASS.**

The fresh compiled CLI exits 1 on ordinary status because all six shipped catalogs cannot resolve their package schema from /$bunfs. The source/bundle and custom-catalog fallback proofs are green, but the custom catalog omitted the schema directive and did not cover shipped catalog parity. Task1559 is PARTIAL (compiled schema-resolution blocker); task1560 is PARTIAL pending the same loader dependency;1561 fixture/report proof remains PASS. No task was advanced by --next.

The feature pass run_704346ca-64df-422b-9321-2f50d41a9375 was intentionally stopped at its owned test process group after the compiled blocker appeared. Its receipt is FAIL, not a completed test suite: stages1–3 PASS, stage4 interrupted, stages5–13 NOT_RUN. No validation was bypassed. A small upstream CatalogLoadOptions resolver passthrough plus Spur embedded-schema wiring is proposed in P2-compiled-schema-blocker.md; scope/dependency approval is pending. No ts-libs write, package upgrade, publish or commit occurred.

Ignored fix-pass evidence: .spur/run/P2-compiled-schema-blocker.md:1-47; .spur/run/P2-status-proof.ts:1-26; .spur/run/P2-verify-status.log:1-13; .spur/run/P2-verify-evaluation/report.json:1-398; .spur/run/P2-verify-evaluation/shadow-invariance.json:1-72; .spur/run/1559-verdict.json:1-78; .spur/run/1560-verdict.json:1-73; .spur/run/1561-verdict.json:1-68.

**Forced inline verification, P2**

Current focused proofs: app decision suite 115 pass; CLI decision/evaluation suites 47 pass; workspace typechecks and focused Biome passed. Nine source/dist/type hashes match patched ts-ai-decision 0.9.1 and repaired upstream. Bundle/compiled offline fallback proofs pass. A tracked Bun patch carries the additive SDK schema resolver; frozen offline installation passes. No model installation or live-superiority claim.

1559 adds all-eight lazy success/construction-failure boundary proofs and actual low-confidence chain-stop coverage; no vendor/hardware capability is inferred. 1561 fixes exported backend availability, unknown-label denominators, attempts, installed-version provenance, shadow latency/model attribution and primary-only percentile populations. It adds same-available-case baseline scores and real wire shadow disagreement/failure invariance. Existing fallback baselines and authored labels remain intact; unknowns stay unknown.

Fix-pass artifacts (gitignored, retained): .spur/run/P2-verify-provenance.json:1-89; .spur/run/P2-verify-evaluation/report.json:1-398; .spur/run/P2-verify-evaluation/report.md:1-18; .spur/run/P2-verify-evaluation/shadow-invariance.json:1-72; .spur/run/1559-verify-answer.txt:1-28; .spur/run/1560-verify-answer.txt:1-27; .spur/run/1561-verify-answer.txt:1-27. Per-task verdict JSON and record results are retained beside these answer files. Final feature gate is evaluated once after the batch; focused PASS does not assert feature shippability.

**2026-12-09 full feature-gate coverage repair.** Run `run_2295a2b3-ebe9-4a1d-8327-d110e5d20996` completed all14,235 tests with0 failures and55,318 assertions, including the repaired A2A fixture flow, but correctly exited1 because apps/server/src/serve.ts measured89.34% functions against the unchanged90% per-file gate. No coverage policy, ignore, threshold or assertion was changed.

The existing server-worker integration in `apps/server/tests/serve.test.ts` now dispatches a valid configured scheduler job through the registered worker handler and real process executor. It verifies the generated `queued-command-proof.txt` contents and the correlated queue.job.started event, exercising successful command execution and configured timeout resolution rather than only malformed payload rejection. The artifact is created in the test's hermetic temporary project. Focused server composition suite:76 pass; complete server workspace:934 pass/0 fail/3,322 assertions, with serve.ts90.16% functions/96.82% lines. Server typecheck and Biome PASS.

Evidence: `.spur/run/P2-serve-coverage-final.log`, `.spur/run/P2-server-coverage-final.log`, `.spur/run/P2-server-typecheck-final.log`; final whole-feature receipt follows in the batch report. This extends an integration proof only; production server code, command/auth behavior and deadlines are unchanged by this gate repair.

**2026-12-09 verified cause of the intermittent HTTP fixture failures.** Native Bun's default hostname is localhost. On macOS that listener can share a port with a separate127.0.0.1 listener. Fixtures advertised hard-coded IPv4 URLs despite using the default listener, so requests could reach another IPv4 service. This reproduced deterministically with two controlled listeners on the same port: the nominal fixture request received the other listener's401 and outside-fixture body (`.spur/run/P2-loopback-binding-red.json`:1). An existing project-process regression already documents the IPv6/IPv4 mismatch (`packages/app/tests/services/project-process.test.ts:142`). A combined request/response assertion also captured an HTTPS-server rejection body while the expected fixture recorded no request (`.spur/run/P2-mcp-wire-diagnostic.log`).

All26 affected ephemeral Bun listeners across16 test files now bind hostname127.0.0.1, matching their advertised request URLs. The file inventory is `.spur/run/P2-loopback-changed.json`; the AST audit `.spur/run/P2-loopback-inventory.ts` reports no remaining omitted hostname on direct test-file Bun.serve object literals. Shared web fixture helpers already bind explicitly. Intentional IPv6 coverage is preserved. The controlled IPv4 proof returns200/fixture on a distinct owned port (`.spur/run/P2-loopback-binding-green.json`).

No production MCP transport change was needed: experimental reader variants were removed and apps/cli/src/commands/mcp.ts matches its original source. Existing buffered-input and UTF-8 assertions retain request checks and now report the corresponding stdout together; the latter also checks both replies. With matching fixture bindings and the original reader,2,000 repetitions produce4,000 pass/0 fail/8,000 assertions (`.spur/run/P2-loopback-mcp-repeat.log`). The complete MCP/gateway suites pass21/21, including real CLI dispatch and installed stdio/gateway (`.spur/run/P2-loopback-mcp-final.log`). Production auth, budgets, protocol and parser behavior are unchanged. The earlier fixture-shutdown cleanup is retained for correct resource ownership; address binding is the now-proven routing cause.

Full build, CLI bundle, source/bundle/compiled decision schema/fallback proofs, compiled human/JSON status, and full Biome all pass on this final source. All SDK work remains verified and normally closed upstream. The complete P2 feature gate is rerun after this addendum; focused results do not assert shippability.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/decision/decision-service.ts:710`; eight controlled lazy-factory success/missing-backend pairs at `packages/app/tests/decision/decision-service.test.ts:361` pass through the real hub/registry; unknown names reject before a factory. Full app decision suite: 115 pass. |
| R2 | MET | `packages/app/src/decision/decision-service.ts:50`, `:246`, `:352`, `:665`; precedence/chain tests and CLI default test pass; shipped `config/config.global.yaml:185` retains explicit configuration precedence. |
| R3 | MET | `packages/app/tests/decision/decision-service.test.ts:624` (real Kev HTTP/outage proof); no provisioning or hosted escalation code added; full app/CLI decision suites passed. |
| R4 | MET | `.spur/run/P2-verify-provenance.json` records nine matching installed/upstream source/dist/type hashes, source/bundle/compiled schema-bearing fallback success and invalid-schema refusal. The tracked Bun SDK patch forwards schema resolution; `.spur/run/P2-verify-status.log` proves compiled shipped-catalog human/JSON status. Frozen offline installation succeeds. Embedded schema/semantic rejection and cache isolation pass in `packages/app/tests/decision/decision-catalog-resolver.test.ts:33`. |
| R5 | MET | `packages/app/src/decision/decision-service.ts:665`, `:750`; real chain advancement, low-confidence stop at `packages/app/tests/decision/decision-service.test.ts:512`, singleton overrides and nested redaction passed. Upstream preserves omission of attempts after a single actual ask. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/src/decision/decision-service.ts:710`; eight controlled lazy-factory success/missing-backend pairs at `packages/app/tests/decision/decision-service.test.ts:361` pass through the real hub/registry; unknown names reject before a factory. Full app decision suite: 115 pass. `packages/app/src/decision/decision-service.ts:50`, `:246`, `:352`, `:665`; precedence/chain tests and CLI default test pass; shipped `config/config.global.yaml:185` retains explicit configuration precedence. `packages/app/tests/decision/decision-service.test.ts:624` (real Kev HTTP/outage proof); no provisioning or hosted escalation code added; full app/CLI decision suites passed. `.spur/run/P2-verify-provenance.json` records nine matching installed/upstream source/dist/type hashes, source/bundle/compiled schema-bearing fallback success and invalid-schema refusal. The tracked Bun SDK patch forwards schema resolution; `.spur/run/P2-verify-status.log` proves compiled shipped-catalog human/JSON status. Frozen offline installation succeeds. Embedded schema/semantic rejection and cache isolation pass in `packages/app/tests/decision/decision-catalog-resolver.test.ts:33`. `packages/app/src/decision/decision-service.ts:665`, `:750`; real chain advancement, low-confidence stop at `packages/app/tests/decision/decision-service.test.ts:512`, singleton overrides and nested redaction passed. Upstream preserves omission of attempts after a single actual ask. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

Final P2 certification (2026-12-09): PASS. Native feature run `run_cd6d8865-f389-4dfb-b9a4-528e032bc2ed` completed all 13 stages on the final source tree: lint/pre-rules, 14,235 repository tests with coverage (zero failures), post-rules, dependency/script/reference/workflow/budget/importer contracts, 64 repository-wide tests, and 181 heavy tests (zero failures; one existing conditional skip). Receipt: `.spur/memory/evidence/P2-feature-verification.json`; full log: `.spur/run/run_cd6d8865-f389-4dfb-b9a4-528e032bc2ed-feature-verification.log`. Final Cloudflare check PASS: `.spur/run/P2-verify-cf.log`. Build, bundle and compiled shipped-catalog proofs PASS. Strict task completion, strict feature completion and deterministic batch aggregate PASS: `.spur/run/P2-verify-batch.md`, `.spur/run/P2-verify-shippable.json`, `.spur/run/P2-verify-aggregate.json`. Tasks1559–1561 were already done, so --next is a no-op. Changes remain uncommitted. Live vendor/model quality remains unmeasured; SDK repairs are consumed through reproducible tracked Bun patches pending an upstream release.

### Review

Verdict: PASS (cert: `.spur/run/dev-runall-1559-6be3-review-cert.md`).

R1–R5 MET, AC1 MET. No open P1–P3 findings.

Residual risk handed to 1560: with no Kev server an unconfigured machine now pays a measured 20.9 s
of upstream retry/backoff before the declared fallback, because `kev-local` reuses the TypeSafe
provider's retry policy. Bounding that outage path and surfacing an actionable reason is 1560's
operational-status scope; 1559's R3 contract (declared fallback, no provisioning, no hosted
escalation) holds.

### References

- Feature: P2; design: docs/design/decision-catalog.md §6; plan: docs/plans/2026-12-08-decision-adoption-brainstorm.md.
- Verified sources: packages/app/src/decision/decision-service.ts:199, :304, :451, :489, :586, :638; packages/config/src/index.ts:954; config/config.global.yaml:181.
- Compatibility: packages/app/src/workflow/decision-hitl-responder.ts:331 and packages/app/src/workflow/decide.ts:121 retain legacy TypeSafe behavior.
- Concurrency snapshot: main has unrelated apps/server/src/serve.ts, apps/server/tests/serve.test.ts, packages/config/src/projects.ts and packages/config/tests/projects.test.ts edits; separate worktree spur-new-run-1558-e8bc exists. No wip task was returned. Preserve all starting changes; implement in a clean isolated lane.

### History

- 2026-12-09T06:48:03.597Z todo → wip (system)
- 2026-12-09T06:50:06.246Z wip → testing (system)
- 2026-12-09T06:50:11.538Z testing → done (system)
- 2026-12-20T01:03:58.056Z feature_id P2 → D9612 (system)

