import { afterAll, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runGatePreflight } from './gate-preflight';

const roots: string[] = [];
afterAll(() => {
    for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function initFixtureRepo(): string {
    const root = mkdtempSync(join(tmpdir(), 'gate-preflight-'));
    roots.push(root);
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root });
    mkdirSync(join(root, 'apps/cli/tests'), { recursive: true });
    mkdirSync(join(root, '.spur'), { recursive: true });
    writeFileSync(join(root, 'README.md'), '# fixture\n');
    execFileSync('git', ['add', '.'], { cwd: root });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: root });
    return root;
}

describe('gate-preflight (task 1503)', () => {
    test('AC1: blocked worktree directory fails preflight by name', () => {
        const root = initFixtureRepo();
        // Replace .git/worktrees with a regular file so `git worktree add` fails.
        writeFileSync(join(root, '.git', 'worktrees'), 'blocked');
        const logs: string[] = [];
        const code = runGatePreflight({ cwd: root, log: (m) => logs.push(m) });
        expect(code).toBe(1);
        expect(logs.some((l) => l.startsWith('gate preflight: git worktree unavailable — '))).toBe(true);
    });

    test('AC2: healthy host passes and leaves no probe leftovers', () => {
        const root = initFixtureRepo();
        const logs: string[] = [];
        const code = runGatePreflight({ cwd: root, log: (m) => logs.push(m) });
        expect(code).toBe(0);
        expect(logs.some((l) => l.startsWith('gate preflight: ok (4 probes,'))).toBe(true);
        const worktrees = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: root, encoding: 'utf8' });
        expect(worktrees.match(/^worktree /gm)?.length ?? 0).toBe(1);
        expect(readdirSync(join(root, 'apps/cli/tests'))).toEqual([]);
        expect(readdirSync(join(root, '.spur'))).toEqual([]);
    });

    test('AC3: cleanup runs after a failed probe', () => {
        const root = initFixtureRepo();
        // Make .spur a regular file so `.spur write` fails while `git worktree` succeeds.
        rmSync(join(root, '.spur'), { recursive: true, force: true });
        writeFileSync(join(root, '.spur'), 'not-a-dir');
        const logs: string[] = [];
        const code = runGatePreflight({ cwd: root, log: (m) => logs.push(m) });
        expect(code).toBe(1);
        expect(logs.some((l) => l.startsWith('gate preflight: .spur write unavailable — '))).toBe(true);
        const worktrees = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: root, encoding: 'utf8' });
        expect(worktrees.match(/^worktree /gm)?.length ?? 0).toBe(1);
        expect(existsSync(join(root, 'apps/cli/tests'))).toBe(true);
        expect(readdirSync(join(root, 'apps/cli/tests'))).toEqual([]);
    });
});
