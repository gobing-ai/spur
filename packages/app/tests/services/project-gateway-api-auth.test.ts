import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { resetLocalApiDeprecationLedgerForTests } from '../../src/services/api-auth';
import { issueCaller } from '../../src/services/caller-registry';
import { ensureLocalToken } from '../../src/services/local-token';
import { createGatewayHandler, type GatewayDeps, type GatewayEvent } from '../../src/services/project-gateway';

interface Fixture {
    root: string;
    entry: { name: string; path: string; host: string; port: number; prefix: string };
    env: Record<string, string>;
    localToken: string;
    registryPath: string;
    projectsFile: string;
}

function fixture(): Fixture {
    resetLocalApiDeprecationLedgerForTests();
    const root = mkdtempSync(join(tmpdir(), 'spur-gateway-api-auth-'));
    const home = join(root, 'home');
    mkdirSync(home, { recursive: true });
    const localToken = ensureLocalToken({ HOME: home });
    const registryPath = join(root, 'callers.json');
    const projectsFile = join(root, 'projects.json');
    writeFileSync(
        projectsFile,
        JSON.stringify({
            schema_version: 1,
            projects: [{ name: 'alpha', path: root, host: 'localhost', port: 4001, prefix: '/alpha' }],
        }),
    );
    return {
        root,
        entry: { name: 'alpha', path: root, host: 'localhost', port: 4001, prefix: '/alpha' },
        localToken,
        registryPath,
        projectsFile,
        env: {
            HOME: home,
            SPUR_CALLERS_FILE: registryPath,
            SPUR_PROJECTS_FILE: projectsFile,
            SPUR_AUTH_TOKEN_ENV: 'OP',
            OP: 'gateway-operator-token',
        },
    };
}

function issueWithRegisteredProject<T>(f: Fixture, fn: () => T): T {
    const previous = getEnvVar('SPUR_PROJECTS_FILE');
    setEnvVar('SPUR_PROJECTS_FILE', f.projectsFile);
    try {
        return fn();
    } finally {
        if (previous === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
        else setEnvVar('SPUR_PROJECTS_FILE', previous);
    }
}

interface Harness {
    handler: (req: Request) => Promise<Response>;
    events: GatewayEvent[];
    upstream: Array<{ target: string; headers: Headers }>;
    counts: { ensure: number; stop: number; remove: number };
}

function harness(
    f: Fixture,
    options: {
        localApi?: 'warn' | 'require';
        remoteAddress?: string | undefined;
        bindHost?: string;
    } = {},
): Harness {
    const events: GatewayEvent[] = [];
    const upstream: Array<{ target: string; headers: Headers }> = [];
    const counts = { ensure: 0, stop: 0, remove: 0 };
    const deps: GatewayDeps = {
        port: 3000,
        listProjects: async () => [f.entry as never],
        ensureUpstream: async () => {
            counts.ensure += 1;
            return 4001;
        },
        stopProject: async () => {
            counts.stop += 1;
            return { stopped: true };
        },
        removeProject: async () => {
            counts.remove += 1;
            return true;
        },
        fetchUpstream: (async (input: unknown, init?: RequestInit) => {
            upstream.push({ target: String(input), headers: new Headers(init?.headers) });
            return Response.json({ ok: true });
        }) as unknown as typeof fetch,
        onEvent: (event) => events.push(event),
        env: f.env,
        tokenEnv: 'OP',
        ...(options.localApi === undefined ? {} : { localApi: options.localApi }),
        bindHost: options.bindHost ?? 'localhost',
        ...('remoteAddress' in options ? { remoteAddress: () => options.remoteAddress as string | undefined } : {}),
    };
    return { handler: createGatewayHandler(deps), events, upstream, counts };
}

function request(
    path: string,
    options: {
        method?: string;
        host?: string;
        headers?: Record<string, string>;
        bodyPath?: string;
    } = {},
): Request {
    const method = options.method ?? (path.includes('/projects/') ? 'POST' : 'GET');
    const headers = new Headers({ host: options.host ?? 'localhost:3000', ...options.headers });
    if (method === 'POST' && !headers.has('content-type')) headers.set('content-type', 'application/json');
    if (method === 'POST') {
        return new Request(`http://localhost:3000${path}`, {
            method,
            headers,
            body: JSON.stringify({ path: options.bodyPath ?? '/' }),
        });
    }
    return new Request(`http://localhost:3000${path}`, { headers });
}

describe('gateway API authorization (G93 1705 R1/R2/R4/R6)', () => {
    test('external and missing-provenance callers are refused before lifecycle handlers or warming', async () => {
        const f = fixture();
        for (const [label, options, headers] of [
            ['external socket', { remoteAddress: '203.0.113.9' }, {}],
            ['missing socket provenance', {}, {}],
            ['tunnel forwarding header', { remoteAddress: '127.0.0.1' }, { 'x-forwarded-for': '203.0.113.9' }],
            ['external Host', { remoteAddress: '127.0.0.1' }, { host: 'board.example.com' }],
            ['non-loopback listener', { remoteAddress: '127.0.0.1', bindHost: '0.0.0.0' }, {}],
        ] as const) {
            resetLocalApiDeprecationLedgerForTests();
            const h = harness(f, options as never);
            for (const path of [
                '/api/projects/start',
                '/api/projects/stop',
                '/api/projects/restart',
                '/api/projects/remove',
                '/alpha/api/tasks',
            ]) {
                const res = await h.handler(request(path, { headers: { ...headers } }));
                expect([label, path, res.status]).toEqual([label, path, 401]);
            }
            expect(h.counts).toEqual({ ensure: 0, stop: 0, remove: 0 });
            expect(h.upstream).toHaveLength(0);
            expect(h.events.filter((event) => event.kind === 'guard.deprecated')).toHaveLength(0);
        }
    });

    test('public gateway health reserves the bare liveness view; a credential gets detail', async () => {
        const f = fixture();
        let listed = 0;
        const handler = createGatewayHandler({
            port: 3000,
            listProjects: async () => {
                listed += 1;
                return [f.entry as never];
            },
            ensureUpstream: async () => 4001,
            env: f.env,
            tokenEnv: 'OP',
            bindHost: 'localhost',
            remoteAddress: () => '203.0.113.9',
        });
        const live = await handler(request('/api/health', { headers: { host: 'localhost:3000' } }));
        expect(live.status).toBe(200);
        const liveBody = (await live.json()) as Record<string, unknown>;
        expect(liveBody).toEqual({ ok: true, gateway: true, port: 3000 });
        expect(listed).toBe(0);

        const invalid = await handler(request('/api/health', { headers: { authorization: 'Bearer not-valid' } }));
        expect((await invalid.json()) as Record<string, unknown>).toEqual({ ok: true, gateway: true, port: 3000 });

        const detail = await handler(
            request('/api/health', { headers: { authorization: 'Bearer gateway-operator-token' } }),
        );
        const detailBody = (await detail.json()) as {
            projects: Array<{ name: string }>;
            counters: { requests: number };
        };
        expect(detailBody.projects.map((project) => project.name)).toEqual(['alpha']);
        expect(typeof detailBody.counters.requests).toBe('number');
    });

    test('local warn allows uncredentialed calls with one deprecation per client+route and a clean loopback hop', async () => {
        const f = fixture();
        const h = harness(f, { localApi: 'warn', remoteAddress: '127.0.0.1' });
        const first = await h.handler(request('/alpha/api/tasks'));
        expect(first.status).toBe(200);
        expect(h.upstream).toHaveLength(1);
        const forwarded = h.upstream[0]?.headers;
        expect(forwarded?.get('x-forwarded-host')).toBeNull();
        expect(forwarded?.get('x-forwarded-prefix')).toBeNull();
        expect(forwarded?.get('authorization')).toBeNull();
        expect(forwarded?.get('host')).toBe('127.0.0.1:4001');
        expect(h.events.filter((event) => event.kind === 'guard.deprecated')).toHaveLength(1);
        expect(h.events.find((event) => event.kind === 'guard.deprecated')).toMatchObject({
            path: '/alpha/api/tasks',
            reason: 'unauthenticated-local-api',
        });

        await h.handler(request('/alpha/api/tasks'));
        expect(h.events.filter((event) => event.kind === 'guard.deprecated')).toHaveLength(1);

        await h.handler(request('/alpha/api/events'));
        expect(h.events.filter((event) => event.kind === 'guard.deprecated')).toHaveLength(2);

        // Invalid credentials and external/tunnel-shaped omissions never pass under warn.
        const warningsBeforeInvalid = h.events.filter((event) => event.kind === 'guard.deprecated').length;
        expect(
            (await h.handler(request('/alpha/api/tasks', { headers: { authorization: 'Bearer bad-token' } }))).status,
        ).toBe(401);
        expect(
            (await h.handler(request('/alpha/api/tasks', { headers: { 'x-forwarded-for': '203.0.113.9' } }))).status,
        ).toBe(401);
        expect((await h.handler(request('/alpha/api/tasks', { host: 'board.example.com' }))).status).toBe(401);
        expect(h.events.filter((event) => event.kind === 'guard.deprecated')).toHaveLength(warningsBeforeInvalid);

        const beforeLifecycle = h.counts.ensure;
        const lifecycle = await h.handler(request('/api/projects/start', { bodyPath: f.root }));
        expect(lifecycle.status).toBe(200);
        expect(h.counts.ensure).toBe(beforeLifecycle + 1);
    });

    test('omitted localApi defaults to require for root controls and prefixed project API', async () => {
        const f = fixture();
        const h = harness(f, { remoteAddress: '127.0.0.1' });
        expect((await h.handler(request('/api/projects/start'))).status).toBe(401);
        expect((await h.handler(request('/alpha/api/tasks'))).status).toBe(401);
        expect(
            (await h.handler(request('/alpha/api/tasks', { headers: { authorization: 'Bearer bad-token' } }))).status,
        ).toBe(401);
        expect(h.counts).toEqual({ ensure: 0, stop: 0, remove: 0 });
        expect(h.upstream).toHaveLength(0);
        expect(h.events.filter((event) => event.kind === 'guard.deprecated')).toHaveLength(0);
        const allowed = await h.handler(
            request('/alpha/api/tasks', { headers: { authorization: `Bearer ${f.localToken}` } }),
        );
        expect(allowed.status).toBe(200);
    });

    test('local require refuses uncredentialed calls; machine-local token is accepted locally only', async () => {
        const f = fixture();
        const h = harness(f, { localApi: 'require', remoteAddress: '127.0.0.1' });
        expect((await h.handler(request('/alpha/api/tasks'))).status).toBe(401);
        expect(h.counts.ensure).toBe(0);
        expect((await h.handler(request('/api/projects/start'))).status).toBe(401);
        expect(h.counts.ensure).toBe(0);

        const local = await h.handler(
            request('/api/projects/start', {
                bodyPath: f.root,
                headers: { authorization: `Bearer ${f.localToken}` },
            }),
        );
        expect(local.status).toBe(200);
        expect(h.counts.ensure).toBe(1);

        const external = harness(f, { localApi: 'warn', remoteAddress: '203.0.113.9' });
        expect(
            (
                await external.handler(
                    request('/api/projects/start', { headers: { authorization: `Bearer ${f.localToken}` } }),
                )
            ).status,
        ).toBe(401);
        expect(
            (
                await external.handler(
                    request('/alpha/api/tasks', { headers: { authorization: `Bearer ${f.localToken}` } }),
                )
            ).status,
        ).toBe(401);
        expect(external.counts.ensure).toBe(0);
    });

    test('external authenticated traffic preserves provenance and bearer; no local token is minted', async () => {
        const f = fixture();
        const h = harness(f, { localApi: 'warn', remoteAddress: '203.0.113.9' });
        const res = await h.handler(
            request('/alpha/api/tasks', {
                host: 'board.example.com',
                headers: { authorization: 'Bearer gateway-operator-token' },
            }),
        );
        expect(res.status).toBe(200);
        const forwarded = h.upstream[0]?.headers;
        expect(forwarded?.get('authorization')).toBe('Bearer gateway-operator-token');
        expect(forwarded?.get('x-forwarded-host')).toBe('board.example.com');
        expect(forwarded?.get('x-forwarded-prefix')).toBe('/alpha');
        expect(forwarded?.get('authorization')).not.toBe(`Bearer ${f.localToken}`);
    });

    test('api-scoped caller credentials honor project limits on routes and lifecycle controls', async () => {
        const f = fixture();
        const caller = issueWithRegisteredProject(f, () =>
            issueCaller({
                callerId: 'alpha-api',
                scopes: ['api'],
                projects: [f.root],
                registryPath: f.registryPath,
                expiresAt: '2999-01-01T00:00:00.000Z',
            }),
        );
        const noScope = issueCaller({
            callerId: 'plain',
            scopes: ['mcp:read'],
            registryPath: f.registryPath,
            expiresAt: '2999-01-01T00:00:00.000Z',
        });
        const h = harness(f, { localApi: 'require', remoteAddress: '203.0.113.9' });

        expect(
            (await h.handler(request('/alpha/api/tasks', { headers: { authorization: `Bearer ${caller.token}` } })))
                .status,
        ).toBe(200);
        const beforeStart = h.counts.ensure;
        expect(
            (
                await h.handler(
                    request('/api/projects/start', {
                        bodyPath: f.root,
                        headers: { authorization: `Bearer ${caller.token}` },
                    }),
                )
            ).status,
        ).toBe(200);
        expect(h.counts.ensure).toBe(beforeStart + 1);

        expect(
            (await h.handler(request('/alpha/api/tasks', { headers: { authorization: `Bearer ${noScope.token}` } })))
                .status,
        ).toBe(403);

        const other = harness(f, { localApi: 'require', remoteAddress: '203.0.113.9' });
        const denied = await other.handler(
            request('/api/projects/remove', {
                headers: { authorization: `Bearer ${caller.token}` },
            }),
        );
        // remove's body names `/` (this harness's sentinel target); the caller is limited to f.root.
        expect(denied.status).toBe(403);
        expect(other.counts.remove).toBe(0);

        // A project-scoped caller cannot reach another registered project's prefixed API.
        const foreignEntry = { ...f.entry, name: 'beta', path: '/tmp/beta', prefix: '/beta' };
        const foreign = createGatewayHandler({
            port: 3000,
            listProjects: async () => [foreignEntry as never],
            ensureUpstream: async () => 4002,
            fetchUpstream: (async () => Response.json({ ok: true })) as unknown as typeof fetch,
            env: f.env,
            tokenEnv: 'OP',
            localApi: 'require',
            bindHost: 'localhost',
            remoteAddress: () => '203.0.113.9',
        });
        expect(
            (await foreign(request('/beta/api/tasks', { headers: { authorization: `Bearer ${caller.token}` } })))
                .status,
        ).toBe(403);

        // Root health detail for a project-limited caller lists only that caller's projects.
        const both = createGatewayHandler({
            port: 3000,
            listProjects: async () => [f.entry as never, foreignEntry as never],
            ensureUpstream: async () => 4002,
            env: f.env,
            tokenEnv: 'OP',
            localApi: 'require',
            bindHost: 'localhost',
            remoteAddress: () => '203.0.113.9',
        });
        const health = await both(request('/api/health', { headers: { authorization: `Bearer ${caller.token}` } }));
        expect(((await health.json()) as { projects: Array<{ name: string }> }).projects.map((p) => p.name)).toEqual([
            'alpha',
        ]);
    });
});
