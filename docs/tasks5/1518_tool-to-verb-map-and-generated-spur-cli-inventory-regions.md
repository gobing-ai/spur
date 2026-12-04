---
schema_version: 1
name: Tool-to-verb map and generated spur-cli inventory regions
status: done
template: feature-impl
created_at: 2026-12-03T00:29:30.302Z
updated_at: "2026-12-04T06:34:39.694Z"
feature_id: A37
priority: P3
tags:
  - cli
  - docs
  - mcp
  - a37

dependencies: ["1516"]
estimate_hours: 8
done_forced: "false"
done_reason: unforced close
---

## 1518. Tool-to-verb map and generated spur-cli inventory regions

### Background

Implements: R4 — Reference inventories are generated from the snapshot and a tool-to-verb map

plugins/sp/mcp-tools.yaml:1-11 holds one extension tool; the 41 builtin sp_* names are a name-only list (packages/app/src/services/mcp-builtin-tools.ts:9-56) and the tool-to-verb map lives only in prose (plugins/sp/skills/spur-cli/references/mcp-tools.md). The spur-cli skill is 6,449 lines; only the inventory-shaped part is derivable.

Design: docs/design/harness-surface-governance.md §4 (A37 row, proposed, pending consent C1); eval report .spur/run/d08b4955-f1ac-44eb-a96b-53aea806a9fb-idea-eval-report.md.

**Refine corrections (2026-12-02)**

- Confirmed:
  - `plugins/sp/mcp-tools.yaml` is 11 lines with one extension tool (`plugin_smoke`).
  - `packages/app/src/services/mcp-builtin-tools.ts:9-56` holds 41 `sp_*` names.
  - `mcp-tools.md` has 41 tool rows.
  - The spur-cli skill tree totals 6,449 lines.
  - No `generated:inventory` markers exist yet.
- R1 corrected. `mcp-builtin-tools.ts` has no descriptors: it exports `MCP_BUILTIN_TOOL_NAMES: readonly string[]`. The server descriptors are `TOOL_DESCRIPTORS` in `apps/server/src/modules/mcp/index.ts:86`.
  - Changing the array's element type would break its consumers: `mcp-workflow-tools.ts:263,295`, `mcp-manifest-tools.ts:280`, `packages/app/src/index.ts:784` and three server tests.
  - The map is therefore a sibling `MCP_BUILTIN_TOOL_VERBS` record in the same file, keyed by tool name.
- R5 corrected. The repo-wide pass is `spur-check-feature` → `self exec check-feature`, whose step list is the `check-feature` action in `.spur/config.yaml:179-191`. Wiring means a package.json script plus one step in that list. Both files are tracked, and `package.json` is currently dirty from the concurrent 1528 bump, so wiring happens at implementation time on a clean tree.
- Generator placement: a `scripts/commands/<name>.ts` module registered in the `scripts/spur-dev.ts` dispatcher. This is the existing pattern (`script-contract-check`, `validate-commands`) and fits the ADR-130 source-generator class.
- Depends on 1516's `commandSurface()` export for the snapshot.

### Requirements

- [x] R1. Add `MCP_BUILTIN_TOOL_VERBS: Readonly<Record<string, string | null>>` to `packages/app/src/services/mcp-builtin-tools.ts`. It maps each builtin tool name to its CLI verb (`'<noun> <verb>'`), or to `null` when the tool has no verb equivalent. A test asserts that its keys equal `MCP_BUILTIN_TOOL_NAMES` and that every non-null verb resolves in the 1516 command-surface snapshot. `MCP_BUILTIN_TOOL_NAMES` keeps its type.
- [x] R2. Add `scripts/commands/reference-inventory.ts`, registered in `scripts/spur-dev.ts`. It rewrites only the regions between `<!-- generated:inventory:<id> -->` and `<!-- /generated:inventory:<id> -->` in spur-cli references, using the snapshot plus the map.
- [x] R3. `--check` exits nonzero on drift or on a hand edit inside a generated region, naming the file and region. A second write run produces no diff.
- [x] R4. Convert the `mcp-tools.md` tool table and the per-noun verb inventory tables into generated regions. Hand-owned prose outside the regions stays byte-identical.
- [x] R5. Add a `reference-inventory-check` script to `package.json` and a matching step to the `check-feature` action in `.spur/config.yaml`.

### Acceptance Criteria

- [x] AC1 — Reference inventories are generated from the snapshot and a tool-to-verb map (req: R1, R2, R3, R4, R5)
  Given the converted references, when `bun scripts/spur-dev.ts reference-inventory` runs twice, then the second run leaves `git diff` empty and `git diff` outside generated regions is empty. When a row inside a region is hand-edited, or a map verb names an unregistered verb, then `--check` exits nonzero naming the file/region or the tool. `bun run spur-check-feature` includes the check. Test: `scripts/commands/reference-inventory.test.ts` (drift, hand edit, missing end marker, idempotence) and `packages/app/tests/services/mcp-builtin-tools.test.ts` (map keys and verb resolution).

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T04:31:49.150Z

- **Where does the tool→verb map live?** In a sibling record in `mcp-builtin-tools.ts`. The name list stays a `string[]`, so none of its consumers change. Rejected: retyping it into descriptors, and moving it into `plugins/sp/mcp-tools.yaml`, which is the plugin extension manifest and does not hold builtins.
- **Full-file generation?** Rejected. Lifecycle rules and exit semantics carry no metadata.
- **package.json / .spur/config.yaml edits:** in scope at implementation time on a clean tree. They were not touched during refine because `package.json` carries 1528's concurrent changes.

### Design

Chosen: one machine-readable map beside the tool names, plus a region-scoped generator.

- Inputs: `commandSurface(buildProgram(...))` (from 1516, which excludes nothing and carries `hidden`) and `MCP_BUILTIN_TOOL_VERBS`.
- Output: only the marked regions change. Each region id selects a renderer (`mcp-tools`, `noun:<name>`). Hidden verbs render with the `*Plumbing (hidden).*` marker, which keeps them in step with 1516's parity gate.
- The generator imports the CLI program the same way `plugins/sp/tests/helpers/cli-surface-capture.ts` does, so there is one boot.

Rejected:
- Retyping `MCP_BUILTIN_TOOL_NAMES`: five-plus consumers churn for no gain.
- Adding `cliVerb` to the server `TOOL_DESCRIPTORS`: scripts would then depend on `apps/server` internals.
- Full-file generation.

### Plan

1. Step 0: confirm 1516 is done, the tree is clean and the CLI boots. Write the failure cases as tests first: unknown verb in the map, hand edit in a region, missing end marker, idempotence.
2. Add `MCP_BUILTIN_TOOL_VERBS` and extend `mcp-builtin-tools.test.ts` (R1).
3. Write `scripts/commands/reference-inventory.ts` with `--check`; register it in `scripts/spur-dev.ts` (R2, R3).
4. Insert the markers into `mcp-tools.md` and the per-noun inventory tables, then regenerate; confirm the diff outside regions is empty (R4).
5. Wire the `package.json` script and the `.spur/config.yaml` check-feature step (R5).
6. Run the generator twice, run `--check`, `(cd scripts && bun test commands/reference-inventory.test.ts)`, `(cd packages/app && bun test tests/services/mcp-builtin-tools.test.ts)`, then `bun run spur-check`.

### Solution

1. Added `MCP_BUILTIN_TOOL_VERBS` in `packages/app/src/services/mcp-builtin-tools.ts:58-100` mapping all 41 built-in `sp_*` tools to `<noun> <verb>` (`null` for `sp_self_actions`), re-exported from `packages/app/src/index.ts:796`, and extended `packages/app/tests/services/mcp-builtin-tools.test.ts:15-22` (`2/2` pass).
2. Added `scripts/commands/reference-inventory.ts` and registered `reference-inventory` in `scripts/spur-dev.ts` (`--check` fails on missing end marker or drift/hand-edit inside `<!-- generated:inventory:<id> -->` regions; write mode is idempotent and leaves outer prose untouched), with `scripts/commands/reference-inventory.test.ts` (`2/2` pass).
3. Wrapped `plugins/sp/skills/spur-cli/references/mcp-tools.md` (`mcp-tools`) and the 9 table-format noun references (`tasks.md`, `features.md`, `builder.md`, `agent.md`, `message.md`, `self.md`, `history.md`, `projects.md`, `decision.md`) in generated inventory markers and regenerated; updated `plugins/sp/tests/mcp-tool-map-parity.test.ts:56` and `cli-surface-parity.test.ts:106` for `sp_self_actions` (`143/143` pass).
4. Wired `reference-inventory-check` into `package.json:96` and `.spur/config.yaml:176,188` (`check-feature`).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/src/services/mcp-builtin-tools.ts:62`, `packages/app/src/index.ts:736`, `packages/app/tests/services/mcp-builtin-tools.test.ts:14-16`, `scripts/commands/reference-inventory.test.ts:22` (non-null verbs resolve in commandSurface) |
| R2 | MET | `scripts/commands/reference-inventory.ts:108` (region-scoped rewrite), `scripts/spur-dev.ts:74` |
| R3 | MET | `scripts/commands/reference-inventory.ts:141` (verify fix: key-set, not count), `scripts/commands/reference-inventory.ts:56` (unknown map verb names tool), `scripts/commands/reference-inventory.test.ts:33` (new negative test; fails without fix), `scripts/commands/reference-inventory.test.ts:56` (drift, hand edit, missing end marker, idempotence) |
| R4 | MET | `plugins/sp/skills/spur-cli/references/mcp-tools.md:13-57`, `plugins/sp/skills/spur-cli/references/tasks.md:82-109`; 10 regions/14 files `--check` PASS; second write run left `git status` clean |
| R5 | MET | `package.json:96`, `.spur/config.yaml:176`, `.spur/config.yaml:188` |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `scripts/commands/reference-inventory.test.ts:33`, `scripts/commands/reference-inventory.test.ts:56`, `packages/app/tests/services/mcp-builtin-tools.test.ts:14` — 3/3 + 2/2 pass; `bun scripts/spur-dev.ts reference-inventory --check` exit 0 |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature A37 (R4); `docs/design/harness-surface-governance.md` §4; ADR-130 (script placement).
- Depends on 1516.
- Code: `packages/app/src/services/mcp-builtin-tools.ts`, `apps/server/src/modules/mcp/index.ts:86`, `plugins/sp/skills/spur-cli/references/mcp-tools.md`, `scripts/spur-dev.ts`, `.spur/config.yaml:179-191`.

### History

- 2026-12-03T23:46:39.298Z todo → wip (system)
- 2026-12-04T00:37:09.145Z wip → testing (system)
- 2026-12-04T00:37:10.810Z testing → done (system)

