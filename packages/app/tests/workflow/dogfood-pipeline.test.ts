/**
 * 1639 — the dogfood-pipeline workflow definition + actual engine host-executor runs.
 *
 * Structural assertions mirror verify-pipeline.test.ts; the end-to-end cases spawn the repo CLI
 * (`workflow run|continue`) in a throwaway git project with a controlled local testee and a
 * simulated host work item (the test plays the host: it applies the testee's side effect, records
 * the attempt through the hidden `dogfood-run --action settle`, and resumes with a JSON receipt).
 */
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadWorkflowDefFromText } from '@gobing-ai/ts-dual-workflow-engine';
import { validateReport } from '../../src/services/dogfood';

const REPO_ROOT = join(import.meta.dir, '../../../..');
const CLI = join(REPO_ROOT, 'apps', 'cli', 'src', 'index.ts');
const WORKFLOW_FILE = join(REPO_ROOT, 'config', 'workflows', 'dogfood-pipeline.yaml');
const raw = readFileSync(WORKFLOW_FILE, 'utf8');

interface ActionDef {
    kind: string;
    options?: Record<string, unknown>;
}
interface StateDef {
    id: string;
    onEnter?: ActionDef[];
}
interface WorkflowDef {
    name: string;
    initialState: string;
    terminalStates: string[];
    failureStates?: string[];
    iterationBound?: number;
    states: StateDef[];
    transitions: Array<{ from: string; to: string; terminalReason?: string }>;
}

const def = loadWorkflowDefFromText(raw, WORKFLOW_FILE) as unknown as WorkflowDef;

describe('dogfood-pipeline definition (1639 R1-R3)', () => {
    test('declares the frozen state topology, terminals and failure states', () => {
        expect(def.name).toBe('dogfood-pipeline');
        expect(def.initialState).toBe('preflight');
        expect(def.terminalStates).toEqual(['done', 'aborted', 'blocked']);
        expect(def.failureStates).toEqual(['aborted', 'blocked']);
        expect(def.states.map((s) => s.id)).toEqual([
            'preflight',
            'plan',
            'select',
            'execute',
            'diagnose',
            'repair',
            'monitor',
            'next',
            'finalize',
            'publish',
            'done',
            'aborted',
            'blocked',
        ]);
        expect(def.iterationBound ?? 0).toBeGreaterThanOrEqual(32);
    });

    test('never launches another workflow and never clears the nested-run guard', () => {
        for (const state of def.states) {
            for (const action of state.onEnter ?? []) {
                if (action.kind !== 'shell') continue;
                const cmd = String(action.options?.command ?? '');
                expect(cmd).not.toContain('workflow run');
                expect(cmd).not.toContain('task-pipeline');
                expect(cmd).not.toContain('SPUR_WORKFLOW_RUN_ACTIVE=');
                expect(cmd).not.toContain('unset SPUR_WORKFLOW_RUN_ACTIVE');
            }
        }
    });

    test('host-only driver: two host work items (execute + bounded repair), declared roles', () => {
        const workItems = def.states.flatMap((s) =>
            (s.onEnter ?? [])
                .filter((a) => a.kind === 'agent.run')
                .map((a) => ({ state: s.id, options: a.options ?? {} })),
        );
        expect(workItems.map((w) => w.state)).toEqual(['execute', 'repair']);
        expect(workItems.every((w) => typeof w.options.role === 'string')).toBe(true);
        // host work items declare the attempt receipt they expect
        for (const w of workItems) {
            expect(String(w.options.expectFile)).toContain('-dogfood-attempts/');
            // the prompt wraps the testee once; it never encodes a subprocess agent pin
            expect(String(w.options.input)).toContain('vars.testee');
            expect(w.options.agent).toBeUndefined();
        }
    });

    test('every non-terminal state has an outgoing transition and failure entries name a terminalReason', () => {
        const terminals = new Set(def.terminalStates);
        for (const state of def.states) {
            if (terminals.has(state.id)) continue;
            expect(def.transitions.some((t) => t.from === state.id)).toBe(true);
        }
        for (const t of def.transitions) {
            if ((def.failureStates ?? []).includes(t.to)) {
                expect(typeof t.terminalReason).toBe('string');
            }
        }
    });
});

interface CliResult {
    status: number | null;
    json: Record<string, unknown> | null;
    stderr: string;
}

function cli(args: string[], cwd: string): CliResult {
    const res = spawnSync('bun', [CLI, ...args], { cwd, encoding: 'utf8', timeout: 120_000 });
    const out = `${res.stdout ?? ''}`;
    const idx = out.indexOf('{');
    let json: Record<string, unknown> | null = null;
    if (idx >= 0) {
        try {
            json = JSON.parse(out.slice(idx)) as Record<string, unknown>;
        } catch {
            json = null;
        }
    }
    return { status: res.status, json, stderr: `${res.stderr ?? ''}` };
}

function tempGitRepo(): { dir: string; dispose: () => void } {
    const dir = mkdtempSync(join(tmpdir(), 'spur-dogfood-pipeline-'));
    mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
    writeFileSync(join(dir, '.gitignore'), '.spur/\n');
    writeFileSync(join(dir, 'a.txt'), 'one\n');
    const git = (args: string[]) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
    git(['init', '-q']);
    git(['config', 'user.email', 't@t']);
    git(['config', 'user.name', 't']);
    git(['add', '.gitignore', 'a.txt']);
    git(['commit', '-m', 'init']);
    return { dir, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

function vars(overrides: Record<string, string> = {}): string {
    return JSON.stringify({
        executor: 'host',
        testee: '/sp:dev-verify 0001 --auto',
        maxRetry: '',
        testeeAgent: '',
        chainFollow: 'false',
        full: 'false',
        taskSink: 'false',
        proofWindow: 'closed',
        date: '2026-12-20',
        spurBin: `bun ${CLI}`,
        profile: 'auto',
        ...overrides,
    });
}

function startRun(
    cwd: string,
    overrides: Record<string, string> = {},
): { runId: string; paused: Record<string, unknown> | null } {
    const res = cli(['workflow', 'run', WORKFLOW_FILE, '--vars', vars(overrides), '--json'], cwd);
    expect(res.json, res.stderr).not.toBeNull();
    const run = res.json as Record<string, unknown>;
    const runId = String(run.runId);
    expect(run.status).toBe('paused');
    const pause = (run.pause ?? null) as Record<string, unknown> | null;
    return { runId, paused: pause };
}

/** Play the host work item: settle the attempt, write the JSON receipt, continue the run. */
function hostCompleteExecute(
    cwd: string,
    runId: string,
    outcome: 'done' | 'failed' | 'unknown',
    sideEffect?: () => void,
): CliResult {
    if (sideEffect) sideEffect();
    const settle = cli(
        ['agent', 'dogfood-run', '--action', 'settle', '--run', runId, '--outcome', outcome, '--json'],
        cwd,
    );
    expect(settle.status, settle.stderr).toBe(0);
    mkdirSync(join(cwd, '.spur', 'run', runId, 'receipts'), { recursive: true });
    const receiptRel = `.spur/run/${runId}/receipts/execute.json`;
    const now = new Date().toISOString();
    const attemptFile = `.spur/run/${runId}-dogfood-attempts/s1-a1.json`;
    writeFileSync(
        join(cwd, receiptRel),
        JSON.stringify({
            runId,
            state: 'execute',
            executor: 'host',
            outcome: 'done',
            startedAt: now,
            finishedAt: now,
            files: existsSync(join(cwd, attemptFile)) ? [attemptFile] : [],
            reason: null,
        }),
    );
    return cli(['workflow', 'continue', runId, '--answer-text', receiptRel, '--json'], cwd);
}

describe('dogfood-pipeline actual engine runs (host executor, controlled testee)', () => {
    test('healthy host run: pause → one frozen invocation → settle → done with published report', () => {
        const repo = tempGitRepo();
        try {
            const { runId, paused } = startRun(repo.dir);
            const workItem = (paused?.workItem ?? {}) as Record<string, unknown>;
            expect(workItem.state).toBe('execute');
            const prompt = String(workItem.prompt);
            const testee = '/sp:dev-verify 0001 --auto';
            expect(prompt.split(testee).length - 1).toBe(1);
            expect(prompt).not.toContain('SPUR_WORKFLOW_RUN_ACTIVE=');
            expect(Array.isArray(workItem.expectFiles) && String((workItem.expectFiles as string[])[0])).toContain(
                '-dogfood-attempts/',
            );
            // frozen plan exists; tracked report not written yet
            const plan = JSON.parse(readFileSync(join(repo.dir, `.spur/run/${runId}-dogfood-plan.json`), 'utf8'));
            expect(plan.steps.map((s: { id: string }) => s.id)).toEqual(['s1']);
            expect(plan.reservedPaths.report).toBe('docs/dogfood/2026-12-20-sp-dev-verify-dogfood.md');
            expect(existsSync(join(repo.dir, plan.reservedPaths.report))).toBe(false);

            const cont = hostCompleteExecute(repo.dir, runId, 'done', () => {
                writeFileSync(join(repo.dir, 'a.txt'), 'two\n');
            });
            expect(cont.status, cont.stderr).toBe(0);
            const final = cont.json ?? {};
            expect(final.status).toBe('done');
            expect(final.finalState).toBe('done');

            const report = readFileSync(join(repo.dir, plan.reservedPaths.report), 'utf8');
            expect(validateReport(report)).toMatchObject({ ok: true, errors: [] });
            expect(report).toContain('status: complete');
            const live = readFileSync(join(repo.dir, plan.reservedPaths.live), 'utf8');
            expect(live).toBe(report);
            const receipt = JSON.parse(
                readFileSync(join(repo.dir, `.spur/run/${runId}-dogfood-publication-receipt.json`), 'utf8'),
            );
            expect(receipt.readback).toBe('identical');
            expect(receipt.candidateDigest).toBe(
                JSON.parse(readFileSync(join(repo.dir, `.spur/run/${runId}-dogfood-report-cert.json`), 'utf8'))
                    .candidateDigest,
            );
            const attempt = JSON.parse(
                readFileSync(join(repo.dir, `.spur/run/${runId}-dogfood-attempts/s1-a1.json`), 'utf8'),
            );
            expect(attempt.attribution).toBe('testee');
            expect(attempt.delta.some((d: { path: string }) => d.path === 'a.txt')).toBe(true);
            // one top-level invocation only: exactly one attempt receipt
            expect(readdirSync(join(repo.dir, `.spur/run/${runId}-dogfood-attempts`))).toEqual(['s1-a1.json']);
        } finally {
            repo.dispose();
        }
    }, 60_000);

    test('--next + --chain-follow adds a read-only N/A observation row and never replays the invocation', () => {
        const repo = tempGitRepo();
        try {
            const { runId, paused } = startRun(repo.dir, {
                testee: '/sp:dev-verify 0001 --next',
                maxRetry: '0',
                chainFollow: 'true',
            });
            expect(paused?.kind).toBe('input');
            const cont = hostCompleteExecute(repo.dir, runId, 'done');
            expect(cont.status, cont.stderr).toBe(0);
            expect(cont.json?.finalState).toBe('done');
            const reportPath = 'docs/dogfood/2026-12-20-sp-dev-verify-dogfood.md';
            const report = readFileSync(join(repo.dir, reportPath), 'utf8');
            expect(validateReport(report)).toMatchObject({ ok: true });
            expect(report).toContain('2 derive');
            expect(report).toContain('2 executed, 1 N/A');
            expect(report).toContain('observe chained legs');
            expect(readdirSync(join(repo.dir, `.spur/run/${runId}-dogfood-attempts`))).toEqual(['s1-a1.json']);
        } finally {
            repo.dispose();
        }
    }, 60_000);

    test('unknown outcome settles UNRESOLVED without retry and publishes truthfully', () => {
        const repo = tempGitRepo();
        try {
            const { runId } = startRun(repo.dir, { testee: '/sp:dev-unit 1699', maxRetry: '0' });
            const cont = hostCompleteExecute(repo.dir, runId, 'unknown');
            expect(cont.status, cont.stderr).toBe(0);
            expect(cont.json?.finalState).toBe('done');
            const report = readFileSync(join(repo.dir, 'docs/dogfood/2026-12-20-sp-dev-unit-dogfood.md'), 'utf8');
            expect(report).toContain('| UNRESOLVED |');
            expect(report).toContain('outcome unknown — not retried');
            expect(validateReport(report).ok).toBe(true);
            expect(existsSync(join(repo.dir, `.spur/run/${runId}-dogfood-unknown.json`))).toBe(true);
        } finally {
            repo.dispose();
        }
    }, 60_000);

    test('proof window open aborts without writing the mirror; publish resumes after the window closes', () => {
        const repo = tempGitRepo();
        try {
            const { runId } = startRun(repo.dir, { proofWindow: 'open' });
            const cont = hostCompleteExecute(repo.dir, runId, 'done');
            expect(cont.status, cont.stderr).not.toBe(0);
            expect(cont.json?.finalState).toBe('aborted');
            const reportPath = 'docs/dogfood/2026-12-20-sp-dev-verify-dogfood.md';
            expect(existsSync(join(repo.dir, reportPath))).toBe(false);
            expect(existsSync(join(repo.dir, `.spur/run/${runId}-dogfood-publication-receipt.json`))).toBe(false);
            const intent = JSON.parse(
                readFileSync(join(repo.dir, `.spur/run/${runId}-dogfood-publication-intent.json`), 'utf8'),
            );
            expect(intent.status).toBe('mirror-sync-pending');
            // resumable after the proof window closes
            const resumed = cli(
                ['agent', 'dogfood-run', '--action', 'publish', '--run', runId, '--proof-window', 'closed', '--json'],
                repo.dir,
            );
            expect(resumed.status, resumed.stderr).toBe(0);
            expect(existsSync(join(repo.dir, reportPath))).toBe(true);
            const receipt = JSON.parse(
                readFileSync(join(repo.dir, `.spur/run/${runId}-dogfood-publication-receipt.json`), 'utf8'),
            );
            expect(receipt.readback).toBe('identical');
        } finally {
            repo.dispose();
        }
    }, 60_000);

    test('refused admission aborts before any plan; non-host driver is blocked', () => {
        const repo = tempGitRepo();
        try {
            const refused = cli(
                [
                    'workflow',
                    'run',
                    WORKFLOW_FILE,
                    '--vars',
                    vars({ testee: '/sp:dev-verify --all', maxRetry: '' }),
                    '--json',
                ],
                repo.dir,
            );
            expect(refused.json?.finalState).toBe('aborted');
            expect(readdirSync(join(repo.dir, '.spur', 'run')).some((n) => n.endsWith('-dogfood-plan.json'))).toBe(
                false,
            );

            const blocked = cli(
                ['workflow', 'run', WORKFLOW_FILE, '--vars', vars({ executor: 'subprocess' }), '--json'],
                repo.dir,
            );
            expect(blocked.json?.finalState).toBe('blocked');
        } finally {
            repo.dispose();
        }
    }, 60_000);
});
