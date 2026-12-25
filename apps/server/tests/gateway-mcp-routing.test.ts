import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type GatewayEvent, type GatewayMcpCallFailure, issueCaller, revokeCaller } from '@gobing-ai/spur-app';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { Hono } from 'hono';
import type { ServerContext } from '../src/context';
import { startGateway } from '../src/gateway';
import { mcpModule, readMcpCatalog } from '../src/modules/mcp';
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
    seen: Array<{
        tool: string;
        args: Record<string, unknown>;
        auth: string | null;
        actor: string | null;
    }>;
}

function upstream(behavior: 'ok' | 'unauthorized' | 'error' | 'forbidden' = 'ok', hostname = '127.0.0.1'): Upstream {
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
                actor: req.headers.get('x-spur-actor'),
            });
            if (behavior === 'unauthorized') return Response.json({ error: 'unauthorized' }, { status: 401 });
            if (behavior === 'error') return Response.json({ error: 'boom' }, { status: 502 });
            if (behavior === 'forbidden') {
                return Response.json(
                    {
                        jsonrpc: '2.0',
                        id: 1,
                        error: { code: -32000, message: 'tool "x" requires the mcp:write scope' },
                    },
                    { status: 403, headers: { 'X-Spur-Mcp-Error': 'forbidden' } },
                );
            }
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
        onEnsure?: (path: string) => void;
        token?: string | undefined;
        onEvent?: (event: GatewayEvent) => void;
        onMcpCallFailed?: (failure: GatewayMcpCallFailure) => void;
    },
    run: (
        call: (method: string, params?: unknown, token?: string, headers?: Record<string, string>) => Promise<Response>,
        url: string,
    ) => Promise<void>,
): Promise<void> {
    const handle = startGateway({
        port: 0,
        host: '127.0.0.1',
        mcp: {
            enabled: true,
            // K44 1450: one unified operator token authenticates the caller AND is forwarded upstream.
            tokenEnv: TOKEN_VAR,
            env: { [TOKEN_VAR]: options.token },
        },
        deps: {
            port: 0,
            ...(options.onEvent === undefined ? {} : { onEvent: options.onEvent }),
            ...(options.onMcpCallFailed === undefined ? {} : { onMcpCallFailed: options.onMcpCallFailed }),
            listProjects: async () =>
                options.projects.map((path) => ({ name: path.split('-').slice(-2).join('-'), path })) as never,
            ensureUpstream: async (entry) => {
                options.onEnsure?.(entry.path);
                return options.portFor?.(entry.path) ?? 0;
            },
        },
    });
    try {
        await run(
            (method, params, token, extraHeaders) =>
                fetch(`${handle.url}/mcp`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Mcp-Protocol-Version': MIN_MCP_PROTOCOL_VERSION,
                        Authorization: `Bearer ${token ?? options.token ?? TOKEN}`,
                        ...extraHeaders,
                    },
                    body: JSON.stringify({
                        jsonrpc: '2.0',
                        id: 1,
                        method,
                        ...(params === undefined ? {} : { params }),
                    }),
                }),
            handle.url,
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
                expect(message).toContain('server.auth.tokenEnv');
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

test('1704 AC2: project-limited callers see only allowed project tools and are refused forbidden targets before starting them', async () => {
    const alpha = project('alpha-1704', { namespace: 'alphaspace', workflow: 'deploy' });
    const beta = project('beta-1704', { namespace: 'betaspace', workflow: 'audit' });
    const temp = mkdtempSync(join(tmpdir(), 'gw-1704-projects-'));
    const projectsFile = join(temp, 'projects.json');
    writeFileSync(
        projectsFile,
        JSON.stringify({
            schema_version: 1,
            projects: [
                { name: 'alpha-1704', path: alpha, host: 'localhost', port: 0, prefix: '/alpha' },
                { name: 'beta-1704', path: beta, host: 'localhost', port: 0, prefix: '/beta' },
            ],
        }),
    );
    const registryPath = join(temp, 'callers.json');
    const previousCallers = getEnvVar('SPUR_CALLERS_FILE');
    const previousProjects = getEnvVar('SPUR_PROJECTS_FILE');
    setEnvVar('SPUR_CALLERS_FILE', registryPath);
    setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
    const started: string[] = [];
    const up = upstream('ok');
    try {
        const limited = issueCaller({
            callerId: 'limited-alpha',
            scopes: ['mcp:read', 'a2a:send'],
            projects: ['alpha'],
            registryPath,
        }).token;
        const expired = issueCaller({
            callerId: 'expired',
            scopes: ['mcp:read'],
            expiresAt: '2020-01-01T00:00:00.000Z',
            registryPath,
        }).token;
        await withGateway(
            { projects: [alpha, beta], portFor: () => up.port, onEnsure: (path) => started.push(path), token: TOKEN },
            async (call) => {
                const list = await call('tools/list', undefined, limited);
                expect(list.status).toBe(200);
                const listBody = (await list.json()) as { result: { tools: Array<{ name: string }> } };
                const names = listBody.result.tools.map((tool) => tool.name);
                expect(names).toContain('alphaspace_deploy');
                expect(names).not.toContain('betaspace_audit');

                const discover = await call('server/discover', undefined, limited);
                expect(discover.status).toBe(200);
                const discoverBody = (await discover.json()) as {
                    result: { projects: Array<{ name: string }> };
                };
                const gatewayName = (path: string) => path.split('-').slice(-2).join('-');
                expect(discoverBody.result.projects.map((entry) => entry.name)).toEqual([gatewayName(alpha)]);

                const allowed = await call(
                    'tools/call',
                    { name: 'sp_task_show', arguments: { project: alpha, wbs: '1' } },
                    limited,
                );
                expect(allowed.status).toBe(200);
                expect(started).toContain(alpha);

                started.length = 0;
                const forbidden = await call(
                    'tools/call',
                    { name: 'sp_task_show', arguments: { project: beta, wbs: '1' } },
                    limited,
                );
                expect(forbidden.status).toBe(403);
                expect(await forbidden.text()).toContain('not permitted');
                expect(started).toEqual([]);

                const forbiddenTool = await call('tools/call', { name: 'betaspace_audit', arguments: {} }, limited);
                expect(forbiddenTool.status).toBe(403);
                expect(started).toEqual([]);

                const expiredRes = await call('tools/list', undefined, expired);
                expect(expiredRes.status).toBe(401);
                expect(started).toEqual([]);
            },
        );
    } finally {
        up.server.stop(true);
        if (previousCallers === undefined) removeEnvVar('SPUR_CALLERS_FILE');
        else setEnvVar('SPUR_CALLERS_FILE', previousCallers);
        if (previousProjects === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
        else setEnvVar('SPUR_PROJECTS_FILE', previousProjects);
        rmSync(temp, { recursive: true, force: true });
    }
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
        bootConfig: () => ({ auth: { tokenEnv: TOKEN_VAR }, mcp: { enabled: true } }),
        eventBus: () => ({ emit: (name: string, payload: Record<string, unknown>) => events.push({ name, payload }) }),
        logger: { warn: () => {} },
    } as unknown as ServerContext);
    const upstream = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
    const gateway = startGateway({
        host: '127.0.0.1',
        port: 0,
        mcp: { enabled: true, tokenEnv: TOKEN_VAR, env: { [TOKEN_VAR]: TOKEN } },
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
            expect(denied.status).toBe(403);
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

function writeManifest(dir: string, namespace: string, yaml: string): void {
    mkdirSync(join(dir, 'plugins', namespace), { recursive: true });
    writeFileSync(join(dir, 'plugins', namespace, 'mcp-tools.yaml'), yaml);
}

const MANIFEST_1716 = `schema_version: 1
tools:
  - name: read_tool
    description: Read tool
    effect: read
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    command: [echo, read]
  - name: write_tool
    description: Write tool
    effect: write
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
    command: [echo, write]
  - name: legacy_tool
    description: Legacy tool
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    command: [echo, legacy]
`;

test('1716 AC1: root manifest discovery filters by verified scopes and keeps operator/workflow discovery', async () => {
    const alpha = project('alpha-1716d', { namespace: 'alphaspace', workflow: 'deploy' });
    writeManifest(alpha, 'alphaspace', MANIFEST_1716);
    const temp = mkdtempSync(join(tmpdir(), 'gw-1716-discovery-'));
    const registryPath = join(temp, 'callers.json');
    const previousCallers = getEnvVar('SPUR_CALLERS_FILE');
    setEnvVar('SPUR_CALLERS_FILE', registryPath);
    try {
        const reader = issueCaller({ callerId: 'reader-1716d', scopes: ['mcp:read'], registryPath }).token;
        const both = issueCaller({ callerId: 'both-1716d', scopes: ['mcp:read', 'mcp:write'], registryPath }).token;
        const writer = issueCaller({ callerId: 'writer-1716d', scopes: ['mcp:write'], registryPath }).token;
        const noRead = issueCaller({ callerId: 'noread-1716d', scopes: ['a2a:send'], registryPath }).token;
        await withGateway({ projects: [alpha], token: TOKEN }, async (call) => {
            const listed = async (token?: string) => {
                const res = await call('tools/list', undefined, token);
                expect(res.status).toBe(200);
                const body = (await res.json()) as { result: { tools: Array<Record<string, unknown>> } };
                return body.result.tools;
            };
            const names = (tools: Array<Record<string, unknown>>) => tools.map((tool) => tool.name as string);

            const readerTools = await listed(reader);
            expect(names(readerTools)).toContain('alphaspace_read_tool');
            expect(names(readerTools)).toContain('alphaspace_deploy');
            expect(names(readerTools)).not.toContain('alphaspace_write_tool');
            expect(names(readerTools)).not.toContain('alphaspace_legacy_tool');
            expect(names(readerTools)).toContain('sp_task_show');

            const bothTools = await listed(both);
            expect(names(bothTools)).toContain('alphaspace_read_tool');
            expect(names(bothTools)).toContain('alphaspace_write_tool');
            expect(names(bothTools)).not.toContain('alphaspace_legacy_tool');

            const writerTools = await listed(writer);
            expect(names(writerTools)).toContain('alphaspace_deploy');
            expect(names(writerTools)).not.toContain('alphaspace_read_tool');
            expect(names(writerTools)).not.toContain('alphaspace_write_tool');
            expect(names(writerTools)).not.toContain('alphaspace_legacy_tool');

            const noReadTools = await listed(noRead);
            expect(names(noReadTools)).not.toContain('alphaspace_read_tool');
            expect(names(noReadTools)).not.toContain('alphaspace_write_tool');
            expect(names(noReadTools)).not.toContain('alphaspace_legacy_tool');
            expect(names(noReadTools)).toContain('alphaspace_deploy');

            const operatorTools = await listed();
            expect(names(operatorTools)).toContain('alphaspace_read_tool');
            expect(names(operatorTools)).toContain('alphaspace_write_tool');
            expect(names(operatorTools)).toContain('alphaspace_legacy_tool');
            expect(names(operatorTools)).toContain('alphaspace_deploy');
            // Internal origin/effect metadata never leaks into the public descriptor shape.
            for (const tool of [...readerTools, ...bothTools, ...operatorTools]) {
                expect('origin' in tool).toBe(false);
                expect('effect' in tool).toBe(false);
            }
        });
    } finally {
        if (previousCallers === undefined) removeEnvVar('SPUR_CALLERS_FILE');
        else setEnvVar('SPUR_CALLERS_FILE', previousCallers);
        rmSync(temp, { recursive: true, force: true });
        rmSync(alpha, { recursive: true, force: true });
    }
});

test('1716 AC2/AC3: root manifest calls enforce scope before warm, forward caller bearer and audit once', async () => {
    const alpha = project('alpha-1716s', { namespace: 'alphaspace' });
    writeManifest(alpha, 'alphaspace', MANIFEST_1716);
    const temp = mkdtempSync(join(tmpdir(), 'gw-1716-root-'));
    const registryPath = join(temp, 'callers.json');
    const previousCallers = getEnvVar('SPUR_CALLERS_FILE');
    setEnvVar('SPUR_CALLERS_FILE', registryPath);
    const reader = issueCaller({ callerId: 'reader-1716s', scopes: ['mcp:read'], registryPath }).token;
    const writer = issueCaller({ callerId: 'writer-1716s', scopes: ['mcp:write'], registryPath }).token;
    const started: string[] = [];
    const events: GatewayEvent[] = [];
    const failures: GatewayMcpCallFailure[] = [];
    const up = upstream('ok');
    try {
        await withGateway(
            {
                projects: [alpha],
                portFor: () => up.port,
                token: TOKEN,
                onEnsure: (path) => started.push(path),
                onEvent: (event) => events.push(event),
                onMcpCallFailed: (failure) => failures.push(failure),
            },
            async (call) => {
                const allowed = await call('tools/call', { name: 'alphaspace_read_tool', arguments: {} }, reader, {
                    'X-Spur-Actor': 'spoofed',
                });
                expect(allowed.status).toBe(200);
                expect(up.seen).toHaveLength(1);
                expect(up.seen[0]).toMatchObject({ tool: 'alphaspace_read_tool', auth: `Bearer ${reader}` });
                expect(up.seen[0]?.actor).toBeNull();

                const forbidden = await call('tools/call', { name: 'alphaspace_write_tool', arguments: {} }, reader, {
                    'X-Spur-Actor': 'spoofed',
                });
                expect(forbidden.status).toBe(403);
                expect(forbidden.headers.get('x-spur-mcp-error')).toBe('forbidden');
                const body = (await forbidden.json()) as { error: { code: number; message: string } };
                expect(body.error.code).toBe(-32000);
                expect(body.error.message).toContain('mcp:write');
                expect(started).toEqual([alpha]);
                expect(up.seen).toHaveLength(1);
                expect(failures).toHaveLength(1);
                expect(failures[0]).toMatchObject({
                    entry: { path: alpha },
                    tool: 'alphaspace_write_tool',
                    reason: 'forbidden_scope',
                    actor: 'reader-1716s',
                });
                expect(JSON.stringify(failures)).not.toContain(reader);
                expect(events.find((event) => event.kind === 'mcp.call.failed')?.reason).toBe('forbidden_scope');

                const writeOk = await call('tools/call', { name: 'alphaspace_write_tool', arguments: {} }, writer);
                expect(writeOk.status).toBe(200);
                expect(up.seen[1]).toMatchObject({ tool: 'alphaspace_write_tool', auth: `Bearer ${writer}` });
                expect(failures).toHaveLength(1);

                const warmedBeforeDeny = started.length;
                const deniedRead = await call('tools/call', { name: 'alphaspace_read_tool', arguments: {} }, writer);
                expect(deniedRead.status).toBe(403);
                expect(started).toHaveLength(warmedBeforeDeny);
                expect(failures).toHaveLength(2);
                expect(failures[1]?.actor).toBe('writer-1716s');
            },
        );

        const forbiddenUp = upstream('forbidden');
        const beta = project('beta-1716f', { namespace: 'betaspace', workflow: 'deploy' });
        const typedEvents: GatewayEvent[] = [];
        const typedFailures: GatewayMcpCallFailure[] = [];
        try {
            await withGateway(
                {
                    projects: [beta],
                    portFor: () => forbiddenUp.port,
                    token: TOKEN,
                    onEvent: (event) => typedEvents.push(event),
                    onMcpCallFailed: (failure) => typedFailures.push(failure),
                },
                async (call) => {
                    const res = await call('tools/call', { name: 'betaspace_deploy', arguments: {} }, reader);
                    expect(res.status).toBe(403);
                    expect(res.headers.get('x-spur-mcp-error')).toBe('forbidden');
                    const body = (await res.json()) as { error: { code: number; message: string } };
                    expect(body.error.code).toBe(-32000);
                    expect(body.error.message).toContain('mcp:write');
                    expect(forbiddenUp.seen[0]?.auth).toBe(`Bearer ${reader}`);
                    // Upstream handled the attempt: the gateway must not duplicate its ledger row.
                    expect(typedFailures).toEqual([]);
                    expect(typedEvents.find((event) => event.kind === 'mcp.call.failed')?.reason).toBe(
                        'upstream-refused',
                    );
                },
            );
        } finally {
            forbiddenUp.server.stop(true);
            rmSync(beta, { recursive: true, force: true });
        }
    } finally {
        up.server.stop(true);
        if (previousCallers === undefined) removeEnvVar('SPUR_CALLERS_FILE');
        else setEnvVar('SPUR_CALLERS_FILE', previousCallers);
        rmSync(temp, { recursive: true, force: true });
        rmSync(alpha, { recursive: true, force: true });
    }
});

test('1716 AC2: project-limited caller is refused the forbidden project before warm on root and prefix', async () => {
    const alpha = project('alpha-1716p', { namespace: 'alphaspace' });
    const beta = project('beta-1716p', { namespace: 'betaspace' });
    writeManifest(alpha, 'alphaspace', MANIFEST_1716);
    writeManifest(beta, 'betaspace', MANIFEST_1716);
    const temp = mkdtempSync(join(tmpdir(), 'gw-1716-project-'));
    const projectsFile = join(temp, 'projects.json');
    writeFileSync(
        projectsFile,
        JSON.stringify({
            schema_version: 1,
            projects: [
                { name: 'alpha-1716p', path: alpha, host: 'localhost', port: 0, prefix: '/alpha' },
                { name: 'beta-1716p', path: beta, host: 'localhost', port: 0, prefix: '/beta' },
            ],
        }),
    );
    const registryPath = join(temp, 'callers.json');
    const previousCallers = getEnvVar('SPUR_CALLERS_FILE');
    const previousProjects = getEnvVar('SPUR_PROJECTS_FILE');
    setEnvVar('SPUR_CALLERS_FILE', registryPath);
    setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
    let ensureCalls = 0;
    let forwardCalls = 0;
    const events: GatewayEvent[] = [];
    const gateway = startGateway({
        port: 0,
        host: '127.0.0.1',
        mcp: { enabled: true, tokenEnv: TOKEN_VAR, env: { [TOKEN_VAR]: TOKEN } },
        deps: {
            port: 0,
            onEvent: (event) => events.push(event),
            listProjects: async () =>
                [
                    { name: 'alpha-1716p', path: alpha, host: 'localhost', port: 0, prefix: '/alpha' },
                    { name: 'beta-1716p', path: beta, host: 'localhost', port: 0, prefix: '/beta' },
                ] as never,
            ensureUpstream: async () => {
                ensureCalls += 1;
                return 4016;
            },
            fetchUpstream: (async () => {
                forwardCalls += 1;
                return Response.json({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'ok' }] } });
            }) as unknown as typeof fetch,
        },
    });
    try {
        const limited = issueCaller({
            callerId: 'limited-1716p',
            scopes: ['mcp:read', 'mcp:write'],
            projects: ['alpha'],
            registryPath,
        }).token;
        const post = (url: string, body: unknown) =>
            fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Mcp-Protocol-Version': MIN_MCP_PROTOCOL_VERSION,
                    Authorization: `Bearer ${limited}`,
                    'X-Spur-Actor': 'spoofed',
                },
                body: JSON.stringify(body),
            });
        const rootForbidden = await post(`${gateway.url}/mcp`, {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'betaspace_read_tool', arguments: {} },
        });
        expect(rootForbidden.status).toBe(403);
        expect(ensureCalls).toBe(0);
        expect(forwardCalls).toBe(0);
        expect(await rootForbidden.text()).toContain('not permitted');

        const prefixForbidden = await post(`${gateway.url}/beta/mcp`, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
        expect(prefixForbidden.status).toBe(403);
        expect(prefixForbidden.headers.get('x-spur-mcp-error')).toBe('forbidden');
        expect(((await prefixForbidden.json()) as { error: { code: string } }).error.code).toBe('FORBIDDEN');
        expect(ensureCalls).toBe(0);
        expect(forwardCalls).toBe(0);
        expect(
            events.some((event) => event.kind === 'mcp.request.rejected' && event.reason === 'forbidden_scope'),
        ).toBe(true);

        const prefixAllowed = await post(`${gateway.url}/alpha/mcp`, {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/list',
        });
        expect(prefixAllowed.status).toBe(200);
        expect(ensureCalls).toBe(1);
        expect(forwardCalls).toBe(1);
    } finally {
        gateway.stop();
        if (previousCallers === undefined) removeEnvVar('SPUR_CALLERS_FILE');
        else setEnvVar('SPUR_CALLERS_FILE', previousCallers);
        if (previousProjects === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
        else setEnvVar('SPUR_PROJECTS_FILE', previousProjects);
        rmSync(temp, { recursive: true, force: true });
        rmSync(alpha, { recursive: true, force: true });
        rmSync(beta, { recursive: true, force: true });
    }
});

test('1716 AC2/AC3: prefixed effect denial never spawns and root denial never warms', async () => {
    const alpha = project('alpha-1716e', { namespace: 'alphaspace' });
    writeManifest(alpha, 'alphaspace', MANIFEST_1716);
    const registryPath = join(alpha, 'callers.json');
    const previous = getEnvVar('SPUR_CALLERS_FILE');
    setEnvVar('SPUR_CALLERS_FILE', registryPath);
    const events: Array<{ name: string; payload: Record<string, unknown> }> = [];
    const spawns: Array<{ command: string; args?: string[] }> = [];
    const app = new Hono();
    mcpModule.mount(app, {
        cwd: alpha,
        fs: createNodeFileSystem(),
        env: { [TOKEN_VAR]: TOKEN },
        bootConfig: () => ({ auth: { tokenEnv: TOKEN_VAR }, mcp: { enabled: true } }),
        eventBus: () => ({ emit: (name: string, payload: Record<string, unknown>) => events.push({ name, payload }) }),
        logger: { warn: () => {} },
        processExecutor: () => ({
            run: async (opts: { command: string; args?: string[] }) => {
                spawns.push({ command: opts.command, ...(opts.args === undefined ? {} : { args: opts.args }) });
                return {
                    command: opts.command,
                    args: opts.args ?? [],
                    exitCode: 0,
                    stdout: 'ok',
                    stderr: '',
                    durationMs: 1,
                    outcome: 'exit',
                };
            },
        }),
    } as unknown as ServerContext);
    const up = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
    let ensures = 0;
    const gateway = startGateway({
        host: '127.0.0.1',
        port: 0,
        mcp: { enabled: true, tokenEnv: TOKEN_VAR, env: { [TOKEN_VAR]: TOKEN } },
        deps: {
            port: 0,
            listProjects: async () => [{ name: 'alpha', path: alpha, prefix: '/alpha' }] as never,
            ensureUpstream: async () => {
                ensures += 1;
                return up.port ?? 0;
            },
        },
    });
    try {
        const reader = issueCaller({ callerId: 'reader-1716e', scopes: ['mcp:read'], registryPath }).token;
        const post = (url: string, body: unknown) =>
            fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Mcp-Protocol-Version': MIN_MCP_PROTOCOL_VERSION,
                    Authorization: `Bearer ${reader}`,
                },
                body: JSON.stringify(body),
            });
        const permitted = await post(`${gateway.url}/mcp`, {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'alphaspace_read_tool', arguments: {} },
        });
        expect(permitted.status).toBe(200);
        expect(spawns).toHaveLength(1);
        const called = events.filter((event) => event.name === 'mcp.tool.called').at(-1);
        expect(called?.payload).toMatchObject({
            tool: 'alphaspace_read_tool',
            origin: 'manifest',
            access: 'read',
            actor: 'reader-1716e',
            via: 'gateway',
            outcome: 'ok',
        });

        const prefixDenied = await post(`${gateway.url}/alpha/mcp`, {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'alphaspace_write_tool', arguments: {} },
        });
        expect(prefixDenied.status).toBe(403);
        expect(spawns).toHaveLength(1);
        const failed = events.filter((event) => event.name === 'mcp.tool.failed').at(-1);
        expect(failed?.payload).toMatchObject({
            tool: 'alphaspace_write_tool',
            origin: 'manifest',
            access: 'write',
            outcome: 'refused',
            errorCode: 'forbidden_scope',
            actor: 'reader-1716e',
        });

        ensures = 0;
        const rootDenied = await post(`${gateway.url}/mcp`, {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'alphaspace_write_tool', arguments: {} },
        });
        expect(rootDenied.status).toBe(403);
        expect(ensures).toBe(0);
        expect(spawns).toHaveLength(1);
        expect(events.filter((event) => event.name === 'mcp.tool.failed')).toHaveLength(1);
    } finally {
        gateway.stop();
        up.stop(true);
        if (previous === undefined) removeEnvVar('SPUR_CALLERS_FILE');
        else setEnvVar('SPUR_CALLERS_FILE', previous);
        rmSync(alpha, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// B94 1717 — scoped manifest MCP delegation integrated proof: real HTTP on the
// direct project endpoint, the gateway root and the prefixed gateway route;
// two isolated namespace projects; synthetic credentials; a temp caller registry
// and actual marker subprocesses (no operator config, no real token).
// ---------------------------------------------------------------------------

const B94_TOKEN = 'b94-e2e-operator-token-1717';
const B94_TOKEN_VAR = 'SPUR_B94_E2E_OPERATOR_TOKEN';

interface B94Event {
    name: string;
    payload: Record<string, unknown>;
}

interface B94Project {
    name: string;
    namespace: string;
    prefix: string;
    path: string;
    port: number;
    server: ReturnType<typeof Bun.serve>;
    ctx: ServerContext;
    events: B94Event[];
    markerPath: string;
    envMarkerPath: string;
    manifestPath: string;
    scriptPath: string;
}

interface B94MarkerRun {
    label: string;
    cwd: string;
    args: string[];
    pid?: string;
}

interface B94Gateway {
    url: string;
    events: GatewayEvent[];
    failures: GatewayMcpCallFailure[];
    counters: { warm: string[]; forward: number };
    hooks: { beforeForward?: () => void };
}

function writeB94MarkerScript(root: string): string {
    const path = join(root, 'b94-marker.sh');
    writeFileSync(
        path,
        `#!/bin/sh
marker="$1"; label="$2"; mode="$3"; shift 3
if [ "$mode" = "timeout" ]; then
  {
    printf 'label=%s\\n' "$label"
    printf 'cwd=%s\\n' "$PWD"
    printf 'pid=%s\\n' "$$"
  } >> "$marker"
  sleep 5
  exit 0
fi
if [ "$mode" = "oversize" ]; then
  awk 'BEGIN{for(i=0;i<1100000;i++)printf "x"}'
  exit 0
fi
if [ "$mode" = "nonzero" ]; then
  printf 'RAW_CHILD_STDERR_B94_CANARY\\n' >&2
  exit 3
fi
if [ "$mode" = "badjson" ]; then
  printf 'RAW_INVALID_JSON_B94_CANARY'
  exit 0
fi
{
  printf 'label=%s\\n' "$label"
  printf 'cwd=%s\\n' "$PWD"
  for arg in "$@"; do printf 'arg=%s\\n' "$arg"; done
  if [ "$mode" = "env" ]; then env; fi
} >> "$marker"
printf 'ok:%s\\n' "$label"
`,
    );
    chmodSync(path, 0o755);
    return path;
}

function b94ManifestYaml(input: {
    script: string;
    marker: string;
    envMarker: string;
    namespace: string;
    readEffect: 'read' | 'write' | 'none';
}): string {
    const { script, marker, envMarker, namespace, readEffect } = input;
    const command = (target: string, toolLabel: string, mode: string): string =>
        `[${[JSON.stringify(script), JSON.stringify(target), toolLabel, mode].join(', ')}]`;
    const label = (tool: string): string => JSON.stringify(`${namespace}_${tool}`);
    const readAnnotations =
        readEffect === 'write'
            ? '{ readOnlyHint: false, destructiveHint: false, idempotentHint: false }'
            : '{ readOnlyHint: true, destructiveHint: false, idempotentHint: true }';
    return [
        'schema_version: 1',
        'tools:',
        '  - name: read_tool',
        '    description: Delegated read',
        ...(readEffect === 'none' ? [] : [`    effect: ${readEffect}`]),
        `    annotations: ${readAnnotations}`,
        '    params:',
        '      msg: { type: string }',
        `    command: ${command(marker, label('read_tool'), 'ok')}`,
        '    args:',
        '      msg: ["{value}"]',
        '  - name: write_tool',
        '    description: Delegated write',
        '    effect: write',
        '    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }',
        `    command: ${command(marker, label('write_tool'), 'ok')}`,
        '  - name: legacy_tool',
        '    description: Legacy operator tool',
        '    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }',
        `    command: ${command(marker, label('legacy_tool'), 'ok')}`,
        '  - name: env_tool',
        '    description: Environment probe read',
        '    effect: read',
        '    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }',
        `    command: ${command(envMarker, label('env_tool'), 'env')}`,
        '  - name: slow_tool',
        '    description: Timeout probe',
        '    effect: read',
        '    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }',
        '    timeoutMs: 1000',
        `    command: ${command(marker, label('slow_tool'), 'timeout')}`,
        '  - name: big_tool',
        '    description: Oversized output probe',
        '    effect: read',
        '    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }',
        `    command: ${command(marker, label('big_tool'), 'oversize')}`,
        '  - name: fail_tool',
        '    description: Nonzero exit probe',
        '    effect: read',
        '    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }',
        `    command: ${command(marker, label('fail_tool'), 'nonzero')}`,
        '  - name: badjson_tool',
        '    description: Invalid JSON probe',
        '    effect: read',
        '    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }',
        '    output: json',
        `    command: ${command(marker, label('badjson_tool'), 'badjson')}`,
        '  - name: unknown_effect',
        '    description: Invalid unknown effect',
        '    effect: admin',
        '    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }',
        `    command: ${command(marker, label('unknown_effect'), 'ok')}`,
        '  - name: read_destructive',
        '    description: Invalid read with destructive hint',
        '    effect: read',
        '    annotations: { readOnlyHint: true, destructiveHint: true, idempotentHint: true }',
        `    command: ${command(marker, label('read_destructive'), 'ok')}`,
        '  - name: write_ro',
        '    description: Invalid write with read-only hint',
        '    effect: write',
        '    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }',
        `    command: ${command(marker, label('write_ro'), 'ok')}`,
        '',
    ].join('\n');
}

function writeB94Manifest(project: B94Project, readEffect: 'read' | 'write' | 'none'): void {
    writeFileSync(
        project.manifestPath,
        b94ManifestYaml({
            script: project.scriptPath,
            marker: project.markerPath,
            envMarker: project.envMarkerPath,
            namespace: project.namespace,
            readEffect,
        }),
    );
}

function createB94Project(input: {
    root: string;
    name: string;
    namespace: string;
    prefix: string;
    scriptPath: string;
    workflow?: string;
}): B94Project {
    const dir = join(input.root, input.name);
    mkdirSync(join(dir, 'docs', 'tasks'), { recursive: true });
    mkdirSync(join(dir, 'plugins', input.namespace), { recursive: true });
    writeFileSync(join(dir, 'plugins', input.namespace, 'plugin.json'), JSON.stringify({ name: input.namespace }));
    if (input.workflow !== undefined) {
        mkdirSync(join(dir, '.spur', 'workflows'), { recursive: true });
        writeFileSync(
            join(dir, '.spur', 'workflows', `${input.workflow}.yaml`),
            [
                `name: ${input.workflow}`,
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
    const events: B94Event[] = [];
    const ctx = {
        cwd: dir,
        fs: createNodeFileSystem(),
        env: { [B94_TOKEN_VAR]: B94_TOKEN },
        bootConfig: () => ({ auth: { tokenEnv: B94_TOKEN_VAR }, mcp: { enabled: true } }),
        eventBus: () => ({
            emit: (name: string, payload: Record<string, unknown>) => {
                events.push({ name, payload });
            },
        }),
        logger: { warn: () => {}, debug: () => {}, info: () => {}, error: () => {} },
    } as unknown as ServerContext;
    const app = new Hono();
    mcpModule.mount(app, ctx);
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
    const project: B94Project = {
        name: input.name,
        namespace: input.namespace,
        prefix: input.prefix,
        path: dir,
        port: server.port ?? 0,
        server,
        ctx,
        events,
        markerPath: join(input.root, `${input.name}-marker.log`),
        envMarkerPath: join(input.root, `${input.name}-env-marker.log`),
        manifestPath: join(dir, 'plugins', input.namespace, 'mcp-tools.yaml'),
        scriptPath: input.scriptPath,
    };
    writeB94Manifest(project, 'read');
    return project;
}

function b94MarkerRuns(markerPath: string): B94MarkerRun[] {
    if (!existsSync(markerPath)) return [];
    const runs: B94MarkerRun[] = [];
    let current: B94MarkerRun | undefined;
    for (const line of readFileSync(markerPath, 'utf8').split('\n')) {
        if (line === '') continue;
        if (line.startsWith('label=')) {
            current = { label: line.slice('label='.length), cwd: '', args: [] };
            runs.push(current);
            continue;
        }
        if (current === undefined) continue;
        if (line.startsWith('cwd=')) current.cwd = line.slice('cwd='.length);
        else if (line.startsWith('arg=')) current.args.push(line.slice('arg='.length));
        else if (line.startsWith('pid=')) current.pid = line.slice('pid='.length);
    }
    return runs;
}

function writeB94ProjectsFile(path: string, projects: B94Project[]): void {
    writeFileSync(
        path,
        JSON.stringify({
            schema_version: 1,
            projects: projects.map((project) => ({
                name: project.name,
                path: project.path,
                host: 'localhost',
                port: 0,
                prefix: project.prefix,
            })),
        }),
    );
}

function withB94ProcessEnv(registryPath: string, projectsFile: string): () => void {
    const previousCallers = getEnvVar('SPUR_CALLERS_FILE');
    const previousProjects = getEnvVar('SPUR_PROJECTS_FILE');
    const previousToken = getEnvVar(B94_TOKEN_VAR);
    setEnvVar('SPUR_CALLERS_FILE', registryPath);
    setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
    // Export the synthetic operator token too: the child env must blank it rather than inherit it.
    setEnvVar(B94_TOKEN_VAR, B94_TOKEN);
    return () => {
        if (previousCallers === undefined) removeEnvVar('SPUR_CALLERS_FILE');
        else setEnvVar('SPUR_CALLERS_FILE', previousCallers);
        if (previousProjects === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
        else setEnvVar('SPUR_PROJECTS_FILE', previousProjects);
        if (previousToken === undefined) removeEnvVar(B94_TOKEN_VAR);
        else setEnvVar(B94_TOKEN_VAR, previousToken);
    };
}

async function withB94Gateway(projects: B94Project[], run: (gateway: B94Gateway) => Promise<void>): Promise<void> {
    const events: GatewayEvent[] = [];
    const failures: GatewayMcpCallFailure[] = [];
    const counters = { warm: [] as string[], forward: 0 };
    const hooks: { beforeForward?: () => void } = {};
    const entries = projects.map((project) => ({
        name: project.name,
        path: project.path,
        host: 'localhost',
        port: 0,
        prefix: project.prefix,
    }));
    const byPath = new Map(projects.map((project) => [project.path, project]));
    const handle = startGateway({
        port: 0,
        host: '127.0.0.1',
        mcp: { enabled: true, tokenEnv: B94_TOKEN_VAR, env: { [B94_TOKEN_VAR]: B94_TOKEN } },
        deps: {
            port: 0,
            onEvent: (event) => events.push(event),
            onMcpCallFailed: (failure) => failures.push(failure),
            listProjects: async () => entries as never,
            ensureUpstream: async (entry) => {
                counters.warm.push(entry.path);
                const project = byPath.get(entry.path);
                if (project === undefined) throw new Error(`no B94 fixture for ${entry.path}`);
                return project.port;
            },
            fetchUpstream: (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
                hooks.beforeForward?.();
                counters.forward += 1;
                return fetch(input, init);
            }) as unknown as typeof fetch,
        },
    });
    try {
        await run({ url: handle.url, events, failures, counters, hooks });
    } finally {
        handle.stop();
    }
}

function b94Mcp(
    url: string,
    token: string,
    method: string,
    params?: unknown,
    headers?: Record<string, string>,
): Promise<Response> {
    return fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Mcp-Protocol-Version': MIN_MCP_PROTOCOL_VERSION,
            Authorization: `Bearer ${token}`,
            ...(headers ?? {}),
        },
        body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method,
            ...(params === undefined ? {} : { params }),
        }),
    });
}

function b94Call(
    url: string,
    token: string,
    name: string,
    args: Record<string, unknown> = {},
    headers?: Record<string, string>,
): Promise<Response> {
    return b94Mcp(url, token, 'tools/call', { name, arguments: args }, headers);
}

function b94List(url: string, token: string): Promise<Response> {
    return b94Mcp(url, token, 'tools/list');
}

interface B94ListBody {
    result: { tools: Array<Record<string, unknown> & { name: string }> };
}

interface B94ErrorBody {
    error: { code?: number | string; message?: string; errorCode?: string };
}

async function b94ToolNames(url: string, token: string): Promise<Array<Record<string, unknown> & { name: string }>> {
    const res = await b94List(url, token);
    expect(res.status).toBe(200);
    return ((await res.json()) as B94ListBody).result.tools;
}

function b94Forbidden(res: Response, needle?: string): Promise<void> {
    expect(res.status).toBe(403);
    expect(res.headers.get('x-spur-mcp-error')).toBe('forbidden');
    return res.json().then((body: unknown) => {
        const message = (body as B94ErrorBody).error.message ?? '';
        if (needle !== undefined) expect(message).toContain(needle);
    });
}

test('B94 1717 R1/R3/R4/R5/R10: scoped manifests resolve, invalid entries withhold, and direct/root/prefix discovery matches scopes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gw-b94-r1-'));
    const script = writeB94MarkerScript(root);
    const registryPath = join(root, 'callers.json');
    const projectsFile = join(root, 'projects.json');
    const alpha = createB94Project({
        root,
        name: 'alpha-b94',
        namespace: 'alphaspace17',
        prefix: '/alpha',
        scriptPath: script,
        workflow: 'deploy',
    });
    const beta = createB94Project({
        root,
        name: 'beta-b94',
        namespace: 'betaspace17',
        prefix: '/beta',
        scriptPath: script,
    });
    writeB94ProjectsFile(projectsFile, [alpha, beta]);
    const restoreEnv = withB94ProcessEnv(registryPath, projectsFile);
    try {
        const reader = issueCaller({ callerId: 'b94-reader-r1', scopes: ['mcp:read'], registryPath }).token;
        const writer = issueCaller({ callerId: 'b94-writer-r1', scopes: ['mcp:write'], registryPath }).token;
        const both = issueCaller({ callerId: 'b94-both-r1', scopes: ['mcp:read', 'mcp:write'], registryPath }).token;
        const worker = issueCaller({ callerId: 'b94-worker-r1', scopes: ['worker', 'a2a:send'], registryPath }).token;

        const catalog = await readMcpCatalog(alpha.ctx);
        expect(catalog.namespace).toBe('alphaspace17');
        expect(catalog.exposureIssues.map((issue) => issue.tool).sort()).toEqual([
            'alphaspace17_read_destructive',
            'alphaspace17_unknown_effect',
            'alphaspace17_write_ro',
        ]);
        const issuesByTool = new Map(catalog.exposureIssues.map((issue) => [issue.tool, issue]));
        for (const [tool, needle] of [
            ['alphaspace17_unknown_effect', 'effect'],
            ['alphaspace17_read_destructive', 'destructiveHint'],
            ['alphaspace17_write_ro', 'readOnlyHint'],
        ] as const) {
            const issue = issuesByTool.get(tool);
            expect(issue, tool).toBeDefined();
            expect(issue?.reason).toBe('invalid-manifest');
            expect(issue?.remedy).toContain(tool.slice('alphaspace17_'.length));
            expect(issue?.remedy).toContain(needle);
        }
        const validManifest = [
            'alphaspace17_read_tool',
            'alphaspace17_write_tool',
            'alphaspace17_legacy_tool',
            'alphaspace17_env_tool',
            'alphaspace17_slow_tool',
            'alphaspace17_big_tool',
            'alphaspace17_fail_tool',
            'alphaspace17_badjson_tool',
        ];
        expect([...catalog.manifestToolNames].sort()).toEqual([...validManifest].sort());

        await withB94Gateway([alpha, beta], async (gateway) => {
            const directAlpha = `http://127.0.0.1:${alpha.port}/mcp`;
            const rootUrl = `${gateway.url}/mcp`;
            const prefixAlpha = `${gateway.url}/alpha/mcp`;
            const namesOf = async (url: string, token: string): Promise<string[]> =>
                (await b94ToolNames(url, token)).map((tool) => tool.name);

            const readerDirect = await b94ToolNames(directAlpha, reader);
            expect(readerDirect.map((tool) => tool.name)).toContain('alphaspace17_read_tool');
            expect(readerDirect.map((tool) => tool.name)).toContain('alphaspace17_deploy');
            expect(readerDirect.map((tool) => tool.name)).toContain('sp_task_show');
            expect(await namesOf(directAlpha, reader)).not.toContain('alphaspace17_write_tool');
            expect(await namesOf(directAlpha, reader)).not.toContain('alphaspace17_legacy_tool');
            expect(await namesOf(directAlpha, reader)).not.toContain('alphaspace17_unknown_effect');
            expect(await namesOf(directAlpha, reader)).not.toContain('alphaspace17_read_destructive');
            expect(await namesOf(directAlpha, reader)).not.toContain('alphaspace17_write_ro');

            const bothDirect = await namesOf(directAlpha, both);
            expect(bothDirect).toContain('alphaspace17_read_tool');
            expect(bothDirect).toContain('alphaspace17_write_tool');
            expect(bothDirect).toContain('alphaspace17_deploy');
            expect(bothDirect).not.toContain('alphaspace17_legacy_tool');
            expect(bothDirect).not.toContain('alphaspace17_unknown_effect');

            await b94Forbidden(await b94List(directAlpha, writer), 'mcp:read');
            await b94Forbidden(await b94List(directAlpha, worker), 'mcp:read');

            const readerRoot = await b94ToolNames(rootUrl, reader);
            expect(readerRoot.map((tool) => tool.name)).toContain('alphaspace17_read_tool');
            expect(readerRoot.map((tool) => tool.name)).toContain('betaspace17_read_tool');
            expect(readerRoot.map((tool) => tool.name)).toContain('alphaspace17_deploy');
            expect(readerRoot.map((tool) => tool.name)).toContain('sp_task_show');
            expect(readerRoot.map((tool) => tool.name)).not.toContain('alphaspace17_write_tool');
            expect(readerRoot.map((tool) => tool.name)).not.toContain('alphaspace17_legacy_tool');
            expect(readerRoot.map((tool) => tool.name)).not.toContain('betaspace17_write_tool');
            expect(readerRoot.map((tool) => tool.name)).not.toContain('alphaspace17_unknown_effect');

            const bothRoot = await namesOf(rootUrl, both);
            expect(bothRoot).toContain('alphaspace17_read_tool');
            expect(bothRoot).toContain('alphaspace17_write_tool');
            expect(bothRoot).toContain('betaspace17_write_tool');
            expect(bothRoot).not.toContain('alphaspace17_legacy_tool');
            expect(bothRoot).not.toContain('alphaspace17_read_destructive');

            const writerRoot = await b94ToolNames(rootUrl, writer);
            expect(writerRoot.map((tool) => tool.name)).toContain('alphaspace17_deploy');
            expect(writerRoot.map((tool) => tool.name)).not.toContain('alphaspace17_read_tool');
            expect(writerRoot.map((tool) => tool.name)).not.toContain('alphaspace17_write_tool');
            expect(writerRoot.map((tool) => tool.name)).not.toContain('alphaspace17_legacy_tool');
            const workerRoot = await b94ToolNames(rootUrl, worker);
            expect(workerRoot.map((tool) => tool.name)).toContain('alphaspace17_deploy');
            expect(workerRoot.map((tool) => tool.name)).not.toContain('alphaspace17_read_tool');
            expect(workerRoot.map((tool) => tool.name)).not.toContain('alphaspace17_write_tool');
            expect(workerRoot.map((tool) => tool.name)).not.toContain('alphaspace17_legacy_tool');

            const operatorRoot = await b94ToolNames(rootUrl, B94_TOKEN);
            for (const name of [...validManifest, 'alphaspace17_deploy', 'sp_task_show']) {
                expect(operatorRoot.map((tool) => tool.name)).toContain(name);
            }
            expect(operatorRoot.map((tool) => tool.name)).toContain('betaspace17_read_tool');
            expect(operatorRoot.map((tool) => tool.name)).toContain('betaspace17_write_tool');
            expect(operatorRoot.map((tool) => tool.name)).toContain('betaspace17_legacy_tool');
            expect(operatorRoot.map((tool) => tool.name)).not.toContain('alphaspace17_unknown_effect');
            expect(operatorRoot.map((tool) => tool.name)).not.toContain('alphaspace17_read_destructive');
            expect(operatorRoot.map((tool) => tool.name)).not.toContain('alphaspace17_write_ro');
            const operatorDirect = await b94ToolNames(directAlpha, B94_TOKEN);
            expect(operatorDirect.map((tool) => tool.name)).toContain('alphaspace17_legacy_tool');
            expect(operatorDirect.map((tool) => tool.name)).not.toContain('alphaspace17_write_ro');
            const operatorPrefix = await b94ToolNames(prefixAlpha, B94_TOKEN);
            expect(operatorPrefix.map((tool) => tool.name)).toContain('alphaspace17_legacy_tool');
            expect(operatorPrefix.map((tool) => tool.name)).toContain('alphaspace17_deploy');
            expect(operatorPrefix.map((tool) => tool.name)).not.toContain('betaspace17_read_tool');

            // Internal routing metadata never leaks into the public descriptor shape (R1/R5).
            for (const tool of [
                ...readerDirect,
                ...readerRoot,
                ...operatorRoot,
                ...operatorDirect,
                ...operatorPrefix,
            ]) {
                expect('origin' in tool).toBe(false);
                expect('effect' in tool).toBe(false);
            }
            // Built-in and workflow migration compatibility (R10).
            const workflowTool = operatorRoot.find((tool) => tool.name === 'alphaspace17_deploy');
            expect(workflowTool?.annotations).toEqual({
                readOnlyHint: false,
                destructiveHint: false,
                idempotentHint: false,
            });
            const builtinTool = operatorRoot.find((tool) => tool.name === 'sp_task_show');
            expect((builtinTool?.inputSchema as { required?: string[] } | undefined)?.required).toContain('project');

            const prefixReader = await b94ToolNames(prefixAlpha, reader);
            expect(prefixReader.map((tool) => tool.name)).toContain('alphaspace17_read_tool');
            expect(prefixReader.map((tool) => tool.name)).toContain('alphaspace17_deploy');
            expect(prefixReader.map((tool) => tool.name)).not.toContain('alphaspace17_write_tool');
            expect(prefixReader.map((tool) => tool.name)).not.toContain('alphaspace17_legacy_tool');
            const prefixBoth = await namesOf(prefixAlpha, both);
            expect(prefixBoth).toContain('alphaspace17_read_tool');
            expect(prefixBoth).toContain('alphaspace17_write_tool');
            expect(prefixBoth).not.toContain('alphaspace17_legacy_tool');
            await b94Forbidden(await b94List(prefixAlpha, writer), 'mcp:read');

            // AC3: an unclassified tool with readOnlyHint stays operator-only and never delegates.
            const runs = () => b94MarkerRuns(alpha.markerPath).length;
            let count = runs();
            await b94Forbidden(
                await b94Call(directAlpha, both, 'alphaspace17_legacy_tool'),
                'delegated manifest effect',
            );
            expect(runs()).toBe(count);
            count = runs();
            const operatorLegacyDirect = await b94Call(directAlpha, B94_TOKEN, 'alphaspace17_legacy_tool');
            expect(operatorLegacyDirect.status).toBe(200);
            expect(runs()).toBe(count + 1);
            count = runs();
            const operatorLegacyRoot = await b94Call(rootUrl, B94_TOKEN, 'alphaspace17_legacy_tool');
            expect(operatorLegacyRoot.status).toBe(200);
            expect(runs()).toBe(count + 1);
            expect(b94MarkerRuns(alpha.markerPath).at(-1)?.cwd).toBe(realpathSync(alpha.path));
            const betaRunsBefore = b94MarkerRuns(beta.markerPath).length;
            expect((await b94Call(rootUrl, B94_TOKEN, 'betaspace17_read_tool')).status).toBe(200);
            expect(b94MarkerRuns(beta.markerPath)).toHaveLength(betaRunsBefore + 1);
            expect(b94MarkerRuns(beta.markerPath).at(-1)?.cwd).toBe(realpathSync(beta.path));
        });
    } finally {
        restoreEnv();
        alpha.server.stop(true);
        beta.server.stop(true);
        rmSync(root, { recursive: true, force: true });
    }
});

test('B94 1717 R2/R6/R8/R9: exact scopes, target binding, bounded marker subprocesses and sanitized audit on direct/root/prefix', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gw-b94-r9-'));
    const script = writeB94MarkerScript(root);
    const registryPath = join(root, 'callers.json');
    const projectsFile = join(root, 'projects.json');
    const alpha = createB94Project({
        root,
        name: 'alpha-b94',
        namespace: 'alphaspace17',
        prefix: '/alpha',
        scriptPath: script,
    });
    const beta = createB94Project({
        root,
        name: 'beta-b94',
        namespace: 'betaspace17',
        prefix: '/beta',
        scriptPath: script,
    });
    writeB94ProjectsFile(projectsFile, [alpha, beta]);
    const restoreEnv = withB94ProcessEnv(registryPath, projectsFile);
    try {
        const reader = issueCaller({ callerId: 'b94-reader-r9', scopes: ['mcp:read'], registryPath }).token;
        const writer = issueCaller({ callerId: 'b94-writer-r9', scopes: ['mcp:write'], registryPath }).token;
        const both = issueCaller({ callerId: 'b94-both-r9', scopes: ['mcp:read', 'mcp:write'], registryPath }).token;
        const worker = issueCaller({ callerId: 'b94-worker-r9', scopes: ['worker', 'a2a:send'], registryPath }).token;
        const workerOnly = issueCaller({ callerId: 'b94-worker-only-r9', scopes: ['worker'], registryPath }).token;
        const a2aOnly = issueCaller({ callerId: 'b94-a2a-only-r9', scopes: ['a2a:send'], registryPath }).token;
        const limited = issueCaller({
            callerId: 'b94-limited-r9',
            scopes: ['mcp:read', 'mcp:write'],
            projects: ['alpha-b94'],
            registryPath,
        }).token;

        const directAlpha = `http://127.0.0.1:${alpha.port}/mcp`;
        const directBeta = `http://127.0.0.1:${beta.port}/mcp`;
        const alphaRuns = () => b94MarkerRuns(alpha.markerPath);
        const betaRuns = () => b94MarkerRuns(beta.markerPath);
        const secretArg = 'B94-ARG-CANARY-1717;$(id) --literal';

        await withB94Gateway([alpha, beta], async (gateway) => {
            const rootUrl = `${gateway.url}/mcp`;
            const prefixAlpha = `${gateway.url}/alpha/mcp`;
            const prefixBeta = `${gateway.url}/beta/mcp`;

            for (const [label, url] of [
                ['direct', directAlpha],
                ['root', rootUrl],
                ['prefixed', prefixAlpha],
            ] as const) {
                let count = alphaRuns().length;
                const readerRead = await b94Call(url, reader, 'alphaspace17_read_tool');
                expect(readerRead.status, `${label} reader read`).toBe(200);
                expect(alphaRuns().length, `${label} reader spawn`).toBe(count + 1);
                count = alphaRuns().length;
                await b94Forbidden(await b94Call(url, reader, 'alphaspace17_write_tool'), 'mcp:write');
                expect(alphaRuns().length, `${label} reader write denied`).toBe(count);
                await b94Forbidden(await b94Call(url, reader, 'alphaspace17_legacy_tool'), 'delegated manifest effect');
                expect(alphaRuns().length, `${label} reader legacy denied`).toBe(count);

                count = alphaRuns().length;
                expect((await b94Call(url, writer, 'alphaspace17_write_tool')).status, `${label} writer write`).toBe(
                    200,
                );
                expect(alphaRuns().length, `${label} writer spawn`).toBe(count + 1);
                count = alphaRuns().length;
                await b94Forbidden(await b94Call(url, writer, 'alphaspace17_read_tool'), 'mcp:read');
                await b94Forbidden(await b94Call(url, writer, 'alphaspace17_legacy_tool'), 'delegated manifest effect');
                expect(alphaRuns().length, `${label} writer denied`).toBe(count);

                count = alphaRuns().length;
                expect((await b94Call(url, both, 'alphaspace17_read_tool')).status, `${label} both read`).toBe(200);
                expect((await b94Call(url, both, 'alphaspace17_write_tool')).status, `${label} both write`).toBe(200);
                expect(alphaRuns().length, `${label} both spawns`).toBe(count + 2);
                count = alphaRuns().length;
                await b94Forbidden(await b94Call(url, both, 'alphaspace17_legacy_tool'), 'delegated manifest effect');
                expect(alphaRuns().length, `${label} both legacy denied`).toBe(count);

                count = alphaRuns().length;
                for (const nonMcpToken of [worker, workerOnly, a2aOnly]) {
                    await b94Forbidden(await b94Call(url, nonMcpToken, 'alphaspace17_read_tool'), 'mcp:read');
                    await b94Forbidden(await b94Call(url, nonMcpToken, 'alphaspace17_write_tool'), 'mcp:write');
                    await b94Forbidden(
                        await b94Call(url, nonMcpToken, 'alphaspace17_legacy_tool'),
                        'delegated manifest effect',
                    );
                }
                expect(alphaRuns().length, `${label} non-MCP callers denied`).toBe(count);
            }

            // R6: project restriction + original bearer forwarding + ignored spoofed actor.
            let count = alphaRuns().length;
            const limitedDirectOk = await b94Call(
                directAlpha,
                limited,
                'alphaspace17_read_tool',
                {},
                { 'X-Spur-Actor': 'spoofed-actor-b94' },
            );
            expect(limitedDirectOk.status).toBe(200);
            expect(alphaRuns().length).toBe(count + 1);
            expect(alpha.events.filter((event) => event.name === 'mcp.tool.called').at(-1)?.payload).toMatchObject({
                tool: 'alphaspace17_read_tool',
                origin: 'manifest',
                access: 'read',
                actor: 'b94-limited-r9',
                via: 'direct',
                outcome: 'ok',
            });
            count = betaRuns().length;
            const limitedDirectForbidden = await b94Call(directBeta, limited, 'alphaspace17_read_tool');
            expect(limitedDirectForbidden.status).toBe(403);
            expect(await limitedDirectForbidden.text()).toContain('not permitted');
            expect(betaRuns().length).toBe(count);

            const warmBefore = gateway.counters.warm.length;
            const forwardBefore = gateway.counters.forward;
            const limitedRootOk = await b94Call(
                rootUrl,
                limited,
                'alphaspace17_read_tool',
                {},
                {
                    'X-Spur-Actor': 'spoofed-actor-b94',
                },
            );
            expect(limitedRootOk.status).toBe(200);
            expect(gateway.counters.warm.length).toBe(warmBefore + 1);
            expect(gateway.counters.forward).toBe(forwardBefore + 1);
            expect(alpha.events.filter((event) => event.name === 'mcp.tool.called').at(-1)?.payload).toMatchObject({
                tool: 'alphaspace17_read_tool',
                actor: 'b94-limited-r9',
                via: 'gateway',
                outcome: 'ok',
            });
            const rootWarm = gateway.counters.warm.length;
            const rootForward = gateway.counters.forward;
            const limitedRootForbidden = await b94Call(rootUrl, limited, 'betaspace17_read_tool');
            expect(limitedRootForbidden.status).toBe(403);
            expect(await limitedRootForbidden.text()).toContain('not permitted');
            expect(gateway.counters.warm.length).toBe(rootWarm);
            expect(gateway.counters.forward).toBe(rootForward);
            expect(gateway.events.filter((event) => event.kind === 'mcp.call.failed').at(-1)?.reason).toBe(
                'project-forbidden',
            );

            const prefixWarm = gateway.counters.warm.length;
            const prefixForward = gateway.counters.forward;
            const prefixForbidden = await b94Call(prefixBeta, limited, 'alphaspace17_read_tool');
            expect(prefixForbidden.status).toBe(403);
            expect(prefixForbidden.headers.get('x-spur-mcp-error')).toBe('forbidden');
            expect(await prefixForbidden.text()).toContain('not permitted');
            expect(gateway.counters.warm.length).toBe(prefixWarm);
            expect(gateway.counters.forward).toBe(prefixForward);
            expect(betaRuns().length).toBe(0);
            expect(gateway.events.filter((event) => event.kind === 'mcp.request.rejected').at(-1)).toMatchObject({
                status: 403,
                reason: 'forbidden_scope',
                prefix: '/beta',
            });
            count = alphaRuns().length;
            expect(
                (
                    await b94Call(
                        prefixAlpha,
                        limited,
                        'alphaspace17_read_tool',
                        {},
                        { 'X-Spur-Actor': 'spoofed-actor-b94' },
                    )
                ).status,
            ).toBe(200);
            expect(alphaRuns().length).toBe(count + 1);
            expect(alpha.events.filter((event) => event.name === 'mcp.tool.called').at(-1)?.payload).toMatchObject({
                tool: 'alphaspace17_read_tool',
                actor: 'b94-limited-r9',
                outcome: 'ok',
            });

            // R8: typed argv, real child cwd and literal argument binding.
            count = alphaRuns().length;
            const typed = await b94Call(directAlpha, reader, 'alphaspace17_read_tool', { msg: secretArg });
            expect(typed.status).toBe(200);
            expect(await typed.text()).toContain('ok:alphaspace17_read_tool');
            const typedRun = alphaRuns().at(-1);
            expect(typedRun).toMatchObject({
                label: 'alphaspace17_read_tool',
                cwd: realpathSync(alpha.path),
                args: [secretArg],
            });
            expect(alphaRuns().length).toBe(count + 1);

            // Invalid argv is refused before any spawn and leaks no supplied value.
            count = alphaRuns().length;
            for (const args of [{ undeclared: 'x' }, { msg: '--evil' }]) {
                const res = await b94Call(directAlpha, reader, 'alphaspace17_read_tool', args);
                expect(res.status).toBe(500);
                const body = (await res.json()) as B94ErrorBody;
                expect(body.error.errorCode).toBe('invalid_arguments');
                expect(body.error.message).not.toContain('undeclared');
                expect(body.error.message).not.toContain('--evil');
            }
            expect(alphaRuns().length).toBe(count);
            const invalidEvents = alpha.events.filter(
                (event) => event.name === 'mcp.tool.failed' && event.payload.errorCode === 'invalid_arguments',
            );
            expect(invalidEvents.length).toBeGreaterThanOrEqual(2);
            expect(JSON.stringify(invalidEvents)).not.toContain(secretArg);

            // Environment merge: operator token is blanked, caller bearer never injected.
            const envRes = await b94Call(directAlpha, reader, 'alphaspace17_env_tool');
            expect(envRes.status).toBe(200);
            const envDump = readFileSync(alpha.envMarkerPath, 'utf8');
            expect(envDump).toContain('label=alphaspace17_env_tool');
            expect(new RegExp(`^${B94_TOKEN_VAR}=$`, 'm').test(envDump)).toBe(true);
            expect(envDump).not.toContain(B94_TOKEN);
            expect(envDump).not.toContain(reader);
            expect(envDump).not.toContain(secretArg);

            // R8: timeout kills the actual child group and returns a bounded sanitized error.
            const slowRes = await b94Call(directAlpha, reader, 'alphaspace17_slow_tool');
            expect(slowRes.status).toBe(500);
            expect(slowRes.headers.get('x-spur-mcp-error')).toBe('internal_error');
            const slowBody = (await slowRes.json()) as B94ErrorBody;
            expect(slowBody.error.errorCode).toBe('tool_error');
            expect(slowBody.error.message).toContain('alphaspace17_slow_tool');
            expect(slowBody.error.message).toContain('timeout');
            expect(JSON.stringify(slowBody)).not.toContain(reader);
            expect(JSON.stringify(slowBody)).not.toContain(B94_TOKEN);
            const slowRun = alphaRuns().at(-1);
            expect(slowRun?.label).toBe('alphaspace17_slow_tool');
            const slowPid = Number(slowRun?.pid);
            expect(Number.isInteger(slowPid)).toBe(true);
            let alive = '';
            for (let i = 0; i < 20; i += 1) {
                alive = spawnSync('ps', ['-p', String(slowPid), '-o', 'stat='], { encoding: 'utf8' }).stdout.trim();
                if (alive === '') break;
                await new Promise((resolve) => setTimeout(resolve, 50));
            }
            expect(alive).toBe('');

            // R8: oversized output and nonzero/invalid-json diagnostics stay fixed and sanitized.
            const bigRes = await b94Call(directAlpha, reader, 'alphaspace17_big_tool');
            expect(bigRes.status).toBe(500);
            const bigText = await bigRes.text();
            expect(bigText.length).toBeLessThan(1024);
            expect(bigText).not.toContain('x'.repeat(100));
            const bigBody = JSON.parse(bigText) as B94ErrorBody;
            expect(bigBody.error.errorCode).toBe('tool_error');
            expect(bigBody.error.message).toContain('output limit exceeded');

            const failRes = await b94Call(directAlpha, reader, 'alphaspace17_fail_tool');
            expect(failRes.status).toBe(500);
            const failText = await failRes.text();
            expect(failText).not.toContain('RAW_CHILD_STDERR_B94_CANARY');
            const failBody = JSON.parse(failText) as B94ErrorBody;
            expect(failBody.error.errorCode).toBe('tool_error');
            expect(failBody.error.message).toContain('non-zero exit');
            expect(failBody.error.message).not.toContain(reader);

            const badJsonRes = await b94Call(directAlpha, reader, 'alphaspace17_badjson_tool');
            expect(badJsonRes.status).toBe(500);
            const badJsonText = await badJsonRes.text();
            expect(badJsonText).not.toContain('RAW_INVALID_JSON_B94_CANARY');
            const badJsonBody = JSON.parse(badJsonText) as B94ErrorBody;
            expect(badJsonBody.error.errorCode).toBe('tool_error');
            expect(badJsonBody.error.message).toContain('invalid json output');

            // R9: per-attempt audit rows and single-authoritative-attempt 403 classifications.
            const calledRow = alpha.events.filter((event) => event.name === 'mcp.tool.called').at(-1);
            expect(calledRow?.payload).toMatchObject({ origin: 'manifest', outcome: 'ok' });
            const failedBefore = alpha.events.filter((event) => event.name === 'mcp.tool.failed').length;
            const directDenied = await b94Call(directAlpha, reader, 'alphaspace17_write_tool');
            await b94Forbidden(directDenied, 'mcp:write');
            const directFailed = alpha.events.filter((event) => event.name === 'mcp.tool.failed');
            expect(directFailed.length).toBe(failedBefore + 1);
            expect(directFailed.at(-1)?.payload).toMatchObject({
                tool: 'alphaspace17_write_tool',
                origin: 'manifest',
                access: 'write',
                outcome: 'refused',
                errorCode: 'forbidden_scope',
                actor: 'b94-reader-r9',
            });

            const rootFailuresBefore = gateway.failures.length;
            const rootWarmDenied = gateway.counters.warm.length;
            const rootForwardDenied = gateway.counters.forward;
            const alphaFailedBefore = alpha.events.filter((event) => event.name === 'mcp.tool.failed').length;
            await b94Forbidden(await b94Call(rootUrl, reader, 'alphaspace17_write_tool'), 'mcp:write');
            expect(gateway.counters.warm.length).toBe(rootWarmDenied);
            expect(gateway.counters.forward).toBe(rootForwardDenied);
            expect(alpha.events.filter((event) => event.name === 'mcp.tool.failed').length).toBe(alphaFailedBefore);
            expect(gateway.failures.length).toBe(rootFailuresBefore + 1);
            expect(gateway.failures.at(-1)).toMatchObject({
                tool: 'alphaspace17_write_tool',
                reason: 'forbidden_scope',
                actor: 'b94-reader-r9',
                entry: { path: alpha.path },
            });
            expect(gateway.events.filter((event) => event.kind === 'mcp.call.failed').at(-1)?.reason).toBe(
                'forbidden_scope',
            );

            const upstreamFailuresBefore = gateway.failures.length;
            const upstreamAlphaBefore = alpha.events.filter((event) => event.name === 'mcp.tool.failed').length;
            const prefixDenied = await b94Call(prefixAlpha, reader, 'alphaspace17_write_tool');
            await b94Forbidden(prefixDenied, 'mcp:write');
            expect(gateway.failures.length).toBe(upstreamFailuresBefore);
            const upstreamFailed = alpha.events.filter((event) => event.name === 'mcp.tool.failed');
            expect(upstreamFailed.length).toBe(upstreamAlphaBefore + 1);
            expect(upstreamFailed.at(-1)?.payload).toMatchObject({
                tool: 'alphaspace17_write_tool',
                origin: 'manifest',
                access: 'write',
                outcome: 'refused',
                errorCode: 'forbidden_scope',
                actor: 'b94-reader-r9',
            });

            // Marker proofs: every spawn used the selected project cwd; forbidden project never spawned.
            for (const run of alphaRuns()) expect(run.cwd).toBe(realpathSync(alpha.path));
            expect(betaRuns()).toEqual([]);

            // Sanitized audit: no bearer, argument value or raw child diagnostic in events/proofs.
            for (const serialized of [
                JSON.stringify(alpha.events),
                JSON.stringify(beta.events),
                JSON.stringify(gateway.events),
                JSON.stringify(gateway.failures),
            ]) {
                for (const secret of [
                    reader,
                    writer,
                    both,
                    worker,
                    workerOnly,
                    a2aOnly,
                    limited,
                    B94_TOKEN,
                    secretArg,
                    'spoofed-actor-b94',
                    'RAW_CHILD_STDERR_B94_CANARY',
                    'RAW_INVALID_JSON_B94_CANARY',
                ]) {
                    expect(serialized).not.toContain(secret);
                }
            }
        });
    } finally {
        restoreEnv();
        alpha.server.stop(true);
        beta.server.stop(true);
        rmSync(root, { recursive: true, force: true });
    }
});

test('B94 1717 R6/R7: project binding pre-warm, fresh manifest and credential checks, and root upstream refusal', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gw-b94-r7-'));
    const script = writeB94MarkerScript(root);
    const registryPath = join(root, 'callers.json');
    const projectsFile = join(root, 'projects.json');
    const alpha = createB94Project({
        root,
        name: 'alpha-b94r',
        namespace: 'alphaspace17',
        prefix: '/alpha',
        scriptPath: script,
    });
    const beta = createB94Project({
        root,
        name: 'beta-b94r',
        namespace: 'betaspace17',
        prefix: '/beta',
        scriptPath: script,
    });
    writeB94ProjectsFile(projectsFile, [alpha, beta]);
    const restoreEnv = withB94ProcessEnv(registryPath, projectsFile);
    try {
        const reader = issueCaller({ callerId: 'b94-reader-r7', scopes: ['mcp:read'], registryPath }).token;
        const limited = issueCaller({
            callerId: 'b94-limited-r7',
            scopes: ['mcp:read', 'mcp:write'],
            projects: ['alpha-b94r'],
            registryPath,
        }).token;
        const alphaRuns = () => b94MarkerRuns(alpha.markerPath);
        const betaRuns = () => b94MarkerRuns(beta.markerPath);
        const directAlpha = `http://127.0.0.1:${alpha.port}/mcp`;
        const directBeta = `http://127.0.0.1:${beta.port}/mcp`;

        await withB94Gateway([alpha, beta], async (gateway) => {
            const rootUrl = `${gateway.url}/mcp`;
            const prefixAlpha = `${gateway.url}/alpha/mcp`;
            const prefixBeta = `${gateway.url}/beta/mcp`;

            // R6: project-limited caller reaches the permitted project and is blocked pre-warm elsewhere.
            let count = alphaRuns().length;
            expect((await b94Call(directAlpha, limited, 'alphaspace17_read_tool')).status).toBe(200);
            expect(alphaRuns().length).toBe(count + 1);
            count = betaRuns().length;
            const directBetaDenied = await b94Call(directBeta, limited, 'alphaspace17_read_tool');
            expect(directBetaDenied.status).toBe(403);
            expect(await directBetaDenied.text()).toContain('not permitted');
            expect(betaRuns().length).toBe(count);

            let warm = gateway.counters.warm.length;
            let forward = gateway.counters.forward;
            expect((await b94Call(rootUrl, limited, 'alphaspace17_read_tool')).status).toBe(200);
            expect(gateway.counters.warm.length).toBe(warm + 1);
            expect(alpha.events.filter((event) => event.name === 'mcp.tool.called').at(-1)?.payload).toMatchObject({
                actor: 'b94-limited-r7',
                via: 'gateway',
            });
            warm = gateway.counters.warm.length;
            forward = gateway.counters.forward;
            const rootBetaDenied = await b94Call(rootUrl, limited, 'betaspace17_read_tool');
            expect(rootBetaDenied.status).toBe(403);
            expect(await rootBetaDenied.text()).toContain('not permitted');
            expect(gateway.counters.warm.length).toBe(warm);
            expect(gateway.counters.forward).toBe(forward);
            expect(betaRuns()).toEqual([]);
            warm = gateway.counters.warm.length;
            forward = gateway.counters.forward;
            const prefixBetaDenied = await b94Call(prefixBeta, limited, 'alphaspace17_read_tool');
            expect(prefixBetaDenied.status).toBe(403);
            expect(prefixBetaDenied.headers.get('x-spur-mcp-error')).toBe('forbidden');
            expect(await prefixBetaDenied.text()).toContain('not permitted');
            expect(gateway.counters.warm.length).toBe(warm);
            expect(gateway.counters.forward).toBe(forward);
            expect(gateway.events.filter((event) => event.kind === 'mcp.request.rejected').at(-1)).toMatchObject({
                status: 403,
                reason: 'forbidden_scope',
                prefix: '/beta',
            });
            expect((await b94Call(prefixAlpha, limited, 'alphaspace17_read_tool')).status).toBe(200);

            // R7: effect changes and removal recheck the current manifest on each call.
            expect((await b94List(directAlpha, reader)).status).toBe(200);
            expect((await b94ToolNames(rootUrl, reader)).map((tool) => tool.name)).toContain('alphaspace17_read_tool');
            writeB94Manifest(alpha, 'write');
            count = alphaRuns().length;
            await b94Forbidden(await b94Call(directAlpha, reader, 'alphaspace17_read_tool'), 'mcp:write');
            expect(alphaRuns().length).toBe(count);
            expect(alpha.events.filter((event) => event.name === 'mcp.tool.failed').at(-1)?.payload).toMatchObject({
                tool: 'alphaspace17_read_tool',
                origin: 'manifest',
                access: 'write',
                outcome: 'refused',
                errorCode: 'forbidden_scope',
                actor: 'b94-reader-r7',
            });
            warm = gateway.counters.warm.length;
            forward = gateway.counters.forward;
            await b94Forbidden(await b94Call(rootUrl, reader, 'alphaspace17_read_tool'), 'mcp:write');
            expect(gateway.counters.warm.length).toBe(warm);
            expect(gateway.counters.forward).toBe(forward);
            expect(alphaRuns().length).toBe(count);
            expect(gateway.events.filter((event) => event.kind === 'mcp.call.failed').at(-1)?.reason).toBe(
                'forbidden_scope',
            );
            await b94Forbidden(await b94Call(prefixAlpha, reader, 'alphaspace17_read_tool'), 'mcp:write');
            expect(alphaRuns().length).toBe(count);
            writeB94Manifest(alpha, 'none');
            await b94Forbidden(
                await b94Call(directAlpha, reader, 'alphaspace17_read_tool'),
                'delegated manifest effect',
            );
            expect(alphaRuns().length).toBe(count);
            await b94Forbidden(await b94Call(rootUrl, reader, 'alphaspace17_read_tool'), 'delegated manifest effect');
            expect(alphaRuns().length).toBe(count);
            writeB94Manifest(alpha, 'read');
            count = alphaRuns().length;
            expect((await b94Call(directAlpha, reader, 'alphaspace17_read_tool')).status).toBe(200);
            expect(alphaRuns().length).toBe(count + 1);

            // R7: revoked and expired credentials refuse subsequent calls with no spawn or fallback.
            const revokedToken = issueCaller({ callerId: 'b94-revoked-r7', scopes: ['mcp:read'], registryPath }).token;
            count = alphaRuns().length;
            expect((await b94Call(directAlpha, revokedToken, 'alphaspace17_read_tool')).status).toBe(200);
            expect(alphaRuns().length).toBe(count + 1);
            revokeCaller('b94-revoked-r7', registryPath);
            count = alphaRuns().length;
            expect((await b94Call(directAlpha, revokedToken, 'alphaspace17_read_tool')).status).toBe(401);
            expect(alphaRuns().length).toBe(count);
            warm = gateway.counters.warm.length;
            forward = gateway.counters.forward;
            expect((await b94Call(rootUrl, revokedToken, 'alphaspace17_read_tool')).status).toBe(401);
            expect(gateway.counters.warm.length).toBe(warm);
            expect(gateway.counters.forward).toBe(forward);
            expect(alphaRuns().length).toBe(count);
            expect((await b94Call(prefixAlpha, revokedToken, 'alphaspace17_read_tool')).status).toBe(401);
            expect(alphaRuns().length).toBe(count);

            const expiringToken = issueCaller({
                callerId: 'b94-expiring-r7',
                scopes: ['mcp:read'],
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
                registryPath,
            }).token;
            count = alphaRuns().length;
            expect((await b94Call(directAlpha, expiringToken, 'alphaspace17_read_tool')).status).toBe(200);
            expect(alphaRuns().length).toBe(count + 1);
            const registry = JSON.parse(readFileSync(registryPath, 'utf8')) as {
                callers: Array<{ callerId: string; expiresAt?: string }>;
            };
            const expiring = registry.callers.find((item) => item.callerId === 'b94-expiring-r7');
            if (expiring === undefined) throw new Error('expected expiring caller');
            expiring.expiresAt = new Date(Date.now() - 1000).toISOString();
            writeFileSync(registryPath, JSON.stringify(registry));
            count = alphaRuns().length;
            expect((await b94Call(directAlpha, expiringToken, 'alphaspace17_read_tool')).status).toBe(401);
            expect(alphaRuns().length).toBe(count);
            warm = gateway.counters.warm.length;
            expect((await b94Call(rootUrl, expiringToken, 'alphaspace17_read_tool')).status).toBe(401);
            expect(gateway.counters.warm.length).toBe(warm);
            expect(alphaRuns().length).toBe(count);

            // R7/AC6: upstream revalidation is definitive when the manifest changes after root discovery.
            count = alphaRuns().length;
            warm = gateway.counters.warm.length;
            forward = gateway.counters.forward;
            const failuresBefore = gateway.failures.length;
            const alphaFailedBefore = alpha.events.filter((event) => event.name === 'mcp.tool.failed').length;
            gateway.hooks.beforeForward = () => {
                gateway.hooks.beforeForward = undefined;
                writeB94Manifest(alpha, 'write');
            };
            await b94Forbidden(await b94Call(rootUrl, reader, 'alphaspace17_read_tool'), 'mcp:write');
            expect(gateway.counters.warm.length).toBe(warm + 1);
            expect(gateway.counters.forward).toBe(forward + 1);
            expect(gateway.failures.length).toBe(failuresBefore);
            expect(gateway.events.filter((event) => event.kind === 'mcp.call.failed').at(-1)?.reason).toBe(
                'upstream-refused',
            );
            const alphaFailed = alpha.events.filter((event) => event.name === 'mcp.tool.failed');
            expect(alphaFailed.length).toBe(alphaFailedBefore + 1);
            expect(alphaFailed.at(-1)?.payload).toMatchObject({
                tool: 'alphaspace17_read_tool',
                origin: 'manifest',
                outcome: 'refused',
                errorCode: 'forbidden_scope',
                actor: 'b94-reader-r7',
            });
            expect(alphaRuns().length).toBe(count);
            writeB94Manifest(alpha, 'read');
            expect(JSON.stringify(gateway.events)).not.toContain(reader);
            expect(JSON.stringify(gateway.failures)).not.toContain(reader);
            expect(JSON.stringify(alpha.events)).not.toContain(reader);
        });
    } finally {
        restoreEnv();
        alpha.server.stop(true);
        beta.server.stop(true);
        rmSync(root, { recursive: true, force: true });
    }
});
