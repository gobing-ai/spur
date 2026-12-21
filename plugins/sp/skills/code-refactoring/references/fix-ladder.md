# Fix ladder and eligibility

Authority: `docs/design/dev-refactor-command.md` §6–§7 and
`docs/design/workflow-owned-refactor.md` §3–§4. The ladder ranks what may be applied
mechanically versus what needs an operator answer. It reuses the repository severity meaning
(P1 blocker / P2 major — see [finding-schema.md](./finding-schema.md)) so `--fix blockers-first`
keeps the glossary sense.

## Rungs

| Rung | Example | `preservation` | `fix_eligibility` |
| --- | --- | --- | --- |
| Rename / move / dedupe / inline with identical behavior | A3 consolidate, T3 fixture cleanup, ui token normalization | preserving | `auto` |
| Add missing test, contract field, a11y attribute | T4, api additive, ui P3 | preserving | `auto` |
| Remove dead code with zero references | A1 direct removal proven dead | preserving | `auto` only when a reference search finds no caller; else `confirm` |
| Remove a test, endpoint, control, or code path with callers | T1, A1/A2 live, api removal, ui control removal | cutting | `confirm` |
| Change a contract or observable behavior | api breaking, A5–A7 seam moves | breaking | `confirm` (or `suggest` when multi-task) |
| Architectural migration plan | A6–A7, ADR candidates | — | `suggest` |

Hard rules:

- An `auto` fix **never deletes or weakens a test** (no skipped assertions, no loosened
  expectations, no deleted cases).
- `cutting` and `breaking` findings are **never `auto`** and **never below P2**.

## Apply policies (`--fix`)

| Policy | Meaning |
| --- | --- |
| `none` (default) | Write both artifacts on a green baseline, perform no edit; still runs one trusted baseline check (a red baseline writes the report only). |
| `blockers-first` | Apply P1/P2 findings with `fix_eligibility: auto`. |
| `all` | Apply every `auto` finding, then queue every `confirm` finding for the taste gate; `suggest` never applies. |

## Workflow-owned apply, check and rollback (D97)

Deterministic merge, ranking, scope/evidence validation, approval, apply, check, rollback and
report belong to `refactor-pipeline.yaml` and its host service, not the model. The model work items
(`analyze`, `prepare-patch`) only emit proposed findings and scoped scratch proposals; they never
mutate the live tree.

1. **One green baseline first.** The host runs the trusted `checkCommand` before any edit, including
   for `--fix none`. A red baseline is a hard stop: write the report, apply nothing, repair nothing.
2. **Policy selection.** The host decides eligibility from the validated findings and `fixPolicy`;
   `suggest` never applies, and `cutting`/`breaking`/`confirm` findings route to an explicit host
   approval gated on the exact sealed plan digest (headless defers them; a declined answer rejects).
3. **One finding at a time from a sealed plan.** The host revalidates the current tree/scope/check
   identity, applies the exact postimage bytes without staging or committing, and preserves
   pre-existing staged/unstaged edits and earlier applied findings.
4. **Independent trusted check.** One trusted check runs per applied finding (the model `verify`
text is never executed). PASS records `applied` from the host receipt; FAIL reverses **only that
finding's exact owned edit** back to the sealed preimage, verifies bytes/mode/index/tree equal the
pre-attempt snapshot, writes a rollback receipt, and re-runs the trusted check on the restored tree
before recording `reverted`. Never `git checkout -- <file>`, reset or `--hard`; never revert another
finding's work.
5. **Unknown or drift holds.** External drift, a check side-effect that mutates scope/index, or an
interrupted mutation holds as `blocked` with the residual preserved and status kept truthful — never
fabricated `applied`/`reverted`, never replayed.
6. After the finite cursor is exhausted the host writes the validated report from host statuses.

A green `--fix none` run writes both primary artifacts; a red baseline writes the report only
(findings artifact absent). The approval and apply rules above are not model instructions but host
guards, and no model assertion can override them.
