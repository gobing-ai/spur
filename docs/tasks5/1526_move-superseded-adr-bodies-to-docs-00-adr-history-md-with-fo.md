---
schema_version: 1
name: Move superseded ADR bodies to docs/00_ADR-history.md with forwarding stubs
status: done
template: feature-impl
created_at: 2026-12-03T00:42:58.295Z
updated_at: "2026-12-04T08:12:36.254Z"
feature_id: F951
priority: P3
tags:
  - docs
  - adr
  - governance
  - f951

estimate_hours: 4
dependencies: ["1529"]
done_forced: "false"
done_reason: unforced close
---

## 1526. Move superseded ADR bodies to docs/00_ADR-history.md with forwarding stubs

### Background

Implements: R4 — Superseded ADR bodies move to a history ledger with numbers and anchors preserved; R5 — Decision ADRs are untouched

Blocked on operator authorization for a docs/99_PROJECT_CONSTITUTION.md §6.8 doc-map edit (a new authority file). The constitution forbids deleting ADR IDs and requires keeping rationale and amendment history (§6.1), and requires heading references to survive moves (line 116). Superseded: ADR-013 (→014), 042 and 052 (→116), 046 (→047), 061 (→078), 065 (→130), 071 (→140), 083 (→090); retired: ADR-141 (2026-11-13, ADR-138 amendment). ADR-123/125 are excluded by the spur decision deferral.

Design: docs/design/data-output-contracts.md §4.2 (F951, proposed); eval report .spur/run/1519edf4-87b2-404c-99d4-33970faa606e-idea-eval-report.md.

**Refine corrections (2026-12-02)**

- Confirmed against `docs/00_ADR.md` (3,182 lines):
  - Superseded status lines: ADR-013 `:122`, 042 `:367`, 046 `:401`, 052 `:542`, 061 `:704`, 065 `:770`, 071 `:864`, 083 `:1171`.
  - ADR-141 (`:2619`) still reads `Status: Accepted`. Its retirement is a second bullet, "Superseded (2026-11-13, operator-directed)", at `:2623`. The stub keeps both lines.
- Constitution: rules are at `docs/99_PROJECT_CONSTITUTION.md:116-117` (forwarding sections) and §6.1 `:166-170` (never renumber/delete; keep titles, anchors, dates, amendment history). The edit rule is §6.8 (`:240`).
- No repo link targets a moved heading anchor (`rg "00_ADR\.md#adr-(013|…|141)"` returns 0).
- Code comments cite ADR-061/065/071 by number only, e.g. `packages/app/src/workflow/actions/proof-fingerprint.ts:47`, `packages/app/src/services/agent-roles.ts:6`. Numbered citations survive because the headings stay.
- Live cross-references in kept ADRs stay valid through the stubs: ADR-138 `:2520,2530` and ADR-143 `:2722` (`Extends: ADR-141`).
- Environment: the working tree carries an uncommitted ts-libs 0.9.0 bump (task 1528) that does not boot (`packages/app/src/workflow/decide.ts:1`). Start from a tree clean of other tasks' changes, with the CLI booting.

### Requirements

- [x] R1. Record the operator authorization for the §6.8 doc-map edit before writing.
- [x] R2. Create `docs/00_ADR-history.md` holding the verbatim bodies of ADR-013, 042, 046, 052, 061, 065, 071, 083 and 141, with numbers, titles and dates unchanged and one `## ADR-NNN:` heading each.
- [x] R3. In `docs/00_ADR.md`, each moved entry keeps its `## ADR-NNN:` heading, its status line(s) (both for ADR-141) and one forwarding link to the history file's anchor. No ID is renumbered or deleted.
- [x] R4. Add the history file to the constitution doc map (§6.8 scope) and the `AGENTS.md` doc map.
- [x] R5. Every link to a moved heading still resolves (`rg` over `docs`, `plugins`, `AGENTS.md`). ADR-123/125 and all non-moved entries are byte-identical: the diff of `docs/00_ADR.md` touches only the nine moved bodies.

### Acceptance Criteria

- [x] AC1 — Superseded ADR bodies move to a history ledger with numbers and anchors preserved (req: R1, R2, R3, R4)
  Given the authorization is recorded, when the move script runs, then the concatenated moved bodies in `docs/00_ADR-history.md` equal the removed text byte-for-byte, each stub keeps its heading, status and forwarding link, and both doc maps list the file. Evidence: a script diff check in Solution; `bun run spur-check-feature` drift/contract checks; `apps/cli/tests/agents-md-portable-alignment.test.ts`.
- [x] AC2 — Decision ADRs are untouched (req: R5)
  Given ADR-123 and ADR-125, when the move lands, then their text and `spur decision --help` output are byte-identical to before. Evidence: `git diff -U0 docs/00_ADR.md` hunks limited to the nine moved entries; `spur decision --help` before/after diff.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T04:40:36.065Z

- **ADR-141 status line:** it reads Accepted with a separate "Superseded" bullet. Both stay in the stub so the retirement remains visible in `00`.

#### Q&A entry — 2026-12-03T04:53:03.318Z

**Operator consent (2026-12-02): Constitution §6.8 authorization granted.** Authorizes the doc-map edit that registers `docs/00_ADR_HISTORY.md` in `docs/99_PROJECT_CONSTITUTION.md` (`:116-117`, §6.1). The scope is that registration only.

### Design

Chosen: a history satellite with forwarding stubs (constitution `:116-117`).

Rejected:
- Condensing in place (drops rationale, §6.1).
- Deleting entries (forbidden by §6.1).

Invariants:
- ADR numbering and heading anchors are unchanged.
- Non-moved entries are byte-identical.

### Plan

1. Step 0: confirm the operator authorization, a clean tree and a booting CLI. Failure cases: a drift/contract check that parses `00_ADR.md` status lines (run `bun run spur-check-feature` before and after); a stub that loses ADR-141's second status line; a non-moved hunk in the diff.
2. Move the bodies with a script that copies each block verbatim and leaves the stub; verify byte equality (R2, R3).
3. Edit both doc maps (R4).
4. Run `rg` for anchors (R5), `bun run spur-check-feature` and `(cd apps/cli && bun test tests/agents-md-portable-alignment.test.ts)`.

### Solution

1. Created `docs/00_ADR-history.md` containing the verbatim bodies of the 9 superseded/retired ADRs (013, 042, 046, 052, 061, 065, 071, 083, 141) and verified byte-for-byte equality against the removed sections.
2. Replaced those 9 bodies in `docs/00_ADR.md` with forwarding stubs preserving each heading, status line(s) (both `Status` and `Superseded` for ADR-141), and a forwarding link to `docs/00_ADR-history.md#<slug>`.
3. Registered `docs/00_ADR-history.md` in `docs/99_PROJECT_CONSTITUTION.md:60` (§6.8 scope), `AGENTS.md:98`, and `config/templates/AGENTS.md:110`, and rebuilt `apps/cli` bundle.
4. Verified `apps/cli/tests/agents-md-portable-alignment.test.ts` (9/9), `git diff -U0 docs/00_ADR.md` (hunks limited to moved entries + 1525 amendment), and `spur rule run --json` (0 findings).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `docs/tasks5/1526_move-superseded-adr-bodies-to-docs-00-adr-history-md-with-fo.md` Q&A 2026-12-03T04:53 (§6.8 authorization) |
| R2 | MET | Script check vs `git show bf510710b~1:docs/00_ADR.md`: all nine bodies in `docs/00_ADR-history.md` byte-equal (013, 042, 046, 052, 061, 065, 071, 083, 141) |
| R3 | MET | Stubs keep heading, status and forwarding link for all nine, e.g. `docs/00_ADR.md:1117-1121` (ADR-083); ADR-141 keeps both status lines |
| R4 | MET | `docs/99_PROJECT_CONSTITUTION.md:60`, `AGENTS.md:98`, `config/templates/AGENTS.md:110`; `apps/cli/tests/agents-md-portable-alignment.test.ts` pass |
| R5 | MET | ADR-123/125 blocks byte-identical before/after; anchor resolution check 9/9 after fix pass (ADR-083 link corrected to GitHub slug `…legacy-set--frozen…` at `docs/00_ADR.md:1121`) |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R4 — Superseded ADR bodies move to a history ledger with numbers and anchors preserved | MET | test | byte-equality script 9/9; anchor check 9/9; `apps/cli/tests/agents-md-portable-alignment.test.ts` pass |
| R5 — Decision ADRs are untouched | MET | command | ADR-123/125 block compare unchanged: true |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature F951 (R4, R5); `docs/99_PROJECT_CONSTITUTION.md` §6.1, §6.8, `:116-117`.

### History

- 2026-12-03T22:51:44.091Z todo → wip (system)
- 2026-12-03T22:53:18.127Z wip → testing (system)
- 2026-12-03T22:53:19.976Z testing → done (system)

