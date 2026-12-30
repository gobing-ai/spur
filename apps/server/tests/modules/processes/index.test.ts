import { describe, expect, test } from 'bun:test';
import type { ProcessEntry, ProcessFrame } from '@gobing-ai/spur-app';
import { createMigratedDb, type DbAdapter, recordMemberSession } from '@gobing-ai/spur-domain';
import { Hono } from 'hono';
import type { ServerContext } from '../../../src/context';
import { enqueueFrame, processesModule, sendHeartbeat } from '../../../src/modules/processes';
import { setSseKeepaliveIntervalMsForTests } from '../../../src/modules/sse/stream-helpers';

test('stdin rejects null JSON without writing to the supervisor', async () => {
    const { ctx, stdinCalls } = ctxWithStubs({});
    const app = new Hono();
    processesModule.mount(app, ctx);
    const response = await app.request('/api/processes/unused/stdin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'null',
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'request body must be a JSON object' });
    expect(stdinCalls).toEqual([]);
});

/**
 * Build a stub ServerContext whose supervisor returns canned process data and
 * captures stdin writes. Unchecked cast — the module only touches `supervisor()`,
 * so a partial object is sufficient.
 */
function ctxWithStubs(opts: {
    list?: ProcessEntry[];
    get?: ProcessEntry | undefined;
    getFn?: (id: string) => ProcessEntry | undefined;
    getRingBuffer?: ProcessFrame[];
    getRingBufferFn?: () => ProcessFrame[];
    writeStdinThrows?: Error;
    start?: (id: string) => Promise<ProcessEntry>;
    stop?: (id: string) => Promise<void>;
    /** Ledger db exposed through ctx.getDb() (0897 session join); omitted → no getDb. */
    db?: DbAdapter;
}): {
    ctx: ServerContext;
    stdinCalls: Array<{ agentId: string; line: string }>;
    startCalls: string[];
    stopCalls: string[];
} {
    const stdinCalls: Array<{ agentId: string; line: string }> = [];
    const startCalls: string[] = [];
    const stopCalls: string[] = [];
    const start =
        opts.start ??
        (async (id: string) => {
            startCalls.push(id);
            return {
                agentId: id,
                pid: 1000,
                status: 'running',
                startedAt: '2026-07-05T00:00:00.000Z',
                exitCode: null,
                ringBuffer: [],
            };
        });
    const stop =
        opts.stop ??
        (async (id: string) => {
            stopCalls.push(id);
        });
    const supervisor = {
        list: () => opts.list ?? [],
        get: (id?: string) => (opts.getFn && id ? opts.getFn(id) : opts.get),
        getRingBuffer: opts.getRingBufferFn ?? (() => opts.getRingBuffer ?? []),

        writeStdin: (agentId: string, line: string) => {
            if (opts.writeStdinThrows) throw opts.writeStdinThrows;
            stdinCalls.push({ agentId, line });
        },
        start,
        stop,
    };
    const ctx = {
        supervisor: () => supervisor,
        ...(opts.db !== undefined ? { getDb: () => opts.db } : {}),
        // Empty registry by default — routes that read processRegistry() must not throw.
        processRegistry: () => ({
            listExecutions: () => [],
            getExecution: () => undefined,
            subscribe: () => () => {},
            begin: () => '',
            update: () => {},
            complete: () => {},
            clear: () => {},
        }),
    } as unknown as ServerContext;
    return { ctx, stdinCalls, startCalls, stopCalls };
}

describe('processes module', () => {
    describe('GET /api/processes', () => {
        test('returns empty list when no processes are supervised', async () => {
            const { ctx } = ctxWithStubs({});
            const app = new Hono();
            processesModule.mount(app, ctx);

            const res = await app.fetch(new Request('http://localhost/api/processes'));
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                processes: unknown[];
                count: number;
                executions: unknown[];
                executionsCount: number;
            };
            expect(body.processes).toEqual([]);
            expect(body.count).toBe(0);
            expect(body.executions).toEqual([]);
            expect(body.executionsCount).toBe(0);
        });

        test('returns process entries with id, pid, status, startedAt', async () => {
            const entry: ProcessEntry = {
                agentId: 'planner',
                pid: 12345,
                status: 'running',
                startedAt: '2026-07-05T00:00:00.000Z',
                exitCode: null,
                ringBuffer: [],
            };
            const { ctx } = ctxWithStubs({ list: [entry] });
            const app = new Hono();
            processesModule.mount(app, ctx);

            const res = await app.fetch(new Request('http://localhost/api/processes'));
            expect(res.status).toBe(200);
            const body = (await res.json()) as { processes: Array<Record<string, unknown>>; count: number };
            expect(body.count).toBe(1);
            expect(body.processes[0]?.agentId).toBe('planner');
            expect(body.processes[0]?.pid).toBe(12345);
            expect(body.processes[0]?.status).toBe('running');
            expect(body.processes[0]?.startedAt).toBe('2026-07-05T00:00:00.000Z');
        });

        test('includes ProcessRegistry executions alongside supervised list (0264)', async () => {
            const entry: ProcessEntry = {
                agentId: 'planner',
                pid: 12345,
                status: 'running',
                startedAt: '2026-07-05T00:00:00.000Z',
                exitCode: null,
                ringBuffer: [],
            };
            const { ctx } = ctxWithStubs({ list: [entry] });
            // Override registry with a one-shot execution.
            (ctx as { processRegistry: () => unknown }).processRegistry = () => ({
                listExecutions: () => [
                    {
                        id: 'pe_1',
                        label: 'git.status',
                        command: 'git',
                        args: ['status'],
                        pid: 99,
                        startedAt: '2026-07-05T01:00:00.000Z',
                        exitedAt: '2026-07-05T01:00:01.000Z',
                        exitCode: 0,
                        source: 'one-shot' as const,
                        status: 'exited' as const,
                    },
                ],
                getExecution: () => undefined,
                subscribe: () => () => {},
                begin: () => '',
                update: () => {},
                complete: () => {},
                clear: () => {},
            });
            const app = new Hono();
            processesModule.mount(app, ctx);

            const res = await app.fetch(new Request('http://localhost/api/processes'));
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                processes: unknown[];
                count: number;
                executions: Array<Record<string, unknown>>;
                executionsCount: number;
            };
            expect(body.count).toBe(1);
            expect(body.executionsCount).toBe(1);
            expect(body.executions[0]?.id).toBe('pe_1');
            expect(body.executions[0]?.source).toBe('one-shot');
            expect(body.executions[0]?.command).toBe('git');
        });

        // 0860 R1: the moved route must keep the predecessor's KEY SHAPE. The Board's
        // `parseExecutions` reads `teamId`, and an absent key rejected the whole response,
        // wedging the Processes watch list. Asserting presence (not only the values) is what
        // makes the client-side tolerance a backstop rather than the contract.
        test('1078 R5: the retired grouping id is absent from both row families of /api/processes', async () => {
            const entry: ProcessEntry = {
                agentId: 'planner',
                pid: 12345,
                status: 'running',
                startedAt: '2026-07-05T00:00:00.000Z',
                exitCode: null,
                ringBuffer: [],
            };
            const { ctx } = ctxWithStubs({ list: [entry] });
            (ctx as { processRegistry: () => unknown }).processRegistry = () => ({
                listExecutions: () => [
                    {
                        id: 'pe_1',
                        command: 'git',
                        args: ['status'],
                        pid: 99,
                        startedAt: '2026-07-05T01:00:00.000Z',
                        exitCode: 0,
                        source: 'one-shot' as const,
                        status: 'exited' as const,
                    },
                ],
                getExecution: () => undefined,
                subscribe: () => () => {},
                begin: () => '',
                update: () => {},
                complete: () => {},
                clear: () => {},
            });
            const app = new Hono();
            processesModule.mount(app, ctx);

            const res = await app.fetch(new Request('http://localhost/api/processes'));
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                processes: Array<Record<string, unknown>>;
                executions: Array<Record<string, unknown>>;
            };
            // 1078 R5: the field left the contract, the module and the Board together — neither
            // row family carries the key at all any more (it was a `null` placeholder since 0860).
            expect(Object.hasOwn(body.processes[0] ?? {}, 'teamId')).toBe(false);
            expect(Object.hasOwn(body.executions[0] ?? {}, 'teamId')).toBe(false);
        });
    });

    describe('POST /api/processes/:id/stdin', () => {
        test('forwards a line to the supervised process stdin', async () => {
            const { ctx, stdinCalls } = ctxWithStubs({});
            const app = new Hono();
            processesModule.mount(app, ctx);

            const res = await app.fetch(
                new Request('http://localhost/api/processes/planner/stdin', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ line: 'hello agent' }),
                }),
            );
            expect(res.status).toBe(200);
            const body = (await res.json()) as { ok: boolean };
            expect(body.ok).toBe(true);
            expect(stdinCalls).toEqual([{ agentId: 'planner', line: 'hello agent' }]);
        });

        test('rejects 400 when "line" is missing', async () => {
            const { ctx } = ctxWithStubs({});
            const app = new Hono();
            processesModule.mount(app, ctx);

            const res = await app.fetch(
                new Request('http://localhost/api/processes/planner/stdin', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({}),
                }),
            );
            expect(res.status).toBe(400);
        });

        test('surfaces supervisor errors as 400', async () => {
            const { ctx } = ctxWithStubs({ writeStdinThrows: new Error('Agent "x" is not running') });
            const app = new Hono();
            processesModule.mount(app, ctx);

            const res = await app.fetch(
                new Request('http://localhost/api/processes/x/stdin', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ line: 'hi' }),
                }),
            );
            expect(res.status).toBe(400);
            const body = (await res.json()) as { error: string };
            expect(body.error).toContain('not running');
        });
        test('rejects 400 when the body is not valid JSON', async () => {
            const { ctx } = ctxWithStubs({});
            const app = new Hono();
            processesModule.mount(app, ctx);

            const res = await app.fetch(
                new Request('http://localhost/api/processes/planner/stdin', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: '{not json',
                }),
            );
            expect(res.status).toBe(400);
            const body = (await res.json()) as { error: string };
            expect(body.error).toContain('valid JSON');
        });
    });

    describe('GET /api/processes/:id/stream', () => {
        test('returns 404 when agent is not found', async () => {
            const { ctx } = ctxWithStubs({ get: undefined });
            const app = new Hono();
            processesModule.mount(app, ctx);

            const res = await app.fetch(new Request('http://localhost/api/processes/ghost/stream'));
            expect(res.status).toBe(404);
        });

        test('returns text/event-stream and replays ring buffer', async () => {
            const frames: ProcessFrame[] = [
                { stream: 'stdout', ts: '2026-07-05T00:00:01.000Z', line: 'starting up', seq: 0 },
                { stream: 'stderr', ts: '2026-07-05T00:00:02.000Z', line: 'warning: low memory', seq: 1 },
            ];
            const entry: ProcessEntry = {
                agentId: 'planner',
                pid: 99,
                status: 'running',
                startedAt: '2026-07-05T00:00:00.000Z',
                exitCode: null,
                ringBuffer: frames,
            };
            const { ctx } = ctxWithStubs({ get: entry, getRingBuffer: frames });
            const app = new Hono();
            processesModule.mount(app, ctx);

            const res = await app.fetch(new Request('http://localhost/api/processes/planner/stream'));
            expect(res.status).toBe(200);
            expect(res.headers.get('content-type')).toBe('text/event-stream');

            // Read only the first few frames — the SSE stream is live/long-running.
            const reader = res.body?.getReader();
            expect(reader).toBeDefined();
            let text = '';
            if (reader) {
                // Read up to 10 chunks (replay + sync marker = 3 frames minimum).
                for (let i = 0; i < 10; i++) {
                    const { done, value } = await reader.read();
                    if (value) text += new TextDecoder().decode(value);
                    if (done || text.includes('--replay-done--')) break;
                }
                reader.cancel();
            }
            expect(text).toContain('starting up');
            expect(text).toContain('warning: low memory');
            expect(text).toContain('--replay-done--');
        });
        test('tears the stream down when the request signal is already aborted', async () => {
            const entry: ProcessEntry = {
                agentId: 'planner',
                pid: 99,
                status: 'running',
                startedAt: '2026-07-05T00:00:00.000Z',
                exitCode: null,
                ringBuffer: [],
            };
            const { ctx } = ctxWithStubs({ get: entry, getRingBuffer: [] });
            const app = new Hono();
            processesModule.mount(app, ctx);

            const controller = new AbortController();
            controller.abort();
            const res = await app.fetch(
                new Request('http://localhost/api/processes/planner/stream', { signal: controller.signal }),
            );
            expect(res.status).toBe(200);
            // Drain the body so the controller teardown path runs end-to-end.
            const reader = res.body?.getReader();
            let drained = false;
            if (reader) {
                while (true) {
                    const { done } = await reader.read();
                    if (done) {
                        drained = true;
                        break;
                    }
                }
            }
            expect(drained).toBe(true);
        });

        test('tears the stream down when the consumer cancels via reader.cancel()', async () => {
            const entry: ProcessEntry = {
                agentId: 'planner',
                pid: 99,
                status: 'running',
                startedAt: '2026-07-05T00:00:00.000Z',
                exitCode: null,
                ringBuffer: [],
            };
            const { ctx } = ctxWithStubs({ get: entry, getRingBuffer: [] });
            const app = new Hono();
            processesModule.mount(app, ctx);

            const res = await app.fetch(new Request('http://localhost/api/processes/planner/stream'));
            expect(res.status).toBe(200);
            expect(res.body).not.toBeNull();
            await res.body?.cancel();
            expect(res.body?.locked).toBe(false);
        });

        test('polls the ring buffer for new frames while the stream is open', async () => {
            // Integration test against real time: the live-tail block fires from a
            // setInterval(500ms). Deterministic time control would require an
            // injectable timer the server team module does not (yet) expose.
            // Cost: ~700ms wall-clock per run.
            const liveBuffer: ProcessFrame[] = [];
            const entry: ProcessEntry = {
                agentId: 'planner',
                pid: 99,
                status: 'running',
                startedAt: '2026-07-05T00:00:00.000Z',
                exitCode: null,
                ringBuffer: liveBuffer,
            };
            const { ctx } = ctxWithStubs({ get: entry, getRingBufferFn: () => liveBuffer });
            const app = new Hono();
            processesModule.mount(app, ctx);
            const res = await app.fetch(new Request('http://localhost/api/processes/planner/stream'));
            expect(res.status).toBe(200);
            const reader = res.body?.getReader();
            expect(reader).toBeDefined();
            if (reader) {
                const decoder = new TextDecoder();
                const collected: string[] = [];
                const start = Date.now();
                let replayDone = false;
                let liveTailReached = false;
                while (Date.now() - start < 1000) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    if (value) {
                        const chunk = decoder.decode(value);
                        collected.push(chunk);
                        if (chunk.includes('--replay-done--')) {
                            replayDone = true;
                            break;
                        }
                    }
                }
                expect(replayDone).toBe(true);
                // Now the stream is in live-tail phase; push a frame and wait for it.
                liveBuffer.push({ stream: 'stdout', ts: '2026-07-05T00:00:05.000Z', line: 'tail frame', seq: 0 });
                while (Date.now() - start < 2000) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    if (value) {
                        const chunk = decoder.decode(value);
                        collected.push(chunk);
                        if (chunk.includes('tail frame')) {
                            liveTailReached = true;
                            break;
                        }
                    }
                }
                expect(liveTailReached).toBe(true);
                await reader.cancel();
            }
        });

        test('live tail survives ring-buffer overflow (seq watermark, not array index)', async () => {
            // Regression: the old index cursor pointed past the array after an
            // overflow splice shifted frames left, silently skipping new frames.
            // Simulate: replay [seq 0, seq 1], then overflow drops seq 0 and
            // appends seq 2 — the tail must still deliver seq 2.
            const liveBuffer: ProcessFrame[] = [
                { stream: 'stdout', ts: '2026-07-05T00:00:01.000Z', line: 'frame zero', seq: 0 },
                { stream: 'stdout', ts: '2026-07-05T00:00:02.000Z', line: 'frame one', seq: 1 },
            ];
            const entry: ProcessEntry = {
                agentId: 'planner',
                pid: 99,
                status: 'running',
                startedAt: '2026-07-05T00:00:00.000Z',
                exitCode: null,
                ringBuffer: liveBuffer,
            };
            const { ctx } = ctxWithStubs({ get: entry, getRingBufferFn: () => liveBuffer });
            const app = new Hono();
            processesModule.mount(app, ctx);
            const res = await app.fetch(new Request('http://localhost/api/processes/planner/stream'));
            const reader = res.body?.getReader();
            expect(reader).toBeDefined();
            if (reader) {
                const decoder = new TextDecoder();
                const start = Date.now();
                let text = '';
                while (Date.now() - start < 1000 && !text.includes('--replay-done--')) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    if (value) text += decoder.decode(value);
                }
                expect(text).toContain('--replay-done--');
                // Overflow: drop the oldest frame, append a new one. The buffer
                // length is back to 2 — an index cursor (2) would skip it forever.
                liveBuffer.shift();
                liveBuffer.push({ stream: 'stdout', ts: '2026-07-05T00:00:05.000Z', line: 'post-overflow', seq: 2 });
                let delivered = false;
                while (Date.now() - start < 2000) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    if (value) {
                        text += decoder.decode(value);
                        if (text.includes('post-overflow')) {
                            delivered = true;
                            break;
                        }
                    }
                }
                expect(delivered).toBe(true);
                // Already-replayed frames must not repeat past the watermark.
                expect(text.split('frame one').length - 1).toBe(1);
                await reader.cancel();
            }
        });

        test('a revoked credential ends an open stream at the next keepalive', async () => {
            const { ctx } = ctxWithStubs({
                get: {
                    agentId: 'planner',
                    pid: 99,
                    status: 'running',
                    startedAt: '2026-07-05T00:00:00.000Z',
                    exitCode: null,
                    ringBuffer: [],
                },
            });
            let authorized = true;
            const app = new Hono<{ Variables: { apiAuthRevalidate: () => boolean } }>();
            app.use(async (c, next) => {
                c.set('apiAuthRevalidate', () => authorized);
                await next();
            });
            processesModule.mount(app as unknown as Hono, ctx);
            setSseKeepaliveIntervalMsForTests(5);
            try {
                const res = await app.request('/api/processes/planner/stream');
                authorized = false;
                // Resolves only because the server closed the stream.
                expect(await res.text()).not.toContain(': keepalive');
            } finally {
                setSseKeepaliveIntervalMsForTests(undefined);
            }
        });

        test('a buffered frame that cannot be serialized never claims the replay completed', async () => {
            const circular = {
                stream: 'stdout' as const,
                ts: '2026-07-05T00:00:09.000Z',
                line: 'boom',
                seq: 1,
            } as ProcessFrame & { self?: unknown };
            circular.self = circular;
            const ringBuffer: ProcessFrame[] = [circular];
            const { ctx } = ctxWithStubs({
                get: {
                    agentId: 'planner',
                    pid: 99,
                    status: 'running',
                    startedAt: '2026-07-05T00:00:00.000Z',
                    exitCode: null,
                    ringBuffer,
                },
                getRingBuffer: ringBuffer,
            });
            const app = new Hono();
            processesModule.mount(app, ctx);
            const abort = new AbortController();
            const res = await app.fetch(
                new Request('http://localhost/api/processes/planner/stream', { signal: abort.signal }),
            );
            setTimeout(() => abort.abort(), 50);
            expect(await res.text()).not.toContain('--replay-done--');
        });

        test('live-tail poll stops cleanly when enqueue fails (non-serializable frame)', async () => {
            // WHY: lines 165-167 — when enqueueFrame returns false during poll,
            // the poll interval must clear and the start() callback must return.
            // A circular frame makes JSON.stringify throw → enqueueFrame false.
            const liveBuffer: ProcessFrame[] = [];
            const entry: ProcessEntry = {
                agentId: 'planner',
                pid: 99,
                status: 'running',
                startedAt: '2026-07-05T00:00:00.000Z',
                exitCode: null,
                ringBuffer: liveBuffer,
            };
            const { ctx } = ctxWithStubs({ get: entry, getRingBufferFn: () => liveBuffer });
            const app = new Hono();
            processesModule.mount(app, ctx);
            const res = await app.fetch(new Request('http://localhost/api/processes/planner/stream'));
            const reader = res.body?.getReader();
            expect(reader).toBeDefined();
            if (!reader) throw new Error('expected body reader');

            const decoder = new TextDecoder();
            const start = Date.now();
            let text = '';
            while (Date.now() - start < 1000 && !text.includes('--replay-done--')) {
                const { value, done } = await reader.read();
                if (done) break;
                if (value) text += decoder.decode(value);
            }
            expect(text).toContain('--replay-done--');

            // Circular object → JSON.stringify throws inside enqueueSseFrame.
            const circular = {
                stream: 'stdout' as const,
                ts: '2026-07-05T00:00:09.000Z',
                line: 'boom',
                seq: 1,
            } as ProcessFrame & { self?: unknown };
            circular.self = circular;
            liveBuffer.push(circular);

            // Give the 500ms poll a chance to fire and hit the failure path.
            await new Promise((r) => setTimeout(r, 700));
            // Stream should still be readable / cancellable (no hang, no unhandled throw).
            await expect(reader.cancel()).resolves.toBeUndefined();
        });

        test('abort after live-tail starts clears the poll interval via closeController', async () => {
            // WHY: lines 174-177 — after poll starts, the closeController wrapper
            // clears pollInterval. Abort after --replay-done-- exercises that path
            // (cancel() overwrites closeController with a no-op, so use signal abort).
            const entry: ProcessEntry = {
                agentId: 'planner',
                pid: 99,
                status: 'running',
                startedAt: '2026-07-05T00:00:00.000Z',
                exitCode: null,
                ringBuffer: [],
            };
            const { ctx } = ctxWithStubs({ get: entry, getRingBuffer: [] });
            const app = new Hono();
            processesModule.mount(app, ctx);

            const ac = new AbortController();
            const res = await app.fetch(
                new Request('http://localhost/api/processes/planner/stream', { signal: ac.signal }),
            );
            expect(res.status).toBe(200);
            const reader = res.body?.getReader();
            expect(reader).toBeDefined();
            if (!reader) throw new Error('expected body reader');

            const decoder = new TextDecoder();
            const start = Date.now();
            let text = '';
            while (Date.now() - start < 1000 && !text.includes('--replay-done--')) {
                const { value, done } = await reader.read();
                if (done) break;
                if (value) text += decoder.decode(value);
            }
            expect(text).toContain('--replay-done--');

            // Wait one poll tick so closeController has been wrapped with clearInterval.
            await new Promise((r) => setTimeout(r, 550));
            ac.abort();
            // Drain until the stream ends after abort teardown.
            let ended = false;
            try {
                while (true) {
                    const { done } = await reader.read();
                    if (done) {
                        ended = true;
                        break;
                    }
                }
            } catch {
                // AbortError while reading is acceptable.
                ended = true;
            }
            expect(ended).toBe(true);
        });
    });

    describe('POST /api/agents/:id/start', () => {
        test('spawns the agent and returns 201 with pid and status', async () => {
            const { ctx, startCalls } = ctxWithStubs({});
            const app = new Hono();
            processesModule.mount(app, ctx);

            const res = await app.fetch(new Request('http://localhost/api/agents/planner/start', { method: 'POST' }));
            expect(res.status).toBe(201);
            const body = (await res.json()) as { ok: boolean; pid: number; status: string };
            expect(body.ok).toBe(true);
            expect(body.pid).toBe(1000);
            expect(body.status).toBe('running');
            expect(startCalls).toEqual(['planner']);
        });

        test('surfaces supervisor errors as 400', async () => {
            const { ctx } = ctxWithStubs({
                start: async () => {
                    throw new Error('spawn failed: not executable');
                },
            });
            const app = new Hono();
            processesModule.mount(app, ctx);

            const res = await app.fetch(new Request('http://localhost/api/agents/planner/start', { method: 'POST' }));
            expect(res.status).toBe(400);
            const body = (await res.json()) as { error: string };
            expect(body.error).toContain('spawn failed');
        });
    });

    describe('POST /api/agents/:id/stop', () => {
        test('stops the agent and returns 200 ok', async () => {
            const { ctx, stopCalls } = ctxWithStubs({});
            const app = new Hono();
            processesModule.mount(app, ctx);

            const res = await app.fetch(new Request('http://localhost/api/agents/planner/stop', { method: 'POST' }));
            expect(res.status).toBe(200);
            const body = (await res.json()) as { ok: boolean };
            expect(body.ok).toBe(true);
            expect(stopCalls).toEqual(['planner']);
        });

        test('surfaces supervisor errors as 400', async () => {
            const { ctx } = ctxWithStubs({
                stop: async () => {
                    throw new Error('not running');
                },
            });
            const app = new Hono();
            processesModule.mount(app, ctx);

            const res = await app.fetch(new Request('http://localhost/api/agents/planner/stop', { method: 'POST' }));
            expect(res.status).toBe(400);
            const body = (await res.json()) as { error: string };
            expect(body.error).toContain('not running');
        });
    });

    // 0860 R1: the module mounts no health probe at all — the former team-scoped
    // route was deleted rather than moved, and nothing replaced it.
    test('mounts no health probe', async () => {
        const { ctx } = ctxWithStubs({});
        const app = new Hono();
        processesModule.mount(app, ctx);

        const unowned = await app.fetch(new Request('http://localhost/api/health'));
        expect(unowned.status).toBe(404);
    });

    test('module is a no-op when ctx is undefined (Cloudflare Workers gate)', () => {
        const app = new Hono();
        processesModule.mount(app, undefined);
        // Should not throw and should register no routes.
    });
});

describe('sendHeartbeat', () => {
    test('enqueues a keepalive comment when the stream is open', () => {
        const closed = { current: false };
        const enqueued: Uint8Array[] = [];
        const controller = {
            enqueue: (data: Uint8Array) => {
                enqueued.push(data);
            },
        } as unknown as ReadableStreamDefaultController;
        sendHeartbeat(closed, controller, new TextEncoder());
        expect(enqueued.length).toBe(1);
        expect(new TextDecoder().decode(enqueued[0])).toBe(': keepalive\n\n');
    });

    test('is a no-op when the stream is closed', () => {
        const closed = { current: true };
        const enqueued: Uint8Array[] = [];
        const controller = {
            enqueue: (data: Uint8Array) => {
                enqueued.push(data);
            },
        } as unknown as ReadableStreamDefaultController;
        sendHeartbeat(closed, controller, new TextEncoder());
        expect(enqueued.length).toBe(0);
    });

    test('swallows the error when the controller is already torn down', () => {
        const closed = { current: false };
        const controller = {
            enqueue: () => {
                throw new TypeError('The controller is in a closed state.');
            },
        } as unknown as ReadableStreamDefaultController;
        expect(() => sendHeartbeat(closed, controller, new TextEncoder())).not.toThrow();
    });
});

describe('enqueueFrame', () => {
    test('enqueues a JSON data frame and returns true when the stream is open', () => {
        const closed = { current: false };
        const enqueued: Uint8Array[] = [];
        const controller = {
            enqueue: (data: Uint8Array) => {
                enqueued.push(data);
            },
        } as unknown as ReadableStreamDefaultController;
        const ok = enqueueFrame(closed, controller, new TextEncoder(), { line: 'hello' });
        expect(ok).toBe(true);
        expect(new TextDecoder().decode(enqueued[0])).toBe('data: {"line":"hello"}\n\n');
    });

    test('returns false without enqueuing when the stream is already closed', () => {
        const closed = { current: true };
        const enqueued: Uint8Array[] = [];
        const controller = {
            enqueue: (data: Uint8Array) => {
                enqueued.push(data);
            },
        } as unknown as ReadableStreamDefaultController;
        const ok = enqueueFrame(closed, controller, new TextEncoder(), { line: 'late' });
        expect(ok).toBe(false);
        expect(enqueued.length).toBe(0);
    });

    test('returns false when enqueue throws on a torn-down controller', () => {
        const closed = { current: false };
        const controller = {
            enqueue: () => {
                throw new TypeError('ReadableStream is closed');
            },
        } as unknown as ReadableStreamDefaultController;
        const ok = enqueueFrame(closed, controller, new TextEncoder(), { line: 'x' });
        expect(ok).toBe(false);
    });

    describe('member session join (0897)', () => {
        const entry = (agentId: string): ProcessEntry => ({
            agentId,
            pid: 1234,
            status: 'running',
            startedAt: '2026-07-05T00:00:00.000Z',
            exitCode: null,
            ringBuffer: [],
        });

        test('supervised entries carry the ledger session; entries without rows omit it', async () => {
            const db = await createMigratedDb({ url: ':memory:' });
            await recordMemberSession(db, 'planner', { mode: 'resume', id: 'sess-42' });
            const { ctx } = ctxWithStubs({ list: [entry('planner'), entry('worker')], db });
            const app = new Hono();
            processesModule.mount(app, ctx);

            const res = await app.fetch(new Request('http://localhost/api/processes'));
            expect(res.status).toBe(200);
            const body = (await res.json()) as { processes: Array<{ agentId: string; session?: unknown }> };
            const planner = body.processes.find((p) => p.agentId === 'planner');
            const worker = body.processes.find((p) => p.agentId === 'worker');
            expect(planner?.session).toEqual({ mode: 'resume', id: 'sess-42' });
            expect(worker?.session).toBeUndefined();
        });

        test('a broken ledger degrades to session-less entries (route still 200)', async () => {
            const { ctx } = ctxWithStubs({ list: [entry('planner')] });
            (ctx as { getDb: () => unknown }).getDb = () => {
                throw new Error('db gone');
            };
            const app = new Hono();
            processesModule.mount(app, ctx);

            const res = await app.fetch(new Request('http://localhost/api/processes'));
            expect(res.status).toBe(200);
            const body = (await res.json()) as { processes: Array<{ session?: unknown }> };
            expect(body.processes[0]?.session).toBeUndefined();
        });
    });
});
