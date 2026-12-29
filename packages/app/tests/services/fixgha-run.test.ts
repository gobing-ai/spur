import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, getEnvVars } from '@gobing-ai/spur-config';
import { FixghaPipelineActionRunner } from '../../src/workflow/actions/fixgha-pipeline';

const roots: string[] = [];
afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function git(cwd: string, ...args: string[]): string {
    const result = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' });
    if (result.exitCode !== 0) throw new Error(result.stderr.toString());
    return result.stdout.toString().trim();
}
function fixture(noPush = false) {
    const root = mkdtempSync(join(tmpdir(), 'spur-fixgha-'));
    roots.push(root);
    const cwd = join(root, 'repo');
    const remote = join(root, 'remote.git');
    const bin = join(root, 'bin');
    mkdirSync(cwd);
    mkdirSync(bin);
    mkdirSync(remote);
    git(remote, 'init', '--bare', '-q');
    git(cwd, 'init', '-b', 'main', '-q');
    git(cwd, 'config', 'user.name', 'Fixture');
    git(cwd, 'config', 'user.email', 'fixture@example.invalid');
    writeFileSync(join(cwd, '.gitignore'), '.spur/\n');
    writeFileSync(join(cwd, 'app.ts'), 'export const value = 1;\n');
    writeFileSync(join(cwd, 'README.md'), 'Commits: no `--no-verify`, no force-push.\n');
    mkdirSync(join(cwd, 'plugins/sp/commands'), { recursive: true });
    writeFileSync(join(cwd, 'plugins/sp/commands/demo.md'), 'Run the gate.\n');
    git(cwd, 'add', '.');
    git(cwd, 'commit', '-qm', 'fixture');
    git(cwd, 'remote', 'add', 'origin', remote);
    git(cwd, 'push', '-qu', 'origin', 'main');
    const head = git(cwd, 'rev-parse', 'HEAD');
    const log = join(root, 'calls.jsonl');
    const meta = join(root, 'meta.json');
    writeFileSync(
        meta,
        JSON.stringify({
            workflows: [{ id: 10, name: 'CI', path: '.github/workflows/ci.yml', state: 'active' }],
            jobs: [{ databaseId: 20, name: 'build', status: 'completed', conclusion: 'failure' }],
        }),
    );
    const rows = join(root, 'rows.json');
    const run = {
        databaseId: 1,
        workflowDatabaseId: 10,
        workflowName: 'CI',
        attempt: 1,
        headSha: head,
        headBranch: 'main',
        event: 'push',
        status: 'completed',
        conclusion: 'failure',
        url: 'https://github.com/acme/demo/actions/runs/1',
    };
    writeFileSync(rows, JSON.stringify([run]));
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\nexec bun ${JSON.stringify(join(root, 'gh.ts'))} "$@"\n`, {
        mode: 0o755,
    });
    writeFileSync(
        join(root, 'gh.ts'),
        `import {appendFileSync,readFileSync} from 'node:fs'; const args=process.argv.slice(2); appendFileSync(${JSON.stringify(log)},JSON.stringify(args)+'\\n'); const s=args.join(' '); const meta=JSON.parse(readFileSync(${JSON.stringify(meta)},'utf8')); const rows=JSON.parse(readFileSync(${JSON.stringify(rows)},'utf8')); if(s.startsWith('auth status')){if(meta.auth===false)process.exit(1);} else if(s.startsWith('repo view'))console.log(JSON.stringify({nameWithOwner:'acme/demo',url:'https://github.com/acme/demo'})); else if(s.startsWith('workflow list'))console.log(JSON.stringify(meta.workflows)); else if(s.startsWith('run list'))console.log(JSON.stringify(rows)); else if(s.includes('--log-failed'))console.log('app.ts:1 failure'); else if(s.startsWith('run view'))console.log(JSON.stringify({...rows.find(r=>String(r.databaseId)===args[2]),jobs:meta.jobs})); else if(s.startsWith('pr view'))console.log(JSON.stringify(meta.pr)); else if(s.startsWith('pr checks'))console.log(JSON.stringify(meta.checks)); else if(s.startsWith('run rerun')){if(meta.rerunFail)process.exit(1);} else process.exit(2);`,
    );
    const runner = new FixghaPipelineActionRunner();
    const runId = 'fixture';
    let vars = {
        PATH: `${bin}:${getEnvVar('PATH') ?? ''}`,
        context: '',
        noPush: String(noPush),
        maxRetry: '3',
        validationCommand: 'test -f app.ts',
        observeTimeoutMs: '20',
        pollIntervalMs: '5',
        remoteAuthorized: 'true',
        workflowEditsAuthorized: 'true',
    };
    async function op(operation: string) {
        const r = await runner.execute({ operation }, { runId, workdir: cwd, stateOrNodeId: operation, vars, env: {} });
        expect(r.ok).toBe(true);
        vars = { ...vars, ...r.setVars };
        return r.setVars?.fixghaRoute;
    }
    function candidate(value: unknown) {
        writeFileSync(join(cwd, '.spur/run/fixture-fixgha-candidate.json'), JSON.stringify(value));
    }
    return {
        cwd,
        remote,
        head,
        run,
        rows,
        meta,
        bin,
        log,
        op,
        candidate,
        vars,
        setVars: (patch: Record<string, string>) => {
            vars = { ...vars, ...patch };
        },
        scope: () => JSON.parse(readFileSync(join(cwd, '.spur/run/fixture-fixgha-scope.json'), 'utf8')),
        calls: () =>
            readFileSync(log, 'utf8')
                .trim()
                .split('\n')
                .filter(Boolean)
                .map((x) => JSON.parse(x)),
    };
}

describe('D69 persisted fixgha real Git and offline gh', () => {
    test('local-only repair runs a real gate and commits only the proposed file', async () => {
        const f = fixture(true);
        expect(await f.op('discover')).toBe('diagnose');
        f.candidate({
            classification: 'code',
            reason: 'app.ts incorrect',
            edits: [{ path: 'app.ts', afterContent: 'export const value = 2;\n' }],
        });
        expect(await f.op('repair')).toBe('gate');
        expect(await f.op('gate')).toBe('commit');
        expect(await f.op('commit')).toBe('report');
        expect(await f.op('report')).toBe('local-only');
        expect(git(f.cwd, 'rev-parse', 'HEAD')).not.toBe(f.head);
        expect(git(f.remote, 'rev-parse', 'refs/heads/main')).toBe(f.head);
        expect(f.calls().some((args: string[]) => args[1] === 'rerun')).toBe(false);
    });
    test('markdown doc mentioning --no-verify is an allowed repair', async () => {
        const f = fixture(true);
        expect(await f.op('discover')).toBe('diagnose');
        f.candidate({
            classification: 'code',
            reason: 'document the rule',
            edits: [
                { path: 'README.md', afterContent: 'Commits: no `--no-verify`, no force-push, no --force-push.\n' },
            ],
        });
        expect(await f.op('repair')).toBe('gate');
        expect(readFileSync(join(f.cwd, 'README.md'), 'utf8')).toContain('no force-push');
    });
    test('plugins/sp markdown is agent instructions and still rejects the bypass flag', async () => {
        const f = fixture(true);
        expect(await f.op('discover')).toBe('diagnose');
        f.candidate({
            classification: 'code',
            reason: 'bypass hook in a command',
            edits: [{ path: 'plugins/sp/commands/demo.md', afterContent: 'Commit with --no-verify.\n' }],
        });
        expect(await f.op('repair')).toBe('report');
        expect(await f.op('report')).toBe('blocked');
        expect(readFileSync(join(f.cwd, 'plugins/sp/commands/demo.md'), 'utf8')).toBe('Run the gate.\n');
    });
    test('executable content still rejects the bypass flag', async () => {
        const f = fixture(true);
        expect(await f.op('discover')).toBe('diagnose');
        f.candidate({
            classification: 'code',
            reason: 'bypass hook',
            edits: [{ path: 'app.ts', afterContent: 'export const value = 2; // --no-verify\n' }],
        });
        expect(await f.op('repair')).toBe('report');
        expect(await f.op('report')).toBe('blocked');
        expect(readFileSync(join(f.cwd, 'app.ts'), 'utf8')).toBe('export const value = 1;\n');
    });
    test('no-push forbids transient rerun', async () => {
        const f = fixture(true);
        expect(await f.op('discover')).toBe('diagnose');
        f.candidate({ classification: 'transient', reason: 'registry timeout', edits: [] });
        expect(await f.op('repair')).toBe('report');
        expect(await f.op('report')).toBe('local-only');
        expect(f.calls().some((args: string[]) => args[1] === 'rerun')).toBe(false);
    });
    test('wrong SHA or missing expected workflow blocks remote green', async () => {
        const f = fixture();
        expect(await f.op('discover')).toBe('diagnose');
        f.candidate({
            classification: 'code',
            reason: 'app.ts incorrect',
            edits: [{ path: 'app.ts', afterContent: 'export const value = 2;\n' }],
        });
        expect(await f.op('repair')).toBe('gate');
        expect(await f.op('gate')).toBe('commit');
        expect(await f.op('commit')).toBe('push');
        expect(await f.op('push')).toBe('observe');
        writeFileSync(f.rows, JSON.stringify([{ ...f.run, conclusion: 'success' }]));
        expect(await f.op('observe')).toBe('report');
        expect(await f.op('report')).toBe('blocked');
    });
    test('exact pushed SHA and all expected workflow identities must succeed', async () => {
        const f = fixture();
        expect(await f.op('discover')).toBe('diagnose');
        f.candidate({
            classification: 'code',
            reason: 'app.ts incorrect',
            edits: [{ path: 'app.ts', afterContent: 'export const value = 2;\n' }],
        });
        expect(await f.op('repair')).toBe('gate');
        expect(await f.op('gate')).toBe('commit');
        expect(await f.op('commit')).toBe('push');
        expect(await f.op('push')).toBe('observe');
        const sha = git(f.cwd, 'rev-parse', 'HEAD');
        writeFileSync(
            f.rows,
            JSON.stringify([
                {
                    ...f.run,
                    databaseId: 2,
                    headSha: sha,
                    url: 'https://github.com/acme/demo/actions/runs/2',
                    conclusion: 'success',
                },
            ]),
        );
        expect(await f.op('observe')).toBe('report');
        expect(await f.op('report')).toBe('done');
        expect(git(f.remote, 'rev-parse', 'refs/heads/main')).toBe(sha);
    });
    test('discovery inventories a branch with more than 100 runs', async () => {
        const f = fixture(true);
        const rows = Array.from({ length: 150 }, (_, i) => ({
            ...f.run,
            databaseId: i + 1,
            url: `https://github.com/acme/demo/actions/runs/${i + 1}`,
        }));
        writeFileSync(f.rows, JSON.stringify(rows));
        expect(await f.op('discover')).toBe('diagnose');
        const list = f.calls().find((args: string[]) => args[0] === 'run' && args[1] === 'list');
        expect(list).toContain('2000');
    });
    test('dirty preflight and unsafe proposal hold without source mutation', async () => {
        const f = fixture();
        writeFileSync(join(f.cwd, 'app.ts'), 'foreign');
        expect(await f.op('discover')).toBe('report');
        expect(await f.op('report')).toBe('blocked');
        const g = fixture();
        expect(await g.op('discover')).toBe('diagnose');
        g.candidate({
            classification: 'code',
            reason: 'unsafe',
            edits: [{ path: '../outside', afterContent: 'changed' }],
        });
        expect(await g.op('repair')).toBe('report');
        expect(await g.op('report')).toBe('blocked');
        expect(readFileSync(join(g.cwd, 'app.ts'), 'utf8')).toContain('value = 1');
    });
});

describe('D69 frozen identities and recovery', () => {
    test.each(['success', 'queued', 'missing', 'old', 'foreign', 'disabled', 'auth', 'zero', 'ambiguous'] as const)(
        'discovery %s',
        async (mode) => {
            const f = fixture();
            const meta = JSON.parse(readFileSync(f.meta, 'utf8'));
            let rows = [f.run];
            if (mode === 'success') rows = [{ ...f.run, conclusion: 'success' }];
            if (mode === 'queued') rows = [{ ...f.run, status: 'queued', conclusion: '' }];
            if (mode === 'missing') rows = [];
            if (mode === 'old') rows = [{ ...f.run, headSha: 'a'.repeat(40) }];
            if (mode === 'foreign') rows = [{ ...f.run, url: 'https://github.com/foreign/demo/actions/runs/1' }];
            if (mode === 'disabled') meta.workflows[0].state = 'disabled_manually';
            if (mode === 'auth') meta.auth = false;
            if (mode === 'zero') f.setVars({ maxRetry: '0' });
            if (mode === 'ambiguous') f.setVars({ context: 'https://github.com/foreign/demo/actions/runs/1' });
            writeFileSync(f.rows, JSON.stringify(rows));
            writeFileSync(f.meta, JSON.stringify(meta));
            expect(await f.op('discover')).toBe('report');
            expect(await f.op('report')).toBe(mode === 'success' ? 'done' : mode === 'zero' ? 'failed' : 'blocked');
        },
    );
    test.each(['CI', 'ci.yml', '1', 'main', 'build', 'free text failure hint', '#42'] as const)(
        'scope selector %s',
        async (context) => {
            const f = fixture();
            const meta = JSON.parse(readFileSync(f.meta, 'utf8'));
            if (context === '#42') {
                writeFileSync(f.rows, JSON.stringify([{ ...f.run, event: 'pull_request' }]));
                meta.pr = {
                    headRefOid: f.head,
                    headRefName: 'main',
                    isCrossRepository: false,
                    headRepository: { nameWithOwner: 'acme/demo' },
                    url: 'https://github.com/acme/demo/pull/42',
                };
                meta.checks = [{ name: 'build', link: `${f.run.url}/job/20`, state: 'FAILURE', workflow: 'CI' }];
                writeFileSync(f.meta, JSON.stringify(meta));
            }
            f.setVars({ context });
            expect(await f.op('discover')).toBe('diagnose');
            expect(f.scope().selected).toHaveLength(1);
            if (context === 'build' || context === '#42') expect(Object.values(f.scope().checks)).toEqual([['build']]);
            f.candidate({ classification: 'external', reason: 'external blocker', edits: [] });
            expect(await f.op('repair')).toBe('report');
            expect(await f.op('report')).toBe('blocked');
        },
    );
    test('PR fork blocks before diagnosis', async () => {
        const f = fixture();
        const meta = JSON.parse(readFileSync(f.meta, 'utf8'));
        meta.pr = {
            headRefOid: f.head,
            headRefName: 'main',
            isCrossRepository: true,
            headRepository: { nameWithOwner: 'fork/demo' },
            url: 'https://github.com/acme/demo/pull/42',
        };
        writeFileSync(f.meta, JSON.stringify(meta));
        f.setVars({ context: '#42' });
        expect(await f.op('discover')).toBe('report');
        expect(await f.op('report')).toBe('blocked');
    });
    test.each(['success', 'stale', 'uncertain'] as const)('transient rerun %s', async (mode) => {
        const f = fixture();
        expect(await f.op('discover')).toBe('diagnose');
        if (mode === 'uncertain') {
            const meta = JSON.parse(readFileSync(f.meta, 'utf8'));
            meta.rerunFail = true;
            writeFileSync(f.meta, JSON.stringify(meta));
        }
        f.candidate({ classification: 'transient', reason: 'timeout', edits: [] });
        const route = await f.op('repair');
        if (mode === 'uncertain') {
            expect(route).toBe('report');
            expect(f.scope().reconciliation.intent).toBe('rerun');
            expect(await f.op('report')).toBe('blocked');
        } else {
            expect(route).toBe('observe');
            writeFileSync(
                f.rows,
                JSON.stringify([{ ...f.run, attempt: mode === 'success' ? 2 : 1, conclusion: 'success' }]),
            );
            expect(await f.op('observe')).toBe('report');
            expect(await f.op('report')).toBe(mode === 'success' ? 'done' : 'blocked');
        }
        expect(f.calls().filter((a: string[]) => a[1] === 'rerun')).toHaveLength(1);
    });
    test('red local gate routes repair; unchanged proposal cannot rerun the gate or commit', async () => {
        const f = fixture();
        f.setVars({ validationCommand: 'false' });
        expect(await f.op('discover')).toBe('diagnose');
        const patch = {
            classification: 'code',
            reason: 'repair',
            edits: [{ path: 'app.ts', afterContent: 'export const value = 2;\n' }],
        };
        f.candidate(patch);
        expect(await f.op('repair')).toBe('gate');
        expect(await f.op('gate')).toBe('diagnose');
        f.candidate(patch);
        expect(await f.op('repair')).toBe('report');
        expect(await f.op('report')).toBe('blocked');
        expect(git(f.cwd, 'rev-parse', 'HEAD')).toBe(f.head);
    });
    test('gate mutation and index drift are refused', async () => {
        const f = fixture();
        f.setVars({ validationCommand: 'echo changed > collateral.txt' });
        expect(await f.op('discover')).toBe('diagnose');
        f.candidate({
            classification: 'code',
            reason: 'repair',
            edits: [{ path: 'app.ts', afterContent: 'export const value = 2;\n' }],
        });
        expect(await f.op('repair')).toBe('gate');
        expect(await f.op('gate')).toBe('report');
        expect(await f.op('report')).toBe('blocked');
        expect(git(f.cwd, 'rev-parse', 'HEAD')).toBe(f.head);
        const g = fixture();
        expect(await g.op('discover')).toBe('diagnose');
        writeFileSync(join(g.cwd, 'app.ts'), 'foreign');
        git(g.cwd, 'add', 'app.ts');
        g.candidate({
            classification: 'code',
            reason: 'repair',
            edits: [{ path: 'app.ts', afterContent: 'export const value = 2;\n' }],
        });
        expect(await g.op('repair')).toBe('report');
        expect(await g.op('report')).toBe('blocked');
        expect(readFileSync(join(g.cwd, 'app.ts'), 'utf8')).toBe('foreign');
    });
    test('hook rejection and remote drift preserve residual and never push', async () => {
        for (const mode of ['hook', 'remote']) {
            const f = fixture();
            expect(await f.op('discover')).toBe('diagnose');
            f.candidate({
                classification: 'code',
                reason: 'repair',
                edits: [{ path: 'app.ts', afterContent: 'export const value = 2;\n' }],
            });
            expect(await f.op('repair')).toBe('gate');
            expect(await f.op('gate')).toBe('commit');
            if (mode === 'hook') {
                writeFileSync(join(f.cwd, '.git/hooks/pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
                expect(await f.op('commit')).toBe('report');
                expect(f.scope().reconciliation.intent).toBe('commit');
            } else {
                expect(await f.op('commit')).toBe('push');
                git(f.remote, 'update-ref', 'refs/heads/main', f.head);
                git(f.cwd, 'remote', 'set-url', 'origin', f.cwd);
                expect(await f.op('push')).toBe('report');
            }
            expect(await f.op('report')).toBe('blocked');
            expect(git(f.remote, 'rev-parse', 'refs/heads/main')).toBe(f.head);
        }
    });
    test('refuses ledger tampering without authorizing a write', async () => {
        const f = fixture();
        expect(await f.op('discover')).toBe('diagnose');
        const ledger = f.scope();
        ledger.remoteAuthorized = true;
        ledger.maxRetry = 98;
        writeFileSync(join(f.cwd, '.spur/run/fixture-fixgha-scope.json'), JSON.stringify(ledger));
        f.candidate({ classification: 'code', reason: 'repair', edits: [{ path: 'app.ts', afterContent: 'foreign' }] });
        expect(await f.op('repair')).toBe('report');
        expect(await f.op('report')).toBe('blocked');
        expect(readFileSync(join(f.cwd, 'app.ts'), 'utf8')).toContain('value = 1');
    });
    test('unknown runner operation fails closed', async () => {
        const runner = new FixghaPipelineActionRunner();
        expect(
            (await runner.execute({ operation: 'evil' }, { runId: 'bad', stateOrNodeId: 'bad', env: {}, vars: {} })).ok,
        ).toBe(false);
    });
});

test('actual source CLI host workflow continues from scratch proposal to local-only result', () => {
    const f = fixture(true);
    const root = join(import.meta.dir, '../../../..');
    const invoke = (...args: string[]) => {
        const p = Bun.spawnSync(['bun', join(root, 'apps/cli/src/index.ts'), ...args, '--json'], {
            cwd: f.cwd,
            env: {
                ...getEnvVars(),
                SPUR_GATE_LOCK_DIR: join(f.cwd, '.spur/gate.lock'),
                SPUR_GATE_LOCK_TIMEOUT_MS: '5000',
            },
            stdout: 'pipe',
            stderr: 'pipe',
        });
        return JSON.parse(p.stdout.toString());
    };
    const result = invoke(
        'workflow',
        'run',
        'fixgha-pipeline.yaml',
        '--run-id',
        'fixture',
        '--vars',
        JSON.stringify({ ...f.vars, executor: 'host' }),
    );
    expect(result.status).toBe('paused');
    expect(result.pause.workItem.state).toBe('diagnose');
    f.candidate({
        classification: 'code',
        reason: 'offline correction',
        edits: [{ path: 'app.ts', afterContent: 'export const value = 2;\n' }],
    });
    const stamp = new Date().toISOString();
    const path = '.spur/run/host-receipt.json';
    writeFileSync(
        join(f.cwd, path),
        JSON.stringify({
            runId: 'fixture',
            state: 'diagnose',
            executor: 'host',
            outcome: 'done',
            startedAt: stamp,
            finishedAt: stamp,
            files: ['.spur/run/fixture-fixgha-candidate.json'],
            reason: null,
        }),
    );
    const done = invoke('workflow', 'continue', 'fixture', '--yes', '--answer-text', path);
    expect(done.finalState).toBe('local-only');
    const report = readFileSync(join(f.cwd, '.spur/run/fixture-fixgha-report.md'), 'utf8');
    expect(report).toContain('Classification: code');
    expect(report).toContain('offline correction');
    expect(report).toContain('app.ts');
    expect(report).toContain(git(f.cwd, 'rev-parse', 'HEAD'));
    expect(f.scope().outcome).toBe('local-only');
    expect(git(f.remote, 'rev-parse', 'refs/heads/main')).toBe(f.head);
});

describe('D69 adoption preservation replay', () => {
    test('duplicate workflow display names keep separate expected identities', async () => {
        const f = fixture();
        const meta = JSON.parse(readFileSync(f.meta, 'utf8'));
        meta.workflows.push({ id: 11, name: 'CI', path: '.github/workflows/other.yml', state: 'active' });
        writeFileSync(f.meta, JSON.stringify(meta));
        const second = {
            ...f.run,
            databaseId: 2,
            workflowDatabaseId: 11,
            url: 'https://github.com/acme/demo/actions/runs/2',
        };
        writeFileSync(f.rows, JSON.stringify([f.run, second]));
        expect(await f.op('discover')).toBe('diagnose');
        expect(f.scope().expected.map((r: { workflowDatabaseId: number }) => r.workflowDatabaseId)).toEqual([10, 11]);
        f.candidate({
            classification: 'code',
            reason: 'repair',
            edits: [{ path: 'app.ts', afterContent: 'export const value = 2;\n' }],
        });
        expect(await f.op('repair')).toBe('gate');
        expect(await f.op('gate')).toBe('commit');
        expect(await f.op('commit')).toBe('push');
        expect(await f.op('push')).toBe('observe');
        const sha = git(f.cwd, 'rev-parse', 'HEAD');
        writeFileSync(
            f.rows,
            JSON.stringify([
                {
                    ...f.run,
                    databaseId: 3,
                    url: 'https://github.com/acme/demo/actions/runs/3',
                    headSha: sha,
                    conclusion: 'success',
                },
            ]),
        );
        expect(await f.op('observe')).toBe('report');
        expect(await f.op('report')).toBe('blocked');
    });
    test.each(['skipped', 'neutral', 'cancelled', 'pending', 'foreign-ref', 'foreign-repo'] as const)(
        'non-success remote identity %s cannot pass',
        async (mode) => {
            const f = fixture();
            expect(await f.op('discover')).toBe('diagnose');
            f.candidate({
                classification: 'code',
                reason: 'repair',
                edits: [{ path: 'app.ts', afterContent: 'export const value = 2;\n' }],
            });
            expect(await f.op('repair')).toBe('gate');
            expect(await f.op('gate')).toBe('commit');
            expect(await f.op('commit')).toBe('push');
            expect(await f.op('push')).toBe('observe');
            const sha = git(f.cwd, 'rev-parse', 'HEAD');
            const row = {
                ...f.run,
                databaseId: 2,
                url: 'https://github.com/acme/demo/actions/runs/2',
                headSha: sha,
                conclusion: String(mode),
                status: 'completed',
            };
            if (mode === 'pending') {
                row.status = 'queued';
                row.conclusion = '';
            }
            if (mode === 'foreign-ref') row.headBranch = 'other';
            if (mode === 'foreign-repo') row.url = 'https://github.com/foreign/demo/actions/runs/2';
            writeFileSync(f.rows, JSON.stringify([row]));
            expect(await f.op('observe')).toBe('report');
            expect(await f.op('report')).toBe('blocked');
        },
    );
    test('rejected push records intent and readback and is never replayed', async () => {
        const f = fixture();
        expect(await f.op('discover')).toBe('diagnose');
        f.candidate({
            classification: 'code',
            reason: 'repair',
            edits: [{ path: 'app.ts', afterContent: 'export const value = 2;\n' }],
        });
        expect(await f.op('repair')).toBe('gate');
        expect(await f.op('gate')).toBe('commit');
        expect(await f.op('commit')).toBe('push');
        const hook = join(f.remote, 'hooks/pre-receive');
        const calls = join(f.remote, 'push-attempts');
        writeFileSync(hook, `#!/bin/sh\nprintf 'attempt\\n' >> '${calls}'\nexit 1\n`, { mode: 0o755 });
        expect(await f.op('push')).toBe('report');
        expect(f.scope().reconciliation.intent).toBe('push');
        expect(f.scope().reconciliation.remote).toBe(f.head);
        expect(await f.op('push')).toBe('report');
        expect(await f.op('report')).toBe('blocked');
        expect(readFileSync(calls, 'utf8')).toBe('attempt\n');
        expect(git(f.remote, 'rev-parse', 'refs/heads/main')).toBe(f.head);
    });
    test('workflow scope authorization and step preservation are checked before mutation', async () => {
        for (const mode of ['unauthorized', 'weakened', 'valid'] as const) {
            const f = fixture(true);
            mkdirSync(join(f.cwd, '.github/workflows'), { recursive: true });
            const path = '.github/workflows/ci.yml';
            const original =
                'name: CI\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - name: Test\n        run: bun test\n';
            writeFileSync(join(f.cwd, path), original);
            git(f.cwd, 'add', path);
            git(f.cwd, 'commit', '-qm', 'add ci');
            git(f.cwd, 'push', '-q', 'origin', 'main');
            const head = git(f.cwd, 'rev-parse', 'HEAD');
            writeFileSync(f.rows, JSON.stringify([{ ...f.run, headSha: head }]));
            if (mode === 'unauthorized') f.setVars({ workflowEditsAuthorized: 'false' });
            expect(await f.op('discover')).toBe('diagnose');
            f.candidate({
                classification: 'workflow',
                reason: 'runner mismatch',
                edits: [
                    {
                        path,
                        afterContent:
                            mode === 'weakened'
                                ? 'name: CI\njobs: {}\n'
                                : original.replace('ubuntu-latest', 'ubuntu-24.04'),
                    },
                ],
            });
            expect(await f.op('repair')).toBe(mode === 'valid' ? 'gate' : 'report');
            if (mode === 'valid') {
                expect(await f.op('gate')).toBe('commit');
                expect(await f.op('commit')).toBe('report');
                expect(await f.op('report')).toBe('local-only');
            } else {
                expect(readFileSync(join(f.cwd, path), 'utf8')).toBe(original);
                expect(await f.op('report')).toBe('blocked');
            }
        }
    });
});

test('configured upstream alias is frozen and a proposed configured secret is refused', async () => {
    const f = fixture();
    git(f.cwd, 'remote', 'rename', 'origin', 'ci-upstream');
    expect(await f.op('discover')).toBe('diagnose');
    expect(f.scope().remoteName).toBe('ci-upstream');
    f.candidate({
        classification: 'code',
        reason: 'repair',
        edits: [{ path: 'app.ts', afterContent: 'export const value = 2;\n' }],
    });
    expect(await f.op('repair')).toBe('gate');
    expect(await f.op('gate')).toBe('commit');
    expect(await f.op('commit')).toBe('push');
    expect(await f.op('push')).toBe('observe');
    expect(git(f.remote, 'rev-parse', 'refs/heads/main')).toBe(git(f.cwd, 'rev-parse', 'HEAD'));
    const g = fixture();
    g.setVars({ FIXTURE_API_KEY: 'synthetic-secret-not-real' });
    expect(await g.op('discover')).toBe('diagnose');
    g.candidate({
        classification: 'code',
        reason: 'unsafe',
        edits: [{ path: 'app.ts', afterContent: 'export const value = "synthetic-secret-not-real";\n' }],
    });
    expect(await g.op('repair')).toBe('report');
    expect(await g.op('report')).toBe('blocked');
    expect(readFileSync(join(g.cwd, 'app.ts'), 'utf8')).toContain('value = 1');
});
