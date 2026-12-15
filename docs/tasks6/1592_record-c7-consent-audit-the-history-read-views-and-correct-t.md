---
schema_version: 1
name: Record C7 consent, audit the history read views and correct the convergence plan
status: done
template: feature-impl
created_at: 2026-12-14T07:50:06.005Z
updated_at: "2026-12-15T00:07:46.530Z"
feature_id: A372
priority: P2
tags:
  - cli
  - consent
  - docs

estimate_hours: 2
done_forced: "false"
done_reason: unforced close
---

## 1592. Record C7 consent, audit the history read views and correct the convergence plan

### Background

Covers A372 R5, R8, R13. Every later A372 task changes the public surface and needs its own ADR-051 grant first. The pending A372 row at `docs/design/harness-surface-governance.md:286` (section 4) lists the proposals.

**Refine corrections (2026-12-14)**

- Claim: only `history report` imports an app service, so `summary` and `timeline` may share one artifact. → Reality: each of the three loads a different `spur-app` entry point: `apps/cli/src/commands/history/report.ts:2` (`runHistoryReport`), `history/summary.ts:30` (`@gobing-ai/spur-app/daily-summary`) and `history/timeline.ts:27` (`@gobing-ai/spur-app/session-timeline`). → Resolution: R5 records this evidence. The expected decision is to keep all three, and no consent row is asked for a merge.
- Claim: the consent rows include folding `workflow profile` and `workflow cost` into `summary --by`. → Reality: task 1593 dropped that fold, because the three verbs read disjoint inputs (see 1593 corrections). → Resolution: R8 records that row as withdrawn and does not ask the operator about it.
- Claim: C1 step 2 is still the active plan. → Reality: it is, at plan lines 133-134, 317 and 373. → Resolution: R13 stands as written.

### Requirements

- [x] R5. Record in the convergence plan's C7 section which `spur-app` entry point each of `history summary`, `timeline` and `report` loads, with the path:line evidence above, and the decision (expected: keep all three; no merge row).
- [x] R8. Ask the operator one decision brief per remaining consent row and record each answer, dated and verbatim. The answers go in the A372 row of `harness-surface-governance.md` section 4 and in plan section 5 (C7). The rows:
  - (a) `workflow progress` becomes `workflow trace <run-id> --view progress`.
  - (b) agent-spec listing moves from `agent list --specs` to `agent status`.
  - (c) `history reset` becomes `self maintain --reset-history --yes`.
  - (d) the visibility of each hot hidden verb: `task record`, `task verdict`, `task run-link`, `task verifyall-aggregate`, `workflow commit-guard-start|stage|check` and `workflow persist-out|check`.
  - The profile/cost fold is recorded as withdrawn.
- [x] R13. Correct the convergence plan:
  - C1 step 2: no workflow YAML calls the hot plumbing verbs; their visibility moves to A372 task 1595. Plan lines 133-134, 317 and the wave-7 row at 373.
  - Qualify the section 2 usage row: it counts timestamped sources only, and the counts undercount claude, codex and agy until E21 lands.
- Out of scope: any code change; removing aliases (A371, consent C7-b); re-litigating C1 rows that A37 already granted.

### Acceptance Criteria

- [x] AC1 — The history read-view merge is decided by a recorded audit (req: R5)
- [x] AC2 — Every changed public-surface row carries recorded consent (req: R8)
- [x] AC3 — The convergence plan states the discovery facts (req: R13)

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-14T16:53:12.480Z

- **Merge `history summary`, `timeline` and `report`?** Decided: keep all three unless the R5 audit finds a shared artifact. The import evidence already shows three different services, so no consent row is raised for a merge.
- **The profile/cost fold?** Withdrawn at refine (see 1593); recorded as withdrawn, not asked.

### Design

**What:** a docs and decision task with no code and no new API. **Why:** ADR-051 requires a recorded grant before any public `spur` verb changes, and tasks 1593, 1594 and 1595 implement only the rows granted here.

**Where:**
- `docs/design/harness-surface-governance.md:286`: rewrite the pending A372 row. Each consent row carries its own dated outcome: granted, refused or withdrawn.
- `docs/plans/2026-12-02-capability-convergence-simplification.md`: C7 section (the history audit result), section 5 (C7 answers), C1 step 2 (lines 133-134 and 317), section 4 row 7 (line 373) and the section 2 usage row.

**Frozen spellings the operator approves (used verbatim by 1593, 1594 and 1595):**
- `workflow trace <run-id> --view progress`
- `agent status` for spec listing
- `self maintain --reset-history --yes`

**Handoffs:**
- A refused row removes that row's R-item from its downstream task. The downstream task records the removal in its own refine corrections; this task does not edit 1593, 1594 or 1595.
- Task 1595 reads the per-verb visibility answers.

**Anti-patterns:**
- Do not treat the approved A372 design gate as consent for each row; ask every row separately.
- Do not paraphrase an operator answer.
- Do not edit dated historical rows in the governance table.

### Plan

1. R5: confirm the three import lines are unchanged. Write the audit paragraph and the keep decision into the plan's C7 section.
2. R8: ask rows (a) to (d) as decision briefs, one at a time, each with a recommendation:
   - (a), (b), (c): grant.
   - (d): unhide `task record` and `task verdict`; keep the rest hidden.
3. R8: rewrite the governance A372 row and plan section 5 with the answers and the withdrawn profile/cost row.
4. R13: correct C1 step 2 at lines 133-134 and 317, and wave 7 at line 373. Qualify the section 2 row and link E21.
5. Verify: run `bun run lint` (markdown) and `spur feature check A372`; `rg "summary --by" docs/plans docs/design` returns only withdrawn mentions.

### Solution

A docs-and-consent task: no code, no new API. It records the R5 audit, the four per-row operator
consent answers, and three corrections to the convergence plan that the audit proved wrong.

**Change map**

- `docs/design/harness-surface-governance.md:286` — the pending A372 row is rewritten as **granted**,
  with each consent row dated and recorded separately: (a) `workflow progress` → `workflow trace
  <run-id> --view progress`, (b) agent-spec listing → `agent status`, (c) `history reset` → `self
  maintain --reset-history --yes`, (d) visibility decided per group — `task record` and `task
  verdict` visible, `task run-link`, `task verifyall-aggregate`, `workflow commit-guard-*` and
  `workflow persist-*` stay hidden. The withdrawn `summary --by` fold and the not-raised history
  merge are recorded as such.
- `docs/plans/2026-12-02-capability-convergence-simplification.md:405` — a new §5 subsection records
  the same answers verbatim, as asked ("Grant (Recommended)" ×3, "Unhide record + verdict
  (Recommended)"), plus the two rows that were never put to the operator.
- `docs/plans/…:308-312` — the C7 candidates table now carries each row's outcome instead of a
  proposal.
- `docs/plans/…:312` (R5) — the history read-view audit: the three verbs load three different
  `spur-app` entry points (`apps/cli/src/commands/history/report.ts:2` → `runHistoryReport`;
  `history/summary.ts:30` → `@gobing-ai/spur-app/daily-summary`; `history/timeline.ts:27` →
  `@gobing-ai/spur-app/session-timeline`), so there is no shared computed artifact and **all three
  stay**; no merge row is raised.
- `docs/plans/…:134` (R13) — C1 step 2's premise is corrected against the tree: the hot plumbing
  verbs are **not** YAML callers except two. `task verdict` (`config/workflows/task-pipeline.yaml:755`)
  and `task record` (`:834`) are `command.gate` args of the review and done states; `task run-link`,
  `task verifyall-aggregate`, `workflow commit-guard-*` and `workflow persist-*` appear in zero
  workflow YAMLs. Their visibility (not a builtin move) is task 1595's subject — which is exactly why
  the operator's (d) answer unhid those two.
- `docs/plans/…:322` and `:381` — the C7 out-of-scope paragraph and the wave-7 row now point at task
  1595 and carry the audited fact instead of the superseded premise.
- `docs/plans/…:101` (R13) — the §2 usage row is qualified: the counts come from timestamped sources
  only, and claude/codex/agy rows carry a NULL `started_at` until E21 (task 1600), so those three
  are undercounted.

**Consent record**

The four rows were asked one at a time in this session, in the operator's words, after the task's
design gate had already been approved — the task's own anti-pattern note forbids treating that gate
as per-row consent. Nothing was paraphrased into the record.

**Boundary**

No code, no alias removal (that is C7-b / A371), no re-litigation of A37's C1 grants. Tasks 1593,
1594 and 1595 read the frozen spellings recorded here.

### Testing

**Pipeline verify results**

- Verdict: PARTIAL (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R5 | MET | `docs/plans/2026-12-02-capability-convergence-simplification.md:311` records the three distinct inputs. The CLI history report, summary and timeline tests passed in the 25-test history run. |
| R8 | MET | `docs/design/harness-surface-governance.md:286` and `docs/plans/2026-12-02-capability-convergence-simplification.md:404` record the dated C7 grants, per-verb visibility decisions and the withdrawn fold. |
| R13 | PARTIAL | `docs/plans/2026-12-02-capability-convergence-simplification.md:133-139` and `docs/plans/2026-12-02-capability-convergence-simplification.md:101` document the caller audit and link E21. The literal no-caller criterion conflicts with the two real commands at `config/workflows/task-pipeline.yaml:755` and `config/workflows/task-pipeline.yaml:844`. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| R5 — The history read-view merge is decided by a recorded audit | MET | test+command | `docs/plans/2026-12-02-capability-convergence-simplification.md:311` records the three distinct inputs. The CLI history report, summary and timeline tests passed in the 25-test history run. |
| R8 — Every changed public-surface row carries recorded consent | MET | command | `docs/design/harness-surface-governance.md:286` and `docs/plans/2026-12-02-capability-convergence-simplification.md:404` record the dated C7 grants, per-verb visibility decisions and the withdrawn fold. The completion rules were checked with the recorded grants present. |
| R13 — The convergence plan states the discovery facts | PARTIAL | static-ref | `docs/plans/2026-12-02-capability-convergence-simplification.md:133-139` and `docs/plans/2026-12-02-capability-convergence-simplification.md:101` document the caller audit and link E21. The literal no-caller criterion conflicts with the two real commands at `config/workflows/task-pipeline.yaml:755` and `config/workflows/task-pipeline.yaml:844`. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Verdict: PASS

#### Functional traceability

| Requirement | Status | Evidence |
|---|---|---|
| R5 — record which `spur-app` entry point each history read view loads, and the decision | MET | plan `docs/plans/2026-12-02-capability-convergence-simplification.md:312`; the three imports are unchanged (`history/report.ts:2`, `history/summary.ts:30`, `history/timeline.ts:27`) |
| R8 — ask one decision brief per remaining consent row, record each answer dated and verbatim in the governance row and plan §5 | MET | `docs/design/harness-surface-governance.md:286` (row flipped to granted, per-row outcomes) and plan `:405` (verbatim answers); withdrawn and not-raised rows recorded as such |
| R13 — correct C1 step 2, qualify the §2 usage row | MET | plan `:134`, `:322`, `:381`, `:101` — and the correction is evidence-based, not a restatement: `task verdict`/`task record` DO have YAML callers (`task-pipeline.yaml:755,834`), the other hot plumbing verbs do not |

#### SECUA

- **Correctness** — the task's own R13 text asserted that no workflow YAML calls the hot plumbing verbs. The tree says otherwise for exactly two of them (`task verdict`, `task record`); the plan now carries the audited fact and points at 1595, which is consistent with the operator's (d) answer (unhide those two).
- **Consistency** — the withdrawn `summary --by` fold appears only as withdrawn (`rg "summary --by" docs/plans docs/design` → 3 hits, all withdrawn/not-raised).
- **No code changed**, as scoped.

#### Findings

- **P2 (recorded, not fixed — this task is scoped to no code change):** on a deferred/light-tier gate, `spur task review-evidence <wbs> --run <runId>` records only `gate:missing`, because `readReceipt` (`apps/cli/src/commands/task/verdict.ts`) requires a *reusable* full-tier receipt (`readReceiptStatus(...).reuse` ⇒ `tier: full`). A docs-only task on the deferred lane (`cat .spur/run/1592-gate-mode.txt` → `deferred`) therefore has no manifest entry to cite, so a typed cert cannot certify any MET row and the review must use the Markdown input. Fix direction: accept a light/deferred receipt whose `inputDigest` equals the captured tree as this attempt's evidence. Belongs to the F97/verdict surface, not to A372.
- **P3 (observed, by design):** a typed/Markdown AC row whose evidence type is `static-ref` is downgraded to `PARTIAL` unless the task's own AC item carries an exemption tag — AC3 first failed certification (`evidence-rule-failed`) for exactly that reason and passed once its evidence was the command that produced the fact. That is the shared rule working, not a defect.

#### Residual risk

The consent record is prose in two docs; tasks 1593, 1594 and 1595 read the frozen spellings from it (`workflow trace <run-id> --view progress`, `agent status`, `self maintain --reset-history --yes`). A future edit that paraphrases those rows would decouple the record from the implementation.

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-14T22:51:40.658Z todo → wip (system)
- 2026-12-14T22:53:34.547Z wip → testing (system)
- 2026-12-14T22:53:38.270Z testing → done (system)

