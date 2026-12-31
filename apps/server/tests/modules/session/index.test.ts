import { describe, expect, spyOn, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    ensureLocalToken,
    issueCaller,
    resetLocalApiDeprecationLedgerForTests,
    resetSessionSignInRateLimiterForTests,
    revokeCaller,
    rotateCaller,
} from '@gobing-ai/spur-app';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { createApp } from '../../../src/bootstrap';
import { createServerContext, type ServerContext } from '../../../src/context';
import { setSseKeepaliveIntervalMsForTests } from '../../../src/modules/sse/stream-helpers';
import { mockRuntime } from '../../middleware/helpers';

interface Fixture {
    root: string;
    home: string;
    localToken: string;
    callersFile: string;
    projectsFile: string;
    env: Record<string, string | undefined>;
}

function fixture(): Fixture {
    resetSessionSignInRateLimiterForTests();
    resetLocalApiDeprecationLedgerForTests();
    const root = mkdtempSync(join(tmpdir(), 'spur-session-1706-'));
    mkdirSync(join(root, '.spur'), { recursive: true });
    writeFileSync(join(root, '.spur', 'config.yaml'), 'name: alpha\nversion: "1.2"\n');
    const home = join(root, 'home');
    mkdirSync(home, { recursive: true });
    const localToken = ensureLocalToken({ HOME: home });
    const callersFile = join(root, 'callers.json');
    const projectsFile = join(root, 'projects.json');
    writeFileSync(
        projectsFile,
        JSON.stringify({
            schema_version: 1,
            projects: [{ name: 'alpha', path: root, host: 'localhost', port: 0, prefix: '/alpha' }],
        }),
    );
    return {
        root,
        home,
        localToken,
        callersFile,
        projectsFile,
        env: {
            HOME: home,
            SPUR_CALLERS_FILE: callersFile,
            SPUR_PROJECTS_FILE: projectsFile,
            SPUR_AUTH_TOKEN_ENV: 'OP',
            OP: 'api-operator-token',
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

function makeProjectApp(f: Fixture): {
    ctx: ServerContext;
    app: ReturnType<typeof createApp>;
} {
    const runtime = mockRuntime();
    const ctx = createServerContext(runtime, {
        cwd: f.root,
        fs: createNodeFileSystem(f.root),
        dbUrl: ':memory:',
        env: f.env,
        listenerHost: '127.0.0.1',
        spurConfig: {
            server: {
                auth: { tokenEnv: 'OP', localApi: 'require' },
            },
        } as never,
    });
    (ctx as { env?: Record<string, string | undefined> }).env = f.env;
    const app = createApp(runtime, { fs: createNodeFileSystem(f.root), ctx });
    return { ctx, app };
}

const LOOPBACK = { requestIP: () => ({ address: '127.0.0.1' }) };
const externalEnv = (address = '203.0.113.9') => ({ requestIP: () => ({ address }) });

async function exchange(
    app: ReturnType<typeof createApp>,
    token: string,
    options: {
        address?: string;
        headers?: Record<string, string>;
        env?: { requestIP: () => { address: string } };
    } = {},
): Promise<Response> {
    return app.fetch(
        new Request('http://localhost:4000/api/session', {
            method: 'POST',
            headers: {
                host: 'localhost:4000',
                origin: 'http://localhost:4000',
                'content-type': 'application/json',
                ...options.headers,
            },
            body: JSON.stringify({ token }),
        }),
        options.env ?? { requestIP: () => ({ address: options.address ?? '127.0.0.1' }) },
    );
}

function cookieFrom(response: Response): string {
    const setCookie = response.headers.get('set-cookie');
    if (setCookie === null) throw new Error('missing set-cookie');
    return setCookie.split(';')[0] as string;
}

async function getProject(
    app: ReturnType<typeof createApp>,
    cookie: string | null,
    options: {
        address?: string;
        headers?: Record<string, string>;
        env?: { requestIP: () => { address: string } };
    } = {},
): Promise<Response> {
    const headers: Record<string, string> = { host: 'localhost:4000', ...options.headers };
    if (cookie !== null) headers.cookie = cookie;
    return app.fetch(new Request('http://localhost:4000/api/project', { headers }), options.env ?? LOOPBACK);
}

describe('project server Board session exchange (G93 1706 R1–R5)', () => {
    test('operator sign-in sets the session cookie, authorizes API/stream access and sign-out clears it', async () => {
        const f = fixture();
        const { app } = makeProjectApp(f);
        expect((await getProject(app, null)).status).toBe(401);

        const signIn = await exchange(app, f.env.OP as string);
        expect(signIn.status).toBe(204);
        const setCookie = signIn.headers.get('set-cookie') as string;
        expect(setCookie).toContain('HttpOnly');
        expect(setCookie).toContain('SameSite=Strict');
        expect(setCookie).toContain('Path=/');
        expect(setCookie).toContain('Max-Age=43200');
        expect(setCookie).not.toContain('Domain=');
        expect(setCookie).not.toContain('Secure');
        const cookie = cookieFrom(signIn);

        const project = await getProject(app, cookie);
        expect(project.status).toBe(200);
        expect((await project.json()) as Record<string, unknown>).toMatchObject({
            name: expect.any(String),
            path: expect.any(String),
        });

        const secure = await exchange(app, f.env.OP as string, {
            address: '203.0.113.9',
            headers: { 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https' },
        });
        expect(secure.headers.get('set-cookie')).toContain('; Secure');

        const signOut = await app.fetch(
            new Request('http://localhost:4000/api/session', {
                method: 'DELETE',
                headers: { host: 'localhost:4000', origin: 'http://localhost:4000', cookie },
            }),
            LOOPBACK,
        );
        expect(signOut.status).toBe(204);
        expect(signOut.headers.get('set-cookie')).toContain('Max-Age=0');
    });

    test('external local-token sign-in is refused; rotated operator credential and revoked caller end access', async () => {
        const f = fixture();
        const { app } = makeProjectApp(f);
        const denied = await exchange(app, f.localToken, {
            address: '203.0.113.9',
            env: externalEnv(),
            headers: { 'x-forwarded-for': '203.0.113.9' },
        });
        expect(denied.status).toBe(401);
        expect(await denied.json()).toEqual({ error: { code: 'UNAUTHENTICATED', message: 'sign-in failed' } });

        // External operator credential is valid and produces Secure over the forwarded HTTPS scheme.
        const external = await exchange(app, f.env.OP as string, {
            env: externalEnv(),
            headers: { 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https' },
        });
        expect(external.status).toBe(204);
        expect(external.headers.get('set-cookie')).toContain('; Secure');
        const externalCookie = cookieFrom(external);
        expect(
            (
                await getProject(app, externalCookie, {
                    env: externalEnv(),
                    headers: { 'x-forwarded-for': '203.0.113.9' },
                })
            ).status,
        ).toBe(200);

        // Local-token session is local only.
        const localSession = cookieFrom(await exchange(app, f.localToken));
        expect((await getProject(app, localSession)).status).toBe(200);
        expect(
            (
                await getProject(app, localSession, {
                    env: externalEnv(),
                    headers: { 'x-forwarded-for': '203.0.113.9' },
                })
            ).status,
        ).toBe(401);

        // Operator credential rotation invalidates the existing session on the next request.
        const operatorSession = cookieFrom(await exchange(app, f.env.OP as string));
        expect((await getProject(app, operatorSession)).status).toBe(200);
        f.env.OP = 'rotated-operator-token';
        expect((await getProject(app, operatorSession)).status).toBe(401);

        // Caller rotation and revocation invalidate its session.
        f.env.OP = 'api-operator-token';
        const caller = issueWithRegisteredProject(f, () =>
            issueCaller({
                callerId: 'api-reader',
                scopes: ['api'],
                projects: [f.root],
                registryPath: f.callersFile,
                expiresAt: '2999-01-01T00:00:00.000Z',
            }),
        );
        const callerSession = cookieFrom(await exchange(app, caller.token));
        expect((await getProject(app, callerSession)).status).toBe(200);
        rotateCaller('api-reader', f.callersFile);
        expect((await getProject(app, callerSession)).status).toBe(401);

        const revoked = issueCaller({
            callerId: 'api-revoked',
            scopes: ['api'],
            registryPath: f.callersFile,
            expiresAt: '2999-01-01T00:00:00.000Z',
        });
        const revokedSession = cookieFrom(await exchange(app, revoked.token));
        expect((await getProject(app, revokedSession)).status).toBe(200);
        revokeCaller('api-revoked', f.callersFile);
        expect((await getProject(app, revokedSession)).status).toBe(401);
    });

    test('local-only operation signs in with the machine-local token and ends when it rotates', async () => {
        const f = fixture();
        delete f.env.OP;
        const { app } = makeProjectApp(f);
        const session = cookieFrom(await exchange(app, f.localToken));
        expect((await getProject(app, session)).status).toBe(200);

        chmodSync(join(f.home, '.config', 'spur', 'local-token'), 0o600);
        rmSync(join(f.home, '.config', 'spur', 'local-token'));
        expect(ensureLocalToken({ HOME: f.home })).not.toBe(f.localToken);
        expect((await getProject(app, session)).status).toBe(401);
    });

    test('cross-site cookie writes are refused; failed sign-ins are generic and rate limited per client', async () => {
        const f = fixture();
        const { app } = makeProjectApp(f);
        for (const [method, headers] of [
            ['POST', { 'content-type': 'application/json', origin: 'https://evil.test' }],
            ['POST', { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.test' }],
            ['DELETE', { origin: 'https://evil.test' }],
        ] as const) {
            const res = await app.fetch(
                new Request('http://localhost:4000/api/session', {
                    method,
                    headers: { host: 'localhost:4000', ...headers },
                    ...(method === 'POST' ? { body: JSON.stringify({ token: f.env.OP }) } : {}),
                }),
                LOOPBACK,
            );
            expect(res.status).toBe(403);
        }

        const statuses: number[] = [];
        const bodies: string[] = [];
        for (let attempt = 0; attempt < 6; attempt += 1) {
            const res = await exchange(app, `wrong-${attempt}`, { address: '198.51.100.9' });
            statuses.push(res.status);
            bodies.push(await res.text());
        }
        expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
        expect(new Set(bodies.slice(0, 5)).size).toBe(1);
        expect(bodies[0]).not.toContain('wrong-');

        // Another client identity is not blocked by the first client's failures.
        const other = await exchange(app, f.env.OP as string, { address: '198.51.100.10' });
        expect(other.status).toBe(204);
    });
});

describe('protected streams re-check their credential on keepalive (G93 1706 R3)', () => {
    function serve(app: ReturnType<typeof createApp>): { port: number; stop: () => void } {
        const server = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            idleTimeout: 0,
            fetch: (req, srv) => app.fetch(req, srv),
        });
        return { port: server.port as number, stop: () => server.stop(true) };
    }

    async function waitClosed(
        reader: { read: () => Promise<{ done: boolean; value?: Uint8Array }> },
        // Sized for a contended host: suites run in parallel and timers can slip past 2 s.
        timeoutMs = 10_000,
    ): Promise<void> {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            const next = await Promise.race([
                reader.read(),
                Bun.sleep(50).then(() => ({ done: false, value: undefined })),
            ]);
            if (next.done) return;
        }
        throw new Error('stream did not close after credential invalidation');
    }

    test('operator rotation, caller revocation and caller expiry close an open planning stream', async () => {
        setSseKeepaliveIntervalMsForTests(40);
        try {
            const f = fixture();
            const { app } = makeProjectApp(f);
            const server = serve(app);
            const base = `http://127.0.0.1:${server.port}`;
            try {
                async function openStream(token: string): Promise<{
                    cookie: string;
                    controller: AbortController;
                    reader: { read: () => Promise<{ done: boolean; value?: Uint8Array }> };
                }> {
                    const signIn = await fetch(`${base}/api/session`, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ token }),
                    });
                    expect(signIn.status).toBe(204);
                    const cookie = cookieFrom(signIn);
                    const controller = new AbortController();
                    const res = await fetch(`${base}/api/events/planning`, {
                        headers: { cookie },
                        signal: controller.signal,
                    });
                    expect(res.status).toBe(200);
                    const reader = (res.body as ReadableStream<Uint8Array>).getReader() as unknown as {
                        read: () => Promise<{ done: boolean; value?: Uint8Array }>;
                    };
                    const first = await reader.read();
                    expect(new TextDecoder().decode(first.value)).toContain('connected');
                    return { cookie, controller, reader };
                }

                // Operator credential rotation closes the stream on the next keepalive.
                const rotated = await openStream(f.env.OP as string);
                f.env.OP = 'rotated-operator-token';
                await waitClosed(rotated.reader);
                rotated.controller.abort();
                f.env.OP = 'api-operator-token';

                // Caller revocation closes the stream.
                const revokedCaller = issueCaller({
                    callerId: 'stream-caller',
                    scopes: ['api'],
                    registryPath: f.callersFile,
                    expiresAt: '2999-01-01T00:00:00.000Z',
                });
                const revoked = await openStream(revokedCaller.token);
                revokeCaller('stream-caller', f.callersFile);
                await waitClosed(revoked.reader);
                revoked.controller.abort();

                // Caller expiry closes the stream on a later keepalive.
                const expiring = issueCaller({
                    callerId: 'stream-expiring',
                    scopes: ['api'],
                    registryPath: f.callersFile,
                    expiresAt: new Date(Date.now() + 60_000).toISOString(),
                });
                const expired = await openStream(expiring.token);
                // Cross expiry only after connection, keeping waitClosed's deadline clock ticking.
                const now = Date.now;
                using _clock = spyOn(Date, 'now').mockImplementation(() => now() + 60_000);
                await waitClosed(expired.reader);
                expired.controller.abort();
            } finally {
                server.stop();
            }
        } finally {
            setSseKeepaliveIntervalMsForTests(undefined);
        }
    }, 60_000);
});
