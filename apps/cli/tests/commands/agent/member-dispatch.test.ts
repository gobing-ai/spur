import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { _resetAgentServiceShimsForTest, A2aMemberTransport, A2aTaskService } from '@gobing-ai/spur-app';
import type { SpurConfig } from '@gobing-ai/spur-config';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import { runAgentRun } from '../../../src/commands/agent';
import { resetAgentServerFetchForTesting, setAgentServerFetchForTesting } from '../../../src/commands/agent/shared';
import { createCliContext } from '../../../src/context';
import { main } from '../../../src/index';
import type { CommandOutput } from '../../../src/output';

/**
 * 1333 (ADR-148): `spur agent run --agent <member>` — the named-member rung with no daemon
 * running (cold), with a live member (warm), and the doctor delivery block.
 */
function captureOutput(): CommandOutput & { stdout: string[]; stderr: string[] } {
    const stdout: string[] = [];
    const stderr: string[] = [];
    return {
        stdout,
        stderr,
        write: (msg: string) => {
            stdout.push(msg);
        },
        error: (msg: string) => {
            stderr.push(msg);
        },
    };
}

/** The fetch seam is typed as `typeof fetch`; a test stub only needs to be callable. */
function stubFetch(handler: () => Promise<Response>): typeof fetch {
    return handler as unknown as typeof fetch;
}

/** A project config declaring one local member `coder` on the `codex-fast` executor. */
function fleetConfig(): SpurConfig {
    return {
        agent: {
            executors: [{ name: 'codex-fast', agent: 'codex' }],
            // AC1's own member name: an id equal to a role is allowed — the member rung wins.
            fleet: { enabled: false, strategy: 'rest', members: [{ id: 'coder', executor: 'codex-fast' }] },
        },
    } as unknown as SpurConfig;
}

beforeEach(() => {
    _resetAgentServiceShimsForTest();
});

afterEach(() => {
    resetAgentServerFetchForTesting();
});

describe('agent run --agent <member> (G81 1511, ADR-148)', () => {
    test('AC1: with no daemon running the member routes local through A2aTaskService + ephemeral loop', async () => {
        const output = captureOutput();
        const db = await createMigratedDb({ url: ':memory:' });
        const cwd = mkdtempSync(join(tmpdir(), 'spur-member-ephemeral-'));
        setAgentServerFetchForTesting(stubFetch(async () => new Response('{}', { status: 500 })));
        const awaitOutcome = A2aTaskService.prototype.awaitOutcome;
        A2aTaskService.prototype.awaitOutcome = async () => ({
            state: 'TASK_STATE_COMPLETED',
            metadata: { runId: 'run-ephemeral-1' },
        });
        try {
            const ctx = createCliContext({ cwd, output, db, spurConfig: fleetConfig() });
            let seen: Record<string, string | boolean> = {};
            const run = async (_prompt: string | undefined, flags: Record<string, string | boolean>) => {
                seen = flags;
                return 0;
            };
            const code = await runAgentRun(
                'do the thing',
                {
                    ...ctx,
                    agentService: (opts?: { events?: { emit: (n: string, p: unknown) => void } }) => ({
                        run: async (p: string | undefined, f: Record<string, string | boolean>) => {
                            opts?.events?.emit('agent.invoke.start', { operation: 'prompt' });
                            return run(p, f);
                        },
                    }),
                } as never,
                { agent: 'coder' },
            );
            expect(code).toBe(0);
            expect(seen.agent).toBe('codex-fast');
            expect(seen.requestMessage).toBeTruthy();
            expect(output.stderr.join('\n')).toContain('local route');
        } finally {
            A2aTaskService.prototype.awaitOutcome = awaitOutcome;
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('AC2: a live member takes one keyed inbox request without spawning an ephemeral loop', async () => {
        const output = captureOutput();
        const db = await createMigratedDb({ url: ':memory:' });
        const cwd = mkdtempSync(join(tmpdir(), 'spur-member-live-'));
        const liveId = `${basename(cwd)}-coder`;
        setAgentServerFetchForTesting(
            stubFetch(
                async () =>
                    new Response(JSON.stringify({ processes: [{ agentId: liveId, pid: 42, status: 'busy' }] }), {
                        status: 200,
                    }),
            ),
        );
        const awaitOutcome = A2aTaskService.prototype.awaitOutcome;
        const calls: unknown[][] = [];
        A2aTaskService.prototype.awaitOutcome = async (_member, taskId, opts) => {
            calls.push([taskId, opts]);
            return { state: 'TASK_STATE_COMPLETED', metadata: { runId: 'run-live-1' } };
        };
        try {
            const ctx = createCliContext({ cwd, output, db, spurConfig: fleetConfig() });
            const run = async () => {
                throw new Error('the ephemeral loop must not run when the member is live');
            };
            const code = await runAgentRun('do the thing', { ...ctx, agentService: () => ({ run }) } as never, {
                agent: 'coder',
            });
            expect(code).toBe(0);
            expect(calls).toHaveLength(1);
            const dispatchOpts = calls[0]?.[1] as { timeoutMs?: number; signal?: unknown } | undefined;
            expect(dispatchOpts?.timeoutMs).toBe(600_000);
            expect(dispatchOpts?.signal).toBeInstanceOf(AbortSignal);
            expect(output.stderr.join('\n')).toContain('local route');
            expect(output.stdout).toHaveLength(0);
        } finally {
            A2aTaskService.prototype.awaitOutcome = awaitOutcome;
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('P2: a live member under --json keeps stdout free of prose', async () => {
        const output = captureOutput();
        const db = await createMigratedDb({ url: ':memory:' });
        const cwd = mkdtempSync(join(tmpdir(), 'spur-member-live-json-'));
        const liveId = `${basename(cwd)}-coder`;
        setAgentServerFetchForTesting(
            stubFetch(
                async () =>
                    new Response(JSON.stringify({ processes: [{ agentId: liveId, pid: 42, status: 'idle' }] }), {
                        status: 200,
                    }),
            ),
        );
        const awaitOutcome = A2aTaskService.prototype.awaitOutcome;
        A2aTaskService.prototype.awaitOutcome = async () => ({
            state: 'TASK_STATE_COMPLETED',
            metadata: { runId: 'run-json-1' },
        });
        try {
            const ctx = createCliContext({ cwd, output, db, spurConfig: fleetConfig() });
            const code = await runAgentRun(
                'do the thing',
                { ...ctx, agentService: () => ({ run: async () => 0 }) } as never,
                { agent: 'coder', json: true },
            );
            expect(code).toBe(0);
            for (const line of output.stdout) expect(() => JSON.parse(line)).not.toThrow();
            expect(JSON.parse(output.stdout.join('\n'))).toMatchObject({ route: 'local', status: 'completed' });
            expect(output.stderr.join('\n')).toContain('local route');
        } finally {
            A2aTaskService.prototype.awaitOutcome = awaitOutcome;
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('R3: an outcome-unknown local dispatch is reported and NEVER re-run', async () => {
        const output = captureOutput();
        const db = await createMigratedDb({ url: ':memory:' });
        const cwd = mkdtempSync(join(tmpdir(), 'spur-member-unknown-'));
        const liveId = `${basename(cwd)}-coder`;
        setAgentServerFetchForTesting(
            stubFetch(
                async () =>
                    new Response(JSON.stringify({ processes: [{ agentId: liveId, pid: 42, status: 'idle' }] }), {
                        status: 200,
                    }),
            ),
        );
        const awaitOutcome = A2aTaskService.prototype.awaitOutcome;
        A2aTaskService.prototype.awaitOutcome = async () => ({
            state: 'TASK_STATE_WORKING',
            metadata: { outcome: 'outcome-unknown', reason: 'wait-expired' },
        });
        try {
            const ctx = createCliContext({ cwd, output, db, spurConfig: fleetConfig() });
            let ran = false;
            const run = async () => {
                ran = true;
                return 0;
            };
            const code = await runAgentRun('do the thing', { ...ctx, agentService: () => ({ run }) } as never, {
                agent: 'coder',
            });
            expect(code).toBe(1);
            expect(ran).toBe(false);
            expect(output.stderr.join('\n')).toContain('never re-sent');
        } finally {
            A2aTaskService.prototype.awaitOutcome = awaitOutcome;
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('P2: a DISABLED member is an exit-2 refusal naming the member — never a silent role re-target', async () => {
        const output = captureOutput();
        const db = await createMigratedDb({ url: ':memory:' });
        const cwd = mkdtempSync(join(tmpdir(), 'spur-member-disabled-'));
        setAgentServerFetchForTesting(stubFetch(async () => new Response('{}', { status: 500 })));
        const config = {
            agent: {
                executors: [{ name: 'codex-fast', agent: 'codex' }],
                fleet: {
                    enabled: false,
                    strategy: 'rest',
                    // `coder` is ALSO a role name, so a fall-through would silently run that role.
                    members: [{ id: 'coder', executor: 'codex-fast', enabled: false }],
                },
            },
        } as unknown as SpurConfig;
        try {
            const ctx = createCliContext({ cwd, output, db, spurConfig: config });
            let ran = false;
            const run = async () => {
                ran = true;
                return 0;
            };
            const code = await runAgentRun('do the thing', { ...ctx, agentService: () => ({ run }) } as never, {
                agent: 'coder',
            });
            expect(code).toBe(2);
            expect(ran).toBe(false);
            const err = output.stderr.join('\n');
            expect(err).toContain("--agent 'coder' cannot be dispatched");
            expect(err).toContain('-coder" — member is disabled');
            expect(err).toContain('disabled');
        } finally {
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('an unknown selector still fails the boundary with the established diagnostic', async () => {
        const output = captureOutput();
        const db = await createMigratedDb({ url: ':memory:' });
        const cwd = mkdtempSync(join(tmpdir(), 'spur-member-unknown-'));
        setAgentServerFetchForTesting(stubFetch(async () => new Response('{}', { status: 500 })));
        try {
            const ctx = createCliContext({ cwd, output, db, spurConfig: fleetConfig() });
            const code = await runAgentRun(
                'do the thing',
                { ...ctx, agentService: () => ({ run: async () => 0 }) } as never,
                { agent: 'ghost' },
            );
            expect(code).toBe(2);
            expect(output.stderr.join('\n')).toContain("Unknown agent: 'ghost'");
        } finally {
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('R1: a member id that claims a coding-agent binary name is refused, naming both', async () => {
        const output = captureOutput();
        const db = await createMigratedDb({ url: ':memory:' });
        const cwd = mkdtempSync(join(tmpdir(), 'spur-member-binary-'));
        setAgentServerFetchForTesting(stubFetch(async () => new Response('{}', { status: 500 })));
        const config = {
            agent: {
                executors: [{ name: 'codex-fast', agent: 'codex' }],
                fleet: { enabled: false, strategy: 'rest', members: [{ id: 'claude', executor: 'codex-fast' }] },
            },
        } as unknown as SpurConfig;
        const awaitOutcome = A2aTaskService.prototype.awaitOutcome;
        A2aTaskService.prototype.awaitOutcome = async () => ({
            state: 'TASK_STATE_COMPLETED',
            metadata: {},
        });
        try {
            const ctx = createCliContext({ cwd, output, db, spurConfig: config });
            const code = await runAgentRun(
                'do the thing',
                { ...ctx, agentService: () => ({ run: async () => 0 }) } as never,
                { agent: 'claude' },
            );
            expect(code).toBe(2);
            expect(output.stderr.join('\n')).toContain('names both the fleet member');
        } finally {
            A2aTaskService.prototype.awaitOutcome = awaitOutcome;
            rmSync(cwd, { recursive: true, force: true });
        }
    });
});

describe('agent run --agent <a2a member> (1334)', () => {
    const a2aConfig = () =>
        ({
            agent: {
                fleet: { enabled: false, strategy: 'rest', members: [{ id: 'remote', a2a: 'http://127.0.0.1:1' }] },
            },
        }) as unknown as SpurConfig;

    test('the no-serve A2A path emits one JSON result with artifact text and spawns nothing', async () => {
        const output = captureOutput();
        const db = await createMigratedDb({ url: ':memory:' });
        const cwd = mkdtempSync(join(tmpdir(), 'spur-a2a-cold-'));
        setAgentServerFetchForTesting(stubFetch(async () => new Response('{}', { status: 500 })));
        const original = A2aMemberTransport.prototype.dispatch;
        A2aMemberTransport.prototype.dispatch = async () => ({
            state: 'TASK_STATE_COMPLETED',
            metadata: { runId: 'run-a2a' },
            messageId: 'a2a-1',
            output: 'remote answer',
        });
        try {
            const ctx = createCliContext({ cwd, output, db, spurConfig: a2aConfig() });
            const run = async () => {
                throw new Error('the local subprocess must not run');
            };
            const code = await runAgentRun('read only', { ...ctx, agentService: () => ({ run }) } as never, {
                agent: 'remote',
                json: true,
            });
            expect(code).toBe(0);
            const body = JSON.parse(output.stdout.join('\n')) as Record<string, unknown>;
            expect(body).toMatchObject({
                route: 'remote',
                status: 'completed',
                messageId: 'a2a-1',
                output: 'remote answer',
            });
        } finally {
            A2aMemberTransport.prototype.dispatch = original;
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('an A2A not-started is nonzero and never re-targets a local executor', async () => {
        const output = captureOutput();
        const db = await createMigratedDb({ url: ':memory:' });
        const cwd = mkdtempSync(join(tmpdir(), 'spur-a2a-fail-'));
        setAgentServerFetchForTesting(stubFetch(async () => new Response('{}', { status: 500 })));
        const original = A2aMemberTransport.prototype.dispatch;
        A2aMemberTransport.prototype.dispatch = async () => ({
            state: 'TASK_STATE_REJECTED',
            metadata: { outcome: 'not-started', reason: 'card unreachable' },
            messageId: 'a2a-2',
        });
        try {
            const ctx = createCliContext({ cwd, output, db, spurConfig: a2aConfig() });
            const run = async () => {
                throw new Error('the cold fallback must not run');
            };
            const code = await runAgentRun('read only', { ...ctx, agentService: () => ({ run }) } as never, {
                agent: 'remote',
                json: true,
            });
            expect(code).toBe(1);
            expect(JSON.parse(output.stdout.join('\n'))).toMatchObject({
                status: 'not-started',
                reason: 'card unreachable',
            });
            expect(output.stderr.join('\n')).toContain('card unreachable');
        } finally {
            A2aMemberTransport.prototype.dispatch = original;
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('the live A2A path reads back the run artifact instead of re-running in-process', async () => {
        const output = captureOutput();
        const db = await createMigratedDb({ url: ':memory:' });
        const cwd = mkdtempSync(join(tmpdir(), 'spur-a2a-live-'));
        const liveId = `${basename(cwd)}-remote`;
        setAgentServerFetchForTesting(
            stubFetch(
                async () =>
                    new Response(JSON.stringify({ processes: [{ agentId: liveId, pid: 42, status: 'idle' }] }), {
                        status: 200,
                    }),
            ),
        );
        // G82 1545: a live remote member is dispatched through the one dispatch plane.
        const send = A2aTaskService.prototype.send;
        const awaitOutcome = A2aTaskService.prototype.awaitOutcome;
        A2aTaskService.prototype.send = async () => ({
            state: 'TASK_STATE_SUBMITTED',
            metadata: {},
            task: { id: 'a2a-live', contextId: 'a2a-live-ctx', status: { state: 'TASK_STATE_SUBMITTED' } },
        });
        A2aTaskService.prototype.awaitOutcome = async () => ({
            state: 'TASK_STATE_COMPLETED',
            metadata: { runId: 'run-live' },
        });
        const turn = A2aMemberTransport.prototype.dispatch;
        A2aMemberTransport.prototype.dispatch = async () => {
            throw new Error('the in-process shortcut must not run when live');
        };
        const outputRead = A2aMemberTransport.prototype.outputForRun;
        A2aMemberTransport.prototype.outputForRun = async () => 'warm remote answer';
        try {
            const ctx = createCliContext({ cwd, output, db, spurConfig: a2aConfig() });
            const run = async () => {
                throw new Error('the subprocess must not run');
            };
            const code = await runAgentRun('read only', { ...ctx, agentService: () => ({ run }) } as never, {
                agent: 'remote',
                json: true,
            });
            expect(code).toBe(0);
            expect(JSON.parse(output.stdout.join('\n'))).toMatchObject({
                status: 'completed',
                output: 'warm remote answer',
            });
        } finally {
            A2aTaskService.prototype.send = send;
            A2aTaskService.prototype.awaitOutcome = awaitOutcome;
            A2aMemberTransport.prototype.dispatch = turn;
            A2aMemberTransport.prototype.outputForRun = outputRead;
            rmSync(cwd, { recursive: true, force: true });
        }
    });
});

describe('agent doctor — member delivery block (1333 R6/AC4)', () => {
    test('each declared member is listed with its delivery and why', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-member-doctor-'));
        // A fixed project directory name is the instance-id prefix (`proj`).
        const cwd = join(root, 'proj');
        mkdirSync(join(cwd, '.spur'), { recursive: true });
        writeFileSync(
            join(cwd, '.spur', 'config.yaml'),
            [
                'agent:',
                '  executors:',
                '    - name: codex-fast',
                '      agent: codex',
                '  fleet:',
                '    members:',
                '      - id: coder',
                '        executor: codex-fast',
                '      - id: verifier',
                '        executor: codex-fast',
                '',
            ].join('\n'),
        );
        let probes = 0;
        setAgentServerFetchForTesting(
            stubFetch(async () => {
                probes += 1;
                return new Response(
                    JSON.stringify({ processes: [{ agentId: 'proj-verifier', pid: 7, status: 'busy' }] }),
                    {
                        status: 200,
                    },
                );
            }),
        );
        const output = captureOutput();
        try {
            const code = await main(['agent', 'doctor'], {
                output,
                cwd,
                env: { SPUR_SKIP_GLOBAL_CONFIG: 'true' },
            });
            const text = output.stdout.join('\n');
            expect(text).toContain('fleet members (delivery each takes now):');
            expect(text).toMatch(/proj-coder\tlocal\tlocal card — ephemeral member loop on executor 'codex-fast'/);
            expect(text).toMatch(/proj-verifier\tlocal\tlocal card — live member loop/);
            // P3: ONE liveness probe serves every member — not one per member.
            expect(probes).toBe(1);
            expect(typeof code).toBe('number');
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    }, 60_000);

    test('an A2A member reports native readiness: credential state and card discovery', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-member-doctor-a2a-'));
        const cwd = join(root, 'proj');
        mkdirSync(join(cwd, '.spur'), { recursive: true });
        writeFileSync(
            join(cwd, '.spur', 'config.yaml'),
            [
                'agent:',
                '  fleet:',
                '    members:',
                '      - id: peer',
                '        a2a: http://127.0.0.1:1',
                '      - id: minted',
                '        a2a: http://127.0.0.1:1',
                '        tokenCommand: [mint-the-token]',
                '',
            ].join('\n'),
        );
        setAgentServerFetchForTesting(
            stubFetch(async () => new Response(JSON.stringify({ processes: [] }), { status: 200 })),
        );
        const output = captureOutput();
        try {
            const code = await main(['agent', 'doctor'], {
                output,
                cwd,
                env: { SPUR_SKIP_GLOBAL_CONFIG: 'true' },
            });
            const text = output.stdout.join('\n');
            // G82 1546 R4: readiness is the member's OWN credential state plus HTTP card discovery —
            // never a version probe of a binary that no longer exists.
            expect(text).toMatch(/proj-peer\tremote\t.*no auth declared; card unreachable/);
            expect(text).toMatch(/proj-minted\tremote\t.*credential unready/);
            expect(text).not.toContain('a2a 0.4.0');
            expect(typeof code).toBe('number');
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    }, 60_000);

    test('a member behind an edge gateway reaches its card only with the declared headersEnv', async () => {
        // A stand-in for Cloudflare Access: without the service-token pair it redirects to a login page.
        const gateway = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            fetch(request) {
                if (new URL(request.url).pathname === '/cdn-cgi/access/login') {
                    return new Response('<html>login</html>', { headers: { 'content-type': 'text/html' } });
                }
                if (
                    request.headers.get('cf-access-client-id') !== 'edge-id' ||
                    request.headers.get('cf-access-client-secret') !== 'edge-secret'
                ) {
                    return new Response('', { status: 302, headers: { location: '/cdn-cgi/access/login' } });
                }
                return Response.json({ supportedInterfaces: [{ protocolVersion: '1.0' }], capabilities: {} });
            },
        });
        const root = mkdtempSync(join(tmpdir(), 'spur-member-doctor-edge-'));
        const cwd = join(root, 'proj');
        mkdirSync(join(cwd, '.spur'), { recursive: true });
        writeFileSync(
            join(cwd, '.spur', 'config.yaml'),
            [
                'agent:',
                '  fleet:',
                '    members:',
                '      - id: edge',
                `        a2a: http://127.0.0.1:${gateway.port}`,
                '        headersEnv:',
                '          CF-Access-Client-Id: CF_ID',
                '          CF-Access-Client-Secret: CF_SECRET',
                '      - id: bare',
                `        a2a: http://127.0.0.1:${gateway.port}`,
                '',
            ].join('\n'),
        );
        setAgentServerFetchForTesting(
            stubFetch(async () => new Response(JSON.stringify({ processes: [] }), { status: 200 })),
        );
        const output = captureOutput();
        try {
            await main(['agent', 'doctor'], {
                output,
                cwd,
                env: { SPUR_SKIP_GLOBAL_CONFIG: 'true', CF_ID: 'edge-id', CF_SECRET: 'edge-secret' },
            });
            const text = output.stdout.join('\n');
            expect(text).toMatch(/proj-edge\tremote\t.*card reachable; protocol 1\.0/);
            expect(text).toMatch(/proj-bare\tremote\t.*card unreachable/);
        } finally {
            await gateway.stop(true);
            rmSync(root, { recursive: true, force: true });
        }
    }, 60_000);
});
