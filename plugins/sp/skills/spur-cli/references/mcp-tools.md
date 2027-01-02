# MCP tools and their CLI verbs

The embedded MCP server (`spur self serve`, B9/ADR-152) and the gateway host (1382) advertise the
`sp_*` tools below. **The CLI is the source of truth and the fallback**: the rule is *presence*,
not agent identity — if the harness exposes `sp_*` tools, prefer them for these operations; if it
does not, run the CLI verb unchanged. The result shapes match, so a task written through a tool and
the same task written through the CLI are indistinguishable on disk.

Which agents expose these tools: mcp-agent-adoption (Spur source: docs/design/mcp-agent-adoption.md).

## Read and write map

<!-- generated:inventory:mcp-tools -->
| Tool | CLI verb | Summary |
| --- | --- | --- |
| `sp_task_show` | `spur task show <wbs>` | — |
| `sp_task_list` | `spur task list` | — |
| `sp_workflow_status` | `spur workflow trace [run-id]` | Show persisted workflow run history. |
| `sp_workflow_run` | `spur workflow run <file>` | Execute a workflow definition. |
| `sp_workflow_continue` | `spur workflow continue [run-id]` | Resume a paused workflow run, including HITL and host work items. Omit run-id for the most recent paused run. |
| `sp_task_create` | `spur task create <title>` | — |
| `sp_task_update` | `spur task update <wbs> [status]` | — |
| `sp_task_transition` | `spur task update <wbs> [status]` | — |
| `sp_task_check` | `spur task check [wbs]` | — |
| `sp_task_sections` | `spur task sections <wbs> <op> [name]` | CLI-safe mutation of canonical task sections. Operations: init — add every required section for the task's current status that is not already present (idempotent) add <name> — add a single canonical section (rejects unknown/forbidden; idempotent if already present) list — read-only: resolve the matrix entry for variant + status and return required/optional/forbidden, present, missing Section names are validated against TASK_CANONICAL_SECTIONS (closed-world) and against the variant/status matrix entry. Universal sections (History, References, Notes) are always allowed. All writes go through the existing planning-write-service.updateSection pipeline — phantom-section guards, atomic writes, history, and timestamps are inherited. Exit codes: 0 success, 1 generic error, 2 usage error, 3 validation error. |
| `sp_task_deps` | `spur task deps <wbs> <op> [values…]` | Mutate the `dependencies[]` array on an existing task. Operations: set <wbs...> — replace the array with the given WBS values add <wbs...> — append the given values (deduped) remove <wbs...> — drop the given values clear — empty the array Validation: WBS format, existence, self-edge, duplicates, cycle detection, and the ADR-137 freeze (a new edge onto a `deprecated` task is refused) all run BEFORE any write (atomic — R2). Exit codes: 0 success, 1 generic error, 2 usage error, 3 validation error. |
| `sp_task_preflight` | `spur task preflight [wbs]` | Read-only admission decision for one task (the batch driver runs it before a launch). Status and dependencies come from the task corpus unless --status / --deps / --dep-status are given. spur task preflight 0101 TABLE A STOP evaluation (run \| skip <code>) spur task preflight 0101 --operation verify quick command-aware readiness spur task preflight 0101 --recovery one-shot /sp:dev-* recovery hop spur task preflight --classify-feature '<json>' split feature findings into aborting / non-aborting Exit: 0 = run (or recovery hint printed); 2 = skip; 1 = usage or an aborting classification. |
| `sp_task_batch_plan` | `spur task batch-plan <mode>` | Batch plan projection (JSON on stdout): waves --tasks <file> {wbs,name}[] → { waves } (A Prepare batch, B..Y tasks, Z report) order --tasks <file> [--concurrency n] {wbs,dependencies?,files?,estimateHours?,priority?}[] → { order, waves, cycle, overlaps, mode, reason, hours } Exit: 0 success, 1 unreadable/invalid input, 2 usage error. |
| `sp_feature_check` | `spur feature check [id]` | — |
| `sp_feature_show` | `spur feature show <id>` | — |
| `sp_feature_list` | `spur feature list` | — |
| `sp_feature_create` | `spur feature create <name>` | — |
| `sp_feature_update` | `spur feature update <id> [status]` | — |
| `sp_feature_transition` | `spur feature update <id> [status]` | — |
| `sp_feature_sync` | `spur feature sync [id]` | Derive a feature status proposal from linked task statuses and apply legal hops (e.g. all tasks done → advance toward done; reopened work → reopen the feature). Applies real lifecycle transitions — gates such as dogfood, one-active-goal, and L4 AC readiness may deny a hop. Preview with --dry-run first. Does NOT rewrite INDEX.md or ## Tasks tables. For stale rosters use `spur feature refresh --feature <id>`. |
| `sp_feature_refresh` | `spur feature refresh` | Regenerate derived views so feature markdown matches the task graph: • docs/features/INDEX.md (ID-encoded tree) • each feature ## Tasks auto-gen region (WBS / title / status from feature_id edges) Scope is explicit (task 0625 R5a, ADR-051 consent): pass --feature <id> to rewrite one feature, or --all to sweep every feature. A bare invocation refuses to sweep — the all-features rewrite silently touched unrelated features during the A3 run. Does NOT change feature frontmatter status. For lifecycle alignment use `spur feature sync`. Use after task create/link/done when the ## Tasks table is stale. |
| `sp_workflow_list` | `spur workflow list` | List available workflow YAML files. |
| `sp_workflow_show` | `spur workflow show <file>` | Render a workflow definition: mermaid FSM diagram (default) or declared-step todo checklist. |
| `sp_workflow_validate` | `spur workflow validate <file>` | Validate a workflow definition. |
| `sp_workflow_cancel` | `spur workflow cancel <run-id>` | Cancel a single non-terminal run by id (mark as failed). The bulk/stale variant is `spur workflow clean`. |
| `sp_rule_list` | `spur rule list` | — |
| `sp_rule_validate` | `spur rule validate [file-or-preset]` | — |
| `sp_rule_run` | `spur rule run` | — |
| `sp_decision_list` | `spur decision list` | One entry per decision: id, type, description, catalog file and layer. |
| `sp_decision_show` | `spur decision show <id>` | Full entry for one decision id: type, choices/criteria, parameters, fallback, minConfidence, catalog and layer, plus the effective maker and the source that selected it (flag > config-decision > config-default > catalog-decision > catalog-default). Never constructs a maker. |
| `sp_decision_status` | `spur decision status` | Readiness report in labelled sections: one status line, then errors, the makers with their registration, configuration source, served decisions and recorded evidence, the served decisions with their effective maker and evidence, and the catalog layer counts. Three marks stay separate per row: registered (the registry holds the maker), configured (a config key names it), and recorded (the ledger holds outcomes). A maker can be registered and configured and still have never succeeded: that is what the recorded/accepted counts show. With --probe, each distinct registered effective maker is asked one liveness decision (maker-liveness) through the real resolution, validation and fallback seam, and reports whether it answered. A failing probe never changes the exit code, writes no decision_logs row and emits no decision event, so recorded evidence stays uncontaminated. Without --probe no maker is constructed. With --reliability, reports recorded decision outcomes per decision and maker from the `decision.end` ledger instead (task 1096): samples, acceptedRate, fallbacks by reason, medianConfidence, p50/p95 durationMs and firstSeen/lastSeen. Catalog ids with no recorded rows report evidence: 'none'. Reads recorded rows only and never calls a maker. Exits 0 when clean; exits 1 on any catalog or maker-config error. |
| `sp_decision_run` | `spur decision run <id>` | Validate params and evidence, resolve the effective maker and print the result. Exits 0 for every backend outcome (accepted, low-confidence, no-backend, timeout, error — all resolve to the declared fallback); exits 1 only for caller mistakes before any backend call: unknown id, missing/invalid parameter, unknown or unregistered maker, unreadable evidence file. Evidence is redacted and bounded before it leaves the process and reaches the model as state.input, apart from the question. Never writes a workflow resultFile. |
| `sp_agent_status` | `spur agent status` | Show agent specs with live process status and member session (requires spur self serve). |
| `sp_builder_check_deps` | `spur builder check-deps` | — |
| `sp_builder_show_branches` | `spur builder show-branches` | Report every branch against a base ref, read-only: fork point, commits ahead/behind, contained flag, last commit, worktree binding, and (with --pr) open pull-request state. Base resolution: --base, else the origin/HEAD target, else main. markdown (default) prints the summary table and one condensed mermaid gitGraph; json prints the raw BranchTopology object; text prints the aligned table only. Exit codes: 0 ok · 1 usage (bad --format/--limit/--max-commits, unknown base ref, --local with --remote) · 2 git failure (not a repository, git missing). |
| `sp_self_status` | `spur self status [path]` | — |
| `sp_self_search` | `spur self search [query]` | Search docs and code through the hybrid backend: ripgrep for exact matches, zg for indexed semantic matches. A missing or unindexed backend degrades to the exact route with a printed hint (never an install or index run). |
| `sp_self_actions` | — | MCP-only (no CLI verb equivalent) |
| `sp_task_claim` | `spur task claim <wbs>` | — |
| `sp_task_heartbeat` | `spur task heartbeat <wbs>` | — |
| `sp_task_release` | `spur task release <wbs>` | — |
| `sp_worker_claim` | — | MCP-only (no CLI verb equivalent) |
| `sp_worker_heartbeat` | — | MCP-only (no CLI verb equivalent) |
| `sp_worker_complete` | — | MCP-only (no CLI verb equivalent) |
| `sp_hub_status` | `spur agent doctor [agent]` | Check agent readiness. |
| `bot_list` | — | MCP-only (no CLI verb equivalent) |
| `bot_agent_send` | — | MCP-only (no CLI verb equivalent) |
| `bot_inbox_list` | — | MCP-only (no CLI verb equivalent) |
| `bot_task_get` | — | MCP-only (no CLI verb equivalent) |
| `bot_task_claim` | — | MCP-only (no CLI verb equivalent) |
| `bot_task_progress` | — | MCP-only (no CLI verb equivalent) |
| `bot_task_complete` | — | MCP-only (no CLI verb equivalent) |
| `bot_task_fail` | — | MCP-only (no CLI verb equivalent) |
| `bot_artifact_put` | — | MCP-only (no CLI verb equivalent) |
| `bot_artifact_get` | — | MCP-only (no CLI verb equivalent) |
| `bot_task_checkpoint` | — | MCP-only (no CLI verb equivalent) |
| `bot_artifact_consume` | — | MCP-only (no CLI verb equivalent) |
<!-- /generated:inventory:mcp-tools -->

## MCP-only (pull-lane worker tools)

`sp_worker_claim`, `sp_worker_heartbeat` and `sp_worker_complete` (task 1656 R3) have no CLI verb
equivalent: the pull-lane worker loop is exposed as MCP tools and the A2A member extension routes
(`POST /a2a/members/<id>/worker/{claim,heartbeat,complete}`), both backed by one `WorkerPullService`.

## CLI-only

These have no tool, deliberately — the tool schema omits them so the corpus rules hold by
construction rather than by discipline. Run the CLI verb for them:

- **force-done / `--force-done` / `--provenance-bypass`** — an operator override; an agent gets the `GUARD_DENIED` refusal and escalates.
- **task `migrate` / `record` / `verdict`** — corpus repairs and pipeline evidence bookkeeping stay operator commands.
- **`spur feature move` / `spur feature check --verify`** — a subtree cascade rename and a bound PASS/FAIL receipt.
- **`spur workflow clean` / `spur workflow promote-*`** — bulk reclamation and release promotion.
- **rule files (`--file`) and the auto-fix mode (`--fix-mode auto`)** — presets and project-confined files only, so a remote caller cannot point the engine at an arbitrary path or rewrite a source; `suggest` exists, `auto` does not.
- **decision evidence paths** — `evidence` is an inline instructions string; a caller-named file is never read.
- **`spur agent start|stop|loop`** — process lifecycle stays with the operator.
- **builder `bump-ver` / `drop-tags` / `publish` / `build-*`** — release and build actions are not agent operations.
- **`spur self serve|install|uninstall|init|maintain|migrate`** and any shell execution (including running a resolved action) — the server cannot manage itself.
- **gateway-daemon status** — a CLI-local probe; a caller that reached `/mcp` already proved the server is up.
- **ready-prep on create** — a server tool never dispatches a model; `/sp:dev-refine <wbs>` is the explicit follow-up.
- **batch-create** — multi-task authoring stays a CLI operation with its own transaction shape.

Anything that edits `.spur/config.yaml` is CLI-only for the same reason.

## Wiring an agent (gateway entry)

Use the [Spur install guide](https://github.com/gobing-ai/spur/blob/main/docs/install.md) for setup
and live `tools/list` and `server/discover` probes. The plugin ships one server in `mcp.json`,
`spur` → `spur mcp --gateway`. Superskill owns writing the entry for supported targets.
`--gateway` targets `http://localhost:<server.gateway.port>/mcp` and takes its bearer from the
variable named by `server.auth.tokenEnv` (one operator token for the gateway and every project) — the token stays in the environment, never in an agent
config file. `--gateway` and `--url` are mutually exclusive. A disabled `server.mcp`, a required token
that is unset or empty, or a gateway that is not answering each fail with the remedy named.
G94 retired `server.mcp.authEnv`, `server.mcp.allowUnauthenticated` and `server.allowUnauthenticatedApi`:
configs declaring them fail to load; migrate to `server.auth.tokenEnv` and `server.auth.localApi`.
Through the gateway, the `project` argument accepts a registered project's name or its path.

## When the tools are absent

If the bridge probe passes and the agent still shows no tools, check the target's MCP startup
diagnostics and confirm the process receives the gateway environment. The bridge supports legacy
stdio tool clients, and the plugin supplies the default gateway variable allowlist for Codex.
Use the CLI verbs above when the agent has no usable tools.
