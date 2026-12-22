import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = join(import.meta.dir, '..', 'scripts', 'standalone-review-manifest.ts');
let cwd = '';
let outside = '';

function run(args: string[]) {
    return Bun.spawnSync([process.execPath, SCRIPT, ...args], { cwd, stdout: 'pipe', stderr: 'pipe' });
}

function git(args: string[]) {
    const result = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' });
    if (result.exitCode !== 0) throw new Error(result.stderr.toString());
}

beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), 'spur-standalone-review-'));
    writeFileSync(join(cwd, 'review-target.md'), 'initial\n');
    git(['init', '-q']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Spur Test']);
    git(['add', 'review-target.md']);
    git(['commit', '-q', '-m', 'fixture']);
});

afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
    if (outside) rmSync(outside, { recursive: true, force: true });
    outside = '';
});

test('standalone review manifest captures and rejects target drift', async () => {
    expect(
        run([
            'prepare',
            '--run-id',
            'review-1',
            '--selector',
            '--scope review-target.md',
            '--focus',
            'all',
            '--targets-json',
            '["review-target.md"]',
            '--target-paths-json',
            '["review-target.md"]',
        ]).exitCode,
    ).toBe(0);
    const manifestPath = join(cwd, '.spur', 'run', 'reviews', 'review-1.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
        targetDigest: string;
    };
    expect(manifest.targetDigest).toMatch(/^git:[0-9a-f]{40}$/);
    writeFileSync(
        join(cwd, '.spur', 'run', 'review-1-standalone-review-result.json'),
        JSON.stringify({
            schemaVersion: 'standalone-review-result/v1',
            runId: 'review-1',
            targetDigest: manifest.targetDigest,
            status: 'complete',
            findings: [],
            evidenceRefs: [],
            checks: ['fixture'],
        }),
    );
    expect(
        run(['finalize', '--run-id', 'review-1', '--result-path', '.spur/run/review-1-standalone-review-result.json'])
            .exitCode,
    ).toBe(0);
    expect(JSON.parse(readFileSync(manifestPath, 'utf8')).status).toBe('complete');

    writeFileSync(join(cwd, 'review-target.md'), 'changed\n');
    expect(
        run(['finalize', '--run-id', 'review-1', '--result-path', '.spur/run/review-1-standalone-review-result.json'])
            .exitCode,
    ).toBe(0);
    const stale = JSON.parse(readFileSync(manifestPath, 'utf8')) as { status: string; reason: string };
    expect(stale.status).toBe('stale');
    expect(stale.reason).toContain('target digest');
});

test('standalone review manifest fails closed for traversal targets', () => {
    expect(
        run([
            'prepare',
            '--run-id',
            'review-2',
            '--targets-json',
            '["../outside"]',
            '--target-paths-json',
            '["../outside"]',
        ]).exitCode,
    ).toBe(0);
    const manifest = JSON.parse(readFileSync(join(cwd, '.spur', 'run', 'reviews', 'review-2.json'), 'utf8')) as {
        status: string;
        reason: string;
    };
    expect(manifest.status).toBe('incomplete');
    expect(manifest.reason).toContain('root-relative');
});

test('standalone review manifest rejects symlink-resolved targets outside the workspace', () => {
    outside = mkdtempSync(join(tmpdir(), 'spur-standalone-review-outside-'));
    writeFileSync(join(outside, 'outside.md'), 'outside\n');
    symlinkSync(outside, join(cwd, 'linked'), 'dir');
    expect(
        run([
            'prepare',
            '--run-id',
            'review-3',
            '--targets-json',
            '["linked/outside.md"]',
            '--target-paths-json',
            '["linked/outside.md"]',
        ]).exitCode,
    ).toBe(0);
    const manifest = JSON.parse(readFileSync(join(cwd, '.spur', 'run', 'reviews', 'review-3.json'), 'utf8')) as {
        status: string;
        reason: string;
    };
    expect(manifest.status).toBe('incomplete');
    expect(manifest.reason).toContain('outside the workspace');
});
