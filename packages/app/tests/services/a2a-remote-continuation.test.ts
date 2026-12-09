import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    CoordinationRunDao,
    createMigratedDb,
    type InboxClaim,
    InboxDao,
    type InboxMessage,
} from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import * as a2aMemberTransportModule from '../../src/services/a2a-member-transport';
import { A2aHttpClient, A2aMemberTransport } from '../../src/services/a2a-member-transport';
import { type A2aMember, A2aTaskService } from '../../src/services/a2a-task-service';
import type { ResolvedFleetMember } from '../../src/services/fleet-service';
import { InboxService } from '../../src/services/inbox-service';

/**
 * 1555 R7: exercise a native HTTP continuation against real task/inbox/SQLite services.
 *
 * The test-local peer is deliberately a thin wire adapter over A2aTaskService. Its continuation
 * callback is the controlled model/engine producer: round one asks question two, round two exits
 * the real coordination run. A lost HTTP response happens only after the second answer is durably
 * replay-keyed and the run is terminal, so a restarted transport must reattach without invoking the
 * producer a second time.
 */

const MEMBER_ID = 'remote-coder';
const MEMBER: ResolvedFleetMember = {
    instanceId: MEMBER_ID,
    localId: 'coder',
    role: 'coder',
    executor: '',
    enabled: true,
    writeCapable: false,
    capabilityState: 'unavailable',
};
const SERVICE_MEMBER: A2aMember = { instanceId: MEMBER_ID, role: 'coder' };

interface InputHandle {
    prompt: string;
    contextId: string;
    taskId: string;
    memberId: string;
    round: number;
    runId: string;
}

interface ContinuationFixtureRequest {
    answer: InboxMessage;
    answerText: string;
    round: number;
    handle: InputHandle;
}

type TaskServiceDeps = ConstructorParameters<typeof A2aTaskService>[0] & {
    continueTask?: (request: ContinuationFixtureRequest) => Promise<void>;
};

interface RemotePeer {
    root: string;
    db: Awaited<ReturnType<typeof createMigratedDb>>;
    service: A2aTaskService;
    server: ReturnType<typeof Bun.serve>;
    member: ResolvedFleetMember;
    original?: InboxMessage;
    originalClaim?: InboxClaim;
    runId: string;
    answerInvocations: string[];
    wireMessages: Array<{ messageId: string; taskId?: string; contextId?: string; body: string }>;
    wireSends: number;
    dropNextResponse: boolean;
    cleanup(): void;
}

interface ContinuationRequestForTest {
    member: A2aMember;
    original: InboxMessage;
    answer: InboxMessage;
    answerText: string;
    contextId: string;
    round: number;
    handle: InputHandle;
}

type ContinuationReceiver = (request: ContinuationRequestForTest) => Promise<void>;

const roots: string[] = [];
const peers: RemotePeer[] = [];

function tempProject(prefix: string): string {
    const root = mkdtempSync(join(tmpdir(), prefix));
    mkdirSync(join(root, '.spur', 'run'), { recursive: true });
    roots.push(root);
    return root;
}

afterEach(() => {
    for (const peer of peers.splice(0)) peer.cleanup();
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function textOfMessage(raw: unknown): string {
    const message = (raw as { message?: { parts?: unknown[] } }).message;
    const part = message?.parts?.find(
        (candidate): candidate is { text: string } =>
            candidate !== null &&
            typeof candidate === 'object' &&
            typeof (candidate as { text?: unknown }).text === 'string',
    );
    if (part === undefined) throw new Error('wire message has no text part');
    return part.text;
}

function messageFields(raw: unknown): { messageId: string; taskId?: string; contextId?: string; body: string } {
    const message = (raw as { message?: Record<string, unknown> }).message;
    if (message === undefined || typeof message.messageId !== 'string')
        throw new Error('wire message has no messageId');
    return {
        messageId: message.messageId,
        ...(typeof message.taskId === 'string' ? { taskId: message.taskId } : {}),
        ...(typeof message.contextId === 'string' ? { contextId: message.contextId } : {}),
        body: textOfMessage(raw),
    };
}

function wireTask(outcome: Awaited<ReturnType<A2aTaskService['get']>>): Response {
    if (outcome === null || outcome.task === undefined) {
        return Response.json({ error: { message: 'remote task was not found' } }, { status: 404 });
    }
    return Response.json({ task: outcome.task });
}

async function markDelivered(peer: RemotePeer, message: InboxMessage): Promise<void> {
    const inbox = new InboxService({ getDb: async () => peer.db });
    const claim = await inbox.claimById(message.id);
    if (claim !== null) await inbox.settle([claim], 'accepted');
}

async function writeHandle(peer: RemotePeer, original: InboxMessage, prompt: string, round: number): Promise<void> {
    const path = join(peer.root, '.spur', 'run', peer.runId, 'input-required.json');
    await createNodeFileSystem(peer.root).ensureDir(join(peer.root, '.spur', 'run', peer.runId));
    await createNodeFileSystem(peer.root).writeFile(
        path,
        `${JSON.stringify({
            prompt,
            contextId: original.contextId ?? original.threadId,
            taskId: original.id,
            memberId: peer.member.instanceId,
            round,
        })}\n`,
    );
}

async function setupRemotePeer(): Promise<RemotePeer> {
    const root = tempProject('spur-a2a-remote-');
    const db = await createMigratedDb({ url: ':memory:' });
    const fs = createNodeFileSystem(root);
    const runId = 'remote-r7-run';
    const peer: RemotePeer = {
        root,
        db,
        service: undefined as never,
        server: undefined as never,
        member: MEMBER,
        runId,
        answerInvocations: [],
        wireMessages: [],
        wireSends: 0,
        dropNextResponse: false,
        cleanup: () => undefined,
    };

    const continueTask = async (request: ContinuationFixtureRequest): Promise<void> => {
        if (request.handle.runId !== peer.runId) throw new Error('fixture continuation run mismatch');
        peer.answerInvocations.push(request.answerText);
        await markDelivered(peer, request.answer);
        if (request.round === 1) {
            if (peer.original === undefined) throw new Error('fixture original task missing');
            await writeHandle(peer, peer.original, 'Question two?', 2);
            return;
        }
        if (request.round !== 2 || peer.original === undefined) throw new Error('fixture unexpected answer round');
        await new CoordinationRunDao(peer.db).updateExit(peer.runId, 'exited', new Date().toISOString(), '[]', {
            messageIds: [peer.original.id],
            outcome: 'run-exit-only',
        });
        const originalClaim = peer.originalClaim;
        if (originalClaim === undefined) throw new Error('fixture original claim missing');
        const inbox = new InboxService({ getDb: async () => peer.db });
        await inbox.settle([originalClaim], 'accepted');
        await fs.deleteFile(join(root, '.spur', 'run', peer.runId, 'input-required.json'));
    };

    peer.service = new A2aTaskService({
        getDb: async () => db,
        fs,
        runDir: join(root, '.spur', 'run'),
        cwd: root,
        members: async () => [SERVICE_MEMBER],
        continueTask,
    } as TaskServiceDeps);

    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        idleTimeout: 0,
        async fetch(request) {
            const url = new URL(request.url);
            if (url.pathname === '/.well-known/agent-card.json') {
                return Response.json(peer.service.card(SERVICE_MEMBER, url.origin));
            }
            if (url.pathname === '/message:send' && request.method === 'POST') {
                peer.wireSends += 1;
                const fields = messageFields(await request.json());
                peer.wireMessages.push(fields);
                try {
                    const outcome = await peer.service.send(
                        SERVICE_MEMBER,
                        {
                            messageId: fields.messageId,
                            from: 'operator',
                            body: fields.body,
                            ...(fields.taskId === undefined ? {} : { taskId: fields.taskId }),
                            ...(fields.contextId === undefined ? {} : { contextId: fields.contextId }),
                        },
                        { requestKey: `remote-r7:${fields.messageId}` },
                    );
                    if (fields.taskId === undefined) {
                        if (outcome.task === undefined) return wireTask(outcome);
                        const inbox = new InboxService({ getDb: async () => db });
                        const original = await inbox.get(outcome.task.id);
                        if (original === null) throw new Error('remote original Inbox row disappeared');
                        peer.original = original;
                        const claim = await inbox.claimById(original.id);
                        if (claim === null) throw new Error('remote original Inbox row was not claimable');
                        peer.originalClaim = claim;
                        await new CoordinationRunDao(db).insertStart({
                            specId: MEMBER_ID,
                            agentKind: 'a2a',
                            processId: null,
                            runId,
                            generation: 1,
                            startedAt: new Date().toISOString(),
                            messageIds: [original.id],
                        });
                        await writeHandle(peer, original, 'Question one?', 1);
                    }
                    if (peer.dropNextResponse && fields.taskId !== undefined) {
                        peer.dropNextResponse = false;
                        return new Response('fixture response lost after remote acceptance', { status: 503 });
                    }
                    return wireTask(await peer.service.get(SERVICE_MEMBER, outcome.task?.id ?? ''));
                } catch (error) {
                    return Response.json(
                        { error: { message: error instanceof Error ? error.message : String(error) } },
                        { status: 409 },
                    );
                }
            }
            if (url.pathname.startsWith('/tasks/') && request.method === 'GET') {
                const taskId = decodeURIComponent(url.pathname.slice('/tasks/'.length));
                return wireTask(await peer.service.get(SERVICE_MEMBER, taskId));
            }
            return new Response('not found', { status: 404 });
        },
    });
    peer.server = server;
    peer.cleanup = () => server.stop(true);
    peers.push(peer);
    return peer;
}

function receiverFactory(): ((deps: unknown) => ContinuationReceiver) | undefined {
    return (
        a2aMemberTransportModule as unknown as {
            createA2aContinuationReceiver?: (deps: unknown) => ContinuationReceiver;
        }
    ).createA2aContinuationReceiver;
}

function answerRound(row: InboxMessage): number {
    const match = row.requestKey?.match(/:answer:(\d+)$/);
    return match === null || match === undefined ? Number.MAX_SAFE_INTEGER : Number(match[1]);
}

function sortAnswerRows(rows: readonly InboxMessage[]): InboxMessage[] {
    return [...rows].sort((left, right) => {
        const roundDelta = answerRound(left) - answerRound(right);
        if (roundDelta !== 0) return roundDelta;
        return (left.requestKey ?? left.id).localeCompare(right.requestKey ?? right.id);
    });
}

function localService(root: string, db: Awaited<ReturnType<typeof createMigratedDb>>): A2aTaskService {
    const fs = createNodeFileSystem(root);
    return new A2aTaskService({
        getDb: async () => db,
        fs,
        runDir: join(root, '.spur', 'run'),
        cwd: root,
        members: async () => [SERVICE_MEMBER],
    });
}

function makeTransport(
    root: string,
    db: Awaited<ReturnType<typeof createMigratedDb>>,
    member: ResolvedFleetMember,
): A2aMemberTransport {
    return new A2aMemberTransport({
        cwd: root,
        getDb: async () => db,
        fs: createNodeFileSystem(root),
        env: {},
        client: new A2aHttpClient({ env: {} }),
        pollIntervalMs: 1,
        sleep: async () => undefined,
        members: async () => [member],
    });
}

describe('1555 R7 native HTTP remote continuation', () => {
    test('runs two questions, reattaches a lost terminal response after restart, and refuses invalid answers without writes', async () => {
        const callerRoot = tempProject('spur-a2a-caller-');
        const callerDb = await createMigratedDb({ url: ':memory:' });
        const peer = await setupRemotePeer();
        const member = { ...MEMBER, a2a: `http://127.0.0.1:${peer.server.port}` };
        const local = localService(callerRoot, callerDb);
        const firstTransport = makeTransport(callerRoot, callerDb, member);
        const dispatch = await firstTransport.dispatch(member, 'Question one?', {
            tasks: { send: local.send.bind(local) },
            fromId: 'operator',
            requestKey: 'r7/native-http',
            timeoutMs: 500,
        });
        expect(dispatch.state).toBe('TASK_STATE_INPUT_REQUIRED');
        const firstHandle = dispatch.inputRequired;
        if (firstHandle === undefined) throw new Error('remote peer did not ask question one');
        const persistedFirst = await firstTransport.inputRequired(firstHandle.runId);
        if (persistedFirst === null) throw new Error('question-one handle was not persisted locally');
        expect(persistedFirst).toMatchObject({
            round: 1,
            contextId: firstHandle.contextId,
            taskId: firstHandle.taskId,
        });

        const wrongContext = await firstTransport.resumeInput(
            member,
            { ...persistedFirst, contextId: 'wrong-context' },
            'must not be sent',
            { timeoutMs: 500 },
        );
        expect(wrongContext.metadata.reason).toContain('belongs to another conversation');
        expect(peer.answerInvocations).toHaveLength(0);
        expect(
            (await new InboxDao(peer.db).list(MEMBER_ID, 'in', 100)).filter(
                (row) => row.inReplyTo === peer.original?.id,
            ),
        ).toHaveLength(0);

        const secondQuestion = await firstTransport.resumeInput(member, persistedFirst, 'first answer', {
            timeoutMs: 500,
        });
        expect(secondQuestion.state).toBe('TASK_STATE_INPUT_REQUIRED');
        const secondHandle = await firstTransport.inputRequired(firstHandle.runId);
        expect(secondHandle).toMatchObject({ round: 2, prompt: 'Question two?', taskId: firstHandle.taskId });
        if (secondHandle === null) throw new Error('question-two handle was not persisted locally');

        // The peer has committed the round-two answer and completed its real run, but the HTTP
        // response is lost. The transport must retain uncertainty and leave the round handle.
        peer.dropNextResponse = true;
        const lost = await firstTransport.resumeInput(member, secondHandle, 'second answer', {
            timeoutMs: 500,
        });
        expect(lost.metadata.outcome).toBe('outcome-unknown');
        expect(lost.remoteTaskId).toBe(firstHandle.taskId);
        expect(peer.answerInvocations).toEqual(['first answer', 'second answer']);

        // Rebuild only the caller transport over the same local SQLite/run directory. The
        // remote response was lost, but the same answer key must reattach to the completed task
        // without a second answer/model invocation.
        const restarted = makeTransport(callerRoot, callerDb, member);
        const retryHandle = await restarted.inputRequired(firstHandle.runId);
        expect(retryHandle).toMatchObject({ round: 2, taskId: firstHandle.taskId });
        if (retryHandle === null) throw new Error('round-two handle disappeared after lost response');
        const replay = await restarted.resumeInput(member, retryHandle, 'second answer', { timeoutMs: 500 });
        expect(replay.state).toBe('TASK_STATE_COMPLETED');
        expect(replay.remoteTaskId).toBe(firstHandle.taskId);
        expect(peer.answerInvocations).toEqual(['first answer', 'second answer']);

        // A different answer against the now-terminal conversation is refused, and a wrong
        // context was already refused before the first answer. Neither path may add an Inbox row.
        const answerRowsBeforeRefusal = (await new InboxDao(peer.db).list(MEMBER_ID, 'in', 100)).filter(
            (row) => row.inReplyTo === peer.original?.id,
        );
        const terminalRefusal = await restarted.resumeInput(member, retryHandle, 'different terminal answer', {
            timeoutMs: 500,
        });
        expect(terminalRefusal.state).not.toBe('TASK_STATE_COMPLETED');
        expect(peer.answerInvocations).toEqual(['first answer', 'second answer']);
        const answerRowsAfterRefusal = (await new InboxDao(peer.db).list(MEMBER_ID, 'in', 100)).filter(
            (row) => row.inReplyTo === peer.original?.id,
        );
        expect(answerRowsAfterRefusal).toHaveLength(answerRowsBeforeRefusal.length);
        expect(sortAnswerRows(answerRowsAfterRefusal).map((row) => row.body)).toEqual([
            'first answer',
            'second answer',
        ]);
        expect((await new CoordinationRunDao(peer.db).getByRunId(peer.runId))?.status).toBe('exited');
    }, 15_000);

    test('keeps proxy-local task identity while nested continuation sends remote task identity', async () => {
        const proxyRoot = tempProject('spur-a2a-proxy-');
        const proxyDb = await createMigratedDb({ url: ':memory:' });
        const peer = await setupRemotePeer();
        const remoteMember = { ...MEMBER, a2a: `http://127.0.0.1:${peer.server.port}` };
        const proxyTransport = makeTransport(proxyRoot, proxyDb, remoteMember);
        const createReceiver = receiverFactory();
        if (createReceiver === undefined) {
            throw new Error('canonical createA2aContinuationReceiver is required for the nested proxy proof');
        }
        const continueTask = createReceiver({
            getDb: async () => proxyDb,
            members: async () => [remoteMember],
            transport: proxyTransport,
        });
        const proxyMember: A2aMember = { instanceId: MEMBER_ID, role: 'coder' };
        const proxy = new A2aTaskService({
            getDb: async () => proxyDb,
            fs: createNodeFileSystem(proxyRoot),
            runDir: join(proxyRoot, '.spur', 'run'),
            cwd: proxyRoot,
            members: async () => [proxyMember],
            continueTask: async (request: ContinuationFixtureRequest) => {
                await continueTask(request as unknown as ContinuationRequestForTest);
            },
        } as TaskServiceDeps);

        const local = await proxy.send(
            proxyMember,
            { messageId: 'proxy-local-start', from: 'operator', body: 'Question one?' },
            { requestKey: 'proxy-local:start' },
        );
        expect(local.state).toBe('TASK_STATE_SUBMITTED');
        if (local.task === undefined) throw new Error('proxy local task was not created');
        const localTaskId = local.task.id;
        const localContextId = local.task.contextId;

        const direct = await proxyTransport.runMessage(remoteMember, localTaskId, { timeoutMs: 500 });
        expect(direct.state).toBe('TASK_STATE_INPUT_REQUIRED');
        if (direct.inputRequired === undefined) throw new Error('remote peer did not ask question one');
        const remoteTaskId = direct.inputRequired.taskId;
        const remoteContextId = direct.inputRequired.contextId;
        expect(remoteTaskId).not.toBe(localTaskId);
        expect(remoteContextId).not.toBe(localContextId);
        expect(direct.remoteTaskId).toBe(remoteTaskId);
        expect(direct.remoteContextId).toBe(remoteContextId);

        const projected = await proxy.get(proxyMember, localTaskId);
        expect(projected?.state).toBe('TASK_STATE_INPUT_REQUIRED');
        expect(projected?.task).toMatchObject({ id: localTaskId, contextId: localContextId });

        const firstAnswer = await proxy.send(
            proxyMember,
            {
                messageId: 'proxy-local-answer-1',
                from: 'operator',
                body: 'first answer',
                taskId: localTaskId,
                contextId: localContextId,
            },
            { requestKey: 'proxy-local:answer:1' },
        );
        expect(firstAnswer.state).toBe('TASK_STATE_INPUT_REQUIRED');
        expect(firstAnswer.task).toMatchObject({ id: localTaskId, contextId: localContextId });
        expect(peer.answerInvocations).toEqual(['first answer']);

        const secondAnswer = await proxy.send(
            proxyMember,
            {
                messageId: 'proxy-local-answer-2',
                from: 'operator',
                body: 'second answer',
                taskId: localTaskId,
                contextId: localContextId,
            },
            { requestKey: 'proxy-local:answer:2' },
        );
        expect(secondAnswer.state).toBe('TASK_STATE_COMPLETED');
        expect(secondAnswer.task).toMatchObject({ id: localTaskId, contextId: localContextId });
        expect(peer.answerInvocations).toEqual(['first answer', 'second answer']);
        expect(peer.wireMessages.slice(1).map(({ taskId, contextId, body }) => ({ taskId, contextId, body }))).toEqual([
            { taskId: remoteTaskId, contextId: remoteContextId, body: 'first answer' },
            { taskId: remoteTaskId, contextId: remoteContextId, body: 'second answer' },
        ]);
        expect(peer.wireMessages[1]?.taskId).not.toBe(localTaskId);
        expect(peer.wireMessages[1]?.contextId).not.toBe(localContextId);
    }, 15_000);
});
