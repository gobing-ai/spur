/**
 * B9 task 1374 — end-to-end: gateway `/<prefix>/mcp` → `spur self serve` `mcpModule` → the 1371
 * protocol adapter → the real `@gobing-ai/spur-app` services.
 *
 * No mocks of `mcpModule` or `gatewayGuard` (task anti-pattern): a real serve app
 * (`createApp` + module registry + middleware pipeline) answers on an ephemeral upstream port
 * behind a real `startGateway` listener routing the `/e2e` prefix, and `spur mcp` runs as a real
 * CLI subprocess for the stdio round-trip. The boot path is the real one too: env →
 * `serverBootstrapConfig` (task 1370) → `bootConfig.mcp` → module mount.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    issueCaller,
    loadSectionMatrix,
    MCP_BUILTIN_TOOL_NAMES,
    registerSystemEventTap,
    type SystemEventTap,
} from '@gobing-ai/spur-app';
import { getEnvVars, setEnvVar } from '@gobing-ai/spur-config';
import type { ProjectEntry } from '@gobing-ai/spur-config/loader';
import { loadSpurConfig } from '@gobing-ai/spur-config/loader';
import { SystemEventDao } from '@gobing-ai/spur-domain';
import { EventBus } from '@gobing-ai/ts-infra';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { createApp } from '../src/bootstrap';
import { createServerContext } from '../src/context';
import { type GatewayHandle, startGateway } from '../src/gateway';
import { MIN_MCP_PROTOCOL_VERSION } from '../src/modules/mcp/protocol';
import { serverBootstrapConfig } from '../src/server-config';
import { mockRuntime } from './middleware/helpers';

const TOKEN = 'e2e-mcp-token-9001';
const TOKEN_VAR = 'SPUR_E2E_MCP_TOKEN';
const PREFIX = '/e2e';
/** Newest legacy pre-2.0 version: `2026-07-28`+ is the only accepted line (AC2). */
const LEGACY_VERSIONS = ['2024-11-05', '2025-03-26', '2025-11-25'];

let root = '';
let upstream: ReturnType<typeof Bun.serve> | undefined;
let gateway: GatewayHandle | undefined;
let baseUrl = '';
/** 1376: the catalog-driven tap persists the mcp/auth names the module emits onto `ctx.eventBus()`. */
let eventDao: SystemEventDao;
let eventTap: SystemEventTap;

beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'spur-mcp-e2e-'));
    mkdirSync(join(root, 'docs', 'tasks'), { recursive: true });
    mkdirSync(join(root, '.spur', 'context'), { recursive: true });
    // Task creation needs the canonical section matrix; the project-local copy is
    // `.spur/tasks/section-matrix.yaml` (1392).
    mkdirSync(join(root, '.spur', 'tasks'), { recursive: true });
    writeFileSync(
        join(root, '.spur', 'tasks', 'section-matrix.yaml'),
        readFileSync(join(import.meta.dir, '..', '..', '..', 'config', 'tasks', 'section-matrix.yaml'), 'utf8'),
    );
    writeFileSync(
        join(root, 'docs', 'tasks', '9001_e2e-probe.md'),
        '---\nname: e2e probe\nstatus: todo\n---\n\nE2E probe task body.\n',
    );
    // 1445 R7: AC1's fixture pair — a backlog task to mutate and a second task to hang a
    // dependency on. Both are real corpus files, so every write below is asserted on disk.
    writeFileSync(
        join(root, 'docs', 'tasks', '0001_e2e-task-one.md'),
        '---\nschema_version: 1\nname: e2e task one\nstatus: backlog\ncreated_at: 2026-11-23T00:00:00.000Z\nupdated_at: 2026-11-23T00:00:00.000Z\n---\n\n### Plan\nplaceholder\n',
    );
    writeFileSync(
        join(root, 'docs', 'tasks', '0002_e2e-task-two.md'),
        '---\nschema_version: 1\nname: e2e task two\nstatus: backlog\ncreated_at: 2026-11-23T00:00:00.000Z\nupdated_at: 2026-11-23T00:00:00.000Z\n---\n\n### Background\nsecond task\n',
    );
    writeFileSync(join(root, '.spur', 'context', 'learnings.md'), 'indexed context body\n');
    mkdirSync(join(root, 'docs', 'features'), { recursive: true });
    writeFileSync(
        join(root, 'docs', 'features', 'K41_gateway-mcp.md'),
        '---\nid: K41\nname: gateway mcp\nstatus: active\n---\n\n## Acceptance Criteria\n\n- [ ] AC1 — x\n',
    );

    // The module resolves the token value through the env funnel — the live record
    // `getEnvVars()` returns — exactly as `spur self serve` does; a real ServerContext has no
    // top-level env map to inject through.
    setEnvVar(TOKEN_VAR, TOKEN);
    const env: Record<string, string | undefined> = {
        NODE_ENV: 'test',
        SPUR_MCP_ENABLED: 'true',
        SPUR_AUTH_TOKEN_ENV: TOKEN_VAR,
    };
    const bus = new EventBus<Record<string, (event: unknown) => void>>();
    const ctx = createServerContext(mockRuntime(), {
        cwd: root,
        fs: createNodeFileSystem(root),
        dbUrl: ':memory:',
        env,
        bootConfig: serverBootstrapConfig(env),
        eventsBus: bus,
        // 1392: the server boot loads this; a directly-created context must be handed it.
        sectionMatrix: await loadSectionMatrix(root),
    });
    eventDao = new SystemEventDao(await ctx.getDb());
    eventTap = registerSystemEventTap(bus, eventDao, { warn: () => {}, debug: () => {} }, { diagnosticEnabled: false });
    const app = createApp(mockRuntime(), { ctx });
    const up = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 0, fetch: app.fetch });
    upstream = up;
    gateway = startGateway({
        port: 0,
        host: '127.0.0.1',
        mcp: {
            enabled: true,
            // K44 1450: the one unified operator token guards the root AND is forwarded upstream.
            tokenEnv: TOKEN_VAR,
            env: { [TOKEN_VAR]: TOKEN },
        },
        deps: {
            port: 0,
            listProjects: async () => [
                { name: 'e2e-mcp', path: root, port: up.port, host: 'localhost', prefix: PREFIX } as ProjectEntry,
            ],
            // Bun types `port` optional; a port-0 bind always reports the bound port.
            ensureUpstream: async () => up.port ?? 0,
            edge: { bindHost: '127.0.0.1', allowedHosts: [] },
        },
    });
    baseUrl = `http://127.0.0.1:${gateway.port}${PREFIX}`;
});

afterAll(() => {
    setEnvVar(TOKEN_VAR, undefined);
    gateway?.stop();
    upstream?.stop(true);
    if (root !== '') rmSync(root, { recursive: true, force: true });
});

/** One JSON-RPC 2.0 request body. */
function rpc(method: string, params?: unknown, id = 1): Record<string, unknown> {
    return { jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) };
}

/** Bearer + protocol headers every accepted MCP call carries. */
function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return {
        'Content-Type': 'application/json',
        'Mcp-Protocol-Version': MIN_MCP_PROTOCOL_VERSION,
        Authorization: `Bearer ${TOKEN}`,
        ...extra,
    };
}

function mcpPost(body: unknown, headers: Record<string, string>): Promise<Response> {
    return fetch(`${baseUrl}/mcp`, { method: 'POST', headers, body: JSON.stringify(body) });
}

/** Parse a response body as one JSON-RPC result/error envelope of the given shape. */
async function jsonBody<T>(res: Response): Promise<T> {
    const body = (await res.json()) as { result?: { content?: unknown; structuredContent?: unknown } };
    // A tool answer is a spec CallToolResult; the assertions below read the tool's own payload.
    const content = body.result?.content;
    if (Array.isArray(content)) {
        const text = (content[0] as { text: string }).text;
        return { ...body, result: body.result?.structuredContent ?? JSON.parse(text) } as T;
    }
    return body as T;
}

/** The `server/discover` result envelope the stateless adapter answers with. */
interface DiscoverBody {
    result: {
        supportedVersions: string[];
        namespace?: string;
        capabilities: { tools: object; resources: object };
    };
}

describe('mcp E2E through the project gateway (task 1374)', () => {
    test('AC1: gateway proxies /e2e/mcp server/discover to the embedded mcpModule', async () => {
        const res = await mcpPost(rpc('server/discover'), authHeaders());
        expect(res.status).toBe(200);
        const body = await jsonBody<DiscoverBody>(res);
        expect(body.result.supportedVersions).toEqual([MIN_MCP_PROTOCOL_VERSION]);
        expect(body.result.capabilities).toEqual({ tools: {}, resources: {} });
        expect('namespace' in body.result).toBe(false);
        const listed = await jsonBody<{ result: { tools: Array<{ name: string }> } }>(
            await mcpPost(rpc('tools/list'), authHeaders()),
        );
        const toolNames = listed.result.tools.map((tool) => tool.name);
        expect(toolNames).toContain('sp_task_show');
        expect(toolNames).toContain('sp_workflow_run');
        const resources = await jsonBody<{ result: { resources: Array<{ uri: string }> } }>(
            await mcpPost(rpc('resources/list'), authHeaders()),
        );
        const uris = resources.result.resources.map((res) => res.uri);
        expect(uris).toContain('spur://tasks/{wbs}');
    });

    test('AC1: bearer-auth CSRF exemption — a form-typed simple request still reaches /mcp, but not /e2e/<other>', async () => {
        // text/plain + no Origin is the cross-site "simple request" shape csrf()/gatewayGuard
        // reject on ordinary paths; the mcp exemption must let it through on both hops.
        const exempt = await mcpPost(rpc('server/discover'), authHeaders({ 'Content-Type': 'text/plain' }));
        expect(exempt.status).toBe(200);
        const guarded = await fetch(`${baseUrl}/nope`, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            body: 'same shape, ordinary path',
        });
        expect(guarded.status).toBe(403);
    });

    test('R1: tools/call sp_task_show reads the real corpus task through the gateway', async () => {
        const res = await mcpPost(
            rpc('tools/call', { name: 'sp_task_show', arguments: { wbs: '9001' } }),
            authHeaders(),
        );
        expect(res.status).toBe(200);
        const body = await jsonBody<{ result: { wbs: string; name: string; content: string } }>(res);
        expect(body.result.wbs).toBe('9001');
        expect(body.result.name).toBe('e2e probe');
        expect(body.result.content).toContain('E2E probe task body');
    });

    test('R2: an old unprefixed tool name is refused with its sp_ replacement', async () => {
        const res = await mcpPost(rpc('tools/call', { name: 'task_show', arguments: { wbs: '9001' } }), authHeaders());
        expect(res.status).toBe(500);
        const body = await jsonBody<{ error: { code: number; message: string } }>(res);
        expect(body.error.message).toContain('tool "task_show" was renamed to "sp_task_show"');
    });

    test('R1: resources/read returns spur://tasks and spur://context bodies through the gateway', async () => {
        const task = await mcpPost(rpc('resources/read', { uri: 'spur://tasks/9001' }), authHeaders());
        expect(task.status).toBe(200);
        const taskBody = await jsonBody<{ result: { contents: Array<{ text: string }> } }>(task);
        expect(taskBody.result.contents[0]?.text).toContain('E2E probe task body');

        const context = await mcpPost(rpc('resources/read', { uri: 'spur://context/learnings.md' }), authHeaders());
        expect(context.status).toBe(200);
        const contextBody = await jsonBody<{ result: { contents: Array<{ text: string; mimeType: string }> } }>(
            context,
        );
        expect(contextBody.result.contents[0]?.text).toContain('indexed context body');
        expect(contextBody.result.contents[0]?.mimeType).toBe('text/markdown');
    });

    test('R1: missing and wrong bearer tokens are 401 with the challenge header', async () => {
        const missing = await mcpPost(rpc('server/discover'), {
            'Content-Type': 'application/json',
            'Mcp-Protocol-Version': MIN_MCP_PROTOCOL_VERSION,
        });
        expect(missing.status).toBe(401);
        expect(missing.headers.get('WWW-Authenticate')).toBe('Bearer realm="spur-mcp"');
        const wrong = await mcpPost(rpc('server/discover'), authHeaders({ Authorization: 'Bearer not-the-token' }));
        expect(wrong.status).toBe(401);
    });

    test('R4: enabled with an unset token variable answers 500 with the mcp error envelope', async () => {
        // A second real serve app whose token-variable NAME is unset: the guard must refuse
        // loudly (500, no challenge header) instead of serving open or faking a 404.
        const unsetEnv: Record<string, string | undefined> = {
            NODE_ENV: 'test',
            SPUR_MCP_ENABLED: 'true',
            SPUR_AUTH_TOKEN_ENV: 'SPUR_E2E_MCP_UNSET_TOKEN_VAR',
        };
        const ctx = createServerContext(mockRuntime(), {
            cwd: root,
            fs: createNodeFileSystem(root),
            dbUrl: ':memory:',
            env: unsetEnv,
            bootConfig: serverBootstrapConfig(unsetEnv),
        });
        const app = createApp(mockRuntime(), { ctx });
        const res = await app.request('/mcp', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Mcp-Protocol-Version': MIN_MCP_PROTOCOL_VERSION,
                Authorization: `Bearer ${TOKEN}`,
            },
            body: JSON.stringify(rpc('server/discover')),
        });
        expect(res.status).toBe(500);
        expect(res.headers.get('WWW-Authenticate')).toBeNull();
        const body = await jsonBody<{ error: { code: string; message: string } }>(res);
        expect(body.error.code).toBe('INTERNAL_ERROR');
        expect(body.error.message).toContain('server.auth.tokenEnv');
    });

    test('AC2: legacy pre-2026-07-28 protocol versions are rejected, never negotiated', async () => {
        for (const version of LEGACY_VERSIONS) {
            const res = await mcpPost(rpc('server/discover'), authHeaders({ 'Mcp-Protocol-Version': version }));
            expect(res.status).toBe(400);
            const body = await jsonBody<{ error: { code: string; message: string } }>(res);
            // The version gate runs before body parsing, so even a JSON-RPC request gets the
            // bare { error: { code, message } } shape, not the JSON-RPC error envelope.
            expect(body.error.code).toBe('PROTOCOL_VERSION_UNSUPPORTED');
            expect(body.error.message).toContain(MIN_MCP_PROTOCOL_VERSION);
        }
    });

    test('frozen scenario: spur mcp stdio bridge round-trips through the gateway', async () => {
        const cli = join(import.meta.dir, '../../cli/src/index.ts');
        const proc = Bun.spawn([process.execPath, cli, 'mcp', '--url', `${baseUrl}/mcp`], {
            cwd: root,
            env: { ...getEnvVars(), SPUR_AUTH_TOKEN_ENV: TOKEN_VAR, [TOKEN_VAR]: TOKEN },
            stdin: 'pipe',
            stdout: 'pipe',
            stderr: 'pipe',
        });
        proc.stdin.write(`${JSON.stringify(rpc('server/discover', undefined, 7))}\n`);
        proc.stdin.end();
        const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
        const code = await proc.exited;
        const lines = out
            .trim()
            .split('\n')
            .filter((line) => line !== '');
        const answerLine = lines.length === 1 ? lines[0] : undefined;
        if (answerLine === undefined) throw new Error(`expected one bridged response, got stderr: ${err}`);
        expect(code).toBe(0);
        const answer = JSON.parse(answerLine) as DiscoverBody & { id: number };
        expect(answer.id).toBe(7);
        expect(answer.result.capabilities).toEqual({ tools: {}, resources: {} });
    }, 60_000);

    test('R3 (1380): server/discover reports namespace from plugin manifest and SPUR_MCP_NAMESPACE override', async () => {
        const nsRoot = mkdtempSync(join(tmpdir(), 'spur-mcp-e2e-ns-'));
        try {
            mkdirSync(join(nsRoot, 'plugins', 'kk'), { recursive: true });
            writeFileSync(join(nsRoot, 'plugins', 'kk', 'plugin.json'), JSON.stringify({ name: 'kk' }));

            const manifestEnv: Record<string, string | undefined> = {
                NODE_ENV: 'test',
                SPUR_MCP_ENABLED: 'true',
                SPUR_AUTH_TOKEN_ENV: TOKEN_VAR,
            };
            const manifestApp = createApp(mockRuntime(), {
                ctx: createServerContext(mockRuntime(), {
                    cwd: nsRoot,
                    fs: createNodeFileSystem(nsRoot),
                    dbUrl: ':memory:',
                    env: manifestEnv,
                    bootConfig: serverBootstrapConfig(manifestEnv),
                }),
            });
            const manifestRes = await manifestApp.fetch(
                new Request('http://localhost/mcp', {
                    method: 'POST',
                    headers: authHeaders(),
                    body: JSON.stringify(rpc('server/discover')),
                }),
            );
            expect(manifestRes.status).toBe(200);
            expect((await jsonBody<DiscoverBody>(manifestRes)).result.namespace).toBe('kk');

            const overrideEnv: Record<string, string | undefined> = {
                ...manifestEnv,
                SPUR_MCP_NAMESPACE: 'cc',
            };
            const overrideApp = createApp(mockRuntime(), {
                ctx: createServerContext(mockRuntime(), {
                    cwd: nsRoot,
                    fs: createNodeFileSystem(nsRoot),
                    dbUrl: ':memory:',
                    env: overrideEnv,
                    bootConfig: serverBootstrapConfig(overrideEnv),
                }),
            });
            const overrideRes = await overrideApp.fetch(
                new Request('http://localhost/mcp', {
                    method: 'POST',
                    headers: authHeaders(),
                    body: JSON.stringify(rpc('server/discover')),
                }),
            );
            expect(overrideRes.status).toBe(200);
            expect((await jsonBody<DiscoverBody>(overrideRes)).result.namespace).toBe('cc');
        } finally {
            rmSync(nsRoot, { recursive: true, force: true });
        }
    });

    test('R2/R3 (1381): an opted-in workflow is a namespaced tool that runs through the service path', async () => {
        const wfRoot = mkdtempSync(join(tmpdir(), 'spur-mcp-e2e-wf-'));
        let workflowGateway: GatewayHandle | undefined;
        let workflowUpstream: ReturnType<typeof Bun.serve> | undefined;
        try {
            mkdirSync(join(wfRoot, 'plugins', 'kk'), { recursive: true });
            writeFileSync(join(wfRoot, 'plugins', 'kk', 'plugin.json'), JSON.stringify({ name: 'kk' }));
            mkdirSync(join(wfRoot, '.spur', 'workflows'), { recursive: true });
            mkdirSync(join(wfRoot, 'operations'));
            writeFileSync(join(wfRoot, '.spur', 'config.yaml'), 'workflows:\n  paths: [operations]\n');
            writeFileSync(
                join(wfRoot, 'operations', 'daily-report.yaml'),
                `name: daily-report
description: build the daily report
kind: state-machine
metadata:
  mcp:
    expose: true
vars:
  target: default-target
initialState: start
states:
  - id: start
  - id: done
transitions:
  - from: start
    to: done
    guard: { kind: always }
terminalStates:
  - done
`,
            );
            writeFileSync(
                join(wfRoot, '.spur', 'workflows', 'hidden.yaml'),
                `name: hidden-flow
kind: state-machine
initialState: start
states:
  - id: start
terminalStates:
  - start
`,
            );

            const env: Record<string, string | undefined> = {
                NODE_ENV: 'test',
                SPUR_MCP_ENABLED: 'true',
                SPUR_AUTH_TOKEN_ENV: TOKEN_VAR,
                SPUR_MCP_NAMESPACE: 'ops',
            };
            const wfApp = createApp(mockRuntime(), {
                ctx: createServerContext(mockRuntime(), {
                    cwd: wfRoot,
                    fs: createNodeFileSystem(wfRoot),
                    dbUrl: ':memory:',
                    env,
                    bootConfig: serverBootstrapConfig(env),
                    spurConfig: await loadSpurConfig(wfRoot),
                }),
            });
            const post = (body: unknown) =>
                wfApp.fetch(
                    new Request('http://localhost/mcp', {
                        method: 'POST',
                        headers: authHeaders(),
                        body: JSON.stringify(body),
                    }),
                );

            // First request is the call, not the list — the ordering a hostile client can pick.
            // (This does not deterministically reproduce the not-yet-resolved namespace: the
            // resolver's fs awaits usually settle first. The `namespaceReady` await in
            // exposedWorkflowTools is the actual guard.)
            const firstCall = await post(
                rpc('tools/call', { name: 'ops_daily_report', arguments: { target: 'first' } }),
            );
            expect(firstCall.status, await firstCall.text()).toBe(200);

            const listed = await post(rpc('tools/list'));
            expect(listed.status).toBe(200);
            const listedBody = await jsonBody<{
                result: { tools: Array<{ name: string; description?: string; inputSchema: unknown }> };
            }>(listed);
            const byName = new Map(listedBody.result.tools.map((tool) => [tool.name, tool]));
            expect([...byName.keys()]).toContain('ops_daily_report');
            expect([...byName.keys()]).not.toContain('ops_hidden_flow');
            expect(byName.get('ops_daily_report')?.description).toBe('build the daily report');
            expect(byName.get('ops_daily_report')?.inputSchema).toEqual({
                type: 'object',
                properties: { target: { type: 'string', default: 'default-target' } },
                additionalProperties: false,
            });

            let starts = 0;
            workflowGateway = startGateway({
                port: 0,
                host: '127.0.0.1',
                mcp: {
                    enabled: true,
                    tokenEnv: TOKEN_VAR,
                    env: { ...env, [TOKEN_VAR]: TOKEN },
                },
                deps: {
                    port: 0,
                    listProjects: async () => [{ name: 'workflows', path: wfRoot, port: 0 }],
                    loadProjectConfig: loadSpurConfig,
                    ensureUpstream: async () => {
                        starts++;
                        workflowUpstream ??= Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: wfApp.fetch });
                        return workflowUpstream.port ?? 0;
                    },
                },
            });
            const gatewayPost = (body: unknown) =>
                fetch(`${workflowGateway?.url}/mcp`, {
                    method: 'POST',
                    headers: authHeaders({ Authorization: `Bearer ${TOKEN}` }),
                    body: JSON.stringify(body),
                });
            const discovery = await jsonBody<
                DiscoverBody & {
                    result: { projects: Array<{ namespace: string }> };
                }
            >(await gatewayPost(rpc('server/discover')));
            expect(discovery.result.projects[0]?.namespace).toBe('ops');
            expect(starts).toBe(0);

            const refused = await post(rpc('tools/call', { name: 'ops_daily_report', arguments: { bogus: 'x' } }));
            expect(refused.status).toBe(500);
            const refusedBody = await jsonBody<{ error: { message: string } }>(refused);
            expect(refusedBody.error.message).toContain('invalid_arguments');

            const called = await gatewayPost(
                rpc('tools/call', { name: 'ops_daily_report', arguments: { target: 'today' } }),
            );
            expect(called.status).toBe(200);
            const calledBody = await jsonBody<{ result: { runId: string; status: string } }>(called);
            expect(typeof calledBody.result.runId).toBe('string');
            expect(calledBody.result.status).toBe('done');
            expect(starts).toBe(1);
        } finally {
            workflowGateway?.stop();
            workflowUpstream?.stop(true);
            rmSync(wfRoot, { recursive: true, force: true });
        }
    });
});

/** One row per emitted name, parsed down to the persisted `data` (the v2 envelope's payload). */
async function rowsFor(name: string): Promise<Array<{ id: string; payload: Record<string, unknown>; raw: string }>> {
    await eventTap.flush();
    // The suite shares one ledger; include all fixture calls regardless of timestamp ordering.
    const rows = await eventDao.query({ name, limit: 100 });
    return rows.map((row) => {
        const raw = row.payload_json ?? '';
        const parsed = JSON.parse(raw === '' ? '{}' : raw) as { data?: Record<string, unknown> };
        return { id: row.id, payload: parsed.data ?? {}, raw };
    });
}

/**
 * 1376 — the embedded MCP surface is observable: every tool call, resource read and auth refusal
 * lands one cataloged row in the `system_events` ledger through the real tap (no mocked bus).
 * Payload assertions double as the R5 leak check: argument values and the token never appear.
 */
describe('1376: mcp events reach the system_events ledger', () => {
    test('a successful tool call emits mcp.tool.called with metadata only (R2, R5)', async () => {
        // 1379/1380 namespaced the harness tools: `task_show` → `sp_task_show`.
        const res = await mcpPost(
            rpc('tools/call', { name: 'sp_task_show', arguments: { wbs: '9001' } }),
            authHeaders(),
        );
        expect(res.status).toBe(200);
        const rows = await rowsFor('mcp.tool.called');
        const row = rows.find((entry) => entry.payload.tool === 'sp_task_show');
        if (row === undefined) throw new Error('expected an mcp.tool.called row for sp_task_show');
        expect(row.payload.argKeys).toEqual(['wbs']);
        expect(row.payload.outcome).toBe('ok');
        expect(row.payload.wbs).toBe('9001');
        expect(typeof row.payload.durationMs).toBe('number');
        // R5: key names, never values; no token, no header.
        expect(row.raw).not.toContain(TOKEN);
        expect(row.raw).not.toContain('E2E probe task body');
    });

    test('an unknown tool emits mcp.tool.failed with errorCode unknown_tool (R2)', async () => {
        const res = await mcpPost(rpc('tools/call', { name: 'no_such_tool', arguments: {} }), authHeaders());
        // 1374's adapter maps a non-protocol throw to 500 INTERNAL_ERROR; 1376 adds the event, not a status.
        expect(res.status).toBe(500);
        const rows = await rowsFor('mcp.tool.failed');
        const row = rows.find((entry) => entry.payload.tool === 'no_such_tool');
        if (row === undefined) throw new Error('expected an mcp.tool.failed row for no_such_tool');
        expect(row.payload.errorCode).toBe('unknown_tool');
        expect(row.payload.outcome).toBe('error');
    });

    test('missing required arguments emit mcp.tool.failed with errorCode invalid_arguments (R2)', async () => {
        await mcpPost(rpc('tools/call', { name: 'sp_task_show', arguments: {} }), authHeaders());
        const rows = await rowsFor('mcp.tool.failed');
        const codes = rows.map((row) => row.payload.errorCode);
        expect(codes).toContain('invalid_arguments');
    });

    test('a resource read emits mcp.resource.read (R3)', async () => {
        const uri = 'spur://context/learnings.md';
        const priorIds = new Set((await rowsFor('mcp.resource.read')).map((row) => row.id));
        const res = await mcpPost(rpc('resources/read', { uri }), authHeaders());
        expect(res.status).toBe(200);
        const row = (await rowsFor('mcp.resource.read')).find(
            (entry) => !priorIds.has(entry.id) && entry.payload.uri === uri,
        );
        if (row === undefined) throw new Error('expected a new mcp.resource.read row for this URI');
        expect(row.payload.uri).toBe(uri);
        expect(row.payload.outcome).toBe('ok');
        expect(typeof row.payload.durationMs).toBe('number');
    });

    test('a refused request emits auth.denied without token material (R4, R5)', async () => {
        const res = await mcpPost(rpc('tools/list'), { 'Content-Type': 'application/json' });
        expect(res.status).toBe(401);
        const rows = await rowsFor('auth.denied');
        const mcpRow = rows.find((row) => row.payload.surface === 'mcp');
        if (mcpRow === undefined) throw new Error('expected an auth.denied row for surface mcp');
        expect(mcpRow.payload.reason).toBe('missing');
        expect(mcpRow.payload.path).toBe('/mcp');
        expect(mcpRow.raw).not.toContain(TOKEN);
    });
});

/**
 * 1666 R1 — every completed MCP tool attempt is counted exactly once by tool name and outcome,
 * including a scope refusal inside the measured attempt, without persisting argument values.
 */
describe('1666 R1: MCP tool attempts counted once by tool and outcome', () => {
    test('success emits one mcp.tool.called with outcome ok and no failure row', async () => {
        const calledBefore = new Set((await rowsFor('mcp.tool.called')).map((row) => row.id));
        const failedBefore = new Set((await rowsFor('mcp.tool.failed')).map((row) => row.id));
        const res = await mcpPost(
            rpc('tools/call', { name: 'sp_task_show', arguments: { wbs: '9001' } }),
            authHeaders(),
        );
        expect(res.status).toBe(200);
        const called = (await rowsFor('mcp.tool.called')).filter(
            (row) => !calledBefore.has(row.id) && row.payload.tool === 'sp_task_show',
        );
        expect(called).toHaveLength(1);
        expect(called[0]?.payload).toMatchObject({ tool: 'sp_task_show', outcome: 'ok' });
        expect(typeof called[0]?.payload.durationMs).toBe('number');
        const failed = (await rowsFor('mcp.tool.failed')).filter(
            (row) => !failedBefore.has(row.id) && row.payload.tool === 'sp_task_show',
        );
        expect(failed).toHaveLength(0);
    });

    test('an unknown tool emits one mcp.tool.failed with outcome error', async () => {
        const calledBefore = new Set((await rowsFor('mcp.tool.called')).map((row) => row.id));
        const failedBefore = new Set((await rowsFor('mcp.tool.failed')).map((row) => row.id));
        const res = await mcpPost(rpc('tools/call', { name: 'no_such_tool_1666', arguments: {} }), authHeaders());
        expect(res.status).toBe(500);
        // Filter to this attempt's tool: the suite shares one in-memory ledger, so an unrelated
        // emitter flushing in the same window must not be charged to this attempt.
        const failed = (await rowsFor('mcp.tool.failed')).filter(
            (row) => !failedBefore.has(row.id) && row.payload.tool === 'no_such_tool_1666',
        );
        expect(failed).toHaveLength(1);
        expect(failed[0]?.payload).toMatchObject({
            tool: 'no_such_tool_1666',
            outcome: 'error',
            errorCode: 'unknown_tool',
        });
        const called = (await rowsFor('mcp.tool.called')).filter(
            (row) => !calledBefore.has(row.id) && row.payload.tool === 'no_such_tool_1666',
        );
        expect(called).toHaveLength(0);
    });

    test('a scope refusal emits one refused mcp.tool.failed and still answers 403 FORBIDDEN without leaking arguments', async () => {
        const registryPath = join(root, 'callers-1666.json');
        const previous = getEnvVars().SPUR_CALLERS_FILE;
        setEnvVar('SPUR_CALLERS_FILE', registryPath);
        try {
            const reader = issueCaller({ callerId: 'reader-1666', scopes: ['mcp:read'], registryPath }).token;
            const calledBefore = new Set((await rowsFor('mcp.tool.called')).map((row) => row.id));
            const failedBefore = new Set((await rowsFor('mcp.tool.failed')).map((row) => row.id));
            const secretValue = 'SECRET_ARGUMENT_VALUE_1666';
            const res = await mcpPost(
                { name: 'sp_task_update', arguments: { wbs: '9001', title: secretValue } },
                {
                    ...authHeaders({ Authorization: `Bearer ${reader}` }),
                    'Mcp-Method': 'tools/call',
                    'Mcp-Name': 'sp_task_update',
                    'X-Spur-Actor': 'spoofed',
                },
            );
            expect(res.status).toBe(403);
            const body = (await res.json()) as { error: { code: string; message: string } };
            expect(body.error.code).toBe('FORBIDDEN');
            expect(body.error.message).toContain('mcp:write');

            const failed = (await rowsFor('mcp.tool.failed')).filter(
                (row) =>
                    !failedBefore.has(row.id) &&
                    row.payload.tool === 'sp_task_update' &&
                    row.payload.outcome === 'refused',
            );
            expect(failed).toHaveLength(1);
            const row = failed[0];
            if (row === undefined) throw new Error('expected one refused mcp.tool.failed row');
            expect(row.payload).toMatchObject({
                tool: 'sp_task_update',
                outcome: 'refused',
                errorCode: 'forbidden_scope',
                origin: 'built-in',
                access: 'write',
                via: 'direct',
                actor: 'reader-1666',
                argKeys: ['title', 'wbs'],
            });
            expect(typeof row.payload.durationMs).toBe('number');
            expect(row.raw).not.toContain(secretValue);
            expect(row.raw).not.toContain('spoofed');
            const called = (await rowsFor('mcp.tool.called')).filter(
                (row) =>
                    !calledBefore.has(row.id) &&
                    row.payload.tool === 'sp_task_update' &&
                    row.payload.actor === 'reader-1666',
            );
            expect(called).toHaveLength(0);
        } finally {
            if (previous === undefined) setEnvVar('SPUR_CALLERS_FILE', undefined);
            else setEnvVar('SPUR_CALLERS_FILE', previous);
        }
    });
});

/**
 * 1392 — the corpus write tools delegate to the guarded services, and the guards refuse
 * identically on MCP and on the CLI. Schema-level exclusions are asserted too: a rejected
 * argument must never reach a service.
 */
describe('1392: guarded corpus write tools', () => {
    const createTask = (title: string) => call('sp_task_create', { title });
    /** Call one tool and return its JSON-RPC envelope (result or error). */
    async function call(name: string, args: Record<string, unknown>) {
        const res = await mcpPost(rpc('tools/call', { name, arguments: args }), authHeaders());
        return { status: res.status, body: await jsonBody<{ result?: unknown; error?: { message: string } }>(res) };
    }

    test('tools/list advertises the five write tools with closed schemas (R1, R2, R6)', async () => {
        const res = await mcpPost(rpc('tools/list'), authHeaders());
        const body = (await res.json()) as {
            result: { tools: Array<{ name: string; inputSchema: Record<string, unknown> }> };
        };
        const byName = new Map(body.result.tools.map((tool) => [tool.name, tool]));
        for (const name of [
            'sp_task_create',
            'sp_task_update',
            'sp_task_transition',
            'sp_feature_check',
            'sp_rule_run',
        ]) {
            expect(byName.has(name), name).toBe(true);
            expect(byName.get(name)?.inputSchema.additionalProperties).toBe(false);
        }
        // A status write and a fix-applying run have no schema slot at all (R5).
        const update = byName.get('sp_task_update')?.inputSchema as { properties: Record<string, { enum?: string[] }> };
        expect(update.properties.field?.enum).not.toContain('status');
        const rule = byName.get('sp_rule_run')?.inputSchema as {
            properties: Record<string, { enum?: string[] }>;
        };
        expect(rule.properties.fixMode?.enum).toEqual(['none', 'suggest']);
        expect(rule.properties.file).toBeUndefined();
        expect(update.properties.forceDone).toBeUndefined();
    });

    test('root gateway creates a task in the selected project when the server cwd is elsewhere', async () => {
        const res = await fetch(`http://127.0.0.1:${gateway?.port}/mcp`, {
            method: 'POST',
            headers: authHeaders({ Authorization: `Bearer ${TOKEN}` }),
            body: JSON.stringify(
                rpc('tools/call', {
                    name: 'sp_task_create',
                    arguments: { project: PREFIX, title: 'mcp created task', featureId: 'K41' },
                }),
            ),
        });
        const { result } = await jsonBody<{
            result: { wbs: string; readiness: string; warnings: unknown[]; filePath: string };
        }>(res);
        expect(res.status).toBe(200);
        expect(result.readiness).toBe('skipped');
        expect(result.warnings).toEqual([]);
        expect(result.wbs).toMatch(/^\d+$/);
        expect(result.filePath).toBe(join(root, 'docs', 'tasks', `${result.wbs}_mcp-created-task.md`));
        expect(readFileSync(result.filePath, 'utf8')).toContain('name: mcp created task');
    });

    test('sp_task_update writes a field and a section, and refuses a status field (R1, R5)', async () => {
        const created = await createTask('mcp update target');
        const wbs = (created.body.result as { wbs: string }).wbs;

        const field = await call('sp_task_update', { wbs, field: 'priority', value: 'P2' });
        expect((field.body.result as { field: string }).field).toBe('priority');

        const section = await call('sp_task_update', { wbs, section: 'Solution', content: 'written over mcp' });
        expect((section.body.result as { section: string }).section).toBe('Solution');

        // R5: the enum rejects `status` outright, so no status write can reach a field setter.
        const refused = await call('sp_task_update', { wbs, field: 'status', value: 'done' });
        expect(refused.body.error?.message).toContain('priority');
    });

    test('sp_task_update adds and removes tags, and refuses a malformed tag list (R1, R2)', async () => {
        const created = await createTask('mcp tag target');
        const wbs = (created.body.result as { wbs: string }).wbs;

        const tagged = await call('sp_task_update', { wbs, addTags: ['mcp', 'e2e'] });
        expect((tagged.body.result as { tags: string[] }).tags).toEqual(expect.arrayContaining(['mcp', 'e2e']));

        const untagged = await call('sp_task_update', { wbs, removeTags: ['e2e'] });
        expect((untagged.body.result as { tags: string[] }).tags).not.toContain('e2e');

        // The schema declares an array of strings, so a scalar never reaches the service.
        const malformed = await call('sp_task_update', { wbs, addTags: 'mcp' });
        expect(malformed.body.error?.message).toContain('addTags must be an array');
    });

    test('a schema-invalid argument is refused before any service runs (R2, R5)', async () => {
        // `file` is not in sp_rule_run's schema; the dispatcher refuses it before any service runs.
        const res = await mcpPost(
            rpc('tools/call', { name: 'sp_rule_run', arguments: { file: '/tmp/x.yaml' } }),
            authHeaders(),
        );
        const body = (await res.json()) as { error: { message: string } };
        // The adapter's existing mapping turns a dispatcher throw into INTERNAL_ERROR; what
        // matters here is that the argument never reached the rule service.
        expect(body.error.message).toContain('unknown argument "file"');
        expect(body.error.message).toContain('preset');
    });

    test('sp_rule_run returns findings without writing to stdout (R1, R3)', async () => {
        const result = await call('sp_rule_run', { preset: 'recommended-pre-check' });
        const body = result.body.result as { ruleCount: number; exitCode: number; findings: unknown[] };
        expect(body.ruleCount).toBeGreaterThan(0);
        expect(Array.isArray(body.findings)).toBe(true);
        expect(typeof body.exitCode).toBe('number');
    });

    test('sp_feature_check answers for a real feature (R1)', async () => {
        const result = await call('sp_feature_check', { id: 'K41' });
        expect(result.body.error).toBeUndefined();
        expect(result.body.result).toBeDefined();
    });

    test('sp_feature_check projects done and refuses missing completion evidence', async () => {
        const result = await call('sp_feature_check', { id: 'K41', as: 'done', strict: true });
        expect(result.body.error).toBeUndefined();
        const checked = result.body.result as {
            status: string;
            pass: boolean;
            findings: Array<{ code: string }>;
        };
        expect(checked.status).toBe('done');
        expect(checked.pass).toBe(false);
        expect(checked.findings.some((finding) => finding.code.startsWith('L4.feature-receipt-'))).toBe(true);
    });

    test('a done transition without a verdict is refused with the CLI guard message (R4)', async () => {
        const created = await createTask('mcp transition parity');
        const wbs = (created.body.result as { wbs: string }).wbs;

        const refused = await fetch(`http://127.0.0.1:${gateway?.port}/mcp`, {
            method: 'POST',
            headers: authHeaders({ Authorization: `Bearer ${TOKEN}` }),
            body: JSON.stringify(
                rpc('tools/call', {
                    name: 'sp_task_transition',
                    arguments: { project: PREFIX, wbs, to: 'done' },
                }),
            ),
        });
        const { error } = await jsonBody<{ error: { message: string } }>(refused);
        const message = error.message;
        // Both surfaces call `transitionTaskGuarded`, so the code and the text are the same ones
        // the CLI reports — `apps/cli/tests/commands/task/update.test.ts:715` asserts the exact
        // "missing verify verdict artifact" text on the CLI side of this same guard.
        expect(message).toContain('GUARD_DENIED');
        expect(message).toContain('missing verify verdict artifact');
        // The refusal is a refusal: the task did not move.
        const after = await call('sp_task_show', { wbs });
        expect((after.body.result as { frontmatter: { status: string } }).frontmatter.status).not.toBe('done');
    });
});

/**
 * 1445 R7 (wave D) — the expanded catalog over the real transport. AC1's "over POST /mcp" clause:
 * the task tools answer with the value `spur task … --json` prints, and their section, dependency
 * and append writes are asserted on the corpus file itself. AC7's telemetry clause: a new tool's
 * valid call and an undeclared argument each land one `system_events` row with the argument code.
 */
describe('1445 R7 — expanded built-in tools over POST /mcp', () => {
    async function call(name: string, args: Record<string, unknown>) {
        const res = await mcpPost(rpc('tools/call', { name, arguments: args }), authHeaders());
        return {
            status: res.status,
            body: await jsonBody<{ result?: unknown; error?: { code: string; message: string } }>(res),
        };
    }

    const taskOneFile = () => join(root, 'docs', 'tasks', '0001_e2e-task-one.md');
    const taskTwoFile = () => join(root, 'docs', 'tasks', '0002_e2e-task-two.md');

    test('tools/list advertises exactly the built-in names the app layer reserves (AC7)', async () => {
        const res = await mcpPost(rpc('tools/list'), authHeaders());
        expect(res.status).toBe(200);
        const body = await jsonBody<{ result: { tools: Array<{ name: string }> } }>(res);
        expect(body.result.tools.map((tool) => tool.name).sort()).toEqual([...MCP_BUILTIN_TOOL_NAMES].sort());
    });

    test('sp_task_check answers the one-entry result list `spur task check <wbs> --json` prints', async () => {
        const { status, body } = await call('sp_task_check', { wbs: '0001', as: 'todo' });
        expect(status).toBe(200);
        const results = body.result as Array<{ wbs: string; pass: boolean; findings: unknown[] }>;
        expect(results).toHaveLength(1);
        expect(results[0]?.wbs).toBe('0001');
        expect(typeof results[0]?.pass).toBe('boolean');
        expect(Array.isArray(results[0]?.findings)).toBe(true);
    });

    test('sp_task_sections op=add writes the canonical heading into the task file', async () => {
        const { status, body } = await call('sp_task_sections', { wbs: '0001', op: 'add', section: 'Notes' });
        expect(status, JSON.stringify(body)).toBe(200);
        const result = body.result as { op: string; added: string[] };
        expect(result.op).toBe('add');
        expect(result.added).toEqual(['Notes']);
        expect(readFileSync(taskOneFile(), 'utf8')).toContain('### Notes');
    });

    test('sp_task_deps op=add writes the dependency edge into the frontmatter', async () => {
        const { status, body } = await call('sp_task_deps', { wbs: '0002', op: 'add', values: ['0001'] });
        expect(status, JSON.stringify(body)).toBe(200);
        const result = body.result as { dependencies: string[]; eventName: string | null };
        expect(result.dependencies).toEqual(['0001']);
        expect(readFileSync(taskTwoFile(), 'utf8')).toContain('0001');
    });

    test('sp_task_preflight answers the preflight JSON for the corpus task', async () => {
        const { status, body } = await call('sp_task_preflight', { wbs: '0002' });
        expect(status, JSON.stringify(body)).toBe(200);
        const result = body.result as { exitCode: number; result: { action: string } };
        expect(typeof result.exitCode).toBe('number');
        expect(typeof result.result.action).toBe('string');
    });

    test('sp_task_batch_plan projects an inline task list without reading a caller path', async () => {
        const tasks = JSON.stringify([{ wbs: '0002', dependencies: ['0001'] }, { wbs: '0001' }]);
        const { status, body } = await call('sp_task_batch_plan', { mode: 'order', tasks });
        expect(status, JSON.stringify(body)).toBe(200);
        expect((body.result as { order: string[] }).order).toEqual(['0001', '0002']);
    });

    test('sp_task_update append adds to the section body instead of replacing it', async () => {
        const replaced = await call('sp_task_update', { wbs: '0001', section: 'Plan', content: 'first' });
        expect(replaced.status, JSON.stringify(replaced.body)).toBe(200);

        const appended = await call('sp_task_update', {
            wbs: '0001',
            section: 'Plan',
            content: 'second',
            append: true,
        });
        expect(appended.status, JSON.stringify(appended.body)).toBe(200);
        expect(appended.body.result).toMatchObject({ wbs: '0001', section: 'Plan' });

        const written = readFileSync(taskOneFile(), 'utf8');
        expect(written).not.toContain('placeholder');
        expect(written).toContain('first');
        expect(written).toContain('second');
    });

    test('sp_task_update refuses append together with field as invalid_arguments', async () => {
        const { status, body } = await call('sp_task_update', {
            wbs: '0001',
            field: 'priority',
            value: 'P1',
            append: true,
        });
        expect(status).toBe(500);
        expect(body.error?.message).toContain('append is only valid with section+content');
    });

    test('AC7: a valid call on a new tool records mcp.tool.called, an undeclared argument mcp.tool.failed', async () => {
        const valid = await call('sp_task_sections', { wbs: '0001', op: 'list' });
        expect(valid.status, JSON.stringify(valid.body)).toBe(200);
        const called = (await rowsFor('mcp.tool.called')).find(
            (row) => row.payload.tool === 'sp_task_sections' && JSON.stringify(row.payload.argKeys) === '["op","wbs"]',
        );
        if (called === undefined) throw new Error('expected an mcp.tool.called row for sp_task_sections');
        expect(called.payload.outcome).toBe('ok');
        expect(called.payload.argKeys).toEqual(['op', 'wbs']);

        const refused = await call('sp_task_sections', { wbs: '0001', op: 'list', bogus: true });
        expect(refused.status).toBe(500);
        const failed = (await rowsFor('mcp.tool.failed')).find((row) => row.payload.tool === 'sp_task_sections');
        if (failed === undefined) throw new Error('expected an mcp.tool.failed row for sp_task_sections');
        expect(failed.payload.errorCode).toBe('invalid_arguments');
        expect(failed.payload.outcome).toBe('error');
    });
});
