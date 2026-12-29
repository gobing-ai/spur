/**
 * task-pipeline evidence chain (D65 1239, ADR-140).
 *
 * RE-KEYED, not replaced: this suite used to pin the ADR-071 proof chain (one canonical
 * `proofDigest`, `proof.fingerprint` captures at quality-gate/review/verify entry, digest-bound
 * receipt preconditions, the `run.artifact` verdict registration). Task 1239 removed that chain
 * and this file now pins the evidence model that replaced it, on the same structural discipline:
 *
 * - the run's evidence is the tree-hash gate receipt (`spur task gate` writes
 *   `.spur/run/<wbs>-check-receipt.json` keyed by the git tree it captures itself, D65 R11), the
 *   review verdict artifact (`spur task verdict --from-answer` over the reviewer's requirement
 *   traceability, D65 R2), and the status tokens the transitions read;
 * - nothing reads a proof digest; the retired names must not come back silently;
 * - every guard is EXECUTED against staged artifacts (the 0943/0874 discipline), so a guard whose
 *   boolean silently changes fails here.
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { parse as parseYaml } from 'yaml';
import { FINDINGS_PATTERN, runShellCommand } from '../../src/services/quality-gate';
import { FileReadIntoVarActionRunner } from '../../src/workflow/actions/file-read-into-var';

interface Action {
    kind: string;
    onError?: string;
    options?: Record<string, unknown>;
}
interface Guard {
    kind: string;
    options?: { command?: string };
}
interface Transition {
    from: string;
    to: string;
    terminalReason?: string;
    description?: string;
    guard?: Guard;
}
interface StateDef {
    id: string;
    description?: string;
    pause?: boolean;
    onEnter?: Action[];
    /** 1555 R6: escalate consumes the answered question here, on the way out. */
    onExit?: Action[];
}
interface WorkflowDef {
    name: string;
    version: string;
    iterationBound?: number;
    initialState?: string;
    terminalStates?: string[];
    failureStates?: string[];
    vars?: Record<string, string>;
    states: StateDef[];
    transitions: Transition[];
}

// The 'config' segment is split to comply with the sp-runtime-path rule (config/{workflows|...} literal ban).
const WORKFLOWS_DIR = join(import.meta.dir, '../../../../config', 'workflows');
const DEF = parseYaml(readFileSync(join(WORKFLOWS_DIR, 'task-pipeline.yaml'), 'utf8')) as WorkflowDef;

const SPUR_CLI = [process.execPath, join(import.meta.dir, '../../../../apps/cli/src/index.ts')];
const SPUR_BIN = SPUR_CLI.join(' ');

/** The literal YAML var template (`${vars.x}`) the definition carries — asserted, never interpolated. */
const VAR = (name: string): string => ['$', '{vars.', name, '}'].join('');

const stateOf = (id: string): StateDef | undefined => DEF.states.find((s) => s.id === id);
const actionsOf = (id: string): Action[] => stateOf(id)?.onEnter ?? [];
const kindsOf = (id: string): string[] => actionsOf(id).map((a) => a.kind);
const actionOf = (id: string, kind: string, needle?: string): Action | undefined =>
    actionsOf(id).find(
        (a) => a.kind === kind && (needle === undefined || JSON.stringify(a.options ?? {}).includes(needle)),
    );
const cmdOf = (id: string, needle: string): string => {
    const action = actionOf(id, 'shell', needle);
    if (action === undefined) throw new Error(`no shell in ${id} mentioning ${needle}`);
    return String(action.options?.command ?? '');
};
/** One shell from a state's onExit (1555 R6: the answer is consumed on the way out of escalate). */
const exitCmdOf = (id: string, needle: string): string => {
    const action = (stateOf(id)?.onExit ?? []).find(
        (a) => a.kind === 'shell' && JSON.stringify(a.options ?? {}).includes(needle),
    );
    if (action === undefined) throw new Error(`no onExit shell in ${id} mentioning ${needle}`);
    return String(action.options?.command ?? '');
};
const guardOf = (from: string, to: string, index = 0): string => {
    const edges = DEF.transitions.filter((t) => t.from === from && t.to === to);
    return edges[index]?.guard?.options?.command ?? '';
};

/** Run a shell in `dir` with the workflow vars exported as the engine exports them. */
function runSh(
    script: string,
    cwd: string,
    vars: Record<string, string> = {},
): { code: number; stdout: string; stderr: string } {
    const run = Bun.spawnSync(['sh', '-c', script], {
        cwd,
        env: { ...getEnvVars(), ...vars },
        stdout: 'pipe',
        stderr: 'pipe',
    });
    return { code: run.exitCode ?? -1, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

/** First passing edge in declaration order — the engine's routing decision. */
function firstPassingEdge(from: string, cwd: string, vars: Record<string, string>): string {
    for (const edge of DEF.transitions.filter((t) => t.from === from)) {
        if (edge.guard?.kind === 'always') return edge.to;
        if (edge.guard?.kind !== 'shell') continue;
        if (runSh(edge.guard.options?.command ?? '', cwd, vars).code === 0) return edge.to;
    }
    throw new Error(`no passing edge out of ${from} — the run would hang`);
}

/** Run the source CLI in `dir`; throws on a non-zero exit. */
function spurIn(dir: string, args: string[]): string {
    const run = Bun.spawnSync([...SPUR_CLI, ...args, '--no-logo'], {
        cwd: dir,
        env: { ...getEnvVars() },
        stdout: 'pipe',
        stderr: 'pipe',
    });
    if (run.exitCode !== 0) throw new Error(`spur ${args.join(' ')} failed: ${run.stderr.toString()}`);
    return run.stdout.toString();
}

/** A staged project: a real git repo with one tracked file and a created task. */
function stage(): { dir: string; wbs: string; cleanup: () => void } {
    const dir = mkdtempSync(join(tmpdir(), 'tp-evidence-'));
    const git = (args: string[]): void => {
        const run = Bun.spawnSync(['git', ...args], { cwd: dir, stdout: 'pipe', stderr: 'pipe' });
        if (run.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr.toString()}`);
    };
    git(['init', '-q']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'test']);
    // The gate's receipt is keyed by the tracked tree, and the real project gitignores `.spur/`
    // (run artifacts must not move the tree hash) — mirror that here.
    writeFileSync(join(dir, '.gitignore'), '.spur/\n');
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src/index.ts'), 'export const start = 1;\n');
    git(['add', '.']);
    git(['commit', '-qm', 'base']);
    const created = JSON.parse(spurIn(dir, ['task', 'create', '--skip-ready', 'Evidence fixture', '--json'])) as {
        wbs: string;
    };
    return { dir, wbs: created.wbs, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Replace one task section body through the CLI (the reviewer's write path). */
function setSection(dir: string, wbs: string, section: string, body: string): void {
    const path = join(dir, `${section}-body.md`);
    writeFileSync(path, body);
    spurIn(dir, ['task', 'update', wbs, '--section', section, '--from-file', path]);
}

const REVIEW_HEAD = '| Priority | Finding | Location | Disposition |\n| --- | --- | --- | --- |\n';

/** Write the reviewer's answer and return its path (the pipeline's answerFile). */
function writeReviewAnswer(dir: string, runId: string, body: string): string {
    mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
    const path = join(dir, '.spur/run', `${runId}-review-answer.txt`);
    writeFileSync(path, body);
    return path;
}

/**
 * Execute a typed `command.gate` exactly as the engine does: run the argv, then write the typed
 * token (PASS|FAIL|BLOCKED from the exit code) to the result file (1234 §3.3).
 */
function runTypedGate(
    dir: string,
    resultFile: string,
    args: string[],
    vars: Record<string, string> = {},
): 'PASS' | 'FAIL' | 'BLOCKED' {
    const run = Bun.spawnSync([...SPUR_CLI, ...args, '--no-logo'], {
        cwd: dir,
        env: { ...getEnvVars(), ...vars },
        stdout: 'pipe',
        stderr: 'pipe',
    });
    const code = run.exitCode ?? -1;
    const token = code === 0 ? 'PASS' : code === 1 ? 'FAIL' : 'BLOCKED';
    mkdirSync(join(dir, '.spur/run'), { recursive: true });
    writeFileSync(join(dir, resultFile), `${token}\n`);
    return token;
}

describe('task-pipeline evidence chain — graph and pause invariants', () => {
    test('the graph is the policy-gated design states plus the six working states and the two terminals', () => {
        expect(DEF.states.map((s) => s.id)).toEqual([
            'precheck',
            'design',
            'design-approval',
            'implement',
            'escalate',
            'gate',
            'remediate',
            'review',
            'done',
            'failed',
        ]);
        expect(DEF.terminalStates).toEqual(['done', 'failed']);
        expect(DEF.failureStates).toEqual(['failed']);
        expect(DEF.initialState).toBe('precheck');
        expect(DEF.version).toBe('10');
    });

    test('no state pauses: the only pause in a run is the host executor transform (1232)', () => {
        expect(DEF.states.filter((s) => s.pause === true).map((s) => s.id)).toEqual([]);
    });
});

describe('task-pipeline evidence chain — the gate state owns the quality gate (D65 R2)', () => {
    test('one typed command.gate over `spur task gate`, mode by visit, soft outcome', () => {
        const gates = DEF.states.flatMap((s) => (s.onEnter ?? []).map((a) => ({ state: s.id, action: a })));
        const qualityGate = gates.filter(({ action }) => {
            const args = action.options?.args;
            return Array.isArray(args) && args[0] === 'task' && args[1] === 'gate';
        });
        expect(qualityGate.map((g) => g.state)).toEqual(['gate']);
        const options = qualityGate[0]?.action.options as Record<string, unknown> | undefined;
        expect(options?.id).toBe('quality-gate');
        expect(options?.executable).toBe(VAR('spurBin'));
        expect(options?.args).toEqual(['task', 'gate', VAR('wbs'), VAR('gateMode'), '--no-logo']);
        expect(options?.resultFile).toBe(`.spur/run/${VAR('__runId')}-gate.status`);
        expect(options?.softFail).toBe(true);
        // Nothing else in the graph shells out to the gate.
        for (const state of DEF.states) {
            for (const action of state.onEnter ?? []) {
                if (state.id === 'gate') continue;
                expect(JSON.stringify(action.options ?? {}).includes('task gate'), state.id).toBe(false);
            }
        }
    });

    test('behavioral: the visit counter selects run, then recheck, then honours the deferred policy', () => {
        const dir = mkdtempSync(join(tmpdir(), 'tp-gate-mode-'));
        try {
            const vars = { wbs: '1239', __runId: 'run-mode', deferQualityGate: 'false' };
            const bump = cmdOf('gate', 'gate-visit.txt');
            const select = cmdOf('gate', '-gate-mode.txt');
            const modeNow = (): string => readFileSync(join(dir, '.spur/run', '1239-gate-mode.txt'), 'utf8').trim();
            expect(runSh(bump, dir, vars).code).toBe(0);
            expect(runSh(select, dir, vars).code).toBe(0);
            expect(modeNow()).toBe('run');
            for (const expected of ['recheck', 'recheck']) {
                expect(runSh(bump, dir, vars).code).toBe(0);
                expect(runSh(select, dir, vars).code).toBe(0);
                expect(modeNow()).toBe(expected);
            }
            // The opt-in batch policy outranks the visit: the light tier writes the DEFERRED token.
            expect(runSh(bump, dir, { ...vars, deferQualityGate: 'true' }).code).toBe(0);
            expect(runSh(select, dir, { ...vars, deferQualityGate: 'true' }).code).toBe(0);
            expect(modeNow()).toBe('deferred');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a green visit requires BOTH the typed PASS and the gate own full-tier PASS token', () => {
        const dir = mkdtempSync(join(tmpdir(), 'tp-gate-pass-'));
        try {
            const vars = { wbs: '1239', __runId: 'run-pass', deferQualityGate: 'false' };
            const guard = guardOf('gate', 'review', 0);
            const write = (typed: string, token: string): void => {
                mkdirSync(join(dir, '.spur/run'), { recursive: true });
                writeFileSync(join(dir, '.spur/run', 'run-pass-gate.status'), typed);
                writeFileSync(join(dir, '.spur/run', '1239-test-gate.status'), token);
            };
            write('PASS\n', 'PASS\n');
            expect(runSh(guard, dir, vars).code).toBe(0);
            // A red gate, a blocked visit, and a stale PASS without the typed PASS all refuse review.
            write('PASS\n', 'FAIL\n');
            expect(runSh(guard, dir, vars).code).not.toBe(0);
            write('FAIL\n', 'PASS\n');
            expect(runSh(guard, dir, vars).code).not.toBe(0);
            write('BLOCKED\n', 'PASS\n');
            expect(runSh(guard, dir, vars).code).not.toBe(0);
            // 1111 R2: DEFERRED rides only under the opt-in policy, on its own edge.
            const deferredGuard = guardOf('gate', 'review', 1);
            write('PASS\n', 'DEFERRED\n');
            expect(runSh(deferredGuard, dir, vars).code).not.toBe(0);
            expect(runSh(deferredGuard, dir, { ...vars, deferQualityGate: 'true' }).code).toBe(0);
            expect(runSh(guard, dir, { ...vars, deferQualityGate: 'true' }).code).not.toBe(0);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a BLOCKED visit routes to failed before any failure-class edge can claim it', () => {
        const edges = DEF.transitions.filter((t) => t.from === 'gate').map((t) => t.to);
        // PASS (×2) first, then the blocked edge, then stop/cap/fix/defense.
        expect(edges).toEqual(['review', 'review', 'failed', 'failed', 'failed', 'remediate', 'failed']);
        const dir = mkdtempSync(join(tmpdir(), 'tp-gate-blocked-'));
        try {
            mkdirSync(join(dir, '.spur/run'), { recursive: true });
            writeFileSync(join(dir, '.spur/run', 'run-b-gate.status'), 'BLOCKED\n');
            const vars = { wbs: '1239', __runId: 'run-b', qualityGateMaxFixAttempts: '2' };
            expect(firstPassingEdge('gate', dir, vars)).toBe('failed');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('behavioral: a failed gate routes to remediate, which bumps the counter and re-gates in recheck', () => {
        const dir = mkdtempSync(join(tmpdir(), 'tp-gate-loop-'));
        try {
            mkdirSync(join(dir, '.spur/run'), { recursive: true });
            const vars = {
                wbs: '1239',
                __runId: 'run-loop',
                qualityGateMaxFixAttempts: '2',
                deferQualityGate: 'false',
                mutationPolicy: 'code',
                spurBin: SPUR_BIN,
            };
            // Visit 1: run, red.
            runSh(cmdOf('gate', 'gate-visit.txt'), dir, vars);
            runSh(cmdOf('gate', '-gate-mode.txt'), dir, vars);
            expect(readFileSync(join(dir, '.spur/run', '1239-gate-mode.txt'), 'utf8').trim()).toBe('run');
            writeFileSync(join(dir, '.spur/run', 'run-loop-gate.status'), 'FAIL\n');
            writeFileSync(join(dir, '.spur/run', '1239-test-gate.status'), 'FAIL\n');
            writeFileSync(join(dir, '.spur/run', '1239-test-fix-attempt'), '2\n');
            writeFileSync(join(dir, '.spur/run', 'run-loop-review-fix-attempt'), '2\n');
            writeFileSync(join(dir, '.spur/run', '1239-task-failure-class.decision'), '{"value":"fix"}\n');
            expect(firstPassingEdge('gate', dir, vars)).toBe('remediate');
            // The remediation hop counts its attempt on the gate lane: legacy WBS and review
            // counters are not the gate lane's budget.
            runSh(cmdOf('remediate', 'fix-attempt'), dir, vars);
            expect(readFileSync(join(dir, '.spur/run', 'run-loop-gate-fix-attempt'), 'utf8').trim()).toBe('1');
            expect(readFileSync(join(dir, '.spur/run', '1239-test-fix-attempt'), 'utf8').trim()).toBe('2');
            expect(readFileSync(join(dir, '.spur/run', 'run-loop-review-fix-attempt'), 'utf8').trim()).toBe('2');
            // Re-entry re-gates: the visit counter now selects the recheck mode.
            runSh(cmdOf('gate', 'gate-visit.txt'), dir, vars);
            runSh(cmdOf('gate', '-gate-mode.txt'), dir, vars);
            expect(readFileSync(join(dir, '.spur/run', '1239-gate-mode.txt'), 'utf8').trim()).toBe('recheck');
            // And a still-red gate cannot reach review.
            writeFileSync(join(dir, '.spur/run', 'run-loop-gate.status'), 'FAIL\n');
            expect(firstPassingEdge('gate', dir, vars)).toBe('remediate');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('R1/R3 AC1: fresh run ignores legacy WBS, stale deferred mode and exhausted prior-run counters', () => {
        const dir = mkdtempSync(join(tmpdir(), 'tp-run-scoped-'));
        try {
            const run = join(dir, '.spur/run');
            mkdirSync(run, { recursive: true });
            const vars = {
                wbs: '1239',
                __runId: 'run-new',
                qualityGateMaxFixAttempts: '2',
                reviewGateMaxFixAttempts: '2',
                deferQualityGate: 'true',
                mutationPolicy: 'code',
                spurBin: SPUR_BIN,
            };
            // Legacy WBS artifacts and an exhausted prior run's counters, plus a stale mode file.
            writeFileSync(join(run, '1239-test-fix-attempt'), '2\n');
            writeFileSync(join(run, '1239-gate-mode.txt'), 'deferred\n');
            writeFileSync(join(run, 'run-old-gate-fix-attempt'), '2\n');
            writeFileSync(join(run, 'run-old-review-fix-attempt'), '2\n');
            writeFileSync(join(run, 'run-old-gate-visits'), '4\n');

            // First gate visit of the new run: the deferred policy writes its own mode.
            runSh(cmdOf('gate', 'gate-visit.txt'), dir, vars);
            runSh(cmdOf('gate', '-gate-mode.txt'), dir, vars);
            expect(readFileSync(join(run, '1239-gate-mode.txt'), 'utf8').trim()).toBe('deferred');

            // A deferred success (typed PASS + DEFERRED token) reaches review.
            writeFileSync(join(run, 'run-new-gate.status'), 'PASS\n');
            writeFileSync(join(run, '1239-test-gate.status'), 'DEFERRED\n');
            expect(firstPassingEdge('gate', dir, vars)).toBe('review');

            // First non-PASS review: the review lane is under its cap and routes to remediate.
            writeFileSync(join(run, '1239-review.status'), 'FAIL\n');
            writeFileSync(join(run, '1239-approval.status'), 'APPROVED\n');
            expect(firstPassingEdge('review', dir, vars)).toBe('remediate');
            runSh(cmdOf('remediate', 'fix-attempt'), dir, vars);
            expect(readFileSync(join(run, 'run-new-review-fix-attempt'), 'utf8').trim()).toBe('1');
            expect(existsSync(join(run, 'run-new-gate-fix-attempt'))).toBe(false);
            expect(readFileSync(join(run, '1239-test-fix-attempt'), 'utf8').trim()).toBe('2');
            expect(readFileSync(join(run, 'run-old-review-fix-attempt'), 'utf8').trim()).toBe('2');

            // Same-run routing retains its own count: second repair, then exhausted.
            expect(firstPassingEdge('review', dir, vars)).toBe('remediate');
            runSh(cmdOf('remediate', 'fix-attempt'), dir, vars);
            expect(readFileSync(join(run, 'run-new-review-fix-attempt'), 'utf8').trim()).toBe('2');
            expect(firstPassingEdge('review', dir, vars)).toBe('failed');

            // Independent gate lane: the exhausted review cap does not stop a gate repair.
            writeFileSync(join(run, 'run-new-gate.status'), 'FAIL\n');
            writeFileSync(join(run, '1239-test-gate.status'), 'FAIL\n');
            writeFileSync(join(run, '1239-task-failure-class.decision'), '{"value":"fix"}\n');
            expect(firstPassingEdge('gate', dir, vars)).toBe('remediate');
            runSh(cmdOf('remediate', 'fix-attempt'), dir, vars);
            expect(readFileSync(join(run, 'run-new-gate-fix-attempt'), 'utf8').trim()).toBe('1');
            expect(readFileSync(join(run, 'run-new-review-fix-attempt'), 'utf8').trim()).toBe('2');
            expect(firstPassingEdge('gate', dir, vars)).toBe('remediate');
            runSh(cmdOf('remediate', 'fix-attempt'), dir, vars);
            expect(readFileSync(join(run, 'run-new-gate-fix-attempt'), 'utf8').trim()).toBe('2');
            expect(firstPassingEdge('gate', dir, vars)).toBe('failed');

            // Another run ID starts clean: its first visit is `run` (full mode), then `recheck`.
            const nextVars = {
                ...vars,
                __runId: 'run-next',
                deferQualityGate: 'false',
            };
            runSh(cmdOf('gate', 'gate-visit.txt'), dir, nextVars);
            runSh(cmdOf('gate', '-gate-mode.txt'), dir, nextVars);
            expect(readFileSync(join(run, '1239-gate-mode.txt'), 'utf8').trim()).toBe('run');
            writeFileSync(join(run, 'run-next-gate.status'), 'FAIL\n');
            writeFileSync(join(run, '1239-test-gate.status'), 'FAIL\n');
            expect(firstPassingEdge('gate', dir, nextVars)).toBe('remediate');
            runSh(cmdOf('gate', 'gate-visit.txt'), dir, nextVars);
            runSh(cmdOf('gate', '-gate-mode.txt'), dir, nextVars);
            expect(readFileSync(join(run, '1239-gate-mode.txt'), 'utf8').trim()).toBe('recheck');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('behavioral: remediate projects the review answer only on the review lane, never after a red gate', () => {
        const dir = mkdtempSync(join(tmpdir(), 'tp-remediate-lane-'));
        try {
            const run = join(dir, '.spur/run');
            mkdirSync(run, { recursive: true });
            const vars = { wbs: '1239', __runId: 'run-lane' };
            const project = cmdOf('remediate', 'review lane');
            const log = join(run, '1239-test-gate.log');
            // A review FAIL earlier in this run left its decision row and answer behind.
            writeFileSync(join(run, '1239-review-failure-class.decision'), '{"value":"fix"}\n');
            writeFileSync(join(run, 'run-lane-review-answer.txt'), 'STALE REVIEW FINDING\n');

            // Review lane: the gate this run last produced is green, so the answer is the input.
            writeFileSync(join(run, 'run-lane-gate.status'), 'PASS\n');
            writeFileSync(log, 'gate output\n');
            expect(runSh(project, dir, vars).code).toBe(0);
            expect(readFileSync(log, 'utf8')).toContain('STALE REVIEW FINDING');

            // Gate lane: the recheck after that repair went red — the fixer gets the gate log only.
            writeFileSync(join(run, 'run-lane-gate.status'), 'FAIL\n');
            writeFileSync(log, 'gate output\n');
            expect(runSh(project, dir, vars).code).toBe(0);
            expect(readFileSync(log, 'utf8')).toBe('gate output\n');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('behavioral: a first-pass-green gate seeds remediate findings from the review answer (1473 R3)', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'tp-review-lane-findings-'));
        try {
            const run = join(dir, '.spur', 'run');
            mkdirSync(run, { recursive: true });
            const vars = { wbs: '1473', __runId: 'run-green' };
            const seed = cmdOf('remediate', 'test-gate.findings');
            const findings = join(run, '1473-test-gate.findings');
            writeFileSync(join(run, '1473-test-gate.log'), 'green gate output\n');
            writeFileSync(
                join(run, 'run-green-review-answer.txt'),
                'Verdict: PARTIAL\n\n| P1 | `src/a.ts:12` drops the option |\n',
            );
            writeFileSync(join(run, 'run-green-gate.status'), 'PASS\n');
            // The review lane reaches remediate with a green gate: no findings artifact exists.
            expect(existsSync(findings)).toBe(false);
            expect(runSh(seed, dir, vars).code).toBe(0);
            expect(readFileSync(findings, 'utf8')).toContain('src/a.ts:12');

            // The read the YAML declares succeeds on the seeded file…
            const read = actionOf('remediate', 'file.read.into-var', 'gateFindings');
            const readPath = String(read?.options?.path ?? '').replace(VAR('wbs'), vars.wbs);
            const readVars = { wbs: vars.wbs, runId: 'run-green', stateOrNodeId: 'remediate', workdir: dir };
            const seeded = await new FileReadIntoVarActionRunner(createNodeFileSystem()).execute(
                { path: readPath, var: 'gateFindings', missing: read?.options?.missing },
                { ...readVars, vars: {}, env: {} },
            );
            expect(seeded.ok).toBe(true);
            expect(seeded.setVars?.gateFindings).toContain('src/a.ts:12');

            // …and the gate-red lane's own findings survive the same actions byte-identically.
            const gateFindings = 'src/b.ts:99 ';
            writeFileSync(findings, gateFindings);
            writeFileSync(join(run, 'run-green-gate.status'), 'FAIL\n');
            expect(runSh(seed, dir, vars).code).toBe(0);
            expect(readFileSync(findings, 'utf8')).toBe(gateFindings);

            // The YAML's anchor ERE mirrors the gate's own extractor — one pattern, two readers.
            const ere = /grep -oE '([^']+)'/.exec(seed)?.[1];
            expect(ere).toBe(FINDINGS_PATTERN.source);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('R11 behavioral: a PASS receipt keyed by the unchanged tree is reused, and a code edit invalidates it', () => {
        const staged = stage();
        try {
            const vars = { qualityGateCmd: 'true', gateProbeCmd: '' };
            const gateRun = (): { token: string; stdout: string } => {
                const run = Bun.spawnSync(
                    [...SPUR_CLI, 'task', 'gate', staged.wbs, 'run', '--cmd', 'true', '--probe-cmd', '', '--no-logo'],
                    {
                        cwd: staged.dir,
                        env: {
                            ...getEnvVars(),
                            qualityGateCmd: vars.qualityGateCmd,
                            gateProbeCmd: vars.gateProbeCmd,
                            SPUR_GATE_LOCK_DIR: join(staged.dir, '.lock'),
                        },
                        stdout: 'pipe',
                        stderr: 'pipe',
                    },
                );
                return { token: run.exitCode === 0 ? 'PASS' : 'FAIL', stdout: run.stdout.toString() };
            };
            // First visit: the gate runs and binds a receipt to the tree it captured.
            expect(gateRun().token).toBe('PASS');
            const receipt = JSON.parse(
                readFileSync(join(staged.dir, '.spur/run', `${staged.wbs}-check-receipt.json`), 'utf8'),
            ) as { status: string; inputDigest?: string; tier?: string; wbs?: string };
            expect(receipt.status).toBe('PASS');
            expect(receipt.tier).toBe('full');
            expect(receipt.wbs).toBe(staged.wbs);
            expect(receipt.inputDigest?.length ?? 0).toBeGreaterThan(0);

            // Second visit on the same tree: the receipt is reused, the check does not run.
            const reused = gateRun();
            expect(reused.token).toBe('PASS');
            expect(reused.stdout).toContain('check.reused');
            expect(readFileSync(join(staged.dir, '.spur/run', `${staged.wbs}-test-gate.log`), 'utf8')).toContain(
                'check.reused',
            );

            // A tracked code edit moves the tree, so the receipt is no longer this tree's evidence.
            writeFileSync(join(staged.dir, 'src/index.ts'), 'export const start = 2;\n');
            const rerun = gateRun();
            expect(rerun.token).toBe('PASS');
            expect(rerun.stdout).not.toContain('check.reused');
        } finally {
            staged.cleanup();
        }
        // Three real gate invocations, each spawning the project's check command from inside the
        // suite that check command runs. 30s was a bound on a quiet box, not on the work: under a
        // loaded full-gate run the same test needs ~40s, so the bound (never an assertion) moved.
    }, 120000);
});

describe('task-pipeline evidence chain — review certifies (D65 R2)', () => {
    test('the certification order is pinned: review → verdict → status → approval (1262 R6: no decide)', () => {
        // 1262 R6 retired the `review-failure-class` decide: the review status file plus the
        // attempt cap is the whole remediation signal, so the state carries no model call.
        // G74 batch (2026-10-24) adds the pre-verdict shell that materialises the agent-written
        // `-review-cert.md` (falling back to the captured answer), so the verdict lint reads what
        // the reviewer WROTE rather than its final chat line.
        // F97 1589 R1 prepends the attempt reset + evidence capture: a later attempt can never be
        // certified by an earlier one's artifacts, and every MET row resolves against a manifest
        // this attempt captured. The pre-verdict shell still materialises the agent-written
        // `-review-cert.md`, so the verdict lint reads what the reviewer WROTE, not its chat line.
        expect(kindsOf('review')).toEqual([
            'command.gate',
            'agent.run',
            'shell',
            'command.gate',
            'shell',
            'hitl.confirm',
            'shell',
            // 1609 R3: the interactive operator override settles the gate-evidence outcome.
            'shell',
            // D96113 1590: the opt-in evidence shadow runs last, after every lifecycle token.
            'shell',
            'decide',
        ]);
        const options = actionOf('review', 'agent.run')?.options as Record<string, unknown> | undefined;
        expect(String(options?.input)).toContain(`/sp:dev-review --tasks ${VAR('wbs')} --auto`);
        // 0943 R1/R2: the resolved lane sets the review depth (fast  functional-only).
        expect(String(options?.input)).toContain(`--focus ${VAR('reviewFocus')}`);
        expect(options?.freshSession).toBe(true);
        expect(options?.role).toBe('reviewer');
        expect(options?.compareExecutorWith).toBe('implement');
        // F97 1589 R1: the attempt reset clears the previous attempt's reviewer output and the
        // capture step writes this attempt's manifest before the reviewer is dispatched.
        const evidence = actionOf('review', 'command.gate', 'review-evidence')?.options as
            | Record<string, unknown>
            | undefined;
        expect(evidence?.args).toEqual(['task', 'review-evidence', VAR('wbs'), '--run', VAR('__runId')]);
        // The verdict gate reads the TYPED cert and keeps the Markdown cert as the absent-input
        // fallback only — never as a rescue for a rejected typed submission (F97 1589 R2).
        const verdict = actionOf('review', 'command.gate', 'review-verdict')?.options as
            | Record<string, unknown>
            | undefined;
        expect(verdict?.args).toEqual([
            'task',
            'verdict',
            VAR('wbs'),
            '--from-answer',
            `.spur/run/${VAR('__runId')}-review-cert.json`,
            '--fallback-answer',
            // The cert file the reviewer writes itself; the shell above falls back to the captured answer.
            `.spur/run/${VAR('__runId')}-review-cert.md`,
        ]);
        expect(verdict?.softFail).toBe(true);
        // Derivation only: the gate already ran the tests.
        expect(verdict?.timeoutMs).toBe('120000');
    });

    test('behavioral: MET rows certify PASS; an UNMET requirement cannot certify, so done is unreachable', () => {
        const staged = stage();
        try {
            setSection(staged.dir, staged.wbs, 'Requirements', '- [ ] R1. Do the thing.\n- [ ] R2. Do both.\n');
            setSection(
                staged.dir,
                staged.wbs,
                'Review',
                `${REVIEW_HEAD}| P4 (advisory) | Note | src/index.ts:1 | ACCEPTED |\n\nVerdict: PASS\n`,
            );
            const vars = {
                wbs: staged.wbs,
                __runId: 'run-cert',
                spurBin: SPUR_BIN,
                profile: 'auto',
                reviewGateMaxFixAttempts: '2',
            };
            const fold = cmdOf('review', '-review.status');
            const statusNow = (): string =>
                readFileSync(join(staged.dir, '.spur/run', `${staged.wbs}-review.status`), 'utf8').trim();

            // A review that finds R2 UNMET derives FAIL, folds FAIL, and never reaches the close.
            writeReviewAnswer(
                staged.dir,
                'run-cert',
                'Verdict: PASS\n\n| Req | Status | Evidence |\n| --- | --- | --- |\n' +
                    '| R1 | MET | `src/index.ts:1` does the thing |\n' +
                    '| R2 | UNMET | nothing implements the second half |\n',
            );
            const unmet = runTypedGate(
                staged.dir,
                '.spur/run/run-cert-review-verdict.status',
                ['task', 'verdict', staged.wbs, '--from-answer', `.spur/run/run-cert-review-answer.txt`],
                vars,
            );
            expect(unmet).toBe('FAIL');
            expect(
                JSON.parse(readFileSync(join(staged.dir, '.spur/run', `${staged.wbs}-verdict.json`), 'utf8')).verdict,
            ).toBe('FAIL');
            expect(runSh(fold, staged.dir, vars).code).toBe(0);
            expect(statusNow()).toBe('FAIL');
            writeFileSync(join(staged.dir, '.spur/run', `${staged.wbs}-approval.status`), 'APPROVED\n');
            // 1262 R6/AC6: under the attempt cap a non-PASS review routes to remediate on the
            // status file alone — no review-failure-class decision is read or written.
            expect(firstPassingEdge('review', staged.dir, vars)).toBe('remediate');
            expect(existsSync(join(staged.dir, '.spur/run', `${staged.wbs}-review-failure-class.decision`))).toBe(
                false,
            );

            // The same reviewer, every requirement MET, certifies and the close is reachable.
            writeReviewAnswer(
                staged.dir,
                'run-cert',
                'Verdict: PASS\n\n| Req | Status | Evidence |\n| --- | --- | --- |\n' +
                    '| R1 | MET | `src/index.ts:1` does the thing |\n' +
                    '| R2 | MET | `src/index.ts:2` does both |\n',
            );
            expect(
                runTypedGate(
                    staged.dir,
                    '.spur/run/run-cert-review-verdict.status',
                    ['task', 'verdict', staged.wbs, '--from-answer', `.spur/run/run-cert-review-answer.txt`],
                    vars,
                ),
            ).toBe('PASS');
            expect(runSh(fold, staged.dir, vars).code).toBe(0);
            expect(statusNow()).toBe('PASS');
            expect(firstPassingEdge('review', staged.dir, vars)).toBe('done');
        } finally {
            staged.cleanup();
        }
    }, 60000);

    test('behavioral: a re-entered review keeps a PASS whose answer file was already consumed', () => {
        // The review state consumes its answer file as a stage input, so a second visit has nothing
        // to re-judge and the typed verdict rewrites its run-scoped status to FAIL. Without the
        // idempotent fold that FAIL overwrote a PASS and closed the task's run as `failed` (observed
        // twice in the G11 batch, tasks 1267 and 1268).
        const staged = stage();
        try {
            setSection(staged.dir, staged.wbs, 'Requirements', '- [ ] R1. Do the thing.\n');
            setSection(
                staged.dir,
                staged.wbs,
                'Review',
                `${REVIEW_HEAD}| P4 (advisory) | Note | src/index.ts:1 | ACCEPTED |\n\nVerdict: PASS\n`,
            );
            const vars = { wbs: staged.wbs, __runId: 'run-reentry', spurBin: SPUR_BIN, profile: 'auto' };
            const fold = cmdOf('review', '-review.status');
            const statusNow = (): string =>
                readFileSync(join(staged.dir, '.spur/run', `${staged.wbs}-review.status`), 'utf8').trim();
            const answerPath = writeReviewAnswer(
                staged.dir,
                'run-reentry',
                'Verdict: PASS\n\n| Req | Status | Evidence |\n| --- | --- | --- |\n' +
                    '| R1 | MET | `src/index.ts:1` does the thing |\n',
            );
            expect(
                runTypedGate(
                    staged.dir,
                    '.spur/run/run-reentry-review-verdict.status',
                    ['task', 'verdict', staged.wbs, '--from-answer', '.spur/run/run-reentry-review-answer.txt'],
                    vars,
                ),
            ).toBe('PASS');
            expect(runSh(fold, staged.dir, vars).code).toBe(0);
            expect(statusNow()).toBe('PASS');
            // `review → done` also needs the approval token; the fold is what decides the status.
            writeFileSync(join(staged.dir, '.spur/run', `${staged.wbs}-approval.status`), 'APPROVED\n');
            expect(firstPassingEdge('review', staged.dir, vars)).toBe('done');

            // Re-entry: the answer is gone and the run-scoped status is now FAIL. The durable
            // artifact is still PASS and the residual gate is clean, so the fold keeps PASS.
            rmSync(answerPath);
            writeFileSync(join(staged.dir, '.spur/run', 'run-reentry-review-verdict.status'), 'FAIL\n');
            expect(runSh(fold, staged.dir, vars).code).toBe(0);
            expect(statusNow()).toBe('PASS');
            expect(firstPassingEdge('review', staged.dir, vars)).toBe('done');

            // A fresh pass is still judged on its own evidence: an answer present with the typed
            // verdict FAIL cannot certify, even though the artifact still reads PASS.
            writeReviewAnswer(staged.dir, 'run-reentry', 'Verdict: FAIL\n');
            expect(
                runTypedGate(
                    staged.dir,
                    '.spur/run/run-reentry-review-verdict.status',
                    ['task', 'verdict', staged.wbs, '--from-answer', '.spur/run/run-reentry-review-answer.txt'],
                    vars,
                ),
            ).toBe('FAIL');
            expect(runSh(fold, staged.dir, vars).code).toBe(0);
            expect(statusNow()).toBe('FAIL');

            // And a downgraded artifact blocks the close even with no answer to re-judge.
            rmSync(join(staged.dir, '.spur/run', 'run-reentry-review-answer.txt'));
            writeFileSync(
                join(staged.dir, '.spur/run', `${staged.wbs}-verdict.json`),
                `${JSON.stringify({ verdict: 'PARTIAL' })}\n`,
            );
            expect(runSh(fold, staged.dir, vars).code).toBe(0);
            expect(statusNow()).toBe('FAIL');
        } finally {
            staged.cleanup();
        }
    }, 60000);

    test('D96113 1590: the evidence shadow is last, opt-in, and owns no lifecycle input', () => {
        const onEnter = stateOf('review')?.onEnter ?? [];
        const shadowIndex = onEnter.findIndex(
            (a) => a.kind === 'decide' && String(a.options?.id) === 'verification-evidence-shadow',
        );
        expect(shadowIndex).toBeGreaterThan(-1);
        // Last: the review verdict and approval tokens are already folded, so the approval
        // evidence snapshot can never include the shadow answer.
        expect(shadowIndex).toBe(onEnter.length - 1);
        expect(onEnter[shadowIndex]?.onError).toBe('continue');
        const shadow = onEnter[shadowIndex]?.options as Record<string, unknown> | undefined;
        // Absent from an older project override ⇒ a degraded row, never a failed pipeline.
        expect(shadow?.optionalCatalogFallback).toBe('insufficient');
        expect(shadow?.skipWhenEvidenceEmpty).toBe(true);
        expect(String(shadow?.resultFile)).toContain('verification-evidence.decision');
        // OFF by default: the candidate stays empty unless the run opts in.
        expect(String(stateOf('review')?.onEnter?.[shadowIndex - 1]?.options?.command)).toContain(
            'verificationEvidenceShadow',
        );
        // No lifecycle guard reads the shadow row: nothing downstream may depend on it.
        const guards = DEF.transitions.flatMap((t) => [
            String((t.guard?.options as Record<string, unknown> | undefined)?.command ?? ''),
        ]);
        expect(guards.filter((g) => g.includes('verification-evidence.decision'))).toEqual([]);
    });

    test('D96113 1590: the shadow candidate only uses the first partial row from the current validated review', () => {
        const dir = mkdtempSync(join(tmpdir(), 'tp-shadow-'));
        const runDir = join(dir, '.spur/run');
        const script = cmdOf('review', '-verification-evidence-candidate.md');
        const vars = { __runId: 'run-1', wbs: '1590', verificationEvidenceShadow: 'true' };
        const candidate = join(runDir, 'run-1-verification-evidence-candidate.md');
        const result = join(runDir, 'run-1-verification-evidence.decision');
        const verdict = {
            wbs: '1590',
            requirements: [
                { id: 'R1', status: 'MET', evidence: 'current proof' },
                { id: 'R2', status: 'PARTIAL', evidence: 'first observation' },
            ],
            acceptanceCriteria: [{ id: 'AC1', status: 'PARTIAL', evidence: 'second observation' }],
        };
        try {
            mkdirSync(runDir, { recursive: true });
            writeFileSync(join(runDir, 'run-1-review-evidence.status'), 'PASS\n');
            writeFileSync(
                join(runDir, 'run-1-review-evidence.json'),
                JSON.stringify({ runId: 'run-1', wbs: '1590', capturedAt: 'current' }),
            );
            for (const [verificationEvidenceShadow, validatedReview, expected] of [
                ['true', undefined, ''],
                ['true', 'earlier', ''],
                ['false', 'current', ''],
                ['true', 'current', 'criterion: R2\nstatus: PARTIAL\nevidence: first observation\n'],
            ] as const) {
                writeFileSync(result, '{"value":"supports","invocationId":"previous"}');
                writeFileSync(join(runDir, '1590-verdict.json'), JSON.stringify({ ...verdict, validatedReview }));
                expect(runSh(script, dir, { ...vars, verificationEvidenceShadow }).code).toBe(0);
                expect(readFileSync(candidate, 'utf8')).toBe(expected);
                expect(readFileSync(result, 'utf8')).toBe('');
            }
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('the close owns the former record stage in declaration order (D65 R3)', () => {
        // 1608 R3: record → feature-sync trio (id-to-file, read-into-var, sync) → update done →
        // checkpoint → 1609 R3 outcome settlement → the two run.artifact registrations.
        expect(kindsOf('done')).toEqual([
            'command.gate',
            'shell',
            'file.read.into-var',
            'shell',
            'command.gate',
            'shell',
            'shell',
            'run.artifact',
            'run.artifact',
        ]);
        const args = (kind: string): string => JSON.stringify(actionOf('done', kind)?.options ?? {});
        const gates = actionsOf('done').filter((a) => a.kind === 'command.gate');
        expect(JSON.stringify(gates[0]?.options)).toContain('"record"');
        expect(JSON.stringify(gates[0]?.options)).toContain('--solution-from-diff');
        expect(JSON.stringify(gates[0]?.options)).toContain('"testing"');
        expect(JSON.stringify(gates[1]?.options)).toContain('"done"');
        expect(args('command.gate')).toContain('--no-lifecycle');
        // The record gate keeps the classified transient retry; the done transition does too.
        for (const gate of gates) {
            const retry = gate.options?.retry as Record<string, unknown> | undefined;
            expect(retry?.maxAttempts).toBe(2);
            for (const cls of ['sqlite-busy', 'ENOENT', 'EBUSY', 'ENOTEMPTY']) expect(retry?.on).toContain(cls);
            expect(gate.options?.softFail).toBe(false);
        }
        // The checkpoint names the gate receipt's tree, not a retired proof digest.
        const checkpoint = cmdOf('done', 'checkpoint.md');
        expect(checkpoint).toContain('check-receipt.json');
        expect(checkpoint).not.toContain('proofDigest');
    });
});

describe('task-pipeline evidence chain — the approval is a decision point (1236, D65 R5)', () => {
    test('the review tail declares an evidence binding, never `mode: never` or a pause', () => {
        const confirm = actionOf('review', 'hitl.confirm')?.options as Record<string, unknown> | undefined;
        expect(confirm?.decision).toEqual({ mode: 'evidence', statusVar: 'approvalStatus', evidenceNodes: ['review'] });
        expect(DEF.vars?.approvalStatus).toBe('');
        expect(DEF.vars?.__hitlAnswer).toBe('');
        for (const state of DEF.states) {
            expect(state.pause, state.id).not.toBe(true);
        }
    });

    test('behavioral: `--auto` proceeds unless the maker denied; interactively only an explicit yes approves', () => {
        const dir = mkdtempSync(join(tmpdir(), 'tp-approval-'));
        try {
            const fold = cmdOf('review', '-approval.status');
            const approvalNow = (): string =>
                readFileSync(join(dir, '.spur/run', '1239-approval.status'), 'utf8').trim();
            const cases: Array<[string, string, string]> = [
                ['auto', '', 'APPROVED'], // deferred maker answer is not a denial
                ['auto', 'yes', 'APPROVED'],
                ['auto', 'no', 'DENIED'], // the maker can deny
                ['auto', 'cancel', 'APPROVED'], // the confirm vocabulary has no cancel; only `no` denies
                ['standard', 'yes', 'APPROVED'],
                ['standard', '', 'DENIED'],
                ['standard', 'no', 'DENIED'],
                ['standard', 'cancel', 'DENIED'],
                ['', 'yes', 'APPROVED'],
                ['', '', 'DENIED'],
            ];
            for (const [profile, answer, expected] of cases) {
                const vars = { wbs: '1239', profile, __hitlAnswer: answer };
                expect(runSh(fold, dir, vars).code, `${profile}/${answer}`).toBe(0);
                expect(approvalNow(), `${profile}/${answer}`).toBe(expected);
            }
            // The done edge reads both the certification and the approval token.
            mkdirSync(join(dir, '.spur/run'), { recursive: true });
            writeFileSync(join(dir, '.spur/run', '1239-review.status'), 'PASS\n');
            writeFileSync(join(dir, '.spur/run', '1239-approval.status'), 'APPROVED\n');
            expect(runSh(guardOf('review', 'done'), dir, { wbs: '1239', profile: 'standard' }).code).toBe(0);
            writeFileSync(join(dir, '.spur/run', '1239-approval.status'), 'DENIED\n');
            expect(runSh(guardOf('review', 'done'), dir, { wbs: '1239', profile: 'standard' }).code).not.toBe(0);
            // The denial routes to failed(cancelled) — a recorded denial, not a check failure.
            const denied = DEF.transitions.find((t) => t.from === 'review' && t.to === 'failed');
            expect(denied?.terminalReason).toBe('cancelled');
            expect(runSh(guardOf('review', 'failed', 0), dir, { wbs: '1239', profile: 'auto' }).code).toBe(0);
            writeFileSync(join(dir, '.spur/run', '1239-approval.status'), 'APPROVED\n');
            expect(runSh(guardOf('review', 'failed', 0), dir, { wbs: '1239', profile: 'auto' }).code).not.toBe(0);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('task-pipeline evidence chain — escalation still resumes implement (0933)', () => {
    test('the escalation hop asks through the responder and resumes on a non-empty answer', () => {
        // 1555 R6 adds the origin read: the answer returns to the stage that asked, not always to
        // implement, so escalate reads the question AND the stage that wrote it.
        expect(kindsOf('escalate')).toEqual(['shell', 'file.read.into-var', 'file.read.into-var', 'hitl.input']);
        const dir = mkdtempSync(join(tmpdir(), 'tp-escalate-'));
        try {
            mkdirSync(join(dir, '.spur/run'), { recursive: true });
            writeFileSync(join(dir, '.spur/run', '1239-question.md'), 'Which store should the cache use?\n');
            const vars = { wbs: '1239' };
            expect(firstPassingEdge('escalate', dir, { ...vars, __hitlInput: 'redis' })).toBe('implement');
            expect(firstPassingEdge('escalate', dir, { ...vars, __hitlInput: '' })).toBe('failed');
            // 1555 R6: the Q/A pair is recorded and the question consumed on escalate's onExit —
            // the one hop every answered pause leaves through — so no returning stage (implement,
            // review or remediate) can re-trigger its own question edge.
            expect(runSh(exitCmdOf('escalate', 'escalation.md'), dir, { ...vars, __hitlInput: 'redis' }).code).toBe(0);
            const transcript = readFileSync(join(dir, '.spur/run', '1239-escalation.md'), 'utf8');
            expect(transcript).toContain('## Q0');
            expect(transcript).toContain('Which store should the cache use?');
            expect(transcript).toContain('## A0');
            expect(transcript).toContain('redis');
            expect(() => readFileSync(join(dir, '.spur/run', '1239-question.md'), 'utf8')).toThrow();
            expect(firstPassingEdge('implement', dir, { ...vars, __hitlInput: 'redis' })).toBe('gate');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('task-pipeline evidence chain — kept invariants (0710/0751/0804)', () => {
    test('a priority tier is resolved at gate entry and feeds the review distinctness policy', () => {
        const dir = mkdtempSync(join(tmpdir(), 'tp-priority-'));
        try {
            const spec = join(dir, 'spec.md');
            writeFileSync(spec, '---\nwbs: t9001\npriority: p1\n---\nbody\n');
            mkdirSync(join(dir, '.spur/run'), { recursive: true });
            const emit = join(dir, 'emit.sh');
            writeFileSync(emit, `#!/bin/sh\nprintf '{"filePath":"%s"}' "${spec}"\n`);
            Bun.spawnSync(['chmod', '+x', emit]);
            const rendered = cmdOf('gate', '-taskpath.txt').replaceAll('$spurBin', emit).replaceAll('$wbs', 't9001');
            expect(runSh(rendered, dir).code).toBe(0);
            expect(readFileSync(join(dir, '.spur/run', 't9001-priority.txt'), 'utf8').trim()).toBe('P1');
            const review = actionOf('review', 'agent.run')?.options as Record<string, unknown> | undefined;
            expect(review?.priority).toBe(VAR('taskPriority'));
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('the task-path lookup stays fail-closed in the gate state', () => {
        const command = cmdOf('gate', '-taskpath.txt');
        expect(command).toContain('task path $wbs --json');
        expect(command).not.toContain('--json 2>/dev/null');
        expect(command).not.toContain('|| true');
        expect(command).not.toContain('; exit 0');
        // 1608 R3: the resolution is file-backed (`test -s` on the run-scoped path) instead of a
        // local task_path var — same fail-closed edge, one command shorter.
        expect(command).toContain('test -s ".spur/run/$wbs-taskpath.txt"');
        expect(command).toContain('did not resolve');
    });

    test('behavioral: an unresolved task path fails the rendered command', () => {
        const dir = mkdtempSync(join(tmpdir(), 'tp-taskpath-'));
        try {
            mkdirSync(join(dir, '.spur/run'), { recursive: true });
            const emit = join(dir, 'emit.sh');
            writeFileSync(emit, "#!/bin/sh\nprintf '{}'\n");
            Bun.spawnSync(['chmod', '+x', emit]);
            const rendered = cmdOf('gate', '-taskpath.txt').replaceAll('$spurBin', emit).replaceAll('$wbs', 't9001');
            expect(runSh(rendered, dir).code).not.toBe(0);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('behavioral: the route-reason artifact is run-attributed and unsafe ids are refused (0804 R8)', () => {
        const dir = mkdtempSync(join(tmpdir(), 'tp-route-'));
        try {
            // 1608 R3: the run-id validator and the reason writer are separate actions; the
            // behavioral contract is the pair running in declaration order.
            const route = [cmdOf('precheck', 'refusing unsafe run id'), cmdOf('precheck', '-route-reason.txt')].join(
                '; ',
            );
            expect(runSh(route, dir, { __runId: 'run_alpha', wbs: '1239', mode: 'fast' }).code).toBe(0);
            expect(readFileSync(join(dir, '.spur/run', 'run_alpha-route-reason.txt'), 'utf8').trim()).toBe(
                'fast:evidence complete+consistent',
            );
            for (const unsafe of ['$spurBin', '../evil', 'a/b', 'vars.wbs']) {
                const res = runSh(route, dir, { __runId: unsafe, wbs: '1239', mode: 'fast' });
                expect(res.code).not.toBe(0);
                expect(res.stderr).toContain('refusing unsafe run id');
            }
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('the lifecycle transitions keep their classified transient retry and verb shapes', () => {
        const gates = DEF.states.flatMap((s) => (s.onEnter ?? []).map((a) => ({ state: s.id, action: a })));
        const lifecycle = gates.filter(({ action }) => {
            const args = action.options?.args;
            return action.kind === 'command.gate' && Array.isArray(args) && args[0] === 'task' && args[1] === 'update';
        });
        expect(lifecycle.map((g) => g.state)).toEqual(['implement', 'done']);
        expect(JSON.stringify(lifecycle[0]?.action.options)).toContain('"wip"');
        expect(JSON.stringify(lifecycle[1]?.action.options)).toContain('"done"');
        for (const { action } of lifecycle) expect(action.options?.softFail).toBe(false);
    });
});

/**
 * 1254 — the review stage is the PRODUCER of two artifacts with different consumers: the `## Review`
 * section (checked against finding dispositions) and the captured certification answer (checked
 * against requirement/AC evidence).
 */
describe('review answer contract — producer vocabulary (1254)', () => {
    const reviewInput = (): string =>
        String((actionOf('review', 'agent.run')?.options as Record<string, unknown> | undefined)?.input ?? '');

    test('the certification answer contract states the exact tables, statuses and one-row rules (R1)', () => {
        const input = reviewInput();
        expect(input).toContain('| Req | Status | Evidence |');
        expect(input).toContain('| AC | Status | Evidence Type | Evidence |');
        expect(input).toContain('MET | PARTIAL | UNMET');
        expect(input).toContain('MET | PARTIAL | UNMET | N/A');
        expect(input).toContain('one row per requirement');
        expect(input).toContain('one row per AC');
        expect(input).toContain('Verdict: PASS|PARTIAL|FAIL');
        expect(input).toContain('End with one `Verdict:');
        // 1254: the exhaustive wording lives in the owning producer doc, and the prompt names it —
        // the composition cap rejects an in-YAML essay (ADR-115).
        expect(input).toContain('super-reviewer Output Format');
        expect(input.length).toBeLessThanOrEqual(1000);
    });

    test('the typed certificate distinguishes named tests from command evidence', () => {
        const input = reviewInput();
        expect(input).toContain('`test` cites `test:`');
        expect(input).toContain('`command` cites `gate:`/`command:`');
        expect(input).toContain('`static-ref` cites repo-root `path:line`');
    });

    test('the prompt separates AC identity from feature credit (R3)', () => {
        const input = reviewInput();
        // Keyed on the task's own identities; a linked scenario covers its task; task-local is legal.
        expect(input).toContain("the task's identities");
        expect(input).toContain('a declared `AC-N` alias');
        expect(input).toContain('a linked scenario covers its task');
        expect(input).toContain('a task-local criterion needs no feature credit');
    });

    test('behavioral: a prose-only answer cannot certify (R4, AC3)', () => {
        const staged = stage();
        try {
            setSection(staged.dir, staged.wbs, 'Requirements', '- [ ] R1. Do the thing.\n');
            setSection(staged.dir, staged.wbs, 'Acceptance Criteria', '- [ ] The thing is done\n');
            const verdictPath = join(staged.dir, '.spur/run', `${staged.wbs}-verdict.json`);
            rmSync(verdictPath, { force: true });
            const certify = (body: string): { token: string; output: string } => {
                writeReviewAnswer(staged.dir, 'run-neg', body);
                const run = Bun.spawnSync(
                    [
                        ...SPUR_CLI,
                        'task',
                        'verdict',
                        staged.wbs,
                        '--from-answer',
                        '.spur/run/run-neg-review-answer.txt',
                        '--no-logo',
                    ],
                    { cwd: staged.dir, env: { ...getEnvVars() }, stdout: 'pipe', stderr: 'pipe' },
                );
                const token = (run.exitCode ?? -1) === 0 ? 'PASS' : 'FAIL';
                writeFileSync(join(staged.dir, '.spur/run/run-neg-review-verdict.status'), `${token}\n`);
                return { token, output: `${run.stdout.toString()}${run.stderr.toString()}` };
            };

            // Prose only — no tables, so no requirement row can certify.
            const prose = certify('Verdict: PASS\n\nEverything looks good; shipped.\n');
            expect(prose.token).toBe('FAIL');

            // Nothing manufactured a PASS on the way through.
            const recorded = existsSync(verdictPath)
                ? (JSON.parse(readFileSync(verdictPath, 'utf8')) as { verdict?: string }).verdict
                : null;
            expect(recorded).not.toBe('PASS');
        } finally {
            staged.cleanup();
        }
    }, 120000);
});

describe('D68 1644 — repair leaf vs standalone fixall graph', () => {
    interface FixallState {
        id: string;
        onEnter?: Array<{ kind: string; options?: Record<string, unknown> }>;
    }
    interface FixallDef {
        states: FixallState[];
        transitions: Array<{ from: string; to: string }>;
    }
    const fixallRaw = readFileSync(join(WORKFLOWS_DIR, 'fixall-pipeline.yaml'), 'utf8');
    const fixall = parseYaml(fixallRaw) as FixallDef;

    test('parent remediate keeps the pure-slash fixall leaf (gate-log + findings), never the standalone graph', () => {
        const repair = actionOf('remediate', 'agent.run');
        const input = String(repair?.options?.input ?? '');
        expect(input).toBe(
            `/sp:dev-fixall "\${vars.qualityGateCmd}" --gate-log .spur/run/\${vars.wbs}-test-gate.log --findings "\${vars.gateFindings}"`,
        );
        expect(input).not.toContain('fixall-pipeline.yaml');
        expect(input).not.toContain('workflow run');
        // the parent still owns the gate recheck — remediate -> gate is the deciding visit
        expect(DEF.transitions.map((t: Transition) => `${t.from}->${t.to}`)).toContain('remediate->gate');
    });

    test('fixall-pipeline repair work item never recurses or runs the full gate itself', () => {
        const repairState = fixall.states.find((s) => s.id === 'repair');
        const actions = repairState?.onEnter ?? [];
        expect(actions.map((a) => a.kind).sort()).toEqual(['agent.run', 'shell']);
        for (const action of actions) {
            if (action.kind === 'shell') {
                const cmd = String(action.options?.command ?? '');
                expect(cmd).not.toContain('self exec check');
                expect(cmd).not.toContain('self exec test');
                expect(cmd).not.toContain('workflow run');
            }
            if (action.kind === 'agent.run') {
                const input = String(action.options?.input ?? '');
                expect(input).not.toContain('/sp:dev-fixall');
                expect(input).not.toContain('dev-run');
                expect(input).not.toContain('fixall-pipeline');
                expect(input).not.toContain('task-pipeline');
                expect(String(action.options?.role)).toBe('coder');
            }
        }
    });

    test('only the gate and recheck states run the trusted standalone gate seam', () => {
        const seamStates = fixall.states
            .filter((s) => (s.onEnter ?? []).some((a) => a.kind === 'fixall.gate'))
            .map((s) => s.id);
        expect(seamStates).toEqual(['gate', 'recheck']);
        const edges = fixall.transitions.map((t) => `${t.from}->${t.to}`);
        expect(edges).toContain('repair->recheck');
        expect(edges).toContain('recheck->report');
    });
});

describe('task 1721 — precheck records the task-start baseline tree once (R1)', () => {
    test('the base.sha statement is terminated and the baseline tree action uses a temp index only', () => {
        const baseSha = cmdOf('precheck', '-base.sha');
        expect(baseSha.trimEnd().endsWith(';')).toBe(true);
        const treeCmd = cmdOf('precheck', '-base.tree');
        expect(treeCmd).toContain('[ -f ".spur/run/$wbs-base.tree" ] ||');
        expect(treeCmd).toContain('GIT_INDEX_FILE=".spur/run/$wbs-base.index"');
        expect(treeCmd).toContain("sh -c 'git read-tree HEAD && git add -A -- . && git write-tree'");
        expect(treeCmd).toContain('rm -f ".spur/run/$wbs-base.index"');
        expect(treeCmd.match(/git add/g)).toHaveLength(1);
    });

    test('the baseline command writes one valid tree hash once and leaves the real index untouched', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-1721-baseline-'));
        const run = (cmd: string): string => {
            const result = runShellCommand(cmd, dir);
            expect(result.code).toBe(0);
            return result.output;
        };
        try {
            run('git init -q -b main && git config user.email f@spur.dev && git config user.name f');
            writeFileSync(join(dir, '.gitignore'), '.spur/\n');
            writeFileSync(join(dir, 'a.ts'), 'export const a = 1;\n');
            run(`git add . && ${'git '.concat('commit')} -qm base`);
            mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
            writeFileSync(join(dir, 'b.ts'), 'export const b = 1;\n');
            const withWbs = cmdOf('precheck', '-base.tree').replaceAll('$wbs', '1721');
            run(withWbs);
            const first = readFileSync(join(dir, '.spur', 'run', '1721-base.tree'), 'utf8').trim();
            expect(first).toMatch(/^[0-9a-f]{40,64}$/);
            expect(run(`git cat-file -t ${first}`).trim()).toBe('tree');
            // the real index is untouched: nothing staged there
            expect(run('git diff --cached --name-only').trim()).toBe('');
            // written once per task: a later visit keeps the first baseline
            writeFileSync(join(dir, 'c.ts'), 'export const c = 1;\n');
            run(withWbs);
            expect(readFileSync(join(dir, '.spur', 'run', '1721-base.tree'), 'utf8').trim()).toBe(first);
            // the baseline tree carries the uncommitted tree state at precheck time
            expect(run(`git ls-tree --name-only ${first}`)).toContain('b.ts');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
