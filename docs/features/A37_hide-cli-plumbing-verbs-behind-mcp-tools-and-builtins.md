---
schema_version: 1
id: "A37"
name: "Hide CLI plumbing verbs behind MCP tools and builtins"
status: done
priority: P2
tags: []
created_at: "2026-12-02T23:51:38.028Z"
updated_at: "2026-12-15T06:25:11.686Z"
---

# A37: Hide CLI plumbing verbs behind MCP tools and builtins

## Goal

Make `spur <noun> --help` show only the verbs an operator types, by demoting the workflow- and skill-only plumbing verbs to hidden-but-callable registrations, pointing agent callers at the MCP `sp_*` tool where one exists and at the hidden CLI verb otherwise, and generating the `sp:spur-cli` inventories from the live command tree so hidden-ness has a single source. Intent unchanged from the convergence plan's C1 (docs/plans/2026-12-02-capability-convergence-simplification.md §C1), carried as a follow-up of G81.

## Scope

**In scope**

- Hide the 47 workflow/skill-only plumbing verbs from default help while every one stays registered and callable with unchanged arguments, JSON shapes and exit codes.
- One command-surface snapshot (verb metadata incl. hidden-ness) that both surfacing gates and the reference generator derive from, replacing the hand-maintained hidden lists.
- Correct the "MCP pointers" half: point each caller at the MCP `sp_*` tool where one genuinely exists, otherwise at the still-working hidden CLI verb.
- Generate the inventory regions of `plugins/sp/skills/spur-cli/references/*.md` from commander metadata plus the tool→verb map, leaving hand-owned semantics prose intact.
- Machine-readable tool→verb map source feeding that generation.
- ADR-051 consent recorded as an application row in the surface-governance contract.

**Out of scope**

- Deleting any verb or changing any behaviour: removal waits for the C1-b cleanup release with per-verb caller evidence.
- `spur decision` and C3: excluded until the ts-libs decision release ships.
- Plan C1 step 2 (routing workflow-YAML plumbing calls to engine builtins): a later A37 increment, not this one.
- Deleting hidden verbs: follow-up A371.
- New MCP tools for verbs that have no tool today.
- `docs/help/cmd_*.md` page removal, and any hand-edit of generated reference regions.

## Acceptance Criteria

```gherkin
Feature: Hide CLI plumbing verbs behind MCP tools and builtins

  @core
  Scenario: R1 — The 47 plumbing verbs are hidden from default help and stay callable
    # covers: I0, I1, I5, I7, I8, I17
    Given the verified set of 47 plumbing verbs across task, workflow, history, agent, rule, feature and builder
    When an operator runs spur <noun> --help for each of those nouns
    Then none of the 47 verbs is listed while task gate, task preflight, task batch-plan and workflow progress, summary, cost, profile and eval stay listed
    And every one of the 47 still runs with unchanged arguments, JSON shape and exit code when invoked by name

  @core
  Scenario: R2 — One command-surface snapshot is the single source of hidden-ness
    # covers: I14
    Given the command tree built by the same program builder the dispatcher uses, without a project database
    When the surface snapshot is exported with name, summary, description, flags and hidden for every verb
    Then the cli-surface parity gate and the help-docs parity gate both read hidden-ness from that snapshot
    And neither gate keeps a hardcoded hidden list, and a hidden verb in a fence-format reference is asserted registered and flag-checked

  @core
  Scenario: R3 — A verb hidden in code but absent from the snapshot-driven gates fails the gate
    # covers: I14
    Given a plumbing verb marked hidden whose reference inventory row still claims it is public
    When the surfacing gates run
    Then the gate fails naming the noun, the verb and the reference file
    And the workflow transport test asserts the hidden verb is registered instead of matching it in help text

  @core
  Scenario: R4 — Reference inventories are generated from the snapshot and a tool-to-verb map
    # covers: I10, I13
    Given one machine-readable map from each sp_* MCP tool to the CLI verb it fronts
    When the reference generator runs over plugins/sp/skills/spur-cli/references
    Then only marker-delimited inventory regions are rewritten and hand-owned semantics prose stays byte-identical
    And a second run produces no diff, and a hand edit inside a generated region is reported by the check

  @core
  Scenario: R5 — Agent callers point at a real MCP tool or at the hidden CLI verb
    # covers: I3, I9
    Given workflow and skill prose that calls a plumbing verb
    When the pointers are updated
    Then a caller points at an sp_* tool only when the map lists one for that verb, and at the hidden CLI spelling otherwise
    And no new MCP tool is introduced by this feature

  @core
  Scenario: R6 — The surface change is recorded under ADR-051 and decision verbs are untouched
    # covers: I2, I4, I6, I15
    Given the harness surface-governance contract and the spur decision noun
    When this feature lands
    Then the contract carries an ADR-051 application row naming the hidden verbs and the consent item C1
    And spur decision help, verbs and behaviour are byte-identical to before
```

## Tasks

<!-- AUTO-GENERATED by spur feature refresh -->
| WBS | Task | Status |
| --- | ---- | ------ |
| 1516 | Command-surface snapshot as the single source of hidden-ness for the surfacing gates | done |
| 1517 | Hide the 47 plumbing verbs and repoint agent callers | done |
| 1518 | Tool-to-verb map and generated spur-cli inventory regions | done |
<!-- END AUTO-GENERATED -->

## Notes

## History

- 2026-12-03T00:03:46.403Z moved L1 → A37 (system)
- 2026-12-03T21:32:10.249Z backlog → active (system)
- 2026-12-15T06:25:10.830Z active → verifying (system)
- 2026-12-15T06:25:11.686Z verifying → done (system)

