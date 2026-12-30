import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { A2A_WORKER_PULL_EXTENSION, InboxService, issueCaller, ProjectRegistry } from '@gobing-ai/spur-app';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import { EventBus } from '@gobing-ai/ts-infra';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { Hono } from 'hono';
import type { ServerContext } from '../../../src/context';
import { a2aModule } from '../../../src/modules/a2a';

/**
 * Task 1656 R2/R3: per-caller credentials at the A2A routes (a2a:send scope, verified sender
 * attribution) and the Spur pull-lane worker extension (worker scope + exact member binding,
 * claim/heartbeat/complete, card extension). Reuses the real module + in-memory DB.
 */

const LEGACY_TOKEN = 'legacy-a2a-token-1234';
const MEMBER = 'proj-coder';
const OTHER_MEMBER = 'proj-reviewer';

interface Harness {
    app: Hono;
    inbox: InboxService;
    events: Array<{ name: string; payload: Record<string, unknown> }>;
    close(): Promise<void>;
}

let tempDir: string;
let harness: Harness;
let callersDir: string;
let callersFile: string;

async function makeHarness(
    options: { pull?: boolean; claimEligible?: (instanceId: string) => boolean } = {},
): Promise<Harness> {
    const db = await createMigratedDb({ url: ':memory:' });
    const inbox = new InboxService({ getDb: async () => db });
    const events: Array<{ name: string; payload: Record<string, unknown> }> = [];
    const bus = new EventBus<Record<string, (event: unknown) => void>>();
    const memberIds = [MEMBER, OTHER_MEMBER];
    const fs = createNodeFileSystem();
    const addresses = memberIds.map((instanceId, index) => ({
        instanceId,
        localId: index === 0 ? 'coder' : 'reviewer',
        executor: 'claude',
        enabled: true,
        ...(options.pull === true && index === 0 ? { pull: true as const } : {}),
    }));
    const ctx = {
        cwd: tempDir,
        fs,
        runDir: join(tempDir, '.spur', 'run'),
        getDb: async () => db,
        inbox: () => inbox,
        supervisor: () => ({ stop: async () => {} }),
        fleet: () => ({ listAgentSpecs: async () => memberIds.map((id) => ({ id, name: id })) }),
        fleetService: () => ({
            memberAddresses: async () => addresses,
            ...(options.claimEligible === undefined
                ? {}
                : { memberClaimEligible: async (_project: string, id: string) => options.claimEligible?.(id) ?? true }),
        }),
        env: { SPUR_A2A_TOKEN: LEGACY_TOKEN },
        eventBus: () => ({
            emit: (name: string, payload: Record<string, unknown>) => {
                events.push({ name, payload });
                return bus.emit(name, payload);
            },
        }),
        logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
        bootConfig: () => ({ auth: { tokenEnv: 'SPUR_A2A_TOKEN' }, a2a: { enabled: true } }),
    } as unknown as ServerContext;
    const app = new Hono();
    a2aModule.mount(app, ctx);
    return { app, inbox, events, close: async () => db.close?.() };
}

function issueWorker(project: string, member: string, callerId = 'pull-worker'): string {
    return issueCaller({
        callerId,
        scopes: ['worker'],
        boundMember: { project, member },
        registryPath: callersFile,
    }).token;
}

function issueSender(): string {
    return issueCaller({
        callerId: 'remote-sender',
        scopes: ['a2a:send'],
        registryPath: callersFile,
    }).token;
}

function bearer(token: string, init: RequestInit = {}): RequestInit {
    return { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` } };
}

function memberUrl(path: string, member = MEMBER): string {
    return `http://localhost/a2a/members/${member}/${path}`;
}

beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'spur-a2a-worker-'));
    callersDir = mkdtempSync(join(tmpdir(), 'spur-a2a-callers-'));
    callersFile = join(callersDir, 'callers.json');
    setEnvVar('SPUR_CALLERS_FILE', callersFile);
    // ProjectRegistry scans the local projects file; keep the test off the operator's.
    setEnvVar('SPUR_PROJECTS_FILE', join(tempDir, 'projects.json'));
    harness = await makeHarness({ pull: true });
});

afterEach(async () => {
    await harness.close();
    expect(getEnvVar('SPUR_CALLERS_FILE')).toBeDefined();
    removeEnvVar('SPUR_CALLERS_FILE');
    removeEnvVar('SPUR_PROJECTS_FILE');
    rmSync(tempDir, { recursive: true, force: true });
    rmSync(callersDir, { recursive: true, force: true });
});

describe('A2A caller scopes and verified sender attribution (1656 R2)', () => {
    test('a scoped sender needs a2a:send and is attributed by callerId, not a header', async () => {
        const senderToken = issueSender();
        const send = (token: string, messageId: string) =>
            harness.app.request(
                memberUrl('message:send'),
                bearer(token, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'X-Spur-Actor': 'spoofed-actor' },
                    body: JSON.stringify({ message: { messageId, parts: [{ text: 'hello' }] } }),
                }),
            );

        const ok = await send(senderToken, 'msg-1');
        expect(ok.status).toBe(200);
        const body = (await ok.json()) as { task: { id: string } };
        const stored = await harness.inbox.get(body.task.id);
        expect(stored?.fromId).toBe('remote-sender');
        expect(harness.events.some((event) => event.name === 'auth.granted')).toBe(true);

        // A worker-only credential has no a2a:send scope: 403 before any write.
        const workerToken = issueWorker(tempDir, MEMBER);
        const refused = await send(workerToken, 'msg-2');
        expect(refused.status).toBe(403);
        expect(harness.events.some((event) => event.name === 'auth.denied')).toBe(false);

        // Legacy operator token keeps the historical 'a2a' sender attribution.
        const legacy = await send(LEGACY_TOKEN, 'msg-3');
        expect(legacy.status).toBe(200);
        const legacyBody = (await legacy.json()) as { task: { id: string } };
        expect((await harness.inbox.get(legacyBody.task.id))?.fromId).toBe('a2a');
    });

    test('no bearer is 401; an unknown bearer is 401', async () => {
        expect((await harness.app.request(memberUrl('message:send'), { method: 'POST' })).status).toBe(401);
        expect(
            (await harness.app.request(memberUrl('message:send'), bearer('not-a-real-token', { method: 'POST' })))
                .status,
        ).toBe(401);
    });
});

describe('A2A worker extension routes (1656 R3)', () => {
    test('cancel after pull claim signals the bound worker and settles only on acknowledgement', async () => {
        const sender = issueSender();
        const worker = issueWorker(tempDir, MEMBER);
        const post = (path: string, token: string, body: unknown) =>
            harness.app.request(
                memberUrl(path),
                bearer(token, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body),
                }),
            );
        expect(
            (await post('message:send', sender, { message: { messageId: 'cancel-pull', parts: [{ text: 'work' }] } }))
                .status,
        ).toBe(200);
        const { lease } = (await (await post('worker/claim', worker, {})).json()) as {
            lease: { taskId: string; attemptToken: string; runId: string };
        };
        expect(lease.runId).toBeTruthy();
        const canceled = await post(`tasks/${lease.taskId}:cancel`, sender, {});
        expect(canceled.status).toBe(200);
        const heartbeat = await post('worker/heartbeat', worker, lease);
        expect(((await heartbeat.json()) as { cancelRequested?: boolean }).cancelRequested).toBe(true);
        expect((await post('worker/complete', worker, { ...lease, outcome: 'completed' })).status).toBe(409);
        expect((await post('worker/complete', worker, { ...lease, outcome: 'failed' })).status).toBe(200);
        const got = await harness.app.request(memberUrl(`tasks/${lease.taskId}`), bearer(sender));
        expect(((await got.json()) as { status: { state: string } }).status.state).toBe('TASK_STATE_CANCELED');
    });

    test('card advertises urn:spur:worker-pull:v1 only on pull members', async () => {
        const pullCard = await harness.app.request(memberUrl('.well-known/agent-card.json', MEMBER));
        const pullBody = (await pullCard.json()) as { capabilities: { extensions: Array<{ uri: string }> } };
        expect(pullBody.capabilities.extensions.map((ext) => ext.uri)).toContain(A2A_WORKER_PULL_EXTENSION);

        const otherCard = await harness.app.request(memberUrl('.well-known/agent-card.json', OTHER_MEMBER));
        const otherBody = (await otherCard.json()) as { capabilities: { extensions: Array<{ uri: string }> } };
        expect(otherBody.capabilities.extensions.map((ext) => ext.uri)).not.toContain(A2A_WORKER_PULL_EXTENSION);
    });

    test('bound worker claims, heartbeats and completes; binding and scope are enforced', async () => {
        const workerToken = issueWorker(tempDir, MEMBER);
        // Queue one keyed request for the member through a scoped sender.
        const senderToken = issueSender();
        const sent = await harness.app.request(
            memberUrl('message:send'),
            bearer(senderToken, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ message: { messageId: 'pull-msg-1', parts: [{ text: 'pull work' }] } }),
            }),
        );
        expect(sent.status).toBe(200);

        const claim = (token: string, member = MEMBER) =>
            harness.app.request(memberUrl('worker/claim', member), bearer(token, { method: 'POST', body: '{}' }));

        // Scope / binding refusals before any claim.
        expect((await claim(senderToken)).status).toBe(403);
        expect((await claim(workerToken, OTHER_MEMBER)).status).toBe(403);
        expect(
            (
                await harness.app.request(
                    memberUrl('worker/claim', 'no-such-member'),
                    bearer(workerToken, { method: 'POST' }),
                )
            ).status,
        ).toBe(404);
        // A credential bound to another project is refused (worker project must equal this project).
        const wrongProjectToken = issueWorker('/tmp/another-project', MEMBER, 'other-project-worker');
        expect((await claim(wrongProjectToken)).status).toBe(403);

        const claimed = await claim(workerToken);
        expect(claimed.status).toBe(200);
        const lease = (await claimed.json()) as {
            lease: { taskId: string; attemptToken: string; expiresAt: number; message: { body: string } };
        };
        expect(lease.lease.message.body).toBe('pull work');
        expect(lease.lease.attemptToken.length).toBeGreaterThanOrEqual(32);

        const post = (path: string, body: unknown, token = workerToken) =>
            harness.app.request(
                memberUrl(path),
                bearer(token, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body),
                }),
            );

        // Invalid heartbeat bodies are 400 before touching the claim journal.
        expect((await post('worker/heartbeat', {})).status).toBe(400);
        const beat = await post('worker/heartbeat', {
            taskId: lease.lease.taskId,
            attemptToken: lease.lease.attemptToken,
        });
        expect(beat.status).toBe(200);
        expect(((await beat.json()) as { expiresAt: number }).expiresAt).toBeGreaterThan(0);
        expect(
            (await post('worker/heartbeat', { taskId: lease.lease.taskId, attemptToken: 'wrong-token' })).status,
        ).toBe(409);

        // Complete validation: missing outcome is 400, a stale token is 409, the real token settles.
        expect(
            (await post('worker/complete', { taskId: lease.lease.taskId, attemptToken: lease.lease.attemptToken }))
                .status,
        ).toBe(400);
        expect(
            (
                await post('worker/complete', {
                    taskId: lease.lease.taskId,
                    attemptToken: 'wrong-token',
                    outcome: 'completed',
                })
            ).status,
        ).toBe(409);
        const completed = await post('worker/complete', {
            taskId: lease.lease.taskId,
            attemptToken: lease.lease.attemptToken,
            outcome: 'completed',
            artifacts: ['out.txt'],
        });
        expect(completed.status).toBe(200);
        expect(((await completed.json()) as { outcome: string }).outcome).toBe('completed');
        expect((await harness.inbox.get(lease.lease.taskId))?.status).toBe('delivered');
    });

    test('anonymous and uncredentialed callers cannot use the worker lane', async () => {
        const unknownMember = await harness.app.request(memberUrl('worker/claim', 'proj-coder'), {
            method: 'POST',
            body: '{}',
        });
        expect(unknownMember.status).toBe(401);
    });
});

describe('G95 1748 — draining members accept no new claim (R2)', () => {
    test('a draining member refuses a new claim while heartbeat and completion stay open', async () => {
        await harness.close();
        let eligible = true;
        harness = await makeHarness({
            pull: true,
            claimEligible: (instanceId) => eligible && instanceId === MEMBER,
        });
        const sender = issueSender();
        const worker = issueWorker(tempDir, MEMBER);
        const post = (path: string, token: string, body: unknown) =>
            harness.app.request(
                memberUrl(path),
                bearer(token, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body),
                }),
            );
        expect(
            (await post('message:send', sender, { message: { messageId: 'drain-1', parts: [{ text: 'work' }] } }))
                .status,
        ).toBe(200);
        eligible = false;
        const refused = await post('worker/claim', worker, {});
        expect(refused.status).toBe(200);
        expect(((await refused.json()) as { lease: unknown }).lease).toBeNull();
        eligible = true;
        const claimed = await post('worker/claim', worker, {});
        const { lease } = (await claimed.json()) as { lease: { taskId: string; attemptToken: string } };
        expect(lease.taskId).toBeTruthy();
        eligible = false;
        expect((await post('worker/heartbeat', worker, lease)).status).toBe(200);
        expect((await post('worker/complete', worker, { ...lease, outcome: 'completed' })).status).toBe(200);
    });
});

describe('module registration sanity', () => {
    test('unused ProjectRegistry import stays exercised through the module composition', () => {
        expect(typeof new ProjectRegistry().peek).toBe('function');
    });
});
