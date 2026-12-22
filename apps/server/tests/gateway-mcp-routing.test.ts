import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type GatewayEvent, issueCaller, revokeCaller } from '@gobing-ai/spur-app';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { Hono } from 'hono';
import type { ServerContext } from '../src/context';
import { startGateway } from '../src/gateway';
import { mcpModule } from '../src/modules/mcp';
import { MIN_MCP_PROTOCOL_VERSION } from '../src/modules/mcp/protocol';

/**
 * Task 1383 — the gateway aggregates each local project's exposed workflow tools and routes a call
 * to the owning project, starting it on demand.
 *
 * The upstream is a real HTTP server that speaks the MCP adapter's contract (it echoes the tool it
 * received), so the assertions cover the wire shape the gateway actually sends rather than a mock.
 */
const TOKEN = 'gateway-project-token-1383';
const TOKEN_VAR = 'SPUR_E2E_PROJECT_MCP_TOKEN';

interface Upstream {
    server: ReturnType<typeof Bun.serve>;
    port: number;
    seen: Array<{ tool: string; args: Record<string, unknown>; auth: string | null }>;
}

function upstream(behavior: 'ok' | 'unauthorized' | 'error' = 'ok', hostname = '127.0.0.1'): Upstream {
    const seen: Upstream['seen'] = [];
    const server = Bun.serve({
        port: 0,
        hostname,
        fetch: async (req) => {
            if (new URL(req.url).pathname !== '/mcp') return new Response('not found', { status: 404 });
            const body = (await req.json()) as { params?: { name?: string; arguments?: Record<string, unknown> } };
            seen.push({
                tool: body.params?.name ?? '',
                args: body.params?.arguments ?? {},
                auth: req.headers.get('authorization'),
            });
            if (behavior === 'unauthorized') return Response.json({ error: 'unauthorized' }, { status: 401 });
            if (behavior === 'error') return Response.json({ error: 'boom' }, { status: 502 });
            return Response.json({
                jsonrpc: '2.0',
                id: 1,
                result: { content: [{ type: 'text', text: `ran ${body.params?.name ?? ''}` }] },
            });
        },
    });
    return { server, port: server.port ?? 0, seen };
}

/** A fixture project: a manifest namespace and one exposed workflow. */
function project(name: string, options: { namespace?: string; workflow?: string } = {}): string {
    const path = mkdtempSync(join(tmpdir(), `gw-route-${name}-`));
    mkdirSync(join(path, 'docs', 'tasks'), { recursive: true });
    if (options.namespace !== undefined) {
        mkdirSync(join(path, 'plugins', 'fixture'), { recursive: true });
        writeFileSync(join(path, 'plugins', 'fixture', 'plugin.json'), JSON.stringify({ name: options.namespace }));
    }
    if (options.workflow !== undefined) {
        mkdirSync(join(path, '.spur', 'workflows'), { recursive: true });
        writeFileSync(
            join(path, '.spur', 'workflows', `${options.workflow}.yaml`),
            [
                `name: ${options.workflow}`,
                'kind: state-machine',
                'initialState: start',
                'terminalStates: [done]',
                'metadata:',
                '  mcp:',
                '    expose: true',
                'states:',
                '  - id: start',
                '    onEnter: []',
                '  - id: done',
                '    onEnter: []',
                'transitions:',
                '  - from: start',
                '    to: done',
                '    guard: { kind: always }',
                '',
            ].join('\n'),
        );
    }
    return path;
}

async function withGateway(
    options: {
        projects: string[];
        portFor?: (path: string) => number;
        token?: string | undefined;
        onEvent?: (event: GatewayEvent) => void;
    },
    run: (call: (method: string, params?: unknown, token?: string) => Promise<Response>) => Promise<void>,
): Promise<void> {
    const handle = startGateway({
        port: 0,
        host: '127.0.0.1',
        mcp: {
            enabled: true,
            // K44 1450: one `server.mcp` token authenticates the caller AND is forwarded upstream.
            authEnv: TOKEN_VAR,
            env: { [TOKEN_VAR]: options.token },
        },
        deps: {
            port: 0,
            ...(options.onEvent === undefined ? {} : { onEvent: options.onEvent }),
            listProjects: async () =>
                options.projects.map((path) => ({ name: path.split('-').slice(-2).join('-'), path })) as never,
            ensureUpstream: async (entry) => options.portFor?.(entry.path) ?? 0,
        },
    });
    try {
        await run((method, params, token) =>
            fetch(`${handle.url}/mcp`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Mcp-Protocol-Version': MIN_MCP_PROTOCOL_VERSION,
                    Authorization: `Bearer ${token ?? options.token ?? TOKEN}`,
                },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params === undefined ? {} : { params }) }),
            }),
        );
    } finally {
        handle.stop();
        for (const path of options.projects) rmSync(path, { recursive: true, force: true });
    }
}

describe('gateway MCP routing (task 1383)', () => {
    test('tools/list aggregates the built-ins once plus each project workflow tool (R1)', async () => {
        const alpha = project('alpha', { namespace: 'alphaspace', workflow: 'deploy' });
        const beta = project('beta', { namespace: 'betaspace', workflow: 'audit' });
        await withGateway({ projects: [alpha, beta], token: TOKEN }, async (call) => {
            const res = await call('tools/list');
            const body = (await res.json()) as { result: { tools: Array<{ name: string; inputSchema: unknown }> } };
            const names = body.result.tools.map((tool) => tool.name);
            // Built-ins exactly once, each demanding a `project` selector.
            for (const builtin of ['sp_task_show', 'sp_task_list']) {
                expect(names.filter((name) => name === builtin)).toHaveLength(1);
                const tool = body.result.tools.find((entry) => entry.name === builtin);
                if (tool === undefined) throw new Error(`built-in ${builtin} missing from tools/list`);
                expect((tool.inputSchema as { required: string[] }).required).toContain('project');
            }
            expect(names).toContain('alphaspace_deploy');
            expect(names).toContain('betaspace_audit');
        });
    });

    test('a built-in call routes by `project` and strips the selector (R3)', async () => {
        const alpha = project('alpha');
        const ipv6 = upstream('ok', '::1');
        const ipv4 = upstream();
        let port = ipv6.port;
        try {
            await withGateway({ projects: [alpha], portFor: () => port, token: TOKEN }, async (call) => {
                for (const up of [ipv6, ipv4]) {
                    port = up.port;
                    const res = await call('tools/call', {
                        name: 'sp_task_show',
                        arguments: { project: alpha.split('-').slice(-2).join('-'), wbs: '1383' },
                    });
                    const body = (await res.json()) as { result: { content: Array<{ text: string }> } };
                    expect(res.status).toBe(200);
                    expect(body.result.content[0]?.text).toBe('ran sp_task_show');
                    expect(up.seen).toHaveLength(1);
                    expect(up.seen[0]?.args).toEqual({ wbs: '1383' });
                    expect(up.seen[0]?.auth).toBe(`Bearer ${TOKEN}`);
                }
            });
        } finally {
            ipv6.server.stop(true);
            ipv4.server.stop(true);
        }
    });

    test('a namespaced workflow tool starts the project and forwards the call (R3)', async () => {
        const alpha = project('alpha', { namespace: 'alphaspace', workflow: 'deploy' });
        const up = upstream();
        try {
            await withGateway({ projects: [alpha], portFor: () => up.port, token: TOKEN }, async (call) => {
                const res = await call('tools/call', { name: 'alphaspace_deploy', arguments: { env: 'prod' } });
                expect(res.status).toBe(200);
            });
            expect(up.seen[0]?.tool).toBe('alphaspace_deploy');
            expect(up.seen[0]?.args).toEqual({ env: 'prod' });
        } finally {
            up.server.stop(true);
        }
    });

    test('a namespace claimed twice is withheld, reported, and refused (R2)', async () => {
        const one = project('one', { namespace: 'sharedspace', workflow: 'deploy' });
        const two = project('two', { namespace: 'sharedspace', workflow: 'audit' });
        await withGateway({ projects: [one, two], token: TOKEN }, async (call) => {
            const list = (await (await call('tools/list')).json()) as { result: { tools: Array<{ name: string }> } };
            expect(list.result.tools.map((tool) => tool.name)).not.toContain('sharedspace_deploy');

            const discover = (await (await call('server/discover')).json()) as {
                result: { diagnostics: Array<{ reason: string; remedy: string }> };
            };
            const collision = discover.result.diagnostics.find((entry) => entry.reason === 'namespace-collision');
            expect(collision?.remedy).toContain('sharedspace');

            const refused = await call('tools/call', { name: 'sharedspace_deploy', arguments: {} });
            const body = (await refused.json()) as { error: { message: string } };
            expect(body.error.message).toContain('namespace');
        });
    });

    test('only a request refused before any tool ran emits mcp.request.rejected, with its code (1681)', async () => {
        const alpha = project('alpha');
        const events: GatewayEvent[] = [];
        await withGateway({ projects: [alpha], token: TOKEN, onEvent: (event) => events.push(event) }, async (call) => {
            const rejected = () => events.filter(({ kind }) => kind === 'mcp.request.rejected');
            expect((await call('tools/list')).status).toBe(200);
            await call('tools/call', { name: 'sp_task_show', arguments: { project: 'nope', wbs: '1' } });
            expect(rejected()).toEqual([]);
            expect(events.map(({ kind, reason }) => [kind, reason])).toEqual([['mcp.call.failed', 'unknown-project']]);

            expect((await call('tools/list', undefined, 'wrong-token')).status).toBe(401);
            await call('no/such-method');
            expect(rejected().map(({ status }) => status)).toEqual([401, expect.any(Number)]);
            for (const { reason } of rejected()) expect(reason).toMatch(/^[a-z0-9_]+$/);
            expect(JSON.stringify(events)).not.toContain('wrong-token');
        });
    });

    test('refusals name the cause: unknown project, missing token, upstream 401 and 5xx (R5)', async () => {
        const alpha = project('alpha');
        const name = alpha.split('-').slice(-2).join('-');

        await withGateway({ projects: [alpha], token: TOKEN }, async (call) => {
            const unknown = await call('tools/call', {
                name: 'sp_task_show',
                arguments: { project: 'nope', wbs: '1' },
            });
            expect(((await unknown.json()) as { error: { message: string } }).error.message).toContain(
                'unknown project',
            );
        });

        const up = upstream();
        try {
            await withGateway({ projects: [alpha], portFor: () => up.port, token: undefined }, async (call) => {
                // One token: with none configured the gateway refuses at its own guard, fail-closed,
                // before any upstream is started.
                const missing = await call('tools/call', {
                    name: 'sp_task_show',
                    arguments: { project: name, wbs: '1' },
                });
                expect(missing.status).toBe(500);
                const message = ((await missing.json()) as { error: { message: string } }).error.message;
                expect(message).toContain('server.mcp.authEnv');
            });
        } finally {
            up.server.stop(true);
        }

        for (const [behavior, needle] of [
            ['unauthorized', '401'],
            ['error', '502'],
        ] as const) {
            const failing = upstream(behavior);
            try {
                await withGateway({ projects: [alpha], portFor: () => failing.port, token: TOKEN }, async (call) => {
                    const res = await call('tools/call', {
                        name: 'sp_task_show',
                        arguments: { project: name, wbs: '1' },
                    });
                    const message = ((await res.json()) as { error: { message: string } }).error.message;
                    expect(message).toContain(needle);
                    // The token value never appears in an error message.
                    expect(message).not.toContain(TOKEN);
                });
            } finally {
                failing.server.stop(true);
            }
        }
    });
});

test('1656 AC2: scoped callers are revalidated through root, prefixed and direct MCP routes', async () => {
    const alpha = project('scoped');
    const registryPath = join(alpha, 'callers.json');
    const previous = getEnvVar('SPUR_CALLERS_FILE');
    setEnvVar('SPUR_CALLERS_FILE', registryPath);
    const events: Array<{ name: string; payload: Record<string, unknown> }> = [];
    const app = new Hono();
    mcpModule.mount(app, {
        cwd: alpha,
        fs: createNodeFileSystem(),
        env: { [TOKEN_VAR]: TOKEN },
        bootConfig: () => ({ mcp: { enabled: true, authEnv: TOKEN_VAR } }),
        eventBus: () => ({ emit: (name: string, payload: Record<string, unknown>) => events.push({ name, payload }) }),
        logger: { warn: () => {} },
    } as unknown as ServerContext);
    const upstream = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
    const gateway = startGateway({
        host: '127.0.0.1',
        port: 0,
        mcp: { enabled: true, authEnv: TOKEN_VAR, env: { [TOKEN_VAR]: TOKEN } },
        deps: {
            port: 0,
            listProjects: async () => [{ name: 'alpha', path: alpha, prefix: '/alpha' }] as never,
            ensureUpstream: async () => upstream.port ?? 0,
        },
    });
    try {
        const reader = issueCaller({ callerId: 'reader', scopes: ['mcp:read'], registryPath }).token;
        const sender = issueCaller({ callerId: 'sender', scopes: ['a2a:send'], registryPath }).token;
        const call = (url: string, token: string, name = 'sp_hub_status') =>
            fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Mcp-Protocol-Version': MIN_MCP_PROTOCOL_VERSION,
                    Authorization: `Bearer ${token}`,
                    'X-Spur-Actor': 'spoofed',
                },
                body: JSON.stringify({
                    jsonrpc: '2.0',
                    id: 1,
                    method: 'tools/call',
                    params: { name, arguments: { ...(url === `${gateway.url}/mcp` ? { project: 'alpha' } : {}) } },
                }),
            });
        const urls = [`${gateway.url}/mcp`, `${gateway.url}/alpha/mcp`, `http://127.0.0.1:${upstream.port}/mcp`];
        for (const url of urls) {
            for (const [token, callerId, scopes] of [
                [reader, 'reader', ['mcp:read']],
                [sender, 'sender', ['a2a:send']],
            ] as const) {
                const res = await call(url, token);
                expect(res.status).toBe(200);
                expect((await res.json()) as unknown).toMatchObject({
                    result: { structuredContent: { callerId, scopes } },
                });
                const event = events.filter((e) => e.name === 'mcp.tool.called').at(-1);
                expect(event?.payload.actor).toBe(callerId);
            }
            const denied = await call(url, reader, 'sp_task_update');
            expect(await denied.text()).toContain('mcp:write');
        }
        revokeCaller('reader', registryPath);
        for (const url of urls) expect((await call(url, reader)).status).toBe(401);
        const operator = await call(`${gateway.url}/mcp`, TOKEN);
        expect(await operator.json()).toMatchObject({ result: { structuredContent: { callerId: 'operator' } } });
        expect(JSON.stringify(events)).not.toContain(reader);
        expect(JSON.stringify(events)).not.toContain(sender);
    } finally {
        gateway.stop();
        upstream.stop(true);
        if (previous === undefined) removeEnvVar('SPUR_CALLERS_FILE');
        else setEnvVar('SPUR_CALLERS_FILE', previous);
        rmSync(alpha, { recursive: true, force: true });
    }
});
