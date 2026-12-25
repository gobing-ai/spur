import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoordinationRunDao, createMigratedDb, type DbAdapter } from '@gobing-ai/spur-domain';
import {
    type A2aCard,
    type A2aClient,
    type A2aClientTask,
    A2aHttpClient,
    A2aMemberTransport,
    createA2aContinuationReceiver,
    terminalOf,
} from '../../src/services/a2a-member-transport';
import {
    type A2aTaskOutcome,
    completedOutcome,
    failedOutcome,
    notStartedOutcome,
    unknownOutcome,
} from '../../src/services/a2a-task-mapping';
import type { ResolvedFleetMember } from '../../src/services/fleet-service';
import { InboxService } from '../../src/services/inbox-service';
import { ensureLocalToken } from '../../src/services/local-token';
import type { ImportedMemberRow } from '../../src/services/peer-imports';
import type { SpurOp } from '../../src/services/spur-op';
import { accepted } from '../support/a2a-fakes';

const workspaces: string[] = [];
afterEach(() => {
    for (const workspace of workspaces.splice(0)) rmSync(workspace, { recursive: true, force: true });
});

const MEMBER: ResolvedFleetMember = {
    instanceId: 'proj-remote',
    localId: 'remote',
    executor: '',
    enabled: true,
    writeCapable: false,
    capabilityState: 'unavailable',
    a2a: 'http://127.0.0.1:18081',
    authEnv: 'REMOTE_TOKEN',
};

function task(state: string, text = 'answer'): A2aClientTask {
    return {
        id: 'task-1',
        contextId: 'ctx-1',
        state,
        statusMessage: `remote ${state}`,
        artifactText: state === 'TASK_STATE_COMPLETED' ? text : '',
    };
}

class FakeClient implements A2aClient {
    readonly calls: string[] = [];
    sendCount = 0;
    cardError: Error | undefined;
    extensions: string[] = [];
    skills: Array<{ id?: string; tags?: string[] }> = [];
    streaming = false;
    streamStates: string[] = [];
    lastSend: { text: string; messageId: string; contextId?: string; op?: SpurOp } | undefined;
    remoteBranch: string | undefined;
    states: A2aClientTask[] = [task('TASK_STATE_COMPLETED')];

    async token(): Promise<string | undefined> {
        return 'secret-value';
    }
    async card(): Promise<A2aCard> {
        this.calls.push('card');
        if (this.cardError !== undefined) throw this.cardError;
        return {
            protocolVersion: '1.0',
            capabilities: {
                extensions: this.extensions.map((uri) => ({ uri })),
                ...(this.streaming ? { streaming: true } : {}),
            },
            ...(this.skills.length === 0 ? {} : { skills: this.skills }),
        };
    }
    async *subscribe(_member: ResolvedFleetMember, _taskId: string): AsyncGenerator<A2aClientTask> {
        this.calls.push('subscribe');
        for (const state of this.streamStates) yield task(state);
    }
    async send(
        _member: ResolvedFleetMember,
        _text: string,
        messageId: string,
        options?: { contextId?: string; op?: SpurOp },
    ): Promise<{ taskId: string; contextId: string }> {
        this.calls.push(`send:${messageId}`);
        this.sendCount++;
        this.lastSend = {
            text: _text,
            messageId,
            ...(options?.contextId === undefined ? {} : { contextId: options.contextId }),
            ...(options?.op === undefined ? {} : { op: options.op }),
        };
        return { taskId: 'task-1', contextId: options?.contextId ?? 'ctx-1' };
    }
    async get(): Promise<A2aClientTask> {
        this.calls.push('get');
        const next = this.states.length > 1 ? this.states.shift() : this.states[0];
        if (next === undefined) throw new Error('no fake task state');
        return {
            ...next,
            ...(this.remoteBranch === undefined ? {} : { remoteBranch: this.remoteBranch }),
        } as A2aClientTask;
    }
    async cancel(): Promise<void> {
        this.calls.push('cancel');
    }
}

async function harness(
    options: {
        env?: Record<string, string>;
        client?: FakeClient;
        now?: () => number;
        sleep?: () => Promise<void>;
        cardRefs?: () => Promise<string>;
        /** A real client (loopback HTTP) instead of the fake; `client` keeps the call recorder. */
        transportClient?: A2aClient;
    } = {},
) {
    let db: DbAdapter | undefined;
    const getDb = async () => (db ??= await createMigratedDb({ url: ':memory:' }));
    const client = options.client ?? new FakeClient();
    const cwd = mkdtempSync(join(tmpdir(), 'spur-a2a-transport-'));
    workspaces.push(cwd);
    const transport = new A2aMemberTransport({
        cwd,
        getDb,
        env: options.env ?? { REMOTE_TOKEN: 'secret-value' },
        client: options.transportClient ?? client,
        pollIntervalMs: 1,
        sleep: options.sleep ?? (async () => undefined),
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(options.cardRefs !== undefined ? { cardRefs: options.cardRefs } : {}),
    });
    const inbox = new InboxService({ getDb });
    const tasks = {
        send: async (
            member: { instanceId: string },
            message: { messageId: string; from: string; body: string },
            options: { requestKey?: string; taskId?: string; parentRunId?: string } = {},
        ) => {
            const sent = await inbox.send({
                from: message.from,
                to: member.instanceId,
                body: message.body,
                kind: 'request',
                ...(options.requestKey !== undefined ? { requestKey: options.requestKey } : {}),
                ...(options.taskId !== undefined ? { taskId: options.taskId } : {}),
                ...(options.parentRunId !== undefined ? { parentRunId: options.parentRunId } : {}),
            });
            return accepted(sent.message.id);
        },
    };
    return { transport, inbox, tasks, client, getDb: async () => await getDb() };
}

/**
 * The sender's four words, read here independently from the outcome (a test oracle: the production
 * adapters each read the same vocabulary inline, G82 1545).
 */
function legacyWord(outcome: A2aTaskOutcome): 'completed' | 'failed' | 'not-started' | 'outcome-unknown' {
    if (notStartedOutcome(outcome)) return 'not-started';
    if (completedOutcome(outcome)) return 'completed';
    if (failedOutcome(outcome)) return 'failed';
    return unknownOutcome(outcome) ? 'outcome-unknown' : 'outcome-unknown';
}

describe('1334 design §4.2: A2A task states map to the existing receipt vocabulary', () => {
    test('completed carries joined artifact text', () => {
        expect(terminalOf(task('TASK_STATE_COMPLETED', 'one\ntwo'))).toMatchObject({
            state: 'TASK_STATE_COMPLETED',
            output: 'one\ntwo',
        });
    });
    test.each([
        ['TASK_STATE_FAILED', 'TASK_STATE_FAILED', 'remote TASK_STATE_FAILED'],
        // A canceled or rejected task is terminal and not a success; the sender's retry rule reads it
        // through the outcome readers, which is why the state, not the word, is the contract.
        ['TASK_STATE_REJECTED', 'TASK_STATE_FAILED', 'remote TASK_STATE_REJECTED'],
        ['TASK_STATE_CANCELED', 'TASK_STATE_CANCELED', 'canceled'],
        ['TASK_STATE_AUTH_REQUIRED', 'TASK_STATE_FAILED', 'needs-auth'],
    ])('%s is a definite terminal outcome', (state, expectedState, reason) => {
        expect(terminalOf(task(state))).toMatchObject({ state: expectedState, reason });
    });
    test('G82 1547 R4: input-required is a pause, never a cancel and never a failure', () => {
        const paused = terminalOf({ ...task('TASK_STATE_INPUT_REQUIRED'), statusMessage: 'which branch?' });
        expect(paused).toMatchObject({ state: 'TASK_STATE_INPUT_REQUIRED', reason: 'which branch?', cancel: false });
    });
    test('a nonterminal state has no receipt yet', () => {
        expect(terminalOf(task('TASK_STATE_WORKING'))).toBeNull();
    });
});

describe('1334: one keyed inbox request becomes one A2A turn', () => {
    test('G84: a remote turn forwards the stored operation with its rendered text', async () => {
        const h = await harness();
        const op = { schema: 'spur.op/v1', type: 'task', id: '1582', action: 'verify' } as const;
        const { message } = await h.inbox.send({
            from: 'operator',
            to: MEMBER.instanceId,
            kind: 'request',
            body: '/sp:dev-verify 1582',
            op: JSON.stringify(op),
        });
        await h.transport.runMessage(MEMBER, message.id);
        expect(h.client.lastSend).toMatchObject({ text: message.body, op });
    });

    test('AC1/AC2: completed work persists remote identity BEFORE the wait and returns artifact text', async () => {
        const h = await harness();
        const result = await h.transport.dispatch(MEMBER, 'read only question', {
            tasks: h.tasks,
            fromId: 'operator',
            requestKey: 'run-1/review',
        });
        expect(result).toMatchObject({
            state: 'TASK_STATE_COMPLETED',
            remoteTaskId: 'task-1',
            output: 'answer',
        });
        expect(h.client.calls[0]).toBe('card');
        expect(h.client.sendCount).toBe(1);
        const rows = await new CoordinationRunDao(await h.getDb()).listByMessageId(result.messageId);
        expect(rows[0]).toMatchObject({ status: 'exited', remote_task_id: 'task-1', remote_context_id: 'ctx-1' });
        expect(await h.transport.outputForRun(rows[0]?.run_id ?? '')).toBe('answer');
        expect(await h.transport.outputForRun('missing-run')).toBeUndefined();
        const message = await h.inbox.get(result.messageId);
        expect(message?.status).toBe('delivered');
        const thread = await h.inbox.thread(result.messageId);
        expect(thread.some((row) => row.inReplyTo === result.messageId && row.body === 'answer')).toBe(true);
    });

    test('AC3: a wait deadline is outcome-unknown and a restart re-attaches without a second send', async () => {
        const client = new FakeClient();
        client.states = [task('TASK_STATE_WORKING'), task('TASK_STATE_WORKING'), task('TASK_STATE_COMPLETED')];
        // 1555 R9: the budget is one absolute deadline, so time must advance where a turn waits —
        // the poll sleep — not on every clock read.
        let clock = 0;
        const h = await harness({
            client,
            now: () => clock,
            sleep: async () => {
                clock += 10;
            },
        });
        const first = await h.transport.dispatch(MEMBER, 'read only question', {
            tasks: h.tasks,
            fromId: 'operator',
            requestKey: 'run-2/review',
            timeoutMs: 15,
        });
        expect(legacyWord(first)).toBe('outcome-unknown');
        const running = await new CoordinationRunDao(await h.getDb()).getByRunId(first.metadata.runId ?? '');
        expect(running).toMatchObject({ status: 'running', remote_task_id: 'task-1' });
        const second = await h.transport.runMessage(MEMBER, first.messageId, { timeoutMs: 100 });
        expect(legacyWord(second)).toBe('completed');
        expect(client.sendCount).toBe(1);
        expect((await new CoordinationRunDao(await h.getDb()).getByRunId(first.metadata.runId ?? ''))?.status).toBe(
            'exited',
        );
    });

    test('AC4: a transport error after a task id exists is outcome-unknown, never a re-send', async () => {
        const client = new FakeClient();
        client.get = async () => {
            throw new Error('connection reset');
        };
        const h = await harness({ client });
        const first = await h.transport.dispatch(MEMBER, 'read only question', {
            tasks: h.tasks,
            fromId: 'operator',
            requestKey: 'run-3/review',
        });
        expect(legacyWord(first)).toBe('outcome-unknown');
        const second = await h.transport.runMessage(MEMBER, first.messageId);
        expect(legacyWord(second)).toBe('outcome-unknown');
        expect(client.sendCount).toBe(1);
    });

    test('1547 R4: input-required pauses the conversation; auth-required still fails closed', async () => {
        const inputClient = new FakeClient();
        inputClient.states = [task('TASK_STATE_INPUT_REQUIRED')];
        const inputHarness = await harness({ client: inputClient });
        const input = await inputHarness.transport.dispatch(MEMBER, 'read only question', {
            tasks: inputHarness.tasks,
            fromId: 'operator',
        });
        // Not a failure and NOT cancelled: the member still holds the task and waits for the answer.
        expect(input.state).toBe('TASK_STATE_INPUT_REQUIRED');
        expect(inputClient.calls).not.toContain('cancel');

        const authClient = new FakeClient();
        authClient.states = [task('TASK_STATE_AUTH_REQUIRED')];
        const authHarness = await harness({ client: authClient });
        const auth = await authHarness.transport.dispatch(MEMBER, 'read only question', {
            tasks: authHarness.tasks,
            fromId: 'operator',
        });
        expect(auth).toMatchObject({ state: 'TASK_STATE_FAILED', metadata: { reason: 'needs-auth' } });
    });

    test('R6: unreachable card / missing auth is not-started, names the member and stores no secret', async () => {
        const client = new FakeClient();
        client.cardError = new Error('a2a binary not found');
        const h = await harness({ client });
        const result = await h.transport.dispatch(MEMBER, 'read only question', {
            tasks: h.tasks,
            fromId: 'operator',
        });
        expect(legacyWord(result)).toBe('not-started');
        expect(result.metadata.reason).toContain(MEMBER.instanceId);
        expect(result.metadata.reason).not.toContain('secret-value');
        expect(client.sendCount).toBe(0);
        expect(await new CoordinationRunDao(await h.getDb()).listByMessageId(result.messageId)).toEqual([]);
        expect((await h.inbox.get(result.messageId))?.status).toBe('failed');
    });

    test('R8: a transport error is redacted with the environment-held credential', async () => {
        const client = new FakeClient();
        client.cardError = new Error('server rejected secret-value');
        const h = await harness({ client });
        const result = await h.transport.dispatch(MEMBER, 'read only question', {
            tasks: h.tasks,
            fromId: 'operator',
        });
        expect(result.metadata.reason).not.toContain('secret-value');
        expect(result.metadata.reason).toContain('[redacted]');
    });

    test('AC5: worktree-mutating work is refused before card resolution or send', async () => {
        const h = await harness();
        const result = await h.transport.dispatch(MEMBER, 'write a file', {
            tasks: h.tasks,
            fromId: 'operator',
            work: { expectFiles: ['answer.txt'], requireDiff: true, ownedSections: ['Solution'] },
        });
        expect(legacyWord(result)).toBe('not-started');
        expect(result.metadata.reason).toContain('read-only');
        expect(h.client.calls).toEqual(['card']);
        expect(h.client.sendCount).toBe(0);
    });

    test('R7/R4: a write-fenced member accepts mutating work and returns the remote branch', async () => {
        const client = new FakeClient();
        client.extensions = ['urn:spur:write-fencing:v1'];
        client.remoteBranch = 'sp/remote-e2e';
        const h = await harness({ client });
        const result = await h.transport.dispatch(MEMBER, 'mutate the remote tree', {
            tasks: h.tasks,
            fromId: 'operator',
            work: { requireDiff: true, expectFiles: ['answer.txt'] },
        });
        expect(legacyWord(result)).toBe('completed');
        expect(result.metadata.remoteBranch).toBe('sp/remote-e2e');
        expect(client.sendCount).toBe(1);
    });

    test('R10/1546 R4: doctor reports native card reachability, protocol version and auth readiness', async () => {
        const h = await harness();
        expect(await h.transport.doctor(MEMBER)).toMatchObject({
            cardReachable: true,
            protocolVersion: '1.0',
            auth: 'bearer',
            authReady: true,
        });
        h.client.cardError = new Error('connection refused');
        expect(await h.transport.doctor(MEMBER)).toMatchObject({ cardReachable: false });
    });

    test('existing terminal receipts and enqueue failures return without another remote call', async () => {
        const h = await harness();
        const completed = await h.transport.dispatch(MEMBER, 'read only', {
            tasks: h.tasks,
            fromId: 'operator',
            requestKey: 'terminal/one',
        });
        const calls = [...h.client.calls];
        expect(await h.transport.runMessage(MEMBER, completed.messageId)).toMatchObject({
            state: 'TASK_STATE_COMPLETED',
            metadata: { runId: completed.metadata.runId },
        });
        expect(h.client.calls).toEqual(calls);
        const failed = await h.transport.dispatch(MEMBER, 'read only', {
            tasks: {
                send: async () => {
                    throw new Error('inbox offline');
                },
            },
            fromId: 'operator',
        });
        // G82 1545: an unkeyed dispatch names its client identity instead of carrying an empty id.
        expect(failed).toMatchObject({ state: 'TASK_STATE_REJECTED', messageId: 'proj-remote/turn' });
        expect(failed.metadata.reason).toContain('inbox offline');
        expect(await h.transport.runMessage(MEMBER, 'missing-message')).toMatchObject({
            state: 'TASK_STATE_FAILED',
            metadata: { reason: 'inbox request not found' },
        });
        expect(await h.transport.runMessage({ ...MEMBER, a2a: undefined }, 'x')).toMatchObject({
            state: 'TASK_STATE_FAILED',
            metadata: { reason: 'member "proj-remote" has no a2a declaration' },
        });
    });

    test('a completed re-attach preserves the remote branch without another remote call', async () => {
        const client = new FakeClient();
        client.remoteBranch = 'sp/remote-e2e';
        const h = await harness({ client });
        const completed = await h.transport.dispatch(MEMBER, 'mutate and finish', {
            tasks: h.tasks,
            fromId: 'operator',
        });
        const calls = [...client.calls];
        expect(await h.transport.runMessage(MEMBER, completed.messageId)).toMatchObject({
            state: 'TASK_STATE_COMPLETED',
            metadata: { remoteBranch: 'sp/remote-e2e' },
        });
        expect(h.client.calls).toEqual(calls);
    });

    test('a claimed batch and a failed/delivered request with no run keep their distinct outcomes', async () => {
        const h = await harness();
        const first = await h.inbox.send({ from: 'operator', to: MEMBER.instanceId, body: 'one', kind: 'request' });
        const second = await h.inbox.send({ from: 'operator', to: MEMBER.instanceId, body: 'two', kind: 'request' });
        const claims = [first.message.id, second.message.id].map((id) => ({ id, attempts: 1 }));
        const results = await h.transport.runClaimed(MEMBER, claims);
        expect(results.map((result) => legacyWord(result))).toEqual(['completed', 'completed']);
        expect(h.client.sendCount).toBe(2);
        const failed = await h.inbox.send({ from: 'operator', to: MEMBER.instanceId, body: 'failed', kind: 'request' });
        const failedClaim = await h.inbox.claimById(failed.message.id);
        expect(failedClaim).not.toBeNull();
        if (failedClaim !== null) await h.inbox.settle([failedClaim], 'not-started', 'definite refusal');
        expect(await h.transport.runMessage(MEMBER, failed.message.id)).toMatchObject({
            state: 'TASK_STATE_REJECTED',
            metadata: { outcome: 'not-started', reason: 'definite refusal' },
        });
        const delivered = await h.inbox.send({
            from: 'operator',
            to: MEMBER.instanceId,
            body: 'delivered',
            kind: 'request',
        });
        const deliveredClaim = await h.inbox.claimById(delivered.message.id);
        expect(deliveredClaim).not.toBeNull();
        if (deliveredClaim !== null) await h.inbox.settle([deliveredClaim], 'accepted');
        expect(legacyWord(await h.transport.runMessage(MEMBER, delivered.message.id))).toBe('outcome-unknown');
    });

    test("another worker's claimed row is never sent twice; only its owner may drive it", async () => {
        const h = await harness();
        const sent = await h.inbox.send({
            from: 'operator',
            to: MEMBER.instanceId,
            body: 'claimed elsewhere',
            kind: 'request',
        });
        const ownerClaim = await h.inbox.claimById(sent.message.id);
        expect(ownerClaim).not.toBeNull();
        const direct = await h.transport.runMessage(MEMBER, sent.message.id);
        expect(legacyWord(direct)).toBe('outcome-unknown');
        expect(h.client.sendCount).toBe(0);
        if (ownerClaim !== null) {
            const [driven] = await h.transport.runClaimed(MEMBER, [ownerClaim]);
            expect(driven === undefined ? undefined : legacyWord(driven)).toBe('completed');
            expect(h.client.sendCount).toBe(1);
        }
    });

    test('a failed project address settles a claimed request before the next claim runs', async () => {
        let lookups = 0;
        const h = await harness({
            cardRefs: async () => {
                if (++lookups === 1) throw new Error('gateway unavailable');
                return 'http://127.0.0.1:18081';
            },
        });
        const member = { ...MEMBER, a2a: undefined, project: 'remote-project', member: 'worker' };
        const first = await h.inbox.send({ from: 'operator', to: member.instanceId, body: 'first', kind: 'request' });
        const second = await h.inbox.send({ from: 'operator', to: member.instanceId, body: 'second', kind: 'request' });
        const firstClaim = await h.inbox.claimById(first.message.id);
        const secondClaim = await h.inbox.claimById(second.message.id);
        if (firstClaim === null || secondClaim === null) throw new Error('fixture claim failed');
        const receipts = await h.transport.runClaimed(member, [firstClaim, secondClaim]);
        expect(receipts.map((receipt) => legacyWord(receipt))).toEqual(['not-started', 'completed']);
        expect((await h.inbox.get(first.message.id))?.status).toBe('failed');
        expect(h.client.sendCount).toBe(1);
    });

    test('an unexpected post-enqueue error is outcome-unknown, never a not-started retry', async () => {
        const h = await harness();
        h.transport.runMessage = async () => {
            throw new Error('database disappeared after send');
        };
        const result = await h.transport.dispatch(MEMBER, 'read only', {
            tasks: h.tasks,
            fromId: 'operator',
            requestKey: 'post-enqueue/error',
        });
        expect(legacyWord(result)).toBe('outcome-unknown');
        expect(result.messageId).not.toBe('');
    });

    test('doctor resolves the credential natively and redacts a card failure', async () => {
        const client = new FakeClient();
        client.cardError = new Error('secret-value rejected');
        const h = await harness({ client });
        expect(await h.transport.doctor(MEMBER)).toMatchObject({
            cardReachable: false,
            auth: 'bearer',
            authReady: true,
            reason: '[redacted] rejected',
        });
    });
});

/**
 * 1395 R2: a `project`-addressed member has no literal card URL, so the transport resolves it per
 * dispatch through the injected resolver — the same `-a` argument an `a2a` value would produce, never
 * a cached URL (a re-prefixed or restarted target must keep working).
 */
describe('1395 R2: project-addressed member resolves its card per dispatch', () => {
    const PROJECT_MEMBER: ResolvedFleetMember = {
        instanceId: 'proj-tslibs',
        localId: 'tslibs',
        executor: '',
        enabled: true,
        writeCapable: false,
        capabilityState: 'unavailable',
        project: 'ts-libs',
        member: 'coder',
        authEnv: 'REMOTE_TOKEN',
    };

    test('hands the resolved URL to the a2a CLI exactly as a declared a2a value would', async () => {
        const seen: unknown[] = [];
        const client = new FakeClient();
        const cardRefs = async (member: { instanceId: string }) => {
            seen.push(member.instanceId);
            return `http://localhost:3000/tslibs/a2a/members/ts-libs-coder/.well-known/agent-card.json`;
        };
        let db: DbAdapter | undefined;
        const getDb = async () => (db ??= await createMigratedDb({ url: ':memory:' }));
        const transport = new A2aMemberTransport({
            cwd: '/tmp/a2a-test',
            getDb,
            env: { REMOTE_TOKEN: 'secret-value' },
            client,
            pollIntervalMs: 1,
            sleep: async () => undefined,
            cardRefs,
        });
        const inbox = new InboxService({ getDb });
        const tasks = {
            send: async (member: { instanceId: string }, message: { from: string; body: string }) => {
                const sent = await inbox.send({
                    from: message.from,
                    to: member.instanceId,
                    body: message.body,
                    kind: 'request',
                });
                return accepted(sent.message.id);
            },
        };
        const card = await client.card();
        expect(card.protocolVersion).toBe('1.0');
        const result = await transport.dispatch(PROJECT_MEMBER, 'ping', { tasks, fromId: 'operator' });
        expect(result).toMatchObject({ state: 'TASK_STATE_COMPLETED' });
        // The fake CLI records the member it was handed; the resolver ran once per invocation.
        expect(seen).toEqual(['proj-tslibs']);
    });
});

describe('1547 R2/R3/R4: streaming, card skills and the input-required bridge', () => {
    test('skill ids and tags are read once from the card and cached', async () => {
        const client = new FakeClient();
        client.skills = [{ id: 'upstream-fix', tags: ['code', 'python'] }];
        const h = await harness({ client });
        expect(await h.transport.cardSkills(MEMBER)).toEqual(['upstream-fix', 'code', 'python']);
        const cardsAfterFirst = client.calls.filter((call) => call === 'card').length;
        await h.transport.cardSkills(MEMBER);
        expect(client.calls.filter((call) => call === 'card').length).toBe(cardsAfterFirst);
    });

    test('a card that advertises streaming drives the wait, not the poll', async () => {
        const client = new FakeClient();
        client.streaming = true;
        client.streamStates = ['TASK_STATE_WORKING', 'TASK_STATE_COMPLETED'];
        const h = await harness({ client });
        const result = await h.transport.dispatch(MEMBER, 'read only', {
            tasks: h.tasks,
            fromId: 'operator',
            requestKey: 'stream/one',
        });
        expect(legacyWord(result)).toBe('completed');
        expect(client.calls.filter((call) => call === 'subscribe')).toHaveLength(1);
    });

    test('an INPUT_REQUIRED task is neither cancelled nor failed, and its handle is persisted', async () => {
        const client = new FakeClient();
        client.states = [{ ...task('TASK_STATE_INPUT_REQUIRED'), statusMessage: 'which branch?' }];
        const h = await harness({ client });
        const result = await h.transport.dispatch(MEMBER, 'read only', {
            tasks: h.tasks,
            fromId: 'operator',
            requestKey: 'input/one',
        });
        expect(result.state).toBe('TASK_STATE_INPUT_REQUIRED');
        expect(result.inputRequired).toMatchObject({ prompt: 'which branch?', contextId: 'ctx-1' });
        expect(client.calls).not.toContain('cancel');
        const handle = await h.transport.inputRequired(result.inputRequired?.runId ?? '');
        expect(handle).toMatchObject({ taskId: 'task-1', memberId: MEMBER.instanceId });
    });

    test('resumeInput answers the same contextId and reads the terminal state', async () => {
        const client = new FakeClient();
        client.states = [{ ...task('TASK_STATE_INPUT_REQUIRED') }];
        const h = await harness({ client });
        const paused = await h.transport.dispatch(MEMBER, 'read only', {
            tasks: h.tasks,
            fromId: 'operator',
            requestKey: 'input/two',
        });
        const handle = paused.inputRequired;
        if (handle === undefined) throw new Error('expected an input-required handle');
        // 1555 R7 re-reads the paused task before answering, so the pause is still INPUT_REQUIRED
        // at answer time and the terminal state arrives after the send.
        client.states = [task('TASK_STATE_INPUT_REQUIRED'), task('TASK_STATE_COMPLETED')];
        const resumed = await h.transport.resumeInput(MEMBER, handle, 'use main');
        expect(client.lastSend).toMatchObject({ text: 'use main', contextId: 'ctx-1' });
        expect(legacyWord(resumed)).toBe('completed');
    });
});

// 1555 R9 (F10): a remote that accepts the message and then goes silent used to hold the dispatch
// past its declared budget — the stream's `read()` and the task body were both unbounded. The bound
// is now one absolute deadline shared by preflight, send, subscribe and every poll.
describe('1555 R9: a silent remote cannot hold a dispatch past its budget', () => {
    test('a native continuation sends the original task and conversation identities', async () => {
        let received: Record<string, unknown> = {};
        const server = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            async fetch(request) {
                received = ((await request.json()) as { message: Record<string, unknown> }).message;
                return Response.json({ task: { id: 'original-task', contextId: 'original-context' } });
            },
        });
        try {
            const client = new A2aHttpClient({ env: {} });
            await client.send(
                { ...MEMBER, a2a: `http://127.0.0.1:${server.port}`, authEnv: undefined },
                'answer',
                'answer-1',
                { taskId: 'original-task', contextId: 'original-context' },
            );
            expect(received).toMatchObject({ taskId: 'original-task', contextId: 'original-context' });
        } finally {
            await server.stop(true);
        }
    });

    test('a hung status stream falls back to bounded polling and ends outcome-unknown in time', async () => {
        let polls = 0;
        const ssePaths = new Set(['/tasks/remote-1:subscribe', '/tasks/remote-1']);
        const server = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            idleTimeout: 0,
            fetch(request) {
                const path = new URL(request.url).pathname;
                if (path === '/.well-known/agent-card.json') {
                    return Response.json({
                        supportedInterfaces: [{ protocolVersion: '1.0' }],
                        capabilities: { streaming: true },
                    });
                }
                if (path === '/message:send') {
                    return Response.json({ task: { id: 'remote-1', contextId: 'ctx-1' } });
                }
                if (path === '/tasks/remote-1') {
                    polls += 1;
                    return Response.json({
                        id: 'remote-1',
                        contextId: 'ctx-1',
                        status: { state: 'TASK_STATE_WORKING' },
                    });
                }
                if (ssePaths.has(path)) {
                    return new Response(
                        new ReadableStream({
                            start(controller) {
                                controller.enqueue(new TextEncoder().encode(': open\n\n'));
                                // Never a data frame, never a close.
                            },
                        }),
                        { headers: { 'content-type': 'text/event-stream' } },
                    );
                }
                return Response.json({});
            },
        });
        try {
            const transportClient = new A2aHttpClient({ env: {} });
            const h = await harness({ transportClient });
            // The real loopback peer is the member's card origin; no credential is declared.
            const remote = { ...MEMBER, a2a: `http://127.0.0.1:${server.port}`, authEnv: undefined };
            const started = Date.now();
            const outcome = await h.transport.dispatch(remote, 'read only question', {
                tasks: h.tasks,
                fromId: 'operator',
                requestKey: 'run-9/review',
                timeoutMs: 400,
            });
            const elapsed = Date.now() - started;
            expect(legacyWord(outcome)).toBe('outcome-unknown');
            expect(polls).toBeGreaterThan(0);
            // The stream reserves time for polling; the whole dispatch stays inside its own budget.
            expect(elapsed).toBeLessThan(4_000);
        } finally {
            await server.stop(true);
        }
    }, 15_000);
});

// 1555 R7 (F7): an answer must reach the conversation that asked, exactly once per question. Before
// this, `resumeInput` sent into whatever task id it was handed: an answer for another conversation, an
// already-terminal task or a wrong member still produced a request, and a member asking twice used the
// same message key for both answers, so the second could be suppressed as a duplicate.
describe('1555 R7: an answer reaches the conversation that asked', () => {
    const paused = (overrides: Partial<A2aClientTask> = {}): A2aClientTask => ({
        ...task('TASK_STATE_INPUT_REQUIRED'),
        ...overrides,
    });

    async function pausedHandle(): Promise<{
        h: Awaited<ReturnType<typeof harness>>;
        handle: { taskId: string; contextId: string; round?: number };
    }> {
        const client = new FakeClient();
        client.states = [paused()];
        const h = await harness({ client });
        const result = await h.transport.dispatch(MEMBER, 'read only', {
            tasks: h.tasks,
            fromId: 'operator',
            requestKey: 'input/r7',
        });
        const handle = result.inputRequired;
        if (handle === undefined) throw new Error('expected an input-required handle');
        return { h, handle };
    }

    test('a terminal task is never answered', async () => {
        const { h, handle } = await pausedHandle();
        h.client.states = [task('TASK_STATE_COMPLETED')];
        const outcome = await h.transport.resumeInput(MEMBER, handle, 'use main');
        expect(legacyWord(outcome)).toBe('outcome-unknown');
        expect(outcome.metadata.reason).toContain('is not waiting for input');
        expect(h.client.sendCount).toBe(1); // the original dispatch only
        expect(h.client.calls.filter((call) => call.startsWith('send:'))).toHaveLength(1);
    });

    test('an answer whose context moved is never sent', async () => {
        const { h, handle } = await pausedHandle();
        h.client.states = [paused({ contextId: 'ctx-other' })];
        const outcome = await h.transport.resumeInput(MEMBER, handle, 'use main');
        expect(outcome.metadata.reason).toContain('belongs to another conversation');
        expect(h.client.sendCount).toBe(1);
    });

    test('the answer key is per round, so a second question is still answerable', async () => {
        const { h, handle } = await pausedHandle();
        h.client.states = [paused(), task('TASK_STATE_COMPLETED')];
        await h.transport.resumeInput(MEMBER, { ...handle, round: 1 }, 'first answer');
        h.client.states = [paused(), task('TASK_STATE_COMPLETED')];
        await h.transport.resumeInput(MEMBER, { ...handle, round: 2 }, 'second answer');
        const sends = h.client.calls.filter((call) => call.startsWith('send:'));
        expect(sends).toEqual(['send:input/r7', 'send:task-1:answer:1', 'send:task-1:answer:2']);
    });

    test('replaying the same answer reuses its round key instead of minting a new one', async () => {
        const { h, handle } = await pausedHandle();
        h.client.states = [paused(), task('TASK_STATE_COMPLETED')];
        await h.transport.resumeInput(MEMBER, { ...handle, round: 1 }, 'use main');
        h.client.states = [paused(), task('TASK_STATE_COMPLETED')];
        await h.transport.resumeInput(MEMBER, { ...handle, round: 1 }, 'use main');
        const answers = h.client.calls.filter((call) => call.startsWith('send:task-1:answer'));
        expect(answers).toEqual(['send:task-1:answer:1', 'send:task-1:answer:1']);
    });

    test('a persisted handle carries the round a second question continues from', async () => {
        const client = new FakeClient();
        client.states = [paused(), paused()];
        const h = await harness({ client });
        const first = await h.transport.dispatch(MEMBER, 'read only', {
            tasks: h.tasks,
            fromId: 'operator',
            requestKey: 'input/r7-rounds',
        });
        const runId = first.inputRequired?.runId ?? '';
        expect((await h.transport.inputRequired(runId))?.round).toBe(1);
        await h.transport.clearInputRequired(runId);
        expect(await h.transport.inputRequired(runId)).toBeNull();
    });

    test('the production receiver binding resumes and settles the original Inbox row in SQLite', async () => {
        const h = await harness();
        h.client.states = [paused(), task('TASK_STATE_COMPLETED', 'finished')];
        const original = (
            await h.inbox.send({
                from: 'caller',
                to: MEMBER.instanceId,
                body: 'question',
                requestKey: 'receiver/original',
            })
        ).message;
        const claim = await h.inbox.claimById(original.id);
        expect(claim).not.toBeNull();
        const runId = 'receiver-run';
        await new CoordinationRunDao(await h.getDb()).insertStart({
            specId: MEMBER.instanceId,
            agentKind: 'a2a',
            processId: null,
            runId,
            generation: 1,
            startedAt: new Date().toISOString(),
            messageIds: [original.id],
            remoteTaskId: 'task-1',
            remoteContextId: 'ctx-1',
        });
        const answer = await h.inbox.reply(original.id, MEMBER.instanceId, 'answer');
        const receiver = createA2aContinuationReceiver({
            getDb: h.getDb,
            members: async () => [MEMBER],
            transport: h.transport,
        });
        await receiver({
            member: MEMBER,
            original,
            answer,
            answerText: answer.body,
            contextId: 'ctx-1',
            round: 1,
            handle: {
                prompt: 'Which branch?',
                contextId: 'ctx-1',
                taskId: 'task-1',
                memberId: MEMBER.instanceId,
                round: 1,
                runId,
            },
        });
        expect(h.client.lastSend).toMatchObject({
            messageId: 'task-1:answer:1',
            contextId: 'ctx-1',
        });
        expect((await new CoordinationRunDao(await h.getDb()).getByRunId(runId))?.status).toBe('exited');
        expect((await h.inbox.get(original.id))?.status).toBe('delivered');
        expect(await h.transport.outputForRun(runId)).toBe('finished');
        expect((await h.inbox.thread(original.id)).some((row) => row.body === 'finished')).toBe(true);
    });
});

/**
 * 1667 R2 — the transport deps events sink reaches the default native client; credential
 * resolution stays part of the measured call and a throwing sink never changes the outcome.
 */
describe('1667 R2: A2aMemberTransport deps.events wiring', () => {
    test('doctor card resolution records one outbound card event and a throwing sink keeps the outcome', async () => {
        const server = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            fetch(request) {
                if (new URL(request.url).pathname.endsWith('.well-known/agent-card.json')) {
                    return Response.json({ supportedInterfaces: [{ protocolVersion: '1.0' }] });
                }
                return new Response('{}', { status: 404 });
            },
        });
        const cwd = mkdtempSync(join(tmpdir(), 'spur-a2a-transport-'));
        workspaces.push(cwd);
        try {
            const events: Array<{ name: string; payload: Record<string, unknown> }> = [];
            let db: DbAdapter | undefined;
            const getDb = async () => (db ??= await createMigratedDb({ url: ':memory:' }));
            const member = { ...MEMBER, a2a: `http://127.0.0.1:${server.port}` };
            const transport = new A2aMemberTransport({
                cwd,
                getDb,
                env: { REMOTE_TOKEN: 'secret-value' },
                events: {
                    emit: (name, payload) => {
                        events.push({ name, payload });
                    },
                },
            });
            const readiness = await transport.doctor(member);
            expect(readiness.cardReachable).toBe(true);
            expect(events).toHaveLength(1);
            expect(events[0]?.name).toBe('a2a.request.completed');
            expect(events[0]?.payload).toMatchObject({
                direction: 'outbound',
                operation: 'card',
                outcome: 'success',
                statusCode: 200,
                member: 'proj-remote',
            });

            const throwing = new A2aMemberTransport({
                cwd,
                getDb,
                env: { REMOTE_TOKEN: 'secret-value' },
                events: {
                    emit: () => {
                        throw new Error('sink down');
                    },
                },
            });
            expect((await throwing.doctor(member)).cardReachable).toBe(true);
        } finally {
            await server.stop(true);
        }
    });
});

/**
 * G93 1710: an imported peer member is an ordinary remote member whose card is the LOCAL gateway
 * route. The local gateway hop carries the machine-local loopback credential (never a peer token),
 * an unavailable peer is refused before any send, and an ambiguous send is outcome-unknown with no
 * resend — only an answered refusal is not-started.
 */
describe('1710: imported peer member delivery through the local gateway', () => {
    interface GatewayServer {
        port: number;
        calls: Array<{ method: string; path: string; authorization?: string }>;
        stop: () => void;
    }

    function startGatewayStub(options: { sendStatus?: number } = {}): GatewayServer {
        const calls: GatewayServer['calls'] = [];
        const server = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            async fetch(request) {
                const url = new URL(request.url);
                calls.push({
                    method: request.method,
                    path: url.pathname,
                    ...(request.headers.get('authorization') === null
                        ? {}
                        : { authorization: request.headers.get('authorization') as string }),
                });
                if (url.pathname.endsWith('/.well-known/agent-card.json')) {
                    return Response.json({ protocolVersion: '1.0', capabilities: { extensions: [] } });
                }
                if (url.pathname.endsWith('/message:send')) {
                    if (options.sendStatus !== undefined) {
                        return Response.json(
                            { error: { code: 'PEER_UNAVAILABLE', message: 'Peer "beta-peer" is unavailable' } },
                            { status: options.sendStatus },
                        );
                    }
                    return Response.json({ task: { id: 'task-1', contextId: 'ctx-1' } });
                }
                if (url.pathname.endsWith('/tasks/task-1')) {
                    return Response.json({
                        id: 'task-1',
                        contextId: 'ctx-1',
                        status: { state: 'TASK_STATE_COMPLETED' },
                        artifacts: [{ parts: [{ text: 'routed answer' }] }],
                    });
                }
                return new Response('not found', { status: 404 });
            },
        });
        return { port: server.port ?? 0, calls, stop: () => server.stop(true) };
    }

    function importedRow(overrides: Partial<ImportedMemberRow> = {}): ImportedMemberRow {
        return {
            peerId: 'P1',
            peerName: 'beta-peer',
            projectPrefix: '/alpha',
            instanceId: 'alpha-coder',
            agent: 'claude',
            capabilities: [],
            state: 'declared',
            available: true,
            ...overrides,
        };
    }

    function importedMember(row: ImportedMemberRow = importedRow()): ResolvedFleetMember {
        return {
            instanceId: row.instanceId,
            executor: '',
            remote: true,
            enabled: true,
            writeCapable: false,
            capabilityState: 'unavailable',
            imported: row,
        };
    }

    test('sends through the gateway route with the machine-local token, never a peer credential', async () => {
        const home = mkdtempSync(join(tmpdir(), 'spur-imported-hop-'));
        workspaces.push(home);
        const env = { HOME: home };
        const localToken = ensureLocalToken(env);
        const gateway = startGatewayStub();
        try {
            const client = new A2aHttpClient({ env });
            let db: DbAdapter | undefined;
            const getDb = async () => (db ??= await createMigratedDb({ url: ':memory:' }));
            const member = importedMember();
            const transport = new A2aMemberTransport({
                cwd: home,
                getDb,
                env,
                client,
                pollIntervalMs: 1,
                sleep: async () => undefined,
                cardRefs: async (target) =>
                    `http://localhost:${gateway.port}/beta-peer-alpha/a2a/members/${encodeURIComponent(target.instanceId)}/.well-known/agent-card.json`,
            });
            const inbox = new InboxService({ getDb });
            const tasks = {
                send: async (
                    target: { instanceId: string },
                    message: { messageId: string; from: string; body: string },
                ) => {
                    const sent = await inbox.send({
                        from: message.from,
                        to: target.instanceId,
                        body: message.body,
                        kind: 'request',
                    });
                    return accepted(sent.message.id);
                },
            };
            const result = await transport.dispatch(member, 'do the work', { tasks, fromId: 'operator' });
            expect(result).toMatchObject({ state: 'TASK_STATE_COMPLETED', output: 'routed answer' });
            // Every hop stayed on the imported gateway prefix; no peer host or declared token appeared.
            expect(gateway.calls.map((call) => call.path)).toEqual([
                '/beta-peer-alpha/a2a/members/alpha-coder/.well-known/agent-card.json',
                '/beta-peer-alpha/a2a/members/alpha-coder/message:send',
                '/beta-peer-alpha/a2a/members/alpha-coder/.well-known/agent-card.json',
                '/beta-peer-alpha/a2a/members/alpha-coder/tasks/task-1',
            ]);
            expect(gateway.calls.every((call) => call.authorization === `Bearer ${localToken}`)).toBe(true);
            expect(JSON.stringify(gateway.calls)).not.toContain('127.0.0.1');
            expect(result.metadata.runId).toBeString();
        } finally {
            gateway.stop();
        }
    });

    test('an unavailable peer is refused before any send and never becomes a not-started retry', async () => {
        const client = new FakeClient();
        let sends = 0;
        client.send = async () => {
            sends += 1;
            throw new Error('should not send');
        };
        const h = await harness({
            client,
            cardRefs: async () => {
                throw new Error('peer "beta-peer" is unavailable for imported member "alpha-coder"');
            },
        });
        const result = await h.transport.dispatch(importedMember(importedRow({ available: false })), 'work', {
            tasks: h.tasks,
            fromId: 'operator',
            requestKey: 'imported/unavailable',
        });
        expect(legacyWord(result)).toBe('not-started');
        expect(result.metadata.reason).toContain('beta-peer');
        expect(sends).toBe(0);
        expect((await h.inbox.get(result.messageId))?.status).toBe('failed');
    });

    test('a lost send response is outcome-unknown and the next turn never resends', async () => {
        const client = new FakeClient();
        let sends = 0;
        client.send = async () => {
            sends += 1;
            throw new Error('connection reset');
        };
        const h = await harness({
            client,
            cardRefs: async () => 'http://localhost:3000/beta-peer-alpha/a2a/members/alpha-coder',
        });
        const first = await h.transport.dispatch(importedMember(), 'ambiguous work', {
            tasks: h.tasks,
            fromId: 'operator',
            requestKey: 'imported/lost-response',
        });
        expect(legacyWord(first)).toBe('outcome-unknown');
        expect(sends).toBe(1);
        const second = await h.transport.runMessage(importedMember(), first.messageId);
        expect(legacyWord(second)).toBe('outcome-unknown');
        expect(sends).toBe(1);
    });

    test('an answered refusal from the gateway stays not-started instead of ambiguous', async () => {
        const home = mkdtempSync(join(tmpdir(), 'spur-imported-refusal-'));
        workspaces.push(home);
        const env = { HOME: home };
        ensureLocalToken(env);
        const gateway = startGatewayStub({ sendStatus: 503 });
        try {
            let db: DbAdapter | undefined;
            const getDb = async () => (db ??= await createMigratedDb({ url: ':memory:' }));
            const transport = new A2aMemberTransport({
                cwd: home,
                getDb,
                env,
                client: new A2aHttpClient({ env }),
                pollIntervalMs: 1,
                sleep: async () => undefined,
                cardRefs: async (target) =>
                    `http://localhost:${gateway.port}/beta-peer-alpha/a2a/members/${encodeURIComponent(target.instanceId)}/.well-known/agent-card.json`,
            });
            const inbox = new InboxService({ getDb });
            const tasks = {
                send: async (
                    target: { instanceId: string },
                    message: { messageId: string; from: string; body: string },
                ) => {
                    const sent = await inbox.send({
                        from: message.from,
                        to: target.instanceId,
                        body: message.body,
                        kind: 'request',
                    });
                    return accepted(sent.message.id);
                },
            };
            const result = await transport.dispatch(importedMember(), 'work', {
                tasks,
                fromId: 'operator',
                requestKey: 'imported/refused',
            });
            expect(legacyWord(result)).toBe('not-started');
            expect(result.metadata.reason).toContain('beta-peer');
            expect((await inbox.get(result.messageId))?.status).toBe('failed');
        } finally {
            gateway.stop();
        }
    });

    test('doctor reports the loopback credential and the gateway-resolved card', async () => {
        const client = new FakeClient();
        const h = await harness({
            client,
            cardRefs: async () => 'http://localhost:3000/beta-peer-alpha/a2a/members/alpha-coder',
        });
        expect(await h.transport.doctor(importedMember())).toMatchObject({
            cardReachable: true,
            protocolVersion: '1.0',
            auth: 'loopback',
            authReady: true,
        });
    });
});
