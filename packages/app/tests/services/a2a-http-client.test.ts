import { afterEach, describe, expect, test } from 'bun:test';
import type { ProcessExecutor, ProcessOptions, ProcessResult } from '@gobing-ai/ts-runtime';
import { A2aHttpClient, TOKEN_TTL_MS } from '../../src/services/a2a-member-transport';

/**
 * G82 1546: the A2A v1.0 HTTP+JSON client. These tests run against a REAL local HTTP server, so the
 * wire shape (paths, headers, bodies) is what a remote member would actually see — no external `a2a`
 * binary is installed or required.
 */

const MEMBER = {
    instanceId: 'proj-remote',
    a2a: 'http://placeholder',
    authEnv: 'REMOTE_TOKEN',
};

interface Recorded {
    method: string;
    path: string;
    authorization?: string;
    body?: unknown;
}

interface Server {
    url: string;
    calls: Recorded[];
    /** Queue of responses per request path key; the last entry repeats. */
    respond: (path: string, response: { status?: number; body: unknown }) => void;
    /** Queue of raw SSE bodies (each is the whole event stream for one request). */
    respondStream: (path: string, body: string) => void;
    stop: () => Promise<void>;
}

function startServer(): Server {
    const calls: Recorded[] = [];
    const responses = new Map<string, Array<{ status: number; body: unknown }>>();
    const streamResponses = new Map<string, string[]>();
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        async fetch(request) {
            const url = new URL(request.url);
            const text = await request.text();
            calls.push({
                method: request.method,
                path: url.pathname,
                ...(request.headers.get('authorization') === null
                    ? {}
                    : { authorization: request.headers.get('authorization') as string }),
                ...(text === '' ? {} : { body: JSON.parse(text) as unknown }),
            });
            const streams = streamResponses.get(url.pathname);
            if (streams !== undefined && streams.length > 0) {
                const body = streams.length > 1 ? (streams.shift() as string) : streams[0];
                return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
            }
            const queue = responses.get(url.pathname) ?? [{ status: 404, body: {} }];
            const next = (queue.length > 1 ? queue.shift() : queue[0]) as { status: number; body: unknown };
            return new Response(JSON.stringify(next.body), {
                status: next.status,
                headers: { 'content-type': 'application/json' },
            });
        },
    });
    return {
        url: `http://127.0.0.1:${server.port}`,
        calls,
        respond: (path, response) => {
            const queue = responses.get(path) ?? [];
            queue.push({ status: response.status ?? 200, body: response.body });
            responses.set(path, queue);
        },
        respondStream: (path, body) => {
            const queue = streamResponses.get(path) ?? [];
            queue.push(body);
            streamResponses.set(path, queue);
        },
        stop: () => server.stop(true),
    };
}

const servers: Server[] = [];
afterEach(async () => {
    for (const server of servers.splice(0)) await server.stop();
});

function server(): Server {
    const created = startServer();
    servers.push(created);
    return created;
}

function memberFor(url: string, extra: Record<string, unknown> = {}) {
    return { ...MEMBER, a2a: url, ...extra };
}

const CARD = {
    supportedInterfaces: [{ protocolVersion: '1.0' }],
    capabilities: { extensions: [{ uri: 'urn:spur:write-fencing:v1' }], streaming: true },
};

const COMPLETED_TASK = {
    task: {
        id: 'task-1',
        contextId: 'ctx-1',
        status: { state: 'TASK_STATE_COMPLETED', message: { parts: [{ text: 'ok' }] } },
        artifacts: [{ parts: [{ text: 'answer' }] }],
        metadata: { remoteBranch: 'sp/remote-e2e' },
    },
};

describe('1546 R2: native HTTP+JSON card and task calls', () => {
    test('card discovery is a public GET with no credential on the wire', async () => {
        const s = server();
        s.respond('/.well-known/agent-card.json', { body: CARD });
        const client = new A2aHttpClient({ env: { REMOTE_TOKEN: 'secret-value' } });
        const card = await client.card(memberFor(s.url));
        expect(card.protocolVersion).toBe('1.0');
        expect(card.capabilities?.streaming).toBe(true);
        expect(card.capabilities?.extensions?.[0]?.uri).toBe('urn:spur:write-fencing:v1');
        expect(s.calls[0]).toEqual({ method: 'GET', path: '/.well-known/agent-card.json' });
    });

    test('message:send posts the A2A message body with the bearer token', async () => {
        const s = server();
        s.respond('/message:send', { body: { task: { id: 'task-1', contextId: 'ctx-1' } } });
        const client = new A2aHttpClient({ env: { REMOTE_TOKEN: 'secret-value' } });
        const sent = await client.send(memberFor(s.url), 'read only', 'msg-1');
        expect(sent).toEqual({ taskId: 'task-1', contextId: 'ctx-1' });
        expect(s.calls[0]?.method).toBe('POST');
        expect(s.calls[0]?.authorization).toBe('Bearer secret-value');
        expect(s.calls[0]?.body).toEqual({
            message: { messageId: 'msg-1', role: 'user', parts: [{ text: 'read only' }] },
            configuration: { returnImmediately: true },
        });
    });

    test('tasks/<id> and tasks/<id>:cancel use the protocol paths', async () => {
        const s = server();
        s.respond('/tasks/task-1', { body: COMPLETED_TASK });
        s.respond('/tasks/task-1:cancel', { body: {} });
        const client = new A2aHttpClient({ env: { REMOTE_TOKEN: 'secret-value' } });
        const task = await client.get(memberFor(s.url), 'task-1');
        expect(task).toMatchObject({
            id: 'task-1',
            state: 'TASK_STATE_COMPLETED',
            artifactText: 'answer',
            remoteBranch: 'sp/remote-e2e',
        });
        await client.cancel(memberFor(s.url), 'task-1');
        expect(s.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
            'GET /tasks/task-1',
            'POST /tasks/task-1:cancel',
        ]);
    });

    test('an error envelope surfaces the member message, never the token', async () => {
        const s = server();
        s.respond('/tasks/task-1', {
            status: 500,
            body: { error: { status: 'INTERNAL', message: 'member exploded' } },
        });
        const client = new A2aHttpClient({ env: { REMOTE_TOKEN: 'secret-value' } });
        const error = await client.get(memberFor(s.url), 'task-1').catch((caught: Error) => caught);
        expect(String(error)).toContain('answered 500');
        expect(String(error)).toContain('member exploded');
        expect(String(error)).not.toContain('secret-value');
    });

    test('an unreachable member fails closed with the member named', async () => {
        const client = new A2aHttpClient({ env: { REMOTE_TOKEN: 'secret-value' } });
        // Port 1 refuses immediately on this host; the point is the typed failure, not the errno.
        const error = await client
            .card({ instanceId: 'proj-remote', a2a: 'http://127.0.0.1:1' })
            .catch((caught: Error) => caught);
        expect(String(error)).toContain('failed');
        expect(String(error)).toContain('proj-remote');
    });
});

describe('1547 R1/R2/R4: typed artifacts, status stream and context resume', () => {
    test('a task carries its typed data parts, not just answer text', async () => {
        const s = server();
        s.respond('/tasks/task-1', {
            body: {
                task: {
                    id: 'task-1',
                    contextId: 'ctx-1',
                    status: { state: 'TASK_STATE_COMPLETED' },
                    artifacts: [
                        { artifactId: 'answer', parts: [{ text: 'done' }] },
                        {
                            artifactId: 'delegation-result',
                            parts: [{ data: { schema: 'spur.delegation-result/v1', wbs: '1234' } }],
                        },
                    ],
                },
            },
        });
        const client = new A2aHttpClient({ env: { REMOTE_TOKEN: 'secret-value' } });
        const task = await client.get(memberFor(s.url), 'task-1');
        expect(task.artifactText).toBe('done');
        expect(task.dataArtifacts).toEqual([
            { artifactId: 'delegation-result', data: { schema: 'spur.delegation-result/v1', wbs: '1234' } },
        ]);
    });

    test('a resumed message carries the paused contextId', async () => {
        const s = server();
        s.respond('/message:send', { body: { task: { id: 'task-1', contextId: 'ctx-1' } } });
        const client = new A2aHttpClient({ env: { REMOTE_TOKEN: 'secret-value' } });
        await client.send(memberFor(s.url), 'the answer', 'task-1:answer', { contextId: 'ctx-1' });
        expect(s.calls[0]?.body).toMatchObject({
            message: { messageId: 'task-1:answer', parts: [{ text: 'the answer' }], contextId: 'ctx-1' },
        });
    });

    test('the status stream yields task frames until the connection closes', async () => {
        const s = server();
        const frame = (state: string) =>
            `data: ${JSON.stringify({ task: { id: 'task-1', contextId: 'ctx-1', status: { state } } })}\n\n`;
        s.respondStream('/tasks/task-1:subscribe', `${frame('TASK_STATE_WORKING')}${frame('TASK_STATE_COMPLETED')}`);
        const client = new A2aHttpClient({ env: { REMOTE_TOKEN: 'secret-value' } });
        const states: string[] = [];
        for await (const task of client.subscribe(memberFor(s.url), 'task-1')) states.push(task.state);
        expect(states).toEqual(['TASK_STATE_WORKING', 'TASK_STATE_COMPLETED']);
    });

    test('a stream that never opens throws so the caller can fall back to polling', async () => {
        const s = server();
        // No stream response registered for this path: the fake answers 404 JSON.
        const client = new A2aHttpClient({ env: { REMOTE_TOKEN: 'secret-value' } });
        const error = await (async () => {
            for await (const _task of client.subscribe(memberFor(s.url), 'task-1')) return null;
            return null;
        })().catch((caught: Error) => caught);
        expect(String(error)).toContain('answered 404');
    });
});

/** A buffered process result with the required bookkeeping fields filled in. */
function processResult(overrides: Partial<ProcessResult> = {}): ProcessResult {
    return { command: 'mint', args: [], exitCode: 0, stdout: '', stderr: '', durationMs: 1, ...overrides };
}

/** A process seam that answers one argv with a scripted exit/stdout. */
class FakeProcess implements ProcessExecutor {
    readonly runs: ProcessOptions[] = [];
    constructor(private readonly answer: ProcessResult | Error) {}
    runStreaming(): never {
        throw new Error('runStreaming is unused: the token command is buffered');
    }
    async run(request: ProcessOptions): Promise<ProcessResult> {
        this.runs.push(request);
        if (this.answer instanceof Error) throw this.answer;
        return this.answer;
    }
}

describe('1546 R1/R3: pluggable tokenCommand auth', () => {
    test('the argv runs without a shell and its trimmed stdout is the bearer token', async () => {
        const s = server();
        s.respond('/message:send', { body: { task: { id: 'task-1', contextId: 'ctx-1' } } });
        const process = new FakeProcess(processResult({ stdout: 'oidc-token\n' }));
        const client = new A2aHttpClient({ env: {}, process });
        const member = memberFor(s.url, {
            authEnv: undefined,
            tokenCommand: ['gcloud', 'auth', 'print-identity-token'],
        });
        await client.send(member, 'read only', 'msg-1');
        // argv exactly as declared: no shell, no interpolation, cwd-independent.
        expect(process.runs[0]).toMatchObject({ command: 'gcloud', args: ['auth', 'print-identity-token'] });
        // The trimmed stdout is the bearer token; card discovery stays public (no credential).
        expect(s.calls[0]?.authorization).toBe('Bearer oidc-token');
    });

    test('the token is cached for the TTL and refreshed once on a 401', async () => {
        const s = server();
        s.respond('/message:send', { status: 401, body: { error: { status: 'UNAUTHENTICATED' } } });
        s.respond('/message:send', { body: { task: { id: 'task-1', contextId: 'ctx-1' } } });
        const process = new FakeProcess(processResult({ stdout: 'token-1\n' }));
        let clock = 0;
        const client = new A2aHttpClient({ env: {}, process, now: () => clock });
        const member = memberFor(s.url, { authEnv: undefined, tokenCommand: ['mint'] });
        await client.send(member, 'read only', 'msg-1');
        // First request 401'd, so the refresh re-minted once and retried the same call.
        expect(process.runs).toHaveLength(2);
        expect(s.calls.map((call) => call.authorization)).toEqual(['Bearer token-1', 'Bearer token-1']);
        // Inside the TTL a fresh request reuses the cached value instead of re-running the command.
        await client.send(member, 'again', 'msg-2');
        expect(process.runs).toHaveLength(2);
        // Past the TTL the command runs again.
        clock += TOKEN_TTL_MS + 1;
        await client.send(member, 'third', 'msg-3');
        expect(process.runs.length).toBeGreaterThanOrEqual(3);
    });

    test('a failing or empty tokenCommand fails closed without echoing its output', async () => {
        const process = new FakeProcess(
            processResult({ exitCode: 1, stdout: 'secret-value-leaked', stderr: 'denied' }),
        );
        const client = new A2aHttpClient({ env: {}, process });
        const error = await client
            .token({ instanceId: 'proj-remote', a2a: 'http://127.0.0.1:1', tokenCommand: ['mint'] })
            .catch((caught: Error) => caught);
        expect(String(error)).toContain('tokenCommand produced no token');
        expect(String(error)).not.toContain('secret-value-leaked');
    });

    test('an unset authEnv variable fails closed', async () => {
        const client = new A2aHttpClient({ env: {} });
        const error = await client
            .token({ instanceId: 'proj-remote', a2a: 'http://127.0.0.1:1', authEnv: 'REMOTE_TOKEN' })
            .catch((caught: Error) => caught);
        expect(String(error)).toContain('auth environment variable "REMOTE_TOKEN" is unset');
    });

    test('a member with no credential resolves to undefined (no Authorization header)', async () => {
        const s = server();
        s.respond('/tasks/task-1', { body: COMPLETED_TASK });
        const client = new A2aHttpClient({ env: {} });
        await client.get(memberFor(s.url, { authEnv: undefined }), 'task-1');
        expect(s.calls[0]?.authorization).toBeUndefined();
    });
});

test('a member without an a2a declaration is rejected before any network call', async () => {
    const client = new A2aHttpClient({ env: {} });
    const error = await client.get({ instanceId: 'proj-local' }, 'task-1').catch((caught: Error) => caught);
    expect(String(error)).toContain('no a2a Agent Card declaration');
});

// 1555 R9 (F10): the transport used to await an unbounded `reader.read()` on a silent stream and an
// unbounded response body, so a hung remote could hold a dispatch past every declared budget. These
// tests use a REAL loopback server that never answers, and assert the bound holds on the wall clock.
describe('1555 R9: one bounded dispatch budget', () => {
    /** A loopback server whose listed paths never produce a body (a hung remote). */
    function hangingServer(paths: { sse?: string[]; json?: string[] }): { url: string; stop: () => void } {
        const sse = new Set(paths.sse ?? []);
        const json = new Set(paths.json ?? []);
        const server = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            idleTimeout: 0,
            fetch(request) {
                const path = new URL(request.url).pathname;
                if (sse.has(path)) {
                    // Headers arrive, then nothing — the shape that used to park `reader.read()`.
                    return new Response(
                        new ReadableStream({
                            start(controller) {
                                controller.enqueue(new TextEncoder().encode(': open\n\n'));
                                // Deliberately never closes and never enqueues a data frame.
                            },
                        }),
                        { headers: { 'content-type': 'text/event-stream' } },
                    );
                }
                if (json.has(path)) {
                    return new Response(
                        new ReadableStream({
                            start(controller) {
                                controller.enqueue(new TextEncoder().encode('{"task":'));
                                // Body never completes: `response.json()` used to wait forever.
                            },
                        }),
                        { headers: { 'content-type': 'application/json' } },
                    );
                }
                return new Response('{}', { headers: { 'content-type': 'application/json' } });
            },
        });
        return { url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
    }

    async function within<T>(ms: number, run: Promise<T>): Promise<T> {
        return await Promise.race([
            run,
            new Promise<T>((_resolve, reject) => setTimeout(() => reject(new Error(`exceeded ${ms}ms`)), ms)),
        ]);
    }

    test('a hanging task body rejects through the call signal instead of parking forever', async () => {
        const hang = hangingServer({ json: ['/tasks/task-1'] });
        try {
            const client = new A2aHttpClient({ env: {} });
            const controller = new AbortController();
            setTimeout(() => controller.abort(), 50);
            const started = Date.now();
            const error = await within(
                2_000,
                client
                    .get(memberFor(hang.url, { authEnv: undefined }), 'task-1', {
                        signal: controller.signal,
                        timeoutMs: 50,
                    })
                    .catch((caught: Error) => caught),
            );
            expect(String(error)).toContain('A2A GET /tasks/task-1');
            expect(Date.now() - started).toBeLessThan(2_000);
        } finally {
            hang.stop();
        }
    });

    test('a silent SSE stream releases its pending read on abort — never a resubscribe', async () => {
        const hang = hangingServer({ sse: ['/tasks/task-1:subscribe'] });
        try {
            const client = new A2aHttpClient({ env: {} });
            const controller = new AbortController();
            const frames: unknown[] = [];
            const drained = (async () => {
                for await (const frame of client.subscribe(
                    memberFor(hang.url, { authEnv: undefined }),
                    'task-1',
                    controller.signal,
                )) {
                    frames.push(frame);
                }
            })();
            setTimeout(() => controller.abort(), 50);
            const error = await within(
                2_000,
                drained.catch((caught: Error) => caught),
            );
            expect(error).toBeInstanceOf(Error);
            expect(frames).toEqual([]);
        } finally {
            hang.stop();
        }
    });

    test('a spent budget mints no credential and names the reason', async () => {
        const process = {
            run: async () => {
                throw new Error('the token command must not run on a spent budget');
            },
        } as unknown as ProcessExecutor;
        const client = new A2aHttpClient({ env: {}, process });
        const error = await client
            .token({ instanceId: 'proj-remote', a2a: 'http://127.0.0.1:1', tokenCommand: ['mint'] }, { timeoutMs: 0 })
            .catch((caught: Error) => caught);
        expect(String(error)).toContain('the dispatch budget is spent');
    });

    test('the credential command cannot outlive the remaining budget', async () => {
        const sawTimeout: number[] = [];
        const process = {
            run: async (options: ProcessOptions) => {
                sawTimeout.push(options.timeout ?? -1);
                return {
                    exitCode: 1,
                    stdout: '',
                    stderr: 'timed out',
                    durationMs: 1,
                } as unknown as ProcessResult;
            },
        } as unknown as ProcessExecutor;
        const client = new A2aHttpClient({ env: {}, process });
        await client
            .token({ instanceId: 'proj-remote', a2a: 'http://127.0.0.1:1', tokenCommand: ['mint'] }, { timeoutMs: 120 })
            .catch(() => undefined);
        expect(sawTimeout).toEqual([120]);
    });

    test('the token helper receives the caller signal and a 401 refresh consumes the same deadline', async () => {
        const process = new FakeProcess(processResult({ stdout: 'token\n' }));
        let now = 0;
        let sends = 0;
        const fetcher = async () => {
            sends += 1;
            if (sends === 1) {
                now = 40;
                return new Response(JSON.stringify({ error: { status: 'UNAUTHENTICATED' } }), { status: 401 });
            }
            return new Response(JSON.stringify({ task: { id: 'task-1', contextId: 'ctx-1' } }), { status: 200 });
        };
        const client = new A2aHttpClient({
            env: {},
            process,
            now: () => now,
            fetch: fetcher as unknown as typeof fetch,
        });
        const controller = new AbortController();
        await client.send(
            memberFor('http://member.test', { authEnv: undefined, tokenCommand: ['mint'] }),
            'answer',
            'm-budget',
            { signal: controller.signal, timeoutMs: 120 },
        );
        expect(process.runs.map((run) => run.timeout)).toEqual([120, 80]);
        expect(process.runs[0]?.signal).toBe(controller.signal);
        expect(process.runs[1]?.signal).toBe(controller.signal);
    });
});

/**
 * 1667 R2 — the native client records one logical outbound operation per public call, including
 * parsing/validation, with a structural-only payload; internal credential refresh and subscription
 * frames add nothing and a missing or throwing sink never changes the protocol outcome.
 */
describe('1667 R2: outbound A2A request telemetry', () => {
    interface RecordedTelemetry {
        name: string;
        payload: Record<string, unknown>;
    }

    function recordingSink(events: RecordedTelemetry[]): {
        emit: (name: string, payload: Record<string, unknown>) => void;
    } {
        return {
            emit: (name, payload) => {
                events.push({ name, payload });
            },
        };
    }

    test('card, send, get and cancel each record one directional success with a structural payload', async () => {
        const s = server();
        s.respond('/.well-known/agent-card.json', { body: CARD });
        s.respond('/message:send', { body: { task: { id: 'task-1', contextId: 'ctx-1' } } });
        s.respond('/tasks/task-1', { body: COMPLETED_TASK });
        s.respond('/tasks/task-1:cancel', { body: {} });
        const events: RecordedTelemetry[] = [];
        let clock = 0;
        const fetcher = Object.assign(
            async (input: string | URL | Request, init?: RequestInit) => {
                clock += 42;
                return await fetch(input, init);
            },
            { preconnect: () => {} },
        ) as unknown as typeof fetch;
        const client = new A2aHttpClient({
            env: { REMOTE_TOKEN: 'secret-value' },
            fetch: fetcher,
            now: () => clock,
            events: recordingSink(events),
        });
        const member = memberFor(s.url);
        await client.card(member);
        await client.send(member, 'secret message body', 'msg-1');
        await client.get(member, 'task-1');
        await client.cancel(member, 'task-1');

        expect(events.map((event) => event.name)).toEqual([
            'a2a.request.completed',
            'a2a.request.completed',
            'a2a.request.completed',
            'a2a.request.completed',
        ]);
        expect(events.map((event) => event.payload)).toEqual([
            {
                direction: 'outbound',
                operation: 'card',
                outcome: 'success',
                durationMs: 42,
                member: 'proj-remote',
                statusCode: 200,
            },
            {
                direction: 'outbound',
                operation: 'send',
                outcome: 'success',
                durationMs: 42,
                member: 'proj-remote',
                statusCode: 200,
            },
            {
                direction: 'outbound',
                operation: 'get',
                outcome: 'success',
                durationMs: 42,
                member: 'proj-remote',
                statusCode: 200,
            },
            {
                direction: 'outbound',
                operation: 'cancel',
                outcome: 'success',
                durationMs: 42,
                member: 'proj-remote',
                statusCode: 200,
            },
        ]);
        const raw = JSON.stringify(events);
        expect(raw).not.toContain(s.url);
        expect(raw).not.toContain('secret-value');
        expect(raw).not.toContain('secret message body');
        expect(raw).not.toContain('/tasks/');
        expect(raw).not.toContain('/message:send');
    });

    test('credentials refresh on a 401 belongs to the same single call and emits no extra event', async () => {
        const s = server();
        s.respond('/message:send', { status: 401, body: { error: { status: 'UNAUTHENTICATED' } } });
        s.respond('/message:send', { body: { task: { id: 'task-1', contextId: 'ctx-1' } } });
        const events: RecordedTelemetry[] = [];
        const process = new FakeProcess(processResult({ stdout: 'token-1\n' }));
        const client = new A2aHttpClient({
            env: {},
            process,
            events: recordingSink(events),
        });
        const sent = await client.send(
            memberFor(s.url, { authEnv: undefined, tokenCommand: ['mint'] }),
            'answer',
            'msg-1',
        );
        expect(sent).toEqual({ taskId: 'task-1', contextId: 'ctx-1' });
        expect(process.runs).toHaveLength(2);
        expect(events).toHaveLength(1);
        expect(events[0]?.payload).toMatchObject({
            direction: 'outbound',
            operation: 'send',
            outcome: 'success',
            statusCode: 200,
            member: 'proj-remote',
        });
    });

    test('maps 401/403 to refused, other non-2xx and non-JSON to failed, validation to failed', async () => {
        const s = server();
        s.respond('/tasks/refused-401', { status: 401, body: { error: { status: 'UNAUTHENTICATED' } } });
        s.respond('/tasks/refused-403', { status: 403, body: { error: { status: 'PERMISSION_DENIED' } } });
        s.respond('/tasks/failed-500', { status: 500, body: { error: { status: 'INTERNAL', message: 'boom' } } });
        s.respond('/.well-known/agent-card.json', { body: { capabilities: {} } });
        const events: RecordedTelemetry[] = [];
        const client = new A2aHttpClient({ env: { REMOTE_TOKEN: 'secret-value' }, events: recordingSink(events) });
        const member = memberFor(s.url);

        for (const taskId of ['refused-401', 'refused-403', 'failed-500']) {
            await client.get(member, taskId).catch(() => undefined);
        }
        await client.card(member).catch(() => undefined);

        expect(events.map((event) => event.payload)).toMatchObject([
            { operation: 'get', outcome: 'refused', statusCode: 401 },
            { operation: 'get', outcome: 'refused', statusCode: 403 },
            { operation: 'get', outcome: 'failed', statusCode: 500 },
            { operation: 'card', outcome: 'failed', statusCode: 200, reason: 'invalid_response' },
        ]);

        const nonJsonEvents: RecordedTelemetry[] = [];
        const nonJsonClient = new A2aHttpClient({
            env: { REMOTE_TOKEN: 'secret-value' },
            fetch: (async () => new Response('not-json', { status: 200 })) as unknown as typeof fetch,
            events: recordingSink(nonJsonEvents),
        });
        await nonJsonClient.get(memberFor('http://member.test'), 'task-1').catch(() => undefined);
        expect(nonJsonEvents).toHaveLength(1);
        expect(nonJsonEvents[0]?.payload).toMatchObject({
            operation: 'get',
            outcome: 'failed',
            statusCode: 200,
        });
    });

    test('a thrown fetch error is failed unless the call signal is aborted (cancelled)', async () => {
        const events: RecordedTelemetry[] = [];
        const networkDown = (async () => {
            throw new Error('network down');
        }) as unknown as typeof fetch;
        const client = new A2aHttpClient({
            env: { REMOTE_TOKEN: 'secret-value' },
            fetch: networkDown,
            events: recordingSink(events),
        });
        const member = memberFor('http://member.test');
        await client.send(member, 'one', 'msg-1').catch(() => undefined);
        const controller = new AbortController();
        controller.abort();
        await client.send(member, 'two', 'msg-2', { signal: controller.signal }).catch(() => undefined);

        expect(events.map((event) => event.payload)).toMatchObject([
            { direction: 'outbound', operation: 'send', outcome: 'failed', reason: 'unreachable' },
            { direction: 'outbound', operation: 'send', outcome: 'cancelled' },
        ]);
        expect(events[0]?.payload.statusCode).toBeUndefined();
        expect(events[1]?.payload.statusCode).toBeUndefined();
    });

    test('a member with no declared address records no request (1681 R6)', async () => {
        const events: RecordedTelemetry[] = [];
        const client = new A2aHttpClient({ env: { REMOTE_TOKEN: 'secret-value' }, events: recordingSink(events) });
        const member = memberFor('');
        expect(client.card(member)).rejects.toThrow('no a2a Agent Card declaration');
        expect(client.subscribe(member, 'task-1').next()).rejects.toThrow('no a2a Agent Card declaration');
        await Promise.resolve();
        expect(events).toEqual([]);
    });

    test('names a missing credential and a spent time budget as the failure reason (1681 R6)', async () => {
        const events: RecordedTelemetry[] = [];
        const hanging = ((_url: string, init: RequestInit) =>
            new Promise((_resolve, reject) => {
                init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
            })) as unknown as typeof fetch;
        const noCredential = new A2aHttpClient({ env: {}, fetch: hanging, events: recordingSink(events) });
        await noCredential.get(memberFor('http://member.test'), 'task-1').catch(() => undefined);
        await noCredential
            .subscribe(memberFor('http://member.test'), 'task-1')
            .next()
            .catch(() => undefined);
        const slow = new A2aHttpClient({
            env: { REMOTE_TOKEN: 'secret-value' },
            fetch: hanging,
            events: recordingSink(events),
        });
        await slow.get(memberFor('http://member.test'), 'task-1', { timeoutMs: 20 }).catch(() => undefined);
        expect(events.map((event) => event.payload)).toMatchObject([
            { operation: 'get', outcome: 'failed', reason: 'credential' },
            { operation: 'subscribe', outcome: 'failed', reason: 'credential' },
            { operation: 'get', outcome: 'cancelled', reason: 'timeout' },
        ]);
    });

    test('each polling get counts as its own operation', async () => {
        const s = server();
        s.respond('/tasks/task-1', { body: COMPLETED_TASK });
        const events: RecordedTelemetry[] = [];
        const client = new A2aHttpClient({ env: { REMOTE_TOKEN: 'secret-value' }, events: recordingSink(events) });
        await client.get(memberFor(s.url), 'task-1');
        await client.get(memberFor(s.url), 'task-1');
        await client.get(memberFor(s.url), 'task-1');
        expect(events).toHaveLength(3);
        expect(events.every((event) => event.payload.operation === 'get' && event.payload.outcome === 'success')).toBe(
            true,
        );
    });

    test('subscribe records establishment only: frames add nothing and a refusal maps to refused', async () => {
        const s = server();
        const frame = (state: string) =>
            `data: ${JSON.stringify({ task: { id: 'task-1', contextId: 'ctx-1', status: { state } } })}\n\n`;
        s.respondStream('/tasks/task-1:subscribe', `${frame('TASK_STATE_WORKING')}${frame('TASK_STATE_COMPLETED')}`);
        s.respond('/tasks/task-refused:subscribe', { status: 403, body: { error: { status: 'PERMISSION_DENIED' } } });
        const events: RecordedTelemetry[] = [];
        const client = new A2aHttpClient({ env: { REMOTE_TOKEN: 'secret-value' }, events: recordingSink(events) });
        const member = memberFor(s.url);
        for await (const _task of client.subscribe(member, 'task-1')) {
            // two frames, still one establishment event
        }
        expect(events).toHaveLength(1);
        expect(events[0]?.payload).toMatchObject({
            direction: 'outbound',
            operation: 'subscribe',
            outcome: 'success',
            statusCode: 200,
            member: 'proj-remote',
        });

        await (async () => {
            for await (const _task of client.subscribe(member, 'task-refused')) return null;
            return null;
        })().catch(() => undefined);
        expect(events).toHaveLength(2);
        expect(events[1]?.payload).toMatchObject({ operation: 'subscribe', outcome: 'refused', statusCode: 403 });

        const aborted: RecordedTelemetry[] = [];
        const controller = new AbortController();
        controller.abort();
        const abortedClient = new A2aHttpClient({
            env: {},
            fetch: (async () => {
                throw new Error('aborted');
            }) as unknown as typeof fetch,
            events: recordingSink(aborted),
        });
        await (async () => {
            for await (const _task of abortedClient.subscribe(
                memberFor('http://member.test', { authEnv: undefined }),
                'task-1',
                controller.signal,
            )) {
                return null;
            }
            return null;
        })().catch(() => undefined);
        expect(aborted).toHaveLength(1);
        expect(aborted[0]?.payload).toMatchObject({ operation: 'subscribe', outcome: 'cancelled' });
    });

    test('a throwing sink never changes the protocol outcome, and no sink produces no events', async () => {
        const s = server();
        s.respond('/message:send', { body: { task: { id: 'task-1', contextId: 'ctx-1' } } });
        s.respond('/tasks/task-1', { body: COMPLETED_TASK });
        const throwing = new A2aHttpClient({
            env: { REMOTE_TOKEN: 'secret-value' },
            events: {
                emit: () => {
                    throw new Error('sink down');
                },
            },
        });
        const member = memberFor(s.url);
        expect(await throwing.send(member, 'answer', 'msg-1')).toEqual({ taskId: 'task-1', contextId: 'ctx-1' });
        expect((await throwing.get(member, 'task-1')).state).toBe('TASK_STATE_COMPLETED');

        const silent = new A2aHttpClient({ env: { REMOTE_TOKEN: 'secret-value' } });
        expect(await silent.send(member, 'answer', 'msg-2')).toEqual({ taskId: 'task-1', contextId: 'ctx-1' });
    });
});

describe('G94 R3: fleet member authentication remains compatible', () => {
    test('a declared member authEnv retained from the warning release authenticates a synthetic receiver', async () => {
        for (const envName of ['SPUR_A2A_TOKEN', 'SPUR_MCP_TOKEN']) {
            const s = server();
            s.respond('/message:send', { body: { task: { id: 'task-1', contextId: 'ctx-1' } } });
            const client = new A2aHttpClient({ env: { [envName]: 'retained-credential-value' } });
            const member = memberFor(s.url, { authEnv: envName });
            await client.send(member, 'answer', 'msg-1');
            expect(s.calls.at(-1)?.authorization).toBe('Bearer retained-credential-value');
        }
    });
});
