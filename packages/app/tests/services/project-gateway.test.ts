import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { removeEnvVar, type SpurConfig, setEnvVar } from '@gobing-ai/spur-config';
import { type ProjectEntry, projectEntrySchema } from '@gobing-ai/spur-config/loader';
import {
    createGatewayRuntime,
    type GatewayDeps,
    type GatewayEvent,
    isGatewayAnswering,
    createGatewayHandler as rawCreateGatewayHandler,
} from '../../src/services/project-gateway';
import { GATEWAY_FAVICON_SVG } from '../../src/services/project-gateway-html';
import { ProjectRegistry, setPortProbeForTests } from '../../src/services/project-registry';

const TEST_GATEWAY_API_TOKEN = 'synthetic-gateway-api-token-1705';
function createGatewayHandler(
    deps: Parameters<typeof rawCreateGatewayHandler>[0],
): (req: Request) => Promise<Response> {
    const handler = rawCreateGatewayHandler({
        tokenEnv: 'OP',
        env: { OP: TEST_GATEWAY_API_TOKEN },
        bindHost: 'localhost',
        remoteAddress: () => '127.0.0.1',
        ...deps,
    });
    return (req: Request) => {
        const headers = new Headers(req.headers);
        if (new URL(req.url).pathname.includes('/api/')) {
            headers.set('authorization', `Bearer ${TEST_GATEWAY_API_TOKEN}`);
        }
        return handler(new Request(req, { headers }));
    };
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function entry(name: string, path: string, extra: Partial<ProjectEntry> = {}): ProjectEntry {
    return projectEntrySchema.parse({ name, path, ...extra });
}

interface Upstream {
    server: ReturnType<typeof Bun.serve>;
    port: number;
    aborted: () => boolean;
}

/** A real upstream stub: health by id, one SSE event per 50 ms, gzip, and abort observation. */
function startUpstream(id: string): Upstream {
    let sawAbort = false;
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        idleTimeout: 0,
        fetch(req) {
            const url = new URL(req.url);
            if (url.pathname === '/api/health') {
                return Response.json({ id });
            }
            if (url.pathname === '/api/events') {
                const stream = new ReadableStream<Uint8Array>({
                    start(controller) {
                        let n = 0;
                        const timer = setInterval(() => {
                            if (req.signal.aborted) return;
                            controller.enqueue(encoder.encode(`data: ${id}-${++n}\n\n`));
                        }, 50);
                        req.signal.addEventListener('abort', () => {
                            sawAbort = true;
                            clearInterval(timer);
                            try {
                                controller.close();
                            } catch {
                                // Already closed by the runtime when the peer aborted.
                            }
                        });
                    },
                });
                return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
            }
            if (url.pathname === '/gzip') {
                return new Response(gzipSync(encoder.encode(`${id} gzipped payload`)), {
                    headers: { 'content-type': 'text/plain', 'content-encoding': 'gzip' },
                });
            }
            return new Response(`upstream ${id} path ${url.pathname}`, { status: 200 });
        },
    });
    return { server, port: server.port ?? 0, aborted: () => sawAbort };
}

function deps(overrides: Partial<GatewayDeps> & Pick<GatewayDeps, 'listProjects' | 'ensureUpstream'>): GatewayDeps {
    return {
        port: 3000,
        tokenEnv: 'OP',
        env: { OP: TEST_GATEWAY_API_TOKEN },
        bindHost: 'localhost',
        remoteAddress: () => '127.0.0.1',
        ...overrides,
    };
}

const shutdown: Array<() => void> = [];

afterEach(() => {
    setPortProbeForTests(undefined);
    for (const stop of shutdown.splice(0)) stop();
});

describe('gateway handler (K4 R3/R4/R5)', () => {
    it('routes each prefix to its own upstream with the prefix stripped', async () => {
        const a = startUpstream('a');
        const b = startUpstream('b');
        shutdown.push(
            () => a.server.stop(true),
            () => b.server.stop(true),
        );
        const projects = [entry('alpha', '/tmp/alpha'), entry('beta', '/tmp/beta')];
        const ports: Record<string, number> = { '/tmp/alpha': a.port, '/tmp/beta': b.port };
        const handler = createGatewayHandler(
            deps({
                listProjects: async () => projects,
                ensureUpstream: async (e: ProjectEntry) => ports[e.path] ?? 0,
            }),
        );

        const alpha = await handler(new Request('http://gw.test/alpha/api/health'));
        expect(alpha.status).toBe(200);
        expect(await alpha.json()).toEqual({ id: 'a' });

        const beta = await handler(new Request('http://gw.test/beta/api/health'));
        expect(await beta.json()).toEqual({ id: 'b' });
    });

    it('404s an unknown prefix and names the known prefixes, ignoring remote entries', async () => {
        const handler = createGatewayHandler(
            deps({
                listProjects: async () => [
                    entry('alpha', '/tmp/alpha'),
                    entry('remote', '/srv/remote', { host: '192.168.87.27', port: 3003 }),
                ],
                ensureUpstream: async () => 0,
            }),
        );

        const unknown = await handler(new Request('http://gw.test/nope/api/health'));
        expect(unknown.status).toBe(404);
        const body = await unknown.text();
        expect(body).toContain('/alpha');
        expect(body).not.toContain('/remote');

        const remote = await handler(new Request('http://gw.test/remote/board'));
        expect(remote.status).toBe(404);
    });

    it('409s a derived collision with the remedy and 308s a bare prefix', async () => {
        const upstream = startUpstream('gamma');
        shutdown.push(() => upstream.server.stop(true));
        const colliding = createGatewayHandler(
            deps({
                listProjects: async () => [entry('kk', '/tmp/a'), entry('KK', '/tmp/b')],
                ensureUpstream: async () => 0,
            }),
        );

        const collision = await colliding(new Request('http://gw.test/kk/board'));
        expect(collision.status).toBe(409);
        expect(await collision.text()).toContain('--prefix');

        const single = createGatewayHandler(
            deps({
                listProjects: async () => [entry('gamma', '/tmp/gamma')],
                ensureUpstream: async () => upstream.port,
            }),
        );
        const bare = await single(new Request('http://gw.test/gamma?x=1'));
        expect(bare.status).toBe(308);
        expect(bare.headers.get('location')).toBe('/gamma/?x=1');
        expect((await single(new Request('http://gw.test/gamma/'))).status).toBe(200);
    });

    it('starts a stopped project exactly once under concurrent first requests', async () => {
        let calls = 0;
        const upstream = startUpstream('alpha');
        shutdown.push(() => upstream.server.stop(true));
        const started: Array<string> = [];
        const handler = createGatewayHandler(
            deps({
                listProjects: async () => [entry('alpha', '/tmp/alpha')],
                ensureUpstream: async () => {
                    calls++;
                    started.push('once');
                    await new Promise((resolve) => setTimeout(resolve, 20));
                    return upstream.port;
                },
            }),
        );

        const responses = await Promise.all(
            Array.from({ length: 10 }, () => handler(new Request('http://gw.test/alpha/api/health'))),
        );
        expect(calls).toBe(1);
        expect(responses.every((r) => r.status === 200)).toBe(true);
    });

    it('502s with the project name and log path when the start fails', async () => {
        const handler = createGatewayHandler(
            deps({
                listProjects: async () => [entry('alpha', '/tmp/alpha')],
                ensureUpstream: async () => {
                    throw new Error('spawn refused by the owner claim');
                },
            }),
        );

        const res = await handler(new Request('http://gw.test/alpha/board'));
        expect(res.status).toBe(502);
        const body = await res.text();
        expect(body).toContain('alpha');
        expect(body).toContain('/tmp/alpha/.spur/run/serve-spawn.log');
        expect(body).toContain('spawn refused by the owner claim');
    });

    it('retries a refused connection exactly once after adoption, then 502s', async () => {
        let calls = 0;
        const deadPort = 1;
        const handler = createGatewayHandler(
            deps({
                listProjects: async () => [entry('alpha', '/tmp/alpha')],
                ensureUpstream: async () => {
                    calls++;
                    return deadPort;
                },
            }),
        );

        const res = await handler(new Request('http://gw.test/alpha/board'));
        expect(res.status).toBe(502);
        expect(calls).toBe(2);
        expect(await res.text()).toContain('alpha');
    });

    it('streams SSE incrementally and aborts the upstream when the client aborts', async () => {
        const upstream = startUpstream('alpha');
        shutdown.push(() => upstream.server.stop(true));
        const handler = createGatewayHandler(
            deps({
                listProjects: async () => [entry('alpha', '/tmp/alpha')],
                ensureUpstream: async () => upstream.port,
            }),
        );

        const controller = new AbortController();
        const res = await handler(new Request('http://gw.test/alpha/api/events', { signal: controller.signal }));
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toContain('text/event-stream');
        const reader = res.body?.getReader();
        const first = await reader?.read();
        expect(decoder.decode(first?.value)).toContain('data: alpha-1');

        controller.abort();
        await Bun.sleep(300);
        expect(upstream.aborted()).toBe(true);
    });

    it('decodes a gzip upstream body and never forwards its content-encoding', async () => {
        const upstream = startUpstream('alpha');
        shutdown.push(() => upstream.server.stop(true));
        const handler = createGatewayHandler(
            deps({
                listProjects: async () => [entry('alpha', '/tmp/alpha')],
                ensureUpstream: async () => upstream.port,
            }),
        );

        const res = await handler(new Request('http://gw.test/alpha/gzip'));
        expect(res.status).toBe(200);
        expect(res.headers.get('content-encoding')).toBeNull();
        expect(res.headers.get('content-length')).toBeNull();
        expect(await res.text()).toBe('alpha gzipped payload');
    });

    it('answers the gateway index and /api/health at the root', async () => {
        // K47 R11: `running` is a loopback probe, so the fixture must not depend on a real listener
        // (a dev host with a serve on 3007 answered, CI had nothing to dial).
        setPortProbeForTests(async (port: number) => (port === 3007 ? 'in-use' : 'available'));
        const handler = createGatewayHandler(
            deps({
                port: 3111,
                listProjects: async () => [
                    entry('alpha', '/tmp/alpha', { port: 3007 }),
                    entry('<script>x</script>', '/tmp/xss'),
                ],
                ensureUpstream: async () => 3007,
            }),
        );

        const health = await handler(new Request('http://gw.test/api/health'));
        expect(health.status).toBe(200);
        expect(await health.json()).toEqual({
            ok: true,
            gateway: true,
            port: 3111,
            projects: [
                { name: 'alpha', prefix: '/alpha', running: true },
                { name: '<script>x</script>', prefix: '/script-x-script', running: false },
            ],
            // 1385 R2: additive counters; this read reports the count before its own increment.
            counters: {
                since: expect.any(String),
                requests: 0,
                status4xx: 0,
                status5xx: 0,
                upstreamRestarts: {},
            },
        });

        const index = await handler(new Request('http://gw.test/'));
        expect(index.status).toBe(200);
        expect(index.headers.get('content-type')).toContain('text/html');
        const html = await index.text();
        expect(html).toContain('/alpha/board');
        // Names come from directory basenames — never render them as markup.
        expect(html).not.toContain('<script>x');
        expect(html).toContain('&#60;script&#62;');
    });

    it('serves /favicon.svg and redirects /favicon.ico at the gateway root', async () => {
        const handler = createGatewayHandler(
            deps({
                listProjects: async () => [entry('alpha', '/tmp/alpha')],
                ensureUpstream: async () => 0,
            }),
        );

        const svgRes = await handler(new Request('http://gw.test/favicon.svg'));
        expect(svgRes.status).toBe(200);
        expect(svgRes.headers.get('content-type')).toContain('image/svg+xml');
        expect(await svgRes.text()).toBe(GATEWAY_FAVICON_SVG);

        const headRes = await handler(new Request('http://gw.test/favicon.svg', { method: 'HEAD' }));
        expect(headRes.status).toBe(200);
        expect(await headRes.text()).toBe('');

        const icoRes = await handler(new Request('http://gw.test/favicon.ico'));
        expect(icoRes.status).toBe(302);
        expect(icoRes.headers.get('location')).toBe('/favicon.svg');

        const postRes = await handler(new Request('http://gw.test/favicon.svg', { method: 'POST' }));
        expect(postRes.status).toBe(405);
        expect(postRes.headers.get('allow')).toBe('GET, HEAD');
    });

    it('reports windowed root MCP activity independently of gateway traffic', async () => {
        const handler = createGatewayHandler(
            deps({
                listProjects: async () => [],
                ensureUpstream: async () => 0,
                mcp: async (request) =>
                    new Response(null, { status: request.headers.has('authorization') ? 200 : 401 }),
            }),
        );
        await handler(new Request('http://gw.test/'));
        await handler(new Request('http://gw.test/mcp', { method: 'POST' }));
        await handler(new Request('http://gw.test/mcp', { method: 'POST', headers: { authorization: 'fixture' } }));
        const health = await handler(new Request('http://gw.test/api/health?mcpSince=1970-01-01T00:00:00.000Z'));
        expect(await health.json()).toMatchObject({
            mcpActivity: { calls: 2, failures: 1, authDenials: 1, lastCall: expect.any(String) },
        });
        const future = await handler(new Request('http://gw.test/api/health?mcpSince=2999-01-01T00:00:00.000Z'));
        expect(await future.json()).toMatchObject({
            mcpActivity: { calls: 0, failures: 0, authDenials: 0, lastCall: null },
        });
    });

    it('removes a registered project on POST /api/projects/remove and validates input', async () => {
        const removed: Array<{ path: string; host?: string }> = [];
        const handler = createGatewayHandler(
            deps({
                listProjects: async () => [],
                ensureUpstream: async () => 0,
                removeProject: async (path, host) => {
                    removed.push({ path, host });
                    return path === '/tmp/alpha';
                },
            }),
        );

        const getRes = await handler(new Request('http://gw.test/api/projects/remove'));
        expect(getRes.status).toBe(405);

        const badRes = await handler(
            new Request('http://gw.test/api/projects/remove', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ path: '' }),
            }),
        );
        expect(badRes.status).toBe(400);

        const okRes = await handler(
            new Request('http://gw.test/api/projects/remove', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ path: '/tmp/alpha', host: '192.168.1.50' }),
            }),
        );
        expect(okRes.status).toBe(200);
        expect(await okRes.json()).toEqual({ ok: true });
        expect(removed).toEqual([{ path: '/tmp/alpha', host: '192.168.1.50' }]);

        const missingRes = await handler(
            new Request('http://gw.test/api/projects/remove', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ path: '/tmp/missing' }),
            }),
        );
        expect(missingRes.status).toBe(404);
    });

    it('returns structured 500 JSON when removeProject throws', async () => {
        const handler = createGatewayHandler(
            deps({
                listProjects: async () => [],
                ensureUpstream: async () => 0,
                removeProject: async () => {
                    throw new Error('Failed to acquire lock for project registry');
                },
            }),
        );

        const res = await handler(
            new Request('http://gw.test/api/projects/remove', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ path: '/tmp/alpha' }),
            }),
        );
        expect(res.status).toBe(500);
        expect(await res.json()).toEqual({ ok: false, error: 'Failed to acquire lock for project registry' });
    });
});

describe('createGatewayRuntime.warmScheduledProjects (1615)', () => {
    const nightly = { enabled: true, jobs: [{ name: 'nightly', command: 'echo hi', cron: '30 2 * * *' }] };

    /** A project config carrying only the `bootstrap.scheduler` block under test. */
    function withScheduler(scheduler: unknown): SpurConfig {
        return { bootstrap: { scheduler } } as SpurConfig;
    }

    it('warms only local projects whose scheduler is enabled with jobs; everything else stays lazy', async () => {
        const events: GatewayEvent[] = [];
        const ensured: string[] = [];
        const loaded: string[] = [];
        const configs = new Map<string, SpurConfig | null>([
            ['/tmp/scheduled', withScheduler(nightly)],
            ['/tmp/disabled', withScheduler({ ...nightly, enabled: false })],
            ['/tmp/no-jobs', withScheduler({ enabled: true, jobs: [] })],
            [
                '/tmp/all-disabled',
                withScheduler({ enabled: true, jobs: nightly.jobs.map((job) => ({ ...job, enabled: false })) }),
            ],
            ['/tmp/no-jobs-key', withScheduler({ enabled: true })],
            ['/tmp/no-block', {}],
            ['/tmp/no-config', null],
        ]);
        const runtime = createGatewayRuntime(
            deps({
                listProjects: async () => [
                    ...[...configs.keys()].map((path) => entry(path.slice('/tmp/'.length), path)),
                    // Scheduled, but remote: never warmed and never even read.
                    entry('remote', '/tmp/remote', { host: '192.168.87.27', port: 3003 }),
                ],
                loadProjectConfig: async (path) => {
                    loaded.push(path);
                    return configs.has(path) ? (configs.get(path) ?? null) : withScheduler(nightly);
                },
                ensureUpstream: async (e) => {
                    ensured.push(e.name);
                    return 1;
                },
                onEvent: (event) => events.push(event),
            }),
        );

        await runtime.warmScheduledProjects();

        expect(ensured).toEqual(['scheduled']);
        expect(loaded).not.toContain('/tmp/remote');
        expect(events.map((event) => event.kind)).toEqual(['upstream.warm']);
        expect(events[0]).toMatchObject({
            outcome: 'ok',
            name: 'scheduled',
            prefix: '/scheduled',
            ms: expect.any(Number),
        });
    });

    it('is a no-op without a project-config loader', async () => {
        let listed = 0;
        const runtime = createGatewayRuntime(
            deps({
                listProjects: async () => {
                    listed++;
                    return [];
                },
                ensureUpstream: async () => 1,
            }),
        );

        await runtime.warmScheduledProjects();

        expect(listed).toBe(0);
    });

    it('shares the in-flight start with a request that arrives mid-warm', async () => {
        const upstream = startUpstream('alpha');
        shutdown.push(() => upstream.server.stop(true));
        let starts = 0;
        let release: (port: number) => void = () => {};
        const runtime = createGatewayRuntime(
            deps({
                listProjects: async () => [entry('alpha', '/tmp/alpha')],
                loadProjectConfig: async () => withScheduler(nightly),
                ensureUpstream: async () => {
                    starts++;
                    return new Promise<number>((resolve) => {
                        release = resolve;
                    });
                },
            }),
        );

        const warming = runtime.warmScheduledProjects();
        const response = runtime.fetch(
            new Request('http://gw.test/alpha/api/health', {
                headers: { authorization: `Bearer ${TEST_GATEWAY_API_TOKEN}` },
            }),
        );
        await Bun.sleep(20);
        expect(starts).toBe(1);
        release(upstream.port);

        expect((await response).status).toBe(200);
        await warming;
        expect(starts).toBe(1);
    });

    it('isolates a failing start: one failed upstream.warm, its neighbour still warmed, no rejection', async () => {
        const events: GatewayEvent[] = [];
        const runtime = createGatewayRuntime(
            deps({
                listProjects: async () => [entry('alpha', '/tmp/alpha'), entry('beta', '/tmp/beta')],
                loadProjectConfig: async () => withScheduler(nightly),
                ensureUpstream: async (e) => {
                    if (e.name === 'alpha') throw new Error('spawn refused by the owner claim');
                    return 1;
                },
                onEvent: (event) => events.push(event),
            }),
        );

        await expect(runtime.warmScheduledProjects()).resolves.toBeUndefined();

        expect(events).toHaveLength(2);
        expect(events.find((event) => event.name === 'alpha')).toMatchObject({
            kind: 'upstream.warm',
            outcome: 'failed',
            prefix: '/alpha',
            reason: 'spawn refused by the owner claim',
            ms: expect.any(Number),
        });
        expect(events.find((event) => event.name === 'beta')).toMatchObject({
            kind: 'upstream.warm',
            outcome: 'ok',
            prefix: '/beta',
        });
    });

    it('isolates a failing config load the same way', async () => {
        const events: GatewayEvent[] = [];
        const runtime = createGatewayRuntime(
            deps({
                listProjects: async () => [entry('alpha', '/tmp/alpha'), entry('beta', '/tmp/beta')],
                loadProjectConfig: async (path) => {
                    if (path === '/tmp/alpha') throw new Error('Invalid YAML at line 3');
                    return withScheduler(nightly);
                },
                ensureUpstream: async () => 1,
                onEvent: (event) => events.push(event),
            }),
        );

        await expect(runtime.warmScheduledProjects()).resolves.toBeUndefined();

        expect(events.find((event) => event.name === 'alpha')).toMatchObject({
            outcome: 'failed',
            reason: 'Invalid YAML at line 3',
        });
        expect(events.find((event) => event.name === 'beta')).toMatchObject({ outcome: 'ok' });
    });

    it('reports a failed registry read as one nameless failed upstream.warm and still resolves', async () => {
        let ensured = 0;
        const events: GatewayEvent[] = [];
        const runtime = createGatewayRuntime(
            deps({
                listProjects: async () => {
                    throw new Error('Failed to acquire lock for project registry');
                },
                loadProjectConfig: async () => null,
                ensureUpstream: async () => {
                    ensured++;
                    return 1;
                },
                onEvent: (event) => events.push(event),
            }),
        );

        await expect(runtime.warmScheduledProjects()).resolves.toBeUndefined();

        expect(ensured).toBe(0);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            kind: 'upstream.warm',
            outcome: 'failed',
            reason: 'Failed to acquire lock for project registry',
        });
        expect(events[0]?.name).toBeUndefined();
        expect(events[0]?.prefix).toBeUndefined();
    });

    it('bounds how many serves it starts at once', async () => {
        let inFlight = 0;
        let peak = 0;
        const runtime = createGatewayRuntime(
            deps({
                listProjects: async () => Array.from({ length: 9 }, (_, i) => entry(`p${i}`, `/tmp/p${i}`)),
                loadProjectConfig: async () => withScheduler(nightly),
                ensureUpstream: async () => {
                    inFlight++;
                    peak = Math.max(peak, inFlight);
                    await Bun.sleep(5);
                    inFlight--;
                    return 1;
                },
            }),
        );

        await runtime.warmScheduledProjects();

        // Parallel, but never one spawn per project at once.
        expect(peak).toBeGreaterThan(1);
        expect(peak).toBeLessThanOrEqual(4);
    });

    it('createGatewayHandler stays pure: constructing one never warms', async () => {
        let listed = 0;
        let ensured = 0;
        createGatewayHandler(
            deps({
                listProjects: async () => {
                    listed++;
                    return [entry('alpha', '/tmp/alpha')];
                },
                loadProjectConfig: async () => withScheduler(nightly),
                ensureUpstream: async () => {
                    ensured++;
                    return 1;
                },
            }),
        );

        await Bun.sleep(20);

        expect([listed, ensured]).toEqual([0, 0]);
    });
});

describe('allocatePort reserved ports (K4 R3)', () => {
    it('never hands out the reserved gateway port', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-gateway-port-'));
        const file = join(dir, 'projects.json');
        setEnvVar('SPUR_PROJECTS_FILE', file);
        setPortProbeForTests(async (port: number) => (port === 3000 || port === 3001 ? 'available' : 'in-use'));
        try {
            const registry = new ProjectRegistry(file);
            expect(await registry.allocatePort(undefined, new Set([3000]))).toBe(3001);
        } finally {
            removeEnvVar('SPUR_PROJECTS_FILE');
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('isGatewayAnswering (K4 R7)', () => {
    // Bind `localhost`, the name the probe dials: an IPv4-only server reads as down on a host
    // whose `localhost` resolves to `::1` first (the CI runner that failed on 2026-12-10).
    it('is true only for a real gateway health answer', async () => {
        const servers: Array<ReturnType<typeof Bun.serve>> = [];
        const serve = (handler: () => Response): number => {
            const server = Bun.serve({ hostname: 'localhost', port: 0, fetch: handler });
            servers.push(server);
            return server.port ?? 0;
        };
        try {
            expect(await isGatewayAnswering(serve(() => Response.json({ ok: true, gateway: true })))).toBe(true);
            expect(await isGatewayAnswering(serve(() => Response.json({ ok: true })))).toBe(false);
            expect(await isGatewayAnswering(serve(() => new Response('nope', { status: 500 })))).toBe(false);
            // Nothing listening: the probe answers false and never throws.
            const closed = Bun.serve({ hostname: 'localhost', port: 0, fetch: () => new Response('') });
            const closedPort = closed.port ?? 0;
            closed.stop(true);
            expect(await isGatewayAnswering(closedPort)).toBe(false);
        } finally {
            for (const server of servers) server.stop(true);
        }
    });

    it('still reports a live gateway whose health answer is slowed by a loaded host', async () => {
        // A loaded host delayed a live gateway's health answer past a 200 ms probe, so `spur mcp
        // --gateway` refused a gateway that had just served a request (apps/cli/tests/commands/mcp-gateway.test.ts).
        const slow = Bun.serve({
            hostname: 'localhost',
            port: 0,
            fetch: async () => {
                await Bun.sleep(500);
                return Response.json({ ok: true, gateway: true });
            },
        });
        try {
            expect(await isGatewayAnswering(slow.port ?? 0)).toBe(true);
        } finally {
            slow.stop(true);
        }
    });
});
