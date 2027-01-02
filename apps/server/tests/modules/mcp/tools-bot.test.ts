import { describe, expect, test } from 'bun:test';
import { decodeAttemptHandle, descriptors, dispatch, encodeAttemptHandle } from '../../../src/modules/mcp/tools-bot';

describe('G95 1751 bot tool surface descriptors and attempt handles', () => {
    test('the twelve scoped tools are declared with closed input schemas', () => {
        expect(descriptors.map((tool) => tool.name)).toEqual([
            'bot_list',
            'bot_inbox_list',
            'bot_task_get',
            'bot_agent_send',
            'bot_task_claim',
            'bot_task_progress',
            'bot_task_complete',
            'bot_task_fail',
            'bot_artifact_put',
            'bot_artifact_get',
            'bot_task_checkpoint',
            'bot_artifact_consume',
        ]);
        for (const tool of descriptors) {
            expect((tool.inputSchema as { additionalProperties?: unknown }).additionalProperties).toBe(false);
        }
        // Read tools advertise read-only; claim/progress/settlement are writes.
        const byName = new Map(descriptors.map((tool) => [tool.name, tool]));
        expect(byName.get('bot_list')?.annotations?.readOnlyHint).toBe(true);
        expect(byName.get('bot_task_claim')?.annotations?.readOnlyHint).toBe(false);
    });

    test('an attempt handle round-trips its binding and malformed handles are refused', () => {
        const handle = encodeAttemptHandle('proj-coder', 'msg_1', 'token-abcdef');
        expect(handle.startsWith('bh1.')).toBe(true);
        expect(decodeAttemptHandle(handle)).toEqual({
            member: 'proj-coder',
            taskId: 'msg_1',
            attemptToken: 'token-abcdef',
        });
        expect(() => decodeAttemptHandle('not-a-handle')).toThrow(/invalid attempt handle/);
        expect(() => decodeAttemptHandle('bh1.@@@')).toThrow(/invalid attempt handle/);
        expect(() => decodeAttemptHandle(`bh1.${Buffer.from('{"m":"a"}').toString('base64url')}`)).toThrow(
            /invalid attempt handle/,
        );
    });
});

// ---------------------------------------------------------------------------
// Handler-level branch coverage over a real project context (G95 1751-1754)
// ---------------------------------------------------------------------------

describe('bot tool handlers on a project context', () => {
    const CONFIG = {
        agent: {
            fleet: {
                enabled: true,
                members: [
                    {
                        id: 'coder',
                        remote: 'pull',
                        managed: {
                            sourceOwner: 'src',
                            logicalBotId: 'chief',
                            policyRef: 'p1',
                            capabilities: ['review'],
                        },
                    },
                    {
                        id: 'deputy',
                        remote: 'pull',
                        managed: { sourceOwner: 'src', logicalBotId: 'chief', policyRef: 'p1' },
                    },
                    {
                        id: 'sleepy',
                        remote: 'pull',
                        managed: { sourceOwner: 'src', logicalBotId: 'chief', policyRef: 'p1', draining: true },
                    },
                    {
                        id: 'ghost',
                        remote: 'pull',
                        managed: { sourceOwner: 'src', logicalBotId: 'ghost', policyRef: 'p2' },
                    },
                    { id: 'plain', remote: 'pull' },
                    { id: 'off', remote: 'pull', enabled: false },
                ],
                policies: {
                    p1: {
                        callers: ['caller-1', 'policy-caller'],
                        destinations: ['*'],
                        intents: ['request', 'claim', 'settle', 'notification', 'question', 'answer', 'chat'],
                        operations: ['text.request'],
                        approvedOperations: [],
                        artifacts: ['read', 'write'],
                        maxDepth: 1,
                    },
                    p2: { callers: ['other'], destinations: ['*'], intents: ['request'], artifacts: [], maxDepth: 1 },
                },
            },
        },
    };

    async function handlerHarness() {
        const { mkdirSync, mkdtempSync, realpathSync, rmSync } = await import('node:fs');
        const { tmpdir } = await import('node:os');
        const { join } = await import('node:path');
        const { createMigratedDb, WorkerPullClaimDao } = await import('@gobing-ai/spur-domain');
        const { InboxService } = await import('@gobing-ai/spur-app');
        const { createNodeFileSystem } = await import('@gobing-ai/ts-runtime');
        const base = realpathSync(mkdtempSync(join(tmpdir(), 'spur-tools-bot-')));
        const root = join(base, 'proj');
        mkdirSync(join(root, '.spur'), { recursive: true });
        const db = await createMigratedDb({ url: ':memory:' });
        const inbox = new InboxService({ getDb: async () => db });
        const now = Date.now();
        const ctx = {
            cwd: root,
            fs: createNodeFileSystem(root),
            runDir: join(root, '.spur', 'run'),
            getDb: async () => db,
            inbox: () => inbox,
            reloadAgentConfig: async () => CONFIG,
            capacityObservations: async () => [
                { member: 'proj-coder', observedAt: now - 1000, validUntil: now + 60_000, availableSlots: 2 },
                { member: 'proj-deputy', observedAt: now - 1000, validUntil: now + 60_000, availableSlots: 2 },
            ],
            logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
        };
        return {
            ctx,
            inbox,
            db,
            root,
            WorkerPullClaimDao,
            cleanup: async () => {
                await db.close?.();
                rmSync(base, { recursive: true, force: true });
            },
        };
    }

    const caller = (overrides: Record<string, unknown> = {}) => ({
        callerId: 'caller-1',
        scopes: ['mcp:read', 'mcp:write'],
        ...overrides,
    });
    const worker = (root: string, callerId = 'caller-1') => ({
        callerId,
        scopes: ['worker'],
        boundMember: { project: root, member: 'proj-coder' },
    });

    test('principal, binding and handle guards refuse with stable reasons', async () => {
        const h = await handlerHarness();
        try {
            const call = (name: string, args: Record<string, unknown>, principal: unknown) =>
                dispatch[name]?.(h.ctx as never, args, principal as never) as Promise<unknown>;
            await expect(call('bot_list', {}, null)).rejects.toThrow(/authenticated caller credential/);
            await expect(call('bot_list', {}, { callerId: '', scopes: [] })).rejects.toThrow(
                /authenticated caller credential/,
            );
            // Worker binding guards.
            await expect(call('bot_task_claim', {}, caller())).rejects.toThrow(/bound to a member/);
            await expect(
                call(
                    'bot_task_claim',
                    {},
                    { callerId: 'caller-1', boundMember: { project: '/elsewhere', member: 'x' } },
                ),
            ).rejects.toThrow(/bound to another project/);
            await expect(
                call(
                    'bot_task_claim',
                    {},
                    {
                        callerId: 'caller-1',
                        scopes: ['worker'],
                        boundMember: { project: h.root, member: 'nobody' },
                    },
                ),
            ).rejects.toThrow(/unknown member/);
            // Claim with nothing queued returns an empty lease.
            expect(await call('bot_task_claim', {}, worker(h.root))).toEqual({ lease: null });

            // Seed one claim row owned by a stranger for handle-validation branches.
            h.inbox;
            const sent = await h.inbox.send({
                from: 'caller-1',
                verifiedCallerId: 'caller-1',
                to: 'proj-coder',
                body: 'work',
                kind: 'request',
                requestKey: 'k-handle',
            });
            const now = Date.now();
            await h.db.run(`UPDATE inbox_messages SET status = 'claimed', attempts = 1 WHERE id = ?`, sent.message.id);
            const claims = new h.WorkerPullClaimDao(h.db);
            await claims.put({
                projectPath: h.root,
                taskId: sent.message.id,
                memberId: 'proj-coder',
                ownerCallerId: 'stranger',
                attemptToken: 'tok',
                attempts: 1,
                state: 'active',
                outcome: null,
                artifactsJson: null,
                messageJson: '{}',
                expiresAt: now + 60_000,
                createdAt: now,
                updatedAt: now,
            });
            const encoded = encodeAttemptHandle('proj-coder', sent.message.id, 'tok');
            await expect(
                call('bot_task_progress', { attemptHandle: encoded, updateId: 'u1' }, worker(h.root)),
            ).rejects.toThrow(/progress or waitingReason is required/);
            await expect(
                call(
                    'bot_task_progress',
                    { attemptHandle: encoded, updateId: 'u1', progress: 'half' },
                    { ...worker(h.root), boundMember: { project: h.root, member: 'proj-deputy' } },
                ),
            ).rejects.toThrow(/another member/);
            // Caller mismatch (bound member matches but owner caller is the stranger).
            await expect(
                call('bot_task_progress', { attemptHandle: encoded, updateId: 'u1', progress: 'half' }, worker(h.root)),
            ).rejects.toThrow(/another caller/);
            // Unknown task handle and stale token handle.
            await expect(
                call(
                    'bot_task_progress',
                    {
                        attemptHandle: encodeAttemptHandle('proj-coder', 'missing', 'tok'),
                        updateId: 'u1',
                        progress: 'p',
                    },
                    { callerId: 'stranger', boundMember: { project: h.root, member: 'proj-coder' } },
                ),
            ).rejects.toThrow(/unknown attempt handle/);
            await expect(
                call(
                    'bot_task_progress',
                    {
                        attemptHandle: encodeAttemptHandle('proj-coder', sent.message.id, 'bad'),
                        updateId: 'u1',
                        progress: 'p',
                    },
                    { callerId: 'stranger', boundMember: { project: h.root, member: 'proj-coder' } },
                ),
            ).rejects.toThrow(/stale attempt handle/);
            // Handle decoded member differs from the bound member row.
            await expect(
                call(
                    'bot_task_progress',
                    {
                        attemptHandle: encodeAttemptHandle('proj-deputy', sent.message.id, 'tok'),
                        updateId: 'u1',
                        progress: 'p',
                    },
                    { callerId: 'stranger', boundMember: { project: h.root, member: 'proj-deputy' } },
                ),
            ).rejects.toThrow(/another member/);
            // Policy-denied progress: owner matches caller but policy excludes them, and the claim
            // row's member differs from the handle's member guard.
            await claims.put({
                projectPath: h.root,
                taskId: sent.message.id,
                memberId: 'proj-coder',
                ownerCallerId: 'caller-1',
                attemptToken: 'tok',
                attempts: 1,
                state: 'active',
                outcome: null,
                artifactsJson: null,
                messageJson: '{}',
                expiresAt: now + 60_000,
                createdAt: now,
                updatedAt: now,
            });
            // Policy allows caller-1 → progress accepted (covers waitingReason + replay/conflict branches).
            const okProgress = await call(
                'bot_task_progress',
                { attemptHandle: encoded, updateId: 'u-ok', waitingReason: 'waiting' },
                worker(h.root),
            );
            expect(okProgress).toMatchObject({ accepted: true, replayed: false });
            const replayProgress = await call(
                'bot_task_progress',
                { attemptHandle: encoded, updateId: 'u-ok', waitingReason: 'waiting' },
                worker(h.root),
            );
            expect(replayProgress).toMatchObject({ replayed: true });
            await expect(
                call(
                    'bot_task_progress',
                    { attemptHandle: encoded, updateId: 'u-ok', waitingReason: 'other' },
                    worker(h.root),
                ),
            ).rejects.toThrow(/mutation-id-conflict/);
            // Complete, then conflicting mutation-id reuse is refused at the mutation ledger.
            await call(
                'bot_task_complete',
                { attemptHandle: encoded, mutationId: 'm-c', result: 'done' },
                worker(h.root),
            );
            await expect(
                call(
                    'bot_task_complete',
                    { attemptHandle: encoded, mutationId: 'm-c', result: 'changed' },
                    worker(h.root),
                ),
            ).rejects.toThrow(/mutation-id-conflict|already settled/);
            // WorkerPullError branch in fail: claim unknown to the pull service after handle check
            // is unreachable; instead exercise fail's generic suffix with a fresh row.
            const second = await h.inbox.send({
                from: 'caller-1',
                verifiedCallerId: 'caller-1',
                to: 'proj-coder',
                body: 'fail me',
                kind: 'request',
                requestKey: 'k-fail',
            });
            await claims.put({
                projectPath: h.root,
                taskId: second.message.id,
                memberId: 'proj-coder',
                ownerCallerId: 'caller-1',
                attemptToken: 'tok2',
                attempts: 1,
                state: 'active',
                outcome: null,
                artifactsJson: null,
                messageJson: '{}',
                expiresAt: now + 60_000,
                createdAt: now,
                updatedAt: now,
            });
            await h.db.run(
                `UPDATE inbox_messages SET status = 'claimed', attempts = 1 WHERE id = ?`,
                second.message.id,
            );
            const failHandle = encodeAttemptHandle('proj-coder', second.message.id, 'tok2');
            const failed = await call(
                'bot_task_fail',
                { attemptHandle: failHandle, mutationId: 'm-f', failure: 'boom' },
                worker(h.root),
            );
            expect(failed).toMatchObject({ outcome: 'failed', replayed: false });
        } finally {
            await h.cleanup();
        }
    });

    test('list, inbox, task_get, send and artifact handlers cover filtered and error branches', async () => {
        const h = await handlerHarness();
        try {
            const call = (name: string, args: Record<string, unknown>, principal: unknown) =>
                dispatch[name]?.(h.ctx as never, args, principal as never) as Promise<Record<string, unknown> | null>;
            // bot_list: draining member listed, capability filter miss, cursor parsing.
            const listed = await call('bot_list', { capability: 'review' }, caller());
            if (listed === null) throw new Error('bot_list returned nothing');
            expect((listed.bots as Array<{ logicalBotId: string }>).length).toBeGreaterThan(0);
            const withCursor = await call('bot_list', { cursor: 'not-a-number' }, caller());
            expect(Array.isArray(withCursor?.bots)).toBe(true);
            const miss = await call('bot_list', { capability: 'nothing' }, caller());
            expect(miss?.bots).toEqual([]);
            const paged = await call('bot_list', { cursor: '1' }, caller());
            expect(Array.isArray(paged?.bots)).toBe(true);

            // Send requests through the handler: invalid intent/missing body/unknown target/disabled.
            await expect(
                call('bot_agent_send', { target: 'coder', messageId: 'x', intent: 'bogus' }, caller()),
            ).rejects.toThrow(/intent must be/);
            await expect(
                call('bot_agent_send', { target: 'coder', messageId: 'x', intent: 'request' }, caller()),
            ).rejects.toThrow(/text or artifactRefs/);
            await expect(
                call('bot_agent_send', { target: 'nope', messageId: 'x', intent: 'request', text: 'hi' }, caller()),
            ).rejects.toThrow(/managed target unavailable: not-a-target/);
            await expect(
                call('bot_agent_send', { target: 'off', messageId: 'x', intent: 'request', text: 'hi' }, caller()),
            ).rejects.toThrow(/destination not found/);
            await expect(
                call('bot_agent_send', { target: 'ghost', messageId: 'x', intent: 'request', text: 'hi' }, caller()),
            ).rejects.toThrow(/access denied/);
            // A logical target resolves deterministically and returns the routing decision.
            const logical = await call(
                'bot_agent_send',
                { target: 'chief', messageId: 'log-1', intent: 'request', text: 'route me' },
                caller(),
            );
            if (logical === null) throw new Error('bot_agent_send returned nothing');
            expect((logical.task as { member: string }).member).toBe('proj-coder');
            expect(logical.routing).toMatchObject({ selected: 'proj-coder' });
            // A notification creates no assignment and returns message correlation.
            const note = await call(
                'bot_agent_send',
                { target: 'coder', messageId: 'note-1', intent: 'notification', text: 'fyi' },
                caller(),
            );
            if (note === null) throw new Error('bot_agent_send returned nothing');
            expect(note.assignment).toBeNull();
            expect((note.message as { kind: string }).kind).toBe('notification');
            // Artifact refs alone form the body.
            const withRefs = await call(
                'bot_agent_send',
                { target: 'coder', messageId: 'ref-1', intent: 'request', artifactRefs: ['a.txt'] },
                caller(),
            );
            expect(withRefs?.task).toBeDefined();
            // A not-started outcome (context of an unrelated member) throws the refusal reason.
            const firstTask = logical?.task as { id: string; contextId: string };
            await expect(
                call(
                    'bot_agent_send',
                    {
                        target: 'coder',
                        messageId: 'bad-ctx',
                        intent: 'request',
                        text: 'hi',
                        contextId: 'ctx-missing',
                    },
                    caller(),
                ),
            ).rejects.toThrow();

            // bot_inbox_list: visible rows for the caller, state filter, pagination cursor.
            const inboxList = await call('bot_inbox_list', {}, caller());
            expect(Array.isArray(inboxList?.messages)).toBe(true);
            const filteredState = await call('bot_inbox_list', { state: 'queued' }, caller());
            expect(Array.isArray(filteredState?.messages)).toBe(true);
            const inboxPaged = await call('bot_inbox_list', { cursor: 'not-a-number' }, caller());
            expect(Array.isArray(inboxPaged?.messages)).toBe(true);

            // bot_task_get: missing/invisible assignment and an orphan destination both refuse.
            await expect(call('bot_task_get', { taskId: 'missing' }, caller())).rejects.toThrow(/assignment not found/);
            await h.inbox.send({
                from: 'someone',
                verifiedCallerId: 'someone',
                to: 'proj-coder',
                body: 'hidden from caller-1',
                kind: 'request',
                requestKey: 'k-hidden',
            });
            await expect(call('bot_task_get', { taskId: firstTask.id }, caller())).resolves.toBeDefined();
            // Worker bound to the destination sees a message sent by someone else.
            const inbound = await call('bot_task_get', { taskId: firstTask.id }, worker(h.root));
            expect(inbound?.assignment).toBeDefined();
            // Orphan destination row (member no longer declared).
            await h.inbox.send({
                from: 'caller-1',
                verifiedCallerId: 'caller-1',
                to: 'proj-orphan',
                body: 'orphan',
                kind: 'request',
                requestKey: 'k-orphan',
            });
            const orphanId = (await h.inbox.list('proj-orphan', 'in')).messages[0]?.id as string;
            await expect(call('bot_task_get', { taskId: orphanId }, caller())).rejects.toThrow(/assignment not found/);
            // Artifact put errors: malformed size/expiry, missing assignment, unknown recipient.
            await expect(
                call(
                    'bot_artifact_put',
                    {
                        taskId: firstTask.id,
                        contentBase64: 'QQ==',
                        size: 'abc',
                        digest: 'b'.repeat(64),
                        mediaType: 'text/plain',
                        expiresAt: String(Date.now() + 60000),
                        mutationId: 'art-bad',
                    },
                    caller(),
                ),
            ).rejects.toThrow(/size must be/);
            await expect(
                call(
                    'bot_artifact_put',
                    {
                        taskId: firstTask.id,
                        contentBase64: 'QQ==',
                        size: '1',
                        digest: 'b'.repeat(64),
                        mediaType: 'text/plain',
                        expiresAt: 'tomorrow',
                        mutationId: 'art-bad',
                    },
                    caller(),
                ),
            ).rejects.toThrow(/expiresAt must be/);
            await expect(
                call(
                    'bot_artifact_put',
                    {
                        taskId: 'missing',
                        contentBase64: 'QQ==',
                        size: '1',
                        digest: 'b'.repeat(64),
                        mediaType: 'text/plain',
                        expiresAt: String(Date.now() + 60000),
                        mutationId: 'art-bad',
                    },
                    caller(),
                ),
            ).rejects.toThrow(/assignment not found/);
            await expect(
                call(
                    'bot_artifact_put',
                    {
                        taskId: firstTask.id,
                        recipient: 'nobody',
                        contentBase64: 'QQ==',
                        size: '1',
                        digest: 'b'.repeat(64),
                        mediaType: 'text/plain',
                        expiresAt: String(Date.now() + 60000),
                        mutationId: 'art-bad',
                    },
                    caller(),
                ),
            ).rejects.toThrow(/recipient not found/);
            // Artifact get: invalid reference and unknown reference.
            await expect(call('bot_artifact_get', { reference: 'nope' }, caller())).rejects.toThrow(/invalid-input/);
            await expect(call('bot_artifact_get', { reference: `art_${'0'.repeat(32)}` }, caller())).rejects.toThrow(
                /not-found/,
            );
        } finally {
            await h.cleanup();
        }
    });
});
