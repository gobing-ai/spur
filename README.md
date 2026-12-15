# Spur

<div align="center">
  <img src="./docs/spur_logo.svg" width="45%" alt="Spur logo" />
</div>

**Local-first harness engineering toolkit for mainstream coding agents.**

Spur is **not** a coding agent and **not** a BYOK LLM platform. It assumes you already have coding
agents installed and authenticated (Claude Code, Codex, Gemini CLI, pi, omp, OpenCode, Antigravity,
OpenClaw, Hermes, Grok), and wraps them with execution discipline: spec-driven planning, constraint
checking, workflow orchestration, inter-agent coordination, conversation-history analytics, and a
local operations Board.

---

## Core Capabilities

```text
idea → feature + task specs → constraint rules → workflow orchestration
  → agent execution & fleet coordination → history analytics → Board & MCP
```

- **Planning & Spec Pipeline (`spur task`, `spur feature`)** — Markdown task and feature files as
  the single source of truth, with hierarchical feature IDs, BDD acceptance criteria, WBS tracking,
  and lifecycle gates. Paired with the [`sp` plugin](plugins/sp/README.md) (`/sp:dev-plan`,
  `/sp:dev-run`, `/sp:dev-verify`, `/sp:dev-review`).
- **Rule Engine (`spur rule`)** — YAML-driven constraint checking backed by
  [`@gobing-ai/ts-rule-engine`][rule] (regex, AST via `ast-grep`, path, forbidden-import, secrets,
  coverage gates) with bundled presets (`recommended-pre-check`, `recommended-post-check`) and run
  traces.
- **Workflow Engine (`spur workflow`)** — FSM and transition-flow YAML workflows backed by
  [`@gobing-ai/ts-dual-workflow-engine`][wf] with guards, HITL gates, decision points, and bounded
  remediation loops.
- **Agent Runner & Fleet Coordination (`spur agent`, `spur decision`)** — Detect,
  health-check, and invoke installed coding agents via [`@gobing-ai/ts-ai-runner`][ai], coordinate
  project-scoped fleets with durable inter-agent messages, and route structured decisions. Spur
  never stores agent API keys.
- **History Analytics (`spur history`)** — Import agent conversation JSONL logs via
  [`@gobing-ai/ts-llm-jsonl-importer`][hist] into local SQLite for token/cost rollups and session
  forensics. Raw logs stay in files; only validated, redacted ETL rows are persisted.
- **Local Board, Gateway & MCP (`spur self serve`, `spur projects`, `spur mcp`)** — Astro/React
  kanban and observability Board served over Hono + oRPC, a single-port multi-project gateway, and
  an embedded MCP server + stdio bridge (`spur mcp --gateway`).

---

## Install

**Agent-assisted setup (recommended):** hand your coding agent the
[Spur install guide](docs/install.md) to install the CLI, initialize your repo, install the `sp`
plugin, and wire up MCP.

**With Bun (`>= 1.3.0`):**

```bash
bun add -g @gobing-ai/spur @gobing-ai/superskill
spur self install --with rg --with sg --with kev --with sp-plugin
spur self init --minimal
```

**Standalone binary (macOS / Linux, no Bun required):**

```bash
curl -fsSL https://raw.githubusercontent.com/gobing-ai/spur/main/scripts/install.sh | sh
```

See [`apps/cli/README.md`](apps/cli/README.md#if-you-dont-have-bun--standalone-binary) for
checksum verification, release pinning, rule tools and Kev setup. WSL uses the Linux binary.

> **Spur vs. Superskill:** Spur owns the project lifecycle, corpus, gates, and runtime;
> `@gobing-ai/superskill` owns cross-agent plugin installation and per-platform adapter generation.

---

## CLI Surface

Every command supports `--json` for machine consumption. Run `spur <noun> --help` for full verb and
flag details (contracts are indexed in [`docs/04_DESIGN.md`](docs/04_DESIGN.md)).

| Command         | Purpose                                                                          |
| --------------- | -------------------------------------------------------------------------------- |
| `spur self`     | Machine install/uninstall, project init, status, migrations, Board/gateway serve |
| `spur task`     | Markdown task CRUD, WBS tracking, lifecycle checks, verification records         |
| `spur feature`  | Hierarchical feature management, BDD acceptance criteria, status sync            |
| `spur rule`     | Run, validate, list, and trace YAML constraint rules and presets                 |
| `spur workflow` | Validate, run, list, and trace FSM / transition-flow workflow YAML files         |
| `spur agent`    | Detect, health-check (`doctor`), run, and manage coding agents and fleets        |
| `spur decision` | Inspect and run configured decision makers (hosted or local MLX)                 |
| `spur history`  | Import agent JSONL transcripts, analyze cost/usage, and render forensics reports |
| `spur projects` | Register, list, start/stop, and clean local Spur projects                        |
| `spur builder`  | Release plumbing: version bumps, tags, branch topology, and PR-review helpers    |
| `spur mcp`      | Stdio MCP bridge (`spur mcp --gateway`) forwarding to the local gateway's `/mcp` |

---

## Multi-Project Gateway (macOS)

Spur can serve all registered local projects behind one port (`http://localhost:3000/`, each under
`/<prefix>/board`) via a macOS user LaunchAgent (`ai.gobing.spur.gateway`):

```bash
spur self install --daemon          # install & start LaunchAgent (default port 3000)
spur projects add .                 # register current repo under a URL prefix
spur self status --json             # inspect gateway LaunchAgent + readiness
spur self uninstall                 # stop and remove the LaunchAgent
```

When developing Spur from this checkout, run `bun run restart-daemon` to rebuild `apps/cli/spur.js`,
stop every project serve and restart the LaunchAgent — `kickstart` when launchd has the label loaded,
`bootstrap` of the installed plist when this login session never registered it (projects restart
lazily on the next request; `bun run restart` restarts only this checkout's serve, `bun run
restart:all` every local project eagerly). The rebuild only reaches the gateway when the plist names
this checkout's bundle; the script warns when the agent runs another spur build (re-point it with
`bun apps/cli/spur.js self install --daemon`, passing the same `--port` and
`SPUR_GATEWAY_ALLOWED_HOSTS`). Run `bun run build:all` first if you changed the Board UI, workflows,
rules, or bundled plugin surfaces). Full gateway details live in
[`docs/design/project-gateway.md`](docs/design/project-gateway.md).

---

## Configuration

`spur self init` writes `.spur/config.yaml` (resolved project-first, then
`~/.config/spur/config.yaml`). It holds the portable `bootstrap:` block (logging, telemetry,
SQLite database, scheduler) and the Spur app config (`agent`, `rules`, `workflows`, `tasks`,
`server`).

- **Rule resolution order:** `SPUR_RULES_PATH` → `.spur/rules` → `~/.config/spur/rules` → bundled
  presets. A `spur rule run` that resolves zero rules exits non-zero.
- **Credentials:** Spur never stores coding-agent API keys. Optional hosted decision makers and MCP
  bearer tokens are referenced by environment variable name only.

---

## Architecture & Monorepo Layout

Bun workspaces monorepo (no Turborepo). Apps are thin transports; application logic lives in
`packages/app`, and reusable engines live outside this repo as `@gobing-ai/ts-*` packages.

```text
apps/
  cli/          Primary surface — Commander dispatch & bundled CLI (@gobing-ai/spur)
  server/       Hono on Bun.serve / Cloudflare Worker; oRPC OpenAPI (@gobing-ai/spur-server)
  web/          Static Astro + React Board; typed oRPC client       (@gobing-ai/spur-web)
packages/
  app/          Application services (agents, fleets, planning, rules, workflows, history)
  contracts/    oRPC transport contracts & DTOs only (no domain internals)
  config/       Zod config schema + merged `.spur/config.yaml` loader
  domain/       DAOs, SQLite schema, analytics, migrations (sole `@gobing-ai/ts-db` consumer)
plugins/sp/     Agent-facing plugin: Fat Skills, slash commands, subagents, hooks
config/         Default rules, workflows, and templates SSOT (bundled into `apps/cli/config/`)
drizzle/        Active SQLite migrations (`_legacy_reference/` is inert)
tooling/        Shared TypeScript presets (`base`, `server`, `react`)
docs/           Authority docs (`00_ADR`–`05_FEATURES`, `99_PROJECT_CONSTITUTION`), satellites
```

### External Domain Engines (`@gobing-ai/ts-*`)

Consumed from [`gobing-ai/ts-libs`](https://github.com/gobing-ai/ts-libs) via the root Bun
`workspaces.catalog`:

| Package                                    | Role                                                                 |
| ------------------------------------------ | -------------------------------------------------------------------- |
| [`@gobing-ai/ts-utils`][utils]             | Output, errors, API response, cursor, date, and access helpers       |
| [`@gobing-ai/ts-infra`][infra]             | Logger, EventBus, OpenTelemetry, scheduler, and job-queue interfaces |
| [`@gobing-ai/ts-runtime`][runtime]         | Runtime context, FileSystem, ProcessExecutor, config primitives      |
| [`@gobing-ai/ts-db`][db]                   | `DbAdapter`, `BaseDao`, migrations, `QueueJobDao`                    |
| [`@gobing-ai/ts-ai-runner`][ai]            | `AgentDetector`, `DoctorRunner`, `AiRunner` (`spur agent`)           |
| [`@gobing-ai/ts-rule-engine`][rule]        | `RuleEngine`, evaluators, presets, formatters (`spur rule`)          |
| [`@gobing-ai/ts-dual-workflow-engine`][wf] | FSM + transition-flow engine (`spur workflow`)                       |
| [`@gobing-ai/ts-llm-jsonl-importer`][hist] | JSONL source importers and schema (`spur history`)                   |
| `@gobing-ai/ts-ai-decision`                | Decision hub + its built-in makers (`typesafe`, `clef`, `gemini`, `openai`, `fm-local`, `llm-agent`, `laya-local`) |

---

## Tech Stack

| Layer                  | Technology                                                        |
| ---------------------- | ----------------------------------------------------------------- |
| Runtime / pkg / tests  | [Bun](https://bun.sh/) `1.4.3` (pinned in `.prototools`)          |
| Language               | TypeScript `6.0.3` (strict)                                       |
| Lint & format          | [Biome](https://biomejs.dev/) `2.5.15`                            |
| HTTP & RPC             | [Hono](https://hono.dev/) + [oRPC](https://orpc.unnoq.com/) `1.14` (OpenAPI) |
| Web Board              | [Astro](https://astro.build/) + React 19 + Tailwind CSS / DaisyUI |
| Storage & validation   | SQLite (`@gobing-ai/ts-db`) + [Zod](https://zod.dev/) `4.4`       |
| Git hooks & commits    | [Lefthook](https://github.com/evilmartians/lefthook) + `cog`      |

---

## Developing Spur

Prerequisites: [Bun](https://bun.sh/) `1.4.3` (or [proto](https://moonrepo.dev/proto) to sync
`.prototools`) and Git.

```bash
bun install                                      # install workspace deps + Lefthook hooks
bun run apps/cli/src/index.ts --help             # run CLI directly from source
bun run dev                                      # start the Board web dev server
bun run lint                                     # Biome check + per-workspace tsc --noEmit
bun run test                                     # unit/integration tests with coverage
bun run spur-check                               # task-local gate: lint + rules + tests
bun run spur-check-feature                       # repo-wide gate + heavy tests (per feature)
bun run test-cf                                  # Cloudflare Workers Vitest (apps/server)
bun run build:all                                # build CLI, server, web, and bundled assets
```

Key contributor rules (full guide in [`AGENTS.md`](AGENTS.md)):

- **Style:** Biome enforces 4-space indent, 120-column width, single quotes, semicolons, trailing
  commas; `interface` for objects, `type` for unions, no `any`.
- **Dependencies:** shared packages live once in root `workspaces.catalog` and are referenced as
  `"catalog:"`. Cross-workspace imports use `@gobing-ai/*`.
- **Commits & tests:** Conventional Commits (`cog` hook); per-file coverage thresholds live in
  [`bunfig.toml`](bunfig.toml). Never modify `vendors/` or `drizzle/_legacy_reference/`.

---

## Documentation

Lower document numbers win on content conflicts; `99_PROJECT_CONSTITUTION.md` owns doc governance.

| Document                                                         | Owns                                                            |
| ---------------------------------------------------------------- | --------------------------------------------------------------- |
| [`AGENTS.md`](AGENTS.md)                                         | Agent & contributor entry point (`CLAUDE.md` / `GEMINI.md`)     |
| [`DESIGN.md`](DESIGN.md)                                         | UI/UX design system (tokens, components, layout, accessibility) |
| [`docs/00_ADR.md`](docs/00_ADR.md)                               | Binding architectural decisions and tradeoffs                   |
| [`docs/01_PRD.md`](docs/01_PRD.md)                               | Product vision, users, and capability scope                     |
| [`docs/02_ROADMAP.md`](docs/02_ROADMAP.md)                       | Phases, dependencies, and exit criteria                         |
| [`docs/03_ARCHITECTURE.md`](docs/03_ARCHITECTURE.md)             | Current topology, module boundaries, data flow, invariants      |
| [`docs/04_DESIGN.md`](docs/04_DESIGN.md)                         | Index of non-UI CLI, API, config, and schema contracts          |
| [`docs/05_FEATURES.md`](docs/05_FEATURES.md)                     | Entry to tool-owned feature records                             |
| [`docs/99_PROJECT_CONSTITUTION.md`](docs/99_PROJECT_CONSTITUTION.md) | Document governance and maintenance rules                   |
| [`plugins/sp/README.md`](plugins/sp/README.md)                   | `sp` plugin guide and `/sp:dev-*` command index                 |

---

## License

Apache-2.0 © [Robin Min](mailto:minlongbing@gmail.com)

[utils]: https://github.com/gobing-ai/ts-libs/tree/main/packages/utils
[infra]: https://github.com/gobing-ai/ts-libs/tree/main/packages/infra
[runtime]: https://github.com/gobing-ai/ts-libs/tree/main/packages/runtime
[db]: https://github.com/gobing-ai/ts-libs/tree/main/packages/db
[ai]: https://github.com/gobing-ai/ts-libs/tree/main/packages/ai-runner
[rule]: https://github.com/gobing-ai/ts-libs/tree/main/packages/rule-engine
[wf]: https://github.com/gobing-ai/ts-libs/tree/main/packages/dual-workflow-engine
[hist]: https://github.com/gobing-ai/ts-libs/tree/main/packages/llm-jsonl-importer
