import { describe, expect, test } from 'bun:test';
import { createMigratedDb, WorkerPullClaimDao } from '@gobing-ai/spur-domain';
import { InboxService } from '../../src/services/inbox-service';
import { WorkerPullError, WorkerPullService } from '../../src/services/worker-pull-service';

/** Task 1656 R3: pull-lane worker claim — single claim per member, heartbeat, completion, expiry. */

const MEMBER = 'hub-coder';
const SENDER = 'operator';

async function harness(ttlMs = 120_000) {
    const db = await createMigratedDb({ url: ':memory:' });
    let now = 1_800_000_000_000;
    const clock = () => now;
    const inbox = new InboxService({ getDb: async () => db, now: clock });
    const sendRequest = async (body: string, verifiedCallerId?: string) =>
        (
            await inbox.send({
                from: SENDER,
                to: MEMBER,
                body,
                kind: 'request',
                requestKey: `req:${body}`,
                ...(verifiedCallerId === undefined ? {} : { verifiedCallerId }),
            })
        ).message;
    const service = new WorkerPullService({
        getDb: async () => db,
        projectPath: '/tmp/pull-project',
        inbox,
        ttlMs,
        now: clock,
    });
    return {
        db,
        inbox,
        service,
        sendRequest,
        advance: (ms: number) => {
            now += ms;
        },
        now: () => now,
    };
}

describe('WorkerPullService (1656 R3)', () => {
    test('claims one keyed request for the member and returns null when nothing is eligible or a claim is live', async () => {
        const h = await harness();
        expect(await h.service.claim(MEMBER, 'worker-1')).toBeNull();

        const msg = await h.sendRequest('do the work');
        const lease = await h.service.claim(MEMBER, 'worker-1');
        expect(lease?.taskId).toBe(msg.id);
        expect(lease?.message.body).toBe('do the work');
        expect(lease?.attemptToken.length).toBeGreaterThanOrEqual(32);

        // One active claim per member: a second claim (even with another request queued) returns null.
        await h.sendRequest('second');
        expect(await h.service.claim(MEMBER, 'worker-2')).toBeNull();
    });

    test('heartbeat renews by exact token; completion settles the inbox and duplicate is idempotent', async () => {
        const h = await harness();
        const msg = await h.sendRequest('complete me');
        const lease = await h.service.claim(MEMBER, 'worker-1');
        expect(lease).not.toBeNull();
        if (lease === null) return;

        h.advance(500);
        const renewed = await h.service.heartbeat(lease.taskId, lease.attemptToken);
        expect(renewed.expiresAt).toBeGreaterThan(lease.expiresAt);
        await expect(h.service.heartbeat(lease.taskId, 'wrong-token')).rejects.toMatchObject({ code: 'stale-claim' });
        await expect(h.service.heartbeat('no-such-task', lease.attemptToken)).rejects.toMatchObject({
            code: 'unknown-claim',
        });

        const first = await h.service.complete({
            taskId: lease.taskId,
            attemptToken: lease.attemptToken,
            outcome: 'completed',
            artifacts: ['out/result.txt'],
        });
        expect(first).toEqual({ taskId: lease.taskId, outcome: 'completed', duplicate: false });
        expect((await h.inbox.get(msg.id))?.status).toBe('delivered');

        // Exact duplicate completion is idempotent; a conflicting payload is refused.
        const replay = await h.service.complete({
            taskId: lease.taskId,
            attemptToken: lease.attemptToken,
            outcome: 'completed',
            artifacts: ['out/result.txt'],
        });
        expect(replay.duplicate).toBe(true);
        await expect(
            h.service.complete({ taskId: lease.taskId, attemptToken: lease.attemptToken, outcome: 'failed' }),
        ).rejects.toMatchObject({ code: 'already-completed' });

        const row = await new WorkerPullClaimDao(h.db).getByTask('/tmp/pull-project', lease.taskId);
        expect(row?.state).toBe('completed');
        expect(row?.artifactsJson).toBe('["out/result.txt"]');
    });

    test('expiry finalizes outcome-unknown, refuses stale completion and never resends', async () => {
        const h = await harness(1_000);
        const msg = await h.sendRequest('expire me');
        const lease = await h.service.claim(MEMBER, 'worker-1');
        if (lease === null) throw new Error('expected a lease');

        h.advance(5_000);
        await expect(
            h.service.complete({ taskId: lease.taskId, attemptToken: lease.attemptToken, outcome: 'completed' }),
        ).rejects.toMatchObject({ code: 'stale-claim' });
        const settled = await h.inbox.get(msg.id);
        expect(settled?.status).toBe('failed');
        expect(settled?.error ?? '').toContain('outcome unknown');
        const row = await new WorkerPullClaimDao(h.db).getByTask('/tmp/pull-project', lease.taskId);
        expect(row?.state).toBe('expired');
        expect(row?.outcome).toBe('outcome-unknown');
        // No automatic resend: the member has nothing claimable.
        expect(await h.service.claim(MEMBER, 'worker-2')).toBeNull();
    });

    test('pull claim records its running coordination receipt atomically and cancellation is fenced', async () => {
        const h = await harness(1000);
        const message = await h.sendRequest('cancel after claim', 'verified-sender');
        const lease = await h.service.claim(MEMBER, 'worker-1');
        if (lease === null) throw new Error('expected lease');
        const run = await h.db.queryFirst<{ status: string; worker_caller_id: string; caller_id: string }>(
            'SELECT status, worker_caller_id, caller_id FROM coordination_runs WHERE run_id = ?',
            lease.runId,
        );
        expect(run).toEqual({ status: 'running', worker_caller_id: 'worker-1', caller_id: 'verified-sender' });
        await expect(h.service.heartbeat(message.id, lease.attemptToken, 'worker-2')).rejects.toMatchObject({
            code: 'binding-mismatch',
        });
        expect(await h.service.requestCancel(MEMBER, message.id)).toBe(true);
        expect((await h.service.heartbeat(message.id, lease.attemptToken, 'worker-1')).cancelRequested).toBe(true);
        await expect(
            h.service.complete({
                taskId: message.id,
                attemptToken: lease.attemptToken,
                outcome: 'completed',
                ownerCallerId: 'worker-1',
            }),
        ).rejects.toMatchObject({ code: 'stale-claim' });
        await h.service.complete({
            taskId: message.id,
            attemptToken: lease.attemptToken,
            outcome: 'failed',
            ownerCallerId: 'worker-1',
        });
        expect((await new WorkerPullClaimDao(h.db).getByTask('/tmp/pull-project', message.id))?.outcome).toBe(
            'canceled',
        );
        expect((await h.inbox.get(message.id))?.status).toBe('failed');
        expect(await h.service.claim(MEMBER, 'worker-1')).toBeNull();
    });

    test('sweep expires overdue claims; failed completion settles the inbox as failed', async () => {
        const h = await harness(1_000);
        const first = await h.sendRequest('first');
        const lease = await h.service.claim(MEMBER, 'worker-1');
        if (lease === null) throw new Error('expected a lease');
        h.advance(5_000);
        expect(await h.service.sweep()).toBe(1);
        expect((await h.inbox.get(first.id))?.status).toBe('failed');

        const second = await h.sendRequest('second');
        const next = await h.service.claim(MEMBER, 'worker-2');
        expect(next?.taskId).toBe(second.id);
        if (next === null) return;
        const failed = await h.service.complete({
            taskId: next.taskId,
            attemptToken: next.attemptToken,
            outcome: 'failed',
        });
        expect(failed.outcome).toBe('failed');
        expect((await h.inbox.get(second.id))?.status).toBe('failed');
        expect(new WorkerPullError('stale-claim', 'x').code).toBe('stale-claim');
    });
});

// ---------------------------------------------------------------------------
// G95 1752 — durable recovery evidence, suspended waits and confirmed cancellation
// ---------------------------------------------------------------------------

async function managedHarness() {
    const db = await createMigratedDb({ url: ':memory:' });
    let now = 1_800_000_000_000;
    const clock = () => now;
    const inbox = new InboxService({ getDb: async () => db, now: clock });
    const sent = await inbox.send({
        from: SENDER,
        to: MEMBER,
        body: 'remote work',
        kind: 'request',
        requestKey: 'req:remote',
    });
    const service = new WorkerPullService({
        getDb: async () => db,
        projectPath: '/tmp/pull-project',
        inbox,
        ttlMs: 60_000,
        now: clock,
        isManaged: async () => true,
    });
    const lease = await service.claim(MEMBER, 'worker-1');
    if (lease === null) throw new Error('expected lease');
    const daoSvc = new WorkerPullClaimDao(db);
    return {
        db,
        inbox,
        service,
        dao: daoSvc,
        taskId: sent.message.id,
        token: lease.attemptToken,
        owner: { ownerCallerId: 'worker-1', memberId: MEMBER },
        advance: (ms: number) => {
            now += ms;
        },
        now: () => now,
    };
}

describe('WorkerPullService recovery (G95 1752)', () => {
    test('progress reports revision and cancellation without renewing the lease; stale tokens refuse', async () => {
        const h = await managedHarness();
        const before = await h.dao.getByTask('/tmp/pull-project', h.taskId);
        const first = await h.service.progress(h.taskId, h.token, 'worker-1', MEMBER);
        expect(first.cancelRequested).toBe(false);
        expect(first.revision).toBe(before?.updatedAt as number);
        // Lease expiry unchanged (heartbeat stays separate).
        expect((await h.dao.getByTask('/tmp/pull-project', h.taskId))?.expiresAt).toBe(before?.expiresAt as number);
        expect(await h.service.requestCancel(MEMBER, h.taskId)).toBe(true);
        expect((await h.service.progress(h.taskId, h.token, 'worker-1', MEMBER)).cancelRequested).toBe(true);
        await expect(h.service.progress(h.taskId, 'wrong', 'worker-1', MEMBER)).rejects.toMatchObject({
            code: 'stale-claim',
        });
        await expect(h.service.progress('missing', h.token, 'worker-1', MEMBER)).rejects.toMatchObject({
            code: 'unknown-claim',
        });
        h.advance(61_000);
        await expect(h.service.progress(h.taskId, h.token, 'worker-1', MEMBER)).rejects.toMatchObject({
            code: 'stale-claim',
        });
    });

    test('dispatch intent and provider binding are idempotent and append follow-up ids', async () => {
        const h = await managedHarness();
        const first = await h.service.recordIntent({
            taskId: h.taskId,
            attemptToken: h.token,
            intent: { request: 'submit' },
            ...h.owner,
        });
        expect(first.alreadyBound).toBe(false);
        const again = await h.service.recordIntent({
            taskId: h.taskId,
            attemptToken: h.token,
            intent: { request: 'different' },
            ...h.owner,
        });
        expect(again.intent.request).toBe('submit');
        const bound = await h.service.bindProvider({
            taskId: h.taskId,
            attemptToken: h.token,
            providerId: 'fake',
            externalId: 'ext-1',
            deadline: 123,
            ...h.owner,
        });
        expect(bound.externalIds).toEqual(['ext-1']);
        const replayed = await h.service.recordIntent({
            taskId: h.taskId,
            attemptToken: h.token,
            intent: { request: 'submit' },
            ...h.owner,
        });
        expect(replayed.alreadyBound).toBe(true);
        const follow = await h.service.bindProvider({
            taskId: h.taskId,
            attemptToken: h.token,
            externalId: 'ext-2',
            followUpOf: 'ext-1',
            ...h.owner,
        });
        expect(follow.externalIds).toEqual(['ext-1', 'ext-2']);
        expect(follow.followUps).toEqual([{ externalId: 'ext-2', followUpOf: 'ext-1' }]);
        await expect(
            h.service.recordIntent({ taskId: h.taskId, attemptToken: 'bad', intent: {}, ...h.owner }),
        ).rejects.toMatchObject({ code: 'stale-claim' });
    });

    test('wait survives lease expiry, resumes once for the authorized responder and correlates ids', async () => {
        const h = await managedHarness();
        await h.service.bindProvider({
            taskId: h.taskId,
            attemptToken: h.token,
            externalId: 'ext-1',
            ...h.owner,
        });
        const waited = await h.service.waitForInput({
            taskId: h.taskId,
            attemptToken: h.token,
            question: 'approve?',
            responder: 'approver-1',
            deadline: h.now() + 600_000,
            resumeRef: 'ref-1',
            ...h.owner,
        });
        expect(waited.waiting.consumed).toBe(false);
        // A waiting claim is not lease-expired by the sweep or a claim attempt.
        h.advance(61_000);
        expect(await h.service.sweep()).toBe(0);
        expect(await h.service.claim(MEMBER, 'other')).toBeNull();
        // Unauthorized responder refused.
        await expect(
            h.service.resumeWithAnswer({
                taskId: h.taskId,
                responder: 'intruder',
                answer: 'yes',
                newExternalId: 'ext-2',
            }),
        ).rejects.toMatchObject({ code: 'binding-mismatch' });
        const resumed = await h.service.resumeWithAnswer({
            taskId: h.taskId,
            responder: 'approver-1',
            answer: 'yes',
            newExternalId: 'ext-2',
        });
        expect(resumed).toMatchObject({ previousExternalId: 'ext-1', newExternalId: 'ext-2' });
        // Continuation is single-use.
        await expect(
            h.service.resumeWithAnswer({
                taskId: h.taskId,
                responder: 'approver-1',
                answer: 'yes',
                newExternalId: 'ext-3',
            }),
        ).rejects.toMatchObject({ code: 'stale-claim' });
        // Unknown claim/task.
        await expect(
            h.service.resumeWithAnswer({ taskId: 'missing', responder: 'approver-1', answer: 'x', newExternalId: 'e' }),
        ).rejects.toMatchObject({ code: 'unknown-claim' });
    });

    test('managed cancellation stays pending on a generic failure until provider confirmation', async () => {
        const h = await managedHarness();
        await h.service.waitForInput({
            taskId: h.taskId,
            attemptToken: h.token,
            question: 'approve?',
            responder: 'approver-1',
            deadline: h.now() - 1, // deadline already passed
            resumeRef: 'ref',
            ...h.owner,
        });
        await expect(
            h.service.resumeWithAnswer({
                taskId: h.taskId,
                responder: 'approver-1',
                answer: 'yes',
                newExternalId: 'e2',
            }),
        ).rejects.toMatchObject({ code: 'stale-claim' });
        await h.service.waitForInput({
            taskId: h.taskId,
            attemptToken: h.token,
            question: 'approve?',
            responder: 'approver-1',
            deadline: h.now() + 60_000,
            resumeRef: 'ref',
            ...h.owner,
        });
        await h.service.resumeWithAnswer({
            taskId: h.taskId,
            responder: 'approver-1',
            answer: 'yes',
            newExternalId: 'e3',
        });
        await h.service.requestCancel(MEMBER, h.taskId);
        const failed = await h.service.complete({
            taskId: h.taskId,
            attemptToken: h.token,
            outcome: 'failed',
            ...h.owner,
        });
        expect(failed.outcome).toBe('failed');
        // Pending cancellation preserved (not confirmed by the generic failure).
        expect((await h.dao.getByTask('/tmp/pull-project', h.taskId))?.outcome).toBe('cancel-requested');
        await expect(h.service.confirmCancel({ taskId: h.taskId, evidence: '  ' })).rejects.toMatchObject({
            code: 'binding-mismatch',
        });
        const canceled = await h.service.confirmCancel({ taskId: h.taskId, evidence: 'provider said so' });
        expect(canceled.outcome).toBe('canceled');
        expect((await h.dao.getByTask('/tmp/pull-project', h.taskId))?.outcome).toBe('canceled');
        await expect(h.service.confirmCancel({ taskId: 'missing', evidence: 'x' })).rejects.toMatchObject({
            code: 'unknown-claim',
        });
        await expect(h.service.quarantineLateResult({ taskId: 'missing', evidence: {} })).rejects.toMatchObject({
            code: 'unknown-claim',
        });
    });

    test('late evidence is quarantined only for an expired attempt; a live attempt refuses', async () => {
        const h = await managedHarness();
        await expect(
            h.service.quarantineLateResult({ taskId: h.taskId, evidence: { late: true } }),
        ).rejects.toMatchObject({ code: 'binding-mismatch' });
        h.advance(61_000);
        expect(await h.service.sweep()).toBe(1);
        const quarantined = await h.service.quarantineLateResult({
            taskId: h.taskId,
            evidence: { externalId: 'late-1' },
        });
        expect(quarantined).toEqual({ quarantined: true, taskId: h.taskId });
        const row = await h.dao.getByTask('/tmp/pull-project', h.taskId);
        expect(row?.quarantineJson).toContain('late-1');
        expect(row?.state).toBe('expired');
        expect(row?.outcome).toBe('outcome-unknown');
    });
});
