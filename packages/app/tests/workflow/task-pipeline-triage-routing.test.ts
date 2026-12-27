/**
 * 0943 lanes: the review lane is a deterministic projection of the diffstat and the
 * failure-class routing is a decision CALL inside the one `gate` state.
 *
 * The engine takes the first passing edge in declaration order, so routing is proven by
 * EXECUTING the live definition's own onEnter shell commands and transition guards against
 * staged file/variable state (same harness discipline as 0945): no engine run, no model call —
 * the `decide` actions are simulated by pre-writing the decision rows the real decide runner
 * would produce (including a degraded default row).
 *
 * Covered:
 * - lane production (0943 R1/R2): a docs/tests-only change set → fast (functional-only review
 *   depth); anything else → review; a caller-set mode is never overridden (R2b); sensitive paths
 *   or >400 changed lines pin safety (R2c); a missing/corrupt diffstat row pins safety — never
 *   fast; and every lane appends `<runId> <wbs> <reason>` to the routes log (R5).
 * - failure-class routing (0943 R3): the typed gate outcome gates first (BLOCKED is never read
 *   as red), then stop → failed(failed-check) BEFORE the cap, the cap → failed(retry-exhausted),
 *   fix → remediate, and a missing/corrupt decision fails closed.
 * - gate visit mode (D65 R2): the first visit runs `run`, a visit after remediation `recheck`.
 */

import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { parse as parseYaml } from 'yaml';

const WORKFLOWS_DIR = join(import.meta.dir, '../../../../config', 'workflows');
// Script-absorption PR-3: the lane onEnter calls `$spurBin task diffstat` — run the REAL CLI from
// source so the shell exercises the shipped verb (no plugin script staging).
const SPUR_BIN = `${process.execPath} ${join(import.meta.dir, '../../../../apps/cli/src/index.ts')}`;
const WBS = '0943';
const RUN_ID = 'run-triage';
const MAX_ATTEMPTS = '2';

interface ActionDef {
    kind: string;
    options?: {
        command?: string;
        id?: string;
        decision?: string;
        params?: Record<string, string>;
        evidence?: string[];
        skipWhenEvidenceEmpty?: boolean;
        resultFile?: string;
        path?: string;
        var?: string;
    };
}
interface TransitionDef {
    from: string;
    to: string;
    terminalReason?: string;
    guard?: { kind?: string; options?: { command?: string } };
}
interface TaskPipelineDef {
    vars?: Record<string, string>;
    states: { id: string; onEnter?: ActionDef[] }[];
    transitions: TransitionDef[];
}

const DEF = parseYaml(readFileSync(join(WORKFLOWS_DIR, 'task-pipeline.yaml'), 'utf8')) as TaskPipelineDef;

function onEnter(stateId: string): ActionDef[] {
    return DEF.states.find((s) => s.id === stateId)?.onEnter ?? [];
}
function decideAction(stateId: string, id: string): ActionDef {
    const action = onEnter(stateId).find((a) => a.kind === 'decide' && a.options?.id === id);
    if (!action) throw new Error(`decide ${id} missing from ${stateId} onEnter`);
    return action;
}
function shellCommands(stateId: string): string[] {
    return onEnter(stateId)
        .filter((a) => a.kind === 'shell')
        .map((a) => a.options?.command ?? '');
}
function edgesFrom(from: string): TransitionDef[] {
    return DEF.transitions.filter((t) => t.from === from);
}

/**
 * Run the state's onEnter shells whose command mentions one of `needles`, in YAML order. The
 * gate's task-path resolver is excluded by every lane scenario: it reads the real task corpus,
 * which this harness does not stage (its fail-closed behavior is pinned in the evidence suite).
 */
function runShellsMatching(stateId: string, needles: string[], cwd: string, vars: Record<string, string>): void {
    const selected = shellCommands(stateId).filter((command) => needles.some((n) => command.includes(n)));
    for (const [i, command] of selected.entries()) {
        const run = spawnSync('/bin/sh', ['-c', command], { cwd, env: { ...getEnvVars(), ...vars }, encoding: 'utf8' });
        if (run.status !== 0) throw new Error(`${stateId} shell #${i} exited ${run.status}: ${run.stderr}`);
    }
}

const LANE_SHELLS = ['-diffstat.json', 'sensitive == true', 'task-pipeline-routes.log', '-review-focus.txt'];

/** First passing edge in declaration order — the engine's routing decision. */
function firstPassingEdge(from: string, cwd: string, vars: Record<string, string>): TransitionDef {
    for (const edge of edgesFrom(from)) {
        if (edge.guard?.kind === 'always') return edge;
        if (edge.guard?.kind !== 'shell') continue;
        const run = spawnSync('/bin/sh', ['-c', edge.guard.options?.command ?? ''], {
            cwd,
            env: { ...getEnvVars(), ...vars },
            encoding: 'utf8',
        });
        if (run.status === 0) return edge;
    }
    throw new Error(`no passing edge out of ${from} — the run would hang`);
}

interface Staged {
    cwd: string;
    vars: Record<string, string>;
}

/**
 * Stage one scenario: a real git repo whose diff is shaped by `files` plus `untracked` paths, the
 * precheck-anchored run base, and optional pre-existing run artifacts (decision rows, gate tokens,
 * attempt counter, caller mode). The decide simulation writes exactly the row the decide runner
 * would (resultFile contract).
 */
function stage(options: {
    files?: Record<string, string>;
    untracked?: string[];
    failureDecision?: object | null;
    gateStatus?: string;
    attempts?: string;
    reviewAttempts?: string;
    callerMode?: string;
    anchorBase?: boolean;
}): Staged {
    const cwd = mkdtempSync(join(tmpdir(), 'task-lane-'));
    const git = (args: string[]): void => {
        const run = spawnSync('git', args, { cwd, encoding: 'utf8' });
        if (run.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${run.stderr}`);
    };
    git(['init', '-q']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'test']);
    writeFileSync(join(cwd, '.gitignore'), '.spur/\n');
    mkdirSync(join(cwd, 'apps/cli/src'), { recursive: true });
    writeFileSync(join(cwd, 'apps/cli/src/index.ts'), 'export const start = 1;\n');
    git(['add', '.']);
    git(['commit', '-qm', 'base']);
    if (options.anchorBase !== false) {
        const sha = spawnSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).stdout.trim();
        mkdirSync(join(cwd, '.spur/run'), { recursive: true });
        writeFileSync(join(cwd, '.spur/run', `${WBS}-base.sha`), `${sha}\n`);
    }
    for (const [path, content] of Object.entries(options.files ?? {})) {
        mkdirSync(join(cwd, path, '..'), { recursive: true });
        writeFileSync(join(cwd, path), content);
    }
    for (const path of options.untracked ?? []) {
        mkdirSync(join(cwd, path, '..'), { recursive: true });
        writeFileSync(join(cwd, path), 'export const added = 1;\n');
    }
    const runDir = join(cwd, '.spur/run');
    mkdirSync(runDir, { recursive: true });
    if (options.failureDecision !== undefined && options.failureDecision !== null) {
        writeFileSync(
            join(runDir, `${WBS}-task-failure-class.decision`),
            `${JSON.stringify(options.failureDecision)}\n`,
        );
    }
    if (options.gateStatus !== undefined) {
        // The gate writes both tokens: its own status file and the typed command.gate outcome.
        writeFileSync(join(runDir, `${WBS}-test-gate.status`), options.gateStatus);
        writeFileSync(join(runDir, `${RUN_ID}-gate.status`), options.gateStatus);
    }
    if (options.attempts !== undefined) {
        writeFileSync(join(runDir, `${RUN_ID}-gate-fix-attempt`), options.attempts);
    }
    if (options.reviewAttempts !== undefined) {
        writeFileSync(join(runDir, `${RUN_ID}-review-fix-attempt`), options.reviewAttempts);
    }
    return {
        cwd,
        vars: {
            wbs: WBS,
            __runId: RUN_ID,
            mode: options.callerMode ?? '',
            qualityGateMaxFixAttempts: MAX_ATTEMPTS,
            reviewGateMaxFixAttempts: MAX_ATTEMPTS,
            deferQualityGate: 'false',
            spurBin: SPUR_BIN,
        },
    };
}

function readMode(staged: Staged): string {
    return readFileSync(join(staged.cwd, '.spur/run', `${WBS}-mode.txt`), 'utf8').trim();
}
function readFocus(staged: Staged): string {
    return readFileSync(join(staged.cwd, '.spur/run', `${WBS}-review-focus.txt`), 'utf8').trim();
}
function lastRouteLine(staged: Staged): string {
    const log = readFileSync(join(staged.cwd, '.spur/memory/task-pipeline-routes.log'), 'utf8').trim();
    const lines = log.split('\n');
    return lines[lines.length - 1] ?? '';
}
function readAttempts(staged: Staged): string {
    return readFileSync(join(staged.cwd, '.spur/run', `${RUN_ID}-gate-fix-attempt`), 'utf8').trim();
}

function remediateIncrement(): string {
    const command = shellCommands('remediate').find((c) => c.includes('-fix-attempt'));
    if (command === undefined) throw new Error('remediate attempt-increment shell missing');
    return command;
}

test('implementation context refreshes planning sections through the real task CLI', () => {
    const staged = stage({});
    try {
        const dir = join(staged.cwd, 'docs/tasks');
        mkdirSync(dir, { recursive: true });
        const taskPath = join(dir, `${WBS}_context.md`);
        const body = (requirement: string): string =>
            `---\nschema_version: 1\nwbs: "${WBS}"\nname: Context\nstatus: todo\ncreated_at: 2026-12-21T00:00:00.000Z\nupdated_at: 2026-12-21T00:00:00.000Z\n---\n\n## ${WBS}. Context\n\n### Requirements\n\n${requirement}\n\n### Solution\n\nOld solution.\n\n### Testing\n\nOld evidence.\n`;
        const packet = join(staged.cwd, '.spur/run', `${WBS}-implementation-context.json`);
        for (const requirement of ['First requirement.', 'Changed requirement.']) {
            writeFileSync(taskPath, body(requirement));
            runShellsMatching('implement', ['-implementation-context.json'], staged.cwd, staged.vars);
            const context = JSON.parse(readFileSync(packet, 'utf8'));
            expect(context.wbs).toBe(WBS);
            expect(context.sections.map((section: { name: string }) => section.name)).toEqual(['Requirements']);
            expect(context.sections[0].content).toContain(requirement);
        }
        writeFileSync(taskPath, body('Legacy requirement.').replaceAll('### ', '## '));
        runShellsMatching('implement', ['-implementation-context.json'], staged.cwd, staged.vars);
        expect(JSON.parse(readFileSync(packet, 'utf8')).content).toContain('Legacy requirement.');
    } finally {
        rmSync(staged.cwd, { recursive: true, force: true });
    }
});

describe('task-pipeline 1239 — deterministic lane projection in the gate state (0943 R1/R2)', () => {
    test('frozen contract: only failure-class decides; lane mode and focus are file projections', () => {
        // The lane is a deterministic shell projection — no lane decide remains.
        expect(
            onEnter('gate')
                .filter((a) => a.kind === 'decide')
                .map((a) => a.options?.id),
        ).toEqual(['task-failure-class']);
        const failure = decideAction('gate', 'task-failure-class');
        expect(failure.options?.decision).toBe('task-failure-class');
        expect(failure.options?.resultFile).toBe(`.spur/run/\${vars.wbs}-task-failure-class.decision`);
        expect(failure.options?.evidence).toEqual([`.spur/run/\${vars.wbs}-test-gate.errors`]);
        expect(failure.options?.skipWhenEvidenceEmpty).toBe(true);
        // The lane depth lands in the mode/focus vars the review template reads.
        expect(onEnter('gate').some((a) => a.kind === 'file.read.into-var' && a.options?.var === 'mode')).toBe(true);
        expect(onEnter('gate').some((a) => a.kind === 'file.read.into-var' && a.options?.var === 'reviewFocus')).toBe(
            true,
        );
    });

    test('R1: a docs/tests-only change set resolves the fast lane (functional review depth)', () => {
        const staged = stage({
            files: { 'docs/guide.md': '# guide\n', 'apps/cli/tests/index.test.ts': 'export const t = 1;\n' },
        });
        runShellsMatching('gate', LANE_SHELLS, staged.cwd, staged.vars);
        expect(readMode(staged)).toBe('fast');
        expect(readFocus(staged)).toBe('functional');
        expect(lastRouteLine(staged)).toBe(`${RUN_ID} ${WBS} fast:docs/tests-only change`);
        rmSync(staged.cwd, { recursive: true, force: true });
    });

    test('test assertion edits that remove existing lines cannot use the fast lane', () => {
        const staged = stage({});
        const path = 'apps/cli/tests/guard.test.ts';
        mkdirSync(join(staged.cwd, path, '..'), { recursive: true });
        writeFileSync(join(staged.cwd, path), 'expect(allowed).toBe(false);\n');
        spawnSync('git', ['add', path], { cwd: staged.cwd });
        spawnSync('git', ['commit', '-qm', 'test baseline'], { cwd: staged.cwd });
        writeFileSync(
            join(staged.cwd, '.spur/run', `${WBS}-base.sha`),
            spawnSync('git', ['rev-parse', 'HEAD'], { cwd: staged.cwd, encoding: 'utf8' }).stdout,
        );
        writeFileSync(join(staged.cwd, path), 'expect(allowed).toBe(true);\n');
        try {
            runShellsMatching('gate', LANE_SHELLS, staged.cwd, staged.vars);
            expect(readMode(staged)).toBe('safety');
            expect(readFocus(staged)).toBe('all');
        } finally {
            rmSync(staged.cwd, { recursive: true, force: true });
        }
    });

    test('R1: any source path in the change set stays on the review lane with full depth', () => {
        const staged = stage({
            files: { 'docs/guide.md': '# guide\n', 'apps/cli/src/index.ts': 'export const start = 2;\n' },
        });
        runShellsMatching('gate', LANE_SHELLS, staged.cwd, staged.vars);
        expect(readMode(staged)).toBe('');
        expect(readFocus(staged)).toBe('all');
        expect(lastRouteLine(staged)).toBe(`${RUN_ID} ${WBS} safety:standard lane`);
        rmSync(staged.cwd, { recursive: true, force: true });
    });

    test('R2b: a caller-set mode is projected verbatim', () => {
        const staged = stage({
            files: { 'apps/cli/src/index.ts': 'export const start = 2;\n' },
            callerMode: 'fast',
        });
        runShellsMatching('gate', LANE_SHELLS, staged.cwd, staged.vars);
        expect(readMode(staged)).toBe('fast');
        expect(lastRouteLine(staged)).toBe(`${RUN_ID} ${WBS} fast:caller-set`);
        rmSync(staged.cwd, { recursive: true, force: true });
    });

    test('R2c: a sensitive path pins safety', () => {
        const staged = stage({
            files: { 'apps/cli/src/index.ts': 'export const start = 2;\n' },
            untracked: ['drizzle/0050_lane.sql'],
        });
        runShellsMatching('gate', LANE_SHELLS, staged.cwd, staged.vars);
        expect(readMode(staged)).toBe('safety');
        expect(readFocus(staged)).toBe('all');
        expect(lastRouteLine(staged)).toBe(`${RUN_ID} ${WBS} safety:deterministic-high`);
        rmSync(staged.cwd, { recursive: true, force: true });
    });

    test('AC5 (1262 R5): a 450-line diffstat pins safety', () => {
        const big = Array.from({ length: 450 }, (_, i) => `export const v${i} = ${i};\n`).join('');
        const staged = stage({
            files: { 'apps/cli/src/index.ts': big },
        });
        runShellsMatching('gate', LANE_SHELLS, staged.cwd, staged.vars);
        expect(readMode(staged)).toBe('safety');
        expect(lastRouteLine(staged)).toBe(`${RUN_ID} ${WBS} safety:deterministic-high`);
        rmSync(staged.cwd, { recursive: true, force: true });
    });

    test('fail-safe: a missing run base (fail-closed diffstat) degrades to safety, never fast', () => {
        const staged = stage({ anchorBase: false });
        runShellsMatching('gate', LANE_SHELLS, staged.cwd, staged.vars);
        expect(readMode(staged)).toBe('safety');
        expect(readFocus(staged)).toBe('all');
        rmSync(staged.cwd, { recursive: true, force: true });
    });

    test('fail-safe: a producer that wrote no diffstat row pins safety, never fast', () => {
        const staged = stage({});
        runShellsMatching('gate', LANE_SHELLS, staged.cwd, { ...staged.vars, spurBin: 'true' });
        expect(existsSync(join(staged.cwd, '.spur/run', `${WBS}-diffstat.json`))).toBe(false);
        expect(readMode(staged)).toBe('safety');
        expect(lastRouteLine(staged)).toBe(`${RUN_ID} ${WBS} safety:deterministic-high`);
        rmSync(staged.cwd, { recursive: true, force: true });
    });

    test('fail-closed: a spur that cannot run `task diffstat` writes the sensitive row (safety)', () => {
        const staged = stage({});
        runShellsMatching('gate', LANE_SHELLS, staged.cwd, { ...staged.vars, spurBin: 'false' });
        const row = JSON.parse(readFileSync(join(staged.cwd, '.spur/run', `${WBS}-diffstat.json`), 'utf8'));
        expect(row).toEqual({ files: 0, insertions: 0, deletions: 0, paths: [], sensitive: true });
        expect(readMode(staged)).toBe('safety');
        rmSync(staged.cwd, { recursive: true, force: true });
    });
});

describe('task-pipeline 1239 — failure-class routing inside the gate state (0943 R3)', () => {
    test('frozen contract: declaration order is green, blocked, stop, cap, fix, defense', () => {
        expect(edgesFrom('gate').map((t) => [t.to, t.terminalReason ?? '-'])).toEqual([
            ['review', '-'],
            ['review', '-'],
            ['failed', 'failed-check'],
            ['failed', 'failed-check'],
            ['failed', 'retry-exhausted'],
            ['remediate', '-'],
            ['failed', 'failed-check'],
        ]);
        const cap = edgesFrom('gate').find((t) => t.terminalReason === 'retry-exhausted');
        expect(String(cap?.guard?.options?.command)).toContain('$__runId-gate-fix-attempt');
        expect(String(cap?.guard?.options?.command)).toContain('qualityGateMaxFixAttempts');
        expect(String(cap?.guard?.options?.command)).not.toContain('test-fix-attempt');
        const reviewCap = edgesFrom('review').find((t) => t.terminalReason === 'retry-exhausted');
        expect(String(reviewCap?.guard?.options?.command)).toContain('$__runId-review-fix-attempt');
        expect(String(reviewCap?.guard?.options?.command)).toContain('reviewGateMaxFixAttempts');
        expect(edgesFrom('gate').at(-1)?.guard?.kind).toBe('always');
    });

    test('a BLOCKED gate is never read as red — it terminates before any failure-class edge', () => {
        const staged = stage({ gateStatus: 'BLOCKED\n', attempts: '0\n', failureDecision: { value: 'fix' } });
        const edge = firstPassingEdge('gate', staged.cwd, staged.vars);
        expect(edge.to).toBe('failed');
        expect(edge.terminalReason).toBe('failed-check');
        rmSync(staged.cwd, { recursive: true, force: true });
    });

    test('0976 R2: a stale `retryable` row is out of vocabulary — fails closed, no lane, no attempt counted', () => {
        const staged = stage({ gateStatus: 'FAIL\n', attempts: '0\n', failureDecision: { value: 'retryable' } });
        expect(readAttempts(staged)).toBe('0');
        const edge = firstPassingEdge('gate', staged.cwd, staged.vars);
        expect(edge.to).toBe('failed');
        expect(edge.terminalReason).toBe('failed-check');
        rmSync(staged.cwd, { recursive: true, force: true });
    });

    test('fix routes gate → remediate without touching the attempt counter', () => {
        const staged = stage({ gateStatus: 'FAIL\n', attempts: '1\n', failureDecision: { value: 'fix' } });
        expect(readAttempts(staged)).toBe('1');
        expect(firstPassingEdge('gate', staged.cwd, staged.vars).to).toBe('remediate');
        rmSync(staged.cwd, { recursive: true, force: true });
    });

    test('stop routes failed(failed-check) FIRST — even past the cap it is never mislabeled retry-exhausted', () => {
        const staged = stage({ gateStatus: 'FAIL\n', attempts: '3\n', failureDecision: { value: 'stop' } });
        const edge = firstPassingEdge('gate', staged.cwd, staged.vars);
        expect(edge.to).toBe('failed');
        expect(edge.terminalReason).toBe('failed-check');
        rmSync(staged.cwd, { recursive: true, force: true });
    });

    test('the cap bounds the remediation lane: fix at max attempts routes failed(retry-exhausted)', () => {
        const staged = stage({
            gateStatus: 'FAIL\n',
            attempts: `${MAX_ATTEMPTS}\n`,
            failureDecision: { value: 'fix' },
        });
        const edge = firstPassingEdge('gate', staged.cwd, staged.vars);
        expect(edge.to).toBe('failed');
        expect(edge.terminalReason).toBe('retry-exhausted');
        rmSync(staged.cwd, { recursive: true, force: true });
    });

    test('R1: the gate cap ignores legacy WBS and prior-run counters — only this run counts', () => {
        const staged = stage({ gateStatus: 'FAIL\n', failureDecision: { value: 'fix' } });
        const runDir = join(staged.cwd, '.spur/run');
        writeFileSync(join(runDir, `${WBS}-test-fix-attempt`), '2\n');
        writeFileSync(join(runDir, 'run-prior-gate-fix-attempt'), '2\n');
        writeFileSync(join(runDir, 'run-prior-review-fix-attempt'), '2\n');
        expect(firstPassingEdge('gate', staged.cwd, staged.vars).to).toBe('remediate');
        writeFileSync(join(runDir, `${RUN_ID}-gate-fix-attempt`), '2\n');
        const edge = firstPassingEdge('gate', staged.cwd, staged.vars);
        expect(edge.to).toBe('failed');
        expect(edge.terminalReason).toBe('retry-exhausted');
        rmSync(staged.cwd, { recursive: true, force: true });
    });

    test('R3: the review cap is independent of the gate lane counter', () => {
        const staged = stage({ attempts: '2\n', reviewAttempts: '0\n' });
        const runDir = join(staged.cwd, '.spur/run');
        writeFileSync(join(runDir, `${WBS}-review.status`), 'FAIL\n');
        writeFileSync(join(runDir, `${WBS}-approval.status`), 'APPROVED\n');
        expect(firstPassingEdge('review', staged.cwd, staged.vars).to).toBe('remediate');
        writeFileSync(join(runDir, `${RUN_ID}-review-fix-attempt`), '2\n');
        const edge = firstPassingEdge('review', staged.cwd, staged.vars);
        expect(edge.to).toBe('failed');
        expect(edge.terminalReason).toBe('retry-exhausted');
        rmSync(staged.cwd, { recursive: true, force: true });
    });

    test('R1/R3: remediate charges the review lane on PASS and the gate lane on FAIL, fail-closed otherwise', () => {
        const staged = stage({ gateStatus: 'PASS\n' });
        const runDir = join(staged.cwd, '.spur/run');
        const inc = remediateIncrement();
        const sh = (): number =>
            spawnSync('/bin/sh', ['-c', inc], {
                cwd: staged.cwd,
                env: { ...getEnvVars(), ...staged.vars },
                encoding: 'utf8',
            }).status ?? -1;
        expect(sh()).toBe(0);
        expect(readFileSync(join(runDir, `${RUN_ID}-review-fix-attempt`), 'utf8').trim()).toBe('1');
        expect(existsSync(join(runDir, `${RUN_ID}-gate-fix-attempt`))).toBe(false);
        writeFileSync(join(runDir, `${RUN_ID}-gate.status`), 'FAIL\n');
        expect(sh()).toBe(0);
        expect(readFileSync(join(runDir, `${RUN_ID}-gate-fix-attempt`), 'utf8').trim()).toBe('1');
        expect(readFileSync(join(runDir, `${RUN_ID}-review-fix-attempt`), 'utf8').trim()).toBe('1');
        for (const invalid of ['BLOCKED\n', 'PASS\ncorrupt\n', 'PASS\nFAIL\n', '']) {
            writeFileSync(join(runDir, `${RUN_ID}-gate.status`), invalid);
            expect(sh()).not.toBe(0);
        }
        expect(readFileSync(join(runDir, `${RUN_ID}-review-fix-attempt`), 'utf8').trim()).toBe('1');
        expect(readFileSync(join(runDir, `${RUN_ID}-gate-fix-attempt`), 'utf8').trim()).toBe('1');
        expect(existsSync(join(runDir, `${WBS}-test-fix-attempt`))).toBe(false);
        rmSync(staged.cwd, { recursive: true, force: true });
    });

    test('fail closed: a missing or corrupt failure-class decision routes failed(failed-check)', () => {
        for (const failureDecision of [undefined, null]) {
            const staged = stage({ gateStatus: 'FAIL\n', attempts: '0\n', failureDecision });
            if (failureDecision === null) {
                writeFileSync(join(staged.cwd, '.spur/run', `${WBS}-task-failure-class.decision`), 'not-json\n');
            }
            const edge = firstPassingEdge('gate', staged.cwd, staged.vars);
            expect(edge.to).toBe('failed');
            expect(edge.terminalReason).toBe('failed-check');
            rmSync(staged.cwd, { recursive: true, force: true });
        }
    });
});

/**
 * 1263 R3 — the pipeline records what its decisions turned out to be. Both steps are shells that
 * end in `exit 0`, so they can never change routing; these cases pin their placement, their
 * guard, and their no-op behaviour (AC4).
 */
describe('task-pipeline 1263 — outcome recording is routing-neutral', () => {
    function actionIndex(state: string, predicate: (action: ActionDef) => boolean): number {
        return onEnter(state).findIndex(predicate);
    }
    const isDecide = (id: string) => (action: ActionDef) => action.kind === 'decide' && action.options?.id === id;
    const mentions = (needle: string) => (action: ActionDef) =>
        action.kind === 'shell' && (action.options?.command ?? '').includes(needle);

    test('AC4: the gate records the previous failure-class outcome between the gate and the decide', () => {
        const gate = actionIndex('gate', (action) => action.kind === 'command.gate');
        const record = actionIndex('gate', mentions('--gate-status'));
        const decide = actionIndex('gate', isDecide('task-failure-class'));
        expect(gate).toBeGreaterThanOrEqual(0);
        expect(record).toBeGreaterThan(gate);
        expect(decide).toBeGreaterThan(record);
        // Only a recheck visit knows what the previous class was worth.
        expect(onEnter('gate')[record]?.options?.command).toContain('[ "$gateMode" = recheck ]');
    });

    test('AC4: a recheck visit with no invocationId is a no-op and routing is unchanged', () => {
        const staged = stage({
            files: { 'apps/cli/src/index.ts': 'export const start = 2;\n' },
            gateStatus: 'PASS',
        });
        writeFileSync(join(staged.cwd, '.spur/run', `${WBS}-task-failure-class.decision`), '{"value":"fix"}\n');
        // A CLI that would fail loudly proves the step never forks a decision: the guard exits first.
        runShellsMatching('gate', ['--gate-status'], staged.cwd, {
            ...staged.vars,
            spurBin: 'false',
            gateMode: 'recheck',
        });
        const edge = firstPassingEdge('gate', staged.cwd, staged.vars);
        expect([edge.to, edge.terminalReason]).toEqual(['review', undefined]);
        rmSync(staged.cwd, { recursive: true, force: true });
    });

    test('AC4: a green recheck hands the previous invocation to the outcome verb; routing unchanged', () => {
        const staged = stage({
            files: { 'apps/cli/src/index.ts': 'export const start = 2;\n' },
            gateStatus: 'PASS',
        });
        writeFileSync(
            join(staged.cwd, '.spur/run', `${WBS}-task-failure-class.decision`),
            '{"value":"fix","invocationId":"inv-ac4"}\n',
        );
        // A recording stub stands in for the CLI; the verb's own PASS → fixed mapping is pinned in
        // apps/cli/tests/commands/decision.test.ts (AC4).
        const argsLog = join(staged.cwd, 'spur-args.txt');
        const stub = join(staged.cwd, 'spur-stub.sh');
        writeFileSync(stub, `#!/bin/sh\nprintf '%s ' "$@" > "${argsLog}"\n`, { mode: 0o755 });
        runShellsMatching('gate', ['--gate-status'], staged.cwd, {
            ...staged.vars,
            spurBin: stub,
            gateMode: 'recheck',
        });
        expect(readFileSync(argsLog, 'utf8')).toContain(`decision outcome inv-ac4 --gate-status ${RUN_ID}`);
        const edge = firstPassingEdge('gate', staged.cwd, staged.vars);
        expect([edge.to, edge.terminalReason]).toEqual(['review', undefined]);
        rmSync(staged.cwd, { recursive: true, force: true });
    });
});
