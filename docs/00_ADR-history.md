---
doc: adr-history
owns: verbatim history of superseded and retired ADRs moved from docs/00_ADR.md
authority: derived
derived_from: docs/00_ADR.md
updated_at: 2026-12-03
---

# Architecture Decision Records — History

Verbatim bodies of superseded and retired ADRs moved from [00_ADR.md](00_ADR.md) per task 1526 and [99_PROJECT_CONSTITUTION.md](99_PROJECT_CONSTITUTION.md) §6.1.
## ADR-013: Command-Scoped Custom Help

- **Status:** Superseded by ADR-014 · **Date:** 2026-06-04
- **Summary:** Required per-command `helpText()` renderers and a dispatcher registry; replaced by Commander-native parsing and help.

## ADR-042: One Inbox Module with Per-Agent Timelines

- **Status:** Superseded by ADR-116 (via ADR-052) · **Date:** 2026-08-04
- **Decision:** Consolidate Board messaging into `modules/inbox` with All, Supervisor, and member tabs; merge durable messages with process frames client-side. Remove duplicate message views; Supervisor remains a UI filter, not a routing identity.
- **Why:** Three overlapping message surfaces fragmented one operator workflow.
- **Detail:** `03 §14`; `docs/design/inbox-board-module.md`; feature M4.

**Amendment (2026-09-14 · ADR-116 / task 0854):** The module this ADR decided is gone —
`apps/web/src/modules/inbox/**` and its client-side `mergeTimeline` were deleted by task 0849 once the
Projects module carried the surface. The durable message plane survives as the Projects Conversation
tab (0841) and process frames in the Agents tab's member terminal (0842), as two panes rather than one
merged timeline. The decision text above is unchanged; this line records the current authority.

## ADR-046: Workflow-Specific Rejection of `--agent inline`

- **Status:** Superseded by ADR-047 · **Date:** 2026-08-04 · **Feature:** H82
- **Summary:** Rejected `inline` for workflow-driven commands; replaced by one value table and run-scoped affinity.

## ADR-052: Team-Scoped Board Composition with Separate Control and Message Planes

- **Status:** Superseded by ADR-116 · **Date:** 2026-08-11 · **Feature:** G3 · **Supersedes:** ADR-042
- **Decision:** Use `agent.team.<teamId>` as the v1 workspace context. Teams exclusively owns roster,
  process lifecycle, terminal I/O, and activity; Inbox owns durable messages only; the Workspace Board
  module composes team-scoped Teams, Inbox, and Tasks views. Add no workspace schema, service, API, or
  CLI noun in v1.
- **Why:** Team already owns the work folder and roster; a second workspace model and a second process
  viewer duplicate authority without a current requirement.
- **Detail:** `docs/design/workspace-design.md`;
  `docs/plans/2026-08-11-g3-team-inbox-workspace-boundary-brainstorm.md`; task 0197.

## ADR-061: The Role→Tier SSOT Is Code in packages/config, Not the Plugin Markdown

**Status:** Superseded by ADR-078 · **Date:** 2026-08-16 · **Feature:** B3

**Decision.** The Layer-1 role → tier/stages map's single source of truth is
`DEFAULT_AGENT_ROLES` in `packages/config/src/index.ts`, with an optional, closed-vocabulary
`agent.roles` project override (per-field merge: re-tier/re-stage a known role; never invent
roles) validated at config load. The CLI resolves roles as `DEFAULT_AGENT_ROLES ← agent.roles
override` — the runtime regex parse of `plugins/sp/references/roles.md` is deleted outright,
with no transition shim: code defaults are byte-identical to the last parsed values, so a
fallback could only reintroduce drift. `roles.md` survives as an agent/human-facing projection
whose tier/stages half is parity-gated by `plugins/sp/tests/roles.test.ts` (R9) against the
constant; its command→role mapping half stays plugin-owned (command frontmatter is its SSOT).

**Why.** The map is a CLI routing contract (it defines the `--agent` selector domain and drives
`AgentService` resolution), yet its SSOT was plugin content the core regex-parsed at runtime —
two inversions: a missing/stale plugin tree hard-failed every role dispatch, and the parse's
shape was frozen by a test inside the plugin, i.e. the plugin tested the CLI's dependency.

**Detail:** `packages/config/src/index.ts` (`DEFAULT_AGENT_ROLES`, `AgentRoleConfigSchema`);
`apps/cli/src/context.ts` (`resolveAgentRoles`); `04` `agent.roles`; task 0572.

## ADR-065: Align plugins/sp Scripts to the Superskill Entrypoint Contract

**Status:** Superseded by ADR-130 (2026-10-15, task 1213) · **Date:** 2026-08-19 · **Feature:** I

**Current reading:** No portable plugin scripts, `.mjs` twins or manifest remain; `plugins/sp/scripts`
holds hook entries only and ADR-130 owns placement. The standalone import rule (no `@gobing-ai/*`
value import in a bundled plugin surface) survives in `script-contract-check` and `sp-plugin-standalone`.

**Decision.** Portable plugin shipping scripts use Node-compatible entrypoints, committed
generated .mjs twins and the canonical Superskill script path. Repository-only gates may use Bun.
A two-sided manifest/build gate checks category, roster, twins and invocation references.

**Why / tradeoff.** Plugin users need no monorepo/Bun environment; portable twins add a build-time
parity obligation. Repository-only tooling retains its existing runtime.

**Amendment (2026-08-24).** The history-anatomy cache helper joins the portable shipping category.
The manifest owns the roster; this register does not duplicate it.

**Amendment (2026-10-15, task 1213).** The manifest/twin gate is retired: nothing ships from
`plugins/sp/scripts/` except registered hook entries (`scripts/hooks/<id>.ts`, invoked via
`superskill hook run sp <id>`), no `.mjs` twins are generated, and reusable behavior lives in
approved CLI surfaces (ADR-130). `config/plugin-scripts.json` is deleted; the gate is now the
hook-only contract in `scripts/commands/script-contract-check.ts`.

**Detail:** `plugins/sp/hooks/hooks.json` (hook roster); Superskill ADR-015/022; 04 §2.6.

## ADR-071: Mutation After Verification Invalidates the Proof

**Status:** Superseded by ADR-140 (2026-10-19) · **Date:** 2026-08-19 · **Feature:** D5

**Decision.** Every proof-bearing action declares repository/corpus state effects separately from
evidence writes; `write` or `may-write` invalidates prior proof, and PASS is valid only when the
quality, review, and observe-only verification evidence names one unchanged final-state digest.

**Why.** A verdict cannot prove tree state that was allowed to change after the verdict was produced.

**Current reading (2026-10-19).** ADR-140 (Accepted) supersedes the proof-digest mechanism:
the invariant stays — evidence names the unchanged final tree — but it is carried by a
tree-hash gate receipt, not by per-action effect declarations and digest tripwires.

**Detail:** `03 §20.3`; `docs/design/workflow-composition-contract.md` §Verification proof state.

**Note (2026-09-24, F96 task 0951).** The residual sweep (`plugins/sp/scripts/residual-scan.ts`,
fold/settle/report modes) is observe-only verification evidence under this ADR: it reads the tree
and `.spur/run/` artifacts and writes only new `.spur/run/` outputs (plus folding its
`residual-sweep` check into the verdict artifact it certifies) — it adds no model query and no
mutation-after-proof surface, consistent with ADR-076's retirement of the model-bearing
residual-sweep stage.

*Retired 2026-11-13:* the residual sweep, its `residual-scan.ts`, and `spur task residual` are gone
(the ADR-138 amendment of that date records why); this note is history.

## ADR-083: The Anchor-Citation Class Is a Dated Legacy Set — Frozen Pending F91's Matcher Decision

**Status:** Superseded by ADR-090 (2026-08-27) · **Date:** 2026-08-25 · **Feature:** F61

**Legacy record — historical reconciliation.** The 2026-08-25 citation findings were frozen as
a dated legacy set without a repair campaign or matcher change. Probes showed the point-window
matcher rejected otherwise valid citations; matcher changes were routed to F91 separately.

**Why / tradeoff.** Re-authoring correct citations would hide the matcher defect. Freezing residue
preserved the narrow reconciliation scope but did not solve matching quality.

**Supersession:** ADR-090 removed this mechanism; frozen entries did not migrate.
Probe evidence and the proposal remain in task 0670 Background/Design.

## Routed proposal to feature F91 (task 0670 R2)

Historical proposal/evidence belongs to task 0670 and feature F91. This heading is retained for
existing references; it grants no current matcher-change or repair-campaign authorization.

## ADR-141: Answer Confidence Is Derived From the Answer and Cross-Checked

- **Status:** Accepted · **Date:** 2026-10-17 · **Supersedes:** the ADR-138 amendment's blanket
  "no HIGH|MEDIUM|LOW label anywhere" invariant, **for the two answer artifacts only**
- **Superseded (2026-11-13, operator-directed):** retired by the ADR-138 amendment of the same
  date. Verify and review answers carry no `Confidence:` line, nothing derives or cross-checks
  one, and `answer-confidence.ts`, `verify-answer-lint` and the `review-contract` violations are
  removed. Why: the level summarized rows that the retired answer lint had to parse first, so it
  could not outlive that lint. The text below is history.
- **Decision:** a verify answer and a review answer each carry one top-level
  `Confidence: HIGH|MEDIUM|LOW` line. The level is a **function of the answer's rows**, not a
  judgment; the gate recomputes it and rejects a disagreement.

  | Lane | LOW | HIGH | MEDIUM |
  | --- | --- | --- | --- |
  | verify | verdict not PASS, or any row PARTIAL/UNMET | every AC row MET on `test`/`command` evidence | otherwise (citation, manual review, LLM judge, `N/A`) |
  | review | verdict not PASS, or an open P1–P3 row | every finding closed | only carried residuals (`DEFER(...)`, `ACCEPTED`, open P4) |

  Rejections: `confidence-missing`, `confidence-duplicate`, `confidence-mismatch` — in
  `verify-answer-lint` for verify, as blocking `review-contract` violations
  (`residual-scan.reviewContractViolations`) for review. One module,
  `packages/app/src/services/answer-confidence.ts`, owns the derivation for both.
- **What it is not** (the recurring confusion):
  - **Not self-assessment.** The writer copies the level the table above yields; a stated level the
    rows do not support is rejected. The level adds no evidence — it summarizes **evidence
    composition** (re-runnable vs trust-me rows) so a reader or batch need not re-derive it.
  - **Not the agent-side "state your confidence" check** that `cc:anti-hallucination` hooks request
    (ADR-138 assigns that to the agent side; Spur never gates on it).
  - **Not decision-maker `confidence`/`minConfidence`** — the decision engine's numeric routing
    threshold, kept by ADR-138.
  - **Not revived anywhere else.** Verdict-artifact `confidence` fields, feature-receipt levels,
    `ackLowConfidence`-style vars, per-finding history-anatomy confidence and decision grading stay
    retired (ADR-138 invariant); a test pins the verdict artifact's missing field.
- **Why:** ADR-138's amendment demanded that a re-introduction name what the label measures that
  existing evidence did not. This one measures evidence composition, and the cross-check is what makes
  it verification: a `HIGH` over citation-only rows is exactly the failure ADR-138 was written to stop,
  and the gate now rejects it.
- **Consequence:** an answer without the line no longer certifies, so legacy answers and workflow
  fixtures state the derived level. A `LOW` answer is legal and asserts nothing extra — its verdict is
  already PARTIAL/FAIL, and the gate reads the rows, not the label.
- **Detail:** [verdict schema](../plugins/sp/skills/code-verification/references/verdict-schema.md);
  [super-reviewer output contract](../plugins/sp/agents/super-reviewer.md).
