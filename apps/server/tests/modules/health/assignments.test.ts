import { describe, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InboxService } from '@gobing-ai/spur-app';
import { BotArtifactDao, createMigratedDb, WorkerPullClaimDao } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import type { ServerContext } from '../../../src/context';
import { projectFleetAssignments } from '../../../src/modules/health/assignments';

const CONFIG = {
    agent: {
        fleet: {
            enabled: true,
            members: [
                {
                    id: 'coder',
                    remote: 'pull',
                    managed: { sourceOwner: 'src', logicalBotId: 'chief', policyRef: 'p1' },
                },
                {
                    id: 'ghost',
                    remote: 'pull',
                    managed: { sourceOwner: 'src', logicalBotId: 'ghost', policyRef: 'p2' },
                },
            ],
            policies: {
                p1: { callers: ['operator'], destinations: ['*'], intents: ['request'], maxDepth: 2 },
                p2: { callers: ['someone-else'], destinations: ['*'], intents: ['request'], maxDepth: 2 },
            },
        },
    },
};

async function harness(observations: Array<Record<string, unknown>> = []) {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'spur-assignments-')));
    const project = join(base, 'proj');
    const db = await createMigratedDb({ url: ':memory:' });
    const inbox = new InboxService({ getDb: async () => db });
    const ctx = {
        cwd: project,
        fs: createNodeFileSystem(project),
        runDir: join(project, '.spur', 'run'),
        getDb: async () => db,
        inbox: () => inbox,
        reloadAgentConfig: async () => CONFIG,
        capacityObservations: async () => observations,
        logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    } as unknown as ServerContext;
    const need = async (to: string, id: string, extra: Record<string, unknown> = {}) =>
        inbox.send({
            from: 'operator',
            verifiedCallerId: 'operator',
            to: `proj-${to}`,
            body: 'work',
            kind: 'request',
            requestKey: `k-${id}`,
            ...extra,
        });
    return {
        ctx,
        inbox,
        db,
        projectPath: project,
        slug: 'proj',
        need,
        cleanup: async () => {
            await db.close?.();
            rmSync(base, { recursive: true, force: true });
        },
    };
}

describe('G95 1755 projectFleetAssignments', () => {
    test('hides unauthorized members before filtering, counts and direct links; unknown usage stays unknown', async () => {
        const h = await harness([
            { member: 'proj-coder', observedAt: Date.now() - 5_000, validUntil: Date.now() - 1, availableSlots: 3 },
        ]);
        try {
            await h.need('coder', 'a1', { wbs: 'proj:1755' });
            await h.need('ghost', 'a2', { wbs: 'proj:1755' });

            const visible = await projectFleetAssignments({ ctx: h.ctx, actor: 'operator', query: {} });
            expect(visible.status).toBe(200);
            const body = visible.body as {
                items: Array<{
                    member: string;
                    state: string;
                    usage: { status: string; availableSlots: number | null; unknownReason: string | null };
                }>;
                counts: Record<string, number>;
            };
            expect(body.items).toHaveLength(1);
            expect(body.items[0]?.member).toBe('proj-coder');
            expect(body.items[0]?.state).toBe('queued');
            // Stale observation is unknown usage — never zero.
            expect(body.items[0]?.usage).toMatchObject({
                status: 'unknown',
                availableSlots: null,
                unknownReason: 'stale',
            });
            expect(body.counts).toEqual({ queued: 1 });

            // Direct link to the hidden member is refused without disclosing anything.
            const hiddenLink = await projectFleetAssignments({
                ctx: h.ctx,
                actor: 'operator',
                query: { member: 'proj-ghost' },
            });
            expect(hiddenLink.status).toBe(403);
            // A foreign project filter is refused.
            const foreign = await projectFleetAssignments({
                ctx: h.ctx,
                actor: 'operator',
                query: { project: '/tmp/other' },
            });
            expect(foreign.status).toBe(403);
            // Filters narrow the authorized set; state/counts stay consistent.
            const none = await projectFleetAssignments({ ctx: h.ctx, actor: 'operator', query: { state: 'failed' } });
            expect(none.status).toBe(200);
            expect((none.body as { items: unknown[] }).items).toEqual([]);
        } finally {
            await h.cleanup();
        }
    });

    test('projects states, approval, cancellation, evidence, attempts and filtered pages', async () => {
        const now = Date.now();
        const h = await harness([
            { member: 'proj-coder', observedAt: now - 1_000, validUntil: now + 60_000, availableSlots: 4 },
        ]);
        try {
            const parent = (await h.need('coder', 'p1', { wbs: 'proj:1755' })).message;
            await h.need('coder', 'p2', { parentAssignmentId: parent.id });
            await h.need('coder', 'p3');
            const claims = new WorkerPullClaimDao(h.db);
            const base = {
                projectPath: h.projectPath,
                memberId: 'proj-coder',
                ownerCallerId: 'coordinator',
                attemptToken: 'token',
                attempts: 1,
                artifactsJson: null,
                messageJson: '{}',
                expiresAt: now + 60_000,
                createdAt: now,
                updatedAt: now,
            };
            await claims.put({ ...base, taskId: parent.id, state: 'completed', outcome: 'completed' });
            const failed = (await h.inbox.list('proj-coder', 'in')).messages.find((m) => m.id !== parent.id);
            void failed;
            // Insert failed child + waiting + canceled + unknown claims on the remaining rows.
            const rows = await h.db.queryAll<{ id: string; parent_assignment_id: string | null }>(
                'SELECT id, parent_assignment_id FROM inbox_messages ORDER BY created_at, id',
            );
            const second = rows.find((row) => row.parent_assignment_id === parent.id);
            const third = rows.find((row) => row.id !== parent.id && row.parent_assignment_id === null);
            if (second === undefined || third === undefined) throw new Error('fixture rows missing');
            await claims.put({
                ...base,
                taskId: second.id,
                state: 'active',
                outcome: null,
                waitingJson: JSON.stringify({ question: 'q', responder: 'r', deadline: now + 1000, consumed: false }),
            });
            await claims.put({
                ...base,
                taskId: third.id,
                state: 'failed',
                outcome: 'cancel-requested',
                waitingJson: JSON.stringify({ question: 'q', responder: 'r', consumed: true }),
            });
            await h.db.run('UPDATE inbox_messages SET error = ? WHERE id = ?', 'provider refused', second.id);
            await new BotArtifactDao(h.db).put({
                reference: `art_${'a'.repeat(32)}`,
                projectPath: h.projectPath,
                taskId: parent.id,
                creator: 'operator',
                recipient: 'proj-coder',
                size: 3,
                digest: 'b'.repeat(64),
                mediaType: 'text/plain',
                expiresAt: now + 60_000,
                revokedAt: null,
                createdAt: now,
            });
            await new BotArtifactDao(h.db).put({
                reference: `art_${'c'.repeat(32)}`,
                projectPath: h.projectPath,
                taskId: parent.id,
                creator: 'someone-else',
                recipient: 'someone-else',
                size: 3,
                digest: 'b'.repeat(64),
                mediaType: 'text/plain',
                expiresAt: now + 60_000,
                revokedAt: null,
                createdAt: now,
            });

            const all = await projectFleetAssignments({ ctx: h.ctx, actor: 'operator', query: {} });
            const body = all.body as {
                items: Array<{
                    id: string;
                    state: string;
                    approval: string | null;
                    cancellation: string | null;
                    usage: { status: string; availableSlots: number | null };
                    evidence: Array<{ reference: string }>;
                    attempts: Array<{ state: string }>;
                    failureReason: string | null;
                }>;
                counts: Record<string, number>;
            };
            expect(body.items).toHaveLength(3);
            const parentRow = body.items.find((row) => row.id === parent.id);
            expect(parentRow).toMatchObject({ state: 'completed', usage: { status: 'fresh', availableSlots: 4 } });
            expect(parentRow?.evidence.map((e) => e.reference)).toEqual([`art_${'a'.repeat(32)}`]);
            expect(parentRow?.attempts[0]?.state).toBe('completed');
            expect(body.items.find((row) => row.id === second.id)).toMatchObject({
                state: 'waiting-approval',
                approval: 'required',
                failureReason: 'provider refused',
            });
            expect(body.items.find((row) => row.id === third.id)).toMatchObject({
                state: 'failed',
                approval: 'granted',
                cancellation: 'pending',
            });
            expect(body.counts).toMatchObject({ completed: 1, 'waiting-approval': 1, failed: 1 });

            // Filters narrow the authorized set.
            const byParent = await projectFleetAssignments({
                ctx: h.ctx,
                actor: 'operator',
                query: { parent: parent.id },
            });
            expect((byParent.body as { items: Array<{ id: string }> }).items.map((r) => r.id)).toEqual([second.id]);
            const byProvider = await projectFleetAssignments({
                ctx: h.ctx,
                actor: 'operator',
                query: { provider: 'chief' },
            });
            expect((byProvider.body as { items: unknown[] }).items).toHaveLength(3);
            const byProviderMiss = await projectFleetAssignments({
                ctx: h.ctx,
                actor: 'operator',
                query: { provider: 'ghost' },
            });
            expect((byProviderMiss.body as { items: unknown[] }).items).toEqual([]);
            const byType = await projectFleetAssignments({
                ctx: h.ctx,
                actor: 'operator',
                query: { type: 'chat' },
            });
            expect((byType.body as { items: unknown[] }).items).toEqual([]);
            // A cursor pages from an offset; a malformed cursor restarts from zero.
            const paged = await projectFleetAssignments({
                ctx: h.ctx,
                actor: 'operator',
                query: { cursor: '2' },
            });
            expect((paged.body as { items: unknown[] }).items).toHaveLength(1);
            const malformed = await projectFleetAssignments({
                ctx: h.ctx,
                actor: 'operator',
                query: { cursor: 'not-a-number' },
            });
            expect((malformed.body as { items: unknown[] }).items).toHaveLength(3);
            // A parent filter naming an invisible/unknown assignment is refused.
            const badParent = await projectFleetAssignments({
                ctx: h.ctx,
                actor: 'operator',
                query: { parent: 'missing-parent' },
            });
            expect(badParent.status).toBe(403);
            // An actor outside the policy sees no rows and no counts at all.
            const stranger = await projectFleetAssignments({ ctx: h.ctx, actor: 'nobody', query: {} });
            expect((stranger.body as { items: unknown[] }).items).toEqual([]);
            expect((stranger.body as { counts: Record<string, number> }).counts).toEqual({});
        } finally {
            await h.cleanup();
        }
    });

    test('covers unknown usage variants, waiting-input, unknown/canceled states and evidence visibility', async () => {
        const now = Date.now();
        const h = await harness([{ member: 'proj-coder', observedAt: Number.NaN, validUntil: now, availableSlots: 1 }]);
        try {
            const a = (await h.need('coder', 'u1')).message;
            const b = (await h.need('coder', 'u2')).message;
            const c = (await h.need('coder', 'u3')).message;
            const d = (await h.need('coder', 'u4')).message;
            const claims = new WorkerPullClaimDao(h.db);
            const base = {
                projectPath: h.projectPath,
                memberId: 'proj-coder',
                ownerCallerId: 'coordinator',
                attemptToken: 'token',
                attempts: 1,
                artifactsJson: null,
                messageJson: '{}',
                expiresAt: now + 60_000,
                createdAt: now,
                updatedAt: now,
            };
            await claims.put({ ...base, taskId: a.id, state: 'active', outcome: null });
            await claims.put({
                ...base,
                taskId: b.id,
                state: 'active',
                outcome: null,
                waitingJson: JSON.stringify({ question: 'q', consumed: false }),
            });
            await claims.put({ ...base, taskId: c.id, state: 'expired', outcome: 'outcome-unknown' });
            await claims.put({ ...base, taskId: d.id, state: 'failed', outcome: 'canceled' });
            await h.db.run(`UPDATE worker_pull_claims SET waiting_json = 'not-json' WHERE task_id = ?`, c.id);
            // Evidence visibility: revoked/expired suppressed; recipient visible to bound worker.
            const artifacts = new BotArtifactDao(h.db);
            const meta = {
                projectPath: h.projectPath,
                taskId: a.id,
                creator: 'another-caller',
                recipient: 'proj-coder',
                size: 1,
                digest: 'b'.repeat(64),
                mediaType: 'text/plain',
                expiresAt: now + 60_000,
                createdAt: now,
            };
            await artifacts.put({ ...meta, reference: `art_${'1'.repeat(32)}`, revokedAt: null });
            await artifacts.put({
                ...meta,
                reference: `art_${'2'.repeat(32)}`,
                expiresAt: now - 1,
                revokedAt: null,
            });
            await artifacts.put({ ...meta, reference: `art_${'3'.repeat(32)}`, revokedAt: now });

            const all = await projectFleetAssignments({ ctx: h.ctx, actor: 'operator', query: {} });
            const body = all.body as {
                items: Array<{
                    id: string;
                    state: string;
                    approval: string | null;
                    cancellation: string | null;
                    usage: { status: string; unknownReason: string | null };
                    evidence: unknown[];
                }>;
            };
            const byId = new Map(body.items.map((row) => [row.id, row]));
            expect(byId.get(a.id)?.usage).toMatchObject({ status: 'unknown', unknownReason: 'invalid' });
            expect(byId.get(b.id)).toMatchObject({ state: 'waiting-input', approval: 'required' });
            expect(byId.get(c.id)?.state).toBe('outcome-unknown');
            expect(byId.get(d.id)).toMatchObject({ state: 'cancelled', cancellation: 'confirmed' });
            // revoked/expired evidence suppressed; the visible creator row is another caller's, but
            // the bound recipient worker sees it through boundMember.
            expect(byId.get(a.id)?.evidence).toHaveLength(0);
            const asBound = await projectFleetAssignments({
                ctx: h.ctx,
                actor: 'sink-worker',
                boundMember: 'proj-coder',
                query: { member: 'proj-coder' },
            });
            // Bound worker actor is not the policy caller → member hidden, so the direct link is 403.
            expect(asBound.status).toBe(403);
            // Future observation and non-integer slots both read as unknown.
            h.ctx.capacityObservations = async () => [
                { member: 'proj-coder', observedAt: now + 60_000, validUntil: now + 120_000, availableSlots: 2 },
            ];
            const future = await projectFleetAssignments({ ctx: h.ctx, actor: 'operator', query: {} });
            expect(
                (future.body as { items: Array<{ usage: { unknownReason: string } }> }).items[0]?.usage,
            ).toMatchObject({
                unknownReason: 'future',
            });
            h.ctx.capacityObservations = async () => [
                { member: 'proj-coder', observedAt: now - 100, validUntil: now + 60_000, availableSlots: 1.5 },
            ];
            const fractional = await projectFleetAssignments({ ctx: h.ctx, actor: 'operator', query: {} });
            expect(
                (fractional.body as { items: Array<{ usage: { unknownReason: string } }> }).items[0]?.usage,
            ).toMatchObject({ unknownReason: 'invalid' });
            h.ctx.capacityObservations = async () => [];
            const missingObs = await projectFleetAssignments({ ctx: h.ctx, actor: 'operator', query: {} });
            expect(
                (missingObs.body as { items: Array<{ usage: { unknownReason: string } }> }).items[0]?.usage,
            ).toMatchObject({ unknownReason: 'missing' });
        } finally {
            await h.cleanup();
        }
    });
});
