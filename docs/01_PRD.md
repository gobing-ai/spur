---
doc: 01_PRD
owns: WHAT — product vision, users, scope (in / out / deferred)
authority: authoritative-on-scope
version: 1.18.0
owner: Robin Min
updated_at: 2026-12-30
read_before: adding a command or feature
edit_rules: 99 §6.2
sync: [T1, T4, T6]
---

# 01 PRD — Spur

## 1. Product Vision

Spur is a **local-first harness engineering toolkit** for mainstream coding agents. It is not a
coding agent and not a BYOK LLM platform. It assumes agents are already installed and
authenticated, and provides the harness around them: agent detection and health, constraint
checking, workflow orchestration, history import and analytics, team coordination, and
operational visibility — one coherent, daily-use toolkit that makes agent-driven engineering
measurable, reproducible, constrained, and inspectable.

Spur also owns the **planning layer** of that loop (ADR-020–023): markdown task and feature files
as the single source of truth, a spec-driven pipeline from vague description to BDD-specified
features and linked tasks, and a local kanban board as the operator's review surface.

Agent compatibility and selection contracts are indexed in [04 Design](04_DESIGN.md).

## 2. Problem Statement

AI coding workflows are fragmented across plugins, scripts, and ad-hoc config:

- Agent skills, slash commands, and subagents live as loose markdown/scripts with no shared backend.
- Policy and constraint checks are scattered across one-off scripts and per-project rules.
- Conversation history from each agent sits in incompatible JSONL formats with no unified analytics.
- Workflow/loop execution logic is reinvented per project.
- Task and feature specs live in tooling trapped inside one agent's plugin format.

The missing product is a unified harness layer behind one CLI.

## 3. Principles

| Principle                | Implication                                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------------- |
| Local-first              | SQLite + local files; no network in the core loop. Cloud surface is optional and read-oriented. |
| Agent-agnostic           | One abstraction for all agents; vendor glue lives behind it. Spur never stores agent keys.      |
| Config over code         | Rules and workflows are declarative (YAML + Zod); engines interpret normalized definitions.     |
| Reusable engines         | Generic capabilities are external `@gobing-ai/ts-*` packages; Spur is a domain consumer.        |
| Inspectable & reversible | Raw data stays in files; only validated, redacted data is persisted and re-derivable.           |
| MVP-first                | Ship the smallest useful loop; defer speculative surface until its need is reconfirmed.         |

## 4. Users & Use Cases

**Primary user:** a developer running coding agents daily who wants discipline and visibility
around them.

| Use case                                                  | Command                                                          |
| --------------------------------------------------------- | ---------------------------------------------------------------- |
| Check which agents are installed and usable               | `spur agent list` / `spur agent doctor`                          |
| Execute a prompt through any agent                        | `spur agent run`                                                 |
| Enforce project constraints (imports, secrets, structure) | `spur rule run`                                                  |
| Run a multi-step agent workflow / dev loop                | `spur workflow run <file>.yaml`                                  |
| Import and analyze agent conversation history & cost      | `spur history import` / `spur history analyze`                   |
| Coordinate fleet agents and durable tasks                 | `spur agent run` / A2A task APIs / `spur task update --assignee` |
| Inspect rule/workflow run history                         | `spur rule trace` / `spur workflow trace`                        |
| Scaffold a Spur project                                   | `spur self init`                                                      |
| Manage markdown task files (WBS, sections, status)        | `spur task ...` _(ADR-020)_                                      |
| Manage feature files with BDD acceptance criteria         | `spur feature ...` _(ADR-020)_                                   |
| Plan a feature from a vague description                   | sp planning skill in the host session + CLI verbs _(ADR-020/023)_ |

## 5. Scope

Scope tables own **membership** only; delivery status per capability lives in `05_FEATURES`.

### 5.1 In scope (committed product surface)

F21 adds consistent task creation/checking and default implementation-ready CLI preparation with
an explicit capture opt-out (ADR-109). Scope includes batch/planning handoff and recoverable
creation failures; automatic task implementation and model execution inside HTTP writes are excluded.

A21 commits upstream-backed finite and explicitly unlimited execution for scheduled/queued history
work, including cancellation settlement and renewable attempt ownership (ADR-112). It excludes a
replacement scheduler, unrelated agent/workflow timeout changes, and a promise to eliminate every
SQLite lock cause. Delivery depends on compatible released upstream capabilities.

| Capability                                                 | Command                                            | Backed by                                  |
| ---------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------ |
| Local planning Board and launcher | Existing Board/task/feature API | server/web contracts |
| Project-owned Board contributions | Embedded project configuration and the installed Board; native React contributions, optional in-process module API routes and URL-backed iframe compatibility | A8, A84; [contribution contract](design/downstream-board-modules.md) |
| Project scaffold                                           | `spur self init`                                        | local CLI + DAOs                           |
| Agent detection / health                                   | `spur agent list\|doctor`                          | `ts-ai-runner`                             |
| Agent run execution                                        | `spur agent run`                                   | `ts-ai-runner` (`AiRunner`)                |
| Executor availability and quota-driven project updates      | Existing executor config, routing, and `spur agent doctor` | B5/B6 (ownership-scoped recovery; account-wide fan-out deferred) |
| Agent spec management                                      | `spur agent status` (fleet-derived)           | `ts-ai-runner` spec helpers                |
| Inter-agent durable tasks                                  | `spur agent run` / A2A task APIs                  | `A2aTaskService` + private inbox/coordination ledger |
| Team coordination                                          | `spur task update --assignee`, `spur agent status\|start\|stop` | `AgentCoordinationService` + `SupervisorService` (`spur self serve`) |
| Inter-agent control plane (task identity, coordination artifacts, outcome wait) | `spur agent` / MCP and A2A task APIs (no new noun) | ADR-057, ADR-160; G4, G82 |
| Managed assignments (G95, planned) | Reconcile deployments, delegate scoped work, resume external attempts and inspect evidence | ADR-167 |
| Project-scoped fleet composition                              | Spur Board Projects (Conversation / Agents / Processes); `agent.fleet` in the project config | `FleetService` (`spur self serve`); ADR-116 as amended by G65 |
| Constraint rule evaluation / discovery / validation        | `spur rule run\|list\|validate`                    | `ts-rule-engine`                           |
| Rule / workflow run history                                | `spur rule trace` / `spur workflow trace`          | engine persistence via ts-db               |
| Actionable local observability context                     | Spur Board System Events + existing trace commands | system-event ledger + engine persistence   |
| Workflow validate / run / list                             | `spur workflow ...`                                | `ts-dual-workflow-engine`                  |
| Essential workflow checks, explicit corpus audits and visible plan/progress | existing `spur task check` / `feature check` / `workflow` surfaces | ADR-108 |
| History import (11 sources)                                | `spur history import`                              | `ts-llm-jsonl-importer`                    |
| History cost analytics                                     | `spur history analyze`                             | local analytics consumer                   |
| History report surface                                     | `spur history report`                              | pure artifact renderer (`--mode default\|forensics`, `--task`/`--top`; E5) |
| Task management (markdown CRUD, WBS, sections, check)      | `spur task ...`                                    | task domain in `packages/` (ADR-021)       |
| Feature management (`docs/features/`, INDEX, traceability) | `spur feature ...`                                 | feature domain in `packages/` (ADR-021)    |
| Spec-driven planning pipeline (fat skill)                  | `plugins/sp` skill + CLI verbs; explicit subprocess execution supported  | `ts-ai-runner` + task/feature domain       |
| Semantic conflict audit (authority-aware, four-pillar)     | `/sp:dev-find-conflict`                            | `sp:conflict-finding` skill (`plugins/sp`) |
| Environment-improvement lens on dogfood and history-anatomy reports | existing `/sp:dev-dogfood` / `/sp:dev-find-issue` (no new command) | ADR-084/085; feature I9 |
| Immediate active-session review                            | `/sp:dev-review-session [<focus>]`                 | `sp:session-review` skill; ADR-089         |

### 5.2 Supporting utilities

`spur self status [path]` and `spur self migrate` — operational helpers, stable but not headline surface.
`spur self migrate` remains a temporary helper until the migration lifecycle is finalized.
Legacy top-level `init`, `serve`, `status`, `maintain`, and `migrate` aliases were removed in task 1388 (feature A36); `spur self <verb>` is the sole spelling.

### 5.3 Deferred (needs design before build)

- **Rich run inspection** (events, gates, artifacts beyond the trace verbs) — depends on the
  Phase-2 run model. Distinct from ADR-057 coordination-facing run records (a path list another
  agent can address, not the inspector).
- **`spur inspect <verb>`** — adapter-based project-state interrogation (coverage/lint/typecheck/deps).
- **Meta-tooling, research, and context layers** — stay live in cc-agents until the core stabilizes.
- **Spur-owned capability conversion** — installation and per-platform adapter generation belong
  to Superskill (ADR-032); reconsider only if that ownership boundary changes.
- **General web plugin container & multi-workspace** — remain deferred (ADR-012 lesson). A8 reactivates the narrower project-owned UI contribution capability above; its follow-up A84 adds only one optional same-origin API handler inside the project's own `spur` server. Neither includes a general backend plugin container, process management, or simultaneous multi-workspace composition.
- **Scheduler auto-trigger** — lifecycle events exist on the engine's EventBus seam (ADR-022);
  the scheduler consumer comes later.
- **Asset inspection / SSOT asset model** — old `@spur/assets` discarded; rebuild only if needed.

Full rd3-migration dispositions: `docs/plans/2026-06-10-rd3-migration-feature-list.md`.

### 5.4 Desktop Board shell

Retired 2026-11-13: the Electron shell was removed as premature. The Board is served by
`spur self serve` in the browser; a desktop transport needs scope reconfirmation.

### 5.5 Out of scope

Spur Cloud is an optional downstream distribution (ADR-168). Sharing the Board with a hosted
service leaves standalone and self-hosted use available without a cloud account. Users authenticate
their installed agents directly. Hosted device enrollment, commercial entitlements and managed
inference belong to the downstream product.

- BYOK, key storage, sandboxing, multi-tenant cloud, mobile apps.
- Peer-to-peer sockets between coding agents.
- Reading another agent's terminal (PTY snapshot, screen manifests, OSC/spinner matching) as IPC.
- Injecting keystrokes or synthetic Enter into another agent's UI as a command.
- A third local IPC transport beside CLI `--json` and oRPC (Unix-socket JSON API, binary TUI protocol, named-pipe control plane).
- Using the Board Inbox timeline as wait or send authority.

## 6. Non-Functional Requirements

- **Gate:** the `AGENTS.md` verification gate passes before "done" (lint, tests incl. Workers
  runtime, build; coverage thresholds enforced by `bunfig.toml`).
- **Determinism:** machine-consumed command results expose stable `--json` contracts; command
  discovery uses `--help` where no JSON inventory exists (ADR-053).
- **Privacy:** Spur never stores agent API keys; history redaction strips secrets/PII before persistence.
- **Portability:** server runs on both Bun and Cloudflare Workers via runtime abstraction.

## 7. Success Criteria

1. The committed commands work end-to-end against real agent installs and real history files.
2. A new constraint or workflow is added by editing YAML, not code.
3. A new history source is added by one `SourceDefinition`, with no pipeline change.
4. The full gate passes from the CLI's own `spur rule run` as the self-hosted quality check.
5. Agents drive `spur task`/`spur feature` as their spec lifecycle across projects (post ADR-020).

## 8. References

- Architecture decisions: `docs/00_ADR.md` (authoritative).
- Current architecture: `docs/03_ARCHITECTURE.md`.
- Roadmap: `docs/02_ROADMAP.md`.
- rd3 migration triage: `docs/plans/2026-06-10-rd3-migration-feature-list.md`.
- BDD format research: `docs/plans/2026-06-10-rd3-tasks-bdd-research.md`.
