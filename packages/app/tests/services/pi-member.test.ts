import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { NodeProcessExecutor, type ProcessOptions } from '@gobing-ai/ts-runtime';
import { RolePropagatingProcessExecutor } from '../../src/services/agent-run-executor';
import { piMemberDriver } from '../../src/services/pi-member';

test('Pi member starts without shell until the bundled policy loads', async () => {
    const executor = new RolePropagatingProcessExecutor({ output: { mode: 'buffered' } }, () => {});
    executor.setSpecIdEnv('member-7');
    const run = NodeProcessExecutor.prototype.run;
    const calls: ProcessOptions[] = [];
    NodeProcessExecutor.prototype.run = async function (options) {
        calls.push(options);
        return run.call(this, { command: 'true' });
    };
    try {
        await executor.run({ command: 'pi', args: ['-p', 'task'] });
        await executor.run({ command: 'pi', args: ['--version'] });
        expect(calls[0]?.args?.slice(0, 3)).toEqual(['--tools', '-bash,-powershell', '--extension']);
        expect(existsSync(calls[0]?.args?.[3] ?? '')).toBe(true);
        expect(calls[1]?.args).toEqual(['--version']);
        executor.setSpecIdEnv(undefined);
        await executor.run({ command: 'pi', args: ['-p', 'ordinary'] });
        expect(calls[2]?.args).toEqual(['-p', 'ordinary']);
        executor.memberWorkflow = true;
        await executor.run({ command: '/bin/pi', args: ['-p', 'task'] });
        expect(calls[3]?.args).toEqual(calls[0]?.args);
    } finally {
        NodeProcessExecutor.prototype.run = run;
    }
});

test('warm RPC sessions load the same guard and keep the model and protocol', () => {
    const command = piMemberDriver().spawnArgv(
        { path: 'pi', version: '1' },
        { workspace: '/tmp', model: 'example', role: 'member' },
    );
    expect(command.args).toContain('--extension');
    expect(command.args).toContain('rpc');
    expect(command.args).toContain('example');
});
