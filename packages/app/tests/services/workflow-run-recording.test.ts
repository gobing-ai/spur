import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { type DbAdapter, RunDao } from '@gobing-ai/spur-domain';
import {
    createDefaultWorkflowEngineHost,
    MemoryWorkflowPersistenceAdapter,
    type WorkflowPersistenceAdapter,
    WorkflowService,
} from '@gobing-ai/ts-dual-workflow-engine';
import {
    signalSubprocess,
    withResumeClaimHook,
    withRunIdentityRecording,
    withSelfPidRecording,
} from '../../src/services/workflow-run-recording';

const db = {} as DbAdapter;

function fakeAdapter(): WorkflowPersistenceAdapter & { calls: string[] } {
    const calls: string[] = [];
    return {
        calls,
        createRun: async (record: { id: string }) => {
            calls.push(`createRun:${record.id}`);
        },
        createOrAttachRun: async (record: { id: string }) => {
            calls.push(`createOrAttachRun:${record.id}`);
            return { id: record.id, attached: false };
        },
        claimRunOwnership: async (runId: string) => {
            calls.push(`claim:${runId}`);
            return runId === 'mine' ? { runId } : undefined;
        },
        listRuns: async () => ['r'],
        marker: 'kept',
    } as unknown as WorkflowPersistenceAdapter & { calls: string[] };
}

afterEach(() => {
    mock.restore();
});

describe('signalSubprocess', () => {
    test('refuses invalid pids and its own process tree', () => {
        expect(signalSubprocess(0)).toBe(false);
        expect(signalSubprocess(1)).toBe(false);
        expect(signalSubprocess(1.5)).toBe(false);
        expect(signalSubprocess(process.pid)).toBe(false);
        expect(signalSubprocess(process.ppid)).toBe(false);
    });

    test('a pid that does not exist reports false', () => {
        expect(signalSubprocess(2 ** 30)).toBe(false);
    });

    test('SIGTERMs a live child (falling back from the group kill)', async () => {
        const child = Bun.spawn(['sleep', '30']);
        expect(signalSubprocess(child.pid)).toBe(true);
        await child.exited;
        expect(child.signalCode).toBe('SIGTERM');
    });
});

describe('withSelfPidRecording', () => {
    test('stamps the worker pid after create, attach and a successful claim only', async () => {
        const setPid = spyOn(RunDao.prototype, 'setPid').mockResolvedValue(undefined as never);
        const inner = fakeAdapter();
        const wrapped = withSelfPidRecording(inner, db);
        await wrapped.createRun({ id: 'a' } as never);
        await wrapped.createOrAttachRun({ id: 'b' } as never);
        await wrapped.claimRunOwnership('mine', {} as never, [] as never);
        await wrapped.claimRunOwnership('theirs', {} as never, [] as never);
        expect(setPid.mock.calls).toEqual([
            ['a', process.pid],
            ['b', process.pid],
            ['mine', process.pid],
        ]);
        expect(inner.calls).toEqual(['createRun:a', 'createOrAttachRun:b', 'claim:mine', 'claim:theirs']);
        expect(await (wrapped as unknown as { listRuns: () => Promise<string[]> }).listRuns()).toEqual(['r']);
        expect((wrapped as unknown as { marker: string }).marker).toBe('kept');
    });

    test('a pid stamp failure never fails the persistence call', async () => {
        spyOn(RunDao.prototype, 'setPid').mockRejectedValue(new Error('db locked'));
        const wrapped = withSelfPidRecording(fakeAdapter(), db);
        await expect(wrapped.createRun({ id: 'a' } as never)).resolves.toBeUndefined();
    });
});

describe('withResumeClaimHook', () => {
    test('a real engine cannot advance after cancellation wins behind the resume CAS', async () => {
        const inner = new MemoryWorkflowPersistenceAdapter();
        await inner.createRun({
            id: 'cancel-race',
            workflow_name: 'cancel-race',
            mode: 'state-machine',
            status: 'paused',
            started_at: new Date().toISOString(),
            completed_at: null,
            metadata_json: '{}',
            owner_attempt: null,
            owner_pid: null,
            external_key: null,
            interrupt_reason: null,
            terminal_reason: null,
        });
        await inner.saveWorkflowState('cancel-race', 'start', {});
        let claimed = false;
        let release!: () => void;
        const blocked = new Promise<void>((resolve) => {
            release = resolve;
        });
        const wrapped = withResumeClaimHook(inner, async () => {
            claimed = true;
            await blocked;
        });
        const service = new WorkflowService(createDefaultWorkflowEngineHost(), wrapped);
        const workflow = {
            name: 'cancel-race',
            kind: 'state-machine',
            initialState: 'start',
            states: [{ id: 'start' }, { id: 'done' }],
            transitions: [{ from: 'start', to: 'done', guard: { kind: 'always' } }],
            terminalStates: ['done'],
        } as never;
        const resuming = service.resumeRun(workflow, 'cancel-race', { resumeOwner: { attemptId: 'attempt-1' } });
        while (!claimed) await Promise.resolve();
        const current = inner.runs.get('cancel-race');
        if (current === undefined) throw new Error('race run missing');
        inner.runs.set('cancel-race', { ...current, status: 'failed' });
        release();

        await expect(resuming).rejects.toThrow();
        expect(inner.runs.get('cancel-race')?.status).toBe('failed');
        expect(inner.states.map((entry) => entry.state)).not.toContain('done');
        expect(inner.transitions).toHaveLength(0);
    });

    test('keeps independent owner fences when two runs resume through one adapter', async () => {
        const inner = new MemoryWorkflowPersistenceAdapter();
        for (const id of ['run-1', 'run-2']) {
            await inner.createRun({
                id,
                workflow_name: 'concurrent-resume',
                mode: 'state-machine',
                status: 'paused',
                started_at: new Date().toISOString(),
                completed_at: null,
                metadata_json: '{}',
                owner_attempt: null,
                owner_pid: null,
                external_key: null,
                interrupt_reason: null,
                terminal_reason: null,
            });
        }
        const wrapped = withResumeClaimHook(inner, async () => {});
        await wrapped.claimRunOwnership('run-1', { attemptId: 'attempt-1' }, ['paused']);
        await wrapped.claimRunOwnership('run-2', { attemptId: 'attempt-2' }, ['paused']);

        const first = inner.runs.get('run-1');
        if (first === undefined) throw new Error('first concurrent run missing');
        inner.runs.set('run-1', { ...first, status: 'failed' });
        await expect(wrapped.saveWorkflowState('run-1', 'should-not-write', {})).rejects.toThrow(/ownership was lost/);
        expect(inner.states.map((entry) => entry.state)).not.toContain('should-not-write');
    });
});

describe('withRunIdentityRecording', () => {
    const identity = { definitionDigest: 'sha256:d', workflowVersion: '2', source: 'project' as never };

    test('stamps identity on create and on a fresh attach, not on re-attaching an existing run', async () => {
        const stamp = spyOn(RunDao.prototype, 'stampRunIdentity').mockResolvedValue(undefined as never);
        spyOn(RunDao.prototype, 'traceRowById').mockImplementation(async (id: string) =>
            id === 'old' ? ({ id } as never) : undefined,
        );
        const wrapped = withRunIdentityRecording(fakeAdapter(), db, identity);
        await wrapped.createRun({ id: 'a' } as never);
        await wrapped.createOrAttachRun({ id: 'new' } as never);
        await wrapped.createOrAttachRun({ id: 'old' } as never);
        expect(stamp.mock.calls as unknown[]).toEqual([
            ['a', 'sha256:d', '2', 'project'],
            ['new', 'sha256:d', '2', 'project'],
        ]);
        expect(await (wrapped as unknown as { listRuns: () => Promise<string[]> }).listRuns()).toEqual(['r']);
    });

    test('forwards { dryRun: true } to stampRunIdentity only when dryRun is true', async () => {
        const stamp = spyOn(RunDao.prototype, 'stampRunIdentity').mockResolvedValue(undefined as never);
        const wrapped = withRunIdentityRecording(fakeAdapter(), db, { ...identity, dryRun: true });
        await wrapped.createRun({ id: 'dry-1' } as never);
        expect(stamp.mock.calls as unknown[]).toEqual([['dry-1', 'sha256:d', '2', 'project', { dryRun: true }]]);
    });
});
