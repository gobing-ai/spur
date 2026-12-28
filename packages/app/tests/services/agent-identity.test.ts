import { afterAll, afterEach, expect, mock, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeProcessExecutor, type ProcessOptions, type ProcessResult } from '@gobing-ai/ts-runtime';
import { type AgentRunDeps, AgentService } from '../../src/index';

// A run writes `.spur/` under its cwd; a shared `/tmp/.spur` makes later runs treat `/tmp` as a project.
const TEST_CWD = mkdtempSync(join(tmpdir(), 'spur-test-cwd-'));
afterAll(() => rmSync(TEST_CWD, { recursive: true, force: true }));

// Moved unchanged from agent-run-executor.test.ts: the regression was red before the identity facade.
const originalRun = NodeProcessExecutor.prototype.run;
afterEach(() => {
    NodeProcessExecutor.prototype.run = originalRun;
});

function resolutionDeps(): AgentRunDeps {
    const probe = { name: 'pi', installed: true, version: '1.0.0', channels: [], error: null };
    return {
        detector: { detectOne: mock(() => Promise.resolve(probe)) } as unknown as AgentRunDeps['detector'],
        doctorRunner: {
            runOne: mock(() =>
                Promise.resolve({
                    agent: 'pi',
                    installed: true,
                    version: '1.0.0',
                    authenticated: 'authenticated',
                    usable: true,
                    tier: 1,
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['doctorRunner'],
    };
}

function stubSpawn(behave: (options: ProcessOptions) => Promise<ProcessResult>): ProcessOptions[] {
    const seen: ProcessOptions[] = [];
    NodeProcessExecutor.prototype.run = async (options: ProcessOptions) => {
        seen.push(options);
        return behave(options);
    };
    return seen;
}

function ok(options: ProcessOptions, stdout = ''): ProcessResult {
    return { command: options.command, args: options.args ?? [], exitCode: 0, stdout, stderr: '', durationMs: 1 };
}

test('cold SDK dispatch preserves identity facts without the retired message surface', async () => {
    const seen = stubSpawn(async (options) => ok(options, 'done'));
    const service = new AgentService({ cwd: TEST_CWD, env: {}, output: { write: () => {}, error: () => {} } });
    const result = await service.runTraced(
        'work',
        { agent: 'pi', task: '0001', purpose: 'coding', 'system-prompt': 'Use the existing checks.' },
        resolutionDeps(),
        { heartbeatMs: 0 },
    );
    expect(result.exitCode).toBe(0);
    expect(seen).toHaveLength(1);
    const command = seen[0]?.args?.join(' ') ?? '';
    expect(command).toContain('Your current task: #0001.');
    expect(command).toContain('Your purpose: coding.');
    expect(command).toContain('Use the existing checks.');
    expect(command).not.toContain('spur message');
});
