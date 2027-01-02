/**
 * G95 1751 — scoped `bot_*` MCP surface gateway integration (ADR-167 §4).
 *
 * Real `/mcp` JSON-RPC (`tools/list`, `tools/call`) plus the real `/a2a` routes on one shared
 * project database: one request accepted over A2A is claimed, progressed and settled through the
 * bot tools while legacy reads and `sp_worker_*` see the same ledger.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    ArtifactExchangeService,
    InboxService,
    issueCaller,
    MAX_ARTIFACT_BYTES,
    MCP_BUILTIN_TOOL_NAMES,
} from '@gobing-ai/spur-app';
import { removeEnvVar, setEnvVar, spurConfigSchema } from '@gobing-ai/spur-config';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import { EventBus } from '@gobing-ai/ts-infra';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { Hono } from 'hono';
import { parse as yamlParse } from 'yaml';
import type { ServerContext } from '../../../src/context';
import { a2aModule } from '../../../src/modules/a2a';
import { mcpModule } from '../../../src/modules/mcp';
import { MIN_MCP_PROTOCOL_VERSION } from '../../../src/modules/mcp/protocol';

const LEGACY = 'legacy-token-bot-1234';
const MEMBER_ID = 'coder';
const INSTANCE = 'proj-coder';

const CONFIG = `agent:
  fleet:
    enabled: true
    members:
      - id: coder
        remote: pull
        managed:
          sourceOwner: botworkspace
          logicalBotId: chief
          capabilities: [review]
      - id: sink
        remote: pull
`;

interface Gateway {
    app: Hono;
    inbox: InboxService;
    logs: string[];
    callersFile: string;
    close(): Promise<void>;
    db: Awaited<ReturnType<typeof createMigratedDb>>;
}

let root: string;
let gateway: Gateway;

function issue(args: {
    callerId: string;
    scopes: string[];
    boundMember?: { project: string; member: string };
}): string {
    return issueCaller({
        callerId: args.callerId,
        scopes: args.scopes as never,
        ...(args.boundMember === undefined ? {} : { boundMember: args.boundMember }),
        registryPath: gateway.callersFile,
    }).token;
}

async function makeGateway(): Promise<Gateway> {
    const db = await createMigratedDb({ url: ':memory:' });
    const inbox = new InboxService({ getDb: async () => db });
    const logs: string[] = [];
    const bus = new EventBus<Record<string, (event: unknown) => void>>();
    const fs = createNodeFileSystem(root);
    const ctx = {
        cwd: root,
        fs,
        runDir: join(root, '.spur', 'run'),
        env: { SPUR_A2A_TOKEN: LEGACY, SPUR_MCP_TOKEN: LEGACY },
        getDb: async () => db,
        inbox: () => inbox,
        taskService: () => ({
            show: async (wbs: string) => {
                if (wbs !== '1749') throw new Error('missing task');
                return { status: 'todo' };
            },
        }),
        reloadAgentConfig: async () =>
            spurConfigSchema.parse(yamlParse(readFileSync(join(root, '.spur', 'config.yaml'), 'utf8'))),
        eventBus: () => ({ emit: (name: string, payload: unknown) => bus.emit(name, payload) }),
        logger: {
            debug: () => {},
            info: (message: string) => logs.push(String(message)),
            warn: () => {},
            error: () => {},
        },
        bootConfig: () => ({
            auth: { tokenEnv: 'SPUR_A2A_TOKEN' },
            mcp: { enabled: true },
            a2a: { enabled: true },
        }),
    } as unknown as ServerContext;
    const app = new Hono();
    a2aModule.mount(app, ctx);
    mcpModule.mount(app, ctx);
    return { app, inbox, logs, callersFile: join(root, 'callers.json'), close: async () => db.close(), db };
}

async function rpc(
    method: string,
    params: Record<string, unknown> | undefined,
    token: string,
): Promise<{ status: number; result?: unknown; error?: { code: number; message: string } }> {
    const res = await gateway.app.request('http://localhost/mcp', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Mcp-Protocol-Version': MIN_MCP_PROTOCOL_VERSION,
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params === undefined ? {} : { params }) }),
    });
    const body = (await res.json()) as { result?: unknown; error?: { code: number; message: string } };
    return { status: res.status, ...body };
}

async function callTool<T = Record<string, unknown>>(
    name: string,
    args: Record<string, unknown>,
    token: string,
): Promise<T> {
    const response = await rpc('tools/call', { name, arguments: args }, token);
    if (response.error !== undefined) throw new Error(`${response.error.code}: ${response.error.message}`);
    const result = response.result as { content?: Array<{ text: string }>; structuredContent?: unknown };
    return (result.structuredContent ?? JSON.parse(result.content?.[0]?.text ?? 'null')) as T;
}

async function a2aSend(
    token: string,
    messageId: string,
    text: string,
    fields: Record<string, unknown> = {},
): Promise<{ task: { id: string; contextId: string } }> {
    const res = await gateway.app.request(`http://localhost/a2a/members/${MEMBER_ID}/message:send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: { ...fields, messageId, role: 'ROLE_USER', parts: [{ text }] } }),
    });
    return (await res.json()) as { task: { id: string; contextId: string } };
}

async function a2aTask(token: string, taskId: string): Promise<{ status: { state: string }; artifacts?: unknown }> {
    const res = await gateway.app.request(`http://localhost/a2a/members/${MEMBER_ID}/tasks/${taskId}`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    return (await res.json()) as { status: { state: string }; artifacts?: unknown };
}

beforeEach(async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'spur-managed-bot-')));
    root = join(base, 'proj');
    mkdirSync(join(root, '.spur'), { recursive: true });
    writeFileSync(join(root, '.spur', 'config.yaml'), CONFIG, 'utf8');
    setEnvVar('SPUR_CALLERS_FILE', join(root, 'callers.json'));
    gateway = await makeGateway();
});

afterEach(async () => {
    await gateway.close();
    removeEnvVar('SPUR_CALLERS_FILE');
    rmSync(root, { recursive: true, force: true });
});

/** A scoped operator caller allowed to send and read, and a worker bound to the one member. */
const operatorToken = () => issue({ callerId: 'operator-1', scopes: ['a2a:send', 'mcp:read', 'mcp:write'] });
const workerToken = (callerId = 'pull-worker') =>
    issue({
        callerId,
        scopes: ['worker'],
        boundMember: { project: root, member: INSTANCE },
    });

describe('G95 1751 — scoped bot surface over one shared ledger (R1, R2)', () => {
    test('A2A keeps notifications out of assignments and refuses non-request parents', async () => {
        const token = operatorToken();
        const note = await a2aSend(token, 'note', 'update', { intent: 'notification' });
        expect((await gateway.inbox.get(note.task.id))?.kind).toBe('notification');
        expect((await a2aSend(token, 'child', 'work', { parentAssignmentId: note.task.id })).task).toBeNull();
    });

    test('A2A accepts only existing project task links', async () => {
        const token = operatorToken();
        expect((await a2aSend(token, 'valid', 'work', { wbs: 'proj:1749' })).task.id).toBeTruthy();
        expect((await a2aSend(token, 'missing', 'work', { wbs: 'proj:9999' })).task).toBeNull();
    });

    test('bot inbox cursor reaches requests beyond the first timeline page', async () => {
        for (let i = 0; i < 201; i++)
            await gateway.inbox.send({ from: 'operator-1', to: INSTANCE, kind: 'request', body: String(i) });
        const token = operatorToken();
        const ids = new Set<string>();
        let cursor: string | null = null;
        for (const size of [50, 50, 50, 50, 1]) {
            const page: { messages: { id: string }[]; nextCursor: string | null } = await callTool(
                'bot_inbox_list',
                cursor === null ? {} : { cursor },
                token,
            );
            expect(page.messages).toHaveLength(size);
            for (const message of page.messages) ids.add(message.id);
            cursor = page.nextCursor;
        }
        expect(ids.size).toBe(201);
        expect(cursor).toBeNull();
    });

    test('a local binding cannot read a different deployment with the same suffix', async () => {
        writeFileSync(join(root, '.spur', 'config.yaml'), `${CONFIG}      - id: other-coder\n        remote: pull\n`);
        const sent = await a2aSend(operatorToken(), 'binding', 'private');
        const other = issue({
            callerId: 'other',
            scopes: ['mcp:read'],
            boundMember: { project: root, member: 'coder' },
        });
        const target = await gateway.inbox.send({
            from: 'operator-1',
            to: 'proj-other-coder',
            body: 'private',
            kind: 'request',
        });
        const response = await callTool<{ messages: { id: string }[] }>('bot_inbox_list', {}, other);
        expect(response.messages.map((m) => m.id)).toEqual([sent.task.id]);
        expect(response.messages.map((m) => m.id)).not.toContain(target.message.id);
    });

    test('policy changes apply to existing assignments before inbox and detail reads', async () => {
        const operator = operatorToken();
        const { task } = await a2aSend(operator, 'policy', 'managed request');
        const update = (caller: string) =>
            writeFileSync(
                join(root, '.spur', 'config.yaml'),
                CONFIG.replace('logicalBotId: chief', 'logicalBotId: chief\n          policyRef: chiefPolicy') +
                    `    policies:
      chiefPolicy: { callers: [${caller}], destinations: ['*'], intents: [request], maxDepth: 1 }
`,
            );
        update('operator-1');
        expect(await callTool('bot_task_get', { taskId: task.id }, operator)).toMatchObject({
            assignment: { id: task.id },
        });
        update('someone-else');
        await expect(callTool('bot_task_get', { taskId: task.id }, operator)).rejects.toThrow(/assignment not found/);
        expect(await callTool('bot_inbox_list', {}, operator)).toMatchObject({ messages: [] });
    });

    test('discovery excludes deployments with an unresolved policy', async () => {
        writeFileSync(
            join(root, '.spur', 'config.yaml'),
            CONFIG.replace('logicalBotId: chief', 'logicalBotId: chief\n          policyRef: missing'),
        );
        const { bots } = await callTool<{ bots: unknown[] }>('bot_list', {}, operatorToken());
        expect(JSON.stringify(bots)).not.toContain(INSTANCE);
        expect(JSON.stringify(bots)).toContain('proj-sink');
    });

    test('R1: bot_* and A2A share one request, listing never claims, identical replay returns one receipt', async () => {
        const operator = operatorToken();
        const worker = workerToken();

        // Discovery for a read-scoped caller lists the eight bot tools alongside the legacy sp_* ones.
        const listed = await rpc('tools/list', undefined, operator);
        expect(listed.status).toBe(200);
        const names = (listed.result as { tools: Array<{ name: string }> }).tools.map((tool) => tool.name);
        for (const name of [
            'bot_list',
            'bot_agent_send',
            'bot_inbox_list',
            'bot_task_get',
            'bot_task_claim',
            'bot_task_progress',
            'bot_task_complete',
            'bot_task_fail',
            'bot_artifact_put',
            'bot_artifact_get',
            'bot_task_checkpoint',
            'bot_artifact_consume',
        ]) {
            expect(names).toContain(name);
        }
        // The combined authorized catalog carries exactly the twelve scoped bot tools.
        expect(names.filter((name) => name.startsWith('bot_'))).toHaveLength(12);
        // The whole bot namespace is reserved against manifest/workflow collisions.
        for (const name of ['bot_list', 'bot_task_claim']) expect(MCP_BUILTIN_TOOL_NAMES).toContain(name);

        // bot_list exposes the logical bot group, its member and honest unknown capacity.
        const bots = await callTool<{ bots: Array<{ logicalBotId: string; eligibleMembers: unknown[] }> }>(
            'bot_list',
            {},
            operator,
        );
        expect(bots.bots.map((bot) => bot.logicalBotId)).toContain('chief');
        const filtered = await callTool<{ bots: unknown[] }>('bot_list', { capability: 'review' }, operator);
        expect(filtered.bots).toHaveLength(1);

        // One request accepted over A2A is the same assignment the bot tools read.
        const sent = await a2aSend(operator, 'req-1', 'review the fleet');
        expect(sent.task.id).toBeTruthy();

        const listedInbox = await callTool<{ messages: Array<{ id: string; status: string; summary: string }> }>(
            'bot_inbox_list',
            { contextId: sent.task.contextId },
            operator,
        );
        expect(listedInbox.messages.map((message) => message.id)).toContain(sent.task.id);
        // Listing never claims work: the assignment is still queued, not claimed.
        expect((await gateway.inbox.get(sent.task.id))?.status).toBe('queued');

        // A mismatched request hint claims nothing; the matching hint claims exactly this assignment.
        expect(await callTool<{ lease: unknown }>('bot_task_claim', { requestHint: 'msg_other' }, worker)).toEqual({
            lease: null,
        });
        const claimed = await callTool<{
            lease: { attemptHandle: string; runId: string; expiresAt: number; message: { id: string; body: string } };
        }>('bot_task_claim', { requestHint: sent.task.id }, worker);
        expect(claimed.lease.message.id).toBe(sent.task.id);
        expect(claimed.lease.attemptHandle.startsWith('bh1.')).toBe(true);
        // A second claim while one is live returns empty — concurrent hinted claims have one winner.
        expect(await callTool<{ lease: unknown }>('bot_task_claim', { requestHint: sent.task.id }, worker)).toEqual({
            lease: null,
        });

        // Progress returns a revision and cancellation signal without renewing the lease.
        const progressed = await callTool<{
            accepted: boolean;
            revision: number;
            cancelRequested: boolean;
            updateId: string;
            replayed: boolean;
        }>(
            'bot_task_progress',
            { attemptHandle: claimed.lease.attemptHandle, updateId: 'upd-1', progress: 'halfway' },
            worker,
        );
        expect(progressed).toMatchObject({ accepted: true, updateId: 'upd-1', replayed: false });
        expect(progressed.cancelRequested).toBe(false);
        const revisionAfterProgress = progressed.revision;
        const replayProgress = await callTool<{ revision: number; replayed: boolean }>(
            'bot_task_progress',
            { attemptHandle: claimed.lease.attemptHandle, updateId: 'upd-1', progress: 'halfway' },
            worker,
        );
        expect(replayProgress).toEqual({ ...progressed, replayed: true });
        // The lease expiry did not move with progress (heartbeat stays a separate coordinator call).
        const viewedNow = await callTool<{ progress: { revision: number } }>(
            'bot_task_get',
            { taskId: sent.task.id },
            operator,
        );
        expect(viewedNow.progress.revision).toBe(revisionAfterProgress);

        // Completion through the bot tool is the same settlement legacy A2A reads.
        const completed = await callTool<{ taskId: string; outcome: string; references: string[]; replayed: boolean }>(
            'bot_task_complete',
            {
                attemptHandle: claimed.lease.attemptHandle,
                mutationId: 'mut-complete-1',
                result: 'done reviewing',
                references: ['out/review.json'],
            },
            worker,
        );
        expect(completed).toMatchObject({ taskId: sent.task.id, outcome: 'completed', replayed: false });
        const replayComplete = await callTool<Record<string, unknown>>(
            'bot_task_complete',
            {
                attemptHandle: claimed.lease.attemptHandle,
                mutationId: 'mut-complete-1',
                result: 'done reviewing',
                references: ['out/review.json'],
            },
            worker,
        );
        expect(replayComplete).toEqual({ ...completed, replayed: true });

        // A2A shows the same context and evidence for the assignment.
        const a2aResult = await a2aTask(operator, sent.task.id);
        expect(a2aResult.status.state).toBe('TASK_STATE_COMPLETED');
        expect(a2aResult.artifacts).toEqual(
            expect.arrayContaining([expect.objectContaining({ parts: [{ data: { path: 'out/review.json' } }] })]),
        );

        // bot_task_get agrees with A2A on state and exposes the bounded attempt history.
        const viewed = await callTool<{
            assignment: { id: string; contextId: string; member: string; status: string };
            evidence: unknown[];
            attempts: Array<{ state: string }>;
        }>('bot_task_get', { taskId: sent.task.id }, operator);
        expect(viewed.assignment).toMatchObject({
            id: sent.task.id,
            contextId: sent.task.contextId,
            member: INSTANCE,
        });
        expect(viewed.attempts[0]?.state).toBe('completed');
        expect(viewed.evidence).toEqual(
            expect.arrayContaining([expect.objectContaining({ parts: [{ data: { path: 'out/review.json' } }] })]),
        );
    });

    test('R2: bot_task_fail survives legacy reads and conflicting mutation reuse is refused', async () => {
        const operator = operatorToken();
        const worker = workerToken();
        const otherOperator = issue({ callerId: 'operator-2', scopes: ['a2a:send', 'mcp:read', 'mcp:write'] });
        const otherWorker = workerToken('other-worker');

        const sent = await a2aSend(operator, 'req-fail', 'fenced write');
        const claimed = await callTool<{ lease: { attemptHandle: string } }>(
            'bot_task_claim',
            { requestHint: sent.task.id },
            worker,
        );

        // The owner fails the assignment through the scoped tool.
        const failed = await callTool<{ taskId: string; outcome: string; failure: string; replayed: boolean }>(
            'bot_task_fail',
            {
                attemptHandle: claimed.lease.attemptHandle,
                mutationId: 'mut-fail-1',
                failure: 'provider refused the write',
            },
            worker,
        );
        expect(failed).toMatchObject({ taskId: sent.task.id, outcome: 'failed', replayed: false });

        // Identical replay by the same owner returns the same receipt.
        const replayed = await callTool<Record<string, unknown>>(
            'bot_task_fail',
            {
                attemptHandle: claimed.lease.attemptHandle,
                mutationId: 'mut-fail-1',
                failure: 'provider refused the write',
            },
            worker,
        );
        expect(replayed).toEqual({ ...failed, replayed: true });

        // Same mutation id with altered content is refused (never returns the old receipt).
        const conflicting = await rpc(
            'tools/call',
            {
                name: 'bot_task_fail',
                arguments: {
                    attemptHandle: claimed.lease.attemptHandle,
                    mutationId: 'mut-fail-1',
                    failure: 'a different failure',
                },
            },
            worker,
        );
        expect(conflicting.error?.message ?? '').toMatch(/mutation-id-conflict/);

        // Another caller reusing the mutation id (and handle) is refused without disclosing results.
        const foreignHandle = await rpc(
            'tools/call',
            {
                name: 'bot_task_fail',
                arguments: {
                    attemptHandle: claimed.lease.attemptHandle,
                    mutationId: 'mut-fail-1',
                    failure: 'provider refused the write',
                },
            },
            otherWorker,
        );
        expect(foreignHandle.error ?? foreignHandle.status !== 200).toBeTruthy();
        const foreignMutation = await rpc(
            'tools/call',
            {
                name: 'bot_task_fail',
                arguments: {
                    attemptHandle: claimed.lease.attemptHandle,
                    mutationId: 'mut-fail-1',
                    failure: 'provider refused the write',
                },
            },
            otherOperator,
        );
        expect(foreignMutation.error ?? foreignMutation.status !== 200).toBeTruthy();

        // The original failure stays visible through the legacy read path.
        const legacy = await a2aTask(operator, sent.task.id);
        expect(legacy.status.state).toBe('TASK_STATE_FAILED');
        const legacyInbox = await gateway.inbox.get(sent.task.id);
        expect(legacyInbox?.status).toBe('failed');

        // Legacy `sp_worker_*` tools remain and share the same worker-pull ledger.
        const second = await a2aSend(operator, 'req-legacy', 'legacy lane work');
        const legacyClaim = await callTool<{ lease: { taskId: string; attemptToken: string } }>(
            'sp_worker_claim',
            { member: INSTANCE },
            worker,
        );
        expect(legacyClaim.lease.taskId).toBe(second.task.id);
        const legacyComplete = await callTool<{ outcome: string }>(
            'sp_worker_complete',
            {
                taskId: legacyClaim.lease.taskId,
                attemptToken: legacyClaim.lease.attemptToken,
                outcome: 'completed',
            },
            worker,
        );
        expect(legacyComplete.outcome).toBe('completed');
        const legacyRead = await a2aTask(operator, second.task.id);
        expect(legacyRead.status.state).toBe('TASK_STATE_COMPLETED');
    });

    test('call before list: a worker-scoped caller reaches bot_task_claim without discovery, listing is refused', async () => {
        const operator = operatorToken();
        const worker = workerToken();
        const sent = await a2aSend(operator, 'req-call-first', 'direct call');

        // A worker credential has no mcp:read: discovery is refused.
        const listed = await rpc('tools/list', undefined, worker);
        expect(listed.status).toBe(403);

        // Direct invocation before any list still claims the hinted assignment.
        const claimed = await callTool<{ lease: { message: { id: string } } | null }>(
            'bot_task_claim',
            { requestHint: sent.task.id },
            worker,
        );
        expect(claimed.lease?.message.id).toBe(sent.task.id);

        // A stale token on the same handle is refused on progress.
        const stale = await rpc(
            'tools/call',
            {
                name: 'bot_task_progress',
                arguments: { attemptHandle: 'bh1.bm90b3Bl', updateId: 'upd-stale', progress: 'x' },
            },
            worker,
        );
        expect(stale.error ?? stale.status !== 200).toBeTruthy();
    });
});

describe('G95 1753 — bounded task-bound artifact exchange (R1)', () => {
    const TOKEN_CALLER = () => issue({ callerId: 'operator-1', scopes: ['a2a:send', 'mcp:read', 'mcp:write'] });
    const SINK_WORKER = () =>
        issue({
            callerId: 'sink-worker',
            scopes: ['worker', 'mcp:read'],
            boundMember: { project: root, member: 'proj-sink' },
        });

    function sha256Hex(content: string): string {
        return createHash('sha256').update(Buffer.from(content, 'utf8')).digest('hex');
    }

    function artifactService(): ArtifactExchangeService {
        return new ArtifactExchangeService({
            getDb: async () => gateway.db,
            projectRoot: root,
            fs: createNodeFileSystem(root),
        });
    }

    test('put/get round trip at the size bound; digest, size, expiry, revocation and cross-member reads fail', async () => {
        const operator = TOKEN_CALLER();
        const sink = SINK_WORKER();
        const sent = await a2aSend(operator, 'req-art', 'hand me an artifact');
        const taskId = sent.task.id;
        const content = 'A'.repeat(MAX_ARTIFACT_BYTES);
        const digest = sha256Hex(content);
        const expiresAt = Date.now() + 60_000;
        const putArgs = {
            taskId,
            recipient: 'proj-sink',
            contentBase64: Buffer.from(content, 'utf8').toString('base64'),
            size: String(MAX_ARTIFACT_BYTES),
            digest,
            mediaType: 'application/octet-stream',
            expiresAt: String(expiresAt),
            mutationId: 'art-mut-1',
        };

        // Oversized / malformed / digest-mismatch inputs are refused before storage.
        await expect(
            callTool('bot_artifact_put', { ...putArgs, size: String(MAX_ARTIFACT_BYTES + 1) }, operator),
        ).rejects.toThrow(/oversized/);
        await expect(
            callTool('bot_artifact_put', { ...putArgs, contentBase64: 'not base64!!' }, operator),
        ).rejects.toThrow(/invalid-input/);
        await expect(callTool('bot_artifact_put', { ...putArgs, digest: 'f'.repeat(64) }, operator)).rejects.toThrow(
            /digest-mismatch/,
        );
        await expect(callTool('bot_artifact_put', { ...putArgs, size: '7' }, operator)).rejects.toThrow(
            /size-mismatch/,
        );
        // An inaccessible assignment cannot be used as the artifact target.
        await expect(callTool('bot_artifact_put', { ...putArgs, taskId: 'msg_missing' }, operator)).rejects.toThrow(
            /assignment not found/,
        );

        // Boundary-sized round trip succeeds; identical replay returns the same opaque reference.
        const first = await callTool<{
            artifact: { reference: string; digest: string; size: number };
            replayed: boolean;
        }>('bot_artifact_put', putArgs, operator);
        expect(first.replayed).toBe(false);
        expect(first.artifact.reference.startsWith('art_')).toBe(true);
        expect(first.artifact.digest).toBe(digest);
        expect(first.artifact.size).toBe(MAX_ARTIFACT_BYTES);
        await expect(
            callTool(
                'bot_artifact_put',
                { ...putArgs, contentBase64: `AAAA${putArgs.contentBase64.slice(4)}` },
                operator,
            ),
        ).rejects.toThrow(/mutation-id-conflict|digest-mismatch/);
        const replay = await callTool<{ artifact: { reference: string }; replayed: boolean }>(
            'bot_artifact_put',
            putArgs,
            operator,
        );
        expect(replay).toEqual({ ...first, replayed: true });

        // The task records its opaque reference (visible to creator and intended recipient only).
        const viewed = await callTool<{ artifacts: Array<{ reference: string }> }>(
            'bot_task_get',
            { taskId },
            operator,
        );
        expect(viewed.artifacts.map((entry) => entry.reference)).toEqual([first.artifact.reference]);

        // The authorized recipient retrieves the intact bytes.
        const fetched = await callTool<{
            artifact: { reference: string; contentBase64: string; digest: string; size: number };
        }>('bot_artifact_get', { reference: first.artifact.reference }, sink);
        expect(fetched.artifact.reference).toBe(first.artifact.reference);
        expect(fetched.artifact.digest).toBe(digest);
        expect(Buffer.from(fetched.artifact.contentBase64, 'base64').toString('utf8')).toBe(content);

        // A caller who is neither creator nor recipient is refused, and the reference is suppressed
        // from their task read.
        const stranger = issue({ callerId: 'operator-2', scopes: ['a2a:send', 'mcp:read', 'mcp:write'] });
        await expect(callTool('bot_artifact_get', { reference: first.artifact.reference }, stranger)).rejects.toThrow(
            /forbidden/,
        );

        // Tampered bytes fail integrity verification on read.
        const storagePath = join(root, '.spur', 'artifacts', `${first.artifact.reference}.bin`);
        writeFileSync(storagePath, Buffer.from('tampered', 'utf8').toString('base64'), 'utf8');
        await expect(callTool('bot_artifact_get', { reference: first.artifact.reference }, sink)).rejects.toThrow(
            /tampered/,
        );
        // Restore the exact bytes.
        writeFileSync(storagePath, Buffer.from(content, 'utf8').toString('base64'), 'utf8');
        expect(
            (
                await callTool<{ artifact: { digest: string } }>(
                    'bot_artifact_get',
                    { reference: first.artifact.reference },
                    sink,
                )
            ).artifact.digest,
        ).toBe(digest);

        // Revocation by the creator ends access immediately.
        await artifactService().revoke(first.artifact.reference, 'operator-1');
        await expect(callTool('bot_artifact_get', { reference: first.artifact.reference }, sink)).rejects.toThrow(
            /revoked/,
        );
        const afterRevoke = await callTool<{ artifacts: unknown[] }>('bot_task_get', { taskId }, operator);
        expect(afterRevoke.artifacts).toHaveLength(0);

        // A short-lived reference expires and its read is refused.
        const shortLived = await callTool<{ artifact: { reference: string } }>(
            'bot_artifact_put',
            {
                ...putArgs,
                expiresAt: String(Date.now() + 40),
                mutationId: 'art-mut-2',
            },
            operator,
        );
        await Bun.sleep(80);
        await expect(callTool('bot_artifact_get', { reference: shortLived.artifact.reference }, sink)).rejects.toThrow(
            /expired/,
        );
    });
});

describe('Pilot coordinator over authenticated MCP', () => {
    test('only one dispatch intent wins, a restart recovers the binding and foreign callers cannot read it', async () => {
        const sender = operatorToken();
        const worker = workerToken();
        const other = workerToken('other');
        const taskId = (await a2aSend(sender, 'dispatch', 'pilot')).task.id;
        const checkpoint = (action: string, fields = {}, token = worker) =>
            callTool('bot_task_checkpoint', { taskId, action, ...fields }, token);
        expect(await checkpoint('read')).toEqual({ attempt: null });
        const { lease } = await callTool<{ lease: { attemptHandle: string } }>(
            'bot_task_claim',
            { requestHint: taskId },
            worker,
        );
        const attemptHandle = lease.attemptHandle;
        const start = () =>
            checkpoint('intent', {
                attemptHandle,
                runId: 'run-1',
                deadlineAt: new Date(Date.now() + 60000).toISOString(),
                mutationId: 'submit-1',
            });
        const outcomes = await Promise.allSettled([start(), start()]);
        expect(outcomes.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        await expect(checkpoint('read', {}, other)).rejects.toThrow();
        await expect(checkpoint('read', {}, sender)).rejects.toThrow();
        await expect(checkpoint('bind', { attemptHandle: 'wrong', externalId: 'p1' })).rejects.toThrow();
        await checkpoint('bind', { attemptHandle, externalId: 'p1' });
        await expect(checkpoint('bind', { attemptHandle, externalId: 'p2' })).rejects.toThrow();
        expect(await checkpoint('read')).toMatchObject({
            attempt: { state: 'bound', externalId: 'p1', runId: 'run-1', attemptHandle },
        });
        await callTool('bot_task_complete', { attemptHandle, mutationId: 'done', result: 'ok' }, worker);
        expect(await checkpoint('read')).toMatchObject({ attempt: { state: 'completed' } });
        await expect(checkpoint('uncertain', { attemptHandle })).rejects.toThrow();
    });
    test('only the bound recipient can commit a digest once, allowing replay of the winning delivery', async () => {
        const operator = operatorToken();
        const sink = issue({
            callerId: 'sink-worker',
            scopes: ['worker'],
            boundMember: { project: root, member: 'proj-sink' },
        });
        const taskId = (await a2aSend(operator, 'report', 'pilot')).task.id;
        const digest = createHash('sha256').update('ok').digest('hex');
        const { artifact } = await callTool<{ artifact: { reference: string } }>(
            'bot_artifact_put',
            {
                taskId,
                digest,
                mutationId: 'put-1',
                contentBase64: 'b2s=',
                mediaType: 'text/plain',
                size: '2',
                recipient: 'proj-sink',
                expiresAt: String(Date.now() + 60000),
            },
            operator,
        );
        const consume = (mutationId: string, token = sink, sha = digest) =>
            callTool('bot_artifact_consume', { reference: artifact.reference, mutationId, digest: sha }, token);
        await expect(consume('wrong', workerToken())).rejects.toThrow();
        await expect(consume('wrong', sink, '0'.repeat(64))).rejects.toThrow();
        const results = await Promise.allSettled([consume('one'), consume('two')]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        const winner = results[0]?.status === 'fulfilled' ? 'one' : 'two';
        expect(await consume(winner)).toMatchObject({ consumed: true, mutationId: winner });
        await expect(consume('new')).rejects.toThrow();
    });
});

describe('Provider checkpoint transitions and fencing', () => {
    async function begin() {
        const worker = workerToken();
        const taskId = (await a2aSend(operatorToken(), 'wait', 'pilot')).task.id;
        const { lease } = await callTool<{ lease: { attemptHandle: string } }>(
            'bot_task_claim',
            { requestHint: taskId },
            worker,
        );
        const checkpoint = (action: string, fields: Record<string, string> = {}) =>
            callTool('bot_task_checkpoint', { taskId, action, attemptHandle: lease.attemptHandle, ...fields }, worker);
        const intent = { runId: 'run', mutationId: 'once', deadlineAt: new Date(Date.now() + 60000).toISOString() };
        await expect(checkpoint('bind', { externalId: 'early' })).rejects.toThrow();
        await expect(checkpoint('intent', { ...intent, deadlineAt: 'invalid' })).rejects.toThrow();
        await checkpoint('intent', intent);
        return checkpoint;
    }
    test('wait, authorized resume, single follow-up, cancellation and quarantine retain the same claim', async () => {
        const checkpoint = await begin();
        expect(await checkpoint('heartbeat')).toHaveProperty('expiresAt');
        await checkpoint('bind', { externalId: 'first' });
        const resume = { continuationId: 'ref', responder: 'chief' };
        const wait = {
            ...resume,
            question: 'continue?',
            reason: 'needs input',
            waitDeadline: new Date(Date.now() + 30000).toISOString(),
        };
        expect(await checkpoint('wait', wait)).toMatchObject({
            attempt: { state: 'waiting', wait: { consumed: false } },
        });
        await expect(checkpoint('wait', wait)).rejects.toThrow();
        await expect(checkpoint('resume', { ...resume, responder: 'foreign' })).rejects.toThrow();
        await checkpoint('resume', resume);
        await expect(checkpoint('resume', resume)).rejects.toThrow();
        expect(await checkpoint('followUp', { externalId: 'second' })).toMatchObject({
            attempt: { state: 'bound', followUpIds: ['second'], consumedContinuations: ['ref'] },
        });
        await expect(checkpoint('followUp', { externalId: 'third' })).rejects.toThrow();
        expect(await checkpoint('cancel')).toMatchObject({ attempt: { state: 'cancel-pending' } });
        await expect(checkpoint('uncertain')).rejects.toThrow();
        expect(await checkpoint('confirmCancel', { reason: 'provider stopped' })).toMatchObject({
            attempt: { state: 'cancelled' },
        });
        expect(await checkpoint('quarantine', { reason: 'late', staleAttemptId: 'old' })).toMatchObject({
            attempt: { state: 'cancelled', quarantinedResults: [{ attemptId: 'old' }] },
        });
    });
    test('an ambiguous submission retains its known provider ID for observation', async () => {
        const checkpoint = await begin();
        await checkpoint('uncertain', { externalId: 'maybe' });
        expect(await checkpoint('read')).toMatchObject({ attempt: { state: 'uncertain', externalId: 'maybe' } });
    });
});
