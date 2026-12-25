import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { issueBoardSession } from '../../src/services/board-session';
import { issueCaller } from '../../src/services/caller-registry';
import { ensureLocalToken } from '../../src/services/local-token';
import { createGatewayHandler, type GatewayDeps } from '../../src/services/project-gateway';
import { resetSessionSignInRateLimiterForTests } from '../../src/services/session-rate-limit';

interface Fixture {
    root: string;
    entry: { name: string; path: string; host: string; port: number; prefix: string };
    env: Record<string, string>;
    localToken: string;
    registryPath: string;
    projectsFile: string;
}

function fixture(): Fixture {
    resetSessionSignInRateLimiterForTests();
    const root = mkdtempSync(join(tmpdir(), 'spur-gateway-session-'));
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
    upstream: Array<{ target: string; method: string; headers: Headers }>;
    counts: { ensure: number };
}

function harness(
    f: Fixture,
    options: {
        remoteAddress?: string;
        bindHost?: string;
        upstreamResponse?: () => Response;
    } = {},
): Harness {
    const upstream: Harness['upstream'] = [];
    const counts = { ensure: 0 };
    const deps: GatewayDeps = {
        port: 3000,
        listProjects: async () => [f.entry as never],
        ensureUpstream: async () => {
            counts.ensure += 1;
            return 4001;
        },
        fetchUpstream: (async (input: unknown, init?: RequestInit) => {
            upstream.push({
                target: String(input),
                method: init?.method ?? 'GET',
                headers: new Headers(init?.headers),
            });
            return options.upstreamResponse?.() ?? Response.json({ ok: true });
        }) as unknown as typeof fetch,
        env: f.env,
        tokenEnv: 'OP',
        localApi: 'require',
        bindHost: options.bindHost ?? 'localhost',
        remoteAddress: () => options.remoteAddress ?? '127.0.0.1',
    };
    return { handler: createGatewayHandler(deps), upstream, counts };
}

function sessionCookie(f: Fixture, token: string, options: { targetProject?: string } = {}): string {
    const issued = issueBoardSession({
        token,
        local: true,
        env: f.env,
        tokenEnv: 'OP',
        ...(options.targetProject === undefined ? {} : { targetProject: options.targetProject }),
    });
    if (issued === null) throw new Error('fixture session did not issue');
    return `spur_board_session=${issued.value}`;
}

describe('gateway Board session routes (G93 1706 R1/R2/R4)', () => {
    test('prefixed sign-in proxies without a bearer, refuses cross-site writes, and preserves Set-Cookie', async () => {
        const f = fixture();
        const h = harness(f, {
            upstreamResponse: () =>
                new Response(null, {
                    status: 204,
                    headers: {
                        'set-cookie': 'spur_board_session=abc; Path=/; Max-Age=43200; HttpOnly; SameSite=Strict',
                    },
                }),
            remoteAddress: '127.0.0.2',
        });
        const signIn = await h.handler(
            new Request('http://localhost:3000/alpha/api/session', {
                method: 'POST',
                headers: {
                    host: 'localhost:3000',
                    origin: 'http://localhost:3000',
                    'content-type': 'application/json',
                    cookie: 'existing=1',
                },
                body: JSON.stringify({ token: 'credential' }),
            }),
        );
        expect(signIn.status).toBe(204);
        expect(signIn.headers.get('set-cookie')).toContain('spur_board_session=abc');
        expect(h.upstream).toHaveLength(1);
        expect(h.upstream[0]?.target).toBe('http://127.0.0.1:4001/api/session');
        expect(h.upstream[0]?.headers.get('cookie')).toBe('existing=1');
        expect(h.upstream[0]?.headers.get('authorization')).toBeNull();

        const crossSite = await h.handler(
            new Request('http://localhost:3000/alpha/api/session', {
                method: 'POST',
                headers: {
                    host: 'localhost:3000',
                    origin: 'https://evil.test',
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ token: 'credential' }),
            }),
        );
        expect(crossSite.status).toBe(403);
        expect(h.upstream).toHaveLength(1);
    });

    test('https-origin session sign-in forwards x-forwarded-proto https upstream', async () => {
        const f = fixture();
        const h = harness(f, { remoteAddress: '203.0.113.7' });
        const response = await h.handler(
            new Request('http://localhost:3000/alpha/api/session', {
                method: 'POST',
                headers: {
                    host: 'localhost:3000',
                    origin: 'https://localhost:3000',
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ token: f.env.OP }),
            }),
        );
        expect(response.status).toBe(200);
        expect(h.upstream[0]?.headers.get('x-forwarded-proto')).toBe('https');
    });

    test('prefixed API accepts a valid session cookie and refuses invalid or out-of-scope sessions', async () => {
        const f = fixture();
        const h = harness(f, { remoteAddress: '127.0.0.1' });
        const allowed = await h.handler(
            new Request('http://localhost:3000/alpha/api/tasks', {
                headers: {
                    host: 'localhost:3000',
                    cookie: sessionCookie(f, f.env.OP as string, { targetProject: f.root }),
                },
            }),
        );
        expect(allowed.status).toBe(200);
        expect(h.upstream).toHaveLength(1);
        expect(h.upstream[0]?.target).toBe('http://127.0.0.1:4001/api/tasks');

        const tampered = await h.handler(
            new Request('http://localhost:3000/alpha/api/tasks', {
                headers: { host: 'localhost:3000', cookie: 'spur_board_session=bad.value' },
            }),
        );
        expect(tampered.status).toBe(401);
        expect(h.upstream).toHaveLength(1);

        const caller = issueWithRegisteredProject(f, () =>
            issueCaller({
                callerId: 'api-limited',
                scopes: ['api'],
                projects: [f.root],
                registryPath: f.registryPath,
                expiresAt: '2999-01-01T00:00:00.000Z',
            }),
        );
        const limited = await h.handler(
            new Request('http://localhost:3000/alpha/api/tasks', {
                headers: { host: 'localhost:3000', cookie: sessionCookie(f, caller.token, { targetProject: f.root }) },
            }),
        );
        expect(limited.status).toBe(200);
    });

    test('gateway root /api/session issues and clears the cookie; lifecycle routes accept it', async () => {
        const f = fixture();
        const h = harness(f, { remoteAddress: '127.0.0.1' });
        const issued = await h.handler(
            new Request('http://localhost:3000/api/session', {
                method: 'POST',
                headers: {
                    host: 'localhost:3000',
                    origin: 'http://localhost:3000',
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ token: f.env.OP }),
            }),
        );
        expect(issued.status).toBe(204);
        const setCookie = issued.headers.get('set-cookie') as string;
        expect(setCookie).toContain('spur_board_session=');
        expect(setCookie).toContain('HttpOnly');
        expect(setCookie).toContain('SameSite=Strict');
        const cookie = setCookie.split(';')[0] as string;

        const lifecycle = await h.handler(
            new Request('http://localhost:3000/api/projects/start', {
                method: 'POST',
                headers: { host: 'localhost:3000', cookie, 'content-type': 'application/json' },
                body: JSON.stringify({ path: f.root }),
            }),
        );
        expect(lifecycle.status).toBe(200);
        expect(h.counts.ensure).toBe(1);

        const anonymous = await h.handler(
            new Request('http://localhost:3000/api/projects/start', {
                method: 'POST',
                headers: { host: 'localhost:3000', 'content-type': 'application/json' },
                body: JSON.stringify({ path: f.root }),
            }),
        );
        expect(anonymous.status).toBe(401);

        const cleared = await h.handler(
            new Request('http://localhost:3000/api/session', {
                method: 'DELETE',
                headers: { host: 'localhost:3000', origin: 'http://localhost:3000' },
            }),
        );
        expect(cleared.status).toBe(204);
        expect(cleared.headers.get('set-cookie')).toContain('Max-Age=0');
    });

    test('failed prefixed sign-ins are throttled by the gateway peer with a generic error', async () => {
        const f = fixture();
        const h = harness(f, {
            remoteAddress: '203.0.113.50',
            upstreamResponse: () =>
                Response.json({ error: { code: 'UNAUTHENTICATED', message: 'sign-in failed' } }, { status: 401 }),
        });
        const responses: Response[] = [];
        for (let attempt = 0; attempt < 6; attempt += 1) {
            responses.push(
                await h.handler(
                    new Request('http://localhost:3000/alpha/api/session', {
                        method: 'POST',
                        headers: { host: 'localhost:3000', 'content-type': 'application/json' },
                        body: JSON.stringify({ token: 'wrong' }),
                    }),
                ),
            );
        }
        expect(responses.slice(0, 5).map((response) => response.status)).toEqual([401, 401, 401, 401, 401]);
        expect(responses[5]?.status).toBe(429);
        expect(await responses[5]?.json()).toEqual({
            error: { code: 'RATE_LIMITED', message: 'sign-in temporarily unavailable' },
        });
        expect(h.upstream).toHaveLength(5);
    });
});
