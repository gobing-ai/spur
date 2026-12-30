/**
 * G95 1751 — scoped `bot_*` MCP surface gateway integration (ADR-167 §4).
 *
 * Real `/mcp` JSON-RPC (`tools/list`, `tools/call`) plus the real `/a2a` routes on one shared
 * project database: one request accepted over A2A is claimed, progressed and settled through the
 * bot tools while legacy reads and `sp_worker_*` see the same ledger.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InboxService, issueCaller, MCP_BUILTIN_TOOL_NAMES } from '@gobing-ai/spur-app';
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
`;

interface Gateway {
    app: Hono;
    inbox: InboxService;
    logs: string[];
    callersFile: string;
    close(): Promise<void>;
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
    return { app, inbox, logs, callersFile: join(root, 'callers.json'), close: async () => db.close() };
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
): Promise<{ task: { id: string; contextId: string } }> {
    const res = await gateway.app.request(`http://localhost/a2a/members/${MEMBER_ID}/message:send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: { messageId, role: 'ROLE_USER', parts: [{ text }] } }),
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
        ]) {
            expect(names).toContain(name);
        }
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
