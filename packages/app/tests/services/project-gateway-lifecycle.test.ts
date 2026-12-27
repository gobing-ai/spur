import { afterEach, describe, expect, it } from 'bun:test';
import { type ProjectEntry, projectEntrySchema } from '@gobing-ai/spur-config/loader';
import { createGatewayHandler, type GatewayDeps } from '../../src/services/project-gateway';
import { setPortProbeForTests } from '../../src/services/project-registry';

// K47 / 1571: the gateway home reports liveness (not registry state) and drives each local project's
// lifecycle through guarded endpoints that reuse the same start/stop services as the CLI.

function entry(name: string, path: string, extra: Partial<ProjectEntry> = {}): ProjectEntry {
    return projectEntrySchema.parse({ name, path, ...extra });
}

const OPERATOR_TOKEN = 'synthetic-lifecycle-operator-token';

function post(path: string, body: unknown): Request {
    return new Request(`http://localhost:3000${path}`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            origin: 'http://localhost:3000',
            authorization: `Bearer ${OPERATOR_TOKEN}`,
        },
        body: typeof body === 'string' ? body : JSON.stringify(body),
    });
}

function get(path: string): Request {
    return new Request(`http://localhost:3000${path}`, {
        headers: { origin: 'http://localhost:3000', authorization: `Bearer ${OPERATOR_TOKEN}` },
    });
}

interface Harness {
    handler: (req: Request) => Promise<Response>;
    starts: ProjectEntry[];
    stops: ProjectEntry[];
}

function harness(
    projects: ProjectEntry[],
    overrides: Partial<GatewayDeps> & { stopReasons?: Record<string, string> } = {},
): Harness {
    const starts: ProjectEntry[] = [];
    const stops: ProjectEntry[] = [];
    const { stopReasons, ...deps } = overrides;
    const handler = createGatewayHandler({
        port: 3000,
        tokenEnv: 'OP',
        env: { OP: OPERATOR_TOKEN },
        remoteAddress: () => '127.0.0.1',
        bindHost: 'localhost',
        listProjects: async () => projects,
        ensureUpstream: async (target) => {
            starts.push(target);
            return 4001;
        },
        stopProject: async (target) => {
            stops.push(target);
            const reason = stopReasons?.[target.name];
            return reason === undefined ? { stopped: true } : { stopped: false, reason };
        },
        removeProject: async () => true,
        ...deps,
    } as GatewayDeps);
    return { handler, starts, stops };
}

describe('gateway liveness and project lifecycle (K47 R11/R13)', () => {
    afterEach(() => {
        setPortProbeForTests(undefined);
    });

    it('reports running from a loopback probe, not from a registry port', async () => {
        setPortProbeForTests(async (port) => (port === 3601 ? 'in-use' : 'available'));
        const live = entry('live', '/srv/live', { port: 3601 });
        const stale = entry('stale', '/srv/stale', { port: 3602 });
        const { handler } = harness([live, stale]);

        const body = (await (await handler(get('/api/health'))).json()) as {
            projects: Array<{ name: string; running: boolean }>;
        };
        expect(body.projects.map((p) => `${p.name}:${p.running}`)).toEqual(['live:true', 'stale:false']);

        const htmlRes = await handler(get('/'));
        expect(htmlRes.headers.get('cache-control')).toBe('no-store');
        const html = await htmlRes.text();
        expect(html).toContain('data-state="running"');
        expect(html).toContain('data-state="stopped"');
    });

    it('surfaces derived prefix collisions on GET / and sets Cache-Control: no-store', async () => {
        const first = entry('my-app', '/srv/first', { port: 0 });
        const second = entry('my_app', '/srv/second', { port: 0 });
        const { handler } = harness([first, second]);

        const res = await handler(get('/'));
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('no-store');
        const html = await res.text();
        expect(html).toContain('data-collision-banner');
        expect(html).toContain('my-app');
        expect(html).toContain('my_app');
        expect(html).toContain('/my-app');
    });

    it('refuses non-POST, bad bodies, unknown and remote entries with actionable statuses', async () => {
        const local = entry('local', '/srv/local', { port: 0 });
        const remote = entry('box', '/srv/box', { host: '192.168.1.50', port: 4000 });
        const { handler, starts, stops } = harness([local, remote]);

        expect((await handler(get('/api/projects/start'))).status).toBe(405);
        expect((await handler(post('/api/projects/start', '{not json'))).status).toBe(400);
        expect((await handler(post('/api/projects/start', { host: 'localhost' }))).status).toBe(400);

        const unknown = await handler(post('/api/projects/start', { path: '/srv/nope' }));
        expect(unknown.status).toBe(404);

        const remoteRes = await handler(post('/api/projects/start', { path: '/srv/box' }));
        expect(remoteRes.status).toBe(409);
        expect(((await remoteRes.json()) as { error: string }).error).toContain('local');

        expect(starts).toHaveLength(0);
        expect(stops).toHaveLength(0);
    });

    it('refuses a cross-origin lifecycle POST through the edge guard before any stop (R13)', async () => {
        const local = entry('local', '/srv/local', { port: 3605 });
        const { handler, stops } = harness([local], { edge: { bindHost: '127.0.0.1', allowedHosts: [] } });
        const res = await handler(
            new Request('http://localhost:3000/api/projects/stop', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://evil.test' },
                body: JSON.stringify({ path: '/srv/local' }),
            }),
        );
        expect(res.status).toBe(403);
        expect(stops).toHaveLength(0);
    });

    it('starts a stopped local project and returns its port', async () => {
        const local = entry('local', '/srv/local', { port: 0 });
        const { handler, starts } = harness([local]);
        const res = await handler(post('/api/projects/start', { path: '/srv/local' }));
        expect(res.status).toBe(200);
        expect((await res.json()) as { ok: boolean; port: number }).toEqual({ ok: true, port: 4001 });
        expect(starts.map((e) => e.name)).toEqual(['local']);
    });

    it('answers 501 for stop/restart when the stop dependency is absent', async () => {
        const local = entry('local', '/srv/local', { port: 3603 });
        const { handler } = harness([local], { stopProject: undefined });
        expect((await handler(post('/api/projects/stop', { path: '/srv/local' }))).status).toBe(501);
        expect((await handler(post('/api/projects/restart', { path: '/srv/local' }))).status).toBe(501);
    });

    it('stops a local project, and reports a refused stop as 409 with the service reason', async () => {
        const good = entry('good', '/srv/good', { port: 3604 });
        const refused = entry('refused', '/srv/refused', { port: 3605 });
        const { handler, stops } = harness([good, refused], {
            stopReasons: { refused: 'Refused to stop project "refused" on port 3605: listener is not a Spur server' },
        });

        const okRes = await handler(post('/api/projects/stop', { path: '/srv/good' }));
        expect(okRes.status).toBe(200);
        expect((await okRes.json()) as { ok: boolean }).toEqual({ ok: true });

        const refusedRes = await handler(post('/api/projects/stop', { path: '/srv/refused' }));
        expect(refusedRes.status).toBe(409);
        expect(((await refusedRes.json()) as { error: string }).error).toContain('not a Spur server');
        expect(stops.map((e) => e.name)).toEqual(['good', 'refused']);
    });

    it('restarts as stop-then-start and aborts when the stop is refused', async () => {
        const good = entry('good', '/srv/good', { port: 3606 });
        const refused = entry('refused', '/srv/refused', { port: 3607 });
        const { handler, starts, stops } = harness([good, refused], {
            stopReasons: { refused: 'Refused to stop project "refused": foreign listener' },
        });

        const okRes = await handler(post('/api/projects/restart', { path: '/srv/good' }));
        expect(okRes.status).toBe(200);
        expect((await okRes.json()) as { ok: boolean; port: number }).toEqual({ ok: true, port: 4001 });
        expect(stops.map((e) => e.name)).toEqual(['good']);
        expect(starts.map((e) => e.name)).toEqual(['good']);

        const refusedRes = await handler(post('/api/projects/restart', { path: '/srv/refused' }));
        expect(refusedRes.status).toBe(409);
        expect(starts.map((e) => e.name)).toEqual(['good']);
    });

    it('coalesces a click with an in-flight proxy start onto one ensureUpstream call', async () => {
        setPortProbeForTests(async (port) => (port === 3608 ? 'in-use' : 'available'));
        const local = entry('local', '/srv/local', { port: 0 });
        let resolveStart: ((port: number) => void) | undefined;
        let calls = 0;
        const handler = createGatewayHandler({
            port: 3000,
            tokenEnv: 'OP',
            env: { OP: OPERATOR_TOKEN },
            remoteAddress: () => '127.0.0.1',
            bindHost: 'localhost',
            listProjects: async () => [local],
            ensureUpstream: () => {
                calls += 1;
                // `/srv/local` has no serve answering, so the proxy path fails after the start resolves.
                return new Promise<number>((resolve) => {
                    resolveStart = resolve;
                });
            },
            removeProject: async () => true,
        });

        // The proxied request stays pending (nothing answers on the port yet); the click must join it.
        const proxied = handler(get('/local/board')).catch(() => new Response(null, { status: 502 }));
        await Bun.sleep(0);
        const clicked = handler(post('/api/projects/start', { path: '/srv/local' }));
        await Bun.sleep(0);
        expect(calls).toBe(1);
        resolveStart?.(3608);
        expect(((await (await clicked).json()) as { port: number }).port).toBe(3608);
        // The proxied request keeps dialling a port nothing answers on; it is not this test's subject.
        void proxied;
        expect(calls).toBe(1);
    });
});
