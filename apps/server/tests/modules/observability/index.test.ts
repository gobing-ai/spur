import { afterEach, describe, expect, test } from 'bun:test';
import { InvalidWorkflowRunIdError } from '@gobing-ai/spur-app';
import {
    observabilityRetentionSchema,
    operationalA2aSummarySchema,
    operationalMcpSummarySchema,
    operationalWorkflowSummarySchema,
} from '@gobing-ai/spur-contracts';
import {
    applyCliMigrations,
    CoordinationRunDao,
    DECISION_LOG_RETENTION_ROWS,
    DecisionLogDao,
    RunSessionDao,
    SystemEventDao,
} from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { Hono } from 'hono';
import type { ServerContext } from '../../../src/context';
import {
    getLedgerWatcher,
    observabilityModule,
    resetLedgerWatcherForTests,
    resetRoleTokenSummaryForTesting,
    setLedgerWatcherFactoryForTests,
    setRoleTokenSummaryForTesting,
    toolUseSsePayload,
} from '../../../src/modules/observability';
import { setSseKeepaliveIntervalMsForTests } from '../../../src/modules/sse/stream-helpers';

function mountWithInventory(
    snapshot: unknown,
    snapshotImpl?: () => Promise<unknown>,
    tokenLedger?: {
        snapshot: (opts?: unknown) => unknown;
        path?: string;
    },
): Hono {
    const app = new Hono();
    const defaultPath = '/tmp/token-ledger.jsonl';
    const ctx = {
        processInventory: () => ({
            snapshot: snapshotImpl ?? (async () => snapshot),
        }),
        tokenLedger: () =>
            tokenLedger ?? {
                path: defaultPath,
                snapshot: () => ({
                    events: [],
                    count: 0,
                    limit: 200,
                    truncated: false,
                    path: defaultPath,
                    capturedAt: '2026-07-12T00:00:00.000Z',
                    sparseToolActivity: true,
                    nextBefore: null,
                }),
            },
    } as unknown as ServerContext;
    observabilityModule.mount(app, ctx);
    return app;
}

describe('observability module', () => {
    test('toolUseSsePayload wraps ledger event for SSE', () => {
        const frame = toolUseSsePayload({
            ts: '2026-07-12T12:00:00.000Z',
            session: 's',
            type: 'bash',
            summary: 'ls',
        });
        expect(frame).toEqual({
            type: 'tool-use',
            occurredAt: '2026-07-12T12:00:00.000Z',
            event: { ts: '2026-07-12T12:00:00.000Z', session: 's', type: 'bash', summary: 'ls' },
        });
    });

    test('GET /api/observability/processes returns inventory snapshot', async () => {
        const snap = {
            processes: [
                {
                    pid: 1,
                    ppid: 0,
                    depth: 0,
                    source: 'serve',
                    label: 'spur self serve',
                    command: 'serve',
                    status: 'running',
                    rssBytes: 1000,
                    elapsedSeconds: 1,
                    startedAt: null,
                },
            ],
            rootPid: 1,
            capturedAt: '2026-07-12T00:00:00.000Z',
        };
        const app = mountWithInventory(snap);
        const res = await app.request('/api/observability/processes');
        expect(res.status).toBe(200);
        const body = (await res.json()) as typeof snap;
        expect(body.rootPid).toBe(1);
        expect(body.processes).toHaveLength(1);
        expect(body.processes[0]?.source).toBe('serve');
    });

    test('GET /api/observability/processes returns 501 for unsupported platform', async () => {
        const { UnsupportedProcessPlatformError } = await import('@gobing-ai/spur-app');
        const app = mountWithInventory(null, async () => {
            throw new UnsupportedProcessPlatformError('win32');
        });
        const res = await app.request('/api/observability/processes');
        expect(res.status).toBe(501);
        const body = (await res.json()) as { code?: string; error?: string };
        expect(body.code).toBe('UNSUPPORTED_PLATFORM');
        expect(body.error).toContain('win32');
    });

    test('GET /api/observability/processes returns 500 on unexpected errors', async () => {
        const app = mountWithInventory(null, async () => {
            throw new Error('ps exploded');
        });
        const res = await app.request('/api/observability/processes');
        expect(res.status).toBe(500);
        const body = (await res.json()) as { error?: string };
        expect(body.error).toContain('ps exploded');
    });

    test('mount is a no-op without context', () => {
        const app = new Hono();
        expect(() => observabilityModule.mount(app, undefined)).not.toThrow();
    });

    test('GET /api/observability/tool-use returns ledger snapshot', async () => {
        const snap = {
            events: [
                {
                    seq: 0,
                    ts: '2026-07-12T12:00:00.000Z',
                    session: 'session-1',
                    type: 'read',
                    file: '/a.ts',
                    tokens: 10,
                },
            ],
            count: 1,
            limit: 200,
            truncated: false,
            path: '/proj/.spur/context/token-ledger.jsonl',
            capturedAt: '2026-07-12T12:01:00.000Z',
            sparseToolActivity: false,
            nextBefore: null as string | null,
        };
        let lastOpts: unknown;
        const app = mountWithInventory(null, undefined, {
            path: snap.path,
            snapshot: (opts?: unknown) => {
                lastOpts = opts;
                const o = opts as { limit?: number; before?: string };
                return { ...snap, limit: o?.limit ?? 200, nextBefore: o?.before ? '2026-07-12T11:00:00.000Z' : null };
            },
        });
        const res = await app.request('/api/observability/tool-use?limit=50&before=2026-07-12T12:00:00.000Z');
        expect(res.status).toBe(200);
        const body = (await res.json()) as typeof snap;
        expect(body.count).toBe(1);
        expect(body.events[0]?.type).toBe('read');
        expect(body.limit).toBe(50);
        expect(lastOpts).toMatchObject({ limit: 50, before: '2026-07-12T12:00:00.000Z' });
    });

    test('a revoked credential ends an open tool-use stream and releases its subscription', async () => {
        let released = 0;
        const watcher = {
            stop: () => {},
            subscribe: () => () => {
                released += 1;
            },
        };
        resetLedgerWatcherForTests();
        setLedgerWatcherFactoryForTests(async () => watcher as unknown as Awaited<ReturnType<typeof getLedgerWatcher>>);
        let authorized = true;
        const app = new Hono<{ Variables: { apiAuthRevalidate: () => boolean } }>();
        app.use(async (c, next) => {
            c.set('apiAuthRevalidate', () => authorized);
            await next();
        });
        observabilityModule.mount(
            app as unknown as Hono,
            {
                tokenLedger: () => ({ path: '/tmp/spur-revoked-ledger.jsonl', snapshot: () => ({ events: [] }) }),
            } as unknown as ServerContext,
        );
        setSseKeepaliveIntervalMsForTests(20);
        try {
            const res = await app.request('/api/observability/tool-use/stream');
            authorized = false;
            // Resolves only because the server closed the stream.
            expect(await res.text()).not.toContain(': keepalive');
            expect(released).toBe(1);
        } finally {
            setSseKeepaliveIntervalMsForTests(undefined);
            resetLedgerWatcherForTests();
        }
    });

    test('watcher teardown failures neither leak the old watcher nor break the stream close', async () => {
        const path = '/tmp/spur-throwing-ledger.jsonl';
        let released = 0;
        const watcher = {
            stop: () => {
                throw new Error('stop failed');
            },
            subscribe: () => () => {
                released += 1;
                throw new Error('unsubscribe failed');
            },
        };
        resetLedgerWatcherForTests();
        setLedgerWatcherFactoryForTests(async () => watcher as unknown as Awaited<ReturnType<typeof getLedgerWatcher>>);
        const app = mountWithInventory(null, undefined, { path, snapshot: () => ({ events: [] }) });
        const res = await app.request('/api/observability/tool-use/stream');
        const reader = res.body?.getReader();
        await reader?.read();
        await Bun.sleep(0);
        await reader?.cancel();
        expect(released).toBe(1);
        expect(() => resetLedgerWatcherForTests()).not.toThrow();
        // The failed stop still dropped the cached watcher: the next bind builds a new one.
        const next = { stop: () => {}, subscribe: () => () => {} };
        setLedgerWatcherFactoryForTests(async () => next as unknown as Awaited<ReturnType<typeof getLedgerWatcher>>);
        try {
            expect(await getLedgerWatcher(path)).toBe(next as unknown as Awaited<ReturnType<typeof getLedgerWatcher>>);
        } finally {
            resetLedgerWatcherForTests();
        }
    });

    test('GET /api/observability/tool-use/stream returns SSE content-type', async () => {
        const { appendFileSync, mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
        const { join } = await import('node:path');
        const { tmpdir } = await import('node:os');
        const dir = mkdtempSync(join(tmpdir(), 'spur-sse-'));
        const path = join(dir, 'token-ledger.jsonl');
        writeFileSync(path, '');
        resetLedgerWatcherForTests();
        try {
            const app = mountWithInventory(null, undefined, {
                path,
                snapshot: () => ({
                    events: [],
                    count: 0,
                    limit: 200,
                    truncated: false,
                    path,
                    capturedAt: new Date().toISOString(),
                    sparseToolActivity: true,
                    nextBefore: null,
                }),
            });
            const ac = new AbortController();
            const res = await app.request('/api/observability/tool-use/stream', { signal: ac.signal });
            expect(res.status).toBe(200);
            expect(res.headers.get('Content-Type')).toContain('text/event-stream');
            // Drain connected frame so start() path fully runs.
            const reader = res.body?.getReader();
            expect(reader).toBeDefined();
            const first = await reader?.read();
            const text = new TextDecoder().decode(first?.value ?? new Uint8Array());
            expect(text).toContain('connected');
            // Append + drive the shared watcher so the subscribe fan-out path runs.
            appendFileSync(
                path,
                `${JSON.stringify({ ts: '2026-07-12T12:00:00.000Z', session: 's', type: 'bash', summary: 'ls' })}\n`,
            );
            (await getLedgerWatcher(path)).pollNewBytes();
            const second = await reader?.read();
            const text2 = new TextDecoder().decode(second?.value ?? new Uint8Array());
            expect(text2.includes('tool-use') || text2.includes('bash')).toBe(true);
            // Re-bind watcher on a different path (covers getLedgerWatcher path switch).
            const path2 = join(dir, 'other.jsonl');
            writeFileSync(path2, '');
            await getLedgerWatcher(path2);
            ac.abort();
            await reader?.cancel();
        } finally {
            resetLedgerWatcherForTests();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('GET /api/observability/tool-use/stream tears down when already aborted', async () => {
        const app = mountWithInventory(null, undefined, {
            path: '/tmp/does-not-matter.jsonl',
            snapshot: () => ({
                events: [],
                count: 0,
                limit: 200,
                truncated: false,
                path: '/tmp/does-not-matter.jsonl',
                capturedAt: new Date().toISOString(),
                sparseToolActivity: true,
                nextBefore: null,
            }),
        });
        const ac = new AbortController();
        ac.abort();
        const res = await app.request('/api/observability/tool-use/stream', { signal: ac.signal });
        expect(res.status).toBe(200);
        // Body may be empty/closed quickly when signal already aborted.
        const reader = res.body?.getReader();
        const chunk = await reader?.read();
        expect(chunk?.done === true || chunk?.value !== undefined).toBe(true);
    });

    test('GET /api/observability/tool-use/stream cancel() path without abort', async () => {
        const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
        const { join } = await import('node:path');
        const { tmpdir } = await import('node:os');
        const dir = mkdtempSync(join(tmpdir(), 'spur-sse-cancel-'));
        const path = join(dir, 'token-ledger.jsonl');
        writeFileSync(path, '');
        resetLedgerWatcherForTests();
        try {
            const app = mountWithInventory(null, undefined, {
                path,
                snapshot: () => ({
                    events: [],
                    count: 0,
                    limit: 200,
                    truncated: false,
                    path,
                    capturedAt: new Date().toISOString(),
                    sparseToolActivity: true,
                    nextBefore: null,
                }),
            });
            const res = await app.request('/api/observability/tool-use/stream');
            expect(res.status).toBe(200);
            const reader = res.body?.getReader();
            await reader?.read(); // connected
            // Invoke ReadableStream cancel without abort signal.
            await reader?.cancel();
        } finally {
            resetLedgerWatcherForTests();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('GET /api/observability/tool-use/stream emits error frame when ledger path throws', async () => {
        const app = new Hono();
        const ctx = {
            processInventory: () => ({
                snapshot: async () => ({ processes: [], rootPid: 0, capturedAt: '' }),
            }),
            tokenLedger: () => ({
                get path(): string {
                    throw new Error('path unavailable');
                },
                snapshot: () => ({
                    events: [],
                    count: 0,
                    limit: 200,
                    truncated: false,
                    path: '',
                    capturedAt: new Date().toISOString(),
                    sparseToolActivity: true,
                    nextBefore: null,
                }),
            }),
        } as unknown as ServerContext;
        observabilityModule.mount(app, ctx);
        const ac = new AbortController();
        const res = await app.request('/api/observability/tool-use/stream', { signal: ac.signal });
        expect(res.status).toBe(200);
        const reader = res.body?.getReader();
        // Read until we see error frame or stream ends (connected may come first).
        let sawError = false;
        for (let i = 0; i < 5; i++) {
            const chunk = await reader?.read();
            if (chunk?.done) break;
            const text = new TextDecoder().decode(chunk?.value ?? new Uint8Array());
            if (text.includes('ledger watch unavailable') || text.includes('error')) {
                sawError = true;
                break;
            }
        }
        expect(sawError).toBe(true);
        ac.abort();
        await reader?.cancel();
    });

    test('GET /api/observability/tool-use returns empty success', async () => {
        const app = mountWithInventory(null, undefined, {
            snapshot: () => ({
                events: [],
                count: 0,
                limit: 200,
                truncated: false,
                path: '/proj/.spur/context/token-ledger.jsonl',
                capturedAt: '2026-07-12T00:00:00.000Z',
            }),
        });
        const res = await app.request('/api/observability/tool-use');
        expect(res.status).toBe(200);
        const body = (await res.json()) as { events: unknown[]; count: number };
        expect(body.events).toEqual([]);
        expect(body.count).toBe(0);
    });

    test('GET /api/observability/tool-use returns 500 on I/O error', async () => {
        const app = mountWithInventory(null, undefined, {
            snapshot: () => {
                throw new Error('EACCES ledger');
            },
        });
        const res = await app.request('/api/observability/tool-use');
        expect(res.status).toBe(500);
        const body = (await res.json()) as { error?: string };
        expect(body.error).toContain('EACCES');
    });
});

describe('observability routing-summary (task 0552)', () => {
    const routingResult = {
        window: { since: '2026-08-08T00:00:00.000Z', until: '2026-08-15T00:00:00.000Z' },
        pairs: [
            { role: 'scribe', executor: 'cheap-exec', source: 'role', runs: 4, escalations: 1 },
            { role: 'scribe', executor: 'cheap-exec', source: 'explicit', runs: 2, escalations: 0 },
        ],
    };
    const tokensResult = {
        window: { since: '2026-08-08T00:00:00.000Z', until: '2026-08-15T00:00:00.000Z' },
        roles: [
            {
                role: 'scribe',
                totalRuns: 6,
                matchedRuns: 4,
                exact: {
                    inputTokens: 1250,
                    outputTokens: 300,
                    cacheReadTokens: 200,
                    cacheCreationTokens: 50,
                    records: 4,
                    recordsWithUsage: 4,
                },
                estimated: null,
                unmeasured: false,
            },
        ],
    };

    function mountWithRoutingStubs(opts?: {
        routing?: unknown;
        tokens?: unknown;
        onRoutingSpec?: (spec: unknown) => void;
    }): Hono {
        const app = new Hono();
        const ctx = {
            systemEventDao: async () => ({
                routingSummary: async (spec: unknown) => {
                    opts?.onRoutingSpec?.(spec);
                    return opts?.routing ?? routingResult;
                },
            }),
            getDb: async () => ({}),
        } as unknown as ServerContext;
        observabilityModule.mount(app, ctx);
        return app;
    }

    afterEach(() => {
        resetRoleTokenSummaryForTesting();
    });

    test('returns both aggregates in one envelope with no query of its own', async () => {
        setRoleTokenSummaryForTesting(async () => tokensResult);
        const app = mountWithRoutingStubs();
        const res = await app.request('/api/observability/routing-summary');
        expect(res.status).toBe(200);
        const body = (await res.json()) as { routing: typeof routingResult; tokens: typeof tokensResult };
        expect(body.routing).toEqual(routingResult);
        expect(body.tokens).toEqual(tokensResult);
        // No currency field rides the envelope (0547 R2).
        expect(JSON.stringify(body)).not.toMatch(/costUsd|cost_usd|price|\$|usd/i);
    });

    test('forwards since/until to both domain surfaces and defaults otherwise', async () => {
        const routingSpecs: unknown[] = [];
        const tokenSpecs: unknown[] = [];
        setRoleTokenSummaryForTesting(async (_db, spec) => {
            tokenSpecs.push(spec);
            return tokensResult;
        });
        const app = mountWithRoutingStubs({
            onRoutingSpec: (spec) => routingSpecs.push(spec),
        });

        const withBounds = await app.request(
            '/api/observability/routing-summary?since=2026-08-01T00:00:00.000Z&until=2026-08-02T00:00:00.000Z',
        );
        expect(withBounds.status).toBe(200);
        expect(routingSpecs[0]).toEqual({ since: '2026-08-01T00:00:00.000Z', until: '2026-08-02T00:00:00.000Z' });
        expect(tokenSpecs[0]).toEqual({ since: '2026-08-01T00:00:00.000Z', until: '2026-08-02T00:00:00.000Z' });

        // No params → undefined forwarded; the domain surfaces apply their bounded defaults.
        await app.request('/api/observability/routing-summary');
        expect(routingSpecs[1]).toEqual({ since: undefined, until: undefined });
        expect(tokenSpecs[1]).toEqual({ since: undefined, until: undefined });
    });

    test('surfaces an empty dataset as empty, never as zeros', async () => {
        const empty = {
            window: { since: '2026-08-08T00:00:00.000Z', until: '2026-08-15T00:00:00.000Z' },
            pairs: [],
        };
        const emptyTokens = {
            window: { since: '2026-08-08T00:00:00.000Z', until: '2026-08-15T00:00:00.000Z' },
            roles: [],
        };
        setRoleTokenSummaryForTesting(async () => emptyTokens);
        const app = mountWithRoutingStubs({ routing: empty, tokens: emptyTokens });
        const res = await app.request('/api/observability/routing-summary');
        expect(res.status).toBe(200);
        const body = (await res.json()) as { routing: { pairs: unknown[] }; tokens: { roles: unknown[] } };
        expect(body.routing.pairs).toEqual([]);
        expect(body.tokens.roles).toEqual([]);
    });

    test('a failing domain surface returns a 500 with the cause surfaced', async () => {
        setRoleTokenSummaryForTesting(async () => {
            throw new Error('ledger unavailable');
        });
        const app = mountWithRoutingStubs();
        const res = await app.request('/api/observability/routing-summary');
        expect(res.status).toBe(500);
        const body = (await res.json()) as { error?: string };
        expect(body.error).toContain('ledger unavailable');
    });

    describe('GET /api/observability/summary (task 0789)', () => {
        test('returns 200 with complete summary payload and validates schema', async () => {
            const app = new Hono();
            const ctx = {
                systemEventDao: async () => ({
                    eventSummary: async (spec: { since: string; until: string }) => ({
                        window: { since: spec.since, until: spec.until },
                        totalEvents: 10,
                        errorEventCount: 2,
                        warningEventCount: 1,
                        eventVolumeBuckets: [
                            {
                                timestamp: spec.since,
                                total: 5,
                                byPrefix: { task: 5 },
                                bySeverity: { info: 3, warning: 1, error: 1, unknown: 0 },
                            },
                        ],
                        topEventTypes: [
                            {
                                name: 'task.updated',
                                prefix: 'task',
                                count: 5,
                                latestAt: spec.since,
                                avgDurationMs: 800,
                                failureCount: 1,
                            },
                        ],
                        recentErrors: [
                            { id: 'err-1', name: 'task.failed', occurredAt: spec.since, message: 'Gate red' },
                        ],
                    }),
                }),
                getDb: async () => ({
                    queryAll: async () => [],
                }),
            } as unknown as ServerContext;
            observabilityModule.mount(app, ctx);

            const res = await app.request(
                '/api/observability/summary?since=2026-09-06T12:00:00.000Z&until=2026-09-06T16:00:00.000Z',
            );
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                kpis: { totalEvents: number; errorEventCount: number };
                recentErrors: unknown[];
                decisionVolumeBuckets: unknown[];
            };
            expect(body.kpis.totalEvents).toBe(10);
            expect(body.kpis.errorEventCount).toBe(2);
            expect(body.recentErrors).toHaveLength(1);
            expect(body.decisionVolumeBuckets).toBeDefined();
        });

        test('rejects malformed since or until with 400', async () => {
            const app = new Hono();
            const ctx = {
                systemEventDao: async () => ({}),
                getDb: async () => ({}),
            } as unknown as ServerContext;
            observabilityModule.mount(app, ctx);

            const resSince = await app.request('/api/observability/summary?since=not-a-date');
            expect(resSince.status).toBe(400);
            const errSince = (await resSince.json()) as { error: string; code: string };
            expect(errSince.code).toBe('MALFORMED_TIMESTAMP');

            const resUntil = await app.request(
                '/api/observability/summary?since=2026-09-06T12:00:00.000Z&until=invalid',
            );
            expect(resUntil.status).toBe(400);
            const errUntil = (await resUntil.json()) as { error: string; code: string };
            expect(errUntil.code).toBe('MALFORMED_TIMESTAMP');

            const resRange = await app.request(
                '/api/observability/summary?since=2026-09-06T16:00:00.000Z&until=2026-09-06T12:00:00.000Z',
            );
            expect(resRange.status).toBe(400);
            const errRange = (await resRange.json()) as { error: string; code: string };
            expect(errRange.code).toBe('MALFORMED_RANGE');
        });

        test('window with no data returns zeroed payload, not 500', async () => {
            const app = new Hono();
            const ctx = {
                systemEventDao: async () => ({
                    eventSummary: async (spec: { since: string; until: string }) => ({
                        window: { since: spec.since, until: spec.until },
                        totalEvents: 0,
                        errorEventCount: 0,
                        warningEventCount: 0,
                        eventVolumeBuckets: [],
                        topEventTypes: [],
                        recentErrors: [],
                    }),
                }),
                getDb: async () => ({
                    queryAll: async () => [],
                }),
            } as unknown as ServerContext;
            observabilityModule.mount(app, ctx);

            const res = await app.request(
                '/api/observability/summary?since=2026-09-06T12:00:00.000Z&until=2026-09-06T16:00:00.000Z',
            );
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                kpis: { totalEvents: number; activeJobs: number; successRatePct: number };
            };
            expect(body.kpis.totalEvents).toBe(0);
            expect(body.kpis.activeJobs).toBe(0);
            expect(body.kpis.successRatePct).toBe(0);
        });

        test('includes measured outcomes for the summary window', async () => {
            const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
            await applyCliMigrations(db);
            const since = '2026-08-20T00:00:00.000Z';
            const until = '2026-08-20T23:00:00.000Z';
            const started = '2026-08-20T01:00:00.000Z';
            const completed = '2026-08-20T01:05:00.000Z';
            await db.run(
                `INSERT INTO runs (
                    id, workflow_name, mode, status, agent, started_at, completed_at, metadata_json,
                    created_at, updated_at, terminal_reason
                 ) VALUES ('run-probe', 'task-pipeline', 'auto', 'done', NULL, ?, ?, '{}', ?, ?, 'done')`,
                started,
                completed,
                Date.parse(started),
                Date.parse(completed),
            );
            await new RunSessionDao(db).insert({
                runId: 'run-probe',
                source: 'fixture',
                sessionId: 'sess-probe',
                exactness: 'exact',
                mechanism: 'observed',
                resolvedAt: started,
            });
            await db.run(
                `INSERT INTO history_message (
                    record_hash, source, source_file, source_line, session_id, seq, role, record_type,
                    disposition, ts, model, input_tokens, output_tokens, cost_usd, provenance, imported_at
                 ) VALUES ('probe-1', 'fixture', 'fixture.jsonl', 1, 'sess-probe', 1, 'assistant', 'message',
                           'conversation', ?, 'fixture', 100, 40, 0.25, 'ambient', ?)`,
                started,
                started,
            );
            const app = new Hono();
            const ctx = {
                systemEventDao: async () => ({
                    eventSummary: async (spec: { since: string; until: string }) => ({
                        window: { since: spec.since, until: spec.until },
                        totalEvents: 0,
                        errorEventCount: 0,
                        warningEventCount: 0,
                        eventVolumeBuckets: [],
                        topEventTypes: [],
                        recentErrors: [],
                    }),
                }),
                getDb: async () => db,
            } as unknown as ServerContext;
            observabilityModule.mount(app, ctx);
            try {
                const res = await app.request(`/api/observability/summary?since=${since}&until=${until}`);
                expect(res.status).toBe(200);
                const body = (await res.json()) as {
                    outcomes?: { measuredUsd: number | null; tokens: number | null; verified: unknown };
                };
                expect(body.outcomes?.measuredUsd).toBeCloseTo(0.25, 6);
                expect(body.outcomes?.tokens).toBe(140);
                expect(body.outcomes?.verified).toBeNull();
            } finally {
                db.close();
            }
        });

        test('resolves task corpus via ctx.cwd, ctx.fs, and ctx.taskService when measuring outcomes', async () => {
            const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
            const { join } = await import('node:path');
            const { tmpdir } = await import('node:os');
            const { createNodeFileSystem } = await import('@gobing-ai/ts-runtime');
            const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
            await applyCliMigrations(db);
            const root = mkdtempSync(join(tmpdir(), 'spur-obs-corpus-'));
            const taskFile = join(root, 'docs', 'tasks', '0001_verified.md');
            mkdirSync(join(root, 'docs', 'tasks'), { recursive: true });
            writeFileSync(
                taskFile,
                [
                    '---',
                    'schema_version: 1',
                    'name: "Verified task"',
                    'status: done',
                    'created_at: 2026-08-20T00:00:00.000Z',
                    'updated_at: 2026-08-20T02:00:00.000Z',
                    '---',
                    '',
                    '## 0001. Verified task',
                    '',
                    '### Testing',
                    '',
                    '- Verdict: PASS',
                    '',
                ].join('\n'),
            );
            const since = '2026-08-20T00:00:00.000Z';
            const until = '2026-08-20T23:00:00.000Z';
            const started = '2026-08-20T01:00:00.000Z';
            const completed = '2026-08-20T01:05:00.000Z';
            for (const [runId, wbs] of [
                ['run-verified', '0001'],
                ['run-missing', '0002'],
            ] as const) {
                await db.run(
                    `INSERT INTO runs (
                        id, workflow_name, mode, status, agent, started_at, completed_at, metadata_json,
                        created_at, updated_at, terminal_reason
                     ) VALUES (?, 'task-pipeline', 'auto', 'done', NULL, ?, ?, '{}', ?, ?, 'done')`,
                    runId,
                    started,
                    completed,
                    Date.parse(started),
                    Date.parse(completed),
                );
                await db.run(
                    `INSERT INTO task_run_links (id, wbs, run_id, kind, created_at) VALUES (?, ?, ?, 'pipeline', ?)`,
                    `link-${wbs}`,
                    wbs,
                    runId,
                    started,
                );
            }
            const lookedUpWbs: string[] = [];
            const app = new Hono();
            const ctx = {
                cwd: root,
                fs: createNodeFileSystem(root),
                taskService: () => ({
                    getFilePath: async (wbs: string) => {
                        lookedUpWbs.push(wbs);
                        return wbs === '0001' ? taskFile : null;
                    },
                }),
                systemEventDao: async () => ({
                    eventSummary: async (spec: { since: string; until: string }) => ({
                        window: { since: spec.since, until: spec.until },
                        totalEvents: 0,
                        errorEventCount: 0,
                        warningEventCount: 0,
                        eventVolumeBuckets: [],
                        topEventTypes: [],
                        recentErrors: [],
                    }),
                }),
                getDb: async () => db,
            } as unknown as ServerContext;
            observabilityModule.mount(app, ctx);
            try {
                const res = await app.request(`/api/observability/summary?since=${since}&until=${until}`);
                expect(res.status).toBe(200);
                expect(lookedUpWbs.sort()).toEqual(['0001', '0002']);
            } finally {
                db.close();
                rmSync(root, { recursive: true, force: true });
            }
        });

        test('omits outcomes when the run plane throws and still returns the summary', async () => {
            const app = new Hono();
            const ctx = {
                systemEventDao: async () => ({
                    eventSummary: async (spec: { since: string; until: string }) => ({
                        window: { since: spec.since, until: spec.until },
                        totalEvents: 0,
                        errorEventCount: 0,
                        warningEventCount: 0,
                        eventVolumeBuckets: [],
                        topEventTypes: [],
                        recentErrors: [],
                    }),
                }),
                getDb: async () => ({
                    queryAll: async (sql: string) => {
                        if (sql.includes('FROM runs')) throw new Error('runs plane down');
                        return [];
                    },
                }),
            } as unknown as ServerContext;
            observabilityModule.mount(app, ctx);
            const res = await app.request(
                '/api/observability/summary?since=2026-08-20T00:00:00.000Z&until=2026-08-20T04:00:00.000Z',
            );
            expect(res.status).toBe(200);
            const body = (await res.json()) as { outcomes?: unknown; kpis: { totalEvents: number } };
            expect(body.outcomes).toBeUndefined();
            expect(body.kpis.totalEvents).toBe(0);
        });

        test('period=previous uses lean KPI path and skips outcomes and decision buckets', async () => {
            let calledEventSummary = false;
            let calledEventSummaryKpis = false;
            const sqlCalls: string[] = [];
            const app = new Hono();
            const ctx = {
                systemEventDao: async () => ({
                    eventSummary: async () => {
                        calledEventSummary = true;
                        throw new Error('should not call full eventSummary on period=previous');
                    },
                    eventSummaryKpis: async (spec: { since: string; until: string }) => {
                        calledEventSummaryKpis = true;
                        return {
                            window: { since: spec.since, until: spec.until },
                            totalEvents: 42,
                            errorEventCount: 3,
                            warningEventCount: 7,
                        };
                    },
                }),
                getDb: async () => ({
                    queryAll: async (sql: string) => {
                        sqlCalls.push(sql);
                        if (sql.includes('FROM runs')) throw new Error('should not query runs on period=previous');
                        if (sql.includes('FROM decision_logs')) {
                            throw new Error('should not query decision_logs on period=previous');
                        }
                        if (sql.includes("status = 'failed'")) {
                            throw new Error('should not query recent job errors on period=previous');
                        }
                        return [
                            { status: 'completed', cnt: 10 },
                            { status: 'failed', cnt: 2 },
                        ];
                    },
                }),
            } as unknown as ServerContext;
            observabilityModule.mount(app, ctx);

            const res = await app.request(
                '/api/observability/summary?since=2026-09-06T08:00:00.000Z&until=2026-09-06T12:00:00.000Z&period=previous',
            );
            expect(res.status).toBe(200);
            expect(calledEventSummary).toBe(false);
            expect(calledEventSummaryKpis).toBe(true);
            const body = (await res.json()) as {
                kpis: {
                    totalEvents: number;
                    errorEventCount: number;
                    warningEventCount: number;
                    completedJobs: number;
                    failedJobs: number;
                    successRatePct: number;
                };
                eventVolumeBuckets: unknown[];
                decisionVolumeBuckets: unknown[];
                topEventTypes: unknown[];
                recentErrors: unknown[];
                outcomes?: unknown;
            };
            expect(body.kpis).toMatchObject({
                totalEvents: 42,
                errorEventCount: 3,
                warningEventCount: 7,
                completedJobs: 10,
                failedJobs: 2,
                successRatePct: 83,
            });
            expect(body.eventVolumeBuckets).toEqual([]);
            expect(body.decisionVolumeBuckets).toEqual([]);
            expect(body.topEventTypes).toEqual([]);
            expect(body.recentErrors).toEqual([]);
            expect(body.outcomes).toBeUndefined();
            expect(sqlCalls).toHaveLength(1);
        });
    });

    describe('GET /api/observability/run-record/:runId (task 0929 R1/R2)', () => {
        function mountWithWorkflowService(service: Record<string, unknown>): Hono {
            const app = new Hono();
            app.onError(() => new Response(JSON.stringify({ error: 'internal' }), { status: 500 }));
            const ctx = {
                workflowService: () => service,
            } as unknown as ServerContext;
            observabilityModule.mount(app, ctx);
            return app;
        }

        test('serves the application inspection outcome as JSON', async () => {
            const outcome = { status: 'record', markdown: '# record', state: { runId: 'r1' } };
            const app = mountWithWorkflowService({
                inspectRunRecord: (runId: string) => {
                    expect(runId).toBe('r1');
                    return outcome;
                },
            });

            const res = await app.request('/api/observability/run-record/r1');
            expect(res.status).toBe(200);
            expect(await res.json()).toEqual(outcome);
        });

        test('a typed invalid run id is a 400 without matching the seam message text', async () => {
            const app = mountWithWorkflowService({
                inspectRunRecord: () => {
                    throw new InvalidWorkflowRunIdError('../escape');
                },
            });

            const res = await app.request('/api/observability/run-record/%2e%2e%2fescape');
            expect(res.status).toBe(400);
            const body = (await res.json()) as { code: string; error: string };
            expect(body.code).toBe('invalid-run-id');
            expect(body.error).toContain('../escape');
        });

        test('a plain Error whose message merely contains the old seam text is not a 400', async () => {
            const app = mountWithWorkflowService({
                inspectRunRecord: () => {
                    throw new Error('Invalid workflow run id: wording drift');
                },
            });

            const res = await app.request('/api/observability/run-record/r1');
            expect(res.status).toBe(500);
        });

        // 0948 R5 / AC5: the mapping is on the typed `code`, never on message text. A plain
        // Error carrying the OLD message must NOT be reclassified — otherwise a future wording
        // change silently flips a correct 400 into a 500, which is the defect this pins.
        test('a message-only lookalike error is not reclassified as a 400', async () => {
            const app = mountWithWorkflowService({
                inspectRunRecord: () => {
                    throw new Error('Invalid workflow run id: "../escape"');
                },
            });

            const res = await app.request('/api/observability/run-record/%2e%2e%2fescape');
            expect(res.status).toBe(500);
        });

        test('the typed error carries the stable invalid-run-id code', () => {
            const err = new InvalidWorkflowRunIdError('../escape');
            expect((err as { code?: unknown }).code).toBe('invalid-run-id');
            expect(err.message).toContain('Invalid workflow run id');
        });

        test('unavailable outcomes stay 200 with an explicit status', async () => {
            for (const outcome of [
                { status: 'missing' },
                { status: 'oversized', sizeBytes: 42 },
                { status: 'legacy', content: 'legacy' },
                { status: 'incomplete', markdown: '# partial', reason: 'state-missing' },
            ]) {
                const app = mountWithWorkflowService({ inspectRunRecord: () => outcome });
                const res = await app.request('/api/observability/run-record/r2');
                expect(res.status).toBe(200);
                expect(await res.json()).toEqual(outcome);
            }
        });
    });
});

describe('observability decision-log routes (task 1100)', () => {
    function decisionRow(
        overrides: Partial<Parameters<DecisionLogDao['insert']>[0]>,
    ): Parameters<DecisionLogDao['insert']>[0] {
        return {
            id: 'd0',
            decision_id: 'publish.pr',
            decision_type: 'choice',
            caller: 'workflow',
            run_id: null,
            workflow_name: null,
            node_id: null,
            wbs: null,
            maker_name: null,
            maker_source: null,
            catalog_layer: null,
            catalog_source: null,
            min_confidence: null,
            question: null,
            input_json: null,
            input_keys_json: '[]',
            evidence_digest: null,
            outcome: 'accepted',
            value: null,
            fallback_value: null,
            source: null,
            reason: null,
            confidence: null,
            error: null,
            started_at: '2026-09-06T00:00:00.000Z',
            ended_at: '2026-09-06T00:00:01.000Z',
            duration_ms: 1000,
            phases_json: '[]',
            schema_version: 1,
            ...overrides,
        } as Parameters<DecisionLogDao['insert']>[0];
    }

    /** Seed (newest first): d1 accepted/workflow, d2 rejected/cli (no maker), d3 fallback/workflow. */
    async function setupDecisionDb() {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        const dao = new DecisionLogDao(db);
        await dao.insert(
            decisionRow({
                id: 'd1',
                decision_id: 'publish.pr',
                caller: 'workflow',
                run_id: 'run1',
                workflow_name: 'task-pipeline',
                node_id: 'decide',
                wbs: '0042',
                maker_name: 'planner',
                maker_source: 'catalog',
                catalog_layer: 'role',
                catalog_source: 'builtin',
                min_confidence: 0.6,
                question: 'Ship it?',
                input_json: '{"x":1}',
                input_keys_json: '["x"]',
                evidence_digest: 'sha256:abc',
                outcome: 'accepted',
                value: 'ship',
                source: 'model',
                reason: 'high confidence',
                confidence: 0.9,
                started_at: '2026-09-06T12:00:00.000Z',
                ended_at: '2026-09-06T12:00:01.000Z',
                duration_ms: 1000,
                phases_json: '[{"phase":"maker","startedAt":12,"durationMs":900}]',
            }),
        );
        await dao.insert(
            decisionRow({
                id: 'd2',
                caller: 'cli',
                outcome: 'rejected',
                error: 'user rejected',
                started_at: '2026-09-06T11:00:00.000Z',
                ended_at: '2026-09-06T11:00:04.000Z',
                duration_ms: 4000,
            }),
        );
        await dao.insert(
            decisionRow({
                id: 'd3',
                decision_id: 'triage.mode',
                caller: 'workflow',
                run_id: 'run1',
                maker_name: 'router',
                maker_source: 'default',
                outcome: 'fallback',
                fallback_value: 'cheap-exec',
                source: 'default',
                started_at: '2026-09-06T10:00:00.000Z',
                ended_at: '2026-09-06T10:00:02.000Z',
                duration_ms: 2000,
            }),
        );
        return db;
    }

    function mountWithDb(db: Awaited<ReturnType<typeof createDbAdapter>>): Hono {
        const app = new Hono();
        observabilityModule.mount(app, { getDb: async () => db } as unknown as ServerContext);
        return app;
    }

    test('list returns rows, KPI strip, facets, and no cursor on a short page', async () => {
        const db = await setupDecisionDb();
        const res = await mountWithDb(db).request('/api/observability/decisions');
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            rows: Array<Record<string, unknown>>;
            summary: { count: number; acceptedRate: number; fallbackRate: number; p95DurationMs: number | null };
            facets: { decisionIds: string[]; makers: string[]; reasons: string[] };
            breakdowns: {
                byMaker: Array<{ key: string; total: number }>;
                byDecision: Array<{ key: string; total: number }>;
                byCaller: Array<{ key: string; total: number }>;
                byReason: Array<{ key: string; total: number }>;
            };
            nextCursor: string | null;
        };
        // Newest first; list rows map to camelCase and omit the mode-gated payload (§3.6).
        expect(body.rows.map((r) => r.id)).toEqual(['d1', 'd2', 'd3']);
        expect(body.rows[0]).toMatchObject({ decisionId: 'publish.pr', caller: 'workflow', outcome: 'accepted' });
        expect(body.rows[0]?.inputKeys).toEqual(['x']);
        expect(body.rows[0]).not.toHaveProperty('inputJson');
        expect(body.rows[0]).not.toHaveProperty('question');
        expect(body.rows[0]).not.toHaveProperty('phases');
        // Summary is over the unfiltered set: 1 accepted + 1 fallback + 1 rejected.
        expect(body.summary.count).toBe(3);
        expect(body.summary.acceptedRate).toBeCloseTo(1 / 3);
        expect(body.summary.fallbackRate).toBeCloseTo(1 / 3);
        // Nearest-rank p95 of [1000, 4000, 2000].
        expect(body.summary.p95DurationMs).toBe(4000);
        expect(body.facets.decisionIds).toEqual(['publish.pr', 'triage.mode']);
        expect(body.facets.makers).toEqual(['planner', 'router']);
        expect(body.facets.reasons).toEqual(['high confidence']);
        expect(body.breakdowns.byCaller.map((r) => [r.key, r.total])).toEqual([
            ['workflow', 2],
            ['cli', 1],
        ]);
        expect(body.breakdowns.byReason.map((r) => [r.key, r.total])).toEqual([
            ['(none)', 2],
            ['high confidence', 1],
        ]);
        expect(body.nextCursor).toBeNull();
        db.close();
    });

    test('filters narrow rows and a short page yields a keyset cursor the next page honors', async () => {
        const db = await setupDecisionDb();
        const app = mountWithDb(db);
        const filtered = await app.request(
            '/api/observability/decisions?since=2026-09-06T00:00:00.000Z&decision=publish.pr&maker=planner&run=run1&outcome=accepted&caller=workflow&reason=high%20confidence&limit=10',
        );
        expect(filtered.status).toBe(200);
        const filteredBody = (await filtered.json()) as {
            rows: Array<{ id: string }>;
            summary: { count: number; acceptedRate: number };
        };
        expect(filteredBody.rows.map((r) => r.id)).toEqual(['d1']);
        expect(filteredBody.summary).toMatchObject({ count: 1, acceptedRate: 1 });

        const page1 = await app.request('/api/observability/decisions?limit=1');
        expect(page1.status).toBe(200);
        const page1Body = (await page1.json()) as { rows: Array<{ id: string }>; nextCursor: string | null };
        expect(page1Body.rows.map((r) => r.id)).toEqual(['d1']);
        expect(page1Body.nextCursor).toBe('2026-09-06T12:00:00.000Z|d1');

        const page2 = await app.request(
            `/api/observability/decisions?limit=10&before=${encodeURIComponent(page1Body.nextCursor ?? '')}`,
        );
        expect(page2.status).toBe(200);
        const page2Body = (await page2.json()) as { rows: Array<{ id: string }>; nextCursor: string | null };
        expect(page2Body.rows.map((r) => r.id)).toEqual(['d2', 'd3']);
        expect(page2Body.nextCursor).toBeNull();
        db.close();
    });

    test('invalid outcome, caller, or limit respond 400 with the invalid-param wording', async () => {
        const db = await setupDecisionDb();
        const app = mountWithDb(db);
        for (const query of ['outcome=bogus', 'caller=bogus', 'limit=0', 'limit=201', 'limit=1.5', 'limit=abc']) {
            const res = await app.request(`/api/observability/decisions?${query}`);
            expect(res.status).toBe(400);
            const body = (await res.json()) as { error: string };
            expect(body.error.startsWith('invalid ')).toBe(true);
        }
        db.close();
    });

    test('a DB failure maps to 500 on list and detail while invalid params stay 400', async () => {
        const app = new Hono();
        observabilityModule.mount(app, {
            getDb: async () => {
                throw new Error('db unavailable');
            },
        } as unknown as ServerContext);
        const list = await app.request('/api/observability/decisions');
        expect(list.status).toBe(500);
        expect(((await list.json()) as { error: string }).error).toContain('db unavailable');

        const detail = await app.request('/api/observability/decisions/d1');
        expect(detail.status).toBe(500);
        expect(((await detail.json()) as { error: string }).error).toContain('db unavailable');
    });

    test('detail returns the mode-gated payload and 404 for unknown ids', async () => {
        const db = await setupDecisionDb();
        const app = mountWithDb(db);
        const res = await app.request('/api/observability/decisions/d1');
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            id: string;
            description: string | null;
            question: string | null;
            inputJson: string | null;
            phases: Array<{ phase: string; startedAt: number; durationMs: number }>;
        };
        expect(body.id).toBe('d1');
        expect(body.description).toBeNull();
        expect(body.question).toBe('Ship it?');
        expect(body.inputJson).toBe('{"x":1}');
        expect(body.phases).toEqual([{ phase: 'maker', startedAt: 12, durationMs: 900 }]);

        const missing = await app.request('/api/observability/decisions/nope');
        expect(missing.status).toBe(404);
        expect(((await missing.json()) as { error: string }).error).toContain('nope');
        db.close();
    });
});

describe('GET /api/observability/summary — bucket, job-error merge, failure (task 1100 coverage)', () => {
    const JOB_ERROR_MS = Date.parse('2026-09-06T15:30:00.000Z');

    function mountWithSummaryStubs(opts: {
        eventSummary: (spec: { since: string; until: string; bucketMs?: number }) => unknown;
        db?: { queryAll: (sql: string) => unknown };
        onEventSpec?: (spec: { since: string; until: string; bucketMs?: number }) => void;
    }): Hono {
        const app = new Hono();
        const ctx = {
            systemEventDao: async () => ({
                eventSummary: async (spec: { since: string; until: string; bucketMs?: number }) => {
                    opts.onEventSpec?.(spec);
                    return opts.eventSummary(spec);
                },
            }),
            getDb: async () => opts.db ?? { queryAll: async () => [] },
        } as unknown as ServerContext;
        observabilityModule.mount(app, ctx);
        return app;
    }

    const eventSummaryBase = (spec: { since: string; until: string; bucketMs?: number }) => ({
        window: { since: spec.since, until: spec.until },
        totalEvents: 10,
        errorEventCount: 1,
        warningEventCount: 0,
        eventVolumeBuckets: [],
        topEventTypes: [],
        recentErrors: [
            { id: 'err-1', name: 'task.failed', occurredAt: '2026-09-06T15:45:00.000Z', message: 'Gate red' },
        ],
    });

    test('bucket param is forwarded as bucketMs and failed job rows merge into recentErrors', async () => {
        const specs: Array<{ since: string; until: string; bucketMs?: number }> = [];
        const jobCounts = [
            { status: 'completed', cnt: 3 },
            { status: 'failed', cnt: 1 },
        ];
        const jobErrors = [{ id: 'job-9', type: 'task.run', updated_at: JOB_ERROR_MS, last_error: 'boom' }];
        const app = mountWithSummaryStubs({
            eventSummary: eventSummaryBase,
            onEventSpec: (spec) => specs.push(spec),
            db: {
                queryAll: (sql: string) => (sql.includes('GROUP BY status') ? jobCounts : jobErrors),
            },
        });

        const res = await app.request(
            '/api/observability/summary?since=2026-09-06T12:00:00.000Z&until=2026-09-06T16:00:00.000Z&bucket=60000',
        );
        expect(res.status).toBe(200);
        expect(specs[0]?.bucketMs).toBe(60000);
        const body = (await res.json()) as {
            kpis: {
                totalEvents: number;
                activeJobs: number;
                completedJobs: number;
                failedJobs: number;
                successRatePct: number;
                errorEventCount: number;
                warningEventCount: number;
            };
            recentErrors: Array<{ id: string; source: string; name: string; occurredAt: string; message: string }>;
        };
        expect(body.kpis).toEqual({
            totalEvents: 10,
            activeJobs: 0,
            completedJobs: 3,
            failedJobs: 1,
            successRatePct: 75,
            errorEventCount: 1,
            warningEventCount: 0,
        });
        // Event + job errors merge into one recency-sorted strip with a source discriminator.
        expect(body.recentErrors).toEqual([
            {
                id: 'err-1',
                source: 'event',
                name: 'task.failed',
                occurredAt: '2026-09-06T15:45:00.000Z',
                message: 'Gate red',
            },
            {
                id: 'job-9',
                source: 'job',
                name: 'task.run',
                occurredAt: new Date(JOB_ERROR_MS).toISOString(),
                message: 'boom',
            },
        ]);

        // A non-positive/non-numeric bucket is ignored, not an error.
        const resInvalidBucket = await app.request(
            '/api/observability/summary?since=2026-09-06T12:00:00.000Z&until=2026-09-06T16:00:00.000Z&bucket=abc',
        );
        expect(resInvalidBucket.status).toBe(200);
        expect(specs[1]?.bucketMs).toBeUndefined();
    });

    test('suppresses duplicate queue.job.failed event when matching failed job row is present and keeps unmatched ones', async () => {
        const jobCounts = [{ status: 'failed', cnt: 1 }];
        const jobErrors = [
            { id: 'job-9', type: 'scheduler.custom', updated_at: JOB_ERROR_MS, last_error: 'job-9 failed detail' },
        ];
        const app = mountWithSummaryStubs({
            eventSummary: (spec) => ({
                window: { since: spec.since, until: spec.until },
                totalEvents: 3,
                errorEventCount: 3,
                warningEventCount: 0,
                eventVolumeBuckets: [],
                topEventTypes: [],
                recentErrors: [
                    {
                        id: 'ev-dup-job',
                        name: 'queue.job.failed',
                        occurredAt: '2026-09-06T15:46:00.000Z',
                        message: '[queue] scheduler.custom · job job-9 failed',
                        jobId: 'job-9',
                    },
                    {
                        id: 'ev-other-job',
                        name: 'queue.job.failed',
                        occurredAt: '2026-09-06T15:45:00.000Z',
                        message: '[queue] scheduler.custom · job job-other failed',
                        jobId: 'job-other',
                    },
                    {
                        id: 'ev-no-job-id',
                        name: 'queue.job.failed',
                        occurredAt: '2026-09-06T15:44:00.000Z',
                        message: '[queue] scheduler.custom failed',
                    },
                ],
            }),
            db: {
                queryAll: (sql: string) => (sql.includes('GROUP BY status') ? jobCounts : jobErrors),
            },
        });

        const res = await app.request(
            '/api/observability/summary?since=2026-09-06T12:00:00.000Z&until=2026-09-06T16:00:00.000Z',
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            recentErrors: Array<Record<string, unknown>>;
        };
        expect(body.recentErrors).toEqual([
            {
                id: 'ev-other-job',
                source: 'event',
                name: 'queue.job.failed',
                occurredAt: '2026-09-06T15:45:00.000Z',
                message: '[queue] scheduler.custom · job job-other failed',
            },
            {
                id: 'ev-no-job-id',
                source: 'event',
                name: 'queue.job.failed',
                occurredAt: '2026-09-06T15:44:00.000Z',
                message: '[queue] scheduler.custom failed',
            },
            {
                id: 'job-9',
                source: 'job',
                name: 'scheduler.custom',
                occurredAt: new Date(JOB_ERROR_MS).toISOString(),
                message: 'job-9 failed detail',
            },
        ]);
        for (const item of body.recentErrors) {
            expect('jobId' in item).toBe(false);
        }
    });

    test('no recorded decisions report zero-filled buckets beside the event KPIs', async () => {
        const app = mountWithSummaryStubs({ eventSummary: eventSummaryBase });
        const res = await app.request('/api/observability/summary');
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            kpis: { totalEvents: number };
            decisionVolumeBuckets: Array<{ total: number }>;
        };
        expect(body.kpis.totalEvents).toBe(10);
        expect(body.decisionVolumeBuckets.length).toBeGreaterThan(0);
        expect(body.decisionVolumeBuckets.every((bucket) => bucket.total === 0)).toBe(true);
    });

    test('period=previous returns KPIs only', async () => {
        const app = mountWithSummaryStubs({ eventSummary: eventSummaryBase });
        const res = await app.request('/api/observability/summary?period=previous');
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({
            kpis: { totalEvents: 10, errorEventCount: 1 },
            eventVolumeBuckets: [],
            topEventTypes: [],
            recentErrors: [],
        });
    });

    test('unknown severities are counted under the catalog severity, or warning when uncatalogued', async () => {
        const app = mountWithSummaryStubs({
            eventSummary: (spec) => ({
                ...eventSummaryBase(spec),
                topEventTypes: [
                    { name: 'not.in.catalog', count: 3, failureCount: 0, bySeverity: { warning: 1, unknown: 2 } },
                    { name: 'queue.job.failed', count: 2, failureCount: 0, bySeverity: { unknown: 2 } },
                    { name: 'known.only', count: 1, failureCount: 0, bySeverity: { info: 1, unknown: 0 } },
                ],
            }),
        });
        const res = await app.request('/api/observability/summary');
        const { topEventTypes } = (await res.json()) as { topEventTypes: unknown[] };
        expect(topEventTypes).toMatchObject([
            { failureCount: 0, bySeverity: { warning: 3, unknown: 0 } },
            { failureCount: 2, bySeverity: { error: 2, unknown: 0 } },
            { failureCount: 0, bySeverity: { info: 1, unknown: 0 } },
        ]);
    });

    test('a failing aggregate surfaces a 500 with the cause', async () => {
        const app = mountWithSummaryStubs({
            eventSummary: () => {
                throw new Error('events exploded');
            },
        });
        const res = await app.request(
            '/api/observability/summary?since=2026-09-06T12:00:00.000Z&until=2026-09-06T16:00:00.000Z',
        );
        expect(res.status).toBe(500);
        expect(((await res.json()) as { error: string }).error).toContain('events exploded');
    });
});

describe('getLedgerWatcher in-flight reuse and stale-path teardown', () => {
    test('a second same-path call adopts the in-flight load; a path switch stops the stale watcher', async () => {
        const pathA = '/tmp/spur-sse-race/a.jsonl';
        const pathB = '/tmp/spur-sse-race/b.jsonl';
        const createdPaths: string[] = [];
        const stoppedPaths: string[] = [];
        const resolvers = new Map<string, () => void>();
        resetLedgerWatcherForTests();
        setLedgerWatcherFactoryForTests(
            (ledgerPath) =>
                new Promise((resolve) => {
                    createdPaths.push(ledgerPath);
                    const fakeWatcher = {
                        start() {},
                        stop() {
                            stoppedPaths.push(ledgerPath);
                        },
                        subscribe: () => () => {},
                        pollNewBytes() {},
                    };
                    resolvers.set(ledgerPath, () => resolve(fakeWatcher));
                }),
        );
        try {
            // Two synchronous calls race the same path: the second must adopt the in-flight
            // load instead of starting a second watcher.
            const first = getLedgerWatcher(pathA);
            const second = getLedgerWatcher(pathA);
            expect(createdPaths).toEqual([pathA]);
            // A path switch before the first load resolves must stop the stale watcher.
            const third = getLedgerWatcher(pathB);
            expect(createdPaths).toEqual([pathA, pathB]);
            resolvers.get(pathA)?.();
            resolvers.get(pathB)?.();
            const watcherA = await first;
            expect(await second).toBe(watcherA);
            const watcherB = await third;
            expect(watcherB).not.toBe(watcherA);
            expect(stoppedPaths).toContain(pathA);
        } finally {
            resetLedgerWatcherForTests();
        }
    });
});

// ─── 1440 R3: the exact run a deep link names ───────────────────────────────────────────────
describe('1440 — GET /api/observability/agent-trace/:runId', () => {
    const ROOT_RUN = '11111111-1111-4111-8111-111111111111';
    const CHILD_RUN = '22222222-2222-4222-8222-222222222222';
    const MISSING_RUN = '33333333-3333-4333-8333-333333333333';

    async function mountWithRuns() {
        const { CoordinationRunDao } = await import('@gobing-ai/spur-domain');
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        const dao = new CoordinationRunDao(db);
        for (const [runId, parent] of [
            [ROOT_RUN, undefined],
            [CHILD_RUN, ROOT_RUN],
        ] as const) {
            await dao.insertStart({
                specId: 'lane',
                agentKind: 'claude',
                processId: null,
                runId,
                generation: 1,
                startedAt: '2026-11-23T00:00:00.000Z',
                ...(parent === undefined ? {} : { parentRunId: parent }),
            });
        }
        const app = new Hono();
        observabilityModule.mount(app, {
            cwd: '/tmp/agent-trace-test',
            getDb: async () => db,
        } as unknown as ServerContext);
        return { app, db };
    }

    test('an older child run opens by identity, with no logs, sessions or contents', async () => {
        const { app, db } = await mountWithRuns();
        const res = await app.request(`/api/observability/agent-trace/${CHILD_RUN}`);
        expect(res.status).toBe(200);
        const raw = await res.text();
        const body = JSON.parse(raw) as {
            rootRunId: string;
            requestedRunId: string;
            nodes: Array<{ runId: string; kind: string; status: string; parentRunId: string | null }>;
        };
        expect(body.rootRunId).toBe(ROOT_RUN);
        expect(body.requestedRunId).toBe(CHILD_RUN);
        expect(body.nodes.map((node) => node.runId)).toEqual([ROOT_RUN, CHILD_RUN]);
        expect(body.nodes[1]).toEqual({
            runId: CHILD_RUN,
            kind: 'agent',
            status: 'running',
            parentRunId: ROOT_RUN,
        });
        // The projection must not carry the trace layer's internal fields.
        expect(raw).not.toContain('logPath');
        expect(raw).not.toContain('sessionIds');
        db.close();
    });

    test('an absent run is a 404 and a non-UUID is a 400', async () => {
        const { app, db } = await mountWithRuns();
        const missing = await app.request(`/api/observability/agent-trace/${MISSING_RUN}`);
        expect(missing.status).toBe(404);
        expect(((await missing.json()) as { code: string }).code).toBe('run-not-found');
        const invalid = await app.request('/api/observability/agent-trace/run-1');
        expect(invalid.status).toBe(400);
        expect(((await invalid.json()) as { code: string }).code).toBe('invalid-run-id');
        db.close();
    });

    test('E73 1527 AC4: accepts <uuid>:<state> step runIds on /api/observability/agent-trace/:runId', async () => {
        const { app, db } = await mountWithRuns();
        const stepRunId = `${ROOT_RUN}:implement`;
        await new CoordinationRunDao(db).insertStart({
            specId: 'coder-1',
            agentKind: 'claude',
            processId: null,
            runId: stepRunId,
            generation: 2,
            startedAt: '2026-12-03T10:05:00.000Z',
            parentRunId: ROOT_RUN,
        });
        const res = await app.request(`/api/observability/agent-trace/${stepRunId}`);
        expect(res.status).toBe(200);
        const body = (await res.json()) as { rootRunId: string; requestedRunId: string };
        expect(body.rootRunId).toBe(ROOT_RUN);
        expect(body.requestedRunId).toBe(stepRunId);
        db.close();
    });
});

describe('GET /api/observability/mcp (task 1666 R2/R3)', () => {
    const T0 = '2026-11-17T10:00:00.000Z';
    const T5 = '2026-11-17T10:05:00.000Z';

    function envelope(data: Record<string, unknown>): string {
        return JSON.stringify({ schemaVersion: 2, data, context: {}, presentation: {} });
    }

    async function seedEvent(
        db: Awaited<ReturnType<typeof createDbAdapter>>,
        id: string,
        name: string,
        at: string,
        data: Record<string, unknown>,
    ): Promise<void> {
        await new SystemEventDao(db).insert({
            id,
            event_name: name,
            occurred_at: at,
            actor: null,
            payload_json: envelope(data),
            run_id: null,
            entity_kind: null,
            entity_id: null,
            sequence: null,
        });
    }

    function mountWithDb(getDb: () => Promise<unknown>): Hono {
        const app = new Hono();
        observabilityModule.mount(app, { getDb } as unknown as ServerContext);
        return app;
    }

    test('rejects malformed since/until and a reversed range with the shared summary codes', async () => {
        const app = mountWithDb(async () => {
            throw new Error('should not reach the database for an invalid query');
        });
        const malformedSince = await app.request('/api/observability/mcp?since=not-a-date');
        expect(malformedSince.status).toBe(400);
        expect((await malformedSince.json()) as unknown).toMatchObject({ code: 'MALFORMED_TIMESTAMP' });

        const malformedUntil = await app.request('/api/observability/mcp?since=2026-11-17T10:00:00.000Z&until=invalid');
        expect(malformedUntil.status).toBe(400);
        expect((await malformedUntil.json()) as unknown).toMatchObject({ code: 'MALFORMED_TIMESTAMP' });

        const reversed = await app.request(`/api/observability/mcp?since=${T5}&until=${T0}`);
        expect(reversed.status).toBe(400);
        expect((await reversed.json()) as unknown).toMatchObject({ code: 'MALFORMED_RANGE' });
    });

    test('valid window returns 200 with the contract shape, forwarded bucket and seeded outcomes', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            await seedEvent(db, 's1', 'mcp.tool.called', '2026-11-17T10:00:10.000Z', {
                tool: 'sp_task_show',
                outcome: 'ok',
                durationMs: 12,
            });
            await seedEvent(db, 's2', 'mcp.tool.failed', '2026-11-17T10:01:10.000Z', {
                tool: 'sp_task_update',
                outcome: 'refused',
                errorCode: 'forbidden_scope',
                durationMs: 3,
            });
            const app = mountWithDb(async () => db);
            const res = await app.request(`/api/observability/mcp?since=${T0}&until=${T5}&bucket=30000`);
            expect(res.status).toBe(200);
            const summary = operationalMcpSummarySchema.parse(await res.json());
            expect(summary.window).toEqual({ since: T0, until: T5, bucketMs: 30_000 });
            expect(summary.buckets).toHaveLength(10);
            expect(summary.totals).toMatchObject({
                success: 1,
                failed: 0,
                refused: 1,
                total: 2,
                avgDurationMs: 7.5,
                p95DurationMs: 12,
            });
            expect(summary.tools.map((row) => row.tool)).toEqual(['sp_task_show', 'sp_task_update']);
            expect(summary.retention.label).toContain('retained');
        } finally {
            db.close();
        }
    });

    test('since omitted is passed through so the domain resolves the retained window start', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            await seedEvent(db, 'e1', 'mcp.tool.called', '2026-11-17T09:30:00.000Z', {
                tool: 'sp_task_show',
                outcome: 'ok',
                durationMs: 5,
            });
            const app = mountWithDb(async () => db);
            const res = await app.request(`/api/observability/mcp?until=${T5}`);
            expect(res.status).toBe(200);
            const summary = operationalMcpSummarySchema.parse(await res.json());
            expect(summary.window.since).toBe('2026-11-17T09:30:00.000Z');
            expect(summary.window.until).toBe(T5);
            expect(summary.totals.total).toBe(1);
        } finally {
            db.close();
        }
    });

    test('a database failure returns 500 distinctly from an empty 200', async () => {
        const failing = mountWithDb(async () => {
            throw new Error('ledger unavailable');
        });
        const failed = await failing.request(`/api/observability/mcp?since=${T0}&until=${T5}`);
        expect(failed.status).toBe(500);
        expect(((await failed.json()) as { error: string }).error).toContain('ledger unavailable');

        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            const empty = await mountWithDb(async () => db).request(`/api/observability/mcp?since=${T0}&until=${T5}`);
            expect(empty.status).toBe(200);
            const summary = operationalMcpSummarySchema.parse(await empty.json());
            expect(summary.totals.total).toBe(0);
            expect(summary.buckets).toHaveLength(5);
            expect(summary.tools).toEqual([]);
        } finally {
            db.close();
        }
    });
});

describe('GET /api/observability/a2a (task 1667 R3/R4)', () => {
    const T0 = '2026-11-17T10:00:00.000Z';
    const T5 = '2026-11-17T10:05:00.000Z';

    function envelope(data: Record<string, unknown>): string {
        return JSON.stringify({ schemaVersion: 2, data, context: {}, presentation: {} });
    }

    async function seedEvent(
        db: Awaited<ReturnType<typeof createDbAdapter>>,
        id: string,
        name: string,
        at: string,
        data: Record<string, unknown>,
    ): Promise<void> {
        await new SystemEventDao(db).insert({
            id,
            event_name: name,
            occurred_at: at,
            actor: null,
            payload_json: envelope(data),
            run_id: null,
            entity_kind: null,
            entity_id: null,
            sequence: null,
        });
    }

    function mountWithDb(getDb: () => Promise<unknown>): Hono {
        const app = new Hono();
        observabilityModule.mount(app, { getDb } as unknown as ServerContext);
        return app;
    }

    test('rejects malformed since/until and a reversed range with the shared summary codes', async () => {
        const app = mountWithDb(async () => {
            throw new Error('should not reach the database for an invalid query');
        });
        const malformedSince = await app.request('/api/observability/a2a?since=not-a-date');
        expect(malformedSince.status).toBe(400);
        expect((await malformedSince.json()) as unknown).toMatchObject({ code: 'MALFORMED_TIMESTAMP' });

        const malformedUntil = await app.request('/api/observability/a2a?since=2026-11-17T10:00:00.000Z&until=invalid');
        expect(malformedUntil.status).toBe(400);
        expect((await malformedUntil.json()) as unknown).toMatchObject({ code: 'MALFORMED_TIMESTAMP' });

        const reversed = await app.request(`/api/observability/a2a?since=${T5}&until=${T0}`);
        expect(reversed.status).toBe(400);
        expect((await reversed.json()) as unknown).toMatchObject({ code: 'MALFORMED_RANGE' });
    });

    test('valid window returns 200 with directional contract shape, forwarded bucket and seeded outcomes', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            await seedEvent(db, 'a1', 'a2a.request.completed', '2026-11-17T10:00:10.000Z', {
                direction: 'inbound',
                operation: 'send',
                outcome: 'success',
                durationMs: 12,
                member: 'proj-coder',
                statusCode: 200,
            });
            await seedEvent(db, 'a2', 'a2a.request.completed', '2026-11-17T10:01:10.000Z', {
                direction: 'outbound',
                operation: 'get',
                outcome: 'refused',
                durationMs: 3,
                member: 'proj-remote',
                statusCode: 401,
            });
            await seedEvent(db, 'leg', 'a2a.message.received', '2026-11-17T10:00:20.000Z', {
                member: 'proj-coder',
                messageId: 'm-1',
                outcome: 'accepted',
            });
            const app = mountWithDb(async () => db);
            const res = await app.request(`/api/observability/a2a?since=${T0}&until=${T5}&bucket=30000`);
            expect(res.status).toBe(200);
            const summary = operationalA2aSummarySchema.parse(await res.json());
            expect(summary.window).toEqual({ since: T0, until: T5, bucketMs: 30_000 });
            expect(summary.buckets).toHaveLength(10);
            expect(summary.totals.inbound).toMatchObject({ success: 1, total: 1, avgDurationMs: 12 });
            expect(summary.totals.outbound).toMatchObject({ refused: 1, total: 1, avgDurationMs: 3 });
            expect(summary.rows.map((row) => `${row.direction}:${row.operation}`)).toEqual([
                'inbound:send',
                'outbound:get',
            ]);
            expect(summary.legacy).toEqual({ messageReceived: 1, taskCancelled: 0 });
            expect(summary.coverage.notes.join(' ')).toContain('a2a.message.received');
            expect(summary.retention.label).toContain('retained');
        } finally {
            db.close();
        }
    });

    test('since omitted is passed through so the domain resolves the retained window start', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            await seedEvent(db, 'e1', 'a2a.request.completed', '2026-11-17T09:30:00.000Z', {
                direction: 'outbound',
                operation: 'card',
                outcome: 'success',
                durationMs: 5,
            });
            const app = mountWithDb(async () => db);
            const res = await app.request(`/api/observability/a2a?until=${T5}`);
            expect(res.status).toBe(200);
            const summary = operationalA2aSummarySchema.parse(await res.json());
            expect(summary.window.since).toBe('2026-11-17T09:30:00.000Z');
            expect(summary.window.until).toBe(T5);
            expect(summary.totals.outbound.total).toBe(1);
        } finally {
            db.close();
        }
    });

    test('a database failure returns 500 distinctly from an empty 200', async () => {
        const failing = mountWithDb(async () => {
            throw new Error('ledger unavailable');
        });
        const failed = await failing.request(`/api/observability/a2a?since=${T0}&until=${T5}`);
        expect(failed.status).toBe(500);
        expect(((await failed.json()) as { error: string }).error).toContain('ledger unavailable');

        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            const empty = await mountWithDb(async () => db).request(`/api/observability/a2a?since=${T0}&until=${T5}`);
            expect(empty.status).toBe(200);
            const summary = operationalA2aSummarySchema.parse(await empty.json());
            expect(summary.totals.inbound.total).toBe(0);
            expect(summary.totals.outbound.total).toBe(0);
            expect(summary.buckets).toHaveLength(5);
            expect(summary.rows).toEqual([]);
        } finally {
            db.close();
        }
    });
});

describe('GET /api/observability/workflow (task 1668 R1/R2/R3/R4)', () => {
    const T0 = '2026-11-17T10:00:00.000Z';
    const T5 = '2026-11-17T10:05:00.000Z';
    const T0_MS = Date.parse(T0);

    async function seedRun(
        db: Awaited<ReturnType<typeof createDbAdapter>>,
        id: string,
        run: {
            workflowName?: string | null;
            status: string;
            startedAt: number | string;
            completedAt?: number | string | null;
            metadataJson?: string;
        },
    ): Promise<void> {
        await db.run(
            `INSERT INTO runs (id, workflow_name, status, started_at, completed_at, metadata_json)
             VALUES (?, ?, ?, ?, ?, ?)`,
            id,
            run.workflowName ?? null,
            run.status,
            run.startedAt,
            run.completedAt ?? null,
            run.metadataJson ?? '{}',
        );
    }

    function mountWithDb(getDb: () => Promise<unknown>): Hono {
        const app = new Hono();
        observabilityModule.mount(app, { getDb } as unknown as ServerContext);
        return app;
    }

    test('rejects malformed since/until and a reversed range with the shared summary codes', async () => {
        const app = mountWithDb(async () => {
            throw new Error('should not reach the database for an invalid query');
        });
        const malformedSince = await app.request('/api/observability/workflow?since=not-a-date');
        expect(malformedSince.status).toBe(400);
        expect((await malformedSince.json()) as unknown).toMatchObject({ code: 'MALFORMED_TIMESTAMP' });

        const malformedUntil = await app.request(
            '/api/observability/workflow?since=2026-11-17T10:00:00.000Z&until=invalid',
        );
        expect(malformedUntil.status).toBe(400);
        expect((await malformedUntil.json()) as unknown).toMatchObject({ code: 'MALFORMED_TIMESTAMP' });

        const reversed = await app.request(`/api/observability/workflow?since=${T5}&until=${T0}`);
        expect(reversed.status).toBe(400);
        expect((await reversed.json()) as unknown).toMatchObject({ code: 'MALFORMED_RANGE' });
    });

    test('valid window returns 200 with the workflow contract shape, forwarded bucket and unique runs', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            await seedRun(db, 'run-a', {
                workflowName: 'task-pipeline',
                status: 'done',
                startedAt: T0_MS + 10_000,
                completedAt: T0_MS + 15_000,
            });
            await seedRun(db, 'run-b', {
                workflowName: 'task-pipeline',
                status: 'running',
                startedAt: T0_MS + 20_000,
            });
            await seedRun(db, 'run-c', {
                workflowName: 'task-pipeline',
                status: 'failed',
                startedAt: T0_MS + 30_000,
                completedAt: T0_MS + 32_000,
            });
            await seedRun(db, 'run-d', {
                workflowName: null,
                status: 'mystery',
                startedAt: T0_MS + 40_000,
            });
            await seedRun(db, 'run-dry', {
                workflowName: 'task-pipeline',
                status: 'done',
                startedAt: T0_MS + 12_000,
                completedAt: T0_MS + 13_000,
                metadataJson: JSON.stringify({ dryRun: true }),
            });
            await seedRun(db, 'run-outside', {
                workflowName: 'task-pipeline',
                status: 'done',
                startedAt: T0_MS - 3_600_000,
                completedAt: T0_MS - 3_590_000,
            });

            const app = mountWithDb(async () => db);
            const res = await app.request(`/api/observability/workflow?since=${T0}&until=${T5}&bucket=30000`);
            expect(res.status).toBe(200);
            const summary = operationalWorkflowSummarySchema.parse(await res.json());
            expect(summary.window).toEqual({ since: T0, until: T5, bucketMs: 30_000 });
            expect(summary.buckets).toHaveLength(10);
            expect(summary.totals).toMatchObject({
                done: 1,
                failed: 1,
                cancelled: 0,
                nonterminal: 2,
                total: 4,
                avgDurationMs: 3500,
                p95DurationMs: 5000,
                durationUnmeasured: 2,
                nonterminalStates: { running: 1, paused: 0, interrupted: 0, pending: 0, unknown: 1 },
            });
            expect(summary.workflows.map((row) => row.workflowName)).toEqual(['task-pipeline', 'unknown']);
            expect(summary.workflows[0]).toMatchObject({ done: 1, failed: 1, nonterminal: 1, total: 3 });
            expect(summary.recentRuns.map((run) => run.id)).toEqual(['run-d', 'run-c', 'run-b', 'run-a']);
            expect(summary.recentRuns.find((run) => run.id === 'run-a')).toMatchObject({
                outcome: 'success',
                durationMs: 5000,
            });
            expect(summary.recentRuns.find((run) => run.id === 'run-d')).toMatchObject({
                workflowName: 'unknown',
                outcome: 'unknown',
                durationMs: null,
            });
            expect(summary.coverage.notes.join(' ')).toContain('lifecycle events');
            expect(summary.retention.label).toContain('runs');
        } finally {
            db.close();
        }
    });

    test('since omitted is passed through so the domain resolves the earliest retained non-dry run', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            await seedRun(db, 'run-early', {
                workflowName: 'task-pipeline',
                status: 'done',
                startedAt: '2026-11-17T09:30:00.000Z',
                completedAt: '2026-11-17T09:30:05.000Z',
            });
            await seedRun(db, 'run-dry-earlier', {
                workflowName: 'task-pipeline',
                status: 'done',
                startedAt: '2026-11-17T09:00:00.000Z',
                completedAt: '2026-11-17T09:00:05.000Z',
                metadataJson: JSON.stringify({ dryRun: 1 }),
            });
            const app = mountWithDb(async () => db);
            const res = await app.request(`/api/observability/workflow?until=${T5}`);
            expect(res.status).toBe(200);
            const summary = operationalWorkflowSummarySchema.parse(await res.json());
            expect(summary.window.since).toBe('2026-11-17T09:30:00.000Z');
            expect(summary.window.until).toBe(T5);
            expect(summary.totals.done).toBe(1);
            expect(summary.totals.total).toBe(1);
        } finally {
            db.close();
        }
    });

    test('a database failure returns 500 distinctly from an empty 200', async () => {
        const failing = mountWithDb(async () => {
            throw new Error('runs unavailable');
        });
        const failed = await failing.request(`/api/observability/workflow?since=${T0}&until=${T5}`);
        expect(failed.status).toBe(500);
        expect(((await failed.json()) as { error: string }).error).toContain('runs unavailable');

        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            const empty = await mountWithDb(async () => db).request(
                `/api/observability/workflow?since=${T0}&until=${T5}`,
            );
            expect(empty.status).toBe(200);
            const summary = operationalWorkflowSummarySchema.parse(await empty.json());
            expect(summary.totals.total).toBe(0);
            expect(summary.buckets).toHaveLength(5);
            expect(summary.workflows).toEqual([]);
            expect(summary.recentRuns).toEqual([]);
        } finally {
            db.close();
        }
    });
});

describe('observability coverage facts (task 1681 R5/R9)', () => {
    const T0 = '2026-11-17T10:00:00.000Z';
    const T5 = '2026-11-17T10:05:00.000Z';

    test('MCP summary lists machine-wide failures from the gateway log apart from project totals', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            const line = JSON.stringify({ ts: T0, kind: 'mcp.bridge.failed', reason: 'endpoint-unreachable' });
            const warnings: Array<{ message: string; detail?: Record<string, unknown> }> = [];
            const logger = {
                debug: () => {},
                info: () => {},
                warn: (message: string, detail?: Record<string, unknown>) => warnings.push({ message, detail }),
                error: () => {},
            };
            const mount = (readFile: () => Promise<string>, withLogger = false) => {
                const app = new Hono();
                const fs = { exists: async (path: string) => path.endsWith('.jsonl'), readFile };
                observabilityModule.mount(app, {
                    getDb: async () => db,
                    fs,
                    ...(withLogger ? { logger } : {}),
                } as unknown as ServerContext);
                return app;
            };
            const url = `/api/observability/mcp?since=${T0}&until=${T5}`;
            const body = operationalMcpSummarySchema.parse(await (await mount(async () => line).request(url)).json());
            expect(body.unattributedFailures).toEqual([
                { source: 'bridge', tool: null, reason: 'endpoint-unreachable', total: 1, lastAt: T0 },
            ]);
            expect(body.totals.total).toBe(0);
            const unreadable = await mount(async () => Promise.reject(new Error('EACCES')), true).request(url);
            expect(unreadable.status).toBe(200);
            expect(warnings[0]?.message).toContain('gateway event log unreadable');
            expect(warnings[0]?.detail?.error).toBe('EACCES');
            const nonError = await mount(
                (async () => {
                    throw 'gateway log offline';
                }) as () => Promise<string>,
                true,
            ).request(url);
            expect(nonError.status).toBe(200);
            expect(warnings[1]?.detail?.error).toBe('gateway log offline');
        } finally {
            db.close();
        }
    });

    test('retention lists only sources at their limit, honouring configured quotas', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            const dao = new SystemEventDao(db);
            for (const [id, name, at] of [
                ['1', 'task.created', T0],
                ['2', 'task.created', T5],
                ['3', 'mcp.tool.called', T0],
                ['4', 'queue.job.enqueued', T0],
            ] as const) {
                await dao.insert({
                    id,
                    event_name: name,
                    occurred_at: at,
                    actor: null,
                    payload_json: '{}',
                    run_id: null,
                    entity_kind: null,
                    entity_id: null,
                    sequence: null,
                });
            }
            const app = new Hono();
            observabilityModule.mount(app, {
                getDb: async () => db,
                spurConfig: { bootstrap: { options: { eventRetentionDefault: 2 } } },
            } as unknown as ServerContext);
            const res = await app.request('/api/observability/retention');
            expect(observabilityRetentionSchema.parse(await res.json())).toEqual({
                trimmed: [{ source: 'events', name: 'task', limit: 2, oldestAt: T0 }],
            });
        } finally {
            db.close();
        }
    });

    test('retention names the decision log at its bound and turns a database failure into a 500', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            await db.run(
                `WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM seq WHERE i < ?1)
                 INSERT INTO decision_logs (id, decision_id, caller, input_keys_json, outcome, started_at, ended_at, duration_ms, phases_json, schema_version)
                 SELECT 'dcl_' || i, 'choice', 'cli', '[]', 'accepted', ?2, ?2, 1, '[]', 1 FROM seq`,
                DECISION_LOG_RETENTION_ROWS - 1,
                T0,
            );
            const app = new Hono();
            observabilityModule.mount(app, { getDb: async () => db } as unknown as ServerContext);
            const res = await app.request('/api/observability/retention');
            expect(res.status).toBe(200);
            expect(observabilityRetentionSchema.parse(await res.json())).toEqual({
                trimmed: [
                    {
                        source: 'decisions',
                        name: 'decisions',
                        limit: DECISION_LOG_RETENTION_ROWS,
                        oldestAt: T0,
                    },
                ],
            });

            const failing = new Hono();
            observabilityModule.mount(failing, {
                getDb: async () => {
                    throw new Error('retention db unavailable');
                },
            } as unknown as ServerContext);
            const failed = await failing.request('/api/observability/retention');
            expect(failed.status).toBe(500);
            expect(((await failed.json()) as { error: string }).error).toContain('retention db unavailable');
        } finally {
            db.close();
        }
    });

    test('A2A summary validates the operations flag and appends the bounded operations list when asked', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        const runId = '11111111-1111-4111-8111-111111111111';
        try {
            await db.run(
                `INSERT INTO runs (id, workflow_name, status, started_at, completed_at, metadata_json, created_at, updated_at)
                 VALUES (?, 'task-pipeline', 'done', ?, ?, ?, 1, 1)`,
                runId,
                Date.parse(T0),
                Date.parse(T5) - 1,
                JSON.stringify({
                    operation: { operationId: 'op-1', op: 'task.run', target: '0400', origin: 'cli', caller: 'cli' },
                }),
            );
            const app = new Hono();
            observabilityModule.mount(app, {
                cwd: '/tmp/spur-observability-a2a-fixture',
                getDb: async () => db,
                workflowService: () => ({ inspectRunRecord: () => ({ status: 'missing' }) }),
                taskService: () => ({
                    show: async () => ({ status: 'testing', content: '', filePath: '/tmp/x.md' }),
                }),
                checkService: () => undefined,
            } as unknown as ServerContext);
            const bad = await app.request('/api/observability/a2a?operations=0');
            expect(bad.status).toBe(400);
            expect(await bad.json()).toEqual({ error: 'operations must be 1', code: 'invalid-operations' });

            const res = await app.request(`/api/observability/a2a?operations=1&since=${T0}&until=${T5}`);
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                window: { since: string; until: string };
                operations?: { rows: Array<{ runId?: string | null; operationId: string | null }>; truncated: boolean };
            };
            expect(body.window.until).toBe(T5);
            expect(body.operations?.truncated).toBe(false);
            expect(body.operations?.rows.map((row) => row.runId)).toEqual([runId]);
            expect(body.operations?.rows[0]?.operationId).toBe('op-1');
        } finally {
            db.close();
        }
    });
});
