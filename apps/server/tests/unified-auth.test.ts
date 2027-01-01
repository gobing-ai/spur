import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
    createGatewayHandler,
    exposureViolations,
    forwardingExposureViolation,
    issueCaller,
    normalizeProjectPath,
    resetSessionSignInRateLimiterForTests,
    revokeCaller,
} from '@gobing-ai/spur-app';
import {
    buildConfigFromEnv,
    getEnvVar,
    getEnvVars,
    removeEnvVar,
    setEnvVar,
    spurConfigSchema,
} from '@gobing-ai/spur-config';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { Hono } from 'hono';
import { createApp } from '../src/bootstrap';
import type { ServerContext } from '../src/context';
import { startGateway } from '../src/gateway';
import {
    bearerGuard,
    bootstrapMachineLocalToken,
    ensureLocalToken,
    isGenuinelyLocalRequest,
    listenerAuthSettings,
    localTokenPath,
    readLocalToken,
} from '../src/middleware/bearer-guard';
import { a2aModule } from '../src/modules/a2a';
import { mcpModule } from '../src/modules/mcp';
import { MIN_MCP_PROTOCOL_VERSION } from '../src/modules/mcp/protocol';

/**
 * G93 task 1704 acceptance evidence, adapted to G94: one unified operator credential authorizes
 * project MCP, A2A and the gateway root (AC3), project limits and expiry deny (AC2), and the
 * machine-local token is created once with mode 0600 and accepted only on genuinely loopback
 * ingress (AC4). The legacy surface-bound token and allowUnauthenticated settings are retired:
 * declaring them fails config loading in packages/config, and runtime ignores their old fields.
 */
const VERSION = MIN_MCP_PROTOCOL_VERSION;

interface CapturedWarning {
    message: string;
    detail?: Record<string, unknown>;
}

interface Fixture {
    ctx: ServerContext;
    warnings: CapturedWarning[];
}

function makeContext(options: {
    cwd: string;
    env: Record<string, string | undefined>;
    mcp?: { enabled: boolean };
    a2a?: { enabled: boolean };
    auth?: { tokenEnv: string | null };
}): Fixture {
    const warnings: CapturedWarning[] = [];
    const logger = {
        debug: () => {},
        info: () => {},
        warn: (message: string, detail?: Record<string, unknown>) => {
            warnings.push({ message, detail });
        },
        error: () => {},
    };
    const ctx = {
        cwd: options.cwd,
        fs: createNodeFileSystem(),
        runDir: join(options.cwd, '.spur', 'run'),
        env: options.env,
        getDb: async () => {
            throw new Error('unified-auth fixture has no database');
        },
        inbox: () => ({ list: async () => ({ messages: [] }) }),
        supervisor: () => ({ stop: async () => {} }),
        fleet: () => ({ listAgentSpecs: async () => [] }),
        fleetService: () => ({ listFleetMembers: async () => [], memberAddresses: async () => [] }),
        workflowService: () => ({ memberContinuation: () => ({}) }),
        logger,
        eventBus: () => ({ emit: async () => {} }),
        bootConfig: () => ({
            logging: { enabled: false, level: 'info', console: false },
            telemetry: { enabled: false },
            events: { enabled: true, diagnostic: false },
            jobqueue: { enabled: false },
            scheduler: { enabled: false },
            ...(options.auth === undefined ? {} : { auth: options.auth }),
            ...(options.mcp === undefined ? {} : { mcp: options.mcp }),
            ...(options.a2a === undefined ? {} : { a2a: options.a2a }),
        }),
    } as unknown as ServerContext;
    return { ctx, warnings };
}

function serve(app: Hono): { server: ReturnType<typeof Bun.serve>; port: number; stop: () => void } {
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 0, fetch: app.fetch });
    return { server, port: server.port ?? 0, stop: () => server.stop(true) };
}

function mcpPost(
    port: number,
    token: string,
    options: { tool?: string; args?: Record<string, unknown>; headers?: Record<string, string> } = {},
): Promise<Response> {
    return fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Mcp-Protocol-Version': VERSION,
            Authorization: `Bearer ${token}`,
            ...options.headers,
        },
        body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: options.tool ?? 'sp_hub_status', arguments: options.args ?? {} },
        }),
    });
}

function a2aPost(port: number, token: string, headers: Record<string, string> = {}): Promise<Response> {
    return fetch(`http://127.0.0.1:${port}/a2a/message:send`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            ...headers,
        },
        body: '{}',
    });
}

function mcpCallerId(body: unknown): string {
    const typed = body as {
        result?: { structuredContent?: { callerId?: string } };
    };
    return typed.result?.structuredContent?.callerId ?? '';
}

function tempDir(prefix: string): string {
    return mkdtempSync(join(tmpdir(), prefix));
}

function writeProjectsFile(dir: string, entries: Array<{ name: string; path: string; prefix: string }>): string {
    const file = join(dir, 'projects.json');
    writeFileSync(
        file,
        JSON.stringify({
            schema_version: 1,
            projects: entries.map((entry) => ({
                name: entry.name,
                path: entry.path,
                host: 'localhost',
                port: 0,
                prefix: entry.prefix,
            })),
        }),
    );
    return file;
}

describe('G93 1704 unified auth', () => {
    test('AC1: a retired surface-bound token value has no effect; only the unified operator token grants access', async () => {
        const root = tempDir('spur-1704-ac1-');
        const unifiedValue = 'synthetic-unified-1704-ac1';
        const staleValue = 'synthetic-stale-surface-1704';
        const env: Record<string, string | undefined> = {
            SPUR_AUTH_TOKEN_ENV: 'UNIFIED_OP',
            UNIFIED_OP: unifiedValue,
            STALE_SURFACE_TOKEN: staleValue,
        };
        const project = makeContext({
            cwd: root,
            env,
            mcp: { enabled: true },
            a2a: { enabled: true },
            auth: { tokenEnv: 'UNIFIED_OP' },
        });
        const app = new Hono();
        mcpModule.mount(app, project.ctx);
        a2aModule.mount(app, project.ctx);
        const projectServer = serve(app);
        const gateway = startGateway({
            port: 0,
            host: '127.0.0.1',
            mcp: { enabled: true, tokenEnv: 'UNIFIED_OP', env },
            onWarn: () => {},
            deps: {
                port: 0,
                listProjects: async () =>
                    [
                        { name: 'alpha', path: root, host: 'localhost', prefix: '/alpha', port: projectServer.port },
                    ] as never,
                ensureUpstream: async () => projectServer.port,
            },
        });
        try {
            // The unified operator token authenticates every surface.
            expect((await mcpPost(projectServer.port, unifiedValue)).status).toBe(200);
            expect((await a2aPost(projectServer.port, unifiedValue)).status).toBe(400);
            const gatewayOk = await fetch(`${gateway.url}/mcp`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Mcp-Protocol-Version': VERSION,
                    Authorization: `Bearer ${unifiedValue}`,
                },
                body: JSON.stringify({
                    jsonrpc: '2.0',
                    id: 1,
                    method: 'tools/call',
                    params: { name: 'sp_hub_status', arguments: { project: root } },
                }),
            });
            expect(gatewayOk.status).toBe(200);
            expect(mcpCallerId(await gatewayOk.json())).toBe('operator');
            // A value from any other variable is refused.
            expect((await mcpPost(projectServer.port, staleValue)).status).toBe(401);
            expect((await a2aPost(projectServer.port, staleValue)).status).toBe(401);
            const gatewayRefused = await fetch(`${gateway.url}/mcp`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Mcp-Protocol-Version': VERSION,
                    Authorization: `Bearer ${staleValue}`,
                },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
            });
            expect(gatewayRefused.status).toBe(401);
        } finally {
            gateway.stop();
            projectServer.stop();
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('AC2: expired callers and project mismatches deny on project MCP and A2A', async () => {
        const root = tempDir('spur-1704-ac2-');
        const alpha = join(root, 'alpha');
        const beta = join(root, 'beta');
        mkdirSync(alpha, { recursive: true });
        mkdirSync(beta, { recursive: true });
        const projectsFile = writeProjectsFile(root, [
            { name: 'alpha', path: alpha, prefix: '/alpha' },
            { name: 'beta', path: beta, prefix: '/beta' },
        ]);
        const registryPath = join(root, 'callers.json');
        const previousCallers = getEnvVar('SPUR_CALLERS_FILE');
        const previousProjects = getEnvVar('SPUR_PROJECTS_FILE');
        setEnvVar('SPUR_CALLERS_FILE', registryPath);
        setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
        const tokenValue = 'synthetic-op-token-1704-ac2';
        const env: Record<string, string | undefined> = {
            SPUR_AUTH_TOKEN_ENV: 'SPUR_1704_AC2_TOKEN',
            SPUR_1704_AC2_TOKEN: tokenValue,
        };
        const allowedIssue = issueCaller({
            callerId: 'limited-alpha',
            scopes: ['mcp:read', 'a2a:send'],
            projects: ['alpha'],
            registryPath,
        });
        const allowed = allowedIssue.token;
        const wrongProject = issueCaller({
            callerId: 'limited-beta',
            scopes: ['mcp:read', 'a2a:send'],
            projects: ['beta'],
            registryPath,
        }).token;
        const expired = issueCaller({
            callerId: 'expired-alpha',
            scopes: ['mcp:read', 'a2a:send'],
            projects: ['alpha'],
            expiresAt: '2020-01-01T00:00:00.000Z',
            registryPath,
        }).token;
        const project = makeContext({
            cwd: alpha,
            env,
            mcp: { enabled: true },
            a2a: { enabled: true },
            auth: { tokenEnv: 'SPUR_1704_AC2_TOKEN' },
        });
        const app = new Hono();
        mcpModule.mount(app, project.ctx);
        a2aModule.mount(app, project.ctx);
        const server = serve(app);
        try {
            expect(allowedIssue.record.projects).toEqual([normalizeProjectPath(alpha)]);
            expect((await mcpPost(server.port, allowed)).status).toBe(200);
            expect((await mcpPost(server.port, wrongProject)).status).toBe(403);
            expect((await mcpPost(server.port, expired)).status).toBe(401);
            expect((await a2aPost(server.port, allowed)).status).toBe(400);
            expect((await a2aPost(server.port, wrongProject)).status).toBe(403);
            expect((await a2aPost(server.port, expired)).status).toBe(401);
        } finally {
            server.stop();
            if (previousCallers === undefined) removeEnvVar('SPUR_CALLERS_FILE');
            else setEnvVar('SPUR_CALLERS_FILE', previousCallers);
            if (previousProjects === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
            else setEnvVar('SPUR_PROJECTS_FILE', previousProjects);
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('AC3: one unified operator credential authenticates project MCP, A2A and gateway root MCP', async () => {
        const root = tempDir('spur-1704-ac3-');
        const operatorToken = 'synthetic-unified-operator-1704';
        const env: Record<string, string | undefined> = {
            SPUR_AUTH_TOKEN_ENV: 'SPUR_1704_OPERATOR_TOKEN',
            SPUR_1704_OPERATOR_TOKEN: operatorToken,
        };
        const project = makeContext({
            cwd: root,
            env,
            mcp: { enabled: true },
            a2a: { enabled: true },
            auth: { tokenEnv: 'SPUR_1704_OPERATOR_TOKEN' },
        });
        const app = new Hono();
        mcpModule.mount(app, project.ctx);
        a2aModule.mount(app, project.ctx);
        const projectServer = serve(app);
        const gateway = startGateway({
            port: 0,
            host: '127.0.0.1',
            mcp: { enabled: true, tokenEnv: 'SPUR_1704_OPERATOR_TOKEN', env },
            deps: {
                port: 0,
                listProjects: async () =>
                    [
                        { name: 'alpha', path: root, host: 'localhost', prefix: '/alpha', port: projectServer.port },
                    ] as never,
                ensureUpstream: async () => projectServer.port,
            },
        });
        try {
            const directMcp = await mcpPost(projectServer.port, operatorToken);
            expect(directMcp.status).toBe(200);
            expect(mcpCallerId(await directMcp.json())).toBe('operator');

            // A2A authenticates the operator (invalid body then answers 400, never 401/403).
            expect((await a2aPost(projectServer.port, operatorToken)).status).toBe(400);
            expect((await a2aPost(projectServer.port, 'not-the-operator')).status).toBe(401);

            const gatewayMcp = await fetch(`${gateway.url}/mcp`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Mcp-Protocol-Version': VERSION,
                    Authorization: `Bearer ${operatorToken}`,
                },
                body: JSON.stringify({
                    jsonrpc: '2.0',
                    id: 1,
                    method: 'tools/call',
                    params: { name: 'sp_hub_status', arguments: { project: root } },
                }),
            });
            expect(gatewayMcp.status).toBe(200);
            expect(mcpCallerId(await gatewayMcp.json())).toBe('operator');
        } finally {
            gateway.stop();
            projectServer.stop();
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('AC4: two processes create one 0600 local token; local ingress accepts it and external ingress refuses it', async () => {
        const root = tempDir('spur-1704-ac4-');
        const home = join(root, 'home');
        mkdirSync(home, { recursive: true });
        const tokenPath = localTokenPath({ HOME: home });
        const guardModule = resolve(import.meta.dir, '../src/middleware/bearer-guard.ts');
        const script = [
            `const mod = await import(${JSON.stringify(guardModule)});`,
            "const proc = globalThis['process']; const env = proc['env'];",
            'const token = mod.bootstrapMachineLocalToken(env, () => {});',
            'if (token === null) throw new Error("no local token bootstrapped");',
            "const digest = new Bun.CryptoHasher('sha256').update(token).digest('hex');",
            'proc.stdout.write(JSON.stringify({ digest, path: mod.localTokenPath(env) }));',
        ].join('\n');
        const childEnv = Object.fromEntries(
            Object.entries(getEnvVars()).filter((pair): pair is [string, string] => pair[1] !== undefined),
        );
        const runChild = async (): Promise<{ digest: string; path: string }> => {
            const child = Bun.spawn(['bun', '-e', script], {
                cwd: resolve(import.meta.dir, '../../../..'),
                env: { ...childEnv, HOME: home },
                stdout: 'pipe',
                stderr: 'pipe',
            });
            const [stdout, stderr, exitCode] = await Promise.all([
                new Response(child.stdout).text(),
                new Response(child.stderr).text(),
                child.exited,
            ]);
            expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: '' });
            return JSON.parse(stdout) as { digest: string; path: string };
        };
        const [first, second] = await Promise.all([runChild(), runChild()]);
        expect(first.path).toBe(tokenPath);
        expect(second.path).toBe(tokenPath);
        expect(first.digest).toBe(second.digest);

        const fileToken = readFileSync(tokenPath, 'utf8').trim();
        expect(createHash('sha256').update(fileToken, 'utf8').digest('hex')).toBe(first.digest);
        expect(statSync(tokenPath).mode & 0o777).toBe(0o600);
        expect(readdirSync(join(home, '.config', 'spur'))).toEqual(['local-token']);
        expect(ensureLocalToken({ HOME: home })).toBe(fileToken);

        // Insecure file fails closed.
        const insecureHome = join(root, 'insecure-home');
        mkdirSync(join(insecureHome, '.config', 'spur'), { recursive: true });
        const insecurePath = localTokenPath({ HOME: insecureHome });
        writeFileSync(insecurePath, `${fileToken}\n`, { mode: 0o644 });
        expect(() => ensureLocalToken({ HOME: insecureHome })).toThrow(/insecure|invalid/);
        writeFileSync(insecurePath, 'short\n', { mode: 0o600 });
        expect(() => ensureLocalToken({ HOME: insecureHome })).toThrow(/insecure|invalid/);

        // Local ingress accepts the local token as operator; a forwarded/external ingress refuses it.
        const env: Record<string, string | undefined> = {
            HOME: home,
            SPUR_1704_AC4_TOKEN: 'synthetic-op-1704-ac4',
        };
        const project = makeContext({
            cwd: root,
            env,
            mcp: { enabled: true },
            a2a: { enabled: true },
            auth: { tokenEnv: 'SPUR_1704_AC4_TOKEN' },
        });
        const app = new Hono();
        mcpModule.mount(app, project.ctx);
        a2aModule.mount(app, project.ctx);
        const projectServer = serve(app);
        const gateway = startGateway({
            port: 0,
            host: '127.0.0.1',
            mcp: { enabled: true, tokenEnv: 'SPUR_1704_AC4_TOKEN', env },
            onWarn: () => {},
            deps: {
                port: 0,
                listProjects: async () =>
                    [
                        { name: 'alpha', path: root, host: 'localhost', prefix: '/alpha', port: projectServer.port },
                    ] as never,
                ensureUpstream: async () => projectServer.port,
            },
        });
        const externalGateway = startGateway({
            port: 0,
            host: '0.0.0.0',
            mcp: { enabled: true, tokenEnv: 'SPUR_1704_AC4_TOKEN', env },
            onWarn: () => {},
            deps: {
                port: 0,
                listProjects: async () => [{ name: 'alpha', path: root, host: 'localhost', prefix: '/alpha' }] as never,
                ensureUpstream: async () => 0,
            },
        });
        try {
            const localDirect = await mcpPost(projectServer.port, fileToken);
            expect(localDirect.status).toBe(200);
            expect(mcpCallerId(await localDirect.json())).toBe('operator');

            // A forwarded header makes the same socket call external.
            const forwarded = await mcpPost(projectServer.port, fileToken, {
                headers: { 'x-forwarded-for': '203.0.113.9' },
            });
            expect(forwarded.status).toBe(401);
            expect((await a2aPost(projectServer.port, fileToken)).status).toBe(400);
            expect(
                (await a2aPost(projectServer.port, fileToken, { 'x-forwarded-host': 'external.example' })).status,
            ).toBe(401);

            // A loopback gateway accepts the local token on root MCP.
            const viaLocalGateway = await fetch(`${gateway.url}/mcp`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Mcp-Protocol-Version': VERSION,
                    Authorization: `Bearer ${fileToken}`,
                },
                body: JSON.stringify({
                    jsonrpc: '2.0',
                    id: 1,
                    method: 'tools/call',
                    params: { name: 'sp_hub_status', arguments: { project: root } },
                }),
            });
            expect(viaLocalGateway.status).toBe(200);

            // The externally bound gateway refuses the same token before any upstream work.
            const external = await fetch(`${externalGateway.url}/mcp`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Mcp-Protocol-Version': VERSION,
                    Authorization: `Bearer ${fileToken}`,
                },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
            });
            expect(external.status).toBe(401);
            expect(existsSync(tokenPath)).toBe(true);
        } finally {
            externalGateway.stop();
            gateway.stop();
            projectServer.stop();
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('server.auth config schema, env mirror and unified-token exposure policy', () => {
        expect(buildConfigFromEnv({}).server.auth).toBeUndefined();
        expect(buildConfigFromEnv({ SPUR_AUTH_TOKEN_ENV: 'OP', SPUR_AUTH_LOCAL_API: 'require' }).server.auth).toEqual({
            tokenEnv: 'OP',
            localApi: 'require',
        });
        expect(buildConfigFromEnv({ SPUR_AUTH_TOKEN_ENV: 'OP' }).server.auth).toEqual({
            tokenEnv: 'OP',
            localApi: 'require',
        });
        expect(() => buildConfigFromEnv({ SPUR_AUTH_LOCAL_API: 'bogus' })).toThrow(/SPUR_AUTH_LOCAL_API/);
        expect(spurConfigSchema.safeParse({ server: { auth: { tokenEnv: 'OP', localApi: 'warn' } } }).success).toBe(
            true,
        );
        expect(spurConfigSchema.safeParse({ server: { auth: { localApi: 'bogus' } } }).success).toBe(false);
        expect(
            buildConfigFromEnv({}, spurConfigSchema.parse({ server: { auth: { tokenEnv: 'OP' } } })).server.auth,
        ).toEqual({ tokenEnv: 'OP', localApi: 'require' });
        expect(
            buildConfigFromEnv({
                SPUR_MCP_ENABLED: 'true',
                SPUR_AUTH_TOKEN_ENV: 'OP',
            }).server.mcp.enabled,
        ).toBe(true);
        expect(buildConfigFromEnv({ SPUR_A2A_ENABLED: 'true', SPUR_AUTH_TOKEN_ENV: 'OP' }).server.a2a.enabled).toBe(
            true,
        );

        const unifiedEnv = { SPUR_AUTH_TOKEN_ENV: 'OP', OP: 'unified-token-value' };
        expect(
            exposureViolations({
                host: '0.0.0.0',
                surfaces: [{ surface: 'mcp', enabled: true }],
                env: unifiedEnv,
                authTokenEnv: 'OP',
            }),
        ).toEqual([]);
        expect(
            exposureViolations({ host: '0.0.0.0', surfaces: [{ surface: 'mcp', enabled: true }], env: {} }),
        ).toHaveLength(1);
        expect(() => buildConfigFromEnv({ SPUR_MCP_AUTH_ENV: 'OP' })).toThrow(/server\.auth\.tokenEnv/);
        expect(
            forwardingExposureViolation({
                surface: 'mcp',
                projectName: 'proj',
                config: { server: { mcp: { enabled: true }, auth: { tokenEnv: 'OP', localApi: 'warn' } } },
                env: unifiedEnv,
            }),
        ).toBeNull();
    });

    test('local token helper and guard classification cover creation, fail-closed bootstrap and request-IP branches', () => {
        const root = tempDir('spur-1704-local-guard-');
        const home = join(root, 'home');
        mkdirSync(home, { recursive: true });
        try {
            const created = ensureLocalToken({ HOME: home });
            expect(created).toMatch(/^[0-9a-f]{64}$/);
            expect(statSync(localTokenPath({ HOME: home })).mode & 0o777).toBe(0o600);
            expect(ensureLocalToken({ HOME: home })).toBe(created);
            expect(readLocalToken({ HOME: home })).toBe(created);
            expect(readLocalToken({})).toBeNull();
            expect(bootstrapMachineLocalToken({})).toBeNull();

            const insecureHome = join(root, 'insecure');
            mkdirSync(join(insecureHome, '.config', 'spur'), { recursive: true });
            writeFileSync(localTokenPath({ HOME: insecureHome }), `${created}\n`, { mode: 0o644 });
            const warnings: CapturedWarning[] = [];
            expect(
                bootstrapMachineLocalToken({ HOME: insecureHome }, (message, detail) =>
                    warnings.push({ message, detail }),
                ),
            ).toBeNull();
            expect(warnings[0]?.message).toContain('machine-local token unavailable');
            expect(JSON.stringify(warnings)).not.toContain(created);

            // A config that cannot be resolved fails closed for the listener classification.
            expect(listenerAuthSettings({ spurConfig: { server: { mcp: { enabled: true } } } }, {})).toEqual({
                tokenEnv: null,
                listenerLoopback: false,
            });
            // The bound listener host decides locality, not the configured/default server.host (1704 P3).
            const loopbackConfig = { server: { auth: { tokenEnv: 'OP' }, mcp: { enabled: true } } };
            expect(listenerAuthSettings({ listenerHost: '0.0.0.0', spurConfig: loopbackConfig }, {})).toEqual({
                tokenEnv: 'OP',
                listenerLoopback: false,
            });
            expect(
                listenerAuthSettings(
                    {
                        listenerHost: '127.0.0.1',
                        spurConfig: { server: { host: '0.0.0.0', auth: { tokenEnv: 'OP' }, mcp: { enabled: true } } },
                    },
                    {},
                ),
            ).toEqual({ tokenEnv: 'OP', listenerLoopback: true });

            const guard = bearerGuard({
                realm: 'spur-local-test',
                tokenEnv: null,
                env: { HOME: home },
                listenerLoopback: true,
                unauthenticated: () => ({ error: 'unauthorized' }),
                unconfigured: () => ({ error: 'unconfigured' }),
                resolveCaller: () => null,
            });
            const request = (token: string | undefined, headers: Record<string, string> = {}, address?: string) => ({
                req: {
                    header: (name: string) =>
                        headers[name.toLowerCase()] ??
                        (name === 'Authorization' && token !== undefined ? `Bearer ${token}` : undefined),
                    path: '/mcp',
                },
                ...(address === undefined ? {} : { remoteAddress: address }),
            });
            const local = guard.authenticate(request(created, { host: 'localhost' }, '127.0.0.1'));
            expect(local.denied).toBeNull();
            expect(local.principal?.callerId).toBe('operator');
            expect(guard.authenticate(request(created, { host: 'localhost' }, '10.0.0.5')).denied?.status).toBe(401);
            expect(
                guard.authenticate(request(created, { host: 'localhost', 'x-forwarded-for': '1.2.3.4' }, '127.0.0.1'))
                    .denied?.status,
            ).toBe(401);
            expect(guard.authenticate(request('nope', { host: 'localhost' }, '127.0.0.1')).denied?.status).toBe(500);

            const rawRequest = (env: unknown, headers: Record<string, string> = {}) => ({
                req: {
                    header: (name: string) =>
                        headers[name.toLowerCase()] ?? (name === 'host' ? 'localhost' : undefined),
                    path: '/mcp',
                    raw: new Request('http://localhost/mcp'),
                },
                env,
            });
            expect(
                isGenuinelyLocalRequest(rawRequest({ requestIP: () => ({ address: '127.0.0.1' }) }), {
                    listenerLoopback: true,
                }),
            ).toBe(true);
            expect(isGenuinelyLocalRequest(rawRequest({ requestIP: () => null }), { listenerLoopback: true })).toBe(
                false,
            );
            expect(
                isGenuinelyLocalRequest(
                    rawRequest({
                        requestIP: () => {
                            throw new Error('no socket');
                        },
                    }),
                    { listenerLoopback: true },
                ),
            ).toBe(false);
            expect(
                isGenuinelyLocalRequest(rawRequest({ server: { requestIP: () => ({ address: '::1' }) } }), {
                    listenerLoopback: true,
                }),
            ).toBe(true);
            expect(
                isGenuinelyLocalRequest(
                    rawRequest({ requestIP: () => ({ address: '127.0.0.1' }) }, { host: '[::1]:3000' }),
                    { listenerLoopback: true },
                ),
            ).toBe(true);
            expect(
                isGenuinelyLocalRequest({ req: { header: () => undefined, path: '/mcp' } }, { listenerLoopback: true }),
            ).toBe(false);
            expect(
                isGenuinelyLocalRequest(rawRequest({ requestIP: () => ({ address: '127.0.0.1' }) }), {
                    listenerLoopback: false,
                }),
            ).toBe(false);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

test('tasks:read limits direct and prefixed reads to one project, summaries and invalidations', async () => {
    const root = tempDir('spur-task-reader-');
    const projects = ['alpha', 'beta'].map((name) => ({ name, path: join(root, name), prefix: `/${name}` }));
    for (const entry of projects) mkdirSync(entry.path);
    const previous = getEnvVar('SPUR_PROJECTS_FILE');
    setEnvVar('SPUR_PROJECTS_FILE', writeProjectsFile(root, projects));
    const registryPath = join(root, 'callers.json');
    const env = {
        SPUR_CALLERS_FILE: registryPath,
        SPUR_AUTH_TOKEN_ENV: 'TEST_OPERATOR',
        TEST_OPERATOR: 'fixture-operator',
    };
    const handlers = new Map<string, (value: unknown) => void>();
    let failList = false;
    const summary = { wbs: '1234', name: 'Example', status: 'todo' };
    const app = createApp(undefined, {
        ctx: {
            cwd: join(root, 'alpha'),
            env,
            eventBus: () => ({
                on: (key: string, fn: (value: unknown) => void) => handlers.set(key, fn),
                off: (key: string) => handlers.delete(key),
            }),
            taskService: () => ({
                list: async () => {
                    if (failList) throw new Error('Read failed at /private/path');
                    return [{ ...summary, filePath: '/private/path', frontmatter: { priority: 'P1' } }];
                },
            }),
        } as unknown as ServerContext,
    });
    const server = serve(app);
    try {
        const args = { callerId: 'reader', registryPath, scopes: ['tasks:read'] };
        expect(() => issueCaller(args)).toThrow(/project/);
        expect(() => issueCaller({ ...args, projects: ['alpha', 'beta'] })).toThrow(/project/);
        expect(() => issueCaller({ ...args, projects: ['alpha'], scopes: ['tasks:read', 'api'] })).toThrow(/scope/);
        const { token } = issueCaller({ ...args, projects: ['alpha'] });
        const headers = { authorization: `Bearer ${token}` };
        const gateway = createGatewayHandler({
            port: 3999,
            env,
            listProjects: async () => projects.map((p) => ({ ...p, host: 'localhost', port: server.port })),
            ensureUpstream: async () => server.port,
        });
        const via = (path: string, init: RequestInit = {}) =>
            gateway(
                new Request(`http://localhost${path}`, {
                    ...init,
                    headers: { ...headers, host: 'localhost', ...init.headers },
                }),
            );
        expect((await via('/beta/api/tasks')).status).toBe(403);
        expect((await via('/api/projects')).status).toBe(403);
        const expired = issueCaller({
            ...args,
            callerId: 'expired-reader',
            projects: ['alpha'],
            expiresAt: '2020-01-01T00:00:00Z',
        });
        expect((await via('/alpha/api/tasks', { headers: { authorization: `Bearer ${expired.token}` } })).status).toBe(
            401,
        );
        const beta = issueCaller({ ...args, callerId: 'other', projects: ['beta'] });
        expect((await app.request('/api/tasks', { headers: { authorization: `Bearer ${beta.token}` } })).status).toBe(
            403,
        );
        for (const call of [
            (path: string, init?: RequestInit) => app.request(`/api${path}`, { headers, ...init }),
            (path: string, init?: RequestInit) => via(`/alpha/api${path}`, init),
        ]) {
            const list = await call('/tasks');
            expect(list.status).toBe(200);
            expect(await list.json()).toEqual({ ok: true, data: [summary] });
            for (const path of [
                '/tasks/1234',
                '/project/files',
                '/events/history',
                '/tasks?folder=private',
                '/processes',
            ]) {
                expect((await call(path)).status).toBe(403);
            }
            expect((await call('/tasks', { method: 'POST' })).status).toBe(403);
            const session = await call('/session', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ token }),
            });
            expect(session.status).toBe(401);
            expect(session.headers.has('set-cookie')).toBeFalse();
        }
        const full = await app.request('/api/tasks', { headers: { authorization: 'Bearer fixture-operator' } });
        expect(await full.text()).toContain('/private/path');
        failList = true;
        const failed = await via('/alpha/api/tasks');
        expect(failed.status).toBe(500);
        expect(await failed.text()).not.toContain('/private/path');
        const events = await via('/alpha/api/events/planning');
        expect(events.status).toBe(200);
        if (!events.body) throw new Error('Missing stream');
        const reader = events.body.pipeThrough(new TextDecoderStream()).getReader();
        expect((await reader.read()).value).toBe('data: {"eventName":"connected"}\n\n');
        expect(handlers.has('feature.created')).toBeFalse();
        handlers.get('task.created')?.({ actor: 'private', content: 'private' });
        expect((await reader.read()).value).toBe('data: {"eventName":"task.created"}\n\n');
        revokeCaller('reader', registryPath);
        handlers.get('task.created')?.({});
        expect((await reader.read()).done).toBeTrue();
        expect(handlers.size).toBe(0);
        expect((await via('/alpha/api/tasks')).status).toBe(401);
    } finally {
        server.stop();
        if (previous === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
        else setEnvVar('SPUR_PROJECTS_FILE', previous);
        rmSync(root, { recursive: true, force: true });
    }
});

test('summary readers are independent, project-bound and bounded on direct and prefixed listeners', async () => {
    resetSessionSignInRateLimiterForTests();
    const root = tempDir('spur-summary-reader-');
    const projects = ['alpha', 'beta'].map((name) => ({ name, path: join(root, name), prefix: `/${name}` }));
    for (const p of projects) mkdirSync(p.path);
    const previous = getEnvVar('SPUR_PROJECTS_FILE');
    setEnvVar('SPUR_PROJECTS_FILE', writeProjectsFile(root, projects));
    const registryPath = join(root, 'callers.json');
    const env = { SPUR_CALLERS_FILE: registryPath };
    const feature = { id: 'A1', name: 'Example', status: 'done' };
    const counts = { running: 2, exited: 3, errored: 1 };
    let rows = 1;
    const app = createApp(undefined, {
        ctx: {
            cwd: join(root, 'alpha'),
            env,
            featureService: () => ({
                list: async () =>
                    Array.from({ length: rows }, () => ({ ...feature, filePath: '/secret', priority: 'P1' })),
            }),
            agentService: () => ({ runCounts: async () => counts }),
        } as unknown as ServerContext,
    });
    const server = serve(app);
    try {
        const gateway = createGatewayHandler({
            port: 3999,
            env,
            listProjects: async () => projects.map((p) => ({ ...p, host: 'localhost', port: server.port })),
            ensureUpstream: async () => server.port,
        });
        for (const [scope, path, other, data] of [
            ['features:read', '/api/features/summary', '/api/agents/status', [feature]],
            ['agents:read', '/api/agents/status', '/api/features/summary', counts],
        ] as const) {
            const callerId = scope.split(':')[0] ?? 'reader';
            const args = { callerId, registryPath, scopes: [scope] };
            expect(() => issueCaller(args)).toThrow(/project/);
            expect(() => issueCaller({ ...args, projects: ['alpha'], scopes: [scope, 'api'] })).toThrow(/scope/);
            const { token } = issueCaller({ ...args, projects: ['alpha'] });
            const headers = { authorization: `Bearer ${token}` };
            const via = (url: string, method = 'GET', body?: string) =>
                gateway(
                    new Request(`http://localhost${url}`, {
                        headers: { ...headers, host: 'localhost', 'content-type': 'application/json' },
                        method,
                        body,
                    }),
                );
            expect((await via(`/beta${path}`)).status).toBe(403);
            for (const call of [
                (url: string, method = 'GET', body?: string) =>
                    app.request(url, { headers: { ...headers, 'content-type': 'application/json' }, method, body }),
                (url: string, method = 'GET', body?: string) => via(`/alpha${url}`, method, body),
            ]) {
                const response = await call(path);
                expect(response.status).toBe(200);
                expect(response.headers.get('x-spur-reader-contract')).toBe('1');
                expect(response.headers.get('x-spur-server-version')).toBeTruthy();
                expect(await response.json()).toEqual({ ok: true, data });
                for (const denied of [
                    other,
                    `${path}?detail=true`,
                    '/api/tasks',
                    '/api/events/planning',
                    '/api/features/A1',
                    '/api/agents',
                    '/api/project/files',
                    '/api/runs/secret',
                ])
                    expect((await call(denied)).status).toBe(403);
                for (const method of ['POST', 'DELETE', 'HEAD']) expect((await call(path, method)).status).toBe(403);
                const session = await call('/api/session', 'POST', JSON.stringify({ token }));
                expect(session.status).toBe(401);
                expect(session.headers.has('set-cookie')).toBeFalse();
                if (scope === 'features:read') {
                    rows = 501;
                    const overflow = await call(path);
                    expect(overflow.ok).toBeFalse();
                    expect(await overflow.text()).not.toContain('/secret');
                    rows = 1;
                    feature.name = 'é'.repeat(65536);
                    expect((await call(path)).status).toBe(413);
                    feature.name = 'Example';
                }
            }
            revokeCaller(callerId, registryPath);
            expect((await via(`/alpha${path}`)).status).toBe(401);
        }
    } finally {
        resetSessionSignInRateLimiterForTests();
        server.stop();
        if (previous === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
        else setEnvVar('SPUR_PROJECTS_FILE', previous);
        rmSync(root, { recursive: true, force: true });
    }
});
