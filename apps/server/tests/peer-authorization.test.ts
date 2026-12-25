import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { issueCaller, loopbackFetch, readLocalToken, revokeCaller, revokePeerCaller } from '@gobing-ai/spur-app';
import { getEnvVar, removeEnvVar, type SpurConfig, setEnvVar } from '@gobing-ai/spur-config';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { Hono } from 'hono';
import type { ServerContext } from '../src/context';
import { type GatewayHandle, startGateway } from '../src/gateway';
import { mcpModule } from '../src/modules/mcp';
import { MIN_MCP_PROTOCOL_VERSION } from '../src/modules/mcp/protocol';

/**
 * G93 task 1709 R4 security boundary: the gateway authorizes the local caller before it dials a peer,
 * and neither hop lends a caller more scope than it holds. The upstream is the real MCP module, so a
 * refusal here is the dispatcher's own scope decision.
 */

const WRITE_TOOL = 'sp_task_transition';

function freePort(): number {
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') });
    const port = server.port ?? 0;
    server.stop(true);
    return port;
}

interface Machine {
    env: Record<string, string | undefined>;
    port: number;
    peerPort: number;
    handle: GatewayHandle;
}

// The serving gateway presents its operator token when one is configured, else the machine-local token.
describe.each([
    ['machine-local token', null],
    ['operator token', 'PEER_AUTHZ_OPERATOR'],
])('paired-peer authorization boundary, upstream %s (G93 1709 R4)', (_label, tokenEnv) => {
    const root = mkdtempSync(join(tmpdir(), 'spur-peer-authz-'));
    const upstreamHits: string[] = [];
    let upstream: ReturnType<typeof Bun.serve>;
    let a: Machine;
    let b: Machine;

    function environment(name: string): Record<string, string | undefined> {
        const home = join(root, name);
        mkdirSync(home, { recursive: true });
        return {
            HOME: home,
            SPUR_PROJECTS_FILE: join(home, 'projects.json'),
            SPUR_CALLERS_FILE: join(home, 'callers.json'),
        };
    }

    function machine(env: Record<string, string | undefined>, project?: string): Machine {
        const port = freePort();
        const peerPort = freePort();
        const projects =
            project === undefined
                ? []
                : [{ name: 'alpha', path: project, host: 'localhost', port: 0, prefix: '/alpha' }];
        const handle = startGateway({
            port,
            host: 'localhost',
            env,
            localApi: 'require',
            mcp: { enabled: false, env },
            peerPort,
            peerHosts: ['127.0.0.1'],
            peerSync: { enabled: false },
            deps: {
                port,
                listProjects: async () => projects,
                ensureUpstream: async () => upstream.port ?? 0,
                loadProjectConfig: async () => ({}) as SpurConfig,
            },
        });
        return { env, port, peerPort, handle };
    }

    function local(target: Machine, path: string, body: unknown): Promise<Response> {
        return loopbackFetch(fetch, { env: target.env })(`http://localhost:${target.port}${path}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
        });
    }

    async function pair(scopes: string[]): Promise<void> {
        const invite = (await (await local(b, '/api/peers/invite', { scopes })).json()) as { invite: { code: string } };
        const paired = await local(a, '/api/peers', {
            host: '127.0.0.1',
            port: b.peerPort,
            code: invite.invite.code,
            scopes,
            name: 'bee',
        });
        expect(paired.status).toBe(200);
    }

    function call(path: string, token: string | null, tool = WRITE_TOOL, headers: Record<string, string> = {}) {
        return fetch(`http://localhost:${a.port}${path}`, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'mcp-protocol-version': MIN_MCP_PROTOCOL_VERSION,
                ...(token === null ? {} : { authorization: `Bearer ${token}` }),
                ...headers,
            },
            body: JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: { name: tool, arguments: {} },
            }),
        });
    }

    function caller(callerId: string, scopes: string[], projects?: string[]): string {
        const previous = getEnvVar('SPUR_PROJECTS_FILE');
        // Project selectors resolve against the process registry, not an injected one.
        setEnvVar('SPUR_PROJECTS_FILE', a.env.SPUR_PROJECTS_FILE ?? '');
        try {
            const registryPath = a.env.SPUR_CALLERS_FILE;
            return issueCaller({ callerId, scopes, registryPath, ...(projects === undefined ? {} : { projects }) })
                .token;
        } finally {
            if (previous === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
            else setEnvVar('SPUR_PROJECTS_FILE', previous);
        }
    }

    beforeAll(async () => {
        const envB = {
            ...environment('b'),
            ...(tokenEnv === null ? {} : { SPUR_AUTH_TOKEN_ENV: tokenEnv, [tokenEnv]: 'operator-secret-value' }),
        };
        const project = join(root, 'b', 'alpha');
        mkdirSync(project, { recursive: true });
        const app = new Hono();
        app.use('*', async (c, next) => {
            upstreamHits.push(c.req.path);
            await next();
        });
        const quiet = () => {};
        mcpModule.mount(app, {
            cwd: project,
            fs: createNodeFileSystem(),
            env: envB,
            listenerHost: '127.0.0.1',
            logger: { debug: quiet, info: quiet, warn: quiet, error: quiet },
            eventBus: () => ({ emit: async () => {} }),
            workflowService: () => ({ list: async () => [] }),
            bootConfig: () => ({ mcp: { enabled: true }, auth: { tokenEnv } }),
        } as unknown as ServerContext);
        app.get('/api/ticks', () => {
            let timer: ReturnType<typeof setInterval>;
            const body = new ReadableStream({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode(': tick\n\n'));
                    timer = setInterval(() => controller.enqueue(new TextEncoder().encode(': tick\n\n')), 50);
                },
                cancel: () => clearInterval(timer),
            });
            return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
        });
        app.all('/api/tasks', (c) => c.json({ secret: true }));
        app.all('/a2a/*', (c) => c.json({ ok: true }));
        upstream = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: app.fetch });
        const envA = environment('a');
        writeFileSync(
            envA.SPUR_PROJECTS_FILE ?? '',
            JSON.stringify({
                schema_version: 1,
                projects: [{ name: 'own', path: join(root, 'a'), host: 'localhost', port: 0, prefix: '/own' }],
            }),
        );
        a = machine(envA);
        b = machine(envB, project);
        await pair(['a2a:send', 'mcp:read']);
    });

    afterAll(() => {
        a?.handle.stop();
        b?.handle.stop();
        upstream?.stop(true);
        rmSync(root, { recursive: true, force: true });
    });

    test('a default pair cannot call write or worker tools on the peer', async () => {
        const operator = readLocalToken(a.env);
        const status = await call('/bee-alpha/mcp', operator, 'sp_hub_status');
        expect(status.status).toBe(200);
        expect(await status.text()).toContain('peer:');
        for (const tool of [WRITE_TOOL, 'sp_worker_claim']) {
            // A client cannot widen its own grant by supplying the internal delegation headers.
            const refused = await call('/bee-alpha/mcp', operator, tool, {
                'x-spur-delegated-scopes': 'mcp:read,mcp:write,worker,api',
            });
            expect({ tool, status: refused.status, body: await refused.text() }).toMatchObject({
                tool,
                body: expect.stringContaining('scope'),
            });
        }
    });

    test('an uncredentialed or under-scoped local caller never reaches the peer', async () => {
        const send = caller('send-only', ['a2a:send']);
        const limited = caller('limited', ['mcp:read', 'a2a:send'], ['own']);
        const before = upstreamHits.length;
        const cases: Array<[string, string | null, number]> = [
            ['/bee-alpha/mcp', null, 401],
            ['/bee-alpha/%6dcp', null, 401],
            ['/bee-alpha/a2a/message:send', null, 401],
            ['/bee-alpha/mcp', 'not-a-token', 401],
            ['/bee-alpha/mcp', send, 403],
            ['/bee-alpha/mcp', limited, 403],
            ['/bee-alpha/%ff', null, 400],
        ];
        const seen: Array<[string, string | null, number]> = [];
        for (const [path, token] of cases) seen.push([path, token, (await call(path, token)).status]);
        expect(seen).toEqual(cases);
        expect(upstreamHits.length).toBe(before);
        expect((await call('/bee-alpha/a2a/message:send', send)).status).toBe(200);
    });

    test('a Board session reads an imported Agent Card but cannot send work', async () => {
        const card = `http://localhost:${a.port}/bee-alpha/a2a/members/coder/.well-known/agent-card.json`;
        expect((await fetch(card)).status).toBe(401);
        const signIn = await fetch(`http://localhost:${a.port}/bee-alpha/api/session`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ token: readLocalToken(a.env) }),
        });
        const cookie = signIn.headers.get('set-cookie')?.split(';')[0] ?? '';
        expect(cookie).not.toBe('');
        expect((await fetch(card, { headers: { cookie } })).status).toBe(200);
        expect((await call('/bee-alpha/a2a/message:send', null, WRITE_TOOL, { cookie })).status).toBe(401);
        expect((await call('/bee-alpha/mcp', null, WRITE_TOOL, { cookie })).status).toBe(401);
    });

    test('a wider pair does not widen a narrower local caller, and encoded API paths stay authorized', async () => {
        await pair(['a2a:send', 'mcp:read', 'mcp:write', 'api']);
        const reader = caller('reader', ['mcp:read']);
        expect(await (await call('/bee-alpha/mcp', reader)).text()).toContain('mcp:write');
        // The same call with the write scope passes the scope gate (the fixture then fails on arguments).
        const operator = await (await call('/bee-alpha/mcp', readLocalToken(a.env))).text();
        expect(operator).not.toContain('requires the mcp:write scope');
        const before = upstreamHits.length;
        expect((await call('/bee-alpha/api/tasks', null)).status).toBe(401);
        expect((await call('/bee-alpha/%61pi/tasks', null)).status).toBe(401);
        expect(upstreamHits.length).toBe(before);
        expect((await call('/bee-alpha/api/tasks', readLocalToken(a.env))).status).toBe(200);
    });

    test('revoking the local caller or the peer ends an open event stream', async () => {
        await pair(['a2a:send', 'api', 'mcp:read']);
        const open = async (token: string | null) => {
            const response = await fetch(`http://localhost:${a.port}/bee-alpha/api/ticks`, {
                headers: { authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(3_000),
            });
            expect(response.status).toBe(200);
            const reader = (response.body as ReadableStream<Uint8Array>).getReader();
            expect((await reader.read()).done).toBe(false);
            // Resolves when the stream closes; the abort signal rejects it when it never does.
            return async () => {
                while (!(await reader.read()).done);
            };
        };
        const callerEnds = await open(caller('streamer', ['api']));
        const peerEnds = await open(readLocalToken(a.env));
        revokeCaller('streamer', a.env.SPUR_CALLERS_FILE);
        await callerEnds();
        const callers = JSON.parse(readFileSync(b.env.SPUR_CALLERS_FILE ?? '', 'utf8')) as {
            callers: Array<{ callerId: string }>;
        };
        for (const { callerId } of callers.callers) {
            if (callerId.startsWith('peer:'))
                revokePeerCaller(callerId.slice('peer:'.length), { registryPath: b.env.SPUR_CALLERS_FILE ?? '' });
        }
        await peerEnds();
    });
});
