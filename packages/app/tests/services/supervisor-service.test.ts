import { describe, expect, test, vi } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import type { AgentSpec } from '@gobing-ai/ts-ai-runner';
import type { PipeProcess, PipeProcessOptions, ProcessExecutor } from '@gobing-ai/ts-runtime';
import { GATEWAY_LABEL, type GatewayDaemonDeps } from '../../src/services/gateway-daemon';
import type { ProcessIdentity, ProcessIdentityReader } from '../../src/services/process-identity';
import {
    readSupervisorLedger,
    type SupervisedEntry,
    writeSupervisorLedger,
} from '../../src/services/supervisor-ledger';
import {
    type ProcessEventBus,
    type ProcessEventPayload,
    SUPERVISOR_RUN_MARKER,
    SupervisorService,
} from '../../src/services/supervisor-service';

// ── Mocks ──

interface MockPipeHandle {
    process: PipeProcess;
    killCalls: string[];
    stdinWrites: string[];
    resolveExit: (code: number | null) => void;
}

function createMockPipeProcess(pid: number): MockPipeHandle {
    const killCalls: string[] = [];
    const stdinWrites: string[] = [];
    let resolveExit!: (code: number | null) => void;
    const exited = new Promise<number | null>((resolve) => {
        resolveExit = resolve;
    });
    // Structural mock — only the fields SupervisorService touches are populated.
    // `as unknown as` is safe: we control the callers and know only runStreaming is invoked.
    const process = {
        pid,
        stdout: null,
        stderr: null,
        exited,
        writeStdin: (data: string) => {
            stdinWrites.push(data);
        },
        endStdin: () => {},
        kill: (signal?: string) => {
            killCalls.push(signal ?? 'default');
            resolveExit(0);
        },
    } as unknown as PipeProcess;
    return { process, killCalls, stdinWrites, resolveExit };
}

interface MockExecutor {
    executor: ProcessExecutor;
    calls: PipeProcessOptions[];
    pipes: MockPipeHandle[];
}

function createMockExecutor(): MockExecutor {
    const calls: PipeProcessOptions[] = [];
    const pipes: MockPipeHandle[] = [];
    const executor = {
        runStreaming: (opts: PipeProcessOptions): PipeProcess => {
            calls.push(opts);
            const handle = createMockPipeProcess(10000 + pipes.length);
            pipes.push(handle);
            return handle.process;
        },
    } as unknown as ProcessExecutor;
    return { executor, calls, pipes };
}

interface MockBus {
    bus: ProcessEventBus;
    emits: Array<{ event: string; payload: ProcessEventPayload | Record<string, unknown> }>;
}

function createMockBus(): MockBus {
    const emits: Array<{ event: string; payload: ProcessEventPayload | Record<string, unknown> }> = [];
    const bus = {
        emit: (event: string, payload: ProcessEventPayload | Record<string, unknown>): void => {
            emits.push({ event, payload });
        },
    } as unknown as ProcessEventBus;
    return { bus, emits };
}

type SpecWithCommand = AgentSpec & { command?: string[] };

function makeSpec(overrides: Partial<SpecWithCommand> = {}): SpecWithCommand {
    return {
        id: 'test-agent',
        name: 'Test Agent',
        type: 'pi',
        workspace: '/tmp',
        purpose: 'testing',
        tags: [],
        config: {},
        ...overrides,
    };
}

// ── Tests ──

describe('SupervisorService', () => {
    describe('start', () => {
        test('spawns a process, emits process.spawned, and records entry', async () => {
            const { executor, calls } = createMockExecutor();
            const { bus, emits } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo', 'hi'] })],
            });

            const entry = await svc.start('alpha');

            expect(calls).toHaveLength(1);
            expect(calls[0]?.command).toBe('echo');
            expect(calls[0]?.args).toEqual(['hi']);
            expect(calls[0]?.label).toBe('agent:alpha');
            expect(entry.agentId).toBe('alpha');
            expect(entry.status).toBe('running');
            expect(entry.pid).toBe(10000);

            const spawned = emits.find((e) => e.event === 'process.spawned');
            expect(spawned).toBeDefined();
            expect(spawned?.payload.agentId).toBe('alpha');
            // task 0371 / 0860 R2: agent.started accompanies process.spawned.
            const agentStarted = emits.find((e) => e.event === 'agent.started');
            expect(agentStarted).toBeDefined();
            expect(agentStarted?.payload).toMatchObject({ agentId: 'alpha', pid: 10000, agentType: 'pi' });
        });

        test('0860 R4: the retired spec-tag grouping id is neither resolved nor stamped', async () => {
            const { executor, calls } = createMockExecutor();
            const { bus, emits } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [
                    makeSpec({
                        id: 'team-alpha',
                        command: ['echo'],
                        tags: ['group:red-squad', 'role:worker'],
                        type: 'claude',
                    }),
                ],
            });

            const entry = await svc.start('team-alpha');

            // No grouping id on the entry, none threaded into the registry row,
            // none injected into the child env — the tags are inert data now.
            expect('teamId' in entry).toBe(false);
            expect('teamId' in (calls[0] ?? {})).toBe(false);
            const env = calls[0]?.env as Record<string, string> | undefined;
            expect(Object.keys(env ?? {}).filter((k) => k.includes('TEAM'))).toEqual([]);
            // Identity that still exists: the agent type, on both surfaces.
            expect(entry.agentType).toBe('claude');
            const spawned = emits.find((e) => e.event === 'process.spawned');
            expect(spawned?.payload).toMatchObject({ agentId: 'team-alpha', agentType: 'claude' });
            const agentStarted = emits.find((e) => e.event === 'agent.started');
            expect(agentStarted?.payload).toMatchObject({ agentId: 'team-alpha', agentType: 'claude' });
        });

        test('returns existing entry when already running', async () => {
            const { executor } = createMockExecutor();
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo'] })],
            });

            const first = await svc.start('alpha');
            const second = await svc.start('alpha');
            expect(second).toBe(first);
        });

        test('throws when agent spec is not found', async () => {
            const { executor } = createMockExecutor();
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha' })],
            });

            await expect(svc.start('nonexistent')).rejects.toThrow('No agent spec found for "nonexistent"');
        });

        test('uses the default agent-loop wrapper argv when spec has no command (0258 R6)', async () => {
            const { executor, calls } = createMockExecutor();
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha' })],
            });

            await svc.start('alpha');

            // The wrapper is now the persistent `agent loop` (drains internally), not the
            // single-shot `agent run --drain --continue` — so one clean drain no longer ends the member.
            expect(calls[0]?.command).toBe(process.execPath);
            expect(calls[0]?.args).toContain('agent');
            expect(calls[0]?.args).toContain('loop');
            expect(calls[0]?.args).toContain('alpha');
            expect(calls[0]?.args).not.toContain('--continue');
        });

        test('prefers config.command over the default wrapper (0258 R9 round-trip)', async () => {
            const { executor, calls } = createMockExecutor();
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                // command lives in config (the field saveAgentSpec/loadAgentSpecs round-trip),
                // NOT top-level — this is the shape materializeTeam actually writes.
                agentSpecs: [makeSpec({ id: 'alpha', config: { command: ['echo', 'hi'] } })],
            });

            await svc.start('alpha');

            expect(calls[0]?.command).toBe('echo');
            expect(calls[0]?.args).toEqual(['hi']);
        });
    });

    describe('stop', () => {
        test('sends SIGTERM and marks entry as stopped', async () => {
            const { executor, pipes } = createMockExecutor();
            const { bus, emits } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo'] })],
            });

            await svc.start('alpha');
            await svc.stop('alpha');

            expect(pipes[0]?.killCalls).toContain('SIGTERM');
            const entry = svc.get('alpha');
            expect(entry?.status).toBe('stopped');

            const stopped = emits.find((e) => e.event === 'process.stopped');
            expect(stopped).toBeDefined();
            expect(stopped?.payload.agentId).toBe('alpha');
            // task 0371 / 0860 R2: exactly one agent.stopped on explicit stop (no double with exit)
            const agentStopped = emits.filter((e) => e.event === 'agent.stopped');
            expect(agentStopped).toHaveLength(1);
            expect(agentStopped[0]?.payload).toMatchObject({ agentId: 'alpha' });
        });

        test('is a no-op when process is not running', async () => {
            const { executor } = createMockExecutor();
            const { bus, emits } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo'] })],
            });

            await svc.stop('alpha');
            expect(emits).toHaveLength(0);
        });
    });

    describe('startAutostart', () => {
        test('starts multiple agents and returns entries', async () => {
            const { executor } = createMockExecutor();
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo'] }), makeSpec({ id: 'beta', command: ['echo'] })],
            });

            const entries = await svc.startAutostart(['alpha', 'beta']);
            expect(entries).toHaveLength(2);
            expect(entries[0]?.agentId).toBe('alpha');
            expect(entries[1]?.agentId).toBe('beta');
            expect(svc.list()).toHaveLength(2);
        });

        test('throws when an autostart id is not found', async () => {
            const { executor } = createMockExecutor();
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo'] })],
            });

            await expect(svc.startAutostart(['alpha', 'gamma'])).rejects.toThrow('Autostart agent "gamma" not found');
        });

        test('G72 R2: config-derived specs autostart with no spec file on disk', async () => {
            const { executor, calls } = createMockExecutor();
            const { bus } = createMockBus();
            // Nothing under configDir: the fleet's members are derived from `agent.fleet`
            // (G72 R2), so without registration autostart has nothing to resolve — the
            // pre-fix failure mode (serve started nothing).
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/nonexistent-agents-dir',
            });
            await expect(svc.startAutostart(['alpha-lead'])).rejects.toThrow('not found');

            svc.registerAgentSpecs([
                makeSpec({ id: 'alpha-lead', tags: ['spur:generated'], config: { command: ['echo'] } }),
            ]);
            const entries = await svc.startAutostart(['alpha-lead']);
            expect(entries).toHaveLength(1);
            expect(entries[0]?.agentId).toBe('alpha-lead');
            expect(calls).toHaveLength(1);

            // Idempotent: a second registration does not duplicate the roster.
            svc.registerAgentSpecs([
                makeSpec({ id: 'alpha-lead', tags: ['spur:generated'], config: { command: ['echo'] } }),
            ]);
            expect(await svc.startAutostart(['alpha-lead'])).toHaveLength(1);
        });
    });

    describe('stopAll', () => {
        test('stops all running processes', async () => {
            const { executor } = createMockExecutor();
            const { bus, emits } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo'] }), makeSpec({ id: 'beta', command: ['echo'] })],
            });

            await svc.startAutostart(['alpha', 'beta']);
            await svc.stopAll();

            const stoppedEvents = emits.filter((e) => e.event === 'process.stopped');
            expect(stoppedEvents).toHaveLength(2);
            for (const entry of svc.list()) {
                expect(entry.status).toBe('stopped');
            }
        });

        test('is a no-op when nothing is running', async () => {
            const { executor } = createMockExecutor();
            const { bus, emits } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo'] })],
            });

            await svc.stopAll();
            expect(emits).toHaveLength(0);
        });
    });

    describe('list and get', () => {
        test('list returns empty array and get returns undefined before any start', () => {
            const { executor } = createMockExecutor();
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [],
            });

            expect(svc.list()).toEqual([]);
            expect(svc.get('alpha')).toBeUndefined();
        });

        test('getRingBuffer returns empty array for unknown agent', () => {
            const { executor } = createMockExecutor();
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [],
            });

            expect(svc.getRingBuffer('alpha')).toEqual([]);
        });
    });

    describe('pipeStream and ring buffer', () => {
        test('captures stdout and stderr frames into ring buffer', async () => {
            const stdout = new ReadableStream<Uint8Array>({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode('hello\nworld\n'));
                    controller.close();
                },
            });
            const stderr = new ReadableStream<Uint8Array>({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode('warn\n'));
                    controller.close();
                },
            });

            const { promise: exited, resolve: resolveExit } = Promise.withResolvers<number | null>();
            const proc = {
                pid: 20000,
                stdout,
                stderr,
                exited,
                writeStdin: () => {},
                endStdin: () => {},
                kill: () => {
                    resolveExit(0);
                },
            } as unknown as PipeProcess;
            const executor = { runStreaming: (): PipeProcess => proc } as unknown as ProcessExecutor;
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo'] })],
            });

            await svc.start('alpha');

            // Flush microtasks until the async stream pump drains.
            for (let i = 0; i < 30; i++) {
                if (svc.getRingBuffer('alpha').length >= 3) break;
                await Promise.resolve();
            }

            const buffer = svc.getRingBuffer('alpha');
            expect(buffer.some((f) => f.stream === 'stdout' && f.line === 'hello')).toBe(true);
            expect(buffer.some((f) => f.stream === 'stdout' && f.line === 'world')).toBe(true);
            expect(buffer.some((f) => f.stream === 'stderr' && f.line === 'warn')).toBe(true);
        });

        test('1076 R2: the loop child names its live run on stdout, and the frames between carry that runId', async () => {
            const stdout = new ReadableStream<Uint8Array>({
                start(controller) {
                    controller.enqueue(
                        new TextEncoder().encode(
                            `before\n${SUPERVISOR_RUN_MARKER}run-1\nduring\n${SUPERVISOR_RUN_MARKER}\nafter\nnot ${SUPERVISOR_RUN_MARKER}run-2\n`,
                        ),
                    );
                    controller.close();
                },
            });
            const { promise: exited, resolve: resolveExit } = Promise.withResolvers<number | null>();
            const proc = {
                pid: 20001,
                stdout,
                stderr: null,
                exited,
                writeStdin: () => {},
                endStdin: () => {},
                kill: () => resolveExit(0),
            } as unknown as PipeProcess;
            const executor = { runStreaming: (): PipeProcess => proc } as unknown as ProcessExecutor;
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo'] })],
            });

            await svc.start('alpha');
            for (let i = 0; i < 30; i++) {
                if (svc.getRingBuffer('alpha').length >= 4) break;
                await Promise.resolve();
            }

            // The marker lines are control, not output: they set/clear the tag and never become frames.
            expect(svc.getRingBuffer('alpha').map((f) => [f.line, f.runId])).toEqual([
                ['before', undefined],
                ['during', 'run-1'],
                ['after', undefined],
                [`not ${SUPERVISOR_RUN_MARKER}run-2`, undefined],
            ]);
        });

        test('trims ring buffer to configured size (pushFrame eviction)', async () => {
            const stdout = new ReadableStream<Uint8Array>({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode('l0\nl1\nl2\nl3\nl4\n'));
                    controller.close();
                },
            });

            const { promise: exited, resolve: resolveExit } = Promise.withResolvers<number | null>();
            const proc = {
                pid: 20001,
                stdout,
                stderr: null,
                exited,
                writeStdin: () => {},
                endStdin: () => {},
                kill: () => {
                    resolveExit(0);
                },
            } as unknown as PipeProcess;
            const executor = { runStreaming: (): PipeProcess => proc } as unknown as ProcessExecutor;
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo'] })],
                ringBufferSize: 3,
            });

            await svc.start('alpha');

            for (let i = 0; i < 30; i++) {
                if (svc.getRingBuffer('alpha').length >= 3) break;
                await Promise.resolve();
            }

            const buffer = svc.getRingBuffer('alpha');
            expect(buffer).toHaveLength(3);
            expect(buffer.map((f) => f.line)).toEqual(['l2', 'l3', 'l4']);
        });

        test('catches stream read errors and records an error frame', async () => {
            const stdout = new ReadableStream<Uint8Array>({
                start(controller) {
                    controller.error(new Error('Boom!'));
                },
            });

            const { promise: exited, resolve: resolveExit } = Promise.withResolvers<number | null>();
            const proc = {
                pid: 20002,
                stdout,
                stderr: null,
                exited,
                writeStdin: () => {},
                endStdin: () => {},
                kill: () => {
                    resolveExit(0);
                },
            } as unknown as PipeProcess;
            const executor = { runStreaming: (): PipeProcess => proc } as unknown as ProcessExecutor;
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo'] })],
            });

            await svc.start('alpha');

            // Pump microtasks until the error frame lands.
            for (let i = 0; i < 30; i++) {
                if (svc.getRingBuffer('alpha').length >= 1) break;
                await Promise.resolve();
            }

            const buffer = svc.getRingBuffer('alpha');
            expect(buffer).toHaveLength(1);
            expect(buffer[0]?.stream).toBe('stdout');
            expect(buffer[0]?.line).toBe('[stream error: Boom!]');
        });
    });

    describe('exit cleanup', () => {
        test('removes exited entry after cleanup delay', async () => {
            vi.useFakeTimers();

            const { executor, pipes } = createMockExecutor();
            const { bus, emits } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo'] })],
            });

            await svc.start('alpha');
            expect(svc.get('alpha')).toBeDefined();

            // Simulate natural exit
            pipes[0]?.resolveExit(0);
            await Promise.resolve();
            await Promise.resolve();

            expect(svc.get('alpha')?.status).toBe('exited');
            expect(emits.some((e) => e.event === 'process.exited')).toBe(true);

            // Entry still present before cleanup delay
            expect(svc.get('alpha')).toBeDefined();

            vi.advanceTimersByTime(60_000);

            // Entry removed after cleanup
            expect(svc.get('alpha')).toBeUndefined();

            vi.useRealTimers();
        });

        test('does not remove re-started entry during cleanup window', async () => {
            vi.useFakeTimers();

            const { executor, pipes } = createMockExecutor();
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo'] })],
            });

            await svc.start('alpha');
            pipes[0]?.resolveExit(0);
            await Promise.resolve();
            await Promise.resolve();

            // Re-start while cleanup timer is pending
            await svc.start('alpha');

            vi.advanceTimersByTime(60_000);

            // New entry survives — cleanup checked entry identity
            expect(svc.get('alpha')).toBeDefined();
            expect(svc.get('alpha')?.status).toBe('running');

            vi.useRealTimers();
        });
    });

    describe('stop with timeout', () => {
        test('sends SIGKILL when SIGTERM does not cause exit within timeout', async () => {
            vi.useFakeTimers();

            const killCalls: string[] = [];
            const { promise: exited, resolve: resolveExit } = Promise.withResolvers<number | null>();
            const proc = {
                pid: 30000,
                stdout: null,
                stderr: null,
                exited,
                writeStdin: () => {},
                endStdin: () => {},
                kill: (signal?: string) => {
                    killCalls.push(signal ?? 'default');
                    if (signal === 'SIGKILL') resolveExit(null);
                },
            } as unknown as PipeProcess;
            const executor = { runStreaming: (): PipeProcess => proc } as unknown as ProcessExecutor;
            const { bus, emits } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo'] })],
            });

            await svc.start('alpha');

            const stopPromise = svc.stop('alpha');
            vi.advanceTimersByTime(3000);
            await stopPromise;

            expect(killCalls).toContain('SIGTERM');
            expect(killCalls).toContain('SIGKILL');
            expect(svc.get('alpha')?.status).toBe('stopped');
            expect(emits.some((e) => e.event === 'process.stopped')).toBe(true);

            vi.useRealTimers();
        });
    });

    describe('writeStdin', () => {
        test('forwards a line with a trailing newline to the running process stdin', async () => {
            const { executor, pipes } = createMockExecutor();
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo'] })],
            });

            await svc.start('alpha');
            svc.writeStdin('alpha', 'hello agent');

            expect(pipes[0]?.stdinWrites).toEqual(['hello agent\n']);
        });

        test('throws when the agent id is unknown (not running)', async () => {
            const { executor } = createMockExecutor();
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha' })],
            });

            expect(() => svc.writeStdin('ghost', 'hi')).toThrow('Agent "ghost" is not running');
        });

        test('throws when the agent is no longer running (stopped)', async () => {
            const { executor, pipes } = createMockExecutor();
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo'] })],
            });

            await svc.start('alpha');
            await svc.stop('alpha'); // status → 'stopped'
            expect(() => svc.writeStdin('alpha', 'hi')).toThrow('Agent "alpha" is not running');
            // Must not have written anything during the rejected call.
            expect(pipes[0]?.stdinWrites).toEqual([]);
        });
    });

    describe('restart backoff', () => {
        test('restarts the agent after the backoff delay on an abnormal exit', async () => {
            vi.useFakeTimers();

            const { executor, pipes } = createMockExecutor();
            const { bus, emits } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'alpha', command: ['echo'] })],
            });

            await svc.start('alpha');
            expect(pipes).toHaveLength(1);

            // Abnormal exit (non-zero) triggers the restart-backoff path (R7).
            pipes[0]?.resolveExit(1);
            await Promise.resolve();
            await Promise.resolve();

            // Marked errored, but not yet restarted — the backoff timer is pending.
            expect(svc.get('alpha')?.status).toBe('errored');
            expect(emits.some((e) => e.event === 'process.exited')).toBe(true);

            // First backoff slot is 1000ms (RESTART_BACKOFF_SCHEDULE[0]); before it
            // elapses, no restart has happened.
            vi.advanceTimersByTime(999);
            expect(pipes).toHaveLength(1);

            // Elapsing the backoff fires the restart setTimeout callback, which
            // calls start() (async — awaits loadSpecs). Flush microtasks so the
            // restart completes and the new entry is recorded.
            vi.advanceTimersByTime(1);
            for (let i = 0; i < 6; i++) await Promise.resolve();

            expect(pipes).toHaveLength(2);
            expect(svc.get('alpha')?.status).toBe('running');
            expect(svc.get('alpha')?.pid).toBe(10_001);
            // A second process.spawned event confirms the restart actually ran.
            const spawned = emits.filter((e) => e.event === 'process.spawned');
            expect(spawned).toHaveLength(2);

            vi.useRealTimers();
        });
    });

    describe('start (caller env — ADR-057 wave 1 R3)', () => {
        test('injects SPUR_SPEC_ID and SPUR_RUN_ID into the spawned process env', async () => {
            const { executor, calls } = createMockExecutor();
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'reviewer', command: ['echo'] })],
            });

            await svc.start('reviewer');

            const env = calls[0]?.env as Record<string, string> | undefined;
            expect(env).toBeDefined();
            expect(env?.SPUR_SPEC_ID).toBe('reviewer');
            expect(env?.SPUR_RUN_ID).toBeTruthy();
            // UUID v4 shape
            expect(env?.SPUR_RUN_ID).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
        });

        test('0860 R4: never injects a retired spec-grouping env, whatever the tags say', async () => {
            const { executor, calls } = createMockExecutor();
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'reviewer', command: ['echo'], tags: ['group:red-squad'] })],
            });

            await svc.start('reviewer');
            const env = calls[0]?.env as Record<string, string>;
            expect(Object.keys(env).filter((k) => k.includes('TEAM'))).toEqual([]);
        });

        test('passes SPUR_SERVE_URL from constructor', async () => {
            const { executor, calls } = createMockExecutor();
            const { bus } = createMockBus();
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: '/tmp',
                agentSpecs: [makeSpec({ id: 'reviewer', command: ['echo'] })],
                serveUrl: 'http://localhost:8787',
            });

            await svc.start('reviewer');
            const env = calls[0]?.env as Record<string, string>;
            expect(env.SPUR_SERVE_URL).toBe('http://localhost:8787');
        });

        test('falls back to SPUR_SERVE_URL env when constructor omits it', async () => {
            const prev = getEnvVar('SPUR_SERVE_URL');
            setEnvVar('SPUR_SERVE_URL', 'http://from-env:9999');
            try {
                const { executor, calls } = createMockExecutor();
                const { bus } = createMockBus();
                const svc = new SupervisorService({
                    processExecutor: executor,
                    eventBus: bus,
                    configDir: '/tmp',
                    agentSpecs: [makeSpec({ id: 'reviewer', command: ['echo'] })],
                });

                await svc.start('reviewer');
                const env = calls[0]?.env as Record<string, string>;
                expect(env.SPUR_SERVE_URL).toBe('http://from-env:9999');
            } finally {
                if (prev === undefined) removeEnvVar('SPUR_SERVE_URL');
                else setEnvVar('SPUR_SERVE_URL', prev);
            }
        });
    });
});

test('managed fleet launch validates the spec workspace and config storage before spawning', async () => {
    const { executor, calls } = createMockExecutor();
    const { bus } = createMockBus();
    const service = new SupervisorService({
        processExecutor: executor,
        eventBus: bus,
        configDir: '/tmp/foreign-project/.spur/agents',
        agentSpecs: [makeSpec({ workspace: process.cwd(), tags: ['fleet:generated'] })],
    });
    await expect(service.start('test-agent')).rejects.toThrow('Ground-truth mismatch');
    expect(calls).toHaveLength(0);
});

test('a valid managed fleet spec always starts the fenced loop wrapper', async () => {
    const { executor, calls } = createMockExecutor();
    const { bus } = createMockBus();
    const service = new SupervisorService({
        processExecutor: executor,
        eventBus: bus,
        configDir: `${process.cwd()}/.spur/agents`,
        agentSpecs: [
            makeSpec({ workspace: process.cwd(), tags: ['fleet:generated'], config: { command: ['pi', 'unfenced'] } }),
        ],
    });
    await service.start('test-agent');
    expect(calls[0]?.args).toContain('loop');
    expect(calls[0]?.args).not.toContain('unfenced');
    await service.stopAll();
});

describe('K46 1519 — fingerprint identity and persisted supervisor ledger', () => {
    function fakeReader(map: Record<number, ProcessIdentity | null>): ProcessIdentityReader {
        return { read: async (pid) => map[pid] ?? null };
    }

    test('AC2: start() records member fingerprint + owner and stop() removes it', async () => {
        const projectDir = mkdtempSync(join(tmpdir(), 'sup-ledger-'));
        try {
            const { executor } = createMockExecutor();
            const { bus } = createMockBus();
            const reader = fakeReader({
                10000: { pid: 10000, startedAt: 'Wed Dec  3 10:00:00 2026', executable: 'bun', parentPid: process.pid },
                [process.pid]: {
                    pid: process.pid,
                    startedAt: 'Wed Dec  3 09:59:00 2026',
                    executable: 'bun',
                    parentPid: 1,
                },
            });
            const service = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: join(projectDir, '.spur', 'agents'),
                agentSpecs: [makeSpec({ workspace: projectDir })],
                identityReader: reader,
            });
            await service.start('test-agent');
            const ledgerPath = join(projectDir, '.spur', 'run', 'supervised.json');
            const entries = await readSupervisorLedger(ledgerPath);
            expect(entries).toHaveLength(1);
            expect(entries[0]).toMatchObject({
                kind: 'member',
                id: 'test-agent',
                pid: 10000,
                startedAt: 'Wed Dec  3 10:00:00 2026',
                ownerPid: process.pid,
                ownerStartedAt: 'Wed Dec  3 09:59:00 2026',
                startedBy: 'supervisor',
            });
            await service.stop('test-agent');
            await service.orphanedEntries();
            expect(await readSupervisorLedger(ledgerPath)).toHaveLength(0);
        } finally {
            rmSync(projectDir, { recursive: true, force: true });
        }
    });

    test('AC3: classifies live-self + dead-owner member as orphaned, prunes PID-reused/dead entries, and handles corrupt ledger', async () => {
        const projectDir = mkdtempSync(join(tmpdir(), 'sup-orphan-'));
        const ledgerPath = join(projectDir, '.spur', 'run', 'supervised.json');
        try {
            const seed: SupervisedEntry[] = [
                {
                    kind: 'member',
                    id: 'orphan-member',
                    pid: 2001,
                    startedAt: 'Wed Dec  3 10:00:00 2026',
                    ownerPid: 9999,
                    ownerStartedAt: 'Wed Dec  3 09:00:00 2026',
                    startedBy: 'supervisor',
                },
                {
                    kind: 'member',
                    id: 'reused-pid',
                    pid: 2002,
                    startedAt: 'Wed Dec  3 08:00:00 2026',
                    ownerPid: 9999,
                    ownerStartedAt: 'Wed Dec  3 09:00:00 2026',
                    startedBy: 'supervisor',
                },
                {
                    kind: 'project-server',
                    id: 'cli-server',
                    pid: 2003,
                    startedAt: 'Wed Dec  3 10:05:00 2026',
                    ownerPid: null,
                    ownerStartedAt: null,
                    startedBy: 'projects-start',
                },
                {
                    kind: 'project-server',
                    id: 'serve-server',
                    pid: 2004,
                    startedAt: 'Wed Dec  3 10:06:00 2026',
                    ownerPid: 9999,
                    ownerStartedAt: 'Wed Dec  3 09:00:00 2026',
                    startedBy: 'serve',
                },
            ];
            await writeSupervisorLedger(ledgerPath, seed);
            const { executor } = createMockExecutor();
            const { bus } = createMockBus();
            const reader = fakeReader({
                2001: { pid: 2001, startedAt: 'Wed Dec  3 10:00:00 2026', executable: 'bun', parentPid: 1 },
                2002: { pid: 2002, startedAt: 'Wed Dec  3 11:00:00 2026', executable: 'other', parentPid: 1 },
                2003: { pid: 2003, startedAt: 'Wed Dec  3 10:05:00 2026', executable: 'bun', parentPid: 1 },
                2004: { pid: 2004, startedAt: 'Wed Dec  3 10:06:00 2026', executable: 'bun', parentPid: 1 },
                9999: null,
            });
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: join(projectDir, '.spur', 'agents'),
                identityReader: reader,
                isRegisteredHolder: async (id) => id === 'cli-server',
            });
            const orphans = await svc.orphanedEntries();
            expect(orphans.map((o) => o.id).sort()).toEqual(['orphan-member', 'serve-server']);
            // Dead/reused-pid entry (2002) was pruned from disk; cli-server (null owner, registered) survived.
            expect((await readSupervisorLedger(ledgerPath)).map((e) => e.id).sort()).toEqual([
                'cli-server',
                'orphan-member',
                'serve-server',
            ]);

            // Corrupt ledger reads as empty with one warning.
            mkdirSync(join(projectDir, '.spur', 'run'), { recursive: true });
            writeFileSync(ledgerPath, '{corrupt-json', 'utf8');
            const warnings: string[] = [];
            const svc2 = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: join(projectDir, '.spur', 'agents'),
                identityReader: reader,
                warn: (m) => warnings.push(m),
            });
            expect(await svc2.orphanedEntries()).toEqual([]);
            expect(warnings).toHaveLength(1);
        } finally {
            rmSync(projectDir, { recursive: true, force: true });
        }
    });

    test('1520: supervised() includes gateway row on darwin and omits it cleanly when absent or non-darwin', async () => {
        const projectDir = mkdtempSync(join(tmpdir(), 'spur-supervised-gateway-'));
        try {
            const ledgerPath = join(projectDir, '.spur', 'run', 'supervised.json');
            await writeSupervisorLedger(ledgerPath, [
                {
                    kind: 'member',
                    id: 'worker-1',
                    pid: process.pid,
                    startedAt: 'Wed Dec  3 10:00:00 2026',
                    ownerPid: null,
                    ownerStartedAt: null,
                    startedBy: 'supervisor',
                },
            ]);

            const { executor } = createMockExecutor();
            const { bus } = createMockBus();
            const selfIdentity = {
                pid: process.pid,
                startedAt: 'Wed Dec  3 10:00:00 2026',
                executable: 'bun',
                parentPid: 1,
            };
            const svc = new SupervisorService({
                processExecutor: executor,
                eventBus: bus,
                configDir: join(projectDir, '.spur', 'agents'),
                identityReader: { read: async (pid) => (pid === process.pid ? selfIdentity : null) },
            });

            const launchctlCalls: string[][] = [];
            const makeGatewayDeps = (platform: NodeJS.Platform, throwExec = false): GatewayDaemonDeps => ({
                platform,
                uid: 501,
                home: projectDir,
                path: '/usr/bin:/bin',
                spurArgv: [process.execPath],
                port: 3000,
                exec: {
                    run: async ({ args }: { args: string[] }) => {
                        launchctlCalls.push(args);
                        if (throwExec) throw new Error('ENOENT: launchctl not found');
                        return {
                            exitCode: 0,
                            stdout: 'state = running\npid = 4242\nlast exit code = 0\n',
                            stderr: '',
                        };
                    },
                } as unknown as ProcessExecutor,
                fs: {
                    exists: async () => true,
                    readFile: async () => '',
                    writeFile: async () => {},
                    rename: async () => {},
                    ensureDir: async () => {},
                    deleteFile: async () => {},
                } as unknown as GatewayDaemonDeps['fs'],
                probeGateway: async () => 'gateway',
                fetchHealth: (() =>
                    Promise.resolve(
                        new Response(JSON.stringify({ ok: true }), { status: 200 }),
                    )) as unknown as typeof fetch,
            });

            const darwinRows = await svc.supervised(makeGatewayDeps('darwin'));
            expect(darwinRows).toHaveLength(2);
            expect(darwinRows[0]).toMatchObject({ kind: 'member', id: 'worker-1' });
            expect(darwinRows[1]).toEqual({
                kind: 'gateway',
                id: GATEWAY_LABEL,
                pid: 4242,
                state: 'running',
                installed: true,
                loaded: true,
            });
            // Read-only: only `launchctl print` was invoked, never bootstrap/bootout.
            expect(launchctlCalls.every((args) => args[0] === 'print')).toBe(true);
            // GET /api/processes surface (`list()`) remains unaffected.
            expect(svc.list()).toEqual([]);

            // Non-darwin omits gateway row without error
            const linuxRows = await svc.supervised(makeGatewayDeps('linux'));
            expect(linuxRows).toHaveLength(1);
            expect(linuxRows[0]).toMatchObject({ kind: 'member', id: 'worker-1' });

            // Missing launchctl binary omits gateway row without error
            const missingLaunchctlRows = await svc.supervised(makeGatewayDeps('darwin', true));
            expect(missingLaunchctlRows).toHaveLength(1);
        } finally {
            rmSync(projectDir, { recursive: true, force: true });
        }
    });
});
