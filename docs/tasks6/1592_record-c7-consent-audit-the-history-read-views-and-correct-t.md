---
schema_version: 1
name: Record C7 consent, audit the history read views and correct the convergence plan
status: todo
template: feature-impl
created_at: 2026-12-14T07:50:06.005Z
updated_at: "2026-12-14T16:53:27.951Z"
feature_id: A372
priority: P2
tags:
  - cli
  - consent
  - docs

estimate_hours: 2
---

## 1592. Record C7 consent, audit the history read views and correct the convergence plan

### Background

Covers A372 R5, R8, R13. Every later A372 task changes the public surface and needs its own ADR-051 grant first. The pending A372 row at `docs/design/harness-surface-governance.md:286` (section 4) lists the proposals.

**Refine corrections (2026-12-14)**

- Claim: only `history report` imports an app service, so `summary` and `timeline` may share one artifact. → Reality: each of the three loads a different `spur-app` entry point: `apps/cli/src/commands/history/report.ts:2` (`runHistoryReport`), `history/summary.ts:30` (`@gobing-ai/spur-app/daily-summary`) and `history/timeline.ts:27` (`@gobing-ai/spur-app/session-timeline`). → Resolution: R5 records this evidence. The expected decision is to keep all three, and no consent row is asked for a merge.
- Claim: the consent rows include folding `workflow profile` and `workflow cost` into `summary --by`. → Reality: task 1593 dropped that fold, because the three verbs read disjoint inputs (see 1593 corrections). → Resolution: R8 records that row as withdrawn and does not ask the operator about it.
- Claim: C1 step 2 is still the active plan. → Reality: it is, at plan lines 133-134, 317 and 373. → Resolution: R13 stands as written.

### Requirements

- [ ] R5. Record in the convergence plan's C7 section which `spur-app` entry point each of `history summary`, `timeline` and `report` loads, with the path:line evidence above, and the decision (expected: keep all three; no merge row).
- [ ] R8. Ask the operator one decision brief per remaining consent row and record each answer, dated and verbatim. The answers go in the A372 row of `harness-surface-governance.md` section 4 and in plan section 5 (C7). The rows:
  - (a) `workflow progress` becomes `workflow trace <run-id> --view progress`.
  - (b) agent-spec listing moves from `agent list --specs` to `agent status`.
  - (c) `history reset` becomes `self maintain --reset-history --yes`.
  - (d) the visibility of each hot hidden verb: `task record`, `task verdict`, `task run-link`, `task verifyall-aggregate`, `workflow commit-guard-start|stage|check` and `workflow persist-out|check`.
  - The profile/cost fold is recorded as withdrawn.
- [ ] R13. Correct the convergence plan:
  - C1 step 2: no workflow YAML calls the hot plumbing verbs; their visibility moves to A372 task 1595. Plan lines 133-134, 317 and the wave-7 row at 373.
  - Qualify the section 2 usage row: it counts timestamped sources only, and the counts undercount claude, codex and agy until E21 lands.
- Out of scope: any code change; removing aliases (A371, consent C7-b); re-litigating C1 rows that A37 already granted.

### Acceptance Criteria

- [ ] AC1 — The history read-view merge is decided by a recorded audit (req: R5)
- [ ] AC2 — Every changed public-surface row carries recorded consent (req: R8)
- [ ] AC3 — The convergence plan states the discovery facts (req: R13)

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

<!-- Filled during implementation: file:line change map and concise rationale. -->

### Testing

<!-- Filled during verification: commands run, outcomes, coverage claim or N/A. -->

### Review

<!-- Filled during review: P1-P4 findings, residual risk, and final disposition. -->

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History
