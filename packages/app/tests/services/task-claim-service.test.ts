import { describe, expect, test } from 'bun:test';
import { createMigratedDb, TaskClaimDao } from '@gobing-ai/spur-domain';
import { TaskClaimError, TaskClaimService, type TaskClaimServiceDeps } from '../../src/services/task-claim-service';

/** Task 1656 R4: owner-bound corpus claim — fencing, concurrency, recovery and expiry. */

interface FakeTask {
    status: string;
}

function makeHarness(options: { status?: string; callTransition?: boolean; ttlMs?: number } = {}) {
    const tasks = new Map<string, FakeTask>();
    const transitions: Array<{ wbs: string; to: string; actor: string }> = [];
    let now = 1_800_000_000_000;
    const getTask = (wbs: string): FakeTask => {
        const existing = tasks.get(wbs);
        if (existing !== undefined) return existing;
        const created = { status: options.status ?? 'todo' };
        tasks.set(wbs, created);
        return created;
    };
    const serviceDeps = (db: Awaited<ReturnType<typeof createMigratedDb>>): TaskClaimServiceDeps => ({
        getDb: async () => db,
        projectPath: '/tmp/claim-project',
        tasks: {
            show: async (wbs: string) => ({ frontmatter: { status: getTask(wbs).status } }) as never,
            updateStatus: async (wbs: string, status: string) => {
                getTask(wbs).status = status;
                transitions.push({ wbs, to: status, actor: 'direct' });
                return {} as never;
            },
        },
        ...(options.callTransition === true
            ? {
                  transition: async (wbs: string, to: string, actor: string) => {
                      getTask(wbs).status = to;
                      transitions.push({ wbs, to, actor });
                  },
              }
            : {}),
        ttlMs: options.ttlMs ?? 120_000,
        now: () => now,
    });
    return {
        tasks,
        transitions,
        advance: (ms: number) => {
            now += ms;
        },
        now: () => now,
        service: async () => new TaskClaimService(serviceDeps(await createMigratedDb({ url: ':memory:' }))),
        // Shared DB variant: one service, one database.
        serviceWith: (db: Awaited<ReturnType<typeof createMigratedDb>>) => new TaskClaimService(serviceDeps(db)),
    };
}

describe('TaskClaimService (1656 R4)', () => {
    test('released or expired attempt tokens never authorize a mutation', async () => {
        const h = makeHarness({ ttlMs: 1000 });
        const service = await h.service();
        const lease = await service.claim('1011', 'worker');
        h.advance(2000);
        await expect(service.assertWritable('1011', lease.attemptToken, 'worker')).rejects.toMatchObject({
            code: 'stale-claim',
        });
        await service.assertWritable('1011');
    });

    test('claims a todo task through the guarded transition and refuses a second live claim', async () => {
        const h = makeHarness({ callTransition: true });
        const service = await h.service();
        const lease = await service.claim('1001', 'operator');
        expect(lease.attemptToken.length).toBeGreaterThanOrEqual(32);
        expect(lease.generation).toBe(1);
        expect(lease.priorStatus).toBe('todo');
        expect(h.transitions).toEqual([{ wbs: '1001', to: 'wip', actor: 'operator' }]);
        expect(h.tasks.get('1001')?.status).toBe('wip');

        await expect(service.claim('1001', 'other-owner')).rejects.toMatchObject({ code: 'already-claimed' });
        await expect(service.claim('1001', 'operator')).rejects.toMatchObject({ code: 'already-claimed' });
    });

    test('heartbeat/release enforce the exact attempt token and a released wip task is re-claimable', async () => {
        const h = makeHarness();
        const service = await h.service();
        const lease = await service.claim('1002', 'operator');

        h.advance(500);
        const renewed = await service.heartbeat('1002', lease.attemptToken, 'operator');
        expect(renewed.expiresAt).toBeGreaterThan(lease.expiresAt);
        await expect(service.heartbeat('1002', 'wrong-token')).rejects.toMatchObject({ code: 'stale-claim' });
        await expect(service.heartbeat('1002', lease.attemptToken, 'other')).rejects.toMatchObject({
            code: 'stale-claim',
        });
        await expect(service.heartbeat('1003', lease.attemptToken)).rejects.toMatchObject({ code: 'unknown-claim' });

        await expect(service.release('1002', 'wrong-token')).rejects.toMatchObject({ code: 'stale-claim' });
        await service.release('1002', lease.attemptToken);
        // Release never demotes the task.
        expect(h.tasks.get('1002')?.status).toBe('wip');

        const again = await service.claim('1002', 'other-owner');
        expect(again.generation).toBe(2);
        expect(again.attemptToken).not.toBe(lease.attemptToken);
        expect(again.priorStatus).toBe('wip');
        // Evidence/status untouched by re-claim.
        expect(h.tasks.get('1002')?.status).toBe('wip');
    });

    test('expiry makes the managed wip claimable again with a new fence and refuses stale writes', async () => {
        const h = makeHarness({ ttlMs: 1_000 });
        const service = await h.service();
        const lease = await service.claim('1004', 'operator');
        await expect(service.assertWritable('1004')).rejects.toMatchObject({ code: 'already-claimed' });
        await expect(service.assertWritable('1004', 'bad-token')).rejects.toMatchObject({ code: 'stale-claim' });
        await expect(service.assertWritable('1004', lease.attemptToken, 'other')).rejects.toMatchObject({
            code: 'stale-claim',
        });
        await service.assertWritable('1004', lease.attemptToken, 'operator');

        h.advance(5_000);
        await expect(service.heartbeat('1004', lease.attemptToken)).rejects.toMatchObject({ code: 'stale-claim' });
        // Expired claims no longer block ordinary writes; the task stays wip.
        await service.assertWritable('1004');
        expect(h.tasks.get('1004')?.status).toBe('wip');

        const next = await service.claim('1004', 'second-owner');
        expect(next.generation).toBe(2);
        expect(next.ownerCallerId).toBe('second-owner');
        // The old fence can no longer write.
        await expect(service.assertWritable('1004', lease.attemptToken)).rejects.toMatchObject({ code: 'stale-claim' });
    });

    test('refuses unmanaged wip and non-claimable statuses', async () => {
        const wip = makeHarness({ status: 'wip' });
        await expect((await wip.service()).claim('1005', 'operator')).rejects.toMatchObject({ code: 'not-claimable' });
        const done = makeHarness({ status: 'done' });
        await expect((await done.service()).claim('1006', 'operator')).rejects.toMatchObject({ code: 'not-claimable' });
    });

    test('recovers a pending reservation against the file status: todo drops it, wip adopts it', async () => {
        const db = await createMigratedDb({ url: ':memory:' });
        const h = makeHarness();
        const service = h.serviceWith(db);
        const dao = new TaskClaimDao(db);
        const now = h.now();

        // Crash between reservation and status write: pending row, file still todo.
        await dao.put({
            projectPath: '/tmp/claim-project',
            wbs: '1007',
            ownerCallerId: 'operator',
            attemptToken: 'stale-attempt',
            generation: 1,
            state: 'pending',
            priorStatus: 'todo',
            expiresAt: now + 1_000,
            createdAt: now,
            updatedAt: now,
        });
        const lease = await service.claim('1007', 'operator');
        expect(lease.generation).toBe(1);
        expect(lease.attemptToken).not.toBe('stale-attempt');

        // Crash after the status write: pending row, file wip → adopted as active (no second claim).
        h.tasks.set('1008', { status: 'wip' });
        await dao.put({
            projectPath: '/tmp/claim-project',
            wbs: '1008',
            ownerCallerId: 'crashed-owner',
            attemptToken: 'pending-attempt',
            generation: 3,
            state: 'pending',
            priorStatus: 'todo',
            expiresAt: now + 60_000,
            createdAt: now,
            updatedAt: now,
        });
        await expect(service.claim('1008', 'operator')).rejects.toMatchObject({ code: 'already-claimed' });
        const adopted = await dao.get('/tmp/claim-project', '1008');
        expect(adopted?.state).toBe('active');
        expect(adopted?.ownerCallerId).toBe('crashed-owner');

        // closeClaim removes the row on a terminal transition.
        await service.closeClaim('1007');
        expect(await dao.get('/tmp/claim-project', '1007')).toBeUndefined();

        // recoverAll expires overdue active claims without touching status.
        h.advance(200_000);
        await service.recoverAll();
        const expired = await dao.get('/tmp/claim-project', '1008');
        expect(expired?.state).toBe('expired');
        expect(h.tasks.get('1008')?.status).toBe('wip');
    });

    test('claim failure before the transition deletes the pending reservation', async () => {
        const h = makeHarness();
        const db = await createMigratedDb({ url: ':memory:' });
        const failing = new TaskClaimService({
            getDb: async () => db,
            projectPath: '/tmp/claim-project',
            tasks: {
                show: async (wbs: string) => ({ frontmatter: { status: h.tasks.get(wbs)?.status ?? 'todo' } }) as never,
                updateStatus: async () => {
                    throw new Error('check gate denied');
                },
            },
            now: () => h.now(),
        });
        await expect(failing.claim('1009', 'operator')).rejects.toThrow(/check gate denied/);
        expect(await new TaskClaimDao(db).get('/tmp/claim-project', '1009')).toBeUndefined();
        expect(new TaskClaimError('unknown-claim', 'x').code).toBe('unknown-claim');
    });
});
