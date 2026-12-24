import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { main } from '../../../src';

/** A temp project directory; the hook-to-ledger path is proven in the sp plugin's agent-lifecycle test. */
function project(): string {
    const dir = mkdtempSync(join(tmpdir(), 'spur-agent-report-'));
    mkdirSync(join(dir, '.spur'));
    return dir;
}

/** Run the verb in-process as `member`, with `cwd` as the member's checkout. */
async function report(cwd: string, member: string, state: string, seq: string, ...flags: string[]) {
    const out: string[] = [];
    const code = await main(['agent', 'report', '--state', state, '--seq', seq, ...flags], {
        cwd,
        env: { ...getEnvVars(), SPUR_SPEC_ID: member },
        output: { write: (m) => out.push(m), error: (m) => out.push(m) },
    });
    return { code, text: out.join('\n') };
}

describe('spur agent report (1701)', () => {
    test('a member working in a worktree lane reports into the main checkout database', async () => {
        const dir = project();
        const lane = `${dir}-lane`;
        const git = (...args: string[]) =>
            Bun.spawnSync(['git', '-c', 'user.name=rig', '-c', 'user.email=rig@example.com', ...args], { cwd: dir });
        try {
            git('init', '-q');
            git('commit', '-q', '--allow-empty', '-m', 'rig');
            expect(git('worktree', 'add', '-q', lane).exitCode).toBe(0);
            expect(await report(lane, 'proj-worker', 'blocked', '5')).toEqual({
                code: 0,
                text: 'agent proj-worker: blocked',
            });
            // The main checkout already holds the lane's row, so an older sequence is stale there.
            const stale = await report(dir, 'proj-worker', 'idle', '1', '--json');
            expect(JSON.parse(stale.text)).toMatchObject({ accepted: false, observation: { state: 'blocked' } });
            expect((await report(dir, 'proj-worker', 'idle', '1')).text).toContain('ignored stale report');
        } finally {
            rmSync(lane, { recursive: true, force: true });
            rmSync(dir, { recursive: true, force: true });
        }
    }, 40_000);

    test('an unusable report is refused with exit 2, never recorded', async () => {
        const dir = project();
        try {
            expect(await report(dir, '', 'idle', '1')).toMatchObject({
                code: 2,
                text: expect.stringContaining('SPUR_SPEC_ID'),
            });
            expect((await report(dir, 'proj-worker', 'napping', '1')).code).toBe(2);
            const json = await report(dir, 'proj-worker', 'idle', 'soon', '--json');
            expect(json.code).toBe(2);
            expect(json.text).toContain('--seq must be a number');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }, 40_000);
});
