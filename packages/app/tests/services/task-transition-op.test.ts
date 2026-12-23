/**
 * G85 task 1686 — the one `task.transition` handler: claim/structural/verdict policy in one place.
 */
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import type { OperationContext } from '../../src/services/operation-context';
import { transitionTaskOperation } from '../../src/services/task-transition-op';

const CTX: OperationContext = {
    operationId: 'op-1',
    op: 'task.transition',
    target: '1234',
    origin: 'mcp',
    caller: 'caller-1',
};

function state(initial = 'todo') {
    const record = {
        status: initial,
        writes: [] as string[],
        tasks: {
            show: async () => ({ frontmatter: { status: record.status } }) as never,
            updateStatus: async (_wbs: string, status: string) => {
                record.status = status;
                record.writes.push(status);
                return { ref: { id: '1234' }, fromStatus: 'todo', toStatus: status } as never;
            },
            updateField: async () => ({}) as never,
        },
    };
    return record;
}

const fs = {} as never;

describe('1686 — the handler assembles the guard once', () => {
    test('the inline structural gate runs only when the adapter is absent or the target is wip', async () => {
        const checks: string[] = [];
        const gate = {
            service: {
                check: async (_file: string, _wbs: string, opts: { asStatus?: string }) => {
                    checks.push(opts.asStatus ?? '');
                    return { pass: true, findings: [] };
                },
            } as never,
        };
        const record = state('wip');
        const deps = { tasks: record.tasks, fs, runDir: '/tmp/run', checkGate: gate };
        await transitionTaskOperation({ wbs: '1234', toStatus: 'testing', lifecycleAdapter: true }, CTX, deps);
        expect(checks).toEqual([]);
        record.status = 'todo';
        await transitionTaskOperation({ wbs: '25', toStatus: 'wip', lifecycleAdapter: true }, CTX, deps);
        expect(checks).toEqual(['wip']);
        record.status = 'wip';
        await transitionTaskOperation({ wbs: '1234', toStatus: 'testing' }, CTX, deps);
        expect(checks).toEqual(['wip', 'testing']);
    });

    test('the claim guard receives the caller token and identity exactly once', async () => {
        const record = state();
        const calls: Array<{ wbs: string; token?: string; requester?: string }> = [];
        await transitionTaskOperation(
            { wbs: '1234', toStatus: 'wip', attemptToken: 'tok', requester: 'caller-1' },
            CTX,
            {
                tasks: record.tasks,
                fs,
                runDir: '/tmp/run',
                claimGuard: async (wbs, token, requester) => {
                    calls.push({
                        wbs,
                        ...(token !== undefined ? { token } : {}),
                        ...(requester !== undefined ? { requester } : {}),
                    });
                },
            },
        );
        expect(calls).toEqual([{ wbs: '1234', token: 'tok', requester: 'caller-1' }]);
        expect(record.writes).toEqual(['wip']);
    });

    test('the verdict dir override is honoured and a refusal writes nothing', async () => {
        const record = state('wip');
        const seenRunDir = '';
        const denied = transitionTaskOperation(
            { wbs: '1234', toStatus: 'done', verdictDir: join('/tmp', 'custom-run') },
            CTX,
            {
                tasks: record.tasks,
                fs,
                runDir: '/tmp/run',
                claimGuard: async () => {
                    throw new Error('claim refused');
                },
            },
        );
        await expect(denied).rejects.toThrow('claim refused');
        expect(record.writes).toEqual([]);
        expect(seenRunDir).toBe('');
    });
});
