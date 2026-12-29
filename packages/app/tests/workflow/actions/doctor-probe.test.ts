import { describe, expect, mock, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentConfigSchema } from '@gobing-ai/spur-config';
import type { DoctorRunner } from '@gobing-ai/ts-ai-runner';
import { createNodeFileSystem, type ProcessExecutor, type ProcessResult } from '@gobing-ai/ts-runtime';
import { AgentResolver } from '../../../src/services/agent-resolver';
import type { AgentService } from '../../../src/services/agent-service';
import { DoctorProbeActionRunner } from '../../../src/workflow/actions/doctor-probe';
import type { FleetDispatchDeps } from '../../../src/workflow/fleet-dispatch';

function stubExecutor(handler: (opts: { command: string; args: string[] }) => Partial<ProcessResult>): {
    executor: ProcessExecutor;
    calls: Array<{ command: string; args: string[] }>;
} {
    const calls: Array<{ command: string; args: string[] }> = [];
    const executor = {
        run: async (opts: { command: string; args: string[] }): Promise<ProcessResult> => {
            calls.push({ command: opts.command, args: opts.args });
            const partial = handler(opts);
            return {
                command: opts.command,
                args: opts.args,
                exitCode: 0,
                stdout: '',
                stderr: '',
                durationMs: 0,
                ...partial,
            };
        },
    };
    // Structural test double for the ProcessExecutor port — the concrete NodeProcessExecutor
    // cannot be injected with canned output, so a minimal run() stub stands in.
    return { executor: executor as unknown as ProcessExecutor, calls };
}

const okRow = (agent: string, usable = true) =>
    JSON.stringify({ agents: [{ name: agent, agent, usable, modelStatus: { status: 'ok', detail: '' } }] });

describe('DoctorProbeActionRunner', () => {
    test('writes PASS to resultFile when the executor row is usable (soft probe returns ok)', async () => {
        const workdir = join(tmpdir(), `doctor-${crypto.randomUUID()}`);
        const fs = createNodeFileSystem(workdir);
        const { executor } = stubExecutor(() => ({ stdout: okRow('omp') }));
        const runner = new DoctorProbeActionRunner(executor, fs);
        const res = await runner.execute(
            { resultFile: '.spur/run/precheck-doctor.status', spurBin: 'spur', agent: 'omp' },
            { runId: 'r1', stateOrNodeId: 'precheck', workdir, vars: {}, env: {} },
        );
        expect(res.ok).toBe(true);
        expect((res.data as { status: string }).status).toBe('PASS');
        expect((await fs.readFile(join(workdir, '.spur/run/precheck-doctor.status'))).trim()).toBe('PASS');
    });

    test('writes FAIL on a usable:false doctor row even though the command exited 0 (B4/0682 R4)', async () => {
        const workdir = join(tmpdir(), `doctor-${crypto.randomUUID()}`);
        const fs = createNodeFileSystem(workdir);
        // Without the usable read (R4), removing the auth gate would let a missing
        // tier-2 executor silently PASS here — renderDoctor exits non-zero only
        // for !usable && tier===1.
        const { executor } = stubExecutor(() => ({ stdout: okRow('claude', false) }));
        const runner = new DoctorProbeActionRunner(executor, fs);
        const res = await runner.execute(
            { resultFile: '.spur/run/precheck-doctor.status', spurBin: 'spur', agent: 'claude' },
            { runId: 'r1', stateOrNodeId: 'precheck', workdir, vars: {}, env: {} },
        );
        expect(res.ok).toBe(true); // soft probe still succeeds
        expect((res.data as { status: string }).status).toBe('FAIL');
        const output = (res.data as { output: string[] }).output.join('\n');
        expect(output).toContain('precheck: claude usable=false');
        expect(output).toContain('precheck: FAIL - executor claude is not usable per doctor');
        expect((await fs.readFile(join(workdir, '.spur/run/precheck-doctor.status'))).trim()).toBe('FAIL');
    });

    test('probes both executors with a divergence line when implementAgent differs', async () => {
        const workdir = join(tmpdir(), `doctor-${crypto.randomUUID()}`);
        const fs = createNodeFileSystem(workdir);
        const { executor, calls } = stubExecutor(() => ({ stdout: okRow('x') }));
        const runner = new DoctorProbeActionRunner(executor, fs);
        const res = await runner.execute(
            {
                resultFile: '.spur/run/precheck-doctor.status',
                spurBin: 'spur',
                agent: 'claude',
                implementAgent: 'omp',
            },
            { runId: 'r1', stateOrNodeId: 'precheck', workdir, vars: {}, env: {} },
        );
        expect(res.ok).toBe(true);
        expect(calls.length).toBe(2);
        expect(calls[0]?.args).toContain('claude');
        expect(calls[1]?.args).toContain('omp');
        const output = (res.data as { output: string[] }).output.join('\n');
        expect(output).toContain('(executors diverge)');
    });

    test('probes a single executor when implementAgent equals agent', async () => {
        const workdir = join(tmpdir(), `doctor-${crypto.randomUUID()}`);
        const fs = createNodeFileSystem(workdir);
        const { executor, calls } = stubExecutor(() => ({ stdout: okRow('omp') }));
        const runner = new DoctorProbeActionRunner(executor, fs);
        const res = await runner.execute(
            {
                resultFile: '.spur/run/precheck-doctor.status',
                spurBin: 'spur',
                agent: 'omp',
                implementAgent: 'omp',
            },
            { runId: 'r1', stateOrNodeId: 'precheck', workdir, vars: {}, env: {} },
        );
        expect(res.ok).toBe(true);
        expect(calls.length).toBe(1);
        expect((res.data as { output: string[] }).output.join('\n')).not.toContain('(executors diverge)');
    });

    test('resolves reserved headless selectors through the declared role once', async () => {
        for (const requestedAgent of ['inline', 'auto']) {
            const workdir = join(tmpdir(), `doctor-${crypto.randomUUID()}`);
            const fs = createNodeFileSystem(workdir);
            const { executor, calls } = stubExecutor(() => ({ stdout: okRow('claude') }));
            const runner = new DoctorProbeActionRunner(executor, fs);
            const res = await runner.execute(
                {
                    resultFile: '.spur/run/precheck-doctor.status',
                    spurBin: 'spur',
                    agent: requestedAgent,
                    role: 'planner',
                    resolvedAgentVar: 'planningAgent',
                },
                { runId: 'r1', stateOrNodeId: 'precheck', workdir, vars: {}, env: {} },
            );

            expect(res.ok).toBe(true);
            expect(calls).toHaveLength(1);
            expect(calls[0]?.args).toEqual(['agent', 'doctor', 'planner', '--json']);
            expect(res.setVars).toEqual({
                routingActive: 'false',
                designApprove: 'false',
                planningAgent: 'claude',
            });
        }
    });

    test('reserved headless selectors fail before launch when no role is declared', async () => {
        const { executor, calls } = stubExecutor(() => ({ stdout: okRow('claude') }));
        const runner = new DoctorProbeActionRunner(executor);
        const res = await runner.execute(
            { resultFile: '.spur/run/precheck-doctor.status', agent: 'auto' },
            { runId: 'r1', stateOrNodeId: 'precheck', workdir: process.cwd(), vars: {}, env: {} },
        );

        expect(res.ok).toBe(false);
        expect(res.error).toContain('require a declared role');
        expect(calls).toHaveLength(0);
    });

    test('writes FAIL when the doctor process exits non-zero', async () => {
        const workdir = join(tmpdir(), `doctor-${crypto.randomUUID()}`);
        const fs = createNodeFileSystem(workdir);
        const { executor } = stubExecutor(() => ({ exitCode: 2, stderr: 'spur: agent doctor failed' }));
        const runner = new DoctorProbeActionRunner(executor, fs);
        const res = await runner.execute(
            { resultFile: '.spur/run/precheck-doctor.status', spurBin: 'spur', agent: 'claude' },
            { runId: 'r1', stateOrNodeId: 'precheck', workdir, vars: {}, env: {} },
        );
        expect(res.ok).toBe(true);
        expect((res.data as { status: string }).status).toBe('FAIL');
        expect((res.data as { output: string[] }).output.join('\n')).toContain(
            'FAIL - doctor exited non-zero for claude',
        );
    });

    test('rejects resultFile outside .spur/run/', async () => {
        const runner = new DoctorProbeActionRunner();
        const res = await runner.execute(
            { resultFile: 'outside.status', spurBin: 'spur', agent: 'omp' },
            { runId: 'r1', stateOrNodeId: 'precheck', workdir: process.cwd(), vars: {}, env: {} },
        );
        expect(res.ok).toBe(false);
        expect(res.error).toContain('must resolve beneath .spur/run/');
    });

    test('rejects sibling directories that merely prefix .spur/run/ (boundary compare)', async () => {
        const runner = new DoctorProbeActionRunner();
        const workdir = join(tmpdir(), `doctor-${crypto.randomUUID()}`);
        for (const bad of ['.spur/run-evil/precheck.status', '.spur/run2/precheck.status']) {
            const res = await runner.execute(
                { resultFile: bad, spurBin: 'spur', agent: 'omp' },
                { runId: 'r1', stateOrNodeId: 'precheck', workdir, vars: {}, env: {} },
            );
            expect(res.ok).toBe(false);
            expect(res.error).toContain('must resolve beneath .spur/run/');
        }
    });

    test('splits a multi-token spurBin launch string into argv without a shell', async () => {
        const workdir = join(tmpdir(), `doctor-${crypto.randomUUID()}`);
        const fs = createNodeFileSystem(workdir);
        const { executor, calls } = stubExecutor(() => ({ stdout: okRow('omp') }));
        const runner = new DoctorProbeActionRunner(executor, fs);
        const res = await runner.execute(
            {
                resultFile: '.spur/run/precheck-doctor.status',
                spurBin: '/usr/bin/bun /repo/apps/cli/src/index.ts',
                agent: 'omp',
            },
            { runId: 'r1', stateOrNodeId: 'precheck', workdir, vars: {}, env: {} },
        );
        expect(res.ok).toBe(true);
        expect(calls[0]?.command).toBe('/usr/bin/bun');
        expect(calls[0]?.args).toEqual(['/repo/apps/cli/src/index.ts', 'agent', 'doctor', 'omp', '--json']);
    });

    test('rejects a spurBin carrying shell metacharacters', async () => {
        const runner = new DoctorProbeActionRunner();
        const res = await runner.execute(
            { resultFile: '.spur/run/x.status', spurBin: 'spur && rm -rf /', agent: 'omp' },
            { runId: 'r1', stateOrNodeId: 'precheck', workdir: process.cwd(), vars: {}, env: {} },
        );
        expect(res.ok).toBe(false);
        expect(res.error).toContain('shell metacharacters');
    });

    // D66 1250 R1: the entry check is executor-typed — a known executor decides readiness and
    // no subprocess doctor runs. The `roles` map is present because idea-pipeline's start state
    // declares it; the executor branch must short-circuit before the role-pin walk.
    const executorOptions = {
        resultFile: '.spur/run/precheck-doctor.status',
        spurBin: 'spur',
        agent: 'auto',
        role: 'planner',
        resolvedAgentVar: 'planningAgent',
        roles: { planner: 'auto' },
    };

    test('executor=host writes PASS without probing', async () => {
        const workdir = join(tmpdir(), `doctor-${crypto.randomUUID()}`);
        const fs = createNodeFileSystem(workdir);
        const { executor, calls } = stubExecutor(() => ({ stdout: okRow('claude') }));
        const runner = new DoctorProbeActionRunner(executor, fs);
        const res = await runner.execute(executorOptions, {
            runId: 'r1',
            stateOrNodeId: 'start',
            workdir,
            vars: { executor: 'host' },
            env: {},
        });
        expect(res.ok).toBe(true);
        expect(calls).toHaveLength(0);
        expect((res.data as { status: string }).status).toBe('PASS');
        expect((res.data as { output: string[] }).output.join('\n')).toContain(
            'precheck: executor=host — subprocess doctor skipped',
        );
        expect((await fs.readFile(join(workdir, '.spur/run/precheck-doctor.status'))).trim()).toBe('PASS');
    });

    test('executor=fleet writes PASS without probing when fleet dispatch is wired', async () => {
        const workdir = join(tmpdir(), `doctor-${crypto.randomUUID()}`);
        const fs = createNodeFileSystem(workdir);
        const { executor, calls } = stubExecutor(() => ({ stdout: okRow('claude') }));
        // Only wiring presence is read here, so a structural stand-in is the whole dependency.
        const fleetDeps = { fleet: {}, dispatcher: {}, now: () => 0 } as unknown as FleetDispatchDeps;
        const runner = new DoctorProbeActionRunner(executor, fs, undefined, undefined, fleetDeps);
        const res = await runner.execute(executorOptions, {
            runId: 'r1',
            stateOrNodeId: 'start',
            workdir,
            vars: { executor: 'fleet' },
            env: {},
        });
        expect(res.ok).toBe(true);
        expect(calls).toHaveLength(0);
        expect((res.data as { status: string }).status).toBe('PASS');
        expect((await fs.readFile(join(workdir, '.spur/run/precheck-doctor.status'))).trim()).toBe('PASS');
    });

    test('executor=fleet writes FAIL naming the executor when no fleet dispatch is wired', async () => {
        const workdir = join(tmpdir(), `doctor-${crypto.randomUUID()}`);
        const fs = createNodeFileSystem(workdir);
        const { executor, calls } = stubExecutor(() => ({ stdout: okRow('claude') }));
        const runner = new DoctorProbeActionRunner(executor, fs);
        const res = await runner.execute(executorOptions, {
            runId: 'r1',
            stateOrNodeId: 'start',
            workdir,
            vars: { executor: 'fleet' },
            env: {},
        });
        expect(res.ok).toBe(true); // soft probe: the guard routes on the token
        expect(calls).toHaveLength(0);
        expect((res.data as { status: string }).status).toBe('FAIL');
        expect((res.data as { output: string[] }).output.join('\n')).toContain('executor fleet');
        expect(await fs.readFile(join(workdir, '.spur/run/precheck-doctor.status'))).toContain('executor fleet');
    });

    test('an empty executor still probes (the tier ladder resolves the subprocess)', async () => {
        const workdir = join(tmpdir(), `doctor-${crypto.randomUUID()}`);
        const fs = createNodeFileSystem(workdir);
        const { executor, calls } = stubExecutor(() => ({ stdout: okRow('claude') }));
        const runner = new DoctorProbeActionRunner(executor, fs);
        // Single-probe path (no `roles`): the pin walk resolves in-process through agentService,
        // so the subprocess doctor this case is about only shows up here.
        const { roles: _roles, ...singleProbe } = executorOptions;
        const res = await runner.execute(singleProbe, {
            runId: 'r1',
            stateOrNodeId: 'start',
            workdir,
            vars: { executor: '' },
            env: {},
        });
        expect(res.ok).toBe(true);
        expect(calls).toHaveLength(1);
        expect(calls[0]?.args).toEqual(['agent', 'doctor', 'planner', '--json']);
    });

    test('unparseable doctor output defaults usable=true and does not fail the run (soft probe)', async () => {
        const workdir = join(tmpdir(), `doctor-${crypto.randomUUID()}`);
        const fs = createNodeFileSystem(workdir);
        const { executor } = stubExecutor(() => ({ stdout: 'not json' }));
        const runner = new DoctorProbeActionRunner(executor, fs);
        const res = await runner.execute(
            { resultFile: '.spur/run/precheck-doctor.status', spurBin: 'spur', agent: 'claude' },
            { runId: 'r1', stateOrNodeId: 'precheck', workdir, vars: {}, env: {} },
        );
        expect(res.ok).toBe(true);
        expect((res.data as { status: string }).status).toBe('PASS');
        expect((res.data as { output: string[] }).output.join('\n')).toContain('usable=true');
    });
});

describe('DoctorProbeActionRunner role pins under agent.routing (1736 R5)', () => {
    function routingResolver(workdir: string): AgentResolver {
        const routing = AgentConfigSchema.parse({ routing: {} }).routing;
        const resolver = new AgentResolver({
            cwd: workdir,
            env: {},
            output: { write: () => {}, error: () => {} },
            roles: new Map([
                ['coder', { tier: 'standard', stages: ['implement'] }],
                ['reviewer', { tier: 'standard', stages: ['review'] }],
            ]),
            agentConfig: {
                routing,
                executors: [
                    { name: 'pi-standard', agent: 'pi', tier: 'standard', disabled: false },
                    { name: 'pi-capable-2', agent: 'pi', tier: 'capable-2', disabled: false },
                    { name: 'pi-capable-3', agent: 'pi', tier: 'capable-3', disabled: false },
                ],
            },
        });
        return resolver;
    }

    test('coder pins at the complexity-routed tier; reviewer is left for its first dispatch (1738)', async () => {
        const workdir = join(tmpdir(), `doctor-${crypto.randomUUID()}`);
        const fs = createNodeFileSystem(workdir);
        const resolver = routingResolver(workdir);
        const agentService = {
            routingPolicy: async () => AgentConfigSchema.parse({ routing: {} }).routing,
            resolve: async (flags: Record<string, string | boolean>) => {
                const doctor = {
                    runOne: mock(async (agent: string) => ({
                        agent,
                        installed: true,
                        version: '1',
                        authenticated: 'authenticated',
                        usable: true,
                        tier: 1,
                        channels: [],
                        error: null,
                    })),
                } as unknown as DoctorRunner;
                return resolver.resolveAgent(flags, doctor);
            },
        } as unknown as AgentService;
        const { executor } = stubExecutor(() => ({ stdout: okRow('pi') }));
        const runner = new DoctorProbeActionRunner(executor, fs, undefined, agentService);
        const res = await runner.execute(
            {
                resultFile: '.spur/run/precheck-roles.status',
                spurBin: 'spur',
                agent: 'auto',
                roles: { coder: 'auto', reviewer: 'auto' },
            },
            {
                runId: 'r1',
                stateOrNodeId: 'precheck',
                workdir,
                vars: { taskPriority: 'P1', taskComplexity: 'complex' },
                env: {},
            },
        );
        expect(res.ok).toBe(true);
        const setVars = ((res as { setVars?: Record<string, string> }).setVars ?? {}) as Record<string, string>;
        expect(JSON.parse(setVars['__executor.coder'] as string).name).toBe('pi-capable-2');
        // 1738: with routing active the reviewer is elected at its first dispatch, once the
        // run's actual coders are known — precheck must not pin it.
        expect(setVars['__executor.reviewer']).toBeUndefined();
    });
});
