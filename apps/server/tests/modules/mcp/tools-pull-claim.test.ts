import { describe, expect, test } from 'bun:test';
import { createTaskClaimService, InboxService } from '@gobing-ai/spur-app';
import { spurConfigSchema } from '@gobing-ai/spur-config';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import type { ServerContext } from '../../../src/context';
import type { McpRequestPrincipal } from '../../../src/modules/mcp/protocol';
import { descriptors, dispatch } from '../../../src/modules/mcp/tools-pull-claim';

/**
 * Task 1656 R3/R4: MCP claim + worker tools and sp_hub_status. The dispatcher's scope gate is
 * tested at its own boundary; these cases exercise the handlers' binding, fencing and idempotence.
 */

const HUB = '/tmp/hub-project';
const MEMBER = 'hub-coder';
const call = (name: string) => dispatch[name] as NonNullable<(typeof dispatch)[string]>;

function principal(overrides: Partial<McpRequestPrincipal> = {}): McpRequestPrincipal {
    return {
        callerId: 'ci-bot',
        scopes: ['mcp:read', 'mcp:write', 'worker', 'a2a:send'],
        boundMember: { project: HUB, member: MEMBER },
        ...overrides,
    };
}

async function harness() {
    const db = await createMigratedDb({ url: ':memory:' });
    let now = 1_800_000_000_000;
    const inbox = new InboxService({ getDb: async () => db, now: () => now });
    const statuses = new Map<string, string>();
    const tasks = {
        show: async (wbs: string) => ({ frontmatter: { status: statuses.get(wbs) ?? 'todo' } }),
        updateStatus: async (wbs: string, status: string) => {
            statuses.set(wbs, status);
            return { ref: { id: wbs } };
        },
    };
    const ctx = {
        cwd: HUB,
        getDb: async () => db,
        inbox: () => inbox,
        taskService: () => tasks,
        claimService: () => createTaskClaimService({ getDb: async () => db, projectPath: HUB, tasks: tasks as never }),
    } as unknown as ServerContext;
    return { ctx, inbox, statuses, advance: (ms: number) => (now += ms) };
}

describe('tools-pull-claim descriptors', () => {
    test('declares the claim, worker and hub-status tools', () => {
        expect(descriptors.map((tool) => tool.name)).toEqual([
            'sp_task_claim',
            'sp_task_heartbeat',
            'sp_task_release',
            'sp_worker_claim',
            'sp_worker_heartbeat',
            'sp_worker_complete',
            'sp_hub_status',
        ]);
    });
});

describe('task claim tools (1656 R4)', () => {
    test('claim → heartbeat → release fences one owner and refuses a second claim', async () => {
        const { ctx } = await harness();
        const owner = principal({ callerId: 'operator', boundMember: undefined });
        const lease = (await call('sp_task_claim')(ctx, { wbs: '2001' }, owner)) as { attemptToken: string };
        expect(lease.attemptToken.length).toBeGreaterThanOrEqual(32);

        await expect(
            call('sp_task_claim')(ctx, { wbs: '2001' }, principal({ callerId: 'other' })),
        ).rejects.toMatchObject({
            code: 'already-claimed',
        });
        await expect(
            call('sp_task_heartbeat')(ctx, { wbs: '2001', attemptToken: 'wrong' }, owner),
        ).rejects.toMatchObject({ code: 'stale-claim' });
        const renewed = (await call('sp_task_heartbeat')(
            ctx,
            { wbs: '2001', attemptToken: lease.attemptToken },
            owner,
        )) as { expiresAt: number };
        expect(renewed.expiresAt).toBeGreaterThan(0);
        expect(await call('sp_task_release')(ctx, { wbs: '2001', attemptToken: lease.attemptToken }, owner)).toEqual({
            wbs: '2001',
            released: true,
        });
    });

    test('anonymous loopback callers cannot claim, heartbeat or release', async () => {
        const { ctx } = await harness();
        const anon = principal({ callerId: 'anonymous', scopes: [], boundMember: undefined, anonymous: true });
        for (const [name, args] of [
            ['sp_task_claim', { wbs: '2002' }],
            ['sp_task_heartbeat', { wbs: '2002', attemptToken: 'x' }],
            ['sp_task_release', { wbs: '2002', attemptToken: 'x' }],
        ] as const) {
            await expect(call(name)(ctx, args, anon)).rejects.toThrow(/anonymous/);
        }
    });
});

describe('worker pull tools (1656 R3)', () => {
    test('require the exact project/member binding, then claim, heartbeat and complete a keyed request', async () => {
        const { ctx, inbox } = await harness();
        const msg = (
            await inbox.send({ from: 'operator', to: MEMBER, body: 'pull work', kind: 'request', requestKey: 'rk:1' })
        ).message;

        const wrongProject = principal({ boundMember: { project: '/tmp/elsewhere', member: MEMBER } });
        await expect(call('sp_worker_claim')(ctx, { member: MEMBER }, wrongProject)).rejects.toThrow(
            /bound to project/,
        );
        const wrongMember = principal({ boundMember: { project: HUB, member: 'other' } });
        await expect(call('sp_worker_claim')(ctx, { member: MEMBER }, wrongMember)).rejects.toThrow(/bound to member/);
        const unbound = principal({ boundMember: undefined });
        await expect(call('sp_worker_claim')(ctx, { member: MEMBER }, unbound)).rejects.toThrow(/bound to a member/);

        const bound = principal();
        const claimed = (await call('sp_worker_claim')(ctx, { member: MEMBER }, bound)) as {
            lease: { taskId: string; attemptToken: string };
        };
        expect(claimed.lease.taskId).toBe(msg.id);
        // One active claim per member: a second claim returns null.
        expect((await call('sp_worker_claim')(ctx, { member: MEMBER }, bound)) as { lease: unknown }).toEqual({
            lease: null,
        });

        const beat = (await call('sp_worker_heartbeat')(
            ctx,
            { taskId: claimed.lease.taskId, attemptToken: claimed.lease.attemptToken },
            bound,
        )) as { taskId: string; expiresAt: number };
        expect(beat.taskId).toBe(msg.id);

        await expect(
            call('sp_worker_complete')(
                ctx,
                { taskId: claimed.lease.taskId, attemptToken: 'stale', outcome: 'completed' },
                bound,
            ),
        ).rejects.toThrow(/stale-claim/);
        await expect(
            call('sp_worker_complete')(
                ctx,
                { taskId: claimed.lease.taskId, attemptToken: claimed.lease.attemptToken, outcome: 'bogus' },
                bound,
            ),
        ).rejects.toThrow(/outcome must be/);

        const done = (await call('sp_worker_complete')(
            ctx,
            {
                taskId: claimed.lease.taskId,
                attemptToken: claimed.lease.attemptToken,
                outcome: 'completed',
                artifacts: ['out/a.txt'],
            },
            bound,
        )) as { outcome: string; duplicate: boolean };
        expect(done).toMatchObject({ outcome: 'completed', duplicate: false });
        expect((await inbox.get(msg.id))?.status).toBe('delivered');
    });

    test('anonymous callers are refused on every worker tool', async () => {
        const { ctx } = await harness();
        const anon = principal({ callerId: 'anonymous', scopes: [], anonymous: true, boundMember: undefined });
        await expect(call('sp_worker_claim')(ctx, { member: MEMBER }, anon)).rejects.toThrow(/anonymous/);
        await expect(call('sp_worker_heartbeat')(ctx, { taskId: 't', attemptToken: 'x' }, anon)).rejects.toThrow(
            /anonymous/,
        );
        await expect(
            call('sp_worker_complete')(ctx, { taskId: 't', attemptToken: 'x', outcome: 'completed' }, anon),
        ).rejects.toThrow(/anonymous/);
    });
});

describe('sp_hub_status (1656 R6)', () => {
    test('returns only the calling principal’s own scopes and binding', async () => {
        const { ctx } = await harness();
        expect(await call('sp_hub_status')(ctx, {}, principal({ callerId: 'worker-1' }))).toEqual({
            callerId: 'worker-1',
            scopes: ['mcp:read', 'mcp:write', 'worker', 'a2a:send'],
            boundMember: { project: HUB, member: MEMBER },
        });
        const anon = principal({ callerId: 'anonymous', scopes: [], anonymous: true, boundMember: undefined });
        expect(await call('sp_hub_status')(ctx, {}, anon)).toEqual({ callerId: 'anonymous', scopes: [] });
        expect(await call('sp_hub_status')(ctx, {}, null)).toEqual({ callerId: 'anonymous', scopes: [] });
    });
});

describe('G95 1750 — managed worker-lane access policy (R1, R2)', () => {
    const MANAGED_MEMBER = 'hub-project-coder';
    const POLICY = {
        callers: ['ci-bot'],
        destinations: [MANAGED_MEMBER],
        intents: ['claim', 'settle'],
        operations: [],
        approvedOperations: [],
        artifacts: [],
        maxDepth: 0,
    };

    async function managedHarness() {
        const db = await createMigratedDb({ url: ':memory:' });
        const inbox = new InboxService({ getDb: async () => db });
        const logs: string[] = [];
        let policy: Record<string, unknown> | undefined = POLICY;
        let policyPresent = true;
        const ctx = {
            cwd: HUB,
            fs: createNodeFileSystem(),
            getDb: async () => db,
            inbox: () => inbox,
            logger: {
                debug: () => {},
                info: (message: string) => logs.push(String(message)),
                warn: () => {},
                error: () => {},
            },
            reloadAgentConfig: async () =>
                spurConfigSchema.parse({
                    agent: {
                        fleet: {
                            enabled: true,
                            members: [
                                {
                                    id: 'coder',
                                    remote: 'pull',
                                    managed: { sourceOwner: 'src', logicalBotId: 'hub', policyRef: 'p1' },
                                },
                            ],
                            ...(policy === undefined || !policyPresent ? {} : { policies: { p1: policy } }),
                        },
                    },
                }),
        } as unknown as ServerContext;
        return {
            ctx,
            inbox,
            logs,
            setPolicy: (next: Record<string, unknown> | undefined) => {
                policy = next;
            },
            setPolicyPresent: (present: boolean) => {
                policyPresent = present;
            },
        };
    }

    const MANAGED_PRINCIPAL = (): McpRequestPrincipal => ({
        callerId: 'ci-bot',
        scopes: ['mcp:read', 'mcp:write', 'worker', 'a2a:send'],
        boundMember: { project: HUB, member: MANAGED_MEMBER },
    });

    test('denies unbound callers, missing policy and unapproved settlement without touching the queue', async () => {
        const h = await managedHarness();
        await h.inbox.send({
            from: 'operator',
            to: MANAGED_MEMBER,
            body: 'work',
            kind: 'request',
            requestKey: 'managed-1',
        });

        // A caller outside the policy gets no lease and the audit records actor + reason only.
        const stranger = { ...MANAGED_PRINCIPAL(), callerId: 'other-bot' };
        expect(await call('sp_worker_claim')(h.ctx, { member: MANAGED_MEMBER }, stranger)).toEqual({ lease: null });
        expect(h.logs.some((line) => line.includes('reason=missing-principal'))).toBe(true);

        // A managed member with no policy defined is denied closed.
        h.setPolicyPresent(false);
        expect(await call('sp_worker_claim')(h.ctx, { member: MANAGED_MEMBER }, MANAGED_PRINCIPAL())).toEqual({
            lease: null,
        });
        expect(h.logs.some((line) => line.includes('reason=missing-policy'))).toBe(true);
        h.setPolicyPresent(true);

        // Allowed control: the policy grants the claim.
        const claimed = (await call('sp_worker_claim')(h.ctx, { member: MANAGED_MEMBER }, MANAGED_PRINCIPAL())) as {
            lease: { taskId: string; attemptToken: string };
        };
        expect(claimed.lease.taskId).toBeTruthy();

        // Settlement is a separate managed action: without the `settle` intent it is denied.
        h.setPolicy({ ...POLICY, intents: ['claim'] });
        await expect(
            call('sp_worker_complete')(
                h.ctx,
                {
                    taskId: claimed.lease.taskId,
                    attemptToken: claimed.lease.attemptToken,
                    outcome: 'completed',
                },
                MANAGED_PRINCIPAL(),
            ),
        ).rejects.toThrow(/access-denied/);
        expect(h.logs.some((line) => line.includes('reason=intent-denied'))).toBe(true);

        // With the grant the same settlement succeeds.
        h.setPolicy(POLICY);
        const settled = (await call('sp_worker_complete')(
            h.ctx,
            {
                taskId: claimed.lease.taskId,
                attemptToken: claimed.lease.attemptToken,
                outcome: 'completed',
            },
            MANAGED_PRINCIPAL(),
        )) as { outcome: string };
        expect(settled.outcome).toBe('completed');
    });
});
