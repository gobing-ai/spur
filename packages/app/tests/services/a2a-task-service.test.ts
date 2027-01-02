import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { CoordinationRunDao, createMigratedDb, type DbAdapter, InboxDao, RunDao } from '@gobing-ai/spur-domain';
import { createNodeFileSystem, type FileSystem } from '@gobing-ai/ts-runtime';
import {
    type A2aContinuationRequest,
    type A2aMember,
    A2aTaskService,
    type A2aTaskServiceDeps,
} from '../../src/services/a2a-task-service';
import { InboxService } from '../../src/services/inbox-service';
import type { SpurOpDoneDeps } from '../../src/services/spur-op';

/**
 * The one app-layer A2A task service (feature G81 R1–R4, task 1510).
 *
 * Failure modes first, because each one is a way a dispatch loses or duplicates work:
 *   - two requests for one message id (a retry must replay, a changed payload must conflict)
 *   - a claimed request that a stopped consumer never finishes (it must survive for the next loop)
 *   - a refusal that still writes a request or a run row (nothing may be left behind)
 *   - a cancel that reports success without a rateable child (only a running run can be stopped)
 * Everything runs against the real in-memory store and the real InboxService — no mocks on the
 * path that carries the guarantees.
 */

const MEMBER: A2aMember = { instanceId: 'proj-coder', executor: 'claude', role: 'coder' };

async function harness(
    fsOverrides: Partial<FileSystem> = {},
    clock: { now?: () => number; sleep?: (ms: number) => Promise<void> } = {},
    extra: Partial<A2aTaskServiceDeps> = {},
) {
    let db: DbAdapter | undefined;
    const getDb = async () => (db ??= await createMigratedDb({ url: ':memory:' }));
    const fs = { ...createNodeFileSystem(), ...fsOverrides } as FileSystem;
    const service = new A2aTaskService({
        getDb,
        fs,
        runDir: '/tmp/a2a-task-service-run',
        cwd: '/tmp/a2a-task-service',
        members: async () => [MEMBER],
        ...(clock.now === undefined ? {} : { now: clock.now }),
        sleep: clock.sleep ?? (async () => undefined),
        ...extra,
    });
    return { service, getDb, fs, inbox: new InboxService({ getDb }) };
}

describe('A2aTaskService — send/get/card (AC1)', () => {
    test('context-only follow-ups reuse the first task context and create distinct tasks', async () => {
        const { service } = await harness();
        const first = await service.send(MEMBER, {
            messageId: 'ctx-first',
            from: 'a2a',
            body: 'one',
        });
        const next = await service.send(MEMBER, {
            messageId: 'ctx-next',
            from: 'a2a',
            body: 'two',
            contextId: first.task?.contextId,
        });
        expect(first.task?.contextId).toBe(first.task?.id);
        expect(next.task?.contextId).toBe(first.task?.contextId);
        expect(first.task?.id).not.toBe(next.task?.id);
        // Context grouping is a read projection; task identity still addresses exactly one
        // protocol message rather than every message sharing that context.
        expect((await service.get(MEMBER, first.task?.id ?? ''))?.task?.id).toBe(first.task?.id);
        expect((await service.get(MEMBER, next.task?.id ?? ''))?.task?.id).toBe(next.task?.id);
    });

    test('an unknown context is refused before it can enqueue a context-only task', async () => {
        const { service, inbox } = await harness();
        await expect(
            service.send(MEMBER, {
                messageId: 'unknown-context',
                from: 'a2a',
                body: 'should not write',
                contextId: 'conversation-that-does-not-exist',
            }),
        ).rejects.toThrow(/context/i);
        expect(await inbox.countPending(MEMBER.instanceId)).toBe(0);
    });

    test('an unknown protocol continuation cannot enqueue a new task', async () => {
        const { service, inbox } = await harness();
        await expect(
            service.send(MEMBER, {
                messageId: 'unknown-answer',
                from: 'a2a',
                body: 'answer',
                taskId: 'missing-task',
                contextId: 'missing-context',
            }),
        ).rejects.toThrow(/continuation/);
        expect(await inbox.countPending(MEMBER.instanceId)).toBe(0);
    });

    test('send writes exactly one keyed request and reads it back as a task', async () => {
        const { service, inbox } = await harness();
        const outcome = await service.send(MEMBER, { messageId: 'm-1', from: 'a2a', body: 'read only question' });
        expect(outcome.state).toBe('TASK_STATE_SUBMITTED');
        expect(outcome.task?.id).toBeTruthy();
        expect(outcome.task?.contextId).toBe(outcome.task?.id);
        const stored = await inbox.get(outcome.task?.id ?? '');
        expect(stored?.requestKey).toBe('a2a:proj-coder:m-1');
        expect(stored?.toId).toBe('proj-coder');

        const read = await service.get(MEMBER, outcome.task?.id ?? '');
        expect(read?.state).toBe('TASK_STATE_SUBMITTED');
        expect(read?.task?.status.state).toBe('TASK_STATE_SUBMITTED');
    });

    test('a task addressed to another member is not found (scoped lookup)', async () => {
        const { service } = await harness();
        const outcome = await service.send(MEMBER, { messageId: 'm-2', from: 'a2a', body: 'hi' });
        expect(await service.get({ instanceId: 'other-member' }, outcome.task?.id ?? '')).toBeNull();
    });

    test('the card advertises protocol 1.0 over HTTP+JSON and nothing it cannot do', async () => {
        const { service } = await harness();
        const card = service.card(MEMBER, 'http://localhost:3000') as {
            name: string;
            supportedInterfaces: { url: string; protocolBinding: string; protocolVersion: string }[];
            capabilities: {
                streaming: boolean;
                pushNotifications: boolean;
                extensions: { uri: string; description?: string }[];
            };
            skills: { id: string }[];
        };
        expect(card.name).toBe('proj-coder');
        expect(card.supportedInterfaces).toEqual([
            {
                url: 'http://localhost:3000/a2a/members/proj-coder',
                protocolBinding: 'HTTP+JSON',
                protocolVersion: '1.0',
            },
        ]);
        expect(card.capabilities).toEqual({
            streaming: false,
            pushNotifications: false,
            extensions: [],
        });
        expect(card.skills[0]?.id).toBe('coder');
    });

    test('the Card advertises write fencing only when the receiver supplies evidence of a usable lane', async () => {
        const { service } = await harness();
        expect(service.card(MEMBER, 'http://localhost:3000', true)).toMatchObject({
            capabilities: {
                extensions: [{ uri: 'urn:spur:write-fencing:v1' }],
            },
        });
    });

    test('a member with no role still offers one general skill and no executor parens', async () => {
        const { service } = await harness();
        const card = service.card({ instanceId: 'proj-dev' }, 'http://x') as {
            description: string;
            skills: { id: string; tags: string[] }[];
        };
        expect(card.description).toBe('Spur fleet member proj-dev');
        expect(card.skills[0]).toMatchObject({ id: 'general', tags: ['general'] });
    });
});

describe('A2aTaskService — idempotency, conflicts and admissions (AC3/AC4)', () => {
    test('an identical message id replays the original task and writes one request', async () => {
        const { service, getDb } = await harness();
        const first = await service.send(MEMBER, { messageId: 'm-3', from: 'a2a', body: 'same' });
        const second = await service.send(MEMBER, { messageId: 'm-3', from: 'a2a', body: 'same' });
        expect(second.task?.id).toBe(first.task?.id);
        const rows = await new CoordinationRunDao(await getDb()).listByMessageId(first.task?.id ?? '');
        expect(rows).toEqual([]);
    });

    test('a reused message id with a different payload conflicts instead of silently dropping work', async () => {
        const { service } = await harness();
        await service.send(MEMBER, { messageId: 'm-4', from: 'a2a', body: 'first' });
        await expect(service.send(MEMBER, { messageId: 'm-4', from: 'a2a', body: 'changed' })).rejects.toThrow();
    });

    test('a pre-admission refusal writes no request and no run row', async () => {
        const { service, getDb } = await harness();
        const outcome = await service.send(
            MEMBER,
            { messageId: 'm-5', from: 'a2a', body: 'write a file' },
            { admit: async () => 'card unreachable' },
        );
        expect(outcome).toMatchObject({ state: 'TASK_STATE_REJECTED', metadata: { outcome: 'not-started' } });
        expect(outcome.task).toBeUndefined();
        const keyed = await new InboxDao(await getDb()).findByRequestKey('a2a:proj-coder:m-5');
        expect(keyed).toBeNull();
    });

    test('an unfenced write-shaped declaration is refused before any write', async () => {
        const { service, getDb } = await harness();
        const { a2aMutationReason } = await import('../../src/services/a2a-task-service');
        const outcome = await service.send(
            MEMBER,
            { messageId: 'm-6', from: 'a2a', body: 'write a file' },
            {
                work: { expectFiles: ['answer.txt'], requireDiff: true },
                admit: async (_member, _message, work) => a2aMutationReason(work, false),
            },
        );
        expect(outcome.state).toBe('TASK_STATE_REJECTED');
        const row = await new InboxDao(await getDb()).findByRequestKey('a2a:proj-coder:m-6');
        expect(row).toBeNull();
    });

    test('an internal stage.run op keeps the display body instead of an empty rendered command', async () => {
        const { service, inbox } = await harness();
        const outcome = await service.send(MEMBER, {
            messageId: 'm-stage',
            from: 'spur',
            body: 'stage display prompt',
            op: { schema: 'spur.op/v1', type: 'stage', id: 'work', action: 'run', payload: {} },
        });
        const stored = await inbox.get(outcome.task?.id ?? '');
        expect(stored?.body).toBe('stage display prompt');
        expect(stored?.op).toContain('"type":"stage"');
    });

    test('a queued request survives a consumer that never claims it', async () => {
        const { service, inbox } = await harness();
        const outcome = await service.send(MEMBER, { messageId: 'm-7', from: 'a2a', body: 'survive' });
        // No claim, no settle: the row is still queued and reads back as submitted.
        const stored = await inbox.get(outcome.task?.id ?? '');
        expect(stored?.status).toBe('queued');
        expect((await service.get(MEMBER, outcome.task?.id ?? ''))?.state).toBe('TASK_STATE_SUBMITTED');
    });

    test('an input-required run projects promptly and remains non-terminal while awaiting an answer', async () => {
        const files = new Map<string, string>();
        const fs = {
            ...createNodeFileSystem(),
            exists: async (path: string) => files.has(path),
            readFile: async (path: string) => {
                const value = files.get(path);
                if (value === undefined) throw new Error(`ENOENT ${path}`);
                return value;
            },
        } as FileSystem;
        const { service, getDb } = await harness(fs);
        const sent = await service.send(MEMBER, { messageId: 'm-input', from: 'a2a', body: 'choose a branch' });
        const taskId = sent.task?.id ?? '';
        const runId = 'phase:review';
        const claim = await new InboxService({ getDb }).claimById(taskId);
        if (claim !== null) await new InboxService({ getDb }).settle([claim], 'accepted');
        await new CoordinationRunDao(await getDb()).insertStart({
            specId: MEMBER.instanceId,
            agentKind: 'a2a',
            processId: null,
            runId,
            generation: 1,
            startedAt: new Date().toISOString(),
            messageIds: [taskId],
        });
        files.set(
            `/tmp/a2a-task-service-run/${runId}/input-required.json`,
            JSON.stringify({
                prompt: 'Which branch?',
                contextId: sent.task?.contextId,
                taskId,
                memberId: MEMBER.instanceId,
            }),
        );
        // The artifact is task-scoped, so the task id must be the inbox id, not the coordination run id.
        files.set(
            `/tmp/a2a-task-service-run/${runId}/input-required.json`,
            JSON.stringify({
                prompt: 'Which branch?',
                contextId: sent.task?.contextId,
                taskId,
                memberId: MEMBER.instanceId,
            }),
        );
        const read = await service.get(MEMBER, taskId);
        expect(read?.state).toBe('TASK_STATE_INPUT_REQUIRED');
        expect(read?.task?.status.message?.parts).toEqual([{ text: 'Which branch?' }]);
        expect((await service.awaitOutcome(MEMBER, taskId, { timeoutMs: 0 })).state).toBe('TASK_STATE_INPUT_REQUIRED');
    });

    test('a same-task answer is admitted once, preserves context, and invokes the local continuation port', async () => {
        const files = new Map<string, string>();
        const fs = {
            ...createNodeFileSystem(),
            exists: async (path: string) => files.has(path),
            readFile: async (path: string) => {
                const value = files.get(path);
                if (value === undefined) throw new Error(`ENOENT ${path}`);
                return value;
            },
        } as FileSystem;
        const calls: A2aContinuationRequest[] = [];
        let db: DbAdapter | undefined;
        const getDb = async () => (db ??= await createMigratedDb({ url: ':memory:' }));
        const service = new A2aTaskService({
            getDb,
            fs,
            runDir: '/tmp/a2a-task-service-run',
            cwd: '/tmp/a2a-task-service',
            members: async () => [MEMBER],
            continueTask: async (request) => {
                calls.push(request);
            },
        });
        const first = await service.send(MEMBER, { messageId: 'm-question', from: 'a2a', body: 'choose' });
        const taskId = first.task?.id ?? '';
        const runId = 'run-question';
        const inbox = new InboxService({ getDb });
        const claim = await inbox.claimById(taskId);
        if (claim !== null) await inbox.settle([claim], 'accepted');
        await new CoordinationRunDao(await getDb()).insertStart({
            specId: MEMBER.instanceId,
            agentKind: 'a2a',
            processId: null,
            runId,
            generation: 1,
            startedAt: new Date().toISOString(),
            messageIds: [taskId],
        });
        files.set(
            `/tmp/a2a-task-service-run/${runId}/input-required.json`,
            JSON.stringify({
                prompt: 'Which branch?',
                contextId: first.task?.contextId,
                taskId,
                memberId: MEMBER.instanceId,
                round: 1,
            }),
        );
        const answer = await service.send(
            MEMBER,
            {
                messageId: 'm-answer-1',
                from: 'a2a',
                body: 'main',
                taskId,
                contextId: first.task?.contextId,
            },
            { requestKey: 'a2a:proj-coder:m-answer-1' },
        );
        expect(answer.task?.id).toBe(taskId);
        expect(answer.state).toBe('TASK_STATE_INPUT_REQUIRED');
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({
            contextId: first.task?.contextId,
            answerText: 'main',
            round: 1,
            original: { id: taskId },
        });
        const thread = await inbox.thread(taskId);
        expect(thread).toHaveLength(2);
        expect(thread[1]).toMatchObject({
            fromId: 'a2a',
            toId: MEMBER.instanceId,
            body: 'main',
            inReplyTo: taskId,
            contextId: first.task?.contextId,
        });
        files.delete(`/tmp/a2a-task-service-run/${runId}/input-required.json`);
        const restarted = new A2aTaskService({
            getDb,
            fs,
            runDir: '/tmp/a2a-task-service-run',
            cwd: '/tmp/a2a-task-service',
            members: async () => [MEMBER],
        });
        const replay = await restarted.send(
            MEMBER,
            {
                messageId: 'm-answer-1',
                from: 'a2a',
                body: 'main',
                taskId,
                contextId: first.task?.contextId,
            },
            { requestKey: 'a2a:proj-coder:m-answer-1' },
        );
        expect(replay.task?.id).toBe(taskId);
        expect(calls).toHaveLength(1);
        expect(await inbox.thread(taskId)).toHaveLength(2);
    });

    test('cancelling a paused local child stops its real workflow row and removes its recovery handle', async () => {
        const { service, getDb, fs, inbox } = await harness();
        const sent = await service.send(MEMBER, { messageId: 'm-local-cancel', from: 'a2a', body: 'choose' });
        const taskId = sent.task?.id ?? '';
        const runId = 'run-local-cancel';
        const claim = await inbox.claimById(taskId);
        if (claim !== null) await inbox.settle([claim], 'accepted');
        const db = await getDb();
        const coordination = new CoordinationRunDao(db);
        await coordination.insertStart({
            specId: MEMBER.instanceId,
            agentKind: 'local',
            processId: null,
            runId,
            generation: 1,
            startedAt: new Date().toISOString(),
            messageIds: [taskId],
        });
        await db.run(
            `INSERT INTO runs
                (id, workflow_name, mode, status, started_at, metadata_json, created_at, updated_at)
             VALUES (?, 'member-workflow', 'state-machine', 'paused', ?, '{}', 0, 0)`,
            runId,
            new Date().toISOString(),
        );
        await coordination.updateInputRequired(runId, '[]', { messageIds: [taskId] });
        const handlePath = join('/tmp/a2a-task-service-run', runId, 'input-required.json');
        await fs.ensureDir(join('/tmp/a2a-task-service-run', runId));
        await fs.writeFile(
            handlePath,
            `${JSON.stringify({
                prompt: 'Which branch?',
                contextId: sent.task?.contextId,
                taskId,
                memberId: MEMBER.instanceId,
                round: 1,
                workflowRunId: runId,
            })}\n`,
        );

        const canceled = await service.cancel(MEMBER, taskId);

        expect(canceled.ok).toBe(true);
        if (canceled.ok) {
            expect(canceled.outcome.state).toBe('TASK_STATE_CANCELED');
            expect(canceled.outcome.metadata.runStopped).toBe(true);
        }
        expect((await new RunDao(db).traceRowById(runId))?.status).toBe('failed');
        expect((await coordination.getByRunId(runId))?.status).toBe('errored');
        expect(await fs.exists(handlePath)).toBe(false);
    });
});

describe('A2aTaskService — cancel', () => {
    test('a queued task cancels before claim with zero runs (G81 R9 / 1515 R2)', async () => {
        const written: string[] = [];
        const { service, getDb } = await harness({
            ensureDir: async () => undefined,
            writeFile: async (path: string) => {
                written.push(path);
            },
            exists: async (path: string) => written.some((entry) => entry.endsWith(path) || path.endsWith(entry)),
        } as Partial<FileSystem>);
        const outcome = await service.send(MEMBER, { messageId: 'm-8', from: 'a2a', body: 'queued' });
        const taskId = outcome.task?.id ?? '';
        const canceled = await service.cancel(MEMBER, taskId);
        expect(canceled.ok).toBe(true);
        if (canceled.ok) {
            expect(canceled.outcome.state).toBe('TASK_STATE_CANCELED');
            expect(canceled.outcome.metadata.runStopped).toBe(false);
        }
        expect(written.some((path) => path.endsWith(`a2a-canceled-${taskId}`))).toBe(true);
        const claimed = await new InboxService({ getDb }).claimById(taskId);
        expect(claimed).toBeNull();
    });

    test('a running task records intent, asks its run to stop and reports the marker', async () => {
        const written: string[] = [];
        // The bounded wait is real time; a clock that steps past the deadline keeps the test fast
        // without weakening the assertion (the row never leaves `running`, so it must report false).
        let clock = 0;
        const { service, getDb } = await harness(
            {
                ensureDir: async () => undefined,
                writeFile: async (path: string) => {
                    written.push(path);
                },
                exists: async (path: string) => written.some((entry) => entry.endsWith(path) || path.endsWith(entry)),
            } as Partial<FileSystem>,
            { now: () => (clock += 5_000), sleep: async () => undefined },
        );
        const outcome = await service.send(MEMBER, { messageId: 'm-9', from: 'a2a', body: 'running' });
        const taskId = outcome.task?.id ?? '';
        const claim = await new InboxService({ getDb }).claimById(taskId);
        if (claim !== null) await new InboxService({ getDb }).settle([claim], 'accepted');
        await new CoordinationRunDao(await getDb()).insertStart({
            specId: MEMBER.instanceId,
            agentKind: 'a2a',
            processId: null,
            runId: 'run-9',
            generation: 1,
            startedAt: new Date(0).toISOString(),
            messageIds: [taskId],
        });
        const canceled = await service.cancel(MEMBER, taskId);
        expect(canceled.ok).toBe(true);
        if (canceled.ok) {
            // The run row never left `running`, so the bounded wait reports the truth.
            expect(canceled.outcome.metadata.runStopped).toBe(false);
            expect(canceled.outcome.metadata.runId).toBe('run-9');
        }
        expect(written.some((path) => path.endsWith(`a2a-canceled-${taskId}`))).toBe(true);
        expect(written.some((path) => path.endsWith('cancel-requested'))).toBe(true);
    });

    test('1768 parent cancel waits only for local inbox turns and reports unconfirmed stops', async () => {
        let clock = 0;
        const markers: string[] = [];
        const { service, getDb } = await harness(
            {
                ensureDir: async () => undefined,
                writeFile: async (path: string) => {
                    markers.push(path);
                },
            } as Partial<FileSystem>,
            {
                now: () => clock,
                sleep: async (ms) => {
                    clock += ms;
                },
            },
        );
        const runs = new CoordinationRunDao(await getDb());
        for (const [generation, runId] of ['local', 'remote', 'nested', 'other'].entries()) {
            await runs.insertStart({
                specId: MEMBER.instanceId,
                agentKind: 'pi',
                processId: null,
                runId,
                generation,
                startedAt: new Date(0).toISOString(),
                parentRunId: runId === 'other' ? 'other-parent' : 'parent',
                messageIds: runId === 'nested' ? [] : ['request'],
                ...(runId === 'remote' ? { remoteTaskId: 'remote-task' } : {}),
            });
        }
        expect(await service.cancelLocalMembers('parent')).toEqual([{ runId: 'local', stopped: false }]);
        expect(markers).toEqual(['/tmp/a2a-task-service-run/local/cancel-requested']);
        expect(clock).toBe(10_000);
    });

    test('an unknown task reports no state, so the adapter can answer 404', async () => {
        const { service } = await harness();
        const canceled = await service.cancel(MEMBER, 'does-not-exist');
        expect(canceled.ok).toBe(false);
        if (!canceled.ok) expect(canceled.refusal.state).toBe('TASK_STATE_UNSPECIFIED');
    });
});

describe('1547 R1: typed artifacts on the task', () => {
    test('a completed run exposes its artifact files as A2A data parts', async () => {
        const files = new Map<string, string>();
        const fs = {
            ...createNodeFileSystem(),
            exists: (path: string) => files.has(path),
            readFile: (path: string) => {
                const content = files.get(path);
                if (content === undefined) throw new Error(`ENOENT ${path}`);
                return content;
            },
            readDir: (path: string) =>
                [...files.keys()].filter((key) => key.startsWith(`${path}/`)).map((key) => key.slice(path.length + 1)),
        } as FileSystem;
        const { service, getDb, inbox } = await harness(fs);
        const sent = await service.send(MEMBER, { messageId: 'm-art', from: 'a2a', body: 'delegate' });
        const taskId = sent.task?.id ?? '';
        const runId = 'run-artifacts';
        const runDao = new CoordinationRunDao(await getDb());
        await runDao.insertStart({
            specId: MEMBER.instanceId,
            agentKind: 'claude-code',
            processId: null,
            runId,
            generation: 1,
            startedAt: new Date().toISOString(),
            messageIds: [taskId],
        });
        await runDao.updateExit(runId, 'exited', new Date().toISOString(), '[]', {
            messageIds: [taskId],
            outcome: 'run-exit-only',
        });
        files.set(
            `/tmp/a2a-task-service-run/${runId}/artifacts/delegation-result.json`,
            JSON.stringify({ schema: 'spur.delegation-result/v1', wbs: '1234' }),
        );
        // The member's answer reply is what the text artifact carries.
        await inbox.reply(taskId, MEMBER.instanceId, 'WBS: 1234');

        const read = await service.get(MEMBER, taskId);
        const artifacts = read?.task?.artifacts ?? [];
        const typed = artifacts.flatMap((artifact) =>
            artifact.parts.flatMap((part) => ('data' in part ? [part.data] : [])),
        );
        expect(typed).toEqual([{ schema: 'spur.delegation-result/v1', wbs: '1234' }]);
        // The text answer still rides along as its own artifact.
        const text = artifacts.flatMap((artifact) =>
            artifact.parts.flatMap((part) => ('text' in part ? [part.text] : [])),
        );
        expect(text).toContain('WBS: 1234');
    });

    test('an unreadable artifacts directory contributes nothing and never fails the task', async () => {
        const fs = {
            ...createNodeFileSystem(),
            readDir: () => {
                throw new Error('ENOENT');
            },
        } as FileSystem;
        const { service } = await harness(fs);
        const sent = await service.send(MEMBER, { messageId: 'm-noart', from: 'a2a', body: 'hi' });
        const read = await service.get(MEMBER, sent.task?.id ?? '');
        expect(read?.state).toBe('TASK_STATE_SUBMITTED');
    });
});

describe('1582 R2: done is corpus truth, not the turn ending', () => {
    const opDoneFor = (status: () => string, fail = false): SpurOpDoneDeps => ({
        taskStatus: async () => {
            if (fail) throw new Error('corpus unreadable');
            return status();
        },
        taskReady: async () => false,
        verdictPass: async () => false,
        reviewWritten: async () => false,
        featureHasBacklog: async () => false,
    });

    async function completedTask(extra: Partial<A2aTaskServiceDeps>, body: Record<string, unknown>) {
        const h = await harness({}, {}, extra);
        const sent = await h.service.send(MEMBER, {
            messageId: `m-${String(body.action)}`,
            from: 'a2a',
            body: 'dispatch',
            op: { schema: 'spur.op/v1', type: 'task', id: '1234', ...body } as never,
        });
        const taskId = sent.task?.id ?? '';
        const runDao = new CoordinationRunDao(await h.getDb());
        const runId = `run-${taskId}`;
        await runDao.insertStart({
            specId: MEMBER.instanceId,
            agentKind: 'claude-code',
            processId: null,
            runId,
            generation: 1,
            startedAt: new Date().toISOString(),
            messageIds: [taskId],
        });
        await runDao.updateExit(runId, 'exited', new Date().toISOString(), '[]', {
            messageIds: [taskId],
            outcome: 'run-exit-only',
        });
        return { ...h, taskId };
    }

    test('a finished turn stays turn-finished-not-done until the corpus has both done and PASS', async () => {
        let status = 'testing';
        let pass = false;
        const { service, taskId } = await completedTask(
            { opDone: { ...opDoneFor(() => status), verdictPass: async () => pass } },
            { action: 'run' },
        );
        const first = await service.get(MEMBER, taskId);
        expect(first?.task?.metadata?.opDone).toBe('turn-finished-not-done');
        expect(first?.task?.metadata?.opDoneDetail).toContain('testing');
        // The evaluation is read lazily: a later landing needs no writer to flip the answer.
        status = 'done';
        const unverified = await service.get(MEMBER, taskId);
        expect(unverified?.task?.metadata?.opDone).toBe('turn-finished-not-done');
        expect(unverified?.task?.metadata?.opDoneDetail).toContain('verdict not PASS');
        pass = true;
        const verified = await service.get(MEMBER, taskId);
        expect(verified?.task?.metadata?.opDone).toBe('done');
    });

    test('an evaluator error is never done and names the error', async () => {
        const { service, taskId } = await completedTask({ opDone: opDoneFor(() => 'done', true) }, { action: 'run' });
        const read = await service.get(MEMBER, taskId);
        expect(read?.task?.metadata?.opDone).toBe('turn-finished-not-done');
        expect(read?.task?.metadata?.opDoneDetail).toContain('corpus unreadable');
    });

    test('a text-only task and a receiver without corpus readers carry no opDone', async () => {
        const plain = await harness({}, {}, { opDone: opDoneFor(() => 'done') });
        const sent = await plain.service.send(MEMBER, { messageId: 'm-plain', from: 'a2a', body: 'hello' });
        const read = await plain.service.get(MEMBER, sent.task?.id ?? '');
        expect(read?.task?.metadata?.opDone).toBeUndefined();

        const noReaders = await completedTask({}, { action: 'verify' });
        const withoutReaders = await noReaders.service.get(MEMBER, noReaders.taskId);
        expect(withoutReaders?.task?.metadata?.opDone).toBeUndefined();
    });
});
