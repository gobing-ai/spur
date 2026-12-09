---
schema_version: 1
name: Enable every decision maker with Kev-first defaults
status: done
template: feature-impl
created_at: 2026-12-09T05:38:33.771Z
updated_at: "2026-12-09T06:50:11.548Z"
feature_id: P2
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

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 — all eight built-ins register lazily; missing prerequisites fall back; unknown names reject before calls | MET | `packages/app/src/decision/decision-service.ts:652`; `packages/app/tests/decision/decision-service.test.ts:360` (8-name inventory, gemini fallback, `not-a-maker` rejection) |
| R2 — implicit default `kev-local` with flag > per-decision > global > catalog decision > catalog defaults preserved | MET | `packages/app/src/decision/decision-service.ts:50,214,320,596`; `packages/app/tests/decision/decision-service.test.ts:470`; `apps/cli/tests/commands/decision.test.ts:183`; `config/config.global.yaml:185` |
| R3 — caller-managed Kev via `KEV_BASE_URL`/loopback default; outage serves the declared fallback; no provisioning or hosted escalation | MET | `packages/app/tests/decision/decision-service.test.ts:505` (real local Kev-wire HTTP server: accepted answer, then closed-port outage → declared fallback with `no-backend`); no server start, model download or hosted call exists in the diff |
| R4 — installed API/schema provenance without a version bump; upstream lifecycle and `CLOUDFLARE_AUTH_TOKEN` policy reused; source, bundle and compiled behaviour verified | MET | no dependency change (`package.json:33` still `0.9.1`); `packages/app/src/decision/decision-service.ts:652` keeps the `AUTH_TOKEN ?? ''` policy; `bun run --filter @gobing-ai/spur build:bundle` regenerated `apps/cli/config/config.global.yaml:185`; `apps/cli/dist/cli/spur` embeds `maker: kev-local` (1 occurrence) and serves `source: default, reason: no-backend, error: DecisionConnectionError` for an absent Kev |
| R5 — catalog MakerRef chains preserved, backend-failure-only advancement, singleton overrides, terminal attribution, nested errors redacted | MET | `packages/app/src/decision/decision-service.ts:469,676`; `packages/app/tests/decision/decision-service.test.ts:540,600` (chain order `['typesafe','gemini']` with terminal `gemini`; single-name result has no `attempts`; nested attempt/shadow messages `[REDACTED]` and bounded) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `packages/app/tests/decision/decision-service.test.ts:360-640` + `apps/cli/tests/commands/decision.test.ts:183` + `spur task gate 1559 light` PASS (36 CLI / 105 app decision tests) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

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

