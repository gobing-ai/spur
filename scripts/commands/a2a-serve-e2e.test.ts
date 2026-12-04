import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertArtifactPresent, assertReplayCounts, runA2aServeE2e, validateRealAgentPrereqs } from './a2a-serve-e2e';

const tempDirs: string[] = [];
let logSpy: ReturnType<typeof spyOn> | undefined;
let errSpy: ReturnType<typeof spyOn> | undefined;

beforeEach(() => {
    logSpy = spyOn(console, 'log').mockImplementation(() => {});
    errSpy = spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    logSpy?.mockRestore();
    errSpy?.mockRestore();
    for (const dir of tempDirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true });
    }
});

function makeOutDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'spur-a2a-e2e-test-'));
    tempDirs.push(dir);
    return dir;
}

describe('a2a-serve-e2e failure and safety contracts (1515)', () => {
    test('rejects unsupported or missing executor with exit 2 and never falls back to stub', async () => {
        const outDir = makeOutDir();
        const exitCode = await runA2aServeE2e(['--real-agent', 'nonexistent-agent', '--out-dir', outDir], {
            runCmd: async (cmd) => {
                if (cmd[0] === 'a2a' && cmd[1] === '--version') return { code: 0, out: 'a2a version 0.4.0' };
                return { code: 127, out: 'not found' };
            },
        });
        expect(exitCode).toBe(2);
        expect(existsSync(join(outDir, 'a2a-serve-e2e-receipt.json'))).toBe(false);
    });

    test('exits 2 when a2a CLI prerequisite is missing in real-agent mode', async () => {
        const outDir = makeOutDir();
        const check = await validateRealAgentPrereqs('codex', async (cmd) => {
            if (cmd[0] === 'a2a') return { code: 127, out: 'command not found' };
            return { code: 0, out: 'ok' };
        });
        expect(check.ok).toBe(false);
        expect(check.reason).toContain('a2a');
        const exitCode = await runA2aServeE2e(['--real-agent', 'codex', '--out-dir', outDir], {
            runCmd: async (cmd) => {
                if (cmd[0] === 'a2a') return { code: 127, out: 'command not found' };
                return { code: 0, out: 'ok' };
            },
        });
        expect(exitCode).toBe(2);
    });

    test('exits 2 when target executor binary is missing on PATH', async () => {
        const outDir = makeOutDir();
        const exitCode = await runA2aServeE2e(['--real-agent', 'codex', '--out-dir', outDir], {
            runCmd: async (cmd) => {
                if (cmd[0] === 'a2a') return { code: 0, out: 'a2a version 0.4.0' };
                if (cmd[0] === 'codex') return { code: 127, out: 'codex: not found' };
                return { code: 0, out: '1.4.3' };
            },
        });
        expect(exitCode).toBe(2);
    });

    test('detects duplicate invocation when DB request or execution count exceeds 1', () => {
        expect(() => assertReplayCounts({ requestCount: 1, runCount: 1, taskId: 't1', replayId: 't1' })).not.toThrow();
        expect(() => assertReplayCounts({ requestCount: 2, runCount: 1, taskId: 't1', replayId: 't1' })).toThrow(
            /requestCount=2/,
        );
        expect(() => assertReplayCounts({ requestCount: 1, runCount: 2, taskId: 't1', replayId: 't1' })).toThrow(
            /runCount=2/,
        );
        expect(() => assertReplayCounts({ requestCount: 1, runCount: 1, taskId: 't1', replayId: 't2' })).toThrow(
            /replayId/,
        );
    });

    test('rejects completed task with missing or empty artifact', () => {
        expect(assertArtifactPresent({ status: { state: 'TASK_STATE_COMPLETED' }, artifacts: [] })).toBeNull();
        expect(
            assertArtifactPresent({
                status: { state: 'TASK_STATE_COMPLETED' },
                artifacts: [{ parts: [{ text: '   ' }] }],
            }),
        ).toBeNull();
        expect(
            assertArtifactPresent({
                status: { state: 'TASK_STATE_COMPLETED' },
                artifacts: [{ parts: [{ text: 'G81_A2A_OK' }] }],
            }),
        ).toBe('G81_A2A_OK');
    });

    test('preserves partial scratch on real-agent failure and cleans up owned processes', async () => {
        const outDir = makeOutDir();
        let killedServe = false;
        let stoppedLoop = false;
        let preservedPath = '';

        const exitCode = await runA2aServeE2e(['--real-agent', 'codex', '--out-dir', outDir], {
            runCmd: async (cmd) => {
                if (cmd[0] === 'a2a' && cmd[1] === '--version') return { code: 0, out: 'a2a version 0.4.0' };
                if (cmd[0] === 'codex' && cmd[1] === '--version') return { code: 0, out: 'codex-cli 0.173.0' };
                if (cmd[0] === 'bun' && cmd[1] === '--version') return { code: 0, out: '1.4.3' };
                if (cmd[0] === 'git') return { code: 0, out: 'deadbeef' };
                if (cmd[0] === 'a2a' && cmd.includes('card')) {
                    return { code: 1, out: 'simulated card failure' };
                }
                return { code: 1, out: 'unexpected' };
            },
            startServeFn: () =>
                ({
                    kill: () => {
                        killedServe = true;
                    },
                    exited: Promise.resolve(0),
                }) as unknown as ReturnType<typeof Bun.spawn>,
            waitForHealthFn: async () => true,
            startMemberLoopFn: async (opts) => {
                preservedPath = opts.scratchDir;
                return {
                    stop: async () => {
                        stoppedLoop = true;
                    },
                    waitForDrainPass: async () => undefined,
                    pauseClaimGate: () => undefined,
                    releaseClaimGate: () => undefined,
                };
            },
        });

        expect(exitCode).toBe(1);
        expect(killedServe).toBe(true);
        expect(stoppedLoop).toBe(true);
        expect(preservedPath).not.toBe('');
        expect(existsSync(preservedPath)).toBe(true);
        tempDirs.push(preservedPath);

        const receiptPath = join(outDir, 'g81-real-agent-a2a-receipt.json');
        expect(existsSync(receiptPath)).toBe(true);
        const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as {
            failed: number;
            scratch: string;
            steps: Array<{ step: string; status: string }>;
        };
        expect(receipt.failed).toBeGreaterThan(0);
        expect(receipt.scratch).toBe(preservedPath);
    });
});
