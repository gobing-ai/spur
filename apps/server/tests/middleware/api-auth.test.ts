import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
    collectSelfStatus,
    ensureLocalToken,
    issueCaller,
    readRemoteDialog,
    resetLocalApiDeprecationLedgerForTests,
} from '@gobing-ai/spur-app';
import { getEnvVar, getEnvVars, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { createApp } from '../../src/bootstrap';
import { createServerContext, type ServerContext } from '../../src/context';
import { startGateway } from '../../src/gateway';
import { mockRuntime } from './helpers';

interface Fixture {
    root: string;
    home: string;
    localToken: string;
    callersFile: string;
    projectsFile: string;
    env: Record<string, string | undefined>;
}

function fixture(): Fixture {
    resetLocalApiDeprecationLedgerForTests();
    const root = mkdtempSync(join(tmpdir(), 'spur-api-auth-e2e-'));
    mkdirSync(join(root, '.spur'), { recursive: true });
    writeFileSync(join(root, '.spur', 'config.yaml'), 'name: alpha\nversion: "1.2"\n');
    const home = join(root, 'home');
    mkdirSync(home, { recursive: true });
    const localToken = ensureLocalTokenForTest(home);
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

function ensureLocalTokenForTest(home: string): string {
    return ensureLocalToken({ HOME: home });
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

function makeProjectApp(
    f: Fixture,
    options: {
        localApi?: 'warn' | 'require';
        listenerHost?: string;
        logWarnings?: Array<{ message: string; detail?: Record<string, unknown> }>;
    } = {},
): {
    ctx: ServerContext;
    app: ReturnType<typeof createApp>;
} {
    const runtime = mockRuntime();
    const ctx = createServerContext(runtime, {
        cwd: f.root,
        fs: createNodeFileSystem(f.root),
        dbUrl: ':memory:',
        env: f.env,
        listenerHost: options.listenerHost ?? '127.0.0.1',
        spurConfig: {
            server: {
                auth: {
                    tokenEnv: 'OP',
                    ...(options.localApi === undefined ? {} : { localApi: options.localApi }),
                },
            },
        } as never,
    });
    (ctx as { env?: Record<string, string | undefined> }).env = f.env;
    if (options.logWarnings !== undefined) {
        const warnings = options.logWarnings;
        const originalWarn = ctx.logger.warn;
        ctx.logger.warn = (message: string, detail?: Record<string, unknown>) => {
            warnings.push({ message, ...(detail === undefined ? {} : { detail }) });
            originalWarn(message, detail);
        };
    }
    const app = createApp(runtime, { fs: createNodeFileSystem(f.root), ctx });
    return { ctx, app };
}

function serve(app: ReturnType<typeof createApp>): { port: number; stop: () => void } {
    const server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        idleTimeout: 0,
        fetch: (req, srv) => app.fetch(req, srv),
    });
    return { port: server.port as number, stop: () => server.stop(true) };
}

function postJson(url: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
    return fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
    });
}

describe('G93 1705 server /api/* authorization', () => {
    test('every mounted /api route (raw and typed) requires api scope or operator; health stays bare liveness', async () => {
        const f = fixture();
        const { app } = makeProjectApp(f, { localApi: 'require' });
        const server = serve(app);
        const call = (path: string, headers: Record<string, string> = {}) =>
            fetch(`http://127.0.0.1:${server.port}${path}`, { headers });
        const noScope = issueCaller({
            callerId: 'no-api',
            scopes: ['mcp:read'],
            registryPath: f.callersFile,
            expiresAt: '2999-01-01T00:00:00.000Z',
        });
        const scoped = issueWithRegisteredProject(f, () =>
            issueCaller({
                callerId: 'project-api',
                scopes: ['api'],
                projects: [f.root],
                registryPath: f.callersFile,
                expiresAt: '2999-01-01T00:00:00.000Z',
            }),
        );
        try {
            const liveness = await call('/api/health');
            expect(liveness.status).toBe(200);
            const livenessBody = (await liveness.json()) as Record<string, unknown>;
            expect(livenessBody).toMatchObject({ status: 'ok', service: 'spur' });
            expect(livenessBody.projects).toBeUndefined();
            expect(livenessBody.path).toBeUndefined();

            // Raw route inventory: health readiness, project identity, multi-project start, and a
            // typed oRPC route all refuse absent credentials before any handler runs.
            for (const [method, path] of [
                ['GET', '/api/health/ready'],
                ['GET', '/api/project'],
                ['GET', '/api/projects'],
                ['POST', '/api/projects/start'],
                ['GET', '/api/tasks'],
            ] as const) {
                const res = await fetch(`http://127.0.0.1:${server.port}${path}`, {
                    method,
                    headers: method === 'POST' ? { 'content-type': 'application/json' } : {},
                    ...(method === 'POST' ? { body: '{}' } : {}),
                });
                expect([method, path, res.status]).toEqual([method, path, 401]);
                expect(res.headers.get('www-authenticate')).toBe('Bearer realm="spur-api"');
            }

            // Invalid and scope-mismatched credentials are refused, never downgraded to local warn.
            expect((await call('/api/project', { authorization: 'Bearer nonsense' })).status).toBe(401);
            expect((await call('/api/project', { authorization: `Bearer ${noScope.token}` })).status).toBe(403);

            // The project-limited api caller reaches this project, but not another target identity.
            expect((await call('/api/project', { authorization: `Bearer ${scoped.token}` })).status).toBe(200);
            const otherCtx = createServerContext(mockRuntime(), {
                cwd: mkdtempSync(join(tmpdir(), 'spur-other-project-')),
                fs: createNodeFileSystem(f.root),
                dbUrl: ':memory:',
                env: f.env,
                listenerHost: '127.0.0.1',
                spurConfig: { server: { auth: { tokenEnv: 'OP', localApi: 'require' } } } as never,
            });
            (otherCtx as { env?: Record<string, string | undefined> }).env = f.env;
            const otherApp = createApp(mockRuntime(), { ctx: otherCtx, fs: createNodeFileSystem(f.root) });
            const otherServer = serve(otherApp);
            try {
                const foreignRes = await fetch(`http://127.0.0.1:${otherServer.port}/api/project`, {
                    headers: { authorization: `Bearer ${scoped.token}` },
                });
                expect(foreignRes.status).toBe(403);
            } finally {
                otherServer.stop();
            }

            // The machine-local token authorizes only strictly local ingress, and the operator token
            // authorizes external/tunneled ingress too.
            expect((await call('/api/project', { authorization: `Bearer ${f.localToken}` })).status).toBe(200);
            expect(
                (
                    await call('/api/project', {
                        authorization: `Bearer ${f.localToken}`,
                        'x-forwarded-for': '203.0.113.9',
                    })
                ).status,
            ).toBe(401);
            expect(
                (
                    await call('/api/project', {
                        authorization: 'Bearer api-operator-token',
                        'x-forwarded-for': '203.0.113.9',
                    })
                ).status,
            ).toBe(200);
            expect(
                (await call('/api/project', { authorization: 'Bearer api-operator-token', host: 'board.example.com' }))
                    .status,
            ).toBe(200);
        } finally {
            server.stop();
        }
    });

    test('omitted localApi defaults to require at the project API ingress', async () => {
        const f = fixture();
        const warnings: Array<{ message: string; detail?: Record<string, unknown> }> = [];
        const { app } = makeProjectApp(f, { logWarnings: warnings });
        const server = serve(app);
        try {
            const denied = await fetch(`http://127.0.0.1:${server.port}/api/project`);
            expect(denied.status).toBe(401);
            const body = (await denied.json()) as { error: { code: string; message: string } };
            expect(body.error.code).toBe('UNAUTHENTICATED');
            expect(body.error.message).toContain('credential');
            expect(warnings.filter((warning) => warning.detail?.deprecated === 'server.auth.localApi')).toHaveLength(0);
            expect(
                (
                    await fetch(`http://127.0.0.1:${server.port}/api/project`, {
                        headers: { authorization: 'Bearer bad-token' },
                    })
                ).status,
            ).toBe(401);
            expect(
                (
                    await fetch(`http://127.0.0.1:${server.port}/api/project`, {
                        headers: { authorization: `Bearer ${f.localToken}` },
                    })
                ).status,
            ).toBe(200);
        } finally {
            server.stop();
        }
    });

    test('missing socket provenance is external and refused even under warn', async () => {
        const f = fixture();
        const { app } = makeProjectApp(f, { localApi: 'warn' });
        const raw = new Request('http://localhost/api/project', { headers: { host: 'localhost' } });
        const res = await app.fetch(raw, {});
        expect(res.status).toBe(401);
    });

    test('local warn/require and one deprecation per client+route; external callers always require credentials', async () => {
        const f = fixture();
        const warnings: Array<{ message: string; detail?: Record<string, unknown> }> = [];
        const warnApp = makeProjectApp(f, {
            localApi: 'warn',
            logWarnings: warnings,
        });
        const warnServer = serve(warnApp.app);
        const warnCall = (path: string, headers: Record<string, string> = {}) =>
            fetch(`http://127.0.0.1:${warnServer.port}${path}`, { headers });
        try {
            const first = await warnCall('/api/project');
            expect(first.status).toBe(200);
            const SECOND_ROUTE = '/api/health/ready';
            expect((await warnCall(SECOND_ROUTE)).status).toBe(200);
            const deprecations = warnings.filter((warning) => warning.detail?.deprecated === 'server.auth.localApi');
            expect(deprecations).toHaveLength(2);
            expect(deprecations.map((warning) => warning.detail?.route)).toEqual([
                'GET /api/project',
                `GET ${SECOND_ROUTE}`,
            ]);
            expect(deprecations.every((warning) => warning.detail?.client === '127.0.0.1')).toBe(true);
            expect(JSON.stringify(deprecations)).not.toContain(f.localToken);
            expect(JSON.stringify(deprecations)).not.toContain('api-operator-token');

            // A repeated call on the same client+route is silent.
            await warnCall('/api/project');
            expect(warnings.filter((warning) => warning.detail?.deprecated === 'server.auth.localApi')).toHaveLength(2);

            // Invalid credentials never fall through to warn; external and host-header calls fail closed.
            expect((await warnCall('/api/project', { authorization: 'Bearer invalid-token' })).status).toBe(401);
            expect(
                (
                    await warnCall('/api/project', {
                        authorization: `Bearer ${f.localToken}`,
                        'x-forwarded-for': '203.0.113.9',
                    })
                ).status,
            ).toBe(401);
            expect((await warnCall('/api/project', { 'x-forwarded-for': '203.0.113.9' })).status).toBe(401);
            expect((await warnCall('/api/projects/start', { 'x-forwarded-for': '203.0.113.9' })).status).toBe(401);
            expect((await warnCall('/api/project', { host: 'board.example.com' })).status).toBe(401);
        } finally {
            warnServer.stop();
        }

        const requireApp = makeProjectApp(f, { localApi: 'require' });
        const requireServer = serve(requireApp.app);
        try {
            const res = await fetch(`http://127.0.0.1:${requireServer.port}/api/project`);
            expect(res.status).toBe(401);
        } finally {
            requireServer.stop();
        }
    });

    test('isolated gateway and project in require mode: commands authenticate with the machine-local credential', async () => {
        const f = fixture();
        const project = makeProjectApp(f, { localApi: 'require' });
        let projectRequests = 0;
        const wrappedProject = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            idleTimeout: 0,
            fetch: (req, srv) => {
                projectRequests += 1;
                return project.app.fetch(req, srv);
            },
        });
        const projectPort = wrappedProject.port as number;
        writeFileSync(
            f.projectsFile,
            JSON.stringify({
                schema_version: 1,
                projects: [{ name: 'alpha', path: f.root, host: 'localhost', port: projectPort, prefix: '/alpha' }],
            }),
        );

        let ensureCalls = 0;
        const stopped: string[] = [];
        const removals: string[] = [];
        const gatewayEvents: Array<{ kind: string; path?: string; reason?: string }> = [];
        const gateway = startGateway({
            port: 0,
            host: '127.0.0.1',
            env: f.env,
            onWarn: () => {},
            deps: {
                port: 0,
                listProjects: async () =>
                    [{ name: 'alpha', path: f.root, host: 'localhost', port: projectPort, prefix: '/alpha' }] as never,
                ensureUpstream: async () => {
                    ensureCalls += 1;
                    return projectPort;
                },
                stopProject: async (entry) => {
                    stopped.push(entry.name);
                    return { stopped: true };
                },
                removeProject: async (path) => {
                    removals.push(path);
                    return true;
                },
                fetchUpstream: (async (input: unknown, init?: RequestInit) => {
                    const url = new URL(String(input));
                    if (url.pathname.endsWith('/api/inbox/messages/th-1/thread')) return Response.json([]);
                    return fetch(url, init);
                }) as unknown as typeof fetch,
                onEvent: (event) => gatewayEvents.push(event),
            },
        });
        const gatewayUrl = `http://127.0.0.1:${gateway.port}`;
        const localTokenHeader = { authorization: `Bearer ${f.localToken}` };
        try {
            expect((await postJson(`${gatewayUrl}/api/projects/start`, { path: f.root })).status).toBe(401);
            expect(ensureCalls).toBe(0);
            expect((await fetch(`${gatewayUrl}/alpha/api/project`)).status).toBe(401);
            expect(projectRequests).toBe(0);

            expect((await fetch(`${gatewayUrl}/api/health`)).status).toBe(200);
            const bareHealth = (await (await fetch(`${gatewayUrl}/api/health`)).json()) as Record<string, unknown>;
            expect(bareHealth).toEqual({ ok: true, gateway: true, port: 0 });

            // Omitted localApi defaults to require: invalid credentials are refused too.
            expect(
                (
                    await postJson(
                        `${gatewayUrl}/api/projects/start`,
                        { path: f.root },
                        { authorization: 'Bearer invalid-token' },
                    )
                ).status,
            ).toBe(401);
            expect(ensureCalls).toBe(0);

            const invalidPrefixed = await fetch(`${gatewayUrl}/alpha/api/project`, {
                headers: { authorization: 'Bearer invalid-token' },
            });
            expect(invalidPrefixed.status).toBe(401);
            expect(projectRequests).toBe(0);

            const start = await postJson(`${gatewayUrl}/api/projects/start`, { path: f.root }, localTokenHeader);
            expect(start.status).toBe(200);
            expect(ensureCalls).toBe(1);

            const projected = await fetch(`${gatewayUrl}/alpha/api/project`, { headers: localTokenHeader });
            expect(projected.status).toBe(200);
            expect(((await projected.json()) as { name: string }).name).toBeTruthy();
            expect(projectRequests).toBeGreaterThan(0);

            const stop = await postJson(`${gatewayUrl}/api/projects/stop`, { path: f.root }, localTokenHeader);
            expect(stop.status).toBe(200);
            expect(stopped).toEqual(['alpha']);
            const restart = await postJson(`${gatewayUrl}/api/projects/restart`, { path: f.root }, localTokenHeader);
            expect(restart.status).toBe(200);
            expect(stopped).toEqual(['alpha', 'alpha']);
            const remove = await postJson(`${gatewayUrl}/api/projects/remove`, { path: f.root }, localTokenHeader);
            expect(remove.status).toBe(200);
            expect(removals).toEqual([f.root]);

            // Direct project API refuses uncredentialed/external and accepts the local credential.
            expect((await fetch(`http://127.0.0.1:${projectPort}/api/project`)).status).toBe(401);
            expect(
                (
                    await fetch(`http://127.0.0.1:${projectPort}/api/project`, {
                        headers: { ...localTokenHeader, 'x-forwarded-for': '203.0.113.9' },
                    })
                ).status,
            ).toBe(401);
            expect(
                (await fetch(`http://127.0.0.1:${projectPort}/api/project`, { headers: localTokenHeader })).status,
            ).toBe(200);

            // Normal status entry point authenticates through the loopback client helper.
            const status = await collectSelfStatus({
                cwd: f.root,
                env: f.env,
                config: { server: { gateway: { port: gateway.port } } } as never,
                git: { root: null, branch: null, dirty: false },
                fs: createNodeFileSystem(f.root),
            });
            expect(status.sections.gateway.state).toBe('ready');
            expect(status.sections.projects.state).toBe('ready');

            // The actual CLI status command authenticates through the same loopback helper.
            const cli = Bun.spawn(
                [process.execPath, resolve(import.meta.dir, '../../../cli/src/index.ts'), 'self', 'status', '--json'],
                {
                    cwd: f.root,
                    env: {
                        ...getEnvVars(),
                        ...f.env,
                        PATH: getEnvVar('PATH') ?? '',
                        SPUR_SKIP_PROJECT_CONFIG: 'true',
                        SPUR_GATEWAY_PORT: String(gateway.port),
                    },
                    stdout: 'pipe',
                    stderr: 'pipe',
                },
            );
            const [cliStdout, cliStderr, cliCode] = await Promise.all([
                new Response(cli.stdout).text(),
                new Response(cli.stderr).text(),
                cli.exited,
            ]);
            expect({ cliCode, cliStderr }).toEqual({ cliCode: 0, cliStderr: '' });
            const cliStatus = JSON.parse(cliStdout) as {
                sections?: { gateway?: { state?: string }; projects?: { state?: string } };
            };
            expect(cliStatus.sections?.gateway).toEqual(expect.objectContaining({ state: 'ready' }));
            expect(cliStatus.sections?.projects).toEqual(expect.objectContaining({ state: 'ready' }));

            // Normal remote dialog entry point authenticates through the loopback client helper.
            const dialog = await readRemoteDialog({
                member: { kind: 'project', target: 'alpha/coder' },
                remoteContextId: 'th-1',
                gatewayPort: gateway.port,
                listProjects: async () =>
                    [{ name: 'alpha', path: f.root, host: 'localhost', port: projectPort, prefix: '/alpha' }] as never,
                env: f.env,
            });
            expect(dialog).toEqual({ status: 'remote', messages: [] });

            // No deprecation events fired in require mode with credentials.
            expect(gatewayEvents.filter((event) => event.kind === 'guard.deprecated')).toHaveLength(0);
        } finally {
            gateway.stop();
            wrappedProject.stop(true);
        }
    });
});
