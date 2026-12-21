---
schema_version: 1
name: Per-noun status collectors and dedicated Settings status cards
status: done
template: feature-impl
created_at: 2026-12-19T07:41:03.914Z
updated_at: "2026-12-21T18:28:59.043Z"
feature_id: A861

priority: P2
estimate_hours: 12
dependencies: ["1630"]
done_forced: "false"
done_reason: unforced close
---

## 1631. Per-noun status collectors and dedicated Settings status cards

### Background

Feature A861 (formerly O) implements the seven missing status verbs and replaces Settings' read-side status aggregation after task 1630. User explicitly authorized the additional public leaf verbs in first-round Settings feedback. `spur --help --no-logo` lists ten public nouns; the original command-tree test (`apps/cli/tests/commands/status-command-tree.test.ts:29`) pinned only agent/decision/self status. At refinement the UI rendered uniform cards including `self.*` sections via `packages/app/src/settings/noun-status.ts:187`, `apps/web/src/modules/settings/StatusView.tsx:47` and `apps/server/src/modules/settings/index.ts:79`.

**Historical refinement corrections (2026-12-18; completed, see Testing)**
- CLI compatibility: self currently returns legacy aggregate fields and `nounStatuses` containing `self.*`, agent returns `agents` + `nounStatus`, decision returns the existing status/readiness overlay + `nounStatus` and supports explicit reliability/probe flags. Add the consolidated self `nounStatus`; separate the old self projection from the new ten-card collector. Preserve old flags, JSON keys and documented exit behavior.
- Read-only boundary: `apps/cli/src/index.ts:92` has a boot-free `status` mode. Normal CLI boot calls migrated DB creation; even `packages/domain/src/db.ts:97` `openExistingDb` may create a missing file and installed ts-db 0.9.5 opens with WAL pragmas. Use boot-free status and existing live read-only Board status for DB-dependent evidence, never a mutating opener from the new default status path. Offline ledger facts are unavailable; catalog/file facts remain usable. Explicit legacy decision probe/reliability behavior is retained.
- Task totals: `TaskQueryOps.list` reads one folder, `resolvePlanningFolders` can fall back on invalid config. Enumerate all configured folders explicitly, deduplicate WBS and distinguish missing/unreadable from empty. `FeatureService.list` accepts ENOENT as empty and returns string status; use existence and canonical enums. No hard-coded status buckets.
- Agent status currently reports unreachable process feed as legacy stopped rows; carry explicit observed unavailable in the shared report; don't infer stopped from a failed request. Board process handler exposes live process plus session; use the same read-side source.
- Decision's pure `decisionStatusReadiness(status, groups)` maps absent evidence to zero counts, so missing ledger must be labelled unavailable, not zero reliability. Keep catalog and maker facts even if retained evidence is inaccessible.
- Rule list has layered file/preset inventory; trace requires a DB. Workflow list includes `source`, `valid`, error/version; run facts require an existing read context. Builder's topology can enrich PR remotely, so bound local Git reads and never call `--pr` for status. History must use bounded checkpoint/read-side summary, not refresh/rebuild marts.
- `NounStatus` v1 is an existing DTO with string metrics, `StatusResponse.cards` and `partial`; extend additively with typed noun details, maintain the existing route. Shell counts only degraded/missing/error today; include unavailable in attention state and refresh shell count from the same response.
- At refinement 1630 was WIP and owned DB target and shared UI/refresh. 1631 depends on 1630 to avoid co-editing Settings surfaces and consume actual target metadata. No other WIP task or worktree was detected during refinement.

- Environment verified: running Bun 1.4.3 matches `package.json:25`; installed ts-db 0.9.5 matches `package.json:34` and `bun.lock:226`. No toolchain or dependency change required.

### Requirements

- [x] R1. All ten public nouns expose `status`; add builder, feature, history, projects, rule, task and workflow leaves with human output plus `--json` and `--json-envelope`. Existing agent/decision/self flags, JSON keys and documented exit semantics remain compatible. Default status performs no project, registry, DB, repository, remote, workflow, or model mutation.
- [x] R2. Application-level `collectNounStatus` and `collectNounStatuses` own one typed per-noun report. CLI and Board derive the same semantic payload for the same data, ignoring observation timestamps/duration. Preserve stable legacy self subsection output while Board uses exactly one self report. No CLI subprocess or output scraping by server.
- [x] R3. Status tab uses exactly ten dedicated noun cards in CLI-help noun order with actual metrics, details, state, explicit scope and meaningful links when routes exist. No `self.*` cards or duplicate General path inventory. Preserve inspection/copy, per-card diagnostic and responsive layout.
- [x] R4. Use the noun report content and source matrix in Design. Self consolidates existing section health; agent distinguishes declared vs observed/unknown; decision retains catalog, maker registration/configuration and retained evidence window. Builder and project status are bounded read-only; all configured task folders and canonical feature/task states are represented.
- [x] R5. Collection has independent bounded outcomes under a shared 5s wall-clock deadline; absent/read-failed/malformed/missing sources cannot masquerade as zero. Empty valid corpus is explicit. Preserve every available card when another fails; set `partial` for unavailable/error/partial card detail and reflect unavailable in attention filter/count. All transports redact actual credentials, auth settings reference names remain safe. Refresh recollects and updates shell badge and cards from one response.
- [x] R6. Add failing observable fixtures for contracts before implementation and verify CLI JSON/headless output/API parity, no mutation in missing DB/config/failed reader cases, reference inventories, typed schema, and production-shaped browser rendering. The full feature gate runs after task completion. Out of scope: new top-level nouns, invocation of status through CLI child processes, active model or remote probes from default status, changes to existing status flags outside additive compatibility, restart/deploy, new database adapters/dependencies.

### Acceptance Criteria

- [x] AC1 — R1 — Every public noun provides read-only status (req: R1, R4)
- [x] AC2 — R2 — Board and CLI share noun status data (req: R2, R3, R4)
- [x] AC3 — R3 — Partial readiness stays truthful (req: R5)
- [x] AC4 — R4 — Status contracts are verified (req: R6)

Verification detail for the linked feature scenarios:
- [x] AC1 — command tree exactly ten status leaves; source-local CLI runs every `status` in human, raw JSON and envelope mode (existing self/agent/decision keys/flags intact). Run default new status commands against an absent DB and fake registry snapshot; compare tree/registry/file inventory before and after. No mutation, no startup, no remote calls or maker probes.
- [x] AC2 — seeded same project via source CLI and actual server Settings procedure. Compare `nounStatus` with matching `cards[noun]` after excluding `durationMs` and observation-only timestamps, using same available evidence. Assert every card has its noun-specific detail and exactly ten keys; no `self.*`. Browser shows each dedicated detail section, per-card inspection and valid existing links.
- [x] AC3 — valid empty vs absent vs corrupt/unreadable folder/registry, inactive backend, unavailable process feed and unavailable ledger; inject one hung/throwing collector and verify bounded completion, ten cards, truthful `partial`/attention count and no credential values in stdout/API/DOM. Click refresh and verify shell count changes with new server response.
- [x] AC4 — production-shaped browser test in `apps/web/tests/settings-tabs.heavy.test.ts` plus source CLI command and contract/ref parity tests. Receipt includes screenshots, command/API comparison and side-effect checks.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-19T07:58:51.864Z

- Closed: new public verbs authorized by operator original feedback. Use existing noun-local registration and shared JSON flags; no new top-level noun or Settings route.
- Closed: source of truth is app-level projection. Retained ledger facts require safely available evidence; prefer current live registered backend when CLI lacks a safe read adapter, and degrade explicitly when offline rather than opening/migrating SQLite.
- Closed: legacy `self status --json` subsection envelopes stay in `nounStatuses`; additive `nounStatus` provides one consolidated self card. Agent legacy `agents` and decision status/probe/reliability fields remain present. Default Board collection never performs those explicit probes.
- Closed: one dedicated card per CLI noun, no separate MCP/A2A card (protocols belong in General/Self). Stable CLI-help order and existing route/URL ids; unavailable is attention-worthy, valid empty is not.
- Closed: task 1630 supplies stable Settings layout, accessible refresh and resolved server DB target; ordered execution avoids overlapping writes. Feature A861 (formerly O) remains owner of status expansion.

### Design

#### Contract and composition

- `packages/contracts/src/settings.ts` retains `nounStatusSchema` version 1 and `statusResponseSchema` (`cards`, `generatedAt`, `partial`). Add `PUBLIC_STATUS_NOUNS` ordered tuple (`agent`, `builder`, `decision`, `feature`, `history`, `projects`, `rule`, `self`, `task`, `workflow`) and `StatusNoun`; use the exact tuple for new public cards, but keep old `noun: string` compatibility for self subsection envelopes. Add optional `details` discriminated by `kind: StatusNoun` to `NounStatus`; each discriminator owns only the typed fields in the matrix below. Optional `evidenceState: available | empty | unavailable` inside ledger-bearing details; for unavailable count/timestamp use `null`, never fabricate zero. Keep string metrics as summaries for legacy inspect/renderers. In a new public card `details.kind === noun` when details are available; on total source failure details may be omitted. No new route; `/project/settings/status` remains the response owner.
- `packages/app/src/settings/noun-status.ts` exports `collectNounStatus(ctx, noun, opts?)` and reworks `collectNounStatuses(ctx, opts?)` to aggregate exactly ten public reports in tuple order. Each uses a named app-owned typed collector, shares source adapters and pure summary/detail mappers; reuse `raceSource` with per-collection absolute deadline 5000 ms and propagate AbortSignal to cooperative I/O. Synchronous Git/filesystem work must use bounded reads; no unbounded tree/history scan or network PR query. A missing reader is unavailable, not the existing default synthetic [] / `EMPTY_DECISION_READINESS`. Error messages are sanitized before CLI/API output, report `source`, scope and actual `durationMs`. `partial = any unavailable/error or detail evidence unavailable` (valid empty and not-applicable do not independently cause partial). When a reader yields some data plus missing evidence keep that data and use degraded/unavailable state as appropriate. Never discard a card. Existing mapper exports retained for legacy callers; factor legacy self subsection aggregation used only by `self status` (keep prior `nounStatuses` layout/order and avoid executing all ten collectors to create it).
- `apps/cli/src/commands/{builder,feature,history,projects,rule,task,workflow}` add one `status` leaf per existing registration (folder-local `status.ts` for multi-file noun, projects registration in `projects.ts`); shared `SHARED_OPTIONS.json`, `jsonEnvelope` and existing `toEnvelopeJson`; new raw JSON `{ nounStatus }`, envelope opt-in. Human output renders that report's heading, meaningful fields and diagnostics; new verbs exit 0 for successfully collected ready/degraded/missing/not-applicable, 1 for unavailable/error when no report can be read, and still emit JSON report. Default read-only status uses `bootFree(command,'status')`. Retain exit semantics on old agent/decision/self; self keeps aggregate/target/daemon/legacy `nounStatuses` and adds `nounStatus`, agent keeps `agents` plus additive observed state in shared card, decision keeps existing fields/probe/reliability options and flags. No new public options except common JSON flags; explicit existing probe/reliability paths stay local with their prior consent/semantics. Existing unreachable `agents[].status` fallback is legacy compatibility; shared card and human diagnostic clearly say observed unavailable.
- **DB safety and parity:** `apps/cli/src/index.ts:92` boot-free loads config without eager DB bootstrap, but `CliContext.getDb` can still migrate. New default status code must not call it. `packages/domain/src/db.ts:65,97` migrate/openExistingDb can create files, installed ts-db 0.9.5 adapter enables WAL, so neither is a safe status reader. For DB-dependent status evidence, if the same project has an already registered live backend (read `ProjectRegistry.peek`, local identity and read-only health, never launch/heal) CLI can request the existing typed `/project/settings/status` GET through the existing HTTP transport and select its noun report. Require matching project identity, ten supported noun keys and requested noun detail version; an older backend returning self.* or lacking the report is treated as incompatible and falls back to local readers. Share a 5s command deadline across local health/GET and fallback, cap the health attempt at 2s, and pass remaining budget to the collector. This returns exactly the same collector and proof as Board. When no live local backend or API unavailable, call local app collector with ledger/process provider absent; file/config/catalog/Git facts still work. For old self/decision/agent legacy payload, reuse local pure mappings and existing read-only API facts where available; use the returned decisionRows/makerRows/evidenceWindow for the existing decision overlay when online, the pure decisionStatusReadiness(status, []) legacy fallback when offline, and mark the new details evidenceState unavailable so its legacy zero-valued evidence is not presented as measured. Preserve fields/flags, do not create schema for default status. Explicit injected already-open test DbAdapter can be read directly. Never read a different registered project or silently fall back to the default port. Server `createSettingsHandlers` binds app readers to its real cwd, merged config, `gitContext`, actual DB target from 1630 and already-open/read context; do not invoke lazy DB creation/migration when file absent. In-memory fixture with injected DB can be read; if safe adapter unavailable omit ledger details. No direct ts-db/Bun SQLite import in CLI/server/app and no new dependency.
- Reuse `settingsSecrets`/configured credential redaction at both transport boundaries; move the existing safe projection/redaction utility into shared app boundary if needed, include actual configured `bootConfig`/config auth env values, allow reference names. No raw command args, config contents, model prompt or credential-bearing URLs in status detail. Keep existing structured error and JSON-envelope conventions.
- `StatusView.tsx` dispatches by noun into ten explicit detail renderers (reuse Card/Button/Badge/shared frame and JSON dialog; no ten duplicate generic cards). `SettingsShell.tsx` reuses in-flight fetch and updates attention badge on refresh; unavailable added to `ATTENTION_STATES`. Deep links use actual Board IDs, e.g. settings agents/decisions/workflows, `/board/projects`; inspect source registry for other noun routes and omit nonexistent ones. Stable order, responsive grid, state/diagnostic, per-noun data rather than arbitrary generic metrics badges. Retain 1630 accessible rotate icon; no standalone self subsections.

#### Frozen report contents and owners

All counts are nonnegative numbers or null when unavailable; canonical status distribution uses `TASK_STATUSES` / `FEATURE_STATUSES`; no path inventory in the reports. For sample/last evidence fields use nullable ISO timestamps; only expose identifiers and safe summaries. Scope is project unless specified. `details.kind` identifies the noun and these keys:

| Noun | Details fields and presentation | Read owner / state rule |
| --- | --- | --- |
| agent | `declared`, `running`, `stopped`, `observed` (available/unavailable), `agents` (id/type/status including unknown, pid/session when observed) | `FleetService.listAgentSpecs` merges disk and fleet; same observer as `apps/cli/src/commands/agent/shared.ts:193` and server `modules/processes/index.ts:63` (extract shared read port/projection). No observed process → stopped only if feed succeeded; failed feed → unknown; missing specs distinct from failed config. |
| builder | `branch`, `dirty`, `packageName`, `version`, `taggedAtHead`, `ahead`, `behind` (nullable when ref unavailable), `releaseReadiness` | `packages/app/src/services/git-context.ts:11`, local manifest reader and `services/branch-topology/index.ts:120` or its bounded local Git helpers (`pr:false`, no fetch). Missing Git/repo/package is not-applicable or missing; dirty/untagged report as actual informational/degraded state, not a simulated release. |
| decision | `decisions`, `makers`, `configuredMakers`, `evidenceState`, `evidenceWindow`, `makerRows` (names, registered/configured, retained samples/acceptance/fallback rates), `decisionRows` (same per-decision readiness/evidence projection needed for legacy CLI overlay), `catalogLayers` counts | `getDecisionService().status()`, `decisionStatusReadiness` / `readDecisionStatusReadiness` in `decision/decision-status-readiness.ts:136,213`; `resolveDecisionCatalogs` for layer. Retained-only evidence: null when ledger unavailable, zero only when safely read empty; no automatic `probeDecisionMakers` invocation. |
| feature | `total`, `byStatus`, `active`, `verifying`, `blocked` | `FeatureService.list` (`services/feature-service.ts:352`), normalize with domain enum; configured feature dir checked for missing vs readable empty, invalid/unreadable input unavailable with diagnostic. |
| history | `evidenceState`, `sources` (id, importedFiles nullable), `lastImportedAt` | Existing domain read-side checkpoint aggregates (`analytics/forensic-query.ts:917`, `analytics/history-board-rollup.ts:256`); expose structured data from the same underlying SELECTs, not parse version token or import/refresh rollup. DB absent/unavailable → explicit unavailable with no fabricated counts. |
| projects (both) | `registered`, `local`, `remote`, `running`, `gateway`, `selected` (name/prefix/port/state or null) | `ProjectRegistry.peek` and bounded read-only liveness/health helpers already used by `services/self-status.ts:200,276`; unreadable registry → unavailable, remote entries are counted from registry, remote running remains unknown unless a pre-existing observed state is available; do not initiate remote probes for default status. Never `list()` which heals. |
| rule | `ruleFiles`, `presets`, `enabledRules`, `evidenceState`, `latestRun` (status/findingCount/timestamp when available) | `RuleService.list` (`services/rule-service.ts:529`) returns layered file counts, category/uncategorized/preset entries; dedup enabled rule IDs across resolved presets, not raw file count as rules. `traceList` (`:555`) only through safe DB source; never execute rules. |
| self (both) | `overallState`, `sections` (section key, state, machine/project scope, safe message), `git`, `daemon` (when available) | `collectSelfStatus` ten typed sections, shared `gitContext`, existing daemon reader. Keep legacy per-section records, but show summary in one card; no path details. Preserve existing overall readiness semantics and include protocol/gateway readiness only when actual source provides it. |
| task | `total`, `byStatus`, `ready` (todo and dependency status done), `blocked`, `folders` (label/count, not paths) | `resolvePlanningFolders` and `TaskService.list({folder})` for all configured folders; `services/task-query-ops.ts:161` lists single folder. Dedup WBS across folders; duplicate ids or invalid status diagnostic. Missing configured folder distinguished from empty; invalid config cannot silently use default folder. |
| workflow | `total`, `valid`, `invalid`, `byLayer`, `evidenceState`, `latestRun` (name/state/time) | `WorkflowAppService.list` (`services/workflow-service.ts:575`) resolves catalog with registered paths and entry validity, reuse `RunStoreService.list` bounded most-recent record when safe DB available; no workflow run/validation mutations. |

`ready` means observed healthy/applicable; `missing` for required declared artifact absent; `degraded` with known issues or partial optional data; `unavailable` for timed-out/absent evidence reader; `not-applicable` for valid empty/no repo/no registered applicable source; `error` for malformed/failed read when an operation could not supply its report. A valid empty task/feature/rule/workflow catalog has zero total and no error, even if operator chooses to configure it later. Preserve existing self status semantics. Avoid fake ready or fabricated zeros on failed readers.

#### Verification and handoff

- Test-first: `apps/cli/tests/commands/status-command-tree.test.ts` currently expects three leaves; change expectation to exact tuple (source registration). Extend `apps/cli/tests/commands/self/noun-status-parity.test.ts`, `agent/status.test.ts`, decision/status tests; add source-local new-status fixture covering all seven new default paths, raw/enveloped JSON, no DB creation and stable CLI/API parity. For CLI offline versus online, compare within same evidence availability and assert explicit unavailable for offline ledger.
- `packages/app/tests/settings/noun-status.test.ts` currently expects old self.* cards; retain legacy test separately and assert new collector tuple, per-noun details, one hung/failed reader, empty vs missing, secret sanitization. Use real temp config/corpus and Git/registry fixtures and injected existing DB for query evidence, not mocks of the mapping under test. `apps/server/tests/modules/settings/handlers.test.ts` exercises actual read route and existing/missing DB target from 1630. `apps/web/tests/modules/settings/status-view.test.tsx` and existing heavy Settings E2E prove actual rendered detail, refresh, badge and inspect. Artifact `.spur/run/1631-build/settings-status.json` plus screenshots of ten cards.
- Update `plugins/sp/skills/spur-cli/references/{agent,builder,decision,features,history,projects,rules,self,tasks,workflows}.md` and owning subreferences as live CLI inventory requires, plus `docs/design/board-settings-tabview.md`, `docs/design/concrete-spur-self.md`, CLI status command surface and JSON envelope inventories. Run existing `plugins/sp/tests/{cli-surface-parity,command-flag-parity,help-docs-parity}.test.ts`, `apps/cli/tests/{spur-cli-parity,json-envelope-inventory,shared-option-parity,boot-free-route}.test.ts` and gate. Update generated contract artifacts via existing generator only if checker requires. After CLI source changes `bun link` in apps/cli and `bun run --filter @gobing-ai/spur build:bundle` per AGENTS; source CLI test provenance first. Feature A861 full `spur feature check A861 --verify` only when task is done.

### Plan

- [x] Confirm 1630 done, clean task lane, actual database-target context and baseline browser proof. Freeze public tuple, compatibility and no-mutation fixtures before code (R1–R2, R6).
- [x] Implement additive noun detail schemas and app `collectNounStatus`/aggregate, legacy self mapper, shared bounded/partial/redaction semantics. Tests first for timeout, absent providers and empty/corrupt input (R2, R5).
- [x] Implement file/config/read-only Git collectors for builder, feature, task, workflow catalog, rules inventory and projects registry. Use actual configured dirs/enum and bounded liveness; verify with seeded real fixtures (R4).
- [x] Refine agent and decision read projections plus self consolidated report; add history checkpoint reader and optional rule/workflow ledger facts through safe existing context. Preserve legacy CLI keys and explicitly distinguish unavailable evidence (R4–R5).
- [x] Wire seven boot-free CLI leaves, human and raw/enveloped JSON, existing three default status paths and compatibility flags. Read existing live project status procedure only when identified, otherwise offline truth; no eager boot or DB opener. Test every noun with DB absent and compare CLI/API (R1–R2, R6).
- [x] Wire existing Settings handler to the same app collectors with resolved config and safe DB availability. Implement ten explicit detail renderers over existing shared frame; update shell attention and refresh response path (R2–R3, R5).
- [x] Update CLI references, design contracts, parity inventories and generated artifacts; execute focused and full gates and heavy browser proof; record PASS, relink/build the CLI, and verify feature A861 (formerly O) through strict completion (R6).

### Solution

Goal: all ten public nouns expose read-only status through one shared app collector and the Board renders ten dedicated cards.
Non-goals: new top-level nouns, CLI child-process scraping, mutating or remote status probes, new dependencies.

| Site | Change |
| --- | --- |
| `packages/contracts/src/settings.ts:93` | `PUBLIC_STATUS_NOUNS`/`StatusNoun` tuple, `nounStatusDetailsSchema` discriminated by kind, additive `details` on `nounStatusSchema` v1. |
| `packages/app/src/settings/noun-status.ts:1231` | `collectNounStatus`/`collectNounStatuses` ten typed read-only collectors with shared 5 s deadline, typed details, truthful unavailable/missing/error states and legacy self mapper. |
| `packages/app/src/settings/redaction.ts:8` | Shared settings secret collection and payload redaction used by CLI and server boundaries. |
| `packages/app/src/index.ts` | Export the new collectors, status project id and status noun tuple. |
| `packages/domain/src/analytics/index.ts` | Export bounded history checkpoint read helpers for the history collector. |
| `apps/cli/src/status-runner.ts:133` | Boot-free CLI status context: live registered-backend status read first, read-only local fallback, human renderer, no DB opening. |
| `apps/cli/src/commands/builder/status.ts:9` | Builder status leaf (same pattern for feature, history, rule, task, workflow). |
| `apps/cli/src/commands/feature/status.ts:9` | Feature status leaf. |
| `apps/cli/src/commands/history/status.ts:9` | History status leaf. |
| `apps/cli/src/commands/rule/status.ts:9` | Rule status leaf. |
| `apps/cli/src/commands/task/status.ts:9` | Task status leaf. |
| `apps/cli/src/commands/workflow/status.ts:9` | Workflow status leaf. |
| `apps/cli/src/commands/projects.ts:887` | Projects status leaf (boot-free, read-only registry selection). |
| `apps/cli/src/commands/agent/status.ts:30` | Agent status keeps legacy rows, adds shared `nounStatus` and boot-free registration. |
| `apps/cli/src/commands/decision.ts:486` | Decision status keeps probe/reliability flags and legacy overlay; offline readiness falls back without opening the DB. |
| `apps/cli/src/commands/self/status.ts:93` | Self status keeps legacy `nounStatuses` and adds consolidated `nounStatus`. |
| `apps/cli/src/context.ts:50` | Injectable already-open DB seam for programmatic status reads. |
| `apps/server/src/modules/settings/index.ts:88` | Settings status handler binds shared collectors to real config, Git context, safe DB target and process observer; redacts secrets. |
| `apps/server/src/modules/settings/redact.ts` | Delegates to the shared app redaction utility with configured credential values. |
| `apps/web/src/modules/settings/StatusView.tsx:78` | Ten explicit noun detail renderers over the shared card frame; ten-card ordering, attention includes unavailable. |
| `apps/web/src/modules/settings/SettingsShell.tsx:4` | Shell attention badge subscribes to and refreshes from the shared status response. |
| `apps/cli/tests/commands/noun-status.test.ts:76` | CLI cover for all seven new leaves: human/raw/envelope, offline truth, no mutation, boot-free tree. |
| `apps/server/tests/modules/settings/status-parity.test.ts` | CLI↔server card parity for all ten nouns over the real HTTP route. |
| `packages/app/tests/settings/noun-status.test.ts` | Collector tests: ten-card order, details, empty/missing/unreadable, timeout/throw, secret sanitization, legacy self layout. |
| `apps/web/tests/settings-tabs.heavy.test.ts:317` | Real-browser proof: ten cards, per-noun details, valid links, degraded-rule refresh with shell badge change, per-card screenshots and `1631-build` artifact. |
| `plugins/sp/skills/spur-cli/references/*.md` | Generated verb inventories plus hand-maintained rules/workflows surfaces and additive CLI parity notes. |
| `docs/help/cmd_projects.md`, `docs/help2/projects.md`, `docs/help/spur-cli-matrix.md` | Projects status documentation and noun×verb matrix counts/cells (93 cells). |
| `docs/design/board-settings-tabview.md`, `docs/design/concrete-spur-self.md`, `docs/design/harness-surface-governance.md` | Status contracts, ten-card Settings surface, governance consent row. |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `apps/cli/tests/commands/status-command-tree.test.ts:29`, `apps/cli/tests/commands/noun-status.test.ts:76-168`; CLI tests exit 0, 61 second-pass tests plus 73 first-pass tests. |
| R2 | MET | `packages/app/src/settings/noun-status.ts:1238-1261`, `apps/cli/src/status-runner.ts:94-150`, `apps/server/tests/modules/settings/status-parity.test.ts:33`; all ten CLI/API cards equal, exit 0. |
| R3 | MET | `apps/web/tests/settings-tabs.heavy.test.ts:314-428`; ten cards, details, links, inspection and badge; web suite exit 0. |
| R4 | MET | `packages/app/tests/settings/noun-status.test.ts:109-169`, `packages/app/tests/settings/noun-status.test.ts:278-417`; typed reports, remote unknown regression, history, agent, Git and catalog fixtures; app suite exit 0. |
| R5 | MET | `packages/app/tests/settings/noun-status.test.ts:194-302`, `apps/server/tests/modules/settings/handlers.test.ts:227`, `apps/web/tests/modules/settings/status-view.test.tsx:37-74`; timeout, unavailable, redaction, no DB creation, attention and shared refresh; all exit 0. |
| R6 | MET | `apps/cli/tests/commands/noun-status.test.ts:76`, `apps/server/tests/modules/settings/status-parity.test.ts:33`, `apps/web/tests/settings-tabs.heavy.test.ts:24`; CLI, server, app, web and plugin parity exit 0 (61, 12, 23, 10, 140 pass respectively). Workspace artifact `.spur/run/1631-build/settings-status.json` line 2 pass true. Final `spur feature check A861 --verify --json` PASS, 14,813 regular tests, 64 repo-wide, 184 heavy tests (1 skip); receipt `.spur/run/1631-feature-verification.json` line 7. Fixed missing help flags (`docs/help/cmd_builder.md:324` and companion pages), remote liveness, and coverage via `apps/cli/tests/commands/noun-status.test.ts:82`, `apps/server/tests/modules/settings/handlers.test.ts:227`, `packages/app/tests/settings/noun-status.test.ts:109`; all per-file thresholds met. Local CLI `bun link` and `bun run --filter @gobing-ai/spur build:bundle` both exit 0. Reparented feature A861 strict completion PASS, including corrected changelog anchor at `CHANGELOG.md:35`. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `apps/cli/tests/commands/status-command-tree.test.ts:29`, `apps/cli/tests/commands/noun-status.test.ts:76-168`; exit 0. |
| AC2 | MET | test | `apps/server/tests/modules/settings/status-parity.test.ts:33`, `apps/web/tests/settings-tabs.heavy.test.ts:314-428`; exit 0. |
| AC3 | MET | test | `packages/app/tests/settings/noun-status.test.ts:194-302`, `apps/web/tests/modules/settings/status-view.test.tsx:37-74`; exit 0. |
| AC4 | MET | command | cd plugins/sp && bun test --timeout 20000 tests/cli-surface-parity.test.ts tests/command-flag-parity.test.ts tests/help-docs-parity.test.ts (exit 0, 140 pass); browser and CLI/server/app suites exit 0. Final feature A861 full 13-stage verification PASS: workspace artifact `.spur/run/1631-feature-verification.json` line 7. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `packages/app/src/settings/noun-status.ts` | Resolved: unprobed remote liveness is `unknown`; aggregate running count is null and the response is partial/degraded when liveness is unavailable. | Regression covered by `packages/app/tests/settings/noun-status.test.ts:291`. |
| P4 | `packages/app/src/settings/noun-status.ts` | The ten collectors live in one large module (~1500 lines). | Acceptable for one cohesive report owner; split per noun if it keeps growing. |

Functional review: AC1–AC4 met for task scope. CLI and Board share one typed app collector; all ten public nouns expose boot-free read-only status leaves with truthful unavailable/empty/missing states and bounded 5 s collection. The Board renders ten explicit detail renderers with valid existing routes, unavailable attention and a shared refresh response that updates the shell badge. Default status commands never create or migrate the database, and credentials are redacted at both boundaries. Reference inventories, matrix, help docs and design satellites are updated; CLI/server/browser/plugin parity checks and the changed-scope gate PASS. The full feature gate and strict completion check passed on the current tree. No P1–P3 findings.

### References

- Feature: A861 (formerly O)

### History

- 2026-12-19T07:42:13.003Z backlog → todo (system)
- 2026-12-19T18:25:27.912Z todo → wip (system)
- 2026-12-20T00:19:29.465Z wip → testing (system)
- 2026-12-20T00:19:30.726Z testing → done (system)
- 2026-12-20T01:03:58.520Z feature_id O → A861 (system)

