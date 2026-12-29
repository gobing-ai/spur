import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';

/**
 * 1007 R1 — pipeline action-count ratchet (AC2). Counts every onEnter+onExit action across
 * each pipeline's states and ratchets the totals at the named cuts of 1007 R2/R3 (idea ≤30,
 * task ≤48; baseline before the diet was idea 33, task 53). Further cuts need behavior
 * changes and are new work — lowering a budget here is the change record. Raised to 31 at
 * the A9×main merge: dev-idea decision-brief gates (0769 pattern) deliberately add one
 * recommendation-derivation shell action to idea-pipeline on main.
 * 33 at 1097: the two rescue-only shell actions (recommendation `unknown`, corrupt needs-design
 * JSON) after the derivation — each calls a catalog decision only on output the deterministic
 * parse could not classify (design §4 / §5 S5).
 */
// 41 at D65 1241: each of the four operator gates gained the two-action answer normalization
// (shell fold + file.read.into-var) that keeps today's headless `no` routing once the gate
// answers as a decision point instead of pausing. Raising a budget here IS the change record.
// 36 at D66 1250: the two objective gates (feature-check, batch-create) and their four answer
// actions are deleted (-6), and the two discovery rescues become typed `decide` actions plus their
// projection shells (+2) — the ratchet drops with the definition.
// 37 at 1489: the idea-eval gate gains one best-effort settlement shell that records the
// `idea-recommendation` ground truth from the gate's answer (catalog-wide decision outcomes).
// Named in the commit; raising the ratchet here IS the change record.
// 39 at 1551 R3: the handoff chaining hop adds two actions (the confirm gate and the
// fleet:auto tagging shell). Named in the commit; raising the ratchet here IS the change record.
// 45 at 1608 R2/R3: the feature-create section writes became two command.gates plus their
// precondition shell (+2), the ac-generate route reader split off its readiness mirror (+1),
// and the batch-create wrapper split into run+classify and sentinel actions (+2). Named in the
// commit; raising the ratchet here IS the change record.
// 49 at dev-idea loss checks (2026-12-24): discovery and feature-create each keep a copy of their last
// artifact for the retry (+2), discovery gains the input-coverage idea.check (+1; feature-create's
// replaces its ledger shell), and plan-skip records the empty batch for --skip-plan (+1).
// 48 at 1723: discovery no longer asks a maker for needs-design.
const IDEA_ACTION_BUDGET = 48;
// 50 at the session finding after 1088: the completion gate needs its own confidence action
// (the proof-binding stamp must stay the state's last action and under the 800-char shell cap),
// and `review-fail-triage` adds one decide action — the review-side twin of 0943's failure-class
// router. Raising a budget here IS the change record; both additions are named in the commit.
// 51 at v5 (1077): test-fix gains one review-lane evidence projection action so the repair
// hop is not fed an empty findings set.
// 52 at 1109 R3: the implement stage gains one non-fatal scoped anchor-repair shell
// (`task migrate-anchors --wbs $wbs`), placed after format and before the `test` proof capture
// so a rewrite can never invalidate the digest. Named in the commit; raising the ratchet here
// is the change record.
// 55 at 1135: review joins the proof bracket (one `proof.fingerprint` compare before its agent),
// and `test`/`test-recheck` each gain one gate-entry tree-state snapshot shell so a digest
// mismatch names the drifted paths. Named in the commit; raising the ratchet here is the record.
// 42 at the slim-harness refactor (2026-11-13): answer lint, anchor repair, confidence, verdict
// replay and the semantic-risk decide left the pipeline; the ratchet drops with the definition.
// 43 at 1473: the review lane gains one shell action that seeds the gate findings from the review
// answer's `path:line` anchors, so a PARTIAL review off a first-pass-green gate reaches the repair
// hop with anchors instead of an empty file. Named in the commit; raising the ratchet here IS the
// change record.
// 44 at 1555 R6: the escalate state gains the origin read (`file.read.into-var` of
// `<wbs>-question-from`) so an answered pause returns to the stage that asked instead of always to
// implement. Named in the commit; raising the ratchet here IS the change record.
// 47 at F97 1589 + D96113 1590: the review state gains a host-owned evidence capture before reviewer
// dispatch (F97: the typed-cert verification needs an attempt-bound manifest) and, after the
// approval fold, the opt-in evidence-shadow pair (candidate shell + catalog decide; P13). Named in
// the commits; raising the ratchet here IS the change record.
// 50 at 1609 R3: the two verification decisions settle their outcomes — one operator-override
// settlement shell in review (interactive answers only) and one best-effort settlement shell in
// each terminal state (done -> passed, failed -> failed). Named in the commit; raising the ratchet
// here IS the change record.
// 58 at 1608 R2/R3: the ADR-115 shell-lines burndown split the over-cap shells into focused
// actions (precheck warnings + base sha, the precheck route writer trio, the done feature-sync
// trio) and the done close registers its verdict + gate receipt as run.artifact (+8). Named in
// the commit; raising the ratchet here IS the change record.
// 59 at delivery hardening: one deterministic, refreshed implementation-context capture
// before dispatch replaces repeated full task reads by model-bearing executors.
// 60 at task 1721: the precheck hook records the task-start working-tree baseline
// (`<wbs>-base.tree`) as its own shell action so the existing base.sha shell stays under the
// ADR-115 command cap. Named in the commit; raising the ratchet here IS the change record.
// 79 at task 1737: `design` (planner dispatch, validation, priority/complexity re-read pair,
// coder re-pin, digest refresh: 8 actions), `design-approval` (digest capture, operator gate,
// atomic record persist, answer/counter, decision token: 5 actions) and precheck's two routing
// decision files computed as their own shell actions (+2).
// Named in the commit; raising the ratchet here IS the change record.
const TASK_ACTION_BUDGET = 79;

const WORKFLOWS_DIR = join(import.meta.dir, '../../../../config', 'workflows');

interface ActionDef {
    kind: string;
}
interface PipelineDef {
    states: { id: string; onEnter?: ActionDef[]; onExit?: ActionDef[] }[];
}

function countActions(file: string): number {
    const def = parseYaml(readFileSync(join(WORKFLOWS_DIR, file), 'utf8')) as PipelineDef;
    return def.states.reduce((n, s) => n + (s.onEnter?.length ?? 0) + (s.onExit?.length ?? 0), 0);
}

describe('pipeline-action-budget (1007 R1)', () => {
    test('idea-pipeline onEnter+onExit actions stay at or under the ratchet', () => {
        expect(countActions('idea-pipeline.yaml')).toBeLessThanOrEqual(IDEA_ACTION_BUDGET);
    });

    test('task-pipeline onEnter+onExit actions stay at or under the ratchet', () => {
        expect(countActions('task-pipeline.yaml')).toBeLessThanOrEqual(TASK_ACTION_BUDGET);
    });
});
