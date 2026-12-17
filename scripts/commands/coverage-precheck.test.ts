import { afterAll, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { runCoveragePrecheck } from './coverage-precheck';

const roots: string[] = [];
afterAll(() => {
    for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function initFixtureRepo(): { root: string; baseTree: string } {
    const root = mkdtempSync(join(tmpdir(), 'cov-precheck-'));
    roots.push(root);
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root });

    writeFileSync(
        join(root, 'package.json'),
        JSON.stringify({ name: 'fixture', private: true, workspaces: ['packages/a'] }),
    );
    writeFileSync(
        join(root, 'bunfig.toml'),
        '[test]\ncoverage = true\ncoverageThreshold = { lines = 0.9, functions = 0.9 }\n',
    );
    mkdirSync(join(root, 'packages/a/src'), { recursive: true });
    mkdirSync(join(root, 'packages/a/tests'), { recursive: true });
    writeFileSync(join(root, 'packages/a/package.json'), JSON.stringify({ name: '@fixture/a' }));
    writeFileSync(
        join(root, 'packages/a/src/math.ts'),
        'export function add(a: number, b: number) { return a + b; }\n',
    );
    writeFileSync(
        join(root, 'packages/a/tests/math.test.ts'),
        "import { expect, test } from 'bun:test';\nimport { add } from '../src/math';\ntest('add', () => expect(add(1, 2)).toBe(3));\n",
    );
    execFileSync('git', ['add', '.'], { cwd: root });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: root });
    const baseTree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: root, encoding: 'utf8' }).trim();
    return { root, baseTree };
}

describe('coverage-precheck (task 1501)', () => {
    test('AC3: no certified base skips cleanly', async () => {
        const { root } = initFixtureRepo();
        const logs: string[] = [];
        const code = await runCoveragePrecheck({ cwd: root, mode: 'fail', log: (m) => logs.push(m) });
        expect(code).toBe(0);
        expect(logs.some((l) => l.startsWith('coverage pre-pass: skipped ('))).toBe(true);
    });

    test('AC1 & AC2: shortfall fails fast in fail mode and exits 0 in advisory mode', async () => {
        const { root, baseTree } = initFixtureRepo();
        mkdirSync(join(root, '.coverage'), { recursive: true });
        writeFileSync(
            join(root, '.coverage/coverage-certification.json'),
            JSON.stringify({ schemaVersion: 1, status: 'certified', gitTreeSha: baseTree }),
        );
        // Drop function coverage below 90% by adding an untested exported function.
        writeFileSync(
            join(root, 'packages/a/src/math.ts'),
            'export function add(a: number, b: number) { return a + b; }\nexport function unused(x: number) { return x * 2; }\n',
        );

        // Verify shortfall detection holds even when FORCE_COLOR=1 is inherited from a TTY/parallel runner.
        const prevForceColor = getEnvVar('FORCE_COLOR');
        setEnvVar('FORCE_COLOR', '1');
        try {
            const failLogs: string[] = [];
            const failCode = await runCoveragePrecheck({ cwd: root, mode: 'fail', log: (m) => failLogs.push(m) });
            expect(failCode).toBe(1);
            expect(failLogs.some((l) => l.includes('quality gate: coverage shortfall') && l.includes('math.ts'))).toBe(
                true,
            );
        } finally {
            if (prevForceColor === undefined) removeEnvVar('FORCE_COLOR');
            else setEnvVar('FORCE_COLOR', prevForceColor);
        }

        const advLogs: string[] = [];
        const advCode = await runCoveragePrecheck({ cwd: root, mode: 'advisory', log: (m) => advLogs.push(m) });
        expect(advCode).toBe(0);
        expect(advLogs.some((l) => l.includes('quality gate: coverage shortfall') && l.includes('math.ts'))).toBe(true);
    });

    test('AC4: bunfig.toml coverage settings are unchanged vs HEAD', () => {
        const repoRoot = join(import.meta.dir, '../..');
        const current = readFileSync(join(repoRoot, 'bunfig.toml'), 'utf8');
        expect(current).toContain('coverageThreshold = { lines = 0.9, functions = 0.9 }');
        expect(current).toContain('coverageReporter = ["text", "lcov"]');
        expect(current).toContain('coveragePathIgnorePatterns = [');
    });
});
