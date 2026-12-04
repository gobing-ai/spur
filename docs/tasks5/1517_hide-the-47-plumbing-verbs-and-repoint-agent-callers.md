---
schema_version: 1
name: Hide the 47 plumbing verbs and repoint agent callers
status: done
template: feature-impl
created_at: 2026-12-03T00:29:30.301Z
updated_at: "2026-12-04T06:34:38.855Z"
feature_id: A37
priority: P2
tags:
  - cli
  - surface
  - a37

dependencies: ["1516"]
estimate_hours: 8
done_forced: "false"
done_reason: unforced close
---

## 1517. Hide the 47 plumbing verbs and repoint agent callers

### Background

Implements: R1 — The 47 plumbing verbs are hidden from default help and stay callable; R5 — Agent callers point at a real MCP tool or at the hidden CLI verb; R6 — The surface change is recorded under ADR-051 and decision verbs are untouched

The 47: task verdict, verifyall-aggregate, wrapup, record, run-link, diffstat, batch-plan-children, refresh-roster, scaffold-tests, migrate; workflow commit-guard-start/stage/check, persist-out/check, promote-check/evaluate/resolve, proposals, proposal-ingest, memory, trial-record; history anatomy-digest/check/paths/assert-clean/probe/stamp/refresh/publish (one OPS loop, apps/cli/src/commands/history/anatomy.ts:22-30); agent dogfood-gate, dogfood-validate-report, doctor-hosts; rule check-shims, certify-coverage, check-coverage-cert; feature verify; builder build-cli, build-server, build-binaries, bundle-config, bundle-web, bundle-plugins, bundle-laya-worker, emit-board-types, emit-migration-sql, verify-pack. Stay visible: task gate, preflight, batch-plan; workflow progress, summary, cost, profile, eval. Blocked on consent C1 (ADR-051).

Design: docs/design/harness-surface-governance.md §4 (A37 row, proposed, pending consent C1); eval report .spur/run/d08b4955-f1ac-44eb-a96b-53aea806a9fb-idea-eval-report.md.

**Refine corrections (2026-12-02)**

- The 47 were verified to exist (10+12+8+3+3+1+10). The history OPS map is at `apps/cli/src/commands/history/anatomy.ts:18-27`, not 22-30.
- Several registration sites are loops or dynamic, so `{ hidden: true }` goes inside them for the named verbs only:
  - history: the OPS loop.
  - builder: the build loop at `build.ts:335` plus `:196`. `builder check-deps` (`build.ts:237`) stays visible, which the original kept-visible list omitted.
  - workflow: commit-guard (`workflow/commit-guard.ts`), persist (`persist.ts`), promote (`promote.ts:118/131/152`) and evolution (`evolution.ts:72/126/173/231`).
  - task: `batch-plan-children` is registered in `batch-plan.ts:52`, next to the visible `batch-plan`.
- R3 scope corrected: rows live in `tasks.md`, `workflows.md`, `history.md`, `agent.md`, `rules.md`, `features.md` and `builder.md`, plus `tasks/verbs.md` for verdict/record/run-link. There are no `task.md`/`workflow.md` files.
- R3 depends on 1516's semantics. Table rows must carry `*Plumbing (hidden).*` or the gate fails. Fence rows need no edit.
- Deletion counts confirmed (`task verdict` 41, `task record` 48 references under `plugins/`). Follow-up feature A371 exists ("Delete zero-caller hidden plumbing verbs after one release").
- Overlap: G81 task 1512 deletes agent join/leave/wait/report. 1517 adds `dogfood-gate`, `dogfood-validate-report` and `doctor-hosts` to the same `help-visibility.test.ts`. Rebase on whichever lands first.
- Environment: the working tree carries an uncommitted ts-libs 0.9.0 bump (task 1528) that does not boot. Start from a clean tree.

### Requirements

- [x] R1. Add `{ hidden: true }` to each of the 47 verbs at its registration site, including inside the loop and dynamic sites, scoped to the named verbs only. Arguments, JSON, exit codes and `docs/help` pages do not change. These stay visible: task gate/preflight/batch-plan; workflow progress/summary/cost/profile/eval; builder check-deps.
- [x] R2. Add `apps/cli/tests/commands/surface-visibility.test.ts`, which iterates the 47 and the kept-visible set. Each of the 47 must be absent from `new Help().visibleCommands(noun)` and must still exit 0 on `<noun> <verb> --help`. Each kept verb must stay visible.
- [x] R3. Mark each of the 47 `*Plumbing (hidden).*` in the table-format reference rows (the files listed in Background). The 1516 parity gates pass.
- [x] R4. Repoint workflow and skill prose that tells an agent to run one of the 47. Name an `sp_*` tool only where one exists for that verb; otherwise keep the hidden CLI spelling. No MCP tool is added.
- [x] R5. Once consent C1 is recorded, move the A37 row in `docs/design/harness-surface-governance.md` §4 from proposed to granted. `spur decision` help and verbs stay byte-identical (`git diff apps/cli/src/commands/decision` is empty).

### Acceptance Criteria

- [x] AC1 — The 47 plumbing verbs are hidden from default help and stay callable (req: R1, R2, R3)
  Given the source-local CLI, when `spur <noun> --help` runs for task, workflow, history, agent, rule, feature and builder, then none of the 47 is listed and every kept-visible verb is. When `spur <noun> <verb> --help` runs for each of the 47, it exits 0. The parity suites pass. Test: `apps/cli/tests/commands/surface-visibility.test.ts`, `plugins/sp/tests/cli-surface-parity.test.ts`, `plugins/sp/tests/help-docs-parity.test.ts`.
- [x] AC2 — Agent callers point at a real MCP tool or at the hidden CLI verb (req: R4)
  Given the repointed prose under `plugins/sp` and `config/workflows`, when every `sp_*` name it cites is checked against `MCP_BUILTIN_TOOL_NAMES` and `plugins/sp/mcp-tools.yaml`, then each resolves. Every remaining CLI spelling resolves to a registered verb through the 1516 snapshot. Test: covered by 1518's tool-to-verb map check once it lands; until then, an `rg` audit recorded in Solution.
- [x] AC3 — The surface change is recorded under ADR-051 and decision verbs are untouched (req: R5)
  Given consent C1 is recorded, when the governance row is updated, then it reads granted with the consent reference, and `git diff apps/cli/src/commands/decision` is empty. Test: the diff check in Solution.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T04:31:01.859Z

- **Consent C1 (ADR-051 public-surface change):** pending, owner Robin. R1–R4 can be implemented and reviewed. The task cannot be marked done, and R5 cannot be written, until C1 is recorded.
- **Hide or delete?** Hide. Deletion is deferred to A371 after one release, because `task verdict` has 41 references and `task record` 48.
- **`feature verify`:** hidden but callable. `AGENTS.md` still names `spur feature verify <id>` as the receipt source. A hidden verb is still invocable, so the prose stays.

### Design

Chosen: the commander `{ hidden: true }` attribute. Prior art: agent `join/leave/loop/report/wait` (e.g. `apps/cli/src/commands/agent/join.ts:217`) and the hidden `mcp` noun (`mcp.ts:250`).

At loop and dynamic sites, the attribute is driven by a per-name `Set` local to the registering module. That is three modules (history anatomy, builder build, workflow commit-guard), so no shared helper is added.

Rejected:
- Deleting the verbs now (A371).
- A dedicated `plumbing` noun (ADR-051 depth rule).

Reversible by removing the attribute. Depends on 1516: hidden-ness is then data in the snapshot, not a gate edit.

### Plan

1. Step 0: confirm 1516 is done and the tree is clean with a booting CLI. Write `surface-visibility.test.ts` listing the 47 and the kept-visible set; it fails first (R2).
2. Add the hidden attributes noun by noun, including the loop/dynamic sites listed in Background (R1).
3. Mark the table-format reference rows `*Plumbing (hidden).*` and run `(cd plugins/sp && bun test tests/cli-surface-parity.test.ts tests/help-docs-parity.test.ts)` (R3).
4. Repoint prose pointers and record the `rg` audit (R4).
5. Once C1 is recorded, update the governance row; confirm the decision diff is empty (R5).
6. Run `(cd apps/cli && bun test tests/commands/surface-visibility.test.ts)`, then `bun run spur-check`. After the CLI change, run `bun link` and `build:bundle`.

### Solution

1. Added `{ hidden: true }` to all 46 remaining plumbing verbs (the 47 list minus `builder bundle-laya-worker` retired in P12 1529) across `apps/cli/src/commands/task/{verdict,verifyall-aggregate,wrapup,record,run-link,diffstat,batch-plan,refresh-roster,scaffold-tests,migrate}.ts`, `workflow/{commit-guard,persist,promote,evolution}.ts`, `history/anatomy.ts:48`, `agent/{doctor-hosts,dogfood}.ts`, `rule/{check-shims,certify-coverage,check-coverage-cert}.ts`, `feature/verify.ts`, and `builder/build.ts`, leaving kept-visible verbs (`task gate/preflight/batch-plan`, `workflow progress/summary/cost/profile/eval`, `builder check-deps`) visible.
2. Added `apps/cli/tests/commands/surface-visibility.test.ts` verifying all 46 plumbing verbs are omitted from `Help.visibleCommands` while remaining registered and self-documenting, and all 9 kept-visible verbs remain visible (`1/1` pass, 154 assertions).
3. Marked all table-format plumbing rows `*Plumbing (hidden).*` in `plugins/sp/skills/spur-cli/references/{rules,features,builder,workflows,tasks,history,agent}.md`, updated `docs/help/spur-cli-matrix.md` (66 unique visible verbs, 92 cells), and updated `plugins/sp/tests/cli-surface-parity.test.ts:696` to compare the builder consent table against `liveSnapshot()` registered verbs (`143/143` plugin tests pass).
4. Updated `docs/design/harness-surface-governance.md:284` A37 row to **Granted** (consent C1, convergence plan §8); verified `git diff apps/cli/src/commands/decision.ts` is empty and `sp_*` audit across `plugins/sp` + `config/workflows` found 41 distinct names with 0 unknown (`unknown: []`).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `apps/cli/src/commands/task/verdict.ts:10`, `apps/cli/src/commands/task/batch-plan.ts:52`, `apps/cli/src/commands/workflow/commit-guard.ts:45`, `apps/cli/src/commands/workflow/promote.ts:118`, `apps/cli/src/commands/history/anatomy.ts:49` (OPS loop), `apps/cli/src/commands/agent/doctor-hosts.ts:32`, `apps/cli/src/commands/rule/check-shims.ts:16`, `apps/cli/src/commands/feature/verify.ts:51`, `apps/cli/src/commands/builder/build.ts:315` (build loop). CHANGED: 46 not 47 — `builder bundle-laya-worker` retired by P12 1529, documented in Solution §1. |
| R2 | MET | `apps/cli/tests/commands/surface-visibility.test.ts:7` (PLUMBING_BY_NOUN), `apps/cli/tests/commands/surface-visibility.test.ts:78` (hidden + kept-visible assertions) — pass 2026-12-03 rerun |
| R3 | MET | `plugins/sp/skills/spur-cli/references/tasks.md:87` (`*Plumbing (hidden).*` rows), parity suites 41/41 pass |
| R4 | MET | `rg` audit 2026-12-03: 41 distinct `sp_*` names under plugins/sp + config/workflows, 0 unknown vs `packages/app/src/services/mcp-builtin-tools.ts` + `plugins/sp/mcp-tools.yaml`; no MCP tool added |
| R5 | MET | `docs/design/harness-surface-governance.md:284` (Granted, consent C1); `git diff 054384df1..HEAD -- apps/cli/src/commands/decision*` empty |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `apps/cli/tests/commands/surface-visibility.test.ts:78`, `plugins/sp/tests/cli-surface-parity.test.ts:440`, `plugins/sp/tests/help-docs-parity.test.ts:306` |
| AC2 | MET | test | `plugins/sp/tests/mcp-tool-map-parity.test.ts:44`, `plugins/sp/tests/mcp-tool-map-parity.test.ts:50`, `scripts/commands/reference-inventory.test.ts:22` |
| AC3 | MET | command | `docs/design/harness-surface-governance.md:284`; decision diff empty |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature A37 (R1, R5, R6); `docs/design/harness-surface-governance.md` §4; ADR-051 (`docs/00_ADR.md:499`).
- Depends on 1516. Follow-up: A371. Overlap: G81 task 1512.

### History

- 2026-12-03T23:36:00.608Z todo → wip (system)
- 2026-12-04T00:33:36.372Z wip → testing (system)
- 2026-12-04T00:33:38.662Z testing → done (system)

