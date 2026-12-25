/**
 * 1423 — the Integrations procedures on the served API.
 *
 * The failure modes: the procedure missing when both protocol surfaces are off (the case the Board
 * most needs to explain), a token value reaching a response, the gateway block claiming counters it
 * could not read, and a history prefix the event catalog does not find (R7's regression lock).
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ProjectRegistry } from '@gobing-ai/spur-app';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { createMigratedDb, SystemEventDao } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { createApp } from '../../../src/bootstrap';
import type { ServerContext } from '../../../src/context';
import { integrationsModule } from '../../../src/modules/integrations';
import { setGatewayProbeFetchForTesting } from '../../../src/modules/integrations/handlers';
import { BUILTIN_TOOL_NAMES } from '../../../src/modules/mcp';
import { TEST_AUTH_ENV, TEST_OPERATOR_TOKEN, withApiAuth } from '../../helpers/api-auth';

const MCP_TOKEN = 'integrations-mcp-token-value-4321';

/** A context slice the two procedures need: cwd/fs, the boot config switches, a DB, the fleet seam. */
async function makeCtx(
    boot: {
        mcp?: { enabled: boolean; authEnv?: string | null; tokenEnv?: string | null; namespace?: string };
        a2a?: { enabled: boolean; authEnv?: string | null };
        auth?: { tokenEnv: string | null };
        gateway?: { port: number; explicit?: boolean; mcp?: { enabled: boolean; authEnv?: string | null } };
        env?: Record<string, string | undefined>;
        cwd?: string;
        /** The project config `reloadAgentConfig` resolves — the fleet declaration the A2A block reads. */
        config?: unknown;
        /** A startup config-load failure the Board must see (1449 R1). */
        configDiagnostic?: string;
        /** Optional filesystem override for tests that isolate host config lookups. */
        fs?: ServerContext['fs'];
    } = {},
): Promise<{ ctx: ServerContext; close: () => Promise<void> }> {
    const db = await createMigratedDb({ url: ':memory:' });
    const cwd = boot.cwd ?? '/tmp/integrations-test';
    const ctx = {
        cwd,
        fs: boot.fs ?? createNodeFileSystem(cwd),
        // Port 1 stands in for "no gateway is reachable" (and never collides with a real one).
        env: {
            ...TEST_AUTH_ENV,
            ...(boot.env ?? {
                SPUR_MCP_TOKEN: MCP_TOKEN,
                SPUR_A2A_TOKEN: 'a2a-token-value-0000',
                SPUR_GATEWAY_PORT: '1',
            }),
        },
        logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
        getDb: async () => db,
        systemEventDao: async () => new SystemEventDao(db),
        bootConfig: () => ({
            // The other built-ins read their switches at mount, so a slice must carry the whole shape.
            logging: { level: 'error' },
            telemetry: { enabled: false },
            events: { enabled: true, diagnostic: false },
            jobqueue: { enabled: false },
            scheduler: { enabled: false },
            mcp: {
                enabled: (boot.mcp ?? { enabled: false }).enabled,
                ...((boot.mcp?.namespace ?? undefined) === undefined ? {} : { namespace: boot.mcp?.namespace }),
            },
            a2a: { enabled: (boot.a2a ?? { enabled: false }).enabled },
            auth: {
                tokenEnv: boot.auth?.tokenEnv ?? boot.mcp?.tokenEnv ?? boot.mcp?.authEnv ?? boot.a2a?.authEnv ?? null,
            },
            ...(boot.gateway === undefined ? {} : { gateway: boot.gateway }),
            // 1449 R1/R4: a config load that failed is carried on the boot config, not swallowed.
            ...(boot.configDiagnostic === undefined ? {} : { configDiagnostic: boot.configDiagnostic }),
        }),
        reloadAgentConfig: async () => boot.config ?? null,
        eventBus: () => ({ emit: () => {} }),
        spurConfig: null,
    } as unknown as ServerContext;
    return {
        ctx,
        close: async () => {
            await db.close();
        },
    };
}

function appFor(ctx: ServerContext) {
    return withApiAuth(createApp(undefined, { ctx }));
}

async function statusOf(ctx: ServerContext, headers: Record<string, string> = {}): Promise<Response> {
    return appFor(ctx).fetch(
        new Request('http://127.0.0.1:3007/api/integrations/status', {
            headers: { authorization: `Bearer ${TEST_OPERATOR_TOKEN}`, ...headers },
        }),
    ) as Promise<Response>;
}

describe('1423 — the status procedure is always mounted (R1)', () => {
    test('it answers with both surfaces off', async () => {
        const { ctx, close } = await makeCtx();
        try {
            const res = await statusOf(ctx);
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                mcp: { enabled: boolean; auth: { envName: string; tokenPresent: boolean } };
                a2a: { enabled: boolean };
                gateway: { served: boolean };
            };
            expect(body.mcp.enabled).toBe(false);
            expect(body.mcp.auth).toEqual({ envName: '', tokenPresent: false });
            expect(body.a2a.enabled).toBe(false);
            expect(body.gateway).toEqual({ served: false });
        } finally {
            await close();
        }
    });

    test('both procedures exist on the router', async () => {
        const { ctx, close } = await makeCtx();
        try {
            const usage = (await appFor(ctx).fetch(
                new Request('http://127.0.0.1:3007/api/integrations/usage'),
            )) as Response;
            expect(usage.status).toBe(200);
            const body = (await usage.json()) as { tools: unknown[] };
            expect(Array.isArray(body.tools)).toBe(true);
        } finally {
            await close();
        }
    });
});

describe('1423 — no token value in the payload (R2)', () => {
    test('the MCP block reports the variable name and its presence only', async () => {
        const { ctx, close } = await makeCtx({ mcp: { enabled: true, authEnv: 'SPUR_MCP_TOKEN' } });
        try {
            const res = await statusOf(ctx);
            const raw = await res.text();
            expect(res.status).toBe(200);
            expect(raw).not.toContain(MCP_TOKEN);
            const body = JSON.parse(raw) as { mcp: { enabled: boolean; auth: unknown; url: string } };
            expect(body.mcp.enabled).toBe(true);
            expect(body.mcp.auth).toEqual({ envName: 'SPUR_MCP_TOKEN', tokenPresent: true });
            expect(body.mcp.url).toBe('http://127.0.0.1:3007/mcp');
        } finally {
            await close();
        }
    });

    test('the catalog comes from the same descriptors tools/list serves', async () => {
        const { ctx, close } = await makeCtx({ mcp: { enabled: true, authEnv: 'SPUR_MCP_TOKEN' } });
        try {
            const body = (await (await statusOf(ctx)).json()) as {
                mcp: { tools: Array<{ name: string; origin: string; annotations: unknown }> };
            };
            // The descriptor count, not a fixed number: every catalog addition grows both sides.
            expect(body.mcp.tools).toHaveLength(BUILTIN_TOOL_NAMES.length);
            expect(body.mcp.tools.every((tool) => tool.origin === 'built-in')).toBe(true);
            expect(body.mcp.tools.every((tool) => tool.annotations !== null)).toBe(true);
        } finally {
            await close();
        }
    });
});

describe('1423 — the gateway block (R5)', () => {
    test('a direct-root request uses the registered local canonical gateway base', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-integrations-direct-'));
        const projectsFile = join(cwd, 'projects.json');
        setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
        await new ProjectRegistry(projectsFile).upsert({ name: 'integrations-test', path: cwd, port: 3007 });
        const { ctx, close } = await makeCtx({
            cwd,
            mcp: { enabled: true, authEnv: 'SPUR_MCP_TOKEN' },
            env: { SPUR_MCP_TOKEN: MCP_TOKEN, SPUR_GATEWAY_PORT: '3000' },
        });
        try {
            const body = (await (await statusOf(ctx)).json()) as { mcp: { url: string } };
            expect(body.mcp.url).toBe('http://localhost:3000/integrations-test/mcp');
        } finally {
            await close();
            removeEnvVar('SPUR_PROJECTS_FILE');
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('counters come from the gateway health read', async () => {
        const counters = {
            since: '2026-11-22T00:00:00.000Z',
            requests: 7,
            status4xx: 1,
            status5xx: 0,
            upstreamRestarts: { tslibs: 1 },
        };
        setGatewayProbeFetchForTesting(async (input) => {
            expect(input).toContain('/api/health');
            return Response.json({ ok: true, gateway: true, counters });
        });
        const { ctx, close } = await makeCtx();
        try {
            const body = (await (
                await statusOf(ctx, { 'x-forwarded-host': 'localhost:3000', 'x-forwarded-prefix': '/tslibs' })
            ).json()) as { gateway: { counters: unknown; diagnostic?: string } };
            expect(body.gateway.counters).toEqual(counters);
            expect(body.gateway.diagnostic).toBeUndefined();
        } finally {
            setGatewayProbeFetchForTesting(undefined);
            await close();
        }
    });

    test('gateway probe uses SPUR_GATEWAY_PORT and honors x-forwarded-proto', async () => {
        const { ctx, close } = await makeCtx({
            mcp: { enabled: true, authEnv: 'SPUR_MCP_TOKEN' },
            env: { SPUR_MCP_TOKEN: MCP_TOKEN, SPUR_GATEWAY_PORT: '4123' },
        });
        const probedUrls: string[] = [];
        setGatewayProbeFetchForTesting(async (input) => {
            probedUrls.push(input);
            return Response.json({
                ok: true,
                gateway: true,
                counters: {
                    since: '2026-11-22T00:00:00.000Z',
                    requests: 1,
                    status4xx: 0,
                    status5xx: 0,
                    upstreamRestarts: {},
                },
            });
        });
        try {
            const res = await statusOf(ctx, {
                'x-forwarded-proto': 'https',
                'x-forwarded-host': 'spur.example.com',
                'x-forwarded-prefix': '/tslibs',
            });
            expect(res.status).toBe(200);
            expect(probedUrls[0]).toStartWith('http://localhost:4123/api/health');
            const body = (await res.json()) as { mcp: { url: string }; gateway: { rootMcpUrl?: string } };
            expect(body.mcp.url).toBe('https://spur.example.com/tslibs/mcp');
            expect(body.gateway.rootMcpUrl).toBe('https://spur.example.com/mcp');
        } finally {
            setGatewayProbeFetchForTesting(undefined);
            await close();
        }
    });

    test('gateway probe and direct-root canonical URL honor bootConfig.gateway.port when SPUR_GATEWAY_PORT is unset', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-integrations-cfg-port-'));
        const projectsFile = join(cwd, 'projects.json');
        setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
        await new ProjectRegistry(projectsFile).upsert({ name: 'integrations-test', path: cwd, port: 3007 });
        const { ctx, close } = await makeCtx({
            cwd,
            mcp: { enabled: true, authEnv: 'SPUR_MCP_TOKEN' },
            gateway: { port: 3070, explicit: true },
            env: { SPUR_MCP_TOKEN: MCP_TOKEN },
        });
        const probedUrls: string[] = [];
        setGatewayProbeFetchForTesting(async (input) => {
            probedUrls.push(input);
            return Response.json({
                ok: true,
                gateway: true,
                counters: {
                    since: '2026-11-22T00:00:00.000Z',
                    requests: 2,
                    status4xx: 0,
                    status5xx: 0,
                    upstreamRestarts: {},
                },
                mcp: { enabled: true, auth: { envName: 'SPUR_MCP_TOKEN', tokenPresent: true } },
            });
        });
        try {
            const directBody = (await (await statusOf(ctx)).json()) as { mcp: { url: string } };
            expect(directBody.mcp.url).toBe('http://localhost:3070/integrations-test/mcp');

            const proxiedRes = await statusOf(ctx, {
                'x-forwarded-host': 'localhost:3070',
                'x-forwarded-prefix': '/integrations-test',
            });
            expect(proxiedRes.status).toBe(200);
            expect(probedUrls[0]).toStartWith('http://localhost:3070/api/health');
            const proxiedBody = (await proxiedRes.json()) as {
                gateway: { served: boolean; mcp?: { enabled: boolean } };
            };
            expect(proxiedBody.gateway.served).toBe(true);
            expect(proxiedBody.gateway.mcp?.enabled).toBe(true);
        } finally {
            setGatewayProbeFetchForTesting(undefined);
            await close();
            removeEnvVar('SPUR_PROJECTS_FILE');
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('a forwarded prefix makes it a gateway request; an unreadable probe is reported, not thrown', async () => {
        const { ctx, close } = await makeCtx();
        try {
            const res = await statusOf(ctx, { 'x-forwarded-host': 'localhost:3000', 'x-forwarded-prefix': '/tslibs' });
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                gateway: {
                    served: boolean;
                    namespace: string;
                    rootMcpUrl: string;
                    counters: unknown;
                    diagnostic?: string;
                };
            };
            expect(body.gateway.served).toBe(true);
            expect(body.gateway.namespace).toBe('/tslibs');
            expect(body.gateway.rootMcpUrl).toBe('http://localhost:3000/mcp');
            // Nothing listens on the gateway port in a test process: null counters + a diagnostic.
            expect(body.gateway.counters).toBeNull();
            expect(typeof body.gateway.diagnostic).toBe('string');
        } finally {
            await close();
        }
    });
});

describe('1423 — history supports both spellings of protocol prefixes (R7)', () => {
    const protocolEvents = { mcp: 'mcp.tool.called', a2a: 'a2a.message.received', auth: 'auth.denied' };
    for (const [prefix, event] of Object.entries(protocolEvents)) {
        test(`prefix=${prefix} and prefix=${prefix}. read the same cataloged family`, async () => {
            const { ctx, close } = await makeCtx();
            try {
                const dao = await ctx.systemEventDao();
                for (const name of Object.values(protocolEvents)) {
                    await dao.insert({ id: name, event_name: name, occurred_at: '2026-07-03T23:59:59.000Z' });
                }
                const app = appFor(ctx);
                for (const filter of [prefix, `${prefix}.`]) {
                    const res = await app.request(`/api/events/history?prefix=${filter}`);
                    expect(res.status).toBe(200);
                    const body = (await res.json()) as { events: Array<{ id: string; prefix: string }> };
                    expect(body.events.map((row) => [row.id, row.prefix])).toEqual([[event, prefix]]);
                }
            } finally {
                await close();
            }
        });
    }

    test('an unknown dotted prefix is still refused', async () => {
        const { ctx, close } = await makeCtx();
        try {
            const res = (await appFor(ctx).fetch(
                new Request('http://127.0.0.1:3007/api/events/history?prefix=unknown.'),
            )) as Response;
            expect(res.status).toBe(400);
        } finally {
            await close();
        }
    });
});

describe('1423 — the module registers unconditionally', () => {
    test('its mount is a no-op and its name is stable', () => {
        expect(integrationsModule.name).toBe('integrations');
        expect(() => integrationsModule.mount(undefined as never, undefined)).not.toThrow();
    });
});

// ─── 1438 R1: the namespace, its provenance and the refused exposures ──────────────────────
// The failure modes: a discarded resolver issue list (the seam 1437 filed as G1), a provenance
// that reports "config" for a manifest, and a status catalog that disagrees with `tools/list`.

const fixtures: string[] = [];
afterAll(() => {
    for (const root of fixtures) rmSync(root, { recursive: true, force: true });
});

/** A scratch project carrying the given files (relative path → body). */
function fixture(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'spur-integrations-1438-'));
    fixtures.push(root);
    for (const [path, body] of Object.entries(files)) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), body);
    }
    return root;
}

/** An exposable workflow definition; two of the same `name` derive one colliding tool name. */
function exposedWorkflow(name: string): string {
    return `name: ${name}
kind: state-machine
metadata:
  mcp:
    expose: true
initialState: start
states:
  - id: start
terminalStates:
  - start
`;
}

interface ExposureBody {
    mcp: {
        namespace?: string | null;
        namespaceSource?: string;
        tools: Array<{ name: string }>;
        exposureIssues?: Array<{ tool: string; file: string; reason: string; remedy: string }>;
    };
}

/** The names `tools/list` serves from the same context (the agreement half of AC1). */
async function listedToolNames(ctx: ServerContext): Promise<string[]> {
    const res = (await appFor(ctx).fetch(
        new Request('http://127.0.0.1:3007/mcp', {
            method: 'POST',
            headers: {
                authorization: `Bearer ${MCP_TOKEN}`,
                'content-type': 'application/json',
                'mcp-protocol-version': '2026-07-28',
            },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        }),
    )) as Response;
    const body = (await res.json()) as { result?: { tools?: Array<{ name: string }> } };
    return (body.result?.tools ?? []).map((tool) => tool.name).sort();
}

describe('1438 — namespace provenance and refused exposures (R1)', () => {
    test('explicit config wins, a colliding workflow is refused with a remedy, and both catalogs agree', async () => {
        const root = fixture({
            '.spur/workflows/report.yaml': exposedWorkflow('report'),
            '.spur/workflows/dup-a.yaml': exposedWorkflow('dup'),
            '.spur/workflows/dup-b.yaml': exposedWorkflow('dup'),
        });
        const { ctx, close } = await makeCtx({
            mcp: { enabled: true, authEnv: 'SPUR_MCP_TOKEN', namespace: 'ops' },
            cwd: root,
        });
        try {
            const body = (await (await statusOf(ctx)).json()) as ExposureBody;
            expect(body.mcp.namespace).toBe('ops');
            expect(body.mcp.namespaceSource).toBe('config');
            const names = body.mcp.tools.map((tool) => tool.name);
            expect(names).toContain('ops_report');
            expect(names).not.toContain('ops_dup');
            const issues = body.mcp.exposureIssues ?? [];
            expect(issues.map((issue) => [issue.tool, issue.reason])).toEqual([
                ['ops_dup', 'duplicate'],
                ['ops_dup', 'duplicate'],
            ]);
            expect(issues.every((issue) => issue.remedy.includes('rename'))).toBe(true);
            expect(issues[0]?.file).toEndWith('dup-a.yaml');
            expect(names.sort()).toEqual(await listedToolNames(ctx));
        } finally {
            await close();
        }
    });

    test('one valid plugin manifest supplies the namespace when none is configured', async () => {
        const root = fixture({
            'plugins/kk/plugin.json': JSON.stringify({ name: 'kk' }),
            '.spur/workflows/report.yaml': exposedWorkflow('report'),
        });
        const { ctx, close } = await makeCtx({ mcp: { enabled: true, authEnv: 'SPUR_MCP_TOKEN' }, cwd: root });
        try {
            const body = (await (await statusOf(ctx)).json()) as ExposureBody;
            expect(body.mcp.namespace).toBe('kk');
            expect(body.mcp.namespaceSource).toBe('plugin-manifest');
            expect(body.mcp.tools.map((tool) => tool.name)).toContain('kk_report');
            expect(body.mcp.exposureIssues).toEqual([]);
        } finally {
            await close();
        }
    });

    test('no namespace refuses every exposed workflow with the enabling remedy', async () => {
        const root = fixture({ '.spur/workflows/report.yaml': exposedWorkflow('report') });
        const { ctx, close } = await makeCtx({ mcp: { enabled: true, authEnv: 'SPUR_MCP_TOKEN' }, cwd: root });
        try {
            const body = (await (await statusOf(ctx)).json()) as ExposureBody;
            expect(body.mcp.namespace).toBeNull();
            expect(body.mcp.namespaceSource).toBe('none');
            const issues = body.mcp.exposureIssues ?? [];
            // Only the project's own opt-in is refused; a Spur-shipped shared-layer opt-in
            // (history-anatomy) is not the operator's misconfiguration and stays silent.
            expect(issues).toHaveLength(1);
            expect(issues[0]?.file.endsWith('report.yaml')).toBe(true);
            expect(issues[0]?.reason).toBe('no-namespace');
            expect(issues[0]?.remedy).toContain('SPUR_MCP_NAMESPACE');
            expect(body.mcp.tools.map((tool) => tool.name)).not.toContain('report');
            expect((body.mcp.tools.map((tool) => tool.name) as string[]).sort()).toEqual(await listedToolNames(ctx));
        } finally {
            await close();
        }
    });
});

// ─── 1440 R2: outbound credential state, by variable name only ──────────────────────────────
const PEER_TOKEN = 'integrations-peer-token-value-9876';

describe('1440 — outbound credential state (R2)', () => {
    test('a declared credential reports its variable name and presence, never the value', async () => {
        const { ctx, close } = await makeCtx({
            // The listener stays off: the outbound block is built from the declaration, and an
            // enabled A2A module would need its own inbox seam in this slice.
            a2a: { enabled: false, authEnv: null },
            env: { PEER_A2A_TOKEN: PEER_TOKEN, SPUR_GATEWAY_PORT: '1' },
            config: {
                agent: {
                    fleet: {
                        members: [
                            {
                                id: 'peer',
                                a2a: 'https://peer.example/.well-known/agent-card.json',
                                authEnv: 'PEER_A2A_TOKEN',
                            },
                            {
                                id: 'unset-peer',
                                a2a: 'https://other.example/.well-known/agent-card.json',
                                authEnv: 'UNSET_PEER_TOKEN',
                            },
                        ],
                    },
                },
            },
        });
        try {
            const raw = await (await statusOf(ctx)).text();
            expect(raw).not.toContain(PEER_TOKEN);
            const body = JSON.parse(raw) as {
                a2a: {
                    members: Array<{
                        member: string;
                        direction: string;
                        kind: string;
                        target: string;
                        auth?: { envName: string; tokenPresent: boolean };
                    }>;
                };
            };
            const outbound = body.a2a.members.filter((member) => member.direction === 'outbound');
            const byEnv = new Map(outbound.map((member) => [member.auth?.envName, member]));
            expect(byEnv.get('PEER_A2A_TOKEN')?.auth).toEqual({ envName: 'PEER_A2A_TOKEN', tokenPresent: true });
            expect(byEnv.get('UNSET_PEER_TOKEN')?.auth).toEqual({ envName: 'UNSET_PEER_TOKEN', tokenPresent: false });
            expect(byEnv.get('PEER_A2A_TOKEN')?.target).toBe('https://peer.example/.well-known/agent-card.json');
        } finally {
            await close();
        }
    });
});

// ─── 1468 R3: the remote dialog read on the served API ─────────────────────────────────────
const REMOTE_THREAD = [
    {
        id: 'msg-root',
        fromId: 'ts-libs-coder',
        toId: 'operator',
        body: 'remote root',
        kind: 'chat',
        status: 'delivered',
        attempts: 1,
        error: null,
        claimedAt: null,
        deliveredAt: 1_000,
        readAt: null,
        inReplyTo: null,
        threadId: 'ctx-1',
        requestKey: null,
        contextId: null,
        taskId: null,
        parentRunId: null,
        createdAt: 1_000,
    },
];

describe('1468 — integrations.remoteDialog (R3/R4)', () => {
    /** The route under test, through the served API. */
    async function remoteDialogOf(ctx: ServerContext, query: string): Promise<{ status: number; body: unknown }> {
        const res = (await appFor(ctx).fetch(
            new Request(`http://127.0.0.1:3007/api/integrations/remote-dialog?${query}`),
        )) as Response;
        return { status: res.status, body: await res.json().catch(() => null) };
    }

    /** The outbound member ids the status read lists — the same ids the dialog input addresses. */
    async function outboundMembers(
        ctx: ServerContext,
    ): Promise<Array<{ member: string; direction: string; kind: string; target: string }>> {
        const body = (await (await statusOf(ctx)).json()) as {
            a2a: { members: Array<{ member: string; direction: string; kind: string; target: string }> };
        };
        return body.a2a.members.filter((entry) => entry.direction === 'outbound');
    }

    /** The outbound member ids the status read lists — the same ids the dialog input addresses. */
    async function outboundIds(ctx: ServerContext): Promise<string[]> {
        return (await outboundMembers(ctx)).map((entry) => entry.member);
    }

    function stubRemoteGateway(port: number): string[] {
        const requested: string[] = [];
        setGatewayProbeFetchForTesting(async (input, init) => {
            const url = new URL(input);
            if (url.origin !== `http://localhost:${port}`) return new Response(null, { status: 404 });
            if (url.pathname === '/api/health') return Response.json({ ok: true, gateway: true });
            requested.push(`${init?.method} ${url.pathname}`);
            return Response.json(REMOTE_THREAD);
        });
        return requested;
    }

    test('an a2a-kind peer is marked outside the gateway, never guessed', async () => {
        const { ctx, close } = await makeCtx({
            a2a: { enabled: false, authEnv: null },
            config: { agent: { fleet: { members: [{ id: 'peer', a2a: 'https://peer.example/a2a' }] } } },
        });
        try {
            const [peer] = await outboundIds(ctx);
            expect(peer).toBeDefined();
            const { status, body } = await remoteDialogOf(ctx, `member=${peer}&remoteContextId=ctx-1`);
            expect(status).toBe(200);
            expect(body).toEqual({ status: 'outside-gateway' });
        } finally {
            await close();
        }
    });

    test('a member this project does not declare is unavailable, with the reason', async () => {
        const { ctx, close } = await makeCtx();
        try {
            const { status, body } = await remoteDialogOf(ctx, 'member=ghost&remoteContextId=ctx-1');
            expect(status).toBe(200);
            expect(body).toEqual({ status: 'unavailable', reason: 'no outbound member "ghost" on this project' });
        } finally {
            await close();
        }
    });

    test('a same-gateway project member reads the remote thread through the gateway', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'remote-dialog-'));
        const registryPath = join(dir, 'projects.json');
        // The supported writer (the same one `serve` and the neighbour tests use).
        await new ProjectRegistry(registryPath).upsert({
            name: 'ts-libs',
            path: '/tmp/ts-libs',
            prefix: '/tslibs',
            port: 0,
        });
        const port = 4123;
        const { ctx, close } = await makeCtx({
            a2a: { enabled: false, authEnv: null },
            env: { SPUR_PROJECTS_FILE: registryPath, SPUR_GATEWAY_PORT: String(port) },
            config: { agent: { fleet: { members: [{ id: 'tslibs-coder', project: 'ts-libs', member: 'coder' }] } } },
        });
        const requested = stubRemoteGateway(port);
        try {
            const outbound = await outboundMembers(ctx);
            expect(outbound).toHaveLength(1);
            expect(outbound[0]?.kind).toBe('project');
            expect(outbound[0]?.target).toBe('ts-libs/coder');
            const { status, body } = await remoteDialogOf(ctx, `member=${outbound[0]?.member}&remoteContextId=ctx-1`);
            expect(status).toBe(200);
            const result = body as { status: string; messages?: Array<{ id: string }> };
            expect(result).toMatchObject({ status: 'remote' });
            expect(result.messages?.map((m) => m.id)).toEqual(['msg-root']);
            expect(requested).toEqual(['GET /tslibs/api/inbox/messages/ctx-1/thread']);
        } finally {
            setGatewayProbeFetchForTesting(undefined);
            await close();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('uses the loopback x-forwarded-host port when SPUR_GATEWAY_PORT is unset', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'remote-dialog-fwd-'));
        const registryPath = join(dir, 'projects.json');
        await new ProjectRegistry(registryPath).upsert({
            name: 'ts-libs',
            path: '/tmp/ts-libs',
            prefix: '/tslibs',
            port: 0,
        });
        const port = 4123;
        const { ctx, close } = await makeCtx({
            a2a: { enabled: false, authEnv: null },
            env: { SPUR_PROJECTS_FILE: registryPath },
            config: { agent: { fleet: { members: [{ id: 'tslibs-coder', project: 'ts-libs', member: 'coder' }] } } },
        });
        const requested = stubRemoteGateway(port);
        try {
            const outbound = await outboundMembers(ctx);
            const res = (await appFor(ctx).fetch(
                new Request(
                    `http://127.0.0.1:3007/api/integrations/remote-dialog?member=${encodeURIComponent(outbound[0]?.member ?? '')}&remoteContextId=ctx-1`,
                    {
                        headers: {
                            authorization: `Bearer ${TEST_OPERATOR_TOKEN}`,
                            'x-forwarded-host': `localhost:${port}`,
                            'x-forwarded-prefix': '/integrations-test',
                        },
                    },
                ),
            )) as Response;
            expect(res.status).toBe(200);
            const result = (await res.json()) as { status: string };
            expect(result.status).toBe('remote');
            expect(requested).toEqual(['GET /tslibs/api/inbox/messages/ctx-1/thread']);
        } finally {
            setGatewayProbeFetchForTesting(undefined);
            await close();
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

// ─── 1449 R1: gateway port precedence and startup config diagnostics ──────────────────────
// The failure modes: probing a gateway nobody configured (default 3000 while the caller reached a
// different loopback port), trusting a tunnel's :443 as a local port, an explicit port losing to a
// forwarded header, and a broken config reading as "every surface off" with no explanation.
describe('1449 — gateway port precedence (R1)', () => {
    /** One status read through a gateway, returning the loopback URL the probe fetched. */
    async function probedUrl(
        boot: { gateway?: { port: number; explicit?: boolean } },
        env: Record<string, string | undefined>,
        forwardedHost: string,
    ): Promise<string | undefined> {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-integrations-prec-'));
        const projectsFile = join(cwd, 'projects.json');
        setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
        await new ProjectRegistry(projectsFile).upsert({ name: 'integrations-test', path: cwd, port: 3007 });
        const { ctx, close } = await makeCtx({
            cwd,
            mcp: { enabled: true, authEnv: 'SPUR_MCP_TOKEN' },
            ...boot,
            env: { SPUR_MCP_TOKEN: MCP_TOKEN, ...env },
        });
        const probed: string[] = [];
        setGatewayProbeFetchForTesting(async (input) => {
            probed.push(input);
            return Response.json({
                counters: {
                    since: '2026-11-22T00:00:00.000Z',
                    requests: 1,
                    status4xx: 0,
                    status5xx: 0,
                    upstreamRestarts: {},
                },
                mcp: { enabled: true, auth: { envName: 'SPUR_MCP_TOKEN', tokenPresent: true } },
            });
        });
        try {
            await statusOf(ctx, { 'x-forwarded-host': forwardedHost, 'x-forwarded-prefix': '/integrations-test' });
            return probed[0];
        } finally {
            setGatewayProbeFetchForTesting(undefined);
            await close();
            removeEnvVar('SPUR_PROJECTS_FILE');
            rmSync(cwd, { recursive: true, force: true });
        }
    }

    test('an unconfigured port falls back to the loopback x-forwarded-host port', async () => {
        expect(await probedUrl({}, {}, 'localhost:3070')).toBe('http://localhost:3070/api/health');
        expect(await probedUrl({}, {}, '127.0.0.1:4123')).toBe('http://localhost:4123/api/health');
    });

    test('a non-loopback forwarded host never contributes a port', async () => {
        expect(await probedUrl({}, {}, 'spur.example.com:443')).toBe('http://localhost:3000/api/health');
    });

    test('an explicit env port wins over the forwarded host', async () => {
        expect(await probedUrl({}, { SPUR_GATEWAY_PORT: '4123' }, 'localhost:3070')).toBe(
            'http://localhost:4123/api/health',
        );
    });

    test('an explicitly configured YAML port wins over the forwarded host', async () => {
        expect(await probedUrl({ gateway: { port: 3070, explicit: true } }, {}, 'localhost:9999')).toBe(
            'http://localhost:3070/api/health',
        );
    });
});

describe('1449 — config diagnostics and the unauthenticated wire signal (R1/R3)', () => {
    test('a failed config load is named on the status read instead of reading as all-off', async () => {
        const { ctx, close } = await makeCtx({ configDiagnostic: 'server.mcp.enabled: expected boolean' });
        try {
            const body = (await (await statusOf(ctx)).json()) as {
                configDiagnostic?: string;
                mcp: { enabled: boolean };
            };
            expect(body.mcp.enabled).toBe(false);
            expect(body.configDiagnostic).toContain('server.mcp.enabled');
        } finally {
            await close();
        }
    });

    test('a clean boot carries no configDiagnostic at all', async () => {
        const { ctx, close } = await makeCtx();
        try {
            const body = (await (await statusOf(ctx)).json()) as { configDiagnostic?: string };
            expect(body.configDiagnostic).toBeUndefined();
        } finally {
            await close();
        }
    });

    test('an enabled MCP surface without a unified token variable reports an empty env name and no token', async () => {
        const { ctx, close } = await makeCtx({ mcp: { enabled: true }, env: {} });
        try {
            const body = (await (await statusOf(ctx)).json()) as {
                mcp: { auth: { envName: string; tokenPresent: boolean } };
            };
            expect(body.mcp.auth).toEqual({ envName: '', tokenPresent: false });
            expect(body.mcp.auth).not.toHaveProperty('allowUnauthenticated');
        } finally {
            await close();
        }
    });
});

describe('1449 — per-agent MCP readiness (R4)', () => {
    test('the read-only procedure answers one entry per supported agent and never a token value', async () => {
        const { ctx, close } = await makeCtx({ mcp: { enabled: true, authEnv: 'SPUR_MCP_TOKEN' } });
        try {
            const res = (await appFor(ctx).fetch(
                new Request('http://127.0.0.1:3007/api/integrations/agent-readiness'),
            )) as Response;
            expect(res.status).toBe(200);
            const raw = await res.text();
            expect(raw).not.toContain(MCP_TOKEN);
            const body = JSON.parse(raw) as {
                available: boolean;
                agents: Array<{ agent: string; state: string; detail: string; observedCalls: number }>;
            };
            expect(body.available).toBe(true);
            expect(body.agents.map((entry) => entry.agent)).toEqual([
                'claude',
                'codex',
                'gemini',
                'pi',
                'omp',
                'opencode',
                'antigravity',
                'grok',
                'openclaw',
                'hermes',
                'deepseek',
            ]);
            const states = ['active', 'configured', 'misconfigured', 'not-configured', 'not-installed'];
            for (const entry of body.agents) {
                expect(states).toContain(entry.state);
                expect(entry.detail.length).toBeGreaterThan(0);
            }
        } finally {
            await close();
        }
    });

    test('uses the loopback x-forwarded-host port as the expected gateway port when SPUR_GATEWAY_PORT is unset', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-readiness-fwd-'));
        const binDir = join(root, 'bin');
        mkdirSync(binDir, { recursive: true });
        const geminiBin = join(binDir, 'gemini');
        writeFileSync(geminiBin, '#!/bin/sh\nexit 0\n', 'utf8');
        chmodSync(geminiBin, 0o755);
        const settingsPath = join(homedir(), '.gemini', 'settings.json');
        const settings = JSON.stringify({ mcpServers: { spur: { httpUrl: 'http://localhost:3070/mcp' } } });

        const prevPath = getEnvVar('PATH');
        setEnvVar('PATH', binDir);
        const { ctx, close } = await makeCtx({
            cwd: root,
            mcp: { enabled: true, authEnv: null },
            env: {},
            fs: {
                ...createNodeFileSystem(root),
                exists: async (path: string) => path === settingsPath,
                readFile: async (path: string) => (path === settingsPath ? settings : ''),
            },
        });
        try {
            const read = async (forwardedHost: string) =>
                (await (
                    await appFor(ctx).fetch(
                        new Request('http://127.0.0.1:3007/api/integrations/agent-readiness', {
                            headers: {
                                authorization: `Bearer ${TEST_OPERATOR_TOKEN}`,
                                'x-forwarded-host': forwardedHost,
                                'x-forwarded-prefix': '/integrations-test',
                            },
                        }),
                    )
                ).json()) as { agents: Array<{ agent: string; state: string; detail: string }> };

            const matching = (await read('localhost:3070')).agents.find((entry) => entry.agent === 'gemini');
            expect(matching?.state).toBe('configured');

            const mismatched = (await read('localhost:9999')).agents.find((entry) => entry.agent === 'gemini');
            expect(mismatched?.state).toBe('misconfigured');
            expect(mismatched?.detail).toContain('gateway port is 9999');
        } finally {
            if (prevPath === undefined) removeEnvVar('PATH');
            else setEnvVar('PATH', prevPath);
            await close();
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('honors runtime PATH overrides even when Bun.which startup PATH differs', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-readiness-path-'));
        const baseFs = createNodeFileSystem(root);
        const { ctx, close } = await makeCtx({
            cwd: root,
            mcp: { enabled: false, authEnv: null },
            env: { PATH: join(root, 'empty-bin') },
            fs: { ...baseFs, exists: async () => false },
        });
        try {
            const res = (await appFor(ctx).fetch(
                new Request('http://127.0.0.1:3007/api/integrations/agent-readiness'),
            )) as Response;
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                agents: Array<{ agent: string; state: string }>;
            };
            const claude = body.agents.find((entry) => entry.agent === 'claude');
            expect(claude?.state).toBe('not-installed');
        } finally {
            await close();
            rmSync(root, { recursive: true, force: true });
        }
    });
});
