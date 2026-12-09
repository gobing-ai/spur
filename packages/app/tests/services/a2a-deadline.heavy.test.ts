import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createMigratedDb, type DbAdapter } from '@gobing-ai/spur-domain';
import { A2aHttpClient, A2aMemberTransport } from '../../src/services/a2a-member-transport';
import type { A2aTaskService } from '../../src/services/a2a-task-service';
import type { ResolvedFleetMember } from '../../src/services/fleet-service';
import { InboxService } from '../../src/services/inbox-service';
import { accepted } from '../support/a2a-fakes';

/**
 * AC9 heavy lane. These are intentionally real process/loopback checks rather than process or HTTP
 * fakes: a fake can prove that an AbortSignal was copied, but not that the helper is interrupted or
 * that Bun releases a pending body reader. Failure modes are written down before the probes below:
 *
 * - a helper that ignores the caller signal can wake after cancellation and write its marker;
 * - a 401 refresh that receives the original timeout can outlive the dispatch and replay the send;
 * - a partial JSON body or silent SSE reader can park forever, resubscribe, or leave a timer active;
 * - expiry after the remote task was accepted must remain outcome-unknown, never become a retry.
 */

const RECEIPT_PATH = resolve(import.meta.dir, '../../../../.spur/run/1555-a2a-deadline-heavy.json');
const records: Array<Record<string, unknown>> = [];

const sleep = async (ms: number): Promise<void> =>
    await new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

async function waitForFile(path: string, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (!existsSync(path) && Date.now() < deadline) await sleep(10);
    return existsSync(path);
}

function helperCommand(script: string): string[] {
    // `process.execPath -e` is the installed Bun runtime running this test; argv is passed directly,
    // with no shell, so the probe exercises the same child boundary as a configured tokenCommand.
    return [process.execPath, '-e', script];
}

function memberFor(url: string, extra: Record<string, unknown> = {}): ResolvedFleetMember {
    return {
        instanceId: 'heavy-a2a-member',
        localId: 'heavy-a2a-member',
        executor: '',
        enabled: true,
        writeCapable: false,
        capabilityState: 'unavailable',
        a2a: url,
        authEnv: undefined,
        ...extra,
    };
}

interface LoopbackProbe {
    url: string;
    calls: string[];
    subscribeCalls: number;
    pollCalls: number;
    bodyCancelled: boolean;
    stop(): void;
}

function startLoopbackProbe(): LoopbackProbe {
    const calls: string[] = [];
    let subscribeCalls = 0;
    let pollCalls = 0;
    let bodyCancelled = false;
    let stopped = false;
    const encoder = new TextEncoder();
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        idleTimeout: 0,
        async fetch(request) {
            const path = new URL(request.url).pathname;
            calls.push(`${request.method} ${path}`);

            if (path === '/.well-known/agent-card.json') {
                return Response.json({
                    supportedInterfaces: [{ protocolVersion: '1.0' }],
                    capabilities: { streaming: true },
                });
            }
            if (path === '/message:send') {
                return Response.json({ task: { id: 'remote-heavy-task', contextId: 'heavy-context' } });
            }
            if (path === '/tasks/hanging-body') {
                return new Response(
                    new ReadableStream<Uint8Array>({
                        start(controller) {
                            controller.enqueue(encoder.encode('{"task":'));
                        },
                        cancel() {
                            bodyCancelled = true;
                        },
                    }),
                    { headers: { 'content-type': 'application/json' } },
                );
            }
            if (path === '/tasks/remote-heavy-task:subscribe') {
                subscribeCalls += 1;
                return new Response(
                    new ReadableStream<Uint8Array>({
                        start(controller) {
                            // A comment proves that headers/body delivery happened; no data frame or
                            // close follows, which is the silent SSE failure mode from AC9.
                            controller.enqueue(encoder.encode(': keep-alive\n\n'));
                        },
                    }),
                    { headers: { 'content-type': 'text/event-stream' } },
                );
            }
            if (path === '/tasks/remote-heavy-task') {
                pollCalls += 1;
                return new Response(
                    new ReadableStream<Uint8Array>({
                        start(controller) {
                            controller.enqueue(encoder.encode('{"task":'));
                        },
                    }),
                    { headers: { 'content-type': 'application/json' } },
                );
            }
            if (path === '/tasks/healthy') return Response.json({ id: 'healthy', contextId: 'ctx' });
            return Response.json({});
        },
    });
    return {
        url: `http://127.0.0.1:${server.port}`,
        calls,
        get subscribeCalls() {
            return subscribeCalls;
        },
        get pollCalls() {
            return pollCalls;
        },
        get bodyCancelled() {
            return bodyCancelled;
        },
        stop: () => {
            if (stopped) return;
            stopped = true;
            server.stop(true);
        },
    };
}

async function makeTransport(client: A2aHttpClient): Promise<{
    transport: A2aMemberTransport;
    tasks: Pick<A2aTaskService, 'send'>;
    cwd: string;
}> {
    let db: DbAdapter | undefined;
    const getDb = async (): Promise<DbAdapter> => (db ??= await createMigratedDb({ url: ':memory:' }));
    const cwd = mkdtempSync(join(tmpdir(), 'spur-a2a-transport-cwd-'));
    const transport = new A2aMemberTransport({
        cwd,
        getDb,
        env: {},
        client,
        pollIntervalMs: 10,
        sleep,
    });
    const inbox = new InboxService({ getDb });
    const tasks: Pick<A2aTaskService, 'send'> = {
        send: async (member, message, options = {}) => {
            const sent = await inbox.send({
                from: message.from,
                to: member.instanceId,
                body: message.body,
                kind: 'request',
                ...(options.requestKey === undefined ? {} : { requestKey: options.requestKey }),
                ...(options.taskId === undefined ? {} : { taskId: options.taskId }),
                ...(options.parentRunId === undefined ? {} : { parentRunId: options.parentRunId }),
            });
            return accepted(sent.message.id);
        },
    };
    return { transport, tasks, cwd };
}

describe('1555 AC9 heavy: real token helper and loopback deadline cleanup', () => {
    test('a real Bun token helper is interrupted before its sleep marker', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-a2a-token-cancel-'));
        const startedPath = join(root, 'started');
        const markerPath = join(root, 'late-marker');
        const script = [
            "const fs = require('node:fs');",
            `fs.writeFileSync(${JSON.stringify(startedPath)}, 'started');`,
            `setTimeout(() => { fs.writeFileSync(${JSON.stringify(markerPath)}, 'marker'); process.stdout.write('late-token\\n'); }, 600);`,
        ].join('');
        const client = new A2aHttpClient({ env: {} });
        const controller = new AbortController();
        const member = {
            instanceId: 'real-token-helper',
            a2a: 'http://127.0.0.1:1',
            tokenCommand: helperCommand(script),
        };
        let request: Promise<string | undefined> | undefined;
        const startedAt = performance.now();
        try {
            request = client.token(member, { signal: controller.signal, timeoutMs: 1_000 });
            expect(await waitForFile(startedPath, 1_000)).toBe(true);
            controller.abort();
            const error = await request.catch((cause: unknown) => cause);
            const elapsedMs = Math.round(performance.now() - startedAt);
            expect(error).toBeInstanceOf(Error);
            await sleep(700);
            const markerAbsent = !existsSync(markerPath);
            expect(markerAbsent).toBe(true);
            records.push({
                scenario: 'real-token-helper-cancellation',
                status: 'pass',
                elapsedMs,
                helperStarted: existsSync(startedPath),
                markerAbsent,
                cleanup: 'child settled before marker delay',
            });
        } catch (error) {
            records.push({
                scenario: 'real-token-helper-cancellation',
                status: 'fail',
                elapsedMs: Math.round(performance.now() - startedAt),
                error: String(error),
            });
            throw error;
        } finally {
            controller.abort();
            await request?.catch(() => undefined);
            rmSync(root, { recursive: true, force: true });
        }
    }, 15_000);

    test('a 401 refresh receives only the remaining deadline and cannot replay the send', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-a2a-token-refresh-'));
        const invocationPath = join(root, 'invocations');
        const markerPath = join(root, 'refresh-completed');
        const script = [
            "const fs = require('node:fs');",
            `const count = Number(fs.existsSync(${JSON.stringify(invocationPath)}) ? fs.readFileSync(${JSON.stringify(invocationPath)}, 'utf8') : '0') + 1;`,
            `fs.writeFileSync(${JSON.stringify(invocationPath)}, String(count));`,
            `if (count === 1) process.stdout.write('first-token\\n');`,
            `if (count > 1) setTimeout(() => { fs.writeFileSync(${JSON.stringify(markerPath)}, 'refresh-completed'); process.stdout.write('refreshed-token\\n'); }, 420);`,
        ].join('');
        let sends = 0;
        const server = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            idleTimeout: 0,
            async fetch(request) {
                if (new URL(request.url).pathname !== '/message:send') return Response.json({});
                sends += 1;
                await sleep(140);
                if (sends === 1) return Response.json({ error: { status: 'UNAUTHENTICATED' } }, { status: 401 });
                return Response.json({ task: { id: 'should-not-replay', contextId: 'ctx' } });
            },
        });
        const client = new A2aHttpClient({ env: {} });
        const member = {
            instanceId: 'refreshing-token-helper',
            a2a: `http://127.0.0.1:${server.port}`,
            tokenCommand: helperCommand(script),
        };
        const startedAt = performance.now();
        try {
            const result = await client
                .send(member, 'bounded request', 'refresh-heavy', { timeoutMs: 500 })
                .then((value) => ({ value }))
                .catch((error: unknown) => ({ error }));
            const elapsedMs = Math.round(performance.now() - startedAt);
            await sleep(500);
            const invocationCount = Number(readFileSync(invocationPath, 'utf8'));
            const markerAbsent = !existsSync(markerPath);
            expect('error' in result).toBe(true);
            expect(sends).toBe(1);
            expect(invocationCount).toBe(2);
            expect(markerAbsent).toBe(true);
            expect(elapsedMs).toBeLessThan(1_200);
            records.push({
                scenario: '401-refresh-remaining-deadline',
                status: 'pass',
                elapsedMs,
                timeoutMs: 500,
                firstResponseDelayMs: 140,
                refreshHelperDelayMs: 420,
                helperInvocations: invocationCount,
                messageSends: sends,
                markerAbsent,
                replay: false,
            });
        } catch (error) {
            records.push({
                scenario: '401-refresh-remaining-deadline',
                status: 'fail',
                elapsedMs: Math.round(performance.now() - startedAt),
                sends,
                error: String(error),
            });
            throw error;
        } finally {
            server.stop(true);
            rmSync(root, { recursive: true, force: true });
        }
    }, 15_000);

    test('loopback silent SSE and a hanging body settle once, poll once, and stay outcome-unknown', async () => {
        const probe = startLoopbackProbe();
        const client = new A2aHttpClient({ env: {} });
        const member = memberFor(probe.url, { authEnv: undefined });
        const bodyStartedAt = performance.now();
        let transportCwd: string | undefined;
        let bodySafetyFired = false;
        try {
            // The safety close is only for a red baseline or a wedged machine. The production
            // deadline must settle first; otherwise a failed probe would leave a live fetch/body
            // reader behind and turn the rest of this heavy file into an accidental hang.
            const bodySafetyTimer = setTimeout(() => {
                bodySafetyFired = true;
                probe.stop();
            }, 1_200);
            const bodyError = await client
                .get(member, 'hanging-body', { timeoutMs: 180 })
                .then(() => undefined)
                .catch((error: unknown) => error);
            clearTimeout(bodySafetyTimer);
            const bodyElapsedMs = Math.round(performance.now() - bodyStartedAt);
            if (bodySafetyFired) throw new Error('hanging body exceeded the heavy-probe safety bound');
            expect(bodyError).toBeInstanceOf(Error);
            expect(bodyElapsedMs).toBeLessThan(1_200);

            const { transport, tasks, cwd } = await makeTransport(client);
            transportCwd = cwd;
            const startedAt = performance.now();
            const outcome = await transport.dispatch(member, 'silent stream', {
                tasks,
                fromId: 'heavy-test',
                requestKey: 'ac9/silent-stream',
                timeoutMs: 450,
            });
            const elapsedMs = Math.round(performance.now() - startedAt);
            expect(outcome.metadata.outcome).toBe('outcome-unknown');
            expect(probe.subscribeCalls).toBe(1);
            expect(probe.pollCalls).toBe(1);
            expect(probe.calls.filter((call) => call.endsWith(':subscribe'))).toHaveLength(1);
            expect(elapsedMs).toBeLessThan(1_500);
            records.push({
                scenario: 'loopback-silent-sse-and-body-budget',
                status: 'pass',
                bodyElapsedMs,
                dispatchElapsedMs: elapsedMs,
                bodyError: String(bodyError),
                subscribeCalls: probe.subscribeCalls,
                pollCalls: probe.pollCalls,
                replay: false,
                outcome: outcome.metadata.outcome,
                bodyReaderCancelled: probe.bodyCancelled,
                cleanup: 'single subscription, single poll, bounded body read',
            });
        } catch (error) {
            records.push({
                scenario: 'loopback-silent-sse-and-body-budget',
                status: 'fail',
                elapsedMs: Math.round(performance.now() - bodyStartedAt),
                bodySafetyFired,
                error: String(error),
            });
            throw error;
        } finally {
            probe.stop();
            if (transportCwd !== undefined) rmSync(transportCwd, { recursive: true, force: true });
        }
    }, 15_000);
});

afterAll(() => {
    const sourcePath = resolve(import.meta.dir, '../../src/services/a2a-member-transport.ts');
    const sourceHash = createHash('sha256').update(readFileSync(sourcePath)).digest('hex');
    mkdirSync(dirname(RECEIPT_PATH), { recursive: true });
    writeFileSync(
        RECEIPT_PATH,
        `${JSON.stringify(
            {
                schema: 'spur.a2a-deadline-heavy/v1',
                provenance: 'real-process-and-loopback-http',
                result: records.length === 3 && records.every((record) => record.status === 'pass') ? 'pass' : 'fail',
                command: 'bun test --config=bunfig.heavy.toml packages/app/tests/services/a2a-deadline.heavy.test.ts',
                generatedAt: new Date().toISOString(),
                runtime: { bun: Bun.version, executable: process.execPath },
                testedSource: {
                    path: 'packages/app/src/services/a2a-member-transport.ts',
                    sha256: sourceHash,
                },
                scenarios: records,
                cleanup: {
                    tempFixtures: 'removed in each test finally block',
                    liveAgents: false,
                    realTokenProcess: true,
                    loopbackHttp: true,
                },
            },
            null,
            4,
        )}\n`,
    );
});
