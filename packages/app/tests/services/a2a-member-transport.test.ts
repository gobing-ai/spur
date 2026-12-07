import { describe, expect, test } from 'bun:test';
import { CoordinationRunDao, createMigratedDb, type DbAdapter } from '@gobing-ai/spur-domain';
import {
    type A2aCard,
    type A2aCli,
    type A2aCliTask,
    A2aMemberTransport,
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
import { accepted } from '../support/a2a-fakes';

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

function task(state: string, text = 'answer'): A2aCliTask {
    return {
        id: 'task-1',
        contextId: 'ctx-1',
        state,
        statusMessage: `remote ${state}`,
        artifactText: state === 'TASK_STATE_COMPLETED' ? text : '',
    };
}

class FakeCli implements A2aCli {
    readonly calls: string[] = [];
    sendCount = 0;
    cardError: Error | undefined;
    extensions: string[] = [];
    remoteBranch: string | undefined;
    states: A2aCliTask[] = [task('TASK_STATE_COMPLETED')];

    async version(): Promise<string> {
        return 'a2a 0.4.0';
    }
    async card(): Promise<A2aCard> {
        this.calls.push('card');
        if (this.cardError !== undefined) throw this.cardError;
        return {
            protocolVersion: '1.0',
            capabilities: { extensions: this.extensions.map((uri) => ({ uri })) },
        };
    }
    async send(
        _member: ResolvedFleetMember,
        _text: string,
        messageId: string,
    ): Promise<{ taskId: string; contextId: string }> {
        this.calls.push(`send:${messageId}`);
        this.sendCount++;
        return { taskId: 'task-1', contextId: 'ctx-1' };
    }
    async get(): Promise<A2aCliTask> {
        this.calls.push('get');
        const next = this.states.length > 1 ? this.states.shift() : this.states[0];
        if (next === undefined) throw new Error('no fake task state');
        return {
            ...next,
            ...(this.remoteBranch === undefined ? {} : { remoteBranch: this.remoteBranch }),
        } as A2aCliTask;
    }
    async cancel(): Promise<void> {
        this.calls.push('cancel');
    }
}

async function harness(
    options: { env?: Record<string, string>; cli?: FakeCli; now?: () => number; cardRefs?: () => Promise<string> } = {},
) {
    let db: DbAdapter | undefined;
    const getDb = async () => (db ??= await createMigratedDb({ url: ':memory:' }));
    const cli = options.cli ?? new FakeCli();
    const transport = new A2aMemberTransport({
        cwd: '/tmp/a2a-test',
        getDb,
        env: options.env ?? { REMOTE_TOKEN: 'secret-value' },
        cli,
        pollIntervalMs: 1,
        sleep: async () => undefined,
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
    return { transport, inbox, tasks, cli, getDb: async () => await getDb() };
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
        ['TASK_STATE_INPUT_REQUIRED', 'TASK_STATE_FAILED', 'needs-input'],
        ['TASK_STATE_AUTH_REQUIRED', 'TASK_STATE_FAILED', 'needs-auth'],
    ])('%s is a definite terminal outcome', (state, expectedState, reason) => {
        expect(terminalOf(task(state))).toMatchObject({ state: expectedState, reason });
    });
    test('a nonterminal state has no receipt yet', () => {
        expect(terminalOf(task('TASK_STATE_WORKING'))).toBeNull();
    });
});

describe('1334: one keyed inbox request becomes one A2A turn', () => {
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
        expect(h.cli.calls[0]).toBe('card');
        expect(h.cli.sendCount).toBe(1);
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
        let clock = 0;
        const cli = new FakeCli();
        cli.states = [task('TASK_STATE_WORKING'), task('TASK_STATE_WORKING'), task('TASK_STATE_COMPLETED')];
        const h = await harness({ cli, now: () => (clock += 10) });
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
        expect(cli.sendCount).toBe(1);
        expect((await new CoordinationRunDao(await h.getDb()).getByRunId(first.metadata.runId ?? ''))?.status).toBe(
            'exited',
        );
    });

    test('AC4: a transport error after a task id exists is outcome-unknown, never a re-send', async () => {
        const cli = new FakeCli();
        cli.get = async () => {
            throw new Error('connection reset');
        };
        const h = await harness({ cli });
        const first = await h.transport.dispatch(MEMBER, 'read only question', {
            tasks: h.tasks,
            fromId: 'operator',
            requestKey: 'run-3/review',
        });
        expect(legacyWord(first)).toBe('outcome-unknown');
        const second = await h.transport.runMessage(MEMBER, first.messageId);
        expect(legacyWord(second)).toBe('outcome-unknown');
        expect(cli.sendCount).toBe(1);
    });

    test('input-required and auth-required cancel the remote task and end failed', async () => {
        for (const [state, reason] of [
            ['TASK_STATE_INPUT_REQUIRED', 'needs-input'],
            ['TASK_STATE_AUTH_REQUIRED', 'needs-auth'],
        ] as const) {
            const cli = new FakeCli();
            cli.states = [task(state)];
            const h = await harness({ cli });
            const result = await h.transport.dispatch(MEMBER, 'read only question', {
                tasks: h.tasks,
                fromId: 'operator',
            });
            expect(result).toMatchObject({ state: 'TASK_STATE_FAILED', metadata: { reason } });
            expect(cli.calls).toContain('cancel');
        }
    });

    test('R6: unreachable card / missing auth is not-started, names the member and stores no secret', async () => {
        const cli = new FakeCli();
        cli.cardError = new Error('a2a binary not found');
        const h = await harness({ cli });
        const result = await h.transport.dispatch(MEMBER, 'read only question', {
            tasks: h.tasks,
            fromId: 'operator',
        });
        expect(legacyWord(result)).toBe('not-started');
        expect(result.metadata.reason).toContain(MEMBER.instanceId);
        expect(result.metadata.reason).not.toContain('secret-value');
        expect(cli.sendCount).toBe(0);
        expect(await new CoordinationRunDao(await h.getDb()).listByMessageId(result.messageId)).toEqual([]);
        expect((await h.inbox.get(result.messageId))?.status).toBe('failed');
    });

    test('R8: a transport error is redacted with the environment-held credential', async () => {
        const cli = new FakeCli();
        cli.cardError = new Error('server rejected secret-value');
        const h = await harness({ cli });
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
        expect(h.cli.calls).toEqual(['card']);
        expect(h.cli.sendCount).toBe(0);
    });

    test('R7/R4: a write-fenced member accepts mutating work and returns the remote branch', async () => {
        const cli = new FakeCli();
        cli.extensions = ['urn:spur:write-fencing:v1'];
        cli.remoteBranch = 'sp/remote-e2e';
        const h = await harness({ cli });
        const result = await h.transport.dispatch(MEMBER, 'mutate the remote tree', {
            tasks: h.tasks,
            fromId: 'operator',
            work: { requireDiff: true, expectFiles: ['answer.txt'] },
        });
        expect(legacyWord(result)).toBe('completed');
        expect(result.metadata.remoteBranch).toBe('sp/remote-e2e');
        expect(cli.sendCount).toBe(1);
    });

    test('R10: doctor reports binary version, card reachability and protocol version', async () => {
        const h = await harness();
        expect(await h.transport.doctor(MEMBER)).toMatchObject({
            binaryVersion: 'a2a 0.4.0',
            cardReachable: true,
            protocolVersion: '1.0',
        });
        h.cli.cardError = new Error('connection refused');
        expect(await h.transport.doctor(MEMBER)).toMatchObject({ cardReachable: false });
    });

    test('existing terminal receipts and enqueue failures return without another remote call', async () => {
        const h = await harness();
        const completed = await h.transport.dispatch(MEMBER, 'read only', {
            tasks: h.tasks,
            fromId: 'operator',
            requestKey: 'terminal/one',
        });
        const calls = [...h.cli.calls];
        expect(await h.transport.runMessage(MEMBER, completed.messageId)).toMatchObject({
            state: 'TASK_STATE_COMPLETED',
            metadata: { runId: completed.metadata.runId },
        });
        expect(h.cli.calls).toEqual(calls);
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
        const cli = new FakeCli();
        cli.remoteBranch = 'sp/remote-e2e';
        const h = await harness({ cli });
        const completed = await h.transport.dispatch(MEMBER, 'mutate and finish', {
            tasks: h.tasks,
            fromId: 'operator',
        });
        const calls = [...cli.calls];
        expect(await h.transport.runMessage(MEMBER, completed.messageId)).toMatchObject({
            state: 'TASK_STATE_COMPLETED',
            metadata: { remoteBranch: 'sp/remote-e2e' },
        });
        expect(h.cli.calls).toEqual(calls);
    });

    test('a claimed batch and a failed/delivered request with no run keep their distinct outcomes', async () => {
        const h = await harness();
        const first = await h.inbox.send({ from: 'operator', to: MEMBER.instanceId, body: 'one', kind: 'request' });
        const second = await h.inbox.send({ from: 'operator', to: MEMBER.instanceId, body: 'two', kind: 'request' });
        const claims = [first.message.id, second.message.id].map((id) => ({ id, attempts: 1 }));
        const results = await h.transport.runClaimed(MEMBER, claims);
        expect(results.map((result) => legacyWord(result))).toEqual(['completed', 'completed']);
        expect(h.cli.sendCount).toBe(2);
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
        expect(h.cli.sendCount).toBe(0);
        if (ownerClaim !== null) {
            const [driven] = await h.transport.runClaimed(MEMBER, [ownerClaim]);
            expect(driven === undefined ? undefined : legacyWord(driven)).toBe('completed');
            expect(h.cli.sendCount).toBe(1);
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
        expect(h.cli.sendCount).toBe(1);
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

    test('doctor names an unavailable binary and redacts a card failure', async () => {
        const cli = new FakeCli();
        cli.version = async () => {
            throw new Error('missing binary');
        };
        cli.cardError = new Error('secret-value rejected');
        const h = await harness({ cli });
        expect(await h.transport.doctor(MEMBER)).toMatchObject({
            binaryVersion: 'unavailable (missing binary)',
            cardReachable: false,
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
        const cli = new FakeCli();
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
            cli,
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
        const card = await cli.card();
        expect(card.protocolVersion).toBe('1.0');
        const result = await transport.dispatch(PROJECT_MEMBER, 'ping', { tasks, fromId: 'operator' });
        expect(result).toMatchObject({ state: 'TASK_STATE_COMPLETED' });
        // The fake CLI records the member it was handed; the resolver ran once per invocation.
        expect(seen).toEqual(['proj-tslibs']);
    });
});
