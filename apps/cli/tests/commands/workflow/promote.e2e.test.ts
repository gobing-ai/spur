import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';

/**
 * `promotion evaluate|check|resolve` through the REAL dispatcher (A93 1356 R4).
 *
 * The extraction moved the measurement/verdict into `@gobing-ai/spur-app`, so these cases drive
 * the `workflow promote-*` verbs end to end against disposable fixtures: a candidate
 * catalogue, a workflow definitions tree and an isolated SQLite history plane. Failure modes first —
 * unmeasured promotion, a graph that does not reduce actions, a pinned-baseline regression, a
 * missing candidate and a contradicting resolve.
 */

const REPO_ROOT = join(import.meta.dir, '../../../../..');
let root = '';
let configPath = '';
let dbPath = '';
let workflowsDir = '';

const NOW = '2026-11-16T12:00:00.000Z';

interface Candidate {
    id: string;
    canonical: string;
    deadline: string;
    createdAt: string;
    rationale: string;
    measurement: { workflow: string };
    delta: { agentRunCount: number; baselineAgentRunCount?: number };
    verdict: unknown;
}

/** Write the fixture tree: candidate catalogue + one canonical workflow declaring 3 agent.run actions. */
async function fixture(candidates: Candidate[]): Promise<void> {
    root = await mkdtemp(join(tmpdir(), 'promotion-e2e-'));
    configPath = join(root, 'workflow-candidates.json');
    dbPath = join(root, 'spur.db');
    workflowsDir = join(root, 'workflows');
    await mkdir(workflowsDir, { recursive: true });
    await writeFile(configPath, `${JSON.stringify({ schemaVersion: 1, candidates }, null, 2)}\n`);
    // The resolver reads actions from `states[].onEnter`; three `agent.run` actions = the ADR-076 bar.
    // The definition must also VALIDATE cleanly: 1487's rule-errors invariant counts validation errors.
    await writeFile(
        join(workflowsDir, 'task-pipeline.yaml'),
        [
            'kind: state-machine',
            'name: task-pipeline',
            'version: "1"',
            'initialState: implement',
            'states:',
            '  - id: implement',
            '    onEnter:',
            ...['a', 'b', 'c'].flatMap((prompt) => [
                '      - kind: agent.run',
                '        options:',
                '          agent: claude',
                '          role: coder',
                '          ownedSections: [Plan]',
                `          prompt: ${prompt}`,
            ]),
            '  - id: done',
            'transitions:',
            '  - from: implement',
            '    to: done',
            '    guard:',
            '      kind: always',
            '',
        ].join('\n'),
    );
}

/**
 * Seed the history plane directly (fixture setup; never live run data). Baseline runs land before
 * the candidate's cutover (`createdAt` = 2026-11-01), candidate runs after it, so the 1487 cohort
 * split has evidence on both sides. Wall clock and `agent.run` counts are per cohort.
 */
function seedHistory(
    spec: {
        baselineRuns?: number;
        candidateRuns?: number;
        baselineAgentRuns?: number;
        candidateAgentRuns?: number;
        candidateWallMin?: number;
    } = {},
): void {
    const {
        baselineRuns = 2,
        candidateRuns = 2,
        baselineAgentRuns = 3,
        candidateAgentRuns = 2,
        candidateWallMin = 10,
    } = spec;
    const db = new Database(dbPath);
    db.run(
        'CREATE TABLE runs (id TEXT, workflow_name TEXT, status TEXT, started_at TEXT, completed_at TEXT, metadata_json TEXT, terminal_reason TEXT)',
    );
    db.run('CREATE TABLE action_runs (id TEXT, run_id TEXT, node TEXT, kind TEXT, status TEXT, duration_ms INTEGER)');
    db.run('CREATE TABLE transition_runs (run_id TEXT, created_at INTEGER)');
    db.run('CREATE TABLE history_run_session (run_id TEXT, source TEXT, session_id TEXT, exactness TEXT)');
    db.run(
        'CREATE TABLE history_message (source TEXT, session_id TEXT, cost_usd REAL, input_tokens INTEGER, output_tokens INTEGER)',
    );
    const insRun = db.query(
        "INSERT INTO runs (id, workflow_name, status, started_at, completed_at, metadata_json) VALUES (?, 'task-pipeline', 'done', ?, ?, '{}')",
    );
    const insAction = db.query('INSERT INTO action_runs VALUES (?, ?, ?, ?, ?, ?)');
    const seedCohort = (prefix: string, count: number, agentRuns: number, day: string, wallMin: number): void => {
        for (let index = 0; index < count; index += 1) {
            const runId = `${prefix}-${index}`;
            const pad = (n: number) => String(n).padStart(2, '0');
            insRun.run(runId, `${day}T0${index}:00:00.000Z`, `${day}T0${index}:${pad(wallMin)}:00.000Z`);
            for (let hop = 0; hop < agentRuns; hop += 1) {
                insAction.run(`${runId}-a${hop}`, runId, `hop${hop}`, 'agent.run', 'done', 100);
            }
        }
    };
    seedCohort('base', baselineRuns, baselineAgentRuns, '2026-08-20', 30);
    seedCohort('cand', candidateRuns, candidateAgentRuns, '2026-11-05', candidateWallMin);
    db.close();
}

const CLI = join(REPO_ROOT, 'apps/cli/src/index.ts');

function promotion(args: string[]): { code: number; stdout: string; stderr: string } {
    // `promotion <op>` retired into three leaf verbs (A94 1413).
    const [op, ...rest] = args;
    const verb = op === 'check' ? 'promote-check' : op === 'evaluate' ? 'promote-evaluate' : 'promote-resolve';
    const result = Bun.spawnSync([process.execPath, CLI, 'workflow', verb, ...rest], {
        cwd: REPO_ROOT,
        env: { ...getEnvVars() },
    });
    return { code: result.exitCode ?? 1, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

/** The persisted verdict of the single fixture candidate. */
async function savedVerdict(): Promise<{
    decision: string;
    evaluatedAt?: string;
    reason: string;
    missingEvidence?: string[];
}> {
    const saved = JSON.parse(await readFile(configPath, 'utf-8')) as { candidates: { verdict: unknown }[] };
    const verdict = saved.candidates[0]?.verdict;
    if (verdict === null || typeof verdict !== 'object') throw new Error('fixture candidate has no recorded verdict');
    return verdict as { decision: string; evaluatedAt?: string; reason: string };
}

const evaluateArgs = (id: string): string[] => [
    'evaluate',
    id,
    '--db',
    dbPath,
    '--candidates',
    configPath,
    '--workflows-dir',
    workflowsDir,
    '--now',
    NOW,
];

const baseCandidate = (over: Partial<Candidate> = {}): Candidate => ({
    id: 'c1',
    canonical: 'task-pipeline',
    deadline: '2026-12-01',
    createdAt: '2026-11-01',
    rationale: 'fixture candidate',
    measurement: { workflow: 'task-pipeline' },
    delta: { agentRunCount: 2 },
    verdict: null,
    ...over,
});

beforeEach(() => {
    root = '';
});

afterEach(async () => {
    if (root !== '') await rm(root, { recursive: true, force: true });
});

describe('promotion evaluate through the dispatcher', () => {
    test('a measured Pareto win promotes and records the fixed evaluation time', async () => {
        await fixture([baseCandidate()]);
        seedHistory();
        const result = promotion(evaluateArgs('c1'));
        expect(result.code, result.stderr).toBe(0);
        expect(result.stdout).toContain('promote');
        const verdict = await savedVerdict();
        expect(verdict.decision).toBe('promote');
        expect(verdict.evaluatedAt).toBe(NOW);
        expect(verdict.reason).toContain('baseline n=2');
        expect(verdict.reason).toContain('candidate n=2');
    });

    test('a candidate with no better axis is rejected', async () => {
        await fixture([baseCandidate({ delta: { agentRunCount: 3 } })]);
        seedHistory({ baselineAgentRuns: 3, candidateAgentRuns: 3, candidateWallMin: 30 });
        const result = promotion(evaluateArgs('c1'));
        expect(result.code).toBe(0);
        const saved = await savedVerdict();
        expect(saved.decision).toBe('delete');
        expect(saved.reason).toContain('no axis improved');
    });

    test('zero real runs cannot promote, however small the projection', async () => {
        await fixture([baseCandidate({ delta: { agentRunCount: 1 } })]);
        seedHistory({ baselineRuns: 0, candidateRuns: 0 });
        const result = promotion(evaluateArgs('c1'));
        expect(result.code).toBe(0);
        const verdict = await savedVerdict();
        expect(verdict.decision).toBe('delete');
        expect(verdict.reason).toContain('baseline-cohort');
    });

    test('a pinned baseline still cites the incumbent it replaces', async () => {
        await fixture([baseCandidate({ delta: { agentRunCount: 3, baselineAgentRunCount: 4 } })]);
        seedHistory({ baselineAgentRuns: 4, candidateAgentRuns: 3 });
        const result = promotion(evaluateArgs('c1'));
        expect(result.code).toBe(0);
        const verdict = await savedVerdict();
        expect(verdict.decision).toBe('promote');
        expect(verdict.reason).toContain('3 agent.run action(s) against 4');
    });

    test('a required holdout report without its baseline side deletes naming the gap (1487 R4/R9)', async () => {
        await fixture([baseCandidate()]);
        seedHistory();
        const report = join(root, 'candidate-eval.json');
        await writeFile(report, JSON.stringify({ report: { holdoutPassRate: 1 } }));
        const result = promotion([...evaluateArgs('c1'), '--eval-report', report]);
        expect(result.code).toBe(0);
        const verdict = await savedVerdict();
        expect(verdict.decision).toBe('delete');
        expect((verdict as { missingEvidence: string[] }).missingEvidence).toContain('holdout-pass-rate:baseline');
    });

    test('an unknown candidate fails loudly instead of writing', async () => {
        await fixture([baseCandidate()]);
        seedHistory({ baselineRuns: 1, candidateRuns: 1 });
        const result = promotion(evaluateArgs('nope'));
        expect(result.code).not.toBe(0);
        expect(result.stderr).toContain('candidate nope not found');
        const saved = JSON.parse(await readFile(configPath, 'utf-8')) as { candidates: Candidate[] };
        expect(saved.candidates[0]?.verdict).toBeNull();
    });
});

describe('promotion resolve through the dispatcher', () => {
    test('a verdict the operator contradicts is refused and the candidate is kept', async () => {
        await fixture([
            baseCandidate({
                verdict: { decision: 'delete', evaluatedAt: NOW },
            }),
        ]);
        const result = promotion([
            'resolve',
            'c1',
            '--decision',
            'promote',
            '--candidates',
            configPath,
            '--workflows-dir',
            workflowsDir,
        ]);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('contradicts');
        const saved = JSON.parse(await readFile(configPath, 'utf-8')) as { candidates: Candidate[] };
        expect(saved.candidates).toHaveLength(1);
    });

    test('a matching decision removes the candidate', async () => {
        await fixture([baseCandidate({ verdict: { decision: 'delete', evaluatedAt: NOW } })]);
        const result = promotion([
            'resolve',
            'c1',
            '--decision',
            'delete',
            '--candidates',
            configPath,
            '--workflows-dir',
            workflowsDir,
        ]);
        expect(result.code, result.stderr).toBe(0);
        const saved = JSON.parse(await readFile(configPath, 'utf-8')) as { candidates: Candidate[] };
        expect(saved.candidates).toEqual([]);
    });
});

describe('promotion check through the dispatcher', () => {
    test('an expired candidate fails the gate and names the deadline', async () => {
        await fixture([baseCandidate({ deadline: '2026-01-01' })]);
        // An explicit, absent fixture DB keeps the retirement guard from reading this checkout's live
        // history (the guard only runs when the named DB exists).
        const result = promotion([
            'check',
            '--candidates',
            configPath,
            '--workflows-dir',
            workflowsDir,
            '--now',
            NOW,
            '--db',
            join(root, 'no-history.db'),
        ]);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('2026-01-01');
    });

    test('a fresh catalogue passes', async () => {
        await fixture([baseCandidate({ deadline: '2026-12-01' })]);
        // An explicit, absent fixture DB keeps the retirement guard from reading this checkout's live
        // history (the guard only runs when the named DB exists).
        const result = promotion([
            'check',
            '--candidates',
            configPath,
            '--workflows-dir',
            workflowsDir,
            '--now',
            NOW,
            '--db',
            join(root, 'no-history.db'),
        ]);
        expect(result.code, result.stderr).toBe(0);
        expect(result.stdout).toContain('PASS');
    });
});
