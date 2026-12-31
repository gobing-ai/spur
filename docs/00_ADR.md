---
doc: 00_ADR
owns: WHY — lasting architectural choices, context and tradeoffs
authority: authoritative
version: 1.91.0
owner: Robin Min
updated_at: 2026-12-30
read_before: any structural change; before diverging from a decision
edit_rules: 99 §6.1
sync: [T1, T2]
---

# 00 ADR — Spur

Spur's cross-cutting decisions — choices that bind more than one feature, module, or pipeline, or
that change a repo-wide invariant. Single-feature design choices, however important, live in that
feature's `docs/design/` satellite and feature file, not here (admission test: ADR-000). Mechanisms
and surface details live in `03`/`04`.

Editorial condensation preserves issued IDs, original titles/dates, decision outcomes and
meaningful amendments. Admission and maintenance rules: constitution §6.1. Legacy feature/task
entries remain addressable but do not justify new nonarchitectural entries.

## ADR-000: Admission — This File Records Cross-Cutting Decisions Only

**Status:** Accepted · **Date:** 2026-09-07

**Decision.** Admit choices that establish or change lasting architectural boundaries or
invariants across features/modules. Feature-scoped design belongs in its design/feature record.
Keep every issued ADR number and decision history; older misplaced entries are not precedent.

**Why.** A feature/task ledger hides the architectural choices readers need.

**Detail:** constitution §6.1. ADR-000 remains the reserved admission entry.

## ADR-001: Greenfield Re-Foundation

- **Status:** Accepted · **Date:** 2026-05-30
- **Decision:** Re-found Spur as a clean Bun-workspace monorepo using `ts-base` conventions; discard the old `@spur/*` tree. Local packages are `app`, `contracts`, `config`, and `domain`; reusable engines remain `@gobing-ai/ts-*` dependencies.
- **Why:** Extracting the old tree would preserve its accumulated debt.
- **Detail:** `03 §1` and ADR-021.

## ADR-002: Bun Workspaces, No Turborepo

- **Status:** Accepted · **Date:** 2026-05-30
- **Decision:** Use Bun workspace filtering for orchestration; forbid Turborepo and remote-cache infrastructure until repository scale justifies them.
- **Why:** The current workspace count does not justify another orchestration layer.
- **Detail:** `03 §1`.

## ADR-003: Shared TypeScript Tooling from ts-base

- **Status:** Accepted · **Date:** 2026-05-30
- **Decision:** Reuse `ts-base` Biome, Lefthook, and shared TypeScript presets; gate on Biome plus strict `tsc --noEmit` for each workspace and standalone TypeScript tree.
- **Why:** Shared tooling prevents style and compiler drift across sibling projects.
- **Detail:** `AGENTS.md` and `03 §1`.

## ADR-004: ts-libs as External Dependencies, Not Workspace Members

- **Status:** Accepted · **Date:** 2026-05-30
- **Decision:** Consume `@gobing-ai/ts-*` by published semver, never committed `workspace:*`; use `bun link` only for temporary validation.
- **Why:** A published dependency boundary is explicit and independently versioned.
- **Detail:** `03 §1.1`.

## ADR-005: oRPC as the Type Seam

- **Status:** Accepted · **Date:** 2026-05-30
- **Decision:** Define transport DTOs in `packages/contracts`, bind handlers with oRPC `implement(contract)`, generate OpenAPI, and type the web client through `OpenAPILink`; retire `@hono/zod-openapi` plus manual equality checks.
- **Why:** Contract drift becomes a compile-time error.
- **Detail:** `03 §4`; `04 §5`.

## ADR-006: Domain Engines Are External ts-libs Packages

- **Status:** Accepted · **Date:** 2026-05-30
- **Decision:** Keep reusable agent, rule, workflow, and history engines in independently versioned `@gobing-ai/ts-*` packages; Spur owns only application glue and thin transports.
- **Why:** Other projects can reuse the engines without depending on Spur.
- **Detail:** `03 §1.1`, `§5–7`.

## ADR-007: Package-Owned Database Schema

- **Status:** Accepted · **Date:** 2026-05-30
- **Decision:** Each domain package exports its schema SQL; the CLI composes it into `CLI_SCHEMA_SQL` and migrates only marked top-level Spur migrations through `__spur_cli_migrations`.
- **Why:** Schema ownership follows code ownership.
- **Detail:** `03 §8`; `04 §3.1`.

## ADR-008: History Raw Files Are Canonical; DB Holds Validated ETL

- **Status:** Accepted · **Date:** 2026-05-30
- **Decision:** Validate history records before persistence, retain raw JSONL as the canonical store, import incrementally by source/file checkpoint, and deduplicate by post-redaction SHA-256 through source definitions.
- **Why:** Raw DB storage and full re-imports were large, fragile, and platform-specific.
- **Detail:** `03 §7`; `04 §3.2`.

## ADR-009: Dual-Mode Workflow Engine

- **Status:** Accepted · **Date:** 2026-05-30
- **Decision:** Use `@gobing-ai/ts-dual-workflow-engine` for both FSM and conditional DAG workflows, with validated YAML, interpolation, and adapter-backed persistence.
- **Why:** One engine covers simple loops and complex orchestration.
- **Detail:** `03 §6`.

## ADR-010: CLI Is Primary; Local-First Is Default

- **Status:** Accepted · **Date:** 2026-05-30
- **Decision:** Make the CLI the primary writer of record, local files plus SQLite the default store, and `--json` available on commands; server/web remain thin inspection transports. The committed surface is maintained in `04` and includes team, trace, task, and feature additions.
- **Why:** Spur's core loop is a single-machine developer workflow with no required network service.
- **Detail:** `03 §2`; `04 §1`; ADR-020.

**Current reading:** ADR-021 makes CLI and Board writes thin transports over shared application services; the original inspection-only wording does not limit the current local Board.

## ADR-011: ts-db Facade and Single-Source Tables

- **Status:** Accepted · **Date:** 2026-06-01
- **Decision:** Confine `ts-db` and Drizzle to `packages/domain`, define tables with `defineTable`, derive DDL with `createTableSql`, and keep raw SQL out of apps.
- **Why:** One table definition prevents schema/DDL/type drift and preserves storage portability.
- **Detail:** `03 §8`; `.spur/rules/boundary/dao-boundary.yaml`.

## ADR-012: Minimal Plugin Lifecycle in ts-infra; Extensions Deferred

- **Status:** Accepted (design) · **Date:** 2026-06-03
- **Decision:** Use the lifecycle-only `Plugin`/`PluginHost` substrate from `ts-infra`; the unused Spur SDK, capability registries, trust ladder, and server plugin routes are removed or deferred until a real consumer exists. Plugin harness execution also remains deferred pending injected-shim support; runtime sandboxing is out of scope.
- **Why:** The larger substrate had no production consumer, while local plugins are operator-trusted.
- **Detail:** `03 §11`; `04 §6`; task 0015.

## ADR-013: Command-Scoped Custom Help

- **Status:** Superseded by ADR-014 · **Date:** 2026-06-04
- **Summary:** Required per-command `helpText()` renderers and a dispatcher registry; replaced by Commander-native parsing and help.

Full text moved to [docs/00_ADR-history.md#adr-013-command-scoped-custom-help](00_ADR-history.md#adr-013-command-scoped-custom-help).

## ADR-014: CLI Dispatch and Help via Commander

- **Status:** Accepted · **Date:** 2026-06-06
- **Decision:** Build noun/verb registration, parsing, dispatch, exit handling, and command help on `commander` plus `@commander-js/extra-typings`; use Commander's flat top-level help.
- **Why:** The custom parser, dispatcher, and help registry duplicated maintained library behavior.
- **Detail:** `04 §1`.

## ADR-015: Bundled Config Is Spur-Owned; Runtime Paths Use `.spur/`

- **Status:** Accepted · **Date:** 2026-06-07
- **Decision:** Keep default assets in repo-root `config/`, publish them as package-root `config/`, seed global/local copies without overwriting, and resolve bundled → global → local. Runtime code and agent guidance must reference `.spur/`, while `config/` remains build-time SSOT; the rule engine owns only generic examples.
- **Why:** One inspectable asset tree removes hardcoded and cross-repository config duplication.
- **Detail:** `04 §2.3`, `§1.1`; `.spur/rules/boundary/sp-runtime-path.yaml`.

## ADR-016: Slash Commands Exist Only for Agentic Value

- **Status:** Accepted · **Date:** 2026-06-07
- **Decision:** Use the CLI directly for deterministic single verbs; add slash commands only for fuzzy intent or valuable multi-step orchestration. Skills own behavior, commands remain thin, and subagents are reserved for context isolation.
- **Why:** CLI-forwarding wrappers add surface and drift without capability.
- **Detail:** `plugins/sp/skills/*/references/operations.md`.

## ADR-017: CLI Bootstrap Uses ts-infra

- **Status:** Accepted · **Date:** 2026-06-08
- **Decision:** Bootstrap the CLI with `runNodeApplication`; consolidate project/app configuration into `.spur/config.yaml`, resolved locally then globally, and retire `.spur/config.json`.
- **Why:** Shared lifecycle wiring removes per-app bootstrap and duplicate config paths.
- **Detail:** `03 §2`; `04 §2.1`.

## ADR-018: Number Never Allocated

- **Status:** Skipped · **Date:** recorded 2026-06-11
- **Summary:** Reserved after cross-repository numbering confusion; never reuse.

## ADR-019: Runtime-Specific Server Bootstrap

- **Status:** Accepted · **Date:** 2026-06-09
- **Decision:** Use `runNodeApplication` for Bun and portable `runApplication` for Cloudflare Workers, sharing only portable bootstrap configuration and the Hono app factory.
- **Why:** Workers must not inherit Node filesystem dependencies.
- **Detail:** `03 §2`; `04 §5`.

## ADR-020: Task and Feature Planning Join the CLI

- **Status:** Accepted · **Date:** 2026-06-11
- **Decision:** Commit `spur task` and `spur feature`; Markdown remains SSOT and SQLite derived. Keep the LLM planning pipeline in skills, not a new CLI noun. Parent checks warn on roll-up inconsistencies or missing rosters; `task refresh-roster` owns roster generation.
- **Why:** The heavily used planning stack belongs in Spur's validated application layer, not an agent-plugin tree.
- **Detail:** `03 §12`; `04 §7.1`; `01 §5.1`.

## ADR-021: Functionality Lives in `packages/app`

- **Status:** Accepted · **Date:** 2026-06-11
- **Decision:** Keep CLI, server, and web as thin transports; put application services, writes, and orchestration in `packages/app` over domain DAOs and external engines.
- **Why:** One validated service path prevents transport-specific behavior and lock domains.
- **Detail:** `03 §1`, `§12.2`.

## ADR-022: Task and Feature Lifecycle Runs on `spur workflow`

- **Status:** Accepted · **Date:** 2026-06-11
- **Decision:** Define task/feature lifecycles as workflow YAML with guards and EventBus customization; Markdown frontmatter status remains SSOT and workflow state is derived. Approval uses `hitl.confirm` until pause-aware schemas are available.
- **Why:** A separate lifecycle FSM would duplicate the owned workflow engine.
- **Detail:** `03 §12.2–12.3`.

## ADR-023: rd3 Migration Boundary and Fat Skills

- **Status:** Accepted · **Date:** 2026-06-11
- **Decision:** Move executable, validating, storage, and coordination logic into Spur; do not migrate replaced agents. Keep agent behavior in skill-owned competencies with thin command/agent wrappers, and design migrations collectively before phased implementation.
- **Why:** The boundary prevents mechanical ports and preserves one agent-facing SSOT.
- **Detail:** migration plan; ADR-028; `02 §Phase 1.5`.

## ADR-024: Anti-Hallucination Belongs to Superskill

- **Status:** Accepted · **Date:** 2026-06-18
- **Decision:** Superskill owns anti-hallucination behavior; Spur provides `AgentService.runCapture` and the DI-backed `response.validate` workflow primitive. The former in-repo skill is removed.
- **Why:** Answer verification is an agent capability; Spur owns only harness plumbing.
- **Detail:** `packages/app/src/workflow/builtins.ts`.
- **Amendment (2026-10-16 · task 1221):** the DI-only `response.validate` primitive is removed — no
  composition root ever injected an engine, so it was dead registry surface. Spur keeps
  `AgentService.runCapture`; answer validation stays agent-side (ADR-138).

## ADR-025: Board Interaction Libraries

- **Status:** Accepted · **Date:** 2026-06-22

**Legacy record.** Feature/UI/operational guidance retained for existing references;
its detailed contract belongs in the linked owner. It is not precedent for new task-level ADRs.
- **Decision:** Use `@dnd-kit/core`/`sortable` for drag-and-drop and `@uiw/react-md-editor` for task-board Markdown editing, scoped to `apps/web` and its Astro-island shell.
- **Why:** Both libraries provide maintained, accessible behavior without custom implementations.
- **Detail:** `apps/web/package.json`; `apps/web/src/ui.ts`.

## ADR-026: Verification Skill and Workflow Verdict Gate

- **Status:** Accepted · **Date:** 2026-06-23
- **Decision:** Keep verification in `sp:code-verification`; gate `verify → record` on a PASS verdict and `record → done` on `spur task check`. Pipeline implementation invokes implement-only mode, never recursively drives the pipeline.
- **Why:** Verification is independent, and persisted verdicts plus structural checks provide deterministic postflight gates.
- **Detail:** `03`; `04 §7.5`; verdict schema.

**Current reading (ADR-140, D65):** verification is part of `review`, and the former `record`
state is `done`'s deterministic close. A review verdict plus the gate-computed tree-hash receipt
and the target-aware `spur task check --as done` carry the gate; the `verify → record` / `record →
done` state names above are historical.

## ADR-027: One Spur Config Loader with Portable Core

- **Status:** Accepted · **Date:** 2026-06-26
- **Decision:** Make `@gobing-ai/spur-config` the sole `.spur/config.yaml` loader, split Workers-safe schemas/types from the Node-only loader, and retire legacy task JSONC config.
- **Why:** Multiple loaders drifted, while Workers cannot import Node/YAML loading dependencies.
- **Detail:** `03`; `04 §2`.

## ADR-028: Functional Skills Behind a Thin Spine

- **Status:** Accepted · **Date:** 2026-06-30
- **Decision:** Decompose lifecycle behavior into reusable architecture, implementation, testing, verification, and decomposition skills behind `sp:spur-dev`; use one `sp:spur-cli` facade and one `expert-spur` agent.
- **Why:** Deep functional competencies are more reusable and coherent than noun-specific or lifecycle-monolith skills.
- **Detail:** `03 §12`; `04`; `05 §9`.

## ADR-029: Defer Planning-Pipeline Fate; Add `feature advance`

- **Status:** Accepted · **Date:** 2026-07-02
- **Decision:** Defer whether to retire or merge the planning pipeline; replace the wrap-up shell status ladder with idempotent `spur feature advance`, sharing transition logic with single-step update.
- **Why:** The pipeline decision lacks evidence, while lifecycle walking is deterministic CLI behavior.
- **Detail:** `04 §1`; `apps/cli/src/commands/feature/`.
- **Amendment (2026-08-20, ADR-072 accepted):** the deferral is resolved — planning is retired.
  `config/workflows/planning-pipeline.yaml` is deleted; planning routes through the canonical
  idea/dev-plan path (idea-pipeline + `/sp:dev-plan`).

## ADR-030: Shared Full-Surface Mocks for Bun

- **Status:** Accepted · **Date:** 2026-07-08
- **Decision:** Because `mock.module()` is process-global and unrestored, modules mocked by multiple files use one full-surface baseline, re-register custom behavior in `beforeEach`, and are not mocked where directly tested.
- **Why:** Incompatible global mocks caused ordering-dependent CI failures.
- **Detail:** `apps/web/tests/test-helpers/rpc-client-mock.ts`; mock rules.

## ADR-031: Plugin Prompts and Executable Code Use Separate Trees

- **Status:** Accepted · **Date:** 2026-07-17
- **Decision:** Keep prompt artifacts under `skills/`, `commands/`, and `agents/`; place executable helpers in `plugins/sp/scripts/<skill>/` and tests in `plugins/sp/tests/<skill>/`. Skill directories contain no scripts or tests.
- **Why:** One root per concern simplifies packaging, discovery, coverage, and structural enforcement.
- **Detail:** `plugins/sp/README.md`; `plugins/sp/tests/skill-structure.test.ts`.

## ADR-032: Commands Are SSOT; Superskill Owns Adapters

- **Status:** Accepted · **Date:** 2026-07-21
- **Decision:** Hand-edit only `plugins/sp/commands/*.md`; validate thin wrappers and let `superskill install` generate platform adapters. Dev commands expose syntax in `argument-hint`, command-local public flag tables, and canonical shared semantics in one glossary.
- **Why:** Registries and committed adapters duplicated command metadata and conflicted with Superskill's existing generator.
- **Detail:** command validator/tests; `docs/design/dev-command-argument-contract.md`.

## ADR-033: Stage-Registry Adaptive Model Routing

- **Status:** Accepted · **Date:** 2026-07-24
- **Decision:** Resolve agents by canonical `stage_id` and registry `model_policy`, starting at the cheapest eligible capability tier and following declared fallbacks on objective failure signals. Retain `default-by-phase` only as a deprecated compatibility shim.
- **Why:** Prompt-regex phase routing could not express capability floors or evidence-based escalation.
- **Detail:** `04 §2.1`; stage registry; `AgentService`.

**Amendment (2026-08-16).** The canonical `stage_id` is **derived from the declared role** — the
folded stage with the highest `min_tier` in `plugins/sp/references/roles.md` (ties → declaration
order). That floor equals the role's tier by the roles.md R4 invariant, so derivation does not
change where a run starts.

**Why.** After `default-by-phase` was removed (0452) and prompt-regex phase derivation retired
(0536 R4), the only remaining input was an internal `stage` flag that no production caller set —
not the CLI, not the workflow `agent.run` action, not the server. `model_policy`, the fallback tier
chain, and resource-exhaustion failover were therefore unreachable outside tests, including the
0482 R1 repair of exactly that condition, which re-introduced it one level up. Roles are the input
production already carries: every pipeline `agent.run` step declares one (0538 R2).

**Detail:** `04 §2.1`; `AgentService.resolveCanonicalStage` / `stageForRole`; the role-driven
escalation test in `packages/app/tests/services/agent-service.test.ts`.

> **Amendment (task 0348, applied with task 0536).** Stage-registry `model_policy` is a _default
> seed_, overridable per-stage via config (deep-replace). The routing key stays `stage_id`; the
> registry is demoted from sole source to default, not removed.
>
> **Amendment (task 0536).** Prompt-regex phase detection (`extractPhase`) is **retired** — the
> prompt text never derives a stage. The stage door is the explicit `--stage` flag; undeclared
> callers land on the default role visibly. `--agent` is redefined as the **role selector**
> (`scribe`·cheap / `coder`·standard / `reviewer`·capable-1 / `planner`·capable-2, the Layer-1
> vocabulary in `plugins/sp/references/roles.md`, task 0535): a role picks the _starting_ tier and
> resolution begins at that tier's cheapest eligible executor; an executor name remains a permanent
> pin; a value that is neither a role, a configured executor, nor `auto` is rejected before any
> spawn. This is an **ADR-051 public CLI surface change**, authorized by the operator ruling of
> 2026-08-13 (recorded in task 0536 § Background). `default-by-phase` was removed earlier (task
> 0452).

**Current reading:** ADR-078 owns the config-backed role table. Canonical stages derive from roles; the task-0536 explicit-stage wording above is historical, not a public CLI flag.

**Amendment (proposed 2026-12-28, ADR-166).** When `agent.routing` is enabled it supplies the stage's
tier floor and ladder; the registry seeds apply only without it. Quota failover excludes executors by
provider account instead of by CLI.

## ADR-034: Domain Status Vocabulary; Accessible Board Encoding

- **Status:** Accepted · **Date:** 2026-07-25
- **Decision:** Domain constants own task/feature status vocabularies; Board modules own only visual mappings. Spur-token surfaces use contrast-verified Spur semantic tokens, and icon-only affordances require an accessible name plus non-color distinction.
- **Why:** This prevents duplicated vocabularies, theme-token drift, and inaccessible status-only icons.
- **Detail:** `docs/design/feature-tree-status-affordance.md`; status icons and global styles.

## ADR-035: Read-Only Workflow Observability; Separate Steering Controller

- **Status:** Accepted · **Date:** 2026-07-28
- **Decision:** Keep observability as a redacted, bounded projection that preserves canonical output; perform synchronous steering only through a separate authenticated, version-checked, policy-gated controller at declared boundaries. Defer cross-process steering pending a durable protocol.
- **Why:** Event buses provide observation, not safe command durability, ordering, or recovery.
- **Detail:** workflow observability and steering design satellites.

## ADR-036: Portable Cloudflare Worker Composition Root

- **Status:** Accepted · **Date:** 2026-07-29
- **Decision:** Give Bun and Cloudflare Workers separate composition roots over shared portable HTTP primitives; the Worker graph excludes filesystem, process-control, and Bun SQLite services.
- **Why:** The shared eager factory pulled Bun-only dependencies into the Worker bundle.
- **Detail:** `03 §2`; `04 §5.1`.

## ADR-037: User-Global Project Registry

- **Status:** Accepted · **Date:** 2026-07-29
- **Decision:** Coordinate multi-project Board discovery through `~/.config/spur/projects.json`; local servers register/deregister, and `port: 0` means stopped. Any future daemon must reuse this contract.
- **Why:** A global file solves project discovery without introducing a daemon during active local development.
- **Detail:** `docs/design/project-switcher.md`; feature K1.
- **Amendment (2026-12-10 · feature K47):** The registry owns **machine-level identity and placement** for each project: `name`, `path`, `host`, `prefix`, the optional operator-pinned `preferredPort`, and the runtime `port` (still `0` = stopped). `preferredPort` is configuration and `port` is runtime state. Start binds a pinned port strictly, never falls back to another port, and band allocation never hands one out. The field is additive under `schema_version: 1`, because a v2 bump would make older binaries refuse the file. Per-project behavior config stays in `.spur/config.yaml` (ADR-116, task 0685); the registry is not the place for it. Detail: `docs/design/project-gateway.md` §11.

## ADR-038: CLI and `spur-cli` Skill Change Together

- **Status:** Accepted · **Date:** 2026-07-31
- **Decision:** Update covered `sp:spur-cli` references in the same change as CLI verbs/flags; enforce bidirectional parity with a named exclusion list. Dispatch-surface selection remains separate from ADR-033 model-tier selection.
- **Why:** Undocumented and phantom CLI surfaces accumulated without mechanical coupling.
- **Detail:** `plugins/sp/tests/cli-surface-parity.test.ts`; dispatch-surface reference.

## ADR-039: `--next` Means Chain to Completion

- **Status:** Accepted · **Date:** 2026-07-31
- **Decision:** Define `--next` once: after success, return to `sp:next-router`, propagate the flag, and continue until completion, a gate stop, or the eight-hop bound. Use `--mode implement` for the former implement-only meaning.
- **Why:** Seven commands had four incompatible meanings with no semantic parity gate.
- **Detail:** shared flag glossary; next-router skill and routing table.

## ADR-040: Required Sections Cannot Remain Placeholders

- **Status:** Accepted · **Date:** 2026-08-01
- **Decision:** `spur task check` raises `L3.required-section-placeholder` when a section required by the current status matrix contains only empty/comment/TBD scaffold; the matrix, not hardcoded statuses, controls applicability.
- **Why:** Inline task execution could reach `done` with unfilled Solution or Testing sections while all existing checks skipped placeholders.
- **Detail:** task-check service; finding codes; section matrix.

## ADR-041: One Dev-Command `--agent` Selector

- **Status:** Accepted · **Date:** 2026-08-01
- **Decision:** Replace `--inline`/`--subprocess` with `--agent <inline|auto|name>`; the value identifies who performs model-bearing work and the surface is derived. Pipeline orchestrators apply it to their stages. ADR-047 defines headless omit/`inline` resolution.
- **Why:** Multiple flags created default mismatches and contradictory combinations.
- **Detail:** dev command contracts; cross-cutting/flag-glossary references; ADR-047.

## ADR-042: One Inbox Module with Per-Agent Timelines

- **Status:** Superseded by ADR-116 (via ADR-052) · **Date:** 2026-08-04
- **Decision:** Consolidate Board messaging into `modules/inbox` with All, Supervisor, and member tabs; merge durable messages with process frames client-side. Remove duplicate message views; Supervisor remains a UI filter, not a routing identity.
- **Why:** Three overlapping message surfaces fragmented one operator workflow.
- **Detail:** `03 §14`; `docs/design/inbox-board-module.md`; feature M4.

Full text moved to [docs/00_ADR-history.md#adr-042-one-inbox-module-with-per-agent-timelines](00_ADR-history.md#adr-042-one-inbox-module-with-per-agent-timelines).

## ADR-043: Workflow Agent Inputs Prefer Pure Slash Commands

- **Status:** Accepted · **Date:** 2026-08-04
- **Decision:** Use pure slash commands in workflow `agent.run` inputs when a command exists; commands/skills own discipline. The task test hop is quality probe → optional `dev-fixall` → hard recheck. Advisory steps fail soft, declared retries reach their retry edge, and scaffolded workflows guard monorepo-only helpers with CLI fallbacks.
- **Why:** Workflow prose duplicated skill behavior and created drifting prompt SSOTs.
- **Detail:** workflow configs; dev-run/code-implementation contracts; structure tests.

## ADR-044: Failure Terminals and Run-Scoped Artifacts

- **Status:** Accepted · **Date:** 2026-08-04
- **Decision:** Workflow schemas classify failure terminals so status, persistence, events, and exit code agree; shared `.spur/run/` artifacts include `__runId`, while already entity-scoped artifacts remain unchanged.
- **Why:** Failed terminals previously exited successfully, and concurrent runs could read each other's gate artifacts.
- **Detail:** workflow schema/driver/CLI; task 0425.

## ADR-045: Retained All-in-One Workflow Run Log

- **Status:** Accepted · **Date:** 2026-08-04
- **Decision:** Write one retained `.spur/run/<RUNID>.log` containing foreground rendering, child output, and consumed steering input; allow `--no-log`, clean by policy, and follow through `workflow trace <RUNID> --follow --output`. Keep trace JSONL and partial salvage separate.
- **Why:** Async runs discarded the exact narration operators need for live diagnosis and postmortems.
- **Detail:** `docs/design/workflow-run-log.md`; `03 §6`; feature D2.

## ADR-046: Workflow-Specific Rejection of `--agent inline`

- **Status:** Superseded by ADR-047 · **Date:** 2026-08-04 · **Feature:** H82
- **Summary:** Rejected `inline` for workflow-driven commands; replaced by one value table and run-scoped affinity.

Full text moved to [docs/00_ADR-history.md#adr-046-workflow-specific-rejection-of---agent-inline](00_ADR-history.md#adr-046-workflow-specific-rejection-of---agent-inline).

## ADR-047: Unified Agent Semantics, Session Affinity, and Live Output

- **Status:** Accepted · **Date:** 2026-08-05 · **Feature:** H83 · **Supersedes:** ADR-046 · **Amends:** ADR-041
- **Decision:** Use one `--agent` table everywhere: interactive omit/`inline` stays in the host session; headless omit/`inline` resolves `agent.default`, `auto` uses tier routing, and names select executors. Workflow hops remain subprocesses, share run-scoped resumable sessions when supported, and stream pipe output live without TTY/stdin. Host-stage control inversion remains deferred.
- **Why:** This removes contradictory semantics and host-session contamination while preserving auditability and timeout isolation.
- **Detail:** feature H83; cross-cutting/flag glossary; agent runner/runtime seams; ADR-045.

**Amendment (2026-08-10).** Interactive `dev-run --mode full` and sequential `dev-runall` with omit/`inline` now invert control at the command/skill layer and execute the existing task-pipeline stages in the host session; named/auto, parallel, and headless paths remain subprocesses.

*Current reading: `dev-runall` is now `dev-run --all`. ADR-140 (task 1242) deleted the inline driver, so `inline-pipeline-driver.md` in this and the next amendment is a historical reference.*

**Why.** Interactive omit/inline must honor the invoking session while retaining the YAML gates and auditable provenance.

**Detail:** `04 §7.8`; `plugins/sp/skills/spur-dev/references/inline-pipeline-driver.md`; task 0503.

**Amendment (2026-08-10, task 0508).** Interactive omit/`inline` keeps the pipeline controller in the host session and remains **non-subprocess** (no `spur agent run`, no `spur workflow run`), but no longer guarantees that every model-bearing stage runs in the host context. Eligible sequential `agent.run` stages — a pure-slash action in a non-interactive state, when the host platform exposes a native subagent with shared-worktree read/write/shell capability — dispatch **once** to that native subagent and join before the driver continues. Any pre-dispatch eligibility failure falls back to one host execution; a failure after dispatch follows the stage's error policy and is never replayed in the host. Operator confirmation actions, `pause: true`, and approve/taste/ask decisions stay host-owned. Explicit `--agent auto`/name, headless, parallel, and direct implement-only paths are unchanged.

**Why.** The repository's native-subagent delegation surface is the default for model-bearing work when the host platform provides one; the inline driver previously bypassed it for every pipeline stage, growing host context. The eligibility test is observable facts only (action kind, pure-slash input, interactive exclusion, capability) — the subjective handoff-cost heuristic is removed.

**Detail:** `04 §7.8`; `cross-cutting.md` § Inline-default execution surface; `inline-pipeline-driver.md`; task 0508.

**Amendment (task 0536 / 0542, feature B2).** The `--agent` value domain gains the Layer-1 role
selectors (`scribe`/`coder`/`reviewer`/`planner` — `plugins/sp/references/roles.md`, task 0535): a
role picks a starting tier instead of naming an executor, and `agent.default`'s value domain moves
from executor names to roles (0542 R2, shim `agent-default-executor`). The unified table stays —
role, executor name, bare binary name (shim), `auto`, or `inline` — one selector, closed and
validated at the CLI boundary. Prompt-regex phase detection is retired alongside (ADR-033 amendment
0536). *2026-10-14:* the `agent-default-executor` shim was removed — an `agent.default` naming an
executor now fails with a fix (set a role, pin the executor with `--agent`); the
`spec-without-executor-field` drain fallback was removed alongside.

**Why.** Role routing expresses the caller's intent without pinning a vendor; the executor pin
remains a permanent override for the pipeline's deliberate pins.

**Detail:** `04 §2.1`; `plugins/sp/references/roles.md`; `plugins/sp/skills/spur-dev/references/flag-glossary.md`; ADR-033 amendment (0536).

**Amendment (2026-08-15, feature G5 / task 0565).** Explicit `--agent inline` is a **hard
host-session guarantee**, not a synonym for `omit`. Host-session surfaces (slash commands, backend
agent skills) keep model-bearing work in the invoking session. Headless surfaces (`spur agent run`,
workflow `agent.run`, serve-side dispatch) cannot host a session and reject `inline` with the
frozen exported `AGENT_INLINE_HEADLESS_MESSAGE` at exit 2 (CLI boundary) or through the existing
resolve/action failure channels — no dispatch, no `agent.default` fallback, no partial side
effects. 0508 native-subagent eligibility applies to **`omit` only**, never explicit `inline`. The
unified table stays: role, executor name, bare binary name (shim), `auto`, or `inline`
(host-session-only).

**Why.** Explicit `inline` was silently ≡ omit → `agent.default` on headless surfaces, so an
inline request could execute in another session with zero signal — the debugging trap feature G5
removes. The stable greppable message (not a new exit code) carries attribution; exit-code taxonomy
is already crowded.

**Detail:** `04 §7.8`; `docs/design/agent-inline-host-session.md`; task 0565.

**Current reading:** ADR-087 supersedes the explicit-inline rejection and omit-only delegation distinction above. ADR-121 defines current session-pinned subprocess dispatch.

## ADR-048: `task record` Owns Done Walk and Run-Link

- **Status:** Accepted · **Date:** 2026-08-05 · **Task:** 0436 R4
- **Decision:** With a PASS verdict, `spur task record --transition done` walks `wip → testing → done` and creates the pipeline run-link atomically; non-PASS receives one guard denial.
- **Why:** The record step already proves pipeline provenance, so separate links and intermediate commands were redundant friction.
- **Detail:** `03 §12.2`; `04 §7.1`; task service and record tests.

## ADR-049: Per-Entry Custom Split Targets and Typed Forensic Tables

- **Status:** Accepted · **Date:** 2026-08-07
- **Decision:** Let custom split entries select `targetTable` while preserving bare-record compatibility; store normalized forensic data in typed `history_message` and `history_tool_call` tables using data-driven typed inserts, while retaining generic ETL tables.
- **Why:** One JSONL line must fan out to indexable cross-source message and tool-call records.
- **Detail:** importer split seam, DAO typed columns, schema SQL; feature E1.

## ADR-050: Continuous, Unbypassable Corpus Gates

- **Status:** Accepted · **Date:** 2026-08-07
- **Decision:** `--no-lifecycle` suppresses only lifecycle run records, never structural checks; `--force-done` waives only verdict checks. `corpus-check` validates every task/feature on `spur-check` against a two-sided baseline, and T10 requires same-change reconciliation when findings tighten.
- **Why:** Combined flags bypassed all guards, while one-time transition checks missed later rule drift; a stale-aware corpus sweep closes both gaps.
- **Detail:** task CLI backstop; corpus-check script; baseline; `99 §5 T10`.

  **Amendment (2026-08-21, task 0625):** The repository quality gate is deliberately split:
  `spur-check` is the fast per-task chain and excludes the corpus sweep; `spur-check-new` adds
  `spur task check --corpus`. Per-task lifecycle edges keep their structural guards, while an
  applied wrap-up feature transition runs `spur-check-new` once and reports its result before the
  transition action returns. This supersedes the phrase "on `spur-check`" above. The split keeps
  the measured corpus-sweep cost out of every task loop without leaving feature-level findings
  unobserved. **Detail:** `03 §12.5` and
  `docs/design/lifecycle-projection-integrity.md`.

  **Amendment (2026-08-21, task 0625 forced re-audit):** A multi-hop sync that lands an earlier
  hop and then fails a later guard is a changed feature state, even though no `{ applied: true }`
  result is returned. The service therefore refreshes the touched roster in `finally` after any
  landed hop, and wrap-up runs the corpus-aware gate on either an applied result or a non-zero sync
  exit. **Why:** `active → verifying` can persist before the strict `→ done` guard rejects — the
  exact A3 residue this decision must observe. **Detail:** `03 §12.5` and
  `docs/design/lifecycle-projection-integrity.md`.

**Current reading:** ADR-108 retires routine corpus sweeps and accepted-debt baselines, including the intermediate gate split above; ADR-119 owns feature-scoped checks.

## ADR-051: Public CLI Surface vs Internal spur-dev Tooling — Ownership and Consent Gate

- **Status:** Accepted · **Date:** 2026-08-10

**Decision.** The public Spur CLI serves end users; internal commands serve repository development.
New or changed public nouns/verbs require operator consent with design context. Prefer verbs
under existing nouns; add a noun only when no existing noun owns the action.

**Why / tradeoff.** Public commands are versioned user contracts. Keeping internal plumbing
separate limits public commitments while allowing repository tooling to evolve.

**Amendment (2026-08-10).** Corpus checking was placed under the existing task noun.
**Amendment (2026-08-16).** Consent also covers changes to observable output of existing verbs.
**Amendment (2026-08-20).** Extend placement to four owners: public CLI, internal command modules,
package-script compositions, and portable plugin scripts (ADR-065). *Current reading: portable
plugin scripts are retired; the fourth owner is plugin hook glue (ADR-130).*

**Amendment (2026-10-17) — every public command is exactly `spur <noun> <verb>`.** A verb is a
leaf: no command group below a verb (`spur <noun> <group> <verb>`), and no first operand that
selects among sub-operations with different argument grammars — that is a nested group in
disguise. A closed mode operand that shares one grammar is allowed (`spur task gate <wbs> <mode>`);
so are flags. A new action that does not fit an existing verb is a new verb under the owning noun
(hyphenated when needed, e.g. `migrate-anchors`), and its consent request names that shape.
The grandfathered violators are all resolved: `spur workflow inline <…>` was deleted rather than
migrated (ADR-140); task 1290 flattened `spur workflow commit-guard <start|stage|check>` to
`commit-guard-start|stage|check`, `spur agent dogfood <gate|validate-report>` to
`dogfood-gate|dogfood-validate-report`, `spur history anatomy <op>` to `anatomy-<op>`, and the
`task batch-plan task-children` mode (a different grammar) to `task batch-plan-children`, removing
each old spelling outright (no deprecation shims); and removed the hidden `builder pr <op>` alias. The hidden top-level `init|maintain|migrate|serve|status`
commands were depth-1 back-compat aliases of their noun verbs and an allowed shape. *Current reading:
task 1388 (feature A36) removed those aliases; `spur self <verb>` is the only spelling.* A named
operand (`spur self exec <action>`) and a closed single-grammar operand (`spur task wrapup <op>`) are allowed.
`apps/cli/tests/cli-depth-guard.test.ts` fails on any command, hidden or visible, at depth 3 or more. Why: two-level commands keep the
surface discoverable from `spur <noun> --help`, keep the `sp:spur-cli` parity inventory flat, and
stop internal plumbing from growing into public sub-trees — `workflow inline` gained eleven
sub-verbs before anyone reviewed it as a public surface.

**Consent provenance:** the 2026-08-20 A3 batch, 2026-08-21 feature-refresh breadth,
2026-08-26 doctor options, and 2026-08-27 workflow-show options are recorded in the
[surface governance contract](design/harness-surface-governance.md) and their linked tasks.
These applications do not create additional architectural decisions.

**Detail:** [harness surface governance](design/harness-surface-governance.md).

## ADR-052: Team-Scoped Board Composition with Separate Control and Message Planes

- **Status:** Superseded by ADR-116 · **Date:** 2026-08-11 · **Feature:** G3 · **Supersedes:** ADR-042
- **Decision:** Use `agent.team.<teamId>` as the v1 workspace context. Teams exclusively owns roster,
  process lifecycle, terminal I/O, and activity; Inbox owns durable messages only; the Workspace Board
  module composes team-scoped Teams, Inbox, and Tasks views. Add no workspace schema, service, API, or
  CLI noun in v1.
- **Why:** Team already owns the work folder and roster; a second workspace model and a second process
  viewer duplicate authority without a current requirement.
- **Detail:** `docs/design/workspace-design.md`;
  `docs/plans/2026-08-11-g3-team-inbox-workspace-boundary-brainstorm.md`; task 0197.

Full text moved to [docs/00_ADR-history.md#adr-052-team-scoped-board-composition-with-separate-control-and-message-planes](00_ADR-history.md#adr-052-team-scoped-board-composition-with-separate-control-and-message-planes).

## ADR-053: Parity Harness Diffs Agent-Facing Surfaces Against the Live Monorepo CLI

- **Status:** Accepted · **Date:** 2026-08-11 · **Feature:** I2 · **Amends:** ADR-038
- **Decision:** Extend the plugin parity harness to mechanically diff three agent-facing surfaces
  against the live monorepo CLI (`bun run apps/cli/src/index.ts <noun> --help` / `--json`): the
  `sp:spur-cli` facade inventories (noun routing table, Tier C exclusions, per-noun verb/flag
  references), the `sp:spur-dev` spine step-routing table, and the `AGENTS.md` noun table. The diff
  is bidirectional — documented-but-absent and live-but-undocumented are both findings — and drift
  fixes are evidence-driven from test failures.
- **Why:** Mechanical parity fixes today's drift and prevents tomorrow's, reusing the proven in-repo
  harness (ADR-038) instead of a new mechanism.
- **Detail:** `03 §15`; `docs/design/plugin-surface-parity.md`; feature I2.

**Amendment (2026-08-11, feature I2 design gate).** CLI-surface capture is `--help`-primary:
`<noun> --help` is the universal capture surface, and `--json` is used only where the noun actually
exposes a machine-readable inventory. Human `--help` parsing is a narrow adapter with fixtures and
explicit exclusions, not an assumed machine API. The harness extends the existing parity suite with
at most one shared CLI-surface helper and at most one new focused parity test; the pre-allocated
multi-file test layout is dropped.

**Why.** Not every noun exposes `--json`; assuming a machine-readable surface invents a contract the
CLI does not provide, and pre-allocating test files multiplies maintenance before any assertion is
proven.

**Detail:** `03 §15`; `docs/design/plugin-surface-parity.md` §3/§7.

## ADR-054: Facade/Spine Boundary Is Test-Asserted; SSOT Consolidation Rejected

- **Status:** Accepted · **Date:** 2026-08-11 · **Feature:** I2
- **Decision:** Keep the ownership split — `sp:spur-dev` (spine) owns lifecycle, `sp:spur-cli`
  (facade) owns the verb reference, the CLI is the validator — and assert it with parity tests that
  fail when the facade documents lifecycle steps or the spine documents verb inventories. Reject
  consolidating skill references into `docs/04_DESIGN.md` as the sole surface SSOT.
- **Why:** The facade exists precisely as the skill home for the CLI surface (ADR-028/038);
  consolidation rewrites a deliberately chosen structure for no drift benefit the parity harness
  does not already provide.
- **Detail:** `03 §15`; `docs/design/plugin-surface-parity.md`; feature I2.

**Amendment (2026-08-11, feature I2 design gate).** The boundary is defined by ownership, not by
absence: `sp:spur-cli` owns CLI noun/verb/flag semantics — including task and feature
status-transition verbs — while `sp:spur-dev` owns multi-step lifecycle orchestration. Parity tests
assert each surface documents its owned scope and fail on inversion; they do not assert the facade
contains no "lifecycle steps". Duplication assertions are limited to exact catalogs and structured
inventories, never arbitrary prose.

**Why.** Status-transition verbs are CLI semantics the facade must own, and prose-duplication
detection is not mechanically reliable.

**Detail:** `03 §15`; `docs/design/plugin-surface-parity.md` §5/§6.

## ADR-055: Separate Runtime Agent Execution from the `sp` Plugin Feature Root

- **Status:** Accepted · **Date:** 2026-08-11 · **Feature:** I
- **Decision:** Feature B owns runtime agent execution (`spur agent`, runner/doctor, processes,
  sessions, and executor selection). Feature I is the durable `sp` plugin root for skills,
  commands, subagents, hooks, `/sp:dev-*` orchestration, and CLI-reference parity. Feature H is
  frozen historical structure and receives no new children or tasks.
- **Why:** H already mixes runtime and plugin concerns. Extending it would preserve ambiguous
  ownership; a dedicated I root makes new work deterministic without rewriting completed history.
- **Detail:** `03 §15`; `docs/plans/2026-08-11-sp-plugin-feature-tree-restructure-map.md`.

## ADR-056: Enrich System Events at the Spur Catalog and Sink Boundary

- **Status:** Accepted · **Date:** 2026-08-12 · **Feature:** J5
- **Decision:** Keep upstream `@gobing-ai/ts-*` event maps domain-local; Spur wraps cataloged events
  at its shared tap/emitter boundary in a versioned actionable envelope carrying project, producer,
  correlation, presentation, and bounded redacted data. Existing trace JSON contracts may gain
  optional context fields but retain every existing field and meaning.
- **Why:** One Spur-owned projection makes every Board and CLI consumer consistent without coupling
  the generic upstream EventBus or duplicating policy across emit sites.
- **Detail:** `03 §16`; `docs/design/actionable-observability-context.md`; feature J5.

## ADR-057: Inter-Agent Coordination Is a Runtime-Mediated Control Plane

**Status:** Accepted · **Date:** 2026-08-12 · **Feature:** G4

**Decision.** Coding agents coordinate only through Spur’s two existing channels — durable `spur message` / `inbox_messages`, and the supervised process pipe. There is no third IPC transport, no agent-to-agent socket, no terminal scrape, and no keystroke injection. The Board is a client, not a wait or command authority. New verbs stay on `agent` / `message` (ADR-051).

**Why.** Copying multiplexer I/O would collapse ADR-052’s two planes and fight a harness that does not own PTYs.

**Detail:** `03 §17`; `docs/design/inter-agent-control-plane.md`; feature G4. Complements ADR-052 (does not change Board composition).

**Amendment (2026-09-14 · ADR-116 / task 0854):** The companion this ADR complemented — ADR-052,
team-scoped Board composition — is **superseded by ADR-116** (project-scoped fleets). This decision is
unaffected and is explicitly **retained** by ADR-116: agents still coordinate only through the durable
message plane and the supervised process pipe, and the Board is still a client rather than a wait or
command authority. The two planes it names survive as the Projects Conversation tab and the member
terminal (0841/0842); only their composition unit changed. Decision text above is unchanged.

**Amendment (2026-10-04 · fleet inbox redesign, A1):** Two clarifications, no new channel.
(1) Work is **dispatched** only on the message plane; the supervised pipe carries persistent-stdin
turns and output observation and is never an independent dispatch authority — in-process dispatch
that writes neither channel (the pre-redesign strategy/planner path) violates this decision.
(2) A cooperatively joined guest (ADR-121 amendment) may report lifecycle through `spur agent report`
and receive work through its own host's continuation hook (e.g. Claude Stop-block returning the next
inbox item): the agent *pulls* from the message plane; Spur still never writes its terminal.
Why: the 1069 dogfood failure came from a third, implicit path; guest delivery must not be misread as
injection. Alternatives rejected: herdr-style PTY transport (keystroke injection, unproven paste
boundaries); PID-attach (TIOCSTI disabled/restricted). Detail: [agent fleet inbox redesign](plans/2026-10-04-agent-fleet-inbox-redesign.md) §2.4.

## ADR-058: Tracked Transition Shims — Two-Sided Manifest Gate

- **Status:** Accepted · **Date:** 2026-08-13 · **Amends:** ADR-041, ADR-047 · **Feature:** B2
- **Decision:** Compatibility with the pre-role agent surface is accepted for the agent-role
  transition period — but only as a tracked shim. Every compatibility path carries a source
  comment marker `@transition-shim(<id>)` registered in `config/transition-shims.json` (required
  fields: id, owning WBS, file, what it keeps working, removal condition). The two-sided gate
  `bun run transition-shim-check`, wired inside `spur-check`, fails on any marker with no
  manifest entry **and** on any manifest entry whose marker is gone from source — the two
  reported distinctly. Emptying the manifest is the definition of the transition being complete;
  a removal condition must be objectively checkable against the repository.
- **Why:** Untracked shims become permanent compatibility debt, and a one-sided list rots into a
  silent suppression file — the same failure `corpus-check`'s two-sided baseline exists to end
  (ADR-050).
- **Detail:** `03 §18`; `04 §2.5`; `scripts/commands/transition-shim-check.ts`; task 0541;
  shims registered by 0536/0537/0538/0542.

**Current reading:** ADR-119 places this repo-wide check in `spur-check-feature`. The current helper is `scripts/commands/transition-shim-check.ts`; the original plugin path is retired.

## ADR-059: Run→Session Correlation Is the Provenance Authority

**Status:** Accepted · **Date:** 2026-08-14 · **Feature:** E6

**Decision.** Every DB-backed `spur agent run` records its run→session mapping in
`history_run_session` at the invoke boundary (exact; `observed` or `supplied`), and imported
history predating observation is correlated retroactively by time window (estimated;
`inferred`) — an `estimated` row never shadows an `exact` one, and zero/several candidates
write nothing rather than a guess. Session `provenance` (`spur-run` vs `ambient`) is derived
from that mapping; the cwd-substring `detectProvenance` heuristic is deleted upstream
(`@gobing-ai/ts-llm-jsonl-importer@0.4.33`).

**Why.** The heuristic guessed provenance from a path substring; the mapping observes or
infers it from the run that actually produced the session.

**Detail:** `03 §7`; `04 §3.1` (`history_run_session` row) and `spur agent run`; tasks 0557/0558/0559.

## ADR-060: Trace Cost Joins the Mapping to Typed Token Columns — Never Prices

**Status:** Accepted · **Date:** 2026-08-14 · **Feature:** E6

**Decision.** `spur workflow trace` cost attribution joins the `history_run_session` mapping to
`history_message`'s typed token columns, folding exact and estimated figures apart and never
summing them; the ETL `CostRecord` read path is retired on the read side. Tokens are reported,
never priced — no currency value is computed or emitted.

**Why.** Pricing is a consumer concern (0281/0284 never-fabricate); tokens are the measured
fact, and mixing observed with inferred figures hides the confidence of each.

**Detail:** `03 §7`; `04` `spur workflow trace`; task 0559.

## ADR-061: The Role→Tier SSOT Is Code in packages/config, Not the Plugin Markdown

**Status:** Superseded by ADR-078 · **Date:** 2026-08-16 · **Feature:** B3

Full text moved to [docs/00_ADR-history.md#adr-061-the-roletier-ssot-is-code-in-packagesconfig-not-the-plugin-markdown](00_ADR-history.md#adr-061-the-roletier-ssot-is-code-in-packagesconfig-not-the-plugin-markdown).

## ADR-062: Corpus Gates Verify Evidence Content, and Every Severity Is Ratcheted

**Status:** Accepted · **Date:** 2026-08-17 · **Amends:** ADR-050 · **Feature:** F91

**Decision (historical policy).** Check all configured task folders and ratchet both errors and
warnings against a two-sided, unique-key baseline. Evidence must name the requirement's subject,
not merely resolve a path; support explicit repository and external citation forms. Scenario
coverage respects declared task-versus-feature altitude.

**Why / tradeoff.** Path-only checks accepted unrelated evidence; unratcheted warnings hid defects.
The wider sweep exposed old debt but imposed a costly reconciliation burden.

**Later policy:** ADR-090 changed the ratchet, ADR-092 narrowed audit scope, and ADR-108 retired
accepted-debt snapshots. Evidence-subject and citation requirements remain independently owned.

**Detail:** [planning records](design/planning-record-contracts.md); ADR-050/090/092/108.

## ADR-063: A New Top-Level Feature Node Requires Operator Consent

**Status:** Accepted · **Date:** 2026-08-17 · **Complements:** ADR-051 · **Feature:** F91

**Decision.** Nest work under the feature owning its primary object. A new top-level root
requires operator consent and reasons for rejecting candidate parents. Child-count limits never
justify a new root; relocate misplaced work through the feature tool.

**Why / tradeoff.** Root IDs form the durable product map. Restricting root growth costs a placement
decision but prevents an agent's filing convenience from redefining product structure.

**Detail:** 04 §7.2; ADR-051.

## ADR-064: Pin the Implement Executor Per-Hop via `implementAgent`

**Status:** Accepted (design) · **Date:** 2026-08-18 · **Feature:** H1

**Legacy record — execution tuning.** Evaluate the existing implementAgent per-hop pin as the
latency lever; retain the capability floor and require a same-task comparison before adoption.
Raising timeouts or weakening gates does not address generation latency. Narrowing hop scope was
rejected as a non-bottleneck; review/verify parallelism was deferred as a separate FSM change.

**Why.** The measured runs were dominated by implement generation.

**Detail:** task 0588 Design owns measurements and alternatives; task-pipeline owns the pin.
This tuning approval is not precedent for new task-level ADRs.

## ADR-065: Align plugins/sp Scripts to the Superskill Entrypoint Contract

**Status:** Superseded by ADR-130 (2026-10-15, task 1213) · **Date:** 2026-08-19 · **Feature:** I

Full text moved to [docs/00_ADR-history.md#adr-065-align-pluginssp-scripts-to-the-superskill-entrypoint-contract](00_ADR-history.md#adr-065-align-pluginssp-scripts-to-the-superskill-entrypoint-contract).

## ADR-066: Cataloged System Events Use Exhaustive Server-Side Presenters

**Status:** Accepted · **Date:** 2026-08-19 · **Feature:** J9

**Decision.** Every cataloged System Event resolves through a typed, event-name-keyed server presenter that owns its authored description, retained fields, summary behavior, and explicit outcome derivation or unsupported classification; clients render the canonical result and do not interpret event payloads.

**Why.** One exhaustive event-specific authority prevents source-family defaults and client switches from drifting across persistence, SSE, history, table, and tooltip views.

**Detail:** `03 §16.1`; `docs/design/event-tracking.md` §11; `docs/design/actionable-observability-context.md` §System Event semantic presentation.

## ADR-067: Stored Event Facts Are Stable; Derived Presentation Reprojects on Read

**Status:** Accepted · **Date:** 2026-08-19 · **Amends:** ADR-056 · **Feature:** J9

**Decision.** A valid stored canonical v2 System Event keeps its persisted `data` and `context` unchanged, while history reads recompute only `presentation` through the current catalog presenter; no ledger row is rewritten.

**Why.** Stored facts are evidence, while summary, description, fields, outcome, and action are view policy that can improve without mutating that evidence.

**Detail:** `03 §16.1`; `docs/design/actionable-observability-context.md` §Projection paths.

## ADR-068: Missing Event Semantics Are Captured at the Producing Boundary

**Status:** Accepted · **Date:** 2026-08-19 · **Feature:** J9

**Decision.** Facts absent from bounded event data are added where they are known: planning mutations emit their section locus, workflow composition emits workflow and step identity, and the upstream queue-consumer contract emits its configured queue name; presenters and clients never infer or backfill absent facts.

**Why.** Reconstructing identity or outcome from unrelated configuration, job types, or event names would turn diagnostic presentation into a guess.

**Detail:** `03 §16.1`; `docs/design/event-tracking.md` §§6–7/11.

## ADR-069: Workflow YAML Orchestrates Owned Capabilities

**Status:** Accepted · **Date:** 2026-08-19 · **Feature:** D5

**Decision.** Workflow YAML orders capabilities. Deterministic behavior remains in existing
application/CLI modules or capability-specific built-ins; extensions own local policy and
agent.run remains the judgment boundary.

**Why.** Existing seams preserve one behavior owner without another workflow DSL.

**Amendment (2026-08-20).** Add measurable shell/non-slash-prompt composition advisories.
Findings recommend the existing ownership choices; they never change validation exit status,
block execution or enter the quality gate.
**Amendment (2026-08-21).** Freeze the shell threshold at more than five non-comment units;
prompt length determines severity, not whether a non-slash input is reported. Exact severity
bands and historical dispositions belong in the surface contract.
**Amendment (2026-09-05).** ADR-108 retires disposition snapshots and exact-mirroring machinery.
Measures and advisory-only behavior remain; live findings cannot be hidden by stored dispositions.
**Amendment (2026-09-10).** ADR-115 adds error-level caps above the advisory band and
extends the measures to shell guards and every `agent.run` input. Warn-level findings stay advisory;
an error-level finding fails `workflow validate` and the shared-workflow gate. No finding blocks a
run.

**Detail:** [workflow composition](design/workflow-composition-contract.md) and
[surface governance](design/harness-surface-governance.md).

## ADR-070: Workflow Progress Reprojects Persisted Execution Truth

**Status:** Accepted · **Date:** 2026-08-19 · **Feature:** D5

**Decision.** Workflow progress is a pure read projection of the resolved definition and existing
persisted run, phase, transition, action, and artifact rows; System Events only wake re-queries, and
bounded polling remains the convergence fallback.

**Why.** One replay authority avoids an event-derived progress store that can disagree after loss or restart.

**Detail:** `03 §21`; `docs/design/workflow-observability.md` §D5 detailed progress projection.

## ADR-071: Mutation After Verification Invalidates the Proof

**Status:** Superseded by ADR-140 (2026-10-19) · **Date:** 2026-08-19 · **Feature:** D5

Full text moved to [docs/00_ADR-history.md#adr-071-mutation-after-verification-invalidates-the-proof](00_ADR-history.md#adr-071-mutation-after-verification-invalidates-the-proof).

## ADR-072: One Canonical Pipeline per Lifecycle Boundary

**Status:** Accepted · **Date:** 2026-08-19 · **Feature:** D5 · **Amends:** ADR-029

**Decision.** Keep task execution, idea, docs, wrap-up, and integration-HEAD PR review as distinct
lifecycle workflows; absorb planning into the canonical idea/dev-plan path, and merge only a
proof-preserving task-pipeline2 delta into task-pipeline before deleting the duplicate.

**Why.** A single graph per lifecycle boundary removes semantic drift while preserving genuinely independent gates.

**Detail:** `03 §20.4`; `docs/design/workflow-composition-contract.md` §Target workflow inventory.

**Acceptance (2026-08-20, task 0606 R6).** Every runtime planning caller was already migrated by
task 0604 (waves D5-A…D5-P); nothing seeds or references `planning-pipeline.yaml`. On acceptance:
`config/workflows/planning-pipeline.yaml` is deleted, ADR-029 is amended to record the retirement,
and `RETIRED_PROJECT_SEEDS` in `packages/config/src/bundled-config.ts` (which excluded the retired
graph from init seeding) is removed as now-dead, together with the two tests asserting the exclusion.

## ADR-073: System Event Table Cells Project Human Identity

**Status:** Accepted · **Date:** 2026-08-19 · **Feature:** J91

**Legacy record.** Feature/UI/operational guidance retained for existing references;
its detailed contract belongs in the linked owner. It is not precedent for new task-level ADRs.

**Decision.** Observability System Events table columns display only human correlators; opaque event ids and remediation commands that embed those ids remain in the tooltip and expanded payload.

**Why.** Operators diagnose from the table; substituting UUIDs and trace commands for workflow, step, and action names hides the facts they need.

**Detail:** `03 §16.2`; `docs/design/system-events-human-table.md`.

## ADR-074: Coding-Agent Identity Is an Optional Presentation Projection

**Status:** Accepted · **Date:** 2026-08-19 · **Feature:** J91

**Legacy record.** Feature/UI/operational guidance retained for existing references;
its detailed contract belongs in the linked owner. It is not precedent for new task-level ADRs.

**Decision.** Coding-agent / executor identity is an optional `presentation.agent` string projected by the envelope from bounded payload facts in a fixed order; it is never `context.producer`, never inferred by the Board, and omitted when the event has no executor.

**Why.** Producer names the emitting package; the diagnostic question is which coding agent executed the request, and that fact already exists on agent-bearing payloads.

**Detail:** `03 §16.2`; `docs/design/system-events-human-table.md`.

## ADR-075: Wait and Message Stay Identity-Pinned — No Role Addressing

**Status:** Accepted · **Date:** 2026-08-20 · **Feature:** D6 · **Task:** 0609

**Decision (original).** Wait/message addressing remains concrete-spec based. Roles select
executors, not recipients; add role addressing only after a concrete caller demonstrates need.

**Why / tradeoff.** An occupant pin prevents wait/re-resolution races. Adding role lookup without
a caller would introduce zero/multiple-match ambiguity for no demonstrated benefit.

**Amendment (2026-08-26 · Task 0685).** Admit exact-one role/executor-name resolution to a spec ID.
Zero or multiple matches fail with candidates; no fan-out. Existing --to addressing remains.
**Amendment (2026-08-26 · Task 0685 verification correction).** Wait and send-with-wait snapshot
the existing occupant pin after resolution. Unwaited send queues to the resolved spec ID without
requiring a live occupant, matching the original --to path.

**Detail:** [inter-agent control plane](design/inter-agent-control-plane.md) §6; ADR-057.

## ADR-076: Retire the D5-N Promotion Bar — Delete task-pipeline2 Rather Than Promote It

**Status:** Accepted · **Date:** 2026-08-20 · **Feature:** D5 · **Task:** 0606 · **Amends:** ADR-072

**Decision.** The D5-N promotion bar is **retired as a gate**, and `config/workflows/task-pipeline2.yaml`
is **deleted rather than promoted**. `task-pipeline.yaml` remains the single canonical task pipeline.
`scripts/spur-dev.ts eval-pipeline` survives as a _measurement_ tool, invoked deliberately; it is no
longer a precondition for any transition, deletion, or feature closure.

**Why.**

- **The bar guarded a promotion nobody wants.** A static comparison of the two graphs
  (`extractResolvedWorkflowFacts`, 2026-08-20) shows pipeline2 declares **5** model queries to
  pipeline1's **4** — it _adds_ a `residual-sweep` model hop. The stated goal of the work was to make
  the pipeline faster. Promoting a graph with an extra LLM stage does not serve that goal.
- **The thing it blocked was a no-op deletion.** `task-pipeline2.yaml` has **zero live callers** —
  nothing in `config/`, `plugins/`, `apps/`, `packages/`, or `scripts/` invokes it. The only
  non-documentation references were its own `name:` field, its composition-baseline entry, and a
  prose proposal string. Deleting unreferenced code needs no performance evidence; the constitution's
  "delete, don't layer" rule already covers it.
- **The gate did not protect what it appeared to protect.** Changes to the _canonical_
  `task-pipeline.yaml` never went through the bar — the 2026-08-20 precheck-size fix landed without it.
  It gated a parallel file, not the pipeline that runs real work.
- **The instrument could not measure its own criterion.** `eval-pipeline` derives `tokenCost` from
  `action_runs.result_json`, where 44 of 1971 rows carry any token field — so every run reported
  `tokenCost: null`. The bar's "model-query count / cost" condition was unmeasurable in practice.
- **The wall-clock baseline was unrepresentative.** The 538 s I6 PASS baseline is the outlier: the only
  other full-depth run on record is 2053 s, and the 2026-08-20 runs measured 2023 s / 1985 s — all
  within 4 % of each other. A ±10 % band around 538 s was not a reachable target.
- **Cost of keeping it.** Four attempts over two days, each ~35 min × 2 pipelines of live model quota,
  never reaching a verdict. It blocked 0606 R1 → R3 → R4 → D5 closure → tasks 0607/0608 → feature D6.

**The safety rationale was already discharged.** ADR-071 made `residual-sweep` read-only and
snapshot-bracketed, so a post-PASS mutation cannot reach `record`. What the bar still guarded was
cost and parity, not a safety hole.

**How performance is measured instead.** From real execution, not a synthetic fixture. Every task run
through the pipeline already produces wall-clock, and `history_message` carries per-message
`input_tokens` / `output_tokens` / `cost_usd` for pi, claude, omp, and codex. Real runs are a larger
and more representative dataset than a one-R-item fixture, and they cost nothing extra.

**Evidence that would reopen this.** A concrete need to promote a parallel task-pipeline graph that
measurably _reduces_ model-query count or wall-clock against real-run history data. If that appears,
gate it on measured real-run data, not on a fixture bar.

**Detail:** ADR-071 (proof-state invariant), ADR-072 (one canonical pipeline per lifecycle boundary),
`docs/design/workflow-composition-contract.md`.

> **Amendment (2026-09-16 · feature D62):** the reopening condition above is met and is hereby made
> operable. A candidate graph change is **shadow-run against recorded real-run inputs** and is
> **promoted into the canonical definition or deleted** by a date named when the candidate is
> created. The verdict cites `agent.run` count and duration measured from run history, never a
> fixture bar. No unreferenced parallel definition may remain in `config/workflows/` past its named
> date — the shadow run is the comparison surface, a second standing YAML is not. This authorizes a
> bounded candidate, not a return to the `task-pipeline2` pattern ADR-076 deleted.

## ADR-077: Pin Beats Role — Explicit Executor Pins Win Routing; Roles Set the Tier Floor

- **Status:** Accepted · **Date:** 2026-08-20
- **Decision:** When an `agent.run` step (or CLI invocation) carries both an explicit executor pin
  and a declared role, the pin wins routing outright and the role sets only the capability floor the
  escalation ladder climbs from. A pinned executor is operator steering — an intentional override —
  while a role is a starting-tier default. Resolution never silently substitutes away from a pin.
- **Why:** Post-mortem (task 0622) surfaced doubt about which signal wins when pipelines declare
  `agent: ${vars.agent}` alongside `role:`. Both shipped behaviors are intentional and
  production-reachable; the precedence was implicit in code but nowhere written. All seven shipped
  pipelines follow this pattern (pin from vars, role as floor), so codifying it removes ambiguity
  without changing behavior.
- **Detail:** `packages/app/src/services/agent-service.ts` — pin handling and the comment that a pin
  bypasses role resolution (~:1202-1209), role attribution recorded under a pin (~:1240-1263), and
  role→starting-tier rationale (~:1285-1303). Tests:
  `packages/app/tests/services/agent-service.test.ts:2574` (declared-role escalation climbs the
  ladder) and `:2645` (pinned executor bypasses role routing).

## ADR-078: The Role→Tier SSOT Moves to the Config Layer; Code Keeps a Byte-Identical Fallback

**Status:** Accepted · **Date:** 2026-08-23 · **Supersedes:** ADR-061 · **Feature:** A4

**Decision.** The role→tier/stages table's single source of truth is the config layer: the
machine-wide `config/config.global.yaml` (0641 R4) carries the full base table, project
`.spur/config.yaml` applies per-field `agent.roles` overrides on top, and the merged object is
validated once at load (0640). `DEFAULT_AGENT_ROLES` in `packages/config/src/index.ts` is demoted
to a minimal hardcoded fallback, **byte-identical to the shipped global default** — all four roles
at their current tiers and stage sets. The fallback applies only when the merged config provides
no `agent.roles` table at all (no global file and no project file): the CF-safe core must resolve
roles with no filesystem access. A fallback that differed from the shipped default would turn a
missing config file into a silent behavior change — precisely the failure ADR-061 existed to
prevent — so byte-identity is the requirement, not a nicety.

**Why.** ADR-061 put the SSOT in code because, on 2026-08-16, "config-owned" meant "per-project
duplicated" — no machine-wide config file existed, so config ownership implied N copies drifting
apart. The operator ruled on 2026-08-23 to overturn on that premise change: A4's layered loader
(0640) supplies the machine-wide file, retiring the duplication argument. ADR-061's other reason
survives and constrains this design: a code default must exist for the no-filesystem case. Also
surviving from 061: the closed four-role vocabulary (`scribe`, `coder`, `reviewer`, `planner` —
0536; the inversion changes _where the table is read from_, never _how many roles exist_), the
per-field override semantics (re-tier/re-stage, never invent), `roles.md` remaining a projection
rather than a runtime input, and the deletion of the runtime markdown regex parse.

**Detail.** Blast radius: `packages/config/src/index.ts` (`AgentRoleSpec:158`,
`DEFAULT_AGENT_ROLES:173` demoted to fallback, `AgentRoleConfigSchema:221`, and the
`AgentConfigSchema.superRefine` role-key closure + executor/role namespace disjointness — unchanged,
now guarding the merged object whatever its provenance); `apps/cli/src/context.ts:49`
(`resolveAgentRoles` merges the config-sourced base with project overrides instead of the constant;
signature fate deferred to the implementation ticket); `plugins/sp/tests/roles.test.ts` R9 (`:310`)
retargets from "markdown ≡ constant" to three-way parity: `roles.md` ≡ `config/config.global.yaml`
table ≡ fallback constant (byte-identical). The gate does not retire — pointed only at the demoted
constant it would stop guarding the real SSOT. Layer merge per 0639's classification:
`agent.roles` object-deep-merge, `<role>.tier` scalar-replace, `<role>.stages` array-replace
(whole-set semantics; concat misroutes). Implementation task follows this ADR + the 0642 Solution
blast-radius table.
**Amendment (2026-08-24) — the fallback is explicit, never silent (feature A5 R7/R8).** The
composition root records role-table provenance (`config` when the merged config supplies
`agent.roles`, `fallback` otherwise) and threads it alongside the role map; `spur agent doctor`
reports when the byte-identical fallback is in effect (error-stream note in text mode, a
`rolesSource` field under `--json`). The fallback's content, applicability rule, and parity gate
are unchanged — what changes is that applying it is now observable. **Detail:**
`docs/design/universal-config-loading.md` §Role-fallback provenance.

## ADR-079: A Report Cache Stores Judgment, Never Evidence — the Deterministic Half Always Reruns

**Status:** Accepted · **Date:** 2026-08-24 · **Feature:** I8

**Decision.** A cached diagnostic report is reusable only for the model-authored half. Every
invocation reruns the deterministic half — `spur history analyze` over the live imported database —
and reuses the cached enrichment only when the freshly derived semantic artifact digest, the report
contract version, and the skill/workflow logic digests all match what the cached report recorded.
The cache is never validated from a filename, a modification time, or a `generated_at` field.

**Why.** A cache keyed on anything but re-derived evidence can present a stale conclusion as current
evidence, which is the one failure a diagnostic report cannot survive.

**Amendment (2026-08-25, task 0669).** Digest authority moved beside the type it canonicalizes:
`semanticArtifactDigest`, its canonicalization, and the ranked-versus-set classification now live in
`packages/domain/src/analytics/artifact-digest.ts` (`ARTIFACT_ARRAY_CLASSIFICATION` is derived from
the `HistoryArtifact` type; an unclassified array field fails `tsc`). The plugin script consumes a
generated committed copy (`plugins/sp/lib/artifact-digest.generated.mjs`, `bun run build:plugin-lib`)
so the ADR-065 twin keeps running under bare node with no monorepo dependency; digests are unchanged
(proven by fixture parity), so no published report's recorded `artifactDigest` is invalidated.

**Current reading:** script absorption (tasks 1005/1213) retired the plugin script, its `.mjs` twin
and the `build:plugin-lib` generated copy named above; the application core
(`packages/app/src/services/history-anatomy.ts`) imports the domain module in-process. Digest
authority and recorded `artifactDigest` values are unchanged.

**Detail:** `docs/design/history-anatomy.md` §Cache contract — identity tuple, frontmatter
provenance fields, provisional-versus-closed day semantics, and the invalidation matrix.

## ADR-080: A Bounded Ranking Is Never a Population Count

**Status:** Accepted · **Date:** 2026-08-24 · **Feature:** I8 · **Consent:** HA-S1, operator-approved 2026-08-24

**Decision.** Any analytics artifact that bounds a leaderboard must also carry the true population it
was drawn from and the applied depth, and every renderer must present the bounded list as "top N of
M". Where the true population is unavailable — an artifact written before the field existed — the
figure renders `not available`; a bounded array length is never substituted for a total.

**Why.** `render-forensics.ts:54` printed `bySession.length` as the total session count while
`analyze --top` bounds that array to 20, so any day with more than 20 sessions rendered a coverage
claim that was silently false.

**Detail:** `docs/design/history-anatomy.md` §HA-S1 — the additive artifact fields, the renderer
change, and the backward-compatibility rule for pre-addition artifacts.

## ADR-081: Board Module Shell Convention — One-Row Header, Append-Only Tabs, Density-First Full-Bleed

**Status:** Accepted · **Date:** 2026-08-24 · **Feature:** F72

**Amendment (2026-08-26).** The full-bleed rule now applies to the **board body only**; the
module **header** rides the shared centered `max-w-[1600px]` rail (History/Observability parity),
so the two modules' headers align at the same width while Tasks' lanes keep every available
pixel below. `index.test.tsx` pins this split: `max-w-[1600px]` appears only in the header, never
inside `[data-kanban-board]`.

**Amendment (2026-10-04 · ADR-133).** Module shell header icons MUST use the shared
`<ModuleIcon id={moduleId} size="lg" />` vector component rather than raw Unicode emojis or
ad-hoc SVGs. This guarantees shell/sidebar visual parity and eliminates missing/blank glyph
rendering caused by macOS sandboxing restrictions in the Electron desktop shell.

**Decision.** Every multi-view Board module composes a shell: a `<Module>Shell.tsx` owning a single
header row — icon + module name + live chip on the left, module-specific inline filters in the
middle, tab strip on the right — backed by an append-only `tabs.ts` contract
(`{ id, label, component }`; never reorder or rename, because the tab strip and any persisted UI
state key on `id`). The default module layout stays the centered `max-w-[1600px]` column (History,
Observability); a density-first module whose primary canvas is a multi-lane board MAY go full-bleed,
with header and body sharing one horizontal padding so lanes align under the header — Tasks is the
first full-bleed instance. A module embedded inside another module (Workspace ⊃ Tasks) keeps a
headerless export rendering pure content; the shell is the route component, and header affordances
(filters, primary actions) belong to the module route, not the embed. Header-owned state (phase,
lane visibility) reaches the board as optional controlled props with uncontrolled in-board defaults.

**Why.** History (0626) and Observability (J92) already implement this shell by example; F72 is the
third adopter and the first to diverge on width. An unrecorded divergence is exactly the drift the
constitution's conflict rule forbids, and the next module refactor needs the convention, the width
rule, and the embed rule written down once rather than re-derived per module.

**Amendment (2026-12-19 · A86, tasks 1624–1628).** Append-only/never-rename protects `id`s that
persisted UI state keys on. Settings records the one exception in root `DESIGN.md` § Append-only
tabs: its strip now reads General · Status · Config · Decisions · Agents · Workflows, and `general`
opens the new General tab while the former config view moves to `config`. Settings persists no tab
state, so the URL is the only migration surface (`RETIRED_ROUTES` and in-repo links audited
instead); a new `system` id was rejected because it contradicted the operator ask. Detail:
`docs/design/board-settings-tabview.md` §3.1.

**Detail:** `docs/design/tasks-module-shell-parity.md` — header anatomy, combined-input parse rule,
tab contract, controlled-prop seam, and card enrichment shapes; mechanism placement in
`docs/03_ARCHITECTURE.md` §14.5.

## ADR-082: Merged Config Loads Once at the Composition Root — the Only App-Config Source

**Status:** Accepted · **Date:** 2026-08-24 · **Feature:** A5

**Decision.** Every Spur process loads app config exactly once at its composition root via the
merged `loadSpurConfig` (global defaults + project override, validated once — 0640) and threads
the resulting `SpurConfig` through the dispatch/service context. ts-infra's `runNodeApplication`
retains only the project-shaped `bootstrap` section; `appRt.appConfig` is never read, every
per-slice `loadSpurConfig` call outside the two composition roots (CLI `main()`, server startup)
is deleted, and no ts-infra multi-file layering API is built — that remains a possible later
evolution, not a prerequisite. A config-load failure at the composition root emits a single
`--json` error envelope naming the failing layer.

**Why.** The CLI composition root validated the merged config and then discarded it, feeding
dispatch from ts-infra's single-file load — so one process held two config truths and the entire
global layer went invisible whenever a project config existed (`spur agent doctor coder` failing
against 15 globally defined executors, reproduced 2026-08-24).

**Detail:** `docs/03_ARCHITECTURE.md` §1.2.1 (mechanism + invariants);
`docs/design/universal-config-loading.md` (context shapes, consumer rewiring table, `--json`
error-envelope codes, regression-test matrix).

**Current reading:** ADR-111/121 availability updates require composition-root reload callbacks at long-lived dispatch boundaries. One loader remains authoritative; “once” describes initial wiring, not a ban on those reloads.

## ADR-083: The Anchor-Citation Class Is a Dated Legacy Set — Frozen Pending F91's Matcher Decision

**Status:** Superseded by ADR-090 (2026-08-27) · **Date:** 2026-08-25 · **Feature:** F61

Full text moved to [docs/00_ADR-history.md#adr-083-the-anchor-citation-class-is-a-dated-legacy-set--frozen-pending-f91s-matcher-decision](00_ADR-history.md#adr-083-the-anchor-citation-class-is-a-dated-legacy-set--frozen-pending-f91s-matcher-decision).

## ADR-084: Environment-Improvement Lens Projects Into Existing Report Owners

**Status:** Accepted · **Date:** 2026-08-26 · **Feature:** I9

**Decision.** Harvest vendor `vendors/misc/retro` as one plugin-level environment-improvement mapping projected into `sp:dogfood-testing` report §6 and `sp:history-anatomy` report section 9. Do not add a third analysis skill, `/sp:dev-retro`, or a public CLI noun. History-anatomy's closed category vocabulary stays frozen — retro names occupy `<signal>` or owner-surface only. The mapping is the single category table and carries the implementer-versus-reviewer placement rule.

**Why.** The harvestable value is a compact taxonomy plus a placement rule; a third skill would overlap two live report contracts and fail ADR-016's command test.

**Detail:** `docs/03_ARCHITECTURE.md` §22; `docs/design/environment-improvement-lens.md`.

**Amendment (2026-08-27 · ADR-089):** The prohibition remains on a standalone retro/lens command
that duplicates the two report owners. `/sp:dev-review-session` is a distinct current-context
review surface: it reviews the active conversation, uses this lens only to place supported
improvement proposals, and performs no imported-history analysis.

## ADR-085: Environment Remediations Remain Operator Proposals

**Status:** Accepted · **Date:** 2026-08-26 · **Feature:** I9

**Decision.** Environment-lens remediations are operator proposals only. Dogfood fix-mode must not `Edit`/`Write` `AGENTS.md`, skills, rules, or other environment sources for an environment-tagged finding. History-anatomy already forbids applied changes; I9 does not add a second mutation source.

**Why.** Retro suggests environment changes; mixing those into dogfood fix-mode would mutate harness files on the same path that repairs the testee.

**Detail:** `docs/03_ARCHITECTURE.md` §22; `docs/design/environment-improvement-lens.md`.

**Amendment (2026-08-27 · ADR-089):** `sp:session-review` inherits present-don't-apply for process
and environment improvements. Its complete report is read-only: no source/doc edit, corpus write,
workflow launch, or indexed-context append.

**Current reading:** ADR-089 as amended permits explicit session-review triage fixes and task filing. Its default remains read-only; the environment-lens proposal boundary otherwise remains.

## ADR-086: Materialized Agent Instances Are Runtime State, Not Committed Spec Files

**Status:** Accepted · **Date:** 2026-08-26 · **Task:** 0685

**Decision.** Agent-team state is a three-layer taxonomy:

1. **Capability catalog** (`agent.roles`, `agent.executors` in `.spur/config.yaml`) is _config_ —
   hand-authored and committed. It defines what CAN run.
2. **Team rosters** (`agent.team.<id>.members`) are _config_ — declared intent for what SHOULD run,
   committed with the project.
3. **Materialized agent instances** (deterministic `<teamId>-<memberKey>` ids, executor bindings,
   resolved Layer-1 roles) are _runtime state_: after the `0026_spur_cli_agent_instances` cutover
   they are rows written by the composition root (`team up`) into the project's CLI database.
   Today they are the files under `.spur/agents/`, which are untracked scratch (`.gitignore`
   `.spur/agents/*`, 0685 R3) — never a source of truth and never committed shapes. The read shape
   is frozen ahead of the cutover in `AgentInstance` / `AgentInstanceStore` (`packages/domain`, 0685
   R2); the migration DDL stays a reserved draft until its writer exists. No `0026_*.sql` is
   registered before then.

`~/.config/spur/projects.json` is rejected as the instance home for three reasons (task 0685):
(1) wrong granularity — it is the cross-project machine registry (`{name,path,port}` only), while
instances are per-project and scoped to that project's composition root and DB; (2) conflation —
adding per-team mutable instance rows to a schema-versioned, advisory-locked pointer file turns one
process's lock artifact into another's config SSOT; (3) transactional needs — instance writes join
team-state mutations (occupancy, inbox) the project SQLite DB already owns atomically, which a JSON
pointer file cannot provide.

Untracked generated specs also imply the demo-story fix: an example roster ships as the commented-in
`agent.team.demo` block in `.spur/config.yaml`, not as tracked spec files.

**Amendment (2026-09-14 · ADR-116 / task 0854):** The three-layer taxonomy and the runtime-state
decision above are **unchanged**; only the roster layer's carrier moved. Layer 2 is now a project
**fleet** declared in `<projectPath>/.spur/fleet.json` (`FleetDeclarationSchema`, task 0835) and
resolved by `FleetService` — the composition root materializes it with
`FleetService.materialize(projectPath)` at `spur serve` start, not with `team up`. The demo example is
the fleet shape now (`config/config.example.yaml`), not an `agent.team.demo` block.

The legacy `agent.team.<id>.members` key is still **live**, not merely parseable: it selects
**autostart** members at serve boot (`apps/server/src/serve.ts` unions `agent.team.*`'s `autostart`
with `SPUR_TEAM_AUTOSTART`), while the fleet schema deliberately carries no autostart field. The key is
accepted (`misplacedGlobalKeys` reports rather than rejects it) and the `spur team` noun is deprecated
with every verb moved to its owning noun (0848, shim `team-noun-retired`). Removing the key and the
noun is the cutover commit's work, not this amendment's.

**Note (2026-09-14):** the G64 cutover removed the `spur team` noun and its `team-noun-retired` shim;
removing the `agent.team` key follows with the fleet-in-config feature.

**Note (2026-09-15 · G65 / task 0861):** the `agent.team` key is **removed**. Task 0857 deleted the
schema, the loader merge rule, the `misplacedGlobalKeys` branch and the serve autostart path it fed,
and added a load-time guard: a config that still carries the block fails the load naming the file and
`agent.fleet` in `<project>/.spur/config.yaml` as the replacement — nothing is silently stripped or
read from the retired key. The roster layer itself (layer 2 of the three-layer taxonomy above) is
unchanged; only its carrier moved, first to `.spur/fleet.json` (0835) and then into the project config
section below.

**Amendment (2026-08-26 · Task 0685 verification correction):** The capability catalog
(`agent.roles`, `agent.executors`, `agent.default`) stays machine-global in
`~/.config/spur/config.yaml`; `.spur/config.yaml` owns the project roster and optional project
overrides through the merged loader. The blanket scratch rule cannot inspect YAML tags, so
hand-authored specs remain opt-in trackable with `git add -f`; only `spur:generated` specs are
runtime state by contract. Detail: `docs/03_ARCHITECTURE.md` §17 and `docs/04_DESIGN.md` §2.1/§3.1.

**Current reading:** ADR-116 as amended makes project `agent.fleet` the current roster carrier. The `.spur/fleet.json` and `agent.team` descriptions above record earlier stages, not supported configuration.

**Amendment (2026-10-04 · fleet inbox redesign, A3) — layer 3 carriers superseded:** Layers 1–2 are
unchanged. Layer 3 is resolved at runtime from `agent.fleet` plus occupancy rows; the reserved
`AgentInstance`/`AgentInstanceStore` read shape and the `agent_instances` table are deleted and
`.spur/agents/*` spec files are no longer generated. Why: the writer never arrived (zero callers), and a
second carrier duplicated `agent.fleet` and produced the member-local-id mismatch; deriving instances
keeps the "never a source of truth" premise above without any carrier. Alternative rejected: shipping
the instance-row writer (persists data fully derivable from config + occupancy). Detail: [agent fleet inbox redesign](plans/2026-10-04-agent-fleet-inbox-redesign.md) §2.3 D3.

## ADR-087: `--agent inline` Is One Honest Selector — Default Inline, Substitution Over Rejection

**Status:** Accepted · **Date:** 2026-08-26 · **Task:** 0687

**Decision.** Three changes collapse the G5 (0565) frozen-rejection contract and the 0508
omit-only carve-out into plain selector semantics:

1. **Inline is the default.** `resolveAgent` resolves omitted `--agent` as `'inline'`
   (`agent-service.ts`); omitted and explicit `inline` are indistinguishable downstream.
2. **Native-subagent eligibility is resolution-shaped, not flag-shaped.** Task-0508 eligibility
   condition 1 now reads "resolved selector is inline" on the two interactive full-pipeline
   surfaces instead of "`--agent` omitted with an explicit-inline zero-dispatch carve-out"
   (`inline-pipeline-driver.md`).
3. **Headless surfaces substitute instead of rejecting.** `AGENT_INLINE_HEADLESS_MESSAGE` is
   deleted together with its validation gate in `validateAgentSelector`, its workflow wrapper in
   `AgentRunActionRunner.execute`, and the re-export. An `inline` request reaching
   `AgentService.resolveAgent` resolves through the tier chain exactly like `auto` and emits one
   stderr warning naming the substitute (`--agent inline requested on a headless surface (no host
session); resolved <executor> — substituted tier resolution`). No exit-code change, no
   `agent.default` normalization at call sites — substitution lives only where resolution happens.

**Why.** The frozen rejection was honest about the surface mismatch but violated one-flag-one-
meaning: scripts propagating the new default got exit 2 from `spur agent run` for requesting the
same selection an interactive session honors. A warn-and-resolve fallback keeps dispatches alive,
stays auditable (the warning names role/tier provenance), and removes the last conditional branch
from the selector so `inline` has exactly one behavior everywhere: in-session when a session
exists, tier-substituted when it does not. Pinned verbatim tests were updated in the same change;
the exit-2 envelope shape remains untouched for genuine resolution failures.

**Retired by this ADR.** Both rejection contracts are dead ends a future reader must not
resurrect: ADR-046's workflow-specific rejection of `--agent inline` (already superseded by
ADR-047, restated here so no surviving reference implies it still binds) and the ADR-047 G5
amendment's frozen `AGENT_INLINE_HEADLESS_MESSAGE` hard error (task 0565). The debugging-trap
motive behind both is satisfied by the mandatory substitution warning, not by refusal.

**Detail:** `docs/04_DESIGN.md` §2.1/§3.2 (selector table, agent.run flow);
`docs/design/agent-inline-host-session.md` (G5 history, superseded); task 0687.

## ADR-088: The Anchor-Subject Gate Is a Warning Signal, Not an Error Verdict

**Status:** Accepted · **Date:** 2026-08-27 · **Task:** 0688

**Decision.** The dogfood `L4.anchor-subject-mismatch: error` severity override
(`.spur/config.yaml` `tasks.severity`) is removed; the check runs at its default warning severity
and reconciles two-sided in the corpus ratchet. Supersedes the promotion intent recorded in the
2026-08-18 wave (task 0583 R6) and the 2026-08-25 frozen-set note (task 0670, ADR-083), which
conditioned promotion on "the qualification migration is APPLIED and this residue is worked down".

**Why.** Task 0688 (feature F91) fixed the matcher the promotion was waiting for: citations now
match against the anchor's cited lines plus an ±20-line window (`ANCHOR_WINDOW_LINES = 20`), and
row subject tokens exclude every backticked anchor in the row, so multi-anchor rows stop
self-reporting. Measured effect (R5 before/after sweep, `.spur/run/0688-{before,after}.json`):
corpus observed mismatch findings 2015 → 982 (−51%); sections pinned at the 5-finding cap
304 → 124; ADR-083 probe 2 measured new-code mismatches 42 → 10. The migration is applied and the
residue halved — but the remaining 982 are frozen legacy drift with no repair campaign. Promoting
to error now would mint ~840 dated error entries for drift the corpus has explicitly declined to
repair, converting a live drift signal into permanent ratchet debt — the exact anti-pattern the
baseline constitution warns against. A warning reconciles two-sided (new or vanished warning keys
still fail `task check --corpus`), so demotion costs loudness at task transitions, not gate force.

**Consequences.** (1) All 435 error-severity baseline entries staled under the new matcher and
were re-keyed at warning severity; 115 no longer reproduce at all. (2) `L3.testing-coverage` is
retired — bunfig.toml machine-enforces 90/90 coverage on every `bun run test`, so the
human-obligation check is redundant double-keeping; its 54 baseline entries are removed.
(3) Replacing it, `L3.status-claim-contradiction` (error) fires when a Requirements checkbox
contradicts a done/open status claim in the same sentence-ish clause of Solution/Testing prose;
ambiguity is silent by construction, and its measured residue (32 legacy findings, the eb93dfdaa
class) is baselined as a dated set. (4) 04_DESIGN §2.1 and
`docs/design/lifecycle-projection-integrity.md` §2 carry the widened-window tokenization contract.

**Detail:** task 0688; feature F91; `config/corpus-baseline.json` note § 2026-08-27.

**Current reading:** ADR-090 retires this reconciliation practice and status-claim matcher; ADR-108 retires accepted-debt snapshots. The severity ruling is retained.

## ADR-089: Active Session Review Is Inline and Separate from Imported-History Forensics

**Status:** Accepted · **Date:** 2026-08-27

**Decision.** Ship `/sp:dev-review-session` as a thin wrapper over `sp:session-review`. The skill
reviews the active host conversation, emits a compact read-only report, and never launches a
workflow, delegates to another agent, imports history, compares a baseline, publishes a cache, or
mutates source, docs, memory, or corpus state. `/sp:dev-find-issue` remains the daily/ad-hoc
imported-history surface.

**Amendment 2026-09-22 (task 0913) — documented `--triage` exception.** The absolute read-only
wording above predates the shipped `--triage` mode. Report-only remains the default; the explicit
exception is bounded to exactly two mutation classes — pure-doc / one-to-two-line direct fixes
re-verified inline, and one triage task created through the CLI-gated corpus surface — while
workflow launch, delegation, history import, baseline comparison, and indexed-context appends
stay prohibited. This records the already-shipped surface; it does not reopen the decision.

**Amendment 2026-09-26 — triage files one or more tasks.** The second mutation class widens from
one triage task to one or more implement-ready tasks sized per cohesive unit, sharing
`/sp:dev-review --triage`'s filing rule. A single task mixing unrelated findings could not be
handed to one implementing agent without re-splitting. The class boundary (CLI-gated task creation
only) and every prohibition above are unchanged.

**Why.** Immediate wrap-up and historical forensics have different evidence, latency, and output
contracts; combining them would unfreeze history-anatomy's two-mode and twelve-section contracts.

**Detail:** `docs/design/session-review.md`; `docs/04_DESIGN.md` §6.

## ADR-090: The Corpus Gate Goes Single-Sided on New Findings — Dated Residue Retires with Its Wave

**Status:** Accepted · **Date:** 2026-08-27 · **Task:** 0691 · **Feature:** F94 (absorbs F96)

**Decision (intermediate policy).** Replace dated per-entry debt with a generated previous-sweep
snapshot: new findings fail; vanished entries do not. This amends ADR-050/062, supersedes
ADR-083's dated set and ADR-088's reconciliation practice, and preserves its severity ruling.
Delete the F96 prose-proximity status-claim matcher rather than tune its false positives.

**Why / tradeoff.** Snapshot regeneration removes manual ledger churn and its corruption risk.
It loses per-entry diagnoses and can conceal a narrowed matcher; snapshot diffs and policy-change
audits were the chosen mitigation. Class collapse retained the failure mode; an advisory-only
sweep was rejected at this stage. Operator approved the composed snapshot/single-sided option
on 2026-08-27 in task 0691 R2.

**Later policy:** ADR-093 limited pass waivers; ADR-092 narrowed sweep scope; ADR-108 removed
accepted-debt snapshots and made unsuppressed audits explicit. This entry's snapshot mechanism
is historical, not current policy.

**Detail:** [essential workflow checks](design/essential-workflow-checks.md); ADR-108.

## ADR-091: The CLI `--json` Surface Adopts the Contracts Envelope Behind an Opt-In `--json-envelope` Flag

**Status:** Accepted · **Date:** 2026-08-27 · **Task:** 0693 · **Feature:** F95

**Decision.** Adopt the existing contracts envelope through one opt-in --json-envelope seam;
the flag takes precedence over SPUR_JSON_ENVELOPE=1. Keep the raw default during migration and
preserve command payloads, exit codes and human output. CLI-local error codes map to INTERNAL_ERROR
with details.cliCode; no new shared error code without a demonstrated consumer.

**Why / tradeoff.** One existing wire contract removes divergent CLI envelopes. Opt-in adoption
avoids an immediate breaking change but temporarily retains two output modes. Immediate default
replacement, a CLI-local envelope, the different ts-utils envelope and per-call-site wrapping
were rejected. Artifact-backed raw outputs keep their documented exceptions.

**Approval provenance:** operator approval recorded 2026-08-27 in task 0693 R3/Q&A.
Default flipping remains separate work after a documented migration window.

**Amendment 2026-08-27 (task 0697) — the envelope seam moves to packages/app.** Share the helpers
from the application layer and re-export them through CLI output. Service emitters cannot import
the CLI without creating a cycle. Contracts remain DTO-only; duplicating helpers or adding a new
package would introduce another owner. The raw default and public options remain unchanged.

**Amendment 2026-12-03 (task 1525, feature F951, consent JE) — close the migration window.**
Raw `--json` is the permanent default. `--json-envelope` and `SPUR_JSON_ENVELOPE=1` keep working
where declared today. MCP `sp_*` tools are the typed agent interface. New verbs do not declare
`--json-envelope` (enforced by the frozen `ENVELOPE_VERBS` inventory guard).

**Detail:** [data/output contracts](design/data-output-contracts.md), 04 §4.1.

## ADR-092: The Corpus Sweep Scopes to Open Work — Archived Folders Are Read-Only History

**Status:** Accepted · **Date:** 2026-08-28 · **Task:** 0700 · **Amends:** ADR-062 §1, ADR-050

**Decision.** Explicit corpus audits derive findings from the active task folder only, including
its freshly terminal records. Archived folders remain resolvable for identity, feature and
dependency references but are not re-derived as findings. No check or severity changes here.

**Why / tradeoff.** Archived closed work dominated recurring findings without an active repair
consumer. Folder scope reduces that burden while retaining checks on newly completed records;
archival evidence remains readable rather than continuously re-audited.

**Later policy:** ADR-108 retires the snapshot/waiver mechanism and preserves explicit,
unsuppressed audits. Ordinary changes check affected records.

**Detail:** [essential workflow checks](design/essential-workflow-checks.md); ADR-062/108.

## ADR-093: Gate-Waiver Baselines Are Temporary Debt Registers

**Status:** Accepted (design) · **Date:** 2026-08-29

**Decision.** A committed baseline that changes a current gate result from FAIL to PASS may waive
only pre-existing findings and only temporarily. It must name its bounded scope, owner, review date,
and objective remediation or removal condition; new findings fail closed, and regeneration cannot
silently roll waivers forward. Reference snapshots that only detect drift or measure regressions are
not waivers.

**Why.** A permanent or self-renewing waiver silently redefines failure as success and destroys the
sensor's value.

**Detail:** `03 §23`; ADR-058 (temporary compatibility manifest). ADR-108 retired the corpus
snapshot application; this entry does not authorize recreating it.

## ADR-094: Constrained Agent Stages Require Host-Enforced Capability Attestation

**Status:** Accepted (design) · **Date:** 2026-08-29

**Decision.** Spur continues to delegate sandbox enforcement to installed agents, but a constrained
stage must declare required filesystem, network, process, and external-mutation capabilities; the
resolved executor must attest host enforcement before dispatch, and unknown or unavailable is a
hard refusal.

**Why.** Delegating sandbox ownership does not prove that a selected executor enforces the stage's
constraints.

**Detail:** `03 §24`; task 0706; ADR-012.

**Clarification (task 0754).** ADR-102 refines capability-attestation enforcement; it does not supersede the host-enforcement principle.

## ADR-095: Runtime Budgets Use Measured Usage; Unknown Is Never Zero

**Status:** Accepted (design) · **Date:** 2026-08-29

**Decision.** Agent actions may declare wall-clock, token, and cost limits; Spur enforces them from
typed measured usage at supported safe boundaries and fails a required but unmeasurable budget.
Offline pipeline baselines remain regression sensors, not runtime limits.

**Why.** Retrospective totals and nullable baselines cannot bound an active autonomous run.

**Detail:** `03 §24`; task 0707; ADR-060/076.

## ADR-096: Safety Trip Wires Reuse Existing Fail-Closed Workflow Boundaries

**Status:** Accepted (design) · **Date:** 2026-08-29

**Decision.** A closed deterministic catalog maps retry exhaustion, budget or capability failure,
proof invalidation, and bounded-output overflow to existing workflow failure transitions and bounded
events at safe boundaries; no model judge, policy DSL, or second controller participates.

**Why.** Operational signals are useful controls only when they deterministically stop unsafe
continuation.

**Detail:** `03 §24`; task 0708; ADR-035/056.

## ADR-097: Review and Verification Are Context-Independent by Construction

**Status:** Accepted (design) · **Date:** 2026-08-29

**Decision.** Built-in review and final verification run in fresh sessions with recorded executor
provenance; P0/P1 work also requires an executor distinct from implementation, failing closed when
no eligible independent executor exists.

**Why.** A nominal reviewer that inherits implementation context can repeat the same assumptions
instead of independently testing them.

**Detail:** `03 §24`; task 0710; ADR-026/047.

## ADR-098: Escalation Packets Project Existing Evidence

**Status:** Accepted (design) · **Date:** 2026-08-29

**Decision.** A blocked or failed run emits one versioned, bounded, redacted JSON escalation packet
that references existing task, run, proof, artifact, budget, capability, and event evidence and
states the exact operator decision required; it copies no logs and adds no persistence plane.

**Why.** Evidence already exists, but fragmented evidence is not an actionable handoff.

**Detail:** `03 §24`; task 0709; ADR-044/056.

**Clarification (task 0754).** Dry-run probes do not emit escalation packets.

## ADR-099: Checkpoints and Indexed Context Are Freshness-Bound Derived State

**Status:** Accepted (design) · **Date:** 2026-08-29

**Decision.** Checkpoints and indexed-context artifacts carry schema, owner, source commit/digest,
time, state, next action, and artifact references; resume validates freshness, and cleanup removes
only expired, unreferenced, regenerable state within its confined owner path.

**Why.** Derived memory without freshness and retention rules becomes a stale competing authority.

**Detail:** `03 §24`; task 0711; ADR-044/079.

**Clarification (task 0754).** Freshness is checked again at resume against version and definition changes.

## ADR-100: Verified-Outcome Metrics Require Digest-Bound PASS Evidence

**Status:** Accepted (design) · **Date:** 2026-08-29

**Decision.** A verified result is a done task with a PASS verdict bound to the final proof digest;
force-done, synthetic, missing, mismatched, or invalidated verdicts do not count. Correction and cost
metrics derive from existing records and report missing attribution as null with coverage.

**Why.** Activity and token volume do not measure harness reliability; verified outcomes do.

**Detail:** `03 §24`; task 0712; ADR-071.

**Clarification (task 0754).** Completion requires the certifying run’s current proof binding; missing or stale binding is refused.

**Current reading (ADR-140):** `verifiedOutcome` and its task proof-digest chain are retired for new
completions. Historical analytics may still read legacy proof artifacts; current completion evidence
is the tree-hash gate receipt plus the review verdict.

## ADR-101: History Refresh Uses Process Isolation and Database Single-Flight

**Status:** Accepted · **Date:** 2026-08-29

**Decision.** Every queued history refresh runs the existing `spur history daily` pipeline in a
child process, and one database constraint admits at most one pending-or-processing
`history.refresh` job per project.

**Why.** The existing CLI and queue seams provide event-loop isolation and cross-process exclusion
without adding another worker runtime or coordination plane.

**Detail:** `03 §7`; `docs/design/history-refresh-process-isolation.md`; feature E31.

## ADR-102: Constrained Agent Stages Attest Executor Capabilities Before Spawn

**Status:** Accepted (design) · **Date:** 2026-08-29

**Decision.** Workflow `agent.run` stages may declare `requiresCapabilities` (closed axis vocabulary
`fsRead|fsWrite|networkEgress|processSpawn|externalMutationApproval`; levels `available|enforced`),
and executors attest `executionCapabilities` in agent config. Dispatch resolves the target executor
and compares requirements against the attestation BEFORE spawning, re-checking on each escalation
hop; an unsatisfied or unknown/unattested axis fails closed (exit 2) with an axis-by-axis
diagnostic. Routing attribution records a bounded, redacted per-axis evidence payload.

**Why.** Unattended high-risk stages (e.g. `implement`/`test-fix` under the auto profile) mutate the
working tree and spawn processes; dispatching them to an executor whose sandboxing is unknown or
too weak risks unbounded mutation. Tier alone is not a capability signal (R8). Missing data resolves
to `unknown`, never permissive.

**Detail:** task 0706; `04 Design §agent-capability-attestation`.

## ADR-103: History Rollups Refresh Incrementally by Bucket Under a Refresh Watermark

**Status:** Accepted (design) · **Date:** 2026-09-03

**Decision.** Incrementally refresh rollups from an imported-at watermark by atomically
rederiving touched buckets. Track per-table watermark/range/definition version separately from
turn completeness. Persist tool identity on fact rows and avoid read-path full-table aggregation;
the History transport contract stays unchanged.

**Why / tradeoff.** Refresh cost should follow imported delta rather than corpus size. Correct
bucket replacement requires explicit progress/version metadata instead of a full rebuild.

**Detail:** [incremental materialization](design/history-incremental-materialization.md); ADR-101.

## ADR-104: The History Schema Has One DDL Authority — Spur's Migration Ledger

**Status:** Accepted (design) · **Date:** 2026-09-03

**Decision.** Within Spur, its migration ledger is the single DDL authority and ordering.
Importer SQL remains usable standalone but enters Spur only as a versioned migration step.
Keep core facts, raw landing tables and derived marts distinct.

**Why / tradeoff.** Split DDL execution lets released importer changes diverge from existing
databases. A single ledger requires coordinated migration adoption instead of implicit upstream DDL.

**Detail:** [incremental materialization](design/history-incremental-materialization.md) §9; ADR-103.

## ADR-105: History Schema Ownership Splits on Three Axes — Table, Column, Index

**Status:** Accepted (design) · **Date:** 2026-09-03

**Decision.** Assign history schema ownership by element: table DDL to its owning layer,
fact columns to the value producer, and indexes to the query consumer. Keep the existing packages.

**Why / tradeoff.** Producer facts and consumer indexes need different knowledge; a single
table-owner rule misplaces one of them. The split requires an enforced schema compatibility contract.

**Detail:** [incremental materialization](design/history-incremental-materialization.md); ADR-104/103.

## ADR-106: History Aggregates Store One Additive Measure Vector and No Derived Ratios

**Status:** Accepted (design) · **Date:** 2026-09-03

**Decision.** KPI aggregates store a shared additive measure vector: counts, token sums,
duration sums and duration samples. Derive ratios/means on read, retain denominators and keep
attributed measures distinct. Cache reads and writes remain separate measures; writes are not
cache hits. Do not change the transport contract.

**Why / tradeoff.** Additive values compose across buckets; stored ratios do not. Read projections
must compute derived metrics consistently from the retained sums and sample counts.

**Detail:** [incremental materialization](design/history-incremental-materialization.md) §12.

## ADR-107: Proportional Workflow Routing on Surrounding Pilots

**Status:** Accepted · **Date:** 2026-09-04 · **Feature:** D9 · **Task:** 0758

**Decision.** Workflow proportional routing uses a closed route table with mutually exhaustive predicates:
missing, unknown, or conflicting evidence always selects the safety path (default); complete and
consistent evidence selects the fast path. The immutable safety floor (proof-bracket guards,
budget fail-closed dispatch, reviewer/executor independence, run-id confinement) holds on every
route, including the fast path. Every route writes a bounded machine-readable reason to
`.spur/run/<runId>-route-reason.txt` and appends to `.spur/memory/<workflow>-routes.log`. Routing is
isolated per workflow definition, independently revertable, and exercises identical routes
across unversioned and versioned definition forms.

**Why.** Proportional routing allows bounded tasks to avoid unnecessary model or verification
overhead without compromising the deterministic safety floor. Piloting on `wrapup-pipeline` and
`task-lifecycle` proves the closed route table on real callers before migrating `task-pipeline`.

**Detail:** `packages/app/tests/fixtures/proportional-route-table.ts` (test-only scaffold; moved out of `config/` in task 1173 — config keeps declarative data only); `docs/plans/2026-09-02-d8-proportional-workflow-upgrade-strategy.md` §4; task 0758.

**Amendment (2026-09-04 — D9 Option B closure, task 0764).** The failed re-measure selects the
feature's complete Option B branch: `task-lifecycle` proportional routing is reverted because its
one-edge-per-pair transition API made the pilot unsafe; the wrapup route table and task-pipeline
migration remain installed but unreachable by default. A workflow's fast path may be activated only
after a source-local re-measure shows at least five real terminal runs and at least 80%
`mappedRuns / terminalRuns` coverage for that workflow. Activation-dependent real-run evidence is
not applicable while Option B holds; the failed measurement remains recorded rather than forced
green.

**Why.** The frozen coverage bar failed, so safety requires closure without manufacturing fast-path
runs solely to satisfy the rollout branch.

**Detail:** feature D9 `## Notes`; tasks 0757–0759 and 0764.

## ADR-108: Essential Workflow Gates and Explicit Corpus Audits

**Status:** Accepted · **Date:** 2026-09-05 · **Feature:** D61

**Decision.** Preserve essential integrity/evidence checks at affected write/completion
boundaries. Make corpus checks explicit audits; retire accepted-debt snapshots, regenerators and
exact composition mirrors. Keep plan/version/progress behavior in existing owners.

**Why.** Behavioral evidence and truthful progress are more useful than repeated document sweeps
and self-maintaining acceptance snapshots.

**Migration:** supersedes routine sweep/snapshot policies in ADR-050/062/090/092, their ADR-093
waiver application and the exact-mirroring portion of ADR-069. ADR-107's safety closure and
activation evidence bar remain unchanged.

**Correction (2026-09-06, operator clarification).** Removing the opt-in audit was an incorrect
implementation, not the accepted decision. Retain visible, unsuppressed audits; ordinary task
and wrap-up gates check affected inputs. No replacement snapshot or policy DSL.

**Detail:** [essential workflow checks](design/essential-workflow-checks.md).

## Amendments (task 0754, D8 Decision 8 closure)

Historical implementation sweep; delivery evidence remains in task 0754. The architectural
clarifications are retained with ADR-094/098/099/100/102; retired baseline receipts have no
current policy authority. This heading remains for existing references.

## ADR-109: Task Creation Prepares Specifications by Default

- **Status:** Accepted · **Date:** 2026-09-06 · **Feature:** F21 · **Amends:** ADR-020
- **Decision:** Default task CLI creation invokes the existing ready-preparation competency, with an explicit capture opt-out. Shared task writers remain deterministic; host planning prepares content inline and avoids a second model pass. Structural validity, specification readiness and execution prerequisites remain distinct.
- **Why:** A newly created task should not require a separate manual refinement action, and shared writers must not acquire hidden agent execution.
- **Detail:** `03 §12.4`; [task creation surface](design/task-creation-readiness.md).

## ADR-110: System-Event Ingestion Is Catalog-Open, Presentation Stays Cataloged

- **Status:** Accepted (design) · **Date:** 2026-09-07 · **Feature:** J31
- **Decision:** Both `system_events` persistence paths (server tap, CLI emitter) persist every emitted event name, synthesizing a generic catalog entry for names absent from `BASE_CATALOG` (derived prefix, generic renderer, default tier, standard redaction, per-prefix quota bound at the persist site (the resolver enumerates catalog prefixes only)). The catalog stops being an ingestion gate and remains the presentation/promotion layer: cataloged names keep their presenters, tiers, and payload policies.
- **Why:** Catalog-closed ingestion silently drops any event nobody registered — including upstream ts-libs emissions (e.g. ts-infra `db.*`) and future drift — making the observability board incomplete by construction. The ts-infra EventBus has no wildcard subscription, so the catch-all intercepts at the emit seam (idempotent `emit` wrap at the tap/ledger attach points) rather than subscribing.
- **Detail:** [observabilities module polish](design/observabilities-module-polish.md). Accepted limitation: uncataloged events are history-visible on refresh, not live-streamed, until ts-infra grows an `onAny`/wildcard seam (upstream follow-up).

## ADR-111: Quota-Driven Config Updates Survive Event-History Retention

**Status:** Accepted · **Date:** 2026-09-07 · **Feature:** B5

**Decision.** Deliver quota-driven executor configuration updates through a durable latest-observation
record per project/executor; retain YAML as the execution-availability authority.

**Why.** A prunable observability ledger cannot guarantee delivery of a pending configuration update.

**Detail:** [executor availability](design/executor-availability.md); `03 §25`.

## ADR-112: Execution Deadlines Are Upstream Policy; Unlimited Jobs Retain Renewable Ownership

**Status:** Accepted (design) · **Date:** 2026-09-08 · **Feature:** A21

**Decision.** Scheduler and queue execution limits share an upstream `ts-infra` contract; process-tree
termination stays in `ts-runtime` and cooperative import cancellation stays in the importer. Spur
supplies application defaults and compatibility translation. Omission inherits, explicit `null`
disables the execution deadline, and positive integers bound it. Queue ownership expires independently
of execution duration and is renewed/fenced per attempt; cancellation settlement precedes retry.

**Why.** Shared cancellation and ownership semantics benefit all consumers and prevent unlimited
execution from becoming duplicate execution after a visibility interval. This binds scheduler,
history, and queue persistence consumers while preserving ADR-004's published-package boundary.

**Detail:** `03 §26`; [execution deadline design](design/execution-deadlines.md).

## ADR-113: Workflow Layers (Project, Registered, Shared) Back Both Listing and Resolution

**Status:** Accepted (design) · **Date:** 2026-09-10 · **Feature:** I21

**Decision.** Workflow definitions come from three layer kinds in fixed precedence: `project`
(`<cwd>/.spur/workflows`, always present even when missing), `registered` (each extra
`workflows.paths` folder, in config order) and `shared` (the installed package's
`config/workflows`). One application function computes the ordered layers; `spur workflow list`
scans them and bare-name resolution probes them in the same order. The workflow-layer value
`bundled` becomes `shared`, and readers map a legacy persisted `bundled` to `shared`. The seeded
global workflow copy and the old `global` list mirror are not layers. Rule layers are unchanged.

**Why.** `list` labeled the installed package `project`, never showed the real project folder, and
read `workflows.paths`, which resolution ignored, so what `list` showed was not what ran. One layer
function removes that divergence and gives agents a truthful catalog to select from. This refines
ADR-015's tier order for workflows.

**Detail:** `03 §6.4`; [spur artifact evolution](design/spur-artifact-evolution.md) §1;
[CLI contracts](design/cli-contracts.md) (`workflow list`, `workflow show`).

## ADR-114: Spur Artifact Skills — Composer Applies, Doctor Proposes, expert-spur Stays a Corpus Agent

**Status:** Accepted (design) · **Date:** 2026-09-10 · **Feature:** I21

**Decision.** Two cross-noun skills join the ADR-054 split. `sp:spur-composer` selects, composes,
tunes and promotes tasks, features, rules, workflows and agent specs, and applies accepted
proposals through `spur` verbs. `sp:spur-doctor` evaluates those artifacts from CLI evidence,
reflects over history only through `sp:history-anatomy` findings, and returns proposals; it writes
nothing. `sp:spur-cli` keeps verbs and per-noun procedures, which both skills link rather than
copy. `sp:expert-spur` binds the three skills and runs one bounded campaign per dispatch. It never
drives the lifecycle, batches, recurring loops or coordination, which belong to `sp:super-planner`
or a workflow, and it never uses `spur team` or `spur agent loop`.

**Why.** Composition and evaluation cut across every noun, so per-noun references scatter them.
Splitting propose from apply keeps evaluation read-only and puts every write behind operator
acceptance. Keeping loops out of expert-spur preserves the four-agent split (R56) that routing
accuracy depends on.

**Detail:** `03 §15`; [spur artifact evolution](design/spur-artifact-evolution.md) §2–§8.

## ADR-115: Workflow Composition Budgets — Hard Authoring Caps and Cache-Window Step Boundaries

**Status:** Accepted · **Date:** 2026-09-10 · **Feature:** I21

**Decision.** ADR-069's composition measures gain an error tier above the advisory band. A `shell`
state action over 10 logical commands or 800 characters, a shell transition guard over 5 logical
commands, and an `agent.run` `input` over 1000 characters, slash-led or not, are error-level
findings. Error-level findings fail `spur workflow validate` and a shared-workflow gate in
`spur-check`, so they stop authoring and promotion but never a run. Model steps stay few: every
shared workflow with a model query has a `pipeline-budgets` entry, and adjacent model steps merge
unless a gate, a HITL state or an independence boundary separates them. Step boundaries follow the
provider cache window: long deterministic work stays out of `agent.run`, and `sp:spur-doctor` judges
step duration, idle gaps and cache hits from trace evidence. A cap can be lowered freely; raising
one needs an amendment to this ADR.

**Why.** The advisory did not move the catalog: on 2026-09-10, 27 of 84 shared shell programs
exceeded 10 logical commands or 800 characters, and slash-led prompts escaped the length check.
Enforcing at authoring time pushes logic into owned capabilities without breaking the workflows
adopting projects already run. Provider caches expire on idle time and refresh on every hit, so
cutting steps under five minutes would add model queries and cold prefixes without saving cache.
The misses come from idle gaps: in 30 days of local history, 99.1% of Claude requests arrived
within five minutes of the previous one, and requests after an idle gap of over an hour wrote 33
times the cache of those within five minutes.

**Detail:** [surface governance](design/harness-surface-governance.md) §1 (measures, tiers,
posture); [workflow composition](design/workflow-composition-contract.md#composition-budgets-adr-115)
(rules); [spur artifact evolution](design/spur-artifact-evolution.md) §10 (doctor evidence);
[CLI contracts](design/cli-contracts.md) (`workflow validate`).

**Current reading:** ADR-119 moves shared-catalogue checks into the feature-scoped gate; the authoring caps and validation behavior remain unchanged.

## ADR-116: Project-Scoped Fleet Composition Replaces Team-Scoped Board Composition

- **Status:** Accepted · **Date:** 2026-09-14 · **Feature:** G6 · **Supersedes:** ADR-052 (and ADR-042 via it)
- **Decision:** A project — one worktree path — is the composition unit. Its agent roster is a
  **fleet** declared in `<projectPath>/.spur/fleet.json` (task 0835) and resolved by `FleetService`;
  the Projects Board module owns Conversation, Agents, and Work; `agent.team.<teamId>` and the
  Workspace / Inbox / Teams modules are retired. Spec ids stay the mailbox identity and occupant
  address, preserved verbatim across conversion.
- **Why:** `agent.team.<teamId>` made the roster a config-global keyed by a name the project does not
  own, so two teams could claim one worktree and a project had no single roster. Keying on the
  worktree path removes the ambiguity and makes the fleet addressable from the project registry that
  already exists (ADR-037).
- **Retains:** ADR-037 (project registry), ADR-057 (control-plane boundary), ADR-022 (task lifecycle).
- **Detail:** `docs/plans/2026-09-11-project-agent-fleet-brainstorm.md`;
  `docs/design/project-switcher.md` § fleet; features G61–G64.

> **Amendment (2026-09-15 · G65 / tasks 0856–0861):** The fleet declaration moves from
> `<projectPath>/.spur/fleet.json` into the project config section
> `agent.fleet { enabled, strategy, orchestrator, members }` (project layer only). `agent.team` is
> removed. `enabled` gates serve materialization and autostart; `strategy` is reconciled into
> `project_strategy` at serve start. Retired carriers fail loudly; none is read. The Projects module's
> tabs are Conversation / Agents / **Processes** — the Work tab was dropped on 2026-09-14. The runtime
> vocabulary follows the decision: `/api/processes` and `/api/agents/:id/start|stop` replace the
> `/api/team/*` routes, `task.assigned` replaces `team.member.assigned`, the duplicate
> `team.member.started|stopped` pair is deleted rather than renamed, and `TeamService` splits into
> `AgentCoordinationService` plus the fleet service's roster projection. Detail:
> [fleet declaration system design](design/fleet-config-declaration.md) (Accepted 2026-09-15).

**Current reading:** the 2026-09-15 amendment is the current carrier. A project's roster is the
`agent.fleet` section of its merged config; `enabled` gates fleet resolution and autostart; the
fleet's agent instances are **derived** from that declaration plus occupancy and are never stored —
`.spur/agents/` holds hand-authored specs only, and the retired team-mode design is superseded and
delinked from `04_DESIGN` (ADR-086 A3, G72 R2 2026-10-05). The `.spur/fleet.json` and `agent.team`
descriptions above record earlier stages, not supported configuration.

> **Amendment (2026-12-15 · G762 peer setup):** The roster stays a project fact; **where a peer lives
> is a machine fact**. A remote member may name its card address by variable — `a2aEnv: <VAR>` — with
> the value in each host's `~/.config/spur/.env` (ADR-120) beside its `authEnv` credential. A host
> without the variable sees the member disabled, with the variable named, instead of a load error,
> so the tracked config never carries one machine's LAN address. `agent.fleet` remains project-only;
> reaching a peer through an edge proxy (Cloudflare Access, VPN) is deployment, not Spur's concern.

## ADR-117: Trace Emission Is an Obligation of Every Execution Surface, Not of the Engine

- **Status:** Accepted · **Date:** 2026-09-16 · **Feature:** D62 · **Amends:** ADR-047
- **Decision:** The structured action trace — an `action_runs` row per executed action and one
  start/finish `system_events` pair per action boundary, both carrying the dispatching `run_id` — is
  owed by **whichever surface executes the action**, engine subprocess or inline host-session driver
  alike. A run's observability is a property of the run, not of who drove it. The inline driver's
  `.spur/run/<run-id>.log` becomes a human convenience, not the record of truth. One action boundary
  gets exactly one start name and one finish name; the `workflow.action.start`/`.started` and
  `.done`/`.finished` aliases collapse. Emission is best-effort **at the boundary only**: a
  persistence failure is recorded and never changes the run's outcome or wedges the run.
- **Why:** ADR-047 moved the default surface for `/sp:dev-run`, `/sp:dev-idea` and `/sp:dev-plan`
  inline but left the emission obligation with the engine, so the observability layer already built
  in `packages/app/src/workflow/` observes the minority of real work. Measured on 2026-09-16 against
  this checkout's `.spur/spur.db`: **1,011 of ~1,400 run rows carry zero `action_runs`**, including
  every one of `task-lifecycle`'s 564 runs and `feature-lifecycle`'s 136 — the two highest-volume run
  producers in the database. 276 of 443 `agent.invoke.start` events carry a NULL `run_id`, so agent
  cost cannot be attributed to the run that paid it. The gap is not a reporting nicety: it made a
  first-pass reading of this same data conclude that five workflows had no traffic when two of them
  are load-bearing. A trace that omits the default surface produces confidently wrong decisions.
- **Retains:** ADR-047 (control inversion — the inline driver stays the default surface; only its
  emission obligation changes).
- **Detail:** [workflow execution economy](design/workflow-execution-economy.md) §2.

- **Amendment (2026-09-17, task 0879):** the `system_events` retention half of this decision is
  **out of scope**: `action_runs` plus run-row closure already satisfy the decision's observability
  intent, and no consumer reads `system_events` for the inline surface today. Revisit only when a
  consumer exists.

- **Current reading (2026-10-19):** ADR-140 (Accepted, implemented by D65) keeps the obligation
  but leaves one executing surface — the engine — so the inline driver's emission duty and its
  `workflow inline` bookkeeping verbs are retired (task 1242).

## ADR-118: A Violated Stage Contract Is a Distinct Outcome From an Executor Failure

- **Status:** Accepted · **Date:** 2026-09-16 · **Feature:** D62
- **Decision:** An `agent.run` stage's declared post-conditions (`answerFile`, `expectFile`,
  `requireDiff`, verdict parseability) are a **contract**, and violating it is a third stage outcome —
  `contract-violation` — distinct from success and from executor failure. The trace and the run log
  name the violated contract and the observed value. A definition may route `contract-violation` to a
  dedicated repair edge; that repair path **must not** re-dispatch the full stage on its first
  attempt. Executor failure keeps its existing retry semantics.
- **Why:** `agent.run` is **96% of machine time** (4,173 min over 723 actions) against `shell`'s 3.3%
  (141 min over 1,425 actions), so stage economics are the only lever with leverage. Within it,
  `implement` fails **83 of 180 runs (46%) after paying 9.9 min each** — roughly 780 min of
  recoverable model time — and sampled payloads split those failures into two populations that the
  current single `ok: false` collapses: `exitCode: 3` executor errors, and `exitCode: 0` with
  `ok: false`, a clean agent exit that missed its own post-condition. Today both cost an identical
  full re-dispatch. Only the second population is cheaply repairable, and it cannot be routed until
  it is named.
- **Alternatives rejected:** merging adjacent `agent.run` stages — fewer, larger stages raise the
  price of each failure without changing the failure rate; adding intermediate FSM states — a finer
  graph changes when a failure is observed, not what it costs.
- **Detail:** [workflow execution economy](design/workflow-execution-economy.md) §3.

## ADR-119: Check Scope Must Match Change Scope — Repo-Wide Gates Are Feature-Scoped, Not Per-Task

- **Status:** Accepted · **Date:** 2026-09-16 · **Feature:** D62
- **Decision:** A validation gate runs at the scope of the invariant it protects. **Task-local**
  checks — does this diff compile, do its own tests pass, does the task carry its required sections —
  stay in the per-task pipeline. **Repo-wide** checks — corpus consistency, traceability, contract
  baselines, doc sync, catalogue-level rule sweeps — move out of the per-task pipeline into a single
  feature-scoped verification pass that runs once per feature, after its tasks land. A per-task
  pipeline may not host a check that can fail for a reason the current task did not cause.
- **Why:** a repo-wide invariant checked once per task is checked N times per feature and can fail on
  a sibling task's work, which charges the current task's model budget for someone else's defect. The
  measured direct saving is modest and honest — the gate-shaped shell nodes in `task-pipeline` cost
  ~55 s per task (`test` 19.1 s, `test-recheck` 35.3 s, `precheck` 0.5 s) against `implement`'s 594 s,
  about 9% of per-task wall clock. The load-bearing saving is the model rework those cross-scope
  failures trigger: `resolve-scope` fails 43%, `doc-sync` 35%, `verify` 21%. Consolidation also
  concentrates the expensive checks where they can be run once, in parallel, against a settled tree.
- **Consequence:** the per-task pipeline gets cheaper and more local; the feature-scoped pass becomes
  deliberately the slow one, and a feature is not done until it passes. *(Amended 2026-10-17 by
  ADR-142: the pass is no longer a workflow of its own — it is `spur feature verify`, run from
  `feature-lifecycle`'s `verifying` onEnter. The scope rule, the once-per-feature cadence and the
  not-done-until-PASS boundary are unchanged; only the carrier is.)*
- **Retains:** ADR-072 (one canonical pipeline per lifecycle boundary — the feature-scoped pass owns
  a boundary no existing pipeline owns, rather than duplicating one).
- **Detail:** [workflow execution economy](design/workflow-execution-economy.md) §4.

**Amendment (2026-10-13 · task 1196) — a feature PASS carries a derived confidence level, and the
completion boundary reads it.** *Superseded 2026-10-16 by the ADR-138 amendment (task 1221): the
receipt `confidence`/`confidenceBasis`/`confidenceAcknowledged` triple, the `confidence` and
`ackLowConfidence` vars, the `--confidence`/`--ack-low-confidence` flags and the
`unacknowledged-low-confidence` rejection are removed; legacy receipts parse with those keys ignored.
Kept below as history only.* The feature-scoped pass recorded a bound PASS/FAIL receipt and
nothing about how much that PASS can be trusted, so `verifying → done` treated a run of the selected
definition's own check set exactly like a run of a caller `--cmd` override that checked something
else. Task-pipeline has refused that silent equivalence since 1068 (a verify answer carries
`Confidence: HIGH|MEDIUM|LOW`, and both completion boundaries refuse LOW or absent unless the run was
launched with `ackLowConfidence=true`); the feature boundary now carries the same contract.

- **Decision:** a receipt records `confidence` (`HIGH`/`MEDIUM`/`LOW`) plus `confidenceBasis`
  (non-empty) and, only when the operator acknowledged one, `confidenceAcknowledged`. The level is
  **derived from what the pass measured**, never asserted by a model: the selected definition's own
  command exiting 0 with an unchanged proof-input digest is `HIGH`; the same clean pass under a
  caller `--cmd` override is `MEDIUM` (real evidence, but it certifies a different check set than
  the definition declares); anything else is `LOW`. Workflow vars `confidence` (explicit declaration,
  named `operator-declared …` in the basis) and `ackLowConfidence` (the acknowledgement) steer it.
  Validation gains a ninth, last-checked rejection `unacknowledged-low-confidence`: a PASS whose
  level is neither HIGH nor MEDIUM is refused unless the receipt records the acknowledgement.
- **Why refuse rather than warn:** a level nobody reads is what it replaced. The task boundary
  already proved the shape works (a LOW certification is a real operator decision, not a silent
  downgrade), and the feature pass is the slow gate whose green result everything else leans on.
- **Why the level is derived, not declared:** the pass already measures exactly the three facts a
  level needs (which command ran, its exit status, whether the checked inputs moved). A declared-only
  level would put a human attestation where a measurement exists, and would make every automated
  lifecycle entry hand-supply a value it cannot know.
- **Consequence (deliberate, one-time):** a receipt written before this field exists is refused at
  its next `verifying → done`, and the repair is one re-run of the pass — no date-keyed cutoff is
  added. Unlike the verdict-artifact rule (ADR-131's disposable plane, hundreds of historical
  artifacts) there is one receipt per feature run, so refuse-and-re-run is cheaper and more honest
  than an exemption that would keep unlevelled PASSes certifying indefinitely.
- **Retains:** ADR-119's scope rule (the check stays feature-scoped and the boundary owns it),
  ADR-108 (no corpus-wide backfill), ADR-118 (a contract violation routes to a named outcome).
- **Detail:** [workflow execution economy](design/workflow-execution-economy.md) § Feature verification
  receipt — v1 service contract (fields, derivation, and the nine ordered rejection reasons).
- **Correction (2026-10-16, session review):** the sentence above describing the TASK boundary is
  stale. F511 (task 1207, 2026-10-14) retired the task pipeline's asserted `Confidence:` line, its
  `confidence` check row and its `ackLowConfidence` escape hatch, so the task boundary no longer
  carries a confidence value and no longer refuses LOW or absent — it gates on proof digests and
  findings dispositioning instead. The DERIVED feature-receipt family this amendment defines is
  unaffected and is now the only confidence a completion boundary reads. Do not re-add the asserted
  line on the strength of the sentence above.

**Current reading (2026-11-13):** the task-side correction above is also historical. ADR-140 retired
the task proof-digest chain, and the ADR-138 amendment retired findings-disposition scans. The task
boundary is now a green gate receipt for the tree plus one reviewer verdict.

## ADR-120: Environment Variables Are a Restricted External Surface Behind the ts-utils Gateway

- **Status:** Accepted · **Date:** 2026-09-16
- **Decision:** Treat environment variables as a managed external surface, not a free config plane.
  A new variable is added **only** when a real external contract requires one — the deployment plane
  (`DATABASE_URL`, `PORT`, `HOST`, `NODE_ENV`, CORS), host-tool / parent→child process contracts set
  by tooling, or CI invocation contracts — and the reason is recorded where the variable is defined.
  Design-time and development-time options are **constants in source**; runtime options belong in the
  **spur project config** (`.spur/config.yaml`, `bootstrap.options`) or the **spur global config
  file**, resolved by the single loader (ADR-027) — never in the process environment. Every access
  **MUST** go through the `@gobing-ai/ts-utils` utility functions (`getEnvVar` / `getEnvVars` /
  `setEnvVar` / `removeEnvVar`), re-exported via `@gobing-ai/spur-config`; direct `process.env` /
  `Bun.env` access is forbidden everywhere else. Raw access is confined to two gateway zones:
  `packages/config/src/**` (the sole application owner) and the dependency-free plugin mirror
  `plugins/sp/lib/env.ts`. The user-settable set is documented in `.env.example`.
- **Why:** Environment access bypasses types, layering, and test isolation, and unmanaged growth
  turns the process environment into a shadow config plane that races the canonical config files and
  leaks into spawned children. A hard gateway with a single owner makes the surface auditable — one
  rule (`env-var-hygiene`, error severity, zero exclusions) fails any read outside the zones — while
  ts-utils ownership keeps the gateway identical across Spur and every ts-libs consumer.
- **Consequence:** knobs migrate from env to config/constants as their need changes (e.g. the 0902
  timeout family moved from `SPUR_*_TIMEOUT_MS` to `bootstrap.options`), tool-set contracts stay
  documented but unset by hand, and `.env.example` carries only genuinely user-settable variables.
- **Retains:** ADR-027 (one loader owns config resolution); ADR-091 (the `SPUR_JSON_ENVELOPE`
  flag+env contract remains a sanctioned process contract); ADR-112 (deadlines are upstream config
  policy, not env).
- **Detail:** upstream ts-libs `packages/utils/src/env.ts` (gateway); `packages/config/src` (re-export);
  `config/rules/boundary/env-var-hygiene.yaml`; `.env.example`.
- **Amendment (2026-12-08, machine-wide env file):** the user-settable set gains one sanctioned file
  source — `~/.config/spur/.env`, next to `config.yaml` and templated from `.env.example`. It is read
  once at CLI boot (`loadGlobalEnvFile` in `packages/app`, called from `apps/cli` `runCli`) before any
  config load, so the LaunchAgent gateway, `spur mcp --gateway` and every spawned project serve or
  agent see the same values. This adds no access path: values still land in the process environment
  and are read only through the ts-utils gateway, and precedence stays dotenv-standard — an existing
  process variable (explicit `export`, project `./.env`, a LaunchAgent key) wins, the file fills the
  gaps. `NODE_ENV=test` skips the file so the suite never reads an operator's machine settings. The
  file holds deployment wiring (gateway port, MCP/A2A tokens, allow-lists), not runtime options,
  which stay in `bootstrap.options`.

**Current enforcement:** `config/rules/boundary/env-var-hygiene.yaml` permits raw environment access only in the standalone plugin mirror. Application config re-exports the upstream gateway; it is not a raw-access exemption.

## ADR-121: Coding Agents Stay Headless; Dispatch Is Session-Pinned Per Run, Not One-Shot Per Stage

- **Status:** Accepted · **Date:** 2026-09-17
- **Decision:** Spur drives coding agents only through their headless surfaces (`-p` / `exec` one-shot,
  and long-lived stdin-fed processes where an agent supports multi-turn input). Interactive TTY/PTY
  sessions are not a dispatch surface. Within headless, the unit of dispatch becomes the **run**, not
  the stage: a pipeline run resolves one executor per role once (precheck), pins it, and reuses that
  executor's session across the stages a declared per-stage policy allows (coder-role stages reuse;
  reviewer/verify stages are fresh unless declared otherwise). Agent capabilities that decide the
  warmest available mode (`resumeById`, `sessionDir`, `persistentStdin`, `structuredOutput`) are
  declared by the runner per agent and read by Spur, never hard-coded per agent name. Executor
  availability becomes a lifecycle with **ownership** (`operator | quota | probe`): automatic writers
  may recover what automation disabled and never what the operator disabled; availability changes may
  target the global config layer; the only proactive producer is an explicit run-once command scheduled
  outside `spur serve`.
- **Why:** Measured cost sits in per-stage cold subprocesses (`agent.run` = 96% of machine time), not
  in resolution; the ladder degrades monotonically because B5 has no recovery and no global writer;
  fleet members are one-shot loops that forget between messages. TTY mode would trade structured
  output, exit semantics and unattended permission handling for a benefit (watch/steer) the process
  stream API already provides, and would require the terminal scraping ADR-057 forbids.
- **Consequence:** stage isolation is a policy, not a side effect of fresh processes — reviewer
  stages must stay fresh by default; a wrong ownership rule can re-enable an operator-disabled
  executor, so ownership lands before any automatic recovery; two upstream runner releases sit on the
  critical path (capability record, session gaps); `implementAgent=auto` semantics (feature H53 F5, formerly P)
  are defined by the pin.
- **Retains:** ADR-047 (affinity precedence: an explicit session pin never emits a global continue);
  ADR-057 (durable artifacts and identity-pinned waits, no terminal transport); ADR-087 (`inline`
  is the host session; substitution on headless surfaces); ADR-111 (durable quota updates, serial
  drain); ADR-116 (`agent.fleet` declaration); ADR-118/119 (stage outcomes, gate scope).
- **Detail:** `docs/design/session-pinned-dispatch.md`; features B6, B7, B8, G66.

- **Amendment (2026-10-04 · fleet inbox redesign, A2):** Declared fleet members stay headless.
  An interactive session may additionally join as a **guest occupant** (`spur agent join`) that pulls
  inbox work itself; Spur never drives its TTY. Guests are addressed by concrete spec id only — role
  resolution (ADR-075) counts declared members only, so a guest never makes a role ambiguous — and a
  stage declaring `requiresCapabilities` never routes to a guest without attestation (ADR-102 fails
  closed on unknown). Why: operators want an already-running session to take reviews/questions without
  restarting it headless; pull-based participation keeps structured dispatch and exit semantics for
  members. Alternatives rejected: TTY dispatch (needs injection, ADR-057), forbidding guests (loses the
  cooperative case at no safety gain). Detail: [agent fleet inbox redesign](plans/2026-10-04-agent-fleet-inbox-redesign.md) §3.2.

**Amendment (proposed 2026-12-28, ADR-166).** When `agent.routing` is enabled, a stage that needs a higher
tier than the run's pin resolves again, replaces the pin and starts a fresh session. Verification
resolves at its first dispatch, once the implementer is known. Explicit pins are unaffected.

## ADR-122: Interrupted-Run Recovery Is an Upstream Engine Contract; Spur Claims Resume at Its Own Boundary

- **Status:** Accepted · **Date:** 2026-09-19
- **Decision:** Recovery of interrupted workflow runs is owned by `@gobing-ai/ts-dual-workflow-engine` ≥0.5.0 (upstream ADR-025, task 0902): CAS resume claiming (`owner_attempt`, `WorkflowResumeError` on lost races), rerun-enter at-least-once re-execution from `interrupted` (skip-enter from `paused`), and ghost-owner preservation. Spur integrates at existing seams only: `run`/`continue` refuse duplicate run ids (CLI pre-flight plus an engine collision backstop); a resume claims ownership via `resumeOwner { attemptId, pid }` at the executing boundary — sync CLI or detached `--async` worker, with `started` reported only after the claim lands; only `paused | interrupted` are resumable; `clean` sweeps stale `running`/`pending` runs to `interrupted` (rerun-resumable), never `failed`. Headless resumes never invent a gate answer: without a TTY or explicit `--answer`, `continue` exits 2, and `--yes` skips only the CLI confirm (task 0901).
- **Why:** kk dogfood (091825) showed a run id silently reusing a live run and a headless resume persisting a default `no` — recovery mutated state with no operator decision, and status-only paused/pid=NULL restoration was already forbidden. The Q&A decision (2026-09-19) was upstream engine contract first: patching node_modules or adding a spur-side recovery FSM would fork the engine's state authority; the contract belongs beside the persistence it claims against.
- **Consequence:** engine ≥0.5.0 is a hard resume dependency. Persisted shell stdout/stderr tails are secret-redacted before a 64 KiB utf8-safe bound with truncation flags, and `continue` writes the consolidated run log unless `--no-log`. Stale sweeps keep runs resumable instead of wedging them terminal.
- **Retains:** ADR-022 (lifecycle waves stay gated on upstream gap closure — this closes the interruption gap, not the waves); ADR-047 (operator decisions stay host-owned); ADR-112 (policy lives upstream); ADR-117 (execution-surface obligations stay at surfaces).
- **Detail:** [CLI contracts](design/cli-contracts.md); [workflow observability](design/workflow-observability.md); [workflow run log](design/workflow-run-log.md).

## ADR-123: Optional DecisionMaker Policy Decorates Spur's Existing HITL Responder

- **Status:** Accepted · **Date:** 2026-09-20
- **Decision:** Upstream `@gobing-ai/ts-ai-decision` (the decision plane `@gobing-ai/ts-ai-runner` carried before ts-libs 0.9.0) owns provider-neutral decision validation and drivers; upstream `ts-dual-workflow-engine` owns execution and persistence correctness. Spur owns question policy, evidence selection and activation in a separate application module at the existing `HitlResponder` seam. `workflow.hitlDecisionMaker: true` opts executed confirm/select actions into this module; absence or false preserves the original responder. No duplicate `hitl.*` runners are registered. Missing evidence, uncertainty and provider unavailability delegate to the original responder.
- **Why:** Policy and task evidence are application concerns. Replacing action registrations duplicates events and variable semantics; decorating the responder preserves a single implementation and lets operators disable provider use without changing workflow definitions.
- **Consequence:** This does not change workflow routing or replace explicit CLI resume answers. Stock `profile=auto` still skips its approval state. Provider probabilities are not an empirical quality guarantee; conservative confidence policy and fallback remain application-owned.
- **Retains:** ADR-021 (application logic), ADR-027 (one config loader), ADR-122 (engine-owned recovery and explicit resume boundary).
- **Detail:** [CLI contracts](design/cli-contracts.md#optional-decisionmaker-for-executed-hitl-actions).
- **Clarification (2026-09-21, task 0911):** Decision participation is now an explicit per-action opt-in via the `decision` option on `hitl.confirm`/`hitl.select`: `mode: never` pins the action to the human responder (DecisionMaker bypassed even when enabled), and `mode: evidence` answers only from verified action evidence of declared producer nodes — acceptance requires confidence ≥ 0.9 and, when a summary artifact is declared, that it resolves to a registered artifact matching the producer's recorded redacted outcome; anything else defers (answer var cleared, `statusVar` records `deferred`). Actions without `decision` keep the 0910 default (implicit DecisionMaker participation when enabled) unchanged — the historical default is preserved, not rewritten. Evidence mode is rejected in `pause: true` states/nodes, is limited to one action per state/node, and `decision` is rejected on `hitl.input`. These constraints are enforced by the shared workflow validator for both `validate` and `run`.

## ADR-124: Task Checks Are Fingerprint-Bound Receipts Reused Across Stages

- **Status:** Accepted · **Date:** 2026-09-23 · **Feature:** D64
- **Decision:** Task-local checking runs through one two-tier primitive (`spur-check`: `light`
  accumulative during development, `full` once at the task quality boundary) whose result is a
  receipt bound to the shared `ProofInputFingerprint`. A later stage reuses a PASS receipt whose
  digest equals the current fingerprint and re-runs `full` otherwise; stages never invoke gate
  commands directly. Alternatives rejected: per-stage gates with caching inside each script (keeps N
  writers of check truth), and a single end-of-run gate only (loses early feedback during implement).
- **Why:** the gate re-runs at `test-recheck` and inside model review checklists on an unchanged
  tree; binding reuse to the same fingerprint the feature verification receipt uses
  removes the duplication without weakening the "review only after a green full gate" invariant.
- **Consequence:** check truth has one writer per task; a stale or mismatched receipt forces a full
  run, so correctness never depends on cache freshness. A public `spur check` verb needs separate consent.
- **Clarification (2026-10-07, task 1111 / feature H15):** the rejected "single end-of-run gate only"
  alternative is *narrowly* reopened for **opt-in parallel batches** by the shipped
  `deferQualityGate` policy (`--defer-gate` on parallel batches, now
  `/sp:dev-run --all --schedule parallel`). The rejection itself stands on its reason — losing early feedback during
  implement — so the shipped policy removes neither the per-task check nor the early signal: each
  task still runs the **light tier** (changed-scope format, per-workspace typecheck, related tests)
  and writes `DEFERRED` to `.spur/run/<wbs>-test-gate.status`. `DEFERRED` is never `PASS`: only the
  full tier writes `PASS`, and under this policy the one full gate runs on the **integrated base ref
  over the merged slices**, before the deferred feature sync. The "review only after a green full
  gate" invariant is therefore preserved at **batch** scope rather than per task — nothing is
  reported PASS without the integrated full gate, and an integrated FAIL fails the batch, skips the
  feature sync, and lists per-branch re-gate commands (no automatic bisect). Default off: with
  `deferQualityGate` unset or `"false"` the per-task full gate is unchanged, and a stray `DEFERRED`
  status file fails the `test → triage` / `test-recheck → triage` guards. Sequential and inline
  batches never set the var; `--defer-gate` without `--mode parallel` is rejected. Rationale for
  reusing the light tier rather than skipping the `test` state: that state is also the proof-chain
  entry (ADR-071 digest capture), which deferral must not disturb.
- **Amendment (2026-11-13, operator-directed):** the per-task default flips. Each task runs the
  **incremental** gate — changed-scope lint and rules, typecheck of touched workspaces and their
  dependents, related and sibling suites, and the per-file 90/90 coverage floor on changed files —
  and the full project gate runs once per feature (`spur-check-feature`) or batch
  (`deferQualityGate` defaults to `"true"`; `"false"` restores the full gate per task). Why: the
  full gate cost minutes on every task and dominated pipeline wall time, while the receipt
  binding already guarantees the integrated tree is fully gated before a feature closes. Rejected:
  keeping the full gate per task with more caching (the fingerprint changes on every task, so
  reuse rarely hits). The coverage floor is unchanged. The review-verdict step also stops
  replaying tests: the gate receipt for the same tree is the test evidence.
- **Amendment (2026-12-22, operator-directed):** explicit `--defer-gate` also supports sequential
  batch execution. Keep task-local incremental gates and independent review; defer feature sync
  until the batch's integrated full gate passes. A failed integrated gate prevents successful
  landing and feature closure, preserving receipts and the execution tree for repair.
- **Amendment (2026-12-24, task 1721):** the light/incremental tier reports changed-file coverage
  as advisories only (`light coverage advisory: <path>:<line> funcs=<f> lines=<l>`, receipt
  `coverageAdvisories`): a shortfall never fails the gate and runs no extra test, so the 90/90
  per-file floor stays a full-gate check. Heavy proofs mapped to the task delta run in the light
  tier as a bounded separate `test-heavy:<ws>` check (at most 4 files, 120 s; unrun files and the
  no-selection case are recorded in the receipt's `skippedChecks`); unmapped heavy proofs stay at
  the boundary gate. Why: replaying the floor on related tests flagged many files the full suite
  measures above 90/90, while the real boundary failures were already visible in light logs.
  Detail: [sdlc-actions](design/sdlc-actions.md).
- **Current reading (ADR-140):** task receipt identity is the git tree the gate computes for itself
  (`captureGateGitTree`), not the caller-supplied `ProofInputFingerprint` described above. Feature
  verification receipts retain their own digest chain (ADR-142). The `proof.fingerprint` /
  `env.proofDigest` task-pipeline details above are historical.
- **Retains:** ADR-119 (repo-wide checks stay feature-scoped), ADR-118 (stage outcomes).
- **Detail:** [workflow catalogue refactor](design/workflow-catalogue-refactor.md) §4.

## ADR-125: Fuzzy Workflow Branching Uses a Non-Pausing `decide` Action With a Deterministic Default

- **Status:** Accepted · **Date:** 2026-09-23 · **Feature:** D64
- **Decision:** Workflows express fuzzy classification through a first-class `decide` action that
  wraps upstream DecisionMaker (opt-in via `workflow.decideDecisionMaker`), writes its
  value/confidence/backend/degraded reason to a result file that guards read, and falls back to a declared default when no backend is configured, it errors, or
  confidence is below threshold. It never pauses, and deterministic facts stay with commands.
  Alternatives rejected: extending ADR-123's HITL decoration (conflates operator pauses with
  routing), and classification inside `agent.run` prompts (invisible, unmeasurable).
- **Why:** hidden prompt-side branching and blind retry caps are the main unobservable cost in the
  task pipeline; an explicit, traced, degradable decision makes branching measurable and portable.
- **Consequence:** inline and subprocess drivers must execute `decide` through one app service for
  parity; a wrong default is a routing bug, so defaults choose the conservative lane.
- **Retains:** ADR-123 (operator pauses keep their responder), ADR-117 (surface parity).
- **Detail:** [workflow catalogue refactor](design/workflow-catalogue-refactor.md) §6.

## ADR-126: The Agent Fleet Is an Opt-In Third Executor Surface for `agent.run`

- **Status:** Accepted · **Date:** 2026-09-23 · **Feature:** D64
- **Decision:** When `agent.fleet.enabled` and the operator selects it (`--agent fleet` or
  `executor: fleet`), `agent.run` dispatches to a role-resolved fleet member through the G4 control
  plane and waits on its durable artifact; the traditional inline and subprocess surfaces stay
  default and unchanged. An unavailable fleet fails explicitly unless a traditional fallback is
  declared and recorded. Alternatives rejected: a separate fleet-only workflow catalogue (duplicate
  definitions) and fleet as default (unproven reliability).
- **Why:** the fleet is ready but unused by workflows; routing at the action surface reuses every
  workflow definition and keeps both paths comparable under the same metrics.
- **Consequence:** fleet runs must record the same identity, evidence and terminal reason as other
  surfaces, and reviewer stages keep fresh-session isolation.
- **Retains:** ADR-057 (durable artifacts, no terminal transport), ADR-087, ADR-116, ADR-121.
- **Detail:** [workflow catalogue refactor](design/workflow-catalogue-refactor.md) §5.

- **Amendment (2026-10-04 · fleet inbox redesign, A4):** One fleet dispatch primitive serves both
  workflow `agent.run` and the strategy (GTD) tick: enqueue a keyed inbox message, the member executes,
  completion is the `coordination_runs` receipt linked to that message, and the wait is
  occupant-pinned. A wait timeout is **outcome-unknown**, never failure — re-dispatch only on a definite
  failed/not-started receipt; a `wip` task re-dispatches with `--continue`. The orchestrator never
  executes member work in-process. Why: two dispatch paths for one fleet caused the 1069 failure, and
  treating a timeout as failure duplicates work because a timeout does not prove no input was consumed.
  Alternative rejected: keep the strategy's blocking in-process path (blocks the orchestrator's own
  inbox and bypasses receipts). Detail: [agent fleet inbox redesign](plans/2026-10-04-agent-fleet-inbox-redesign.md) §3.

- **Amendment (2026-11-18 · A4 now carries no id-migration guard, task 1389):** The A4 role-first id
  order (1075) left a fail-closed guard for a member whose pre-1075 executor-derived id already had
  ledger rows, plus the `legacyMemberLocalId` helper that derived it. A one-time preflight over every
  local project in the operator's registry (`~/.config/spur/projects.json`) found exactly one member
  whose id changed — `spur-new-agy-opus-5.5` → `spur-new-reviewer-1` — with **0** fleet-session rows
  and **0** coordination runs under the old address; no other project declares an unpinned
  role+executor member. With no history behind any changed id the guard could never fire, so it,
  `legacyMemberLocalId` and the frozen-order test were retired. A member that still needs its old
  address keeps it with `id: <local>`; nothing else changed about A4's receipt or wait rules.
  Preflight evidence: task 1389 Solution.

## ADR-127: Parallel Batch Tasks Are Isolated in Per-Task Worktrees and Integrated by Rebase-Then-Fast-Forward

- **Status:** Accepted · **Date:** 2026-09-24 · **Feature:** H1
- **Decision:** Under `--mode parallel`, each concurrently executing task runs in its own
  create-mode worktree cut from the current base-ref tip, with a per-task batch marker and at most
  `--concurrency` pipelines in flight; a task becomes eligible only when its in-set dependencies are
  **integrated** onto the base ref, not merely finished. Integration is serialized and never creates
  a merge commit: the task branch is rebased onto the base ref and merged `--ff-only`, and a failed
  rebase is aborted with the worktree and branch retained for the operator. Because a task branch
  may not write generated corpus regions, the post-record feature sync is deferred
  (`deferFeatureSync`) and the orchestrator runs the bounded feature sync once per touched feature on
  the base ref after the last integration. Alternatives rejected: a shared tree with task-level
  locking (two pipelines would still share one working tree and one dirty-tree advisory),
  sequential-only batches (forfeits the proven-independent fan-out), and per-task clones (no shared
  object store or branch lifecycle).
- **Why:** the harness already enforces one writer per working tree; making the task the isolation
  unit removes the cross-task overwrite failure class without adding a coordination plane or a
  second corpus writer.
- **Consequence:** `--worktree` with `--mode parallel` is no longer a rejected combination (parallel
  implies per-task isolation), a parallel batch commits exactly one corpus sync, and an integration
  conflict is a retained-worktree operator decision with no auto-resolution.
- **Retains:** ADR-047 (parallel batch stages stay isolated subprocesses), ADR-119 (repo-wide sync
  stays feature-scoped, not per-task).
- **Detail:** `03 §29`; `plugins/sp/skills/spur-dev/references/execution-batch.md` § Parallel
  isolation; task 0931.

## ADR-128: Project-Owned Board Contributions Share One Host Registry

- **Status:** Accepted (design) · **Date:** 2026-09-27
- **Decision:** Select downstream UI contributions through project configuration and adapt native React entries and URL-backed frames into the existing Board registry. Native entries use the Board's shared browser runtime and a versioned public component contract; frames use a Board-owned adapter. This boundary does not import downstream backend code or revive the removed generic server plugin container.
- **Why:** A single host registry integrates native tools and existing embeddable apps while keeping project selection separate from rendering and preserving the installed Board distribution.
- **Alternatives:** Iframe-only integration sacrifices native shell participation; project-specific Board builds naturally share dependencies but require a portable build kit and full rebuilds. The latter remains the fallback if the shared-runtime distribution proof fails.
- **Consequence:** Spur owns a supported browser ABI and asset-serving boundary. Native code is trusted within the Board document; framed applications retain browser embedding restrictions. Config changes use restart/reload, and the shared runtime must match the installed Board distribution.
- **Retains:** ADR-012's upstream lifecycle ownership and removal of unused backend plugin machinery; ADR-019's runtime separation; ADR-021's thin transports; ADR-027's single config loader.
- **Detail:** `03 §30`; [downstream Board module contract](design/downstream-board-modules.md).
- **Amendment (2026-11-26 · feature A84) — optional module-owned backend handlers.** A native `react` declaration may also name one built ESM bundle whose Web-Fetch `fetch(request, {projectPath, moduleId})` serves `/api/modules/<id>/*` inside the project's own `spur` server, confined to the project root and inheriting the existing host guard and CSRF. This replaces the earlier flat clause "does not import downstream backend code": importing only the bundle a declaration names, at request time, under one URL contract, is not the removed generic server plugin container, and no module route is required for a project to start. **Why:** downstream modules ran a second loopback server with hand-maintained CORS, a second daemon and a `127.0.0.1` URL the gateway could not reach; the project already runs a Hono server with confinement and a same-origin gateway path. **Alternatives rejected:** a supervised subprocess/Unix-socket sidecar (extra process, ports and orphan cleanup for trusted local code); per-module frontend proxies (CORS returns via the back door). **Consequence:** the Board now trusts declared project code inside the server process, so the loading path stays lexical+`realPath` confined, fail-closed, cache-busted on rebuild, and error-isolated per request; non-JS backends stay out of scope. Detail: [downstream Board module contract](design/downstream-board-modules.md); feature A84.

## ADR-129: One Ledger and Session Core; Host Extensions Are Normalizing Adapters

- **Status:** Accepted · **Date:** 2026-09-28 · **Feature:** H21 · **Task:** 0969
- **Decision:** The indexed-context token ledger and session lifecycle have exactly one implementation — the Claude hook cores `recordToolUseEvent` (`context-post-tool.ts`), `recordSessionStart` (`context-session-start.ts`) and `recordSessionEnd` (`context-session-stop.ts`) in `plugins/sp/hooks`. Every other host is a thin adapter that normalizes its native event into the canonical Claude payload and calls those cores; no host re-implements the ledger row, `.session.json`, token cascade, redaction or session reuse. Pi's `guard-extension.ts` keeps only `normalizePiToolEvent` plus three one-line handlers. Alternatives rejected: a host-neutral core DTO with per-host mappers (a second schema free to drift) and duplicate per-host cores (the status quo, which drifted three times — raw secrets in summaries, `timestamp` vs `ts`, `path` vs `file` — plus a nested-totals gap, a wrong session schema and no tier mapping).
- **Why:** Cross-host parity is a data invariant, not a per-host feature; one core turns drift into a test failure instead of a silent reader break and keeps the ledger contract single-sourced.
- **Consequence:** A new host (omp, Codex) adds a normalizer, not a ledger implementation. The cores stay plugin-local under the standalone contract (ADR-065) rather than moving into `packages/app`, so hook processes keep running without the monorepo. Claude and Pi rows are equal on every `ts`-independent field.
- **Retains:** ADR-012/065 (plugin standalone, portable entrypoints), ADR-056 (one observability envelope seam), ADR-068 (capture at the producing boundary).
- **Detail:** `03 §31`; [observability contracts](design/observability-contracts.md) §7.8b; feature H21.
- **Current reading:** The cores live in `plugins/sp/lib` behind hook entries in `plugins/sp/scripts/hooks` (ADR-130, 2026-10-15); Pi has no plugin-owned extension (amendment below). The standalone contract is the plugin import rule, not the retired ADR-065 twins.
- **Amendment (2026-10-15, Pi adapter):** The plugin-owned Pi normalizer (`hooks/pi/guard-extension.ts`, `plugin.json` `extensions.pi`) is retired. Pi normalization now lives in superskill's generic native Pi hook adapter (superskill ADR-039, PR #4), which renders every `hooks.json` hook as a generated Pi extension that runs `superskill hook run sp <id>`; the cores and the one-core invariant above are unchanged. Pi installs require that superskill release and a reinstall (`superskill install sp --targets pi`).

## ADR-130: Spur Logic Lives in the CLI; Plugin Scripts, Hooks and Lib Are Thin Glue

- **Status:** Accepted · **Date:** 2026-09-28 · **Feature:** A9 · **Amended:** 2026-10-11, 2026-10-15, 2026-10-16, 2026-10-21, 2026-11-16, 2026-11-19, 2026-12-17
- **Historical reading (2026-10-16; self-dev row revised below on 2026-11-16):** Classify by responsibility before path or size. Every script surface has one owner:

  | Surface | Owns | Never holds |
  | --- | --- | --- |
  | `packages/app` behind a verb/flag of an **existing** `spur` noun; `apps/cli/src/commands` is the transport (ADR-021) | All reusable behavior over Spur's nouns — task, feature, workflow, history, self, projects, builder — even when this repo is today's only caller | — |
  | `scripts/spur-dev.ts` + `scripts/commands` | Spur self-dev only: build, packaging, release, monorepo gates, repo evaluation runners; composes app/domain functions | Reusable noun queries or rules; a raw DB driver (`bun:sqlite`, drizzle, `ts-db` adapter) — open through `packages/domain` and query through a domain function |
  | `plugins/sp/scripts` | Hook entries only: `scripts/hooks/<id>.ts`, one per `hooks.json` identity; each normalizes the host event and delegates to lib | Skill, command or pipeline scripts; helpers, tests, `.mjs` twins, manifests |
  | `plugins/sp/hooks` | `hooks.json` only | Hook entries (one would shadow the staged entry) or host extensions |
  | `plugins/sp/lib` | ADR-129 capture/guard cores, `env.ts`, pure helpers shared by hook entries | Corpus parsing, DB access, authoritative task/feature/run-state decisions (a guard pre-filter may only defer to the CLI), generated app bundles |

  Skills, commands, agents and workflows call the installed `spur` CLI, never a plugin script path. A missing CLI contract is an ADR-051 consent request, not a reason to add a script; moving logic into lib or a repo script to pass a check is rejected.
- **Decision (2026-09-28):** Logic about Spur's own nouns lives in `packages/app` behind an existing noun; `scripts/commands` is self-dev only; plugin scripts and hooks are glue that sequence CLI calls, git/gh or host events and never re-implement a corpus, verdict or run-state rule. Pipeline checks split into strict core gates (corpus validity, tests, verify verdict, plugin standalone/smoke) and advisory checks that record but never block or retry.
- **Why:** 13.6k LOC in `plugins/sp/scripts` grew by precedent: task/feature logic duplicated `packages/app` services, repo-only gates shipped inside the plugin, and a 1.5k-LOC adapter kept tests but no runtime consumer. Each copy is a second rule free to drift and a second install contract to keep working.
- **Alternatives:** A new `spur plugin`/`spur dev` noun for moved scripts (rejected: flags on existing nouns cover every move; consent applies per flag). Moving scripts into `plugins/sp/lib` as a shared library (rejected: relocates the duplicate). Big-bang migration (rejected then: install compatibility needed per-wave smoke; completed by waves through 2026-10-15).
- **Consequence:** Plugin skills require a `spur` CLI new enough to carry the absorbed verbs; releases are lockstep and an older CLI rejects an unknown flag, so a skewed install fails closed. Hook cores stay plugin-local (ADR-129): they are the host adapter boundary, need no monorepo, and pay no CLI round-trip per tool event.
- **Enforcement:** `bun run script-contract-check` (hook-only layout, hook identity, no `@gobing-ai/*` value import in plugin surfaces, no retired script invocation in shipped skills/commands/agents/README/workflows; `spur-check-feature`) and rule `sp-script-placement` (`--placement-only`: entry budget, DB/corpus boundary over plugin scripts/hooks/lib, DB-driver boundary over `scripts/commands`, noun clash, hook layout; every pre-check). Any finding fails; there is no baseline or exception registry. Import checks cannot classify behavior, so review still applies the table above.
- **Retains:** ADR-021 (thin transports), ADR-051 (public-surface consent), ADR-115 (composition budgets), ADR-129 (hook cores). Supersedes ADR-065's manifest/twin contract.
- **Amendment (2026-11-16) — shipped ownership before repository tooling.** Supersedes the self-dev row's categorical assignment of build, packaging and release to scripts. Machine installation/setup and consolidated read-only readiness belong to `self`; project scaffolding stays `self init`, SQL evolution stays `self migrate`; build/package/release operations belong to `builder` when they can expose a coherent shipped contract. Other reusable operations stay with their existing noun. Implement once in `packages/app`, with thin CLI transports; a repository-only caller is not a reason to retain an independent implementation. Scripts retain only the first-binary bootstrap, irreducible source generators, repository policy/fixture orchestration and thin source-build entrypoints that avoid a bootstrap cycle. Every retained script needs a responsibility-based reason, not a size exemption. Superskill retains plugin installation and adapter ownership. Status collection must not install, repair, migrate or start services; install reruns must converge without overwriting user state. **Alternatives rejected:** preserving the blanket self-dev exemption leaves split product ownership; promoting the entire dispatcher into `self` mixes build, fixtures and machine lifecycle and grows the runtime unnecessarily. **Consequence:** migrate in caller-complete waves, proving source/packed/standalone behavior before retiring routes. This architectural direction does not grant public-contract or production/workflow mutation consent; ADR-051 still applies to each concrete surface. Proposed contracts and per-script disposition: [Concrete Spur self](design/concrete-spur-self.md) (A93).
- **Amendment (2026-11-19) — downstream use decides retention (A94; design approved, consent C1–C10 granted 2026-11-19; implemented in 1409–1415).** Refines the 2026-11-16 amendment. The test for a retained script is whether a downstream Spur project would use its behavior, not whether a coherent shipped contract exists. Generic behavior moves behind existing nouns with configurable scope instead of hardcoded Spur paths. Every new surface is exactly `spur <noun> <verb>`. A second operation becomes a composed verb (`doctor-hosts`, `check-coverage-cert`), never a mode flag or nested group. Spur-package operations may live in `builder` only if they refuse a non-Spur source root. Shipped rules, skills and references never invoke `scripts/` or a repository-only package alias. Repository checks reach shipped presets through `spur` verbs via the `exit-code` evaluator until a native `ts-rule-engine` evaluator is justified. sp-plugin contract gates stay repository fixtures; their generic form is Superskill's. **Why:** A93's builder verbs ship but resolve `apps/cli/package.json`, and shipped skills still name repository aliases, so absorption added runtime surface without downstream value. **Rejected:** a `dev` noun, a `self exec <script>` pass-through, depth-3 promotion groups. **Consequence:** each concrete surface still needs ADR-051 consent; disposition and the consent request: [downstream tooling absorption](design/downstream-tooling-absorption.md).
- **Detail:** [harness surface governance](design/harness-surface-governance.md) §2; plans `docs/plans/A9-script-placement-migration.md`, `docs/plans/2026-10-11-harness-script-consolidation.md`; feature A9.
- **Amendment (2026-09-30 · task 1035):** `plugins/sp/lib` may hold a hand-written helper shared by ≥2 glue files (`spur-bin.ts`, introduced by task 1007 R9). *Retired 2026-10-15 with the skill scripts it served.*
- **Amendment (2026-10-11):** Responsibility before path or size; reusable harness behavior is application-owned even when Spur uses itself; generated app bundles were compatibility exceptions to retire once an installed contract covered their callers; public nouns, verbs, flags, hidden commands and observable contract changes need explicit operator approval independent of planning auto-approval.
- **Amendment (2026-10-15 · hook entry location):** Hook entries live at `plugins/sp/scripts/hooks/<id>.ts`, run by `superskill hook run sp <id>` (superskill ADR-039); an entry prints nothing on allow, a PreToolUse guard prints Claude-native JSON, Stop prints `{decision,reason}`. Why: `hook run` resolves `hooks/<id>` then `scripts/hooks/<id>`, but install stages only `scripts/` (with `lib/` beside it) for Codex, OpenCode, Antigravity and Hermes, so `scripts/hooks` is the one location every target resolves. Rejected: a forwarding wrapper (cannot reach across trees on staged targets) and duplicated entries.
- **Amendment (2026-10-15 · tasks 1211–1213, hook-only):** Every non-hook plugin script was absorbed into existing CLI nouns; the generated lib bundles, `.mjs` twins, `config/plugin-scripts.json`, the script-root resolver, `spur-bin.ts` and the placement baseline were deleted. Why: each absorbed script had been a second implementation and a second installed contract, and the bundles exposed app/DB code inside the plugin. A skill helper that would justify a script is an unapproved CLI surface instead.
- **Amendment (2026-10-16 · consolidation):** Added the current reading and extended the DB boundary to `scripts/commands`. Why: the register still described skill scripts, lib bundles and `spur-bin.ts` as legal, so it licensed the pattern the 2026-10-15 cleanup removed; and repo tooling had no DB check, so raw SQL analytics sat outside `packages/domain` (the one DB owner, ADR-011). Rejected: a per-file allowlist (a baseline by another name).
- **Amendment (2026-10-21 · staged lib location):** The 2026-10-15 clause "install stages only `scripts/` (with `lib/` beside it)" is superseded on the superskill side: install now stages `lib/` **inside** the plugin's staged root (`.agents/scripts/sp/lib/`) and retargets an entry's `../../lib/…` to `../lib/…`, because the staged tree drops the `scripts/` level. Why: a shared `.agents/scripts/lib/` leaf can collide between lib-shipping plugins, is written by overlay copy (so files a newer plugin version dropped survive as stale residue), and takes a hand symlink or stray file there as a fatal install error. Nothing in `plugins/sp` changes: `scripts/hooks/<id>.ts` keeps its `../../lib/…` import, which is correct for the plugin tree and correct for native targets, and stays the one path every target resolves. Rejected: shipping self-contained bundled hook entries (regenerates generated twins ADR-130 retired) and keeping the shared leaf behind an ownership manifest. Older superskill builds keep staging the shared leaf and need no plugin change.
- **Amendment (2026-12-17 · task 1610):** The 2026-11-19 clause “repository checks reach shipped presets through `spur` verbs via the `exit-code` evaluator until a native `ts-rule-engine` evaluator is justified” is superseded for `coverage-cert` and `transition-shims`: Spur registers in-process `RuleEvaluator`s for them on `RuleService`'s `RuleEngine`, delegating to its existing `packages/app` check owners, so a preset run emits structured findings with no `sh -c` or nested-CLI spawn. `ts-rule-engine` is unchanged, the hidden `spur rule check-coverage-cert` and `check-shims` verbs stay for standalone/CI callers, and other repository checks keep the `exit-code` route. **Why:** each preset run paid a subprocess boot per rule and Spur's own `test-post-check` executed certification twice. **Rejected:** keeping the spawn route; adding evaluator types upstream in `ts-rule-engine` (cross-repo release).

## ADR-131: Completed Run Scratch Is Disposable; Lasting Records Have Durable Owners

- **Status:** Accepted (implemented) · **Date:** 2026-09-30 (implemented 2026-10-01) · **Feature:** E71
- **Decision:** Reserve `.spur/run/` for execution scratch. Existing verdict/receipt owners publish lasting structured evidence under `.spur/memory/evidence/`; existing run-record/session/artifact owners use `.spur/memory/runs/`. Keep tracked task Testing as the portable coverage representation. Persist retained artifact bytes before registering their durable references. Do not add automatic per-workflow terminal deletion.
- **Why:** Acceptance, inspection and history must survive completed scratch removal; separating lifetime at the producing owner avoids permanent artifact exceptions in every cleaner.
- **Alternatives:** Selective deletion of mixed scratch preserves lasting dependencies; DB-only storage adds schema work and does not retain path-referenced bytes; tracked JSON per task duplicates the existing F93 representation.
- **Consequence:** Coordinate producers/readers and migrate valid existing local evidence without weakening proof, freshness, recovery or confinement. Reuse `workflow clean` and its existing dry-run/log scopes for bounded migration; the operator accepted this behavior extension with the E71 design context. Implemented across tasks 1024–1027: durable evidence migration, direct writes of run records, registered artifacts and sessions to `.spur/memory/runs/`, durable-first verify analytics, and completed-scratch disposal equivalence. Retention durations and pair-retention policy are unchanged.
- **Retains:** ADR-021/130 (application-service ownership), ADR-051 (public-surface consent), current E7 run identity/inspection and F93 tracked evidence behavior.
- **Detail:** [disposable run storage](design/disposable-run-storage.md); topology in `03 §32`.

**Amendment (2026-10-09, consumer boundary).** The scratch/durable split is also a **consumer**
invariant, stated here because the entry fixed where lasting records live but not what may depend on
scratch. `.spur/run/` may be absent in any later run, so no tracked source file, document or task
record relies on it: a durable citation names the owning surface (`.spur/memory/evidence/` for
structured evidence, `.spur/memory/runs/` for run records) or the tracked task Testing section,
and `done_reason` and evidence pointers are durable citations. Executable source (hooks, scripts,
libraries) never lives under `.spur/run/`. Within one run, code creates, reads and cleans scratch
freely; a **cross-run read of scratch is a defect whose only correct outcomes are recomputation or
a named refusal**, so a vanished gate receipt re-runs the gate (ADR-124) rather than yielding a
wrong verdict. The `cited-directory:` persist-out skip vocabulary (1056) remains a compatibility
allowance for historical citations, not a license for new ones. Rejected alternative: treating
scratch as an implicit cache — it promotes volatile bytes to a completion authority and defeats the
owner split this entry established.

## ADR-132: Every Execution Is a Run; the Run Id Is Spur's Session Id

- **Status:** Accepted (design) · **Date:** 2026-10-04 · **Amends:** ADR-045 · **Extends:** ADR-117
- **Decision:** Spur's session unit is the **run**, independent of any coding agent's session. Every
  execution Spur spawns — workflow run, `spur agent run`, fleet member turn — owns one `run_id` that
  binds (1) its retained stdout/stderr stream at `.spur/memory/runs/<runId>.log` (same sink as
  ADR-045), (2) its lineage via `parent_run_id` (workflow → dispatch → member turn; the root run is the
  operator-visible session), and (3) the agent session ids it produced through `history_run_session`
  (ADR-059). The supervisor's ring buffer is a live view tagged with the current `run_id`, not the
  record. `spur agent trace <runId>` reads the lineage and stream.
- **Why:** Workflow runs retain narration, but agent runs and fleet turns exist only in an in-memory
  ring buffer lost on restart, and nothing links a dispatch to the turn and agent session that served
  it — diagnosis of 1069 required reading processes, not records.
- **Alternatives:** A new `spur_sessions` entity (duplicates the run id that already threads every
  table); keying on agent session ids (one persistent member session spans many runs and guests may
  have none).
- **Consequence:** One migration adds `coordination_runs.parent_run_id`; logs follow ADR-131 retention
  and secret redaction. Inline host-session output stays out of scope — ADR-129's hook ledger owns it.
- **Retains:** ADR-059, ADR-117, ADR-129, ADR-131.
- **Detail:** [agent fleet inbox redesign](plans/2026-10-04-agent-fleet-inbox-redesign.md).

## ADR-133: Unified Vector Icon System; Lucide and ModuleIcon Precedence

- **Status:** Accepted (implemented) · **Date:** 2026-10-04 · **Amends:** ADR-081 · **Extends:** ADR-034
- **Decision:** All Spur UI surfaces (navigation rails, module shells, utility toggles) MUST prioritize
  **Lucide Icons** (`lucide-react`) over system Unicode emojis, HTML numeric entities, and ad-hoc inline
  SVGs. Module identification icons MUST resolve exclusively through the centralized
  `<ModuleIcon id={moduleId} size={...} />` component.
- **Why:**
  1. Under desktop sandboxing (macOS Chromium sandbox in Electron), renderer processes are denied
     access to system emoji font extensions (`/System/Library/Fonts/Apple Color Emoji.ttc` via
     `com.apple.ImageIOXPCService`), causing Unicode emojis and HTML entities (`&#x1F4E1;`) to render as
     blank or missing glyphs.
  2. Raw Unicode emojis cannot adapt to dark/light theme tokens or active state styles (`currentColor`,
     `text-spur-accent`), introducing visual inconsistency between sidebar navigation, headers, and controls.
  3. Ad-hoc SVGs create stylistic divergence and maintenance churn; standardizing on Lucide Icons
     establishes a single coherent vector design language across the Board.
- **Alternatives:**
  1. *Native Unicode emoji / HTML numeric entities (`&#x1F4E1;`)*: Rejected because HTML entities resolve
     to the identical Unicode code point at parse time and fail under macOS sandboxing, while lacking
     theme-token color adaptation.
  2. *Ad-hoc hand-crafted SVGs*: Rejected due to uneven stroke weights, inconsistent viewboxes, maintenance
     overhead, and unpolished visual aesthetics.
  3. *Custom icon webfont*: Rejected due to FOIT/FOUT flashes, font bundle overhead, and lack of component
     tree-shaking.
- **Consequence:** `lucide-react` is added as a direct dependency of `apps/web`.
  `<ModuleIcon id={moduleId} size="sm"|"lg" />` acts as the single source of truth for module icons with
  accessible screen-reader fallbacks (`<span className="sr-only">`). Module headers (ADR-081) and sidebar
  navigation (`LeftSidebar`) share identical icon definitions.
- **Retains:** ADR-034 (accessible naming & contrast-verified tokens), ADR-081 (single-row header anatomy).
- **Detail:** [DESIGN.md](../DESIGN.md) §Iconography; implementation in `apps/web/src/components/ModuleIcon.tsx`.

## ADR-134: Decision Catalogs Are the SSOT for AI Decisions; `spur decision` Ships First, Workflow Adoption Is Staged

- **Status:** Accepted (implemented) · **Date:** 2026-10-06 · **Feature:** P (adoption: P1, done) · **Extends:** ADR-125
- **Decision:** Every AI classification Spur makes is declared in a versioned decision catalog
  (`@gobing-ai/ts-ai-decision` YAML, `version: 1`) whose repo SSOT is `config/decisions/` and
  which ships in the npm tarball beside `config/workflows/`. One app service builds a
  `DecisionHub` over catalogs resolved through ADR-113-style layers (project
  `.spur/decisions/` → registered `decisions.paths` with `bundled:` support → shared
  `bundledConfigRoot()/decisions`, found with no config). A standalone `spur decision` noun
  (`list`, `show`, `run`, `status`) is the first and, for now, only consumer. The operator picks
  the DecisionMaker in the global config: `decisions.maker` (default for all) and
  `decisions.makers.<id>` (per decision point), with precedence `--maker` → per-decision config →
  global config → catalog entry → catalog defaults. Existing workflow `decide` actions are not
  touched; replacing every workflow decision point with a catalog reference is staged into feature
  P1, one decision point at a time, each gated on recorded `spur decision run` reliability evidence.
  Alternatives rejected: a required absolute `decisions` path in global config (breaks on
  reinstall/relocation, unlike the auto-found shared layer); migrating workflow decisions in the
  same feature (couples pipeline routing to makers whose reliability is still unmeasured).
- **Why:** decisions are hand-written inline in workflow YAML (three in `task-pipeline.yaml`),
  invisible to operators and not callable outside a run. A catalog makes each decision's closed
  vocabulary, threshold and fallback reviewable, and `spur decision run` lets operators measure a
  maker's reliability on real decision points before any workflow depends on it. Maker choice lives
  in operator config because only the machine owner knows which backends exist there.
  "Deterministic" means *total*: every call returns a value from the closed vocabulary, with the
  declared fallback on no backend, error, timeout or low confidence; model output itself is not
  deterministic.
- **Current reading (2026-10-19):** features P, P1 and P11 are done; shipped workflows call catalog
  decisions (`config/decisions/`, e.g. `idea-pipeline.yaml`, `wrapup-pipeline.yaml`, `task-pipeline.yaml`
  gate/review) and no inline `decide` remains in `config/workflows/`. The staging below is historical.
- **Consequence:** two decision vocabularies (catalog and inline `decide`) coexist until P1
  completes; P1's end state is no inline decide in shipped workflows, with inline options
  deprecated for one release. An unregistered configured maker is an error, never a silent
  fallback. The upstream package and its maker backends become a `packages/app` runtime
  dependency, so bundle and compiled-binary size must be measured.
- **Retains:** ADR-113 (layered resolution), ADR-125 (non-pausing, default-on-degrade decide and its
  `workflow.decideDecisionMaker` switch, unchanged until P1), ADR-117 (inline/subprocess parity).
- **Detail:** [decision catalog](design/decision-catalog.md).
- **Amendment (2026-11-13, operator-directed):** the task pipeline's review-lane decision
  (`task-semantic-risk`) is retired from the catalog; the lane is a deterministic diffstat rule
  (docs/tests-only → fast, sensitive path or >400 changed lines → safety, otherwise standard).
  Why: with the decision maker off — the default — the decision always served its fallback, so the
  fast lane was unreachable and every task paid for the full review. `failure-class` remains the
  pipeline's only catalog decision. Rejected: turning the maker on by default (a model call per
  task for a question the changed paths already answer).
- **Amendment (2026-10-11 · task 1171 follow-up):** Owning the maker includes owning its process
  lifetime. A maker backend that holds resources outside the JS heap (then `laya-local`, whose
  Python worker stayed warm for the client's lifetime) MUST be released at the boundary of the
  Spur process that resolved it: `DecisionService` built and closed that client in `dispose()`,
  called once from `runCli`; consumers that do not build the client use the upstream seam
  (`DecisionMaker.dispose()` / `DecisionMakerRegistry.dispose(name?)`). Why: the worker's open
  pipes keep the event loop alive, so a one-shot command printed its result and then never exited.
  Rejected: forcing `process.exit` at the CLI entry (discards pending cleanup, e.g. the DB close)
  and releasing per decision (a local model would reload its weights on every gate). Detail:
  [decision catalog](design/decision-catalog.md) §3.3, §3.7 and
  [decision observability](design/decision-observability-and-adoption.md) §6.
- **Current reading (2026-12-03, task 1529):** the disposition above is unchanged, its mechanism is
  not. Since ts-libs 0.9.1 the makers are registry built-ins that Spur selects through
  `builtins.only`; the MLX `laya-local` Python worker is retired (the provider loads its own ONNX
  agent from `LAYA_MODEL_DIR`), Spur builds no client, and `DecisionService.dispose()` delegates to
  `DecisionMakerRegistry.dispose()` ([decision catalog](design/decision-catalog.md) §3.3, §3.7).

## ADR-135: A Lifecycle Status Write Is Validated by the Graph or Refused

- **Status:** Accepted · **Date:** 2026-10-10 · **Extends:** ADR-021/022
- **Decision:** A task/feature `status` frontmatter write has exactly one writer — the `packages/app`
  write service — and every caller must prove the transition against the owning lifecycle graph. The
  CLI injects the spawning `spur workflow` lifecycle adapter; a transport that cannot spawn (server,
  Workers, in-process callers) runs the same graph check in-process: resolve project-first, refuse an
  undeclared edge, execute every `kind: shell` guard as its owning service call, and refuse a target
  whose `onEnter` spawns work (feature `verifying`) with the CLI recovery message. A missing graph, an
  undeclared edge and a guard error finding are refusals that write nothing; an unsupplied lifecycle
  port is never a permissive default. Alternatives rejected: keep the enum-only fallback when no port
  is supplied (produces a lifecycle state with no gate, history line or event — the defect class this
  decision closes); port the CLI's spawning adapter to the server (it needs `CliContext`, shell
  resolution and the nested-run marker); refuse every HTTP transition (removes a working surface for
  no trust gain).
- **Why:** the trust boundary is the transport, so graph validity must hold on every transport rather
  than only where the CLI happens to be the caller.
- **Consequence:** a new transport either wires a guarded path or gets `409 GUARD_DENIED`; a service
  that wants lifecycle validity supplies the port and one that does not fails loudly.
- **Retains:** ADR-021 (one write funnel), ADR-022 (lifecycles are workflow definitions), ADR-096
  (deterministic fail-closed guards).
- **Detail:** `03 §12.2`; [planning records](design/planning-record-contracts.md);
  [server-side adjustment](design/server-side-adjustment-design.md).

## ADR-136: Feature `deprecated` Is a Frozen, Non-Terminal Lifecycle State

- **Status:** Accepted (implemented) · **Date:** 2026-10-11 · **Extends:** DD-13, ADR-135
- **Decision:** `deprecated` joins the canonical `FeatureStatus` vocabulary as a non-terminal state
  meaning "retained, do not change unless removing". The feature lifecycle graph admits it from
  `backlog`, `active`, `verifying`, `blocked` and `done`, and leaves it only to `active`
  (un-deprecate, History entry mandatory) or `cancelled` (removed). Every surface that attaches or
  advances work treats it as frozen: task links are refused without reopen, `advance` refuses,
  derivation/sync never propose a status, next-feature skips it; existing live tasks and section
  writes get warnings, not errors. Alternatives rejected: keep overloading `done`/`cancelled` (done
  invites follow-up through the reopen rule; cancelled claims abandonment and is terminal); a
  terminal `deprecated` (duplicates `cancelled`, loses un-deprecate); a per-feature `frozen` flag
  (a second status axis every consumer must combine with `status`).
- **Why:** freeze intent must be machine-readable so agents and gates stop attaching work, without
  deleting the record or misreporting its outcome.
- **Consequence:** project-layer `feature-lifecycle.yaml` overrides must be re-synced to gain the
  edges; removal work runs under its own feature (no override flag).
- **Retains:** ADR-135 (graph-validated status writes), ADR-022 (lifecycles are workflow definitions).
- **Detail:** [feature deprecated status](design/feature-deprecated-status.md);
  [planning records](design/planning-record-contracts.md).

## ADR-137: Task `deprecated` Is a Frozen, Non-Terminal Lifecycle State

- **Status:** Accepted (implemented) · **Date:** 2026-10-13 · **Extends:** DD-01, ADR-135, ADR-136
- **Decision:** `deprecated` joins the canonical `TaskStatus` vocabulary as a non-terminal state
  meaning "retained, do not change unless removing". The task lifecycle graph admits it from
  `backlog`, `todo`, `wip`, `testing`, `blocked` and `done`, and leaves it only to `todo`
  (un-deprecate, History entry mandatory) or `cancelled` (removed). Freeze is about status-moving
  writes: derivation reads a deprecated task as terminal-linked (so it stops holding its feature
  back), a new dependency edge onto it is refused by both writers (the handoff resolver and the
  `dependencies` frontmatter write) and at admission, section writes and the pipeline's own
  record/anchor/verdict hops stay permitted with a freeze warning, and status writes other than
  `todo`/`cancelled` are refused by the graph. Alternatives rejected:
  overloading `cancelled` (terminal, claims abandonment, loses un-deprecation) or `blocked`
  (an impediment with edges back into `wip`/`testing`, i.e. an invitation to resume); a terminal
  `deprecated` (duplicates `cancelled`); a per-task `frozen` flag (a second status axis every
  consumer must combine with `status`); refusing every write on a deprecated task (would strand the
  evidence trail and the corpus-integrity hops). The feature-layer decision is ADR-136; this ADR
  extends the same semantics to tasks rather than inventing a second mechanism.
- **Why:** the task corpus is the product's memory. Without a frozen state, "retained but do not
  touch" is expressible only in prose, so no gate can enforce it and routing keeps re-attaching work
  to retired tasks.
- **Consequence:** project-layer `task-lifecycle.yaml` overrides must be re-synced to gain the
  edges; the freeze is prospective, so pre-existing dependency edges are reported, never rewritten;
  removal work runs under its own task (no override flag).
- **Retains:** ADR-135 (graph-validated status writes), ADR-022 (lifecycles are workflow definitions).
- **Detail:** [task deprecated status](design/task-deprecated-status.md).

## ADR-138: Asserted Confidence Is Not Verification; Spur Gates on Deterministic Evidence

- **Status:** Accepted (implemented) · **Date:** 2026-10-14 · **Extends:** ADR-131; supersedes the
  machine-confidence contract of tasks 1068/1123/1133/1204 (feature F51, cancelled)
- **Decision:** the model-asserted `Confidence: HIGH|MEDIUM|LOW` family is retired from spur. Verify
  answers carry no `Confidence:` line, verdict artifacts no `confidence` field, the review gate no
  grading step, the task pipeline (v7) no confidence check row, no review-edge grade and no
  `ackLowConfidence` operator var, and the report-corpus rule `config/rules/docs/verdict-confidence.yaml`
  is deleted. Gates read what a hand-edited answer cannot fake: proof digests, the `Verdict:` grep,
  findings disposition, citations (`evidence-citation`), hedge refusal (`evidence-hedged`), AC identity.
  Ownership rule: anti-hallucination belongs to the agent-side `cc:anti-hallucination` skill;
  spur gates only on deterministic, re-checkable evidence. Alternatives rejected: keeping the grade as
  advisory telemetry (re-import pressure — 1068 already resurrected it once after 1088 removed it);
  keeping only the done-gate vocabulary check (still grades a self-claim). Legacy artifacts and answers
  that still carry a confidence key parse with the value ignored (read-compat, unknown values tolerated).
- **Why:** a model that can write a PASS can write `Confidence: HIGH` — the grade asserts nothing the
  verdict does not, so gating on it added ceremony and false safety without adding evidence. The
  1133 coherence lint proved the point: it could only compare one self-claim against another.
- **Consequence:** a PASS that a reviewer would formerly have downgraded to `LOW` now crosses the same
  boundaries; the mitigation is in the report body — name evidence gaps and assumptions explicitly, so
  a reader can re-check them. Contract docs restate the boundary (code-verification SKILL Step 11,
  `verdict-schema.md`, `dev-review.md`, `super-reviewer.md`, execution-workflow/inline-pipeline-driver
  references, dev-review); pinning tests assert the machinery's absence.
- **Retains:** the decision subsystem's numeric maker `confidence`/`minConfidence` routing threshold
  (an engine input, not a graded label), the citation-only `sourced-api-claims` rules
  (`cited-version-strings`, `cited-api-claims`), and the changelog "no confidence ratings" invariant.
  (As first accepted this clause also kept the derived feature-receipt level and the history-anatomy
  per-finding confidence; the 2026-10-16 amendment retires both.)
  **Amended 2026-10-21 (ADR-144):** the changelog clause is superseded — a claim bullet states a
  level derived from its own anchors and cross-checked by the repo-wide changelog check; every other
  carrier listed above stays retired.

**Amendment (2026-10-16 · task 1221) — every HIGH/MEDIUM/LOW label is retired, not only the asserted
one.** The "derived" family kept above still graded a self-claim one hop removed, and it re-imported
the same ceremony: a receipt level plus `--confidence`/`--ack-low-confidence` operator flags, a
level half on the docs rule, required `Confidence:` tokens in skill/agent prose, a per-finding
confidence field in history-anatomy reports, and the never-wired `response.validate` primitive.
All are removed: the receipt drops `confidence`/`confidenceBasis`/`confidenceAcknowledged` and the
`unacknowledged-low-confidence` rejection (ADR-119's 1196 amendment is superseded; legacy receipts
parse with the keys ignored), the docs rule is citation-only, the history-anatomy finding contract
has 11 fields, skill/agent output contracts carry no level, and `response.validate` is gone (ADR-024).

- **Invariant (binding):** no spur gate, rule, artifact field, CLI flag, workflow var, report
  contract or skill/agent output contract may require, record, derive or grade a
  `HIGH|MEDIUM|LOW` (or equivalent ordinal) confidence label. Gates read only deterministic,
  re-checkable evidence — proof digests, exit statuses, input digests, the `Verdict:` grep,
  findings disposition, AC identity, citations. Evidence gaps are named in the report body, not
  scored. The sole exception is the decision engine's numeric routing threshold above.
- **Re-introduction requires a superseding ADR** that names what the label measures that existing
  evidence does not; "advisory", "telemetry" or "derived" framing is not an exemption — each was the
  path by which the label returned (1088 → 1068, ADR-138 → 1196).
- **Enforcement:** `plugins/sp/tests/skill-structure.test.ts` pins the docs rule as citation-only and
  the history-anatomy field set; `task-pipeline-proof-chain.test.ts` pins the pipeline's absence.
- **Amended 2026-10-17 (ADR-141):** the invariant now carves out one surface — a verify or review
  answer states a level that the gate **derives from that answer's own rows and cross-checks**. Every
  other carrier listed above stays retired, including verdict-artifact fields and receipts.

**Amendment (2026-11-13, operator-directed) — the answer-text gates are retired.** The decision
named `evidence-citation`, `evidence-hedged` and the findings-disposition scan among the evidence
gates read. Those lints, the anchor checks and the residual sweep are removed: they parsed
free-form answer prose, failed work that was complete, and cost a retry round per failure. Done
now requires a green gate receipt for the tree plus one reviewer verdict; task sections are prose
that nothing parses. The binding invariant above is unchanged and now holds without exception for
answers (ADR-141 is superseded). Rejected: keeping the lints as advisory warnings (the same
re-import pressure this entry already records).

## ADR-139: SDLC Commands Resolve Through a Project-Bound Action Map

- **Status:** Accepted (implemented) · **Date:** 2026-10-16 (implemented 2026-10-17) · **Feature:** A92
  · **Extends:** ADR-130, ADR-119
- **Decision:** Spur owns a closed vocabulary of reserved SDLC actions (`build`, `lint`, `test`,
  `check`, `check-feature`, `rules-pre`, scoped `*-changed`, …). A project binds them in
  `.spur/config.yaml` `builder.actions` (string = shell command, list = fail-fast composite of
  action names), over a `builder.preset` (`bun` default, `none`). `spur self exec <action>` is the
  single executor. The quality gate, task-pipeline, feature-verification and wrapup workflows
  resolve their commands through the map; no engine or shipped-workflow default names `bun`,
  `bunx` or `biome`. Explicit `--vars` / `--cmd` overrides keep precedence. Alternatives rejected:
  `<runner> run <script>` over `package.json` (keeps the npm assumption) and runtime stack
  detection (unreliable in monorepos; allowed only as `spur self init` seeding).
- **Why:** the gate's light tier hard-codes bun literals with no override, so non-bun projects
  cannot run the task pipeline; three Spur repos re-derive the same script vocabulary by hand.
- **Consequence:** the `bun` preset reproduces today's commands, so existing projects need no
  config change; stack-neutral projects set `preset: none` and declare actions. Plugin prose
  moves from `bun run <script>` to `spur self exec <action>`.
- **Retains:** ADR-130 placement rules (applied, not rewritten), ADR-119 feature-scoped repo-wide gate.
- **Detail:** [SDLC actions](design/sdlc-actions.md).

## ADR-140: One Workflow Interpreter; `agent.run` Dispatches a Work Item to Any Executor

- **Status:** Accepted (implemented) · **Date:** 2026-10-17 (implemented 2026-10-18, feature D65)
  · **Amends:** ADR-047, ADR-087, ADR-117, ADR-126, ADR-134 · **Supersedes:** ADR-071
  · **Sequenced after:** feature A92 (ADR-139)
- **Decision:**
  1. **One interpreter.** The engine (`spur workflow run` / `spur workflow continue`) evaluates
     every guard, transition and deterministic action for every surface. A host session never
     re-interprets workflow YAML; the inline driver reduces to a loop: run → do the returned work
     item → continue.
  2. **One dispatch contract.** `agent.run` emits a work item (stage, skill, prompt, declared
     inputs, `expectFiles`, owned task sections) to a resolved executor and completes on a durable
     receipt. Executors: **host** (the run pauses and returns the work item; the host session
     performs it, natively or through its native subagent per the ADR-047 0508 amendment, then
     continues), **subprocess** (`spur agent run`) and **fleet** (the ADR-126 inbox message plus
     `coordination_runs` receipt). The ADR-126 A4 receipt rules bind all three: a wait timeout is
     outcome-unknown, and only a definite failed/not-started receipt re-dispatches. Workflow YAML
     never names a surface; `--agent` / role resolution picks it (ADR-087 selector unchanged).
  3. **Self-contained stages.** A work item is executable by a fresh session: its prompt plus
     declared inputs carry everything; no stage relies on host conversation memory.
     `spur workflow validate` lints it.
  4. **Typed builtins.** Gate, decision, commit-guard and corpus-transition steps are engine
     builtins, not shell actions; project commands run through `spur self exec <action>` (ADR-139).
  5. **Judgment is a decision.** Routing and operator gates (approve, escalate, idea-eval, design
     approval) are `spur decision` catalog points (ADR-134). Interactive runs route the gate to
     the operator responder; under `--auto` the configured maker answers it, with the catalog's
     declared fallback on degrade. The `--auto` gate table in each command is that mapping.
  6. **Engine-owned leases.** One host-wide full-gate lock (the task 1127 scope: the measured
     contention was 43 of 64 gates overlapping across sessions and worktrees on one host), the
     per-task worktree (ADR-127) and fleet occupancy are acquired and released by the engine, not
     by driver prose.
  7. **Evidence is a tree-hash gate receipt plus the review verdict.** A PASS gate receipt keyed by
     the git tree hash is reused while the tree hash is unchanged and invalidated when it moves; the
     proof-digest chain (`proofDigest`/fingerprint, receipt preconditions, `verifiedOutcome`,
     proof-window tripwires) is retired.
- **Why:** measured 2026-10-16/17 over 32 run summaries (2550 min), driver overhead was 815 min
  (32%) and the test-fix loop (~450 min) exceeded implement (356 min). The slow runs spent their
  time in a host session re-executing engine mechanics — polling backgrounded gates, hand-rolled
  gate/proof scripts, ~230k input tokens per driver turn — and ADR-117 made that second
  interpreter also report every boundary through eleven `workflow inline` bookkeeping verbs plus a
  parity checker. One interpreter removes the duplicate rather than auditing it. The proof chain
  reached `verifiedOutcome` on 4 of 274 tasks in 30 days (195 `proofAbsent`) because operators
  skip it; a tree hash certifies the same "unchanged since the gate" fact ADR-071 wanted with no
  stage-level bookkeeping. Fleet support becomes structural: an executor is one dispatch target,
  not a parallel workflow catalogue (rejected by ADR-126).
- **Consequence:** ADR-117's obligation collapses onto the engine — the only surface that executes
  actions — so `spur workflow inline *`, `scripts/commands/inline-pipeline-parity-check.ts` and
  `inline-execution-contract.test.ts` are deleted once every shipped workflow is migrated; until
  then, migrated and unmigrated workflows coexist and the inline driver serves only the latter.
  Gate time and receipts are reported from engine traces (the run-summary receipt lookup keyed by
  run id instead of WBS is fixed with it). Host-executor runs hold a paused run between work items,
  so `spur workflow continue` must accept the work-item receipt idempotently. Rollout: pilot on
  `feature-verification.yaml` plus one E2E executor matrix on a fixture workflow (host ×
  subprocess × fleet, identical trace and receipt shape), then `task-pipeline.yaml`, then
  `idea-pipeline.yaml` — the only other inline-driven workflow. wrapup, pr-review,
  history-anatomy and wayfinder-resolution already run on the engine; they gain fleet dispatch
  through item 2 and must pass the item-3 lint.
  `task-lifecycle.yaml` and `feature-lifecycle.yaml` are out of scope.
- **Alternatives rejected:** keep two interpreters and harden parity (the measured overhead is the
  parity); run every stage as a subprocess (loses the host session's context and the operator's
  native subagent); a fleet-only workflow catalogue (ADR-126).
- **Retains:** ADR-047 selector table and host-owned operator interaction, ADR-087 inline default
  and substitution, ADR-121 session-pinned subprocess dispatch, ADR-126 opt-in fleet and receipt
  semantics, ADR-127 worktree isolation, ADR-138 invariant (gates read only deterministic evidence).

## ADR-141: Answer Confidence Is Derived From the Answer and Cross-Checked

- **Status:** Accepted · **Date:** 2026-10-17 · **Supersedes:** the ADR-138 amendment's blanket
  "no HIGH|MEDIUM|LOW label anywhere" invariant, **for the two answer artifacts only**
- **Superseded (2026-11-13, operator-directed):** retired by the ADR-138 amendment of the same
  date. Verify and review answers carry no `Confidence:` line, nothing derives or cross-checks
  one, and `answer-confidence.ts`, `verify-answer-lint` and the `review-contract` violations are
  removed. Why: the level summarized rows that the retired answer lint had to parse first, so it
  could not outlive that lint. The text below is history.

Full text moved to [docs/00_ADR-history.md#adr-141-answer-confidence-is-derived-from-the-answer-and-cross-checked](00_ADR-history.md#adr-141-answer-confidence-is-derived-from-the-answer-and-cross-checked).

## ADR-142: feature-lifecycle Owns Feature State and Feature Verification

- **Status:** Accepted · **Date:** 2026-10-17 (accepted 2026-10-18, task 1252) · **Feature:** D66 ·
  **Amends:** ADR-119's consequence (the feature-scoped pass runs as its own workflow)
- **Decision:** feature state has one workflow owner, `feature-lifecycle`. Entering `verifying` runs
  `spur feature check <id> --verify` (folded from `spur feature verify` on 2026-12-01; `spur feature verify`
  is retained for one release as a deprecated alias) from a `shell` onEnter action, and the verification
  receipt's verifier identity is the resolved `feature-lifecycle` definition. `feature-verification.yaml` is
  deleted, and `wrapup-pipeline` no longer requests feature transitions.
- **Why:** the separate workflow wrapped one verb and needed a nested-run workaround (1147 R4) to run
  from the lifecycle. Three writers of feature state (lifecycle, wrapup, idea handoff) made
  `feature-transition→failed` a wrap-up failure mode rather than a lifecycle one.
- **Retains:** ADR-119's rule that a feature is not done until the repo-wide pass records PASS; the
  strict `verifying→done` guard; the receipt files and digest chain.
- **Consequence:** receipts recorded under the old verifier name are stale after upgrade and need one
  `spur feature verify <id>`. Project overrides of the deleted workflow stop applying.
- **Detail:** [workflow consolidation](design/workflow-consolidation.md).

## ADR-143: The Inbox Is a Spur-Owned Service With One Writer

- **Status:** Accepted · **Date:** 2026-10-19 · **Feature:** G11 · **Amends:** ADR-057 (the inbox
  remains the only agent transport; this fixes its ownership and identity model)
- **Decision:**
  - Each fleet member has exactly one inbox. A fleet member is one declared member slot in one project,
    addressed by `<project-slug>-<member-id>`; each replica is its own slot. Processes, runs and guest
    sessions that serve a member consume its inbox but never own one. Hand-authored specs, guest ids,
    `operator` and `spur` are addresses with one inbox each. Inbox keys never hold a process, run or
    generation id.
  - `InboxService` in `packages/app` is the sole reader and writer, over a Spur-owned `InboxDao` and
    schema in `packages/domain`. Spur no longer imports ts-db's `InboxMessageDao`.
  - Every mutation commits the message row and its `system_events` row in one transaction. Status
    transitions are guarded by the expected prior status.
  - A claim carries a lease that a sweeper reclaims.
  - The human operator is the reserved id `operator`, and system-originated messages use `spur`.
  - Messages carry `kind` (`chat` | `request`); only requests are reconciled against runs.
    `request_key` is an idempotency key only, and task and parent-run linkage are columns.
- **Why:**
  - Keying by member, not process, keeps queued input across respawns and gives replies a live
    address; run receipts already record which process consumed a message.
  - Split ownership (a ts-db DAO, Spur migrations, five bypassing modules, drain logic in the CLI
    transport) produced four human identities, replies that were lost or threw, terminal input
    delivered twice, and claims stuck in `injected`.
  - Chat traffic was misreported as unresolved work, and metadata had to be parsed out of keys and
    body envelopes.
- **Retains:**
  - ADR-057's inbox-only transport and terminal-write ban.
  - ADR-121 guest occupancy.
  - ADR-132's rule that every execution is a run.
  - The G61 receipt and hold semantics, now scoped to `kind = request`.
- **Consequence:**
  - Migration 0054 drops and recreates `inbox_messages`; existing messages are discarded by
    operator decision.
  - `/api/messages*` and `/api/project/requests` are replaced by an oRPC inbox contract.
  - `spur message` gains `show` and `read`, and `send` defaults to the orchestrator.
  - Terminal stdin no longer enqueues messages.
- **Detail:** [inter-agent control plane](design/inter-agent-control-plane.md) §13;
  [plan](plans/2026-10-19-inbox-module-refactor.md).

## ADR-144: Changelog Claim Confidence Is Derived From Its Anchors and Cross-Checked

- **Status:** Accepted · **Date:** 2026-10-21 · **Extends:** ADR-141 · **Amends:** the changelog
  "no confidence ratings" clause ADR-138 retains
- **Decision:** a changelog claim bullet's `<!-- src: … -->` comment carries one
  `· confidence: HIGH|MEDIUM|LOW` token. The level is a **function of the anchors in that comment**,
  not a judgment, and the repo-wide check recomputes it and fails on disagreement. A `:1` anchor
  locates nothing a reader could not take from the bare path, so it counts as whole-file evidence.

  | Derived | When |
  | --- | --- |
  | `HIGH` | every anchor is a repo `path:line` beyond line 1, and each resolves (file exists, line within it) |
  | `MEDIUM` | every anchor resolves, but the set is not all line-precise — an http(s) URL, a path without a line, or a `:1` anchor |
  | `LOW` | an anchor does not resolve (missing file, line past EOF) or the comment lists none |

  Rejections: `confidence-vocabulary` (a token outside the three), `confidence-mismatch` (stated
  level ≠ derived), `confidence-missing` (an anchor in the newest release section states no level;
  older sections are cross-checked where they state one, never retro-levelled).
- **What it is not:** not self-assessment — a `HIGH` over URL-only or dead anchors is rejected, which
  is the failure ADR-138 was written to stop. Not the retired asserted family (verdict-artifact
  fields, feature-receipt levels, `ackLowConfidence` vars, per-finding history-anatomy confidence,
  the docs rule family): those stay dead. Not ADR-141's answer lanes, which keep
  `packages/app/src/services/answer-confidence.ts` as their owner.
- **Why:** the anchor comment records *where* a claim points; it does not record whether that pointer
  is still live. A `path:line` drifts with every refactor and nothing notices — the 2026-10-21 pass
  over `CHANGELOG.md` found 183 anchors, 79 levelled, and one stating `HIGH` over a whole-file anchor.
  Deriving from resolvability records anchor composition (re-runnable line vs external or whole-file
  citation vs dead pointer), which no artifact recorded, and the cross-check makes it evidence rather
  than assertion — the test ADR-138's amendment set for any re-introduction.
- **Consequence:** `dev-operations.md` §8 step 7 and `dev-changelog.md` state the level instead of
  denying it; the generator's claim pass now emits the derived level per bullet. The changelog lane's
  derivation lives in its checker (`repo-wide-tests/changelog-confidence.test.ts`) because it needs
  tree resolution, and shares the three-token vocabulary with the answer lanes.
- **Retains:** ADR-138's invariant for every other surface; ADR-141's answer-lane derivation,
  rejections and owner module unchanged.
- **Amendment (2026-11-13):** ADR-141 is superseded, so the changelog lane is the only surface
  that states a derived level; the references above to the answer lanes and their owner module
  are history. This entry's own decision is unchanged.
- **Detail:** `repo-wide-tests/changelog-confidence.test.ts`;
  `plugins/sp/skills/spur-dev/references/dev-operations.md` §8 step 7.

## ADR-145: Keyed Fleet Work Runs as Correlated Turns Behind the Existing Traced Action

- **Status:** Accepted (implemented 2026-10-26) · **Date:** 2026-10-21 · **Feature:** G74 · **Extends:** ADR-140, ADR-143
- **Decision:**
  - The orchestrator's scheduling tick is independent of its conversation consumer: a held model
    response never blocks wake/reconcile/select/enqueue. One fenced scheduling owner remains.
  - Keyed requests may execute as correlated turns in a warm, policy-compatible worker process. The
    turn is dispatched through `AgentRunActionRunner` / `runFleetWorkItem`; the existing artifact,
    action-contract, permission and receipt checks remain the only success authority.
  - Transport acceptance, native terminal result and validated completion are distinct records.
    Outcomes normalize to success, failure, interrupted, not-started or outcome-unknown; an unknown
    writing turn is reconciled before any replacement and is never replayed automatically.
  - Reusable process/protocol mechanics belong to a released ts-ai-runner facade; Spur adds no
    duplicate transport. Unsupported persistence falls back, before acceptance, to resume then one-shot.
  - Process reuse never implies conversation reuse: independent review starts a fresh conversation.
- **Why:** keyed work bypasses persistent stdin to keep its durable receipt, so a warm member did not
  give warm task execution, and a stdin write proves acceptance only. A second persistent executor would
  duplicate validation and recovery; extending the traced seam serves both supervised and attached
  (ADR-146) occupants.
- **Retains:** ADR-143 inbox ownership; one active turn per worker; one writer per worktree; reviewer
  independence and required gates.
- **Consequence:** first batch Codex (App Server), Claude Code (stream-json) and Pi (RPC), each behind an
  exact-version qualification; Grok Build and Antigravity CLI are batch 2. Gains are claimed only from
  the shared measurement receipt.
- **Detail:** [fleet task turns](design/fleet-task-turn-execution.md);
  [measurement contract](plans/2026-10-21-fleet-performance-measurement.md).

## ADR-146: Verified Live Sessions Occupy Declared Members; Guests Stay Message-Only

- **Status:** Accepted (implemented 2026-10-26) · **Date:** 2026-10-21 · **Feature:** G75 · **Extends:** ADR-121, ADR-143, ADR-145
- **Decision:**
  - A cooperating live session may bind to one enabled declared member (`spur agent join --member`)
    only after project, session, process, executor-policy and capability proof; binding is fenced by
    occupancy generation and lease epoch. Without `--member`, join stays guest-only.
  - Guests remain concrete-address message participants and never enter role selection or satisfy
    `requiresCapabilities`.
  - Readiness (ready/busy/blocked/draining) is explicit; human work keeps priority and fleet turns
    start only at a safe yield. Detach drains, never kills the human-owned process, and leaves
    possibly executed work outcome-unknown until reconciled.
  - Attached stage work uses the ADR-145 turn contract; a delivered message never completes a stage.
  - Guest leases renew independently of inbox waits, so long work keeps its identity.
- **Why:** PID registration alone exposes no prompt or completion channel, so universal PID takeover
  is rejected; binding to existing declarations reuses role selection, inbox and G74 validation
  instead of a second scheduler.
- **Retains:** ADR-057 terminal-write ban; ADR-121 guest occupancy defaults; ADR-143 one inbox per member.
- **Consequence:** an additive `--member` flag on the existing `agent join` (public-surface consent
  required at task refinement); portable pull is the baseline for Codex, Claude Code and Pi; native
  wake channels are optional per-version adapters.
- **Detail:** [verified attached occupants](design/fleet-attached-occupants.md).

## ADR-147: zg Is an Optional External Search Dependency Behind One Adapter

- **Status:** Accepted (implemented by A34, A341) · **Date:** 2026-11-03 · **Feature:** A34 · **Extends:** ADR-021, ADR-051
- **Decision:**
  - Semantic (vector) search is delegated to the operator-installed `zg` (`@zvec/zvec-grep`) CLI,
    resolved on PATH like `rg` and `sg`; Spur never bundles, installs, indexes for, or reimplements it.
  - Exact search uses `rg --json` directly so it works without zg; fuzzy search degrades to an
    explicit `skipped` reason, never a failure, when zg or its index is unavailable. The default
    `auto` mode runs fuzzy only when zg and its index are present; `exact` and `fuzzy` are overrides.
  - Exactly one module (`ZgAdapter` in `packages/app`) knows zg's CLI and output grammar; unknown
    output fails loudly with the zg version. Results normalize to one contracts DTO.
  - Public surface: one verb, `spur self search`, plus a local-server-only search contract and Board module.
- **Why:** local-first semantic retrieval without owning embedding/index internals; one adapter
  contains the risk that zg 0.2.x emits markdown only (no `--json`).
- **Retains:** ADR-021 thin transports; ADR-051 consent for the one new verb; no stored API keys.
- **Consequence:** zg upgrades are validated by golden parser fixtures; an MCP- or JSON-based
  transport can replace the parser without a DTO change.
- **Amendment (task 1340):** the standalone installer may optionally install missing zg and a2a
  without bundling them into Spur. Detection is independent and idempotent: Homebrew is preferred,
  npm is the zg fallback, and the official a2a installer is the a2a fallback. Missing managers or
  failed installs warn with the manual command and never abort the verified Spur installation;
  `SPUR_INSTALL_ZG=0` and `SPUR_INSTALL_A2A=0` disable each optional step.
- **Amendment (feature A341):** an operator-declared `bootstrap.scheduler.jobs` entry may run
  `zg --index` on a schedule through the existing `scheduler.custom` path; the shipped config
  example carries it as `zg-index-refresh`. The search service, adapter and `spur self init` still
  never index, and Spur ships no built-in zg job: the operator owns the entry, its cadence and cost.
- **Detail:** [hybrid search](design/hybrid-search.md).

## ADR-148: A2A Is a Hidden Member Transport Under the Inbox

- **Status:** Accepted · **Date:** 2026-11-14 · **Feature:** G8, G9 · **Amends:** ADR-057, ADR-126 · **Extends:** ADR-143, ADR-051
- **Decision:**
  - Users dispatch work to a fleet member **by name**, manually (`spur agent run --agent <member>`)
    or automatically (workflow step, `gtd` strategy). No command, step option or run variable names
    a transport or a dispatch surface.
  - Spur picks the delivery per dispatch: a live local member takes a warm inbox turn; a member
    declared with an Agent2Agent v1.0 card takes an A2A turn; a local member that is not live runs
    cold on the subprocess surface. All three end in the same receipt.
  - A2A sits **under** the inbox, not beside fleet: the keyed inbox request stays the durable,
    idempotent record and A2A is the member's turn driver. `agent.run` gains no fourth surface.
  - ADR-057 is narrowed: A2A is permitted where Spur crosses a process tree it does not own.
    Same-machine members keep inbox delivery and do not address each other over A2A.
  - ADR-126 is amended: for a local member, cold fallback on a definite `not-started` is the default
    rather than opt-in, and the receipt records it. `outcome-unknown` still never re-dispatches.
  - The client is the operator-installed `a2a` CLI on PATH, known to exactly one `packages/app`
    service. The remote task id is stored before any wait and is never re-sent. A2A work is read-only
    by default; write-shaped work requires the card's write-fencing extension.
  - The fleet plumbing verbs `join`, `leave`, `wait` and `report` are hidden from default
    `spur agent --help`; none is removed or changed.
  - `spur serve` may serve A2A (feature G9): opt-in, off by default, bearer-token authenticated, a
    facade over `InboxService` and `coordination_runs` with no second inbox writer.
- **Why:** the operator's complaint about fleet is daily-use weight (daemon, start step, occupant
  vocabulary), not wire speed; and Spur cannot reach agents it does not run. A2A fixes the second
  without the user learning it; the name-plus-ladder model fixes the first. A2A as a replacement for
  inbox/fleet stays rejected: it has no idempotent delivery, durable receipt or write fencing, and
  `a2a server --exec` is a cold, in-memory, per-request spawn.
- **Retains:** ADR-143 one inbox writer; ADR-145 warm turns; ADR-126 A4 outcome meanings; ADR-051
  consent for the member-id address and the new member keys; no stored credentials.
- **Consequence:** `spur serve` becomes an accelerator rather than a prerequisite. Worktree-mutating A2A work
  is admitted only for a member whose card declares its own write fencing (G9). The real-agent latency baseline is decoupled and low priority.
- **Amendment (2026-11-15 · task 1337):** the extension URI is `urn:spur:write-fencing:v1`. A card
  that declares it has fenced its own tree, so write-shaped work is admitted; the sender checks the
  card before enqueue and before send, preserving the read-only refusal for every card without it. A
  completed task returns its answer through the inbox and carries `metadata.remoteBranch`; the
  sender records the branch but never fetches or merges it.
- **Amendment (2026-11-21 · feature A82):** the Agent Card route is **public**; every other `/a2a`
  route stays bearer-only. A card holds only discovery data drawn from the user-level config
  (name, role, skills, card URL, the write-fencing extension), never a token, and the A2A
  discovery convention expects cards to be fetchable without credentials. Access control in front
  of public cards belongs to the deployment edge (Cloudflare Zero Trust), not to Spur.
  CancelTask stops only the run behind that task: the member loop keeps running and claims its
  next request. `metadata.remoteBranch` is read from the member's lane tree when lane mode is on.
- **Amendment (2026-12-03 · feature G81 · Accepted — consents A2A-1 [1510 Q&A], C2 [1511 Q&A; `g81-ephemeral-turn-perf.json` p50 ratio 1.0337 ≤ 1.10], A2A-2 [1512]; real-agent proof `g81-real-agent-a2a-receipt.json` [1515]):** the A2A v1.0
  Task becomes the **single dispatch contract** for every member, local or remote; the inbox and
  `coordination_runs` remain the store. One `packages/app` task service owns send/get/cancel/card and
  local callers reach it without HTTP; `apps/server` only binds routes. The ladder becomes card
  resolution: a local card is served by a live member loop or an ephemeral one-task loop that
  replaces the cold-subprocess rung; a remote card goes through the `a2a` CLI. Results use A2A
  TaskState plus Spur metadata carrying the ADR-126 A4 meanings. Guests/attached occupants and the
  hidden `join|leave|wait|report` verbs are removed. Same-machine members still never talk over the
  A2A wire, so ADR-057's narrowing and ADR-145 warm turns stand; A2A as the store stays rejected.
- **Detail:** [A2A member transport](design/a2a-member-transport.md).

## ADR-149: The Fleet Runtime Is the One Orchestration Kernel; Write Dispatch Is Worktree-Isolated and Lands Through a Gated Queue

- **Status:** Accepted (design) · **Date:** 2026-11-15 · **Feature:** G76 · **Amends:** ADR-127, ADR-126 A4 · **Extends:** ADR-140, ADR-145, ADR-148
- **Decision:**
  - `StrategyRuntime` is the only multi-task orchestrator. `/sp:dev-run --all --schedule parallel` becomes
    a client that authorizes a frozen set and runs the same fenced tick in a foreground loop when
    `spur serve` is absent; the skill no longer drives worktrees or integration.
  - Every write-shaped fleet dispatch runs in its own worktree lane cut from the base tip. The write
    slot is keyed by worktree realpath, so "one writer per worktree" admits up to
    `agent.fleet.maxWriters` concurrent writers (default 1) instead of one per project.
  - A candidate is admitted only when its prerequisites are **integrated** (a landing receipt
    exists), it shares no declared file with an in-flight candidate, and a writer lane is free.
    Dispatch attempts, not corpus status read from the base tree, decide in-flight.
  - Landing is one serialized, engine-owned queue: rebase onto the base tip, gate the rebased tree
    unless its tree hash matches a PASS receipt, `--ff-only`, persist run evidence, sync each touched
    feature once. A conflict aborts and retains the lane; there is no automatic resolution. A remote
    A2A `remoteBranch` enters the same queue, and Spur's gate is its trust boundary.
  - One coder member drives a task's whole pipeline run in its lane; the orchestrator never splits
    pipeline stages across members. Reviewer-role stages resolve to a fleet reviewer member through
    the existing role path.
- **Why:** the fleet was deterministic and fenced but serial — one in-flight dispatch held every
  candidate — and had no isolation or integration stage, while the parallel skill path had both but
  ran ~1,800 lines of git lifecycle prose through LLM context, the driver overhead ADR-140 removed
  elsewhere. The two schedulers also disagreed on dependency readiness (done vs integrated).
- **Alternatives rejected:** keep writers serial and parallelize only read/review turns (little
  throughput); keep both orchestrators (two correctness rules, duplicate maintenance);
  orchestrator-level stage splitting (a second FSM over `task-pipeline`, ADR-022); always re-gate
  at landing (serializes every landing on the host-wide gate for no added safety when the tree is
  unchanged); speculative batched merge queues (deferred until receipts show re-gating dominates).
- **Consequence:** throughput is bounded by the host-wide gate lock (ADR-140 §6), so the gain is in
  overlapping implementation; lanes need crash reconciliation against `git worktree list`; the
  inbox stays the only transport and no public noun or verb is added.
- **Retains:** ADR-022, ADR-057, ADR-119 (feature-scoped sync), ADR-138 (deterministic evidence
  only), ADR-143, ADR-145 (fresh reviewer conversations).
- **Detail:** [fleet orchestration lanes](design/fleet-orchestration-lanes.md);
  [plan](plans/2026-11-15-multi-agent-task-orchestration.md).

## ADR-150: The Board Shares Shell Primitives With Native Contributions Through Its Runtime Facade

- **Status:** Accepted (design) · **Date:** 2026-11-16 · **Feature:** A81 · **Amends:** ADR-128 · **Extends:** ADR-081
- **Decision:** The Board exposes one Spur-owned UI module (`@gobing-ai/spur/board/ui`) of shell
  primitives to native contributions as an additional explicit facade specifier emitted from the
  renderer's client build graph. Built-in shells render the same primitives. Types ship
  declaration-only; contributions ship no host CSS. Root `DESIGN.md`'s module-shell rules bind
  built-in and downstream modules alike.
- **Why:** ADR-128 shared only React and React Router, so downstream modules re-implemented the
  ADR-081 shell in look-alike CSS and drifted (knowledge-kit's three modules). Sharing the host's own
  components makes parity structural and lets theme and restyle changes propagate.
- **Alternatives:** A documented contract plus a shipped token stylesheet avoids a new runtime
  promise but remains imitation; a project-specific Board build (ADR-128 fallback) shares everything
  at the cost of a portable build kit and full rebuilds.
- **Consequence:** Spur owns a versioned UI prop contract (`uiKitVersion` in `board-runtime.json`)
  in addition to the React ABI; adding a kit component is a public promise. `contributionApiVersion`
  stays 1.
- **Detail:** [Board module UI kit](design/board-module-ui-kit.md); [downstream Board module contract](design/downstream-board-modules.md).

## ADR-151: Local Projects Share One Gateway Port by Path Prefix; the Gateway Runs as a User LaunchAgent

- **Status:** Accepted 2026-11-17 (operator consent for the three new surfaces; tasks 1357–1362 shipped) · **Date:** 2026-11-16 · **Feature:** K4 · **Amends:** ADR-037 (supersedes K1's "no daemon / launchd out of scope")
- **Decision:** One long-lived gateway (`spur self serve --gateway`) listens on a fixed port and
  reverse-proxies `/<prefix>/*` to each local project's own `spur serve` on an internal loopback
  port, starting or adopting it on demand. The gateway alone adapts requests and responses (host
  guard, CSRF against the public origin, `Host`/`Origin` rewrite, HTML/`Location` rebasing with a
  `spur-base` meta), so project serves stay unchanged. Local registry entries gain an optional
  `prefix` (default derived from `name`); remote entries keep `host`+`port` and are never proxied.
  On macOS `spur self install --daemon` keeps the gateway always on as a user LaunchAgent with
  `KeepAlive` and `AbandonProcessGroup`, so project serves survive gateway restarts and are
  re-adopted through the registry.
- **Why:** Per-project dynamic ports break fixed-port tunnel ingress on every restart and tie serves
  to terminals. A proxy keeps every project-scoped runtime (DB, fleet, scheduler, job worker, owner
  lock) process-isolated and reuses the ADR-037 registry and the existing start/adopt path.
  Gateway-side adaptation avoids changing N serves, version skew and a forwarded-header trust surface.
- **Alternatives:** A single multi-tenant `spur serve` (XL refactor of process-scoped runtime, one
  failure domain); host-based routing (no Board base-path work, but wildcard DNS and tunnel config —
  the fallback if the runtime base regresses); serve-side `X-Forwarded-*` trust (N serves, skew);
  pinned ports with one ingress rule per project (no daemon, N rules); an external Caddy/nginx
  (non-Spur toolchain, still needs stable ports).
- **Shipped surface (2026-11-17):** `spur self serve --gateway [--port] [--host]`,
  `spur self install --daemon [--port] [--json]`, `spur self uninstall [--daemon]`,
  `spur self status` (reports the LaunchAgent), `spur projects add --prefix <slug>`,
  `spur projects list` URL column, `server.gateway.{port,allowedHosts}`, and the registry `prefix`
  field with `resolveProjectPrefix`/`findPrefixCollisions`. `GET /api/projects` carries `prefix`,
  `url` and the registry `findings` (prefix collisions, duplicate paths). The daemon lifecycle is
  flat — `spur self install --daemon` / `spur self uninstall` / `spur self status`. The hidden
  `spur self daemon <action>` alias added on 2026-11-17 was **removed** on 2026-11-18 (task 1387):
  one spelling per action, and `spur self daemon` is now an unknown command. The Board's module kit publishes `basePath`/`withBase`/`resolveApiUrl` (`BOARD_UI_KIT_VERSION`
  1.1.0).
- **Consequence:** The Board must be base-path aware at runtime (relative built chunks plus a
  `basePath()` helper); all local projects share one browser origin, so per-project `localStorage`
  keys are namespaced, each tab keeps one planning-event stream (HTTP/1.1 caps six connections per
  origin), and module JS of one project can reach another project's API (accepted under local
  operator trust). Access control for tunnel exposure lives at the Cloudflare tunnel, not in Spur.
  The gateway is IPv6/IPv4 sensitive: it binds `server.host` (`localhost` → `::1` on macOS), so
  gateway health probes target `localhost`, not `127.0.0.1`.
- **Amended 2026-11-23 (task 1444):** canonical local public URL identity is always
  `http://<gateway-host>:<gateway-port><prefix>` (default `localhost:3000`), independent of gateway
  liveness or whether the caller arrived on a legacy direct-port page. There is no per-port public
  fallback for a registered local project; gateway/upstream availability is reported separately.
  Direct-root API/start responses return an absolute canonical URL, while gateway-forwarded
  responses keep the current origin and forwarded scheme. Same-path local/remote entries are
  selected by path + host, and `/api/projects/start` accepts additive optional `host` so the exact
  entry reaches `startRegisteredProject`. Internal loopback URLs remain private start/diagnostic
  values; remote entries and explicit `--server`/`--url` overrides are unchanged.
- **Amended 2026-11-25 (K44 1450):** the gateway-hosted root `/mcp` has no config of its own. The
  K41 `server.gateway.mcp` block and `SPUR_GATEWAY_MCP_ENABLED`/`SPUR_GATEWAY_MCP_AUTH_ENV` are
  removed; `server.mcp` (switch, `authEnv`, `allowUnauthenticated`) drives the root endpoint, and the
  gateway forwards the same token to each project's loopback `/mcp`. The separate credential was no
  real boundary — the same origin already proxies `/<prefix>/mcp` under that global token — and it
  cost a second token, an inheritance rule and a split Codex allowlist. The process split (gateway vs.
  per-project serves) is unchanged. Operator-approved breaking config change; a legacy block is
  dropped by the schema and has no effect.
- **Detail:** [Project gateway](design/project-gateway.md); [project switcher](design/project-switcher.md).

## ADR-152: spur serve embeds a stateless MCP 2.0+ server that delegates to spur-app services

- **Status:** Accepted 2026-11-17 (feature B9, tasks 1370–1374 shipped) · **Date:** 2026-11-17 · **Feature:** B9 · **Amended:** 2026-11-17 (task 1379), 2026-11-20 (1417), 2026-11-22 (B93 1431), 2026-11-25 (K44 1450)
- **Amended 2026-11-17 (task 1379):** the five built-in tool names moved into the `sp` namespace
  (`sp_task_show`, `sp_task_list`, `sp_workflow_status`, `sp_workflow_run`, `sp_workflow_continue`) —
  a breaking rename with no alias period; a call to an old unprefixed name is refused with a rename
  hint. Built-ins are Spur's in every project, independent of any future project namespace (1380).
- **Amended 2026-11-22 (B93 1431):** the protocol-revision policy is stated rather than implied.
  **Accepted** = any `YYYY-MM-DD` revision **≥ `2026-07-28`** (an open-ended floor; nothing above it
  needs registering). **Pre-2.0 clients are supported only through `spur mcp`** — the stdio bridge
  translates the legacy lifecycle — while direct HTTP rejects them with
  `400 PROTOCOL_VERSION_UNSUPPORTED`, naming both the floor and the bridge. **Consequence:** an agent
  counts as `mcp-http` only if its HTTP client speaks at or above the floor; every other agent is
  `stdio-bridge` or unsupported. The legacy list is one vocabulary shared with the bridge
  (`2024-11-05`, `2025-03-26`, `2025-06-18`, `2025-11-25`). This is **Spur policy**, chosen for a
  stateless-only server: the MCP specification does not require a server to accept older revisions,
  and negotiation/downgrade is rejected in §Alternatives. (The `2026-07-28` floor itself comes from
  the MCP 2.0+ stateless transport this module implements; the citation lives with the transport
  adapter, `apps/server/src/modules/mcp/protocol.ts`.)
- **Amended 2026-11-24 (B91 1447):** project-owned downstream MCP tools declared in
  `plugins/<namespace>/mcp-tools.yaml` may execute a fixed command argv per call via
  `NodeProcessExecutor` (no shell, discrete argv elements, `server.mcp.authEnv` blanked from child
  env, bounded timeout and stdout). This amendment applies strictly to operator-authored,
  project-local manifests — the same trust boundary as workflow `shell` actions (ADR-012: local
  plugins are operator-trusted and sandboxing is out of scope). Built-in `sp_*` tools continue to
  delegate exclusively in-process to `@gobing-ai/spur-app` with no CLI spawn.
- **Amended 2026-11-25 (K44 1450):** `server.mcp` is the only MCP config. It governs this
  per-project endpoint and the gateway root `/mcp` (ADR-151 amendment of the same date) with one
  switch, one bearer token variable and the explicit `allowUnauthenticated` option. When that option
  is true, an unset token permits requests; a configured token remains enforced.
- **Amended 2026-12-24 (B94 1715):** manifest version-1 entries may declare an explicit
  `effect: read | write` (validated against `readOnlyHint`/`destructiveHint` in the runtime and
  mirrored JSON schema); an absent effect stays valid but never delegates a scoped caller. The
  app-owned manifest policy requires the effect's exact scope and the verified principal's project
  restriction, resolves one manifest entry per project call for authorization and dispatch, and
  keeps subprocess responses and audit rows sanitized (no raw child output or argument values).
  Gateway enforcement and integrated proof landed in B94 tasks 1716–1717; the sanitized proof
  receipt is `docs/reports/b94-manifest-mcp-e2e-receipt.json`.
- **Amended 2026-12-24 (G94 1712):** the per-surface `authEnv` and `allowUnauthenticated` settings
  and `server.allowUnauthenticatedApi` are retired. Config loading rejects them (and the
  `SPUR_MCP_AUTH_ENV` / `SPUR_A2A_AUTH_ENV` variables) with a migration message naming
  `server.auth.tokenEnv` / `server.auth.localApi`; the unified operator token named by
  `server.auth.tokenEnv` authenticates MCP, A2A, `/api/*` and the gateway, and manifest tools blank
  that variable from the child environment. `agent.fleet[].authEnv` is unaffected.
- **Decision:** `spur serve` mounts `mcpModule` on `POST /mcp` (registered in the server module
  registry, off unless `server.mcp.enabled`) speaking stateless MCP 2.0+ Streamable HTTP only: a
  `2026-07-28` protocol-version floor is enforced on every request and legacy versions
  (`2024-11-05`, `2025-03-26`, `2025-11-25`) are rejected, never negotiated. Requests are
  self-contained — no `initialize` handshake, no `Mcp-Session-Id` session store, no persistent SSE;
  answers are `application/json` or one request-scoped SSE frame. Bearer auth reads the token from
  the environment variable `server.mcp.authEnv` names (required at config load when enabled unless
  `allowUnauthenticated` is true; only the NAME is configuration, the value is never persisted).
  The `sp_*` built-in tool catalog — 41
  tools over eight domains since 1445, every name in the `sp` namespace (task 1379) — and three
  `spur://` resources (tasks/features/context) delegate directly to `@gobing-ai/spur-app` services —
  no CLI spawn, no second workflow state machine. Stdio-only agents reach the endpoint through the thin `spur mcp`
  NDJSON→HTTP bridge, which is transport-only (it forwards protocol headers and the bearer token and
  never duplicates tool execution). The gateway exempts `/<prefix>/mcp` from browser-origin CSRF —
  bearer-authenticated routes a cross-site simple request cannot produce — while keeping the host
  allowlist first for every path.
- **Why:** coding agents increasingly speak MCP, and Spur's harness surface was otherwise reachable
  only through the CLI and Board. Embedding one stateless endpoint in the serve that already owns
  the project runtime reuses `@gobing-ai/spur-app` as the single execution seam (ADR-021) with no
  second runtime, port or database. Statelessness keeps the trust posture of a loopback bearer
  endpoint: nothing to hijack between requests, and fail-closed config (enabled without `authEnv`
  fails the load unless `allowUnauthenticated` explicitly permits an unset token).
- **Alternatives:** a separate `spur mcp serve` process (a second runtime and failure domain
  duplicating DB/scheduler access); supporting legacy protocol versions and sticky sessions (a
  session store and SSE lifecycle inside a process-scoped serve, and a weaker default);
  CLI-spawning per call (the shell path ADR-057 forbids, with no structured results).
- **Consequence:** the tool/resource set is a public contract bounded by `@gobing-ai/spur-app`
  service signatures, and growing it requires surface consent. The bridge owns stdio compatibility.
  The server owns HTTP version enforcement, authorization, and execution.
- **Detail:** [Embedded MCP server](design/embedded-mcp-server.md).

## ADR-153: dsh Is Wrapped as a Coding Agent; Spur Never Hosts dsh (Cordis) Plugins

- **Status:** Accepted 2026-11-27 (proposed 2026-11-26) · **Date:** 2026-11-26 · **Feature:** B81
- **Decision:** Spur integrates DeepSeek Harness by dispatching to `dsh --profile headless --json`
  through the `deepseek` shim (binary `dsh`) that `@gobing-ai/ts-ai-runner` already ships, upgraded to
  the 0.2.x headless contract, like the other wrapped agents. dsh plugins reach
  Spur runs only transitively, through the operator's dsh profile. Spur does not load, translate or
  statically extract dsh plugins.
- **Why:** dsh plugins are in-process Cordis packages bound to dsh runtime services with no
  declarative manifest. Hosting them would embed a second agent runtime in Spur. Extraction
  would recover only the fragments that happen to be data. Wrapping reuses the executor seam
  unchanged and inherits the whole ecosystem at the cost of one shim upgrade.
- **Alternatives:** host a Cordis context inside Spur (a second runtime and a dsh-version coupling
  across Spur's core); extract skills/MCP declarations from plugin packages (partial, brittle, and
  duplicating what dsh already loads).
- **Consequence:** Spur's dsh support tracks the dsh headless argv and exit contract (exit 0 only for a
  completed final turn), so it is pinned to one version with a recorded-fixture test and the existing
  doctor capability-staleness report. Hooks and MCP installation into dsh
  profiles belong to Superskill (feature B811); Spur history-plane coverage of the importer's existing `deepseek` source is feature E11.
- **Detail:** [dsh agent integration](design/dsh-agent-integration.md).
- **Acceptance (task 1458):** the two-leg E2E passed on a real host against dsh 0.2.2-rc.1 — `dsh
  --profile headless --json` loaded the `sp-brainstorm` skill through the `skill` tool, and a bounded
  prompt ran through the `deepseek` executor with a Spur run record naming it (receipt:
  `.spur/run/e2e/dsh-executor-receipt.json`, test
  `apps/cli/tests/workflow/dsh-executor-e2e.heavy.test.ts`). The shipped `deepseek` executor entry
  stays **disabled** with no `tier`: the wrap is proven, but joining a default rung is an operator
  cost/quality opt-in for their own dsh profile, so nothing routes to dsh by default.

## ADR-154: Long External Jobs Are a Typed `job.await` Action That Records the Job Before Waiting and Never Re-submits

- **Status:** Accepted · **Date:** 2026-11-28 · **Feature:** D93
- **Decision:** Spur runs long remote jobs through a built-in `job.await` action over a three-verb
  downstream contract (`submit` / `status` / `cancel`, `spur.job/v1`). The action passes a stable
  idempotency key to `submit`, records the job on the run before the first status call, and on any
  re-entry resumes polling the recorded job. Cancelling the run calls the job's `cancel` verb.
- **Why:** downstream generators each hand-rolled submit/poll/timeout inside one blocking shell step,
  so a crash re-billed, cancel never reached the provider, and Spur could not show what a run waited
  on. Correctness comes from the record plus the idempotency key, not from where polling runs.
- **Alternatives:** a shared downstream polling library (fixes duplication only); a `shell`
  convention with `--async` (no job identity for cancel, progress or recovery); daemon-driven polling
  first (adds process release, not correctness — follow-up D94).
- **Consequence:** the action holds its worker while polling until D94 lands. Nodes hosting it must
  be `resumeRerun: true`; the idempotency key uses the action's author-stable `id`, never the per-execution
  engine `actionId`. Downstream projects adopt the contract per job kind; cross-process
  resource limits stay downstream until D95.
- **Detail:** [External jobs](design/external-jobs.md).

## ADR-155: Daemon-Waited External Jobs Pause the Run and Settle Through One Path

- **Status:** Accepted · **Date:** 2026-11-28 · **Feature:** D94
- **Decision:** `job.await` with `wait: daemon` records the job, enqueues a delayed, self-re-arming
  `workflow.external-job.poll` queue job and pauses the run. One app function,
  `settleExternalPause`, decides every external pause — success resumes skip-enter with the outputs
  as resume vars, failure or deadline CAS-fails the paused run — and both the serve handler and a
  manual `spur workflow continue` call it. `claimRunOwnership` makes the resume exactly-once.
  `wait: worker` stays the default.
- **Why:** a skip-enter resume treats the pausing action as complete, so a bare `continue` would skip
  an unsettled job and drop its outputs; routing every resume of an external pause through one
  settle path closes that. Releasing the worker is the only gain — correctness stays with ADR-154's
  record and idempotency key.
- **Alternatives:** auto-select daemon mode when serve is up (no liveness signal exists); resume
  in-process inside serve (a long workflow tail would occupy a daemon queue slot); rerun-enter the
  action on settle (the pause cursor resumes after the action, so it would not re-run).
- **Consequence:** the external-job record also stores the status argv and poll policy; `RunDao`
  gains a paused→failed CAS with a reason; downstream status/cancel commands must work from the
  daemon's environment.
- **Detail:** [External jobs §6](design/external-jobs.md).

## ADR-156: External-Job Resource Admission Uses Released ts-db Leases Held for the Job's Lifetime

- **Status:** Accepted · **Date:** 2026-11-28 · **Feature:** D95
- **Decision:** A `job.await` that names a `resource` acquires a TTL lease from a new ts-db
  `ResourceLeaseDao` (`resource_leases`, released upstream) before submit. The holder is the action's
  stable job key and the maximum comes from spur config `externalJobs.resources`. The lease is
  renewed on every status poll and released on every terminal outcome, through the ADR-155 settle
  path and the cancel path. Admission is a single conditional `INSERT … SELECT … WHERE count < max`,
  atomic across processes on one SQLite file.
- **Why:** the only exclusion primitive today is the in-process `acquireExclusiveJob` map. An
  external job outlives the process that submitted it (submit in a worker, poll in the daemon,
  settle via continue), so the slot must be a durable row with crash reclaim.
- **Alternatives:** a concurrency key on ts-infra queue claims (it bounds queue handlers, but a
  worker-mode job never passes through the queue and the slot must span pause and resume); a
  Spur-local table (a workaround for a missing facade, which other ts-db consumers would duplicate);
  host file locks such as `kk lock` (host-local, no visibility, manual stale recovery); per-action
  `max` (two workflows could disagree).
- **Consequence:** ts-db minor release and a Spur mirror migration; the record gains `admission`; a
  daemon-wait run waits for admission in its worker before pausing, because redacted submit argv
  cannot be replayed by the daemon; a holder that misses renewals for one TTL can lose its slot.
- **Detail:** [External jobs §7](design/external-jobs.md).

## ADR-157: Cross-Project Failure Signals Are Read Locally, Keyed by Identifier, and Never Uploaded

- **Status:** Accepted · **Date:** 2026-11-29 · **Feature:** I624
- **Decision:** Compounding across projects is a read-only local fan-out, not shared telemetry.
  `packages/app/src/evolution/cross-project-aggregator.ts` lists the local entries of
  `~/.config/spur/projects.json`, treats one project as one `realpath` collapsed by git root commit,
  and reads each project's `.spur/spur.db` through the domain `openExistingDb` facade — existence
  checked first, `SELECT`s only, closed in `finally`. Every unreadable project is reported in
  `skippedProjects[]` with a reason (`remote` · `missing` · `locked` · `unmigrated` · `error`)
  instead of failing the run or creating a database. A signal is keyed by
  `sha256(category, artifactId)` over identifiers only; excerpts are redacted evidence and never
  enter the key. Only an artifact that resolves to a bundled Spur artifact is eligible upstream, and
  ingestion into the proposal ledger stays a separate workflow step. Nothing leaves the machine.
- **Why:** recurrence across projects is the evidence that a rule, decision or skill is defective
  rather than project-local, and Spur's local-first promise forbids a central collector. Keying on
  identifiers makes the same defect hash identically in two unrelated projects, where free-text
  normalization would be brittle and would carry one project's content into another.
- **Alternatives:** a central remote telemetry store (violates local-first and per-project data
  ownership); normalizing error text across repositories (brittle, leaks content into prompts);
  matching on registry names (names are not unique — the live registry carries duplicate names and
  template copies, so a copied repository would manufacture recurrence); promoting single-project
  signatures upstream (a project-local artifact is not evidence about Spur itself).
- **Consequence:** `mode=ro` is not in the ts-db facade yet, so the read path keeps its existence
  check and `SELECT`-only discipline until that facade lands; a project on an older build
  contributes only the source tables it has (a missing table warns per source, it does not skip the
  project); single-project signatures stay local by construction, so the upstream Tier-2 path cannot
  fire on one project.
- **Detail:** `03 §8.2`; [RSI cross-project compounding](design/rsi-cross-project-compounding-and-gepa.md) §1.

## ADR-158: Improvement Campaigns Reserve Lifetime Credits and Child Identity Before Dispatch

- **Status:** Accepted (implemented by I67) · **Date:** 2026-12-04
- **Context:** Scheduler job-name deduplication and expiring execution leases cannot protect a
  recurring controller's aggregate budget or bridge the gap between child launch and its receipt.
- **Decision:** A recurring improvement activation owns immutable finite lifetime limits and
  atomic admission/claim records in the existing project database. Reserve credits and a stable
  child workflow id before dispatch. Scheduler ticks, retries and lease expiry never reset credits
  or authorize a replacement child. Application services own policy, domain DAOs own transactional
  arbitration, and existing workflow/scheduler owners retain execution and cancellation.
- **Alternatives:** per-tick budgets allow unbounded aggregate work; file-only bookkeeping and
  queue-name dedupe cannot arbitrate independent daemons; a second scheduler or optimizer duplicates
  established owners.
- **Consequence:** conservative reservations may leave credits unused and uncertain child cleanup
  blocks further dispatch. An activation and a successful experiment grant no source-adoption or
  SIM-recording authority. Additional local tables are required; no new database or runtime is added.
- **Detail:** [Measured improvement campaigns](design/measured-improvement-campaigns.md) §§3–6.

## ADR-159: Workflow Comparison Crosses an Explicit Measurement Request and Receipt Boundary

- **Status:** Accepted (implemented by I68) · **Date:** 2026-12-04
- **Context:** The fixture comparator owns full pipeline runs and refuses eval descendants. Calling
  it as an ordinary evaluator inside a measured loop risks recursive execution; generic resume
  also cannot safely skip a pending measurement action.
- **Decision:** A workflow-eval measurement publishes an immutable identity-bound request and
  pauses its parent. An explicitly invoked clean top-level comparator services it without clearing
  guard markers. Native continuation validates the matching receipt and re-enters the pending
  operation exactly once. Existing comparator, workflow and verdict owners retain their behavior.
- **Alternatives:** inline comparison or marker scrubbing violates the supported boundary; manual
  unbound reports cannot safely drive resumable acceptance; a new comparator or background broker
  duplicates ownership.
- **Consequence:** v1 requires explicit host servicing, preserves incomplete cost as unknown and
  blocks ambiguous servicing crashes. Process evaluators and existing host/external-job pauses
  remain compatible; request data is not authority to adopt source or bypass guards.
- **Detail:** [Workflow-eval improvement](design/workflow-eval-improvement.md) §§3–7.

## ADR-160: Unified MCP and A2A Multi-Agent Orchestration, Handoff Automation, and Surface Simplification

- **Status:** Accepted (implemented by G82, with the 0.4.58 review gaps closed by task 1555). The final parallel-to-serial batch wall-time ratio of 0.632 and orchestration overhead of 17.0% missed the targets of ≤0.60 and <5%. The operator retired the performance shipping promise on 2026-12-09 (task 1558). · **Date:** 2026-12-06
- **Context:** After G8, G9, G76, G81, B9, and D65, Spur had two parallel dispatch stacks (`A2aTaskService` vs `FleetDispatcher`), orphaned pre-G81 modules (`attached-turn-dispatch.ts`, `occupant-wait.ts`), external `a2a` CLI shelling, bash inbox scraping in delegation workflows, manual pipeline handoffs, manual warm-loop management, and redundant `spur message` surfaces.
- **Decision:** Keep file-based Features/Tasks as Layer-1 SSOT (mutated via MCP `sp_*` or guarded `spur` CLI) and `agent.fleet.members` + automatic Agent Card serving as the sole registration surface. Converge all runtime dispatch onto `A2aTaskService` backed privately by SQLite `inbox_messages`/`coordination_runs` (local in-process; remote via native Bun `fetch` HTTP+JSON A2A v1.0 with `authEnv` or pluggable `tokenCommand` for Cloud Run OIDC). Add typed A2A `DataPart` artifacts, `TASK_STATE_INPUT_REQUIRED` HITL bridging, `spur.handoff/v1` automated pipeline chaining (`handoffMode: confirm` default, `auto` under `--auto`) with quota-aware failover, lazy idle-TTL warm `TurnSession` pooling gated by real-agent perf KPIs, and retire public `spur message` CLI and `sp_message_*` MCP tools after migrating Board chat to A2A `contextId` threads (ADR-051 operator-approved).
- **Alternatives:** Keeping `FleetDispatcher` + external `a2a` CLI preserves dual stacks and bash scraping; routing local agents over HTTP A2A loses warm `ts-ai-runner` sessions (ADR-148).
- **Consequence:** Phases 1–4 are additive/internal; Phase 5 removes `spur message` / `sp_message_*` once all consumers migrate. Extends ADR-148, ADR-149, and ADR-152 without replacing file-based planning or adding cloud SDK dependencies.
- **Detail:** [Unified MCP and A2A orchestration](design/unified-mcp-a2a-orchestration.md) §§1–4.



## ADR-161: Fleet Work Travels as a Registered SpurOp over the One A2A Task Service

- **Status:** Accepted (implemented by G84 tasks 1580–1583) · **Date:** 2026-12-13 (accepted 2026-12-14)
- **Context:** `A2aTaskService` is the single dispatch plane (ADR-160), but its input is untyped:
  GTD sends a free-text `/sp:dev-run` body plus a prose lane instruction, stage dispatch names a
  local sidecar path a remote peer cannot read, and nothing lets a sender pin one action to one
  instance or a receiver declare which actions it takes.
- **Decision:** Fleet work is a `spur.op/v1` envelope `{to?, type, id, action, payload?}` sent as an
  A2A data part beside a text part. A closed registry maps each `(type, action)` to an existing
  `/sp:dev-*` slash command with a mutation class and a corpus done condition; unknown pairs are
  refused before enqueue and new rows need operator consent (ADR-051). A2A `messageId` stays the
  idempotency key and A2A task state the turn status; corpus truth decides done. Targeting reuses
  member ids, peer aliases and the existing `a2a:` card field; members gain a receiver-enforced
  `accepts` glob allowlist advertised as Agent Card skills; remote peers take no code-mutating
  action until remote write landing (task 1579).
- **Alternatives:** a free `{type, action, payload}` RPC bypasses surface consent and receiver
  safety; an action bitmask renumbers on every new type; a central instance registry duplicates
  fleet config; CloudEvents describes events, not commands; a new A2A table or SDK duplicates
  `inbox_messages`/`coordination_runs` and the native client.
- **Consequence:** no new table, transport, SDK or pipeline FSM change; one additive nullable
  `inbox_messages.op` column keeps the typed op beside the rendered body. Text-only inbound messages
  remain accepted for one release. Remote peers stay read-only for code until 1579.
- **Detail:** [SpurOp dispatch](design/spur-op-dispatch.md) §§3–4.


## ADR-162: Per-Caller Hub Credentials, Pull-Lane Workers and Owner-Bound Corpus Claims

- **Status:** Accepted (implemented by task 1656; operator consent recorded 2026-12-21 in the task escalation transcript) · **Date:** 2026-12-21
- **Context:** The project and gateway listeners accept configurable hosts while the bearer guard
  resolved one shared `server.*.authEnv` token; the gateway rewrote its own token and forwarded an
  actor header. Remote fleet members had only push dispatch; a pull-only member had no driver. Inbox
  claims existed but task corpus transitions had no owner-bound lease, and Markdown stays the status
  authority, so SQL alone cannot atomically update it.
- **Decision:** (a) Fail closed on external exposure: an external MCP/A2A listener (project serve or
  gateway) refuses startup with an unset/empty token variable or `allowUnauthenticated=true`, and the
  gateway validates the effective target project config before warming/forwarding a protocol route
  (public A2A card discovery stays open; loopback behavior unchanged). (b) Machine-local per-caller
  credentials (`~/.config/spur/callers.json`, 0600, digest-only) with callerId, scopes
  (`mcp:read`, `mcp:write`, `a2a:send`, `worker`) and an optional exact project/member binding;
  resolved and revalidated on every request including gateway forwarding (the original scoped bearer
  travels upstream; the legacy token maps to `operator`; actor headers never authorize). Auth
  attribution adds nullable `caller_id`/`worker_caller_id`. (c) Pull lane is a Spur A2A extension
  (`urn:spur:worker-pull:v1`) over the existing HTTP+JSON transport and MCP service: a `remote: 'pull'`
  member is claimed by its bound worker (`claim → heartbeat → complete`), one active claim per member,
  expiry finalizes outcome-unknown and never resends. (d) Corpus claims are a durable
  `task_claims` journal in the project DB under a cross-process per-WBS lock: pending reservation
  before the guarded `todo → wip` write, activation after commit, recovery reconciles pending against
  the file, expired/released managed wip stays claimable with evidence intact, and stale tokens or
  ordinary mutations are refused with typed `already-claimed`/`stale-claim`.
- **Alternatives:** a second token per surface stays shared and unauditable; trusting an actor header
  breaks attribution; SQL-only status ownership forks the Markdown authority; a new transport for pull
  duplicates the A2A client and inbox ledger.
- **Consequence:** additive CLI verbs under existing `agent`/`task` nouns, additive MCP tools, additive
  A2A member routes, additive config (`remote: 'pull'`) and additive nullable columns; direct loopback
  use and the legacy operator token keep working. Extends ADR-116, ADR-143, ADR-148, ADR-160.
- **Amended 2026-12-24 (B94 1715–1717; proposed amendment 2026-12-23):** Delegate project-trusted
  manifest MCP tools only when an explicit read/write effect opts in and the verified caller holds
  the corresponding existing scope and project permission. Absent effects retain the scoped refusal.
  Preserve the G93 principal and original-bearer revalidation rather than adding tool-specific
  credentials. Descriptive MCP hints alone cannot grant access; the operator attests to the trusted
  executable's behavior and all permitted argument variants. Detail: [scoped manifest delegation](design/embedded-mcp-server.md#scoped-manifest-delegation-b94).
- **Detail:** [hub client profile](design/hub-client-profile.md), [a2a member transport](design/a2a-member-transport.md),
  [unified MCP + A2A orchestration](design/unified-mcp-a2a-orchestration.md), [project gateway](design/project-gateway.md),
  [event tracking](design/event-tracking.md).


## ADR-163: One Operation Catalog Behind Every Surface, with Direct and Agent-Work Execution

- **Status:** Accepted (implemented by G85, G86) · **Date:** 2026-12-22
- **Context:** ADR-021 put logic in `packages/app`, but nothing defines an operation once for all
  callers. Agent work has a SpurOp registry for the fleet (ADR-161) and separate task and feature
  action maps for the Board queue, and the two already render `verify` differently. Transitions share
  one guard, yet each transport still assembles its own policy around it. Host-session pipeline runs
  carry no operation identity, so they cannot be traced like fleet work.
- **Decision:** `packages/app` owns one closed operation catalog. A row defines the operation id,
  input and result schema, effect class (read, corpus, code), handler, done condition and the surfaces
  allowed to expose it. CLI, REST, MCP, A2A and GTD only parse, authenticate, call and format.
  - **Two kinds.** *Direct* operations run in-process through application services. *Agent-work*
    operations are dispatched to a host, subprocess or fleet executor. Neither kind is routed through
    the other's path, and a direct operation never travels through the inbox.
  - **One call context.** Every call carries its origin, caller, idempotency key and optional parent
    operation. A nested call inherits its parent, so one request is one operation however many
    commands or pipelines it starts.
  - **SpurOp is the A2A wire form** of an agent-work row, not a second registry.
  - **Identity lives on existing records:** run metadata and `inbox_messages.op` for agent work,
    existing events for direct operations. The corpus still decides done.
  - **Exposure is explicit.** A row does not create a CLI verb, route or tool; each public surface
    still needs consent (ADR-051). Plain reads and local commands such as `init` and `doctor` stay
    outside the catalog unless duplication justifies a row.
- **Alternatives:** routing everything through SpurOp and the inbox makes a status change
  asynchronous and dependent on the fleet; keeping per-surface maps preserves the drift; generating
  every surface from the catalog couples public contracts to internals before the handlers are proven;
  an operations table duplicates `runs` and `inbox_messages`.
- **Consequence:** policy changes land once and executions become comparable across surfaces, at the
  cost of a shared contract whose defects reach every caller. Migration is incremental: `task.run`,
  then `task.transition`, then only operations with shown duplication. Extends ADR-021 and ADR-161;
  ADR-051, ADR-160 and ADR-162 stand.
- **Detail:** feature G85 (scope and acceptance); [SpurOp dispatch](design/spur-op-dispatch.md)
  for the wire form.

## ADR-164: One Credential Model for Every Surface, and Explicit Machine Pairing over Pinned TLS

- **Status:** Accepted 2026-12-23 (operator approval; implemented in G93 — see `docs/reports/a2a-two-install-e2e-receipt.json`; legacy settings retired by G94 in the same release) · **Date:** 2026-12-23 · **Feature:** G93 · **Amends:** ADR-151 (remote entries
  never proxied; access control only at the tunnel), ADR-162 (scopes, bindings and external exposure)
- **Context:** MCP and A2A share a guard but not a credential, `/api/*` has none and can start agents, and
  connecting two machines requires copying an operator token that opens everything on the other side.
- **Decision:** (a) One principal model authorizes MCP, A2A, `/api/*` and gateway control routes: an operator
  credential, scoped caller credentials that can be limited to projects, and a Board session derived from
  either. External calls always need a credential; traffic arriving through a local tunnel is external.
  (b) Trust between machines starts only with an explicit approval, by SSH access or a single-use code, never
  by discovery. Each side issues the other its own scoped credential, and trust does not extend to a peer's
  peers. (c) Peers talk only over a separate TLS listener with a certificate pinned at pairing. (d) The
  gateway is the only process that dials peers; it authorizes the local caller, then replaces the local
  credential with the peer's.
- **Alternatives:** OAuth or mTLS with a certificate authority adds an identity service for a one-operator
  setup; requiring Tailscale or HTTPS is less code but adds setup before every pairing, and stays usable
  underneath; trusting LAN discovery would let any host on the network start agents; letting every project
  server dial peers spreads peer tokens and pinning rules over all of them.
- **Consequence:** the Board needs a sign-in, scripts that call `/api/*` need a credential, Spur manages a
  certificate per machine, and remote work depends on the local gateway. Programs of the same OS user are not
  separated from each other.
- **Detail:** [unified auth and machine pairing](design/unified-auth-and-pairing.md).

**Amendment · 2026-12-30.** A single-project task reader may receive task identity, title,
status and change notifications without general API authority. Filtering only at a downstream
consumer would leave its bearer able to modify the project. Enforce the operation at both
ingress points and reduce the response locally. This requires a distinct
[reader response contract](design/unified-auth-and-pairing.md#project-task-reader).

## ADR-165: Decision Catalog IDs Use Three-Segment `<noun>-<noun/verb>-<noun/verb>` Names

- **Status:** Accepted 2026-12-26 (operator request) · **Date:** 2026-12-26
- **Context:** Decision catalog IDs appear without surrounding workflow context in CLI output,
  Board Observability tables, outcome-breakdown charts, and configuration overrides
  (`decisions.makers.<id>`). Two-segment names like `failure-class` are ambiguous alongside
  `executor-failure-class` and `review-failure-class`.
- **Decision:** Every decision ID in `config/decisions/` **MUST** follow the three-segment
  kebab-case format `<noun>-<noun/verb>-<noun/verb>` (domain/subject first, then the specific
  classification or action). As the first alignment under this rule, `failure-class` in
  `config/decisions/task-pipeline.yaml` (and its workflow/config references) is renamed to
  `task-failure-class`.
- **Alternatives:** Keeping free-form kebab-case IDs saves a rename but leaves domain ownership
  ambiguous in flat lists and cross-project telemetry; adding a slash/dot namespace separator
  diverges from the existing catalog ID convention and file-name projection (`<wbs>-<id>.decision`).
- **Consequence:** New decisions must adopt `<noun>-<noun/verb>-<noun/verb>`. Existing historical
  rows in `decision_logs` retain their recorded `decision_id` values untouched; other shipped
  two-segment IDs (`gate-evidence`, `idea-recommendation`, `needs-design`, `maker-liveness`) are
  grandfathered until explicitly migrated.
- **Detail:** [config/decisions/task-pipeline.yaml](../config/decisions/task-pipeline.yaml).

## ADR-166: One Operator-Owned Policy Routes Models by Stage

- **Status:** Accepted 2026-12-28 (operator design approval) · **Date:** 2026-12-28 · **Feature:** B22
- **Decision:** An optional `agent.routing` block in the layered config decides each stage's minimum
  capability tier from stage, scope, task complexity, priority and repair number. The existing resolver
  elects the executor. Precedence is explicit pin, routing policy, role tier, stage seed. Policy is
  operator-owned and separate from automatically maintained availability. Quota exclusion follows the
  provider account and review independence follows the model vendor; neither follows the CLI name.
  Coding may climb a tier on quota within a recorded cap; design and verification never go below their
  floor.
- **Why:** A role alone cannot express difficulty or risk, so work is either overpaid or under-designed;
  and one CLI can serve many accounts and vendors.
- **Alternatives:** Changing role tiers is simpler but cannot vary by task. A learned router lacks
  comparable outcome data and adds a model call to each dispatch. A separate policy file would create a
  second source of truth.
- **Consequence:** Runs may change executor, and lose a warm session, when a stage needs a higher tier.
  The policy stays opt-in until a real-task trial is accepted.
- **Detail:** [stage model routing](design/stage-model-routing.md).

## ADR-167: Use one inbox for managed assignments and agent conversations

**Status:** Accepted (design) · **Date:** 2026-12-29

**Decision.** Spur owns membership, claims, assignment history and artifact access. External coordinators bind their provider attempts to the existing A2A request. A WBS link remains optional.

**Why.** Separate queues would allow two workers to own one request. Sharing the ledger requires caller checks on every protocol and careful recovery after an ambiguous submission.

**Detail:** [Managed fleet assignments and scoped bot communication](design/universal-agent-fleet.md).

## ADR-168: Keep hosted services downstream of standalone Spur

**Status:** Accepted direction · **Date:** 2026-12-30

**Decision.** Spur Cloud may consume a released Board and documented project APIs. Dependencies
flow from the hosted distribution to public Spur. The local CLI, Board, gateway and project servers
must build and work without private packages, cloud sign-in, entitlement checks or a cloud connection.
Installed agents retain their provider credentials. Project data and execution remain under local
control. A hosted identity alone grants no local authority (ADR-164).

**Why.** Sharing one Board avoids a permanent UI fork. Embedding a proprietary connector or hosted
account logic in the local runtime would couple self-hosted users to a separate service's availability
and release cycle. Independent releases cost us compatibility testing across versions.

**Impact.** This decision changes no route, credential, schema or release artifact today. First test a
pinned Board build against its matching server, including prefixed navigation, events and sign-out.
If downstream integration exposes gaps, evaluate reproducible Board packaging, version discovery and
narrow project read permissions as separate public contracts. Preserve a standalone regression test
for each change. Keep enrollment, relay policy, billing and managed inference downstream.

**Detail.** [Product scope](01_PRD.md#55-out-of-scope), [project gateway](design/project-gateway.md)
[local authorization](design/unified-auth-and-pairing.md) and
[downstream compatibility assessment](reports/downstream-board-compatibility.md).
