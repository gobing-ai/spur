import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';

const CLI = join(import.meta.dir, '../../../src/index.ts');

/** A temp project directory; the hook-to-ledger path is proven in the sp plugin's agent-lifecycle test. */
function project(): string {
    const dir = mkdtempSync(join(tmpdir(), 'spur-agent-report-'));
    mkdirSync(join(dir, '.spur'));
    return dir;
}

describe('spur agent report (1701)', () => {
    test('a member working in a worktree lane reports into the main checkout database', async () => {
        const dir = project();
        const lane = `${dir}-lane`;
        const git = (...args: string[]) =>
            Bun.spawnSync(['git', '-c', 'user.name=rig', '-c', 'user.email=rig@example.com', ...args], { cwd: dir });
        const report = (cwd: string, state: string, seq: string) =>
            Bun.spawnSync(['bun', CLI, 'agent', 'report', '--state', state, '--seq', seq, '--json'], {
                cwd,
                env: { ...getEnvVars(), SPUR_SPEC_ID: 'proj-worker' } as Record<string, string>,
            });
        try {
            git('init', '-q');
            git('commit', '-q', '--allow-empty', '-m', 'rig');
            expect(git('worktree', 'add', '-q', lane).exitCode).toBe(0);
            expect(report(lane, 'blocked', '5').exitCode).toBe(0);
            // The main checkout already holds the lane's row, so an older sequence is stale there.
            expect(JSON.parse(report(dir, 'idle', '1').stdout.toString())).toMatchObject({
                accepted: false,
                observation: { state: 'blocked' },
            });
        } finally {
            rmSync(lane, { recursive: true, force: true });
            rmSync(dir, { recursive: true, force: true });
        }
    }, 40_000);

    test('an unusable report is refused with exit 2, never recorded', () => {
        const dir = project();
        const report = (member: string, state: string, seq: string) =>
            Bun.spawnSync(['bun', CLI, 'agent', 'report', '--state', state, '--seq', seq], {
                cwd: dir,
                env: { ...getEnvVars(), SPUR_SPEC_ID: member } as Record<string, string>,
            }).exitCode;
        try {
            expect(report('', 'idle', '1')).toBe(2);
            expect(report('proj-worker', 'napping', '1')).toBe(2);
            expect(report('proj-worker', 'idle', 'soon')).toBe(2);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }, 40_000);
});
