/**
 * D68 1643 — the standalone fixall workflow (`fixall-pipeline`) and its non-task gate seam.
 *
 * Structural assertions over the parsed definition, direct probes of the seam's pure helpers, and
 * real engine fixtures: each case runs the actual YAML through `WorkflowAppService` against an
 * isolated temp git repo with a real validation command and a stubbed repair agent service, so
 * exit classification, cap, no-progress, scope drift, timeout and recovery economics are observed
 * rather than mocked.
 */
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import type { StateMachineWorkflowDef } from '@gobing-ai/ts-dual-workflow-engine';
import { loadWorkflowDefFromText } from '@gobing-ai/ts-dual-workflow-engine';
import { NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import type { AgentService } from '../../src/services/agent-service';
import type { RuleService } from '../../src/services/rule-service';
import { WorkflowAppService } from '../../src/services/workflow-service';
import { extractResolvedWorkflowFacts } from '../../src/workflow/composition-baseline';
import { collectCompositionAdvisory, collectSelfContainedStageViolations } from '../../src/workflow/composition-lint';

const REPO_ROOT = join(import.meta.dir, '../../../..');
const WORKFLOW_FILE = join(REPO_ROOT, 'config', 'workflows', 'fixall-pipeline.yaml');
const DEF = loadWorkflowDefFromText(readFileSync(WORKFLOW_FILE, 'utf8'), WORKFLOW_FILE) as StateMachineWorkflowDef;

interface TransitionDef {
    from: string;
    to: string;
}
const defAny = DEF as unknown as {
    name: string;
    initialState: string;
    terminalStates: string[];
    iterationBound?: number;
    vars?: Record<string, string>;
    states: Array<{ id: string; onEnter?: Array<{ kind: string; options?: Record<string, unknown> }> }>;
    transitions: TransitionDef[];
};

describe('fixall-pipeline definition (D68 1643 R1)', () => {
    test('declares the frozen topology and terminal contract', () => {
        expect(defAny.name).toBe('fixall-pipeline');
        expect(defAny.initialState).toBe('preflight');
        expect(defAny.terminalStates).toEqual(['done', 'failed', 'blocked']);
        expect(defAny.states.map((s) => s.id)).toEqual([
            'preflight',
            'gate',
            'repair',
            'recheck',
            'report',
            'done',
            'failed',
            'blocked',
        ]);
        expect(defAny.iterationBound).toBeGreaterThanOrEqual(64);
        const edges = defAny.transitions.map((t) => `${t.from}->${t.to}`);
        for (const edge of [
            'preflight->gate',
            'gate->repair',
            'gate->report',
            'repair->recheck',
            'recheck->repair',
            'recheck->report',
            'report->done',
            'report->blocked',
            'report->failed',
        ]) {
            expect(edges).toContain(edge);
        }
    });

    test('one trusted standalone gate seam and one repair model query; no nested workflow recursion', () => {
        const gateKinds = defAny.states.flatMap((s) => (s.onEnter ?? []).filter((a) => a.kind === 'fixall.gate'));
        expect(gateKinds.length).toBe(2);
        for (const action of gateKinds) {
            const validationRef = ['$', '{vars.validationCommand}'].join('');
            expect(String(action.options?.command ?? '')).toBe(validationRef);
            expect(String(action.options?.statusFile ?? '')).toContain('.spur/run/');
        }
        const agentActions = defAny.states.flatMap((s) =>
            (s.onEnter ?? []).filter((a) => a.kind === 'agent.run').map((a) => ({ state: s.id, action: a })),
        );
        expect(agentActions.map((entry) => entry.state)).toEqual(['repair']);
        for (const { action } of agentActions) {
            const prompt = String(action.options?.input ?? '');
            expect(prompt).not.toContain('workflow run');
            expect(prompt).not.toContain('task-pipeline');
            expect(prompt).not.toContain('/sp:dev-run');
            expect(prompt).not.toContain('/sp-dev-run');
            expect(String(action.options?.role)).toBe('coder');
        }
        for (const state of defAny.states) {
            for (const action of state.onEnter ?? []) {
                if (action.kind !== 'shell') continue;
                const cmd = String(action.options?.command ?? '');
                expect(cmd).not.toContain('workflow run');
                expect(cmd).not.toContain('task-pipeline');
            }
        }
    });

    test('frozen vars and trusted command default are declared', () => {
        const v = defAny.vars ?? {};
        for (const key of [
            'validationCommand',
            'scope',
            'maxRetry',
            'initialFindings',
            'agent',
            'profile',
            'spurBin',
            'gateTimeoutMs',
            'gateBackstopMs',
            'stepTimeoutMs',
            '__runId',
        ]) {
            expect(v).toHaveProperty(key);
        }
        expect(v.validationCommand).toContain('self exec check');
        expect(v.maxRetry).toBe('3');
        expect(v.scope).toBe('.');
    });

    test('extracts exactly one model query and no composition error or self-contained violation', () => {
        const facts = extractResolvedWorkflowFacts(DEF as never);
        expect(facts.modelQueries).toEqual(['repair']);
        expect(facts.terminalStates).toEqual(['done', 'failed', 'blocked']);
        const advisory = collectCompositionAdvisory(DEF as never, WORKFLOW_FILE);
        expect(advisory.findings.filter((f) => f.level === 'error')).toEqual([]);
        expect(collectSelfContainedStageViolations(DEF as never)).toEqual([]);
    });
});

interface EngineContext {
    dir: string;
    runId: string;
    repairs: number;
    readsAttempt: () => number;
}

function git(dir: string, args: string[]): void {
    const res = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
    if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
}

/** Isolated temp git repo with a HEAD commit and `.spur/` ignored. */
function fixtureRepo(files: Record<string, string>): string {
    const dir = mkdtempSync(join(tmpdir(), 'spur-fixall-pipeline-'));
    mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
    writeFileSync(join(dir, '.gitignore'), '.spur/\n');
    for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), content);
    }
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.email', 'fixture@example.invalid']);
    git(dir, ['config', 'user.name', 'fixture']);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '-m', 'seed']);
    return dir;
}

interface RunOutcome {
    finalState: string;
    agentCalls: number;
    commandRuns: number;
    repairCount: number;
    attempts: number;
    summary: Record<string, unknown> | null;
}

/**
 * Run the real workflow against a fixture repo. `validationCommand` is a real `/bin/sh -c` command;
 * the repair stub writes the expected repair.json and performs the requested mutation.
 */
async function runFixall(
    dir: string,
    options: {
        command: string;
        maxRetry?: string;
        scope?: string;
        gateBackstopMs?: string;
        onRepair?: (ctx: EngineContext) => void;
    },
): Promise<RunOutcome> {
    const runId = 'fixall-x1';
    const counterFile = join(mkdtempSync(join(tmpdir(), 'spur-fixall-count-')), 'runs.txt');
    const counterPath = counterFile.replace(/'/g, `'\\''`);
    const command = `echo run >> '${counterPath}'; ( ${options.command} ); exit $?`;
    let repairs = 0;
    const ctx: EngineContext = {
        dir,
        runId,
        repairs: 0,
        readsAttempt: () => {
            const raw = readFileSync(join(dir, '.spur', 'run', `${runId}-fixall-attempt.txt`), 'utf8').trim();
            return Number.parseInt(raw, 10);
        },
    };

    const db = await createMigratedDb({ url: ':memory:' });
    const svc = new WorkflowAppService({
        cwd: dir,
        getDb: async () => db,
        agentService: () =>
            ({
                runTraced: async () => {
                    repairs += 1;
                    ctx.repairs = repairs;
                    const attempt = ctx.readsAttempt();
                    const repairPath = join(dir, '.spur', 'run', `${runId}-fixall-${attempt}-repair.json`);
                    if (options.onRepair !== undefined) options.onRepair(ctx);
                    writeFileSync(
                        repairPath,
                        `${JSON.stringify({ attempt, changedPaths: [], probes: [], residuals: [] })}\n`,
                    );
                    return { exitCode: 0, stdout: 'repair applied' };
                },
            }) as unknown as AgentService,
        ruleService: () => ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
        hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
        processExecutor: () => new NodeProcessExecutor(),
    });
    const result = await svc.run(WORKFLOW_FILE, {
        runId,
        vars: {
            validationCommand: command,
            maxRetry: options.maxRetry ?? '3',
            scope: options.scope ?? '.',
            agent: 'test-agent',
            gateBackstopMs: options.gateBackstopMs ?? '5000',
        },
    });
    const runsFile = join(dir, '.spur', 'run', `${runId}-fixall-visits.txt`);
    const repairsFile = join(dir, '.spur', 'run', `${runId}-fixall-repairs.txt`);
    const summaryPath = join(dir, '.spur', 'run', `${runId}-fixall-summary.json`);
    const commandRuns = existsSync(counterFile)
        ? readFileSync(counterFile, 'utf8')
              .split('\n')
              .filter((line) => line !== '').length
        : 0;
    return {
        finalState: String(result.finalState),
        agentCalls: repairs,
        commandRuns,
        attempts: existsSync(runsFile) ? Number.parseInt(readFileSync(runsFile, 'utf8').trim(), 10) : 0,
        repairCount: existsSync(repairsFile) ? Number.parseInt(readFileSync(repairsFile, 'utf8').trim(), 10) : 0,
        summary: existsSync(summaryPath)
            ? (JSON.parse(readFileSync(summaryPath, 'utf8')) as Record<string, unknown>)
            : null,
    };
}

describe('fixall-pipeline engine fixtures (D68 1643 R1–R3)', () => {
    test('healthy run: one gate execution, zero repair model queries, done', async () => {
        const dir = fixtureRepo({ 'src/a.ts': 'export const a = 1;\n' });
        try {
            const outcome = await runFixall(dir, { command: 'exit 0' });
            expect(outcome.finalState).toBe('done');
            expect(outcome.agentCalls).toBe(0);
            expect(outcome.commandRuns).toBe(1);
            expect(outcome.attempts).toBe(1);
            expect(outcome.repairCount).toBe(0);
            expect(outcome.summary?.status).toBe('PASS');
            expect(outcome.summary?.final).toBe('done');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('completed custom exit 2 is a repairable FAIL (raw exit preserved), cap 0 disables repair', async () => {
        const dir = fixtureRepo({ 'src/a.ts': 'export const a = 1;\n' });
        try {
            const outcome = await runFixall(dir, { command: 'echo diag >&2; exit 2', maxRetry: '0' });
            expect(outcome.finalState).toBe('failed');
            expect(outcome.agentCalls).toBe(0);
            expect(outcome.commandRuns).toBe(1);
            expect(outcome.summary?.status).toBe('FAIL');
            expect(outcome.summary?.exitCode).toBe(2);
            expect(outcome.summary?.route).toBe('cap');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('repair that fixes the input turns the recheck PASS and finishes done', async () => {
        const dir = fixtureRepo({ 'src/a.ts': 'broken\n' });
        try {
            const outcome = await runFixall(dir, {
                command: 'test -f src/fixed.txt',
                scope: 'src',
                onRepair: (ctx) => writeFileSync(join(ctx.dir, 'src', 'fixed.txt'), 'fixed\n'),
            });
            expect(outcome.finalState).toBe('done');
            expect(outcome.agentCalls).toBe(1);
            expect(outcome.commandRuns).toBe(2);
            expect(outcome.attempts).toBe(2);
            expect(outcome.repairCount).toBe(1);
            expect(outcome.summary?.status).toBe('PASS');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('repair that changes no input stops as no-progress without a duplicate gate run', async () => {
        const dir = fixtureRepo({ 'src/a.ts': 'still broken\n' });
        try {
            const outcome = await runFixall(dir, { command: 'echo still-broken >&2; exit 1' });
            expect(outcome.finalState).toBe('failed');
            expect(outcome.agentCalls).toBe(1);
            expect(outcome.commandRuns).toBe(1);
            expect(outcome.attempts).toBe(2);
            expect(outcome.summary?.route).toBe('no-progress');
            expect(outcome.summary?.status).toBe('FAIL');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('cap 3: a novel red after each in-scope repair continues until the cap is exhausted', async () => {
        const dir = fixtureRepo({ 'src/a.ts': 'v0\n' });
        try {
            const outcome = await runFixall(dir, {
                command: 'echo red >&2; exit 1',
                scope: 'src',
                onRepair: (ctx) =>
                    writeFileSync(join(ctx.dir, 'src', 'a.ts'), `export const v = ${ctx.repairs + 1};\n`),
            });
            expect(outcome.finalState).toBe('failed');
            expect(outcome.agentCalls).toBe(3);
            expect(outcome.repairCount).toBe(3);
            expect(outcome.attempts).toBe(4);
            expect(outcome.commandRuns).toBe(4);
            expect(outcome.summary?.route).toBe('cap');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('scope escape by a repair blocks the recheck before any command run', async () => {
        const dir = fixtureRepo({ 'src/a.ts': 'v0\n', 'other/b.ts': 'b\n' });
        try {
            const outcome = await runFixall(dir, {
                command: 'test -f src/fixed.txt',
                scope: 'src',
                onRepair: (ctx) => writeFileSync(join(ctx.dir, 'other', 'escape.txt'), 'escape\n'),
            });
            expect(outcome.finalState).toBe('blocked');
            // the initial gate ran once; the recheck blocked on the out-of-scope edit.
            expect(outcome.commandRuns).toBe(1);
            expect(outcome.agentCalls).toBe(1);
            const exitJson = JSON.parse(
                readFileSync(join(dir, '.spur', 'run', 'fixall-x1-fixall-2-exit.json'), 'utf8'),
            ) as { status: string; blockedReason: string };
            expect(exitJson.status).toBe('BLOCKED');
            expect(exitJson.blockedReason).toContain('scope-escape');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('preserves a pre-existing staged rename outside the repair scope', async () => {
        const dir = fixtureRepo({ 'src/a.ts': 'healthy\n', 'other/b.ts': 'original\n' });
        try {
            git(dir, ['mv', 'other/b.ts', 'other/renamed.ts']);
            const outcome = await runFixall(dir, { command: 'exit 0', scope: 'src' });
            expect(outcome.finalState).toBe('done');
            expect(outcome.commandRuns).toBe(1);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('repair cannot overwrite an unrelated pre-existing dirty file', async () => {
        const dir = fixtureRepo({ 'src/a.ts': 'broken\n', 'other/b.ts': 'original\n' });
        try {
            writeFileSync(join(dir, 'other/b.ts'), 'operator edit\n');
            const outcome = await runFixall(dir, {
                command: 'test -f src/fixed.txt',
                scope: 'src',
                onRepair: ({ dir }) => {
                    writeFileSync(join(dir, 'src/fixed.txt'), 'fixed\n');
                    writeFileSync(join(dir, 'other/b.ts'), 'overwritten\n');
                },
            });
            expect(outcome.finalState).toBe('blocked');
            expect(outcome.commandRuns).toBe(1);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a successful gate that changes its inputs cannot certify PASS', async () => {
        const dir = fixtureRepo({ 'src/a.ts': 'original\n' });
        try {
            const outcome = await runFixall(dir, { command: 'echo changed > src/a.ts; exit 0' });
            expect(outcome.finalState).toBe('blocked');
            expect(outcome.commandRuns).toBe(1);
            expect(outcome.summary?.exitCode).toBe(0);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a timed-out validation command is BLOCKED without repair dispatch', async () => {
        const dir = fixtureRepo({ 'src/a.ts': 'v0\n' });
        try {
            const outcome = await runFixall(dir, { command: 'sleep 5', gateBackstopMs: '400' });
            expect(outcome.finalState).toBe('blocked');
            expect(outcome.agentCalls).toBe(0);
            expect(outcome.commandRuns).toBe(1);
            expect(outcome.summary?.status).toBe('BLOCKED');
            expect(outcome.summary?.route).toBe('blocked');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
