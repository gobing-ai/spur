---
schema_version: 1
name: Close the ADR-091 envelope window and freeze the envelope verb set
status: done
template: feature-impl
created_at: 2026-12-03T00:42:58.292Z
updated_at: "2026-12-04T08:12:35.868Z"
feature_id: F951
priority: P3
tags:
  - cli
  - contract
  - adr
  - f951

estimate_hours: 3
dependencies: ["1529"]
done_forced: "false"
done_reason: unforced close
---

## 1525. Close the ADR-091 envelope window and freeze the envelope verb set

### Background

Implements: R1 — ADR-091's migration window is closed by a dated amendment; R2 — Raw JSON output is unchanged; R3 — A new verb that declares --json-envelope fails the inventory guard

Blocked on consent JE (plan docs/plans/2026-12-02-capability-convergence-simplification.md). ADR-091 (docs/00_ADR.md:1416) leaves default flipping open after a migration window; the verb count declaring SHARED_OPTIONS.jsonEnvelope grew 66 to 98 (apps/cli/tests/json-envelope-inventory.test.ts:274-300). Raw byte-identity is pinned by packages/app/tests/fixtures/json-raw-baseline.json.

Design: docs/design/data-output-contracts.md §4.2 (F951, proposed); eval report .spur/run/1519edf4-87b2-404c-99d4-33970faa606e-idea-eval-report.md.

**Refine corrections (2026-12-02)**

- The count is stale. The census test asserts `toBe(104)` (`apps/cli/tests/json-envelope-inventory.test.ts:274-305`, assertion at `:303`), not 98. The satellite's "66 to 98" (`docs/design/data-output-contracts.md:299`) is corrected with the amendment. The frozen set is captured from the tree at step 0, not from either number.
- Heading defects in the satellite:
  - It has two `### 4.2` headings (citation convention at `:274`, envelope window at `:295`).
  - `docs/04_DESIGN.md:331` links the first by anchor, and nothing links the second, so the F951 section is renumbered to `### 4.3`.
  - The §4.1 heading is linked by anchor from `docs/04_DESIGN.md:327`. Its text stays byte-unchanged; only the "doubles as the migration ledger" paragraph (`:93-96`) changes.
- Confirmed:
  - ADR-091 is at `docs/00_ADR.md:1416`, and "after a documented migration window" is at `:1431`.
  - `KEPT_RAW` is at `:23`, mirrored in `docs/04_DESIGN.md` §4.1.
  - The baseline fixture and `json-envelope-adoption.test.ts` exist.
- Cross-task: G81 1512 (retires `agent join/leave`) and 1517 (hides plumbing verbs) can shrink the set; shrinking is allowed. Whichever lands second updates `ENVELOPE_VERBS`.
- Environment: the working tree carries an uncommitted ts-libs 0.9.0 bump (task 1528) that does not boot (`packages/app/src/workflow/decide.ts:1`). Start from a tree clean of other tasks' changes, with the CLI booting.

### Requirements

- [x] R1. Record consent JE before editing ADR-091.
- [x] R2. Append a dated amendment to ADR-091 stating:
  - raw `--json` is the permanent default;
  - `--json-envelope` and `SPUR_JSON_ENVELOPE=1` keep working where declared today;
  - MCP `sp_*` tools are the typed agent interface;
  - new verbs do not declare the flag.
- [x] R3. In `apps/cli/tests/json-envelope-inventory.test.ts`, replace `expect(advertising.length).toBe(104)` and its count-history comment with a frozen `ENVELOPE_VERBS` set equality check:
  - A declaring verb outside the set fails, naming the noun, the verb and "ADR-091 amendment".
  - A set entry with no declaring verb fails as stale, so the set can only shrink by edit.
- [x] R4. In `docs/design/data-output-contracts.md`:
  - §4.1 drops the migration-ledger paragraph; its heading stays unchanged.
  - The F951 section becomes `### 4.3`, with status implemented and the count corrected.
- [x] R5. Behaviour is unchanged:
  - `packages/app/tests/services/json-envelope-adoption.test.ts` and the raw baseline stay green, unchanged.
  - No verb loses `--json-envelope`.
  - `spur decision` verbs are untouched.

### Acceptance Criteria

- [x] AC1 — ADR-091's migration window is closed by a dated amendment (req: R1, R2, R4)
  Given consent JE is recorded, when the amendment lands, then ADR-091 carries a dated amendment naming the raw default, opt-in envelope and MCP interface, and §4.1 no longer calls itself a migration ledger. Evidence: the `docs/00_ADR.md` and `docs/design/data-output-contracts.md` diff; `bun run spur-check-feature` drift checks.
- [x] AC2 — Raw JSON output is unchanged (req: R5)
  Given the raw baseline fixture, when the change lands, then every pinned verb's raw output is byte-identical and envelope verbs still emit the envelope. Tests: `packages/app/tests/services/json-envelope-adoption.test.ts`.
- [x] AC3 — A new verb that declares --json-envelope fails the inventory guard (req: R3)
  Given `ENVELOPE_VERBS`, when a fixture verb block outside the set includes `SHARED_OPTIONS.jsonEnvelope`, then the test fails with the noun, the verb and the amendment pointer; a stale set entry also fails. Tests: `apps/cli/tests/json-envelope-inventory.test.ts`.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T04:40:33.027Z

- **Renumbering §4.2 → §4.3:** no inbound anchor targets the F951 section (checked with `rg "data-output-contracts.md#4"`), so the rename breaks nothing.

#### Q&A entry — 2026-12-03T04:53:03.016Z

**Operator consent (2026-12-02): JE granted.** Freeze the envelope verb set and close the ADR-091 window without breaking callers (plan §5). The block on JE is lifted.

### Design

Chosen: amend ADR-091 and freeze the declaring set in the existing inventory test.

Rejected:
- Flipping the default (breaking).
- Removing the flag from existing verbs (breaks opt-in consumers).

Invariants:
- Raw output bytes and exit codes are unchanged.
- The §4.1 heading anchor is unchanged.

### Plan

1. Step 0: confirm consent JE, a clean tree and a booting CLI. Failure cases: a new verb with the flag passes today (count only); a removed verb leaves a stale set entry; `KEPT_RAW` drifts from the set.
2. Capture the declaring set from `collectVerbBlocks()` as `ENVELOPE_VERBS` (R3).
3. Write the ADR-091 amendment and the satellite edits (R2, R4).
4. Run `(cd apps/cli && bun test tests/json-envelope-inventory.test.ts)` and `(cd packages/app && bun test tests/services/json-envelope-adoption.test.ts)`, then `bun run spur-check`.

### Solution

1. Appended the dated 2026-12-03 amendment to `docs/00_ADR.md:1438-1441` (ADR-091) closing the migration window: raw `--json` is the permanent default, `--json-envelope` / `SPUR_JSON_ENVELOPE=1` remain supported where declared, MCP `sp_*` tools are the typed agent interface, and new verbs do not declare `--json-envelope`.
2. Updated `docs/design/data-output-contracts.md:93-95` (§4.1 drops the migration-ledger sentence while preserving the heading anchor) and `docs/design/data-output-contracts.md:293-300` (renumbered F951 section to `### 4.3`, status `implemented`, corrected count history).
3. Replaced the growing count assertion in `apps/cli/tests/json-envelope-inventory.test.ts:274-409` with the frozen 103-verb `ENVELOPE_VERBS` set and `checkFrozenEnvelopeVerbs` guard (plus AC3 negative/stale tests).
4. Verified `apps/cli/tests/json-envelope-inventory.test.ts` (7/7) and `packages/app/tests/services/json-envelope-adoption.test.ts` (25/25).

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `docs/tasks5/1525_close-the-adr-091-envelope-window-and-freeze-the-envelope-ve.md` Q&A 2026-12-03T04:53 (consent JE) |
| R2 | MET | `docs/00_ADR.md:1371-1374` (Amendment 2026-12-03, ADR-091: raw default, opt-in envelope, MCP `sp_*`, no new verbs) |
| R3 | MET | `apps/cli/tests/json-envelope-inventory.test.ts:274` (`ENVELOPE_VERBS`), `:376-390` (`checkFrozenEnvelopeVerbs` unexpected + stale), `:397` AC3 test; pass |
| R4 | MET | `docs/design/data-output-contracts.md:89` (§4.1 heading unchanged, ledger paragraph gone), `:293` (`### 4.3`, implemented) |
| R5 | MET | `packages/app/tests/services/json-envelope-adoption.test.ts` pass; baseline fixture untouched by bf510710b |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R1 — ADR-091's migration window is closed by a dated amendment | MET | command | `docs/00_ADR.md:1371`; `spur rule run --json` 0 findings |
| R2 — Raw JSON output is unchanged | MET | test | `packages/app/tests/services/json-envelope-adoption.test.ts` pass |
| R3 — A new verb that declares --json-envelope fails the inventory guard | MET | test | `apps/cli/tests/json-envelope-inventory.test.ts:397` pass |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- Feature F951 (R1–R3); ADR-091; `docs/design/data-output-contracts.md` §4.1, §4.2 (F951 section).
- Related: G81 1512/1517 (shrink the set).

### History

- 2026-12-03T22:40:45.135Z todo → wip (system)
- 2026-12-03T22:48:33.890Z wip → testing (system)
- 2026-12-03T22:48:36.008Z testing → done (system)

