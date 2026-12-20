import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseDogfoodFlags, runDogfoodRunCli } from '../../../src/services/dogfood';

/** 1639 — hidden `spur agent dogfood-run` argv/route contract (one logical command per YAML shell). */
describe('dogfood-run CLI transport', () => {
    test('parseDogfoodFlags — values, =form, switches and missing value', () => {
        expect(parseDogfoodFlags(['--action', 'preflight', '--run=run-1', '--executor', 'host'])).toEqual({
            flags: { action: 'preflight', run: 'run-1', executor: 'host' },
            error: null,
        });
        expect(parseDogfoodFlags(['--json'], ['json']).flags).toEqual({ json: true });
        expect(parseDogfoodFlags(['--action']).error).toBe('missing value for --action');
    });

    test('preflight routes plan for a permitted testee and writes admission + route files', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-dogfood-cli-'));
        try {
            mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
            const out = await runDogfoodRunCli(
                [
                    '--action',
                    'preflight',
                    '--run',
                    'r1',
                    '--testee',
                    '/sp:dev-verify 0001 --auto',
                    '--max-retry',
                    '',
                    '--executor',
                    'host',
                ],
                { cwd: dir },
            );
            expect(out.exitCode).toBe(0);
            expect(readFileSync(join(dir, '.spur/run/r1-dogfood-preflight-route.txt'), 'utf8').trim()).toBe('plan');
            const admission = JSON.parse(
                readFileSync(join(dir, '.spur/run/r1-dogfood-preflight-admission.json'), 'utf8'),
            );
            expect(admission.refuse).toBe(false);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('preflight routes aborted on refusal and blocked on non-host / bad retry', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-dogfood-cli-'));
        try {
            mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
            await runDogfoodRunCli(
                [
                    '--action',
                    'preflight',
                    '--run',
                    'r-ref',
                    '--testee',
                    '/sp:dev-run 0001',
                    '--max-retry',
                    '',
                    '--executor',
                    'host',
                ],
                { cwd: dir },
            );
            expect(readFileSync(join(dir, '.spur/run/r-ref-dogfood-preflight-route.txt'), 'utf8').trim()).toBe(
                'aborted',
            );
            await runDogfoodRunCli(
                [
                    '--action',
                    'preflight',
                    '--run',
                    'r-nonhost',
                    '--testee',
                    '/sp:dev-verify 0001',
                    '--max-retry',
                    '',
                    '--executor',
                    'subprocess',
                ],
                { cwd: dir },
            );
            expect(readFileSync(join(dir, '.spur/run/r-nonhost-dogfood-preflight-route.txt'), 'utf8').trim()).toBe(
                'blocked',
            );
            await runDogfoodRunCli(
                [
                    '--action',
                    'preflight',
                    '--run',
                    'r-bad',
                    '--testee',
                    '/sp:dev-verify 0001',
                    '--max-retry',
                    '-2',
                    '--executor',
                    'host',
                ],
                { cwd: dir },
            );
            expect(readFileSync(join(dir, '.spur/run/r-bad-dogfood-preflight-route.txt'), 'utf8').trim()).toBe(
                'blocked',
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('plan without preflight admission routes blocked; unknown action is a usage error', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-dogfood-cli-'));
        try {
            mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
            const blocked = await runDogfoodRunCli(
                ['--action', 'plan', '--run', 'r-plan', '--testee', '/sp:dev-verify 1', '--max-retry', ''],
                { cwd: dir },
            );
            expect(blocked.exitCode).toBe(0);
            expect(readFileSync(join(dir, '.spur/run/r-plan-dogfood-plan-route.txt'), 'utf8').trim()).toBe('blocked');
            const unknown = await runDogfoodRunCli(['--action', 'nope', '--run', 'r1'], { cwd: dir });
            expect(unknown.exitCode).toBe(1);
            expect(unknown.stderr).toContain('Usage:');
            const missing = await runDogfoodRunCli(['--action', 'select'], { cwd: dir });
            expect(missing.exitCode).toBe(1);
            // settle with an invalid outcome never writes an attempt receipt
            writeFileSync(join(dir, '.spur/run/marker'), 'x');
            const badSettle = await runDogfoodRunCli(['--action', 'settle', '--run', 'r1', '--outcome', 'maybe'], {
                cwd: dir,
            });
            expect(badSettle.exitCode).toBe(0);
            expect(JSON.parse(badSettle.stdout).ok).toBe(false);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

function tempGitRepo(): { dir: string; dispose: () => void } {
    const dir = mkdtempSync(join(tmpdir(), 'spur-dogfood-runner-'));
    writeFileSync(join(dir, '.gitignore'), '.spur/\n');
    writeFileSync(join(dir, 'a.txt'), 'one\n');
    const git = (args: string[]) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
    git(['init', '-q']);
    git(['config', 'user.email', 't@t']);
    git(['config', 'user.name', 't']);
    git(['add', '.gitignore', 'a.txt']);
    git(['commit', '-m', 'init']);
    mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
    return { dir, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

describe('dogfood-run CLI transport — full action cycles against a real temp git repo', () => {
    const readRoute = (dir: string, run: string, state: string) =>
        readFileSync(join(dir, `.spur/run/${run}-dogfood-${state}-route.txt`), 'utf8').trim();

    test('healthy chain-follow cycle, proof-window routes and variable files', async () => {
        const repo = tempGitRepo();
        try {
            const act = (argv: string[]) => runDogfoodRunCli(argv, { cwd: repo.dir });
            const run = 'r-cli-1';
            const pre = await act([
                '--action',
                'preflight',
                '--run',
                run,
                '--testee',
                '/sp:dev-verify 0001 --next',
                '--max-retry',
                '0',
                '--executor',
                'host',
            ]);
            expect(pre.exitCode).toBe(0);
            expect(readRoute(repo.dir, run, 'preflight')).toBe('plan');
            await act([
                '--action',
                'plan',
                '--run',
                run,
                '--testee',
                '/sp:dev-verify 0001 --next',
                '--max-retry',
                '0',
                '--agent',
                '',
                '--chain-follow',
                'true',
                '--full',
                'false',
                '--task',
                'false',
                '--date',
                '2026-12-20',
            ]);
            expect(readRoute(repo.dir, run, 'plan')).toBe('select');
            await act(['--action', 'select', '--run', run]);
            expect(readRoute(repo.dir, run, 'select')).toBe('execute');
            expect(readFileSync(join(repo.dir, `.spur/run/${run}-dogfood-select-stepId.txt`), 'utf8').trim()).toBe(
                's1',
            );
            expect(readFileSync(join(repo.dir, `.spur/run/${run}-dogfood-select-attemptId.txt`), 'utf8').trim()).toBe(
                's1-a1',
            );
            expect(readFileSync(join(repo.dir, `.spur/run/${run}-dogfood-select-attempt.txt`), 'utf8').trim()).toBe(
                '1',
            );
            writeFileSync(join(repo.dir, 'a.txt'), 'changed\n');
            const settle = await act([
                '--action',
                'settle',
                '--run',
                run,
                '--outcome',
                'done',
                '--reason',
                'ok',
                '--log',
                '.spur/run/x.log',
            ]);
            expect(settle.exitCode).toBe(0);
            expect(JSON.parse(settle.stdout).delta).toContain('a.txt');
            await act(['--action', 'decide', '--run', run]);
            expect(readRoute(repo.dir, run, 'diagnose')).toBe('monitor');
            await act(['--action', 'monitor', '--run', run]);
            expect(readRoute(repo.dir, run, 'monitor')).toBe('next');
            await act(['--action', 'next', '--run', run]);
            expect(readRoute(repo.dir, run, 'next')).toBe('finalize');
            await act(['--action', 'finalize', '--run', run]);
            expect(readRoute(repo.dir, run, 'finalize')).toBe('publish');
            await act([
                '--action',
                'publish',
                '--run',
                run,
                '--proof-window',
                'closed',
                '--task-sink',
                'false',
                '--spur-bin',
                'spur',
            ]);
            expect(readRoute(repo.dir, run, 'publish')).toBe('done');
            await act(['--action', 'publish', '--run', run, '--proof-window', 'open']);
            expect(readRoute(repo.dir, run, 'publish')).toBe('aborted');
            await act(['--action', 'publish', '--run', run, '--proof-window', 'weird']);
            expect(readRoute(repo.dir, run, 'publish')).toBe('aborted');
        } finally {
            repo.dispose();
        }
    }, 30_000);

    test('bounded repair cycle: failed -> repair -> select -> pass(FIXED) -> finalize/publish', async () => {
        const repo = tempGitRepo();
        try {
            const act = (argv: string[]) => runDogfoodRunCli(argv, { cwd: repo.dir });
            const run = 'r-cli-2';
            await act([
                '--action',
                'preflight',
                '--run',
                run,
                '--testee',
                '/sp:dev-verify 0001',
                '--max-retry',
                '1',
                '--executor',
                'host',
            ]);
            await act([
                '--action',
                'plan',
                '--run',
                run,
                '--testee',
                '/sp:dev-verify 0001',
                '--max-retry',
                '1',
                '--date',
                '2026-12-20',
            ]);
            await act(['--action', 'select', '--run', run]);
            await act(['--action', 'settle', '--run', run, '--outcome', 'failed', '--reason', 'flaky step']);
            await act(['--action', 'decide', '--run', run]);
            expect(readRoute(repo.dir, run, 'diagnose')).toBe('repair');
            await act(['--action', 'repair-start', '--run', run]);
            expect(readFileSync(join(repo.dir, `.spur/run/${run}-dogfood-repair-attemptId.txt`), 'utf8').trim()).toBe(
                's1-repair-1',
            );
            writeFileSync(join(repo.dir, 'a.txt'), 'driver repair change\n');
            await act(['--action', 'settle', '--run', run, '--outcome', 'done']);
            await act(['--action', 'repair-result', '--run', run]);
            await act(['--action', 'select', '--run', run]);
            await act(['--action', 'settle', '--run', run, '--outcome', 'done']);
            await act(['--action', 'decide', '--run', run]);
            expect(readRoute(repo.dir, run, 'diagnose')).toBe('monitor');
            await act(['--action', 'monitor', '--run', run]);
            await act(['--action', 'next', '--run', run]);
            await act(['--action', 'finalize', '--run', run]);
            await act(['--action', 'publish', '--run', run, '--proof-window', 'closed']);
            expect(readRoute(repo.dir, run, 'publish')).toBe('done');
            expect(readFileSync(join(repo.dir, 'docs/dogfood/2026-12-20-sp-dev-verify-dogfood.md'), 'utf8')).toContain(
                'FIXED',
            );
        } finally {
            repo.dispose();
        }
    }, 30_000);

    test('every action routes safely when the frozen plan is missing', async () => {
        const repo = tempGitRepo();
        try {
            const act = (argv: string[]) => runDogfoodRunCli(argv, { cwd: repo.dir });
            const run = 'r-missing';
            await act(['--action', 'select', '--run', run]);
            expect(readRoute(repo.dir, run, 'select')).toBe('blocked');
            await act(['--action', 'decide', '--run', run]);
            expect(readRoute(repo.dir, run, 'diagnose')).toBe('monitor');
            await act(['--action', 'repair-start', '--run', run]);
            await act(['--action', 'repair-result', '--run', run]);
            expect(readRoute(repo.dir, run, 'repair')).toBe('monitor');
            await act(['--action', 'monitor', '--run', run]);
            expect(readRoute(repo.dir, run, 'monitor')).toBe('next');
            await act(['--action', 'next', '--run', run]);
            expect(readRoute(repo.dir, run, 'next')).toBe('finalize');
            await act(['--action', 'finalize', '--run', run]);
            expect(readRoute(repo.dir, run, 'finalize')).toBe('aborted');
            await act(['--action', 'publish', '--run', run, '--proof-window', 'closed']);
            expect(readRoute(repo.dir, run, 'publish')).toBe('aborted');
            const noMarker = await act(['--action', 'settle', '--run', run, '--outcome', 'done']);
            expect(noMarker.exitCode).toBe(1);
            await act([
                '--action',
                'preflight',
                '--run',
                run,
                '--testee',
                'true',
                '--max-retry',
                '0',
                '--executor',
                'auto',
            ]);
            expect(readRoute(repo.dir, run, 'preflight')).toBe('blocked');
            await act([
                '--action',
                'preflight',
                '--run',
                run,
                '--testee',
                '  ',
                '--max-retry',
                '0',
                '--executor',
                'host',
            ]);
            expect(readRoute(repo.dir, run, 'preflight')).toBe('blocked');
        } finally {
            repo.dispose();
        }
    });
});
