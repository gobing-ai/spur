# Changelog

## [Unreleased]

## [0.5.2] - 2027-01-02

### Added

- attest OpenCode provider usage on direct Pi JSON runs (94feee146b)
  <!-- src: plugins/sp/lib/pi-attribution.ts:36, packages/app/src/services/agent-service.ts:96, packages/app/src/services/agent-run-executor.ts:206, packages/config/src/env-registry.ts:363 · confidence: HIGH -->

## [0.5.1] - 2027-01-02

### Fixed

- bound worktree run-storage reference updates to the transferred run and replay owners so live consumers and unrelated history rows stay untouched (d422b92764)
  <!-- src: packages/domain/src/dao/run-storage-reference-dao.ts:16, packages/domain/src/dao/run-storage-reference-dao.ts:23, packages/app/src/services/worktree-persist.ts:487, packages/app/tests/services/persist-worktree-runs.test.ts:80 · confidence: HIGH -->
- stop only local inbox Fleet member turns when the parent workflow is cancelled and wait for each affected turn before releasing the workspace lease (a68624c6a4)
  <!-- src: packages/app/src/services/a2a-task-service.ts:1379, packages/app/src/services/workflow-run-ops.ts:361, packages/app/src/services/workflow-run-ops.ts:391, packages/app/src/workflow/fleet-work-item.ts:464, packages/contracts/src/runs.ts:234, packages/app/tests/services/a2a-task-service.test.ts:503 · confidence: HIGH -->
- report the provider-verified Pi response model on direct JSON agent runs only when every settled assistant message reports the same model (31dfd2fcfc)
  <!-- src: packages/app/src/services/agent-service.ts:49, packages/app/src/services/agent-service.ts:659, packages/app/tests/services/agent-service.test.ts:1111 · confidence: HIGH -->
- translate only the slash-command token so multi-line skill arguments keep their original body across warm and cold dispatch (219e4e50bd)
  <!-- src: packages/app/src/services/agent-run-executor.ts:855, packages/app/src/services/agent-run-executor.ts:985, docs/design/cli-contracts.md:499, packages/app/tests/services/agent-service.test.ts:1173 · confidence: HIGH -->
- preserve resolved Fleet action option literals through nested member workflow validation and resume (7e6e12fab0)
  <!-- src: packages/app/src/services/workflow-member-runner.ts:70, packages/app/src/services/workflow-member-runner.ts:202, packages/app/tests/services/workflow-engine-continuation-production.test.ts:104 · confidence: HIGH -->
- redirect only matching imported session paths on run-storage transfer and keep the highest imported line when checkpoints collide (10bea97c08)
  <!-- src: packages/domain/src/dao/run-storage-reference-dao.ts:104, packages/domain/tests/dao/run-storage-reference-dao.test.ts:78 · confidence: HIGH -->

### Changed

- refresh requirement evidence anchors for tasks 1768-1772 (2a0f550f9d)
- list `bot_task_checkpoint` and `bot_artifact_consume` in the MCP tools reference (21eb54dfd4)
  <!-- src: plugins/sp/skills/spur-cli/references/mcp-tools.md:71, plugins/sp/skills/spur-cli/references/mcp-tools.md:72 · confidence: HIGH -->
- close out tasks 1766-1772 and advance their features (e13e627db9)
- disable the `pi-dsv4.1-flash-cc` agent entry (d6214cf27e)
  <!-- src: .spur/config.yaml:369 · confidence: HIGH -->

## [0.5.0] - 2027-01-01

### Added

- report bound fleet attempts through the scoped `bot_task_checkpoint` and `bot_artifact_consume` MCP tools and serve `remote: 'pull'` roster members from bound workers (9556e6c458)
  <!-- src: apps/server/src/modules/mcp/tools-bot.ts:212, packages/domain/src/dao/bot-mutation-dao.ts:57, packages/app/src/services/fleet-service.ts:431, packages/app/src/services/worker-pull-service.ts:96 · confidence: HIGH -->

### Fixed

- refuse non-Pi shell-capable fleet workers before dispatch, register the Pi destructive-command guard before enabling Bash, and remove each session's scratch directory only when device/inode identity and canonical path still match (de190fe6df)
  <!-- src: packages/app/src/services/pi-member.ts:5, plugins/sp/lib/pi-member.ts:29, plugins/sp/lib/pi-member.ts:64, packages/app/src/services/agent-run-executor.ts:958 · confidence: HIGH -->
- report absent synthetic `spur-member-<runId>` record files as optional in `persist-out` while ordinary CLI rows still fail closed (d7136b0bed)
  <!-- src: packages/app/src/services/worktree-persist.ts:399, packages/app/src/services/worktree-persist.ts:405, packages/app/src/services/worktree-persist.ts:56 · confidence: HIGH -->

## [0.4.93] - 2027-01-01

### Added

- opt a standalone local fleet verification stage into a host-pressure preflight that pauses without dispatch, keeps one wait record and resumes only the unchanged stage after recovery (85747fe507)
  <!-- src: packages/app/src/workflow/resource-preflight.ts:426, packages/app/src/workflow/actions/agent-run.ts:489, packages/app/src/workflow/composition-lint.ts:298, packages/domain/src/dao/run-dao.ts:286 · confidence: HIGH -->
- grant single-project `features:read` and `agents:read` caller scopes one bounded summary GET on both listeners, returning feature id, name and status or aggregate coordination run counts (1c4910ba52)
  <!-- src: packages/app/src/services/caller-registry.ts:44, packages/app/src/services/api-auth.ts:158, apps/server/src/modules/feature/index.ts:20, apps/server/src/modules/runs/index.ts:35, packages/contracts/src/project-readers.ts:6 · confidence: HIGH -->

### Fixed

- exit 1 from `feature verify --json` when the completed pass is not PASS while still emitting the JSON payload and receipts (dda0cff481)
  <!-- src: apps/cli/src/commands/feature/verify.ts:39 · confidence: HIGH -->
- bind the preflight policy and handoff inputs into the wait identity, refuse stale wakes and early continuation, and reject resource-preflight stages at workflow start (d8ea0aa168)
  <!-- src: packages/app/src/services/workflow-resume-ops.ts:518, packages/domain/src/dao/run-dao.ts:295, packages/app/src/workflow/resource-preflight.ts:341, packages/app/src/services/workflow-run-ops.ts:72, packages/app/src/workflow/fleet-dispatch.ts:746 · confidence: HIGH -->

### Changed

- cover the preflight wake handler and resume ownership race with serve and resume tests, then close G841 (5d098329ac)
  <!-- src: apps/server/tests/serve.test.ts:1855, packages/app/tests/services/workflow-resume-ops.test.ts:194 · confidence: HIGH -->
- drop the stale `spur` prefix from the deprecated `verify` row of the CLI feature reference (6ae01021df)
  <!-- src: plugins/sp/skills/spur-cli/references/features.md:36 · confidence: HIGH -->
- correct the 1765 verdict artifact citation (7f88b01213)
- file the 1765 fleet verification deferral task (c3f243a325)

## [0.4.92] - 2026-12-31

### Added

- verify loop digests, owner surfaces and per-model cache ratios in history anatomy reports, and show cache-hit percentages and unknown-model usage splits in forensics (bb31e23d6a)
  <!-- src: packages/app/src/services/history-anatomy.ts:577, packages/app/src/services/history-anatomy.ts:632, packages/app/src/services/history-anatomy.ts:888, packages/domain/src/analytics/render-forensics.ts:108, packages/domain/src/analytics/render-forensics.ts:594 · confidence: HIGH -->

### Changed

- update `@gobing-ai/superskill` to 0.4.15 (f1b1b3a1e3)
  <!-- src: package.json:41 · confidence: HIGH -->
- refresh the disabled agent quota stamp (ee4256b14e)
  <!-- src: .spur/config.yaml:369 · confidence: HIGH -->

## [0.4.91] - 2026-12-31

### Added

- require exact `text.request` and `task.publish` policy grants for managed members, with an approved decision for publication (4710f8c985)
  <!-- src: packages/app/src/services/managed-access.ts:19, packages/app/src/services/managed-access.ts:136, packages/app/src/services/operation-catalog.ts:212, packages/config/src/index.ts:998 · confidence: HIGH -->
- merge the G95 managed operation grants branch (161b20a145)

### Fixed

- count Codex cached input once in billed history totals (fecebd09cf)
  <!-- src: packages/domain/src/analytics/costs.ts:5, packages/domain/src/analytics/role-tokens.ts:234, packages/domain/src/analytics/run-cost.ts:99, packages/app/src/services/history-service.ts:1664 · confidence: HIGH -->
- relink the generated task `Feature` reference when a feature moves or a task is relinked (e2176f0390)
  <!-- src: packages/app/src/services/planning-write-service.ts:607, docs/design/planning-record-contracts.md:146 · confidence: HIGH -->
- drop the trailing separator from an edited final section (1115b6ccf3)
  <!-- src: packages/domain/src/planning/markdown-document.ts:422 · confidence: HIGH -->
- deny `task.publish` without an exact policy grant, closing the unmanaged approval-only path (0d368c0121)
  <!-- src: packages/app/src/services/managed-access.ts:111, docs/design/spur-op-dispatch.md:169 · confidence: HIGH -->

### Changed

- register the plugin install smoke test in the script ownership report (1cb9ad6d98)
  <!-- src: docs/reports/A94-script-ownership.json:401 · confidence: HIGH -->
- refresh the disabled agent quota stamp (3aa6f67acb)
  <!-- src: .spur/config.yaml:369 · confidence: HIGH -->
- refresh the disabled agent quota stamp (358669a141)
  <!-- src: .spur/config.yaml:369 · confidence: HIGH -->

## [0.4.90] - 2026-12-30

### Added

- restrict task summary callers to one project with an exclusive `tasks:read` scope, a redacted task list and payload-free planning events at both gateway and project ingress (fbdc4bf5c3)
  <!-- src: packages/app/src/services/api-auth.ts:156, packages/app/src/services/caller-registry.ts:176, apps/server/src/modules/task/index.ts:14, packages/contracts/src/task.ts:186 · confidence: HIGH -->
- separate missing model identity by usage evidence with per-source reason counters in the history artifact (e6f288c921)
  <!-- src: packages/app/src/services/history-service.ts:1035, packages/domain/src/analytics/artifact.ts:257 · confidence: HIGH -->
- reconcile history timing gaps by session source in the time decomposition (1359d31f3d)
  <!-- src: packages/domain/src/analytics/derived.ts:55, packages/domain/src/analytics/derived.ts:367 · confidence: HIGH -->
- define the evidence-safe history review and analytics observability wave (55a3209e00)
  <!-- src: docs/features/I82_wave-0-1-evidence-safe-history-review-and-analytics-observability.md:4 · confidence: HIGH -->
- define the telemetry feasibility and cost accounting audit wave (222b982688)
  <!-- src: docs/features/E12_wave-2-3-telemetry-feasibility-and-cost-accounting-audit.md:4 · confidence: HIGH -->

### Fixed

- validate history anatomy reports against artifact numeric ranges and quoted tool identifiers (3bf6e5cedd)
  <!-- src: packages/app/src/services/history-anatomy.ts:567 · confidence: HIGH -->
- keep anatomy placeholder checks around literal tool evidence (b01e135e5a)
  <!-- src: packages/app/src/services/history-anatomy.ts:852 · confidence: HIGH -->
- preserve missing and partial tool byte coverage in the history render and service output (8fef0673ba)
  <!-- src: packages/domain/src/analytics/render-report.ts:65, packages/app/src/services/history-service.ts:1185 · confidence: HIGH -->
- expose bounded failure producer coverage warnings (420cd9cfd6)
  <!-- src: packages/domain/src/analytics/failure-clusters.ts:206 · confidence: HIGH -->
- narrow initialized source counters so strict indexing accepts the history analytics (9f294dfbd2)
  <!-- src: packages/domain/src/analytics/derived.ts:373, packages/app/src/services/history-service.ts:1044 · confidence: HIGH -->

### Changed

- update `@gobing-ai/superskill` to 0.4.13 (6e186e772f)
  <!-- src: package.json:41 · confidence: HIGH -->
- drop the desktop plugin-manifest builder entry and refresh the disabled agent quota stamp (fc9abb129b)
  <!-- src: .spur/config.yaml:369 · confidence: HIGH -->
- register the existing plugin smoke regression in the script ownership inventory (71b4aeea9f)
  <!-- src: docs/reports/A94-script-ownership.json:402 · confidence: HIGH -->
- move history review to I82 and telemetry audits to E12 (ec2e1299e3)
  <!-- src: docs/features/INDEX.md:112, docs/features/INDEX.md:286 · confidence: HIGH -->
- close verified history features I82 and E12 (9438af062b)
- record the verification transition for history observability (a459dea268)
- advance history review and audits to verification (fc5fc36bfb)
- record verified history evidence (1763) (e5fe98f27c)
- record verified history evidence (1762) (42d2770d40)
- record verified history evidence (1761) (127717b523)
- record verified history evidence (1760) (9ed4aa3aed)
- record verified history evidence (1759) (64d9fe16af)
- record verified history evidence (1758) (25772372c3)
- bind observability and audit designs to evidence (691d527ae6)
- reconcile repeated daily history findings with task owners (81ceeda5d9)
- reconcile daily history token and session denominators (1763) (590c8b8bee)
- record the history cost investigation and replay evidence (24ff95993e)
- record the history timing investigation and replay evidence (8dee63c85e)
- refresh the observability task roster (e24fce5b1f)

## [0.4.89] - 2026-12-30

### Added

- keep batches running without voluntary stops: ask every open question once before the first task, persist the report so a killed session can resume, and order batch plans by longest estimated chain, then priority, then WBS with sequential and parallel hours (9d2a2aefe8)
  <!-- src: packages/app/src/workflow/plan-projection.ts:394, packages/app/src/workflow/plan-projection.ts:363, plugins/sp/skills/spur-dev/references/execution-batch.md:26, plugins/sp/skills/spur-dev/references/execution-batch.md:334 · confidence: HIGH -->
- show the spec's configured `executor` in `agent status` rows (`unset` when none) and in its JSON spec row when set (e6d29d320c)
  <!-- src: apps/cli/src/commands/agent/status.ts:54, apps/cli/src/commands/agent/status.ts:83, docs/design/cli-contracts.md:702 · confidence: HIGH -->
- add the operator view of managed assignments and fleet UI filters, with the fleet assignments route and shared DTOs (f7c46605d0)
  <!-- src: apps/server/src/modules/health/assignments.ts:19, apps/server/src/modules/health/index.ts:470, apps/web/src/modules/projects/ManagedAssignments.tsx:64, packages/contracts/src/fleet.ts:203 · confidence: HIGH -->
- rank eligible managed deployments deterministically from fresh capacity observations (2a4c3bbc2e)
  <!-- src: packages/app/src/services/fleet-service.ts:592, packages/app/src/services/fleet-service.ts:1306 · confidence: HIGH -->
- add bounded task-bound artifact publication and retrieval on the scoped bot surface (3ac1626cf0)
  <!-- src: packages/app/src/services/artifact-exchange.ts:112, apps/server/src/modules/mcp/tools-bot.ts:47 · confidence: HIGH -->
- make remote submission recovery durable and suspend attempts that wait on a provider (7bb57e4912)
  <!-- src: packages/app/src/services/worker-pull-service.ts:371, packages/app/src/services/worker-pull-service.ts:472 · confidence: HIGH -->
- project inbox assignments onto threads, enforce sender and delegation restrictions, and expose scoped bot messaging and task operations over MCP (fdfd7b28a1)
  <!-- src: packages/app/src/services/managed-access.ts:6, packages/app/src/services/a2a-task-service.ts:118, apps/server/src/modules/mcp/tools-bot.ts:41 · confidence: HIGH -->
- reconcile source-owned managed fleet deployments from the project config (8390b6b30c)
  <!-- src: packages/config/src/managed-fleet.ts:375, packages/app/src/services/fleet-service.ts:1186 · confidence: HIGH -->
- fail over across provider accounts and wait on exhausted tiers (669cbdfd4a)
  <!-- src: packages/app/src/services/agent-run-executor.ts:74, packages/app/src/services/agent-resolver.ts:490 · confidence: HIGH -->
- add stage-based model routing: a pure stage-tier policy, per-task complexity inputs, routed design, implement, verify and repair stages, review independence and quota failover plumbing (cf1efa9000)
  <!-- src: packages/app/src/services/stage-routing.ts:37, packages/app/src/services/executor-tier.ts:81, config/workflows/task-pipeline.yaml:213 · confidence: HIGH -->
- land tasks 1743-1747: select owning inventory checks in the task gate, name the failing check when the wrapup tripwire fails, report failed pipeline runs with their cause, run lane tasks with an unknown file footprint alone, and dispatch foreground batch tasks only after their prerequisites finish done (606a4988e3)
  <!-- src: config/workflows/wrapup-pipeline.yaml:163, packages/app/src/services/fleet-foreground-loop.ts:217, packages/app/src/services/strategy-runtime.ts:133, packages/app/src/services/strategy-runtime.ts:138 · confidence: HIGH -->

### Fixed

- report the evaluator's last stderr lines when a baseline evaluation fails, without passing them into later candidate rounds (6586015a66)
  <!-- src: packages/app/src/workflow/actions/measured-improvement.ts:957, packages/app/src/workflow/actions/measured-improvement.ts:958 · confidence: HIGH -->
- close managed fleet visibility and pagination gaps across the bot tools, the assignments route and the fleet service (811438e1be)
  <!-- src: apps/server/src/modules/mcp/tools-bot.ts:389, apps/server/src/modules/mcp/tools-bot.ts:462, apps/server/src/modules/health/index.ts:470 · confidence: HIGH -->
- map provider usage to executors by explicit account instead of guessing an unmapped provider (c29012ea66)
  <!-- src: packages/app/src/services/agent-usage-producer.ts:128, packages/app/src/services/agent-usage-producer.ts:147 · confidence: HIGH -->
- name the changed files when feature verification refuses (91eb335b1b)
  <!-- src: packages/app/src/workflow/feature-verification-run.ts:910 · confidence: HIGH -->
- make the managed assignments panel resilient to unshaped responses (8f204b8614)
  <!-- src: apps/web/src/modules/projects/ManagedAssignments.tsx:13 · confidence: HIGH -->
- keep forced color out of captured gate and workflow output (f0b33f6114)
  <!-- src: packages/app/src/services/quality-gate.ts:1480, packages/app/src/workflow/actions/child-env.ts:27 · confidence: HIGH -->
- serialize tasks with undeclared files against every task in batch plans (0e9726ef8c)
  <!-- src: packages/app/src/workflow/plan-projection.ts:491, packages/app/src/workflow/plan-projection.ts:457 · confidence: HIGH -->
- treat an agy multi-file run sharing one session as an exact mapping (f8fd0039f3)
  <!-- src: packages/app/src/services/run-session-observer.ts:100, packages/app/src/services/run-session-observer.ts:182 · confidence: HIGH -->
- pass `--no-errors-on-unmatched` to changed-file lint (04997d57d4)
  <!-- src: packages/app/src/services/sdlc-actions.ts:38 · confidence: HIGH -->
- keep quota updates from rewriting the whole config file (83c7fd2152)
  <!-- src: packages/config/src/executor-update.ts:101, packages/app/src/services/agent-quota-updates.ts:104 · confidence: HIGH -->
- reclaim stale server-owner locks from recycled pids (8abe5d6c8b)
  <!-- src: packages/app/src/services/project-server-owner.ts:36, packages/app/src/services/project-server-owner.ts:106 · confidence: HIGH -->
- keep `plugins/sp` Markdown repairs under the bypass guard (d6b14d1d9f)
  <!-- src: packages/app/src/services/fixgha-run.ts:643 · confidence: HIGH -->
- allow Markdown repairs that mention bypass flags (292b3b1f63)
  <!-- src: packages/app/src/services/fixgha-run.ts:642 · confidence: HIGH -->
- make the design gate pass the integrated check, with the pipeline's design decision files and budgets (af31b1eb24)
  <!-- src: config/workflows/task-pipeline.yaml:327, packages/app/src/workflow/actions/doctor-probe.ts:299 · confidence: HIGH -->

### Changed

- count time spent waiting for a background task as work in session review, and name a long watch in the stage assessment (8950523816)
  <!-- src: docs/design/session-review.md:72, plugins/sp/skills/session-review/SKILL.md:122 · confidence: HIGH -->
- serialize the host inventory build in the runtime distribution test under the board build lock (dc943371ad)
  <!-- src: apps/web/tests/modules/runtime-distribution.test.ts:61 · confidence: HIGH -->
- run static gate checks before the test suite in the builder actions so a late failure does not waste a verification cycle (069726a1f8)
  <!-- src: .spur/config.yaml:278, .spur/config.yaml:288 · confidence: HIGH -->
- mark G95 done after all linked tasks and the L4 gate pass (3d277c71ca)
- regenerate the mcp-tools reference region for the scoped bot tools (b67aa718d8)
  <!-- src: plugins/sp/skills/spur-cli/references/mcp-tools.md:61, plugins/sp/skills/spur-cli/references/mcp-tools.md:62 · confidence: HIGH -->
- move G95 to verifying and apply biome formatting fixes in the artifact exchange and DAO tests (7592543f6f)
- cover recovery evidence, the assignments view and bot handler branches with tests (20851ae9ac)
  <!-- src: apps/server/tests/modules/health/assignments.test.ts:75, apps/server/tests/modules/mcp/tools-bot.test.ts:4, packages/app/tests/services/worker-pull-service.test.ts:225 · confidence: HIGH -->
- keep the imported-member missingSince fixture inside the retention window (da95d86846)
  <!-- src: packages/app/tests/services/a2a-member-address.test.ts:257 · confidence: HIGH -->
- update the project memo (2125131d45)
- close feature B92 with verified evidence (a4ba51e2d7)
- use the opencode flash executor while the commandcode quota is exhausted (8785ae697c)
  <!-- src: .spur/config.yaml:374, .spur/config.yaml:375 · confidence: HIGH -->
- close feature B22 and move the stage-routing trial to B23 (44d8795a26)
- close task 1722 with verified second-window evidence (809159b34f)
- pin the clock in the missing-peer address test (589478127d)
  <!-- src: packages/app/tests/services/a2a-member-address.test.ts:266 · confidence: HIGH -->
- update the `@gobing-ai/ts-*` packages to 0.9.14 (81105f54eb)
  <!-- src: package.json:32 · confidence: HIGH -->
- record the second-window MCP versus CLI usage measurement in the report (b731e46a61)
  <!-- src: docs/reports/mcp-cli-usage.md:3 · confidence: HIGH -->
- update the G95 pilot fixture references to C3 and G6 (140104e417)
  <!-- src: docs/features/G95_managed-fleet-assignments-and-scoped-bot-communication.md:22 · confidence: HIGH -->
- merge origin/main into main (ff0c544ab9)
- refine the G95 fleet tasks with concrete criteria and plans (a75df785b2)
- update the working prompts and bot questions memo (276805b224)
- plan the G95 managed fleet and close F54, G763 and G811 (9640d308c6)
- add the universal agent fleet ideation design (6772c476ab)
- probe the bound `test-repo-wide` action in the doc-tripwire note and extract the report SQL block before running it (046a4c04ea)
  <!-- src: docs/design/workflow-shell-ownership.md:289, docs/reports/2026-12-28-pipeline-failure-causes.md:326 · confidence: HIGH -->
- update the working prompts memo (5f7ecb037d)
- align the batch, tier and decision guidance with `agent.routing`: drop the task-triage and review-failure-class decision rows and name the review lane and design approval as non-decision routes (717ab0445c)
  <!-- src: plugins/sp/skills/spur-dev/references/decision-points.md:34, plugins/sp/skills/spur-dev/references/decision-points.md:85 · confidence: HIGH -->
- write the dev-run --all 1743-1747 close-out updates (07bfc4e5e4)
- cover the quota decision, latest reset lookup and planning-digest verb with tests (9048c5e6ac)
  <!-- src: packages/app/tests/services/agent-run-executor-routing.test.ts:88, apps/cli/tests/commands/task/verdict.test.ts:655 · confidence: HIGH -->
- align the doctor-probe routing pin expectation with 1738: the reviewer is elected at first dispatch (6abc3c6bc4)
  <!-- src: packages/app/tests/workflow/actions/doctor-probe.test.ts:354, packages/app/tests/workflow/actions/doctor-probe.test.ts:396 · confidence: HIGH -->
- clear biome lint findings from the routing changes (6d6a8dabe1)
- record the stage routing design, task evidence and help: `--complexity` on task update, effective complexity on task show and the planning-digest verb (7a41d21396)
  <!-- src: docs/design/executor-availability.md:252, docs/help/cmd_task.md:152, plugins/sp/skills/spur-cli/references/tasks.md:26 · confidence: HIGH -->
- file the B22 stage model routing feature, its tasks and three backlog features (c541c3bb03)

## [0.4.88] - 2026-12-28

### Fixed
- count overlapping approval waits once in the session timeline, count an approved command's run time as work, and stop background task notifications from opening a segment (8b8a42d1e4)
  <!-- src: packages/app/src/services/session-timeline.ts:157, packages/app/src/services/session-timeline.ts:161, packages/app/src/workflow/run-summary.ts:290, packages/app/src/workflow/run-summary.ts:118 · confidence: HIGH -->

### Changed
- document that decision evidence reaches the model as `state.input` rather than through the rendered question (53ab7a4b5a)
  <!-- src: apps/cli/src/commands/decision.ts:160, docs/design/cli-contracts.md:457, plugins/sp/skills/spur-cli/references/decision.md:217 · confidence: HIGH -->

## [0.4.86] - 2026-12-28

### Fixed
- ask each decision's own `instructions` or `description` as the question and send the caller's evidence as `state.input`, for `choice`, `score` and `noul` alike; a catalog without `instructions` no longer sends the evidence as the question (f1bd2e6566)
  <!-- src: package.json:33, config/decisions/task-pipeline.yaml:24, config/decisions/executor.yaml:26 · confidence: HIGH -->

### Changed
- reserve `input` as a decision parameter name: a catalog that declares it now fails to load (f1bd2e6566)
  <!-- src: plugins/sp/skills/spur-cli/references/decision/lifecycle.md:64 · confidence: HIGH -->
- update the `@gobing-ai/ts-*` packages to 0.9.13 (f1bd2e6566)
  <!-- src: package.json:32 · confidence: HIGH -->

## [0.4.85] - 2026-12-28

### Changed
- overhaul the project gateway index with a brand mark and icons, peer sync sections, local, peer and remote counts and a prefix-collision banner, and stop browsers from caching it (31debf772c)
  <!-- src: packages/app/src/services/project-gateway.ts:1019, packages/app/src/services/project-gateway.ts:1078 · confidence: HIGH -->

### Fixed
- accept JavaScript, Python, shell and TOML `path:line` citations as premise evidence (293b1b5e42)
  <!-- src: packages/app/src/services/task-readiness.ts:472 · confidence: HIGH -->

## [0.4.84] - 2026-12-27

### Added
- rename `/sp:dev-improvement-review` to `/sp:dev-review-improvement`; a bare invocation triages today's scheduled report under one standing decision, applying simple corrections and pure docs directly and routing the rest to tasks (4dfc734bf)
  <!-- src: plugins/sp/commands/dev-review-improvement.md:14, plugins/sp/skills/improvement-review/SKILL.md:49 · confidence: HIGH -->
- split `/sp:dev-find` into `/sp:dev-find-conflict`, `/sp:dev-find-issue`, `/sp:dev-find-feature` and `/sp:dev-find-way`, each advertising only its own flags (8778427d0)
  <!-- src: plugins/sp/README.md:109, plugins/sp/README.md:110, plugins/sp/README.md:111, plugins/sp/README.md:112 · confidence: HIGH -->
- refine the conflict-finding, history-anatomy, next-feature and wayfinder skills and split the wayfinder rules into charting, fog-and-scope, rationalizations and working-the-map references (27bb1fb35)
  <!-- src: plugins/sp/skills/history-anatomy/SKILL.md:56, plugins/sp/skills/conflict-finding/SKILL.md:145, plugins/sp/skills/next-feature/SKILL.md:81, plugins/sp/skills/wayfinder/SKILL.md:76 · confidence: HIGH -->

### Fixed
- ignore an expired or otherwise invalid `spur_board_session` cookie so a valid proxy credential still applies on the Access-protected gateway host (efe810d0f)
  <!-- src: packages/app/src/services/project-gateway.ts:2160 · confidence: HIGH -->
- name the mixed-build cause in importer schema drift errors and recommend `bun install` from a stale checkout instead of running `spur self migrate` from a stale build (31671c0b3)
  <!-- src: packages/domain/src/analytics/importer-schema-version.ts:93 · confidence: HIGH -->
- compare the code-latency clock probe against a captured monotonic timer so a scheduling stall cannot mask clock distortion (08648aee3)
  <!-- src: config/improvement/evaluators/code-latency.mjs:224 · confidence: HIGH -->
- give test workers a private `TMPDIR` and reclaim scratch directories on success and failure (b0f849089)
  <!-- src: scripts/commands/run-tests.ts:155, scripts/commands/run-tests.ts:478, apps/cli/tests/commands/builder/compile.e2e.test.ts:15 · confidence: HIGH -->

### Changed
- capture every gateway request path in the Board base-path heavy test so prefix escapes are caught even when the request succeeds at the root (187162d66)
  <!-- src: apps/web/tests/board-base-path.heavy.test.ts:88 · confidence: HIGH -->
- correct lens-command flag and report output-path references in the history anatomy, history CLI and planning contract design docs (76e3ec530)
  <!-- src: docs/design/history-anatomy.md:51, docs/design/history-anatomy.md:66 · confidence: HIGH -->
- merge main into sp/runall-h86-6f17 (206f612d1)
- update task files after refinement (1439d418d)
- close out H86 and mark tasks 1729-1733 done after refreshing their verification evidence (897673674)

## [0.4.83] - 2026-12-26

### Added
- expand decision observability with by-maker and by-decision breakdown cards, decision descriptions and type tags, an event volume chart and millisecond durations, and rename the task-pipeline `failure-class` decision to `task-failure-class` (3daf57a0bf)
  <!-- src: apps/web/src/modules/observability/DecisionBreakdownCard.tsx:54, apps/web/src/modules/observability/DecisionsTab.tsx:361, apps/web/src/modules/observability/SystemEventsTab.tsx:851, config/decisions/task-pipeline.yaml:19 · confidence: HIGH -->

### Changed
- resolve Spur per target project in plugin skills and make sequential worktree landing explicit in the dev-run batch contract (fb2edc3011)
  <!-- src: plugins/sp/skills/spur-cli/SKILL.md:37, plugins/sp/skills/spur-dev/references/execution-batch-report.md:221 · confidence: HIGH -->

## [0.4.82] - 2026-12-26

### Added
- delegate Board sign-in to a configured proxy host (a25b416380)
  <!-- src: packages/app/src/services/project-gateway.ts:2152 · confidence: HIGH -->

### Fixed
- keep explicit Board sessions ahead of proxy sign-in and read `boardAuthHost` from the global config only (d83693beba)
  <!-- src: packages/app/src/services/project-gateway.ts:2155, packages/config/src/loader.ts:769 · confidence: HIGH -->

### Changed
- correct workflow receipt path guidance in the dev-fixall and dev-verify commands (2f26d8ca33)
  <!-- src: plugins/sp/commands/dev-fixall.md:49, plugins/sp/commands/dev-verify.md:49 · confidence: HIGH -->
- scope session-review Spur fixes to the owning checkout (153a3e859c)
  <!-- src: plugins/sp/skills/session-review/SKILL.md:97 · confidence: HIGH -->
- disable git background maintenance during fixture copies (05b77a4dc0)
  <!-- src: apps/cli/tests/commands/builder/show-branches.test.ts:73, plugins/sp/tests/quality-gate-lock.heavy.test.ts:66 · confidence: HIGH -->
- require a refused workflow run to record its attempts (52316e4e7b)
  <!-- src: packages/app/tests/workflow/improvement-code-latency-e2e.heavy.test.ts:1239 · confidence: HIGH -->
- preserve Board proxy sign-in task 1728 (81a25ab55c)

## [0.4.81] - 2026-12-26

### Fixed
- refuse an unreadable `--answer-text` receipt path (2fbd1bacf5)
  <!-- src: packages/app/src/services/workflow-resume-ops.ts:690 · confidence: HIGH -->
- correct stale command and path references from the conflict audit (5a885de579)
  <!-- src: apps/web/src/modules/settings/ConfigView.tsx:186, packages/app/src/builder/emit-board-types.ts:38 · confidence: HIGH -->

### Changed
- link 1722 to B92 and record the 0.4.80 reinstall (13d057b037)
- sync feature statuses and task links in the corpus (3cfb150110)
- upgrade project dependencies (83915c5cf4)
  <!-- src: package.json:32 · confidence: HIGH -->
- correct remaining stale command, path and version references (d03512e2fa)
  <!-- src: docs/00_ADR.md:416, docs/design/history-data-processing.md:59 · confidence: HIGH -->
- mark verified features and tasks done (92e49b2230)
- document INDEX refresh and check --verify stability (fe4b4ca61b)
  <!-- src: plugins/sp/skills/spur-cli/references/features.md:204 · confidence: HIGH -->
- correct stale test headers and remaining stale references (c62bfdf3f9)
  <!-- src: apps/cli/tests/commands/feature/advance.test.ts:2, plugins/sp/skills/spur-cli/references/rules/authoring-rules.md:164 · confidence: HIGH -->
- close H11 and task 1727 after verification (14afea9576)
- update tasks after verification (522fa7f424)

## [0.4.80] - 2026-12-25

### Added
- send decisions the right evidence and pick a maker per decision (fdd369359a)
  <!-- src: config/workflows/idea-pipeline.yaml:143, packages/app/src/services/quality-gate.ts:198, packages/app/src/workflow/actions/decide.ts:430 · confidence: HIGH -->
- surface failed scheduled jobs and unlisted agy models (d7c73e8fb9)
  <!-- src: apps/cli/src/commands/self/status.ts:158, packages/app/src/services/agent-doctor-ops.ts:80 · confidence: HIGH -->

### Fixed
- store the peer's real inventory and isolate the peer store (e2068619be)
  <!-- src: packages/app/src/services/peer-pairing.ts:1097, packages/app/src/services/peer-store.ts:115 · confidence: HIGH -->
- report failure reasons, cache-waste context and phase support (884cd60ede)
  <!-- src: packages/domain/src/analytics/failure-clusters.ts:235, packages/domain/src/analytics/derived.ts:326, packages/domain/src/analytics/render-forensics.ts:392 · confidence: HIGH -->

### Changed
- record the MCP measurement window and task 1726 (04c28928a7)
- verify 1726 pi session ids and vanished-file scan handling (ace97e26c9)
  <!-- src: apps/cli/tests/commands/history/import.test.ts:486, packages/app/tests/services/rule-service.test.ts:126 · confidence: HIGH -->
- upgrade project dependencies (0b63e4d563)
  <!-- src: package.json:32 · confidence: HIGH -->

## [0.4.79] - 2026-12-25

### Added
- light gate reports changed-file coverage advisories, task delta and bounded heavy proofs (1721) (67aa7473a9)
  <!-- src: packages/app/src/services/quality-gate.ts:318 · confidence: HIGH -->
- admit workflow-configured paths in the implement scope guard (1720) (66ba6bdb32)
  <!-- src: packages/config/src/index.ts:1042 · confidence: HIGH -->
- detect Antigravity and Hermes MCP readiness (b43388773a)
  <!-- src: packages/app/src/services/agent-mcp-readiness.ts:153, packages/app/src/services/agent-mcp-readiness.ts:188 · confidence: HIGH -->
- move the fleet roster and A2A members to Projects › Fleet (eff01fa1fd)
  <!-- src: apps/web/src/router.tsx:21 · confidence: HIGH -->
- validate guard templates in composition lint (496265446f)
  <!-- src: packages/app/src/workflow/composition-lint.ts:852 · confidence: HIGH -->
- gate idea runs on input and follow-ups (07c92091ac)
  <!-- src: packages/app/src/workflow/actions/idea-check.ts:14 · confidence: HIGH -->
- scope plan and gtd to an existing feature (29e0be3dd3)
  <!-- src: plugins/sp/commands/dev-plan.md:18 · confidence: HIGH -->
- restore the hidden report verb for the lifecycle hook (b02bad6368)
  <!-- src: apps/cli/src/commands/agent/report.ts:40 · confidence: HIGH -->

### Fixed
- answer 404 instead of the Board page for `/a2a/*` and `/mcp` when that listener is off (a8f20623d7)
  <!-- src: apps/server/src/bootstrap.ts:101 · confidence: HIGH -->
- refuse MCP tool arguments and task fields whose names exist only on `Object.prototype`, such as `constructor` (b97d802172)
  <!-- src: apps/server/src/modules/mcp/tools-shared.ts:49 · confidence: HIGH -->
- keep the dev-run glossary reference unique and record the 1721 precheck action (2c047efcb2)
  <!-- src: plugins/sp/commands/dev-run.md:36 · confidence: HIGH -->
- repoint the moved A2aMembers changelog anchor (aa09de8849)
- refuse `--expires-in` day counts past the Date range (a8f7e96724)
  <!-- src: apps/cli/src/commands/agent/caller.ts:140 · confidence: HIGH -->
- hold paired-peer requests to the caller's own scopes (bcc59572f6)
  <!-- src: apps/server/src/middleware/bearer-guard.ts:167 · confidence: HIGH -->
- raise the fixgha run inventory cap so main can discover (65fdd3eddf)
  <!-- src: packages/app/src/services/fixgha-run.ts:216 · confidence: HIGH -->
- enter test hooks from a fresh event-loop turn, later replaced by the Bun.spawn early-exit wrapper (17400fdccb)
  <!-- src: tests/setup.ts:68 · confidence: HIGH -->
- drop the pre-G94 server auth shim and duplicate test env key after the batch merge (f538289546)
- surface the server error reason on a refused fleet start (08002c3b43)
  <!-- src: apps/web/src/modules/projects/MemberDetail.tsx:153 · confidence: HIGH -->
- refuse writes while services drain (4dbd7b8f32)
  <!-- src: apps/server/src/serve.ts:1604 · confidence: HIGH -->
- keep the projects list read-only and adopt gateway-owned serves (070d149f47)
  <!-- src: packages/app/src/services/project-registry.ts:339 · confidence: HIGH -->
- refetch live run detail and fix the expand control (14e2777229)
  <!-- src: apps/web/src/modules/observability/TraceTab.tsx:678 · confidence: HIGH -->
- keep only the failed migration source during clean (a097ea0ca4)
  <!-- src: packages/app/src/services/run-storage.ts:162 · confidence: HIGH -->
- gate the external API bind and tighten the serve lifecycle (4d311f7c81)
  <!-- src: packages/app/src/services/exposure-guard.ts:10 · confidence: HIGH -->
- map handler 4xx errors to oRPC errors (317dbb0416)
  <!-- src: apps/server/src/middleware/error-handler.ts:173 · confidence: HIGH -->
- stop caching rejected lazy accessors (b6bf95cd99)
  <!-- src: apps/server/src/context.ts:1046 · confidence: HIGH -->

### Changed
- **BREAKING:** retired server auth settings (`server.mcp.authEnv`, `server.a2a.authEnv`, the `allowUnauthenticated` keys and their environment variables) now stop startup with upgrade guidance; use `server.auth.tokenEnv`. Upgrading from v0.4.78 or earlier gets no warning release
  <!-- src: packages/config/src/loader.ts:382 · confidence: HIGH -->
- **BREAKING:** local `/api/*` calls need a credential by default; set `server.auth.localApi: warn` to keep uncredentialed local calls working
  <!-- src: packages/config/src/index.ts:1971 · confidence: HIGH -->
- merge 'sp/run-1683-aa9c' into main (275f59f5dd)
- drop the hand-written `sp_*` tool totals and add the MCP-vs-CLI usage script (2152015a9e)
- refresh the a2a serve and delegate workflow e2e receipts (3f4e282b3a)
- update tasks after refinement (e6f2e86712)
- record the breaking auth defaults in the changelog and env example (443b19a341)
- record the a2a serve and delegate workflow e2e receipts (d2f5fae7d4)
- drive the target agent in a linked worktree in the delegate-workflow e2e (63277f4f26)
  <!-- src: scripts/commands/delegate-workflow-e2e.ts:96 · confidence: HIGH -->
- upgrade project dependencies (896515961c)
  <!-- src: package.json:38 · confidence: HIGH -->
- update tasks after verification (38ac21b171)
- update tasks after verification (3532990274)
- update tasks after verification (b27a384b23)
- add skill-structure contract assertions (27bc774adc)
  <!-- src: plugins/sp/tests/skill-structure.test.ts:614 · confidence: HIGH -->
- drop stale light-tier rules steps and pipeline comment (c85925b9ed)
- await the effect-opened stream in fleet-view (a8b7708ff4)
  <!-- src: apps/web/tests/modules/projects/fleet-view.test.ts:95 · confidence: HIGH -->
- record G93 and G94 shipping in one release (5c446ad6a3)
- record auth task evidence anchors and batch-report notes (8d5b7a2b04)
- refresh the g94 auth-retirement e2e receipt at HEAD (668eec654b)
- select workflow and command contract tests for builder edits (55a497d2da)
- remove the unused bearer-guard surface marker (a7d35c6fdc)
  <!-- src: apps/server/src/middleware/bearer-guard.ts:37 · confidence: HIGH -->
- merge 'sp/runall-1718-1721-1d82' into the temporary merge branch (6b2c7a9080)
- register the spawn-exit-race heavy proof in the A94 ownership report (34445a00a1)
- correct the gateway port precedence comment (36411f1b62)
- refresh the g94 auth-retirement e2e receipt (4b02e65683)
- register peer-listener.heavy.test.ts in the serial lane (30dea01101)
- dev-run --all 1718,1719,1720,1721 close-out writes (d7dfaedc99)
- require a shell-declaring subagent before stage dispatch (1719) (522fabd161)
- announce auto schedule resolution and inline advisory (1718) (b795d6250c)
- merge origin/main into main (9935610bfb)
- update tasks after refinement (56ff9e6467)
- merge origin/main into main (2a1e894fb6)
- refine tasks 1718–1721 against repo evidence (e236c65bdc)
- clarify the native-subagent dispatch capability check (0176bdd662)
- rework the spawn-exit race preload and affected tests (b8ad4c132d)
  <!-- src: tests/setup.ts:68 · confidence: HIGH -->
- prove unlocked gate overlap with a two-way barrier (9f46da3ed3)
  <!-- src: plugins/sp/tests/quality-gate-lock.heavy.test.ts:399 · confidence: HIGH -->
- add tasks 1718–1721 and reopen their features (271e1bda39)
- refresh bun.lock (62b4ff1691)
- isolate offline tests from a local Kev server (2a9ce169f3)
  <!-- src: tests/setup.ts:196 · confidence: HIGH -->
- keep skip-global-config in the dsh executor e2e child (84d4fc79a6)
  <!-- src: apps/cli/tests/workflow/dsh-executor-e2e.heavy.test.ts:87 · confidence: HIGH -->
- warn against bun link in batch worktrees (ef2376c8ee)
- integrate sp/runall-g93-g94-b94-9dc2 (G93 unified auth, G94 retirement, B94 scoped manifest MCP) (dc61e31b09)
- ignore bun cache dirs; the temporary pre-G94 server auth shim was later dropped (6966837b19)
  <!-- src: .gitignore:227 · confidence: HIGH -->
- harden the projects refresh sweep and task-write-guard isolation (9b6d29c208)
  <!-- src: apps/cli/tests/commands/projects.test.ts:786, plugins/sp/tests/hooks/task-write-guard.test.ts:72 · confidence: HIGH -->
- dev-run --all feature:G93,G94,B94 close-out writes (71955315bc)
- dev-run --all feature:G93,G94,B94 batch writes (9f9d94a0b0)
- retire the agy-gemini reviewer override (111 R1) (8edd370450)
  <!-- src: .spur/config.yaml:360 · confidence: HIGH -->
- widen the probe tool version deadline (727a8671f2)
  <!-- src: packages/app/tests/settings/general-info.test.ts:42 · confidence: HIGH -->
- pin receipt verification to the project root (573fecb366)
  <!-- src: packages/app/tests/services/feature-transition.test.ts:56 · confidence: HIGH -->
- close verified features and record receipts (bc983fad48)
- verify the lifecycle report through the real CLI (5f7fa08768)
  <!-- src: plugins/sp/tests/hooks/agent-lifecycle.test.ts:100 · confidence: HIGH -->
- close conflict-audit doc and comment leftovers (142780842e)
- document composition error enforcement (fab52f2fba)
- route the feature selector to batch mode (064e102f40)
- extend run-tests coverage and test setup (60b3dc144c)
  <!-- src: scripts/commands/run-tests.test.ts:176 · confidence: HIGH -->
- update tasks after refinement (201f126082)
- tighten idea pipeline prompts and fix the reference link (a38e1f3077)
- design B94 scoped manifest MCP delegation (d2b43e421e)
- design unified auth and plan G93/G94/B94 (ac360a1c1e)
- close task 1703 with pipeline verification receipts (e71ea73158)
- cover the report verb in-process and the hook spawn failure (6ffd71a992)
  <!-- src: apps/cli/tests/commands/agent/report.test.ts:16 · confidence: HIGH -->
- reconcile verification receipts and reopen B92 (3cc095543c)
- reconcile conflict-audit leftovers (e5c9ca6923)
- align domain sources and test-lane manifest (13912d01d1)
- file follow-up tasks 1701–1703 (1d88af0e70)
- retire member reporting verbs and sync references (4984729f7f)
- upgrade project dependencies (472f1790fb)
  <!-- src: package.json:38 · confidence: HIGH -->

## [0.4.78] - 2026-12-23

### Added
- adopt oversized-file reporting and close C5/C6 (f4e4c94087)
  <!-- src: config/rules/structure/protected-files.yaml:45, packages/app/tests/services/rule-service.test.ts:181 · confidence: HIGH -->
- report secrets under any-case credential keys (063d5363da)
  <!-- src: config/rules/security/change-set-secrets.yaml:30 · confidence: HIGH -->
- adopt change-set secret screens for gitmsg and changelog (5bf45ffc5c)
  <!-- src: config/rules/change-set-secrets.yaml:8, plugins/sp/skills/spur-dev/references/dev-operations.md:717 · confidence: HIGH -->
- retire integrations into existing modules (9d63c9fea2)
  <!-- src: apps/web/src/router.tsx:23 · confidence: HIGH -->
- show protocol surfaces and agent readiness (b871049552)
  <!-- src: apps/web/src/modules/settings/McpReadiness.tsx:19, apps/web/src/modules/projects/A2aMembers.tsx:148 · confidence: HIGH -->
- consolidate MCP and A2A activity (8e58e3f57a)
  <!-- src: apps/web/src/modules/observability/McpActivity.tsx:21, apps/web/src/modules/observability/ProtocolSections.tsx:11 · confidence: HIGH -->
- add MCP client setup dialog (79f6f2def0)
  <!-- src: packages/app/src/services/mcp-client-config.ts:154 · confidence: HIGH -->
- route feature transition and sync through one guarded handler (17c377a175)
  <!-- src: apps/cli/src/commands/feature/shared.ts:74, packages/app/src/index.ts:225 · confidence: HIGH -->
- add operation trace tree and responsive operations list (3db45fbb7c)
  <!-- src: apps/web/src/modules/observability/OperationTree.tsx:88, apps/web/src/lib/use-media-query.ts:7 · confidence: HIGH -->
- unify operation surfaces and claim refusals across transports (283e039fb5)
  <!-- src: packages/app/src/services/operation-catalog.ts:26 · confidence: HIGH -->
- operation catalog, identity, transition handler, read model, trace tree and operations list (G85/E722 batch) (4da785af18)
  <!-- src: packages/app/src/services/operation-catalog.ts:17 · confidence: HIGH -->
- resolve a feature-verification run's related feature (3a41b237e1)
  <!-- src: packages/app/src/workflow/feature-verification-run.ts:231 · confidence: HIGH -->
- stack volume cards by name with a success-rate axis (c807e3afa2)
  <!-- src: apps/web/src/modules/observability/volume-chart.tsx:63 · confidence: HIGH -->
- let the Board switch a configured scheduler job on and off (94bf770913)
  <!-- src: packages/config/src/scheduler-job-update.ts:18 · confidence: HIGH -->

### Fixed
- share the Board build lock across test launchers (35bc4fd466)
  <!-- src: apps/web/tests/test-helpers/board-build.ts:59 · confidence: HIGH -->
- distinguish named tests from command evidence in review cert (609d8a3694)
  <!-- src: config/workflows/task-pipeline.yaml:740, packages/app/tests/workflow/task-pipeline-proof-chain.test.ts:1051 · confidence: HIGH -->
- preserve absent member cause and drop generic stderr (e17eeafdba)
  <!-- src: packages/app/src/services/operation-trace-service.ts:453, packages/app/src/services/operation-trace-service.ts:484 · confidence: HIGH -->
- enforce the claim guard and project agent config on the server (4073b1ba9b)
  <!-- src: apps/server/src/context.ts:664 · confidence: HIGH -->
- honor TMPDIR in gitmsg capture and clarify stage outputs (dc27f498f4)
  <!-- src: plugins/sp/skills/spur-dev/references/dev-operations.md:793, plugins/sp/skills/code-testing/references/test-output-discipline.md:29 · confidence: HIGH -->
- warn without blocking on malformed SPUR_OPERATION during task update (da5e504554)
  <!-- src: apps/cli/src/commands/task/update.ts:368 · confidence: HIGH -->
- retry the quality-gate recheck when a canonical test run is occupied (880fa6b9ae)
  <!-- src: packages/app/src/services/quality-gate.ts:1698 · confidence: HIGH -->
- route trace inbox reads through InboxService (753bda7633)
  <!-- src: packages/app/src/services/inbox-service.ts:622 · confidence: HIGH -->

### Changed
- upgrade project dependencies (4f5a3b8d1d)
  <!-- src: package.json:38 · confidence: HIGH -->
- point the session memo at feature G85 (2312548a10)
- integrate C5 and C6 change-set secret screening (26f61c2ce1)
- close G85 operation core feature as done (68ac142066)
- close G85 operation core and record task evidence (a000dcf11a)
- dev-run --all 1693,1694,1695,1696 close-out writes (9fbca6fa23)
- record task 1694 oversized-file reporting (ee0eaaf222)
- close E722 and G86 feature records as done (5da8ea5855)
- close verified Integrations retirement feature A89 (9eb654231a)
- integrate latest G86 fixes into A89 delivery (4c31f26260)
- record pipeline verification evidence for tasks 1687 and 1689–1692 (62568621d2)
- reconcile retired integration source and test anchors (9f5bc2b8c1)
- record full A89 task verification evidence (43056ecf95)
- integrate current main into A89 delivery (5c9586aa3c)
- condense task 1684–1686 verification evidence (3210a6d4e5)
- cover malformed SPUR_OPERATION in feature update (adf22b1e92)
  <!-- src: apps/cli/tests/commands/feature/update.test.ts:352 · confidence: HIGH -->
- cover the useMediaQuery hook (854c5a46bf)
  <!-- src: apps/web/tests/lib/use-media-query.test.ts:16 · confidence: HIGH -->
- plan the Integrations module retirement (A89) (f4c7ea4a15)
- cover useMediaQuery (568e1cd853)
  <!-- src: apps/web/tests/lib/use-media-query.test.ts:16 · confidence: HIGH -->
- plan the Integrations module retirement (d4d103961e)
- plan the change-set secret rule and any-case credential keys (90dbc8538a)
- propose the change-set secret scan design (67cddc4f89)
- skip hidden directories when discovering skill dirs (28d9e08c53)
  <!-- src: plugins/sp/tests/skill-structure.test.ts:52 · confidence: HIGH -->
- refine G86 transition tasks after G85 landed (6f908a0cd4)
- cover operation identity and detached launch (2eac28208b)
  <!-- src: apps/server/tests/context-launch-workflow.test.ts:58, packages/app/tests/services/workflow-run-ops.test.ts:185 · confidence: HIGH -->
- refine the operation tasks and plan the G86 core migration (913856dcc3)
- plan the operation catalog and Trace execution paths (946d988788)

## [0.4.77] - 2026-12-22

### Added
- create a private `SPUR_MCP_TOKEN` when the seeded global config needs one (b6a0e088b8)
  <!-- src: packages/app/src/services/global-env.ts:76 · confidence: HIGH -->

### Fixed
- keep the planning digest stable when verification evidence is recorded (1cbbd6d3bf)
  <!-- src: packages/app/src/services/task-readiness.ts:422 · confidence: HIGH -->
- drop corpus paths from the gate's alternate index so a corpus-only commit keeps the tree hash (5f410b4c78)
  <!-- src: packages/app/src/services/quality-gate.ts:1535 · confidence: HIGH -->
- filter row-limited sources by name so an MCP or A2A tab labels itself partial (95ace01598)
  <!-- src: apps/web/src/modules/observability/CoverageInfo.tsx:34 · confidence: HIGH -->
- stop sending tool descriptors in `server/discover` so a strict Codex client loads Spur's tools (e21c3f9e0d)
  <!-- src: apps/server/src/modules/mcp/protocol.ts:330 · confidence: HIGH -->

### Changed
- note that `dev-refine --next` applies to a single task, not `--all` (c96a443c15)
  <!-- src: plugins/sp/commands/dev-refine.md:47 · confidence: HIGH -->
- write the async workflow marker by rename so a poll never sees a half-written file (60cd186048)
  <!-- src: apps/cli/tests/commands/workflow/shared.test.ts:107 · confidence: HIGH -->
- make the peak-RSS noise test deterministic with a fixture that varies on purpose (888e44f8c6)
  <!-- src: packages/app/tests/workflow/improvement-code-peak-rss-e2e.heavy.test.ts:92 · confidence: HIGH -->
- verify tasks 1681 and 1682 and refine task 1683 (d196fe9d4b)
- add task 1683 to align skill docs with MCP-first tool use (e06238d00b)

## [0.4.76] - 2026-12-22

### Added
- apply a reviewed feature restructure plan as one validated batch (0ea8a95f01)
  <!-- src: packages/app/src/services/feature-service.ts:1061, apps/cli/src/commands/feature/move.ts:15 · confidence: HIGH -->
- persist standalone review evidence as a revision-bound manifest (89225f17cf)
  <!-- src: config/workflows/standalone-review.yaml:12, packages/app/src/workflow/actions/standalone-review.ts:265 · confidence: HIGH -->
- persist investigation resume identity on checkpoints and handoffs (7b2aa60798)
  <!-- src: packages/app/src/workflow/investigation-resume.ts:38, packages/app/src/workflow/checkpoint-contract.ts:44 · confidence: HIGH -->
- resolve a deterministic primary task route and frozen feature frontier (e7907da5f0)
  <!-- src: packages/app/src/services/planning-preflight.ts:57, apps/cli/src/commands/task/preflight.ts:43 · confidence: HIGH -->
- admit next-router routes from the deterministic preflight source (30dd355f7c)
  <!-- src: plugins/sp/skills/next-router/SKILL.md:67, plugins/sp/tests/next-router-contract.test.ts:9 · confidence: HIGH -->
- reject feature move plans whose source digest drifted (38e1f4a1f9)
  <!-- src: packages/app/src/services/feature-service.ts:1111, apps/cli/tests/commands/feature/move.test.ts:185 · confidence: HIGH -->
- expand behavioral eval scenarios and target a named host executor (52b9c80432)
  <!-- src: scripts/commands/skill-eval.ts:96, plugins/sp/tests/evals/scenarios.ts:38 · confidence: HIGH -->
- ship Rust and Java stack adapters for downstream testing guidance (4a24a8b167)
  <!-- src: plugins/sp/skills/code-testing/references/stacks/rust.md:6, plugins/sp/skills/code-testing/references/stacks/java.md:6 · confidence: HIGH -->
- route simplification through the sealed refactor workflow (0a0c473d86)
  <!-- src: plugins/sp/commands/dev-simplify.md:37, plugins/sp/tests/simplification-workflow-contract.test.ts:9 · confidence: HIGH -->
- upgrade the Board to daisyUI 5.8.3 and clean up the kit 2.0.0 wrappers (ae94407d98)
  <!-- src: apps/web/package.json:26 · confidence: HIGH -->
- plan the remaining plugin enhancement feature and its tasks (8786b040dd)

### Fixed
- keep host idle rows out of session timeline work (f17a659e00)
  <!-- src: packages/app/src/workflow/run-summary.ts:217, packages/app/tests/services/session-timeline.test.ts:209 · confidence: HIGH -->
- withhold the gitmsg diff when the capture finds a secret (f2c13e45bc)
  <!-- src: plugins/sp/skills/spur-dev/references/dev-operations.md:798, plugins/sp/tests/gitmsg-secret-capture.test.ts:10 · confidence: HIGH -->
- bind gitmsg and changelog evidence to an immutable captured change set (063cc79c4b)
  <!-- src: plugins/sp/skills/spur-dev/references/dev-operations.md:767, plugins/sp/tests/changelog-capture.test.ts:11 · confidence: HIGH -->
- scope history diagnostics to run-scoped typed artifacts (1abe0aded1)
  <!-- src: plugins/sp/skills/issue-finding/SKILL.md:149, plugins/sp/tests/history-diagnostics-contract.test.ts:63 · confidence: HIGH -->
- quote standalone review status paths in the workflow guards (e05a44ed96)
  <!-- src: config/workflows/standalone-review.yaml:101 · confidence: HIGH -->
- run standalone review in the native workflow backend (d769b3a7a7)
  <!-- src: packages/app/src/workflow/builtins.ts:223, packages/app/src/workflow/actions/standalone-review.ts:265 · confidence: HIGH -->
- capture review evidence through the workflow runtime ports (ebf72c5f30)
  <!-- src: packages/app/src/workflow/actions/standalone-review.ts:264 · confidence: HIGH -->
- complete the standalone review replay, budget and incomplete-evidence proofs (901b07c904)
  <!-- src: config/pipeline-budgets.json:118, packages/app/tests/workflow/replay-matrix.test.ts:89, packages/app/tests/workflow/actions/standalone-review.test.ts:158 · confidence: HIGH -->
- drop --all from the delegated runall dispatch args (4301b288e0)
  <!-- src: plugins/sp/commands/dev-run.md:101 · confidence: HIGH -->
- retain review evidence and tighten the session workflow gate checks (32b87ae939)
  <!-- src: plugins/sp/commands/dev-review-session.md:21, plugins/sp/skills/spur-dev/references/gate-checklists.md:182 · confidence: HIGH -->

### Changed
- type the downstream stack fixture pairs (175d183936)
  <!-- src: plugins/sp/tests/downstream-testing-contract.test.ts:13 · confidence: HIGH -->
- register the enhancement subprocess fixtures in the test lanes (3909ff2e6f)
  <!-- src: config/test-lanes.json:646 · confidence: HIGH -->
- check lane drift before the repository suite in the feature gate (a521b73f56)
  <!-- src: repo-wide-tests/test-lanes-manifest.test.ts:29, plugins/sp/skills/spur-dev/references/gate-checklists.md:188 · confidence: HIGH -->
- drop --all from the delegated batch args in the command notes (386f7262f9)
  <!-- src: plugins/sp/commands/dev-verify.md:62, plugins/sp/commands/dev-refine.md:86 · confidence: HIGH -->
- update task records after verification (aac8565f0f)
- close I34 tasks 1671-1680 and mark the feature done (10735538ed)
- order the kit manifest note before the 2.0.0 breaking change (f69f0e3ca0)
- clarify non-activity rows in session review (2330a3f278)
- record the integrated I34 feature verification pass (fcdad8c0e4)
- move verified standalone review checks to testing (ffe9841938)
- record standalone review evidence (bebd3f7703)
- retain confirmed-fix repeat verification evidence (4b3f08e51e)
- record deterministic router evidence (fe23205212)
- record feature move guard evidence (f366841086)
- record behavioral eval and verified task results (b5a9739013)
- record confirmed-fix verification evidence (8b84e796ce)
- record reused refactor workflow proof (54d189663a)
- plan the simplification and portability tasks (f205d68a05)
- plan the remaining plugin enhancement tasks (f702304aef)

### Other
- merge main into the plugin-enhancements integration branch (f92cb973c4)

## [0.4.74] - 2026-12-21

### Added
- measure operational MCP, A2A and workflow volume and execution metrics (cae047edf1)
  <!-- src: packages/domain/src/analytics/operational-mcp.ts:182, packages/contracts/src/observability.ts:23, apps/web/src/modules/observability/McpTab.tsx:23 · confidence: HIGH -->
- add numbered search context lines and Files search modal (2b6886a8dd)
  <!-- src: packages/app/src/services/search.ts:233, apps/web/src/modules/files/SearchDialog.tsx:94, packages/contracts/src/search.ts:52 · confidence: HIGH -->
- land daily improvement-review follow-up tasks (f76fe5db1d)
  <!-- src: packages/app/src/services/history-anatomy.ts:710, packages/app/src/services/improvement-review.ts:171, packages/domain/src/analytics/forensic-query.ts:924 · confidence: HIGH -->
- per-caller auth, pull-lane worker claim and corpus task claim (R1-R7) (08c319ec02)
  <!-- src: packages/app/src/services/caller-registry.ts:236, packages/app/src/services/task-claim-service.ts:85, packages/app/src/services/worker-pull-service.ts:74 · confidence: HIGH -->
- fail-closed external exposure guard for MCP/A2A listeners and gateway forwarding (92cbadb8dd)
  <!-- src: packages/app/src/services/exposure-guard.ts:110, apps/server/src/serve.ts:993, packages/app/src/services/project-gateway.ts:1169 · confidence: HIGH -->

### Fixed
- sanitize manifest failures and normalize volume buckets (46b21f52fa)
  <!-- src: apps/server/src/modules/mcp/index.ts:431, packages/domain/src/analytics/operational-mcp.ts:132 · confidence: HIGH -->
- clarify volume charts and keep trace action accessible (676fd7b88e)
  <!-- src: apps/web/src/modules/history/charts.tsx:391, apps/web/src/modules/observability/WorkflowTab.tsx:421, apps/web/src/modules/observability/SummaryTab.tsx:24 · confidence: HIGH -->
- preserve search context lines and bound match highlights (f8e4bc3baf)
  <!-- src: apps/web/src/modules/files/SearchDialog.tsx:94, apps/web/src/modules/files/SearchDialog.tsx:102 · confidence: HIGH -->
- clear optional-chain lint warning and sync feature status (3b48e3840d)
  <!-- src: packages/app/src/services/search.ts:257 · confidence: HIGH -->
- refuse feature verification when checked inputs change (377e71a83d)
  <!-- src: packages/app/src/workflow/feature-verification-run.ts:898 · confidence: HIGH -->
- close worker claim, identity and cancellation gaps (ea74cde47d)
  <!-- src: packages/app/src/services/worker-pull-service.ts:196, apps/server/src/modules/mcp/tools-pull-claim.ts:24, packages/domain/src/dao/inbox-dao.ts:165 · confidence: HIGH -->
- restore tool-only days in unfiltered KPI trend (9bc9cf94db)
  <!-- src: packages/domain/src/analytics/history-board-rollup.ts:1361 · confidence: HIGH -->

### Changed
- record integrated workflow verification (91d851e631)
- record integrated A2A verification (786cfcc18f)
- refresh A341 search service verification (34366a8832)
- record integrated MCP verification (3f2a1f39d3)
- dev-run --all feature:J95 close-out writes (ac4f34f58a)
- mark feature done after verification PASS (fd644d2298)
- drop retired search module from kit-adoption probe (280688c5db)
  <!-- src: apps/web/tests/modules/module-kit-adoption.test.ts:20 · confidence: HIGH -->
- sync changelog anchors and test-lanes manifest (baff8d4f16)
  <!-- src: config/test-lanes.json:186, CHANGELOG.md · confidence: MEDIUM -->
- document verification-only worktrees and typed review certs (649664ca97)
- tighten A341 scheduled zg refresh acceptance criteria (82a5338c24)
- specify operational MCP, A2A and workflow metrics (78d1ab18c5)
- specify A341 search-modal feature and 1664-1665 tasks (802d27c3ee)
- refresh verify evidence for 1659-1663 (9119b77cd8)
- isolate verify-pack tempdirs and prove improvement-review link (9702020fb4)
  <!-- src: apps/cli/tests/commands/builder/artifacts.e2e.test.ts:294, apps/cli/tests/workflow/improvement-review-cli-e2e.heavy.test.ts:167 · confidence: HIGH -->
- declare target intent in the sidecar-guard remediation fixture (524389afdb)
  <!-- src: packages/app/tests/workflow/catalog-outcome-wiring.test.ts:429 · confidence: HIGH -->
- untrack gitignored tsbuildinfo build artifact (a8f3126531)
- dev-run --all 1659-1663 close-out writes (473bdc018b)
- sync G92 feature index from the claim run (3370913b85)
- record R1-R7 Solution, Review (PARTIAL/FAIL gaps) and verdict evidence (a0d3381fa2)
- file daily improvement-review follow-ups (c2d33cc493)
- cut board query and render cost (995624845b)
  <!-- src: apps/server/src/modules/observability/index.ts:406, packages/domain/src/dao/system-event-dao.ts:1134, apps/web/tests/modules/observability/observability-perf.test.tsx:30 · confidence: HIGH -->
- move tsdoc-exports rule into pre-check preset (49f3d9c33b)
  <!-- src: config/rules/recommended-pre-check.yaml:24 · confidence: HIGH -->
- cut history board render and query cost (1d2aa890d1)
  <!-- src: apps/web/tests/modules/history/history-perf.test.tsx:144, packages/domain/src/analytics/forensic-query.ts:2414 · confidence: HIGH -->
- complete A862 typed config and workflow reads (3306faf758)
  <!-- src: apps/server/src/modules/settings/index.ts:209, packages/app/src/services/workflow-service.ts:737 · confidence: HIGH -->
- close A861, A86 and C4 after verification (5a01518fd7)

### Other
- merge browser-verified operational chart refinements (eb792693a6)
- merge verified operational telemetry and Board views (fd909a5325)
- merge retained worktree batch into main (4111e8a8dc)
- merge the R1-R7 agent hub branch (a31c42b56c)
- merge the daily improvement-review follow-up branch (006a6efbd1)

## [0.4.73] - 2026-12-20

### Added
- land the persisted CI repair workflow and thin dev-fixgha command (23e6120dad)
  <!-- src: config/workflows/fixgha-pipeline.yaml:25, packages/app/src/services/fixgha-run.ts:108, plugins/sp/commands/dev-fixgha.md:29, plugins/sp/skills/ci-repair/SKILL.md:15 · confidence: HIGH -->
- add workflow-owned preservation-safe refactoring with verified apply and rollback (cdbfe56035)
  <!-- src: packages/app/src/services/refactor-run.ts:408, packages/app/src/services/refactor-findings.ts:1099, plugins/sp/commands/dev-refactor.md:34 · confidence: HIGH -->
- land the H41 workflow-owned dogfood pipeline, baseline and adoption (0a1f79cbd2)
  <!-- src: config/workflows/dogfood-pipeline.yaml:46, packages/app/src/services/dogfood/workflow.ts:181, plugins/sp/commands/dev-dogfood.md:45 · confidence: HIGH -->
- land the D68 standalone fixall workflow, gate and adoption evidence (57c2c463ea)
  <!-- src: config/workflows/fixall-pipeline.yaml:44, packages/app/src/services/standalone-gate.ts:219, plugins/sp/commands/dev-fixall.md:45 · confidence: HIGH -->
- apply the D68 fixall batch writes on the worktree branch (1875a64796)
  <!-- src: config/workflows/fixall-pipeline.yaml:44, packages/app/src/services/standalone-gate.ts:219, plugins/sp/commands/dev-fixall.md:45 · confidence: HIGH -->
- freeze the D69 fixgha scope, run identity and permission baseline (1646) (d05494b95a)
  <!-- src: plugins/sp/tests/d69-fixgha-baseline.test.ts:180, plugins/sp/tests/fixtures/d69-fake-gh.ts:2, docs/reports/workflow-owned-fixgha-baseline.md:19 · confidence: HIGH -->
- add workflow-owned standalone verification and bounded remediation (D67) (9420a75993)
  <!-- src: config/workflows/verify-pipeline.yaml:118, packages/app/src/services/task-verdict.ts:438, packages/app/src/services/task-review-evidence.ts:50 · confidence: HIGH -->
- add a per-job enabled flag to bootstrap scheduler jobs (def7333e1b)
  <!-- src: apps/server/src/serve.ts:334, apps/server/src/serve.ts:467, apps/cli/schemas/spur-config.schema.json:127 · confidence: HIGH -->

### Fixed
- bind refactor proof to the full workspace tree and sealed plan (bbcaf48f06)
  <!-- src: packages/app/src/services/refactor-run.ts:408, packages/app/tests/services/refactor-run-branches.test.ts:944 · confidence: HIGH -->
- claim dogfood attempts exclusively and bind publication proof (d1c8193711)
  <!-- src: packages/app/src/services/dogfood/workflow.ts:652, packages/app/src/services/dogfood/workflow.ts:30, packages/app/tests/services/dogfood/workflow.test.ts:419 · confidence: HIGH -->
- block fixall false PASS on scope escape and tree drift (de411d77ba)
  <!-- src: packages/app/src/services/standalone-gate.ts:383, packages/app/src/services/standalone-gate.ts:117, packages/app/tests/workflow/fixall-pipeline.test.ts:343 · confidence: HIGH -->
- enforce the standalone verification evidence proof boundary (9db3be7818)
  <!-- src: packages/app/src/services/standalone-gate.ts:315, apps/cli/tests/commands/task/verdict.test.ts:486 · confidence: HIGH -->
- enforce standalone verification evidence and closure guards (0f47b4cc72)
  <!-- src: apps/cli/src/commands/task/verdict.ts:120, config/workflows/verify-pipeline.yaml:292, apps/cli/tests/commands/task/verdict.test.ts:486 · confidence: HIGH -->
- escape mermaid backticks and reset block error state (872cf3d90b)
  <!-- src: packages/app/src/workflow/mermaid-render.ts:32, apps/web/src/modules/task-kanban/MarkdownBody.tsx:101, packages/app/tests/workflow/mermaid-render.test.ts:200 · confidence: HIGH -->
- require a retry policy for mutating dogfood testees (b0200bc886)
  <!-- src: packages/app/src/services/dogfood/pipeline-detect.ts:36, packages/app/tests/services/dogfood/pipeline-detect.test.ts:401 · confidence: HIGH -->
- resolve integrated 1632 verification failures (94db345855)
  <!-- src: apps/server/src/serve.ts:1018, scripts/commands/fleet-e2e.ts:725, apps/cli/tests/commands/noun-status.test.ts:260 · confidence: HIGH -->
- align decision status with live env and active routing (a3b90f7aed)
  <!-- src: packages/app/src/settings/noun-status.ts:260, apps/cli/src/status-runner.ts:208, apps/web/src/modules/settings/StatusView.tsx:134 · confidence: HIGH -->

### Changed
- normalize feature scenario fences and the task table (7923f787f5)
- fix report links, design status and 1652 change-map anchors (31ce4b06fa)
- qualify throwaway probe artifact citations (fdc94ae6a5)
- land the D97 worktree close-out writes (1b9170d2d1)
- align plugin tsBuildInfoFile and drop stale cache (49bd59b905)
- rebaseline task-pipeline and wrapup wall-clock budgets (1654) (2c8b92476e)
  <!-- src: config/pipeline-budgets.json:8, config/pipeline-budgets.json:30 · confidence: HIGH -->
- refresh the agent reference inventory for base drift (338037851e)
- add new tasks (2fb159cc71)
- register the D69 fixgha baseline test in the test-lane manifest (7e360c341c)
  <!-- src: config/test-lanes.json:614 · confidence: HIGH -->
- update tasks after verification (92e6983ea7)
- cover malformed gateway health and an empty history ledger (b1602d659a)
  <!-- src: packages/app/tests/settings/noun-status.test.ts:315, packages/app/tests/settings/noun-status.test.ts:364 · confidence: HIGH -->
- align plugin tsBuildInfoFile and drop stale cache (81efd9a60a)
- remove the TypeScript incremental-compile cache (cc0c284991)
- update tasks after verification (121881391f)
- repoint 1639 solution anchors to renamed workflow tests (9b16ef433b)
- refresh the agent reference inventory for dogfood-run (c1f6ac00f3)
- refresh plugins/sp typecheck build info (343b5ca7e4)
- declare cli:spur for dev-fixall and align runtime counts (68cb2831ad)
  <!-- src: plugins/sp/commands/dev-fixall.md:3 · confidence: HIGH -->
- land the D68 close-out writes (d25937a375)
- refresh plugins/sp typecheck build info after D67 sources (95df637a55)
- refresh the agent reference inventory for dogfood-gate (a5ec3a99b8)
- simplify verify-pipeline graph routing fixtures (5172f7d5ea)
  <!-- src: packages/app/tests/workflow/verify-pipeline.test.ts:113 · confidence: HIGH -->
- decouple refine from dependency readiness (d42d879404)
  <!-- src: plugins/sp/skills/spur-dev/references/dev-operations.md:359 · confidence: HIGH -->
- plan workflow-owned repair and dogfood features (e19f9b1c73)
- plan workflow-owned standalone verification (D67) (ef0e76e85d)
- refresh verification evidence and annotate the Kev fixture (d26e709c02)
- require a verify fix pass before the final verdict (8031da852f)
  <!-- src: plugins/sp/commands/dev-verify.md:56, plugins/sp/skills/code-verification/references/verify-remediation.md:12 · confidence: HIGH -->
- sync the scheduler switch contract after wrap (2de2e3aad6)
  <!-- src: docs/design/server-contracts.md:71 · confidence: HIGH -->
- record task pipeline completion (f62e144fe9)

### Other
- merge the D97 worktree batch (06e5a447ed)
- merge the D69 worktree batch (ee8e435b1d)
- merge the D67 worktree batch (917cbbd7dd)
- drop obsolete ts-ai dependency patches (a0979170e3)
- upgrade project dependencies (9fd8db4ab3)
- upgrade @gobing-ai/ts-* to 0.9.6 and superskill to 0.4.8 (2856336c1e)

## [0.4.72] - 2026-12-19

### Added
- add per-noun status collectors and settings feedback for all ten public CLI nouns (1630,1631) (e79cd00d06)
  <!-- src: packages/app/src/settings/noun-status.ts:1236, packages/contracts/src/settings.ts:330, packages/app/src/settings/redaction.ts:40 · confidence: HIGH -->

### Fixed
- restore complete decision invocation tracking for CLI, MCP and executor callers (1629) (ddad0626b4)
  <!-- src: packages/app/src/decision/executor-rescue.ts:23, apps/server/src/modules/mcp/tools-decision.ts:109, apps/server/src/modules/observability/index.ts:264 · confidence: HIGH -->
- restore the Config YAML viewer, group Decisions by layer, order Agent Fleet after Roles, and surface gateway/MCP/A2A, uptime and scoped paths in General (1846e00131)
  <!-- src: apps/web/src/modules/settings/ConfigView.tsx:175, apps/web/src/modules/settings/DecisionsView.tsx:174, apps/web/src/modules/settings/AgentsView.tsx:352, packages/app/src/settings/general-info.ts:239 · confidence: HIGH -->
- refine General gateway facts and Mermaid SVG sizing (f1de69ad9a)
  <!-- src: apps/web/src/modules/settings/GeneralView.tsx:184, apps/web/src/modules/task-kanban/MarkdownBody.tsx:83 · confidence: HIGH -->

### Changed
- land worktree batch sp/runall-1630-1631-e524 onto main (ce3e50af7f)
- sync feature statuses and settings handler audit assertions (3f4662341d)
  <!-- src: apps/server/tests/modules/settings/handlers.test.ts:63 · confidence: HIGH -->
- document the per-noun `status` surface contract in cli-contracts (f73eeb1a4f)
  <!-- src: docs/design/cli-contracts.md:43 · confidence: HIGH -->
- register feature O settings tests in the test-lane manifest (04b0426583)
  <!-- src: config/test-lanes.json:230 · confidence: HIGH -->
- refine task 1631 per-noun status collectors spec (2bab6da4c7)
- scope per-noun status acceptance criteria for remaining CLI nouns (fe20a872d0)
  <!-- src: docs/features/A861_per-noun-status-verbs-for-remaining-cli-nouns.md:29 · confidence: HIGH -->

## [0.4.71] - 2026-12-18

### Added
- show remote A2A fleet members accurately in Board roster views (6126f5dfb7)
  <!-- src: apps/web/src/modules/projects/roster.ts:93, packages/contracts/src/fleet.ts:39 · confidence: HIGH -->
- carry date vars and active proposal keys through history-anatomy and improvement-review workflows (d5e0de4bbf)
  <!-- src: packages/app/src/services/workflow-run-vars.ts:66, config/workflows/history-anatomy.yaml:63 · confidence: HIGH -->
- accept `--json` on `spur history timeline` for CLI parity (b032fc4ea7)
  <!-- src: apps/cli/src/commands/history/timeline.ts:27 · confidence: HIGH -->
- close-loop daily self-improvement waves 1-4 with failure-cluster analytics and daily observations (76713068ae)
  <!-- src: packages/domain/src/analytics/failure-clusters.ts:163, packages/domain/src/dao/evolution-daily-observation-dao.ts:30 · confidence: HIGH -->
- freeze replay metadata in the v2 improvement-review fingerprint (aa9640b767)
  <!-- src: packages/app/src/services/improvement-review.ts:287 · confidence: HIGH -->
- add Settings General/Status/Config/Decisions tabs over shared readiness collectors (7470fa2950)
  <!-- src: apps/web/src/modules/settings/tabs.tsx:22, packages/app/src/settings/general-info.ts:215, packages/contracts/src/settings.ts:105 · confidence: HIGH -->

### Fixed
- serialize project port allocation and reject foreign listeners (f1c93f2e5c)
  <!-- src: packages/app/src/services/project-start.ts:396, packages/app/src/services/project-start.ts:415 · confidence: HIGH -->
- isolate review and gate repair budgets and enforce typed AC evidence (9af5a1a471)
  <!-- src: config/workflows/task-pipeline.yaml:177, packages/app/src/services/task-verdict.ts:400 · confidence: HIGH -->
- detach async workflow workers from the parent process group (b07854889f)
  <!-- src: apps/cli/src/commands/workflow/shared.ts:104, packages/app/src/services/parallel-supervisor.ts:43 · confidence: HIGH -->
- launch detached async workers through the parallel supervisor (70db25dcdd)
  <!-- src: packages/app/src/services/parallel-supervisor.ts:43 · confidence: HIGH -->
- match the whole gate status when selecting the repair lane (0598cc3701)
  <!-- src: config/workflows/task-pipeline.yaml:614 · confidence: HIGH -->
- terminate the launched test suite tree on interrupt and timeout (ef2d6051c4)
  <!-- src: scripts/commands/test-suite-termination.ts:55 · confidence: HIGH -->
- require the complete history-anatomy report in enrich (68da2c1c92)
  <!-- src: config/workflows/history-anatomy.yaml:255 · confidence: HIGH -->
- harden failure-cluster redaction, ordering and pass contrast (9c4d08dbce)
  <!-- src: packages/app/src/services/history-service.ts:1067, packages/domain/src/analytics/failure-clusters.ts:191 · confidence: HIGH -->
- skip record-less fleet member runs in persist-out (09358a570c)
  <!-- src: packages/app/src/services/worktree-persist.ts:400 · confidence: HIGH -->
- remove non-null assertions in the Settings tabs E2E (63737962d8)
  <!-- src: apps/web/tests/settings-tabs.heavy.test.ts:109 · confidence: HIGH -->
- filter the decision invocations link and drop a dead redaction call (856d44124b)
  <!-- src: apps/web/src/modules/settings/DecisionsView.tsx:275, apps/server/src/modules/settings/index.ts:112 · confidence: HIGH -->

### Changed
- add task 1619 for the run-scoped review lane and AC evidence contract (b2d5874e45)
- document typed AC evidence rejection in the planning workflow contracts (a6d878d32a)
  <!-- src: docs/design/planning-workflow-contracts.md:509 · confidence: HIGH -->
- refresh the local agent roster and workflow bootstrap date vars (f614089c8b)
  <!-- src: .spur/config.yaml:79 · confidence: HIGH -->
- add feature I628 closed-loop self-improvement plan and waves 1-4 tasks (3188777fcc)
- update I628 tasks after refinement (a2f09862b7)
- correct the detached resume worker comment (eb350e4081)
  <!-- src: apps/cli/src/commands/workflow/continue.ts:237 · confidence: HIGH -->
- advance I628 closed-loop daily self-improvement to done (78311b0d89)
- exclude docs/prototypes from biome (97a574f12d)
  <!-- src: biome.json:24 · confidence: HIGH -->
- plan the Board Settings tabview refactor and file A86 tasks (6804efdcbd)
- refresh I628 task verification evidence (87ca9d2659)
- update I628 tasks after verification (d9aa4cd098)
- record A86 feature close-out writes (f291912bbf)
- raise test coverage of the new Settings collectors and handlers (ccb116c7ee)
  <!-- src: apps/server/tests/modules/settings/handlers.test.ts:49 · confidence: HIGH -->
- add TSDoc to new exported settings symbols (ae22ddf4d1)
  <!-- src: packages/app/src/settings/general-info.ts:32 · confidence: HIGH -->

## [0.4.70] - 2026-12-17

### Added
- support private root-only repositories as release targets (9c155e2b94)
  <!-- src: apps/cli/src/release-ops.ts:327 · confidence: HIGH -->
- wire feature and task templates to one config source of truth (36d2e99906)
  <!-- src: packages/app/src/services/feature-service.ts:1308, config/templates/feature/default.md:28 · confidence: HIGH -->
- harden workflows and decisions with native actions, capability preflight, and advisories (d1739069c6)
  <!-- src: packages/app/src/workflow/capability-preflight.ts:11 · confidence: HIGH -->
- register in-process rule evaluators and drop four permanently disabled rules (532aea5be1)
  <!-- src: config/rules/quality/coverage-cert.yaml:6 · confidence: HIGH -->
- auto-warm scheduled projects and catch up missed daily cron ticks (e121f82ef4)
  <!-- src: apps/server/src/serve.ts:300 · confidence: HIGH -->

### Fixed
- render feature template tokens without a sentinel collision (0684ed2378)
  <!-- src: packages/app/src/services/feature-service.ts:139 · confidence: HIGH -->
- drop the legacy type key from all six task template frontmatters (2f82dc16c9)
  <!-- src: config/templates/task/standard.md:6, apps/cli/tests/templates/ac-guidance-consistency.test.ts:70 · confidence: HIGH -->
- skip already-staged deletions when commit-guard stages its paths (0e9234c14e)
  <!-- src: packages/app/src/workflow/commit-guard.ts:265 · confidence: HIGH -->
- stage already-staged deletions safely in commit-guard (da25533010)
  <!-- src: packages/app/src/workflow/commit-guard.ts:265 · confidence: HIGH -->
- skip run records for dry-run rows in persist-out (f1b849d978)
  <!-- src: packages/app/src/services/worktree-persist.ts:388, packages/domain/src/dao/run-transfer.ts:226 · confidence: HIGH -->
- carry worktree wrap learnings into the invoking tree's memory ledger (12e7a0f651)
  <!-- src: packages/app/src/services/worktree-persist.ts:588 · confidence: HIGH -->
- hash JSON evidence in DecisionService and substitute WBS in pipeline-eval fixtures (5f469ecdc8)
  <!-- src: packages/app/src/decision/decision-service.ts:798, packages/app/src/workflow/pipeline-eval.ts:804 · confidence: HIGH -->
- set idleTimeout 0 on the project server for SSE streams (6c1aa4ac5d)
  <!-- src: apps/server/src/serve.ts:1551 · confidence: HIGH -->
- retire the process-global rpc-client mock.module in web tests (a80fb73301)
  <!-- src: apps/web/tests/test-helpers/rpc-client-mock.ts:10 · confidence: HIGH -->
- scrub inherited SPUR_* env from the anonymous MCP probe fixture (136ec5222d)
  <!-- src: apps/cli/tests/commands/mcp.test.ts:349 · confidence: HIGH -->

### Changed
- consolidate task-pipeline precheck shell steps and fail hard on reactivation errors (10f100177c)
  <!-- src: config/workflows/task-pipeline.yaml:251 · confidence: HIGH -->
- add catalog-outcome-wiring test to the direct test lane (cc88fc07f2)
  <!-- src: config/test-lanes.json:418 · confidence: HIGH -->
- clean stale rule excludes, sync decision outcomeMap, and align templates/docs (97b0d534e5)
  <!-- src: config/decisions/gates.yaml:4 · confidence: HIGH -->
- record F98 feature close-out writes (4aad3789b8)
- match new MCP resource read rows by id in mcp-e2e (9da55cfff0)
  <!-- src: apps/server/tests/mcp-e2e.test.ts:573 · confidence: HIGH -->
- isolate projects clean-suspects root from the live workspace (20f0c5df38)
  <!-- src: apps/cli/tests/commands/projects-prefix.test.ts:212 · confidence: HIGH -->
- flush the system event tap before MCP tool assertions (c8327172ba)
  <!-- src: apps/server/tests/mcp-e2e.test.ts:518 · confidence: HIGH -->
- align task-pipeline structure tests with D96 changes (1ac27b67cf)
  <!-- src: plugins/sp/tests/task-pipeline-resilience.test.ts:362 · confidence: HIGH -->
- escape literal template placeholders so biome passes (2da48b7614)
  <!-- src: packages/app/tests/workflow/catalog-outcome-wiring.test.ts:229 · confidence: HIGH -->
- document scheduler misfire reconciliation types (e5412b84ed)
  <!-- src: apps/server/src/serve.ts:284 · confidence: HIGH -->
- document the live artifact consumer refusal in the batch report (498b44be80)
  <!-- src: plugins/sp/skills/spur-dev/references/execution-batch-report.md:140 · confidence: HIGH -->
- state the executable AC evidence rule in super-reviewer (94215b6d0f)
  <!-- src: plugins/sp/agents/super-reviewer.md:140 · confidence: HIGH -->
- refresh verification evidence for 1606-1609 (dc1a45e8cd)
- refresh verification evidence for 1613 and 1614 (5dd9c0fb82)
- drop volatile generatedAt from the 1618 evidence report (7e456deab2)
- harden 1617/1618 evidence checks and refresh task records (572c176edb)
  <!-- src: docs/reports/1617-native-skill-pilot/verify.py:65 · confidence: HIGH -->
- refresh A22 task evidence and move the scheduler doc comment (c336d828c4)
  <!-- src: apps/server/src/serve.ts:300 · confidence: HIGH -->
- sync rules doc surface and 1610/1611 evidence (b10e6b5eb3)
  <!-- src: docs/help/cmd_rule.md:126 · confidence: HIGH -->
- runall 1617/1618 batch report writes (c46b1bcec9)
- refine tasks 1617-1618 (99f810072c)
- correct task 1610 env-var file target (481fa6f8c5)
- add feature I651 and tasks 1617-1618 (6bd14dbcc7)
- refine tasks 1606-1616 and cancel 1612 (c29a741a93)
- add features D96, C4, F98, A22 and tasks 1606-1616 (d609b9bab9)
- refresh CHANGELOG.md src anchors and one confidence level (5cbeac9585)
- mark G762 done after task 1579 landed (497f14c1fa)

### Other
- merge D96 workflow hardening into main (b216bbb8c3)
- merge A22 scheduler catch-up into main (3dfeba0111)

## [0.4.69] - 2026-12-16

### Fixed
- restore the A2A project admission guard, sync message-where bounds, and default the session-capability lookup to the runner record (3004c9c6d)
  <!-- src: packages/app/src/workflow/fleet-dispatch.ts:595, packages/app/src/services/capability-attestation.ts:216, packages/domain/tests/analytics/message-where.test.ts:38 · confidence: HIGH -->
- remove the redundant ts-db import from context.ts (domain db.ts already lazy-imports it) (e1f088bfa)
  <!-- src: apps/cli/src/context.ts:25, packages/domain/src/db.ts:80 · confidence: HIGH -->
- close 20+ verified policy, gateway, workflow, and analytics counterexamples with property tests (6e704ee12)
  <!-- src: packages/app/tests/property/r4-invariants.property.test.ts:34, packages/domain/tests/property/r4-domain-invariants.property.test.ts:28, plugins/sp/tests/hooks/policy-invariants.property.test.ts:12 · confidence: HIGH -->

### Changed
- batch the idea-pipeline-routing shell cells and reuse the corpus-check git template (81cc3a129)
  <!-- src: packages/app/tests/workflow/idea-pipeline-routing.test.ts:210, packages/app/tests/services/corpus-check.test.ts:204 · confidence: HIGH -->
- unify the output tail, gateway probe, and session capability seams (a1609d6f7)
  <!-- src: packages/app/src/services/bounded-child-run.ts:187, packages/app/src/services/project-gateway.ts:197, packages/app/src/services/capability-attestation.ts:226 · confidence: HIGH -->
- consolidate the E2E harnesses, event catalog, server action jobs, and web drawers (8da3269d7)
  <!-- src: scripts/lib/e2e-harness.ts:126, packages/app/src/services/event-names.ts:1835, apps/server/src/serve.ts:613, apps/web/src/components/ui/DetailDrawer.tsx:16 · confidence: HIGH -->
- eliminate redundant scans, syscalls, and eager CLI boot cost in analytics, the CLI, and rules (b1f0c9e86)
  <!-- src: apps/cli/src/index.ts:69, packages/app/src/services/rule-service.ts:52, packages/app/src/services/history-service.ts:584, packages/domain/src/analytics/forensic-query.ts:1555 · confidence: HIGH -->

## [0.4.68] - 2026-12-16

### Fixed
- extract `bootFreeMode` for the CLI boot/fence contracts and add `MarkdownDocument.setFrontmatterField` so the full quality gate and coverage certification pass (f0c346d78)
  <!-- src: apps/cli/src/boot-free-route.ts:13, packages/domain/src/planning/markdown-document.ts:711, packages/domain/tests/property/domain-invariants.property.test.ts:301 · confidence: HIGH -->
- keep draining gateway stdout in the mcp-gateway test to prevent a SIGPIPE race, as carried on `refactor/owner-overhaul` (1aa017105)
  <!-- src: apps/cli/tests/commands/mcp-gateway.test.ts:136 · confidence: HIGH -->
- apply the same mcp-gateway stdout drain on main (ad7545c9c)
  <!-- src: apps/cli/tests/commands/mcp-gateway.test.ts:136 · confidence: HIGH -->

### Changed
- share one `KpiCard` across the summary tabs, fix the round-3 invariants, and add the R3 property proofs (030f32f17)
  <!-- src: apps/web/src/components/ui/KpiCard.tsx:47, packages/app/tests/property/app-invariants.property.test.ts:688 · confidence: HIGH -->
- add a fresh-DB snapshot fast path, a corpus-check diff filter, and parallel test execution (3bd0184ec)
  <!-- src: packages/domain/src/migrations.ts:2122, packages/app/src/services/corpus-check.ts:432, package.json:81 · confidence: HIGH -->
- add run-id indexes, one shared planning-doc list for plans and designs, and the R2 property proofs (1f5f6d0f1)
  <!-- src: drizzle/0066_spur_cli_runtime_and_skill_indexes.sql:3, apps/web/src/components/planning-docs/PlanningDocList.tsx:21, packages/app/tests/property/app-invariants.property.test.ts:470 · confidence: HIGH -->
- resolve corpus checks against one shared planning snapshot per sweep, prune legacy docs and snapshot bloat, and add the property-based test engine with its proofs (fb7aa4581)
  <!-- src: packages/app/src/services/corpus-check.ts:74, packages/domain/tests/property/pbt.ts:266 · confidence: HIGH -->

### Other
- merge `refactor/owner-overhaul` into main (7914dc450)

## [0.4.66] - 2026-12-15

### Added
- bind remote writer receipts to exact-commit review and landing: require a bound authenticated writer peer and sender Git remote, and land only after independent exact-commit review and the integration gate (6524724af)
  <!-- src: packages/app/src/services/remote-writer-receipt.ts:52, packages/app/src/services/strategy-runtime.ts:87, packages/app/src/services/fleet-integration-queue.ts:327 · confidence: HIGH -->

### Other
- upgrade project dependencies (5dfdd7142)
- cover the agent server-resolution registry fallback and the shared `errorText` / `mapServerStatus` / `parseTimeout` helpers (f48dca60e)
  <!-- src: apps/cli/tests/commands/agent/shared.test.ts:157, apps/cli/tests/commands/agent/shared.test.ts:328 · confidence: HIGH -->
- record public installer verification and close A93 (5b682efcd)

## [0.4.65] - 2026-12-15

### Added
- make the MCP tool table sortable with split latency columns (461464893)
  <!-- src: apps/web/src/modules/integrations/McpTab.tsx:38, apps/web/src/modules/integrations/helpers.ts:395 · confidence: LOW -->
- add a shared sticky sortable table header and one toolbar across the Integrations tabs (e14f3a2dd)
  <!-- src: apps/web/src/modules/integrations/SortableTableHead.tsx:4, apps/web/src/modules/integrations/A2aConfigDrawer.tsx:21 · confidence: LOW -->
- carry typed SpurOp work over A2A, storing the op envelope beside the rendered body (5c5a1e6f8)
  <!-- src: packages/app/src/services/a2a-task-service.ts:112, drizzle/0064_spur_cli_inbox_messages_op.sql:5 · confidence: HIGH -->
- enforce a receiver `accepts` allowlist and fence `code` rows to a write-fenced tree (e5b5124c4)
  <!-- src: apps/server/src/modules/a2a/index.ts:409, packages/app/src/services/spur-op.ts:275, packages/app/src/services/spur-op.ts:306 · confidence: HIGH -->
- evaluate SpurOp done from corpus truth instead of the caller's report (0c374f23e)
  <!-- src: packages/app/src/services/spur-op.ts:351, apps/server/src/modules/a2a/index.ts:202 · confidence: HIGH -->
- dispatch GTD and stage work as typed SpurOps (ea595d6f1)
  <!-- src: packages/app/src/workflow/fleet-work-item.ts:341, packages/app/src/workflow/fleet-dispatch.ts:717 · confidence: HIGH -->
- default `agent.run` to the fleet surface when the fleet is enabled (772bbd616)
  <!-- src: packages/app/src/services/workflow-run-vars.ts:55, packages/app/src/services/workflow-run-ops.ts:129 · confidence: HIGH -->
- hold lane admission when no fresh distinct-profile reviewer is available (48abfae83)
  <!-- src: packages/app/src/services/strategy-runtime.ts:83, packages/app/src/workflow/fleet-dispatch.ts:266 · confidence: HIGH -->
- move the feature status filter into the tree dock (be56c36d8)
  <!-- src: apps/web/src/modules/features/FeaturesShell.tsx:311 · confidence: HIGH -->
- certify task verdicts against attempt-bound review evidence, including the new shadow-answer step (801898be4)
  <!-- src: apps/cli/src/commands/task/verdict.ts:159, config/decisions/task-pipeline.yaml:44 · confidence: HIGH -->
- complete G84 SpurOp targeting, fleet lanes and done guards (f94e461a9)
  <!-- src: apps/server/src/modules/a2a/index.ts:234, apps/server/src/modules/a2a/index.ts:438 · confidence: HIGH -->
- certify typed review evidence against the gated tree (1757e25c2)
  <!-- src: apps/cli/src/commands/task/verdict.ts:89, config/workflows/task-pipeline.yaml:666 · confidence: HIGH -->
- certify the shadow candidate against the executed review (b747ada93)
  <!-- src: apps/cli/src/commands/task/verdict.ts:89, config/workflows/task-pipeline.yaml:802 · confidence: HIGH -->
- expand the matching branches when the status filter applies (6d73e77f2)
  <!-- src: apps/web/src/modules/features/FeatureTree.tsx:31 · confidence: HIGH -->
- filter project files by name across nested paths (a9678c35c)
  <!-- src: packages/app/src/services/project-files.ts:95, apps/web/src/modules/files/FilesShell.tsx:238 · confidence: HIGH -->
- filter features by id, name and slug (d8c2e3dc6)
  <!-- src: apps/web/src/modules/features/FeaturesShell.tsx:22, apps/web/src/modules/features/FeatureTree.tsx:29 · confidence: HIGH -->
- measure Codex session timelines, resolving the transcript by `CODEX_SESSION_ID` (f0496edc1)
  <!-- src: packages/app/src/services/session-timeline.ts:66, packages/app/src/workflow/transcript.ts:74 · confidence: HIGH -->
- apply the A372 C7 surface decisions: `workflow trace --view progress`, agent specs on `agent status`, `self maintain --reset-history`, and visible `task record` / `task verdict` (4a5001348)
  <!-- src: apps/cli/src/commands/history/reset.ts:8, apps/cli/src/commands/agent/list.ts:99 · confidence: HIGH -->
- point the generated noun inventory rows at their MCP tools (1faf0bec5)
  <!-- src: scripts/commands/reference-inventory.ts:65 · confidence: HIGH -->
- enable the `gemini-api` and `fx` drivers in agent doctor and selector resolution (210df2dea)
  <!-- src: config/config.global.yaml:80, apps/cli/schemas/spur-config.schema.json:300 · confidence: HIGH -->
- add migration 0065 to backfill history tool-call `started_at` (f02afc174)
  <!-- src: drizzle/0065_spur_cli_backfill_tool_call_started_at.sql:2, packages/domain/src/migrations.ts:1927 · confidence: HIGH -->
- support a machine-local peer address through `a2aEnv` and a configurable gateway bind host (70b655807)
  <!-- src: packages/config/src/index.ts:566, packages/config/src/index.ts:1414 · confidence: HIGH -->

### Fixed
- accept a light-tier check receipt as review evidence (d6dc07c7f)
  <!-- src: packages/app/src/services/quality-gate.ts:421 · confidence: HIGH -->
- align the task-batch template enum with the task variants and keep the retry error for a rejected idea batch (66cd1650b)
  <!-- src: apps/cli/schemas/task-batch.schema.json:59, config/workflows/idea-pipeline.yaml:349 · confidence: HIGH -->
- declare task-local Gherkin `Scenario:` AC ids in typed review (6afadf56d)
  <!-- src: packages/app/src/services/task-review-evidence.ts:222 · confidence: HIGH -->
- name the failing stage and per-run log in a feature-verify rejection (76884e7d4)
  <!-- src: packages/app/src/workflow/feature-verification-receipt.ts:474 · confidence: HIGH -->
- anchor the gitmsg token regex so a `task-<slug>` path no longer reads as a secret, and force `git add` for tracked paths matched by an ignore rule (82d26c147)
  <!-- src: plugins/sp/skills/spur-dev/references/dev-operations.md:692 · confidence: HIGH -->
- make fleet reconcile prune only Spur's own attempt-lane branch, leaving a member writer lane alone (d65d6f6e3)
  <!-- src: packages/app/src/services/worktree-lane-service.ts:197 · confidence: HIGH -->

### Removed
- **Breaking:** retire the hidden `spur history anatomy-digest` verb, so it is now an unknown command; the other hidden `history anatomy-*` verbs stay callable (9af03aba4)
  <!-- src: apps/cli/src/commands/history/anatomy.ts:19, docs/design/harness-surface-governance.md:287 · confidence: HIGH -->

### Other
- guard restart-daemon's unloaded-agent fallback in the projects-all suite (dd449dcd9)
  <!-- src: apps/cli/tests/commands/projects-all.test.ts:312 · confidence: HIGH -->
- cover the E21 tool-call timestamp import for every source (baf05da31)
  <!-- src: apps/cli/tests/commands/history/import.test.ts:646 · confidence: HIGH -->
- assert no leaked `decision_logs` rows instead of comparing database mtime (206adb680)
  <!-- src: apps/cli/tests/commands/decision-evaluation.e2e.test.ts:716 · confidence: HIGH -->
- relax the strategy-runtime production timeout under coverage load (56e6f896c)
  <!-- src: packages/app/tests/services/strategy-runtime-feature-production.test.ts:402 · confidence: HIGH -->
- link orphan tasks to owning features and re-home L (f14a2c4f8)
- record the linked feature and re-verified evidence (33ec520fd)
- record SpurOp as the typed fleet dispatch decision (a42d584cb)
- plan SpurOp and evidence-grounded verification features (9e1db5c84)
- split L into F97 and P13 evidence features (29aaa5931)
- re-home evidence tasks and freeze implement-ready plans (dee2a22d7)
- document the A2A and MCP token-required posture (4ad93f39b)
- G84 batch close-out — docs, learnings, lane manifest, config schema (3130a8007)
- record the SpurOp inbox op column and remote mutation guard (1f84972ef)
- plan CLI surface convergence phase 2 and the history started-at fix (f7e31b94f)
- dev-run --all 1589,1590,1591 close-out writes (3e939dc04)
- merge 'main' into the G84 run branch (ae3808bf7)
- merge 'main' into the G84 run branch (b38e24607)
- upgrade project dependencies (75216d731)
- plan Gemini CLI and fx wrappers as feature B82 and task 1601 (987122662)
- refine the 1597 batch template parity requirements (0856b37ff)
- withdraw the A372 R2 workflow profile/cost merge (d787459a1)
- correct the batch-create template parity checklist (faa5caf6e)
- rerun a previously failing independent gate before the full suite (83149f7dc)
- dev-run --all A372 close-out writes (8b1d566e3)
- regenerate the history reference inventory after the rebase (bfb3cf981)
- record the A372 C7 surface moves and their evidence (71f4f61ad)
- dev-run --all feature:E21 close-out writes (c57c1b40a)
- record 1599 done and park 1600 on the importer release (8fc46bf4e)
- refresh the Claude Code MCP adoption verdict from a new receipt (b8ecad299)
- 1601 close-out — learnings and design doc sync (c5e9fbf0b)
- 1597 close-out — done record, learnings and design doc sync (5b689b4c0)
- upgrade project dependencies (7600e69b8)
- upgrade project dependencies (fc48c3a30)
- document the hidden history reset and workflow progress flags (621da2ab1)
- link the interop receipt and close out 1598 (d4d84c555)
- refresh 1597 and 1601 verify evidence (04a65f942)
- upgrade project dependencies (0f6104432)
- merge origin/main into main (292dec08b)
- record the folded agent-spec and workflow-progress surfaces (fc85ff0a0)
- repair heading anchors, relative links and authority wording (ffc40c5f0)
- simplify the wayfinder search routing guidance (0afa9a19c)
- sync feature statuses and register G762 and task 1602 (af175e1bc)
- rebaseline the history-anatomy wall-clock budget (ca816d4a9)
- refine 1602 to the anatomy-digest retirement scope (040523990)
- sync A371 to verifying after the 1602 close-out (1808e8847)
- 1602 close-out — learnings and doc-sync repairs (42f7d5631)
- sync feature statuses to done and refresh the 1602 evidence (25444fd40)
- close remaining verified features and refresh rosters (f77388696)
- fall back to task-file commits in the WBS diff scope (471cce3d9)
- add, then drop, per-member edge-gateway headers for peers behind Cloudflare Access (24011cdae, 51cbc4560)
- point macmini-coder at the mini's spur project and shared A2A token (cc2e4b692)
- close remaining verified features and refresh the INDEX (227c6ce92)
- declare the macmini-coder peer by machine-local address (eb9d11f56)

## [0.4.63] - 2026-12-13

### Added
- offer an opt-in local Kev decision server: `SPUR_INSTALL_KEV=1` installs `~/tools/kev` as a macOS LaunchAgent on `:8008` and turns on `workflows.executorFailureDecisionMaker` (618931802)
  <!-- src: scripts/install.sh:130, scripts/install-kev.sh:34, .spur/config.yaml:147 · confidence: HIGH -->
- rebuild the Files module layout around a dark line-numbered source viewer with Markdown rendering and per-extension file icons (7289aba13)
  <!-- src: apps/web/src/modules/files/FilesShell.tsx:120, apps/web/src/modules/files/file-icons.tsx:48 · confidence: HIGH -->

### Fixed
- strip YAML frontmatter out of the Files Markdown preview and show it in a metadata modal instead (20d3e2682)
  <!-- src: apps/web/src/modules/files/FilesShell.tsx:184, apps/web/src/modules/files/FilesShell.tsx:223 · confidence: HIGH -->

### Other
- move the Files module last in the sidebar and give the module header a subtitle (7ffcaf686)
  <!-- src: apps/web/src/modules/files/index.tsx:11, apps/web/src/modules/files/FilesShell.tsx:252 · confidence: HIGH -->
- pin the decision-maker fallback tests away from a running local Kev, so they stay deterministic on a machine serving one (8585d44f7)
  <!-- src: packages/app/tests/services/workflow-service.test.ts:330, packages/app/tests/workflow/decision-gate-persistence.test.ts:74 · confidence: HIGH -->
- file feature L and task 1573 for the Files module UX work (e0dcb4362)

## [0.4.61] - 2026-12-10

### Added
- gate `wip` and `testing` transitions on a populated spec and cross-check verify verdicts against the declared requirements (9a7378b4f)
  <!-- src: config/tasks/section-matrix.yaml:32, packages/app/src/services/done-transition-guard.ts:443 · confidence: HIGH -->
- repurpose `/sp:dev-gtd` as a fleet-aware sweep and closeout controller over unfinished kicked-off work (42ea0fae6)
  <!-- src: plugins/sp/commands/dev-gtd.md:2, plugins/sp/skills/spur-dev/references/gtd-sweep.md:15 · confidence: HIGH -->
- carry automated ideas through tiered delivery and verified landing, adding `--plan-only` and a `--worktree` recovery path for a retained run (7e72195d2)
  <!-- src: plugins/sp/commands/dev-idea.md:108, plugins/sp/commands/dev-wrap.md:24 · confidence: HIGH -->
- route ready ideas through an eligible project GTD fleet when declaration, persisted strategy and tier all qualify, and fall back to direct dispatch otherwise (149ebd5e8)
  <!-- src: plugins/sp/skills/spur-dev/references/daily-delivery.md:36, plugins/sp/skills/spur-dev/references/daily-delivery.md:42 · confidence: HIGH -->

### Fixed
- make the observability ledger watcher injectable so watcher race tests stop contending on OS `fs.watch` teardown (a92cac3a0)
  <!-- src: apps/server/src/modules/observability/index.ts:72 · confidence: HIGH -->
- enable project GTD delivery here and require recorded per-task verification before automated delivery reports done (e79fe7fcb)
  <!-- src: .spur/config.yaml:252, plugins/sp/skills/spur-dev/references/daily-delivery.md:77 · confidence: HIGH -->

### Other
- backfill the `/sp:dev-gtd` sweep task spec (9f03049c7)
- close G8, G81 and G83 and cancel superseded task 1331 (96797bb45)
- cover the observability corpus lookup and refresh the task-service matrix fixture (67c63727b)

## [0.4.60] - 2026-12-10

### Added
- make the caller's own Kev the baseline-first maker for catalog-backed decisions, separate selection, static configuration, liveness and accuracy in `decision status`, and add a rerunnable fixture evaluation (dbf6580f2)
  <!-- src: packages/app/src/decision/decision-service.ts:50, packages/app/src/decision/decision-service.ts:133 · confidence: HIGH -->
- make harness guidance point at a check, a capability edit or a decision, with an Enforce column on review findings and an intent-first `## Solution` opening (eb4083643)
  <!-- src: plugins/sp/agents/super-reviewer.md:184, plugins/sp/skills/code-implementation/SKILL.md:212 · confidence: HIGH -->

### Fixed
- skip ProjectRegistry auto-registration when the server's cwd is an ephemeral directory the registry does not already own (58a4a1ab0)
  <!-- src: packages/config/src/projects.ts:245, apps/server/src/serve.ts:1481 · confidence: HIGH -->
- isolate the anonymous MCP probe from the host's MCP auth selection and global config (9ec01d512)
  <!-- src: apps/cli/tests/commands/mcp.test.ts:352 · confidence: HIGH -->
- admit installed CLI batches by their shim version instead of requiring warm-driver qualification (bc4a192a5)
  <!-- src: scripts/commands/fleet-e2e.ts:2765 · confidence: HIGH -->
- resolve decision catalog schemas from the composition root, so a shipped binary's ordinary `decision status` no longer exits 1 (5ab428af0)
  <!-- src: packages/app/src/decision/decision-catalog-resolver.ts:146, packages/config/src/loader.ts:363 · confidence: HIGH -->
- forward the effective per-attempt budget into warm turns, so an injected warm turn carries the same deadline as the CLI path (beab52d8e)
  <!-- src: packages/app/src/observability/agent-execution.ts:172, packages/app/src/services/warm-turn-dispatch.ts:233 · confidence: HIGH -->
- scope Codex session attribution to the observing workspace instead of every session in the shared store (0b7aa5f56)
  <!-- src: packages/app/src/services/run-session-observer.ts:257 · confidence: HIGH -->
- take native run intervals and tokens from the linked transcript window rather than whole-session totals (1855248ba)
  <!-- src: scripts/commands/fleet-e2e.ts:2348 · confidence: HIGH -->

### Changed
- default the member loop to CLI/resume dispatch, building a warm dispatcher only when a caller injects a pool (a3ad76e8c)
  <!-- src: packages/app/src/services/agent-loop-service.ts:770 · confidence: HIGH -->
- enforce Biome's `useConsistentTypeDefinitions` where it can check, with three named exemptions (ff0ed4286)
  <!-- src: biome.json:52 · confidence: HIGH -->
- route session-review follow-ups through `/sp:dev-improvement-review` with a typed proposal sidecar (b037bec76)
  <!-- src: plugins/sp/skills/session-review/SKILL.md:189 · confidence: HIGH -->
- carry two verified upstream repairs as tracked Bun patches for `@gobing-ai/ts-ai-decision` and `@gobing-ai/ts-ai-runner` (0a5688314)
  <!-- src: package.json:145 · confidence: HIGH -->
- upgrade `@gobing-ai/superskill` to 0.4.0 (5d66fcd14)
  <!-- src: package.json:41 · confidence: HIGH -->

### Other
- plan decision-maker completion and measured adoption (b8b4d97ee)
- pin the gate-evidence backend to the new kev-local floor (b75c78df6)
- prove the installed-Codex baseline and injected-pool continuation (c5ae3f630)
- record baseline-first composition, limits and retained surfaces (a2d57d346)
- bind ephemeral fixtures to 127.0.0.1 across cli, server, app and web (b809712b9)
- prove a queued custom job runs its command and emits started (8f4ed36c6)
- separate backend availability from fallback correctness (c5ebf06b1)
- record the compiled-schema repair, loopback cause and final P2 evidence (97f4e9489)
- lengthen the latency sampling batch (e1b88c334)
- record the native comparison and close task 1558 on approved scope (5f6039e48)
- plan the pstack absorption as enforcement, not prose (935afe0f5)
- gate arena on a regression suite and prefer runs over skeptic passes (bff9cb735)
- re-home pstack absorption under I69 and add its practitioner follow-ups (f0c143845)
- narrow I69 to the pstack changes that survive independent review (784ab0d23)
- consolidate I69 into three tasks renumbered from 1562 (deebd9fc2)
- refine I69 tasks 1562-1564 to implement-ready (9a883f0de)
- guard I69 superskill checks against a stale installed binary (46b61dcac)
- update tasks after verification (b7b0396d0)
- complete tasks 1562, 1563, 1564 and wrapup (e062e3eff)
- drop a false-positive `.spur/run` example citation in 1563 (6746955c6)

## [0.4.59] - 2026-12-08

### Added
- own agent identity presentation in the app layer, so a transport no longer carries the identity instructions (3d3c2b3f2)
  <!-- src: packages/app/src/services/agent-identity.ts:11 · confidence: HIGH -->
- settle each stage handoff into a correlatable artifact, refusing a settlement that cannot be tied to the action that produced it (83a4b9a07)
  <!-- src: packages/app/src/workflow/stage-handoff.ts:177 · confidence: HIGH -->
- serve a2a continuation from the server, with a production continuation receiver behind the route (a07e9d8da)
  <!-- src: apps/server/src/modules/a2a/index.ts:150 · confidence: HIGH -->
- wire the CLI to the shared a2a continuation receiver instead of a per-command one (0bd4bebbe)
  <!-- src: apps/cli/src/commands/agent/shared.ts:489 · confidence: HIGH -->
- group Board inbox rows by conversation and derive the global input's receipt state (8e6d75028)
  <!-- src: apps/web/src/modules/projects/InboxView.tsx:27 · confidence: HIGH -->
- add the reusable improvement-review skill and command contract, report-only until an explicit per-action approval (a7a27a90b)
  <!-- src: plugins/sp/skills/improvement-review/SKILL.md:21 · confidence: HIGH -->
- run the improvement review durably as a workflow that pauses at an approval state, chained into the daily job (241c78bec)
  <!-- src: config/workflows/improvement-review.yaml:60 · confidence: HIGH -->
- refuse an inbox recipient no member can claim, instead of storing a `queued` row nobody claims (7e359f01f)
  <!-- src: apps/server/src/modules/inbox/handlers.ts:108 · confidence: HIGH -->
- measure parallel member work as the union of its intervals rather than the sum of their durations (7c68d3e3a)
  <!-- src: scripts/commands/fleet-e2e-batch-perf.ts:144 · confidence: HIGH -->

### Fixed
- order a run's actions by `created_at, rowid`, so rows created in the same instant keep insertion order (f7eeec680)
  <!-- src: packages/domain/src/dao/action-run-dao.ts:39 · confidence: HIGH -->
- carry the parent run id on remote a2a dispatch, so a member's work item names the run that dispatched it (b6c584dd1)
  <!-- src: packages/app/src/workflow/fleet-dispatch.ts:584 · confidence: HIGH -->
- read Board threads through the `a2a` namespace instead of the retired surface (87d9bb784)
  <!-- src: apps/web/src/modules/integrations/A2aSequence.tsx:29 · confidence: LOW -->
- consume an answered operator question at the single hop every answered pause leaves through, so one answer cannot re-trigger its own edge (c403341ed)
  <!-- src: config/workflows/task-pipeline.yaml:53 · confidence: HIGH -->
- keep the released 0054 inbox migration byte-identical rather than re-editing it in place (dfb6f5e36)
  <!-- src: drizzle/0054_spur_cli_inbox_messages_rebuild.sql:12 · confidence: HIGH -->
- apply the 1555 verification findings to the a2a routes and record the runtime receipt (53aadeeeb)
  <!-- src: apps/server/src/modules/a2a/index.ts:92 · confidence: HIGH -->

### Changed
- measure the parallel fleet batch against the serial baseline and retain the raw interval evidence (71a10ad5f)
  <!-- src: scripts/commands/fleet-e2e-batch-perf.ts:46 · confidence: HIGH -->
- carry the conversation column in the remote-dialog fixture (66e448a8d)
- align the continuation production and workflow command tests with the app-level runner (f2486b0d1)
- extend the fleet e2e perf lanes and classify the new heavy cases (e73139d29)
- record the 1555 continuation and orchestration contract in the design satellites (768fa640b)
- record the 1555 gate failures and file 1558 for the remaining agent-execution work (5e932934f)
- correct the retired message surface in the CLI reference (f23eb9902)
- reopen G83 and file the remaining review work as 1555 (dce1504d3)
- record the session learnings, pitfalls and buglog entries under `.spur/context/` (91c54ac11)
- merge the improvement-review branch into main (907ea234c)

### Removed
- remove the unused `.env.example` (3cf8094fb)

## [0.4.58] - 2026-12-07

### Added
- add `list`, `reply`, `read` and `members` to `a2a.threads`, so one member's thread is readable and answerable over the A2A contract (a8d4259f5)
  <!-- src: packages/contracts/src/a2a.ts:41, apps/server/src/modules/a2a/threads.ts:20 · confidence: HIGH -->
- wire G82's runtime gaps: persistent agent loops own a `WarmSessionPool` swept at `agent.fleet.warmIdleTtlMs`, fleets synthesize local members from healthy doctor executors when `autoSynthesizeFromDoctor` is set, and a feature's last integrated task triggers `feature-lifecycle`
  <!-- src: apps/cli/src/commands/agent/shared.ts:649, packages/app/src/services/fleet-service.ts:570, packages/app/src/services/fleet-integration-queue.ts:212 · confidence: HIGH -->
- read the predecessor stage's handoff artifact into a downstream `agent.run` work item
  <!-- src: packages/app/src/workflow/actions/agent-run.ts:630 · confidence: HIGH -->

### Changed
- serve the Board inbox and integration views off `a2a.*` instead of `api.inbox.*`, and point the empty sequence state at `spur agent run` instead of the retired `spur message send`
  <!-- src: apps/web/src/modules/projects/InboxView.tsx:71, apps/web/src/modules/integrations/A2aSequence.tsx:1069 · confidence: LOW -->
- reject a malformed inline `sp_workflow_continue` receipt up front with `additionalProperties: false` and a required receipt shape
  <!-- src: apps/server/src/modules/mcp/tools-workflow.ts:89 · confidence: HIGH -->
- drop the retired `a2a` binary from `spur self install --with` and replace the remaining `spur message` / `sp_message_*` guidance with `a2a.threads.*`
  <!-- src: packages/app/src/services/self-install.ts:28, plugins/sp/README.md:525, plugins/sp/skills/spur-cli/references/agent.md:23 · confidence: HIGH -->

## [0.4.57] - 2026-12-07

### Added
- replace the `spur a2a` CLI with a native HTTP+JSON A2A client and `tokenCommand` credential resolution (233f111aa)
  <!-- src: packages/app/src/services/a2a-member-transport.ts:259, packages/config/src/index.ts:574 · confidence: HIGH -->
- carry typed A2A artifacts on a completed task, stream status, declare card skills and bridge `input-required` (c47facb9d)
  <!-- src: packages/app/src/services/a2a-task-service.ts:592, packages/app/src/workflow/actions/agent-run.ts:522 · confidence: HIGH -->
- add a typed `spur.handoff/v1` artifact with `handoffMode` chaining for the idea pipeline (7daeef74b)
  <!-- src: packages/app/src/workflow/handoff-schema.ts:31, config/workflows/idea-pipeline.yaml:516 · confidence: HIGH -->
- add typed stage handoffs, inline MCP receipts and quota failover across the executor pool (b02bd938f)
  <!-- src: packages/app/src/workflow/stage-handoff.ts:12, packages/app/src/workflow/fleet-dispatch.ts:284 · confidence: HIGH -->
- pool warm member sessions on demand with an idle TTL and report real-agent KPIs (c37387b15)
  <!-- src: packages/app/src/services/warm-session-pool.ts:121, packages/config/src/index.ts:702 · confidence: HIGH -->
- serve the Board operator conversation as A2A `contextId` threads and retire the public `spur message` surface (267889f2b)
  <!-- src: apps/server/src/modules/a2a/threads.ts:17, apps/server/src/router.ts:52 · confidence: HIGH -->

### Changed
- converge every fleet dispatch caller on `A2aTaskService` (90458a745)
  <!-- src: packages/app/src/services/member-dispatch.ts:158, packages/app/src/services/member-dispatch.ts:56 · confidence: HIGH -->
- retire the pre-G81 dispatch and occupant-wait modules and the last option-bearing `spur message` path (04a0311e8)
  <!-- src: config/rules/surface/check-cli-surface.yaml:72 · confidence: HIGH -->
- add shared dispatch-plane fakes for the `A2aTaskService` suites (5b4ddfa0e)
  <!-- src: packages/app/tests/support/a2a-fakes.ts:68 · confidence: HIGH -->
- close the G82 coverage gates and drop the fixture verbs the retired noun used (c156ebef0)
  <!-- src: apps/server/tests/modules/a2a/threads.test.ts:15 · confidence: HIGH -->
- align suites with the G82 surface changes and widen the improvement snapshot exemption (d2a0c9d6d)
  <!-- src: packages/app/tests/workflow/fixtures/guard-parity-baseline.json:2 · confidence: HIGH -->
- fix the two type surfaces the last coverage pass touched (446f55d9e)
  <!-- src: packages/app/tests/services/warm-session-pool.test.ts:27 · confidence: HIGH -->
- define and plan G82 unified MCP and A2A orchestration (15a2de958)
- correct the G82 phase premises found by the batch audit (f5b2c81da)
- drop a dead run-artifact citation from 1546's Solution (6eaf92946)
- add the TSDoc the post-check requires on the G82 shared surfaces (7c5c28438)
- downgrade four changelog entries whose anchors G82 removed (2ddf8a428)
- mark G82 done after the 13-stage feature verification passed (807c5066b)
- mark ADR-160 implemented and close 1551's requirement record (c6465fcdd)
- update the feature index after verification (e2e1ad797)

## [0.4.56] - 2026-12-06

### Added
- add goal-first measured-improvement profiles and evaluators for `code-latency` and `structured-prompt` (02485ed8f)
  <!-- src: config/improvement/profiles/code-latency.json:5, config/improvement/profiles/structured-prompt.json:5 · confidence: HIGH -->
- add the `code-peak-rss` and `loaded-skill-behavior` evaluator profiles, and record proposal lineage with guarded measured outcomes (8b767f290)
  <!-- src: config/improvement/profiles/code-peak-rss.json:5, config/improvement/profiles/loaded-skill-behavior.json:5 · confidence: HIGH -->
- deliver opt-in improvement campaign activation, dispatch and monitoring behind `spur workflow run improvement-campaign.yaml` (a1eced2ba)
  <!-- src: config/workflows/improvement-campaign.yaml:11, packages/app/src/improvement-campaign/service.ts:201 · confidence: HIGH -->
- add the `workflow-eval` profile kind and its comparison recipe (c11799337)
  <!-- src: packages/config/src/improvement.ts:19, config/improvement/profiles/workflow-eval.json:5 · confidence: HIGH -->
- add `readRunDefinitionDigest` so a workflow-eval observation can be tied to the definition its run launched (1c6c64497)
  <!-- src: packages/domain/src/analytics/workflow-measurements.ts:382 · confidence: HIGH -->
- service a sealed workflow-eval measurement request: single-servicer claim, comparator identity by realpath and entry hash, receipt published atomically (c42d808ba)
  <!-- src: packages/app/src/workflow/improvement/workflow-eval/receipt.ts:127, packages/app/src/index.ts:524 · confidence: HIGH -->
- resume a measurement-paused run only on its bound receipt, validated before any mutation (aad35ea13)
  <!-- src: packages/app/src/services/workflow-resume-ops.ts:170, packages/app/src/workflow/improvement/workflow-eval/pause.ts:52 · confidence: HIGH -->
- add `spur workflow eval --improvement-request <request.json>` to service the installed comparator, exclusive with pipelines, `--fixture`, `--split`, `--runs` and `--label` (78c515e86)
  <!-- src: apps/cli/src/commands/workflow/eval.ts:140 · confidence: HIGH -->
- re-enter measurement states on continue via the new `resumeRerun` state field (bba05b3e3)
  <!-- src: apps/cli/schemas/state-machine-workflow.schema.json:135, config/workflows/measured-improvement.yaml:49 · confidence: HIGH -->

### Fixed
- stop redacting numeric `*_TOKENS` settings as secrets, which rewrote matching digit runs in timing output (bac08d087)
  <!-- src: packages/app/src/observability/agent-execution.ts:437 · confidence: HIGH -->
- guard measured-outcome writes against concurrent and stale recorders by recording once and replaying the winner (564f80bec)
  <!-- src: packages/app/src/services/evolution-service.ts:304, packages/domain/src/dao/evolution-trial-dao.ts:174 · confidence: HIGH -->
- close a settled `stopping` campaign lifetime so its campaign key frees for a future activation (598728faa)
  <!-- src: packages/app/src/improvement-campaign/monitor.ts:142 · confidence: HIGH -->
- qualify the loaded-skill evaluator on a real host and keep raw run receipts out of the repo (85e1891c1)
  <!-- src: config/improvement/evaluators/loaded-skill-behavior.mjs:492, .gitignore:26 · confidence: HIGH -->
- dispatch campaign children as top-level runs with the CLI's own binary, and refuse to close a `launching` admission that may still be spawning (d87d49047)
  <!-- src: packages/app/src/improvement-campaign/dispatch.ts:515, config/workflows/improvement-campaign.yaml:44 · confidence: HIGH -->
- bound the gateway probe at 2 s so a loaded host is not refused (e1c42c2da)
  <!-- src: packages/app/src/services/project-gateway.ts:181 · confidence: HIGH -->
- restore `idx_history_message_session_model` (0062): without it the rollup model fallback is O(rows-in-session) and a refresh ran past 600 s (c06e7ac71)
  <!-- src: drizzle/0062_spur_cli_restore_history_session_model_index.sql:2, packages/domain/src/migrations.ts:1537 · confidence: HIGH -->

### Changed
- define I64 goal-first measured improvement and file the I65–I68 follow-up features (ecdd0078e)
- refine the I64 task contracts to ready depth (e6cb7c749)
- define I65 qualified evaluator profiles and their tasks (ee13eb6f1)
- define I66 proposal and memory lineage with guarded outcomes (6f223594e)
- define I67 bounded campaigns with atomic lifetime admission (6bd661e01)
- define I68 external workflow measurement and its task set (dfa809015)
- record the unbuilt remote-prefix route on the gateway switcher (c6a2a8c96)
- merge `sp/runall-i64-4f2c` (I64) — goal-first measured improvement (f9e8f9333)
- raise the code-latency fixture's declared min gain so host jitter cannot pass a rejection case (aa8919c93)
  <!-- src: packages/app/tests/workflow/improvement-code-latency-e2e.heavy.test.ts:1133 · confidence: HIGH -->
- compact the I64 verification rows to an anchor plus run result (b1a49c3d5)
- fold the ADR stub `Date` line into `Status` (6fdbd0244)
- make the code-latency negative control a fixed 1 ms sleep so parallel load cannot flip its sign (277b01cd4)
  <!-- src: packages/app/tests/workflow/improvement-code-latency-e2e.heavy.test.ts:131 · confidence: HIGH -->
- mark I64 goal-first preparation as the current contract across the design docs (01e4aae31)
- wrap the 1535/1537/1538 batch: learnings, doc sync, and the heavy-lane renames (e942af157)
  <!-- src: config/test-lanes.json:789 · confidence: HIGH -->
- record the 1535/1536/1537/1538 working learnings (bc5a4259f)
- record the 1535–1537 verify results with corrected evidence anchors (d7bd06a03)
- keep real-host run receipts out of the repo (940012579)
- put the timing-sensitive improvement suites in the lanes they need (d26457ac1)
  <!-- src: config/test-lanes.json:657 · confidence: HIGH -->
- scope the history refresh tick to the import's own rows and trim `meta` payloads there instead of per tick (a7da1faa8)
  <!-- src: packages/app/src/services/history-service.ts:810, packages/app/src/services/history-service.ts:815 · confidence: HIGH -->
- document `maintain --retention` in the help2 surface (43b3318fc)
  <!-- src: docs/help2/maintain.md:18 · confidence: HIGH -->
- record the clean-host workflow-eval receipt under `docs/report` (5771324f4)
- record task 1541 R4 as met with its heavy-e2e receipt (dc92c0ce2)
- allow unsandboxed `git` and `bun test` for local measurement runs (5c0522c07)
  <!-- src: .claude/settings.json:5, .claude/settings.local.json:88 · confidence: HIGH -->
- cover request-mode evals over a frozen source (299ea5ece)
  <!-- src: packages/app/tests/workflow/pipeline-eval.test.ts:704 · confidence: HIGH -->
- read the eval env through the config seam in the workflow-eval service test (dfa5fcfe2)
  <!-- src: packages/app/tests/workflow/improvement/workflow-eval/service.test.ts:12 · confidence: HIGH -->

## [0.4.54] - 2026-12-01

### Added
- recall promoted and `pr-opened` trials from SIM: `EvolutionTrialDao.listPositive` joins each winner to its proposal, `lookupMemory` returns `positiveTrials[]`, and the GEPA prompt injects up to five prior winning hypotheses (73e7b82ab)
  <!-- src: packages/domain/src/dao/evolution-trial-dao.ts:204, packages/app/src/evolution/gepa-skill-optimizer.ts:130 · confidence: LOW -->
- fold feature verification into `spur feature check <id> --verify`, keep `spur feature verify` as a one-release deprecated alias, and reuse PASS stages from a same-tree full-tier check receipt (ce40334b1)
  <!-- src: apps/cli/src/commands/feature/verify.ts:52, packages/app/src/workflow/feature-verification-run.ts:448 · confidence: HIGH -->

### Fixed
- fall back to a bounded test temp root when the ambient `TMPDIR` index is bloated, and stop leaking one gate-lock directory per test load (df75ec1fd)
  <!-- src: scripts/commands/run-tests.ts:87, tests/setup.ts:102 · confidence: HIGH -->
- emit the JSON envelope from `feature check <id> --verify` instead of human text (a8a6871f9)
  <!-- src: apps/cli/src/commands/feature/verify.ts:35 · confidence: HIGH -->
- scope duplicate-path registry findings by effective host so a local and a remote project may share a directory path (0fb8f7b9e)
  <!-- src: packages/config/src/projects.ts:213 · confidence: HIGH -->
- resolve the history-anatomy skill directory inside the workflow and record `failureDetail` for non-zero pipeline eval fixtures (bdec71fc7)
  <!-- src: config/workflows/history-anatomy.yaml:149, packages/app/src/workflow/pipeline-eval.ts:736 · confidence: HIGH -->
- guard `json_valid(payload_json)` before every `json_extract`, surface `jobId` on recent errors, and drop duplicate `queue.job.failed` entries (dfbb5a55d)
  <!-- src: packages/domain/src/dao/system-event-dao.ts:1051, apps/server/src/modules/observability/index.ts:402 · confidence: HIGH -->
- reclaim an abandoned empty `projects.json.lock` after a 1s grace window, return structured errors from `/api/projects/remove`, and omit ports 0 and 80 from remote URLs and endpoint labels (431a0417f)
  <!-- src: packages/app/src/services/project-registry.ts:228, apps/web/src/components/ProjectSwitcher.tsx:68 · confidence: HIGH -->
- fail closed before opening a ratchet lane when the HEAD baseline eval is missing, gate that baseline on coder capability attestation, and charge spend only once mutation starts (fee7fc769)
  <!-- src: packages/app/src/evolution/ratchet-runner.ts:274, packages/app/src/evolution/production-deps.ts:234 · confidence: LOW -->
- keep dry-run workflow probes out of `system_events`, run logs, escalation packets and history refresh (b4b9cc13f)
  <!-- src: apps/cli/src/commands/workflow/run.ts:724, packages/app/src/services/workflow-run-recording.ts:135 · confidence: HIGH -->
- enqueue the installed `/sp:dev-*` commands for Board brainstorm and plan actions, and pass registered task folders, run dir and severity policy into the feature check endpoint (d98619686)
  <!-- src: packages/app/src/services/feature-service.ts:153, apps/server/src/modules/feature/handlers.ts:88 · confidence: HIGH -->
- bound the best-effort `git diff --stat` in partial-work artifacts at 5s so it cannot outlive a test timeout (3ed379fef)
  <!-- src: packages/app/src/workflow/actions/agent-run.ts:2231 · confidence: HIGH -->

### Changed
- widen the artifact-evolution SIM section to positive recall: only negative trials and cooldowns suppress a proposal (4c0a49721)
  <!-- src: docs/design/spur-artifact-evolution.md:133 · confidence: HIGH -->
- sync the RSI design and `docs/help` surfaces with `positiveTrials` and the GEPA recall contract (5ec0de56c)
  <!-- src: docs/help/cmd_workflow.md:527 · confidence: HIGH -->
- register `apps/cli/tests/commands/feature/verify.test.ts` in the subprocess test lane (c642c8816)
  <!-- src: config/test-lanes.json:90 · confidence: HIGH -->
- rewrite the project README around core capabilities, install and CLI surface (123d0ce3c)
  <!-- src: README.md:17 · confidence: HIGH -->
- add feature I625 and task 1509 for SIM positive-trial recall (6a8853b67)
  <!-- src: docs/features/I625_rsi-follow-up-positive-promoted-trial-recall-in-sim.md:16 · confidence: HIGH -->
- retire the noisy audit scanners — surface-drift inventory, scope delineation, section order and requirements-checkbox — while keeping integrity checks (54146fce6, af6d804b0)
  <!-- src: packages/app/src/services/structural-repair.ts:137, packages/app/src/services/feature-check.ts:161 · confidence: HIGH -->
- merge the audit scanner retirement branch (20e33d128)
- cover the workflow cost branches and pin `FeatureCheckService.projectRoot` at construction (cd405ef9b)
  <!-- src: apps/cli/tests/commands/workflow/cost.test.ts:44, packages/app/src/services/feature-check.ts:161 · confidence: HIGH -->
- sync I14 and I62 to `done` and refresh the job-await daemon test (4c4527298)
  <!-- src: docs/features/I14_grok-bot-interop-for-spur-and-the-sp-plugin.md:5 · confidence: HIGH -->
- honor `HOME`/`USERPROFILE` when resolving the global config and projects paths (c88d5588a)
  <!-- src: packages/config/src/config-layers.ts:22 · confidence: HIGH -->
- memoize rule-engine `readDir`/`stat`, prune `.spur/` and `vendors/` from the walk, and drop duplicated gate checks (c81eddb2b)
  <!-- src: packages/app/src/services/rule-service.ts:52 · confidence: HIGH -->
- record I62 as an umbrella group over its four phased child features (50f5c5da9)
  <!-- src: docs/features/I62_automatic-recursive-self-improvement-rsi.md:32 · confidence: HIGH -->
- regenerate the raw JSON baseline with `executionCapabilities` (03ae4ebd8)
  <!-- src: packages/app/tests/fixtures/json-raw-baseline.json:3 · confidence: HIGH -->
- cover the pre-existing `--run-id` refusal in `workflow run` (6872feb49)
  <!-- src: apps/cli/tests/commands/workflow/run.test.ts:1294 · confidence: HIGH -->
- sync the completed task rosters for the verified features (bb3a0311e)
  <!-- src: docs/features/A822_cross-project-a2a-sequence-stitching.md:67 · confidence: HIGH -->
- document `server.mcp.allowUnauthenticated` and correct the CLI command map (c0fce63f3)
  <!-- src: docs/design/embedded-mcp-server.md:36 · confidence: HIGH -->

## [0.4.53] - 2026-12-01

### Added
- refuse a second concurrent canonical coverage run while a live pending PID is active unless `SPUR_FORCE_CANONICAL_RUN=1` is set (12d0b662d)
  <!-- src: scripts/commands/run-tests.ts:364 · confidence: HIGH -->
- add `/sp:dev-rsi` operator command for list, run, and triage over the `rsi-loop.yaml` workflow (d13c22a8b)
  <!-- src: plugins/sp/commands/dev-rsi.md:11 · confidence: HIGH -->
- share run-start capability preflight across `workflow run` and `workflow eval`, refusing eval runs whose required capabilities have no eligible executor (3b7ddadcd)
  <!-- src: packages/app/src/workflow/capability-preflight.ts:133 · confidence: HIGH -->

### Fixed
- isolate Node-only `./projects` and `./slash-commands` modules on `@gobing-ai/spur-config/loader` so the core entry stays Workers-safe (39dccbc79)
  <!-- src: packages/config/src/loader.ts:41 · confidence: HIGH -->
- align `dev-rsi` with the command contract, workflow reference, planner role, and `--fix none|auto|all` vocabulary (5e48966bd)
  <!-- src: plugins/sp/commands/dev-rsi.md:23 · confidence: HIGH -->
- harden RSI trial lanes against all-error eval runs and untrusted repo hooks in ephemeral lanes (2400df8ab)
  <!-- src: packages/app/src/evolution/production-deps.ts:327 · confidence: LOW -->

### Changed
- extend `core-portability.test.ts` to match dynamic `import()` specifiers in the Workers-safe core guard (20f2de788)
  <!-- src: packages/config/tests/core-portability.test.ts:23 · confidence: HIGH -->
- forbid `drizzle-orm` imports across all Spur source files in the DAO boundary rule (93b13469e)
  <!-- src: config/rules/boundary/dao-boundary.yaml:50 · confidence: HIGH -->
- lift heavy `job.await` admission test deadlines for 4x parallel load (531b338b1)
  <!-- src: apps/cli/tests/commands/workflow/job-await-admission.heavy.test.ts:110 · confidence: HIGH -->
- replace fixed poll budgets with 45s deadlines in heavy `job.await` tests (2c20dfbd0)
  <!-- src: apps/cli/tests/commands/workflow/job-await.heavy.test.ts:54 · confidence: HIGH -->
- exclude `spur *` commands from the Claude sandbox in `.claude/settings.json` (30dc47ada)
  <!-- src: .claude/settings.json:7 · confidence: HIGH -->
- sync `server.gateway.allowedHosts`, `serve --gateway/--json-envelope`, `database.url`, and MCP contract details across design docs (88463f667)
  <!-- src: docs/design/configuration-contracts.md:137 · confidence: HIGH -->

### Removed
- drop stale `agent.plan.json` and `workflow.plan.json` import-plan artifacts (deac5b7e5)

### Other
- record 1506 package-boundary audit learnings in memory (4a58f08d4)
- delink the superseded team-mode design from the 04 design index (2182ababb)
- add task 1506 package-boundary conflict fixes from conflict audit F-0017/18/19 (cf0c0c88b)
- record A93/A94 absorption and the 1388 self-alias removal in docs (d18df53cd)
- update tasks after verification (977aa221f)
- refresh 1505 evidence anchors in tasks (0b570ae34)
- record D93 `job.await` task receipts and move feature to verifying (2ab2f7a05)
- sync capability-preflight and RSI evidence surfaces across architecture and design docs (febfb86eb)
- mark feature D91 done after feature verification (706b604e1)
- refresh D93 external-job verification evidence in tasks 1478–1480 (0af59de58)
- add 1505 RSI 0.4.52 dogfood follow-ups to tasks (ba95412a8)
- refresh 0962 verification evidence against the current tree (b52dc1fa9)

## [0.4.52] - 2026-11-30

### Fixed
- a stored negative hypothesis is normalized before the SIM repeat gate, so a rejected edit can no longer re-enter the ratchet (60dc2f9b3)
  <!-- src: packages/app/src/evolution/ratchet-runner.ts:294 · confidence: LOW -->

### Other
- the RSI acceptance criteria are rechecked against the loop, promotion, ratchet and canary suites, with 1489 AC1 and 1493 AC2 recorded as superseded (9e80beed2)
  <!-- src: docs/tasks5/1489_catalog-wide-decision-outcome-ground-truth-logging-for-relia.md:65 · confidence: HIGH -->

## [0.4.51] - 2026-11-30

### Added
- the evolution ledger lands end to end: a `0059` migration with proposal and trial DAOs, `EvolutionService` ingestion and SIM lookup, evolution workflow verbs, and typed proposal emission from history-anatomy (00384eaed, 68b264159, 6d1f03e71, 4fe2f9dab)
  <!-- src: packages/domain/src/dao/evolution-proposal-dao.ts:132, packages/app/src/services/evolution-service.ts:111 · confidence: HIGH -->
- a stratified Golden Eval suite ships with `--split` selection, promotion gates on Pareto dominance over measured cohorts instead of one tuning pass, and pipeline budgets stop a run on a projected overrun (2c400010f, 1e0d5266f, d0fc226d2, be76d55c7)
  <!-- src: packages/app/src/workflow/pipeline-eval.ts:118, packages/app/src/workflow/promotion-evaluation.ts:427, packages/app/src/workflow/run-cost.ts:257 · confidence: HIGH -->
- decision outcomes settle catalog-wide and the accuracy map reads from them (feb9ad4e6)
  <!-- src: packages/app/src/decision/decision-log.ts:45 · confidence: HIGH -->
- autonomy classifies every candidate path into tiers 0–3 and fails closed on `unclassified`, with the loop's caps resolved from `evolution.rsi` (82da4227b)
  <!-- src: packages/app/src/evolution/autonomy-policy.ts:63 · confidence: LOW -->
- ratchet trials run inside an isolated worktree lane and promote only on a measured Pareto comparison (40ddfa848)
  <!-- src: packages/app/src/evolution/ratchet-runner.ts:166 · confidence: LOW -->
- Canary Watch settles its open windows and restores the snapshot when a regression is measured (b83818876)
  <!-- src: packages/app/src/evolution/canary-watch.ts:158 · confidence: HIGH -->
- the RSI loop runs under a durable single-flight lease, and its four `evolution.*` builtins are composed in production instead of injected only by tests (b6785a8a4, 422a951e2, 54fa438eb)
  <!-- src: packages/app/src/evolution/rsi-loop-service.ts:147, packages/app/src/evolution/production-deps.ts:136 · confidence: LOW -->
- a cross-project failure-signature aggregator reads registered projects without healing them, behind the new `spur projects signals` verb (3cd8db603)
  <!-- src: packages/app/src/evolution/cross-project-aggregator.ts:336, apps/cli/src/commands/projects.ts:541 · confidence: HIGH -->
- the GEPA skill optimizer and the cross-project Tier-2 PR factory land, with the eval subprocess receiving the lane's plugin dir (24b1becd4)
  <!-- src: packages/app/src/evolution/gepa-skill-optimizer.ts:212 · confidence: LOW -->
- `job.await` ships over the `spur.job/v1` contract, so a step waits on an external job instead of a polling loop (115b00029)
  <!-- src: packages/app/src/workflow/actions/job-await.ts:79 · confidence: HIGH -->
- external jobs can be cancelled, and the waiting state projects onto every operator surface (2bcfec8e8)
  <!-- src: docs/design/external-jobs.md:236 · confidence: HIGH -->
- serve polls daemon-waited external jobs and hands them to one settle path (fa5757973, b82a54649)
  <!-- src: packages/app/src/workflow/external-job-settle.ts:12 · confidence: HIGH -->
- external jobs admit against named resources under an ADR-156 lease (389d80352, 2eea3091f, 870b11149)
  <!-- src: docs/design/external-jobs.md:236 · confidence: HIGH -->
- the Board serves external jobs and cancels them from the UI (ce7af8336, 4ea042d80)
  <!-- src: docs/design/external-jobs.md:236 · confidence: HIGH -->
- feature verification records its receipt owner and refuses a second live pass (18803101a, 851af1c25)
  <!-- src: packages/app/src/services/feature-receipt-run-port.ts · confidence: MEDIUM -->
- `/sp:dev-job-continue` recovers a job stranded by an agent usage limit (dbb56d821)
  <!-- src: plugins/sp/commands/dev-job-continue.md:36 · confidence: HIGH -->
- session timelines read antigravity transcripts (2414d26bf)
  <!-- src: packages/app/src/services/history-board-service.ts:138 · confidence: HIGH -->
- `dev-find` selects its lens with `--lens`, defaulting to `next` (305b7b14f)
  <!-- src: docs/tasks5/1391_merge-the-dev-find-commands-into-dev-find-lens.md:32 · confidence: HIGH -->

### Fixed
- canary settlement reconstructs a missing baseline from the equal-duration pre-promotion window, a Tier-1 promotion keeps its proposal `evaluating` until settlement, and the aggregator hashes a redacted signature key (d250b6873, 8d2a0e9eb, 5db1cdbdc)
  <!-- src: packages/app/src/evolution/canary-watch.ts:158, packages/app/src/evolution/cross-project-aggregator.ts:336 · confidence: HIGH -->
- MCP `sp_feature_check` forwards the receipt run port, the task dirs and the severity overrides, so it can refuse missing completion evidence (82db78110)
  <!-- src: apps/server/src/modules/mcp/tools-feature.ts:164 · confidence: HIGH -->
- a holdout regression is forbidden and promotion cohorts are isolated, while eval JSON and dry-run quality evidence stay honest (7e8d37afb, e48bcf06a)
  <!-- src: packages/app/src/workflow/promotion-evaluation.ts:427, packages/app/src/workflow/pipeline-eval.ts:118 · confidence: HIGH -->
- a rescued retry settles deterministically, so a failed settlement cannot rewrite its retry status (c6723ce79, 4d0ae7c4f)
  <!-- src: packages/app/src/decision/decision-outcome.ts:22 · confidence: HIGH -->
- the composite verification timeout is shared, one watchdog owns the child process group, and a host receipt missing `expectFiles` names the resolved path (80f658656, 0c627f8a1, 91219ef26)
  <!-- src: packages/app/src/services/execution-policy.ts:13, packages/app/src/services/bounded-child-run.ts · confidence: MEDIUM -->
- typecheck runs incrementally with its cache in generated state, and a warm cache still rejects an imported type error (f91a758be, 4b14c21d7)
  <!-- src: tooling/typescript/base.json:14, apps/cli/tsconfig.json:4 · confidence: HIGH -->
- `job.await` outputs count as declared vars (c4073fa5f)
  <!-- src: packages/app/src/workflow/actions/job-await.ts:79 · confidence: HIGH -->
- the daemon holds its admission slot and shows queued jobs in progress, and a daemon-waited job resumes with an answer and a launch cwd (f6f1e4be4, 3de79f21e)
  <!-- src: packages/app/src/workflow/external-job-settle.ts:12, packages/app/src/workflow/external-job-store.ts · confidence: MEDIUM -->
- L3 scope delineation accepts title-case In/Out Scope sub-headings (2d1c0ae72)
  <!-- src: packages/config/src/finding-codes.ts · confidence: MEDIUM -->
- `spur projects stop` stays silent on success (b3cd4fb49)
  <!-- src: apps/cli/src/commands/projects.ts:541 · confidence: HIGH -->
- invalid `workflow evolution` flags exit 2, and capability preflight is skipped for a host executor or an unresolved var pin (aaa19a824, a9e9a9fb8)
  <!-- src: docs/04_DESIGN.md · confidence: MEDIUM -->
- the `.spur` bookkeeping filter narrows to runtime paths, so an ordinary file under `.spur` is no longer swallowed (6b12c9a47)
  <!-- src: packages/app/src/services/quality-gate.ts:825 · confidence: HIGH -->
- `externalJobs.resources` and `evolution.rsi` are mirrored in the committed JSON Schema, so config validation and replay follow the runtime (d6f37f546, b036af29e)
  <!-- src: packages/config/src/index.ts · confidence: MEDIUM -->

### Changed
- the default suite returns to serial and the full gate keeps its feature/batch boundary; no parallel speedup is claimed on this pin (55db45945)
  <!-- src: package.json:85 · confidence: HIGH -->
- test lanes: the manifest is regenerated and re-registered for the job.await, external-job, daemon-topology, warm-dispatch and turn-perf suites, warm adapter tests move to the heavy serial lane, and receipt tests stop spawning bun (d92b91d2b, 813487826, 00632711d, 3a65528b3, 1ebd429af, cf2d80f98, 02ea55df0)
  <!-- src: config/test-lanes.json:553 · confidence: HIGH -->
- `@gobing-ai/ts-*` moves to 0.8.9 for the lease primitive (9eb825aeb)
  <!-- src: package.json:39 · confidence: HIGH -->
- the eight H84 one-release command redirects are removed, so the retired spellings no longer resolve (c1ee648e0)
  <!-- src: docs/help/spur-cli-matrix.md · confidence: MEDIUM -->
- the autonomy glob helper is relocated and the tree is formatted after the I623 rebase (f0ab009c5, 95da30dbb)
  <!-- src: packages/app/src/evolution/autonomy-policy.ts:52 · confidence: LOW -->

### Other
- the RSI feature tree, its phase 2–4 scenarios and its eval satellite are authored and aligned with the code they land on, alongside the design note that lets a transport act as composition root (0453e4c8a, 494bf6fc6, e2231cc7d, 3431aef2b, e3c58c688)
  <!-- src: docs/design/rsi-cross-project-compounding-and-gepa.md:16 · confidence: HIGH -->
- ADR-154, ADR-155 and ADR-156 land with the external-jobs satellite, and the D93–D95 acceptance is rewritten for lease-based admission (16eac1975, c8b46cd08, c1a2af8e9, 90810f6aa)
  <!-- src: docs/design/external-jobs.md:236 · confidence: HIGH -->
- the D93–D95, I621 and gate/verify task records are filed, refined and closed with their verification evidence refreshed per batch (a5c46734e, 024532294, c53d1bc6d, b8da7dde1, e2856bfe2, c643cb9b8, 772f5669e, 848e8a203, 8cf128d51, 1c9cba213, 501a4fb07, b3e19c1bc, e1a41a9bf, b4c4446ed, c0e99adfe, 21779f529, 741b6a93a, 00f70c673, b8c7a741e)
  <!-- src: docs/tasks5/1322_task-pipeline-gate-efficiency-detached-execution-and-affecte.md:90 · confidence: HIGH -->
- feature statuses follow their batches: I62, I621, I622, I623 and I624 close, D93–D95 close, and G7, G71, G75, G76, K44, K45 and B811 move to verifying or done (167369fb9, a108387ea, 3ab165d06, 9dcb16f0d, a7416860e, a28714fc9, 0d8b9ea94, 8a42c8c32, 0ad66cb0c, 07ac7bd94, c9d7b86e0, 89fc5c12f)
  <!-- src: docs/features/INDEX.md:208 · confidence: HIGH -->
- session memory, wrap writes, plugin docs and review verdicts are recorded as each batch and feature ran (63f534ba1, 7a2719360, 33ff66814, 2fa33cff5, 5199d5479, edda0438a, f2c30558a, 44cba6b56, 8b28bbe58, b822d8584, 7c43bcad0, fe9bcb89b, 6ceb54e6c, 965e38291, f29de6bd7, 411f973e2, 498900b58, 4b380fcaf, 1a7ffb50a, 04e38473f, e60b9f72c, 2a05d5bf4, 64f007526, be2cc9722, 4808faaff)
  <!-- src: docs/tasks5/1504_investigate-sqlite-busy-during-gate-pre-check-despite-busy-t.md · confidence: MEDIUM -->
- warm-turn dispatch races are synchronized on output frames and given a real per-test budget, guard tests drive `/bin/sh` through `Bun.spawn`, the idea E2E budget rises to 240 s, and the evolution verb branches, `job.await` across a killed worker and the shared job.await fixture are covered (76493e4fd, 12b7dd56d, f5f541080, 91f064a2d, c0697d081, 787345359, f92417ec6, c6d15eb73, 23bd50bff)
  <!-- src: plugins/sp/tests/feature-verification-scope.test.ts:80 · confidence: HIGH -->

## [0.4.50] - 2026-11-27

### Added
- the `builder` verb set has a machine-readable consent table, and the CLI-surface parity suite asserts set equality against the live registration in both directions (c67b064d1)
  <!-- src: plugins/sp/tests/cli-surface-parity.test.ts:535, docs/design/harness-surface-governance.md:236 · confidence: HIGH -->
- root test files that spawn subprocesses are classified into a committed lane manifest the launcher reads, so that lane runs at the proven bound while everything else keeps full fan-out (7e93b90c5)
  <!-- src: packages/app/src/rules/test-lanes.ts:126 · confidence: HIGH -->
- the heavy gate's files are hand-classified into concurrent and serial lanes with declared shared resources, and `test:heavy` runs both phases under one registry and one Board seed (2830cb040, 3bb7d13fc)
  <!-- src: scripts/commands/run-tests.ts:291, packages/app/src/rules/test-lanes.ts:245 · confidence: HIGH -->
- `builder.scopeTestMap` declares corpus→test mappings, so a workflow-YAML, preset or manifest change selects the suites that guard it; a malformed `when` regex fails config load naming the entry (62fbd748a)
  <!-- src: packages/app/src/services/quality-gate.ts:659, packages/config/src/index.ts:1198 · confidence: HIGH -->
- an outbound A2A receipt reads its peer's dialog through the local gateway: same-gateway project members only, loopback, no redirect and no forwarded credential, answered as a remote-or-marker union (b2def3c6d)
  <!-- src: packages/app/src/services/a2a-remote-dialog.ts:38, packages/contracts/src/integrations.ts:330 · confidence: HIGH -->
- that remote half renders under the outbound arrow as an opt-in disclosure, with fixed copy for a peer outside this gateway (3051e7745)
  <!-- src: apps/web/src/modules/integrations/A2aSequence.tsx:621 · confidence: LOW -->
- `dsh` (deepseek) is an enrolled history source, so `spur history import --source deepseek` reads its `~/.dsh/sessions` transcripts (df4e654ca)
  <!-- src: packages/app/src/services/history-service.ts:460, packages/app/src/services/history-board-service.ts:151 · confidence: HIGH -->
- the History Board lists `dsh` with its own source row, filter id and monogram icon (a34e8000d)
  <!-- src: packages/app/src/services/history-board-service.ts:151, apps/web/src/modules/history/HistoryFilters.tsx:38 · confidence: HIGH -->
- `decision_logs` carries the served model — answer metadata reaches the row, the wire schema and the detail drawer, and stays NULL for a fallback, a rejection or a pre-0057 row (23768b4ea, 174635bfd)
  <!-- src: packages/app/src/decision/decision-log.ts:175, packages/domain/src/dao/decision-log-dao.ts:42 · confidence: HIGH -->

### Fixed
- action ambiguity is decided from the state's total same-kind row count, so a correct N-declared/N-recorded state no longer reads ambiguous from its second action on (4ea7dc21d)
  <!-- src: packages/app/src/workflow/progress-projection.ts:529 · confidence: HIGH -->
- a project-registry refusal during the remote dialog read degrades to the `unavailable` marker carrying its reason instead of breaking the receipt (9ac9542cb)
  <!-- src: packages/app/src/services/a2a-member-address.ts:77 · confidence: HIGH -->
- remote dialog bodies render a 280-character excerpt instead of the full message (0a512f45c)
  <!-- src: apps/web/src/modules/integrations/A2aSequence.tsx:611 · confidence: LOW -->
- MCP readiness prefers native dsh `insert` entries and still reads a valid flat loader array, so an operator profile in either shape reports ready (425e872c1)
  <!-- src: packages/app/src/services/agent-mcp-readiness.ts:66 · confidence: HIGH -->
- a first-pass-green gate no longer starves the review lane's remediate hop: the findings file is seeded from the review answer's `path:line` anchors, and `file.read.into-var` gains `missing: empty` for an artifact a lane may legitimately lack (b2c6abaf6)
  <!-- src: packages/app/src/workflow/actions/file-read-into-var.ts:63, config/workflows/task-pipeline.yaml:580 · confidence: HIGH -->
- the heavy exec-parallel test waits for the supervisor's ready event before SIGINT, so the interrupt lands on a live child instead of bun's default handler (422f5e9de)
  <!-- src: apps/cli/tests/commands/self/exec-parallel.heavy.test.ts:66 · confidence: HIGH -->
- `test-lanes --profile-heavy` defaults explicitly, keeping the argv parser exhaustive (1ff1c9672)
  <!-- src: scripts/commands/test-lanes.ts:191 · confidence: HIGH -->

### Changed
- the `@gobing-ai/ts-*` catalog moves to 0.8.8 and `@gobing-ai/superskill` to 0.3.48 (2ecf70625)
  <!-- src: package.json:32 · confidence: HIGH -->
- every test script passes `--timeout 20000`, and the light tier's `test-changed` binding passes the same flag instead of falling back to bun's 5000 ms default (aff051ea7, 542de0888)
  <!-- src: package.json:86, .spur/config.yaml:134 · confidence: HIGH -->
- the heavy suite builds the Board once per launcher run into a run-scoped seed and hands each caller a copy, so the build cost is paid once (e59f7d70a)
  <!-- src: apps/web/tests/test-helpers/board-build.ts:37 · confidence: HIGH -->
- `test-lanes --spawn-cost` records a file's wall time and the children it spawns by kind, so lane membership follows measured cost instead of a guess (b5f2816f0)
  <!-- src: scripts/commands/spawn-cost-preload.ts:42, scripts/commands/test-lanes.ts:95 · confidence: HIGH -->

### Other
- the lane plan records were reconciled with what landed, and 1460 was parked on its measured falsification (cad6ccfa1, 8be40e735, f0be44e6b)
- the 1464–1472 tasks were refined to ready depth and their fresh verification evidence recorded (4f7c90ec0, 367f425f9, d10baf94f, 1b21180fe, 25e94a36f, 3b5ed5a8a, 417f62e69, 0a82fd0c3, 2ecc1c9f6, 08de2c78c, 1f217f732)
- the two defects the knowledge-kit D9 batch exposed were filed and refined (3958ca838, de09af2a6)
- the 1459–1462 evidence was re-pointed at the verified tree and the test-lanes generator registered in the script-ownership report (7e4b2557d, e3b72cd7f, f5f691c4d)
- `--profile-heavy` and the dsh profile composition blocker were documented (f2fdcc354, 6827fc88f)
- the 1473 remediate-hop observation and receipt-path contract were recorded, and its foreign run-artifact citations qualified (e3855bf9c, 2ffc36807, 8259c5f87)
- 1463's stale dependency edge was dropped and its three-run heavy-lane receipt recorded (ab4916d64, ba80a9041)
- 1475's scope was narrowed to the measured top spawn-cost files, linked to H161, and its post-merge and durable merged-suite evidence recorded (b89b690dd, b253afea0, e1605d3ff, 13f81600e)
- the batch learnings and pitfalls for 1473/1474 and 1464–1472 were captured (84cbed761, 3ffa88412)
- test housekeeping: migration ids assert contiguity, dsh tool calls are attributed, the task action budget ratchet rises to 43, and the drawer test stubs fetch (3acc02ae6, 03bde06c1, 6c7fc408e, 64e541fd7, 9a06f43da)

## [0.4.49] - 2026-11-26

### Added
- a Board module declared `type: react` may name one project-relative built ESM bundle whose Web-Fetch handler serves `/api/modules/<id>/*` in the project's own server process, behind the host guard and CSRF; escapes, missing targets and out-of-root symlinks fail closed and a rebuilt bundle reloads by `mtimeMs` (63d226ecf)
  <!-- src: apps/server/src/modules/board/index.ts:121 · confidence: HIGH -->
- MCP readiness and the Integrations client-config renderer both cover `dsh`, reading and writing the profile-patch format at `~/.dsh/profiles/headless/cordis.patch.yml` (db93ebf2c)
  <!-- src: apps/web/src/modules/integrations/helpers.ts:203 · confidence: LOW -->

### Fixed
- `restart` and `restart-daemon` resolve the current project with `.` instead of a hardcoded checkout name, so both work in a renamed clone (27f9dd9b1)
  <!-- src: package.json:111 · confidence: HIGH -->
- the `no-env-files` rule skips `vendors/`, so a vendor clone's `.env.*.example` files no longer fail every gate (0769d3d9e)
  <!-- src: config/rules/structure/protected-files.yaml:75 · confidence: HIGH -->
- a failed integrations e2e keeps its scratch tree and logs and names the log path in the failure line, instead of deleting the only evidence (3a2cd35de)
  <!-- src: scripts/commands/integrations-e2e.ts:604 · confidence: HIGH -->
- the integrations e2e pins the A82 proof member to its stub executor and skips the operator's global config, so a real `pi` on PATH cannot win the drain (51baa0d5b, 9f93adc65)
  <!-- src: scripts/commands/integrations-e2e.ts:222 · confidence: HIGH -->
- the fleet perf receipt records only the host Pi provenance and drops the repository identity, since the repo pins no Pi (7082b7d44)
  <!-- src: scripts/commands/fleet-e2e.ts:1621 · confidence: HIGH -->

### Changed
- the commit-msg hook rewrites `Merge remote-tracking branch '…'` messages too, stripping `refs/remotes/` so a pull lands as `chore: merge <branch> into <branch>` (150eebb80)
  <!-- src: .lefthook.yml:28 · confidence: HIGH -->
- the `@gobing-ai/ts-*` catalog moves to 0.8.5, and `test:heavy` ignores `vendors/` + `drizzle/` and runs the browser suite in its own pass (83b667c4a)
  <!-- src: package.json:86 · confidence: HIGH -->
- the unused `@earendil-works/pi-coding-agent` dev pin is dropped (5cbe6f804)
  <!-- src: package.json · confidence: MEDIUM -->

### Other
- the dsh features were re-id to B81/B811/E11 and ready-refine tasks 1456–1458 (9ef8522bf)
- the B81 evidence anchors were refreshed from the feature-lifecycle run (2b31e0222)
- the B81 wrap-up learnings and feature close-out writes were recorded (18bb02ae1)
- DeepSeek Harness was planned as a wrapped coding agent (d98df99d8)
- ADR and shipped config templates state the dsh executor's default (bae75d7e4)
- the design record states a dispatched dsh run never commits from a worktree (3f847af93)
- the A84 module backend API handlers were planned as an A8 child (118d9b41b)
- task 1455's record was closed out and A84 marked verifying (bc33645f1, d87ae6522)
- the A84 module API evidence was re-recorded from re-run checks (beff4e306)
- `origin/main` was merged with the restart-script fix (e56285daa)

## [0.4.48] - 2026-11-25

### Added
- the Integrations module surfaces a config-load diagnostic, per-agent client config in each agent's own native format, and MCP readiness for every supported agent (8863e5fe3)
  <!-- src: apps/server/src/modules/integrations/handlers.ts:267 · confidence: HIGH -->
- queue jobs are named from their payload and durations render to three decimals (f41cbf83c)
  <!-- src: apps/web/src/modules/observability/JobsTab.tsx:22 · confidence: HIGH -->
- queue jobs can be filtered by the declared schedule selection (bfdd4623c)
  <!-- src: apps/web/src/modules/observability/JobsTab.tsx:123 · confidence: HIGH -->
- the tasks shell hides the tab strip while only one view exists (0bbc99fc4)
  <!-- src: apps/web/src/modules/task-kanban/TasksShell.tsx:178 · confidence: HIGH -->

### Fixed
- a `project` + `member` + `authEnv` row in `agent.fleet.members` passes the config's JSON Schema as well as Zod, so the peer no longer fails every command (6078dc8ab)
  <!-- src: apps/cli/schemas/spur-config.schema.json:240 · confidence: HIGH -->
- the Board schema-checks the integrations status and names a stale project server instead of failing inside a helper (dc0e8eb20)
  <!-- src: apps/web/src/modules/integrations/useIntegrations.ts:139 · confidence: LOW -->
- default discovery scans OpenClaw transcripts under `.openclaw/agents`, so `logs/config-audit.jsonl` no longer degrades the fan-out (098b5624a)
  <!-- src: packages/app/src/services/history-service.ts:475 · confidence: HIGH -->
- `history import` prints up to three parse and validation error samples per degraded source (81083bb6f)
  <!-- src: apps/cli/src/commands/history/import.ts:232 · confidence: HIGH -->
- MCP readiness reads the OpenClaw entry from `~/.openclaw/openclaw.json`, the file its own CLI writes (de3b70ebf)
  <!-- src: packages/app/src/services/agent-mcp-readiness.ts:146 · confidence: HIGH -->
- gateway port resolution falls back to the configured port before the forwarded loopback host (7287e3df0)
  <!-- src: apps/server/src/modules/integrations/handlers.ts:92 · confidence: HIGH -->

### Changed
- **BREAKING:** one `server.mcp` switch, token and unauthenticated policy drive the gateway root `/mcp` as well as each project endpoint; the `server.gateway.mcp` block and its two env vars are removed and a legacy block is dropped by the schema (841a7005d)
  <!-- src: docs/00_ADR.md:2982 · confidence: HIGH -->
- the stdio bridge resolves one bearer token, and `resolveGatewayMcpUrl` returns the URL alone (fd9260cc1)
  <!-- src: apps/cli/src/commands/mcp.ts:214 · confidence: HIGH -->

### Other
- a project can declare the ts-libs coder as an outbound A2A peer (33fc59677)
  <!-- src: .spur/config.yaml:193 · confidence: HIGH -->
- `restart-daemon` stops the project server so the gateway starts the current build (6ef6ee693)
  <!-- src: package.json:112 · confidence: HIGH -->
- the jobs-tab test compares row lookups to null explicitly (eaa6a50f5)
- task 1449's evidence tables were refreshed after a re-run (b0b1374b6)
- the 1449 wrap-up learnings were recorded in project memory (d64cd4bb1)
- task 1449 was added for the A82 MCP polish (b1d502eca)

## [0.4.47] - 2026-11-24

### Added
- `spur feature verify` reuses a full-gate `PASS` receipt on the exact same git tree, so an unchanged tree no longer pays a second full gate (6af47d8d9)
  <!-- src: packages/app/src/workflow/feature-verification-run.ts:304 · confidence: HIGH -->
- `spur workflow run` and `continue` accept `--no-summary` to skip writing the terminal execution summary (81626e4da)
  <!-- src: apps/cli/src/commands/workflow/run.ts:378 · confidence: HIGH -->
- a project can expose downstream CLI tools to MCP through `plugins/<namespace>/mcp-tools.yaml`, with built-in and workflow tool names reserved and typed workflow params (fc315c9fc)
  <!-- src: packages/app/src/services/mcp-workflow-tools.ts:275 · confidence: HIGH -->
- a workflow that reaches a terminal state writes its run summary, so `run` and `continue` share one close-summary path (d337d88a9)
  <!-- src: packages/app/src/workflow/run-summary-render.ts:165 · confidence: HIGH -->
- the built-in MCP tool catalog covers the manifest, task and workflow surfaces and every tool call is observable (1b24bb6f3)
  <!-- src: apps/server/src/modules/mcp/index.ts:33 · confidence: HIGH -->
- the gateway root serves a self-contained Spur favicon at `/favicon.svg` (93198b650)
  <!-- src: packages/app/src/services/project-gateway-html.ts:210 · confidence: HIGH -->
- the project switcher no longer calls start or probes liveness; every entry navigates directly to its URL (517e7906b)
  <!-- src: apps/web/src/components/ProjectSwitcher.tsx:41 · confidence: HIGH -->
- MCP and A2A read their enablement, auth and exposure from project config instead of flags alone (2dab80022)
  <!-- src: apps/cli/schemas/spur-config.schema.json:526 · confidence: HIGH -->
- the tunnel host allowlist is baked into the gateway daemon plist, so allowed hostnames survive a reinstall (982a67240)
  <!-- src: packages/app/src/services/gateway-daemon.ts:108 · confidence: HIGH -->

### Fixed
- a project without a namespace skips the shared manifest tool layer instead of refusing every exposure as `no-namespace` (0badc7ee4)
  <!-- src: packages/app/src/services/mcp-workflow-tools.ts:291 · confidence: HIGH -->
- persisting a worktree copies run-directory subdirectories, not only its top-level files (9885c6161)
  <!-- src: packages/app/src/services/worktree-persist.ts:294 · confidence: HIGH -->
- terminal close summaries write the receipt and render through one shared path, so a paused or failed run no longer reports a half-written summary (dfb82d3cd)
  <!-- src: apps/cli/src/commands/workflow/shared.ts:221 · confidence: HIGH -->
- only done and failed runs close, and they close in the launch project rather than the current directory (433e6d71f)
  <!-- src: apps/cli/src/commands/workflow/run.ts:595 · confidence: HIGH -->
- `spur mcp` reads project config through the threaded loader, so a nested or worktree project no longer serves another project's tools (890cbc9f8)
  <!-- src: apps/cli/src/commands/mcp.ts:5 · confidence: HIGH -->
- the three-pane Designs, Features and Plans shells keep full width inside `ModuleShell` (45ca69da7)
  <!-- src: apps/web/src/modules/designs/index.tsx:5 · confidence: HIGH -->
- the host probe caps each agent binary at 2500 ms, so a wedged binary cannot hang `spur agent doctor-hosts` (dd34fd708)
  <!-- src: packages/app/src/agent/host-probe.ts:38 · confidence: HIGH -->

### Changed
- the light gate tier no longer runs the workspace-wide coverage scan, which stays on the full gate (662092b31)
  <!-- src: packages/app/src/services/quality-gate.ts:280 · confidence: HIGH -->
- `listRunDirFiles` is hoisted above its caller in the worktree persister, with no behavior change (19368bbc5)
  <!-- src: packages/app/src/services/worktree-persist.ts:88 · confidence: HIGH -->

### Other
- assert removing an unregistered project returns false (32f04650c)
- unset an ambient `SPUR_GATEWAY_PORT` in the test setup (876785a5d)
- drop the duplicated pause-summary case from the host pause suite (bce557609)
- close out the 1447/1448 run (07f0ac995)
- merge the 1447/1448 run (fb9ba17d3)
- re-verify 1143, 1144 and 1146 and file 1448 (914bb4a3f)
- advance B92 to verifying after 1445 and 1446 landed (b3ce2bc58)
- cover the serve debug-stack and tolerant-config paths (949e38231)
- merge the 1445/1446 tool-catalog run (752ef5829)
- close out the 1445/1446 run (4c7eda68b)
- file the 1447 downstream-tool manifest task (1aa43b1ca)
- read the split MCP modules in the tool-map parity test (976d56ae8)

## [0.4.46] - 2026-11-23

### Fixed
- a gateway re-install waits for launchd to finish unloading the LaunchAgent before bootstrapping it and retries once, so changing the port no longer fails with `5: Input/output error`, and a failed update restores the previous plist instead of deleting a running agent (5875ab19c)
  <!-- src: packages/app/src/services/gateway-daemon.ts:176, packages/app/src/services/gateway-daemon.ts:226, packages/app/src/services/gateway-daemon.ts:238 · confidence: HIGH -->

## [0.4.45] - 2026-11-23

### Fixed
- every local project's public URL is now its gateway route — `spur projects list`/`start`, agent supervisor APIs, the MCP bridge, the Board switcher, Integrations and A2A resolve `http://<gateway-host>:<gateway.port>/<prefix>` independent of gateway liveness, same-path local and remote entries stay distinct, and direct-root requests return absolute canonical URLs while forwarded origins are preserved (3e641f1ad)
  <!-- src: packages/config/src/projects.ts:76, apps/web/src/components/ProjectSwitcher.tsx:60, apps/server/src/modules/health/index.ts:471, apps/cli/src/commands/mcp.ts:152 · confidence: HIGH -->
- local server startup ignores a same-path remote registry entry when refusing a duplicate server, so a remote routing hint answering on loopback no longer blocks the gateway-spawned serve (8217b2593)
  <!-- src: packages/app/src/services/project-start.ts:357 · confidence: HIGH -->

### Other
- add the gateway URL migration and follow-up task records (5bb841fa4)
- record the canonical URL contract in ADR-151, the architecture notes and the gateway design satellite (8ba1ee762)

## [0.4.44] - 2026-11-22

### Added
- the Integrations module's telemetry and inspection wave (1438-1442): MCP namespace provenance and exposure findings, per-tool protocol telemetry with `mcp`/`a2a`/`auth` prefix colours, an A2A card inspector with per-receipt remote refs, outbound credential state and exact-run Trace links, transport badges in Settings and Processes, and a gateway root page carrying MCP state, routing counters and discovery diagnostics (8e9bc8c05)
  <!-- src: apps/web/src/modules/integrations/McpTab.tsx:57, packages/app/src/services/integrations-service.ts:165, apps/web/src/modules/integrations/A2aTab.tsx:37, apps/web/src/modules/settings/AgentsView.tsx:1090, packages/app/src/services/project-gateway.ts:614 · confidence: LOW -->

### Fixed
- `inbox.requests` accepts `scope: all`, so a non-orchestrator A2A task and an outbound receipt reach the Integrations feed, and the web hook keeps the server's `error` detail when events or history fail (5316a79e2)
  <!-- src: packages/contracts/src/inbox.ts:146, apps/server/src/modules/inbox/handlers.ts:250 · confidence: HIGH -->
- the Integrations header reads `/api/health` tolerantly and names the served build version and uptime, so a stale server behind a fresh `dist/web` stops being an opaque status error (d8769bbee)
  <!-- src: apps/web/src/modules/integrations/useIntegrations.ts:84, apps/web/src/modules/integrations/helpers.ts:253 · confidence: LOW -->
- a `?tab=system-events&eventName=…` deep link seeds the event-name filter even without a `runId`, so a trace link from Integrations lands on the filtered feed (42da95279)
  <!-- src: apps/web/src/modules/observability/SystemEventsTab.tsx:572 · confidence: HIGH -->
- inbox and system-event deep links go through `withBase` and stay inside the gateway prefix, and the empty state counts gateway MCP and A2A outbound members before declaring every surface off (a19639d83)
  <!-- src: apps/web/src/modules/integrations/helpers.ts:182, apps/web/src/modules/integrations/helpers.ts:187, apps/web/src/modules/integrations/helpers.ts:236 · confidence: LOW -->
- behind a TLS proxy the caller base URL honours `x-forwarded-proto` instead of falling back to `http`, and a disabled fleet member's card URL renders as text rather than a link that answers 404 (2100e6358)
  <!-- src: packages/app/src/services/integrations-service.ts:135, apps/web/src/modules/integrations/A2aConfigDrawer.tsx:228 · confidence: LOW -->
- an A2A cancel answers the task with `metadata.runStopped`, the card inspector fetches under the current Board mount with credentials omitted and redirects refused, and gateway MCP discovery reuses the one project listing so the root snapshot and the routing table agree (b1feb3203)
  <!-- src: apps/server/src/modules/a2a/projection.ts:49, apps/web/src/modules/integrations/A2aTab.tsx:37, packages/app/src/services/project-gateway.ts:988 · confidence: LOW -->
- the pipeline's `escalate` hop reads the operator question through the `options.path` key its action declares, so an implement escalation pauses on the question instead of failing the run with `file.read.into-var: path is required` (b4493ae83)
  <!-- src: config/workflows/task-pipeline.yaml:390 · confidence: HIGH -->

### Changed
- the Integrations E2E writes its receipt and Summary screenshots under `.spur/run/integrations-proof/`, with the tracked copies in `docs/reports/` refreshed by an explicit command instead of by every run (2d8c162e5)
  <!-- src: docs/design/integrations-module.md:184 · confidence: HIGH -->

### Other
- close the A82 integrations module feature after the 1438-1442 batch (b71810169)
- refine the A82 integration follow-ups to ready (3cf930c3a)
- sync the Integrations, inbox-scope and run-link satellites with 1437 (a51fe3ab2)
- close 1437 with the review verdict and Testing evidence (a5b53030f)
- close the integrations fix handoff and file the G1-G5 follow-ups (96d4905d4)
- record the A82 integrations fix handoff (9326e1a38)

## [0.4.43] - 2026-11-22

### Added
- an idea run files every deferred follow-up as a feature and records the ledger, so discovery findings stop vanishing between planning and delivery (042b8a5a3)
  <!-- src: config/workflows/idea-pipeline.yaml:182 · confidence: HIGH -->
- a fail-closed follow-up-ledger completeness check in the idea handoff, so a dangling inventory id blocks the run instead of shipping silently (1b9070769)
  <!-- src: packages/app/src/workflow/idea-handoff.ts:123 · confidence: HIGH -->
- the Integrations Board module: an always-mounted status contract over the MCP and A2A surfaces, publicity and annotation fixes in both protocols, and an E2E proof with a repeatable receipt (9bb759349)
  <!-- src: packages/contracts/src/integrations.ts:219, apps/server/src/modules/integrations/handlers.ts:88 · confidence: HIGH -->
- an explicit MCP protocol-revision policy (accepted = any revision at or above `2026-07-28`; pre-2.0 only through `spur mcp`) and a real-agent interop harness that records what the proxy saw, per agent and transport (a765decc2)
  <!-- src: apps/server/src/modules/mcp/protocol.ts:134, scripts/commands/mcp-agent-interop.ts:616 · confidence: HIGH -->
- every built-in Board module renders through one module kit — shared shell, header, tabs with badge and roving arrow keys, and a single icon table keyed by module id — with a browser proof per module (c7b8f3556)
  <!-- src: apps/web/src/components/module-kit/ModuleTabs.tsx:11, apps/web/src/components/ModuleIcon.tsx:45 · confidence: HIGH -->
- interop rows carry the requested revision, the tool called, its count, the outcome and a timestamp, and agent output passes through the shared redaction and bounding helpers; the harness has its own suite (e81a0261e)
  <!-- src: scripts/commands/mcp-agent-interop.ts:42, scripts/commands/mcp-agent-interop.ts:27 · confidence: HIGH -->

### Fixed
- adopt the typed `ts-ai-decision` 0.8.4 build so the decision maker stops failing every call with a body-reuse error (6b4db06b4)
  <!-- src: package.json:33 · confidence: HIGH -->
- the decision-maker verification records the rebuilt installed bundle and an isolated-database run instead of the earlier diagnosis counts (1d9cc2c69)
  <!-- src: config/config.global.yaml:169 · confidence: HIGH -->
- keep project-switcher registry warnings readable: the panel scrolls and wraps long paths (288fd4db4)
  <!-- src: apps/web/src/components/ProjectSwitcher.tsx:443 · confidence: HIGH -->
- A2A lane tasks report the branch their worktree recorded, the gateway health block carries MCP enablement, and MCP argument validation is one `invalid_arguments` class (495d1b8f7)
  <!-- src: apps/server/src/modules/a2a/index.ts:144, apps/server/src/gateway.ts:93 · confidence: HIGH -->
- stop the health module double-reporting a duplicate project path as both a suspect and a finding (bff78aef5)
  <!-- src: apps/server/src/modules/health/index.ts:467 · confidence: HIGH -->
- align the migrated Board shells: tabpanel wiring, a full-bleed task board, the loading state inside the shell, and `integrations` resolving to its own vector icon (c9614c38c)
  <!-- src: apps/web/src/components/module-kit/ModuleTabs.tsx:76, apps/web/src/components/ModuleIcon.tsx:45 · confidence: HIGH -->
- the integrations E2E accepts a receipt path, so an automated verification run stops rewriting its own tracked inputs (f0c966912)
  <!-- src: scripts/commands/integrations-e2e.ts:235 · confidence: HIGH -->
- a resolvable follow-up must be the feature that was asked for: the handoff reads the id back from `feature show` instead of trusting its exit code (f3d310a9a)
  <!-- src: packages/app/src/workflow/idea-handoff.ts:267 · confidence: HIGH -->
- the A82, A83 and B93 acceptance criteria are gherkin-only, so the strict feature check no longer reads the R checklist or out-of-order steps as defects (01e05a516)
- the A82 acceptance criteria split their When-after-Then steps without renaming a scenario (5496a4350)
- the B93 acceptance criteria drop the bare `Or`, the When-after-Then and the orphan Then step (c350c0e00)

### Other
- a heavy E2E proves an idea run files follow-ups and discovery findings and leaves a receipt (cbf6d6b07)
  <!-- src: apps/cli/tests/workflow/idea-followup-ledger-e2e.heavy.test.ts:192 · confidence: HIGH -->
- the board-maturity browser proof captures the 375px document panes and publishes its artifacts deliberately (c2d4995aa)
  <!-- src: apps/web/tests/modules/board-maturity-browser.heavy.test.ts:235 · confidence: HIGH -->
- the A2A and MCP E2E keep their serve roots out of the operator's project registry (bab5a8c89)
- the 1436 decision records are re-verified against a fresh live typesafe run (92afd8581)
- the 1436 installed-binary proof is recorded on the main tree (f47378592)
- the interop receipt and the script-ownership report are regenerated (cb8ba930d)
- the 1436 verification artifacts are refreshed (20a869149)
- the idea-pipeline prompt budgets are tightened under `agent-run-chars` (1596fd32c)
- `InvalidArgumentsError` gains the TSDoc the repo-wide post-check requires (ee0d9b459)
- the adoption matrix and the B93 records follow the refreshed interop receipt (a81c6ac50)
- the A83 task records carry their verification evidence (0179c8ac3)
- A83 closes and A82 moves to verifying, with the drift deferrals in Notes (bd39418be)
- I15 and the 1434-1436 records carry their verification evidence (835c69814)
- the typesafe catalog claims for 0.8.4 are corrected (75a007840)
- the integrations, board-maturity and MCP interop features are filed (7a1e70f48)
- A82 moves to verifying after its five-task batch (8a6ca5a1b)
- tasks for the three features are filed (cccd3cb5d)
- the I15 acceptance criteria drop the checklist duplication the BDD validator rejects (df91656b5)

## [0.4.41] - 2026-11-20

### Added
- classify a lapsed provider plan as executor unavailability so the run trips its breaker and fails over instead of retrying the same executor (bd570c8b1)
  <!-- src: packages/app/src/services/failure-classification.ts:216, packages/app/src/services/agent-run-executor.ts:953 · confidence: HIGH -->
- report executors whose provider the usage source never reports, on `spur agent usage` and in the `agent doctor` usage line (bd570c8b1)
  <!-- src: packages/app/src/services/agent-usage-producer.ts:336, apps/cli/src/commands/agent/usage.ts:146, packages/app/src/services/agent-doctor-report.ts:465 · confidence: HIGH -->
- record the elected executor and model and the ladder failover in the history-anatomy provenance, and stamp them into the finished report (bd570c8b1)
  <!-- src: packages/app/src/services/workflow-trace-projection.ts:158, packages/app/src/services/history-anatomy.ts:1136 · confidence: HIGH -->

### Fixed
- pass `--no-logo` to the nested spur calls in the history-anatomy workflow (43348f29b)
  <!-- src: config/workflows/history-anatomy.yaml:115 · confidence: HIGH -->
- catalog `workflow.action.output` as a diagnostic metadata-only event (5a3ef425c)
  <!-- src: packages/app/src/services/event-names.ts:410 · confidence: HIGH -->
- key `anatomy-assert-clean` by the fixed-column porcelain path so a staged/unstaged flip is not a new write, and honor the `--expect <path>` spelling the workflow passes (ccb42c32c)
  <!-- src: packages/app/src/services/history-anatomy.ts:1237, packages/app/src/services/history-anatomy-cli.ts:132 · confidence: HIGH -->
- never stamp an `undefined` executor identity when a probe carries no `executorProfile` (70502a0fb)
  <!-- src: packages/app/src/services/history-anatomy.ts:1164 · confidence: HIGH -->

## [0.4.40] - 2026-11-20

### Added
- move plugin, laya-worker, board-type and migration-SQL staging behind `spur builder` verbs so a downstream checkout packages its own artifacts (50ef01cb1)
  <!-- src: apps/cli/src/commands/builder/build.ts:105 · confidence: HIGH -->
- compile a downstream entry with `build-binaries --entry`, keep `verify-pack` archive-generic, and merge the link and dependency-drift checks into one `check-deps` scoped by `builder.dependencyScope` (792ee5146)
  <!-- src: packages/config/src/index.ts:1201 · confidence: HIGH -->
- ship the shim ledger and coverage provenance as `rule check-shims`, `check-coverage-cert` and `certify-coverage`, with two shipped presets reaching them through the exit-code evaluator (32383c037)
  <!-- src: apps/cli/src/commands/rule/check-shims.ts:15 · confidence: HIGH -->
- add `workflow eval` and `promote-check|evaluate|resolve` over the app layer, with the eval fixture catalog in the bundled templates (8d286a317)
  <!-- src: apps/cli/src/commands/workflow/eval.ts:23 · confidence: HIGH -->
- run `builder.actions.<name>` parallel entries under one process-group supervisor with a single bounded shutdown (7b502395b)
  <!-- src: packages/app/src/services/parallel-supervisor.ts:58 · confidence: HIGH -->
- ship `agent doctor-hosts` to probe each installed host binary and write the host-capability report (b91e54c83)
  <!-- src: apps/cli/src/commands/agent/doctor-hosts.ts:31 · confidence: HIGH -->
- guard the shipped surface with a repo-wide scan for repository-only references and pin the 13 A94 verbs as leaves (a52c7828e)
  <!-- src: repo-wide-tests/a94-shipped-surface.test.ts:100 · confidence: HIGH -->

### Fixed
- let the installed MCP entry discover and call project tools by translating the legacy stdio lifecycle in the bridge while the gateway keeps the project credential separate (397a84f7c)
  <!-- src: apps/cli/src/commands/mcp.ts:77 · confidence: HIGH -->
- own the inbox transaction bracket on the synchronous `bun:sqlite` client after `DbAdapter.transaction` was removed (f5999470b)
  <!-- src: packages/domain/src/dao/inbox-dao.ts:233 · confidence: HIGH -->

### Changed
- take ts-runtime 0.8.1 so `@gobing-ai/spur/schemas/*.json` references resolve from the host package when the CLI is installed outside the project tree (14a60bebd)
  <!-- src: package.json:44 · confidence: HIGH -->
- upgrade the external dependency set to the current catalog versions (2095a9241)
  <!-- src: bun.lock · confidence: MEDIUM -->

### Other
- add the A94 downstream-use inventory that tracks each `scripts/` candidate by the downstream use it earns (d2cf837be)
- plan the A94 downstream-usable tooling absorption (a0520a6fc)
- re-scope 1414 to the host probe after the coverage ceiling (81e7b13ec)
- format the merged test surface (4cd62e8b0)
- repoint the changelog anchors at the moved A94 modules (95ba4b96a)
- record A94 at verifying once every linked task closed (1e54ba566)

## [0.4.39] - 2026-11-19

### Added
- namespace the harness MCP tools behind the project prefix and expose opted-in workflows as tools (6fd0a41de)
  <!-- src: apps/server/src/modules/mcp/index.ts:261 · confidence: HIGH -->
- extract one shared bearer guard for the MCP and A2A surfaces (6751ec767)
  <!-- src: apps/server/src/middleware/bearer-guard.ts:58 · confidence: HIGH -->
- emit `mcp.tool.called`, resource and `auth.denied` protocol events from the embedded server (8f96e99fd)
  <!-- src: apps/server/src/modules/mcp/index.ts:292 · confidence: HIGH -->
- emit A2A message intake and cancellation events (336424ee8)
  <!-- src: apps/server/src/modules/a2a/index.ts:249 · confidence: HIGH -->
- add protocol tool usage to the history-anatomy report (11eed7047)
  <!-- src: packages/domain/src/analytics/protocol-usage.ts:136 · confidence: HIGH -->
- flag failing and unused surfaces for spur-doctor (04f528e9a)
  <!-- src: packages/domain/src/analytics/surface-usage.ts:59 · confidence: HIGH -->
- cluster repeated `(tool, errorCode)` failures as rule-scan candidates (34b197503)
  <!-- src: packages/domain/src/analytics/protocol-usage.ts:215 · confidence: HIGH -->
- log gateway events as capped JSONL and count them in `spur self status` (b42293027)
  <!-- src: packages/app/src/services/gateway-event-log.ts:20 · confidence: HIGH -->
- address A2A members by project, refresh coordination receipts, and ship the delegation workflows (b77a9e546)
  <!-- src: apps/cli/src/commands/agent/shared.ts:557 · confidence: HIGH -->
- add `--all-projects` to the daily history view so one call reports every registered project (f75cf06a8)
  <!-- src: apps/cli/src/commands/history/summary.ts:26 · confidence: HIGH -->
- relay foreign-process ledger rows onto the server bus (cc9b160bb)
  <!-- src: apps/server/src/context.ts:308 · confidence: HIGH -->
- host an MCP endpoint at the gateway root, guarded by its own bearer token (a92332d74)
  <!-- src: apps/server/src/gateway.ts:68 · confidence: HIGH -->
- aggregate MCP tools across registered projects and route calls by project prefix (dc24d4f71)
  <!-- src: apps/server/src/gateway.ts:102 · confidence: HIGH -->
- add guarded corpus write tools to the MCP server (43cd1738e)
  <!-- src: apps/server/src/modules/mcp/tools-task.ts:199 · confidence: HIGH -->
- point every agent's gateway MCP entry at the served URL at install time (1d573718f)
  <!-- src: apps/cli/src/commands/mcp.ts:103 · confidence: HIGH -->
- reuse a feature's verification PASS on an unchanged tree instead of re-running the repo-wide pass (f24538574)
  <!-- src: packages/app/src/workflow/feature-verification-receipt.ts:564 · confidence: HIGH -->
- register the gemini and openai hosted decision makers (3c39f9a2e)
  <!-- src: docs/design/decision-catalog.md:263 · confidence: HIGH -->
- fold the `*all` batch commands into `--all` and the `dev-find-*` lenses into `dev-find` (c97616bef)
  <!-- src: docs/design/dev-command-argument-contract.md:115 · confidence: HIGH -->

### Fixed
- keep protocol events and `auth.denied` refusals working after the tool rename (bedff0916)
  <!-- src: apps/server/src/modules/mcp/index.ts:441 · confidence: HIGH -->
- spell the batch schedule `--schedule` on every live surface (a4230c256)
  <!-- src: plugins/sp/commands/dev-run.md:21 · confidence: HIGH -->
- return the created task path from `sp_task_create` and stop the MCP e2e leaking corpus files (5214733ac)
  <!-- src: apps/server/src/modules/mcp/tools-task.ts:199 · confidence: HIGH -->
- resolve every tasks folder so one directory has one spelling (ce64f1154)
  <!-- src: packages/app/src/services/task-locator.ts:72 · confidence: HIGH -->
- anchor served planning folders to the project root so a foreign working directory cannot redirect corpus writes (158fa8203)
  <!-- src: apps/server/src/context.ts:439 · confidence: HIGH -->

### Changed
- resolve boot-free CLI dispatch from registered routes instead of a hand-maintained list (e6358d6c9)
  <!-- src: apps/cli/src/boot-free-route.ts:3 · confidence: HIGH -->
- share gateway and project workflow discovery instead of duplicating it (e5514fd20)
  <!-- src: apps/cli/src/commands/self/serve.ts:64 · confidence: HIGH -->
- aggregate daily project event counts in the ledger query rather than in the caller (3c27a2e86)
  <!-- src: apps/server/src/modules/events/index.ts:405 · confidence: HIGH -->
- prove test deadlines by their own report and by cross-process ordering instead of wall-clock budgets (c3a3d9127)
  <!-- src: apps/cli/tests/commands/self/status.test.ts:342 · confidence: HIGH -->
- move the batch perf measurement into the heavy lane (77857a25c)
  <!-- src: scripts/commands/fleet-e2e-batch-perf.heavy.test.ts:4 · confidence: HIGH -->
- keep the MCP e2e's guarded corpus writes inside its scratch root (670f01f83)
  <!-- src: apps/server/tests/mcp-e2e.test.ts:45 · confidence: HIGH -->
- stop the MCP e2e from writing into the repository corpus and drop its leaked fixtures (cc96eee15)
  <!-- src: apps/server/tests/mcp-e2e.test.ts:44 · confidence: HIGH -->
- drop the unused context handle from the MCP e2e (69dd1a80f)
  <!-- src: apps/server/tests/mcp-e2e.test.ts:640 · confidence: HIGH -->
- prove protocol events render in the Board's system-events view (a06403089)
  <!-- src: apps/server/tests/modules/events/history.test.ts:469 · confidence: HIGH -->
- bump the `@gobing-ai/ts-*` catalog to 0.8.0 (fc8401af4)
  <!-- src: package.json:39 · confidence: HIGH -->
- document the MCP command name (7e74fbce1)
- make agent guidance MCP-first with a CLI fallback (0f28e7ca9)
- add the per-agent MCP adoption matrix (d67a2dea8)

### Removed
- remove the deprecated `spur self daemon` alias (0bea11fe6)
  <!-- src: README.md:177 · confidence: HIGH -->
- remove the hidden legacy top-level nouns and migrate every caller to `spur self <verb>` (97b8832ef)
  <!-- src: apps/cli/README.md:101 · confidence: HIGH -->
- retire the fleet legacy member-id fallback guard, leaving one id derivation (667808d0e)
  <!-- src: packages/config/src/index.ts:481 · confidence: HIGH -->

### Other
- plan the protocol-surfaces roadmap features and tasks (1375-1404) (094cc529c)
- file the usage-driven surface reduction report (1403) (4a5c6a7b1)
- record that no surface cut is approved to apply (1404) (505d8a04d)
- record the delegation workflow e2e script's ownership (1397) (e73b5a938)
- mark the adoption matrix AC docs-only (1393) (b5f1421d1)
- mark H85 active and close task 1403 (eb21129e3)
- refresh evidence paths in the MCP and protocol task records (8001601af)
- normalize evidence citations to repo-root-relative paths (a34d7d45f)
- update the task records after refinement (45241188e)
- update the task records after refinement (fbbabe6bb)
- sync shipped gateway, daemon and fleet feature statuses (0b6df7d97)
- mark features done once all their tasks closed (27022cf93)
- mark J94 done once all its tasks closed (64a75f7d3)
- clean up the current project registry entries (4623f7fc0)
- repoint changelog anchors to the moved self commands (1388) (39913313d)
- add the 0.4.38 release notes (3d83bb3a6)

## [0.4.38] - 2026-11-17

### Added
- embed an MCP 2.0+ server behind the gateway's `/<prefix>/mcp` route with a bearer-only `server.mcp` config block, and bridge it to stdio-only clients via `spur mcp` (05279a162)
  <!-- src: packages/config/src/index.ts:1369 · confidence: HIGH -->
- host the gateway daemon lifecycle as flat `spur self daemon install | uninstall | status` verbs (2b3df0cfd)
  <!-- src: apps/cli/src/commands/self/shared.ts:73 · confidence: HIGH -->
- derive project prefixes and registry route findings from `projects.json` instead of per-project config (9e2f34dd7)
  <!-- src: packages/config/src/projects.ts:142 · confidence: HIGH -->
- link the gateway project switcher from the Board sidebar footer (6b174bfcc)
  <!-- src: apps/web/src/components/LeftSidebar.tsx:118 · confidence: HIGH -->

### Fixed
- refuse `.` and `..` segments in `spur://` resource uris (6ef7a7f20)
  <!-- src: apps/server/src/modules/mcp/index.ts:355 · confidence: HIGH -->
- treat an IPv6-only port listener as in-use so a fresh start no longer dials the other process (8524f4ec3)
  <!-- src: packages/app/src/services/project-process.ts:264 · confidence: HIGH -->
- degrade a failed status daemon probe to an omitted line instead of failing `spur status` (e4b4445dd)
  <!-- src: apps/cli/src/commands/self/shared.ts:60 · confidence: HIGH -->
- cover the darwin-only daemon branches with host-independent tests so Linux CI meets the coverage gate (78a95e6ed)
  <!-- src: apps/cli/tests/commands/self/shared.test.ts:154 · confidence: HIGH -->
- build the projects-prefix ephemeral fixtures under `tmpdir()` so Linux runners can create them (2f9a87bdc)
  <!-- src: apps/cli/tests/commands/projects-prefix.test.ts:214 · confidence: HIGH -->

### Other
- bump packages to 0.4.38 (ac2b7e603)
- record the B9 embedded MCP server feature as done with verify receipts (4e6b82300)
- record B9 batch learnings and close-out metrics (8895f423e)
- land the B9 worktree with close-out writes (8c1ccd65d)
- refine the B9 MCP 2.0 tasks 1370-1374 (d0ebf80ae)
- plan the embedded MCP 2.0 server in spur serve (7b47b8eea)

## [0.4.37] - 2026-11-16

### Added
- share the Board module UI kit with native contributions as `@gobing-ai/spur/board/ui`, with type-only declarations in the installed package (ADR-150)
  <!-- src: apps/web/src/modules/runtime/manifest.ts:10 · confidence: HIGH -->
- ship the module-kit declaration mirror behind the CLI package's `./board/ui` export
  <!-- src: packages/app/src/builder/emit-board-types.ts:76 · confidence: HIGH -->
- reach every local project through one gateway port under its own path prefix, with the Board served under that prefix and a macOS user LaunchAgent keeping the gateway on (a4a9fa38b)
  <!-- src: packages/app/src/services/project-gateway.ts:304 · confidence: HIGH -->
- move machine setup into `spur self install`, whose per-step states make a rerun convergent instead of repeating work (b6d922605)
  <!-- src: packages/app/src/services/self-install.ts:35 · confidence: HIGH -->
- share the Board module UI kit with native contributions through the CLI package's `./board/ui` export (bf7e0b1ae)
  <!-- src: apps/cli/package.json:31 · confidence: HIGH -->

### Fixed
- report self readiness from truthful collectors, mapping agent process states in one place (a31c0fe9e)
  <!-- src: packages/app/src/services/agent-process-status.ts:11 · confidence: HIGH -->
- restore convergent install assets and the optional `zg`, `a2a` and `sp-plugin` tools (e1abdc0e1)
  <!-- src: packages/app/src/services/self-install.ts:29 · confidence: HIGH -->
- embed the standalone build assets a compiled binary needs instead of assuming a builder boot (6dbc14038)
  <!-- src: packages/app/src/builder/compile.ts:230 · confidence: HIGH -->

### Changed
- merge the K4 gateway branch into `main` (d7fa1e46f)

### Other
- reverify A93 ownership prerequisites (8851fc4be)
- reverify builder artifact safety (39adbe228)
- reverify promotion and tooling ownership (d0f301dc4)
- type-check the module kit from the installed fixture and link the composer UI reference (f7955c372)
- keep the A81 gates green on the landed tree (886e33bdc)
- record module-kit proof screenshots by file name (31feb3e25)
- record ADR-150 for a shared Board module UI kit (91b09f849)
- plan the A81 Board module UI kit (b15952d32)
- record the shared UI kit as built and capture A81 learnings (01900b9b8)
- plan the one-port project gateway and its launch agent (8114839d6)
- plan concrete self installation and tooling absorption (efeb0471e)
- record K4 batch learnings and metrics (336b28b6d)
- mark feature A81 done after the L4 gate passed (7b93e67dc)
- update memory (134ea68a1)

## [0.4.36] - 2026-11-16

### Added
- parallel fleet orchestration with worktree lanes and a gated merge queue (eeb1bb9cd)
  <!-- src: packages/app/src/services/fleet-integration-queue.ts:76 · confidence: HIGH -->
- add worktree lanes for concurrent writers (125c76df2)
  <!-- src: packages/app/src/services/worktree-lane-service.ts:16 · confidence: HIGH -->
- support optional `zg` and `a2a` setup in the installer (3e920d3d3)
  <!-- src: scripts/install.sh:72 · confidence: HIGH -->
- prove two-install A2A dispatch with write fencing (85039a915)
  <!-- src: scripts/commands/a2a-two-install-e2e.ts:25 · confidence: HIGH -->
- deliver work to A2A-declared members (4589d5958)
  <!-- src: packages/app/src/services/a2a-member-transport.ts:367 · confidence: HIGH -->
- make the real-agent perf lane reachable and record the baseline blocker (acccdeed7)
  <!-- src: scripts/commands/fleet-e2e.ts:813 · confidence: HIGH -->
- add mode and scope filters to the Board search module (a4e0d730b)
  <!-- src: apps/web/src/modules/files/SearchDialog.tsx:282 · confidence: HIGH -->
- dispatch to a named fleet member with no daemon running (fae9cc924)
  <!-- src: packages/app/src/services/member-dispatch.ts:87 · confidence: HIGH -->
- serve fleet members as A2A agents from `spur serve` (a678f20ac)
  <!-- src: apps/server/src/modules/a2a/index.ts:12 · confidence: HIGH -->

### Fixed
- keep a docs-only change set green in the light gate tier (669fca26c)
  <!-- src: packages/app/src/services/quality-gate.ts:776 · confidence: HIGH -->
- keep optional CLI setup out of hermetic install tests (8f588c33a)
  <!-- src: scripts/commands/install-sh.test.ts:41 · confidence: HIGH -->
- reject history-anatomy false-positive findings (cb436e69b)
  <!-- src: packages/app/src/services/history-anatomy.ts:447 · confidence: HIGH -->
- give anatomy render sidecars a single writer (62b04128d)
  <!-- src: config/workflows/history-anatomy.yaml:167 · confidence: HIGH -->
- fence A2A claims against duplicate sends (86ff8985f)
  <!-- src: packages/app/src/services/a2a-member-transport.ts:400 · confidence: HIGH -->
- default the A2A listener off without boot config (80e3e599c)
  <!-- src: apps/server/src/modules/a2a/index.ts:20 · confidence: HIGH -->

### Changed
- record fleet orchestration lanes and the gated merge queue as ADR-149 (c0ee19499)
  <!-- src: docs/00_ADR.md:2859 · confidence: HIGH -->
- split A, F1, F6 and G feature scope into In/Out bullets (8f7e42d94)
- restore the `--defer-gate` contract dropped when parallel-isolation was folded (af61ea206)
- refine task 1342 against the as-built lane tree (2b05a4c0c)
- plan G76 parallel fleet orchestration as tasks 1341–1346 (ada7a80a3)
- refresh the G76 task table after landing (9add7234d)
- close finished features A–D3 after fresh feature-verify receipts (97576196b)
- record A2A member delivery verification (fdb78ac7c)
- record 1336 A2A-listener learnings (278ddb15e)
- refresh migration ownership evidence for 0056 (2203167de)
- pin A2A as a hidden member transport for named-agent dispatch (e678d5154)
- feature:G8 dev-runall close-out writes (05691078e)
- feature:G9 dev-runall close-out writes (0afc38a00)
- update memory (910a9ab60)

### Removed
- drop the Board summary-outcomes and daily-readiness panels (056e106be)
  <!-- src: docs/design/observability-module-refactor.md:183 · confidence: HIGH -->

### Other
- merge branch `sp/runall-g8-b72c` (G8) — named-member dispatch and hidden plumbing verbs (447604217)
- cover A2A persistence and member-loop edges (ee2e7dce7)
- cover A2A member delivery boundaries (c3a806896)
- keep the batch lane test off the committed receipt (f64408b11)

## [0.4.35] - 2026-11-14

### Added
- add downstream migration guide (9b4e55b68)
  <!-- src: plugins/sp/skills/spur-dev/references/migration-guide.md:11 · confidence: HIGH -->
- add terminal coding agent A2A integration guide (49f517422)
  <!-- src: docs/get_all_of_these_terminal_coding_agents_speaking_A2A_v1.md:3 · confidence: HIGH -->

### Fixed
- repair F821 acceptance criteria as Gherkin (b40504b96)
  <!-- src: docs/features/F821_feature-status-sync-derivation-engine-refresh-command-hook-wiring.md:23 · confidence: HIGH -->

### Changed
- reconcile workflow contracts with current evidence model (df3777358)
  <!-- src: docs/00_ADR.md:222 · confidence: HIGH -->

### Removed
- remove verdict replay and the verifier line-anchor rule (013d4f447)
  <!-- src: docs/design/gate-bounds-and-pause-attribution.md:47 · confidence: HIGH -->
- sweep slim-harness leftovers found in post-release review (b8eb5118d)
  <!-- src: packages/config/src/finding-codes.ts:158 · confidence: HIGH -->

BREAKING CHANGE: `spur task verdict --replay` and the verifier line-anchor rule are removed; `spur task verdict` only derives. Downstream projects should follow the new migration guide.

### Other
- merge branch `chore/slim-harness-review` into main (854b54b74)

## [0.4.34] - 2026-11-14

### Added
- add `--wrap-pr` to dev-run and dev-runall for wrap, push and PR landing (e55f355b8)
  <!-- src: plugins/sp/skills/spur-dev/references/flag-glossary.md:220 · confidence: HIGH -->
- make the incremental gate the per-task default, with the full gate retained per feature or batch (b51454cd1)
  <!-- src: config/workflows/task-pipeline.yaml:202 · confidence: HIGH -->

### Fixed
- renumber the residual follow-up to 1330 and refresh generated feature task tables (ada82d492)

### Changed
- derive pipeline verdicts without replaying tests, and remove the dead finding codes (cd0a9ae02)
  <!-- src: config/workflows/task-pipeline.yaml:610, packages/config/src/finding-codes.ts:10 · confidence: HIGH -->
- resolve the review lane deterministically from the diffstat — docs/tests-only to fast, sensitive or large diffs to safety (7558f37c0)
  <!-- src: config/workflows/task-pipeline.yaml:454 · confidence: HIGH -->
- record the slim-harness amendments to ADR-124/134/138/141/144 (2e83a9237)
- merge branch `refactor/slim-harness` — harness phases 1–4 (4ff556ca9)
- level three retired-source changelog anchors LOW under ADR-144 (4ab50d2b7)
- sweep stale slim-harness references and retire the affected feature records (a1de6e010)
- merge branch `refactor/slim-harness` — phase 5 test-suite cleanup (ca364a7cc)

### Removed
- remove the Electron desktop shell; the Board remains reachable through `spur serve` (2264b7c18)
  <!-- src: docs/01_PRD.md:139 · confidence: HIGH -->
- retire answer lint, `file:line` anchor checks, the residual sweep and answer confidence, including `spur task migrate-anchors` and `spur task residual` (eb3057e6a)
  <!-- src: docs/00_ADR.md:2497 · confidence: HIGH -->

BREAKING CHANGE: `spur task migrate-anchors` and `spur task residual` are removed; `spur task verdict --from-answer` no longer lints the answer. Completion requires a green gate receipt for the tree plus one reviewer verdict.

### Other
- remove retired and duplicate app test coverage, and shorten the injected guest-lease TTL proof (11e8badcf)
  <!-- src: packages/app/tests/services/guest-lease-renewer.test.ts:30 · confidence: LOW -->
- drop retired CLI anchor scaffolding and the duplicate release-ops smoke-failure case (55fed292e)
  <!-- src: apps/cli/tests/release-ops.test.ts:84 · confidence: HIGH -->
- remove the duplicate status-icon assertion from the domain barrel suite (01d58e519)
  <!-- src: packages/domain/tests/planning/schema.test.ts:18 · confidence: HIGH -->
- remove the retired transition-gate evidence file and inert confidence fixture (f517ff05b)
  <!-- src: apps/server/tests/modules/task/transition-gate.test.ts:78 · confidence: HIGH -->
- move the composed-board and frame browser proofs to the heavy tier (a9e74e3b2)
  <!-- src: apps/web/tests/modules/composed-board-browser.heavy.test.ts:10 · confidence: HIGH -->
- trim retired answer and pipeline assertions in the sp tests (19d53c3e3)
  <!-- src: plugins/sp/tests/dispatch-handoff-contract.test.ts:30 · confidence: HIGH -->
- remove the workflow-consolidation absence proof and re-anchor its changelog claim (494a1a332)
- remove history-anchor and redundant confidence coverage in the app tests (399b30015)
  <!-- src: packages/app/tests/decision/confidence-level.test.ts:14 · confidence: HIGH -->
- remove workflow-from and confidence presentation proofs from the CLI tests (e24d9802b)
  <!-- src: apps/cli/tests/commands/decision.test.ts:230 · confidence: HIGH -->
- remove the decision-confidence drawer presentation coverage (cea0ce268)
  <!-- src: apps/web/src/modules/observability/DecisionDetailDrawer.tsx:51 · confidence: HIGH -->

## [0.4.31] - 2026-11-10

### Added
- detached-gate rechecks pick the affected scope for the light tier instead of running the full gate (1322) (7a4de969a)
  <!-- src: packages/app/src/services/quality-gate.ts:493 · confidence: HIGH -->
- agent runs gain a run-scoped executor circuit breaker, adaptive dispatch timeouts and measured ladder ordering (1323) (6953e495c)
  <!-- src: packages/app/src/services/adaptive-timeout.ts:60 · confidence: HIGH -->
- history provenance: antigravity usage ETL with `poll-duplicate` disposition and worktree-run merge into verified outcomes (1324) (6d53e76f5)
  <!-- src: packages/domain/src/analytics/antigravity-etl.ts:37 · confidence: HIGH -->
- `task show` supports sectioned reads and a summary index, with write-time size advisories (1325) (485d6dc4d)
  <!-- src: packages/app/src/services/task-query-ops.ts:71 · confidence: HIGH -->

### Fixed
- loop detection excludes empty tool-call `args_digest` values (4b9718484)
  <!-- src: packages/domain/src/analytics/forensic-query.ts:808 · confidence: HIGH -->
- `workflow trace` resolves the run id before opening watch/poll, so id prefixes resolve for `--follow` (141aff683)
  <!-- src: apps/cli/src/commands/workflow/trace.ts:504 · confidence: HIGH -->
- history-anatomy reports stamp full provenance — identity, digests, coverage, disposition (a48728e4a)
  <!-- src: packages/app/src/services/history-anatomy.ts:58 · confidence: HIGH -->
- history daily windows are scoped by parsed instants, not local-offset strings (5ddbefe0b)
  <!-- src: packages/domain/src/analytics/selector-time-range.ts:9 · confidence: HIGH -->
- inclusive since/until predicates parse both bounds as instants before comparison (e561f225f)
  <!-- src: packages/domain/src/analytics/selector-time-range.ts:7 · confidence: HIGH -->
- batch task creation emits per-child size advisories on stderr, WBS-prefixed for attribution (1325 R2) (2ec3071ff)
  <!-- src: apps/cli/src/commands/task/batch-create.ts:100 · confidence: HIGH -->
- antigravity ETL source filter is built at the call site (`no-module-scope-import-calls` rule) (72d638cde)
  <!-- src: packages/domain/src/analytics/antigravity-etl.ts:96 · confidence: HIGH -->
- the run-scoped breaker set is included in escalation-seam executor exclusion (1323 R1) (20496e62f)
  <!-- src: packages/app/src/services/agent-run-executor.ts:416 · confidence: HIGH -->
- executor latency read moved into the domain package (`ts-db-only`/`raw-sql-only` rule compliance) (188a37c70)
  <!-- src: packages/domain/src/analytics/executor-latency.ts:37 · confidence: HIGH -->
- light-gate biome test fixtures are hermetic — the monorepo fixture lives in /tmp, never under the repo tree (f12ccef76)
  <!-- src: packages/app/tests/services/quality-gate-affected-scope.test.ts:27 · confidence: HIGH -->
- 1323 solution map relocated to the task doc; stray glob-named file dropped (0e1179bc6)

### Changed
- merge branch `sp/runall-1322-1325-193f` — batch 1322-1325 (c992bc5e2)
- close 1325: settle follow-up 1329, done-state with solution anchors (25ba76a6a)
- close 1324: settle follow-up 1328, task doc done-state (6f244d413)
- close 1323: settle follow-up 1327, task doc done-state (e7fe29b39)
- file residual follow-up 1326 from 1322 settle (95a167480)
- sync 1325 certified review into task doc, defer accepted-as-is findings (2dbd1bfdb)
- document `task show` section/summary flags in help parity pages (49fa0db03)
- sync 1324 certified review into task doc, tick proven R/AC boxes (b695cd222)
- correct 1324 AC section to match R1-R4 (084f3f3a5)
- record I81 dogfood re-verification of 1326, 0674, 0680 (456a103d4)
- sync certified review into 1323 task doc (e7d3fb2fe)
- restore tsdoc on `loadExecutorLatency` (6dc733771)
- dedupe 1323 solution sections (dc91163a4)
- anchor 1323 solution citations to file:line (e766bd66a)
- record 1323 solution change map (b01db0ebc)
- return I81 to verifying now 1326 supplies corrected artifacts (2c9e73488)
- sync trace-id, escalation and anatomy-stamp surfaces after 1326 (47076108e)
- close 1322: review certification PASS, verdict replay green (b2c41af7c)
- record history-anatomy window/provenance defects (02dc78729)
- add long-running-command detachment lesson to cross-cutting (d7c0bc402)
- register tasks 1322-1325, refresh feature rosters (54bf29d0f)
- record 1326 wrap-up with re-verdicts for 0674 and 0680 (365ef2456)

## [0.4.29] - 2026-11-08

### Fixed
- correct stale command references in verdict hints and Board (1321) (b9d2f9a04)
  <!-- src: docs/tasks5/1321_fix-stale-command-references-in-verdict-hints-and-board-stag.md:67 · confidence: HIGH -->

## [0.4.28] - 2026-11-08

### Added
- bound a hung shell gate and replay verdict evidence — `gateTimeoutMs` bounds the full and light quality-gate tiers (BLOCKED with the findings tail, no receipt), a group's `gateBackstopMs` bounds the pipeline gate visit and reaps its grandchildren, and a timed-out visit carries `timedOut` plus the bound `timeoutMs`; host pauses are attributed per node so `workflow profile` reports `hostMs` (1319) (bd97d0b51)
  <!-- src: packages/app/src/services/quality-gate.ts:1433, packages/app/src/workflow/actions/command-gate.ts:36, config/workflows/task-pipeline.yaml:545, packages/app/src/workflow/host-pause.ts:15 · confidence: HIGH -->
- list stalled runs and per-action host time — `spur workflow profile` adds `stalledRuns[]` with the resume command, `spur workflow cost` prints stalled lines in text mode and a per-state `host=`, host time is attributed to the (node, action) row that paused, and `trace --status` also accepts `paused`/`interrupted` so a stalled run is reachable (1319) (886e49bc7)
  <!-- src: packages/app/src/workflow/step-profile.ts:309, packages/app/src/workflow/run-measurements.ts:303, packages/app/src/workflow/run-cost.ts:107, apps/cli/src/commands/workflow/trace.ts:20 · confidence: HIGH -->

### Fixed
- fire the stalled label by reading `runs.updated_at` as INTEGER epoch ms — `Date.parse` on it was NaN and suppressed every label (1319) (c02bfa31e)
  <!-- src: packages/domain/src/dao/run-dao.ts:111, packages/app/src/workflow/host-pause.ts:109 · confidence: HIGH -->
- replay the project's own test binding and skip coverage-threshold workspaces — verdict replay renders the cited tests from the project action binding, and a workspace whose bunfig declares `coverageThreshold` is skipped visibly instead of failing the suite run (1319) (60620ecfd) — retired 2026-11-14: `spur task verdict --replay`, `verdict-replay.ts` and its anchor parser were removed (013d4f447)
  <!-- src: docs/design/gate-bounds-and-pause-attribution.md:45, docs/design/gate-bounds-and-pause-attribution.md:47 · confidence: HIGH -->

### Other
- require `--no-edit` on the worktree landing merge and a `proto trust` step — an agent host refuses a bare `git merge` even for a fast-forward, and `proto` records trust per absolute path so a fresh worktree needs `proto trust .prototools` before its first commit (1320) (f9b8ad6df)
  <!-- src: plugins/sp/skills/spur-dev/references/execution-worktree-landing.md:82, plugins/sp/skills/spur-dev/references/execution-worktree.md:207 · confidence: LOW -->
- add `--no-edit` to the WT-5 landing hint so the documented resume command runs unattended (b1683b990)
  <!-- src: plugins/sp/skills/spur-dev/references/execution-worktree-landing.md:419 · confidence: LOW -->
- record 1320's root cause: both landing gaps were missing runbook steps, not code defects (9df3f1bd4)
- file 1320 — worktree landing needs `--no-edit` and a proto trust step (f4e3e081e)
- file 1319 — bound hung shell gate actions, time host pauses, replay verdict evidence (b41d3fd8e)

## [0.4.27] - 2026-11-07

### Added
- embed the 0037 migration SQL as a generated mirror — the released `.sql` file is now the single authoring source for one pilot mirror, emitted into `packages/domain/src/migration-sql.generated.ts` by `build:bundle` instead of a handwritten twin (1312) (0fe3800b7)
  <!-- src: packages/app/src/builder/emit-migration-sql.ts:23, apps/cli/package.json:53 · confidence: HIGH -->
- reap an async workflow run whose worker died, and keep an unattended batch running — a `running`/`pending` row with a dead `runs.pid` settles on read (`interrupted`, or `failed` when the engine cannot interrupt it), and under `--auto` a failed task no longer stops the batch while `--agent auto` resolves one executor per batch (1317, 1318) (9d5baaa39)
  <!-- src: packages/app/src/services/workflow-clean-ops.ts:106, plugins/sp/skills/spur-dev/references/execution-batch.md:152 · confidence: HIGH -->

### Fixed
- check out full history in CI so the 1309 parity evidence can re-read its frozen revision, and name a shallow clone as the cause instead of surfacing git's misleading "exists on disk" path error (e630a676e)
  <!-- src: .github/workflows/ci.yml:22, packages/domain/tests/analytics/history-parity-evidence.test.ts:751 · confidence: HIGH -->
- resolve the running bun binary in the search fixture, because a version-manager shim on PATH cannot detect a version from the temp project root and exits before spur runs (2d91e8ea9)
  <!-- src: apps/cli/tests/commands/self/search.test.ts:324 · confidence: HIGH -->

### Changed
- share one selector time-range builder across the history marts, replacing the per-file predicate duplication (1310) (eb60502c6)
  <!-- src: packages/domain/src/analytics/selector-time-range.ts:18, packages/domain/src/analytics/history-board-marts.ts:11 · confidence: HIGH -->
- pay one row read for the worker-liveness probe and fence the reap's metadata write — the pid rides on the trace row and the projection reuses the probe's row, while a `staleReason` now merges only while the run is still `interrupted` (1317 residuals) (ec610f35a)
  <!-- src: packages/domain/src/dao/run-dao.ts:52, packages/app/src/services/workflow-inspect-ops.ts:279 · confidence: HIGH -->

### Other
- evaluate the migration-SQL probe in place instead of importing a temp module, so the coverage table no longer carries a throwaway `var/folders` row (8241ac99c)
  <!-- src: packages/app/tests/builder/emit-migration-sql.test.ts:55 · confidence: HIGH -->
- drop the duplicate console diagnostic from the markdown-safety proof, which already throws the same child-output tail (7cdb435e4)
  <!-- src: apps/web/tests/modules/task-kanban/markdown-safety.test.ts:76 · confidence: HIGH -->
- document the caller-owned-identifier guard on the shared selector time-range builder (ed4a97228)
  <!-- src: packages/domain/src/analytics/selector-time-range.ts:14 · confidence: HIGH -->
- recommend stopping a host-driven batch at a task terminal and resuming in a fresh session with `--continue`, since the persisted report and markers carry the state (ea75b88c0)
  <!-- src: plugins/sp/skills/spur-dev/references/execution-batch.md:27 · confidence: HIGH -->
- append the 1317/1318 batch learnings to `.spur/memory/learnings.md` (354730d77)
- record the 1310 and 1312 closes, whose implementations had already shipped (b384e1de3)
- file the worker-lost and keep-going batch tasks (1317, 1318) (f114ededf)
- refresh verification evidence after the batch run (c5f09f7a3)

## [0.4.26] - 2026-11-06

### Added
- add readiness explanations to the planning views — `GET /task/readiness` reports, per task, why it is not ready (blocking dependencies, paused runs) instead of a bare `ready: false`, with the projection computed in one pass (1302) (5cc899be6)
  <!-- src: packages/app/src/services/planning-readiness.ts:25, packages/contracts/src/task.ts:155 · confidence: HIGH -->
- bind JavaScript actions to the detected package manager during `spur self init` — lockfile evidence selects one manager and refuses contradictory evidence instead of guessing (1303) (7bf80ffe9)
  <!-- src: apps/cli/src/commands/self/init.ts:94, apps/cli/src/commands/self/init.ts:124 · confidence: HIGH -->
- extend `spur self init` onboarding to monorepos — a root manifest wins, otherwise one immediate child is selected, multiple roots stay unbound with their paths listed, and child commands prefix a shell-quoted `cd` (1304) (dffd0d361)
  <!-- src: config/config.example.yaml:243 · confidence: HIGH -->
- declare per-surface admission capabilities in `agent.run` — each dispatch surface states what it can enforce before a run is admitted, instead of inheriting an implicit policy (1305) (2e91387e9)
  <!-- src: packages/app/src/workflow/actions/agent-run.ts:78 · confidence: HIGH -->
- finalize `agent.run` results durably — every completing surface leaves the same receipt under `.spur/run/<runId>/receipts/<state>.json`, so a finished stage is never re-derived from memory (1306) (627f9d77f)
  <!-- src: packages/app/src/workflow/actions/agent-run.ts:290 · confidence: HIGH -->
- link failed and paused runs to their retained evidence — the trace view resolves `record`/`incomplete`/`legacy`/`oversized`/`missing`/`unread` evidence states and offers the matching recovery action (1307) (808f306df)
  <!-- src: apps/web/src/modules/observability/run-recovery.ts:41, apps/web/src/modules/observability/run-recovery.ts:44 · confidence: HIGH -->
- show outcome breakdowns in the observability summary — a dedicated outcomes panel renders the aggregated run outcomes the summary endpoint already returned (1308) (2f63548bb)
  <!-- src: apps/web/src/modules/observability/SummaryTab.tsx:14 · confidence: HIGH -->

### Fixed
- default feature sync to `pull` and disable the `push` option, so the board stops offering a direction it cannot complete (eb4cb7e9e)
  <!-- src: apps/web/src/modules/features/FeatureDetail.tsx:96, apps/web/src/modules/features/FeatureDetail.tsx:874 · confidence: HIGH -->
- keep capped exact-search failures and skipped fuzzy outputs in `spur self search` results — an exact-mode failure is reported rather than silently degrading, and a skipped fuzzy result keeps its hint (1299) (0cce6f0bc)
  <!-- src: packages/app/src/services/search.ts:18, packages/app/src/services/search.ts:37 · confidence: HIGH -->
- reject incomplete planning corpus reads with an explicit diagnostic instead of deriving lifecycle state from a partial snapshot (1296) (458c372dc)
  <!-- src: packages/app/src/services/planning-snapshot.ts:49 · confidence: HIGH -->
- own task-store refreshes by folder and subscription — a response from a superseded folder or subscription can never commit, fixing cross-folder stale writes (1298) (af3570ab3)
  <!-- src: apps/web/src/modules/task-kanban/useTasks.ts:53, apps/web/src/modules/task-kanban/useTasks.ts:82 · confidence: HIGH -->
- classify executable shell positions without blocking literal read-only searches — an interpreter is matched on its basename, a `-c` script survives value-taking options such as `-O extglob` and `--rcfile`, and a redirection's `&` no longer splits a pipeline away from its executor (1313) (1d9722a82)
  <!-- src: plugins/sp/lib/destructive-policy.ts:18, plugins/sp/lib/destructive-policy.ts:603 · confidence: HIGH -->
- match the write payload to the effective feature-sync rules, so the batch pipeline stops sending a direction the server rejects (ffafa8481)
  <!-- src: apps/web/src/modules/features/FeatureDetail.tsx:877 · confidence: HIGH -->

### Changed
- converge plan and design reads on the shared oRPC planning-documents contract, removing the per-view fetch paths (1300) (9d9eaaa8c)
  <!-- src: packages/contracts/src/planning-documents.ts:55 · confidence: HIGH -->
- share one planning-event subscription across views — features and the task board subscribe through a single client, so N mounted views no longer open N event streams (1301) (875636728)
  <!-- src: apps/web/src/lib/planning-events.ts:64, apps/web/src/lib/planning-events.ts:76 · confidence: HIGH -->
- reuse one operation-scoped corpus snapshot across corpus reads, replacing the per-call re-parse (1297) (4a2231869)
  <!-- src: packages/app/src/services/planning-snapshot.ts:6, packages/app/src/services/planning-snapshot.ts:19 · confidence: HIGH -->
- parse coverage thresholds once with the native TOML parser, keeping "absent" distinct from "diagnostics unavailable" in the quality gate (1314) (4c9a06e42)
  <!-- src: packages/app/src/services/quality-gate.ts:168, packages/app/src/services/quality-gate.ts:173 · confidence: HIGH -->
- stop promising runtime module registration — the web registry exposes the composed module list it actually has, and the docs say so (1315) (1d2210ddb)
  <!-- src: apps/web/src/modules/registry.ts:8, apps/web/src/modules/registry.ts:48 · confidence: HIGH -->
- reduce duplicated test mocks behind one retained `fetch` seam with its own behavioral tests, shrinking `rpc-client` (1316) (ea13274c8)
  <!-- src: apps/web/src/lib/rpc-fetch.ts:18, apps/web/tests/lib/rpc-fetch.test.ts:20 · confidence: HIGH -->

### Other
- run real-renderer Markdown and Mermaid security proofs in isolation, failing closed on missing or empty JUnit evidence (1295) (983690a09)
  <!-- src: apps/web/tests/modules/task-kanban/markdown-safety.test.ts:90, apps/web/tests/modules/task-kanban/markdown-safety.test.ts:98 · confidence: HIGH -->
- record the raw-rollup and mart analytic parity measurement that precedes any simplification (1309) (da6484006)
  <!-- src: docs/reports/1309-analytics-parity.md:34 · confidence: HIGH -->
- record migration SQL ownership and offline upgrade parity as the safety evidence for trimming migration artifacts (1311) (7887b2861)
  <!-- src: docs/reports/1311-migration-ownership.md:34 · confidence: HIGH -->
- plan the simplification and product-enhancement batch in the roadmap and feature records (f7a73cb06)
  <!-- src: docs/02_ROADMAP.md:1 · confidence: MEDIUM -->
- record 1294 solution and verification evidence (af6169164)
- sync feature H16 after 1295 completion (883dceb6a)
- declare the 1302 readiness surfaces in F73 and mark the stale change-map (73fed5205)
- sync feature status after the 1300–1316 batch (4be7a86df)
- drop a citation to a nonexistent escalation transcript in 1302 (dc5f5aad7)

## [0.4.25] - 2026-11-05

### Added
- annotate all sp-plugin entities (`skills/*/SKILL.md`, `commands/*.md`, `agents/*.md`) with runtime `requires:` metadata and a repo-wide guard that fails the build when a shell-out to spur/superskill/kk or a hook/subagent reliance is undeclared (1291, feature I14 R1) (8a367b4cd)
  <!-- src: plugins/sp/README.md:715, plugins/sp/tests/runtime-requires.test.ts:182 · confidence: HIGH -->
- add `sp-bot-bootstrap` — an idempotent POSIX `sh` install skill for the Grok Bot toolchain (`bun` + spur/superskill/kk): a check block exits nonzero listing every absent tool, setup installs only what is missing via the official bun installer plus a `PATH` export line (never touching shell rc files or secrets), and the setup block doubles as a Grok Team Setup Script surviving computer recreates (1292, feature I14 R2) (a2fe2000d)
  <!-- src: plugins/sp/skills/sp-bot-bootstrap/SKILL.md:36, plugins/sp/skills/sp-bot-bootstrap/SKILL.md:51, plugins/sp/skills/sp-bot-bootstrap/SKILL.md:70 · confidence: HIGH -->
- add the `grok-bot-notify` webhook recipe — a state-machine workflow that soft-runs a target workflow (`env -u SPUR_WORKFLOW_RUN_ACTIVE spur workflow run …`, a task-1293 Q&A-sanctioned exception), POSTs the target's run-summary JSON with the bearer key passed on stdin (`curl -H @-`, never argv), and fails with `terminalReason: failed-check` when the target run, the POST, or the required `GROK_ROUTINE_*` env vars fail (1293, feature I14 R3) (18d644793)
  <!-- src: docs/help/examples/grok-bot-notify.yaml:34, docs/help/examples/grok-bot-notify.yaml:43, docs/help/examples/grok-bot-notify.yaml:51 · confidence: HIGH -->
- add the Grok Bot help doc (bootstrap / outer-loop / webhook-notify / limits sections) with a `docs/help/index.md` link entry, and a live-commander surface-parity test that resolves every recipe↔doc↔tool name pair (1293, feature I14 R4) (0242eade1)
  <!-- src: docs/help/index.md:137, docs/help/how_to_use_spur_with_grok_bot.md:125, apps/cli/tests/grok-bot-recipe-surface.test.ts:74 · confidence: HIGH -->

### Fixed
- harden the `grok-bot-notify` recipe: the Authorization header is built through a `%s` placeholder instead of `printf`-formatting the key, each missing routine env var emits exactly its own actionable error, and the heavy E2E now pushes a secret-shaped key (`test-%s-key\\n`) verbatim through the recipe in a fresh temp project so runs never touch the live `.spur/` (1293) (ea24d4f30)
  <!-- src: docs/help/examples/grok-bot-notify.yaml:43, apps/cli/tests/workflow/grok-bot-notify-recipe.heavy.test.ts:28, apps/cli/tests/workflow/grok-bot-notify-recipe.heavy.test.ts:115 · confidence: HIGH -->

### Other
- add feature I14 (Grok Bot interop) with the 1291–1293 task batch (df1da43cc)
  <!-- src: docs/features/I14_grok-bot-interop-for-spur-and-the-sp-plugin.md:34 · confidence: HIGH -->
- link feature I14 scenarios to task AC titles verbatim for DD-09 coverage (4d02d34f3)
  <!-- src: docs/features/I14_grok-bot-interop-for-spur-and-the-sp-plugin.md:34, docs/features/I14_grok-bot-interop-for-spur-and-the-sp-plugin.md:39, docs/features/I14_grok-bot-interop-for-spur-and-the-sp-plugin.md:44 · confidence: HIGH -->
- record 1291 solution/testing/review and close the task (be6799337)
  <!-- src: docs/tasks5/1291_annotate-sp-plugin-entities-with-runtime-requires.md · confidence: MEDIUM -->
- record 1292 solution/testing/review and close the task (65d638d96)
  <!-- src: docs/tasks5/1292_sp-bot-bootstrap-idempotent-toolchain-install-skill-for-grok.md · confidence: MEDIUM -->
- record the I14 grok-bot-notify recipe dogfood report (PASS, two P4 findings) with a dogfood-INDEX row (1d9ad5c94)
  <!-- src: docs/dogfood/2026-11-04-I14-grok-bot-notify-dogfood.md:34 · confidence: HIGH -->

## [0.4.24] - 2026-11-04

### Fixed
- migrate the zg adapter to zvec-grep 0.3.0 — `--version`/`--status` probes, `--hybrid … --preview short` queries, a strict parser for the new hit grammar, and `ZG.ENGINE.NOT_FOUND` as the missing-index signal (4c0c32cea)
  <!-- src: packages/app/src/services/search-zg.ts:33, packages/app/src/services/search-zg.ts:59, packages/app/src/services/search.ts:300 · confidence: HIGH -->

### Changed
- split the `builder`, `feature` and `history` commands into per-verb modules with mirrored per-verb tests (215abf7d7)
  <!-- src: apps/cli/src/commands/builder/index.ts:17, apps/cli/src/commands/feature/index.ts:16, apps/cli/src/commands/history/index.ts:15 · confidence: HIGH -->
- repair stale design-satellite projections — the retired inline driver and `workflow inline` transport are marked historical (ADR-140), and the removed `.spur/workflows` symlink is dropped from the path model (task 0650) (bcf20bb23)
  <!-- src: docs/design/executor-availability.md:274, docs/design/workflow-execution-economy.md:118, docs/design/e2e-workflow-for-system-development.md:265 · confidence: HIGH -->

### Removed
- drop the orphaned assistant-duration test; the derived-assistant-duration test now covers duration derivation (e8f7d7baf)
  <!-- src: docs/design/history-cli-contracts.md:140 · confidence: HIGH -->

### Other
- assert the fleet-e2e unknown-agent stderr line instead of letting it leak into test output (8744be548)
  <!-- src: packages/app/tests/agent/host-probe.test.ts:166 · confidence: HIGH -->

## [0.4.23] - 2026-11-04

_Claim bullets carry one source anchor and the level that anchor supports — `HIGH`: every anchor is a
`path:line` beyond line 1 and resolves; `MEDIUM`: every anchor resolves but the set is not all
line-precise (a URL or a whole file); `LOW`: an anchor that does not resolve, or none. The level is a
function of the anchors, not a judgement (ADR-144; the check is
`repo-wide-tests/changelog-confidence.test.ts`). Unanchored bullets are bookkeeping (status moves,
filings) and assert no code, API or version fact._

### Added
- flatten the two-level CLI verbs to flat verbs — `workflow commit-guard-start|stage|check`, `agent dogfood-gate|dogfood-validate-report`, `history anatomy-<op>`, `task batch-plan-children` (54133745c)
  <!-- src: apps/cli/src/commands/workflow/commit-guard.ts:44, apps/cli/src/commands/agent/dogfood.ts:28, apps/cli/src/commands/history/anatomy.ts:30, apps/cli/src/commands/task/batch-plan.ts:52 · confidence: HIGH -->

### Changed
- finish the two-level CLI conformance pass — the depth guard, help/docs rewording and the ADR-051 amendment (45be3fb70)
  <!-- src: apps/cli/tests/cli-depth-guard.test.ts:33, docs/00_ADR.md:511 · confidence: HIGH -->
- drop the removed nested groups from the help verb tables (7a172e857)
  <!-- src: docs/help/cmd_workflow.md:26, docs/help/cmd_agent.md:19, docs/help/cmd_history.md:16 · confidence: HIGH -->
- reword the stale nested-verb references and record the depth-1 alias shape in ADR-051 (13595ecd7)
  <!-- src: docs/00_ADR.md:522 · confidence: HIGH -->
- add the A35 CLI two-level surface conformance feature and task 1290 (9cd0790fa)
- record 1290's solution and scope the 1291 shim-removal follow-up (01bd868af)
- record the 1290 review (PASS) (7ece5600c)
- close 1290 as done with corrected evidence anchors (9395d2dcc)
- upgrade project dependencies (05af2fcf7)
  <!-- src: bun.lock · confidence: MEDIUM -->

### Removed
- the one-release nested-verb deprecation shims — the flat spellings are the only public surface (67390886c)
  <!-- src: apps/cli/src/workflow-transport-argv.ts:9, docs/00_ADR.md:522 · confidence: HIGH -->

BREAKING CHANGE: the nested `spur workflow commit-guard <start|stage|check>`, `spur agent dogfood <gate|validate-report>`, `spur history anatomy <op>` and `spur task batch-plan task-children` spellings no longer exist. Use `commit-guard-start|stage|check`, `dogfood-gate|dogfood-validate-report`, `anatomy-<op>` and `batch-plan-children`.

### Other
- move the remaining callers off the removed nested verbs in the workflow-transport and dogfood pipeline-detect tests (316e96480)
  <!-- src: apps/cli/tests/workflow-transport.test.ts:16, packages/app/tests/services/dogfood/pipeline-detect.test.ts:1 · confidence: MEDIUM -->

## [0.4.22] - 2026-11-03

_Claim bullets carry one source anchor and the level that anchor supports — `HIGH`: every anchor is a
`path:line` beyond line 1 and resolves; `MEDIUM`: every anchor resolves but the set is not all
line-precise (a URL or a whole file); `LOW`: an anchor that does not resolve, or none. The level is a
function of the anchors, not a judgement (ADR-144; the check is
`repo-wide-tests/changelog-confidence.test.ts`). Unanchored bullets are bookkeeping (status moves,
filings) and assert no code, API or version fact._

### Added
- report zg readiness in `spur init` and gitignore the `.zvec-grep/` index directory (1289) (3f6a00b0d)
  <!-- src: apps/cli/src/commands/self/init.ts:401, apps/cli/src/commands/self/init.ts:507 · confidence: HIGH -->
- mount the search contract on the local server and add the Board search module with auto/exact/fuzzy mode tabs (1287) (730dcd2d4)
  <!-- src: packages/contracts/src/index.ts:39, apps/server/src/router.ts:47, apps/web/src/modules/files/SearchDialog.tsx:143 · confidence: HIGH -->
- add the hybrid search core service (exact ripgrep + fuzzy zg), the zg output adapter, and the `spur self search` verb (1285, 1286) (4f9ba1aad)
  <!-- src: packages/app/src/services/search.ts:216, packages/app/src/services/search-zg.ts:50, apps/cli/src/commands/self/search.ts:15 · confidence: HIGH -->

### Fixed
- report the search readiness line and JSON field on converged re-runs by probing before the init early return (c9c8e837e)
  <!-- src: apps/cli/src/commands/self/init.ts:254, apps/cli/tests/commands/init-search.test.ts:120 · confidence: HIGH -->
- resolve nested bun.lock keys through the `.bun` store instead of the hoisted copy, so isolated-linker packages are not blamed against the root workspace pin (0bc503c38)
  <!-- src: packages/app/src/builder/check-deps.ts:81, packages/app/src/builder/check-deps.ts:88, packages/app/tests/builder/dependency-drift-check.test.ts:204 · confidence: HIGH -->
- re-check remote board entries the server reports stopped from the browser so they reopen instead of dead-ending (a8946da4f)
  <!-- src: apps/web/src/components/ProjectSwitcher.tsx:46 · confidence: HIGH -->

### Changed
- sync A34 task evidence tables and the dogfood index after verify (466f14a8a)
- sync A34 to verifying with all five tasks done and the feature verify pending the drift-check fix (e84baa0b2)
- record the A34 runall batch report (2a38d4dba)
- close task 1288 at done after the manual residual-clean close (80905947a)
- route concept questions in sp skills to semantic-first search with an rg fallback (1288) (e4c2ef165)
  <!-- src: plugins/sp/skills/reverse-engineering/SKILL.md:144, plugins/sp/skills/issue-finding/SKILL.md:370, plugins/sp/skills/conflict-finding/SKILL.md:237, plugins/sp/skills/wayfinder/SKILL.md:145 · confidence: HIGH -->
- deprecate completed tasks across B3/F61/G5/M4 (28a644a31)
- add the A34 hybrid search planning corpus with ADR-147 and tasks 1285-1289 (997d9393b)
- pin the workspace catalog to exact versions and bump yaml to 2.9.1 (55bb40ce1)
  <!-- src: package.json:31, package.json:56 · confidence: HIGH -->
- update key project files (d358d79e6)

## [0.4.21] - 2026-10-26

_Claim bullets carry one source anchor and the level that anchor supports — `HIGH`: every anchor is a
`path:line` beyond line 1 and resolves; `MEDIUM`: every anchor resolves but the set is not all
line-precise (a URL or a whole file); `LOW`: an anchor that does not resolve, or none. The level is a
function of the anchors, not a judgement (ADR-144; the check is
`repo-wide-tests/changelog-confidence.test.ts`). Unanchored bullets are bookkeeping (status moves,
filings) and assert no code, API or version fact._

### Added
- record the agent loop's task-turn receipt in the warm path and gate warm perf rows on it, so a plain keyed turn is provably warm or names its fallback runner (ec8388dc9)
  <!-- src: packages/app/src/services/agent-loop-service.ts:588, packages/app/src/services/agent-loop-service.ts:647, scripts/commands/fleet-e2e.ts:2556 · confidence: HIGH -->
- add paired cold/resume/warm-turn comparison rows to the perf receipt, measuring supervised-warm on the shared workload while `warm` stays the qualification row (85f98a673)
  <!-- src: https://github.com/gobing-ai/spur/blob/85f98a673be864f9d6646076571c132798a44cd4/scripts/commands/fleet-e2e.ts#L2299, https://github.com/gobing-ai/spur/blob/85f98a673be864f9d6646076571c132798a44cd4/scripts/commands/fleet-e2e.ts#L2589 · confidence: MEDIUM -->
  <!-- Historical comparison evidence is pinned to its implementing commit; G82 1544 retired the attached-ready lane, and later file growth must not make retired line numbers appear current again. -->
- add a `--modes` perf selector with per-mode gain verdicts, batch-2 host probes and the combined supervised/attached receipt (1283) (768e2d318)
  <!-- src: scripts/commands/fleet-e2e.ts:938, scripts/commands/fleet-e2e.ts:2188, scripts/commands/fleet-e2e.ts:2219 · confidence: HIGH -->
- execute attached-stage occupants with correlated-only completion, so a deadline or operator abort leaves the turn `outcome-unknown` and resumable instead of failed (1282) (0b53ad818)
  <!-- src: packages/app/src/services/attached-turn-dispatch.ts:13, packages/app/src/services/attached-turn-dispatch.ts:145, packages/app/src/services/attached-turn-dispatch.ts:201 · confidence: LOW -->
  <!-- G82 1544 deleted this module (G81 retired attached occupants), so the entry keeps its history without a resolvable anchor. -->
- probe installed host wake channels and prove the portable loop with hooks absent, ranking a connection-based wake over one that merely names hooks (1280) (5e08fef78)
  <!-- src: scripts/commands/fleet-e2e.ts:820, scripts/commands/fleet-e2e.ts:1562 · confidence: HIGH -->
- renew guest leases from a dedicated agent-owned process and bind declared members on `agent join --member`, so a rejoin spawns one renewer, not two (1279, 1281) (2588e2474)
  <!-- src: apps/cli/src/commands/agent/join.ts:85, packages/app/src/services/fleet-guest-service.ts:59 · confidence: LOW -->
- qualify the Codex App Server warm task-turn adapter against a replay fixture (1278) (4df3065c6)
  <!-- src: packages/app/tests/fixtures/codex-warm/replay.ts · confidence: MEDIUM -->
- qualify the Pi RPC warm task-turn adapter against a replay fixture (1277) (dea28048f)
  <!-- src: packages/app/tests/fixtures/pi-warm/replay.ts · confidence: MEDIUM -->
- repin the catalog to @gobing-ai/ts-* 0.6.3 with the pi rpc driver (1277) (b6c224ffa)
  <!-- src: package.json · confidence: MEDIUM -->
- drive the claude-code warm task-turn adapter through the released ts-libs driver with a replay fixture and perf coverage (1276) (951e6fe0a)
  <!-- src: packages/app/tests/fixtures/claude-warm/replay.ts · confidence: MEDIUM -->
- add the correlated keyed task-turn seam with identity fencing and runner fallback (1275) (2bd7fd56b)
  <!-- src: packages/app/src/services/warm-turn-dispatch.ts:147, packages/app/src/services/warm-turn-dispatch.ts:239 · confidence: HIGH -->
- run the orchestrator's deterministic scheduling tick beside — never inside — an in-flight conversation, so dispatch survives with no turn open (1274) (7ce9fb4a1)
  <!-- src: packages/app/src/services/agent-loop-service.ts:383, packages/app/src/services/agent-loop-service.ts:700 · confidence: HIGH -->
- add correlated phase-timing marks and the `fleet-e2e --perf` KPI driver (1273) (c83543e2b)
  <!-- src: scripts/commands/fleet-e2e.ts:7, scripts/commands/fleet-e2e.ts:2859 · confidence: HIGH -->

### Fixed
- resolve the 1283 review advisories: render the probe status in the batch-2 table, cover `no-gain` under the AC2 convenience note, carry the attach mark on the first trial only, and rename the measured lane to `attached-ready` (d3ade475e)
  <!-- src: scripts/commands/fleet-e2e.ts:2509, scripts/commands/fleet-e2e.ts:2540, scripts/commands/fleet-e2e.ts:2662, scripts/commands/fleet-e2e.ts:2252 · confidence: HIGH -->
- fail loudly on an empty `--modes` list and dedupe repeated lanes instead of writing an empty receipt (3ebd9bcd9)
  <!-- src: scripts/commands/fleet-e2e.ts:938 · confidence: HIGH -->
- redact POSIX home prefixes in probe output regardless of the runner's `$HOME` (bbd541987)
  <!-- src: scripts/commands/fleet-e2e.ts:1537 · confidence: HIGH -->
- treat review placeholder rows by exact match so a `none found` row is not read as a finding (66864614f)
  <!-- src: packages/app/src/services/residual-scan.ts:444 · confidence: LOW -->
- accept the reviewer-written cert as the pipeline's review verdict (6cdfea7cc)
  <!-- src: config/workflows/task-pipeline.yaml · confidence: MEDIUM -->
- bind reused warm turns to their agent and correlation holder (a8c3c4509)
  <!-- src: packages/app/src/services/warm-turn-dispatch.ts:28, packages/app/src/services/warm-turn-dispatch.ts:239 · confidence: HIGH -->
- keep live ports on re-add and refuse remote stops in the projects CLI (358e9f009)
  <!-- src: apps/cli/src/commands/projects.ts:447, apps/cli/src/commands/projects.ts:460 · confidence: HIGH -->
- key project-registry writes by host and stop healing remote ports (a81812477)
  <!-- src: packages/app/src/services/project-registry.ts:383 · confidence: HIGH -->

### Changed
- default `agent.enabled` to false in the project config (3bbfd7313)
  <!-- src: .spur/config.yaml:163 · confidence: HIGH -->
- re-verify the perf receipt at the fixed revision and mark the 1283 review findings fixed (838830d8a)
- refresh the fleet receipts and re-anchor G75 task evidence to post-landing line numbers (4e6fb5ada)
- mark G75 tasks 1282/1283 done with the feature pending its L4 dogfood artifact (833c0302a)
- record the 1282+1283 batch wrap learnings and authority-doc sync (2165bb507)
- skip the project DB bootstrap for gate status and other light read paths (324ac6f1e)
  <!-- src: apps/cli/src/index.ts · confidence: MEDIUM -->
- record the G74 verifyall re-audit verdicts (a7d42163f)
- update session memory (fb677fcff)
- mark G74 done and refresh task evidence (6421f254a)
- record the D65 task-pipeline dogfood report (9cbf5c987)
- update session memory (d5b012f1d)
- sync G74 to verifying with all seven tasks done (1670b3fa2)
- record G75 renewal, probing and binding in the owning docs (3aa69f0c3)
- close tasks 1279-1281 with their evidence (9b7ccf113)
- record task 1284 done and block 1275 on the missing npm release (79afe4eac)
- record operator consent for `agent join --member` on 1281 (88b0ecc9c)
- refine G74/G75 tasks to implement-ready (9c32bc792)
- bind G75 task ACs to the feature ship scenarios (ad0c00710)
- plan G74/G75 warm task turns and verified live-session occupancy (607f1ea7d)
- repin the @gobing-ai/ts-* catalog to ^0.7.1 (8fb475754)
  <!-- src: package.json:37 · confidence: HIGH -->
- repin the @gobing-ai/ts-* catalog to ^0.7.0 (a8ea59666)
  <!-- src: package.json · confidence: MEDIUM -->
- repin the @gobing-ai/ts-* catalog to ^0.6.4 (59deb95ef)
  <!-- src: package.json · confidence: MEDIUM -->

### Other
- merge sp/runall-g75-ad0c007 — G75 renew, probe and bind (464780d51)
- merge the G74 feature-corpus sync, status verifying with seven tasks done (4030189ba)
- merge the G74 warm task-turn batch, 1273-1284 with 1277/1278 via ts-libs 0.7.1 (12696cd50)
- add a project script entry (d6ee13714)
- upgrade the project configuration (b2e9fd5fd)

## [0.4.20] - 2026-10-21

_Claim bullets carry one source anchor and the level that anchor supports — `HIGH`: every anchor is a
`path:line` beyond line 1 and resolves; `MEDIUM`: every anchor resolves but the set is not all
line-precise (a URL or a whole file); `LOW`: an anchor that does not resolve, or none. The level is a
function of the anchors, not a judgement (ADR-144; the check is
`repo-wide-tests/changelog-confidence.test.ts`). Unanchored bullets are bookkeeping (status moves,
filings) and assert no code, API or version fact._

### Added
- add a per-job `timeoutMs` to the bootstrap scheduler schema, so one model-driven chain is bounded without raising the global scheduler default: absent inherits that default, `null` is explicit unlimited, and the deadline SIGTERMs the owned process group before the SIGKILL (9944b6ec9)
  <!-- src: apps/cli/schemas/spur-config.schema.json:124, .spur/config.yaml:60, config/config.example.yaml:64 · confidence: HIGH -->

### Fixed
- escalate the test-suite watchdog independently of child exit and reap the owned process group, so a suite whose `child.exited` never resolves is killed instead of hanging the gate; Windows tree cleanup runs through a bounded `taskkill /T /F` (31134da87)
  <!-- src: scripts/commands/run-tests.ts:163, scripts/commands/run-tests.ts:189, scripts/commands/test-suite-termination.ts:7 · confidence: HIGH -->
- project the latest recorded attempt as a step's current status while the earlier rows stay history, and name the row ids in the ambiguous-action diagnostic (31134da87)
  <!-- src: packages/app/src/workflow/progress-projection.ts:536, packages/app/src/workflow/progress-projection.ts:528 · confidence: HIGH -->
- redact the request URL's credentials and every header value from an `http.request` failure message, not just the `headers` block (31134da87)
  <!-- src: packages/app/src/workflow/actions/http-request.ts:261 · confidence: HIGH -->
- release the progress-follow timeout timer and abort listener in a `finally`, and make the event follower's sleep abortable with a configurable poll interval (31134da87)
  <!-- src: packages/app/src/workflow/progress-follow.ts:104, packages/app/src/services/system-event-follow.ts:36 · confidence: LOW -->
- launch a Windows async workflow worker through `Start-Process` with a data-only argv handoff, refusing a `.cmd`/`.bat` launcher that would re-expand the arguments (31134da87)
  <!-- src: apps/cli/src/commands/workflow/shared.ts:38, apps/cli/src/commands/workflow/shared.ts:61 · confidence: HIGH -->
- run inbox row/event mutations through the adapter's synchronous transaction facade instead of a chained `BEGIN IMMEDIATE` on the shared connection, so a failed event write rolls back only its own mutation (69c2d9d61)
  <!-- src: packages/domain/src/dao/inbox-dao.ts:179 · confidence: HIGH -->
- fence inbox settle and release to the exact claim generation (`{id, attempts}`), so a stale claimant cannot mutate a replacement claim, and return claims in created order (69c2d9d61)
  <!-- src: packages/domain/src/dao/inbox-dao.ts:12, packages/domain/src/dao/inbox-dao.ts:276, packages/app/src/services/inbox-service.ts:282 · confidence: HIGH -->
- reject a replayed request key whose task or parent-run metadata conflicts with the stored row, instead of serving that row as the idempotent answer (69c2d9d61)
  <!-- src: packages/app/src/services/inbox-service.ts:116, packages/app/src/services/inbox-service.ts:118 · confidence: HIGH -->
- read the current inbox JSON in the guest Stop hook so answered work is claimed and settled on handoff, keeping inbox reads side-effect free (69c2d9d61)
  <!-- src: plugins/sp/scripts/hooks/fleet-guest-stop.ts:107, apps/cli/src/commands/agent/wait.ts:21 · confidence: LOW -->
- derive the global composer receipt from the durable `inbox.requests` row for any message kind and exact recipient, and poll only while the receipt or its run is still active (69c2d9d61)
  <!-- src: apps/web/src/components/GlobalAgentBar.tsx:187, apps/web/src/components/GlobalAgentBar.tsx:337, apps/server/src/modules/inbox/handlers.ts:269 · confidence: HIGH -->
- fence Inbox pagination to the selected member and project through a selection generation, and list declared fleet members before their first message (69c2d9d61)
  <!-- src: apps/web/src/modules/projects/InboxView.tsx:121, apps/web/src/modules/projects/InboxView.tsx:22 · confidence: HIGH -->
- read task status and feature id through one canonical projection, including the legacy `feature-id` key and status casing, and bind the feature edge into the readiness digest (69c2d9d61)
  <!-- src: packages/app/src/services/task-metadata.ts:4, packages/app/src/services/task-query-ops.ts:27, packages/app/src/services/task-readiness.ts:411 · confidence: HIGH -->
- resolve the feature directory from the task check's configured `featuresDir`, so a non-sibling features tree still validates scenario linkage (69c2d9d61)
  <!-- src: packages/app/src/services/task-feature-link.ts:36 · confidence: HIGH -->
- remove the retired `accepted`-baseline suppression from the planning and task checks, leaving `severityOverrides` and the unsuppressible error set as the only severity controls (69c2d9d61)
  <!-- src: packages/app/src/services/planning-check-base.ts:318 · confidence: HIGH -->

### Changed
- upgrade the `@gobing-ai/ts-*` catalog from 0.5.32 to 0.5.33 and superskill from 0.3.39 to 0.3.42: the engine bump is what supplies the per-job scheduler `timeoutMs`, the ts-db synchronous-transaction patch is regenerated at 0.5.33, and the retired dual-workflow-engine 0.5.28 patch is dropped (f327408ef)
  <!-- src: package.json:37, package.json:44, packages/domain/src/dao/inbox-dao.ts:179 · confidence: HIGH -->

### Other
- align the role-SSOT references with ADR-078 and note the shipped todo projection's declared ordering in D7 (55ec783a8)
- deprecate superseded M4, F61, G5 and B3 with tasks 0422/0565/0566/0572/0586/0670 and record each successor (07c86761f)
- reconcile feature history and stale projections (1270) (9b2a96f0d)
- mark the superskill legacy-lib pitfall resolved in the project context (ba9b428bf)

## [0.4.19] - 2026-10-20

_Claim bullets carry one source anchor and the level that anchor supports — `HIGH`: a `path:line` was
read and matches the bullet (`:1` locates nothing, so it counts as whole-file); `MEDIUM`: an external
URL, or whole-file/artifact presence only; `LOW`: an anchor that no longer resolves or none at all, so
the claim is reworded or dropped. The level is a function of the anchors, not a judgement: to record
`MEDIUM` cite a URL or a whole file. ADR-144; the check is
`repo-wide-tests/changelog-confidence.test.ts`. Unanchored bullets are bookkeeping (filings, status
moves) and assert no code, API or version fact._

### Added
- rebuild the inbox as one DAO (`InboxDao`) plus one service (`InboxService`), replacing `InboxRecentDao`; migration 0054 rebuilds `inbox_messages` as a Spur-owned table carrying `kind`, `task_id`, `parent_run_id` and a non-null sender (8064812d3)
  <!-- src: packages/domain/src/dao/inbox-dao.ts:164, packages/app/src/services/inbox-service.ts:170, drizzle/0054_spur_cli_inbox_messages_rebuild.sql:9, drizzle/0054_spur_cli_inbox_messages_rebuild.sql:22 · confidence: HIGH -->
- add a typed oRPC `inbox` contract (`list`, `thread`, `send`, `reply`, `requests`) and the server module implementing it, replacing the raw `/api/messages*` routes and the health module's requests block; a server-scoped relay follows `system_events` `message.*` rows so a reply written by an agent CLI process reaches SSE exactly once (61001c457)
  <!-- src: packages/contracts/src/inbox.ts:137, apps/server/src/modules/inbox/handlers.ts:157, apps/server/src/modules/events/index.ts:144 · confidence: HIGH -->
- split `spur message` into one module per verb on `InboxService` and add `show` (the whole thread, oldest first) and `read` (`--reader`, operator by default) (60b54895c)
  <!-- src: apps/cli/src/commands/message/index.ts:20, apps/cli/src/commands/message/show.ts:8, apps/cli/src/commands/message/read.ts:9 · confidence: LOW -->
  <!-- G82 1551 retired the `message` noun and deleted these modules; the operator conversation is an A2A contextId thread (`packages/contracts/src/a2a.ts`). -->
- replace the board Conversation view with a three-pane Projects Inbox tab (member list, both-direction thread, composer) driven by `api.inbox.*`, with the global input sending as operator and reading its receipt from `inbox.requests` (2f1706e52)
  <!-- src: apps/web/src/modules/projects/tabs.tsx:20, apps/web/src/components/GlobalAgentBar.tsx:279, apps/web/src/components/GlobalAgentBar.tsx:423 · confidence: HIGH -->
- page older inbox history through a cursor, keeping already-loaded older pages across a live refetch of the same member, and refetch only the panes a `message.*` frame touches — the member list always, the open thread only when the frame names the selected member (a90bad268)
  <!-- src: apps/web/src/modules/projects/InboxView.tsx:46, apps/web/src/modules/projects/InboxView.tsx:56, apps/web/src/modules/projects/InboxView.tsx:180 · confidence: HIGH -->

### Fixed
- render a relayed ledger row live exactly as history renders it: `actor` and `occurred_at` sit beside the payload, so the relay carries them out of band and a live message frame now shows the same agent chip and timestamp as the history endpoint (c16d60117)
  <!-- src: apps/server/src/modules/events/index.ts:142, apps/server/src/modules/events/index.ts:163, apps/server/src/modules/events/index.ts:264 · confidence: HIGH -->
- keep a review PASS when the review state is re-entered without an answer: the answer file is consumed as a stage input, so the run-scoped verdict status is consulted only when an answer is present, instead of rewriting PASS to FAIL and closing the task's run as failed (b1c8456d7)
  <!-- src: config/workflows/task-pipeline.yaml:704, config/workflows/task-pipeline.yaml:712 · confidence: HIGH -->

### Changed
- finish the G11 consolidation under `InboxService`: the lifecycle probe counts what the service queues (`countQueued`), the superseded `recent`/`listRecent`/`countReplies` paths and the coordination service's send duplicates are deleted, and an expired-claim read no longer requeues anything by itself (0d6781d80)
  <!-- src: packages/app/src/services/occupant-wait.ts:160, packages/app/src/services/inbox-service.ts:392, packages/domain/src/dao/inbox-dao.ts:367 · confidence: LOW -->
  <!-- G82 1544 deleted `occupant-wait.ts`; the consolidated `InboxService` behaviour the entry describes is still current. -->
- retire the SPUR-REQUEST/1 draft refs surface: the draft is text-only, and a stored legacy `refs` key is ignored on load rather than rejected (118cb0fda)
  <!-- src: apps/web/src/modules/projects/drafts.tsx:51 · confidence: HIGH -->
- document `spur message` send/show/read and the inbox service in the CLI contracts reference (204bd1ef6)
  <!-- src: docs/design/cli-contracts.md:810 · confidence: HIGH -->

### Other
- mark G11 verified — dogfood report, feature status done (bfecbd8e9)
- refresh G11 task status and the fleet e2e receipt (9a161cb82)

## [0.4.18] - 2026-10-20

_Every claim bullet carries one source anchor; unanchored bullets are bookkeeping (filings, status
moves) and assert no code, API or version fact._

### Fixed
- bound the test-suite child with a 60-minute watchdog in its own process group, so a test blocked in a synchronous `spawnSync` — which `bun test`'s per-test `--timeout` does not interrupt — is killed and reported as exit 124 instead of hanging the gate; `SPUR_TEST_WATCHDOG_MS` overrides the bound and a heartbeat prints elapsed time (0fe9851cc)
  <!-- src: scripts/commands/run-tests.ts:104, scripts/commands/coverage-certification.test.ts:520, https://bun.com/docs/cli/test ("Use the `--timeout` flag to specify a _per-test_ timeout in milliseconds") -->
- skip Commander's implicit `help` command — added by default when a command has subcommands, and listed in that group's `Commands:` block — when counting which subcommands carry a flag, so a documented nested-shorthand flag is no longer reported against a subcommand no citation can mean (36ca79219)
  <!-- src: scripts/commands/surface-drift-inventory.ts:393, scripts/commands/surface-drift-inventory.test.ts:453, https://github.com/tj/commander.js#help-command ("A `help` command is added by default if your command has subcommands") -->
- stop `surface-drift-inventory` reporting the live surface as drift (1265): a root program option resolves as global before a verb-level mismatch, hidden verbs are probed rather than assumed absent, `spur maintain` and a documented absence resolve instead of failing, and a confirmed mismatch still exits 1 (f0b79b19b)
  <!-- src: scripts/commands/surface-drift-inventory.ts:385, scripts/commands/surface-drift-inventory.ts:429, scripts/commands/surface-drift-inventory.ts:477, scripts/commands/surface-drift-inventory.ts:585, scripts/commands/surface-drift-inventory.ts:1183 -->
- refuse a `persist-out` whose source and destination are the same tree, so running it from inside the worktree no longer self-copies evidence and reports `ok: true` with nothing persisted (869a04b12)
  <!-- src: packages/app/src/services/worktree-persist.ts:147, packages/app/tests/services/worktree-persist.test.ts:52 -->

### Changed
- link `@gobing-ai/spur-app`, `spur-domain` and `spur-web` into the root workspace and export the web runtime manifest, so `scripts/commands` imports through the alias instead of deep relative paths (ddadbc219)
  <!-- src: package.json:109, apps/web/package.json:6 -->
- require a repo-root-relative `path:line` in the review answer's evidence cells: an absolute path outside the repo is an unresolved anchor that blocks the done projection (`L4.anchor-unresolved`) (57a7865f1, 0852d6b1a)
  <!-- src: config/workflows/task-pipeline.yaml:668, plugins/sp/agents/super-reviewer.md:270 -->
- document `spur self exec` — the `builder`-config-resolved SDLC action that replaces build/lint/test script aliases (ADR-139) — in the help reference set (dd2dc3dc4)
  <!-- src: docs/help2/exec.md:1, docs/help2/index.md:47 -->

### Other
- propose ADR-143 for a Spur-owned inbox with one writer, with its design satellite (17828dfca)
- open the G11 inbox-module refactor feature with a plan and tasks 1266-1269 (2d4a557f3)
- open task 1265 and reactivate I3 (c5c8b2998)
- add new tasks to the G11 feature (19bae790e)
- mark ADR-139, ADR-140 and their design satellites implemented (492d8441e)
- index the 1265 surface-drift inventory dogfood run (9c9980000)

## [0.4.16] - 2026-10-19

_Claim bullets carry one source anchor and the level that anchor supports — `HIGH`: a `path:line` was
read and matches the bullet; `MEDIUM`: an external URL, or whole-file/artifact presence only; `LOW`: no
verifiable anchor, so the claim is reworded or dropped. Unanchored bullets are bookkeeping (merges,
status moves, filings) and assert no code, API or version fact._

### Added
- add `spur decision outcome <invocation-id>` to record what actually happened after a served decision, with `--review-severity <wbs>` / `--gate-status <run-id>` derivations, first-write-wins and exit 2 on a malformed outcome; `spur decision status --reliability` scores accuracy against `decisions.outcomeMap`, and a shipped `executor-failure-class` catalog (off by default) rescues a dispatch failure no `FAILURE_RULES` entry matched (f04edd1bc)
  <!-- src: apps/cli/src/commands/decision.ts:251, config/config.global.yaml:176, config/decisions/executor.yaml:1 · confidence: MEDIUM -->
- name the drifted paths in a coverage stale-tree refusal, so "what changed during the canonical run?" is answerable from the marker's raw git-tree SHA instead of a bare fingerprint mismatch (51040cab4)
  <!-- src: packages/app/src/rules/coverage-certification.ts:140 · confidence: HIGH -->

### Fixed
- resolve a catalog `maker` that is an ordered fallback chain to its first registered entry, so the widened `MakerRef` no longer breaks `effectiveMaker` (ccb5fe785)
  <!-- src: packages/app/src/decision/decision-service.ts:721 · confidence: HIGH -->
- append the review answer to the remediation log only when this run's gate is PASS, so a red recheck cannot re-feed a stale review verdict; the stage vocabulary is now gate ⇄ remediate and review → done (76ec58071)
  <!-- src: config/workflows/task-pipeline.yaml:584, plugins/sp/skills/spur-dev/SKILL.md:89 · confidence: HIGH -->
- split a capability skip from a usability rejection in the no-usable-executor message and keep the `spur agent doctor` hint on the usability clause only (056d7b958)
  <!-- src: packages/app/src/services/agent-resolver.ts:832 · confidence: HIGH -->
- stop calling byte-identical evidence unforwarded in the pre-removal assertion, so a refused persist-out no longer blocks teardown over files the invoking tree already holds (9c00002ce)
  <!-- src: packages/app/src/workflow/persist-check.ts:195 · confidence: HIGH -->
- qualify unambiguous bare-basename anchors when `spur task record` transcribes the verdict into `## Testing`, so a reviewer's prose anchor no longer fails `--as done` with L4.anchor-unresolved (e8ab1ed7f)
  <!-- src: packages/app/src/services/task-record-ops.ts:133 · confidence: HIGH -->
- skip incapable candidates inside the stage escalation ladder, so an unmet `requiresCapabilities` continues to the next reachable tier instead of hard-failing the run at the pre-spawn guard (c42e6248e)
  <!-- src: packages/app/src/services/agent-resolver.ts:445 · confidence: HIGH -->
- classify a provider session/allowance refusal and an OAuth `invalid_grant` failure as dispatch replacement signals, and evaluate review/verify independence per attempt through the `beforeDispatch` hook that receives that attempt's `{agent, executor, model}` (4763f9e6d)
  <!-- src: packages/app/src/services/failure-classification.ts:57, packages/app/src/observability/agent-execution.ts:136 · confidence: HIGH -->
- report a store read failure during async run registration as itself, not as a worker that never registered with a replay hint (5a4cc00ac)
  <!-- src: apps/cli/src/commands/workflow/run.ts:169 · confidence: HIGH -->
- bound each store's retention delete to 1000 rows per pass through a rowid key-selection `DELETE`, so one daily pass no longer runs the whole expired backlog in a single write transaction (b11b9d728)
  <!-- src: packages/domain/src/retention.ts:217 · confidence: HIGH -->
- persist and emit the same terminal reason for an immediate `agent.run` failure by tracking the run's causal action kind at the action boundary, so it classifies as `failed-agent` instead of `failed-check` (a42e36465)
  <!-- src: packages/app/src/workflow/terminal-reason.ts:105 · confidence: HIGH -->
- bind a pinned or overridden model to the executor it was chosen for, so an escalation dispatches the replacement with its own model; stage capability requirements now filter the role walk before a candidate is selected (1a9abfb8f)
  <!-- src: packages/app/src/services/agent-run-executor.ts:460, packages/app/src/services/agent-resolver.ts:445 · confidence: HIGH -->
- honor a registry entry's own host: `/api/projects` probes and exposes it, `startRegisteredProject` attaches to the live remote serve instead of spawning a local one, and the switcher labels and navigates to `name (host)` (1e38cc2d7)
  <!-- src: apps/server/src/modules/health/index.ts:548, apps/web/src/components/ProjectSwitcher.tsx:24 · confidence: HIGH -->
- teach the task-pipeline review prompt both artifacts it emits — the `## Review` section and the captured certification answer — with the exact tables, statuses and evidence tokens, so a PASS with executable AC can certify (bb889d1b6)
  <!-- src: config/workflows/task-pipeline.yaml:664 · confidence: HIGH -->
- state that the review status file is not the review-lane marker in the pipeline's repair hop: the reviewer's answer is projected only on a green gate this run produced (1262 R6), with both lanes pinned in the proof-chain and triage-routing tests (4aaca6c88)
  <!-- src: config/workflows/task-pipeline.yaml:576, packages/app/tests/workflow/task-pipeline-proof-chain.test.ts:1 · confidence: MEDIUM -->
- grade a decision's confidence level from the value it carries, so an out-of-range or non-finite confidence never reads HIGH/MEDIUM and the 0.8 cut is documented as the level cut rather than a retired catalog bar (7e46dd941)
  <!-- src: packages/app/src/decision/confidence-level.ts:22 · confidence: HIGH -->
- persist the executor rescue on the run's ledger-attached event bus, so `--reliability` and `spur decision outcome` see it, and default the catalog's `wbs` parameter so a rescue from a seam that has no WBS is no longer rejected (738b8dd5f)
  <!-- src: apps/cli/src/context.ts:228, config/decisions/executor.yaml:42 · confidence: HIGH -->

### Changed
- upgrade the `@gobing-ai/ts-*` catalog from 0.5.30 to 0.5.32 (19f359739)
  <!-- src: package.json:33 · confidence: HIGH -->

## [0.4.15] - 2026-10-18

_Claim bullets carry one source anchor and the level that anchor supports — `HIGH`: a `path:line` was
read and matches the bullet; `MEDIUM`: an external URL, or whole-file/artifact presence only; `LOW`: no
verifiable anchor, so the claim is reworded or dropped. Unanchored bullets are bookkeeping (merges,
status moves, filings) and assert no code, API or version fact._

### Added
- run the feature-verification pass from the `feature-lifecycle` `verifying` entry, so entering the state opens and finalizes its own run row and a receipt bound to that definition (af8bb928f)
  <!-- src: config/workflows/feature-lifecycle.yaml:53 · confidence: HIGH -->
- re-derive the feature status once after the `verifying` hop, so a PASS that hop just recorded reaches `done` in the same `spur feature sync` call and a FAIL stays in `verifying` and names the rework edge (afa999afd)
  <!-- src: packages/app/src/services/feature-service.ts:729 · confidence: HIGH -->
- pause an `executor=host` run on an unanswered `hitl.confirm`, `hitl.select` or `hitl.input` gate instead of answering `no` from the default responder (cdaf2015f)
  <!-- src: packages/app/src/workflow/decision-hitl-responder.ts:207 · confidence: HIGH -->

### Fixed
- stop reading a dotted workflow action kind (`hitl.confirm`, `kind: hitl.select`) as gate language in `spur task check` (2c9a58f96)
  <!-- src: packages/app/src/services/task-check.ts:449 · confidence: HIGH -->
- flip the task AC box from a `R<n> — <title>` scenario-keyed verdict row, so a passing review no longer leaves the box unticked and the done gate refusing (9973c0f63)
  <!-- src: packages/app/src/services/task-record.ts:362 · confidence: HIGH -->
- emit a runnable receipt recovery command — `spur feature update <id> active`, not the rejected `--status active` form (aa9b8c37f)
  <!-- src: packages/app/src/services/feature-service.ts:742 · confidence: HIGH -->

### Changed
- `wrapup-pipeline` validates its task list with one `command.gate` and no longer changes feature status; run `spur feature sync <id>` as the follow-up (844c21656)
  <!-- src: config/workflows/wrapup-pipeline.yaml:68, config/workflows/wrapup-pipeline.yaml:3 · confidence: HIGH -->
- `idea-pipeline` runs on the typed entry gate, the decision catalog and the selected executor, and no longer pauses at `feature-check` or `batch-create` (86ffce10f)
  <!-- src: config/workflows/idea-pipeline.yaml:13, config/workflows/idea-pipeline.yaml:120, packages/app/src/workflow/actions/doctor-probe.ts:60 · confidence: HIGH -->
- upgrade the `@gobing-ai/ts-*` catalog from 0.5.28 to 0.5.29 (88fa8d509)
  <!-- src: package.json:32 · confidence: HIGH -->

### Removed
- `feature-verification.yaml`, `pr-review.yaml` and `wayfinder-resolution.yaml` leave `config/workflows`, the generated CLI config and the init scaffold — the first folded into `feature-lifecycle`'s `verifying` entry (1246), the other two replaced by the flat `spur builder pr-<verb>` verbs and the `sp/wayfinder` skill — with retirement decisions recorded in the workflow promotion ledger (fe86b4fdf, b7ed2885f, b4e9d3e7b)
  <!-- src: config/workflow-candidates.json:6, docs/design/workflow-consolidation.md · confidence: MEDIUM -->

BREAKING CHANGE: the three removed workflows no longer exist, so a project override of any of them stops applying. Migrate a `feature-verification` override into the `feature-lifecycle` `verifying` state, a `pr-review` override onto the `spur builder pr-*` verbs (`/sp:dev-pr-review` runs them directly), and a `wayfinder-resolution` override onto `sp/wayfinder` over the direct verbs. Delete the three stale seeded copies from `~/.config/spur/workflows/`; init preserves existing files. A verification receipt recorded under the retired `feature-verification` identity is stale after upgrade: run `spur feature verify <id>` once. The wrap-up `feature` variable has been removed. A wrap-up step that relied on `wrapup-pipeline` advancing feature status must now call `spur feature sync <id>`.

## [0.4.13] - 2026-10-17

### Fixed
- reclaim a registry lock whose only markers belong to dead processes, so a server killed mid-`withLock` no longer wedges project listing (a9f12392b)
  <!-- src: packages/app/src/services/project-registry.ts:158 -->
- render the configured agent roles, stages and executors when the process feed fails, and stop aborting an in-flight request on its own poll tick (33b2d0209)
  <!-- src: apps/web/src/modules/settings/AgentsView.tsx:256 -->
- refuse unrendered scoped placeholders in `spur self exec` and resolve `persist-out` against the run's cwd (660325085)
  <!-- src: apps/cli/src/commands/self/exec.ts:101, apps/cli/src/commands/workflow/persist.ts:50 -->
- score review confidence mismatches against the derived level, carrying open P4 rows the way `deriveReviewConfidence` does (65ec1b4f3)
  <!-- src: packages/app/src/services/residual-scan.ts:458 -->
- map plugin command changes to the relocated flag-parity suite so the light gate stops planning a test file that no longer exists (5ee7ed3d1)
  <!-- src: packages/app/src/services/quality-gate.ts:481 -->

### Changed
- drop `inlineFailFast.unattributedStages` from `spur agent doctor` and `countUnattributedInlineStages` from the app export — breaking, since the deleted inline driver was that ledger's only writer (b7cbb816e)
  <!-- src: packages/app/src/services/agent-doctor-ops.ts:346, packages/app/src/index.ts:444 -->
- name the host executor instead of the retired inline driver in the `dev-run` command and the execution references (252aaa332)
  <!-- src: plugins/sp/commands/dev-run.md:56 -->
- add `workflow-promotion-check` to `spur-check:full` and drop the last stale driver references (dc6e72eee)
  <!-- src: package.json:96 -->

## [0.4.12] - 2026-10-17

_Claim bullets carry one source anchor and the level that anchor supports — `HIGH`: a `path:line` was
read and matches the bullet; `MEDIUM`: an external URL, or whole-file/artifact presence only; `LOW`: no
verifiable anchor, so the claim is reworded or dropped. Unanchored bullets are bookkeeping (merges,
status moves, filings) and assert no code, API or version fact._

### Added
- bind SDLC actions through one shared resolver over the `builder.actions` config (a0ee73abe)
  <!-- src: packages/app/src/services/sdlc-actions.ts:66 · confidence: HIGH -->
- add `spur self exec` to run a declared builder action with `--list`, `--dry-run` and exit-code propagation (0424af573)
  <!-- src: apps/cli/src/commands/self/exec.ts:28 · confidence: HIGH -->
- route the quality gate and the shipped workflows through those declared actions instead of hardcoded commands (964009fc6)
  <!-- src: packages/app/src/services/quality-gate.ts:554 · confidence: HIGH -->
- seed `builder.actions` from the stack detected at `spur init` (aa4959f5d)
  <!-- src: apps/cli/src/commands/self/init.ts:63 · confidence: HIGH -->
- dispatch `agent.run` to a host pause with a durable work item and receipt (c059ed5d6)
  <!-- src: packages/app/src/workflow/receipt.ts:45 · confidence: HIGH -->
- lint self-contained `agent.run` stages in `spur workflow validate` (1a4ff8bb8)
  <!-- src: packages/app/src/workflow/composition-lint.ts:555 · confidence: HIGH -->
- key the PASS receipt by the git tree the gate itself computes, so a later run cannot reuse an older proof (fabe53515)
  <!-- src: packages/app/src/services/quality-gate.ts:31 · confidence: HIGH -->
- restore the host-wide full-gate lock for `run` and `recheck` (7bffd8f28)
  <!-- src: packages/app/src/services/quality-gate.ts:19 · confidence: HIGH -->
- resolve operator gates as decision points under every profile (4c1e9e43f)
  <!-- src: packages/app/src/workflow/decision-hitl-responder.ts:118 · confidence: HIGH -->
- derive and cross-check the ADR-141 answer confidence line (90a3a43ac)
  <!-- src: packages/app/src/services/answer-confidence.ts:17 · confidence: LOW -->
- hold a run's worktree claim across host pauses and dispatch fleet stages as persisted work items (3e0c779dd)
  <!-- src: packages/app/src/services/workflow-worktree-lease.ts:15 · confidence: HIGH -->
- run feature verification on the engine foundation and add `fleet-e2e --matrix` (8dac0b016)
  <!-- src: scripts/commands/fleet-e2e.ts:8 · confidence: HIGH -->

### Fixed
- promote the two task-graph fields every documented projection reads, and unbreak the fleet sender id (670db1480)
  <!-- src: packages/app/src/services/task-query-ops.ts:129 · confidence: HIGH -->
- ask for the ADR-141 level on both answer lanes, and pin it (02f4dc8ea)
  <!-- src: plugins/sp/commands/dev-review.md:46 · confidence: HIGH -->
- require the derived confidence line in the pipeline's review answer (7b027e350)
  <!-- src: config/workflows/task-pipeline.yaml:643 · confidence: HIGH -->
- keep the next turn's `api-request` row out of measured work time (135344d8d)
  <!-- src: packages/app/src/workflow/run-summary.ts:201 · confidence: HIGH -->
- accept the review report's `Item | State | Evidence` table as the requirement table (7b0298dda)
  <!-- src: packages/app/src/services/verify-answer-lint.ts:415 · confidence: LOW -->
- fail loudly when a delegated `scripts/spur-dev.ts` module is missing (50c8790af)
  <!-- src: scripts/spur-dev.ts:94 · confidence: HIGH -->
- count unbound light-gate actions in the gate summary instead of dropping them (98cf7fe3a)
  <!-- src: packages/app/src/services/quality-gate.ts:523 · confidence: HIGH -->
- reject placeholders the light gate never supplies (afbe9ab34)
  <!-- src: packages/config/src/index.ts:985 · confidence: HIGH -->
- split a multi-token `spurBin` before spawning the admission check (2fb9fd960)
  <!-- src: packages/app/src/workflow/actions/agent-run.ts:52 · confidence: HIGH -->
- resolve the gate receipt from the run dir instead of a guessed path (58654968d)
  <!-- src: packages/app/src/workflow/run-summary-render.ts:36 · confidence: HIGH -->
- announce the wrapup doc tripwire instead of passing silently (e70fe9363)
  <!-- src: config/workflows/wrapup-pipeline.yaml:17 · confidence: HIGH -->
- single-source the stack-neutral action defaults (3f1d46da3)
  <!-- src: packages/config/src/index.ts:964 · confidence: HIGH -->
- reject an empty scope instead of widening the command (61964c383)
  <!-- src: packages/app/src/services/sdlc-actions.ts:111 · confidence: HIGH -->
- scope the `self` noun alias claim to the five legacy verbs (ac27ca632)
  <!-- src: plugins/sp/skills/spur-cli/references/self.md:11 · confidence: HIGH -->

### Changed
- delete the `spur workflow inline` driver surface, keeping a `workflow persist` primitive (99c0d7524)
  <!-- src: apps/cli/src/commands/workflow/persist.ts:26 · confidence: HIGH -->
- rewrite `task-pipeline` as a seven-state graph without the proof chain (60faec03e)
  <!-- src: config/workflows/task-pipeline.yaml:201 · confidence: HIGH -->
- migrate the idea, wayfinder and wrapup pipelines onto the foundation (fed6f1da8)
  <!-- src: config/workflows/idea-pipeline.yaml:79 · confidence: HIGH -->
- consolidate the `package.json` scripts and script folders onto the action vocabulary (f4b344567)
  <!-- src: scripts/spur-dev.ts:9 · confidence: HIGH -->

### Other
- plan A92 stack-neutral SDLC actions and record ADR-139 (4b44d6ef6)
  <!-- src: docs/design/sdlc-actions.md · confidence: MEDIUM -->
- record ADR-140 (one workflow interpreter) and amend ADR-051's noun-verb shape (b93dd9d8d)
  <!-- src: docs/00_ADR.md · confidence: MEDIUM -->
- plan the D65 foundation with tasks 1231-1242 (ecd5de8b2)
- author the D65 workflow execution foundation satellite (54a5ad4e6)
  <!-- src: docs/design/workflow-execution-foundation.md · confidence: MEDIUM -->
- correct two stale action-vocabulary statements (bede223f1)
  <!-- src: docs/design/sdlc-actions.md · confidence: MEDIUM -->
- require `--coverage=false` on narrow test runs, on the inline-driver reference since retired with that surface (6721de5de)
- record ADR-141 and its two answer contracts (4cf4e0ee7)
  <!-- src: docs/00_ADR.md · confidence: MEDIUM -->
- measure the rewritten task pipeline against the 32-run baseline (5193158c8)
  <!-- src: docs/reports/task-pipeline-baseline-comparison.md · confidence: MEDIUM -->
- scope narrow test runs to the workspace, in the same now-retired reference (8ee396c6e)
- record 0 of 3 runs completed and 11 findings for the first measurement attempt (0c23a2505)
  <!-- src: docs/reports/task-pipeline-baseline-comparison.md · confidence: MEDIUM -->
- align gate guidance with SDLC actions and `spur self exec` (9c495ad2f)
- point the plugin's gate guidance at `spur self exec` (b612127c9)
- record the A92 dogfood report in the tracked ledger (66969adbc)
- certify three real D65 task pipelines end to end (d8e40bf4e)
  <!-- src: docs/dogfood/2026-10-17-D65-real-task-pipeline-dogfood.md · confidence: MEDIUM -->
- update the task evidence after verification (3669137e5)
- merge main (A92 evidence refresh, history fix, test-scope docs) into the D65 branch (4320cbe2b)
- refresh the 1222-1227 evidence pointers (13d6ec345)
- close the fixed review rows and cancel their re-filed tasks (9bd74a10e)
- cancel the A92 residual follow-ups 1228-1230 (7eb90717e)
- merge main (D65 plan, ADR-140) into the A92 branch (1971f5bf9)
- close A92 after the feature-scoped pass (604b107bc)
- declare this repo's builder actions (d9b062578)
  <!-- src: .spur/config.yaml:105 · confidence: HIGH -->
- pin the eval script to its full command (7a0049848)
  <!-- src: plugins/sp/tests/skill-structure.test.ts · confidence: MEDIUM -->

## [0.4.11] - 2026-10-16

### Added
- add `spur builder show-branches`, a read-only branch topology report with markdown/json/text output (9cf497759)
  <!-- src: apps/cli/src/commands/builder/show-branches.ts:26 (`show-branches` verb: fork point, ahead/behind, contained, worktree binding, `--pr`), packages/app/src/services/branch-topology/index.ts:120 (`collectBranchTopology`) -->
- replace the `builder pr` pass-through with the four flat `spur builder pr-status|pr-check|pr-open|pr-review` verbs (a12a91025)
  <!-- src: apps/cli/src/commands/builder/pr.ts:59 (`pr-status`) and :168 (`pr` kept hidden as the deprecation alias), config/workflows/pr-review.yaml:59 (Codex spine reduced to check → precheck → open → review) -->
- make `/sp:dev-pr-review` local-first: `status` is the default mode, `review` runs a local branch-diff review, and `--codex` opts into the GitHub Codex spine (dc78399d5)
  <!-- src: plugins/sp/skills/pr-reviewing/SKILL.md:62 (`status`, read-only), :63 (`review` via `/sp:dev-review`), :64 (`review --codex`) -->

### Fixed
- order the `show-branches` gitGraph base line by age, hoisting fork points older than the window (f8cef56c0)
  <!-- src: packages/app/src/services/branch-topology/render.ts:150 (`deepForkPoints` emitted before the window), :247 (definition) -->
- de-duplicate the `+N earlier` gitGraph summary ids so two branches hiding the same count keep one node each (1a68a4c59)
  <!-- src: packages/app/src/services/branch-topology/render.ts:202 (`uniqueId(`+${hidden} earlier`, usedIds)`) -->

### Other
- land the feature-L1 close-out docs: the four flat PR verbs in `cli-contracts`, the branch/PR design record and the feature status (4b3180acc)
  <!-- src: docs/design/cli-contracts.md:298 (`pr-status · pr-check · pr-open · pr-review` contract), docs/04_DESIGN.md:87 (feature-L1 design record now "implemented") -->
- record the L1 batch wrap learnings (c7b5b4caa)
  <!-- src: .spur/memory/learnings.md -->
- merge feature L1 — branch topology, pr verbs, dev-pr-review (458b79608)

## [0.4.10] - 2026-10-16

### Added
- register and probe projects by host (a3da77807)
  <!-- src: apps/cli/src/commands/projects.ts:28 (`--host <host>` on `projects add`) -->
- enforce the `packages/domain` DB boundary over `scripts/commands` (eb360d4c2)
  <!-- src: scripts/commands/script-contract-check.ts:348 (`SCRIPT_DB_MODULE`: `bun:sqlite`/`drizzle-orm`/`@gobing-ai/ts-db`) -->
- widen the version-claim scan to version-shaped `since`/`as of`/`removed in` claims (6416b08d4)
  <!-- src: config/rules/docs/sourced-api-claims.yaml:69 (`cited-api-claims` pattern) -->

### Fixed
- scope the codexbar capture to the operator-enabled provider set and raise the capture deadline (a66ea7131)
  <!-- src: apps/cli/src/services/agent-usage-source.ts:15 (default argv deliberately omits `--provider all`) -->
- move the usage-capture deadline override from an env var to `bootstrap.options.agentUsageCaptureTimeoutMs` (5fef7fc1f)
  <!-- src: apps/cli/src/services/agent-usage-source.ts:43 (`CAPTURE_TIMEOUT_OPTION`) -->
- bridge harness agent names to their codexbar provider slug (5136c881d)
  <!-- src: packages/app/src/services/agent-usage-producer.ts:131 (`PROVIDER_ALIASES`) -->
- refresh the staged plugin copy on publish (405c650e8)
  <!-- src: apps/cli/src/release-ops.ts:461 -->

### Changed
- retire every HIGH/MEDIUM/LOW confidence label — breaking: `spur feature verify` no longer accepts `--confidence`/`--ack-low-confidence` (c1c708e3b)
  <!-- src: docs/00_ADR.md:2411 (ADR-138 amendment, task 1221) -->
- route eval-pipeline and workflow-promotion DB access through `packages/domain` (c174c9ed0)
  <!-- src: packages/domain/src/analytics/workflow-measurements.ts:305 (`readHistoryCostInWindow`) -->

### Other
- consolidate ADR-130 as the single script-placement authority (152b72bfe)
  <!-- src: docs/00_ADR.md:748 (ADR-065 marked superseded by ADR-130) -->
- drop the stale `--provider all` argv from the B6 feature scope (482d675c8)
  <!-- src: docs/features/B6_executor-availability-lifecycle-disable-ownership-recovery-global-config-persistence-and-an-explicit-usage-producer.md:24 -->
- document `spur projects add --host` in both help trees (b14ae87c8)
  <!-- src: docs/help/cmd_projects.md:31 -->
- fix the multiple-match assertion for `run_id` in the database view test (dc990cb3c)
  <!-- src: apps/web/tests/modules/projects/database-view.test.ts:172 -->
- ignore the local `.zvec-grep` directory (72aefe4fb)
  <!-- src: .gitignore:122 -->
- retire stale references to the absorbed plugin scripts and lib bundles (c7ed590d5)
- add the pr-`<verb>` reference sections to the L1 design bullet (2242dbdb9)
- plan feature L1 for branch topology and PR review (7010c8d61)
- verify and close task 1221 (d1b0c3cfc)

## [0.4.9] - 2026-10-15

### Added
- flag HIGH-confidence docs claims that carry no source anchor (c57c17e7b)
  <!-- src: config/rules/docs/sourced-api-claims.yaml:117 (`cited-high-confidence`, severity info, absent from every preset) · HIGH -->

### Fixed
- run builder PR git/gh and relative status writes in the caller CLI context (1215) (a7f2d895a)
  <!-- src: apps/cli/src/commands/builder/pr.ts:30 (context.cwd/context.env), packages/app/src/services/pr-review/index.ts:126 (`createSpawnRunner`), :171 (injected runner else context-bound default) · HIGH -->
- strip any git global option run before the subcommand in the destructive guard (9b1291a1c)
  <!-- src: plugins/sp/lib/destructive-policy.ts:163 (`GIT_GLOBAL_OPTION`), :179 (`GIT_WITH_GLOBAL_OPTIONS`), plugins/sp/scripts/hooks/careful-guard.ts · HIGH -->
- redact malformed URLs instead of echoing a truncated prefix (4fe37719a)
  <!-- src: packages/app/src/workflow/actions/http-request.ts:75 (`redactUrl` catch returns `<redacted>`) · HIGH -->

### Other
- record the 1214/1215 session-review corrections (872135c86)
- add the 0.4.8 change log section (9f69fcb29)
- restore DOM teardown and tighten the workflow inline assertions (158d1469c)
  <!-- src: apps/cli/tests/commands/workflow/inline.test.ts:437 (reset the leaked exit code), apps/web/tests/modules/features/useFeatureActionProgress.test.ts, scripts/commands/run-tests.ts:80 (worker cap comment) · HIGH -->
- cover a mutation-capable builder PR operation under the caller context (0b15e74ba)
  <!-- src: apps/cli/tests/commands/builder/pr.test.ts, packages/app/tests/services/pr-review/pr-review.test.ts · HIGH -->
- cancel the 1214/1215 residuals after containing both inline (f0b43a05e)
- record the 1214/1215 worktree teardown (1ea71d6bf)
- update the indexed-context learnings (eba858dc8)
- write the dev-runall 1214/1215 close-out docs (7b2b730d8)
- reopen A91 and file tasks 1214 and 1215 (5b8de3478)

## [0.4.8] - 2026-10-15

### Added
- absorb history-anatomy, session-timeline, daily-summary, run-summary and step-profile into spur history|workflow verbs (PR-6) (305506463)
  <!-- src: apps/cli/src/commands/history/anatomy.ts, apps/cli/src/commands/workflow/summary.ts · HIGH -->
- absorb pr-reviewing and dogfood-testing scripts into spur builder pr | agent dogfood (PR-7) (cfe0e46b0)
  <!-- src: apps/cli/src/commands/builder/pr.ts, apps/cli/src/commands/agent/dogfood.ts · HIGH -->
- absorb wrapup, preflight, batch-plan, feature-verification and idea-handoff scripts into spur task|feature verbs (e303c4825)
  <!-- src: apps/cli/src/commands/task/wrapup.ts, apps/cli/src/commands/task/preflight.ts, apps/cli/src/commands/feature/verify.ts, apps/cli/src/commands/feature/handoff.ts · HIGH -->
- add spur workflow inline and workflow commit-guard transports (f6ce13757)
  <!-- src: apps/cli/src/commands/workflow/inline.ts, apps/cli/src/commands/workflow/commit-guard.ts · HIGH -->
- absorb quality-gate, residual-scan, task-diffstat into spur task gate|residual|diffstat (6e3bc90f3)
  <!-- src: apps/cli/src/commands/task/gate.ts, apps/cli/src/commands/task/residual.ts, apps/cli/src/commands/task/diffstat.ts · HIGH -->

### Fixed
- require strict completion for shipping readiness (e0eef87c9)
  <!-- src: plugins/sp/skills/code-verification/SKILL.md:448 · HIGH -->
- expand multi-part spurBin launch in history-anatomy (21d89c1aa)
  <!-- src: config/workflows/history-anatomy.yaml:259 · HIGH -->
- keep migration checks free of database boot writes (1212) (cfa2d9719)
  <!-- src: apps/cli/src/index.ts:101 · HIGH -->
- reject bump-ver --check with --push/--all instead of silently ignoring (1212) (a2f815913)
  <!-- src: apps/cli/src/commands/builder.ts:44 · HIGH -->
- route absorbed PR-9 surfaces through domain DB facade and .spur runtime paths (ae5a4158d)
  <!-- src: packages/app/src/workflow/run-cost.ts:309 (openExistingDb replaces createDbAdapter), packages/domain/src/index.ts:22 (facade export), docs/00_ADR.md:108 (ADR-011), apps/cli/src/commands/workflow/cost.ts:55 · HIGH -->
- align hook contracts and confine canonical temp storage (1211) (0c988257a)
  <!-- src: packages/app/src/services/run-storage.ts:87 · HIGH -->
- harden absorbed command boundaries and preserve launch argv (1211) (e0b444842)
  <!-- src: apps/cli/src/artifact-id.ts, packages/app/src/workflow/step-profile-cli.ts · HIGH -->
- conform plugin hooks to superskill's generic hook contract (6f232547b)
  <!-- src: node_modules/@gobing-ai/superskill/plugins/cc/skills/cc-hooks/SKILL.md:35,91 (canonical hooks.json + portable `superskill hook run` command form, installed 0.3.39), plugins/sp/hooks/hooks.json, plugins/sp/scripts/hooks/ · HIGH -->
- scope workflow fs-io exemptions and document new app exports (b33b66cf0)
  <!-- src: config/rules/strict/runtime-boundaries.yaml, packages/app/src/workflow/commit-guard.ts · HIGH -->

### Changed
- complete CLI script absorption and retire script infrastructure (1212,1213) (#26) (4c7808e62)
  <!-- src: apps/cli/src/release-ops.ts, scripts/commands/script-contract-check.ts · HIGH -->
- retire script-root/spur-bin script machinery, hook-only script contract (1213) (d34670206)
  <!-- src: plugins/sp/scripts/script-root.ts, plugins/sp/lib/spur-bin.ts — both removed in this commit · HIGH -->
- integrate script absorption programme (1211) (#28) (bfdb9d6e6)
  <!-- src: apps/cli/src/commands/feature/handoff.ts, apps/cli/src/commands/task/batch-plan.ts · HIGH -->
- sort the workflow-transport imports in the CLI entry (bc508a7ae)
  <!-- src: apps/cli/src/index.ts · HIGH -->
- route inline-driver callers to spur workflow inline and commit-guard (b2ea04d24)
  <!-- src: plugins/sp/skills/spur-dev/references/inline-pipeline-driver.md, apps/cli/src/commands/workflow/inline.ts · HIGH -->

### Other
- assert script-contract-check output and silence it in tests (8d14c07ce)
  <!-- src: scripts/commands/script-contract-check.test.ts · HIGH -->
- assert workflow inline verdicts instead of leaking them to stdout (2abb6c16b)
  <!-- src: apps/cli/tests/commands/workflow/inline.test.ts · HIGH -->
- record 1211 acceptance and the alignment verification (c535d2822)
- align sp plugin surfaces with the absorbed CLI (06e5b7047)
  <!-- src: plugins/sp/skills/spur-cli/references/builder.md · HIGH -->
- record ADR-065 manifest retirement and reconcile script-check references (8391d165d)
- update docs/help/how_to_customize_project_modules.md (024dd28ae)
- record hook infrastructure verification (1213) (f6fa5c15e)
- record forced verification and acceptance (1212) (b36709a5c)
- merge sp/runall-1212-1213-9fdf (1212,1213) — absorb PR-9 builder/workflow/self surfaces; retire script infrastructure (hook-only) (f570bb662)
- 1213 record/done evidence + A91 feature sync (71937d73b)
- task-pipeline R2 asserts the hook-only contract after 1213 retirement (e6f0df8f7)
  <!-- src: packages/domain/tests/planning/lifecycle-drift.test.ts · MEDIUM -->
- 1212 record/done + 1213 wip evidence (2be8492b2)
- reconcile placement/installation docs with the hook-only scripts layout (1213) (1d4096295)
  <!-- src: docs/design/harness-surface-governance.md · HIGH -->
- align Superskill pins to the documented 0.3.39 runtime floor (1213) (7f8386c98)
  <!-- src: plugins/sp/README.md:558 (documented floor), package.json:44, bun.lock:226, node_modules/@gobing-ai/superskill/package.json:3 (installed 0.3.39) · HIGH -->
- workflow cost cohort source is .spur/workflows, not config/workflows (1212) (42ced0f68)
  <!-- src: apps/cli/src/commands/workflow/cost.ts:55 · HIGH -->
- 1212 wip transition (e9a53fc3c)
- merge feat/builder-publish-cost-migrate-absorb (1212) — absorb workflow cost, builder publish + bump-ver --check, self migrate --check into the CLI (3b01cf777)
- updat tasks after refinment (604afe094)
- preserve temp identity in isolated CLI parity probes (1211) (ca8f41915)
  <!-- src: apps/cli/tests/workflow-inline/golden-runner.ts · MEDIUM -->
- merge remaining absorption plan into integration (1211) (720ec828a)
- decompose remaining script absorption work (1211) (993a7d805)
- merge hook conformance PR 23 into integration (1211) (dbd6c6d08)
- reconcile integrated CLI matrix counts (1211) (6be5e7e5d)
- merge builder PR 24 into integration (1211) (df8426934)
- merge history workflow PR 25 into integration (1211) (7648c8bd6)
- merge task feature PR 22 into integration (1211) (896729a0a)
- merge workflow commands PR 21 into integration (1211) (31f526f78)
- merge task commands PR 20 into integration (1211) (b9ac6cdd2)
- merge script absorption PR 15 into integration (1211) (6813390f6)
- integrate task 1211 handoff (fffe637e3)
- add task 1211 script-absorption and hook-boundary handoff (1284bbfa2)
- WIP fix publish-range test typing (handoff, see task 1211) (05963c3ff)
  <!-- src: apps/cli/tests/release-ops-publish.test.ts · HIGH -->
- WIP absorb publish, real-run-cost, pipeline-budgets, importer-schema-check, check-marketplace-version into spur builder|workflow|self (handoff, see task 1211) (5ad929fa9)
  <!-- src: apps/cli/src/release-ops.ts, apps/cli/src/commands/workflow/cost.ts · HIGH -->
- merge feat/task-gate-residual-diffstat-v2 (PR-3) into PR-6 stack base (f6bcda129)
- retire the plugin-owned Pi guard-extension (6b823fcc8)
  <!-- src: plugins/sp/plugin.json · HIGH -->
- merge feat/workflow-inline-absorb-v2 (PR-4) into PR-6 stack base (85d20265b)
- document the hook entry location and output contract (e88006e31)
  <!-- src: plugins/sp/README.md · HIGH -->
- record the 2026-10-15 boundary revision — hooks stay plugin-owned, PR-2a/2b/L and S-1 withdrawn (377838a14)
- capture golden outputs of the PR-5 plugin scripts before absorption (39b84ea6f)
  <!-- src: apps/cli/tests/fixtures/script-absorption-pr5-golden.json · HIGH -->
- freeze golden outputs of the inline-run and commit-guard plugin scripts (20a5f782b)
  <!-- src: apps/cli/tests/fixtures/workflow-inline-golden.json · HIGH -->
- record owner decisions — hooks under `spur self hook`, PR-review ops under `builder pr` (11f9169ac)
- retire one-off E71/E91 tools and move the test spur shim to tests/shims (5c405f63c)
  <!-- src: tests/shims/spur · HIGH -->

## [0.4.7] - 2026-10-14

### Fixed
- carry the stdout verdict in scheduler failure detail (49c724c5b)
  <!-- src: packages/app/src/services/scheduler-custom-job-service.ts:296 · HIGH -->
- preserve relative catalog paths after module split (1210) (7c94e3903)
  <!-- src: packages/app/src/services/workflow-catalog-scan.ts:60 · HIGH -->
- merge post-refactor review refinements (#14) (77e151f2b)

### Changed
- split commands/task.ts into commands/task/<verb>.ts (255d83949)
  <!-- src: apps/cli/src/commands/task/ · HIGH -->
- split commands/workflow.ts into commands/workflow/<verb>.ts (d84fd743c)
  <!-- src: apps/cli/src/commands/workflow/ · HIGH -->
- split commands/agent.ts into commands/agent/<verb>.ts (220f6f3e2)
  <!-- src: apps/cli/src/commands/agent/ · HIGH -->
- move agent-service.ts module-level helpers into focused modules (e69794944)
  <!-- src: packages/app/src/services/agent-doctor-report.ts · HIGH -->
- move workflow-service.ts module-level helpers into focused modules (a09b7eda2)
  <!-- src: packages/app/src/services/workflow-catalog-scan.ts · HIGH -->
- move task-service.ts module-level helpers into focused modules (a7ba83507)
  <!-- src: packages/app/src/services/task-section-bodies.ts · HIGH -->
- batch-create staged-file cleanup as try/catch (755831e51)
  <!-- src: apps/cli/src/commands/task/batch-create.ts:161 · HIGH -->
- split TaskService class body into verb modules (83b8d3420)
  <!-- src: packages/app/src/services/task-create-ops.ts · HIGH -->
- split WorkflowAppService class body into verb modules (f0114d23a)
  <!-- src: packages/app/src/services/workflow-run-ops.ts · HIGH -->
- split AgentService class body into verb modules (356a0e260)
  <!-- src: packages/app/src/services/agent-run-executor.ts · HIGH -->
- fold dispatch process executors into agent-run-executor (c3cdaa369)
  <!-- src: packages/app/src/services/agent-run-executor.ts · HIGH -->
- extract fleet dispatch deps builder in WorkflowEngineFactory (e3ca40b47)
  <!-- src: packages/app/src/services/workflow-engine-factory.ts:174 · HIGH -->
- merge CLI and service helper split (#11) (cf4783f74)
- merge service class split (#13) (a4cc1b3b5)

### Other
- teach CLI surface checks the commands/<noun>/ layout (b77d0b57a)
  <!-- src: config/rules/surface/check-cli-surface.yaml · HIGH -->
- mirror commands/task/ — split task.test.ts into tests/commands/task/<verb>.test.ts (75d1501c1)
  <!-- src: apps/cli/tests/commands/task/ · HIGH -->
- mirror commands/workflow/ — split workflow.test.ts per verb (475cd813a)
  <!-- src: apps/cli/tests/commands/workflow/ · HIGH -->
- mirror commands/agent/ — per-verb agent tests (8e5ddf363)
  <!-- src: apps/cli/tests/commands/agent/ · HIGH -->
- focused tests for commands/task/shared.ts and commands/workflow/shared.ts (a8f110d40)
  <!-- src: apps/cli/tests/commands/task/shared.test.ts · HIGH -->
- repoint citations of the split CLI modules and test files (06510dbe9)
  <!-- src: AGENTS.md · HIGH -->
- focused tests for the helper modules split out of the services (066a775cc)
  <!-- src: packages/app/tests/services/task-section-bodies.test.ts · HIGH -->
- merge origin/main into refactor/split-large-modules (PR #10 merged) (2cc013c28)
- focused tests for agent-doctor-report and workflow-trace-projection (0722bc9da)
  <!-- src: packages/app/tests/services/agent-doctor-report.test.ts · HIGH -->
- cover the per-verb branches the monolith tests left to the file average (e38cb2cde)
  <!-- src: apps/cli/tests/commands/task/check.test.ts · MEDIUM -->
- TSDoc for helpers the splits promoted to exports (ffc48bcec)
  <!-- src: packages/app/src/services/workflow-catalog-scan.ts · HIGH -->
- merge origin/main (0.4.6 release, verdict/persist-out fixes) into refactor/split-large-modules (4a4552814)
- refresh bun.lock workspace versions for 0.4.6 (d299ae152)
  <!-- src: bun.lock · HIGH -->
- regenerate inline-run bundle after workflowVersionLiteral move (7ec75d9fc)
  <!-- src: plugins/sp/lib/inline-run.generated.mjs:3065 · HIGH -->
- point TaskFeatureLink AC-body doc at the new owning classes (3a0d7d0e9)
  <!-- src: packages/app/src/services/task-feature-link.ts · HIGH -->
- unit tests for the extracted service modules (f59496994)
  <!-- src: packages/app/tests/services/agent-run-executor.test.ts · HIGH -->
- merge lockfile refresh (#12) (280ae88bf)
- sync merged PRs into local main (51bcccf62)

## [0.4.6] - 2026-10-14

### Added
- replace the database table rail with a dropdown selector (18879d6c6)

### Fixed
- block persist-out teardown on unforwarded durable verdicts (ace325d88)
- keep (req: R1) citations resolvable in AC identity lint (98b62be01)
- fail closed when the persist-out source worktree is missing (d49694932)
- fail closed on commit-guard git probe errors (1209) (ded49f65c)
- take AC evidence-rule exemptions only from the task file (b3a68afcb)
- certify coverage only against the canonical run that produced it (8a4cb8d3d)
- fail closed on unverifiable board module paths (1208) (5d6efc088)
- deny done when a PASS verdict cites test files that do not exist (2ca8cb5e7)
- mark all composite primary key columns as pk (206552cae)

### Changed
- remove the spec-without-executor-field and agent-default-executor shims (202b2312d)
- one VerdictAggregate type; fix the stale duplicated-rule note in the done guard (867a97733)
- delete unreferenced components and the unused domain types barrel (b4a40bec0)

### Other
- merge PR #10 architecture simplification into main (5bd15356a)
- extend commit-guard probe-failure staging tests (1209) (8239bffd0)
- strengthen fail-closed verification coverage (1208) (5ee056eb7)
- advance features A8 and H1 to done (1208, 1209) (1b6d45aa5)
- merge sp/runall-1208-1209-bdcd (1208,1209) — fail-closed board modules + commit-guard probes (738b46b6a)
- deprecate superseded task 1204, record 1207 validation (8cb75f85d)
- cap the root test suite at two parallel workers (c8d5ca0f2)
- add the 2026-10-14 architecture review (72b689e3b)
- drop the unused @dnd-kit/sortable dependency (986f1753e)
- resolve the workflow $schema package locally in the installed-twin fixture (2c347a39a)
- refresh bun.lock workspace versions to 0.4.5 (eb9210dda)
- file review tasks 1208/1209 and reopen feature A8 (bdcdae779)

## [0.4.5] - 2026-10-14

### Changed
- retire asserted-confidence machinery from the pipeline (F511) (3c4f14824)
- deflake the windows server-process graceful-stop timeout (95067746f)

## [0.4.4] - 2026-10-14

### Added
- land the board on the configured default module (a06d62bd7)
- hide the deprecated lane by default on the task board (31c21ec25)
- make tasks the default landing module (e84f7af82)
- gate done on unacknowledged low confidence receipts (1196) (fc356a3f1)
- grade review PASS answers with a Confidence level (1204) (7079a604f)
- treat deprecated tasks as terminal-linked and never routed (1191) (3b304c2e5)
- freeze new dependency edges onto deprecated tasks (1190) (071296062)
- scope quality gates to the commands that own them, add gitmsg --check (175655e7c)
- propose merges and feature links in a ready refineall batch (4ec4f4f65)
- triage each issue in a ready refine and cancel a task with none left (18de14e09)
- derive a confidence level and refuse an unlevelled PASS (1da984352)
- gate feature completion on a derived confidence level (5e5fc8ca8)
- carry a confidence level on feature-verification receipts (7a45d234f)
- add the deprecated task status to the vocabulary, lifecycle and guards (8d5788ca3)
- require a confidence level on committed verdict reports (6c90cf088)

### Fixed
- key importer schema drift on DDL content, not upstream version (157ec6e3c)
- keep interrupted full runs from failing other files (1203) (92b8043a6)
- certify coverage evidence only from completed canonical full runs (1203) (8e67f8ea0)
- synchronize generated gate and isolate receipt tests (1c3ff07b8)
- fix issue wiyh feature-service (ae19012a5)
- refine the residual-scan review-confidence gate (1204) (3cb2a448d)
- close the 1190 round-3 findings on the freeze guards (1b38971ef)
- resolve the default record verdict path against the injected task tree (5aafb4123)
- grade review-answer confidence in the residual-scan review gate (1204) (1b535109b)
- key the section matrix on TASK_STATUSES (1192) (afa8fb1bb)
- derive off-track task statuses from TASK_STATUSES (1191) (ead60d40a)
- stop the secret scan bare pass keyword matching prose (1200) (234983551)
- refresh the two stale script twins and put them in build:scripts (cb8849998)
- retry a timeout-shaped recheck once per input digest (1198) (f97fb391f)
- stop the secrets rule reading a PASS verdict as a password (1200) (aa242b5e2)
- re-enter Bun in the feature-verification Node twin (1197) (460df08d4)
- reword the receipt confidence comment so the secrets rule stops firing (351db01d5)
- serialize astro board builds with a cross-process lock (a44109b77)
- resolve absolute evidence and resultFile paths instead of joining them (eb57f0a40)
- re-emit two generated libs from the synced dependency tree (4d7a20c33)
- replace top-level await node builtin imports with process.getBuiltinModule (04778d61c)
- read SPUR_SKIP_GLOBAL_CONFIG through getEnvVar (env-var-hygiene) (f42d03de9)
- fail fast when the executor lock cannot be created (2752a670a)
- close hermeticity leaks that failed the gate off-CI (97c98759e)

### Changed
- deflake spawn/init-heavy tests under host contention (cff64e530)
- prune web component specs and fix act hygiene in hook tests (30317c0eb)
- bump @gobing-ai/ts-* deps to 0.5.28 and refresh generated lib (ab454967b)
- give the confidence E2E cases a cited suite-load budget (F51) (79a52d62c)
- pin producer-level refusal when a canonical run emits no tracefile (1203) (50bfc43b0)
- verify the feature-verification confidence grade end to end (F51) (101611992)
- append source-verification audit for API/library claims (863ed3111)
- cancel C2 lockstep catalog feature and task 1202 (913e153f1)
- merge verified review confidence close-out (1204) (4786ff254)
- record verified completion and wrap-up of task 1204 (e7ab1458f)
- refresh plugin libraries after dependency upgrade (1204) (5ef0eee01)
- merge main into sp/close-1204 before final verification (1204) (7af80bc8f)
- pin review confidence certification boundaries (1204) (dae78eaf9)
- upgrade project dependencies (1683cac14)
- add C2/C3 backlog features, reshape their seed tasks (980de99c4)
- add the corresponding test for the shared freeze predicate (f0575d9cb)
- verify the four declarations of the confidence-level vocabulary agree (46718be2c)
- name the task-lifecycle workflow definition without the runtime-forbidden config path (701951b02)
- move review-grading IO to core, restoring the residual-scan line budget (43fb05279)
- merge sp/fix-record-verdict-default-b7e2 — verdict path rooted at the task tree (fa22e088f)
- merge sp/review-session-fix — residual-scan review-confidence gate (1204) (489e10fe8)
- merge sp/runall-1190-1191-1192-c4a1 (1190-1192) — deprecated task vocabulary batch (5f8ac90b8)
- 1190-1192 batch learnings and inline-run-setup concurrency budget (3bbd99f89)
- close 1190-1192 verifyall with refreshed verdicts (6c85fd472)
- share one deprecated-task freeze predicate (1190) (22fd7e968)
- merge 'main' into sp/review-session-fix into sp/review-session-fix (3af9c0114)
- document leaked gate process trees and one-gate-per-tree (1ac3de189)
- merge main into sp/runall-1190-1191-1192-c4a1 before verify (1df7ad359)
- close tasks 1193,1195-1200 with pipeline verify results (8907f63cc)
- pin decide catalog fallback for unreadable evidence (1193) (c598c121e)
- pin the review-contract citation check at the gate, independent of Confidence (157e26a86)
- 1190,1191,1192 batch close-out writes (090dcc351)
- record the deprecated status vocabulary, guards and surface closure (1192) (03dcad182)
- merge 'main' into sp/runall-1193-1195-cbc3 into sp/runall-1193-1195-cbc3 (050faca39)
- merge sp/runall-1193-1195-cbc3 (1193,1195) — clef state fix + lockstep 0.5.26 pins, R5 confidence-level verification (a493ad488)
- file 1203 for the interrupted-run coverage artifact (50e9e8a32)
- verify the confidence-level thresholds through the real clef driver (34893e5a7)
- dev-runall 1193,1195 batch writes (a1757526a)
- fill 1200 References, file 1202 for the lockstep-pin detection gap (69e124a2c)
- merge sp/runall-1197-1198-1199-23b1 (1197,1198,1199) — Node-twin Bun re-entry, contended-gate retry, anchor-qualifier isolation (a0fad8c09)
- isolate the anchor-qualifier fixtures from the live checkout (1199) (dfbbfd01b)
- record the canonical landing-gate pass for 1200 (5422ea252)
- budget the repeat load-flakers per test, keep the suite default at 20s (0e7e66a7f)
- ready-refine 1195 and 1197-1200 (14bffaa49)
- re-estimate after a refine triage and propose shared steps for complementary tasks (7d8429d6f)
- file the gate-contention follow-ups (1198-1200) (4a3649ae1)
- hash a fixture repo in the digest tests and give the suite load headroom (4dab6bcc0)
- describe the test key instead of citing a run artifact (1b0176ccb)
- merge sp/runall-1193-1195-1068 (1193) — decide evidence-path regression coverage (9ecda20e7)
- add decide evidence-path regression coverage (91473cfb2)
- close 1196 (feature-verification confidence gate) and file 1197 (c7d757f6f)
- regenerate the feature-verification argv twin with the confidence flags (8610a2744)
- record the ready re-audit corrections (3f67314fb)
- record the ready re-audit corrections (d7279aa84)
- build the child test env through the config layer (f8a760e0b)
- re-scope R3 to the shipped parallel default with the unmeasured debt named (a383b581f)
- own the hermetic environment at the test entry, not just in the preload (0eff2b33e)
- correct the stale calibration counts in the verdict-confidence header (62fc77948)
- link the clef defect to P1 for traceability (527b705da)
- record the deprecated task status verification and file the gate findings (202bc8783)
- merge chore/tool-pins-and-verification-sync — tool pins, docs, verdict-confidence rule (6334f6bad)
- refresh the generated plugin scripts on the 1.4.3 bundler (df88be6be)
- record the shipped parallel default and flag the R3 conflict (fd8cfa2f8)
- state the 1.4.3 Bun floor and the re-checked command surface (e6b87a709)
- bump node, biome, cog and lefthook to their current pins (a5d42eea2)
- merge chore/bun-1.4.3 (#9) — Bun 1.4.3 upgrade and parallel gate run (5715de2e8)
- merge perf/break-import-cycles (#8) — break import cycles and top-level await for parallel tests (65539b21c)
- merge chore/test-gate-overhaul (#7) — hermetic, faster unit gate (515b01505)
- plan task-level deprecated status feature and task batch (4cbbcc033)
- merge 'perf/break-import-cycles' into chore/bun-1.4.3 into chore/bun-1.4.3 (852f22502)
- detect top-level await via the TypeScript AST, including multiline destructures (35fdd3eb8)
- merge 'chore/test-gate-overhaul' into perf/break-import-cycles into perf/break-import-cycles (3a4c0282b)
- document that SPUR_SKIP_GLOBAL_CONFIG skips the global rules layer (5fe927096)
- replace Bun-only fs/promises exists with an access-based helper (8a91087c9)
- upgrade Bun to 1.4.3 and run the gate test suite in parallel (d6189d3ab)
- cover project-process fallbacks, signals and real socket probes (c653f5ebe)
- keep the gate test run serial until Bun merges parallel coverage correctly (cabc89d92)
- carry fs exemptions to modules extracted from exempt files (7ab02b477)
- run the gate test suite with bun test --parallel (1c55fa218)
- break runtime import cycles in app, domain and config (79667a2fb)
- restore the events shim tests required by require-corresponding-test (adf961abf)
- cover the non-missing-table rethrow in listAddressedSpecIds (5c9d6976d)
- prune mechanical tests and two dead empty modules (5e071abcc)
- cut the slowest gate files (f2b818558)
- re-assert the config-skip switches before every test (24d8000b6)

## [Unreleased]

### Changed
- project-layer `feature-lifecycle.yaml` overrides must be re-synced to gain the `deprecated` edges
  (ADR-136); until then the graph refuses `→ deprecated` as an undeclared edge. Source of truth:
  `config/workflows/feature-lifecycle.yaml`.

## [0.4.3] - 2026-10-12

### Added
- own workflow and history measurements in domain queries and app services (1178) (b7e262a2d)
- name the consumer that requires a retired inline-run export (724aad455)
- calibrate the sourced-claims backstop and check claim confidence (57a876f3b)
- add the Projects Database tab with paged grid (88ac88985)
- enforce one WBS per file on the per-task check path (301afaa94)
- machine-check the review report's citation and confidence contracts (0bf965d63)
- read-only project database browse API (c56652073)
- reclaim expired .spur/run scratch in workflow clean (83e5f6d60)
- canonical deprecated feature status with guarded consumers (F42) (0645e70fc)
- require a confidence level in the review report (78cf054ec)
- check hook source layout and lib boundaries (40b5749da)
- show decision maker readiness marks and add --probe (40574d0b7)

### Fixed
- degrade daily-summary history instead of exiting without Bun (1178) (ff1c1c722)
- tolerate a missing verdict in the failure report (1178) (4d4218ac9)
- close the 1185 stale-consumer review residuals (b5ef4d9d3)
- fail open on an ambiguous stale-consumer attribution (1185) (22b85dcf0)
- mark a server-truncated grid cell as truncated (63e1cbf09)
- exclude a section reference from the version-claim scan (ae8c38d1e)
- mark server-truncated cells in the database grid tooltip (1184) (0aeb16dbb)
- align maker-liveness criteria wording with its spec (1169) (0d8339d20)
- settle the database filter before reading the server (59c2e6013)
- bound the database browse page and offset above (45465ed47)
- stop the @/ui test mock from breaking later suites (b6dd3e64c)
- resolve the inline-run app entry from the lib directory (a01ceb3f2)
- decode the /api domain-error envelope in the typed client (d6448d3ff)
- release local decision workers when commands finish (aff188f22)
- spell decision probe reasons for operators (6973fd536)
- cite durable evidence in the unforced close reason (f4b45cddb)
- honor decision readiness output contract (1172) (e9083c516)
- validate liveness probes before maker calls (1171) (a9b11865b)
- retain unused configured default in readiness (1170) (10a17113d)

### Changed
- record 1178 review-residual closure (1178) (1b4ec6447)
- record 1178 re-verification evidence (1178) (eee65716a)
- record 1177 re-verification evidence (1177) (a2ef6ab6e)
- record 1176 re-verification evidence (1176) (065d4bd1f)
- record 1175 re-verification evidence (1175) (c40f83410)
- updat tasks after verification (ae40967eb)
- resolve the drift fixture path from the test file, not the cwd (1175) (964bd5da7)
- record 1185 re-verification evidence (1185) (7fd866a51)
- regenerate the inline bundle on the merged base (1178) (79b1072f5)
- note the 1178 post-rebase re-verification and the gate budget (1178) (9b73bdcc2)
- declare a 20s per-test floor for the full suite (1178) (150f742ec)
- record 1178 verification PASS and mark it done (1178) (5c8524411)
- cover the run-summary and inline-entry paths the gate measured short (1178) (c619350e1)
- close the 1185 review residuals and withdraw 1189 (840b7f4bd)
- record 1187 re-verification evidence (1187) (b71c24aad)
- guard the feature DTO key sets against one-sided drift (1187) (39b949c68)
- record 1185 learnings and sync the execution-economy satellite (8f9a9c58f)
- record 1185 verification evidence and the residual follow-up (d0ab73135)
- re-verify G631 tasks with fresh evidence (1183, 1184) (8ae5f02e2)
- drop the false OpenAPI claim from the database DTOs (22300c4c7)
- exercise the review confidence contract end to end (e9bd6fcbe)
- re-verify G631 tasks with fresh evidence and re-anchored citations (1183, 1184) (356539693)
- re-verify F42 tasks with fresh evidence and re-anchored citations (1179, 1180, 1181, 1182) (07aa12993)
- re-verify P11 tasks with fresh evidence and re-anchored citations (1170, 1171, 1172) (20eb67d6b)
- cancel 1186 and 1188 with their fixes landed (1186, 1188) (3e1251018)
- upgrade project dependencies (49fd6293b)
- record G631 done in the Projects ledger (G631) (3debad543)
- record 1184 verification PASS and file its follow-up (1184) (654133394)
- upgrade project dependencies (9181ddc18)
- regenerate the plugin bundles for ts-* 0.5.24 (0a0be6aaa)
- drop the clock from the envelope equality assertions (76eeede8b)
- regenerate the plugin bundles for ts-* 0.5.23 (e2e0ca2c5)
- upgrade project dependencies (57a1a10cc)
- close 1187 — gate restored after the ts-rule-engine bump (1187) (12c3ea45e)
- record 1184 verification evidence and its follow-ups (1184) (63f148619)
- pin the client feature DTOs to the contract schemas (73219e093)
- upgrade project dependencies (412efed61)
- record 1183 verification PASS and file its follow-up (1183) (d1a3b96f1)
- index the F42 deprecated-status dogfood report (26f3b7c1d)
- activate G631 and re-scope 1183 to the server half (e2fbb8042)
- re-record the F42 verification evidence (469f7ea02)
- cover every refused exit from deprecated (1179) (e19c683e5)
- cover the deprecated status filter selection (1181) (c6e313a9a)
- file A33 task 1185 for a stale consumer over the retired bundle surface (5c942653d)
- record the runbook gaps the F42 batch run surfaced (377bc1147)
- state the defensible confidence level in the landed reviews (9acc1bc5d)
- record the worktree setup gaps and the receipt-less host path (bda4858fb)
- merge 'main' into sp/runall-1174-1178-81794 into sp/runall-1174-1178-81794 (a725008fd)
- re-file 1181's residuals as 1185 after the F42 merge (479bdcfaa)
- merge sp/runall-f42-5422 (F42) — deprecated feature status with guarded consumers (53a377646)
- require a same-cell citation for external claims in review findings (adb8ae6e9)
- retire the DB/DAO bundle surface and share entry resolution (8f51a752d)
- own the feature-verification receipt pass (efd78f058)
- name the 1176 R2 composition blocker (1176) (e83fa546f)
- record 1176 partial progress (1176) (e52ac7059)
- record 1163 done in the G63 ledger (f8e320352)
- plan the G631 Projects Database tab (G631) (02a73b363)
- correct deprecated-status anchors and guard messages (a80858f46)
- own the readiness admission and task-triage policy (8d9880515)
- relocate the eval corpus to the plugin test owner (e854f9958)
- move hook cores to lib and hook suites to the plugin test owner (4e53ea4f8)
- freeze F42 tasks at implement-ready depth (F42) (c1a8575dd)
- plan F42 deprecated feature status (F42) (cd87ee3ff)
- record 1173 verification PASS (1173) (c26b2a714)
- record process-lifetime ownership for decision makers (5cf0521a2)
- point the ADR detail and prototype record at their new owners (e3222228a)
- retire the local release forwarder and stale gate-lock prose (c4d8d2795)
- reconcile the gates after the lib extraction (d5e37cd51)
- bump the decision-observability updated_at (e0c0d749c)
- pin HOME so the rescue E2E ignores the global config (0d28c56bf)
- retire the config and analysis prototypes into real tests (dcbd75aca)
- move dogfood and daily-summary cores into lib (620e62a86)
- pin laya-local worker release and fix diagnosis docs (0c568f5f8)
- define script ownership and plan A91 consolidation (72372bdf8)
- pin the confidence level's boundaries and catalog anchor (fd89d6ecb)
- record P11 re-verification PASS (1172) (a42263ccb)
- record P11 re-verification PASS (1171) (691e4b93c)
- record P11 re-verification PASS (1170) (aa2af04b7)
- record P11 re-verification PASS (1169) (ae226b3a9)
- reconcile readiness CLI audit (1172) (0fd334bf8)
- reconcile bounded probe audit (1171) (4804e8eb0)
- reconcile readiness mapping audit (1170) (f6f8a8f31)
- reconcile liveness catalog audit (1169) (770708c5b)

## [0.4.2] - 2026-10-11

### Added
- implement faster default gate without lowering 90/90 coverage floor (1154) (2b66604a8)
- register the local laya decision driver (40ce521a1)
- add decision volume trend chart with success rate and inline severity breakdown (ae8154d61)
- carry the host-native session id next to the spur session (6cf6ca0a3)
- restore live message updates in the conversation view (db124046f)
- implement mark-read end to end with a message.read event (cf738b6c5)
- keep live registry lock owners exclusive past retry timeout (1157) (aafc0e905)
- require project ownership before signaling listener in registry and CLI cleanup (1156) (a44023abf)
- gate ledger teardown on host-native session ownership (1159) (acc2f5f0c)
- add dev-runall --mode auto and retire dev-parallel (e1356ca50)
- sanitize raw HTML in Board Markdown previews (1162) (0505d8c6f)

### Fixed
- mint unique session ledger ids (1166) (e11f4123b)
- parse inbox offsets independently of the page-size ceiling (1164) (242458f7c)
- revalidate the PR head throughout review wait polling (1161) (68a32989d)
- parse raw numstat paths with -z for sensitive routing (1160) (0cd63a861)
- reject physical overlap before bundle-config cleanup (1155) (253ba71d5)
- reset member terminal state when switching agent identity (1163) (8010269f8)
- exempt @home-node from the DD-09 sweep and compute task-local orphans (1153) (d8d69cb4e)
- redact quoted JSON credentials in tool summaries (1158) (c05baa65f)
- tolerate missing learnings status in repair state (1152) (332a46296)
- stop full quality gate from failing on load-sensitive timeouts (1150) (0de86eda4)
- segment pi skill invocations as operator prompts (1151) (b13ffaf91)

### Changed
- remove gate-lock mechanism and simplify quality-gate (f1d3c2caa)
- merge sp/runall-1150-1154-a739 (1150,1152,1154) (e697b03ab)
- regenerate the inline-run bundle (b3c913521)
- silence git worktree output leaking into the dots reporter (06428a320)
- run stale-project probes outside the registry lock (1167) (917dcaf51)
- append batch learnings for 1156,1157 (ea0a21fb7)
- record learnings and doc-sync for 1156,1157 (c4b965115)
- merge sp/runall-1156-1157-b510 (1156,1157) (ae5be18e1)
- regenerate quality-gate twin for migration 0053 (42e0edfee)
- record re-verification evidence for the landed runall batch (8c01e537f)
- widen the --from workflow run aggregate case timeout (1dfb24d26)
- merge sp/runall-1158-1159-2268 (1158,1159) (b53343861)
- update bundle artifacts after 1156 CLI changes (477be30e0)
- append batch learnings for 1158,1159 (9243a73a7)
- record learnings, architecture and feature status for 1158,1159 (ad2c19714)
- merge sp/runall-1151-1165-af998a (1151,1153,1155,1160,1161,1164,1165) (95c9119af)
- append 1151,1153,1155,1160,1161,1164,1165 learnings (7fe5279d3)
- name the run scratch subdirectory in the inline driver setup (13b376c2b)
- repoint 1162 evidence anchors to the landed test lines (aa51dafa8)
- pin the landing-record and reconcile failure diagnostics (1165) (7372e65c2)
- updat tasks after refinment (419c8eed7)
- updat tasks after refinment (df5718076)
- updat tasks after refinment (13da1554f)

## [0.4.1] - 2026-10-10

### Added
- emit the execution summary from the run close step and split time by actor (1146) (bd8a1ae94)
- integrate runall 1137,1144,1147 batch onto main (1bf7f10ef)
- runall 1137,1144,1147 batch writes (guarded lifecycle writes, history-import scope, wrapup scope guard) (6b26e95b1)
- light-tier iteration checks and the implement-probe/tree-freeze contract (1142, 1135) (29dee6d70)
- shift executors on a host-quota pre-dispatch failure (1134) (8546948a1)
- retarget done_reason evidence pointers and gate the class with a rule (1140, 1141) (d4bf507ce)
- own-tree run-trace emission, emitter-measured durations and gate reuse identity (1136) (1d4f1a680)
- reject a confidence level the verdict evidence does not earn (c279b8712)
- host-wide gate lock, commit guard, runbook split (748ab833d)
- write-time task normalization, parent-status link guard, auto-fix-first gates (1132) (492052d80)
- suppress exclusive scheduler collisions and forward database url (43810e8ad)
- parse pi transcripts in session-timeline (1130) (d2a96133b)
- add refresh button to the decisions observability tab (4fb2f9150)
- reject hedged uncertainty phrases in MET verify-answer rows (f46bde74f)
- derive confidence level (HIGH/MEDIUM/LOW) for decision receipts and log rows (b3b6c304d)
- name stale installed-bundle skew instead of TypeError (1120) (2abda913e)
- sync holds done at verifying until feature-verification receipt (1119) (e9222eef9)
- leak async launcher env to digest check and record-self (1117) (14a613824)
- migrate task-pipeline decides to the decision catalog (tasks 1115, 1116, 1114) (0d897cfee)
- task 1122 review PASS-edge review-gate enforcement (R1-R5, AC1-AC4) — verify PASS, H15 1122 done (65d36e3d7)
- add sourced-api-claims advisory rules for docs corpus (a94f9f431)
- persist decision invocations to decision_logs + Board Decisions tab (task 1100) (584fea1de)
- migrate the decide action to catalog references (1094) (96a402d6f)
- require a usable confidence level at the done gate (1117) (164799b39)
- add opt-in deferred quality gate for parallel batches (H15/1111) (c523a3421)
- raise implementTimeoutMs default to 45 min (1108) (32c529a4a)
- scope task migrate-anchors to one file and run it in the implement stage (H15/1109) (f71c91c04)
- close event contract gaps — input rejection ordering, backstop lifecycle, full run correlation (1113) (72b922bca)
- raise implement dispatch budget to 45m and honor it on the inline host (H15/1108) (a64ac29d9)
- enforce confidence level on verdict artifacts (1068 R3) (e47641d91)
- project two-layer A-Z/1-9 plan from state display annotations (1104) (abed2befd)
- register worktree runs in projects.json for the board switcher (5e2065a0c)
- split wayfinding into worktree-isolated /sp:dev-find-way (ed40f773f)
- route evidence-mode operator gates through gate-evidence catalog decision (P1/1099) (4f682cb96)
- rescue unparseable idea-pipeline signals with catalog decisions (P1/1097) (e36a1636a)
- rescue ambiguous history-anatomy verdicts via anatomy-validation-verdict (P1/1098) (3d4024c6e)
- report decision reliability from recorded decision events (P1/1096) (93f19a02f)
- emit decision lifecycle events and persist them to the system event ledger (P1/1095) (c59d9312c)
- tag agent spec rows with their source and document slugged fleet ids (7e2131868)

### Fixed
- ensure task-pipeline confidence row jq filter parses under jq 1.7 (8688829fc)
- prevent quality gate lock inode race and clean confidence row substitution (4b002e8a8)
- triage cross-scope review findings and file remediation tasks (d79f4484c)
- expose inline run persistence failures and refresh task evidence (21466201e)
- declare doc-sync checks before the contract-repair edge (acb737071)
- scope the worktree evidence check and name its skips (1148) (e4ea66f28)
- grade terminal lifecycle duplicate runs as non-fatal bookkeeping (1149) (9878e4ce8)
- readFile already returns a string, so drop the no-op toString (a448f4d7d)
- carry the confidence row into the durable verdict artifact (e671b8526)
- resolve cited artifacts in the invoking scratch plane (5271b94e5)
- emit listening feedback and board status on server startup (8904ced9a)
- back up the config before an executor availability rewrite (3bc1c419a)
- measure the pi host transcript in session-timeline (1138) (1e80f396d)
- unblock housekeeping from legacy evidence-migration failures (1139) (325133392)
- structured parent-feature-status error on task update (1132) (173f4126e)
- fix RUN_ID before commit-guard start (1129) (d1b38058a)
- reclaim torn lock markers by marker pid (1127) (c1a492302)
- declare runShellCommand's extraEnv parameter (c4bfed9d2)
- keep fenced examples intact, make the guard test discriminating, report only written normalization (ee8d5dded)
- adopt importer 0.5.19 and warn loudly on unmatched --session (63a38285e)
- raise fetch timeout and abort in-flight history requests on unmount (15adfeac0)
- persist shell invocation into workflow action traces (1d9c84ec9)
- align R-item regexes and treat verifying-parent runall preflight as reported (1132 groundwork) (65a63fda5)
- close F3 acceptance gaps in move audit and receipt fixtures (1b51fbafa)
- route --decide bundle imports through the version-skew guard (64f276661)
- declare full-line AC identities in verify-answer lint (1118) (c905d6d44)
- narrow gate-language checker vocabulary against composition prose false positives (1112) (92a451aeb)
- return F91 to active while tasks 1112/1118 remain open (ff9d3f0cc)
- strip dangling surrogate from truncated batch titles (cb765662f)
- keep batch plan title truncation surrogate-safe (1104) (877d164f7)
- give each withConfig caller its own config view (8b7abc87b)
- replace bracket access with literal keys to satisfy biome useLiteralKeys (049612810)
- tighten decision noun error handling and show contract (aea8a14f5)
- give release git pushes a timeout beyond the pre-push hook chain (b8c8e9a54)

### Changed
- verify the confidence level itself in session-review findings (00c320e27)
- pin the worktree rebase-state and gate-runtime lessons (92440a7da)
- refresh the 1144-1147 verdicts and retire the residuals (3dd391b7d)
- record the worktree-rebase trap and the full-gate lock rules (a95ac7945)
- pin the close-summary, landing-reconcile and confidence contracts (8a7995568)
- drop the stranded duplicate HistoryImportResult TSDoc (1933bc4fd)
- record 1148 verification and close it (6f4ea58eb)
- updat tasks after verification (8f198a3f5)
- renumber this batch's follow-ups off the collided 1150/1153/1154 (b844145fc)
- bring main's post-batch commits into the integration branch (b449fcbdb)
- file the home-node and faster-gate work (a467c552f)
- update the task CLI reference (2c1a4e25c)
- regenerate the inline-run bundle (0405ed1d2)
- mute stdout in the inline dispatch-failure tests (3ad03de8d)
- give the subprocess banner tests a 30s timeout (1326281bc)
- updat tasks after refinment (9bed16c12)
- file three follow-ups from the session review (0ab1569d8)
- pin the worker iteration order and the null-dispatch rule (e1a9ea1be)
- verify the verdict answer lint gate at the command surface (confidence level × "it could") (c15c6ad11)
- regenerate the inline-run bundle after the 1142/1135 landing (63e61ba52)
- flag a stale session-timeline adapter instead of reporting empty totals (session review) (02c4318ef)
- verify the confidence level against uncertainty phrases ("it could") (f896aa5ee)
- merge main into the 1142/1135 batch branch (4b7585575)
- regenerate the inline-run twin after the merge (891abac4c)
- merge main into sp/run-1134-5c52 (1134) (b88513b4f)
- record the scoped-rule-gate leak (1134 run) (66a7da6b0)
- pin the confidence row against the guards at every level (1134 run) (0c3942de5)
- regenerate plugin bundles for the ts-* 0.5.21 engines (a28c18728)
- upgrade project dependencies (44d42fb75)
- dev-run 1134 wrap writes — learnings, feature B6 → verifying (0b4025191)
- record fresh re-verification evidence (1138, 1140) (95a09dd28)
- assert the scratch-evidence rule names its uncovered class (1141) (d9ee57c2a)
- mute trace-runner stdout in inline-run-setup tests (60f827877)
- document done_reason retargeting in migrate-anchors (1140) (90e6b7577)
- file 1149 — worktree transitions cannot land their task-lifecycle row (E71) (847eb76d9)
- merge main into the 1140/1141 batch branch (fe1de2923)
- updat tasks after verification (23ce29bb7)
- use a placeholder for the AC6 phantom-citation example (1139) (cbc91a9dc)
- regenerate the plugin lib bundles so the determinism guards hold (1139) (3a915a948)
- pin the shared confidence taxonomy across its three declarations (1139) (841749262)
- record the 1136 wrap-hop outcome and the landed-gate re-run (1136) (0304f3830)
- cite durable drill evidence and the 1132 receipt as an artifact, not a path (1136) (c021837d4)
- merge main into sp/run-1136 (task 1136 worktree integration) (bfd066a82)
- record the 1143 session in the memory log (9af353f25)
- dev-run 1143 batch writes (df4d8b847)
- refine tasks 1134 and 1135 (17d06fe18)
- refine tasks 1136-1145 and file tasks 1146-1148 (2cf7da99f)
- reopen B6 and E71 for new tasks (788c90638)
- refresh re-verify evidence for tasks 1130, 1131 and 1133 (46434651f)
- add task 1133 run time breakdown and root cause analysis (6a4a2e0c1)
- add the stop-hook recurrence evidence to 1145 (f637e2770)
- reopen A33 and E2 for the newly filed tasks (a50d8e58a)
- triage the 2026-10-08/09 session findings (802d66b63)
- file 1140 and 1141 for the run-scratch consumer invariant (3667c665a)
- state the run-scratch consumer invariant in ADR-131 (a42f1e509)
- merge sp/run-1133-c3f1 (1133) — reject a confidence level the verdict evidence does not earn (258985f0b)
- refresh the E5 task table with 1130 and 1131 done (63e304009)
- merge sp/runall-1130-1131-b70b (1130,1131) — pi transcript timeline, importer 0.5.19 adoption and loud unmatched --session (b68a1a355)
- updat tasks after refinment (77177ebe5)
- pin worktree step headings defined once (1128) (c4eafae3d)
- land the H1-batch findings on 1135/1136/1138/1139, reopen H1 (74be2ec79)
- correct four driver/review contracts from the H1 batch (95ce244b6)
- file 1139 — housekeeping blocked by legacy evidence migration (cce4fda3a)
- document DEFAULT_FETCH_TIMEOUT_MS (ccda2e900)
- replace the broken merge-tree conflict probe (23bfbf62c)
- drop an unresolvable run-artifact citation from Testing (4ee48408e)
- merge sp/runall-h1-1127-1129-7644 (H1) — host-wide gate lock, commit guard, runbook split (50241c38b)
- file the feature-status funnel and pi session-timeline tasks (1e651300d)
- file executor fail-fast, implement-probe/tree-freeze, and run-record integrity tasks (5f8986d7c)
- sync satellites and capture 1130/1131 learnings (d3f8223a7)
- skip stale bucket scan on freshness check and batch marts (ba81af85d)
- format cast in action-trace.test.ts (552fda2d9)
- cover shell invocation trace stamping and kind-threaded tail projection (333dc66c2)
- record session-review filings for E5 and task 1131 (d90f105dc)
- reopen feature H1 to active (operator remediation ahead of H1 runall batch) (4ca4c5975)
- updat tasks after refinment (cbf70b7e0)
- preload the root test setup from the workspace bunfig (6031eaef8)
- sync raw-json rule baselines to the 50-rule registry (c36c9c459)
- re-anchor 1117 verify evidence to post-refactor lines (5e1d8b47c)
- re-anchor verify evidence citations after refactors (c07deca7f)
- drop CONFIDENCE_LEVELS export for the level type comment (76053a225)
- keep no-backend decision tests hermetic under operator credentials (280379eed)
- document Gherkin-fence AC citation rule after 1118 verify retry (a8107ff58)
- re-anchor verdict evidence citations after refactors (987288bf9)
- record isolation-rerun protocol and mark 1112 P2 disposition (fd108014d)
- refresh timeout-boundary citations after driver default note (4325b71b5)
- sync updated_at projections for tasks touched by feature sync --all (e39cd7732)
- feature sync --all status projections after batch runall (1117, 1119, 1120) (fdf05d19b)
- merge sp/runall-1117-1119-1120-3245 (1117, 1119, 1120) — batch runall (42ba0685f)
- F91 close-out — 1112 and 1118 done after full-gate PASS (verify artifacts recorded) (1fc8e37de)
- merge main into sp/runall-p1-723834e9 (P1) — reconciled workflows config key, regenerated plugin libs (78ac91ad6)
- cover all four colon forms in AC identity resolution (1118 AC1) (36f274590)
- drop forbidden build-time path literal from fixture recapture contract (0697) (f0468d1ab)
- 1122 Solution anchor refresh to post-refactor line numbers (febed019c)
- merge sp/runall-h15-150b (H15) — tasks 1121 (WT merge/cleanup), 1122 (review PASS-edge review-gate enforcement) (973f58453)
- merge singular workflow config section into workflows (4c407d2a9)
- H15 sync to done (1121, 1122 complete) (c4874305e)
- document raw-json fixture recapture contract (0697) (1c0c83909)
- task 1122 review-gate fixes (script under budget, app-service extraction, env hygiene) (46a401a14)
- merge sp/runall-feature-f91-2add (1112) — narrow gate-language checker vocabulary (1b6857d00)
- task 1122 partial review-gate implementation (timed-out implement worker) (39661fa59)
- recapture 0697 raw-json byte-identity fixtures for docs rule category (52a772eda)
- regenerate sp plugin gate bundles (importer schema 0.5.18) (3728420c0)
- complete feature E91 (history read path) — status done after feature-verification PASS (da33161fd)
- record E91 history-read-path dogfood in ledger (feature completion evidence) (900d1e568)
- revert out-of-scope test-fix child edits before 1121 recovery attempt (1cc13bc20)
- task 1121 partial recovery state — test-fix dispatch timeout (run runall-h15-1121) (55b25b6f1)
- upgrade project dependencies (18420f471)
- record F91 corpus gate-integrity dogfood in the ledger (53788056c)
- updat tasks after refinment (7651b9b36)
- updat tasks after refinment (4df2bc533)
- updat tasks after verification (bc9d8cb85)
- drop the 1110 citation to a brief file that no longer exists (217d10693)
- refresh H15 task roster — 1121/1122 filed under H15 after the batch (a797eaca0)
- guard both 1108 timeout-boundary record strings in the driver contract (a3aa4cb23)
- merge sp/runall-feature-h15-abf3ff (H15) — batch execution performance (3a37002cd)
- merge main (sync) — supersede 1123 with 1068 R3, sync engine 0.5.17 (afe7b7849)
- renumber 1117 → 1123, mark superseded by 1068 R3 on main (b6558d704)
- wrap hop doc-sync for H15 — versions, architecture note, feature status (dd30f0ff4)
- file defect tasks 1117-1122 from the knowledge-kit batch (04e1def32)
- record 1108 review report and pass verdict (7f8ce1eb8)
- halt 1100 at pickup with handoff marker (batch af68) (97920f1db)
- record the H15 batch-execution dogfood report in the ledger (H15) (235159bdf)
- add confidence field to section fixtures (1068) (9920ce29a)
- raise timeouts on subprocess-spawn-heavy flaky tests (db3b31a73)
- pin plan publish as the first tool call in dev idea/plan/run (d2fe1f460)
- ship the verify-answer anchor rule and the implement CLI pin as skill gap-fills (H15/1110) (fdff97885)
- close I13 residuals in place and drop follow-ups 1117/1118 (377feef70)
- record I13 force re-verify for 1101-1105 and file residual follow-ups (dbddd4f19)
- record operator evidence bar for P1 adoption tasks 1114-1116 (a0d80a242)
- backfill requirement ledgers for I13 tasks 1103-1105 (73e23dac1)
- add decision to index and format lead paragraph (41388477d)
- record runall-P1 pilot evidence and D62 criterion mapping (H15/1107) (3d9ffdce9)
- pin decision rescue ordering and persisted gate rows (1106) (6cd656153)
- I13 done + dogfood ledger entry (dev-runall feature:I13) (6e0945aa9)
- I13 two-layer plan dogfood report; feature sync (dev-runall feature:I13) (0c8d55414)
- 1105 review/verify record, done (dev-runall feature:I13) (bfde3b0a8)
- publish the generated two-layer plan first in dev workflows (1105) (b8f429337)
- 1104 review/verify record, done (dev-runall feature:I13) (74c60a076)
- 1103 requirements checked, done (dev-runall feature:I13) (eb2c40e77)
- 1103 record + done (dev-runall feature:I13) (8152c557d)
- bump ts-dual-workflow-engine for state display metadata (1103) (0b867270f)
- 1103 todo → wip (dev-runall feature:I13) (313319dbd)
- record 1103 solution and move to wip (dev-runall feature:I13) (28d3c3e2f)
- updat tasks after refinment (656fda08a)
- apply P1 review corrections to 1100 and 1106 (f585acd70)
- split task 1094 into framework and decision slices (1af11c60e)
- gate P1 slice starts on decision evidence; file 1113 (e741ded52)
- refine H15 batch tasks 1107-1112 to implement-ready (064a2d201)
- re-home batch-execution performance set from transient root R to H15 (cfa8355ae)
- 1111 depends on 1107 (deferQualityGate design cites the D62 pilot evidence) (2d35211de)
- file feature R batch-execution-performance productization with tasks 1107-1112 (7355d4d9b)
- 1106 task-local AC altitude (test-hardening criteria are finer than P1 ship contract) (08bb863b7)
- enrich 1106 with drift-proof plan/notes context; promote to todo (882d59f5c)
- file 1106 — harden decision-catalog test evidence (session review triage) (3150a3142)
- merge main (I13 + 1100 design) into batch P1 (90a435a0f)
- close P1 batch — task corpus done states, anchor repairs, doc-sync fixes (01b2ca063)
- merge batch-p1-1099 (P1/1099) — evidence-mode gate catalog routing (c3542bd32)
- refine I13 tasks 1103-1105 to implement-ready (2c426428d)
- merge batch-p1-1097 (P1/1097) — idea-pipeline signal rescues (bfe4db572)
- record I13 operator decisions and graduate 1103-1105 (95d6aaff5)
- merge batch-p1-1098 (P1/1098) — anatomy verdict rescue (414b62302)
- resolve 1102 two-layer plan projection prototype for map I13 (3f4249eba)
- resolve 1101 native todo adoption audit for map I13 (b3736a9c0)
- re-parent wayfinder map Q under I1 as I13 (bbb2943e0)
- chart wayfinder map Q for two-layer plan and progress visibility (c0616ed2d)
- add task 1100 — decision_logs and Board Decisions tab (e4d442c63)
- extend P1 with decision log recording and a Decisions tab (a73511bc4)
- add decision_logs and Board Decisions tab contract (afb9829d3)
- refine P1 batch 1095-1099 with seams and Q&A (6a2cb7cd7)
- refine decision event contract for the P1 batch (3b962411a)
- updat tasks after refinment (301d7f4ac)
- add P1 task batch 1095-1099 (a220d7a36)
- rework P1 into spur decision production readiness (87cd44c61)
- add decision observability and staged adoption satellite (2d71a71d1)
- record 1093 AC6 re-verification as R8 (ce7033798)
- list spur builtin workflow actions and guards (a5147edae)
- rename team mode to agent fleet across help and skill references (506c9570a)
- sync decision help and spur-cli reference with the shipped surface (0b01ae317)
- sync feature statuses and transition history (2109e057e)
- fix moved-script paths and desktop attach description (dfdc29567)
- bump desktop to 0.4.0 and carry it in release steps (abcf3f96c)

## [0.4.0] - 2026-10-06

### Added
- add spur decision noun — list, show, run, status (1093) (7d5d6bb01)
- add decision catalog resolver, service and bundled catalogs (1092) (5d678e179)
- add --fix none|auto|all to dev-review-session (ff20dbcb6)
- print execution summary after dev-run and dev-runall (998efd94f)
- add run-summary script for measured execution summaries (80c987218)
- split session-review tokens into total and non-cached (6ea6aec46)
- close the per-finding confidence vocabulary in the history-anatomy report contract (864b8dcec)
- execute the R4 pre-1081 guest-join skip arm against a generated fixture (1077) (a519b7945)
- task-pipeline v4 — gate on the verifier's confidence and route a failed review (c3d571953)
- resolve the agent server from the project registry and bound loop lifetime to serve (1088) (6826f81d1)
- start or resume a run from a chosen state (29cf0ac60)
- hook-reported agent lifecycle and guest fleet occupancy (1080, 1081) (0411c912b)
- derive agent instances from agent.fleet, drop the instance store (1079) (600dda990)
- remove team-era residue from fleet code, contracts and the Board (1078) (5fb883e72)
- adopt Lucide icons and ModuleIcon component (ADR-133) (ea0e2caad)
- record every agent run and read the lineage with spur agent trace (1076) (18350f75b)
- reuse the live project server safely (1087) (9e72d8181)
- resume interrupted work and stop deriving member ids from executors (1075) (1b3254c07)
- drain member inboxes and let the orchestrator converse (1074) (7e50801f0)
- route all fleet dispatch through one inbox dispatcher (1073) (7efb762de)
- integrate macOS-validated desktop shell (1082) (687f303f2)
- project inline state visits in the progress projection (1085) (e9cd06aa0)
- add the Observability Trace tab and apply the shell run-id intent (1071) (69b0619f2)
- stamp inline action provenance and project it (1070) (2907a57ae)
- surface the member session id and process stream (a93ac99f3)
- enhance Fleet tab table, reorder Inbox tab, and refine MemberDetail layout (72702fb2b)
- read the Conversation tab from the global message feed (196cdde0f)
- serve the run progress projection and run list filters (37c11116c)
- add --add-tag/--remove-tag to spur task update (d6ee493cc)
- measure session-review time and tokens from the host transcript (9bfeab647)
- add an Electron shell that spawns spur serve (fdc1a4ce7)

### Fixed
- resolve transitive-only @gobing-ai packages via the bun store layout in dependency-drift-check (711f14e39)
- detach serve spawn without holding the stdout pipe (56e77d15e)
- renew same-session guest rejoin, claim lease first (1081) (0b504f15c)
- resolve member lifecycle by highest seq (1080) (b9769676c)
- drop team-era residue from the Board header and a fleet comment (fc08d89e1)
- never resolve run storage to the shared OS temp dir (fd348c89f)
- scope claude session observation to the run's project dir (1077) (ee8b293c2)
- tag reaped-run events with run_id and cap GTD hold detail ids (1091) (5926c17cd)
- tag supervisor frames with the live run id across the loop process boundary (1076) (eea11e8e6)
- trace the done task's own turn in the fleet E2E receipt (1077) (e3e74a69c)
- adopt a forgotten live project serve instead of spawning a refused duplicate (f1fc304af)
- make dev-changelog a gate-free docs generator (343e3e9ad)
- make the verify -> test-fix non-PASS lane reachable (1077) (c940a00cf)
- wait out a stopping server owner's claim instead of refusing the restart (bb8344bcd)
- record guest-join skipped when 1081 has not landed (1077) (3580df9e5)
- enhance inline run (4e11b2cd0)
- grade the worktree teardown conflict and correct the WT-5 merge recipe (f1a8497e6)
- search the configured task folders in the implement scope guard (3b7bf6be8)
- resolve the agent server without mutating the registry and reach it from subdirectories (e18104073)
- repair the 1090 review follow-ups in the record Solution backfill (05704dc50)
- unwedge GTD from unkeyed deliveries and reap orphaned runs (1091) (0318bb7ea)
- scope the record Solution backfill to the run base and all changed files (1090) (b481d60df)
- name declared AC identities in ac-identity findings (1091) (c95c625e2)
- make the kill leg's dispatch and run id explicit; 8/9 steps green (36a081113)
- failed inline runs name the failing state; isCurrent is visit-aware (1085) (e10adbc6c)
- pass the stub's CLI/project/log env through the fleet loop (1077) (b476bd72f)
- read the source run through the shared seam (d70fb576e)
- read the stub's env through the repo gateway, not process.env (env-var-hygiene) (c5e272cc8)
- stop the stub template from mangling block comments; 4/9 → 2/9 steps failing (ea8b5ed44)
- a definite terminal receipt must not wedge fleet dispatch (e98e73b31)
- isolate the global slash-command catalog in the shared preload (1089 R5) (54abbe0d9)
- record the close reason with POSIX separators (1089 R2) (68bf13242)
- keep worktree-batch evidence references resolvable (b6107a373)
- adapt to ts-dual-workflow-engine 0.5.15 (DAG kind + parallel regions) (c7840e2fa) — cited: node_modules/@gobing-ai/ts-dual-workflow-engine/dist/index.d.ts:10,15 (DAG kinds), dist/events.d.ts:166 (parallel regions; installed 0.5.16)
- fix issues with inline pipelne (92bbd5cc8)
- isolate projects registry during tests and desktop smoke runs (f00f47d42)
- surface same-kind retry rows as attempts in the progress projection (1085) (afd015b42)
- count sibling worktrees when allocating a WBS (e68315971)
- surface the run terminal reason in `spur workflow trace --json` (f255b7504)
- file the settle follow-up unlinked from the completing feature (8d55a07da)
- drain services after late startup failure (1082) (04b442f56)
- enforce startup ownership and package database access (1082) (38babd30b)
- preserve server ownership and graceful process shutdown (1082) (f34163482)
- enforce renderer boundaries and native window controls (1082) (3bc803646)
- validate macOS packaging and server lifecycle (1082) (16fe46cfa)
- keep the project config layer unpinned for hermetic runs (93d4aefc6)
- spawn the installed inventory walk through ProcessExecutor (1070) (ff11e243b)
- pin the progress route's non-orphan 200 path (1069) (dbc95f3db)
- isolate serve.test.ts from the checkout's fleet config (0d4b0f0a5)
- drop non-null assertion flagged by lint (0f577ca1c)
- retry an errored GTD dispatch of a still-todo task, capped at 3 (94d8e04a6)
- surface the agent's output when a GTD dispatch exits non-zero (a799faab7)
- scope GTD delivery reconciliation to the fleet's own members (f31cfb72c)
- drop block-list continuation lines when replacing a frontmatter field (bcff031ed)
- address Codex review on the Electron shell (d50616783)

### Changed
- stop tracking machine-local .spur/context/learnings.md (7dc5ca103)
- document fleet member/guest hooks (27606003c)
- record contracts' domain schema-vocabulary dependency (58d0a95d1)
- move composition-root AC1 test into apps/cli (53f7d994c)
- capture session-timeline CLI output instead of leaking (e348fb7c6)
- record G73 re-verify fixes for 1080 and 1081 (33f82ee1f)
- updat tasks after verification (62aaef11a)
- record G72 pipeline verify PASS for 1078 and 1079 (10fb008bd)
- cover the session-timeline main CLI surface (f15a612af)
- plan decision catalogs and the spur decision noun (7bd75bb86)
- refresh review and record G71 re-verify PASS for 1076 (1076) (42b5c1b42)
- record G71 re-verify PASS for 1091 (1091) (2863f9986)
- record G71 re-verify PASS for 1077 (1077) (467f794b0)
- record G71 re-verify PASS for 1075 (1075) (d6b69cfd4)
- record G71 re-verify PASS for 1074 (1074) (a5b8143c9)
- record G71 re-verify PASS for 1073 (1073) (df4250bb2)
- regenerate inline-run plugin bundle (f2d53a622)
- refresh fleet receipt and step-4 nudge comment (1077) (00d99d109)
- pin orchestrator drain-before-tick order and reply instruction (1074) (3111ce9ca)
- record forced G71 re-verify PASS for 1091 (1091) (37c26346a)
- record forced G71 re-verify PASS for 1077 (1077) (68e07c2f6)
- record forced G71 re-verify PASS for 1076 (1076) (050b51d8c)
- record forced G71 re-verify PASS for 1075 (1075) (c5ad5ab6c)
- record forced G71 re-verify PASS for 1074 (1074) (91dcc2c03)
- record forced G71 re-verify PASS for 1073 (1073) (8c609bb38)
- quiet inline-run-setup stderr narration in the 1070 provenance tests (dd2d80e20)
- merge sp/run-1077-726c (1077) — inbox-only fleet e2e proof + pipeline definition v5 (6f0e4bb61)
- record 1077 PASS verdict and close testing → done (1077) (cbc50f779)
- remove verification residue from the 0.3.99 entry (f4b3d501c)
- move task-pipeline contract pins with definition v5 (1077) (bba1e2966)
- record the fresh fleet-e2e verification for 1091 (693c6cf3a)
- updat tasks after verification (1a49cc5ac)
- upgrade project config (da0e3c5cf)
- updat tasks after verification (dde610c4a)
- record 1077's Solution and Testing evidence (dfcaa507c)
- record the 1090 Solution-backfill contract (c94a71e16)
- register the G67 dogfood report in the tracked ledger (8084f8ee0)
- close G67 and refresh its generated task table (d9fd45f47)
- replace a string concatenation the lint gate rejects (1ce91b153)
- record the v4 pipeline contract and the inline driver's doctor.probe substitution (1ff1c3818)
- re-point 1088's Solution anchors at lines that name their subject (1088) (3c98846ff)
- repair the 04 index and CLI-contract drift found by the 1088 wrap (84e01d794)
- merge sp/run-1088-a284 into main (1088) — agent server discovery from the project registry and loop lifetime bound to serve (a109360c3)
- re-anchor 1090's Solution after the follow-up commit (30c897a4c)
- drop 1092 — its residuals are fixed in place instead (dff5455c7)
- record sp/run-1090-ada5a36c as a merge parent for task 1090 (2115bc09f)
- merge sp/run-1090-ada5a36c (1090) — record Solution backfill diff base and pathspec (977198799)
- allow sandbox writes under ~/xprojects for sibling worktrees (b3b16be7b)
- refine 1091 and make it a prerequisite of 1077 (5e27ed990)
- promote 1090 backlog -> todo for run admission (68e377a88)
- require a grounded confidence level per session-review finding (session review triage) (1b7ee6835)
- record 1077's kill-leg blocker and file 1091 for the two product fixes (session review) (5d7433b60)
- normalize evidence rows (1024-1027, 1086-1087, 1089) (80f36c729)
- record the fleet-e2e kill-leg findings (K1 orchestrator dispatch cadence, K2 unkeyed run finalization) (6e6b968fc)
- refresh 1085 Testing/AC evidence after the retry-row fix (1085) (c71d69081)
- add the headless packaged-mode smoke script (1082) (c553fb425)
- file 1090 — record-stage Solution backfill diff base and pathspec (H1) (1d3394ac2)
- disambiguate the persist-out vs persist-out-check run-id args (1089 session review) (c37b97656)
- give the review findings table its Disposition column (1089 session review) (bf1ac96da)
- normalize task 1072's absolute done_reason (1089 R3 follow-through) (027e7dc28)
- merge 'sp/run-1089-9e8af77d' into main (1089) — worktree evidence refs, relative done_reason, registry isolation (c650eb65a)
- merge 'sp/run-1077-c5eb' into main (4dbe5e2ee)
- add the fleet-e2e harness and its receipt (1077, resumable) (d4d2cc70e)
- drop the 1090 dependency edge from 1077 (1090 retired; the fix landed as e98e73b31) (2ea4da170)
- close D6 after task 1072 plus the 1072 learning log (4a3d7ce84)
- regenerate plugin-lib twins for engine 0.5.16 (b17b0367f) — cited: node_modules/@gobing-ai/ts-dual-workflow-engine/package.json:3
- dev-run 1089 batch writes (bbfaae312)
- bump @gobing-ai/ts-* catalog pins to 0.5.16 (660583abe) — cited: package.json:32-39
- normalize absolute done_reason artifact paths to repo-relative (1089 R3) (ad895ed51)
- regenerate plugin-lib twins for the merged dependency set (2e5199c95)
- merge sp/runall-g73-cde6 (G73) — hook lifecycle + guest occupancy (f23feb48d)
- updat tasks after refinment (84ab01b8c)
- updat tasks after refinment (3cb3837e3)
- sync G73 tasks and feature status after the runall batch (1080, 1081) (0bd0d624a)
- updat tasks after refinment (7712cec89)
- upgrade project dependencies (bb3ce27ea)
- refine 1089 worktree-batch evidence requirements (E71) (7120dd496)
- add new tasks (65d6b3d92)
- sync G72 to verifying after the runall batch (1079) (bf3b08e17)
- file 1088 for unsupervised agent-loop orphans (session triage) (c89c98bc1)
- update memory (e06947116)
- merge main into sp/runall-g71-302b (G71 batch) (ec7e8ccc0)
- record learnings and memory for G71 batch (05b8e861d)
- updat tasks after refinment (7143ed790)
- integrate verified shared server support (1087) (70c4d4397)
- record 1074 solution, review, testing and done transition (a9b8f76c9)
- integrate unified build verification (1086) (295b7fdf4)
- close unified build verification (1086) (596be83ac)
- remove residual task 1087 — both findings fixed inline (1085) (1df572585)
- update the project config (30f376558)
- sync G71 to active after the 1073 transition (98a2dbee4)
- record 1073 solution, review, testing and done transition (742038d1b)
- remove the session-triage tasks 1088-1091 (359babd2b)
- use one typed slowTest helper for the calibrated budgets (4ebc8823e)
- calibrate the subprocess-bound budgets against measured CLI cost (f9eea4068)
- reopen D61, D1 and F96 for their session-triage tasks (1387f61f6)
- fix the engine-diagnostic claim; file the session triage tasks (01b744476)
- package native desktop in the root build (1086) (6a2763884)
- cover the projects conversation model past the per-file threshold (83cad96bb)
- merge sp/run-1085-7647 (1085: inline state visits; closes E72) (3e9da88e9)
- re-home the 1085 residual task from 1086 to 1087 (828afe56b)
- close E72 and park the deferred residuals (0abbb2462)
- record the task run (Testing/Review/Plan/Solution) (8bc8d12c3)
- merge completed validation into main (1082) (91841a031)
- refresh completed feature index (1082) (557ba003a)
- derive changelog confidence from review evidence (97b4fb080)
- ignore runtime server ownership lock (abcd1886f)
- record completed macOS integration (1082) (aa110fc5f)
- integrate merged GitHub main (1082) (e4c2fd8f0)
- integrate independent pipe regression checks (1082) (ca5514dc2)
- separate pipe draining and error exit cases (1082) (e9d55ab8f)
- integrate stable queue verification fixture (1082) (75594f9f9)
- isolate queue stats from host process load (1082) (8094aa00b)
- integrate final startup cleanup review (1082) (28b25042b)
- integrate deterministic envelope checks (1082) (b1bc1865a)
- isolate agent probes in envelope fixtures (1082) (39cf69622)
- preserve current local main integration (1082) (35afeada8)
- record coverage-gate lcov overwrite finding (dcceeb93b)
- integrate validated ownership and packaging fixes (1082) (7792d2031)
- reopen E72 for task 1085 and add scenario R10 (e3d9a2751)
- reopen E72 for task 1085 and add scenario R10 (0523e6d18)
- add 1085 — project inline state visits, surface unmapped rows (b374c130f)
- merge sp/runall-e72-4191 (E72 batch: 1069-1071) (510178173)
- integrate server ownership and shutdown fixes (1082) (44280d7c2)
- integrate renderer and native control fixes (1082) (ae8167788)
- validate final PR integration with local main (1082) (bc15ff6c2)
- synchronize integration evidence and workspace lock (1082) (717b45d63)
- integrate lifecycle coverage fixes (1082) (f0c71ce84)
- cover Electron lifecycle and platform controls (1082) (529b9e177)
- complete the E72 batch wrap for 1069-1071 (d17a265cb)
- integrate reviewed desktop with local main (1082) (4f9e9a641)
- add missing 1080->1078 and 1081->1079 dependency edges (a23da10e3)
- E72 Observability Trace dogfood report (c68baae18)
- hoist the narrowed session id for the copy handler (81b68a3e7)
- refine 1073-1081 to implement-ready (12f84aaf4)
- integrate current main before macOS validation (e350a56d2)
- add features G7/G71-G73 and tasks 1073-1081 for the inbox-only fleet (50438e546)
- fold approved decisions, ADR changes and execution record into the fleet redesign (8b7e94dd2)
- amend 057/121/086/126 and add ADR-132 for the fleet inbox redesign (e5ca991fb)
- mirror provenance fields on the D5 attempt block (1070) (8294c326f)
- delegate fixture stubs the moved inventory walk (1070) (a8a317075)
- move the installed-inventory walk into the app service (1070) (0263e94a0)
- cover the conversation entry model (092e909e4)
- add task 1072 for starting a run from a chosen state (a77a288fb)
- add the agent fleet inbox redesign plan (0b6e07862)
- activate E72 and mark 1069 wip (144f640c5)
- regenerate plugin lib bundles (6a9c72f81)
- document the task update tag flags (bb149edaa)
- rename the Processes tab to Fleet (99c37bbd8)
- pin coder-1 to pi-k3 while standard-tier quotas are exhausted (7de9cc799)
- declare the spur-new agent fleet and authorize 1069 for GTD (ff8aea341)
- repoint feature O references to feature H5 (68b2d698f)
- require a parent feature at creation time (2998d1fed)
- regenerate plugin lib bundles for ts-* 0.5.14 (8afda02a0)
- update the project dependency (a1336b676)
- plan E72 Observability Trace tab for workflow run inspection (50cd7df3c)
- document Board module composition in spur-composer (1beec8795)
- add downstream Board module customization guide (457728b1a)
- bump spur-server + spur + spur-app + spur-config + spur-contracts + spur-domain to 0.5.13 (c9594fdfb) — cited: apps/cli/package.json:3, apps/server/package.json:40, packages/{app,domain}/package.json:3, packages/config/package.json:3, packages/contracts/package.json:23 (all still 0.5.13)
## [0.3.99] - 2026-10-03

### Added

- require source citations for API/library claims in verify answers (1070) (15e4b0596)
- require Confidence: HIGH|MEDIUM|LOW in verify answers (1068) (75646f421)
- classify imported skill calls by capability origin (1029) (78f1412d8)
- enforce E71 persist-out before WT-4 removal; guard task-diffstat stdout redirect (1067) (b0371f8e1)
- make residual-scan fold freshness-aware across run and durable planes (1065) (7ae597b4f)
- harden runall batch WT-4 fail-stop FF control flow (task 1059, D63) (dbe90f8a2)
- per-call execution-tree pin for agent corpus writes (task 1058, D63) (86d13106e)
- distinguish altitude subset skips from task-local requirement bindings in task AC guidance (1061) (14bd1fd47)

### Fixed

- add more unit tests (3262e863c)
- restore plugin lib bundles after determinism test runs (948db697f)
- pin provenance recording to the task execution tree (e4450db36)
- resolve nested bun.lock keys to nested install paths (34b931f16)
- report workflow run ids only after the run row commits (1064) (92248bb60)
- add more unit tests (0330b46d9)
- re-key 1061 residuals follow-up to 1063 — WBS 1062 collision with D62 sweep task (4a81ad603)

### Changed

- pin verdict-copy freshness in the residual-scan fold case (1065) (027445e4c)
- repin 0.3.99 citations after cog reword of the revert commit (ac4139c5a)
- add change log (7a85c6a8f)
- apply biome fixes so the lint gate is green at HEAD (e7d654dfd)
- record E93 verifyall re-audit — 3 PASS force re-verifies (1028-1030) (8a06ead3a)
- file 1069 — dependency-drift-check scoped-key path bug (E93 follow-up) (1c7d83216)
- merge sp/runall-e93-4ff4 (E93) — capability batch 1028-1030 done, E93 done, ts-* catalog ^0.5.12 (cac466566)
- revert docs(tasks) file 1068 — dependency-drift-check scoped-key path bug (E93 follow-up) (6181a2695)
- file 1068 — dependency-drift-check scoped-key path bug (E93 follow-up) (98b33ca7a)
- align ts-* catalog to ^0.5.12 (E93 wrap) (f99bf3b38)
- record 1030 verify-safe-historical-capability-replay sections (E93) (6e04e71ca)
- pin isolated capability replay with frozen 8/3 oracle (1030) (00fbe15ef)
- record 1029 verification and restore 1028 done state (E93) (c4b3b7ecf)
- add spawn-boundary headroom to inline-run close-reason test (1029) (847420db9)
- record D3 verifyall re-audit — 12/12 PASS, shippable PASS (cc76fe93d)
- transition D3 to done after landing and verification pass (8d16c80c3)
- record D3 runall batch landing dogfood report (abdb2c4dc)
- record runall-d3 WT-4 landing lessons (0324c0103)
- record runall-d3 wrap learnings (1065/1067) (3f9b0fd9c)
- record residual-scan fold freshness semantics in the sweep satellite (1065) (a396fbb7c)
- updat tasks after verification (b16f8a1da)
- record 1066 wrap learnings (e0cc427c0)
- merge sp/run-1066-fbda (1066) — codify chunked implement dispatch contract (f637dcecb)
- add items into .spur/context/pitfalls.md (ce1b2cb9d)
- sync B1 status after task 1066 completion (080799d9c)
- codify chunked implement dispatch contract in inline driver (1066) (0bac340c1)
- file D63 session findings as tasks 1065-1067 (781a27894)
- sync 1064 design satellites and learnings (wrap doc-evolve) (4fdd8db05)
- feature D3 → verifying after 1064 done (1064) (3927a693c)
- encode RESOLVED dispositions in D63 review records (0914, 0915, 0935) (3a4dcf541)
- updat tasks after verification (3b527afa2)
- updat tasks after verification (9a1d21fc3)
- updat tasks after verification (4111452bf)
- land D63 batch wrap corpus writes (task 1059, D63) (2039f5b90)
- register D63 runall batch dogfood report in ledger (task 1059, D63) (269980669)
- updat tasks after verification (80062a3e7)
- updat tasks after refinment (99768b3d0)
- file 1064 workflow-run traceability follow-up under D3 (6c62e64a6)
- re-verify F96 batch to 8 PASS and settle residual dispositions (b7a36bbb9)
- update memory (97cd198d2)
- close feature F96 — all linked tasks terminal (1063 done) (565e5b0da)
- pin AC-guidance comment across all 8 synchronized copies (1063) (846fe4225)
- record E71 verifyall verdicts (1024,1025,1026,1027,1043,1045,1046,1049) — 8 PASS (16000cb5e)
- refresh E71 run-storage census for post-baseline drift (1024) (d1a4c377b)
- 1061 wrap — doc-sync planning-record contract (task-local AC numbering), learnings append (67fe625b0)
- sync planning-record-contracts frontmatter schema with ac_numbering (1061) (c1e3b1d03)
- re-verify D62 forced batch to 28 PASS and settle residual dispositions (9e8b97fe9)
- annotate retired basic/docs-pipeline/feature-dev definitions (0866) (0cfc5d8cb)

## [0.3.98] - 2026-10-02

### Added

- runall batch 1053-1056 — close sidecar semantics, CloseAuditError, anchor citations, subpath citation classification (92cf0af88)
- guard section writes with --append extend mode (1057) (1250941a7)
- update plans module icon to compass (25a4db779)
- validate proof.fingerprint options and pin handoff template headings (1052) (09cd22905)
- reconcile existing task lifecycle rows after no-lifecycle terminal writes (task 1047) (e2b4c9ae2)
- preserve terminal reasons and cancel paused or interrupted runs (1048) (41342bc26)

### Fixed

- detect unbuilt links that export dist assets (cce3d7595)
- validate Board distributions before replacing assets (ef0677bc3)
- bound dev supervision to owned process groups (5ed0cf7e5)
- preserve cancellation and release abort listeners (f5506e057)
- reject non-object JSON request bodies (2fcad3546)
- align health responses with shared contract (6e6aca677)
- keep runtime facade generation out of dev server (5f1a07ee9)
- harden verdict evidence and verified-outcome derivation (5507419cf)
- repair inline close records and server terminal bookkeeping (1051) (506ec9ebb)
- repair stale projections without changing correct authority (6b29e276f)
- preserve fixall scope and pipeline gate ownership (d5be0e8ff)
- fix issues with .env file (935a11b37)
- block automatic worktree teardown when provenance is skipped for external-key conflict (1049) (d87c5661a)

### Changed

- file session-review triage tasks 1059-1061 (WT-4 hardening, drift-probe span, AC template alignment) (2bf863dfd)
- updat tasks after refinment (d5334e9c6)
- wrap batch 1053-1056 — feature D62 done, doc-sync drift repairs, learnings capture (d353024e6)
- record runall batch dogfood report for workflow-execution-economy exit gates (34030f8d4)
- sync planning-workflow-contracts change-map row with the frozen external-evidence form (1055 surface) (fdb7882cd)
- updat tasks after verification (c8d183969)
- enrich 1058 with root cause, design, plan, QA, references (9f919a28d)
- record cwd-drift pitfall (task 1058 protocol) (7512794bc)
- add task 1058 cwd-deterministic corpus writes (pipeline hardening) (562f42256)
- stop tracking machine-appended wrapup metrics ledger (936f53d7d)
- update memory (0df309271)
- align script gates and workflow parity references (882ef1f47)
- record 1057 verify verdict and close task done (1057) (afb9f8629)
- align runtime and HTTP contracts with current behavior (95c90f410)
- updat tasks after refinment (7b2d0476d)
- point spur-config at the loader subpath for filesystem loading (03a0a0814)
- update memory (42928455f)
- add new tasks (6fc42a59d)
- flatten 1052 run-evidence citations to direct-child names (0984 persist-out contract) (849829465)
- add new tasks (6b7f44dad)
- merge sp/run-1052-782b (1052) — proof option validation and handoff heading pins (43ae83da1)
- add new tasks (5c8bf44fd)
- update memory (1fd8f54a0)
- regenerate inline-run-setup installed twin (e6829ec3a)
- bound-wait the child-frame lookup in composed-board proof (7033644f8)
- reference live plugin version and command inventory (1e317ee94)
- match glossary guidance to live command validation (f3e7c1bf9)
- align plugin contracts with current implementation owners (014901eb8)
- updat tasks after refinment (6ff27dc72)
- file D62 triage tasks 1055/1056 from dev-runall session review (55fd94553)
- state repair semantics of lifecycle reconciliation rows accurately (c37bb0d86)
- update memory (e99ed7041)
- refresh D62 task table after 1047/1050 batch completion (eb267f296)
- repoint 1050 references to retained 1041 evidence location (f7f6f4124)
- retain 1041 job-handoff contract checks in the normal repository suite (task 1050) (96183787b)
- add new tasks (7e504f213)
- file session-review triage tasks (1051 sidecar sync, 1052 twin freshness gate) (eb24e2401)
- document conventional-type merge commit requirement (cog forbids type merge) (7361c91a4)
- update memory (86e8e36ea)
- merge sp/run-1049-e7e0 (1049) — fail closed on external-key-conflict skip to block automatic WT-4 teardown (68cd107bb)

## [0.3.97] - 2026-10-01

### Added

- emit inline pipeline action rows so run close needs no post-hoc backfill (1046) (97113f4a2)
- complete feature — verifying→done (gate pass) (00240008c)
- retain run records, sessions and artifacts outside scratch (4a394962a)
- persist task and feature evidence outside run scratch (4cc10a852)
- add Markdown job dump and resume commands (317ff1939)
- strip frontmatter from board previews and add metadata modal (3f76f7571)
- diff-sized verify floor and wrapup feature pre-flight (1033) (c6ebf0c75)

### Fixed

- retain trace consumers and protect recoverable run cleanup (1026) (932bffbc8)
- block worktree teardown on retained record conflicts (1026) (b7512711f)
- generate plugin libraries before CLI packaging (1044) (6b7e7bdf1)
- record verdict diagnostics + close-audit reconciliation (1040) (d692e5c5a)
- keep residual evidence filesystem IO at the caller (1025) (c48da1ece)
- require inline trace emission inside the interpreter loop (1046) (e86e48dd9)
- keep verdict discovery in its app owner within plugin budgets (1025) (d87b42eab)
- resolve retained summary evidence through proven source identities (1026) (9c80df009)
- read and fold canonical evidence in plugin consumers (1025) (c049493db)
- fail persist-out closed on record reads and repair torn replays (1043) (b5a378a43)
- export durable evidence and settle retained references (1026) (7e65692e0)
- retain failure handoffs and resume snapshots outside scratch (1026) (8430e3283)
- settle storage identities and retained references before cleanup (1026) (736a8ed07)
- bind durable verdicts and reject artifact source collisions (1026) (5a471e1b3)
- discover durable evidence before scratch inputs (1025) (43279e635)
- confine and atomically persist retained artifacts (1026) (5c2266b33)
- persist evidence and gate cleanup on migration (1025) (0cf5110db)
- reject foreign-task verdict artifacts at the shared reader (1042) (48edb0c99)
- regenerate inline-run bundle in rebase resolution form (13f62988d)
- install durable-plane git exclude in managed worktrees (3d1992339)
- route verify analytics through the durable verdict seam (9a3a11c5f)
- require numeric diff counts in verify-floor size gate (116251472)
- name mode in vacuous-cmd rejection and record no receipt on guard reject (1038) (87721715f)
- fail wrapup preflight closed on unreadable payloads (740cbf9b3)
- fail quality gate closed on empty qualityGateCmd (5edc4e868)
- name definition files in receipt digest mismatches (1031) (ef17ff7bc)
- repair and reverify A9 task (1012) (fcc8f61ec)
- repair and reverify A9 task (1037) (b1cf3e50f)
- repair and reverify A9 task (1005) (6172f39ed)
- repair and reverify A9 task (1003) (dc4b47eb0)
- count cited files in persist owner budgets (1034) (c63ed5f8c)

### Changed

- integrate task 1046 branch and retain verified main implementation (5e0a0a3c4)
- reconcile task 1046 evidence citations to the persisted verified run (c77af50a3)
- cite the canonical feature receipt filename (a3beb82d6)
- close feature and record verified batch wrap (3389d2247)
- refresh all seven completed feature tasks (c98defcc1)
- keep terminal cleanup expectation typed (1026) (ce2b14bb0)
- record final verification PASS (1046) (08dea5143)
- record final verification PASS (1045) (99d5b01f4)
- record final verification PASS (1044) (4927cf87e)
- record final verification PASS (1027) (0815d2452)
- record final verification PASS (1026) (19db8df74)
- record final verification PASS (1025) (5d6e3d3ea)
- record final ownership audit verification PASS (1024) (c2b8cc677)
- integrate task 1045 and reuse its branch regressions (a5e0e2504)
- narrow seeded run identity for cleanup assertions (1026) (1306908ff)
- classify retained driver consumers in final ownership census (1024) (95058132e)
- add persist-out non-ENOENT abort + external-key-conflict tests (1045) (05c4d8d23)
- refresh final confined-export locations (1024) (d57550d6f)
- record conflict-teardown closure and generated twin (1026) (5fb06d7b6)
- document canonical residual evidence selection (1025) (adbfb087c)
- align census review with integrated sources (1024) (f7092c891)
- cite the shared generator entry (1044) (052896cba)
- reconcile merged verdict and session-test locations (1024) (5a191b26e)
- resolve bundle entrypoint root cause (1044) (256f0539b)
- preserve symlink-owned legacy session subtrees (1026) (59ec129cd)
- integrate task 1040 record diagnostics (b75cf4cc5)
- record final three-dimension review (1046) (bdb1661dc)
- record final three-dimension review (1045) (a779669a0)
- record final three-dimension review (1027) (77c159ea0)
- record final three-dimension review (1026) (e4f3f1e8a)
- record final three-dimension review (1025) (62e2370ad)
- record final three-dimension review (1024) (1594f4a77)
- record completed storage repairs (1027) (ee268c0cc)
- record completed storage repairs (1026) (ac54d7551)
- regenerate residual reader caller twin (1025) (74267d134)
- refresh residual owner locations (1024) (2415e6ae6)
- reconcile the integrated run-storage census (1024) (5bf99a647)
- record export branch test implementation (1045) (dbdf77546)
- cover persist-out read errors and conflicting external keys (1045) (96ca58bcb)
- prepare remaining follow-up execution (1046) (ed241462b)
- prepare remaining follow-up execution (1045) (ac2ab4665)
- integrate task 1043 and newly refined follow-ups (a29981347)
- updat tasks after refinment (2c6d6138e)
- close the current ownership census with location equality (1024) (56e8b097f)
- record task 1043 pipeline results — verify pass (3e63b4784)
- prove real acceptance and resumed run disposal equivalence (1027) (2d1a57107)
- integrate feature reopening and follow-up task ownership (04b487c80)
- document E71 force-verification outcome (cd4902893)
- record partial scratch disposal evidence (1027) (74dd49094)
- record partial retained storage evidence (1026) (f02f46933)
- record partial durable evidence evidence (1025) (f58d5a4df)
- record partial ownership audit evidence (1024) (586f06096)
- retain unresolved run-storage ownership findings (1024) (2a3e8cba1)
- remove completed scratch twice and assert verified results (1027) (81bfc6b5d)
- reopen feature and file task 1044 (byte-identical bundling) (c3885afa6)
- reopen feature and file task 1043 (fail-closed persist-out) (443e28eeb)
- wrap tasks 1024-1027 — doc-sync, learnings, metrics (c06220a45)
- align inline-run plugin twins with the durable run plane (d228a3223)
- wrap tasks 1024+1025 — doc-sync, learnings, metrics (1b9ea9ae9)
- audit run storage ownership and one-off cleanup (task 1024) (2b373d80c)
- updat tasks after refinment (cf84a85f8)
- updat tasks after refinment (1a8824de4)
- refine 1040 and file 1042 verdict-integrity follow-ups (74d527ae2)
- correct record verdict semantics in skill references (daea92e0d)
- note frontmatter module purpose (35777b19e)
- cite file:line evidence in verification tables (ebfd207df)
- record d9 final reviews and file follow-up 1040 (061662a71)
- D9 done with 1038/1039 complete (68285698a)
- pin verify dispatch-floor decision table and log template (1039) (1a398cf02)
- close 1038 with accepted R2/R3 deviations and cross-note 1039 adjacent coverage (f8620a316)
- reopen D9 to track follow-ups 1038 and 1039 (7588e3c40)
- file 1038 and 1039 follow-ups from d9 review (6817d1a2a)
- mark 0761 and 0762 superseded by 0760 (77933d1cb)
- correct diffstat-arm wording and pin it with a test (fd2ab09f5)
- sync D9 feature status to done (wrap 1031+1033) (a2b45dd7e)
- updat tasks after verification (98e13e065)
- register completed A9 re-verification (20099ea60)
- refresh current verification anchors (1004) (953cc2b8c)
- refresh current verification anchors (1003) (716279912)
- refresh current verification anchors (1002) (22a3fe139)
- refresh current verification anchors (1036) (3b485a96c)
- refresh current verification anchors (1017) (a18858c6f)
- refresh current verification anchors (1015) (ad3e82b2b)
- refresh current verification anchors (1036) (57bdfc32a)
- refresh current verification anchors (1017) (4f543cf5f)
- refresh current verification anchors (1015) (e158f4e24)
- refresh current verification anchors (1034) (52a4d97c3)
- refresh current verification anchors (1012) (1b7ec8fb4)
- refresh current verification anchors (1007) (0ec05b3e1)
- refresh current verification anchors (1006) (db4954f90)
- refresh current verification anchors (1004) (97d09f56c)
- refresh current verification anchors (1001) (dcdb6f56e)
- refresh current verification anchors (1000) (f37d4faf4)
- reverify A9 task (1035) (8cbba4fe9)
- reverify A9 task (1019) (7b5a5c39c)
- reverify A9 task (1018) (89c755b91)
- reverify A9 task (1016) (6f8e156d4)
- reverify A9 task (1014) (0092ccf2b)
- reverify A9 task (1013) (c15318e84)
- reverify A9 task (1012) (0345ae86c)
- reverify A9 task (1007) (dd96c2a94)
- reverify A9 task (1006) (c43c7f7dc)
- reverify A9 task (1004) (df1110b55)
- reverify A9 task (1002) (793f69521)
- reverify A9 task (1001) (250153d7b)
- reverify A9 task (1000) (0c423906d)
- audit cancelled A9 scope (1036) (0093a546f)
- audit cancelled A9 scope (1017) (612414c56)
- audit cancelled A9 scope (1015) (83f179b5c)
- upgrade project key files (ac4b201e3)

### Other

- merge: sp/run-1040-a4c2 (1040) — combine classified record read with durable-plane mirror (fbe084a6f)


## [0.3.96] - 2026-09-30

### Added

- run repo-wide tripwires on the wrap diff before the wrap commit (1037) (22307196f)
- detect dynamic DB imports in plugin scripts (task 1018) (43f745dfa)
- move history summary section descriptions into title tooltips (f9800d1e0)
- dev-review multi-target selectors --tasks/--feature/--scope (1023) (ca965477d)
- reuse full-tier PASS check receipts in the quality gate (task 1016) (c6ee63648)
- dev-review contract hygiene for single-target forwarding (1022) (f5a0b8edc)
- reorder cache efficiency cards and rename token breakdown to Token by Agent (1bb014878)
- refine lane boundary borders, card elevation, and frontmatter badges (1ae803521)
- enrich task summary with template, estimate, and dependency count (e6d23a570)
- dev-review scope from tagged task commits (1021) (77f0d10dd)
- gate docs/help{,2} parity against the live CLI surface (1020) (bbef13522)
- persist-out forwards run-owned .spur/run evidence (1012) (82cec68ab)
- pipeline check diet, script-root resolution everywhere, spur-bin lib and final placement sweep (A9 W4) (04e3505d6)
- fold dev-idea approval flags into --auto with decision-brief gates (8027248e2)
- add /sp:dev-fixgha to find and fix failing GitHub Actions runs (48bf1a8cc)
- feature check --inventory and idempotent feature sync replace feature scripts (A9 W2) (d0cc3ca38)
- feature.refresh reports skipped with reasons over transport (1011) (181ff14a2)
- make L2.unclosed-code-fence an essential (unsuppressible) finding code (1010) (66e88b20a)
- classify feature refresh skip reasons by root cause (1009) (b91793299)
- verify-answer lint moves to pure core; spur task verdict lints and residual-scan slims (A9 W2) (5b94dcb5f)
- task check --precheck replaces size and evidence precheck scripts (A9 W2) (90b06eef2)
- enforce script placement contract via checker move, baseline, and boundary rule (A9 W0) (39924a522)

### Fixed

- bound persist-out owned evidence per owner, not by one union cap (1034) (e8dbc9aa9)
- fold deferred P3 residuals from 1014/1018 — recipe staging step and block-comment scan false positive (15b63fe35)
- forward resolved targets in dev-review, sweep I33 advisory findings (9dd7b70f1)
- keep workflow guards on the caller's spurBin (62499ad68)
- exclude .tmp-* test-fixture dirs from require-corresponding-test (6fb97bed7)
- agent doctor probes nothing when every configured executor is disabled (7b9f03bb6)
- record resolves AC-<n> rows through the feature scenario order (e38f81fa6)
- feature refresh skips only a missing marker region, rethrows other errors (c12faceca)
- preserve foreignObject HTML labels in Mermaid SVG (7eebd0278)
- guard corpus gate against unclosed code fences and section-write data loss (task 1008) (d05455caf)

### Changed

- worktree workflow dispatch needs explicit config path (1037) (35e23faa7)
- use template literals in command-flag-parity test (23a1e92ad)
- cancel 1036 cross-checkout WBS allocation guard (f426706ba)
- file session-review triage tasks 1034-1036 under A9 (68c17d737)
- merge batch runall-A9-485e (feature A9, tasks 1013-1019) (2b10712c9)
- adopt shared spurCommand in plugin scripts (task 1019) (baf51b8ed)
- merge 'sp/runall-i33-a22b' into main (4fc66df8e)
- record I33 wrapup batch metrics (9f7d021c0)
- refine light theme tokens for task kanban board (fbf2d5d1e)
- retoken Settings view with scoped DESIGN.md tokens (c9155a478)
- capture 1012 wrap learnings and metrics (34dead237)
- split database maintenance into its own daily cron job (85126e221)
- shared spurCommand adoption for script-root and wrapup-drift-probe (d4bd3dac3)
- merge 'sp/runall-a9-506b' into main (1451c856e)
- make dev-gitmsg a one-call gather with shell-side guards (193cf85f8)
- quality-gate and inline-run-setup logic moves to packages/app behind lib bundles (A9 W3) (265e070c4)
- workflow-step-profile and history-anatomy-cache logic moves to packages/app behind lib bundles (A9 W3) (1f607febe)
- share one isFeatureFile matcher across feature/task checks and the CLI (02d9d9ffd)
- capture F91 batch wrap learnings and metrics (1009-1011) (639a64579)
- file task-1008 session-review follow-up tasks (1009-1012) (59bd1b6d8)
- delete stage-registry-adapter; move 5 repo-only gates to scripts/commands (A9 W1) (f701d3559)

### Other

- docs(tasks): updat tasks after refinment (b53cdc3dc)
- docs(tasks): file 1037 wrap pre-commit tripwire pass under A9 (48328377e)
- docs(adr): correct task-1035 amendment attribution (spur-bin.ts via task 1007 R9) (5ba34b162)
- docs(adr): amend ADR-130 for shared spur-bin.ts helper in plugins/sp/lib (1035) (2dc9841ed)
- docs(sp): fix worktree merge recipe step numbering in execution-batch reference (3c99c485b)
- docs(tasks): pre-fill design/plan/solution/testing/review for triage tasks 1034-1035 (9d9256099)
- docs(sp): wrap batch runall-A9-485e — learnings, metrics, drift repair, A9 roster refresh (fdf0a62b4)
- docs(tasks5): record task 1019 solution, testing, and review findings (0c13c3bb3)
- docs(sp): require repro-backed premises and live owner features in triage filing (0ada1c870)
- docs(tasks): re-scope 1033 to verify dispatch floor and wrapup pre-flight (1033) (1764af37c)
- docs(tasks): re-scope 1031 to receipt sourcePath diagnostics (1031) (40329b248)
- docs(features): reopen D9 for re-scoped follow-ups 1031 and 1033 (fbb42c5be)
- docs(tasks5): record task 1018 solution, testing, and review findings (e1ed2ba93)
- docs(sp): record 1021-1023 verify and review evidence for the I33 sweep (8992efb92)
- docs(sp): file D9 pipeline-performance task 1033 with measured baseline (87c70067e)
- docs(sp): enrich 1031/1032 requirements with evidence, repro, fix directions (07e38f4f7)
- docs(sp): file I33 session-review follow-up tasks 1031, 1032 (c75454509)
- docs(sp): apply I33 session-review P3 doc fixes (1021-1023) (f86aa20de)
- docs(sp): refresh feature task tables after I33 merge (0ed7e78aa)
- docs(sp): feature I33 lifecycle to done (7736abba8)
- docs(sp): register I33 dogfood report in ledger (60bf9bbce)
- docs(sp): I33 dev-review multi-target dogfood report (0ba1de8fd)
- docs(tasks): updat tasks after refinment (13ee5f034)
- docs(tasks5): record task 1016 solution, testing, and review findings (e20f83b8a)
- docs(planning): prepare task 1030 replay verification and readiness receipt (27e9d3907)
- docs(planning): prepare task 1029 Histories capability breakdowns (7bfc354bc)
- docs(planning): prepare task 1028 importer capability extraction (42770a9e8)
- docs(planning): register E93 history capability scenarios (c9db03ac5)
- docs(history): freeze capability detection design for E93 (825821a12)
- docs(planning): prepare E71 run storage tasks for implementation (e667bdff0)
- docs(tasks5): record task 1014 solution, testing, and review findings; defer P3 to 1021 (f43520a62)
- docs(sp): WT-5 divergence recipe for non-FF finalize (task 1014) (4d1a7845f)
- docs(sp): plan dev-review target selectors and scope-correctness (I33) (18841e7c3)
- docs(tasks5): record task 1013 solution, testing, and review findings (e490b258d)
- docs(tasks): updat tasks after verification (a7ef9ba83)
- docs(tasks): updat tasks after verification (ed52ec765)
- docs(tasks): mark task 1020 acceptance criteria task-local (15f5e1eba)
- docs(help2): align help2 docs with the current CLI surface (215b3f4aa)
- docs(help): align help docs with the current CLI surface (b2f6691a4)
- docs(sp): align spur-cli and spur-dev references with the current CLI surface (50559fbc4)
- docs(tasks): updat tasks after refinment (35d51ec23)
- docs(sp): precheck size gate runs via spur task check --precheck (1002) (778db69c3)
- docs(tasks): file A9 post-batch review tasks 1013-1019 (70f39fade)
- docs(tasks): updat tasks after refinment (e671ed95c)
- docs(tasks): updat tasks after verification (afa6a073a)
- docs(tasks): re-verify F91 tasks and fold 1013 residuals into 1009 (6a73f692e)
- test(cli): remove the corrupted fence fixture in finally (4add06b6d)
- test(contracts): assert feature.refresh output accepts skipped rows; re-verify F91 (70cc82bb3)
- docs(tasks): verify and refine 1008 follow-up tasks 1009-1012 (89d51acab)
- docs(tasks): enrich tasks 1009-1012 with review-evidence detail and anti-drift constraints (1008 follow-up) (fc340baf7)
- test(sp): drop corrupted task fixture in fence test (task 1008 P3-3) (12d863b9b)
- docs(tasks): add task 1008 unclosed code fence guards (F91) (c0bcd7af9)
- test(sp): ignore host-tool dot dirs in skill structure scan (2830104b8)
- docs(a9): add feature A9, migration plan, and wave tasks 1000-1007 (abe775c90)
- docs(governance): record ADR-130 script placement contract (caf0baca9)

## [0.3.95] - 2026-09-28

### Added

- validate downstream installs and publish module authoring guidance (047dea885)
- embed URL resources in the Board workspace (0f7c3d923)
- render native downstream modules through one Board registry (179408559)
- load and serve validated project module catalogs (00a866c8d)
- publish the Board shared runtime and downstream authoring contract (7aca83101)
- make an unresolvable line anchor an error at the completion gate (de801488e)
- verify release binaries against SHA256SUMS before replacing (0c0b1ba66)
- persist task-cited worktree evidence before teardown (0984) (f32848ba6)
- keep pipeline record transitions from orphaning lifecycle runs (0980) (67096d060)
- order the residual-sweep box check after the record-stage box flip (0983) (8e5509611)
- credit verdict-row scenario references and canonicalize proof-digest checkboxes (0958) (6aec61858)

### Fixed

- build the board before packing the CLI in the downstream fixture (de96a7408)
- stop rendering passing checks as review residuals; accept any dash in AC aliases (5e53b76ad)
- tick the AC box a scenario-keyed verdict row aliases (4fade1730)
- skip a disabled executor in sideways availability failover (21e6992ae)
- key the script-root runner on the resolved path and mkdir before fail-closed FAIL (e7bf5118f)
- stop the date's year satisfying the learnings WBS predicate (b6f42c875)
- gate project-first script probes on the source-repo marker (cf05ac739)
- validate the learnings capture shape before appending to memory (ed121661f)
- align the tracked-verdict slice and report every uncertified row (392c6eace)
- derive the metrics verdict from the tracked Testing record (a7a18a590)
- normalize AC row ids so one verdict row flips its box and credits its scenario (e4d6d08e7)
- verify standard-script twins by content instead of mtime (63fb416c5)
- scope record no-match warning to covering tasks; label symlink citations; dedup gate helpers (0984) (fd0a81872)
- treat root-qualified .spur/run citations as foreign evidence in persist-out (0984) (a77b28028)
- run standalone verify residual sweep after record flips (0987) (9d0a6163d)
- strip trailing prose punctuation from cited run evidence; re-verify 0984 (9e131b141)
- route CLI and server transitions through one guarded gate in spur-app (0966) (5676bf725)
- isolate win32 daemon handles via PowerShell Start-Process (dae926338)
- launch detached serve via temp .cmd batch on win32 (589cd52e8)

### Changed

- merge 'sp/runall-A8-ccef' into main (12dacf73f)
- sync A8 authority docs and capture wrap learnings (8da516236)
- capture stderr in script-root usage test (286a96657)
- bump @gobing-ai/ts-* packages to 0.5.11 (ce5893e0d)
- re-record 0995/0996 with zero residuals after review-render fix (7979e76bb)
- refresh 0996 verification evidence (0096d366d)
- refresh 0995 verification evidence (1cc62c9d1)
- refresh 0965/0967 verification evidence tables (0ce94e225)
- cover Pi content parity and fail-open no-write in session end (f296d6706)
- cover mid-loop ownership loss exiting 2 and releasing the claim (4836cf449)
- re-verify 0982 with fresh evidence (PASS) (fddd1a867)
- make 0995 and 0996 implementation-ready (02dea59f6)
- file session-review findings 0995 and 0996 (0e28f951a)
- note that coverageThreshold applies per measured file (77e0c836a)
- record 0969 wrap-up metrics (30587716d)
- route Pi ledger and session events through the shared hook cores (9114be3e8)
- record 0968 wrap-up metrics (27a44f64d)
- move the self-draining agent loop into spur-app (0968) (0eaad428a)
- record 0982 wrap-up metrics (440c4073f)
- route executor-availability reads through executorDisabled (cd2f0572f)
- record 0960 wrap-up metrics (a05b1c832)
- record 0986 wrap-up metrics (eaaf9c9c0)
- refresh verification receipts for 0970/0973/0974/0975/0981 (90f79f36f)
- regenerate the sp lib twins for L4.anchor-unresolved (520e490c7)
- re-point the anchors my wrapup-steps change invalidated (62a7106af)
- updat tasks after refinment (eccb8caf3)
- state that the checksum gates code execution (b3755b441)
- complete A32 and A33 with dogfood evidence (9fba6889f)
- document the one-row form that credits a scenario and flips its box (65184cd19)
- add the A32 content-verified-twins dogfood report (5a2f7fa89)
- narrow the quality-gate env without a cast (cd395dd23)
- derive the inline-run plugin-lib surface from one table (a5078b27e)
- advance A32 to verifying and refresh the A32/A33 rosters (79e983a57)
- tighten the 0981 verify evidence with re-run anchors (be73481ad)
- file 0993 and 0994 from the 0981-0973 session triage (e8cde615f)
- record the guarded task record --transition done path (cc965eb96)
- record 0973 wrapup doc-sync, learnings and metrics (f88278427)
- gate plugins/sp under strict typecheck (779497665)
- record 0970 wrapup metrics (1a2fb8b9a)
- record 0974 wrapup metrics (a2a6e0084)
- enumerate only live vars in idea routing parity (64d5f5ef1)
- record 0981 wrapup metrics (2585d5c7e)
- give the R4 feature-lifecycle guard tests a load-tolerant timeout (433b56010)
- record 0984 wrapup learnings and metrics (cc47153d3)
- sync 0984 record-warning scope into the task record row (ed6b26bf8)
- record 0980 wrapup learnings and metrics (ee2cf0b2e)
- sync 0980 record-stage terminal-status contract (2fa9490a9)
- record 0983 wrapup learnings and metrics (f9ee4f0d2)
- sync 0983 record-stage residual scan ordering (bdf2abfa7)
- bump code-verification size limit for 0987 verdict pin (355910463)
- record 0958 wrapup learnings and metrics (68fa4b016)
- sync planning-contract satellites for task 0958 (4c78fb597)
- pin 0477 worktree lifecycle spec; re-verify 0477 with scenario-keyed evidence (8e2773b75)
- re-verify 0980; replace auto change-map with anchored Solution (0551d7357)
- re-verify 0983; re-anchor Solution citations after 0980 drift (5dd833263)
- pin AC-section checkbox digest invariance; re-verify 0958 (b8c9f3f0b)
- add feature A8 and spec-ready task batch 0988-0992 (6d232c537)
- accept ADR-128 downstream Board module contribution design (74dece34b)
- record dynamic Board modules brainstorm (A8 intake) (563cd5fe1)
- refine 16 tasks: priority, estimate, AC/R labels (1196be573)
- file 0984 persist-worktree-run-evidence (b22e6f78a)
- file 0966 session-review follow-up tasks 0985-0986 (7d2c5751e)
- name the feature-credited AC id form in the answer contract (2dee350fb)
- record 0966 wrap-up metrics and learnings (0f92bdd0c)
- state what dev-wrap --dry-run actually does (a0c043e33)
- file 0966 wrap follow-up task 0983 (F96 reopen) (198e4919b)
- file 0965 session-review follow-up tasks 0979-0982 (f03f8b200)
- use RFC 3339 timestamps in the executor tier fixtures (0965 review follow-up) (38b01d222)
- merge the stacked executorFingerprint doc comment (0965 review follow-up) (ad5349f80)
- record 0965 wrap-up metrics (89ae49261)
- dev-run 0965 task writes (done state, Testing/Review evidence) (447393984)
- extract executor tier policy into a leaf module (0965) (dcf35e69d)
- record 0967 wrap-up learnings and metrics (0a04cfd48)
- wrap 0967 — member session relocation drift repair (wrapup run be97dc82) (bbfb689cf)
- record 0967 verification, review and solution evidence (e7d93eaeb)
- move the G66 member session into spur-app (0967) (49b5a10f6)
- state the measured win32 handle behaviour, not the cmd hop (5401f4a09)
- record 0978 win32 detached-serve handle isolation; K21 done (7084a1049)

### Other

- Merge pull request #4 from gobing-ai/fix/windows-serve-smoke-hang (9dbd63d49)

## [0.3.94] - 2026-09-27

### Added

- admit verification-only re-runs through implement requireDiff (954f2a6f1)
- widen dev-review --triage to file multiple tasks; add --worktree (ac95c914b)
- worktree provenance persistence, zero-row done-close guard, test-subpath boundary rule (aebde9a14)
- record decide provenance as source model or default (e2e24a689)

### Fixed

- persist check receipt on gate recheck for evaluated digest (1b5d7d17f)
- export persistWorktreeRuns + runDecideForInlineRun from inline-run twins (296ef1d90)
- redact Pi ledger summaries, quote quality-gate shell args, align Pi guard escape hatches (2d430c7f5)
- write Pi ledger rows in the reader schema (ts, file) (3571e710a)
- pass Windows detached serve argv via env to defeat cmd %VAR% expansion (0964) (398241590)
- fail loud on release-path defects from scripts review (41f2335a2)
- name the --reason terminal-reason enum in the inline-run-setup usage (543b1bd60)
- run-2 review closure — listRunIds DAO seam, persisted-out twin regen, WT-4a doc wiring (0975) (752ebc1eb)
- close DNS-rebinding hole, sanitize Mermaid SVG, literal feature-id match (872024cd2)
- fail loud on mistyped numeric and redirect options (959f84bd6)
- skip placeholder no-finding rows in residual-scan, keep real findings (afb49c376)
- collapse unreachable retryable lane in failure triage (f59e0fcfc)

### Changed

- convert all standard script twins in build:scripts (58bd10d78)
- record 0962 learnings, metrics and D91 feature transition (05215e161)
- adapt to strict noUncheckedIndexedAccess typecheck (2728a51ed)
- regenerate inline-run-setup.mjs twin after --reason usage fix (3166da837)
- record 0962 evidence, verdict and done transition (33a20e2c3)
- record 0975 run-2 inline pipeline lessons (5fd3f0bdc)
- merge 'sp/run-0962-0021' — extract workflow composition lint + run-record modules (0962) into main (9a65cf595)
- record 0977 metrics (9f56b4e7f)
- log worktree-evidence-loss incident from 0964 wrap closeout (caecc7ce0)
- record 0964 done_forced state + wrapup metrics (0964) (dc127d5f2)
- record 0961 metrics (ee6dbd6ad)
- sync inline delegate provenance logging and guard exemptions (f3a555104)
- add windows-serve-smoke job for detached daemon + %-path handoff (206901174)
- record 0975 run-2 — verdict PASS, R/AC/plan boxes reconciled, Testing+Review sections (027ff0f26)
- record 0964 forced re-verify (PARTIAL: AC3 no Windows host) (09de6c3c9)
- updat tasks after verification (16a0a2e82)
- file plugins-review follow-ups 0969-0970 under H21 and A32 (1d342974b)
- updat tasks after verification (1eb7b2d9d)
- record 0975 and 0976 acceptance evidence (286131ae8)
- file 0973 + 0974 follow-ups from review-session triage (31061dfd3)
- record F961 residual-scan placeholder backlog (3270cb63c)
- file 0976 — gate-recheck receipt persistence + FSM decision provenance (34df68079)
- link packages-review follow-ups to child features and make them implementation-ready (53f5fa37c)
- updat tasks after verification (5acbff5cd)
- updat tasks after verification (61697e706)
- close F961 after 0977 done and index its dogfood note (6534cb75b)
- re-record 0977 verify evidence with scenario-keyed AC rows (72a1579bd)
- certify 0976 checklist and correct Solution citation (run e2cafaf5) (7fcf8631e)
- file apps-review follow-ups 0966-0968 under F41 and G67 (8d875d555)
- triage 0975/0976 inline-run findings into task specs (938ec4c30)
- fix run-2 review P3 — WT-4a pinned-shapes cite R1, not R2 (0975) (9804863be)
- re-verify 0976 (forced) and refresh Testing evidence (ad0a546f4)
- updat tasks after refinment (d15b63280)
- fix 0976 solution anchor citation to provenance test block (dea849c45)
- add 0975 — inline-run bookkeeping gaps and the test-only subpath invariant (e2966fc79)
- file packages review follow-ups 0961-0965 (e7a606407)
- file scripts-review follow-ups 0971-0972 under A33 (f00ff7da1)
- extract workflow composition lint module (0962) (71c4b9d56)
- own HistoryBoardService in the live module; mock moves to /testing subpath (0961) (dcb27b0e2)
- extract workflow run-record module (0962) (f919bc434)
- add corresponding tests for the extracted workflow modules (0962) (89b1f2ca0)

## [0.3.93] - 2026-09-25

### Added

- runall batch — measured decisions, explicit checks, deduplicated workflow catalogue (4a8f7daa8)

### Fixed

- key D64 verdict AC rows to feature scenarios (0937-0946) (319e2e352)
- key feature receipt verifier identity on name/layer/digest (a1b740dc0)

### Changed

- qualify D64 evidence anchors to full file paths (0937-0947) (52882f064)
- record forced verifyall re-verify for 0937-0947, 0956 (3868d2292)
- regenerate plugin lib bundles for importer schema 0.5.7 (685f49526)
- upgrade dependencies (a413957fb)
- close the D64 evidence re-key task (c5583f346)
- add 0957-0960 and refine 0956 for the D64 done gate (adc3fab6d)
- updat tasks after refinment (a2e2de640)
- implementation-ready refinement — coverage map, keying contract, dogfood predicate, receipt ordering (status todo) (1c8a1d313)
- fix batch-report pointer after worktree removal; record feature-receipt-contract gate finding (9d4935a8c)
- D64 wrapall — doc-sync after runall batch (ADR-124..126 accepted, catalogue + observability sync, learnings/metrics for 10 tasks) (d7cf0c8d5)
- sync feature status after runall batch (11/11 done, verifying) + defer gate-keying to 0956 (80be2ac01)
- update memory (1303bdb4f)
- upgrade system satellite metadata (06f8d075d)
- upgrade contract satellite metadata (c0e95fbc4)
- add design satellites legacy metadata upgrade reviews (c78cffcbb)
- upgrade remaining plan metadata (21792c978)
- add other-plans legacy metadata upgrade review (ed22cc324)
- upgrade brainstorm plan metadata (a5641168f)
- add plan/design frontmatter vocabulary and batch upgrade rules (c9afa166d)
- focus plan and design templates on execution and solutions (5c120c8a4)
- close H14 document authoring feature (63bd86761)
- guide legacy plan and design upgrades (19ce957c8)
- define plan and design authoring contract (f0145f0e4)
- register plan and design authoring contract (2fc9810af)
- updat tasks after refinment (cdad1623d)

## [0.3.92] - 2026-09-24

### Added

- add plans module with roadmap and plan file browser (318fc806b)
- pause headless implement steps on an operator question (0933) (dab30de06)
- add --answer-text to spur workflow continue for input gates (0932) (f060a84d6)
- isolate parallel batch tasks in per-task worktrees (0931) (076631192)
- runall batch wrap covers only done tasks, reports the rest (F96 0952) (4ddda7fe5)
- standalone verify residual fold, router C6 STOP, owning docs (F96 0951) (3da3d3c03)
- wire residual sweep into task-pipeline verify/done/failed (F96 0950) (c7d9e35ed)
- add residual-scan script with scan/fold/settle/report modes (F96 0949) (d0e448d9a)
- run target onEnter shells during feature-lifecycle hops (775e4e908)
- scaffold residual-sweep feature, design and task batch (648bacf58)
- bound workflow trace --follow with --timeout; pin batch verdict acceptance (0930) (f2866492a)
- persist workflow runs as two-file records with bounded Board inspection (755211d9f)
- warn on dropped feature scenario keys at task record time (fe4fe3a88)
- add designs module with file browser and toc (bceee83d4)
- bind --continue to the original frozen batch identity (0919) (b80a1703c)
- lock interrupted-entry replay posture (0916) (4f9e65de2)
- make history-anatomy scope validation deterministic (8edb8aa4d)
- bind feature completion to feature-verification receipts (dd1933c56)
- direct workflow diagram view and streamlined yaml drawer (4a8ca580b)
- add workflows endpoint and test coverage (c46b864b7)
- refreshProjects process cleanup, CLI clean verb, and worktree teardown deregistration (feature K3) (9f065e4b7)
- improve workflows diagram layout with markdown viewer and orientation toggle (92e838716)
- add dynamic theme detection and responsive scaling to mermaid markdown viewer (518607850)
- enhance workflow mermaid styling with explicit default class and fenced markdown snippets (ddc47a226)
- add workflows tab in settings with yaml and diagram viewers (84e420a6e)
- expose project workflows endpoint with raw yaml and mermaid diagrams (803c51d09)
- add general settings tab with yaml syntax highlighting for configs (56cc4aaa2)
- expose project and global config files endpoint (53816a7c8)
- add settings module and navigate from left sidebar (1a74f607a)
- enhance agents view with pipeline stages and multi-line executor tooltips (ef5fc78ec)
- trustworthy reports and honest session-review observations (df8b92e77)
- show all candidate executors in current tier on agent role cards (f67be49e0)
- establish post-delivery workflow baseline and select pilot (0912) (ba75c1e4f)
- add executor ready/disabled toggle with source-layer tags (f6f7bc721)
- add executor availability toggle and config-layer provenance (5efc7e3cd)

### Fixed

- merge F96 residual report with 0933 escalation note in failed onEnter (bbf25cf11)
- pass featureId + spurBin to nested verifying run (0948 R1) (41eca57b9)
- flag hardcoded record filenames (0948 R8) (32e7b08e3)
- project `ok` and use exclusive create (0948 R7) (c2326687e)
- reject unknown flags and first positional wins (0948 R4) (1ff024b1d)
- explicit module mode; source mode names the fix (0948 R3) (e8683603d)
- typed invalid-run-id + caller --vars merge + safe read + state redaction (0948 R2/R5/R6) (c5a667f84)
- close out E7 review findings and repair the feature-verification caller (0948) (d261f880c)
- lint premises evidence and feature binding at handoff-finalize (0947) (9553d7af4)
- lock timeout integer rejection and close H53 (0930) (9481fcf6e)
- support engine 0.5.5 template-bound shell env in workflow runners (05b9f4936)
- await async openInlineRunProjectDb in feature-verification-steps (6b28a4574)
- pin promotion gate to registration baseline and resolve 0921 candidate (f022203f6)
- address 0920 review findings (stale comment, biome warnings, twin regen) (71c04f31f)
- make receipt rejection codes unsuppressible at the done boundary (03ad5e3b0)
- make plugin-lib bundles byte-deterministic (013ae0711)
- conform feature verification completion to v1 receipt contract (ac3cc23b7)
- apply all task update field flags and write estimate_hours as a number (9063f6ee0)
- uncorrupt edge labels, format transitions, and refine diagram UI (b1cea2e5f)
- handle specless project listing and add server request timeouts (f59452cc5)
- sync projects clean help doc, json inventory, and deleted project test (ada0bad43)
- make installed inline execution portable (0914) (676a405b4)
- avoid forbidden config/workflows path literal in runtime code and tests (79a79abbe)
- replace direct node:fs with runtime fs in workflows handler (257c82d58)
- reject fabricated per-row cache share and missing footer tokens (026e5ba3b)
- add missing tsdoc on executor availability fleet types (474f8db09)

### Changed

- record F96 verifyall sweep and residual check evidence (4179617ac)
- update memory (4e24c4141)
- record wrapup learnings and metrics for batch 0931-0934 (e8a39901d)
- record ADR-127 and sync 03/04 satellites with batch 0931-0933 (720bcf303)
- re-verify legacy umbrella scenarios and close out batch 0934 (1040bd633)
- wrapup doc-sync + learnings for F96 batch (0949-0952) (9dac6d668)
- key F96 task Testing evidence to feature scenarios (durable, tracked) (16d5f80e4)
- merge 'sp/runall-f96-69be' into main (c82c22f0d)
- features INDEX row for F96 done (6ea1be91e)
- F96 dogfood report + feature done (F96 0952 wrap) (ee7d885a8)
- updat tasks after verification (c77a67f52)
- sync main into sp/run-0948-2171 before fast-forward (417d1ad8f)
- sync 0887 status to done and flip D63 active (e3c2755e5)
- updat tasks after verification (c8949abe3)
- updat tasks after verification (feaf0bbaf)
- mark 0928 path corrections + 0948 R1-R9 / AC1-AC6 close-out (164b868d0)
- update dev command coverage for 0948 close-out (40d11d796)
- worktree outside .spur/ + copy-out mandatory + verify-answer contract (0948 R9) (48a42e8b1)
- link task-residual-sweep design and register F96 (fe72c1916)
- record 0947 pipeline results (Testing/Review, status done) (2b8e5601a)
- 0931 implement dispatched (0003871f5)
- H1 batch checkpoint — runall-h1-0c62 active (1c994bdfe)
- session log — H1 gate evidence repair (fa29d96aa)
- update memory (70fe0a953)
- record 0930 done in H53 task table and index (3d413680f)
- file 0948 for the E7 review findings and record the batch pitfalls (239077c2b)
- re-verify all E7 tasks with fresh evidence and repaired anchors (245f6d586)
- document E7 batch lessons and feature-done pitfalls (a1041e3e7)
- sync generated plugin bundles with engine 0.5.5 (565083e8f)
- use catalog: for @gobing-ai/ts-* in root package.json (4864aab77)
- feature E7 verifying -> done after the feature-scoped verification pass (c424af9f5)
- record the E7 dogfood pass and feature-sync status refresh (434c9cb19)
- update the project dependency (8419fb026)
- close 0936 and refresh 0935 round-4 evidence (c407c5ecf)
- document scenario-key carry-forward in code-verification (6328e297d)
- plan the measured workflow-catalogue refactor (4b734ddac)
- settle D63 evidence debt and record the 0935 wrap-up (9b0e15637)
- 0935 wrap-up — record, review round 2, verify PASS, learnings, metrics (1651b1413)
- pin promotion gate phrasing and settle 0917 inline-run evidence debt (D63) (f10628a0a)
- document subshell-cd requirement for targeted workspace tests (4c84ec3c5)
- file task 0935 — carry all D63 open items (0917 evidence debt, push sync, cleanup, review residues) (08be6cf2b)
- merge 'sp/0921': D63 R8 measured migration completion + promotion-gate baseline fix into main (5227e2f39)
- restore large-screen floating panels in designs module (25bbf5ef2)
- restore large-screen floating panels in features module (ec5be7f90)
- adapt features module layout for laptop screen widths (78a4110b9)
- reconcile D63 task statuses after round-2 merge (555598cff)
- record 0917 insufficient-evidence audit and close task (978d4a263)
- record 0919 verify PASS and close task (0841d2dcf)
- pin blocked outcomes for changed deps and lost worktree (0919) (6ecd8b181)
- record 0916 verify PASS and close task (bea15b263)
- merge 'sp/runall-d63-767a' into main (a53751c98)
- sync feature D63 after batch completion (4babbcb96)
- record 0920 verdict evidence and close checklists (ff83ef7a5)
- record 0918 review/verify evidence (a43967261)
- correct 0918 cohort per-bucket digest attribution (458afa98a)
- record 0918 idea-cohort INSUFFICIENT_EVIDENCE disposition (9e874de17)
- record 0915 verdict evidence and close checklists (6c7c4f908)
- scope wrapup feature-verify hop to the feature gate command (94e655755)
- simplify general and agents views under settings module (9abd6f135)
- refresh H1 scope for batch execution v2 slices (267f848f9)
- re-baseline batch execution v2 as tasks 0931–0934 (4d4077a62)
- add H53 task 0930 for bounded watchers and stale-result rejection (da1bfab98)
- record review findings (changes-requested, 2 majors) (70079550d)
- re-parent P under H5 as H53 and update references (5f5821a3c)
- add E7 run-record and inspection task batch (494fd24de)
- rebaseline E7 scope to the workflow run record (89c033b28)
- rebaseline run-record contract and Tool Using ownership after J92 (a27d4c6e5)
- key 0914 verdict evidence to D63 scenario R1 (a1deeaaea)
- updat tasks after refinment (b041f4a80)
- record task 0912 wrapup learnings and metrics (9ae762960)
- mark D62 done after task 0912 baseline delivery (74807ba77)
- add workflows reading surface satellite with 04 index row and surface section (57c1ecb67)
- record D63 ready handoffs and evidence gate (8a45f8add)
- prepare 0920 deterministic scope change (a4e37254f)
- prepare 0918 measured idea candidate (ba85d196a)
- prepare 0915 receipt implementation handoff (f7e31d068)
- align D63 workflow rollout with pilot evidence (7c2f337ee)
- guard tilde-heal test against sandboxed $HOME writes (87a54d21e)
- plan feature K3 and tasks 0922-0924 for registry freshness (4812a8014)
- pin environment-lens anchor parity with its design satellite (fdf8d14dc)
- record re-verified evidence for task 0913 (a5c75bdd2)
- remove agents tab from projects module (7885af8c8)
- wrap 0912 — learnings and wrapup metrics (fb59ee798)
- refresh 0912 Testing section from standalone re-verify (bfce2ab0c)
- merge 'sp/run-0912-6441': task 0912 workflow baseline + contracts tsdoc gate repair into main (69b111c15)
- register D63 workflow adoption plan and tasks (9fed388b6)
- add tasks 0912 and 0913 and sync feature indexes (dc109b0e4)
- update the project dependency (4f472417c)

## [0.3.91] - 2026-09-21

### Added

- workflows: pin bundled operator gates to never and ship the decision-routing example (0911) (d4201d903)
- cli: DecisionMaker readiness on self status and decision provenance on workflow trace (0911) (a591c74b9)
- app: explicit decision modes, evidence policy and provenance (0911) (6322f4671)
- web: render roles, executors, and fleet sections in projects tab (67e583290)
- server: return configured agent roles and executors from fleet endpoint (a0b492808)
- web: align Projects layout with Histories and remove redundant composer (2b68c5336)
- align plugin and CLI guidance with shipped dispatch session policy (0909) (0464b1b76)
- app: optional DecisionMaker responder for executed HITL actions (726ec8429)
- usage: conservative usage decisions and bounded codexbar capture (e2a6922f9)

### Fixed

- repo-wide-tests: allow doc-hygiene frontmatter bumps in the ADR freeze guard (0911) (86c46e8bd)
- app,cli: update doctor test fixtures and baselines for runner capability updates (176bc990e)
- sp: fix issues with the description in the frontmatter too long (7555ee794)
- sp: correct wayfinder tagging recipe and add semantic section-operand drift detection (09a757a0c)

### Changed

- merge 'sp/run-0911-ba77' into main (243d60a19)
- corpus: record task 0911 completion and feature D wrap (0911) (e3526585d)
- synchronize decision-mode guidance, satellites, inventories and dogfood ledger (0911) (9e999aefa)
- rules: note ADR-087 retirement of G5 inline rejection in claims-map comment (a38c8883c)
- help: align agent run --agent inline prose with ADR-087 fallback policy (902f0e1d2)
- features: record I32 transition to done (0909 complete) (cdca0c174)
- tasks: key 0909 verdict rows by AC-N alias for I32 feature gate (fa39aac87)
- workflow: register task 0911 for DecisionMaker policy (9dc6f5600)
- help: add Jev DecisionMaker enablement guide (95895eb2b)
- workflow: record ADR-123 and task 0910 for HITL DecisionMaker (2adc2e716)
- deps: bump @gobing-ai/ts-* packages to 0.5.1 (3a79d174d)
- corpus: B61 verifyall PASS — re-verify 0907/0908, shippable gate green (afe2216d5)
- corpus: register implementation batch tasks 0906-0909 (dc0eec51a)
- i31: graduate roadmap — 0903/0904/0905 done, authorize next batch (e23cfdd77)
- i31: close 0905 done — run-baseline artifact + checker (1c8572339)
- i31: re-verify 0904 against refined spec — availability artifacts + checker (23ce3edd8)
- i31: re-verify 0903 against refined spec — matrix re-sampled live (7ae6cdee4)
- wrapup-pipeline run 4630aaa2 outputs (doc-sync + metrics + learnings) (99562391f)
- integrate task-spec refinement into batch branch (c36fc6e26)
- tasks: updat tasks after refinment (9940d29ec)
- i31: complete tasks 0903/0904 (PASS); halt 0905 with recorded fleet deferral (7b957ddaa)
- add I31 improvement roadmap and sync B8/D3 feature statuses (d8ff752b2)

## [0.3.90] - 2026-09-19

### Added

- release: gate bump-ver on plugin-install-smoke (3b53e064f)
- scripts: add plugin-install-smoke release gate (bdf6106b9)
- rules: gate plugin bundled surfaces against workspace value imports (bd8a58f66)
- harden workflow engine surface (0901 R1-R6) (5747d5454)

### Changed

- record plugin standalone contract in AGENTS.md (5d9284d21)
- merge 'feat/0901-harden-workflow-engine' into main (60c643d5b)
- wrap-up artifacts for 0901 (learnings + metrics) (f03fd28ce)
- record ADR-122 and sync 03/04 with the 0901 engine recovery contract (5c4aa5129)
- record 0901 solution/testing/review, verify PASS, close done (695aeed69)
- tasks: close 0902 (engine interruption contract released 0.5.0), refreeze 0901 ready spec (9813f514c)
- tasks: record 0901 R2 decision (upstream engine contract first) and register prerequisite 0902 (d2d7c8ebd)
- tasks: update task status after refinement (a1b79015c)

## [0.3.87] - 2026-09-18

### Added

- agent-loop: persistent fleet member sessions with selector-gated stdin dispatch (0896) (70d2da96f)
- agent: expose member session mode and id across fleet surfaces (0897) (36d18e536)
- workflow: run-scoped executor session pins (B7 tasks 0894, 0895) (abb745673)
- agent: merge B6 executor availability lifecycle (0890-0893) with 0898 capability surface (a082d0d93)
- complete feature B6 - executor availability lifecycle verified done (f8f866d71)
- agent: doctor availability provenance and usage snapshot reporting (0893) (db7e0b64b)
- b8: runner capability matrix per agent session and stdin (b6a029d49)

### Fixed

- server: restore test-cf on macOS 26.5; unify ts-* deps on 0.4.69 (b11e20c86)
- app: persist re-resolve writeback, clear abandoned session slot (07452a890)
- agent: doctor capability staleness compares cores, token-less is unverifiable (0899) (c63c69fe3)
- app: gate resume-only continue dispatch behind ADR-118 capability support (0898) (f0c2316d1)
- skills: enable dev-refine and dev-refineall can fix requirements or solutions issues if any (e432c4fcf)

### Changed

- tasks: record G66 verify evidence, learnings, and wrapup metrics (db1da63af)
- design: record G66 member sessions in fleet satellite index row (a6845f85d)
- cli: document resolveMemberSessionMode, relocate orphaned JSDoc (62d89ef72)
- merge 'sp/runall-g66-a7f4a' into main (9068155fb)
- deps: bump @gobing-ai/ts-* catalog to ^0.4.69 (87df2645c)
- docs: complete G66 lifecycle — feature done, dogfood report, verdict keying (dc6875f23)
- task: record 0897 and 0900 done with PASS verdicts (705001804)
- cli: use dot access for env var read in agent-usage-source (eae5c7ac6)
- merge feature B7 run-scoped executor session (0894, 0895) (f8b9d65cf)
- B7: wrap artifacts — dogfood report, L4 scenario-keyed verdict rows, feature sync to done (33c765340)
- wrap: sync run-scoped dispatch invariants into 03 §19 and workflow satellite (0894/0895 wrapup) (5de7e6ee6)
- memory: wrap learnings and metrics for B6 and B8 (64631eb41)
- b8: close feature B8 — capability record verified and wrapped (d070026bd)
- b6: record AC traceability evidence for 0890-0893 (ac85350cf)
- wrap: sync B6 executor-availability surfaces (run d39d0f49) (15b72e31b)
- design: apply 0899 review P4 wording reconcile from post-merge doc-sync (452bc5d6d)
- tasks: update task status after refinement (3e4e1a007)
- task: 0899 record review/verify/record evidence, transition to done (3d40a02f7)
- tasks: update task status after refinement (b38b5bcbc)
- wrap: sync capability-gate satellite + record 0898 learnings/metrics (run cad76019) (780160f22)
- tasks: update task status after refinement (9a09ee095)
- tasks: file 0898 from B8 session-review triage (bbfb678c1)
- ignore nested .spur dirs under plugins/ (bb4147e99)
- corpus: mark task 0888 done (a0d468a13)
- tasks: refresh task corpus after b6 readiness review (4506a4df2)
- b6: pin codexbar usage shape and exhaustion rule (cbdfd69a6)

## [0.3.86] - 2026-09-17

### Added

- sp: I12/0887 — idea-pipeline robustness: verbatim idea artifact, requirement inventory + coverage gate, task-check-aware stage prompts, --from-file, inline trace startedAt (ac17dfa72)
- ac: number task AC items AC<n> and bind via (req: R<n>) (8f6a5d6f4)
- sp: H13 dev-refactor command — coordinator skill, taste contracts, surfaces, dogfood (e2dbbbc63)
- parity-harness: 0881 — enumerate both reference sets (constant + driver markdown) and catch spurious dependencies[] edges (0895f1f35)
- feature-verification: 0880 — wire the verifying-entry caller into feature-lifecycle, drop the settled-tree precondition, sync design docs same-commit (9ad794990)

### Fixed

- sp: surface idea-coverage reason beside status and fail closed on checker crash (883512164)
- satisfy pre-check rules and workflow validator caps from 0887 implement diff (b1773494a)
- sp: I12/0887 — idea-pipeline robustness: verbatim idea artifact, requirement inventory, coverage gate, checker-aware stage prompts (ea05c0c09)
- parity-harness: 0881 — apply useOptionalChain lint fixes failing bun run lint (1e89b3a05)
- inline-trace: 0879 — add orphan-action-row to the progress diagnostic union and cover it with a test (547deb9e8)
- sp: fix issues with idea pipeline (4fdd1f71d)
- inline-trace: 0879 — unify trace-failure stamp/stdout shapes, done|failed finalize vocabulary, orphan-action-row diagnostic, last-start attribution fallback, compile-time writer type link; ADR-117 system_events half out of scope (7c686761e)
- promotion: 0878 — ADR-076 gate refuses zero-run promote, resolve reads the evaluated verdict, duration fold counts folded durations, drop unused resolve --now; pilot candidate resolved delete through the gate (ff169bfa3)

### Changed

- docs: accept ADR-121 session-pinned dispatch decision and add features B6/B7/B8/G66 + tasks 0888-0897 (cf44cbefa)
- task: record 0887 pipeline evidence and sync feature I12 to active (fcdf17295)
- tasks: refresh verification evidence for refactor tasks 0883-0886 (6fc040a71)
- design: clarify task-local AC numbering binding in planning records (14eab2d3e)
- scripts: capture workflow-promotion cli console output in tests (94f440543)
- sp: record H13 batch learnings and wrapup metrics (20d1c85c3)
- sp: wrap feature H13 — §1.3.3 stub, dogfood ledger row, status transitions (d907440f1)
- merge 'sp/runall-h13-604b08' — feature H13 dev-refactor (4 tasks done) into main (ea2c58eed)
- tasks: D62 verifyall --force — re-verify all 17 tasks PASS, refresh feature table (67bceb808)
- builtins: sweep the leaked failed-agent partial artifact after the e2e (9579d74f4)
- sp: 0877 R8 — stop pointing readers at retired basic.yaml (883077b15)
- tasks: attach feature I12 to task 887 (9cf16ff2f)
- tasks: close D62 parent tracker 0877 — evidence table for R1–R9 across 0878–0882; 0882 testing traceability note (fe4dfc149)
- tasks: add new tasks to close D62 and to add H13 (8f8f6c4a7)
- tasks: 0877 disposition — remainder split into D62 children 0878-0882 (4854eec03)

## [0.3.85] - 2026-09-16

### Added

- commands: support multi-plugin discovery, argument hints, and dynamic tag filtering (4c4605a1c)

### Fixed

- scheduler: honour declared job deadlines and abandon shutdown kills (a68e9f81d)
- workflow: stop labelling fallback agent sessions as omp (a7eed8ce1)

### Changed

- config: move the standard agent rung from omp to pi (865c6c775)

## [0.3.84] - 2026-09-15

### Added

- sp: harden subagent dispatch contracts (0865) (89259d7df)
- web: simplify global agent bar to single-line prompt dock (8aa91ead9)
- server: add slash commands catalog service and discovery module (014b6d639)
- task: subagent dispatch perf — estimate_hours floor, resume, fork guidance (0e1f25691)

### Fixed

- we: enhance the global agent bar (811addd50)

### Other

- docs(tasks): record 0865 pipeline evidence and complete (done) (e702e4a6c)
- docs(tasks): promote 0865 to todo (4b6750e1d)
- docs(tasks): update task status after refinement (004bbe222)

## [0.3.83] - 2026-09-15

### Added

- config: name the publish-trigger package via builder.bump-ver.aggregatePackage (35b255517)

### Fixed

- scheduler: make configured-job single-flight durable and stop failing suppressed duplicates (729b67574)

### Other

- docs(task): record 0864 verify verdict PASS, Solution anchor fix, done transition (a212af5cd)
- test(scheduler): cover the duplicate-audit hook and fix the restored test types (0863) (53473f037)
- docs(task): record 0864 requirements, AC, solution and verification evidence (3bec947ad)
- docs(task): record 0863 implementation evidence and move to wip (b21bbab10)

## [0.3.82] - 2026-09-15

### Added

- sp: harden batch execution against the G65 failure modes (8733f1bb9)
- web: add responsive brand favicons and webmanifest for Spur Board (a36ebdeae)
- strategy: reconcile agent.fleet.strategy into project_strategy at serve start (6c0089fc7)
- config: declare the project fleet under agent.fleet and gate serve on enabled (adde42d51)

### Fixed

- tasks: renumber tasks5 4856-4861 to 0856-0861 after baseCounter fix (e9f70f21b)

### Changed

- server: rename the remaining team runtime vocabulary and split TeamService (004beaf37)
- cli: remove the spur team noun and agent create|edit|delete (d2bbaf597)
- web: drop the Projects Work tab (9e506faaa)

### Other

- docs(tasks): update task status after refinement (10faa808a)
- chore(tasks): file the G65 batch's harness defects as task 0862 (D6) (486368bc4)
- docs: correct stale team-era references and record two leaner authoring rules (0afd1405f)
- docs(dogfood): index the g65 fleet-declaration dogfood run (aaa805ba8)
- docs(tasks): refresh fleet and team-retirement evidence rows (d9fbf0ed4)
- chore(project): enhance sandbox permissions (7d03573fd)
- chore: merge 'sp/runall-g65-ac87' into main (26d0df827)
- chore(wrapup): record G65 batch learnings, metrics and feature state (af7becdb9)
- docs(fleet): sync authority documents with the agent.fleet surface (d78ffdaf0)
- docs(99_PROJECT_CONSTITUTION.md): update 99_PROJECT_CONSTITUTION.md (beaf96090)
- chore(config): retire the agent.team roster runtime (9f9e1ee51)
- chore(projects): delete spur projects migrate and LegacyMigrationService (7d4c98855)
- chore(g64): close feature — all ten tasks done, check PASS (8a06c3ba1)
- docs(tasks5): link the six G65 tasks to the feature scenarios they graduate (3ebbbba4e)
- docs(tasks5): correct doc-surface claims in 0856-0860 and record refine decisions (1ced47825)
- chore: merge 'feat/agent-fleet-cleanup' into main (35fc953ba)
- docs(g65): decompose into ready tasks 4856-4861 (737583feb)
- docs(g65): plan fleet declaration in spur config (ec06acae7)
- docs: sync authority docs with the team-noun and Work-tab removal (af9b5490e)

## [0.3.81] - 2026-09-14

### Added

- web: reinstate supervisor uptime on the agents roster card (af37c8098)
- web: restore the retired process watch list as the Work Processes section (d90bfbab7)
- builder: version-carrier type registry for pluggable release carriers (7459d418e)
- builder: version carriers as project config for all project shapes (6b1997fdf)
- config: declare builder.bump-ver release knobs in project + example configs (80b55bc01)
- builder: config-driven release knobs + marketplace fidelity + runtime-db noise tolerance (81d65ac19)
- web: surface member workDir and model on MemberDetail pane (2e04ff499)
- web: move sidebar fold to footer; switcher anchors collapsed rail (0805d3a59)
- skills: add new agent skill taste-refactoring-tests (1d6bb530a)
- skills: add new agent skill taste-refactoring-architect (bc025c73f)
- skills: add new agent skill taste-refactoring-api (41275aa19)
- skills: add new agent skill taste-refactoring-api (f85724352)
- skills: add new agent skill taste-refactoring-ui (b589099ce)
- agent: wake the orchestrator loop on events, not polling (79d2d3a56)
- app: persist REST and GTD strategy runtime across restarts (f04cc1209)
- app: lease write slots by ownerEpoch and strategy version (8e42eb6b7)
- app: bind a single active orchestrator owner per project (63f7cd7d5)
- app: declare project fleet with stable instance identity (d49e2bf7c)
- workflow: gate shared definitions and budget coverage in spur-check (0826) (e47a6665c)
- workflow: give spur-doctor step profiles for duration, idle gap and cache evidence (0827) (0281be288)
- workflow: keep the five shared workflows within composition budgets (0825) (62b708c2c)
- workflow: keep idea and wrap-up pipelines within composition budgets (0824) (791f44ece)
- workflow: keep task-pipeline within composition budgets via closed owners (0823) (0d9cd9cd9)
- workflow: report composition findings by level and gate validate exit (0822) (bef926fba)
- sp: bind spur skills into expert-spur and retire spur team guidance (0821) (0cb7f927f)
- sp: add spur-composer and spur-doctor skills for artifact composition and evolution (0820) (6b17be347)
- workflows: unify workflow list and name resolution over ordered layers (0819) (35607b15e)

### Fixed

- app: resolve fleet roles from agentConfig when ctx.roles is unset (c209f257d)
- fleet: materialize declared agents before server admission (fa390c5da)
- migration: preserve database and mailbox identities during conversion (d8a0ef89c)
- app: keep health receipt projection read-only (9778eb402)
- agent: tolerate absent wake diagnostics and record 0839 verification (d0b9bcad4)
- agent: persist and consume task message and completion wakeups (99d8fb748)
- agent: keep fleet assignments queued while strategy is rest (054a69f5c)
- fleet: order capacity allocation and gate selection on reconciliation (b8394c0ad)
- fleet: fence write claims against persisted strategy and generations (fab002aca)
- fleet: require the live claim to match the orchestrator binding (b48a9cae6)
- agent: treat only prompt invocations as delivery proof (031e68085)
- receipts: notify listeners after durable exit persistence (0833) (4b5137fe1)
- reconciliation: retain delivered and interrupted request outcomes (0834) (3364c2334)
- receipts: persist request origin before dispatch (0833) (bc070f5fa)
- messages: expose durable request keys in send receipts (0832) (a2aa3d259)
- budgets: reconcile idea-pipeline query budget to six stages (1f4d5833b)
- workflow: read current-run precheck status in docs draft guard (b9ffe4fad)
- workflow: record malformed roster failures safely (0825) (bbe70bf04)
- workflow: preserve quality gate stream capture (0823) (3273a4655)
- workflow: honor listed layer precedence in name resolution (0819) (7a9432ca4)

### Changed

- server: remove orphaned POST /api/team/:team/up|down routes (56b8dddfa)
- web: bump board layout state to v3 with v2 migration (6224e6067)

### Other

- docs(g64): record task verification evidence and retirement-surface dogfood index (9bc70762a)
- test(server): restore lazy-context singleton coverage after 0855 route-test removal (3b7b8739e)
- chore(memory): record 0852 wrapup learnings and metrics (8f8dc45da)
- docs(g64): move feature to verifying with tasks 0852-0855 done (710004ba2)
- chore(memory): record 0854 wrapup learnings and metrics (run e19046ce) (a32f345cd)
- docs: refresh stale Inbox surface reference in project-switcher design (157852e1e)
- docs(g64): record ADR-116 retirement of team-scoped Board ADRs and pin supersession guards (a1c647eae)
- chore(memory): record 0850 wrapup learnings and metrics (run 003152d0) (b93fc93e2)
- docs(README.md): update README.md (f82a839b7)
- chore(memory): record 0850 wrapup learnings and metrics (e189a1423)
- docs: refresh contract metadata and stale surface claims after the G64 reconciliation (e23efdaaa)
- docs(g64)!: record ADR-052 supersession and reconcile its derived owners (7db3fb9ba)
- chore(spur): record 0849 retirement learnings and wrap metrics (f2f0bb234)
- refactor(web)!: retire Workspace, Inbox, and Teams board routes with redirects (2ba02214f)
- chore(skills): tighten taste-refactoring descriptions (1157f7e2b)
- docs(design): document role-only roster behavior in project switcher (6a53473d3)
- docs(g64): record deferred disposition for cleanup tasks 0849/0850 (c1ca46e24)
- docs(g64): ship four-task release and reconcile M3/M6 closure (e9b1c0dae)
- chore(config): declare the binaryVersion ts-literal carrier explicitly (defaults, dogfood) (bf2621203)
- chore(plugins/sp): register taste-refactoring-* skills with frontmatter (3e0da31bb)
- chore(config): remove redundant config items for agent (6247c3b5f)
- docs(verify): record G64 task 0851 verification evidence (6d8a01a2c)
- docs(verify): record G64 task 0850 verification evidence (58380da55)
- docs(verify): record G64 task 0849 verification evidence (692364092)
- docs(verify): record G64 task 0848 verification evidence (ed078c4b0)
- docs(verify): record G64 task 0847 verification evidence (c96f1fd5b)
- docs(verify): record G64 task 0846 verification evidence (cd3b675e4)
- test(fleet): move role validation checks with their shared owner (cd52471dc)
- chore(tasks): cancel superseded G6 cleanup tasks 0849 and 0850 (4cc0f9d65)
- docs(reports): record fresh G63 production browser re-verification (4885b9e9c)
- docs(tasks): rewrite G6 Testing sections as verify-result tables (bcd004f29)
- docs(feature): record G62 verification evidence (cfbf134c2)
- docs(verify): record G62 re-audit failures and shippable blockers (2ed1c0878)
- docs(task): record 0838 remaining GTD integration failure (2a6d18a21)
- docs(task): record 0837 residual owner fencing failure (273f03490)
- docs(task): record 0836 ownership verification failure (e1ca285be)
- docs(task): record 0835 forced verification as partial (5ce533a22)
- test(fleet): seed the declared orchestrator in CLI state coverage (b2ab4e2a4)
- docs(feature): record G61 closeout PASS against released 0.4.66 (06895ab1a)
- chore(deps): adopt ts-* 0.4.66 with post-spawn acceptance (9a672b981)
- docs(g61): record verification and release blocker (8acf152b3)
- docs(g61): record forced verification for 0834 (4707cc9b5)
- docs(g61): record forced verification for 0833 (cc05ef893)
- docs(g61): record forced verification for 0832 (daaa73315)
- docs(g61): record forced verification for 0831 (4be5c47ec)
- docs(g6): record fresh prototype browser verification (0830) (750b16dc3)
- docs(g6): refresh strategy simulation verification (0829) (551f28ea8)
- docs(g6): distinguish historical inventory from successor evidence (0828) (5c52e059d)
- docs(report): record I21 closeout verdicts and evidence (a11e70667)
- docs(feature): close I21 with verified task and dogfood evidence (7626076ff)
- docs(task): correct quality gate test count (0823) (bc7fe9142)
- docs(task): record I21 re-verification evidence (0827) (7523c1762)
- docs(task): record I21 re-verification evidence (0826) (8bea813e6)
- docs(task): record I21 re-verification evidence (0825) (3ed02f88c)
- docs(task): record I21 re-verification evidence (0824) (a278e17db)
- docs(task): record I21 re-verification evidence (0823) (d47eda64c)
- docs(task): record I21 re-verification evidence (0822) (d2207ef74)
- docs(task): record I21 re-verification evidence (0821) (a25bf9740)
- docs(task): record I21 re-verification evidence (0820) (1ea1d27b1)
- docs(task): record I21 re-verification evidence (0819) (a17f50973)
- chore(project): add new script entry gate (6096fdafc)
- test: silence test output leaks (act warnings, CORS noise, stdio spills) (e10a4d2c6)
- chore: regenerate idea-handoff bundle for post-merge dependency graph (a9c137159)
- chore: merge 'wayfind/project-agent-fleet' into main (a1c255b13)

## [0.3.79] - 2026-09-10

### Added

- scripts: auto-remedy drift in importer-schema-check (dd076f99b)
- domain: add repairImporterSchemaVersion for stale shadow rows (95a794184)

### Fixed

- sp: close the 0815 session-review reliability findings (0818) (5e80e787b)
- server: defer job worker start and reap job children at exit (a0b1c406f)
- app: show live last-imported time in the history board header (909f7904b)
- domain: add queue_jobs deadline/lease columns for pre-0005 databases (57a89cc92)
- workflow: harness reliability fixes from 0815 session review (4adc3aa8f)
- server: rename watchdog sweep-reason to age-sweep (2279f56bb)
- plugins: close plugins conflict-audit residuals (task 0816) (27f62af3a)
- harden test hermeticity and close 0815 dogfood residuals (0817) (5abb2d68b)
- db: align no-row queryFirst handling with ts-db 0.4.62 contract (39563d002)

### Changed

- app: use AbortSignal.timeout in raceSourceImport (15c1eeaf0)

### Other

- docs(sp): repair 0818 verify evidence to lint-clean AC identities (cdfd0bc10)
- docs(sp): close 0818 as verified done with PASS evidence (8fa0088b0)
- docs(design): document 0818 proof-input and shim launcher contracts (728282fea)
- docs: clarify document ownership and slim project guides (5f4b7a33a)
- docs(tasks): consolidate 0818/0819/0820 session-review findings into 0818 (4b0a844e3)
- docs(tasks): refresh 0816 verdict evidence with 2026-09-09 rerun (a66f299fb)
- docs(tasks): add new tasks (7468db50a)
- docs(tasks): add new tasks (112dd7dc5)
- docs: close 0815/0817 parking spots + parser contract + new task 0818 (6f04e0f00)
- docs(tasks): reword 0816 solution notation to avoid bare anchor warning (333c9f06e)
- docs(tasks): record 0816 solution/review, verify verdict, status done (92729a13f)
- docs(tasks): update task status after verification (7220e6c9e)
- docs(corpus): close out 0815 — D6 feature link, wrap learnings, constitution lessons (407294849)
- docs(tasks): refresh 0815 testing evidence from --force re-audit (verdict PASS) (4b2e21f45)
- docs(tasks): record 0815 pipeline completion — verify PASS, task done (run 8ab8448a) (44db4b04c)
- docs(tasks): update task status after refinement (4a98984be)
- docs(tasks): update task status after refinement (beb015712)
- docs(tasks): add new tasks (beead5151)
- docs(tasks): markdownlint blank-line fix on 0815 review section (a2c0dac8a)
- docs(tasks): add new tasks (2d59a07fa)
- docs(plugin): sync README and 04_DESIGN with current wrapper and operation counts (c99ddfa1a)
- docs(tasks4): drop stale dev-history-load anchors and fix featurechange paths (8df54c147)
- docs(tasks): update task status after refinement (3f11b875f)
- chore(config): add sandbix permission (8f48464a5)
- chore: merge 'sp/run-0818-9c498886' into main (58ef74d90)
- chore(spur): disable scheduler in local bootstrap config (67d22eb77)
- chore(config): update the spur config file (58cc87e27)
- chore(tests): pin bare spur to source-local shim + record 0817 buglog (7f4cb940e)
- chore: rewrite default merge-commit messages before cog verify (1c6fc55a3)
- chore: merge sp/run-0816-68654e6e into main (11e136493)
- chore(rules): exclude 0816 run bootstrap env from protected-files (a003b3da5)
- chore: merge sp/run-0815-d872 into main (1a0d3af5d)

## [0.3.78] - 2026-09-08

### Added

- feat: move dev workflow isolation and visible planning ahead (0814) (5808c5e50)
- a21: adopt shared native execution deadlines across scheduler and history (0810-0813) (6e9788522)

### Fixed

- cli: classify serve startup SQLITE_BUSY with holder remediation (b007e902e)
- inline-run: atomic identity insert, module-level imports, quote charset restore (0809) (2979e6816)

### Other

- docs: accept ADR-112 execution-deadline design and add feature A21 (24056230c)
- docs(tasks): add new tasks (bd3f818f5)
- docs(tasks): update task status after implementation (527d47e40)
- docs(tasks): add new tasks (122534840)
- chore: merge 0814 implementation branch sp/run-0814-A8D778 into main (12c913716)
- docs(tasks): update task status after verification (5614d29f0)
- chore: merge A21 batch branch sp/runall-a21-50e6 into main (f2265f4d7)
- chore(memory): update memory (aa2aeb116)
- docs(tasks): park session-review residuals in 0815 references (f5cdf67cd)

## [0.3.77] - 2026-09-08

### Added

- 0804: inline pipeline proof binding, run-artifact registration, and dogfood/gate contracts (ee3e448b0)

### Fixed

- cli: align serve --cwd docs; pin --json probe fail-fast (01f1b559f)
- cli: task done-guard denial names target probe + findings (ed5a271af)
- session triage — history-board time-window flake, serve --cwd scoping, startup drain, SQLITE_BUSY wording (0805) (c8d9d190c)
- history: contain shell-descendant timeouts, bound imports, reconcile budgets, and preserve job lifecycle timing (669ab7819)

### Other

- queue: close 0807 coverage gaps and sync escalation event matrix (5c93fe643)
- server: restore env in finally and clean temp dir in 0805 R2 test (328d5d056)
- tasks: record 0808 review follow-ups; refresh 0805 anchors (91d0aeef7)
- plugins: document run.artifact inline registration convention (914df57b8)
- tasks: apply markdownlint table-format autofix to 0805 record evidence (8d35eb582)
- tasks: re-audit 0806 with fresh gate evidence and corrected line anchors (1a70cb953)
- events: renumber catalog after queue.job.started insert and refresh count literals (5bdc88fde)
- features: refine features after the implementation (48ee4b969)
- tasks: refine 0805 scope and evidence for current source (dab56ffd5)
- tasks: capture daily report timeout and lifecycle defects (4eec79aeb)
- tasks: refine 0804 against current harness contracts (f6bca5c55)
- review: triage session-review findings from run c8c496fc (b8adc2f0d)
- config: update the spur config file (d29b49022)
- config: update the spur config file (5a9dd4113)
- config: update the spur config file (9e838f7dc)

## [0.3.76] - 2026-09-07

### Added

- observability: add avgDurationMs and failureCount to Top Event Types (b0e114572)
- app: apply durable quota updates and refresh running executor selection (0799) (f639c8cf9)
- config: safely update one existing project executor disabled flag (0797) (5c5ea31aa)
- app: error on open Plan box at terminal transition target (cae44d37c)
- app: fold disallowed sections back into their owner (844ba9214)
- config: respect executor disabled state in routing and doctor (0796) (8d6385b70)
- B5: add executor availability feature and tasks 0796-0799 (8addd7298)
- observabilities: hoist shell time range and add catalog-open system-event catch-all (08356f9ee)

### Fixed

- web: place ObservabilityShell filters before the tab strip (ADR-081) (b524a6e76)
- observability: close 0802 P4 residuals and re-record verify PASS (9665ac5fa)
- history: bound periodic history-refresh job against wedged children (6a925c88a)
- cli: SQLITE_BUSY diagnostic names db path + remediation, rule-run waits on busy_timeout (480c69e16)
- api: typed ValidationError on unknown task status filter (1569710c6)
- workflow: write traces to .spur/workflow/, not the nonexistent .spur/runs/ (d4a34d296)
- sp: list every PIPELINE_TOKENS entry in the dogfood token tables (68c275232)
- cli: fail loudly on an unknown --status instead of returning nothing (d2e9a0d9c)
- domain: give replaceSection the same spacing as insertSection (9b580e647)

### Changed

- observability: narrow tab props, drop dead onTimeRangeChange pass (0802 R6) (e18f9c687)
- app: derive uncataloged event prefix without dead fallback (6e5bc4aae)
- observability: drop dead time-range defaults, hoist routing base URL (8a101d1a7)

### Other

- tasks: complete task 0805 findings inventory; ignore generated lens schema paths (84e944f55)
- app: suppress known-false-positive SAFETY-comment advisory on pre-existing casts (c906a5f0c)
- tasks: file task 0805 (session triage: history flake, serve --cwd, startup drain) (94c7d6427)
- serve: correct quota-consumer drain cadence comment (dogfood F1) (ac6754991)
- proect: version bump on ts-libs (c7f56a616)
- merge branch 'sp/runall-b5-a57e58e6' (B5 runall batch: tasks 0796-0799 + wrap) (02dbb8716)
- dogfood: drive B5 executor quota end to end and mark feature B5 done (194ed5daf)
- merge branch 'sp/run-0802-8848363e' (task 0802 wrap-up: R2/R3/R6/R7 + verify record) (65a1ef486)
- tasks: record task 0802 verify PASS with this-run evidence (status wip -> done) (f1bd034b4)
- tasks: update task status after verification (3ad53adf0)
- tasks: file 0800 dogfood findings as task 0804 (9e2024fc8)
- memory: record 0803 wrapup metrics (8aba2620a)
- history: record 0803 watchdog and PASSIVE checkpoint bounds (b996f057f)
- tasks: fix 0800 Solution runCommandDispatch line anchor (d6166fc1e)
- tasks: re-record 0800 verify PASS with this-run evidence (6e445eefd)
- observability: record R2 shutdown policy, R3/R7 design-doc entries; serve.ts policy comment (0802 R2/R3/R7) (27ead6881)
- tasks: re-record 0801 verify PASS with AC3 three-run evidence (aba9db1f8)
- corpus: commit task 0800 pipeline residue (status wip → done, R1-R4 + plan items flipped, H1 → active) (fa3453412)
- tasks: record upstream quota observation producer handoff (0798) (1ae6614f3)
- tasks: record task 0801 implementation, review, verify, done (8ce09ddd1)
- adr: §6.1 status-vocabulary amendments for ADR-109, ADR-110; version 1.41.0 → 1.42.0 (de1ede766)
- tasks: update task status after implementation (bc05da17c)
- spur: double bootstrap cron cadence to 30 minutes (3b5c7e174)
- tasks: record task 0800 completion (6e2bd1376)
- cli: align documented flags with the live commander tree (a40ca15b9)
- cli: check the AC box in the strict-core done-gate fixture (f8bde0908)
- tasks: update task status after refinement (6f1f06a85)
- README.md: update README.md (0898a328f)
- dogfood: register J31 refineall and runall reports in the ledger (e31827153)
- tasks: record J31 verifyall PASS verdicts with refreshed evidence (00157c0ed)
- tasks: refine 0802 to implementation-ready depth (5d435e63a)
- tasks: rescope 0801 F1 after contention evidence falsified the first premise (b1a83fb1e)
- tasks: refine 0801 to implementation-ready depth (813679e54)
- tasks: file session findings register as task 0801 (54000b296)
- tasks: update task status after implementation (9ca3b93c6)
- merge branch 'sp/runall-j31-56a6' (J31 runall batch: tasks 0793+0794) (df48b7900)
- tasks: update task status after refinement (b757ab678)
- adr: refine ADR-000 as the reserved admission entry (429fa13c1)
- adr: add ADR-112 admission test — 00 records cross-cutting decisions only (a2543820a)
- readme: fix superskill install examples for bun and plugin sp (fb71dc6dc)
- sp: warn that ### in a section body parses as a new section (2c808cdb8)
- tasks: add 0800 for H1 pipeline-completion residue (87e0e705d)
- sync derived docs with B5 accepted scope (de229fd08)
- design: add executor availability design and brainstorm record for B5 (2f09a205d)
- adr: add ADR-111 for quota-driven config update durability (4f55748f6)
- tasks: record 0795 verify PASS and close the J31 dogfood register (1ad61e5e7)
- adr: correct ADR-110's retention premise to the mechanism that exists (f54ff3737)
- sp: stop presenting backlog,todo as one --status argument (8769b1163)
- cli: state that --section Q&A appends rather than replaces (a9ef67175)
- tasks: file J31 refineall-dogfood findings register task 0795 (bf11979da)
- tasks: update task status after refinement (c415ae402)

## [0.3.75] - 2026-09-06

### Added

- scheduler: prevent duplicate scheduler.custom job execution and sweep orphans at startup (472b63faf)
- f21: task 0788 pipeline complete — ready-by-default task creation across CLI and planning (2ea0fc518)
- f21: task 0787 pipeline complete — task creation/checking agree on valid persisted content (272451a8d)
- observability: redesign Jobs tab with truthful queue_jobs table and detail drawer (task 0792) (0a910eca3)
- observability: implement Summary tab KPI metrics, charts, and hotspots (task 0791) (992ce6937)
- observability: register Summary tab, 4h default range, and retention badge (task 0790) (eb18a2b8f)
- observability: implement backend data layer, queue_jobs query, and schedule endpoints (task 0789) (a3ba00ed1)
- d6: tasks 0782–0786 pipeline complete (runall batch d6x1) (5d18b9b7b, 02abe6a73, b8bc8fe5d, bdcd44387, b43d4eab8)

### Fixed

- web: harden SummaryTab render against malformed summary payloads (3d90322e3)
- observability: resolve pre-check and post-check rule violations and test coverage (f0c330233)
- server: start scheduler by letting the start callback resolve (task 0734 regression) (d05753172)
- workflow: close bounded audit defects and track follow-ups (954bb559f)

### Changed

- app: skip provenance alignment on no-op history imports (c7e18447b)

### Other

- planning: add J31 observabilities polish feature and design (cc4c6efb0)
- authority: record ADR-109 and align F21 scope across docs (f4a94aca1)
- design: add task-creation readiness design package (fed22c41b)
- plans: record F21 task-creation readiness brainstorm (9d62823dc)
- tasks: add F21 and delivery tasks 0787-0788; freeze 0782–0786 implementation contracts (befdeb5cc, 52eff03b4, 2c5600f2d, d5809b017, 645201780, ac18b378d, 98d3982e8)
- features: transition feature J93 to done via feature sync (ccf224059)
- observability: align design satellite with truthful implementation premises (J93 wrap) (7e73a0c24)
- tasks: re-verify J93 with repaired evidence anchors and re-recorded Testing sections (aa64901fd)
- tasks: refresh D6 task evidence for ADR-108 store retirement and add D6 verifyall dogfood report (ec716ae33)
- d6: runall batch d6x1 wrapup — doc sync, learnings, metrics, feature transition (16ff3e579)
- f21: wrapup doc-sync drift repair and learnings + metrics artifacts (runall batch f21-7d20) (eb571ec40, 176366029)
- merge branch sp/runall-f21-7d20 (tasks 0787+0788) (a343bf7aa)
- config: update the spur config file (f70408fa8)
- tasks: record F21 verifyall evidence for tasks 0787-0788 (4e12bd478)
- app: correct readiness prepare budget comment (d6223dc0d)

## [0.3.74] - 2026-09-06

### Added

- 0777 F4 run-start capability preflight for pinned executors (bcc889720)
- 0774 drop accepted plumbing from CLI task-check callers (f19a393ed)
- ship D61 essential workflow checks in corpus-check (5692bc2b3)
- implement maintainDatabase with optimize, wal checkpoint, and vacuum (65cf51695)
- add D61 entry and update INDEX (1e7d507f0)
- add gain ratio line overlay to summary token activity charts (fd813b3dc)
- resolve auto bucket to 1m for 4h time range (fd794b4c2)
- update overview section title to include gain ratio (ead760e92)
- specify feature A7 for board layout and orchestrator panel (8208bf940)
- batch-create D61 implementation tasks 0765-0772 (22e913f8a)
- add spur self maintain command, scheduler jobs, and documentation (817e16284)
- 0765 essential completion checks explicit, no blanket strictness (56e7e85cb)
- 0766 decomposition — supersede 0766 with 0773/0774/0775 (7a9ac3454)
- 0775 retire corpus/composition baselines and snapshot acceptance (fc4a8a3a9)
- 0771 upgrade basic, history-anatomy, and pr-review workflow behavior (76aa8732a)
- optimize Spur Board layout and global orchestrator panel (738f34c19)
- 0772 bounded gate output, versioned bundle, D61 rollout evidence (ddb10b535)
- 0767 retire composition mirror remnants; live facts only (dececdc6f)
- 0770 truthful lifecycle and wrapup outcomes (c29acc4ea)
- 0768 unify plan identity and readable execution progress (19f376ec5)
- 0769 retire write-shell ceremony across example pipelines (6d7bf8ce1)

### Changed

- optimize timeline and tool sequence forensic queries (f5ed73b85)
- bound loop detail queries and eliminate links subquery in insights (9f6372b99)
- eliminate loop query subquery overhead in insights and decouple summary load (5ab1c7780)
- refresh board rollups after import to avoid full-table scans (9838286d4)
- serve summary and sessions from rollups when populated (35cef7146)
- wire incremental rollup refreshes in history analysis service (bd0d45660)

### Fixed

- close D61 follow-ups 0766/0768 evidence backfill and 0776 blocker fixes (809fc0781)
- default nullish token and duration fields in insights repeatedCalls (4a0739e23)
- 0766 report skipped audit comparisons (7fe75daad)
- attribute session models accurately and optimize timeline query indexing (9520a3976)
- resolve domain raw SQL boundaries, rollup fallback, and typecheck issues (ad3c3480d)
- repair pre-existing rule violations surfaced by 0773 quality gate (f30e6e66e)
- default layout stylesheet variables to folded state (35a3266d9)
- default sidebar to folded with v2 storage migration (68f3445e5)

### Other

- merge main into sp/runall-d61-8229 (end-of-batch reconciliation) (6c81e5cfe)
- update the spur config file (be6e5304d)
- repair 0765 L4 verdict evidence; add 0776/0777 findings tasks (d5a8e8fd8)
- update corpus baseline snapshot (d347daee2)
- sync feature A7 status to done (054537e8d)
- add executionCapabilities to pi-dsv4-flash-volc (1567c5059)
- add executionCapabilities to pi-dsv4-flash-volc (b36193142)
- attest executionCapabilities for pi-zai executor (cbf4d20b6)
- add :line numbers to 0771/0772 file:line citations (1870dcbde)
- add file:line citations to 0768/0771/0772 Solution sections (f049333a7)
- finalize 0765 lifecycle — Solution file:line refs + Review priority findings table (37e5c2ec2)
- finalize 0765 lifecycle — Solution file:line refs + Review priority findings table (6d6d6c34f)
- renumber A7 tasks from 0773-0775 to 0778-0780 (a3415137f)
- add tsdoc to layout-state exports (fdcacae5b)
- add essential-workflow-checks design package (3f15d0d94)
- record A7 re-verification and sync layout design docs (fd960a93a)
- refresh task tables across existing features (5ab1f0460)
- record D61 brainstorm and implementation handoff (180abe645)
- D61 task 0766+ — batch halt deferral notes (3685a1d7f)
- close 0766 as superseded by 0773/0774/0775 decomposition (daffbbec5)
- 0773 finalize implement stage — validate artifacts, tick plan, finalize evidence envelopes (8e0aa24f0)
- 0773 record — Testing evidence, verdict artifact, verified requirement ticks (23ebf5d42)
- 0774 record — verify verdict PASS, Testing/Review from artifact (7e66efa7a)
- record D61 release readiness (0772) (d41ee3749)

## [0.3.73] - 2026-09-04

### Added

- bound whole-corpus rollup derivations (0763) (76445f3fb)
- add migration 0039 bounded rollup derivations (0763 R4/R8) (6f56b79af)
- bind verified-outcome records to the certifying run's definition digest (0759 R5) (e3af152e6)
- close out D9 batch verify — proportional routing recorded at the Option B stop (15997f08c)
- migrate task-pipeline to proportional gates (0759) (a5b66e8dc)
- pilot proportional routing on wrapup-pipeline and task-lifecycle (0758) (c84fcd61a)
- wire tool alias resolution seam into rollups and forensic queries (0739) (9e4d4817f)
- proportional route table scaffold for pilot (e72f3e973)
- inline pipeline driver ownership + executable parity check (0755) (cce341765)
- optional behavior-neutral version contract in both dialects (0756) (ab6ccc093)
- unify resolve/preflight seam and bind resume to definition (0752) (6e2a8b5f4)
- import ledger compaction without affecting board reads (0746) (7dd7b2023)
- verify History surface unchanged and record latency (0745) (62663b2be)
- fail-closed proof chain - task lookup and proofBinding write guard (0751) (c838f89f4)
- sort and paginate session listing in SQL on both read paths (0744) (654c23648)
- dimension marts and Summary read routing with stale fallback (0743) (0b2a85f89)
- incremental rollup refresh engine with per-table freshness (0741) (286db3816)
- complete measure vector and enforce additivity invariant (0740) (9b89ea180)
- 0739 persist tool identity, effective_tool_name, tool_name_alias, and alias resolution seam (7890d0d24)
- 0738 history schema trust gate, dependency drift check, and version abort (bedd18d2d)
- repatriate DDL ownership, schema version, and table registry (E92) (86199d95c)
- retire history.refresh.schedule_minutes in favor of bootstrap.scheduler.jobs (0750) (69e189adc)
- spec E91 incremental rollup materialization and E92 DDL ownership repatriation (061f6567e)

### Fixed

- accept exact task-local Gherkin scenario titles in answer lint (664bc93f4)
- repair 0763 re-verification gaps and advance rollup definition to v4 (91cab8c66)
- silence eval-pipeline worktree-cleanup warning for already-gone worktrees (d64f8a861)
- revert 0758 task-lifecycle pilot — sibling edges denied every forward hop (0f99559f2)
- restore package schema refs and append route-reason action in precheck (9a0e50b74)
- stop proto shim markers propagating into spawned children (d15a65dc3)
- repair NULL-ts buckets and scope keyed aggregates to the delta (0741) (c859e50dc)
- replace literal config/workflows paths to pass sp-runtime-path (c1470199d)
- suppress literal template warning in proof test and drop unused variables (f5886cf94)
- add TSDoc comments and test coverage for dimension marts (7c1ac24a5)
- sync recorded importer schema version when package upgrades (5a9611d79)
- resolve docs/00_ADR.md merge conflict + correct .spur/config.yaml $schema ref (2e857111f)
- register inline-pipeline-parity-check, correct schema ref (14994580d)
- repair 3 surface-drift mismatches in plugin scripts (b44ecc94a)
- architecture, design, ADR amendments, composition regen (6f6e75cd1)
- architecture section 24 and design capability-attestation label (332d7ec11)
- docs-pipeline budget correction and composition entrypoint check (ddab89f27)
- provision history_tool_call columns before migration 0034 body (20291adb0)
- make docs-pipeline proof fail-closed (task-path lookup) (0760) (bcdec29cd)
- repair action options, run-id confinement, nested composition, dry-probe escalation noise (0753) (7ab015b73)
- silence intentional failure logging in importer-schema-check unit tests (7e65262e8)

### Changed

- lock tool-identity provisioning against a pre-0.4.56 database (0739) (08ef48976)
- pin the rollup derivation digest per definition version (0741 R6) (a5f0e3959)
- make the mart day predicate sargable (0741) (f5d8c010a)
- align validate test with unversioned tag contract and format baseline (9ac80122b)
- assert incremental rollups equal a full rebuild (0742) (3bca435f9)
- use template literals over string concatenation in schema version tests (04c51ce0f)

### Other

- record final verdicts, re-verification review, and E91 benchmark (532ee37e3)
- record D9 Option B closure and re-verify affected tasks (f80f668e3)
- correct protected-files .spur/ exclude rationale (cb9c495c5)
- update the default scheduler jobs for LLM history (ca162c417)
- 0763 wrap-up — design sync, learnings, metrics (d87083f9c)
- close out D9 — re-verify 0759/0754 and close 0758/0759 at the Option B stop (fd20405ab)
- update task status after refinment (8bdaceeb2)
- update task status after refinment (662e959b2)
- update task status after refinment (9912a5498)
- refine 0763 background and requirements (7bbf6ab43)
- update composition baseline for proportional routing actions (be411b1cd)
- advance D9 active -> verifying (9226e7027)
- refresh D9 task table and format wrapup comments (0737fd21f)
- advance 0760 to done (38ff6cb47)
- advance 0758 and 0759 to wip (merge feat/d9-batch-runall-part2) (21f0fc063)
- advance 0758 and 0759 to wip (c293efc3a)
- open 0763 to bound the whole-corpus rollup derivations (d15512408)
- record the measured E91 verification and amend 0741 R8 (e26e32795)
- adjust sandbox permission (4273b8786)
- adjust sheduler jobs (01db66f2f)
- task-pipeline proportional migration plan (fa6ba8d38)
- remove accidental .tmp file (fe38e015a)
- R1-R7 done, R5 staged, R8 needs decision (6235d74f6)
- add file:line change map for L3 Solution guard (1837efd87)
- re-measure workflow run-economy — Option A continues (6b97598a2)
- add file:line change map to satisfy L3 Solution guard (2b5c13a09)
- Merge E91 (History read path materialized-only) into main (b61cf1e24)
- make eval-pipeline worktree cleanup idempotent and temp-dir-safe (a67f5ee1f)
- mark E91 feature done (aed6df845)
- consolidate 0751 review follow-ups into 0760, cancel 0761/0762 (f26f912b2)
- record 0741 review findings and R7 interruption-recovery fix (73ba189b9)
- record D8 strategy approval and conditional re-measure gate (d7614f6ad)
- create D9 workflow-seam-stabilization-and-proportional-gate-rollout (8249953db)
- refresh AC evidence schema across 0747-0749 task files (0f896a8e4)
- eliminate root dependency version duplication via catalog (d32607d23)
- bump @gobing-ai/ts-* packages to 0.4.55 (5d8be29fd)
- complete task 0750 retire history.refresh.schedule_minutes (e53773f74)
- update spur config file (c1d6355ff)
- refresh corpus baseline and local settings (69a147582)
- decompose E91+E92 into tasks 0738-0749 and adjust related tasks (2b5173450)
- history incremental materialization companion design (D1-D11) (51cc9421a)
- add ADR-104/105/106 for history materialization (aabfdf481)

## [0.3.72] - 2026-09-02

### Added

- feat(history): E9 skill-call loading band — materialized rollup, Summary breakdown, ts-libs 0.4.54 consumption (cfd1d05c7)
- feat(server): configurable scheduler jobs on the upstream runtime (task 0734) (ad180077f)
- feat(d8): complete workflow upgrade-strategy research batch (0729-0733) (d5e895c62)
- feat(web): use universal scale across Token by Model and Token by Agent Source charts (a6d49b687)
- feat(history): cache-efficiency breakdowns and token-by-model charts (462fe214a)
- feat(history): cache-efficiency rollup by model and agent-model (7717b94e0)
- feat(history): extend sources heatmap window to 180 days (f51d38494)
- feat(plugins): add history findings and health summary to daily report (5f9e33fea)
- feat(web): unified tool-call inspection across history tabs (06abca22a)
- feat(domain): add tool token stats and arguments provenance (9eedc29a4)
- feat(web): render history timestamps in local time (7bbefc568)
- feat(app): fall back to call volume when skill tokens are unmeasured (d60ce9e98)
- feat(history): enhance Summary tab intervals, attribution, and cache efficiency (dcc300502)

### Fixed

- fix(scripts): make real-run-cost and pipeline-budgets direct-invocation executable (7a3f34ff8)
- fix(history): enhance UI for tab Timeline (d2714ac4f)
- fix(history): enhance UI for tab Timeline (98c5f0f78)
- fix(history): enhance UI for tab Timeline (02e4c5746)
- fix(history): enhance UI for tab Sessions (a54bebc33)
- fix(history): enhance UI for tab Insights (348c8679b)
- fix(history): fix issue with historyBoardSourcesFromRollup (230138810)
- fix(history): top-tools shares sum to 100% per dimension (0b38abb7c)
- fix(domain): carry forward missing assistant token counts in analytics (2af1c0a0e)

### Changed

- refactor(history): single activity-window knob for heatmap days (fcb37ddba)
- perf(web): memoize history module components and derived options (5f38aa7c6)
- perf(domain): add covering indexes and board rollup for history queries (b56fd4003)
- chore(project): adjust the sanbox permission (e4b724d44)
- chore(project): adjust the sanbox permission (1f263b114)
- chore(project): adjust the sanbox permission (07c570ce9)
- chore(spur): enable scheduler in project config (eba5f515f)

### Other

- docs(memory): update memory (06800533a)
- docs(history): markdownlint formatting on E9 corpus (0631-0633, 0735-0737, feature E9) (05a615c5d)
- docs(history): re-render E9 task Testing sections from verifyall re-audit (0631-0633, 0735-0737) (783ac0523)
- docs(memory): update memory (875d6d830)
- docs(d8): close out proportional-workflow strategy + verifyall leftovers (6563e78f8)
- docs(task): update task status after verification (448e05520)
- docs(tasks): ready-depth refine E9 skill-call chain (0735/0736/0737) (66111732e)
- docs(features): mark D8 strategy feature done (0201a2338)
- docs(features): sync D8 feature status (verifying) + INDEX after batch (6e0002dc0)
- docs(dogfood): index D8 runall batch dogfood report (0aa4b485d)
- docs(d8): close out workflow upgrade research batch (0729-0733) (7c33b6d3b)
- docs(task): record 0734 verify FAIL verdict and evidence (8147dc886)
- docs(task): add new tasks (90446759e)
- docs(task): refine 0734 scheduler-jobs to implement-ready sections (86fd36978)
- docs(task): add new tasks (7094b196e)
- docs: add proportional workflow upgrade strategy (D8) and task batch (d282bf652)

## [0.3.71] - 2026-08-31

### Added

- feat(history): enhance tool argument display and multi-dimension summary charts (c8117bf0d)
- feat(sp): harden inline pipeline driver observability and todo reconciliation (a5bbe98f8)
- feat(sp): generalize verify-answer-lint requirement and AC ID extraction (b1b5b151c)
- feat(workflow): add regen-composition-baseline command and prune inert schema (4c5e6750f)

### Fixed

- fix(sp): support markerless checkbox and test line-start requirement extraction (3b0e3e1dc)
- fix(sp): resolve pipeline checker scripts via superskill staged fallback (4b35671cb)
- fix(sp): stop quality and wrapup gates from re-verifying unchanged code (4a4b3a62b)
- fix(sp): cite skill-owned references instead of repo paths in workflow prompts (e7b997ae9)
- fix(sp): place feature-sync staged-mjs fallback inside the sync branch (e1094ddb0)

### Changed

- chore(release): bump spur-server + spur + spur-app + spur-config + spur-contracts + spur-domain to 0.4.50 (77e6a5262)
- chore(release): revert accidental 0.4.50 version bump (ebb3ca00a)

### Other

- docs(sp): skip fixall confirming gate run under pipeline --gate-log (bbad5da29)
- docs(sp): scope source-local CLI guidance to Spur development (82c2129ff)

## [0.3.70] - 2026-08-31

### Added

- feat(history): guard unsafe pi imports, gate evidence channels and verify answers (e2142f7c9)
- feat(history): mark feature E81 as done after verified batch run (ec7600194)
- feat(history): add Tool Using tab sequence view and inspection drawer (0724, 0725) (2d0e1e235)
- feat(history): plan Tool Using tab sequence view and decompose tasks 0724-0725 (881701155)
- feat(history): add 1h/4h time range presets with 4h default (6cc2c9520)
- feat(history): add 'spur history reset' to wipe history_* tables for re-import cycles (914f0e464)
- feat(history): recover task attribution from imported agent sessions (0722, run 1 — verify FAIL) (fad7ef5b6)
- feat(verdict): fail closed on hollow MET evidence in task-verdict derivation (0721) (054b038f0)

### Fixed

- fix(web): color history heatmap by sessions when source reports no tokens (26b39afc1)
- fix(db): raise SQLite busy_timeout to 30s for daemon/CLI contention (70d629a3a)
- fix(domain): take no write lock when cli migrations are already journaled (b4974c6a3)
- fix(app): honor explicit check severity when rendering review P-levels (09e0bc06a)
- fix(history): keep tool-sequence token shares exact and round at render only (e2f689b73)
- fix(web): typecheck-safe holder for HistoryFilters range test state (49763ba74)
- fix(history): source-local CLI spelling and full-mode reconcile in task attribution (50543ff00)
- fix(history): first-party evidence rule for task attribution (0722, run 2) (7bba3c262)

### Changed

- chore(deps): bump @gobing-ai/ts-* to 0.4.49 (a11c400e5)
- chore(project): adjust the sanbox permission (851909d40)
- chore(corpus): regenerate the corpus baseline snapshot (9797ffeac)

### Other

- docs(task): add new tasks (9dbae0f69)
- docs(task): refine 0726 to implement-ready and activate F91 (ef2b2b112)
- docs(task): refresh 0722 attribution evidence against the current tree (dcfd2408b)
- docs(tasks): capture 0722 session findings in 0726 and flip completed 0722 plan boxes (360a753a7)
- docs(history): name index.ts prefilter arm; file 0726 from session review triage (e10678415)
- docs(task): refresh 0721 verdict evidence and align guard docblock (c9d51aa38)
- docs(history): record 0724/0725 verify PASS and mark Tool Using tab built (6595a7a37)
- docs(task): record 0722 run-3 verify PASS and close (991 links, R1-R10 MET) (e242077f8)
- docs(task): refresh 0723's Review after the scope split and 0.3.69 release (934cb61c9)

## [0.3.69] - 2026-08-30

### Added

- feat(pipeline): make task-pipeline precheck deterministic and doctor-free (1bbd56c81)

### Fixed

- fix(workflow): default shipped pipelines to the auto agent selector (c66d04c17)
- fix(history): stop parsing the refresh child's oversized JSON payload (18f91e546)

### Changed

- docs(task): close 0723 on its source-local proof (85b75cde6)
- docs(task): repoint 0717 evidence anchors after its test file shrank (d1b76684a)

## [0.3.68] - 2026-08-30

### Added

- feat(harness): feature A6 trust and operational controls (tasks 0703-0712) (e587721be)
- feat(session-review): add non-overlapping time breakdown to report (63514cce1)
- feat(history): merge E31 batch sp/runall-e31-bf8c — single-flight enqueue + child-process refresh (0716, 0717) (2a9b83021)
- feat(cli): add global --no-logo and guarantee banner-free machine output (03b1cd08e)
- feat: run queued history refreshes in an isolated child process (68afe1844)
- feat: enforce database single-flight for every history refresh producer (3de1c356d)

### Fixed

- fix(agent): consume artifact-write runner 0.4.48 (5c405c402)
- fix(history): harden the isolated refresh child contract (d0e319638)
- fix(server): lease queue rows for two hours so live refreshes are not reclaimed (f60799999)
- fix(sp): bounded worktree holder cleanup and evidence persistence (0720) (17c03a50b)
- fix(workflow): streamline inline planning (0718) (3639229ee)

### Changed

- docs(task): add new tasks (62fa4cbd2)
- chore(workflow): update workflow (2db95799a)
- docs(task): refine 0721 verdict evidence integrity (fbf28710a)
- docs(e6): plan imported session task attribution (977b31cff)
- docs(e6): track worktree history consolidation (c2edd1f80)
- docs(a6): repair feature verification evidence (5967b65e7)
- docs(task): refresh 0720 verification evidence (626711bce)
- chore(workflow): update workflow (2cf939e35)
- docs(task): update task status after verification (4a31039e5)
- docs(tasks): update 0716/0717 records with as-built evidence and review outcomes (953e92a05)
- chore(wrapup): task 0720 learnings and metrics (06b7cf369)
- docs(features): close A31 after task 0719 verify PASS (1d3b8cfc6)
- docs(features): refine task 0720 (86913fe9a)
- docs(a31): plan task 0719 - global --no-logo and banner-free JSON output (4f6ee0c44)
- docs(tasks): file 0720 — E31 integration friction (orphan daemons, corpus gate cost, R2d verdict disposition) (45771dee9)
- docs(spur-dev): execution-batch — WT-4 orphan-daemon cleanup guard, R2d replay-order note (c25f0c141)
- chore(corpus): baseline A31 orphan-scenarios (scenario-first feature, pre-existing on main) (f3fe4e724)
- docs(features): add new feature A31 (abc668ca8)
- docs: wrap E31 batch — learnings, metrics, feature transition to done (a01c3bb53)
- docs(adr-101): mark history-refresh process isolation as built (2e1a850d7)
- docs: add E31 history-refresh process-isolation planning package (8488e6935)

### Other

- Revert "docs(e6): track worktree history consolidation" (d4260292b)

## [0.3.67] - 2026-08-29

### Fixed

- fix(task-check): right-size line-anchor checks and harden verdict-table parsing (defae2cfd)

### Changed

- docs(corpus): file task 0715 sync; flip F91 back to active (78e3a7ef4)
- docs(sp): route all 11 spur nouns in spur-cli refs and thin expert-spur (abd2894b3)
- chore(wrapup): task 0714 learnings and metrics (8791a87dd)
- docs(adr): land ADR-093-100 and reconcile shipped statuses to the canon (72669548d)
- docs(corpus): refine task 0714 into post-F95 drift reconciliation; reopen F91 (b84b590d6)

## [0.3.66] - 2026-08-28

### Added

- feat(domain): derive assistant-step duration with provenance (83e97931d)
- feat(sp): add --triage mode to dev-review-session / session-review (0beb3be7c)

### Fixed

- fix(cli): honest --json-envelope failure surface and reachable test preload (0699) (7d8411002)
- fix(gates): make corpus gates tell the truth (0700) (a2beb4d51)
- fix(sp): worktree lifecycle safety + dev flag/spec drift contracts (0701) (4748fa566)
- fix(analytics): pairing cost null-vs-zero honesty; drop dead correctionCount var (0702) (4e1a19588)
- fix(gates): scope corpus sweep to the active task folder (ADR-092) (4c52995d2)
- fix(sp): align dogfood and session-review harness contracts with 0713 (994cb0fe3)
- fix(app): repair the verified findings from the 0713 dogfood sweep (f95648776)
- fix(cli): route every --json failure path through writeJsonError (437979b1c)

### Changed

- docs: assess and streamline harness guidance (2f4e729ff)
- docs(corpus): file 0698 findings and 0699-0702 children under F95 (060ce061b)
- docs(corpus): add feature A6 harness trust and operational controls (2b373ff8a)
- docs(corpus): file F95 dogfood findings task 0713; fix verify-leg docs (d5315709e)
- docs(corpus): make task 0713 self-contained; inline all unsolved findings (0387df16b)
- docs(features): get rid of the cancelled feature (0ec0d3a42)
- docs(corpus): record verify outcomes and status flips for 0698-0700 (3d57c24f5)
- docs(corpus): F95 to done — task records, ledgers, noun table, design sync (670c06a6b)
- docs(publish): add zh draft on self-improving agents vs spur harness (9aa6483d4)
- chore: allow python3 one-liners in local claude settings (83a79bffc)

## [0.3.65] - 2026-08-28

### Added

- feat(cli): land task 0697 ADR-091 envelope seam from dogfood branch (merge) (3a3e791b4)
- feat(agent): accept inline selector on headless surfaces (bb712c8d1)
- feat(cli): route service-layer JSON emission through the ADR-091 envelope seam (9043d390c)
- feat(app): schedule-triggered history refresh on the server (0696) (a459922eb)
- feat(cli): workflow show --format todo projection (task 0695) (d05c0ac12)
- feat(app): anchor-drift detection and verified-box auto-flip (cee844c45)
- feat(cli): adopt opt-in JSON envelope across all nouns (791dc9c94)
- feat(corpus): single-sided baseline gate on new findings (ADR-090) (71f588678)
- feat(sp): add inline session review command (ffe35dd0d)

### Fixed

- fix(workflow): raise history-anatomy correction budget to two passes (46281cd1f)
- fix(cli): envelop feature not-found errors; close 0693 (6b89162e1)
- fix(app): match feature-id references case-insensitively (1a2cfd75e)
- fix(dogfood-testing): merge run-0689 worktree branch (7378bf7d7)
- fix(deps): align ts-* family pins to 0.4.46 lockstep; R44 baseline for 0689 R4 note (e445631c4)
- fix(dogfood-testing): operator-local write_file allow is unblock, not the fix (0689) (6fd4cfca0)
- fix(history-anatomy): align correct-pass prompt with gate regex (0690) (dcbc0d0ef)
- fix(history-anatomy): merge bounded correct pass for structure-gate FAIL (0690) (b0049416f)
- fix(history-anatomy): bounded correct pass on structure-gate FAIL (0690) (ad116d12c)

### Changed

- docs(task): record 0697 service-layer envelope verification (945d0ea2a)
- refactor(app): sync jsonEnvelope access with envelope seam (0697) (33e642f42)
- docs(task): record 0689 verify PASS and four-family write policy (847af68b8)
- chore(claude): allow npm registry webfetch and bun run permissions (61382ba33)
- docs(task): record 0542/0585/0682 implementation evidence (e9cf8db72)
- refactor(app): move the JSON envelope seam into spur-app (0697) (7dcddadbb)
- docs(task): record 0693 re-verify evidence with fix-pass disclosure (917f164be)
- docs(task): update task status after verification (926d454df)
- docs(task): update task status after verification (9b01f7705)
- docs(frature): update feature status (8448b6de4)
- docs(frature): update feature status (e00264cf6)
- chore(memory): D7 wrap-hop learnings + wrapup metrics rows (92f5680ca)
- docs: wrap-up sync for D7 (ADR-051 amendment, governance index, dogfood report) (eb58712a2)
- docs(sp): route inline driver step-4 to the todo projection (task 0696) (de4a4a12c)
- chore: normalize blank line in learnings.md (fc33a4a8b)
- docs(corpus): re-point shifted 04_DESIGN.md anchors in 0672/0694 (07c3b52c4)
- docs(corpus): refine 0697 to implement-ready depth (8cd865265)
- docs(corpus): add 0697 ADR-091 service-layer envelope task (236fbbcf2)
- docs(tasks): record close-out evidence for 0692 and 0694 (570ee072d)
- docs(features): mark F94 pipeline close-out feature done (09cda7fbd)
- chore(claude): allow WebFetch from registry.npmjs.org (b1c841ce4)
- docs(corpus): F94 task-status projection from completed close-out tasks (c230a2db6)
- docs: sync ADR-091/090, friction-review consolidation, corpus status (a93ebd05c)
- chore(corpus): atomic baseline regen and .spur rule exclusion (42c4aabbc)
- test(cli): cover output envelope adoption and raw byte-identity (2d07eb73d)
- chore(corpus): task 0691 todo->wip lifecycle write (a55ffe381)
- docs(adr-090): sync gate contract across harness docs (5b6403df9)
- docs(corpus): refine F94 task sections 0692 and 0694 (145bc8943)
- docs(corpus): refine D7 todo projection scope and task plans (10343e848)
- chore(scripts): add regen-corpus-baseline for ADR-090 snapshots (0c2c0eaea)
- docs(corpus): plan feature D7 todo projection for workflow show (42cf803f2)
- docs(task-0689): Solution/Testing/Review/History evidence; status done (abff75df2)
- docs(corpus): refine 0693 to implement-ready depth (5172005ed)
- docs(corpus): refine F94 tasks 0691/0692/0694 to implement-ready depth (4e0e826af)

## [0.3.64] - 2026-08-27

### Added

- feat(sp): register redesign-web-ui in README and structure tests (69bb042cb)
- feat(sp): add redesign-web-ui technique skill with audit and upgrade references (e7120426d)
- feat(sp): add --all flag to dev-gitmsg (9c262ff8a)
- feat(app): --agent inline is one honest selector; headless surfaces substitute instead of rejecting (658dfa0db)

### Fixed

- fix(app): close 0688 verify leftovers and force-done 0687 (19287b0a2)
- fix(task-check): strip code spans from status-claim lines (task 0688 fallout) (f60e5aec1)
- fix(task-check): right-size post-implementation gate (task 0688, ADR-088) (f7402c218)
- fix(ts-ai-runner): upgrade upstream package (a1dadfe51)
- fix(ts-ai-runner): upgrade upstream package (fbb7f64bc)
- fix(app): append absolute artifact path to expectFile dispatches (82a17f0c4)
- fix(workflow): source history-anatomy paths from .txt not .env (53fe32420)
- fix(sp): resolve history-anatomy skill path on installed plugin layouts (b63cb9d0a)
- fix(app): stop OS permission denials escalating and restore agent telemetry (01076353d)

### Changed

- docs(corpus): retire unused tasks, renumber 0703-0706 -> 0691-0694 (operator directive) (68f107151)
- docs(corpus): merge 0688 friction tasks 12->4, cancel F96 (operator review) (ba119694f)
- docs(corpus): baseline dated F94-F96 filing residue (21 class entries) (c1679eb71)
- docs(corpus): file F92-F93-F94 from 0688 friction review (5596874e2)
- docs(sp): pin backticked anchor format in history-anatomy contract (8901a8b64)
- docs(tasks): refresh 0687 evidence and refine 0689 shim task (4709ac023)
- docs(sp): wire workflow fit gate into spur-cli refs and expert-spur (cab40477e)
- docs(sp): add workflow fit-and-tuning reference for spur-cli workflows (c1916ffd7)
- docs(tasks): add issue 0690 for history-anatomy enrich structure-gate flakiness (393802f50)
- docs(0687): verify verdict PARTIAL — selector contract proven, AC3/AC4/AC9 blocked by agy shim (0689) (c90f11c7e)
- docs(task): update task status after refinement on task 0688 (8d88cd6c6)
- refactor(sp): delegate dev-gtd commit step to shared gitmsg procedure (f0d07bb0e)
- docs(sp): 0687 residue — dev-run/dev-runall selector wording unified; task R12 marked done (eb93dfdaa)
- docs(sp): finish 0687 purge — all live surfaces unified on inline-default contract (a37155a8c)
- chore(config): widen sandbox allowlists for agent executor state dirs (4d3739b72)
- docs(corpus): record 0687 solution and testing evidence (42950ef21)
- docs(corpus): add task 0687 for --agent selector simplification (fa294e2b6)
- chore(project): remove .spur/agents/.gitkeep (d51877081)

## [0.3.63] - 2026-08-26

### Added

- feat(agent): instance storage shapes, deterministic id suffixes, --role addressing (66e43cee8)
- feat(agent): complete instance shape and reserve db migration draft (69b05f497)
- feat(agent-doctor): land B4 batch from runall worktree (0681-0684) (bb5fc3fb4)
- feat(b4): merge agent-doctor B4 batch from sp/runall-feature-b4-bc1588 (0681-0684) (29f84604d)
- feat(history-anatomy): land I81 batch from worktree (0674-0680, sp/runall-i81-4f94) (da315389a)
- feat(workflow): thread resolved history-anatomy window into analyze legs and gate undeclared shell vars (0674) (06bc07801)
- feat(history): checkpoint identity migration for incremental import short-circuit (0675) (624b8b5c8)
- feat(history): codex usage attribution + guarded checkpoint-identity migrations (0678) (151086969)
- feat(history-anatomy): triage fields, standing advisory section, remediation handoff (0680) (966560207)
- feat(web): align Tasks header with History rail and enrich task cards (204425a03)
- feat(web): float feature tree overlay in the detail workspace left margin (8ef0fc417)
- feat(web): dock feature tree overlay to detail workspace right edge (00ffb4aa2)
- feat(web): dock metadata panel as right-side mirror of the feature tree (7b3082e1d)
- feat(cli): render workflow mermaid diagrams top-down (666d93fa1)
- feat(history-anatomy): extend report contract to twelve sections (c7a14163c)
- feat(sp): add environment-improvement lens to report contracts (fa4fb0b59)

### Fixed

- fix(workflow): rename history-anatomy paths artifact from .env to .txt (1be6e0e85)
- fix(cli): escape parens in mermaid flowchart labels (57c8441b5)
- fix(plugin): find-issue/idea stop advertising inline on headless targets; assert-clean undeclared-write gate (0676) (e9dca64e9)
- fix(analytics): honest phase boundaries and absent-not-zero telemetry (0677) (149fbd61e)
- fix(analytics): pairing stats read writer payload paths, honest unknown outcomes (0679) (2ca0cfee2)

### Changed

- style(docs): markdownlint blank-line fixes on I81 task files (post-merge auto-format) (dc69f6dda)
- docs(corpus): register I81 in the features index under I8 (de847744b)
- chore: ignore history-anatomy run artifacts and leaked report files (018ccfd03)
- docs(corpus): refine I81 tasks with verified cache-helper findings and R21 pairing AC (4f94682c3)
- docs(corpus): add feature I81 and tasks 0674-0680 for history-anatomy remediation (b926f7729)
- chore: drop stale gitignore entry and reflow history-anatomy task records (9623b6442)
- test(app): capture corpus-sweep print output instead of leaking to stdout (9ff953022)
- style(web): remove priority left-border accent from task cards (212972e74)
- style(docs): normalize I81 feature-file heading spacing (auto-format) (45ea7e788)
- docs(task): add new task file (b8197fc25)
- docs(corpus): plan B4 agent-doctor inspection surface, tasks 0681-0684 (622183e9c)
- chore(features): mark B4 done after dogfood gate (133f47699)
- docs(task): update task status after verification (668183863)
- docs(docs): record agent-doctor feature B4 task completion (8287c545f)
- docs(docs): record agent-doctor B4 post-landing re-audit (46d214b79)
- docs(docs): document accepted I9 environment-improvement lens across planning layers (5a5a513e0)
- docs(corpus): refine feature I9 and task 0686 to ready depth (876d48e6e)
- docs(docs): sync control-plane layers for exact-one --role addressing (5e00d4d82)
- docs(corpus): record task 0686 done and 0685 verification state (8a6522ceb)
- chore(config): clarify agent-spec ignore comment and roster example name (a185ee088)
- test(sp): pin environment-lens contract clauses in report gates (a0cc031ef)
- docs(corpus): close feature I9 with verify evidence and drop stale baseline entries (84ed170d6)

## [0.3.62] - 2026-08-25

### Added

- feat(web): History-parity Tasks shell + enriched task cards — header, inline filters, full-bleed, subtask progress, priority accent (0663/0664, F72) (f104bf5c, 16ddc65c, 9fd03699)
- feat(web): drive tasks shell filters and folder store from the URL; board-owned folder-scoped TaskStore (F72) (3141be80)
- feat(app): composition-root merged spurConfig threading — CLI root load, server hoist, boundary ownership rule, layering regression tests (A5 0665) (9dc53c85, 7b9222ee, 47c00437, e78ac0aa, cec56345)
- feat(agent): agent-surface fallback provenance and --json error envelope (A5 0666) (5291d0b7)
- feat(app): add splitLaunchCommand for multi-token launch strings (b916307b)
- feat(app): measure durable corpus evidence — report recovery, unblock features, reconcile baseline (0673/F93) (7acfd4ea)
- feat(f93): durable verification evidence — completion gate reads the tracked task record (ffacf829, 0f7efa81)
- feat(sp): history-anatomy batch — skill with mode/report contracts, deterministic cache helper, state-machine workflow, truthful coverage rendering (0658–0661, I8) (33c3e951, f996c88f, d9b7cc7c, d5776f13)
- feat(domain): record true selection population and truthful coverage rendering (0657) (4326c8d4)
- feat(plugin): add --worktree to /sp:dev-run — single-task worktree lifecycle (f42e38da, 8f70ee6c)
- feat(cli): resolve bundled: workflow paths against package config root (dcd7b11c)

### Fixed

- fix(app): split multi-token spurBin before every idea-handoff spawn; fail closed on rejected/failed spawns (0667/I2) (713f9cbb)
- fix(app): keep doctor fallback note out of --json output; harden A5 layering/envelope assertions (A5 0665/0666) (d50e100c)
- fix(app): harden tracked Testing evidence parsing (0671) (1200d814)
- fix(app): enforce feature evidence consistency (0672) (3569744f)
- fix(sp): make the history-anatomy cache branch functional + digest type-safety (0659/0660) (75ce359a, 15123e16)
- fix(web): Observability scroll layout fixes and Board long-content scrollport containment (fb9f541f, 99d6b3c7, bc6ba67c, f618932e)

### Changed

- chore(corpus): reconcile anchor-citation legacy set into baseline, frozen pending F91 matcher decision (ADR-083, 0670) (aa6a8d54)
- refactor(domain): own the semantic artifact digest beside its type (0669) (1d12b9ba)
- refactor(sp): repoint dev-find-issue to history-anatomy, remove dev-history-load (0661) (9187db34)
- chore(config): upgrade .spur/config.yaml to 1.2 (93d2657d)

## [0.3.61] - 2026-08-24

### Added

- feat(web): enhance Observability and Features board layouts, controls, and workflows (df9b03b6)
- feat(init): idempotent spur self init + pre-A4 global config migration (0649) (4a85a1c4)
- feat(workflow): two-tier workflow resolution — project path then bundled root (44046ed5)

### Changed

- docs(design): align features board layout refactor spec with docked panels (94dac6d7)

## [0.3.60] - 2026-08-24

### Fixed

- fix(release): guard the release tag push against push.followTags (edacdd5e)

### Changed

- chore(release): bump spur-server + spur + spur-app + spur-config + spur-contracts + spur-domain to 0.3.60 (9a42a782)

## [0.3.59] - 2026-08-24

### Added

- feat(web): features board shell, module header, collapsible tree dock (0643/F84) (74c48019)
- feat(web): constrained detail canvas, metadata drawer, tiered action bar (0644/F84) (c6cca45f)
- feat(web): floating agent prompt bar with spirit dock (0645/F84) (ab7595de)
- feat(history): timeline scrubber, consolidated timeline, telemetry polish (E8 0624-0638) (767ede81)
- feat(config): layered loader, merge classification, ADR-078 (A4 0639-0642) (ef6f2148)
- feat(config): ship global config layer and ADR-078 role SSOT (0646-0647) (6cdc2724)

### Fixed

- fix(history): correct 0624 re-audit residue (f1be2514)
- fix(release): exclude tags from the bump-ver branch push (f5be3ee4)
- fix(web): guard metadata drawer Escape-close behind open modals (0644 P3) (e4e8c24a)

### Changed

- docs(features): plan F84 board layout refactor (0643-0645) (ae60ccff)
- docs(task): update task status after refinement (54c83e40)
- docs(task): flip 0609/0618 after verification; bump ts-* deps (22192c76)
- docs(task): record 0624 R2/R3 re-audit follow-ups (duration telemetry, etl retirement) (416cdc93)
- docs(task): disclose 0624 fix artifact (5b3587a4)
- docs(task): preserve 0624 review ownership (48f1fcc6)
- chore(history): merge verify/0624-fix — MAX-fold dedup, duration telemetry, request-id index (0023) (67791f98)
- chore(tasks): 0643 done corpus updates (F84) (d6ee310c)
- chore(features): F84 done status + INDEX sync (wrapup) (ba877402)
- chore(tasks): re-key 0643-0645 verify rows R/AC and refresh evidence anchors (F84) (8d3aee0b)
- chore(spur): wrap-up learnings and metrics for F84 batch (0643-0645) (ec1ae5e3)

## [0.3.58] - 2026-08-23

### Added

- feat(history): rebuild timeline conversation stream to prototype parity (7eb9d4ad)
- feat(history): responsive chart widths and sortable model comparison (f3bcbcfd)
- feat(history): route skill series and previous-window KPIs to rollups (task 0632) (fd2901d3)
- feat(domain): add migration 0022 history performance indexes (task 0631) (69052c13)
- feat(web): bring history board to prototype parity across all five tabs (c88f7ad2)
- feat(app): project kpi trends and loop summary in history board services (98058b36)
- feat(contracts): add kpi trend, baseline, and last-import fields to history dtos (99109cf9)
- feat(domain): add history kpi trend query and rollup projection (2a857301)
- feat(history): add board rollup read models, dimension analytics, and live-plane hardening (0c9ac68d)
- feat(web): add history board 5-tab module (dee617d8)
- feat(server): wire history board oRPC handlers and module (5dfc5028)
- feat(app): add history board mock and live services (d7573558)
- feat(contracts): add history board oRPC contract and DTO schemas (a7ec8054)
- feat(domain): add history board analytics query extensions (ae4dfa2d)
- feat(history): close 0622 data-plane residue (0624) (26103baf)
- feat(cli): derive parity SSOT from SKILL.md + fix agy import via corruptLinePolicy (task 0623) (50d4c27d)

### Fixed

- fix(cli): converge lifecycle projections on partial sync failures (120ef757)
- fix(gates): close dogfood residue - lifecycle projections and gates (0625) (11a414b7)

### Changed

- docs(history): record E8 timeline wave 0634-0637 (records, design sync) (18e9e027)
- docs(tasks): record 0635-0637 timeline tab refinements (E8) (0514360f)
- docs(tasks): create 0634 history-board timeline tab rebuild (E8) (5e491fb9)
- docs(history): finalize E9 wrap - task records, design contract, corpus baseline (49057814)
- docs(feature): E9 done - history plane rollup optimization complete (wrap hop) (75746afd)
- docs(spur): plan feature E9 history-plane performance (tasks 0631-0633, draft design doc) (5320fff3)
- docs(tasks): record 0630 history parity remediation and refresh E8 records (aead24b0)
- docs(design): record additive history telemetry and 0630 parity scope (d27be370)
- docs(tasks): refresh 0613/0624 record references and timestamps (4ae1428f)
- docs(history-board): register E8 in the feature tree, ignore prototype assets (d83fb28c)
- docs(tasks): repair shifted evidence anchors after ADR re-audit (a6d61b04)
- docs: add E8 History Board module design, feature, and task docs (2d302e37)
- test(history): rollup materialization proof and median-of-5 latency regression (task 0633) (4f09f793)
- test(cli): derive parity suite from SKILL.md SSOT; 0623 completion (efa54134)
- test(cli): capture release-ops output in the 0617 test sibling (c40bbfdf)
- chore: add contracts dep, drop E8 baseline entries, sync docs (1c6af870)

## [0.3.57] - 2026-08-21

### Fixed

- fix(release): include the root-named CLI package in the --all bump set so the aggregate publish tag stays consistent (b81184cb)

## [0.3.56] — 2026-08-21

### Added

- feat: add the spur builder noun with bump-ver and drop-tags promoted from spur-dev (80d9b413)
- feat: add spur workflow show to render a workflow FSM as a mermaid diagram (0620) (824f6d14)
- feat: add --fix to spur task check and spur feature check for structural repairs (0619) (77702bb2)
- feat: remove the unreliable AUTH column from spur agent doctor table output (0621) (ff86da5f)
- feat: consolidate shared CLI option declarations behind one registry (0618) (599aeb0f)
- feat: ship warn-only workflow composition advisory on workflow validate (0614) (12008b24)
- feat(cli): consolidate self-management verbs under spur self (9baf106b)
- feat(domain): add local data-plane retention (0622 R8) (e2c63916)

### Fixed

- fix: preserve authored Testing on task record when verdict is UNKNOWN; codify batch gate-preflight and record sequencing lessons (A3 post-mortem) (79593c0a)
- fix(core): 0622 structural checks and guidance reconciliation (358c8b38)
- fix(history): 0622 data-plane reporting, cache ratio, retention wiring (d36b64e0)
- fix(app): 0622 executor routing, lifecycle terminals, inline provenance (649bbaf7)

### Changed

- docs: record composition measures and four-surface placement rule as authority (0613) (05689262)
- docs: teach expert-spur and the spur-cli workflow reference the composition advisory (0615) (6e883ae3)
- docs: close 0616 corpus bookkeeping for the landed self noun (0616) (78448cb2)
- chore: wrap up feature A3 batch — learnings, metrics, feature to verifying (0613-0621) (247b51f8)
- docs: dogfood report for feature A3 batch; repoint shifted task-service anchors; feature A3 to done (4c3bf737)
- docs: record feature A3 task roster as done (feature sync wrap output) (0e247f03)
- docs(task): add new task file (d413273f)
- docs(0622): record post-mortem verify results (9c8a9191)
- chore(tasks): add 0623 CLI-surface parity SSOT + agy import, 0624 history data-plane residue (7a8b029b)
- chore(config): reorder executors and set editor output style (fe742821)
- style(dogfood): normalize markdown table formatting (c35834f5)
- test(cli): assert self noun alias parity for init/migrate/serve/status (0eac580e)

## [0.3.55] — 2026-08-20

### Fixed

- fix(workflow): accept a Layer-1 role in agent.default (6e696e16)

### Changed

- docs(tasks): add feature A3 and tasks 0613-0622 (5ee6699f)

## [0.3.54] — 2026-08-20

### Added

- feat(workflow): land doctor.probe built-in and the shell-ownership surface (04d58d49)
- feat(scripts): add pipeline cost measurement and budget gate (9e99f6e6)
- feat(app): wire proof-input digest into the canonical pipeline (e86b128f)
- feat(app): wire ProofInputFingerprint digest into proof chain (420ec8c4)
- feat(cli): refuse nested workflow runs while a pipeline is active (9e66c652)
- feat(workflow): accept ADR-072/075, close composition-baseline invocation gap (2dc86579)
- feat(app): add softFail option and shell-metacharacter guard to command-gate (1e13ab38)
- feat(workflow): add integration-review, read-only residual sweep, and run.artifact (0a096277)
- feat(app): add agent column, correlators, and actionLabel to system event table (d3e6eeb1)
- feat(workflow): add testable idea-handoff CLI entrypoint and unit tests (d7fa05c3)
- feat(workflow): establish composition contract, execution infrastructure, and pipeline migrations (5801871d)
- feat(j9): ship System Event presenters, history reprojection, and queue identity (33c229b0)
- feat(plugin): align sp scripts to superskill entrypoint contract (2fe845b4)

### Fixed

- fix(scripts): let eval-pipeline fixture worktrees run the quality gate (27dfb749)
- fix(workflow): make the eval bar reachable — folded-scalar and twin-staleness blockers (40cd5c5b)
- fix(workflow): remove unused CLI entrypoints from packages/app (596e9f64)

### Changed

- docs: close features D5/D6 and reconcile task-doc verification anchors (b19804a3)
- chore: drop --verbose from rule gate runs (b49a420d)
- docs(tasks): record D5 closure — 0604 PASS and cleared scenarios (4fd511ac)
- docs(tasks): record 0610 verify results and done transitions (bf92f354)
- test(app): cover defaultRunPs success and error paths (d43d1356)
- docs: reconcile task-pipeline2 promotion references with ADR-076 (a368fbbd)
- refactor(workflows): retire D5-N promotion bar and delete task-pipeline2 (ADR-076) (017ac7a3)
- chore(corpus): drop non-reproducing 0408 stale-anchor baseline entry (609abb15)
- docs(tasks): reconcile retired planning-pipeline references and ADR-072 status (3378a53b)
- test(app): capture stdout/stderr in idea-handoff-cli tests (5fbcbe7f)
- docs: update architecture and help guides for workflow composition (ddbdb7f9)
- docs(tasks): update task solutions/testing and add D5/D6 feature and task files (b78f2ecd)
- chore(cli): stop seeding planning-pipeline.yaml into new projects (D5-K) (04532d3a)
- refactor(dev): isolate pipeline-eval fixtures in run-local worktrees (c7ee24ec)
- docs(system-events): J9 semantic presentation design accepted + task corpus (da5b0815)

## [0.3.53] — 2026-08-18

### Added

- feat(task): expose --ac-altitude flag on task update (7c19007b)
- feat(i6): task 0599 - Workspace/Inbox/Teams module boundary design (b3a9dbdb)
- feat(i6): task 0598 - run-record contract + History/Observability read plane (1299819c)
- feat(i6): task 0597 - event 5W1H audit + event-tracking SSOT (ed31c0c8)
- feat(i6): task 0596 - task-pipeline2.yaml (two-layer plan + residual-sweep stage) (fd7f81e3)
- feat(i6): task 0595 — pipeline eval suite (eval-pipeline comparator, fixture set, PASS baseline) (37d9305c)

### Fixed

- fix(corpus): reconcile pre-existing L3/L4 findings (d17acd9e)

### Changed

- ci(lefthook): post-merge corpus-check gate for sync landings (14df39c5)
- chore: executor pool - retire pi-k3, omp-deepseek to standard tier (3460cd97)
- docs(i6): feature I6 done - batch wrap + dogfood report (141e9b71)
- docs: 0594 dev-spine cost + drift inventory (I6) (2b949d8f)

## [0.3.52] — 2026-08-18

### Added

- feat(app): centralize task-completion contract, canonical verdict, target-aware check (5f0663b5)

### Fixed

- fix(app): honor escaped pipes and section bounds in verdict table parsing (0590) (2e966025)

### Changed

- docs: add I6 harness self-improvement program and planning tasks (b90cfc3f)
- docs: add F92 task-completion contract centralization feature with planned tasks (e032b181)
- docs(tasks): update task status after implementation (0d3c7326)

## [0.3.51] — 2026-08-18

### Added

- feat(app): honor accepted baseline debt in the per-task gate (f0e6c1a5)

### Fixed

- fix(sp): refuse pr-review on base branch pre-push, report upstream, probe recheck, coverage opt-in (ff5d31a3)

### Changed

- docs: record 0588 latency decision as ADR-064, close task 0588 (ca15b6cb)
- docs(task): add 0588/0589/0590 plans, update 0511, sync constitution (b559fc51)

### Other

- chore(baseline): drop two stale ratchet entries no longer reproducing (7ec57075)
- chore(project): restore the project configuration (7e87b1e8)

## [0.3.50] — 2026-08-17

### Added

- feat(app): add anchor-qualification pass for evidence citations (812d5ef4)
- feat(app): anchor integrity — qualification, subject-matching, external-evidence form, AC altitude (91f56755)
- feat(app): fail the gate on duplicate baseline keys (14dbccd2)
- feat(corpus): sweep every task folder and ratchet warning severity (e99c933e)
- feat(E5): pi mapper event-envelope fix — port omp fix to piSplit, re-import, correct 0489 (d3b8f082)

### Fixed

- fix: close mapper release+re-import gap (0578) — importer 0.4.37, omp/pi/grok/opencode full re-import, parseTodoItems ops/todoList shapes (fc53a0d9)
- fix: migration 0016 nullable ts + importer 0.4.38 bump and re-import (0580) (13cd7ede)
- fix: sanitize sentinel timestamps out of time-decomposition span math (0579) (807d5fc0)
- fix: add per-step token/time + cache-efficiency sections to history artifact and forensics report (0581) (e231f83b)
- fix(app): classify port-probe bind errors and add bind-free test seam (47743b4d)

### Changed

- docs(projects): add K2 port-probe robustness spec and 0585 task (11af1e0b)
- docs(features): refresh task status tables across feature files (c7be74ed)
- docs(tasks): record E5 re-audit evidence and anchor corrections (551bd3f0)
- docs(tasks): update task status after implementation (c6e2f91b)

### Other

- chore(E5): wrap-up — learnings, metrics, checkpoint for 0576+0577 (5885bf11)
- chore(E5): wrap-up — learnings, metrics, checkpoint for 0578+0580+0579+0581 (6ab3ad54)
- chore(tasks): mark completed plan items on 0576, 0578-0581 (8364f48c)
- chore: harden tests and add SVG titles (4eac0788)

## [0.3.49] — 2026-08-17

### Added

- feat(config): validate agent.roles stage overrides at schema + CLI boundary (0572 R10) (49fc378b)
- feat(history): thread agentConfig through history analyze and refresh paths (J8 R2) (9b96f126)
- feat(history): pairing evidence aggregation + pairings report mode (feature J8) (04b2d25b)
- feat(app): authoring-time task size warning on task update --section (0575) (e4dc09eb)
- feat(sp): tolerate degraded history sources in bare runs (task 0569) (21e61c3a)
- feat(config): move role-tier SSOT into packages/config (task 0572) (c14dc3be)
- feat(sp): make dev-gtd act CI simulation opt-in via --act (2be1e6d2)
- feat(sp): add pr-review skill, dev-pr-review command, and workflow spine (60205044)
- feat(history): feature I5 dev-history-load corpus — feature file, plan, task 0567 (bd21b2a3)
- feat(plugin): add /sp:dev-history-load cumulative import+analyze command (3342a1a6)

### Fixed

- fix(app): parse compound evidence types + monorepo-safe spur resolver (7c8b9863)
- fix(workflow): consume dual-workflow-engine 0.4.35 setVars fix (task 0571) (bbbd66b0)

### Changed

- docs(history): close out feature J8 — mark 0573/0574 requirements done, amend R5 AC (d37e1f6c)
- docs(tasks): record 0575 evidence and wrap artifacts (9d97b58b)
- docs(doc-evolve): wrapup doc sync for 0575 — ADR-051 amendment, 04 frontmatter bump (cf664a30)
- docs(sp): align dev-find-issue docs with CLI and skill SSOT (task 0570) (a34c2acd)
- docs(tasks): update task status after refinment (838a53b1)
- docs(tasks): split 0568 R1 into 0575, drop duplicate J8 R4 scenario (de3c1a6e)
- docs(tasks): record 0572 evidence and wrap doc-sync (812887e1)
- docs(tasks): record 0571 verify re-audit evidence (37e8081e)
- chore(config): update .spur/config.yaml (16422d6d)
- docs(tasks4): ready-refine tasks 0568-0571 (c24e8c9c)
- docs(features): register B3 and J8 in the feature index (5222c39b)
- docs(config): annotate pairing philosophy in agent config comments (ffaef827)
- docs: add J8 pairing-evidence feature spec and tasks 0573-0574 (adf945a2)
- docs: add B3 feature spec and task 0572 for role-routing SSOT move (7ca24a9e)
- docs(tasks): file 0569 degraded-source tolerance and 0571 workflow setVars tasks; sync feature INDEX (076983b6)
- chore(config): role-based executor default with role->tier resolution docs (6caa9703)
- refactor(plugin): rename dev-featurechange command to dev-feature-change (72e7bc2d)
- docs(tasks): file 0568 process-bottleneck fixes and 0570 dev-find-issue doc conformance (2112af1b)
- test(sp): assert pr-review.yaml ships in the scaffold manifest (88dad407)

## [0.3.48] — 2026-08-15

### Added

- feat(cli): narrow history report by task and top at render time (0564 R3) (7f4e4d44)
- feat(domain): fold tool-call durations into cost attribution (0564 R2) (bf2d729a)
- feat(domain): add call_id column to history_tool_call (0564 R1) (efcdc349)
- feat(app): restore inline --agent with host-session-only semantics (G5 0565/0566) (a30e622b)
- feat(server,web): render role routing and token consumption on the Board (0552) (9d770a0f)
- feat(app): exercise tier fallback and executor exhaustion under real failure (0540) (05cdcab5)
- feat(sp): inventory and repair plugins/sp drift against live CLI (0539) (4dd0cc54)
- feat(analytics): attribute token totals to roles via run-to-session mapping (0547) (33a1f2d1)
- feat(teams): role is the primary axis of a team member (0543, 0544) (62283aa8)
- feat(history): merge E3 history refresh worktree (0548-0550) (088b85cc)
- feat(app): operation-triggered history refresh across config, CLI, server (0549/0550, E3) (9b792f37)
- feat(domain): routingSummary one indexed round trip + composite index (0546, J6) (b63b1ad5)
- feat(app): add coalesced opt-in history refresh off the completion path (0549/0550) (0182337d)
- feat(history): watermark live sessions and report refresh coverage honestly (0550) (9e6b858e)
- feat(observability): emit routing decision on agent run events via J5 envelope (task 0545) (01efaa3e)
- feat(history): enqueue coalesced history refresh on work completion (0549) (acc1f6f6)
- feat(agent): propagate declared subagent role across fan-out, inheriting when absent (task 0551) (8d2d0336)
- feat(history): measure incremental import and analyze cost on real data (0548) (3d285c35)
- feat(issue-finding): rewrite dev-find-issue as report-first over the data plane (task 0556, E5) (99fc4072)
- feat(history): report mode registry + forensics renderer (task 0555, E5) (19a5d8e8)
- feat(e6): run-to-session correlation and cost-path repair (0557/0558/0559) (4a10fa12)
- feat(domain): compute derived variables in analyze via MetricRegistry (0554) (492983d3)
- feat(domain): migration 0012 args_raw + reduce session-formats.md (task 0553) (6df7c1a4)
- feat(agent): role-based executor selection (feature B2: 0535-0542) (13d01195)
- feat(cli): gate transition shims behind a two-sided manifest (0541) (65465826)

### Fixed

- fix(workflows,sp): announce empty wrap-up captures, pin capture paths (0563) (c90bf074)
- fix(app): harden verdict AC-row id matching against embedded Gherkin bodies (0561) (33be5021)
- fix(app,cli,sp): harness surface reconciliation and agent exhaustion eventing (0539/0540) (94619e12)

### Changed

- docs(cli): sync help and design docs to live agent/task/feature/workflow surface (0159a559)
- docs(cli): sync projections to live agent/team/history surface (find-conflict) (0a28cd8f)
- docs(tasks): record 0564 done — E5 forensic-report fixes landed (5d9c8a08)
- docs(plugins): record omp tool-call block shapes in session-format reference (0564 R5) (36eaf07a)
- test(plugins): parse live omp arguments shape in fallback fixture (0564 R4) (2ebc40b9)
- docs(tasks): update task status after implementation (4c8b917c)
- docs(tasks): finalize 0547 review record with P3 fixes disposition (d3d52dbb)
- docs(tasks): tick G5 0565/0566 requirement boxes and backfill change-maps (post-verify record) (56bff0f5)
- docs(tasks): record 0562 done — migration-collision prevention verified (2071adda)
- docs: state migration max(prefix)+1 allocation and merge-renumber rule (0562 R4) (c03119a9)
- test(domain): enforce unique, strictly ascending migration prefixes (0562) (57592904)
- docs(dogfood): add G5 inline --agent host-session dogfood report (203572ca)
- docs(tasks): link G5 R5 AC scenario to task 0565 (traceability gate) (d74b8dd8)
- docs(tasks): update task status after implementation (d2035b18)
- test(app): pin alias row id with trailing Gherkin body (0561 R1) (86442e8e)
- docs(tasks): refine 0565/0566 to implement-ready (G5 inline host-session) (27fc4998)
- chore: 0561 wrap learnings, metrics, and doc-sync (9956ead4)
- chore: 0552 wrap learnings and metrics (c306df13)
- docs: G5 inline host-session design, tasks 0565/0566 (backlog) (40f5c496)
- chore(feature): close I3 — verifying→done, dogfood artifact, wrap memory (d1aa1fed)
- chore(memory): record 0547 wrap learnings and metrics (8881a1b5)
- docs(corpus): roll up M5 status and record verification evidence (3751c069)
- chore(history): finalize E3 merge reconciliation (0548-0550) (90bae29b)
- chore(memory): note 0559 ts-libs lockstep release delivery (a9ac1d37)
- chore(drizzle): index (event_name, occurred_at) for the routing aggregate (0546) (b5c59419)
- docs(design): record incremental import/analyze cost measurements (0548) (70eaf3f7)
- docs(history): sync E3 wrap-up docs (0548-0550 batch) (daa55348)
- docs(features): mark J6 routing attribution active (task 0545) (eaf523b5)
- docs(tasks): deepen findings tasks 0561-0564 with verified anchors and R-numbered ACs (ba5355f2)
- docs(report): add E5/E6 batch forensic reports and follow-up findings tasks (9d472393)
- chore(e6): merge main into runall-e6 and renumber history_run_session to 0013 (fa41669c)
- docs(e6): record verifyall write-back and ship E6 status (14bbd8ae)
- chore(task): 0554 verify PASS, transition done (32da928b)
- chore(task): 0554 verify PASS, transition done (8b42f2a2)
- docs(tasks): mark B2 completion bookkeeping (checkboxes, task table, feature done) (e91f59c0)
- chore(sp): record B2 wrap artifacts, dogfood report, and feature completion (99a9925e)
- docs(tasks): append 0535 superseding note to 0344 role vocabulary (99b46497)
- docs(tasks): record B2 batch execution (0535-0538, 0541-0542 done) (1df121aa)
- chore(sp): record wrapup artifacts for 0541 (841a53a4)
- docs(tasks): plan feature B2 wayfind batch (0535-0552) (ba0a6a9a)

## [0.3.47] — 2026-08-13

### Added

- feat(0534): fix harness discoverability defects (c77755ce)

### Changed

- docs(proect): enhance docs/99_PROJECT_CONSTITUTION.md (e7e10b53)

## [0.3.46] — 2026-08-13

### Added

- feat(agent): add occupant identity, caller env, and coordination runs (G4/ADR-057 wave 1) (c6eb4e10)
- feat(agent): identity-pinned wait and atomic send-wait (G4/ADR-057 wave 2) (f9af0dc5)
- feat(app): snapshot-then-follow wait over the system_events ledger (daeb5ba8)
- feat(workflow): load YAML extensions on validate and run (D4, task 0533) (2bf0fdb5)

### Fixed

- fix(agent): add WaitError tsdoc per every-export-has-tsdoc (5e77f492)

### Changed

- chore(0532): record G2 supervision verdict artifacts, close feature G2 (3b64da1e)
- chore(0532): refresh verdict evidence from re-verify pass (81c1a7da)
- chore(deps): bump @gobing-ai/ts-* catalog 0.4.30 → 0.4.31 (85e8be34)
- docs: plan inter-agent control plane and G2 supervision tasks (bbe47ece)
- docs(d4): sync derived docs for workflow YAML extension loading (0533) (1230754e)
- docs(d4): dogfood report + feature D4 done (0533) (b47e6eeb)
- docs(g4): sync derived docs for wave-1 control-plane landing (0529) (2f901ceb)
- docs(g4): sync derived docs for wave-2 control-plane landing (0530) (7ba0f424)
- docs(spur): sync help + derived docs for wave-2 wait and D4 extensions (1304caa9)
- docs(workflow): add feature D4 + task 0533 (workflow YAML rule-style extensions) (3bf2178d)

## [0.3.45] — 2026-08-12

### Added

- feat(app): enrich rule/workflow trace outputs with execution context (7a1b9353)
- feat(web): make system events actionable (fe794b50)
- feat(observability): add actionable system event envelopes (5230c7a7)
- feat(web): list child features in feature detail panel (918155d7)

### Fixed

- fix(app): prefer producer-stamped severity over catalog heuristic (67b015a5)
- fix(app): adapt workflow events to ts-infra 0.4.30 contracts (bb9d62e8)
- fix(app): refine system event severity inference (d0faeaf5)
- fix(web): render unusable board fields as dash, producer-only column (40a5303c)

### Changed

- chore(deps): bump gobing-ai ts workspace catalog to 0.4.30 (ccbbb000)
- chore(deps): bump gobing-ai ts workspace catalog to 0.4.28 (b88954d9)
- docs: add superskill install examples to README (c3541587)
- docs(features): refresh generated task tables (5300ffb3)
- docs(observability): plan actionable event context (532bc7da)
- docs(tasks): update task status after implementation (5875506d)
- docs(features): mark K as verifying in feature index (46068d45)
- docs(rules): align catalog docs with shipped preset composition (eacd6e02)
- docs(K): link child features in board detail panel; dev-find-next --auto (9942357c)
- docs(rules): align catalog docs with shipped composition (C1/0524) (3489ae7e)
- docs(next-feature): full B3 roster before terminal; freeze inputs (0523) (d7f98aa8)
- docs(tasks): remove task 0523 (6f9dde02)

## [0.3.44] — 2026-08-12

### Added

- feat(I2): implement I2 batch — parity harness, content pass, idea-pipeline handoff hardening (19b5a049)
- feat(spur-dev): relink global spur shim to the dev binary on build-cli (49d3618b)
- feat(workspace): add workspace board composing scoped teams, inbox, tasks (7e039c18)
- feat(domain): fence Gherkin AC at the write boundary (96009792)

### Fixed

- fix(cli): resolve WBS-targeted task check across configured folders (5158b562)
- fix(db): provision history schema before index migration (2ae93dea)
- fix(sp): scope dev-runall strict preflight abort to structural findings (c763588c)
- fix(app): rewrite moved feature heading on cascade move (f9e9ba14)

### Changed

- docs(I2): record re-audit evidence; cancel 0523 as implemented (30fbb71f)
- chore(I2): merge sp/runall-i2-c763 into main (2d66f9ec)
- docs(0197): refresh testing evidence and mark done (a4e2ff5f)
- test(workspace): add WORKSPACE_TABS module shape test (7c010067)
- docs(0520): freeze re-verified PASS verdict with live legacy-db repro evidence (cdcb3325)
- docs(tasks): add 0521 mid-pipeline loop-guard and 0522 WBS-scoped check tasks (38d85ce3)
- docs(0519): freeze idea regression verification (99414498)
- docs(0518): freeze idea finalization contract (9fcdf49a)
- docs(0515): freeze idea guidance handoff contract (e532cb11)
- docs(0514): freeze bounded content audit (b79d03cd)
- docs(0513): bound drift fixes to live findings (f66547ec)
- docs(0517): freeze live parity assertion design (9916724e)
- docs(0512): support verb-level help capture (3b73ba52)
- docs(0516): freeze parity scope parser contract (2bf92d01)
- docs(0512): freeze CLI capture helper contract (3d5328e8)
- chore(db): merge history-message index migration fix (5a554b8f)
- docs(I2): decompose 0512/0515 below the 5-R-item pipeline cap (6d236978)
- docs: record completed planning/history task updates (d3232209)
- chore(workflow): run verify with --focus all (6d8be6a9)
- docs: add WBS lookup fast path (1e093efe)
- docs: restructure feature tree to B/I/H ownership (17b7ebbb)
- docs(I2): define plugin-surface parity contract (ADR-053/054/055) (2134bac3)
- docs(G3): approve team-scoped workspace boundary (ADR-052) (efb5f00c)

## [0.3.43] — 2026-08-11

### Added

- Native-subagent-first inline pipeline stages with host fallback (ADR-047 amendment) (0508) (d738c2e7)
- Normalize OMP message envelope via importer 0.4.26, assistant-duration analytics, selected-file history bridge (0507) (d1f591e5)
- Surface importer full-mode reconciliation in fan-out entries (7c61f2bb)
- Authoritative full-mode reconciliation signals + degraded fan-out (0504) (6f32cf0e)

### Fixed

- Precheck notes uncommitted task-corpus dirt (0511) (2bf47397)
- Harden five feature-E batch-run seams (0510) (95b45abe)
- Dedup guard covers unscoped creates; create --json gains wbs/filePath mirrors (0510) (2199a29f)
- Explicit selector-preserving wrap surface, pre-DB single-file full-import guard, schema-first history bridge (0506) (d3885624)

### Other

- Log H reopen and re-verify cycle from 0511 run (384020e9)
- Record feature E verifyall re-audit PASS evidence (2b2dac31)
- Bump `@gobing-ai/ts-*` catalog to 0.4.27 (1d8a8be1)
- Advance H to done after 0510; append 0510 wrap learnings (0ec510c1)
- Update task status after refinement (99aa4c46)
- Record 0505 wrapup learnings and metrics (7e9c3d81)
- Ignore `.spur/backups/` (large SQLite DB backups) (cdd8a294)
- Record 0505 verify PASS and real-data reconciliation evidence (7326e299)
- Record full-mode reconciliation surface and 0505 probe lesson (671dcc90)
- Cover `entries[].reconciliation` in full-mode import JSON (0505 R1) (7b2e954f)
- Add 0505 post-mortem follow-up tasks 0506–0508 (b6064820)
- Reconciliation surface docs, 0504 re-audit evidence, 0505 R1–R5 contract (399d2bfb)
- Bump `@gobing-ai/ts-*` catalog to 0.4.25 (631ceaea)
- 0504 done evidence + 0505 real-data verification follow-up (97da8de0)

## [0.3.42] — 2026-08-10

### Added

- Add typed provider failure-classification registry + pure `classifyDispatch` (0503) (9e3985b5)
- Wire `classifyDispatch` into dispatch escalation with `auth` fallback (0503) (07d1817f)
- Document the interactive inline pipeline driver for full mode (0503) (8d845e74)
- Route opencode history imports through the dedicated importer (a9dfb2df)
- Promote corpus-check to `spur task check --corpus` (0502) (7ee8187b)
- Ship the `sp` plugin + marketplace in the `@gobing-ai/spur` tarball (0dc2edd5)

### Fixed

- Soft precheck doctor gate, transition retry, and gate backoff in task-pipeline (0503) (9435be45)
- Split multi-token `spurBin` before `execFileSync` in task-size-precheck (719c0761)

### Changed

- Switch agent default to `omp-dsv4-flash-opencode` (a0ec5626)
- Record 0503 verify PASS and sync agent entry docs (0c6a3b5c)
- Amend ADR-047 for interactive inline full-mode stages (0503) (72f0cde1)
- Cover inline execution contract for the host driver (0503) (486bea93)
- Switch agent default to `omp-dsv4-flash-volc` and retire ollama executor (0bfa84f3)
- Rename stage-plugins to bundle-plugins for verb convention (86975fe7)
- Bump `@gobing-ai/ts-*` catalog to 0.4.24 (45273b3e)
- Disable unauthenticated omp-zai executor (a3a93661)
- Add projects noun to the CLI surface table (8355311a)
- Add 0503 executor-routing and 0504 history-backfill tasks; re-audit 0502 evidence (6a7cc97f)
- Sync README — pi platforms, super-coder agent, hook events, scripts table (11e8480b)
- Enhance ADR-051 noun discipline; file task 0502 for corpus-check promotion (6a511c02)
- ADR-051 public CLI surface vs internal spur-dev — ownership + consent gate (c3c99c03)
- Re-audit 0500 — PASS verdict with fresh evidence (31ac382f)
- Session memory log — task 0500 entry (b9e4b730)
- Refine 0502 to implement-ready depth (4e2b4c23)
- Refresh 0501 Testing with `--force` re-audit evidence (044c2756)
- Sync stale version/counts/workflow table to 0.3.41 (667c997f)

## [0.3.40] — 2026-08-09

### Added

- Ship `/sp:dev-find-next` + `sp:next-feature` prompt-first feature frontier prioritizer with ranking rubric, signal derivation, handoff routing, and proposal contract references (4669a905)
- Create task 0498 — `--task` flag on `/sp:dev-find-next` to confirm ranked winner and dispatch to planning half (39383129, ce2a11f0)
- Create task 0496 — extend `--worktree` to accept an existing worktree name for batch isolation (0d75afde)

### Changed

- Switch agent default to `omp-zai` and activate `tasks4` folder (563be28d)
- Drop stale corpus-baseline entries for tasks 0368 and 0454 (86e42982)
- Fix 4 stale ADR projections in `docs/03_ARCHITECTURE.md` from dogfood run 0488 (4aa0997b)

### Other

- Resolve task 0493 — ranking-model spike: falsifies frontier premise; surviving signals are AC coverage, churn exposure, dogfood proximity, authority pull (a879dc8d, 629fd930)
- Resolve task 0494 — reuse inventory: bounds next-router, `spur` CLI `--json`, and conflict-finding surfaces that `dev-find-next` must compose (8a0aa017)
- Resolve task 0495 — structure-defect contract: narrows to detector rules; only near-duplicate defects produce `/sp:dev-featurechange` mapping rows (ba7cc911, 1b58e2af)
- Re-verify H12 batch and repair evidence anchors across tasks 0493–0497 (6545abff)
- Chart E2 session-forensics history-plane extension (558d681f)
- Chart H12 feature frontier prioritizer (4a9082dd)
- Close E2 session-forensics wayfinder tickets 0489–0492 (63f62212)
- Refresh feature tree status — 0485/0486 done, E2/H12 indexed, N complete (2b30f8eb)
- Refresh H12 tasks table and feature index — all four tasks done, feature closed (91c0d06b)
- Dogfood `/sp:dev-find-next` live run — H1 frontier, G3/K gated, D1–D4 defect pass (31acd749)

## [0.3.39] — 2026-08-09

### Fixed

- fix(pipeline): harden task-pipeline per 0487 post-mortem (R1-R7) (f26ccdae)

### Changed

- docs(features): N → done (0487 post-mortem hardening complete) (a77f0951)
- docs(00_ADR.md): fine tune on docs/00_ADR.md (d91af80f)

## [0.3.36] — 2026-08-08

### Added

- feat(dev-pipeline): batch worktree lifecycle (task 0477) + dev-ops flag glossary (7e444f1c)
- feat(history): E1 history data plane — forensic ETL, import-all fan-out, analyze/report, daily pipeline (b9963557)
- feat(0477): `--worktree` flag for dev-runall/refineall/verifyall (27ec074c)

### Fixed

- fix(0479): reject empty verdict artifacts, fix cwd-dependent gate, anchor rules (2359b2a1)
- fix(0478): pipeline size-gate pre-check, answer-file contract, single typecheck (3da71595)
- fix(0475): narrow prose-prerequisite heuristic, fix prose-seeded cycles, add premise-verification (92df9764)

### Changed

- docs(0481): 0475-verify retrospective — worktree deps install, worktree-local spur CLI (e3e124fc)
- docs(tasks): land E1/N task corpus for refine-loop friction analysis (ab9a23f2)
- chore(config): update executor roster and local IDE permissions (0504154e)
- chore(pipeline-meta): post-mortem children 0475/0476, batch hardening tasks 0480/0482 (7d8cdfcb)
- chore(deps): bump @gobing-ai/ts-\* to 0.4.23 (02851926)
- chore(tools): bump lefthook to 2.1.10, drop LEFTHOOK_SANDBOX skip guard (5ab3558b)
- chore(hooks): skip pre-commit format in spawn-restricted sandboxes via LEFTHOOK_SANDBOX=1 (a67d09a0)
- chore(0475): merge prose-prerequisite heuristic fix into main (14cc3afe)
- chore(0475): record done — status, solution/testing/review sections (310c4d81)
- style(plugin): format pi extensions array on single line (biome) (c9cf6ded)

## [0.3.34] — 2026-08-06

### Added

- feat(core): done→active lifecycle edge, precheck reopen, sh -n validate, actionable L4 messages (b9191d45)

### Fixed

- fix(core): verdict parser maps Status by header name instead of hardcoded column (230e8509)
- fix(app): agent.run config injection, affinity keying, latch collapse, and pipeline hardening (087ead56)
- fix(feature-check): scan all phase folders for feature_id edges (tasks2 + tasks3) (bd553e39)

### Changed

- docs(core): 0451 companion — H83 follow-up AC, feature N active, task statuses (4330efe3)
- docs(corpus): add task 0453 and feature N for 0451 post-mortem findings (b6526465)
- docs(corpus): update task 0451 status, feature H83 reopen, pipeline YAML fix (3e850c39)
- docs: update AGENTS.md best practices, index, and residual corpus changes (3e29be67)
- docs: verify/implement skill contract hardening — canonical Req table and backtick citations (c542c5fc)
- docs: 0453 pipeline post-mortem — Solution, Testing, Review sections (2af9d56c)

## [0.3.33] — 2026-08-05

### Added

- Run-scoped session affinity (default-on): `agent.run` pins sessions per `runId` across hops under `.spur/run/<runId>/agent-sessions/<agent>`; `discoverSessionId` helper; post-run sidecar JSON; disable knob (`sessionAffinity: false` in config or vars) (H83 / 45f5748c)
- Live pipe streaming for pipeline `agent.run`: non-interactive output policy switched from `buffered` to `pipe` (live `onOutput` callbacks, no child TTY) preserving mid-run log relay (H83 R5 / 45f5748c)
- Unified `--agent inline` on all mode-aware commands: `inline` accepted everywhere as synonym for omit/`agent.default`; ADR-046-era sentinel reject withdrawn (ADR-047 / 45f5748c)
- `sessionAffinity: z.boolean().optional()` added to `AgentConfigSchema` and `AgentConfig` interface (45f5748c)

### Fixed

- Pipeline latch no longer bare-global-resumes the host coding-agent session when affinity is off; `continueFlag` guarded by `affinityOn` check (45f5748c)
- `--agent inline` on headless dispatch surfaces (`spur agent run` / workflow `agent.run`) now resolves to `agent.default` executor rather than exiting with code 2 (45f5748c)

### Changed

- ADR-047 contract: all mode-aware commands (`dev-plan`, `dev-runall`, `dev-run`, `dev-gtd`) updated to `<inline|auto|name>` selector; plugin contract tests and flag-validation script aligned (45f5748c)
- `cross-cutting.md`, `flag-glossary.md`, `workflows.md`, `dev-operations.md`, and `execution-workflow.md` updated to reflect unified ADR-047 surface (no Workflow-driven exception caveat) (45f5748c)

## [0.3.32] — 2026-08-05

### Added

- Run-scoped agent session affinity (default-on): a single workflow `runId` pins a durable coding-agent session across `agent.run` hops for omp, claude, codex, agy, grok, and pi; config knob to disable after dogfood (H83)
- Live agent streaming: `AgentService.runTraced` pipes agent stdout/stderr live into the workflow run log (`trace --follow --output`, no child TTY) (H83)
- Unified `--agent inline` semantics: `inline` resolves to `agent.default` on `spur agent run` / workflow vars, superseding ADR-046's "inline unrepresentable" reject (ADR-047)
- `spur task record` owns the `done` lifecycle walk: a PASS verdict auto-walks `wip → testing → done` and auto-creates the pipeline provenance run-link (ADR-048)

### Fixed

- Pipeline latch no longer bare-global-resumes / hijacks the host coding-agent session; run-scoped `--session-dir` + resume-by-id when supported (H83)
- Multi-command quality gates re-parsed via `sh -c` so `&&` / `;` gate strings execute correctly; `qualityGateCmd` locked to trusted config only (SECUA residual, no untrusted interpolation)
- Dev-pipeline compaction churn / repeated resume-guard churn from unowned run-link writes (single `ensurePipelineRunLink` owner)

### Changed

- ADR-047 supersedes ADR-046: unified `--agent` semantics, run-scoped session affinity, live non-interactive pipe output; Phase D (true host-stage control inversion) explicitly deferred
- ADR-048: `spur task record` owns the `done` walk and pipeline run-link; `ensurePipelineRunLink` shared helper between CLI and service (task 0436 residual — single owner)

### Other

- Update cross-cutting, flag-glossary, dev-run/plan/runall docs and observation runbook (`trace --follow --output`, never `| tail`) for the unified surface (H83)
- Add H52 / H83 feature files and multi-agent affinity/stream dogfood smoke tasks (0445, 0450)

## [0.3.31] — 2026-08-05

### Added

- Add all-in-one per-run workflow run log with `trace --follow` (96312b01)
- Resolve agent run var from `agent.default` config (26a973c1)
- Add `failureStates` schema and cover terminal-failure in tests (f1644ce2)
- Add soft-probe quality gates and pure-slash pipeline inputs (1a4b7659)
- Guard empty implements and resume timed-out steps (c8d60be6)
- Consolidate message surfaces into unified Inbox board module (c6f74312)
- Refine progress logging UX and stream shell output (da46e301)
- Retoken task-kanban onto DESIGN.md surface ladder (8cf97ddf)

### Fixed

- Name `agent.default` in inline reject diagnostic (0434) (e065672a)
- Resolve run schemas via embedded map and inject HITL answer on resume (3173cb1a)
- Evaluate shell-guard vars as data, not code (88a32a63)
- Declare failure terminals and run-scope shared artifacts (ceac9a4a)

### Changed

- Make `inline` unrepresentable on workflow-driven commands (d785668f)

### Other

- Document new agent loop, feature sync, and workflow run/continue verbs (32b6f7c3)
- Add issue-finding task for spur dev-pipeline performance (3ca12d29)
- Record H82 decision on inline inapplicability for workflow-driven commands (ab86e9b0)
- Refine D3 task specs for schema-resolution and headless-HITL defects (4e18683b)
- Add system design best practices to AGENTS.md (34d56c19)
- Add allowWrite path to config (308bc6fe)
- Extend sandbox allowWrite and record 0425 wrapup metrics (cf79daaf)
- Record ADR-044/045 and sync workflow and feature surface docs (b36fff40)
- Distinguish feature refresh from sync (ed724d54)
- Make workflow status authoritative and document agent.default (37485ad5)
- Bump ts-libs to 0.4.18 for engine failureStates (f83275b7)
- Record wrapup learnings for task 0425 / ADR-044 (ff9dfb44)
- Add feature D3 workflow reliability-defect issues (ecf385aa)
- Add feature D2 all-in-one workflow run-log planning artifacts (e92dc811)
- Allow .git/hooks writes in sandbox (b149224c)
- Cover cancel edge on HITL continue resume / 0433 (e175301c)
- Prune agent models and drop `--strict` feature gate (6c900249)
- Bump @gobing-ai/ts-\* packages to 0.4.17 (e3756ccb)
- Refresh feature and task docs for kanban, workflow UX, inbox (36b0e1bf)
- Add task kanban, workflow logging, and inbox board planning docs (3d929370)

## [0.3.29] — 2026-08-02

### Added

- Add cross-surface flag-contract parity gate (5261c555)
- Add no-syscall-emulation-in-boundary-mock lint rule (9df6026c)
- Add per-run agent output capture to workflow runs (fc04326d)
- Add bounded per-run agent output sink (09ffe412)
- Add group-feature matrix variant exempt from AC requirement (1e1b59be)
- Add feature-sync-bounded retry-suppression script and tests (cf9aaf86)
- Accept scenario alias and warn on malformed verdict artifacts (f3e31f04)
- Coherent `--next` flag semantics + canonical glossary (H8) (59f667c3)

### Fixed

- Resolve feature lifecycle deadlock for P0 features in active state (d3aaf3a6)
- Map WBS collision to 409 WBS_COLLISION in server (77809468)
- Surface WBS collisions with exit 3 and duplicate detection in CLI (77809468)
- Guard WBS allocation against collisions and honor baseCounter in app (801b2cf6)
- Rename base_counter to baseCounter in folder schema (1169347e)
- Make feature-sync-bounded spawnSync Bun-API compatible (e1786061)
- Correct flag descriptions and glossary entries after 0412 audit (aab4c30c)
- Correct flag-default descriptions on dev command surfaces (b471fe1b)

### Changed

- Point workflow trace at the live agent-output artifact (8faac124)
- Add agent.output capture-bound schema (bce56d8f)
- Normalize dev-command argument contracts (0412) (70df78de)
- Unify `--agent`/`--inline`/`--subprocess` into one selector (07814d6e)
- Make inline the default execution surface with automatic tier escalation (04cab820)
- Block done transition on placeholder required sections (f373e90b)

### Refactored

- Replace prose-literal test pins with structured markers (d6849636)
- Extract flag glossary out of dev-operations.md into own reference (01f689e7)

### Documentation

- Update task status after implementation (de8e549f, 902fd19d)
- Backfill F4 scenario traceability in task 0419 (15698251)
- Mark 0416 done and sync F2 feature status (a42d26c5)
- Add F2 coverage and deadlock task records (22e169d9)
- Update 0413 and 0415 task records (4c71fe1b)
- Record task 0414 completion and J3 verifying status (4253e80a)
- Document H81 contract, H9 completion, and task 0411 verify record (105a1b4c)
- Document bounded feature-sync retry suppression in execution-batch (36cbfc34)
- Add H81 dev-command argument-flags brainstorm (9debdd38)

### Other

- Ignore .spur memory session checkpoints (d2c510d6)
- Allowlist run-output-sink sync FD writes (8b12bf14)
- Remove 0412 one-shot migration scripts (ee64cf89)
- Refresh 0412 task checkboxes and H81 feature status to done (b66288d6)
- Add 0412 migration tooling scripts (9851eeef)
- Create task 0416, 0415, 0414 records (b449ef66, 8b2bf1c5, dd172e3f)
- Mark task 0412 done with review and testing evidence (ff5aeea2)

## [0.3.28] — 2026-07-31

### Added

- split super-coder (BUILD) from new super-planner (ORCHESTRATION) with mutually exclusive charters; add dispatch-surface rule and promote agent/message/team/init/status/serve to documented Tier B spur-cli nouns (12d377e1)
- gate CLI<->skill parity bidirectionally; record coupling in ADR-038 (12d377e1)
- rename `spur-tdd` -> `test-driven-development` (off the spur namespace) (12d377e1)
- reconcile batch command flag surfaces (`--next` on dev-verifyall, `--mode`/`--continue` on dev-runall) and add `command-flag-parity.test.ts` (12d377e1)
- extract shared `done-housekeeping` reference; four sp agents cite it (12d377e1)
- stage H7 dogfood remediation feature and task 0398 (12d377e1)
- AC-linkage contract and agent.run timeout-recovery runbook in sp docs (21f4aed7)

### Fixed

- strip bracket tags (and `Scenario:`/`R{n}` prefix) in scenario title normalization, so documentation scenarios with `[doc-only]` AC ids are verifiable (a6e792c4)
- accept `doc`/`docs`/`documentation` evidence aliases and report dropped AC rows via diagnostics instead of vanishing silently (33d65803)
- make SessionStart idempotent per in-flight session: reuse `SPUR_RUN_ID`-correlated sessions over nested `agent.run` subprocesses (was minting a fresh session per firing — 332 starts vs 157 ends over 18 days) (a467dd62)
- raise `agent.run` step timeout 600 s -> 1800 s (30 min headroom) for test/review/verify steps (261541ea)

### Other

- bump `@gobing-ai/ts-*` catalog pins `^0.4.14` -> `^0.4.15` — required by the SessionStart fix via `SPUR_RUN_ID` propagation (dc343b69)
- allow WebFetch for `github.com` in local plugin settings (fae89ec4)
- record H6/H7 task and feature completion (0c1ec657, 0fa9b454, 039de5fd)

## [0.3.27] — 2026-07-30

### Added

- feature action job stream, progress tracking UI, and project start service (F83) (40ece606)
- add multi-project registry, spur projects CLI, server endpoints, and UI switcher (aa6498c9)
- add issue-finding skill and dev-find-issue command (37d0a12c, 36e858ab)
- redesign JobsTab as purpose-built queue/scheduler view (c45e5ef6)
- add Tasks tabview backed by run store (53f36a02)
- add Supervisor tab as Teams default (ba3ea3c5)
- rebuild system events tabview on server-side queries (9ff3b4c5)
- add explicit module ordering to board registry (dbf2fa2f)
- redact configured secrets across observability surfaces (ed75fa9e)
- workflow run store read API (55b18904)
- event history filtering + pagination read API (464b1123)
- author and emit team.\* event family for team/member lifecycle (91e60536)
- bridge CLI process/workflow/agent events into the ledger (c3775124)
- add correlation columns to system_events + migration (9503a238)
- demote heartbeat to diagnostic tier + per-prefix retention quotas (1809a48e)
- catalog 0365 observability envelope contract + preservation tests (76278d6c)

### Fixed

- resolve CI test race conditions, mock Bun.spawn, and stabilize token ledger watcher test (79aafc4e)
- pass parseChecklist to checkAcCoverage for checklist-form task AC coverage (bb18b834)
- repair J4 board tab surfaces (01cb442d)
- fix no-daisyui-class-leak false positive on Tailwind select-none (b6c00208)
- resolve every-export-has-tsdoc post-check violations (6ad8e8a0)

### Changed

- split Worker-safe HTTP root and portable server config (93085672)
- update command map 31→34; add dev-refineall, dev-featurechange, dev-find-issue rows (1628af87)
- add H51 batch execution reliability guardrails feature (e117b1e6)
- add J4 batch-execution guardrails (ed1a146f)
- allow Root Cause section on meta tasks; bump design v1.8.0 (6d492046)

### Other

- update skill-structure and command-contract test suite for 34 commands (382f6ebb)
- update spur-dev and code-testing guardrail references (9b823c02)
- add unit test for token ledger watcher schedulePoll timer callback (8ec5e376)
- sync ADR-036 and J4 board surface docs (f3cadc09)

## [0.3.25] — 2026-07-28

### Added

- ship rich workflow progress, `trace --follow`, and `--steer` (4dc1f4ec)
- wire observability and steering through the dispatch path (bd0bf6c8)
- add WorkflowSteeringController for bounded synchronous steering (bda3103c)
- add workflow observability core (versioned envelopes, agent execution lifecycle, pure renderers, JSONL trace) (60e16f19)
- add RunDao.stampFailureReason merge primitive (1564cb85)
- drop `--design` force path and wire idea-eval taste gate (af7b77f8)
- add shippable readiness gate to dev-verify/dev-verifyall (787a4a05)
- feature-service scans all phase folders for cascade rewrites (70ff9925)
- add /sp:dev-featurechange command + hierarchy-mece skill reference (28112478)
- fix sidebar fold/unfold and add FeatureDetail action feedback (56a6e14c)
- require verify verdict artifact for done transition (af2c949e)
- validate task Solution/Testing file:line anchors (8c26bea0)
- add dev-refineall + widen refine target to Design/AC (d61b5a8e)
- author Design/Plan/AC at batch-create by default (6cd1730f)
- cost-aware stage floors — plan capable-2, refine standard fallback (b00e6e2c)
- add dev-refineall command for batch task refinement (62555b82)
- split capable tier into capable-1/2/3 sub-tiers (a780ab42)

### Fixed

- persist vars across pause/resume, surface failure reasons, inject runId provenance (00238972)
- resolve feature verdict runDir to repo root, match AC rows (41aac652)
- split `config/workflows` literal to satisfy sp-runtime-path rule (47caf265)

### Other

- record ADR-035, observability design, and steering control-channel design (220006cc)
- unify design package and taste pre-clear across dev-idea/dev-plan (cfbff893)
- apply feature-tree restructure (9 reparents, ~70 task feature_id rewrites) (4d8ed8d2)
- plan I1 dev-idea redesign and idea-evaluation taste gate (ba9da606)
- harden dev-featurechange protocol with free-digit preflight and sequential prediction (5d06d2a6)
- feature-tree restructure kit — audit, hierarchy guide, restructure map, featurechange command PR (a0cfac95)
- record verify PASS for 0349–0355 and link decision gists on map (9eb3b9e3)
- cache-discipline lessons for batch and re-verify flows (ac2f0b79)
- close feature with full AC matrix; record 0349/0350 inventory (0807a401)
- wayfinder decisions for Board Features detail action group (61573b7c)
- seed F81 wayfinder map (Board detail action group) (edabae02)
- assert resume skips prior onEnter side effects (R5 of 0366) (cb238168)
- harden token-ledger-watcher contract gaps (b10abe5b)
- cover task-check line-anchor extraction and verdict dir helpers (2b614ebb)
- bump @gobing-ai/ts-\* catalog to 0.4.14 (45ac4598)
- resync bun.lock to published @gobing-ai/ts-\* 0.4.12 (48ccf276)
- advance 0365 to done (solution + testing + review + status) (4b7b8251)
- advance 0366 to done (review + status) (2217247c)
- add 0365/0366 task files and orphaned discovery artifact (66c99b22)
- add yaml catalog dep and sync lockfile (c4af81e7)
- gitignore docs/\*\*/.spur/ (8142cba9)
- update task status after implementation (c94c0a0b)

## [0.3.24] — 2026-07-27

### Added

- feature-check strict AC satisfaction (0340) (9874379d)
- batch verdict aggregation, NOT-STARTED outcome, dedup guard (0341) (4745ab0f)
- unify --agent selector with agent.executors (0346) (bf1833e1)
- converge feature-tree status affordance on icon-only glyphs with accessible names (d134b863)

### Fixed

- correct two task-check false-negatives (0339) (5a06da57)

### Changed

- declare executor tiers explicitly and retire default-by-phase (9dce28b6)
- pin dev-fixall/run/runall/changelog agents to omp (539eff4d)

### Other

- polish 0339/0340/0341/0342 records after verify re-audit (c92238c6)
- document 0341 R4 follow-up task dedup discipline in code-verification (3a650853)
- add 0340 R5 dogfood and 0339 R3 double-report guard cases (9c0a61b1)
- add 0340 feature-check strict AC satisfaction satellite (9211ff07)
- polish 0348 decision record after verify re-audit (6879d413)
- polish 0347 inventory after verify re-audit (dcaded69)
- sync design, B2 feature, and 7 task records to shipped state (abe14c4a)
- document verifyall batch verdict rollup and NOT-STARTED grammar (9f13e2fc)
- wrap SSE dispatch in act to clear React act warning (0342) (801b3b80)
- add 0347 backward-compatibility inventory artifact (08c9fd5b)
- update task status after implementation (2ab830a2)
- add 'ask now' tier to wayfinder question-sharpness test (6aca3877)
- reword dogfood ledger cardinality rule to match §2 Steps format (148e38db)
- file verifyall-dogfood follow-ups 0339-0342 (12fe4232)
- chart wayfinder map B2 for invocation-agnostic executor selection (ac3fc72b)

## [0.3.22] — 2026-07-25

### Added

- introduce TaskLocator service to centralize task file discovery (157f3454)
- mirror CORS allowlist in CSRF middleware (b84b223a)
- normalize legacy task statuses to canonical lowercase done, blocked, cancelled (708ca1c1)
- backfill drifted corpus feature status via spur feature sync (8e54f27d)
- author /sp:dev-refresh slash command wrapper (50f9a1ee)
- wire feature sync into task-pipeline record, wrapup feature-transition, and dev-verify PASS (fd602a50)
- implement feature status derivation engine and spur feature sync (1b46ebd2)
- add status filter menu to Features panel header (f5594b4c)
- add status icon to each Features tree node (43842d22)
- add stable finding codes and config-driven severity overrides (24405393)
- generate BDD test scaffolds from Acceptance Criteria (af039271)
- wire stage-registry model routing and fallback into agent resolution (38de9793)

### Fixed

- support digits in skill name resolution during command validation (ed4b0682)
- strengthen careful-guard force push detection and secret redacting (99025b36)
- support refreshKey re-fetching in FeatureDetail and abort stale SSE requests (c24571a5)
- harden http.request action URL validation and template handling (76eebddd)
- add menu dismissal on Escape and outside click (117ef824)
- use design tokens and compose colorClass in status-icons (48bc2583)
- add TSDoc comments and test coverage for TaskScaffoldService (4c15ad38)

### Changed

- wire TaskLocator into task check and done-gate commands (182682fc)
- integrate TaskLocator across services and optimize corpus migrator (2ede45d0)
- restore thin wrapper contract for dev-verify command (1b1d0a45)

### Other

- sync task 0331 verification audit (8abb3474)
- sync task 0330 verification audit (8daa2e8f)
- sync task 0329 verification audit and feature R1 tasks status (3d89e2c5)
- sync task 0328 verification audit and feature R tasks status (5a454969)
- align lifecycle drift test for task-pipeline record step changes (6eb7428b)
- add unit test coverage for feature command error paths and sync options (389ea727)
- update task status after implementation (145fe5e8)

## [0.3.21] — 2026-07-22

### Fixed

- resolve sp-spur-init knowledge-kit dogfood findings — align doc templates with canonical constitution (§4.3 frontmatter, `{{init-date}}` tokens, updated bodies), fix status health to key on `spurConfigExists` (stack-neutral projects now report `ok: true`), add `substituteDocTemplateTokens()` for `{{init-date}}` → `YYYY-MM-DD` at scaffold, update init command to use `--json` and summarize once, fix 3 existing tests that relied on `package.json` for `ok: true`, add docs-contract / stack-neutral status tests (bcf309d7)
- CI: source-vs-bundle template parity no longer reads gitignored `apps/cli/config/` (missing on clean CI). The gate materializes a temp tree via `bundleConfig()` — the same publish path — and compares `config/templates/docs/*` byte-for-byte

### New Features

- **Add `/sp:dev-debug` and `/sp:dev-daily` thin commands (task 0316).** Added `/sp:dev-debug` (backed by `sp:sys-debugging` systematic debugging protocol) and `/sp:dev-daily` (backed by `sp:daily-summary` report generator). Renamed `RD3_DAILY_SUMMARY_NO_PROMPT` → `SP_DAILY_SUMMARY_NO_PROMPT` with dual-read deprecation warning, fixed stale `SKILL.md` script reference link, bumped command count 28 → 30, and synchronized plugin version `0.3.21` across `plugin.json`, `.claude-plugin/marketplace.json`, and README.

### Changed

- **Complete R10 least-privilege `allowed-tools` sweep across all `sp` command wrappers (task 0318).** Traced write paths across all 30 command wrappers and trimmed redundant `Write`/`Edit` permissions from 9 command wrappers (`dev-idea`, `dev-wrap`, `dev-wrapall`, `dev-verify`, `dev-verifyall`, `dev-plan`, `dev-refine`, `dev-parallel`, `dev-runall`). Retained `Write`/`Edit` on code/test/doc authoring commands (`dev-run`, `dev-unit`, `dev-simplify`, `dev-reverse`, `dev-debug`, `dev-dogfood`, `dev-fixall`, `dev-handover`, `rule-add`, `rule-refine`, `spur-init`, `workflow-add`, `workflow-refine`). Added comprehensive regression tests in `command-contract.test.ts` (test block `(j)`).
- **Make `sp:spur-cli` an executable surface SSOT (task 0317).** Added missing `deps`, `sections`, and `run-link` verbs to `sp:spur-cli` task reference (`references/tasks.md` and `references/tasks/verbs.md`). Corrected section-editing matrix documentation to list the complete canonical and universal sections (`Background`, `Requirements`, `Acceptance Criteria`, `Q&A`, `Design`, `Plan`, `Solution`, `Testing`, `Review`, `References`, `History`, `Notes`). Updated `AGENTS.md` and `SKILL.md` to establish the Execute-First Contract (Tier A reference execution without calling `spur --help` every turn). Added unit test suite `plugins/sp/tests/spur-cli-parity.test.ts` to assert reference↔CLI parity across all Tier A nouns.
- **Harden `sp:dev-review` and `sp:dev-handover` command contracts (task 0315).** `dev-review` simplified into deterministic modes (WBS mode: functional traceability + SECUA framework + architectural depth with `Review` section write; Path mode: advisory SECUA + architecture with zero task mutation); deprecated `--fix` and `--next` flags with warning guidance, and trimmed `allowed-tools` to least privilege (`["Bash", "Read", "Skill"]`). `dev-handover` updated so standalone `docs/handover/<date>-<slug>.md` acts as durable SSOT and task association appends a pointer link into `References` / `Notes` without clobbering existing content.
- clarify UI/UX boundary in scaffolded 04_DESIGN.md template (6f370a70)

## [0.3.18] — 2026-07-21

### New Features

- **Workflow trace per-step cost and cache-hit (task 0311).** `spur workflow trace <run-id>` now renders token cost and cache-hit ratio per `agent.run` step, joined from imported history ETL records. Cost appears as `$X.XXX · cache Y%` for exact session-id joins (R1a), `~...` for time-window heuristic estimates (R1b fallback), and `cost n/a` when no usage data is available (never `$0.00` — 0281/0284 never-fabricate invariant). Unjoined steps append a `spur history import` hint. The `--json` output gains an additive, nullable per-action `cost` object. ETL tables are loaded once per trace and matched in memory — no re-scan per action.

- **Workflow run observability design locked (task 0310).** The design record for feature P settles six decisions: engine seam (widened `saveActionStart` with optional 4th param), verbosity model (`--detail <quiet|normal|verbose|debug>` with TTY auto-degrade), two-line step formats with terminal-width-aware truncation and `ActionRedactor` support, FSM transition rendering under verbose mode, CLI-side elapsed liveness timer (TTY) / periodic heartbeat (non-TTY), and `spur workflow trace --follow` for async runs. Token cost display slot reserved with `[cost unavailable]` rendering; acquisition deferred to task 0311.

- **Analytics cache split.** `extractClaudeTokens` now preserves `cache_read_input_tokens` and `cache_creation_input_tokens` separately instead of folding them into `inputTokens`. `CostRecord` gains `cacheReadTokens`, `cacheCreationTokens`, and `usageReported` fields. `cacheHitRatio(totals)` returns `number | null` — `null` means unavailable (never fabricated 0%). `formatSummary` shows cache hit ratio; `formatRatio` renders `n/a` for null and `42.0%` otherwise.

- **Stage-registry adapter from shared metadata (task 0308).** The stage-registry feature pipeline ships a code-generated adapter (`plugins/sp/scripts/stage-registry-adapter.ts`) that maps the stage-registry schema to CLI/Task corpus operations, with command structure validation and batch-preflight logic supporting execution-mode (`--dry-run` / `--auto`) and worktree isolation.

- **CLI `sections` verb (task 0306).** `spur task sections init/add/list` for managing canonical task sections — part of the progressive-disclosure envelope implementation.

- **Task dependency mutation (task 0303).** `spur task depend add <wbs> <dep-wbs>` and `spur task depend rm <wbs> <dep-wbs>` for safe dependency management via the CLI, with validation against circular references.

- **Context-envelope layers (task 0306).** Progressive disclosure, attribution, and invalidation for task envelope storage with canonical serialization — production-grade review findings propagation and disclosure-budget enforcement.

### Improvements

- **run-cost module optimized for single-pass ETL loading.** `matchEtlForAction` split into `loadAllEtlPayloads` (one DB scan per trace) and `matchEtlPayloads` (pure in-memory join per action). `EtlMatch` return type bundles both matched records and the estimated flag, so callers no longer need to extract session ids separately.

- **Commands as SSOT (ADR-032).** The `plugins/sp` skill structure now treats commands as the single source of truth for CLI verb definitions, replacing the prior adapter-generation approach. Adapter validation replaces generation — `validate-commands.ts` checks command structure against the intended contract instead of producing derived code.

### Bug Fixes

- **Feature check accepts scaffold forms in scope delineation.** `spur feature check` no longer rejects features whose acceptance criteria include partial or scaffold-level steps.

- **Web accessibility suppressions removed.** Replaced `biome-ignore` suppressions in `apps/web` with accessible markup patterns — no silently hidden violations in the frontend.

- **Envelope review fixes.** Disclosure budgets now cap correctly; empty-hash guard prevents zero-length content from passing verification; AC and Solution sections are properly filled during envelope serialization.

- **`UNIVERSAL_SECTIONS` included in canonical getter.** The universal section set (History, References) is now included in `canonicalSections` lookups, so they appear in task metadata without special-casing.

- **Feature O tasks wrapped in auto-generated markers.** Auto-generated tasks in feature O now carry correct `<!-- AUTO-GENERATED ... -->` markers for lifecycle tracking.

## [0.3.16] - 2026-07-19

### Fixed

- **Verify line-anchor fidelity rule (anti-stale-citation).** A `--force` re-audit of task 0282 exposed that the prior verify run certified the task `done` citing `file:line` anchors that resolved to a _different ticket's_ content (0281 telemetry text), with requirement rows marked MET on material absent from the deliverable. The `code-verification` skill now requires every `file:line` evidence citation in the Testing table (and in Acceptance Criteria evidence) to be re-read at the cited lines this run and confirmed to name the requirement's subject before a MET row is written. Stale or cross-ticket anchors fail the row to UNMET and surface as a P2+ finding. Closes task 0299 (R1).

- **`--next` no-op surfaced in the verify report line.** When `--next` is invoked on a task already at `done` or `cancelled`, the transition cannot fire - but the no-op previously lived only in the CLI print, not in the verify report. The skill's Step 13 now requires the report line itself to state `--next: no-op - task already terminal (<status>)`, so a terminal-task re-audit cannot be misread as a successful `testing -> done` transition. Closes task 0299 (R2).

- **Gitignored `.spur/run/**`fix-pass writes now disclosed in Testing.** A`--fix all`verify pass can mutate deliverables under`.spur/run/\*\*`that are invisible to`git status` and to drift guards. The skill's Step 12 now requires the Testing write-back to name the exact artifact path and line range the fix pass touched, so the mutation is discoverable from the tracked task file alone without diffing untracked directories. Closes task 0299 (R3).

### Documentation

- **Verify-fidelity lesson added to the project constitution.** `docs/99_PROJECT_CONSTITUTION.md` §8 records the 0282 stale-anchor incident and the line-anchor verification rule it produced, so the gap is not re-closed as a new finding in a future audit.

## [0.3.15] — 2026-07-19

### Added

- **Dogfood workspace-drift guard.** The dogfood driver now records a workspace fingerprint
  (git HEAD + `git status --porcelain` hash) in Phase 1 and checks for external drift before
  each fix application and at finalize (Phase 4). A `drift:external` ledger row and mandatory
  P2 finding name the drifted paths and state the run's evidence is degraded, not voided.
  Mutating dogfoods are advised to run in an isolated `git worktree`. The new `workspace_fingerprint`
  frontmatter block is additive — existing reports remain valid.

- **`--chain-follow` flag for dogfood chained-leg observability.** The informal "operator may
  direct" prose override is replaced with an explicit `--chain-follow` argument (default off)
  that permits the driver to read named chained-leg artifacts and attribute normally instead
  of stopping at the testing boundary. The Platform Notes for Claude Code now document that
  `Skill()` runs inline, so `--next` chain legs are same-session-unobservable by default;
  the standalone-invocation workaround is named for completing the chain.

- **Feature O anti-inflation acceptance criteria.** The `@edge` scenario "Cache evidence cannot
  silently inflate fresh input" is added to feature O's AC gherkin block, codifying the locked
  metric rule (fresh input per verified PASS never folds in cache-read tokens).

### Fixed

- **Workflow `agent.run` hardened against non-TTY slash-command stalls.** The agent service
  now detects non-TTY environments and adapts slash-command invocation so a workflow step
  does not hang when the agent's output is piped or redirected.

- **Review L3 done-gate no longer accepts dash-filled placeholder P-tables.** A `| P1 | — | — | — |`
  row previously passed the populated-findings check because `—` was a non-empty cell.
  `isPlaceholderCell` now treats dash/em-dash runs and bare `n/a` cells as empty, closing the
  false-pass that let task 0296 reach `done` with an unauthored Review table.

## [0.3.14] — 2026-07-18

### Added

- **Verify verdict now gates every `* → done` task transition.** A two-layer done gate at the CLI layer (`apps/cli/src/commands/task.ts` `update` action) consults `.spur/run/<wbs>-verdict.json` on every done transition — including `--no-lifecycle` updates — and denies non-PASS verdicts with an actionable message naming the wbs, file path, verdict value, and remediation. Operators can still override with `--force-done --reason`, which records an audit trail via new `done_forced` and `done_reason` frontmatter fields. R10 hardening: `computeAggregate` recomputes the verdict from requirement/AC rows and takes the harsher of stored-vs-computed, so self-inconsistent artifacts are denied with the inconsistency named. Closes task 0292 (R1–R10).

- **Dogfood refuse-gate extended to mutating `--fix` modes.** `detect-pipeline-driving.ts` now refuses testees carrying `--fix all` or `--fix blockers-first` without `--max-retry`, closing a second tree-mutation source that the original pipeline-driving token matcher did not cover. The same modes are flagged as implement-heavy on verify/review legs (task 0280 P2), while `--fix none` stays observational and a boundary guard prevents `--focus all` from ever matching. `dev-dogfood.md` and the `dogfood-testing` skill document both refuse sources in the `--max-retry` row, the detection section, and a new "Mutating `--fix` mode contract" section.

### Fixed

- **Status-case canonicalization before the done gate.** `apps/cli/src/commands/task.ts` now normalizes the target and stored status via `normalizeTaskStatus` before any verdict-gate match, so `Done`, `DONE`, and legacy aliases can no longer slip past the `=== 'done'` checks (0292 fix-pass, R1/R8 closure). Backed by a CLI integration regression test and an R10 cross-check pin comparing `computeAggregate` vs `deriveVerdict` across every row-status shape in the guard vocabulary.

### Documentation

- **"A Day with the `/sp:dev-*` Slash Commands" walkthrough.** The CLI guide (`docs/help/how_to_use_spur_for_daily_software_development.md`) gains a §7 that walks a full workday driven by slash commands — morning orientation, planning (`dev-idea` / `dev-brainstorm` / `dev-plan`), execution (`dev-refine` / `dev-run` / `dev-runall`), wrap-up (`dev-wrap` / `dev-wrapall`), and blocked-work handover — complementing the CLI-only daily loop in §6.

- **Universal-router coverage for `/sp:dev-next`.** The slash-command guide now documents the status-aware router end to end: a command-map row, a mental-model diagram entry, a dedicated "universal router" section (TABLE A/B lookup, `--dry-run` / `--once` / `--full` / `--auto` / `--agent`, smart target detection for WBS / task path / feature id), and the command-vs-flag distinction between `/sp:dev-next` and the `--next` chain flag.

## [0.3.12] — 2026-07-17

### Added

- **`spur task run-link` — link a task to its pipeline run.** New CLI verb records a run link (`--source`, `--run-id`, `--json`) against a task WBS, so chained `/sp:dev-next` executions leave an auditable run trail on the task.

- **`/sp:dev-next` command and `sp:next-router` skill.** Next-step routing tables tell the agent exactly what to run after each pipeline verdict: batch-preflight STOP rows (A2/A7/A8/A9) with recovery hints, plus one-shot recovery after a FAIL. Wired into super-coder at batch boundaries — `task-pipeline.yaml` remains the happy path; deep-merge via looping dev-next is forbidden.

- **Dogfood-testing protocol @1.2.** Reports are now footer-mandatory with a 7-check finalize-or-abort gate (structure scrub, ledger cardinality vs `Steps:N`, footer mirrored at report end, refusal rule on any fail). Ships a `validate-report` CLI — pure `validateReport(md)` with stable error codes — plus golden/mutation fixtures.

- **Machine-checked pipeline-driving detection.** A word-boundary detector replaces the leading-space prose matcher for pipeline-driving testees, leading-space invariant without letting `run` leak into `runaway`. Adds a meta-run cost policy for implement-heavy chained steps (driver-vs-chained cost source table) and a stop-at-testing discipline: when chained-leg provenance is missing, the report says so instead of fabricating an outcome.

- **Review L3 done-gate.** The lifecycle adapter now refuses `testing → done` without a populated P1–P4 Review priority table — prose-only reviews can no longer slip through strict-core verification. Dogfood Phase 4 self-validates via the new `validate-report` CLI.

- **Teams board refinements.** Controls centralized in the Terminal tab; the server exposes team and message metadata for the board; the recent message feed is enriched; and the supervisor stamps process event identity onto runs.

### Fixed

- **System event actors derived from process agent ids**, so process-originated rows attribute to the right agent instead of a generic source.
- **Tighter automated workflow guards** across `/sp:dev-*` commands, closing gaps where automated runs could skip required gates.
- **Dogfood Phase 1.0 gate is shell-executable, not prose-only.** `evaluateDogfoodGate` ships as a bun CLI required before planning and after step derivation; W8 advisory documented; DD-09 acceptance-criteria gaps cleared.

### Changed

- **ADR-031 plugin layout for executable helpers.** Inside `plugins/sp`, executable TS helpers now live at `scripts/<skill>/` with their suites at `tests/<skill>/`; skill directories hold `SKILL.md` and prompt-side companions only. The daily-summary scripts/tests were relocated accordingly, and a structure test (R53) enforces the rule.

## [0.3.10] — 2026-07-13

### Added

- **Tool Using observability tab.** New web tab surfaces real-time agent tool-use telemetry: every `PreToolUse` / `PostToolUse` event with tool name, arguments, response, duration, and token cost. Backed by `TokenLedgerService` (reverse-tail cursor pagination over `token-ledger.jsonl`) and `TokenLedgerWatcher` (`fs.watch` fan-out with offset tracking), exposed via `GET /api/observability/tool-use` and an SSE stream route. The web tab polls the tail API live with a `lastEventId` cursor for efficient resumption.

- **CLI-driven task and feature status changes now surface in System Events (task 0249).** When `spur task create`, `spur task update --status`, `spur feature create`, or `spur feature update --status` runs, a row is written to the shared `system_events` SQLite ledger via a new `SystemEventEmitter` — so CLI-originated `task.created`, `task.transitioned`, `feature.created`, and `feature.transitioned` events appear alongside Board-originated rows in the System Events tabview. Sink failures are swallowed (never break the mutation); read-only CLI verbs never open the DB.

- **Hook matchers expanded to bash, grep, and glob.** The context-post-tool hook now pattern-matches `Bash`, `Grep`, and `Glob` tool calls (previously `Read`/`Write`/`Edit` only), with redaction of sensitive argument fields. A token cascade propagates the estimated token cost of each matched tool call into the token ledger, and session-start hints seed the indexed-context skill on first launch.

### Fixed

- **`sp-runtime-path` rule no longer flags `.pi-lens` cache snapshots.** The boundary rule's exclude list now includes `**/.pi-lens/**`, so autogenerated snapshot data in `.pi-lens/cache/` is not misclassified as a source-code path violation.

- **Exported `safeStringify` now carries TSDoc.** The shared JSON serialization helper in `system-event-tap.ts` was promoted to an export for reuse by the CLI emitter but lacked a doc comment; the `every-export-has-tsdoc` post-check rule now passes.

### Changed

- **System Events producer audit doc reflects narrowed CLI gap.** `docs/inventory/system-events-producer-audit.md` now shows planning events as Board+CLI reachable, with the Gap 1 path table updated to mark the CLI path as wired through `makePlanningEmitter(context)`.

## [0.3.11] — 2026-07-16

### Added

- **Teams board — a full module for managing agent teams from the web.** `spur team up` / `spur team down` / `spur team status` CLI verbs drive a persistent agent loop that the supervisor self-drains. A new web module (board) hosts four tabs: **Terminal** (team → member cascading dropdowns with live status badges, localStorage-persisted selection, start/stop with confirmation modal, stdin POST, local echo, and message enqueue for loop agents), **Processes** (live watch list with team / source / running-only filters and a per-row Attach button that jumps to the member's terminal), **Messages** (per-member inbox with `EventSource` live-tail that refetches on `message.sent` / `message.replied`), and **Activity** (timeline of team / message / agent / supervisor …

- **Cross-process registry exposes every harness-launched run.** A new `ProcessRegistry` records supervisor-tracked processes **and** one-shot agent executions. `apps/server` now injects the registry into the team module so `GET /api/team/processes` returns the full inventory — supervisor-tracked rows, ad-hoc `spur agent` runs, and descendants — with a `teamId` tag derived from `spec.tags.team:<id>` for grouping.

- **`spur agent loop` — a persistent agent loop the supervisor self-drains.** Long-running members stay alive between requests without per-call spawn overhead. `SupervisorService.defaultWrapperArgv` switches to `agent loop` and boot-time autostart resolves via `resolveAutostartSet` across `agent.team.*` config and `SPUR_TEAM_AUTOSTART`.

- **`spur init` substitutes AGENTS.md placeholders at scaffold time.** New projects no longer ship `{project-name}` / `{project-description}` placeholder tokens — `init` resolves them at write time. The bundled template is split into a **portable** `config/templates/AGENTS.md` (seeded by `spur init`) and a **monorepo-instance** root `AGENTS.md`, with a new alignment test that enforces the portable contract.

- **Declarative team config schema.** New `parseTeamConfig()` validates `.spur/config.yaml` `agent.team.*` blocks (collision rejection across composed ids), and a sample team ships in the bundled config so the Teams board has data to render on a fresh init.

- **`/sp:dev-verifyall` slash command.** Batch verification across a feature's task set — runs `/sp:dev-verify` over each member and emits a per-task PASS / PARTIAL / FAIL summary.

- **Tooltips in observability tabs surface more diagnostic fields.** Each renderer in `buildTooltipSummary` now shows 2–4 high-value fields instead of 1, with a shared `formatDuration` / `pickNumber` helper pair. The `workflow` renderer collapses `phase / transition / action` into one labeled pair (not three redundant ones).

- **Server error envelopes use status-specific messages in production.** Non-500 errors (404 / 409 / 422 / 503) now carry a client-safe message that corresponds to the status code instead of the generic "Internal server error". 500 errors still return the generic message with no stack leak.

### Changed

- **HITL default behavior is now deny, opt-in to approve.** The server-side default HITL responder never auto-approves unless the operator opts in via `SPUR_HITL_AUTO_APPROVE=1` (or the equivalent config key). The CLI desktop-notifier responder's non-macOS / osascript-error fallback also defaults to `no`. Eliminates the foot-gun where a missing interactive operator would silently approve work.

- **Model-status doctor column renders the full enum.** `spur agent doctor` shows the full status string (`available | quota_exhausted | rate_limited | unavailable | unknown`) instead of 3-char abbreviations.

- **Tool selection tab now lists `omp`, `Hermes`, and `Grok`** alongside the prior agents. Codex is removed from the supported list.

- **Tailwind 4.3.2** — bumped `tailwindcss` and `@tailwindcss/vite` to 4.3.2.

### Fixed

- **`spur serve` board 404 after global install.** The published `@gobing-ai/spur` package did not ship the Astro board static assets, so `http://localhost:<port>/board` returned `{"error":"Not Found"}` from any non-monorepo cwd (e.g. after `bun i -g @gobing-ai/spur`). `build:bundle` now runs `bundle-web` (copies `dist/web` → `apps/cli/web`), `package.json` `files` includes `web/`, and `resolveWebDistPath` looks next to the bundled `spur.js` / binary. Missing assets log a warning and browser-open falls back to `/api/health` instead of a JSON 404.

- **Restore package-root `config/` in the npm release (ADR-015).** After the bin moved to package-root `spur.js`, default config assets were nested under the leftover `spur-cli/config/` path and docs still said `dist/config`. Releases now ship top-level `config/` (via `bundle-config config` + `files: ["config", …]`); `bundledConfigRoot()` still accepts legacy `spur-cli/config`. **`spur init` full-tree seeds** every bundled asset into project `.spur/` (rules/**, workflows/**, tasks/**, templates/**, plugins/\*\*), then applies the scaffold manifest for remaps and root-scoped docs/AGENTS — matching the monorepo symlink intent with real copies for end-user projects.

- **`POST /:team/up` now starts only `autoStart=true` members.** Prior implementation started every materialized member regardless of the spec's autoStart flag — contradicting the docs, the CLI, and the team definition. Routes now filter via `listAgentSpecs` so an `autoStart=false` member is created but not started.

- **Cross-team composed-id collisions are rejected.** Two teams that would compose to the same `<team>:<member>` id now fail config parse instead of silently shadowing each other.

- **ProcessesTab source filter aligns to production sources.** Dropdown now offers `supervisor` / `one-shot` / `other` (the labels actually produced) instead of `supervisor` / `registry` (the latter never matched production rows).

- **ProcessesTab filters use utility-only tokens.** Replaced DaisyUI `select` / `btn` classes with `bg-base-200` / `border-spur-border` / `text-spur-text` to satisfy the no-daisyui-class-leak rule.

- **Nested `<button>` removed from Roster member rows.** Restructured row to a styled `<div>` so Start / Stop are sibling buttons (no more invalid HTML or happy-dom hydration warning leak). MessagesTab uses the shared `<Button>` wrapper.

- **Terminal input no longer silently swallows stdin for loop agents.** Lines submitted while the active member is a loop agent now produce a local echo frame and a fire-and-forget POST to `/api/messages`, in parallel with stdin (for agents that do consume stdin).

## [0.3.7] — 2026-07-12

### Added

- **Runtime process-tree observability (task 0243).** New `spur observability processes` entry point and web **ProcessListTab** that render the OS process tree rooted at the server's own pid, with depth-based visual indent and per-row metadata (PID, parent PID, RSS, elapsed, source badge: `serve` / `supervisor` / `descendant`). Backed by a new `ProcessInspector` port in `@gobing-ai/spur-app` (port-and-adapter — tests inject fixtures, production shells out to `ps`) and a typed `ProcessInventoryService` that overlays supervisor-tracked processes onto the OS tree. The server exposes it at `GET /api/observability/processes` and returns `501 UNSUPPORTED_PLATFORM` on hosts without a parseable process table.

- **`bridgeEventBus<T>()` — single shared EventBus bridge helper.** Replaced three hand-rolled `on/off/emit` bridge implementations in `AgentService`, `RuleService`, and `WorkflowService` with one typed utility. Also picked up by the server's context to replace seven `eventsBus as unknown as never` casts in the bootstrap, so the event-bus wiring is now type-safe end-to-end.

- **`spur init` substitutes AGENTS.md placeholders at scaffold time (task 0242).** New projects no longer ship `{project-name}` / `{project-description}` placeholder tokens — `init` resolves them at write time. The bundled template is split into a **portable** `config/templates/AGENTS.md` (seeded by `spur init`) and a **monorepo-instance** root `AGENTS.md`, with a new alignment test that enforces the portable contract.

- **Tooltips in observability tabs surface more diagnostic fields (task 0234).** Each renderer in `buildTooltipSummary` now shows 2–4 high-value fields instead of 1, with a shared `formatDuration` / `pickNumber` helper pair. The `workflow` renderer collapses `phase / transition / action` into one labeled pair (not three redundant ones).

### Changed

- **Server error envelopes use status-specific messages in production (task 0241 R2).** Non-500 errors (404 / 409 / 422 / 503) now carry a client-safe message that corresponds to the status code instead of the generic "Internal server error". 500 errors still return the generic message with no stack leak.

- **HITL default behavior is now deny, opt-in to approve (task 0241 R1).** The server-side default HITL responder never auto-approves unless the operator opts in via `SPUR_HITL_AUTO_APPROVE=1` (or the equivalent config key). The CLI desktop-notifier responder's non-macOS / osascript-error fallback also defaults to `no`. This eliminates the foot-gun where a missing interactive operator would silently approve work.

- **Server SSE stream helpers consolidated (task 0241 R8).** The team live-tail and events planning streams now share a single `sendSseKeepalive` / `enqueueSseFrame` helper module (`apps/server/src/modules/sse/stream-helpers.ts`) so the two streams cannot drift on heartbeat framing.

- **App-layer domain errors are now typed and reach the server error-handler via `instanceof` (task 0241 R9).** `GuardDeniedError` (→ 409), `LockTimeoutError` (→ 503), and the `hitlAutoApproveEnabled` / `hitlConfirmDefault` helpers live in `@gobing-ai/spur-app` so throw sites in `PlanningWriteService` raise the same types the server matches.

- **Model-status doctor column renders the full enum (task 0239 R4/AC1).** The `Model` column in `spur agent doctor` shows the full status string (`available | quota_exhausted | rate_limited | unavailable | unknown`) instead of 3-char abbreviations — self-documenting on the doctor table.

- **`spur task refresh` is now `re-scan corpus` (task 0235 / 0192 follow-up).** `kanban.md` is retired; the **web Task Kanban board** is the single source of truth. `--strict` is now an option on `spur task resolve`. New verbs `migrate` (one-time A17 corpus normalization), `refresh-roster <wbs>` (regenerate a parent's sub-task roster), `verdict <wbs>` (derive a verdict JSON from verify-answer text), and `path <wbs>` (inverse of `resolve`).

- **Spur-supported agent list expanded.** Codex is dropped; `omp`, `Hermes`, and `Grok` are added to the supported-agent list in `AGENTS.md` and the `AgentDetector` catalog. (The catalog update was an internal-side artifact; the user-facing consequence is that `spur agent doctor` recognizes the new detectors.)

- **`PatchFrontmatterField` matches only inside the frontmatter block.** A body line shaped like `priority: ...` can no longer be rewritten when `priority` is absent from frontmatter; the matching is constrained to between the opening and closing `---` fences.

- **Config loader cache is mtime-based.** Long-running servers now pick up `.spur/config.yaml` edits without restart; an exported `invalidateSpurConfig(path?)` provides explicit cache clearing.

### Fixed

- **`spur agent --timeout` rejects non-numeric values (task 0240 R4).** A `--timeout abc` no longer propagates `NaN` to the runner; the CLI now returns exit 2 with a clear validation error before any spawn.

- **InboxTab poll + focus-refetch race (task 0241 R5).** The 15-second poll interval and focus-refetch callback now track an `AbortController` that is aborted on cleanup AND whenever a new request starts — no more in-flight requests writing to `setMessages` after unmount.

- **`Bun.spawn([editor, path])` now respects multi-word `$EDITOR` (task 0241 R6).** Editors like `code -w` or `cursor -n` no longer break when launched from `spur agent --editor`; the spawn now uses `shell: true` so the editor command splits correctly.

- **`spur serve --json` reports the spawned server pid, not the CLI's own (task 0241 R7).** The PID field in `--json` mode is now forwarded from the server startup log.

- **Migration 0005 (`ALTER TABLE runs ADD COLUMN pid`) is idempotent on retry (task 0240 R8).** The migration now declares `addColumnIfMissing: { table: 'runs', column: 'pid' }`; the dead `builtInAddColumnGuard` fallback was removed (0007 already has its own explicit guard).

- **Web InboxTab abort controller (task 0241 R5).** Same fix as above; documented separately for changelog visibility.

- **`patchFrontmatterField` no longer rewrites body lines (task 0240 R2).** See Changed section.

- **Config cache invalidation (task 0240 R9).** See Changed section.

- **Plugin `sp-dev-run` task-corpus stabilities (task 0240 R12 / R14).** `TaskService.create` and `createBatchItem` now share one `renderCreatedTaskContent()` helper (was ~80-line near-duplicate). `TaskService.findTaskFileName` searches all registered task folders, so `spur task show <wbs>` resolves any task that `spur task resolve` finds.

- **`Config` and `Task` task-corpus stability fixes (task 0240 R1, R3, R5, R6, R7, R10).** Removed the dead private-host gate in `http-request.ts` (allowlist already enforces the same security property). Consolidated `yamlSafeValue` / `formatYamlValue` into one `escapeYamlValue` export with proper `"` and `\` escaping. Fixed `SchemaLifecyclePort` docstring to match code (same-status guard only). Replaced `stat()` with `lstat()` in `scanWorkflowFiles` so symlink detection works. Added a `.catch` to the supervisor `pipeStream` reader chain so stream errors no longer surface as unhandled rejections. Markdown table cells in `renderTesting` / `renderReview` now escape `|` in evidence text.

- **Server tests/quality:** removed `_CoverageAnchor` class from `apps/server/src/context.ts` (task 0241 R3) — the `void new _CoverageAnchor()` invocation that was keeping the class alive purely for the coverage gate is gone, and the accessors it was keeping alive now have real tests.
