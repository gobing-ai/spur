/**
 * G95 1752 — restart fixture for uncertain external submissions and suspended remote attempts
 * (heavy: real file-backed SQLite, closed/reopened between hub instances).
 *
 * R1: a persisted submission intent with no confirmed provider id, a restart, and an expired lease
 * leaves the operator with an unknown outcome, zero second dispatch and a quarantined late result.
 * R2: a suspended wait survives restart; an authorized decision consumes the continuation ONCE and
 * correlates the follow-up id; cancellation stays pending until explicit provider confirmation.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorkerPullService, InboxService } from '@gobing-ai/spur-app';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { Hono } from 'hono';
import type { ServerContext } from '../../../src/context';
import { a2aModule } from '../../../src/modules/a2a';

const PROJECT = 'proj';
const INSTANCE = 'proj-coder';

interface Hub {
    inbox: InboxService;
    worker: ReturnType<typeof createWorkerPullService>;
    app: Hono;
    lease: Awaited<ReturnType<ReturnType<typeof createWorkerPullService>['claim']>>;
    close(): Promise<void>;
}

let root: string;
let dbPath: string;
let hub: Hub | undefined;
let now = 1_800_000_000_000;

async function openHub(options: { legacy?: boolean } = {}): Promise<Hub> {
    const db = await createMigratedDb({ url: dbPath });
    const inbox = new InboxService({ getDb: async () => db, now: () => now });
    const worker = createWorkerPullService({
        getDb: async () => db,
        projectPath: root,
        inbox,
        now: () => now,
        ttlMs: 60_000,
        // The fixture coordinator is the managed operator surface: managed cancellation rules apply.
        isManaged: async () => options.legacy !== true,
    });
    const ctx = {
        cwd: root,
        fs: createNodeFileSystem(root),
        runDir: join(root, '.spur', 'run'),
        getDb: async () => db,
        inbox: () => inbox,
        env: { SPUR_A2A_TOKEN: 'legacy-token' },
        eventBus: () => ({ emit: () => {} }),
        logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
        fleetService: () => ({
            memberAddresses: async () => [{ instanceId: INSTANCE, localId: 'coder', executor: '', enabled: true }],
        }),
        bootConfig: () => ({ auth: { tokenEnv: 'SPUR_A2A_TOKEN' }, a2a: { enabled: true } }),
    } as unknown as ServerContext;
    const app = new Hono();
    a2aModule.mount(app, ctx);
    return { inbox, worker, app, lease: null, close: async () => db.close() };
}

function openHubRequired(): Hub {
    if (hub === undefined) throw new Error('hub is not open');
    return hub;
}

/** The persisted claim row for one task, read through the service's own DAO seam. */
async function claimRow(taskId: string) {
    const dao = await (
        openHubRequired().worker as unknown as { dao(): Promise<{ getByTask(p: string, t: string): Promise<unknown> }> }
    ).dao();
    return (await dao.getByTask(root, taskId)) as Record<string, unknown> | undefined;
}

async function a2aSend(messageId: string, text: string): Promise<{ task: { id: string } }> {
    const res = await openHubRequired().app.request(`http://localhost/a2a/members/coder/message:send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer legacy-token' },
        body: JSON.stringify({ message: { messageId, role: 'ROLE_USER', parts: [{ text }] } }),
    });
    return (await res.json()) as { task: { id: string } };
}

async function a2aGet(taskId: string): Promise<{ status: { state: string }; metadata?: Record<string, unknown> }> {
    const res = await openHubRequired().app.request(`http://localhost/a2a/members/coder/tasks/${taskId}`, {
        headers: { Authorization: 'Bearer legacy-token' },
    });
    return (await res.json()) as { status: { state: string }; metadata?: Record<string, unknown> };
}

/** Restart: close the open hub and reopen against the SAME file database. */
async function restartHub(): Promise<Hub> {
    await hub?.close();
    hub = await openHub();
    return hub;
}

beforeEach(async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'spur-managed-recovery-')));
    root = join(base, PROJECT);
    mkdirSync(join(root, '.spur'), { recursive: true });
    writeFileSync(join(root, '.spur', 'config.yaml'), 'agent:\n  fleet:\n    enabled: true\n', 'utf8');
    dbPath = join(root, 'spur.db');
    now = 1_800_000_000_000;
    hub = await openHub();
});

afterEach(async () => {
    await hub?.close();
    hub = undefined;
    rmSync(root, { recursive: true, force: true });
});

describe('G95 1752 — remote recovery across restart (R1, R2)', () => {
    test('R1: lost reply + restart + expired lease → unknown outcome, one dispatch, quarantined late result', async () => {
        // A restart BEFORE submit leaves the queued request claimable exactly once.
        const sent = await a2aSend('m-r1', 'submit external');
        const taskId = sent.task.id;
        const preRestart = await restartHub();
        const lease = await preRestart.worker.claim(INSTANCE, 'coordinator', taskId);
        if (lease === null) throw new Error('expected a lease');
        let submissions = 0;

        // Commit the intent BEFORE the external call; the fake provider's reply is lost.
        const intent = await preRestart.worker.recordIntent({
            taskId,
            attemptToken: lease.attemptToken,
            intent: { request: 'submit external', provider: 'fake-provider' },
            ownerCallerId: 'coordinator',
            memberId: INSTANCE,
        });
        expect(intent.alreadyBound).toBe(false);
        submissions += 1;
        // The lost response never reaches bindProvider: no confirmed provider id exists.

        // The coordinator restarts; its lease expires without a confirmed binding.
        const afterRestart = await restartHub();
        now += 61_000;
        // A new claim attempt while the live-but-expired claim is reconciled never dispatches again.
        const reclaimed = await afterRestart.worker.claim(INSTANCE, 'coordinator');
        expect(reclaimed).toBeNull();
        expect(submissions).toBe(1);

        const row = await claimRow(taskId);
        expect(row?.state).toBe('expired');
        expect(row?.outcome).toBe('outcome-unknown');
        expect(row?.providerBindingJson).toBeNull();
        expect(row?.dispatchIntentJson).toContain('fake-provider');

        // The operator sees an unknown outcome (failed request naming the unknown outcome); the
        // request is settled, never requeued.
        const read = await a2aGet(taskId);
        expect(read.status.state).toBe('TASK_STATE_FAILED');
        const inboxRow = await afterRestart.inbox.get(taskId);
        expect(inboxRow?.status).toBe('failed');
        expect(inboxRow?.error).toContain('outcome unknown');

        // A late provider result is quarantined: never settled, never resent.
        const quarantined = await afterRestart.worker.quarantineLateResult({
            taskId,
            evidence: { providerId: 'fake-provider', externalId: 'ext-late', result: 'completed' },
        });
        expect(quarantined).toMatchObject({ quarantined: true, taskId });
        const afterLate = await claimRow(taskId);
        expect(afterLate?.state).toBe('expired');
        expect(afterLate?.quarantineJson).toContain('ext-late');
        expect(submissions).toBe(1);
        // A settled attempt is never resurrected by the late evidence.
        expect(await afterRestart.worker.claim(INSTANCE, 'coordinator')).toBeNull();
    });

    for (const resume of [false, true]) {
        test(`R2: sweep uses the ${resume ? 'resumed lease' : 'wait deadline'} after restart`, async () => {
            const { task } = await a2aSend('expiry', 'approval');
            const { worker } = openHubRequired();
            const lease = await worker.claim(INSTANCE, 'coordinator');
            if (!lease) throw new Error('expected a lease');
            await worker.waitForInput({
                taskId: task.id,
                attemptToken: lease.attemptToken,
                question: 'Allow?',
                responder: 'approver',
                deadline: now + 120_000,
                resumeRef: 'approval://expiry',
            });
            if (resume) {
                await worker.resumeWithAnswer({
                    taskId: task.id,
                    responder: 'approver',
                    answer: 'yes',
                    newExternalId: 'next',
                });
            }
            const restarted = await restartHub();
            now += resume ? 60_000 : 120_000;
            expect(await restarted.worker.sweep()).toBe(1);
            expect((await claimRow(task.id))?.outcome).toBe('outcome-unknown');
            expect(await restarted.worker.sweep()).toBe(0);
        });
    }

    test('R2: authorized resume under a new id, single-use continuation and confirmed cancellation', async () => {
        const sent = await a2aSend('m-r2', 'remote execution waiting for approval');
        const taskId = sent.task.id;
        const claimed = await openHubRequired().worker.claim(INSTANCE, 'coordinator');
        if (claimed === null) throw new Error('expected a lease');
        const token = claimed.attemptToken;
        const owner = { ownerCallerId: 'coordinator', memberId: INSTANCE };

        await openHubRequired().worker.recordIntent({
            taskId,
            attemptToken: token,
            intent: { request: 'approval' },
            ...owner,
        });
        const bound = await openHubRequired().worker.bindProvider({
            taskId,
            attemptToken: token,
            providerId: 'fake-provider',
            externalId: 'ext-1',
            deadline: now + 30_000,
            ...owner,
        });
        expect(bound.externalIds).toEqual(['ext-1']);

        // Persist the WAIT before suspending the provider; the claim survives lease expiry while waiting.
        await openHubRequired().worker.waitForInput({
            taskId,
            attemptToken: token,
            question: 'approve the deployment?',
            responder: 'approver-1',
            deadline: now + 3_600_000,
            resumeRef: 'approval://deploy/1',
            ...owner,
        });
        now += 61_000;
        // A waiting claim is distinct from lease expiry: the sweep leaves it active.
        expect(await openHubRequired().worker.sweep()).toBe(0);

        // Restart the hub, then resume through an authorized decision.
        const afterRestart = await restartHub();
        // An unauthorized responder cannot consume the waiting continuation.
        await expect(
            afterRestart.worker.resumeWithAnswer({
                taskId,
                responder: 'intruder',
                answer: 'yes',
                newExternalId: 'ext-2',
            }),
        ).rejects.toMatchObject({ code: 'binding-mismatch' });
        const resumed = await afterRestart.worker.resumeWithAnswer({
            taskId,
            responder: 'approver-1',
            answer: 'yes',
            newExternalId: 'ext-2',
        });
        expect(resumed).toMatchObject({
            taskId,
            previousExternalId: 'ext-1',
            newExternalId: 'ext-2',
            externalIds: ['ext-1', 'ext-2'],
        });
        // The continuation is consumed ONCE: a replayed decision is refused.
        await expect(
            afterRestart.worker.resumeWithAnswer({
                taskId,
                responder: 'approver-1',
                answer: 'yes',
                newExternalId: 'ext-3',
            }),
        ).rejects.toMatchObject({ code: 'stale-claim' });

        // Both ids remain correlated on the same attempt.
        const boundRow = await claimRow(taskId);
        const binding = JSON.parse((boundRow?.providerBindingJson as string | null) ?? '{}') as {
            externalIds: string[];
            followUps: Array<{ externalId: string; followUpOf: string }>;
        };
        expect(binding.externalIds).toEqual(['ext-1', 'ext-2']);
        expect(binding.followUps).toEqual([{ externalId: 'ext-2', followUpOf: 'ext-1' }]);

        // Cancellation is requested; a generic failure must NOT confirm it for a managed member.
        expect(await afterRestart.worker.requestCancel(INSTANCE, taskId)).toBe(true);
        const failed = await afterRestart.worker.complete({
            taskId,
            attemptToken: token,
            outcome: 'failed',
            ...owner,
        });
        expect(failed.outcome).toBe('failed');
        const pending = await claimRow(taskId);
        expect(pending?.outcome).toBe('cancel-requested');
        // New work is blocked while cancellation is pending (no second claim on this member).
        expect(await afterRestart.worker.claim(INSTANCE, 'coordinator')).toBeNull();

        // Empty evidence does not confirm; explicit provider confirmation flips it to canceled.
        await expect(afterRestart.worker.confirmCancel({ taskId, evidence: '   ' })).rejects.toMatchObject({
            code: 'binding-mismatch',
        });
        const canceled = await afterRestart.worker.confirmCancel({
            taskId,
            evidence: 'provider acknowledged cancel for ext-2',
        });
        expect(canceled).toMatchObject({ taskId, outcome: 'canceled', externalIds: ['ext-1', 'ext-2'] });
        const confirmed = await claimRow(taskId);
        expect(confirmed?.outcome).toBe('canceled');
        expect(confirmed?.providerBindingJson).toContain('provider acknowledged cancel for ext-2');
    });
});
