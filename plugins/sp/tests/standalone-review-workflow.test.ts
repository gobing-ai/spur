import { expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadSpurConfig } from '@gobing-ai/spur-config/loader';
import { main } from '../../../apps/cli/src/index';

const REPO_ROOT = join(import.meta.dir, '..', '..', '..');
const WORKFLOW = join(REPO_ROOT, 'config', 'workflows', 'standalone-review.yaml');
const MANIFEST_SCRIPT = join(REPO_ROOT, 'plugins', 'sp', 'scripts', 'standalone-review-manifest.ts');
const FIXTURE_BIN = join(import.meta.dir, 'fixtures', 'standalone-review-fake-bin');

function git(cwd: string, args: string[]): void {
    execFileSync('git', args, {
        cwd,
        stdio: 'pipe',
        env: {
            ...process.env,
            GIT_AUTHOR_NAME: 'Spur Test',
            GIT_AUTHOR_EMAIL: 'spur@example.test',
            GIT_COMMITTER_NAME: 'Spur Test',
            GIT_COMMITTER_EMAIL: 'spur@example.test',
        },
    });
}

test('standalone-review workflow completes and registers its manifest on a disposable repo', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'spur-standalone-review-workflow-'));
    try {
        writeFileSync(join(cwd, 'review-target.md'), 'fixture\n');
        git(cwd, ['init', '-q']);
        git(cwd, ['config', 'user.email', 'spur@example.test']);
        git(cwd, ['config', 'user.name', 'Spur Test']);
        git(cwd, ['add', 'review-target.md']);
        git(cwd, ['commit', '-q', '-m', 'fixture']);
        writeFileSync(
            join(cwd, '.spur-config.yaml'),
            [
                'version: "1"',
                'name: standalone-review-fixture',
                'tasks:',
                '  folders: {}',
                'features:',
                '  folders: {}',
                'agent:',
                '  default: standalone-fixture',
                '  executors:',
                '    - name: standalone-fixture',
                '      agent: claude',
                '      tier: standard',
                '      executionCapabilities:',
                '        version: 1',
                '        axes:',
                '          processSpawn:',
                '            state: available',
                '            provenance: operator-configured',
                '',
            ].join('\n'),
        );
        mkdirSync(join(cwd, '.spur'), { recursive: true });
        renameSync(join(cwd, '.spur-config.yaml'), join(cwd, '.spur', 'config.yaml'));
        const loaded = await loadSpurConfig(cwd);
        expect(loaded.agent?.executors?.map((entry) => entry.name)).toContain('standalone-fixture');

        const runId = 'standalone-review-e2e';
        const vars = JSON.stringify({
            __runId: runId,
            selector: '--scope review-target.md',
            targetsJson: '["review-target.md"]',
            targetPathsJson: '["review-target.md"]',
            focus: 'all',
            agent: 'standalone-fixture',
            manifestScript: MANIFEST_SCRIPT,
        });
        const messages: string[] = [];
        const errors: string[] = [];
        const previousPath = process.env.PATH;
        process.env.PATH = `${FIXTURE_BIN}:${previousPath ?? ''}`;
        let exitCode: number;
        try {
            exitCode = await main(
                ['workflow', 'run', '--run-id', runId, WORKFLOW, '--vars', vars, '--quiet', '--json'],
                {
                    cwd,
                    dbUrl: join(cwd, '.spur', 'spur.db'),
                    env: { ...process.env, SPUR_SKIP_GLOBAL_CONFIG: 'true' },
                    output: { write: (message) => messages.push(message), error: (message) => errors.push(message) },
                },
            );
        } finally {
            if (previousPath === undefined) delete process.env.PATH;
            else process.env.PATH = previousPath;
        }
        const output = `${messages.join('\n')}\n${errors.join('\n')}`;
        expect(exitCode, output).toBe(0);
        const summary = JSON.parse(messages.at(-1) ?? '{}') as {
            status?: string;
            finalState?: string;
        };
        expect(summary.status).toBe('done');
        expect(summary.finalState).toBe('done');

        const manifestPath = join(cwd, '.spur', 'run', 'reviews', `${runId}.json`);
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
            status: string;
            runId: string;
            reviewId: string;
            targetPaths: string[];
            targetDigest: string;
        };
        expect(manifest).toMatchObject({
            status: 'complete',
            runId,
            reviewId: runId,
            targetPaths: ['review-target.md'],
        });
        expect(manifest.targetDigest).toMatch(/^git:[0-9a-f]{40}$/);
    } finally {
        rmSync(cwd, { recursive: true, force: true });
    }
}, 120_000);
