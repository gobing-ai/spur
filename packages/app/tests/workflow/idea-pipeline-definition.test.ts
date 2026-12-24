/**
 * R4/R5 (0366): the pre-approval bypass is implemented purely by transition
 * *declaration order* — the state-machine driver takes the first passing edge.
 * If the guarded bypass is ever reordered after the `always` edge, a run with
 * `profile=auto` + `idea_approved=true` silently falls back into the paused
 * taste gate, which is exactly the defect 0366 fixed. Only ordering encodes
 * that contract, so it needs its own regression guard.
 */

import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { TASK_VARIANTS, taskBatchItemSchema } from '@gobing-ai/spur-domain';
import { parse as parseYaml } from 'yaml';

interface Guard {
    kind: string;
    options?: { command?: string };
}
interface Transition {
    from: string;
    to: string;
    guard?: Guard;
}
interface Action {
    kind: string;
    options?: {
        command?: string;
        input?: string;
        answerFile?: string;
        expectFile?: string;
        expectFiles?: string[];
        prompt?: string;
        inputs?: { path?: string; kind?: string }[];
    };
}
interface WorkflowDef {
    states: { id: string; pause?: boolean; onEnter?: Action[] }[];
    transitions: Transition[];
}

// 'config' segment split to comply with the sp-runtime-path rule (config/{workflows|...} literal ban).
const WORKFLOWS_DIR = join(import.meta.dir, '../../../../config', 'workflows');
const DEF = parseYaml(readFileSync(join(WORKFLOWS_DIR, 'idea-pipeline.yaml'), 'utf8')) as WorkflowDef;

/** Index of the first transition matching from→to, or -1. */
function edgeIndex(from: string, to: string): number {
    return DEF.transitions.findIndex((t) => t.from === from && t.to === to);
}

describe('idea-pipeline definition — pre-approval bypass ordering (R4/R5 of 0366)', () => {
    test('existing feature planning assesses maturity before decomposition and preserves scenario identity', () => {
        const discovery = DEF.states
            .find((state) => state.id === 'discovery')
            ?.onEnter?.find((action) => action.kind === 'agent.run')?.options?.input;
        const feature = DEF.states
            .find((state) => state.id === 'feature-create')
            ?.onEnter?.find((action) => action.kind === 'agent.run')?.options?.input;
        const ac = DEF.states
            .find((state) => state.id === 'ac-generate')
            ?.onEnter?.find((action) => action.kind === 'agent.run')?.options?.input;
        expect(discovery).toContain('feature maturity');
        expect(discovery).toContain('spur feature show');
        expect(discovery).toContain('spur task list');
        expect(feature).toContain('reuse that exact feature');
        expect(ac).toContain('preserve existing linked scenario titles');
        expect(ac).toContain('placeholder');
    });

    test('design and decomposition identify integrated acceptance proofs before implementation', () => {
        for (const id of ['system-design', 'decompose']) {
            const prompt = DEF.states
                .find((state) => state.id === id)
                ?.onEnter?.find((action) => action.kind === 'agent.run')?.options?.input;
            expect(prompt).toContain('integrated acceptance proof');
            expect(prompt).toContain('browser');
            expect(prompt).toContain('repeatable');
        }
    });

    // D65 1241: gates are decision points, not pause declarations — an evidence binding cannot
    // live in a paused state (0911 D2), so the bypass is what spares the operator the question.
    test('idea taste gates are decision points, so the bypass is what avoids the question', () => {
        for (const id of ['idea-eval', 'design-approval']) {
            const state = DEF.states.find((s) => s.id === id);
            expect(state?.pause).toBeUndefined();
            expect((state?.onEnter ?? []).some((action) => action.kind === 'hitl.confirm')).toBe(true);
        }
    });

    test('discovery bypass to feature-create is declared before the always edge to idea-eval', () => {
        const bypass = edgeIndex('discovery', 'feature-create');
        const gate = edgeIndex('discovery', 'idea-eval');

        expect(bypass).toBeGreaterThanOrEqual(0);
        expect(gate).toBeGreaterThanOrEqual(0);
        expect(bypass).toBeLessThan(gate);
        expect(DEF.transitions[gate]?.guard?.kind).toBe('always');
    });

    test('discovery bypass is guarded on both profile=auto and idea_approved=true', () => {
        const guard = DEF.transitions[edgeIndex('discovery', 'feature-create')]?.guard;

        expect(guard?.kind).toBe('shell');
        // Guards reference vars by name so values reach the shell as env, never as command text
        // (task 0435) — the invariant asserted is still "both conditions, ANDed", now also ANDed
        // with the eval report's recommendation (--auto accepts it rather than overriding it).
        expect(guard?.options?.command).toStartWith(`test "$profile" = auto && test "$idea_approved" = true && `);
    });

    test('--auto accepts the eval recommendation: drop cancels, proceed/reshape continue, missing pauses', () => {
        const cancel = edgeIndex('discovery', 'cancelled');
        const bypass = edgeIndex('discovery', 'feature-create');
        expect(cancel).toBeGreaterThanOrEqual(0);
        expect(cancel).toBeLessThan(bypass);

        const dir = mkdtempSync(join(tmpdir(), 'idea-rec-'));
        const report = join(dir, '.spur', 'run', 'r-idea-eval-report.md');
        spawnSync('mkdir', ['-p', join(dir, '.spur', 'run')]);
        writeFileSync(join(dir, '.spur', 'run', 'r-idea-input-check.status'), 'PASS\n');
        const env = { ...getEnvVars(), profile: 'auto', idea_approved: 'true', __runId: 'r' };
        const derive = DEF.states
            .find((s) => s.id === 'discovery')
            ?.onEnter?.find((a) => a.kind === 'shell' && a.options?.command?.includes('idea-recommendation.txt'));
        expect(derive).toBeDefined();
        // Run the discovery-exit derivation, then take the first passing edge in declaration
        // order, as the engine routes.
        const route = (): string | undefined => {
            spawnSync('sh', ['-c', derive?.options?.command ?? 'false'], { cwd: dir, env });
            return DEF.transitions
                .filter((t) => t.from === 'discovery')
                .find((t) => {
                    if (t.guard?.kind === 'always') return true;
                    const cmd = t.guard?.options?.command ?? 'false';
                    return spawnSync('sh', ['-c', cmd], { cwd: dir, env }).status === 0;
                })?.to;
        };
        const withRecommendation = (line: string): void =>
            writeFileSync(report, `# Idea Evaluation Report\n\n## Recommendation\n\n${line}\n\nStakes: x\n`);
        try {
            withRecommendation('proceed — clear need');
            expect(route()).toBe('feature-create');
            withRecommendation('**Reshape** — narrow the scope');
            expect(route()).toBe('feature-create');
            withRecommendation('drop — workaround is fine');
            expect(route()).toBe('cancelled');
            withRecommendation('<proceed | reshape | drop> — unfilled template');
            expect(route()).toBe('idea-eval');
            rmSync(report);
            expect(route()).toBe('idea-eval');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a loss check retries its own stage twice, then fails; skipPlan leaves before any planning', () => {
        const dir = mkdtempSync(join(tmpdir(), 'idea-loss-'));
        const run = join(dir, '.spur', 'run');
        spawnSync('mkdir', ['-p', run]);
        const route = (from: string, vars: Record<string, string> = {}): string | undefined =>
            DEF.transitions
                .filter((t) => t.from === from)
                .find((t) => {
                    if (t.guard?.kind === 'always') return true;
                    const cmd = (t.guard?.options?.command ?? 'false').replaceAll(`\${vars.handoffMode}`, 'auto');
                    const env = { ...getEnvVars(), profile: '', skipPlan: 'false', __runId: 'r', ...vars };
                    return spawnSync('sh', ['-c', cmd], { cwd: dir, env }).status === 0;
                })?.to;
        const put = (name: string, text: string): void => writeFileSync(join(run, `r-idea-${name}`), text);
        try {
            for (const [state, check, next] of [
                ['discovery', 'input', 'idea-eval'],
                ['feature-create', 'followups', 'ac-generate'],
            ] as const) {
                // No recorded status is a FAIL, never a pass.
                put(`${check}-retry-count`, '1\n');
                expect(route(state)).toBe(state);
                put(`${check}-check.status`, 'FAIL\n');
                put(`${check}-retry-count`, '2\n');
                expect(route(state)).toBe(state);
                put(`${check}-retry-count`, '3\n');
                expect(route(state)).toBe('failed');
                put(`${check}-check.status`, 'PASS\n');
                expect(route(state)).toBe(next);
            }
            // A failed AC check still wins over skipPlan.
            put('ac-ready.status', 'FAIL\n');
            expect(route('ac-generate', { skipPlan: 'true' })).not.toBe('plan-skip');
            put('ac-ready.status', 'PASS\n');
            expect(route('ac-generate', { skipPlan: 'true' })).toBe('plan-skip');
            expect(route('ac-generate')).not.toBe('plan-skip');
            expect(route('handoff-finalize', { skipPlan: 'true' })).toBe('handoff');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('design bypass to decompose is declared before the always edge to design-approval', () => {
        const bypass = edgeIndex('system-design', 'decompose');
        const gate = edgeIndex('system-design', 'design-approval');

        expect(bypass).toBeGreaterThanOrEqual(0);
        expect(gate).toBeGreaterThanOrEqual(0);
        expect(bypass).toBeLessThan(gate);
        expect(DEF.transitions[gate]?.guard?.kind).toBe('always');
    });

    test('design bypass is guarded on both profile=auto and design_approved=true, then feature check', () => {
        const guard = DEF.transitions[edgeIndex('system-design', 'decompose')]?.guard;

        expect(guard?.kind).toBe('shell');
        // Guards reference vars by name so values reach the shell as env, never as command text
        // (task 0435) — the invariant asserted is still "both conditions, ANDed". 0515 adds the
        // feature check so stale/invalidated AC cannot reach decompose on the auto-approved path.
        // 0769: the check is measured once by the idea-design-check command.gate at the end of
        // system-design; the guard consumes the recorded run-scoped result file.
        expect(guard?.options?.command).toBe(
            `test "$profile" = auto && test "$design_approved" = true && test "$(cat .spur/run/$__runId-idea-design-check.status 2>/dev/null)" = PASS`,
        );
    });

    test('__runId is declared so discovery artifacts can carry run provenance (R8)', () => {
        const vars = (DEF as unknown as { vars: Record<string, unknown> }).vars;
        expect(vars).toHaveProperty('__runId');
    });
});

/**
 * R4 (0425): non-entity-scoped idea artifacts are `${vars.__runId}`-prefixed so
 * concurrent runs cannot share gate files / retry counters / discovery reports.
 * The start-state archive-and-reset block that papered over the collision is gone.
 */
describe('idea-pipeline definition — run-scoped artifacts (R4 of 0425)', () => {
    test('precheck resolves one planner executor for doctor and every dispatch stage', () => {
        const start = DEF.states.find((s) => s.id === 'start');
        const probe = (start?.onEnter ?? []).find((action) => action.kind === 'doctor.probe');
        const agentRuns = DEF.states
            .flatMap((state) => state.onEnter ?? [])
            .filter((action) => action.kind === 'agent.run');

        expect(probe?.options).toMatchObject({
            agent: `\${vars.agent}`,
            role: 'planner',
            resolvedAgentVar: 'planningAgent',
        });
        expect(agentRuns.length).toBeGreaterThan(0);
        expect(
            agentRuns.every(
                (action) => (action.options as Record<string, unknown> | undefined)?.agent === `\${vars.planningAgent}`,
            ),
        ).toBe(true);
    });

    test('discovery/eval/gate paths are __runId-scoped', () => {
        const raw = readFileSync(join(WORKFLOWS_DIR, 'idea-pipeline.yaml'), 'utf8');
        // Every former fixed idea-* run path must carry the run-id prefix.
        // 0824: batch-create-run condenses the sentinel/result paths behind the shared base
        // `P=".spur/run/$__runId-idea-batch-create"`; those stems stay run-scoped through $P.
        const pDerivedStems = [
            'idea-batch-create-result.json',
            'idea-batch-create.done',
            'idea-batch-create.failed',
            'idea-batch-create-error.json',
        ];
        for (const stem of [
            'idea-precheck-doctor.status',
            'idea-eval-report.md',
            'idea-needs-design.json',
            'idea-feature-id.txt',
            'idea-goal.md',
            'idea-scope.md',
            'idea-followups.json',
            'idea-design-review.md',
            'idea-ac-retry-count',
            'idea-ac-content.md',
            'idea-ac-done.txt',
            'idea-decompose-retry-count',
            'idea-task-batch.json',
            'idea-task-order.json',
            'idea-batch-create-result.json',
            'idea-batch-create.done',
            'idea-batch-create.failed',
            'idea-batch-create-error.json',
            'idea-handoff.md',
        ]) {
            // Two spellings are both run-scoped and both valid: engine template resolution
            // (`${vars.__runId}`) in non-shell options, and the env-var handoff (`$__runId`) in
            // shell action and guard commands, where embedding a value would make it executable
            // (tasks 0432 / 0435). The invariant is that the path is scoped, not how it is spelled.
            const pScoped = pDerivedStems.includes(stem) && raw.includes('P=".spur/run/$__runId-idea-batch-create"');
            const scoped =
                raw.includes(`.spur/run/\${vars.__runId}-${stem}`) ||
                raw.includes(`.spur/run/$__runId-${stem}`) ||
                pScoped;
            expect(scoped, `${stem} must be run-id scoped in either spelling`).toBe(true);
            // No unscoped live path remains (comments may still mention idea-*).
            expect(raw).not.toMatch(new RegExp(`\\.spur/run/${stem.replace('.', '\\.')}`));
        }
        // 0824: the per-task check scratch file (dynamic `<wbs>` stem) and the dep-map TSV
        // were handoff-finalize shell scratch — finalizeIdeaHandoff keeps them in memory, so
        // the definition must not grow a fixed-path (unscoped) replacement either.
        expect(raw).not.toMatch(/\.spur\/run\/\d{4}-idea-check-/);
        expect(raw).not.toContain('.spur/run/idea-dep-map.tsv');
    });

    test('discovery instructs a run_id provenance footer on the emitted report', () => {
        const discovery = DEF.states.find((s) => s.id === 'discovery');
        const input = discovery?.onEnter?.find((a) => a.kind === 'agent.run')?.options?.input ?? '';

        expect(input).toContain(`run_id: \${vars.__runId}`);
        expect(input).toContain('generated_at');
    });

    test('failed and cancelled are declared failure terminals', () => {
        const failureStates = (DEF as unknown as { failureStates?: string[] }).failureStates ?? [];
        expect(failureStates).toEqual(expect.arrayContaining(['failed', 'cancelled']));
    });
});

/**
 * 0515 R1: feature-create captures body-only Goal/Scope intent and persists both through
 * `spur feature update`; decomposition/checklist output must never enter Goal.
 */
describe('idea-pipeline definition — Goal/Scope intent artifacts (0515 R1)', () => {
    const featureCreate = DEF.states.find((s) => s.id === 'feature-create');
    const actions = (featureCreate?.onEnter ?? []).map((a) => ({
        kind: a.kind,
        command: a.options?.command ?? '',
        input: a.options?.input ?? '',
    }));

    test('agent prompt requires body-only Goal/Scope artifacts with intent and boundaries', () => {
        const agent = actions.find((a) => a.kind === 'agent.run');

        expect(agent?.input).toContain(`\${vars.__runId}-idea-goal.md`);
        expect(agent?.input).toContain(`\${vars.__runId}-idea-scope.md`);
        expect(agent?.input).toContain(`\${vars.__runId}-idea-feature-id.txt`);
        // Goal is intent only; decomposition/checklist output never enters it.
        expect(agent?.input).toContain('concise Goal intent only');
        expect(agent?.input).toContain('never task breakdowns, checklists, or how-to steps');
        // Scope carries explicit in/out boundaries.
        expect(agent?.input).toContain('in-scope and out-of-scope boundary bullets');
    });

    // Lost-follow-up fix: a `[deferred: follow-up — …]` inventory item is filed at feature-create and
    // recorded in a run-scoped ledger; the idea.check gate records a FAIL that re-enters the stage.
    test('feature-create files deferred follow-ups into a fail-closed ledger', () => {
        const agent = (featureCreate?.onEnter ?? []).find((a) => a.kind === 'agent.run');

        expect(agent?.options?.expectFiles).toContain(`.spur/run/\${vars.__runId}-idea-followups.json`);
        expect(agent?.options?.input).toContain('[deferred: follow-up');
        expect(agent?.options?.input).toContain('Never file `[deferred: excluded');
        // Last, so it judges what every earlier action of the stage wrote.
        expect((featureCreate?.onEnter ?? []).at(-1)).toMatchObject({
            kind: 'idea.check',
            options: { check: 'followups' },
        });
    });

    test('Goal/Scope are persisted through spur feature update and required non-empty', () => {
        // 1608 R2: the artifact precondition is its own shell; the two writes are command.gates.
        const shells = actions.filter((a) => a.kind === 'shell');
        const precondition = shells.find((c) => c.command.includes('test -s .spur/run/$__runId-idea-goal.md'));
        expect(precondition?.command).toContain('test -s .spur/run/$__runId-idea-scope.md');

        const gates = (featureCreate?.onEnter ?? [])
            .filter((a) => a.kind === 'command.gate')
            .map((a) => a.options as { id?: string; args?: string[]; softFail?: boolean });
        const goal = gates.find((g) => g.id === 'goal-section');
        const scope = gates.find((g) => g.id === 'scope-section');
        expect(goal?.args).toEqual([
            'feature',
            'update',
            `\${vars.featureId}`,
            '--section',
            'Goal',
            '--from-file',
            `.spur/run/\${vars.__runId}-idea-goal.md`,
        ]);
        expect(scope?.args).toEqual([
            'feature',
            'update',
            `\${vars.featureId}`,
            '--section',
            'Scope',
            '--from-file',
            `.spur/run/\${vars.__runId}-idea-scope.md`,
        ]);
        expect(goal?.softFail).toBe(false);
        expect(scope?.softFail).toBe(false);
    });
});

/**
 * 0515 R2: the design-review artifact carries operator rejection feedback into the revision
 * pass, which reconciles invalidated AC through the corpus CLI; both design exits run
 * `spur feature check` before decomposition.
 */
describe('idea-pipeline definition — design-review feedback contract (0515 R2)', () => {
    const sysDesign = DEF.states.find((s) => s.id === 'system-design');
    const actions = (sysDesign?.onEnter ?? []).map((a) => ({
        kind: a.kind,
        command: a.options?.command ?? '',
        input: a.options?.input ?? '',
    }));

    test('system-design creates and expects the run-scoped review artifact with fixed headings', () => {
        const shell = actions.find((a) => a.kind === 'shell');

        expect(shell?.command).toContain('$__runId-idea-design-review.md');
        expect(shell?.command).toContain('## Proposed design');
        expect(shell?.command).toContain('## Operator feedback');
        expect(shell?.command).toContain('## Reconciliation');

        const agent = actions.find((a) => a.kind === 'agent.run');
        expect(agent?.input).toContain(`\${vars.__runId}-idea-design-review.md`);
        expect(agent?.input).toContain('## Operator feedback');
        expect(agent?.input).toContain('## Reconciliation');
    });

    test('revision reconciles invalidated AC through spur feature update', () => {
        const agent = actions.find((a) => a.kind === 'agent.run');

        expect(agent?.input).toContain('feature update');
        expect(agent?.input).toContain('Acceptance Criteria');
        expect(agent?.input).toContain('--from-file');
    });

    test('design-approval prompt directs operator feedback into the review artifact', () => {
        const approval = DEF.states.find((s) => s.id === 'design-approval');
        const hitlAction = approval?.onEnter?.find((a) => a.kind === 'hitl.confirm');
        const prompt = (hitlAction?.options as { prompt?: string } | undefined)?.prompt ?? '';

        expect(prompt).toContain(`\${vars.__runId}-idea-design-review.md`);
        expect(prompt).toContain('Operator feedback');
    });

    test('both design exits route through the recorded design check before decomposition', () => {
        const auto = DEF.transitions[edgeIndex('system-design', 'decompose')]?.guard?.options?.command ?? '';
        const interactive = DEF.transitions[edgeIndex('design-approval', 'decompose')]?.guard?.options?.command ?? '';
        // D66 1250 R2: the former design-approval→feature-check hop is retargeted to ac-generate —
        // feature-check is deleted, and the AC revision loop is what a failed check needs.
        const rejected = DEF.transitions[edgeIndex('design-approval', 'ac-generate')]?.guard?.options?.command ?? '';

        // 0769: every sibling exit consumes the same recorded idea-design-check status.
        const passCheck = 'test "$(cat .spur/run/$__runId-idea-design-check.status 2>/dev/null)" = PASS';
        const failCheck = 'test "$(cat .spur/run/$__runId-idea-design-check.status 2>/dev/null)" != PASS';
        expect(auto).toContain(passCheck);
        expect(interactive).toContain('$__hitlAnswer');
        expect(interactive).toContain(passCheck);
        expect(rejected).toContain(failCheck);
    });

    test('feature check is measured once per boundary by command.gates that record run-scoped PASS/FAIL', () => {
        const gates: Array<{
            state: string;
            executable: string;
            args: string[];
            resultFile: string;
            softFail?: boolean;
        }> = [];
        for (const s of DEF.states) {
            for (const a of s.onEnter ?? []) {
                if (a.kind === 'command.gate') {
                    const o = a.options as {
                        executable: string;
                        args: string[];
                        resultFile: string;
                        softFail?: boolean;
                    };
                    gates.push({
                        state: s.id,
                        executable: o.executable,
                        args: o.args,
                        resultFile: o.resultFile,
                        softFail: o.softFail,
                    });
                }
            }
        }

        // 0769: exactly one measured check per author/revise boundary (evidence, not ceremony).
        // 1608 R2 adds section-write gates (goal-section/scope-section) — the feature CHECK gates
        // are the ones whose args carry the `check` verb.
        const checkGates = gates.filter((g) => g.args?.includes('check') === true);
        expect(checkGates.map((g) => g.state).sort()).toEqual(['ac-generate', 'system-design']);
        for (const g of checkGates) {
            expect(g.softFail).toBe(true);
            // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting the literal YAML template, not interpolating
            expect(g.executable).toBe('${vars.spurBin}');
            if (g.state === 'ac-generate') {
                // 1004 R2: requirement coverage folds into the recorded check via --inventory.
                expect(g.args).toEqual([
                    'feature',
                    'check',
                    // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting the literal YAML template, not interpolating
                    '${vars.featureId}',
                    '--inventory',
                    // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting the literal YAML template, not interpolating
                    '.spur/run/${vars.__runId}-idea-eval-report.md',
                ]);
            } else {
                // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting the literal YAML template, not interpolating
                expect(g.args).toEqual(['feature', 'check', '${vars.featureId}']);
            }
            expect(g.resultFile).toMatch(/^\.spur\/run\/\$\{vars\.__runId\}-idea-(ac|design)-check\.status$/);
        }
        // Guards must consume the recorded result — no transition re-runs the CLI.
        const guardCommands = DEF.transitions.map((t) => t.guard?.options?.command ?? '').join('\n');
        expect(guardCommands).not.toContain('$spurBin feature check');
    });

    test('approve with a failing design check routes back through the AC gate, not a dead end', () => {
        const guard = DEF.transitions[edgeIndex('design-approval', 'ac-generate')]?.guard?.options?.command ?? '';

        // P3-1 (0515): `yes && check` failing previously matched no edge → engine
        // fail('no-passing-transition'). 0769: the negation consumes the recorded
        // idea-design-check status. D66 1250 R2: the loop target is ac-generate directly (the
        // feature-check hop is deleted), so a rejected-by-AC design still loops under the cap
        // instead of killing the run.
        expect(guard).toContain('$__hitlAnswer');
        expect(guard).toContain('!= PASS');
    });

    test('system-design fails closed when the Proposed design section is unpopulated', () => {
        const shells = actions.filter((a) => a.kind === 'shell');

        // P3-2 (0515): expectFile only proves existence and the onEnter skeleton pre-creates
        // the file, so an agent no-op would pass — the post-agent check must assert content.
        expect(
            shells.some(
                (s) => s.command.includes("awk '/^## Proposed design/") && s.command.includes("grep -q '[^[:space:]]'"),
            ),
        ).toBe(true);
    });
});

/**
 * 0518 R1/R2/R3: decompose emits the private task-order sidecar; batch-create-run captures
 * the `--json` result atomically before the done sentinel; handoff-finalize zips names to
 * WBS values, applies ordering via `spur task deps`, refreshes the feature roster, checks
 * every created task, and writes a readiness-gated handoff report before terminal handoff.
 */
describe('idea-pipeline definition — task ordering, roster refresh, handoff report (0518)', () => {
    const decompose = DEF.states.find((s) => s.id === 'decompose');
    const decomposeActions = (decompose?.onEnter ?? []).map((a) => ({
        kind: a.kind,
        command: a.options?.command ?? '',
        input: a.options?.input ?? '',
    }));
    // 1608 R3: the atomic capture is three adjacent shells (dedupe/clean, run+classify,
    // sentinel) — the behavioral contract below is the three in declaration order.
    const batchRunCmd = (DEF.states.find((s) => s.id === 'batch-create-run')?.onEnter ?? [])
        .filter((a) => a.kind === 'shell')
        .map((a) => a.options?.command ?? '')
        .join('; ');
    const finalizeCmd =
        DEF.states.find((s) => s.id === 'handoff-finalize')?.onEnter?.find((a) => a.kind === 'shell')?.options
            ?.command ?? '';
    const handoffActions = DEF.states.find((s) => s.id === 'handoff')?.onEnter?.map((a) => a.kind) ?? [];
    const handoffArtifact = DEF.states.find((s) => s.id === 'handoff')?.onEnter?.find((a) => a.kind === 'run.artifact')
        ?.options as { path?: string; artifactKind?: string } | undefined;

    test('decompose instructs the task-order sidecar emission (R1)', () => {
        const agent = decomposeActions.find((a) => a.kind === 'agent.run');

        // 0824: the prompt body moved into the skill reference; the input only names the
        // operation, the reference slice and both artifact paths.
        expect(agent?.input).toContain('sp:spec-decomposition');
        expect(agent?.input).toContain('Idea-pipeline emission');
        expect(agent?.input).toContain(`\${vars.__runId}-idea-task-batch.json`);
        expect(agent?.input).toContain(`\${vars.__runId}-idea-task-order.json`);
    });

    test('the decompose order-sidecar contract lives in the skill reference slice (0824)', () => {
        const ref = readFileSync(
            join(import.meta.dir, '../../../../plugins/sp/skills/spec-decomposition/references/decomposition.md'),
            'utf8',
        );
        const slice = ref.split('## Idea-pipeline emission')[1]?.split('## Common schema violations')[0] ?? '';
        expect(slice).toContain('depends_on_names');
        // State [] per item — the shape the decompose validator accepts.
        expect(slice).toContain('depends_on_names: []');
        expect(slice).toContain('exactly one batch item');
    });

    test('decompose validates the sidecar fails closed: array, unique batch names, name/dep coverage (R1)', () => {
        const validate = decomposeActions.find(
            (a) => a.kind === 'shell' && a.command.includes('idea-task-order.json') && a.command.includes('jq -e'),
        );

        expect(validate?.command).toContain('type == "array"');
        expect(validate?.command).toContain('unique');
        expect(validate?.command).toContain('depends_on_names');
        // F2 (0518 verify): bidirectional coverage — every batch name must appear in the
        // sidecar (a partial sidecar must not silently skip `task deps` for an unlisted item)
        // and sidecar names must themselves be unique.
        expect(validate?.command).toContain('($b[0] | map(.name)) - map(.name)');
        expect(validate?.command).toContain('(map(.name) | length) == (map(.name) | unique | length)');
    });

    test('batch-create-run captures --json result atomically before the done sentinel (R1)', () => {
        // 0824: the condensed program derives sentinel/result paths from the shared base P;
        // temp/mv atomicity and the jq verdict gate are unchanged.
        expect(batchRunCmd).toContain('P=".spur/run/$__runId-idea-batch-create"');
        expect(batchRunCmd).toContain('"$P-result.json.tmp"');
        expect(batchRunCmd).toContain('"$P.done"');
        expect(batchRunCmd).toContain('--json');
        expect(batchRunCmd).toContain('.created == (.wbs | length)');
    });

    test('batch-create-run keeps the CLI error for the next decompose attempt (1597 R3)', () => {
        expect(batchRunCmd).toContain('mv "$P-result.json.tmp" "$P-error.json"');
        // Re-entry cleanup may remove the temp file, never the kept error (the 1608 R3 split
        // moved cleanup into its own leading action, so the assertion is scoped to what matters).
        expect(batchRunCmd).not.toContain('rm -f "$P-error.json"');
        // Re-entry cleanup must not delete the kept error; the retry prompt names it.
        const cleanup = decomposeActions.find(
            (a) => a.kind === 'shell' && a.command.includes('idea-decompose-retry-count'),
        );
        expect(cleanup?.command).not.toContain('idea-batch-create-error');
        const agent = decomposeActions.find((a) => a.kind === 'agent.run');
        expect(agent?.input).toContain(`\${vars.__runId}-idea-batch-create-error.json`);
        expect(
            stateActions('decompose')
                .find((a) => a.kind === 'agent.run')
                ?.options?.inputs?.map((i) => i.path),
        ).toContain(`.spur/run/\${vars.__runId}-idea-batch-create-error.json`);
    });

    test('batch-create-run success flows through ready-prepare to finalize, then terminal handoff', () => {
        const toPrepare = edgeIndex('batch-create-run', 'ready-prepare');
        const prepareToFinalize = edgeIndex('ready-prepare', 'handoff-finalize');
        const toHandoff = DEF.transitions.findIndex(
            (t) => t.from === 'handoff-finalize' && t.to === 'handoff' && t.guard?.kind === 'always',
        );

        expect(toPrepare).toBeGreaterThanOrEqual(0);
        expect(prepareToFinalize).toBeGreaterThanOrEqual(0);
        expect(toHandoff).toBeGreaterThanOrEqual(0);
        // success edge stays guarded on the done sentinel; finalize entry and the
        // terminal edge are unconditional (evidence absence degrades, never blocks)
        expect(DEF.transitions[toPrepare]?.guard?.options?.command).toContain('idea-batch-create.done');
        expect(DEF.transitions[prepareToFinalize]?.guard?.kind).toBe('always');
    });

    test('ready-prepare writes and validates the run-scoped ready evidence sidecar (0788)', () => {
        const prepare = DEF.states.find((s) => s.id === 'ready-prepare');
        const agent = (prepare?.onEnter ?? []).find((a) => a.kind === 'agent.run');
        const shell = (prepare?.onEnter ?? []).find((a) => a.kind === 'shell');

        // 0824: the input carries only the operation, its vars and its output paths; the
        // checklist/digest guidance moved into the skill reference.
        expect(agent?.options?.input).toContain('references/planning-workflow.md');
        expect(agent?.options?.input).toContain('Ready preparation');
        expect(agent?.options?.input).toContain(`\${vars.__runId}-idea-batch-create-result.json`);
        expect(agent?.options?.input).toContain(`\${vars.__runId}-idea-ready.json`);
        // 0824 (spec:168): the output check is the answer file; expectFile was rejected on
        // idea-ready.json (spec:316) because a missing sidecar must degrade the handoff
        // recommendation to refineall, not fail the run.
        expect(agent?.options?.answerFile).toBe(`.spur/run/\${vars.__runId}-ready-prepare-answer.txt`);
        expect(agent?.options?.expectFile).toBe(agent?.options?.answerFile);
        // Fail-closed shape validation; absence is normalized to an empty sidecar so
        // the handoff degrades to refineall instead of failing the run.
        expect(shell?.options?.command).toContain('$__runId-idea-ready.json');
        expect(shell?.options?.command).toContain('jq -e');
        expect(shell?.options?.command).toContain('.status == "ready"');
        expect(shell?.options?.command).toContain('planningDigest');
    });

    test('the ready-prepare checklist and digest live in the planning-workflow reference (0824)', () => {
        const ref = readFileSync(
            join(import.meta.dir, '../../../../plugins/sp/skills/spur-dev/references/planning-workflow.md'),
            'utf8',
        );
        const slice = ref.split('**Ready preparation (ready-prepare, 0788).**')[1]?.split('## Step 6')[0] ?? '';
        expect(slice).toContain('computePlanningDigest');
        expect(slice).toContain('planningDigest');
        expect(slice).toContain('never fabricate evidence');
    });

    test('batch-create-run creates with --skip-ready; preparation is the ready-prepare stage (0788)', () => {
        expect(batchRunCmd).toContain('--skip-ready');
    });

    test('handoff-finalize delegates to `spur feature handoff` and fails closed (0824, PR-5)', () => {
        // 0824: the finalize shell only delegates. The zip/deps/refresh/check/report contract is
        // pinned by finalizeIdeaHandoff unit tests (idea-handoff.test.ts); no second shell
        // implementation may remain in the definition. Script-absorption PR-5 replaced the
        // plugin-script locator with the CLI verb, whose nonzero exit fails the action.
        expect(finalizeCmd).toBe('$spurBin feature handoff "$featureId" --run-id "$__runId" --no-logo');
        expect(finalizeCmd).not.toContain('script-root');
        expect(finalizeCmd).not.toContain('superskill script path');
        expect(finalizeCmd).not.toContain('task deps');
        expect(finalizeCmd).not.toContain('task check');
        expect(finalizeCmd).not.toContain('feature refresh');
    });

    test('terminal handoff is carried by the run.artifact, not a note (1007 R2)', () => {
        expect(handoffActions).not.toContain('note');
        expect(handoffArtifact?.path).toBe(`.spur/run/\${vars.__runId}-idea-handoff.md`);
        expect(handoffArtifact?.artifactKind).toBe('idea-handoff');
    });
});

/**
 * 0519: the four dogfood findings, locked as regression invariants, plus the no-surface guard.
 *
 * The 0515/0518 describe blocks above assert the presence of the hardened behavior. This block
 * pins the invariants a future edit must not break:
 *
 *   F1 — the handoff-finalize shell stays a locator wrapper around the bundled
 *        finalizeIdeaHandoff (zip → deps → refresh → check → report); a missing writer and a
 *        missing plugin twin fail closed (0824). The finalize contract itself is pinned on
 *        finalizeIdeaHandoff in idea-handoff.test.ts — no shell copy may return.
 *   F2 — the private order sidecar stays OUT of the public task-batch schema (R2 no-surface guard):
 *        the schema remains closed and carries no depends_on_names / dependencies / order field.
 */
describe('idea-pipeline definition — regression invariants and no-surface guard (0519)', () => {
    const finalizeCmd =
        DEF.states.find((s) => s.id === 'handoff-finalize')?.onEnter?.find((a) => a.kind === 'shell')?.options
            ?.command ?? '';

    test('handoff-finalize fails closed with exit 1 when the handoff inputs are missing (0824, PR-5)', () => {
        // R1 (0824): finalization must never be silently skipped. In a temp cwd with none of the
        // run's batch artifacts, `spur feature handoff` (the real CLI as spurBin) exits 1 naming
        // the failure, and the wrapper propagates it.
        const cwd = mkdtempSync(join(tmpdir(), 'idea-handoff-failclosed-'));
        try {
            const cli = join(import.meta.dir, '../../../../apps', 'cli', 'src', 'index.ts');
            const result = spawnSync('sh', ['-c', finalizeCmd], {
                cwd,
                encoding: 'utf8',
                env: { ...getEnvVars(), __runId: 'r-fc', featureId: 'F1', spurBin: `${process.execPath} ${cli}` },
            });
            expect(result.status).toBe(1);
            expect(result.stderr).toContain('idea-handoff: ');
            // No partial handoff report may appear.
            expect(() => readFileSync(join(cwd, '.spur/run/r-fc-idea-handoff.md'))).toThrow();
        } finally {
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('task-batch.schema.json stays closed and carries no order-sidecar field (R2)', () => {
        // F2: the private order sidecar (`depends_on_names`) is workflow-run data, never part of
        // the public batch-create input contract. The schema must remain closed (no additional
        // properties) and must not grow an order/dependency field — otherwise the no-surface
        // guard (0519 R2) breaks and the sidecar leaks into the documented batch surface.
        const schemaPath = join(import.meta.dir, '../../../../apps', 'cli', 'schemas', 'task-batch.schema.json');
        const schema = JSON.parse(readFileSync(schemaPath, 'utf8')) as {
            type: string;
            items: {
                type: string;
                additionalProperties?: boolean;
                properties: Record<string, unknown>;
            };
        };

        expect(schema.type).toBe('array');
        expect(schema.items.additionalProperties).toBe(false);
        for (const leaked of ['depends_on_names', 'dependencies', 'dependsOnNames', 'order']) {
            expect(schema.items.properties, `schema must not expose "${leaked}"`).not.toHaveProperty(leaked);
        }
    });

    test('task-batch.schema.json template enum and item keys match the Zod source of truth (1597 R1)', () => {
        const schemaPath = join(import.meta.dir, '../../../../apps', 'cli', 'schemas', 'task-batch.schema.json');
        const schema = JSON.parse(readFileSync(schemaPath, 'utf8')) as {
            items: { properties: Record<string, unknown> & { template: { enum: string[] } } };
        };

        expect(schema.items.properties.template.enum).toEqual([...TASK_VARIANTS]);
        expect(Object.keys(schema.items.properties).sort()).toEqual(Object.keys(taskBatchItemSchema.shape).sort());
    });
});

// ─── 0887: idea-pipeline robustness (verbatim idea, coverage gate, prompt contracts) ───

function stateActions(stateId: string): Action[] {
    return DEF.states.find((s) => s.id === stateId)?.onEnter ?? [];
}

function agentPrompt(stateId: string): string {
    const action = stateActions(stateId).find((a) => a.kind === 'agent.run');
    expect(action, `state "${stateId}" must carry an agent.run`).toBeDefined();
    return String(action?.options?.input ?? '');
}

describe('idea-pipeline definition — 0887 robustness contract', () => {
    test('R2: every model-bearing stage prompt treats the idea-input artifact as the authoritative ask', () => {
        for (const state of [
            'discovery',
            'feature-create',
            'ac-generate',
            'system-design',
            'decompose',
            'ready-prepare',
        ]) {
            expect(agentPrompt(state), `${state} prompt must reference idea-input.md`).toContain('-idea-input.md');
        }
    });

    test('R3: discovery requires the mandatory Requirement inventory section with I<n> items', () => {
        const prompt = agentPrompt('discovery');
        expect(prompt).toContain('## Requirement inventory');
        expect(prompt).toContain('[unclear:');
        expect(prompt).toContain('[deferred:');
    });

    test('R4: ac-generate measures requirement coverage via the idea-ac-check gate --inventory flag', () => {
        const actions = stateActions('ac-generate');
        const kinds = actions.map((a) => a.kind);
        expect(kinds).toContain('command.gate');
        const gate = actions.find((a) => a.kind === 'command.gate');
        const args = ((gate?.options as { args?: string[] } | undefined)?.args ?? []) as string[];
        // 1004 R2: coverage folds into the recorded gate — no separate soft coverage shell.
        expect(args).toContain('--inventory');
        // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting the literal YAML template, not interpolating
        expect(args).toContain('.spur/run/${vars.__runId}-idea-eval-report.md');
        // The retired standalone coverage shell must not resurface.
        expect(
            actions
                .filter((a) => a.kind === 'shell')
                .some((a) => String(a.options?.command).includes('coverage-check')),
        ).toBe(false);
    });

    test('R4: the two taste gates plus the handoff chaining gate are the decision points (1250 R2, 1548 R3)', () => {
        const gateStates = DEF.states
            .filter((s) => (s.onEnter ?? []).some((a) => a.kind === 'hitl.confirm'))
            .map((s) => s.id);
        // G82 1548 R3 adds `handoff-confirm`: dispatching a batch is an operator choice, so it is a
        // decision point too — and it is bound `decision: {mode: never}` so nothing answers it.
        expect(gateStates.sort()).toEqual(['design-approval', 'handoff-confirm', 'idea-eval']);
        const handoffGate = DEF.states.find((s) => s.id === 'handoff-confirm');
        const confirm = (handoffGate?.onEnter ?? []).find((a) => a.kind === 'hitl.confirm');
        expect(confirm?.options).toMatchObject({ decision: { mode: 'evidence' } });
    });

    test('R5: ac-generate prompt carries the verbatim-title rule', () => {
        const prompt = agentPrompt('ac-generate');
        expect(prompt).toContain('# covers:');
        expect(prompt).toContain('byte-identical');
    });

    test('R6: feature-create prompt names the .ref.id --json envelope', () => {
        expect(agentPrompt('feature-create')).toContain('.ref.id');
    });
});
