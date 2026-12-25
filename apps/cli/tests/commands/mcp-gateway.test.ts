import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setGatewayProbeForTests } from '@gobing-ai/spur-app';
import { getEnvVars } from '@gobing-ai/spur-config';
import { resolveGatewayMcpUrl, runMcpStdioBridge } from '../../src/commands/mcp';

/**
 * Task 1401 R1 — `spur mcp --gateway` targets the gateway root `/mcp`; K44 1450 — with the one
 * `server.mcp` token variable. Every misconfiguration names the fix instead of failing mid-session.
 */
const env = (overrides: Record<string, string | undefined> = {}) => ({
    SPUR_MCP_ENABLED: 'true',
    SPUR_AUTH_TOKEN_ENV: 'MCP_TOKEN',
    MCP_TOKEN: 'mcp-secret',
    ...overrides,
});

/** Force the gateway probe: `true` answers, `false` is down. */
function probe(answer: boolean): void {
    setGatewayProbeForTests(async () => answer);
}

// The override is module-global: leaving it set leaks into other test files in the same process.
afterEach(() => {
    setGatewayProbeForTests(undefined);
});

describe('spur mcp --gateway resolution (task 1401 R1)', () => {
    test('targets the gateway root on the configured port with the server.mcp token variable', async () => {
        probe(true);
        const resolved = await resolveGatewayMcpUrl(env());
        // Only the URL: the bearer comes from the same server.mcp token every endpoint uses (K44 1450).
        expect(resolved).toEqual({ url: 'http://localhost:3000/mcp' });
    }, 20_000);

    test('refuses when server.mcp is disabled or has no token variable', async () => {
        probe(true);
        await expect(resolveGatewayMcpUrl(env({ SPUR_MCP_ENABLED: 'false' }))).rejects.toThrow(/disabled/);
        // The config refuses `enabled` without the unified token variable at load time, so the
        // bridge never sees that state; the message still names the missing variable.
        await expect(resolveGatewayMcpUrl(env({ SPUR_AUTH_TOKEN_ENV: undefined }))).rejects.toThrow(/tokenEnv/);
    });

    test('refuses an unset or empty token variable without echoing a value', async () => {
        probe(true);
        const unset = resolveGatewayMcpUrl(env({ MCP_TOKEN: undefined }));
        await expect(unset).rejects.toThrow(/unset or empty/);
        await expect(unset).rejects.not.toThrow(/mcp-secret/);
        await expect(resolveGatewayMcpUrl(env({ MCP_TOKEN: '' }))).rejects.toThrow(/unset or empty/);
    });

    test('accepts a unified server.auth.tokenEnv token when the legacy authEnv is unset (1704 P3)', async () => {
        probe(true);
        const resolved = await resolveGatewayMcpUrl({
            SPUR_MCP_ENABLED: 'true',
            SPUR_AUTH_TOKEN_ENV: 'OP_TOKEN',
            OP_TOKEN: 'unified-secret',
        });
        expect(resolved).toEqual({ url: 'http://localhost:3000/mcp' });
    });

    test('refuses an unset unified token variable naming server.auth.tokenEnv (1704 P3)', async () => {
        probe(true);
        await expect(
            resolveGatewayMcpUrl({ SPUR_MCP_ENABLED: 'true', SPUR_AUTH_TOKEN_ENV: 'OP_TOKEN' }),
        ).rejects.toThrow(/server\.auth\.tokenEnv.*unset or empty/);
    });

    test('refuses when no gateway is answering, naming the way to start it', async () => {
        probe(false);
        await expect(resolveGatewayMcpUrl(env())).rejects.toThrow(
            /no gateway is answering[\s\S]*spur self serve --gateway/,
        );
    });
});

describe('spur mcp --gateway through the program (task 1401 R1)', () => {
    test('--gateway with --url is a usage error, and the failure goes to stderr only', async () => {
        const { main } = await import('../../src/index');
        const errors: string[] = [];
        const output = { write: () => {}, error: (message: string) => errors.push(message) };
        const code = await main(['mcp', '--gateway', '--url', 'http://127.0.0.1:1/mcp'], {
            cwd: process.cwd(),
            output,
            env: env(),
        });
        expect(code).toBe(1);
        // stdout is the JSON-RPC channel, so the refusal never lands there.
        expect(errors.join('\n')).toContain('mutually exclusive');
    });

    test('a disabled gateway fails the command instead of starting a bridge', async () => {
        const { main } = await import('../../src/index');
        const errors: string[] = [];
        const code = await main(['mcp', '--gateway'], {
            cwd: process.cwd(),
            output: { write: () => {}, error: (message: string) => errors.push(message) },
            env: env({ SPUR_MCP_ENABLED: 'false' }),
        });
        expect(code).toBe(1);
        expect(errors.join('\n')).toContain('disabled');
    });
});

test('the installed stdio entry initializes and calls tools through a CLI-started gateway', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'spur-gateway-stdio-'));
    const entry = join(import.meta.dir, '../../src/index.ts');
    const requests: Array<string | null> = [];
    const upstream = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        async fetch(request) {
            if (new URL(request.url).pathname !== '/mcp') return new Response(null, { status: 404 });
            const authorization = request.headers.get('authorization');
            requests.push(authorization);
            if (authorization !== 'Bearer mcp-secret') return new Response(null, { status: 401 });
            const { id, params } = (await request.json()) as { id: number; params: { arguments: { status?: string } } };
            const result =
                params.arguments.status === 'todo'
                    ? { content: [{ type: 'text', text: 'already wrapped' }] }
                    : [{ arguments: params.arguments }];
            return Response.json({ jsonrpc: '2.0', id, result });
        },
    });
    const projectsFile = join(cwd, 'projects.json');
    writeFileSync(
        projectsFile,
        JSON.stringify({ schema_version: 1, projects: [{ name: 'fixture', path: cwd, port: upstream.port }] }),
    );
    const gatewayEnv = {
        ...getEnvVars(),
        ...env(),
        HOME: cwd,
        SPUR_PROJECTS_FILE: projectsFile,
    };
    const gateway = Bun.spawn(['bun', entry, 'self', 'serve', '--gateway', '--port', '0', '--no-open'], {
        cwd,
        env: gatewayEnv,
        stdout: 'pipe',
        stderr: 'pipe',
    });
    try {
        // Keep draining gateway stdout instead of breaking out of `for await` — cancelling the pipe
        // closes the read end and can kill the gateway child with SIGPIPE on its next stdout write.
        let startup = '';
        const reader = gateway.stdout.pipeThrough(new TextDecoderStream()).getReader();
        let port: string | undefined;
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            startup += value;
            const match = startup.match(/Spur gateway listening on http:\/\/localhost:(\d+)/);
            if (match !== null) {
                port = match[1];
                // Drain remaining output in the background so the child never hits EPIPE/SIGPIPE.
                void (async () => {
                    try {
                        while (!(await reader.read()).done) {}
                    } catch {
                        // Stream closed on teardown.
                    }
                })();
                break;
            }
        }
        if (port === undefined)
            throw new Error(`Gateway failed to start: ${await new Response(gateway.stderr).text()}`);
        const url = `http://localhost:${port}/mcp`;
        const params = { name: 'sp_task_list', arguments: { project: 'fixture' } };
        const rpc = (id: number, method: string, requestParams?: object) =>
            JSON.stringify({ jsonrpc: '2.0', id, method, params: requestParams });
        const call = rpc(3, 'tools/call', params);
        const upstreamCall = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Mcp-Protocol-Version': '2026-07-28',
                Authorization: 'Bearer mcp-secret',
            },
            body: call,
        });
        expect(await upstreamCall.json()).toEqual({
            jsonrpc: '2.0',
            id: 3,
            result: { resultType: 'complete', content: [{ type: 'text', text: '[{"arguments":{}}]' }] },
        });

        const bridge = Bun.spawn(['bun', entry, 'mcp', '--gateway'], {
            cwd,
            env: { ...gatewayEnv, SPUR_GATEWAY_PORT: port },
            stdin: new Blob([`${rpc(2, 'tools/list')}\n`]),
            stdout: 'pipe',
            stderr: 'pipe',
        });
        const [stdout, stderr, code] = await Promise.all([
            new Response(bridge.stdout).text(),
            new Response(bridge.stderr).text(),
            bridge.exited,
        ]);
        expect(stderr).toBe('');
        expect(code).toBe(0);
        const catalog = JSON.parse(stdout);
        expect(catalog.result.tools.map(({ name }: { name: string }) => name)).toContain('sp_task_list');

        const messages = [
            rpc(1, 'initialize', {
                protocolVersion: '2025-11-25',
                capabilities: {},
                clientInfo: { name: 'fixture', version: '1' },
            }),
            '{"jsonrpc":"2.0","method":"notifications/initialized"}',
            rpc(2, 'tools/list'),
            call,
            rpc(4, 'ping'),
            rpc(5, 'tools/call', { ...params, arguments: { ...params.arguments, status: 'todo' } }),
        ];
        const replies: Array<{ id: number; result: unknown }> = [];
        const errors: string[] = [];
        const exit = await runMcpStdioBridge({
            url,
            token: 'mcp-secret',
            input: Readable.from([`${messages.join('\n')}\n`]),
            output: { write: (line) => replies.push(JSON.parse(line)), error: (message) => errors.push(message) },
        });
        expect(errors).toEqual([]);
        expect(exit).toBe(0);
        expect(replies.map(({ id }) => id)).toEqual([1, 2, 3, 4, 5]);
        expect(replies[0]?.result).toMatchObject({ protocolVersion: '2025-11-25', capabilities: { tools: {} } });
        expect(replies[1]).toEqual(catalog);
        expect(replies[2]?.result).toEqual({
            resultType: 'complete',
            content: [{ type: 'text', text: '[{"arguments":{}}]' }],
        });
        expect(replies[3]?.result).toEqual({});
        expect(replies[4]?.result).toEqual({
            resultType: 'complete',
            content: [{ type: 'text', text: 'already wrapped' }],
        });
        expect(requests).toEqual(Array(3).fill('Bearer mcp-secret'));
    } finally {
        gateway.kill();
        await gateway.exited;
        upstream.stop(true);
        rmSync(cwd, { recursive: true, force: true });
    }
}, 30_000);
