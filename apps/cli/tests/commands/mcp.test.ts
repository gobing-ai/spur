import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setGatewayProbeForTests } from '@gobing-ai/spur-app';
import { buildConfigFromEnv, getEnvVars, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { MCP_PROTOCOL_VERSION, registerMcpCommand, resolveMcpUrl, runMcpStdioBridge } from '../../src/commands/mcp';
import type { CliContext } from '../../src/context';
import type { CommandOutput } from '../../src/output';

/** Feature B9, task 1373: `spur mcp` — thin stdio-to-HTTP bridge to the embedded `/mcp` endpoint. */

interface CapturedRequest {
    headers: Headers;
    body: string;
}

const upstreamStops = new Set<() => Promise<void>>();
afterEach(async () => {
    await Promise.all([...upstreamStops].map((stop) => stop()));
});

/** Mock `/mcp` upstream recording every request and answering with one canned body. */
function mockMcpUpstream(respond: () => { status: number; body: string }): {
    url: string;
    requests: CapturedRequest[];
    stop: () => Promise<void>;
} {
    const requests: CapturedRequest[] = [];
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch: async (req) => {
            requests.push({ headers: req.headers, body: await req.text() });
            const wanted = respond();
            return new Response(wanted.body, {
                status: wanted.status,
                headers: { 'Content-Type': 'application/json' },
            });
        },
    });
    const stop = async () => {
        await server.stop(true);
        upstreamStops.delete(stop);
    };
    upstreamStops.add(stop);
    return { url: `http://127.0.0.1:${server.port}/mcp`, requests, stop };
}

function captureOutput(): { output: CommandOutput; stdout: string[]; stderr: string[] } {
    const stdout: string[] = [];
    const stderr: string[] = [];
    return { output: { write: (m) => stdout.push(m), error: (m) => stderr.push(m) }, stdout, stderr };
}

describe('runMcpStdioBridge (task 1373 R1/R2)', () => {
    test('does not lose buffered requests when the input starts flowing during subscription', async () => {
        const upstream = mockMcpUpstream(() => ({ status: 200, body: '{"result":{}}' }));
        const body = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}';
        const input = new Readable({ read() {} });
        input.push(`${body}\n`);
        input.push(null);
        const on = input.on.bind(input);
        let started = false;
        input.on = (...args: Parameters<Readable['on']>) => {
            const result = on(...args);
            if (args[0] === 'data' && !started) {
                started = true;
                input.read();
            }
            return result;
        };
        const { output, stdout } = captureOutput();
        expect(await runMcpStdioBridge({ url: upstream.url, token: null, input, output })).toBe(0);
        expect({ requests: upstream.requests.map((request) => request.body), stdout }).toEqual({
            requests: [body],
            stdout: ['{"result":{}}'],
        });
    });

    test('forwards before EOF and preserves split UTF-8, CRLF and an unterminated final request', async () => {
        const upstream = mockMcpUpstream(() => ({ status: 200, body: '{"result":{}}' }));
        const first = '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"text":"龙"}}';
        const last = '{"jsonrpc":"2.0","id":2,"method":"tools/list"}';
        const bytes = Buffer.from(first);
        const split = bytes.indexOf(Buffer.from('龙')) + 1;
        const { output, stdout } = captureOutput();
        const input = new Readable({ read() {} });
        input.push(bytes.subarray(0, split));
        input.push(bytes.subarray(split));
        input.push(Buffer.from('\r'));
        input.push(Buffer.from('\n'));
        const write = output.write;
        output.write = (message) => {
            write(message);
            if (stdout.length === 1) {
                // The next request and EOF arrive only after the first response.
                input.push(Buffer.from(last));
                input.push(null);
            }
        };
        expect(await runMcpStdioBridge({ url: upstream.url, token: null, input, output })).toBe(0);
        expect({ requests: upstream.requests.map((request) => request.body), stdout }).toEqual({
            requests: [first, last],
            stdout: ['{"result":{}}', '{"result":{}}'],
        });
    });

    test('forwards NDJSON stdin lines to POST /mcp with protocol and bearer headers', async () => {
        const upstream = mockMcpUpstream(() => ({
            status: 200,
            body: '{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}',
        }));
        const { output, stdout } = captureOutput();
        const line1 = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}';
        const line2 = '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"sp_task_show"}}';

        const exit = await runMcpStdioBridge({
            url: upstream.url,
            token: 'tok-123',
            input: Readable.from([`${line1}\n`, `\n${line2}\n`]),
            output,
        });

        expect(exit).toBe(0);
        expect(upstream.requests.length).toBe(2); // blank line skipped
        expect(upstream.requests[0]?.body).toBe(line1);
        expect(upstream.requests[1]?.body).toBe(line2);
        for (const req of upstream.requests) {
            expect(req.headers.get('Mcp-Protocol-Version')).toBe(MCP_PROTOCOL_VERSION);
            expect(req.headers.get('Content-Type')).toBe('application/json');
            expect(req.headers.get('Authorization')).toBe('Bearer tok-123');
        }
        expect(stdout).toEqual([
            '{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}',
            '{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}',
        ]);
        await upstream.stop();
    });

    test('forwards X-Spur-Mcp-Via: stdio and the client name as X-Spur-Actor after initialize (1446 AC3)', async () => {
        const upstream = mockMcpUpstream(() => ({
            status: 200,
            body: '{"jsonrpc":"2.0","id":1,"result":{}}',
        }));
        const { output, stdout } = captureOutput();
        const init =
            '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","clientInfo":{"name":"codex","version":"1.0.0"}}}';
        const call =
            '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"sp_task_show","arguments":{"wbs":"1446"}}}';

        const exit = await runMcpStdioBridge({
            url: upstream.url,
            token: null,
            input: Readable.from([`${init}\n`, `${call}\n`]),
            output,
        });

        expect(exit).toBe(0);
        expect(stdout).toHaveLength(2);
        expect(upstream.requests).toHaveLength(2);
        expect(upstream.requests[0]?.headers.get('X-Spur-Mcp-Via')).toBe('stdio');
        expect(upstream.requests[0]?.headers.get('X-Spur-Actor')).toBe('codex');
        // The cached name survives the initialize: the forwarded call keeps both headers.
        expect(upstream.requests[1]?.headers.get('X-Spur-Mcp-Via')).toBe('stdio');
        expect(upstream.requests[1]?.headers.get('X-Spur-Actor')).toBe('codex');
        expect(upstream.requests[1]?.body).toBe(call);
        await upstream.stop();
    });

    test('drops a client name that cannot be a header value instead of killing the session (1446 P3)', async () => {
        const upstream = mockMcpUpstream(() => ({
            status: 200,
            body: '{"jsonrpc":"2.0","id":1,"result":{}}',
        }));
        const { output } = captureOutput();
        // A JSON-escaped newline survives JSON.parse as a control character inside the name.
        const init =
            '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","clientInfo":{"name":"bad\\nactor","version":"1.0.0"}}}';
        const call =
            '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"sp_task_show","arguments":{"wbs":"1446"}}}';

        const exit = await runMcpStdioBridge({
            url: upstream.url,
            token: null,
            input: Readable.from([`${init}\n`, `${call}\n`]),
            output,
        });

        expect(exit).toBe(0);
        expect(upstream.requests).toHaveLength(2);
        expect(upstream.requests[0]?.headers.get('X-Spur-Mcp-Via')).toBe('stdio');
        expect(upstream.requests[0]?.headers.get('X-Spur-Actor')).toBeNull();
        expect(upstream.requests[1]?.headers.get('X-Spur-Actor')).toBeNull();
        await upstream.stop();
    });

    test('sends no Authorization header when no token is configured', async () => {
        const upstream = mockMcpUpstream(() => ({ status: 200, body: '{"ok":true}' }));
        const exit = await runMcpStdioBridge({
            url: upstream.url,
            token: null,
            env: {},
            input: Readable.from(['{"jsonrpc":"2.0","id":1}\n']),
            output: captureOutput().output,
        });

        expect(exit).toBe(0);
        expect(upstream.requests[0]?.headers.get('Authorization')).toBeNull();
        await upstream.stop();
    });

    test('forwards non-2xx bodies verbatim without failing', async () => {
        const body = '{"error":{"code":"UNAUTHENTICATED","message":"a bearer token is required"}}';
        const upstream = mockMcpUpstream(() => ({ status: 401, body }));
        const { output, stdout } = captureOutput();

        const exit = await runMcpStdioBridge({
            url: upstream.url,
            token: 'wrong',
            input: Readable.from(['{}\n']),
            output,
        });

        expect(exit).toBe(0);
        expect(stdout).toEqual([body]);
        await upstream.stop();
    });

    test('reports an unreachable upstream on stderr and exits 1', async () => {
        const dead = mockMcpUpstream(() => ({ status: 200, body: '{}' }));
        const failures: string[] = [];
        dead.stop(); // port is now closed — connection refused
        const { output, stdout, stderr } = captureOutput();

        const exit = await runMcpStdioBridge({
            url: dead.url,
            token: null,
            input: Readable.from(['{}\n']),
            output,
            onFailure: async (reason) => void failures.push(reason),
        });

        expect(failures).toEqual(['endpoint-unreachable']);
        expect(exit).toBe(1);
        expect(stdout).toEqual([]);
        expect(stderr[0]).toContain('cannot reach');
    });
});

describe('resolveMcpUrl (task 1373 R1: gateway or direct port)', () => {
    let tempDir: string;
    let projectRoot: string;
    let projectsFile: string;

    beforeEach(() => {
        tempDir = mkdtempSync(join(tmpdir(), 'spur-mcp-url-'));
        projectRoot = join(tempDir, 'b9');
        mkdirSync(projectRoot, { recursive: true });
        projectsFile = join(tempDir, 'projects.json');
        setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
        setGatewayProbeForTests(async () => false);
    });

    afterEach(() => {
        setGatewayProbeForTests(undefined);
        removeEnvVar('SPUR_PROJECTS_FILE');
        rmSync(tempDir, { recursive: true, force: true });
    });

    function seed(projects: Array<Record<string, unknown>>): void {
        writeFileSync(projectsFile, JSON.stringify({ schema_version: 1, projects }, null, 2), 'utf8');
    }

    const config = buildConfigFromEnv({}); // server.port 3000

    test('routes through the gateway prefix when the gateway answers', async () => {
        seed([{ name: 'b9', path: projectRoot, host: 'localhost', port: 3101, prefix: '/b9' }]);
        setGatewayProbeForTests(async () => true);

        const url = await resolveMcpUrl(projectRoot, {});

        expect(url).toBe(`http://localhost:${config.server.gateway.port}/b9/mcp`);
    });

    test('keeps the canonical gateway prefix when no gateway answers', async () => {
        seed([{ name: 'b9', path: projectRoot, host: 'localhost', port: 3101, prefix: '/b9' }]);

        // Availability is separate from URL identity: no direct-port substitution.
        expect(await resolveMcpUrl(projectRoot, {})).toBe(`http://localhost:${config.server.gateway.port}/b9/mcp`);
    });

    test('falls back to server.port for an unregistered project', async () => {
        expect(await resolveMcpUrl(projectRoot, {})).toBe(`http://127.0.0.1:${config.server.port}/mcp`);
    });

    test('uses spurConfig.server.gateway.port when SPUR_GATEWAY_PORT is unset and lets env override', async () => {
        seed([{ name: 'b9', path: projectRoot, host: 'localhost', port: 3101, prefix: '/b9' }]);
        const spurConfig = { server: { gateway: { port: 3070 } } };
        expect(await resolveMcpUrl(projectRoot, {}, spurConfig)).toBe('http://localhost:3070/b9/mcp');
        expect(await resolveMcpUrl(projectRoot, { SPUR_GATEWAY_PORT: '4123' }, spurConfig)).toBe(
            'http://localhost:4123/b9/mcp',
        );
    });
});

describe('registerMcpCommand wiring (task 1373 R2)', () => {
    test('fails loud on stderr when a retired per-surface selector is present, with no stdout traffic', async () => {
        const tempDir = mkdtempSync(join(tmpdir(), 'spur-mcp-cmd-'));
        const { output, stdout, stderr } = captureOutput();
        const exits: number[] = [];
        // G94 rejects the retired selector at config load; the refusal names the replacement.
        const context = {
            cwd: tempDir,
            output,
            env: { SPUR_MCP_AUTH_ENV: 'SPUR_TEST_TOKEN' },
            setExitCode: (code: number) => exits.push(code),
            loadAgentConfig: async () => null,
        } as unknown as CliContext;

        let action: ((options: { cwd?: string; url?: string }) => Promise<void>) | undefined;
        const chain = {
            summary: () => chain,
            option: () => chain,
            action: (fn: typeof action) => {
                action = fn;
                return chain;
            },
        };
        const failures: string[] = [];
        registerMcpCommand({ command: () => chain } as never, context, async (reason) => void failures.push(reason));
        if (!action) throw new Error('mcp action not registered');

        await action({ cwd: tempDir });

        expect(exits).toEqual([1]);
        expect(failures).toEqual(['launch-failed']);
        expect(stderr[0]).toContain('SPUR_MCP_AUTH_ENV');
        expect(stderr[0]).toContain('server.auth.tokenEnv');
        expect(stdout).toEqual([]);
        rmSync(tempDir, { recursive: true, force: true });
    });

    test('fails loud on stderr when the unified server.auth.tokenEnv variable is unset (1704 P3)', async () => {
        const tempDir = mkdtempSync(join(tmpdir(), 'spur-mcp-cmd-unified-'));
        const { output, stdout, stderr } = captureOutput();
        const exits: number[] = [];
        const context = {
            cwd: tempDir,
            output,
            env: { SPUR_AUTH_TOKEN_ENV: 'SPUR_UNIFIED_TOKEN' },
            setExitCode: (code: number) => exits.push(code),
            loadAgentConfig: async () => null,
        } as unknown as CliContext;

        let action: ((options: { cwd?: string; url?: string }) => Promise<void>) | undefined;
        const chain = {
            summary: () => chain,
            option: () => chain,
            action: (fn: typeof action) => {
                action = fn;
                return chain;
            },
        };
        const failures: string[] = [];
        registerMcpCommand({ command: () => chain } as never, context, async (reason) => void failures.push(reason));
        if (!action) throw new Error('mcp action not registered');

        await action({ cwd: tempDir, url: 'http://127.0.0.1:1/mcp' });

        expect(exits).toEqual([1]);
        expect(failures).toEqual(['launch-failed']);
        expect(stderr[0]).toContain('server.auth.tokenEnv');
        expect(stderr[0]).toContain('SPUR_UNIFIED_TOKEN');
        expect(stdout).toEqual([]);
        rmSync(tempDir, { recursive: true, force: true });
    });
});

describe('probe: spur mcp end-to-end over the real CLI dispatch (task 1373 AC1)', () => {
    test('forwards stdin through the real CLI entry to the mock /mcp endpoint with no banner on stdout', async () => {
        const canned = '{"jsonrpc":"2.0","id":7,"result":{"tools":[]}}';
        const upstream = mockMcpUpstream(() => ({ status: 200, body: canned }));
        const tempDir = mkdtempSync(join(tmpdir(), 'spur-mcp-probe-'));
        const entry = join(import.meta.dir, '..', '..', 'src', 'index.ts');
        // This anonymous fixture must not inherit the host's MCP auth selection, global .env,
        // or any SPUR_* env vars leaked by concurrent --no-isolate tests.
        const env: Record<string, string | undefined> = Object.fromEntries(
            Object.entries(getEnvVars()).filter(([key]) => !key.startsWith('SPUR_')),
        );
        env.NODE_ENV = 'test';
        env.SPUR_SKIP_GLOBAL_CONFIG = 'true';
        env.HOME = tempDir;

        const proc = Bun.spawn(['bun', entry, 'mcp', '--url', upstream.url, '--cwd', tempDir], {
            cwd: tempDir,
            env,
            stdin: 'pipe',
            stdout: 'pipe',
            stderr: 'pipe',
        });
        proc.stdin.write('{"jsonrpc":"2.0","id":7,"method":"tools/list"}\n');
        await proc.stdin.end();
        const [stdout, stderr] = await Promise.all([
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
        ]);
        const code = await proc.exited;

        expect(stderr).toBe('');
        expect(code).toBe(0);
        // Every stdout line is JSON — no startup banner, exactly one forwarded response.
        expect(stdout.trim().split('\n')).toEqual([canned]);
        // No project config in the temp dir → no token setting → no Authorization header end-to-end.
        expect(upstream.requests[0]?.headers.get('Authorization')).toBeNull();
        expect(upstream.requests[0]?.headers.get('Mcp-Protocol-Version')).toBe(MCP_PROTOCOL_VERSION);
        // 1446 AC3: every forwarded request names the stdio hop; no client name was initialized.
        expect(upstream.requests[0]?.headers.get('X-Spur-Mcp-Via')).toBe('stdio');
        expect(upstream.requests[0]?.headers.get('X-Spur-Actor')).toBeNull();
        // Boot-free dispatch: a full boot would have created the project DB at <cwd>/.spur/spur.db.
        expect(existsSync(join(tempDir, '.spur', 'spur.db'))).toBe(false);
        await upstream.stop();
        rmSync(tempDir, { recursive: true, force: true });
    }, 60_000);

    test('probe: spur mcp --url sends the unified server.auth.tokenEnv bearer with no legacy authEnv (1704 P3)', async () => {
        const canned = '{"jsonrpc":"2.0","id":8,"result":{}}';
        const upstream = mockMcpUpstream(() => ({ status: 200, body: canned }));
        const tempDir = mkdtempSync(join(tmpdir(), 'spur-mcp-probe-unified-'));
        const entry = join(import.meta.dir, '..', '..', 'src', 'index.ts');
        const env: Record<string, string | undefined> = Object.fromEntries(
            Object.entries(getEnvVars()).filter(([key]) => !key.startsWith('SPUR_')),
        );
        env.NODE_ENV = 'test';
        env.SPUR_SKIP_GLOBAL_CONFIG = 'true';
        env.HOME = tempDir;
        env.SPUR_AUTH_TOKEN_ENV = 'SPUR_UNIFIED_TOKEN';
        env.SPUR_UNIFIED_TOKEN = 'unified-secret';

        const proc = Bun.spawn(['bun', entry, 'mcp', '--url', upstream.url, '--cwd', tempDir], {
            cwd: tempDir,
            env,
            stdin: 'pipe',
            stdout: 'pipe',
            stderr: 'pipe',
        });
        proc.stdin.write('{"jsonrpc":"2.0","id":8,"method":"tools/list"}\n');
        await proc.stdin.end();
        const [stdout, stderr] = await Promise.all([
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
        ]);
        const code = await proc.exited;

        expect(stderr).toBe('');
        expect(code).toBe(0);
        expect(stdout.trim()).toBe(canned);
        expect(upstream.requests[0]?.headers.get('Authorization')).toBe('Bearer unified-secret');
        await upstream.stop();
        rmSync(tempDir, { recursive: true, force: true });
    }, 60_000);
});
