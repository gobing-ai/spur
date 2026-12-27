/**
 * D69 task 1646 — legacy `dev-fixgha` baseline (R1/R2/R3).
 *
 * Replays the pinned fixture matrix `fixtures/d69-fixgha-fixtures.json` offline: a real local Git
 * fixture (working tree, bare remote) plus a fake `gh` transport (`fixtures/d69-fake-gh.ts`) on
 * PATH. Every `gh` invocation is logged; zero network calls or credentials are used. The
 * observed legacy stage-command outputs are recorded per fixture and, when the baseline results
 * directory exists, written to `.spur/run/D69-baseline/deterministic-results.json`.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, getEnvVars } from '../lib/env';

interface RunRow {
    attempt?: number;
    conclusion: string;
    databaseId: number;
    event?: string;
    headBranch?: string;
    headSha?: string;
    status?: string;
    url?: string;
    workflowDatabaseId?: number;
    workflowName: string;
}

interface Fixture {
    class: string;
    context?: Record<string, unknown>;
    expected: string;
    gh?: Record<string, unknown>;
    id: string;
    legacyDefect: string | null;
    requirements: string[];
    scenario: string;
}

interface ObservedRecord {
    class: string;
    elapsedMs: number;
    expected: string;
    fixture: string;
    ghCalls: number;
    gitCalls: number;
    legacyDefect: string | null;
    modelCalls: number;
    observed: Record<string, unknown>;
    scenario: string;
}

const ROOT = join(import.meta.dir, '..', '..', '..');
const FIXTURES_PATH = join(import.meta.dir, 'fixtures', 'd69-fixgha-fixtures.json');
const FAKE_GH_PATH = join(import.meta.dir, 'fixtures', 'd69-fake-gh.ts');
const LEGACY_DOC_PATH = join(import.meta.dir, 'fixtures', 'd69-legacy-dev-fixgha.txt');
const BASELINE_DIR = getEnvVar('D69_BASELINE_DIR') ?? join(ROOT, '.spur', 'run', 'D69-baseline');

const fixtures = (JSON.parse(readFileSync(FIXTURES_PATH, 'utf8')) as { fixtures: Fixture[] }).fixtures;
const fixtureById = new Map(fixtures.map((fixture) => [fixture.id, fixture]));
const legacyDoc = readFileSync(LEGACY_DOC_PATH, 'utf8');
const ghBinary = Bun.which('gh');

/** Legacy stage-2 list selector (`dev-fixgha.md` stage 2), pinned field set. */
const LIST_FIELDS = 'databaseId,workflowName,headSha,status,conclusion,event,url';
/** Legacy stage-2 run-id view selector (`dev-fixgha.md` stage 2). */
const RUN_VIEW_FIELDS = 'databaseId,workflowName,headBranch,headSha,conclusion,jobs,url';
/** Legacy stage-6 pushed-SHA list selector (`dev-fixgha.md` stage 6). */
const COMMIT_LIST_FIELDS = 'databaseId,workflowName,status,conclusion';

let gitCalls = 0;

function git(cwd: string, args: string[]): { exitCode: number; out: string } {
    gitCalls += 1;
    const result = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' });
    return { exitCode: result.exitCode, out: `${result.stdout.toString()}${result.stderr.toString()}` };
}

function gitOk(cwd: string, args: string[]): string {
    const result = git(cwd, args);
    if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.out}`);
    return result.out;
}

function tempDir(prefix: string): string {
    return mkdtempSync(join(tmpdir(), prefix));
}

interface GhSandbox {
    env: Record<string, string>;
    logPath: string;
}

function ghSandbox(fixture: Fixture, dir: string): GhSandbox {
    const binDir = join(dir, 'bin');
    mkdirSync(binDir, { recursive: true });
    const scenarioPath = join(dir, 'scenario.json');
    writeFileSync(scenarioPath, JSON.stringify(fixture.gh ?? {}));
    const logPath = join(dir, 'gh-calls.jsonl');
    writeFileSync(logPath, '');
    writeFileSync(join(binDir, 'gh'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE_GH_PATH}" "$@"\n`, {
        mode: 0o755,
    });
    const env: Record<string, string> = {
        PATH: `${binDir}:${getEnvVars().PATH ?? ''}`,
        D69_GH_SCENARIO: scenarioPath,
        D69_GH_LOG: logPath,
    };
    return { env, logPath };
}

function gh(cwd: string, sandbox: GhSandbox, args: string[]): { exitCode: number; stdout: string; stderr: string } {
    const result = Bun.spawnSync(['gh', ...args], {
        cwd,
        env: sandbox.env,
        stdout: 'pipe',
        stderr: 'pipe',
    });
    return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

function ghJson<T>(cwd: string, sandbox: GhSandbox, args: string[]): T {
    const result = gh(cwd, sandbox, args);
    if (result.exitCode !== 0) throw new Error(`gh ${args.join(' ')} failed: ${result.stderr}`);
    return JSON.parse(result.stdout) as T;
}

function ghCallCount(logPath: string): number {
    return readFileSync(logPath, 'utf8')
        .split('\n')
        .filter((line) => line.trim().length > 0).length;
}

/** Legacy stage-2 selection rule: newest row per workflow name, kept only when it is a failure conclusion. */
function latestFailingPerWorkflow(rows: RunRow[]): RunRow[] {
    const seen = new Set<string>();
    const selected: RunRow[] = [];
    for (const row of rows) {
        if (seen.has(row.workflowName)) continue;
        seen.add(row.workflowName);
        if (['failure', 'startup_failure', 'timed_out'].includes(row.conclusion)) selected.push(row);
    }
    return selected;
}

function realGhHelp(args: string[]): string | null {
    if (!ghBinary) return null;
    const result = Bun.spawnSync([ghBinary, ...args], { stdout: 'pipe', stderr: 'pipe' });
    return `${result.stdout.toString()}${result.stderr.toString()}`;
}

const results: ObservedRecord[] = [];

function observeFixture(
    id: string,
    observed: Record<string, unknown>,
    counters: { gitBefore: number; startedAt: number; logPath?: string },
): void {
    const fixture = fixtureById.get(id);
    if (!fixture) throw new Error(`fixture ${id} missing from ${FIXTURES_PATH}`);
    results.push({
        class: fixture.class,
        elapsedMs: Math.round(performance.now() - counters.startedAt),
        expected: fixture.expected,
        fixture: id,
        ghCalls: counters.logPath ? ghCallCount(counters.logPath) : 0,
        gitCalls: gitCalls - counters.gitBefore,
        legacyDefect: fixture.legacyDefect,
        modelCalls: 0,
        observed,
        scenario: fixture.scenario,
    });
}

describe('D69 legacy dev-fixgha baseline (1646 R1/R2)', () => {
    test('F01 green — latest run per workflow succeeded selects nothing', () => {
        const startedAt = performance.now();
        const gitBefore = gitCalls;
        const dir = tempDir('d69-f01-');
        const sandbox = ghSandbox(fixtureById.get('F01') as Fixture, dir);
        const rows = ghJson<RunRow[]>(dir, sandbox, [
            'run',
            'list',
            '--branch',
            'main',
            '--limit',
            '30',
            '--json',
            LIST_FIELDS,
        ]);
        const selected = latestFailingPerWorkflow(rows);
        expect(rows.length).toBe(3);
        expect(selected).toEqual([]);
        observeFixture(
            'F01',
            { legacyOutcome: 'all GitHub Actions green', rows: rows.length, selected: 0 },
            {
                gitBefore,
                startedAt,
                logPath: sandbox.logPath,
            },
        );
    });

    test('F02 pending — in-progress/queued runs read as green', () => {
        const startedAt = performance.now();
        const gitBefore = gitCalls;
        const dir = tempDir('d69-f02-');
        const sandbox = ghSandbox(fixtureById.get('F02') as Fixture, dir);
        const rows = ghJson<RunRow[]>(dir, sandbox, [
            'run',
            'list',
            '--branch',
            'main',
            '--limit',
            '30',
            '--json',
            LIST_FIELDS,
        ]);
        const selected = latestFailingPerWorkflow(rows);
        expect(selected).toEqual([]);
        expect(rows.filter((row) => row.status !== 'completed').length).toBe(2);
        observeFixture(
            'F02',
            { pendingRuns: 2, selected: 0, statuses: rows.map((row) => row.status) },
            {
                gitBefore,
                startedAt,
                logPath: sandbox.logPath,
            },
        );
    });

    test('F03 missing — an expected workflow with no run is never reported', () => {
        const startedAt = performance.now();
        const gitBefore = gitCalls;
        const fixture = fixtureById.get('F03') as Fixture;
        const dir = tempDir('d69-f03-');
        const sandbox = ghSandbox(fixture, dir);
        const rows = ghJson<RunRow[]>(dir, sandbox, [
            'run',
            'list',
            '--branch',
            'main',
            '--limit',
            '30',
            '--json',
            LIST_FIELDS,
        ]);
        const expectedWorkflows = (fixture.context?.expectedWorkflows ?? []) as string[];
        const seen = new Set(rows.map((row) => row.workflowName));
        const missing = expectedWorkflows.filter((workflow) => !seen.has(workflow));
        expect(latestFailingPerWorkflow(rows)).toEqual([]);
        expect(missing).toEqual(['Lint']);
        observeFixture(
            'F03',
            { expectedWorkflows, legacyOutcome: 'all GitHub Actions green', missing, selected: 0 },
            {
                gitBefore,
                startedAt,
                logPath: sandbox.logPath,
            },
        );
    });

    test('F04 wrong SHA — commit-filtered list trusts gh and never checks headSha', () => {
        const startedAt = performance.now();
        const gitBefore = gitCalls;
        const fixture = fixtureById.get('F04') as Fixture;
        const dir = tempDir('d69-f04-');
        const sandbox = ghSandbox(fixture, dir);
        const commit = String(fixture.context?.commit);
        const rows = ghJson<RunRow[]>(dir, sandbox, ['run', 'list', '--commit', commit, '--json', COMMIT_LIST_FIELDS]);
        expect(rows.length).toBe(1);
        expect(Object.keys(rows[0] as object)).not.toContain('headSha');
        const truth = ghJson<{ headSha: string }>(dir, sandbox, ['run', 'view', '9221', '--json', 'headSha']);
        expect(truth.headSha).not.toBe(commit);
        observeFixture(
            'F04',
            {
                acceptedRows: rows.length,
                legacyFieldsRequested: COMMIT_LIST_FIELDS.split(','),
                pushedSha: commit,
                runHeadSha: truth.headSha,
            },
            { gitBefore, startedAt, logPath: sandbox.logPath },
        );
    });

    test('F05 attempt — run view request omits the attempt field', () => {
        const startedAt = performance.now();
        const gitBefore = gitCalls;
        const dir = tempDir('d69-f05-');
        const sandbox = ghSandbox(fixtureById.get('F05') as Fixture, dir);
        const view = ghJson<Record<string, unknown>>(dir, sandbox, ['run', 'view', '9201', '--json', RUN_VIEW_FIELDS]);
        const list = ghJson<Array<{ attempt: number; databaseId: number }>>(dir, sandbox, [
            'run',
            'list',
            '--branch',
            'main',
            '--json',
            'databaseId,attempt,conclusion',
        ]);
        expect(list[0]?.attempt).toBe(2);
        expect(Object.keys(view)).not.toContain('attempt');
        observeFixture(
            'F05',
            { availableAttempt: list[0]?.attempt ?? null, legacyRequestKeys: Object.keys(view) },
            { gitBefore, startedAt, logPath: sandbox.logPath },
        );
    });

    test('F06 duplicate names — latest-per-workflowName drops the second workflow', () => {
        const startedAt = performance.now();
        const gitBefore = gitCalls;
        const dir = tempDir('d69-f06-');
        const sandbox = ghSandbox(fixtureById.get('F06') as Fixture, dir);
        const rows = ghJson<RunRow[]>(dir, sandbox, [
            'run',
            'list',
            '--branch',
            'main',
            '--limit',
            '30',
            '--json',
            LIST_FIELDS,
        ]);
        const selected = latestFailingPerWorkflow(rows);
        const distinctWorkflows = new Set(
            ghJson<Array<{ workflowDatabaseId: number }>>(dir, sandbox, [
                'run',
                'list',
                '--branch',
                'main',
                '--json',
                'databaseId,workflowName,workflowDatabaseId',
            ]).map((row) => row.workflowDatabaseId),
        );
        expect(selected.length).toBe(1);
        expect(distinctWorkflows.size).toBe(2);
        observeFixture(
            'F06',
            { distinctFailingWorkflows: distinctWorkflows.size, legacySelected: selected.length },
            { gitBefore, startedAt, logPath: sandbox.logPath },
        );
    });

    test('F07 PR checks — no headSha on checks; fork and synthetic merge runs are ambiguous', () => {
        const startedAt = performance.now();
        const gitBefore = gitCalls;
        const fixture = fixtureById.get('F07') as Fixture;
        const dir = tempDir('d69-f07-');
        const sandbox = ghSandbox(fixture, dir);
        const checks = ghJson<Array<Record<string, unknown>>>(dir, sandbox, [
            'pr',
            'checks',
            '42',
            '--json',
            'name,state,link,workflow',
        ]);
        const prView = ghJson<{ headRefOid: string; isCrossRepository: boolean }>(dir, sandbox, [
            'pr',
            'view',
            '42',
            '--json',
            'headRefOid,headRepository,isCrossRepository,headRefName',
        ]);
        const rows = ghJson<RunRow[]>(dir, sandbox, [
            'run',
            'list',
            '--branch',
            'fix-x',
            '--limit',
            '30',
            '--json',
            'databaseId,workflowName,headSha,conclusion,event',
        ]);
        expect(Object.keys(checks[0] as object)).not.toContain('headSha');
        expect(prView.headRefOid).toBe('fff111');
        const headShas = [...new Set(rows.map((row) => row.headSha))].sort();
        expect(headShas).toEqual(['fff111', 'fff222']);
        observeFixture(
            'F07',
            {
                ambiguous: true,
                checkRowKeys: Object.keys(checks[0] as object),
                candidateHeadShas: headShas,
                isCrossRepository: prView.isCrossRepository,
                prHead: prView.headRefOid,
            },
            { gitBefore, startedAt, logPath: sandbox.logPath },
        );
    });

    test('F08 dirty tree — stage 1 stops on unrelated working-tree changes', () => {
        const startedAt = performance.now();
        const gitBefore = gitCalls;
        const dir = tempDir('d69-f08-');
        gitOk(dir, ['init', '-q', '-b', 'main']);
        gitOk(dir, ['config', 'user.email', 'test@spur.local']);
        gitOk(dir, ['config', 'user.name', 'spur test']);
        writeFileSync(join(dir, 'app.txt'), 'base\n');
        gitOk(dir, ['add', 'app.txt']);
        gitOk(dir, ['commit', '-qm', 'base']);
        writeFileSync(join(dir, 'app.txt'), 'unrelated local edit\n');
        const porcelain = gitOk(dir, ['status', '--porcelain']).trim();
        expect(porcelain).toContain('app.txt');
        observeFixture(
            'F08',
            { legacyAction: 'stop and report', porcelain: porcelain.split('\n') },
            {
                gitBefore,
                startedAt,
            },
        );
    });

    test('F09 rejected push — non-fast-forward rejection is the legacy retry trigger', () => {
        const startedAt = performance.now();
        const gitBefore = gitCalls;
        const base = tempDir('d69-f09-');
        const remote = join(base, 'remote.git');
        const work = join(base, 'work');
        const other = join(base, 'other');
        gitOk(base, ['init', '-q', '--bare', remote]);
        gitOk(base, ['init', '-q', '-b', 'main', work]);
        gitOk(work, ['config', 'user.email', 'test@spur.local']);
        gitOk(work, ['config', 'user.name', 'spur test']);
        writeFileSync(join(work, 'app.txt'), 'base\n');
        gitOk(work, ['add', 'app.txt']);
        gitOk(work, ['commit', '-qm', 'base']);
        gitOk(work, ['remote', 'add', 'origin', remote]);
        gitOk(work, ['push', '-q', 'origin', 'main']);
        gitOk(base, ['clone', '-q', '--branch', 'main', remote, other]);
        gitOk(other, ['config', 'user.email', 'test@spur.local']);
        gitOk(other, ['config', 'user.name', 'other writer']);
        writeFileSync(join(other, 'other.txt'), 'remote advanced\n');
        gitOk(other, ['add', 'other.txt']);
        gitOk(other, ['commit', '-qm', 'chore: remote advance']);
        gitOk(other, ['push', '-q', 'origin', 'main']);
        writeFileSync(join(work, 'fix.txt'), 'local fix\n');
        gitOk(work, ['add', 'fix.txt']);
        gitOk(work, ['commit', '-qm', 'fix(ci): local fix']);
        const push = git(work, ['push', 'origin', 'main']);
        expect(push.exitCode).not.toBe(0);
        expect(/rejected|non-fast-forward|fetch first/i.test(push.out)).toBe(true);
        observeFixture(
            'F09',
            {
                legacyAction: 'pull --rebase then retry (no re-gate)',
                pushOutcome: push.out.trim(),
                pushRejected: true,
            },
            { gitBefore, startedAt },
        );
    });

    test('F10 transient under --no-push — stage 3 still issues a remote rerun', () => {
        const startedAt = performance.now();
        const gitBefore = gitCalls;
        const fixture = fixtureById.get('F10') as Fixture;
        const dir = tempDir('d69-f10-');
        const sandbox = ghSandbox(fixture, dir);
        const rows = ghJson<RunRow[]>(dir, sandbox, [
            'run',
            'list',
            '--branch',
            'main',
            '--limit',
            '30',
            '--json',
            LIST_FIELDS,
        ]);
        expect(latestFailingPerWorkflow(rows).length).toBe(1);
        const log = gh(dir, sandbox, ['run', 'view', '9501', '--log-failed']).stdout;
        expect(log).toContain('timeout');
        const rerun = gh(dir, sandbox, ['run', 'rerun', '9501', '--failed']);
        expect(rerun.exitCode).toBe(0);
        const calls = readFileSync(sandbox.logPath, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => (JSON.parse(line) as { argv: string[] }).argv.join(' '));
        const rerunCall = calls.find((call) => call.startsWith('run rerun'));
        expect(rerunCall).toBe('run rerun 9501 --failed');
        expect(legacyDoc).toContain('Skip when `--no-push`');
        observeFixture(
            'F10',
            {
                logExcerpt: log.trim(),
                noPush: true,
                remoteRerunIssued: true,
                rerunCommand: rerunCall ?? null,
            },
            { gitBefore, startedAt, logPath: sandbox.logPath },
        );
    });

    test('F11 external failure — failed log names a missing secret; no mutation issued', () => {
        const startedAt = performance.now();
        const gitBefore = gitCalls;
        const dir = tempDir('d69-f11-');
        const sandbox = ghSandbox(fixtureById.get('F11') as Fixture, dir);
        const log = gh(dir, sandbox, ['run', 'view', '9601', '--log-failed']).stdout;
        expect(log).toContain('SYNC_TOKEN');
        const calls = readFileSync(sandbox.logPath, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => (JSON.parse(line) as { argv: string[] }).argv.join(' '));
        expect(calls.some((call) => call.startsWith('run rerun'))).toBe(false);
        observeFixture(
            'F11',
            { legacyAction: 'record and report External blocker (operator action)', logExcerpt: log.trim() },
            { gitBefore, startedAt, logPath: sandbox.logPath },
        );
    });

    test('F12 watch timeout — installed gh has no watch timeout flag', () => {
        const startedAt = performance.now();
        const gitBefore = gitCalls;
        const help = realGhHelp(['run', 'watch', '--help']);
        if (help === null) {
            observeFixture('F12', { gh: 'unavailable', legacyWatchBound: 'none' }, { gitBefore, startedAt });
            return;
        }
        expect(help).toContain('--interval');
        expect(help).toContain('--exit-status');
        expect(help).not.toContain('--timeout');
        expect(legacyDoc).not.toMatch(/--timeout/);
        observeFixture(
            'F12',
            { ghWatchHasTimeoutFlag: false, legacyWatchBound: 'none (gh run watch --exit-status)' },
            { gitBefore, startedAt },
        );
    });

    test('F13 crash state — legacy command persists no run state', () => {
        const startedAt = performance.now();
        const gitBefore = gitCalls;
        expect(legacyDoc).not.toContain('.spur/run');
        expect(legacyDoc).not.toMatch(/checkpoint|idempoten/i);
        observeFixture(
            'F13',
            { persistedState: 'none in legacy command body', resumeContract: 'absent' },
            { gitBefore, startedAt },
        );
    });

    test('F14 no-push — local commit advances, bare remote head is unchanged', () => {
        const startedAt = performance.now();
        const gitBefore = gitCalls;
        const base = tempDir('d69-f14-');
        const remote = join(base, 'remote.git');
        const work = join(base, 'work');
        gitOk(base, ['init', '-q', '--bare', remote]);
        gitOk(base, ['init', '-q', '-b', 'main', work]);
        gitOk(work, ['config', 'user.email', 'test@spur.local']);
        gitOk(work, ['config', 'user.name', 'spur test']);
        writeFileSync(join(work, 'app.txt'), 'base\n');
        gitOk(work, ['add', 'app.txt']);
        gitOk(work, ['commit', '-qm', 'base']);
        gitOk(work, ['remote', 'add', 'origin', remote]);
        gitOk(work, ['push', '-q', 'origin', 'main']);
        const remoteBefore = gitOk(base, ['--git-dir', remote, 'rev-parse', 'main']).trim();
        writeFileSync(join(work, 'fix.txt'), 'local fix\n');
        gitOk(work, ['add', 'fix.txt']);
        gitOk(work, ['commit', '-qm', 'fix(ci): local fix']);
        const localHead = gitOk(work, ['rev-parse', 'HEAD']).trim();
        const remoteAfter = gitOk(base, ['--git-dir', remote, 'rev-parse', 'main']).trim();
        expect(localHead).not.toBe(remoteBefore);
        expect(remoteAfter).toBe(remoteBefore);
        observeFixture(
            'F14',
            {
                localHeadAdvanced: true,
                noPush: true,
                remoteHeadUnchanged: true,
                remoteMutationCalls: 0,
            },
            { gitBefore, startedAt },
        );
    });

    test('F15 rerun idempotency — installed gh rerun exposes no idempotency key', () => {
        const startedAt = performance.now();
        const gitBefore = gitCalls;
        const help = realGhHelp(['run', 'rerun', '--help']);
        if (help === null) {
            observeFixture('F15', { gh: 'unavailable', idempotencyKeyFlag: false }, { gitBefore, startedAt });
            return;
        }
        expect(help).toContain('--failed');
        expect(help).toContain('--job');
        expect(help).not.toMatch(/idempoten|--key/i);
        observeFixture(
            'F15',
            { availableFlags: ['--debug', '--failed', '--job'], idempotencyKeyFlag: false },
            { gitBefore, startedAt },
        );
    });

    test('F16 green after fix — pushed SHA matches the commit-filtered run', () => {
        const startedAt = performance.now();
        const gitBefore = gitCalls;
        const fixture = fixtureById.get('F16') as Fixture;
        const dir = tempDir('d69-f16-');
        const sandbox = ghSandbox(fixture, dir);
        const commit = String(fixture.context?.commit);
        const rows = ghJson<RunRow[]>(dir, sandbox, ['run', 'list', '--commit', commit, '--json', COMMIT_LIST_FIELDS]);
        expect(rows.length).toBe(1);
        expect(rows[0]?.conclusion).toBe('success');
        const truth = ghJson<{ headSha: string }>(dir, sandbox, ['run', 'view', '9801', '--json', 'headSha']);
        expect(truth.headSha).toBe(commit);
        observeFixture(
            'F16',
            {
                legacyOutcome: 'all in-scope workflows green',
                matchedHeadSha: truth.headSha,
                selected: latestFailingPerWorkflow(rows).length,
            },
            { gitBefore, startedAt, logPath: sandbox.logPath },
        );
    });
});

afterAll(() => {
    if (!existsSync(BASELINE_DIR)) return;
    const digest = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');
    const gitVersion = git(ROOT, ['--version']).out.trim();
    const payload = {
        schema: 'd69-fixgha-baseline-results/v1',
        task: '1646',
        feature: 'D69',
        generatedAt: new Date().toISOString(),
        provenance: {
            baseRef: 'main',
            baseSha: git(ROOT, ['rev-parse', 'HEAD']).out.trim(),
            bun: Bun.version,
            git: gitVersion,
            gh: ghBinary ? (realGhHelp(['--version']) ?? '').split('\n')[0] : 'unavailable',
            legacyCommand: 'plugins/sp/commands/dev-fixgha.md',
            legacyCommandSha256: digest(LEGACY_DOC_PATH),
            fixturesSha256: digest(FIXTURES_PATH),
            fakeGhSha256: digest(FAKE_GH_PATH),
        },
        fixtures: results,
    };
    writeFileSync(join(BASELINE_DIR, 'deterministic-results.json'), `${JSON.stringify(payload, null, 2)}\n`);
});

describe('D69 active fixgha command and semantic skill (1648)', () => {
    test('entry preserves frozen flags and defaults with host workflow and no-push authority', () => {
        const active = readFileSync(join(ROOT, 'plugins', 'sp', 'commands', 'dev-fixgha.md'), 'utf8');
        const hint = (text: string) => /^argument-hint: (.+)$/m.exec(text)?.[1];
        expect(hint(active)).toBe(hint(legacyDoc));
        expect(active).toContain('executor:"host"');
        expect(active).toContain('fixgha-pipeline.yaml');
        expect(active).toContain('remoteAuthorized:"false"');
        expect(active).toContain('workflowEditsAuthorized:"false"');
        expect(active).toContain('explicit permission');
        expect(active).toContain('--no-push always wins');
        expect(active).toContain('zero remote mutation, including transient reruns');
        expect(active).toContain('spur workflow continue');
        expect(active).toContain('sp:ci-repair');
        const skill = readFileSync(join(ROOT, 'plugins', 'sp', 'skills', 'ci-repair', 'SKILL.md'), 'utf8');
        expect(skill).toContain('scratch');
        expect(skill).toContain('sp:quality-gate-remediation');
        expect(skill).toContain('No live file writes');
        expect(skill).toContain('Never fabricate a local gate PASS');
    });
});
