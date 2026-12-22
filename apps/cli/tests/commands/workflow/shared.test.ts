/**
 * Unit tests for the helpers `spur workflow` verbs share
 * (apps/cli/src/commands/workflow/shared.ts). Verb behaviour is covered end-to-end by the
 * sibling `<verb>.test.ts` files.
 */
import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkflowAppService, type WorkflowObservabilityBus } from '@gobing-ai/spur-app';
import { getEnvVar, setEnvVar, spurConfigSchema } from '@gobing-ai/spur-config';
import { EventBus } from '@gobing-ai/ts-infra';
import { NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import {
    agentCapabilityOptions,
    asyncRegisterTimeoutMs,
    buildWindowsAsyncWorkflowLaunch,
    makeEscalationPacketSink,
    makeWorkflowService,
    resolveWorkflowPaths,
    shQuote,
    spawnAsyncWorkflowWorker,
    takeAsyncWorkerEnv,
    withCloseSummary,
    workflowPlanArtifactPath,
} from '../../../src/commands/workflow/shared';
import { type CliContext, createCliContext } from '../../../src/context';
import { resolveSpurArgv } from '../../../src/workflow/resolve-spur-bin';
import { createCapturedOutput } from '../../helpers';

const roots: string[] = [];
afterEach(async () => {
    for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function context(): Promise<CliContext> {
    const root = await mkdtemp(join(tmpdir(), 'spur-workflow-shared-'));
    roots.push(root);
    return createCliContext({ cwd: root, output: createCapturedOutput(), dbUrl: ':memory:' });
}

describe('shQuote', () => {
    test('single-quotes a value and escapes embedded single quotes', () => {
        expect(shQuote('plain')).toBe(`'plain'`);
        expect(shQuote(`it's`)).toBe(`'it'\\''s'`);
    });
});

describe('Windows async workflow argv (1272)', () => {
    test('keeps shell metacharacters and JSON quotes in env data and starts without inherited pipes', () => {
        const launch = buildWindowsAsyncWorkflowLaunch([
            'C:\\Program Files\\spur.exe',
            'workflow',
            'run',
            'C:\\work %PATH%!name!\\',
            '--vars',
            '{"answer":"a b","path":"C:\\\\work"}',
            '',
        ]);
        expect(launch.command).toBe('powershell.exe');
        expect(launch.args.at(-1)).toContain('Start-Process');
        expect(launch.args.at(-1)).toContain('-WindowStyle Hidden');
        expect(launch.args.at(-1)).not.toContain('-NoNewWindow');
        expect(launch.args.join(' ')).not.toContain('%PATH%');
        expect(launch.args.join(' ')).not.toContain('{"answer"');
        expect(launch.env.SPUR_WORKFLOW_COMMAND).toBe('C:\\Program Files\\spur.exe');
        expect(launch.env.SPUR_WORKFLOW_ARGS).toBe(
            '"workflow" "run" "C:\\work %PATH%!name!\\\\" "--vars" "{\\"answer\\":\\"a b\\",\\"path\\":\\"C:\\\\work\\"}" ""',
        );
    });

    test('refuses batch expansion and malformed executable/argv', () => {
        expect(() => buildWindowsAsyncWorkflowLaunch([])).toThrow(/non-empty executable/);
        expect(() => buildWindowsAsyncWorkflowLaunch(['spur.cmd'])).toThrow(/batch launcher/);
        expect(() => buildWindowsAsyncWorkflowLaunch(['spur.exe', 'x\0y'])).toThrow(/NUL-free/);
    });

    test('source runtime and entry paths stay distinct argv elements through worker dispatch', async () => {
        if (process.platform !== 'win32') return;
        const invocation = resolveSpurArgv({
            execPath: 'C:/Program Files/bun.exe',
            mainModule: 'C:/workspace with spaces/spur.js',
        });
        const run = spyOn(NodeProcessExecutor.prototype, 'run').mockResolvedValue({ exitCode: 0 } as never);
        try {
            await spawnAsyncWorkflowWorker(invocation, ['workflow', 'continue', 'run-1', '--yes'], {
                SPUR_EXPECTED_DEFINITION_DIGEST: 'sha256:worker-definition',
            });
            const launch = run.mock.calls[0]?.[0];
            expect(launch?.env?.SPUR_ASYNC_WORKER).toBe('1');
            expect(launch?.env?.SPUR_EXPECTED_DEFINITION_DIGEST).toBe('sha256:worker-definition');
            expect(launch?.env?.SPUR_WORKFLOW_COMMAND).toBe(invocation[0]);
            expect(launch?.env?.SPUR_WORKFLOW_ARGS).toStartWith('"C:/workspace with spaces/spur.js"');
        } finally {
            run.mockRestore();
        }
    });

    test('Unix async worker starts in its own session and survives parent process-group reap', async () => {
        if (process.platform === 'win32') return;
        const dir = await mkdtemp(join(tmpdir(), 'spur-async-setsid-'));
        roots.push(dir);
        const marker = join(dir, 'survived.txt');
        const sharedPath = join(import.meta.dir, '../../../src/commands/workflow/shared.ts');
        const args = [
            // Rename into place: the poll below must never see a half-written marker.
            'sleep 0.25; printf "%s\\n" "$1" "$2" "$3" "$SPUR_ASYNC_WORKER" "$SPUR_EXPECTED_DEFINITION_DIGEST" > "$4.tmp"; mv "$4.tmp" "$4"',
            'worker',
            'argument with spaces',
            '',
            '{"answer":"a b"}',
            marker,
        ];
        const driver = [
            `import { spawnAsyncWorkflowWorker } from ${JSON.stringify(sharedPath)};`,
            `await spawnAsyncWorkflowWorker(['/bin/sh', '-c'], ${JSON.stringify(args)}, { SPUR_EXPECTED_DEFINITION_DIGEST: 'sha256:worker-definition' });`,
        ].join(' ');
        const result = await new NodeProcessExecutor().run({
            command: process.execPath,
            args: ['-e', driver],
            timeout: 5000,
            forceBuffered: true,
        });
        expect(result.exitCode).toBe(0);
        const deadline = Date.now() + 3000;
        while (!(await Bun.file(marker).exists()) && Date.now() < deadline) await Bun.sleep(25);
        expect(await Bun.file(marker).text()).toBe(
            'argument with spaces\n\n{"answer":"a b"}\n1\nsha256:worker-definition\n',
        );
    });
});

describe('takeAsyncWorkerEnv', () => {
    test('reads the launcher handshake once and removes it from the environment', () => {
        setEnvVar('SPUR_EXPECTED_DEFINITION_DIGEST', 'sha256:abc');
        setEnvVar('SPUR_ASYNC_WORKER', '1');
        expect(takeAsyncWorkerEnv()).toEqual({ expectedDigest: 'sha256:abc', isAsyncWorker: true });
        expect(getEnvVar('SPUR_EXPECTED_DEFINITION_DIGEST')).toBeUndefined();
        expect(getEnvVar('SPUR_ASYNC_WORKER')).toBeUndefined();
        expect(takeAsyncWorkerEnv()).toEqual({ expectedDigest: undefined, isAsyncWorker: false });
    });
});

describe('asyncRegisterTimeoutMs', () => {
    test('defaults to 5000 ms and honours a positive integer override', () => {
        expect(asyncRegisterTimeoutMs(null)).toBe(5000);
        expect(asyncRegisterTimeoutMs({ bootstrap: { options: { asyncRegisterTimeoutMs: null } } } as never)).toBe(
            5000,
        );
        expect(asyncRegisterTimeoutMs({ bootstrap: { options: { asyncRegisterTimeoutMs: 250 } } } as never)).toBe(250);
    });

    test.each([0, -1, 1.5, '5s'])('rejects invalid registration budget %j', (value) => {
        expect(() =>
            asyncRegisterTimeoutMs({ bootstrap: { options: { asyncRegisterTimeoutMs: value } } } as never),
        ).toThrow(/positive integer/);
    });
});

describe('paths', () => {
    test('workflowPlanArtifactPath is run-scoped under .spur/run', () => {
        expect(workflowPlanArtifactPath('run-1')).toBe(join('.spur', 'run', 'run-1-workflow-plan.json'));
    });

    test('resolveWorkflowPaths defaults to the project layer and keeps configured entries', () => {
        expect(resolveWorkflowPaths(null)).toEqual(['.spur/workflows/']);
        expect(resolveWorkflowPaths({ workflows: { paths: ['extra/flows/'] } } as never)).toEqual(['extra/flows/']);
    });
});

describe('service and sink factories', () => {
    test('makeWorkflowService builds the app service with and without a bus', async () => {
        const ctx = await context();
        const bus = new EventBus() as unknown as WorkflowObservabilityBus;
        expect(makeWorkflowService(ctx)).toBeInstanceOf(WorkflowAppService);
        expect(makeWorkflowService(ctx, true, bus)).toBeInstanceOf(WorkflowAppService);
    });

    test('makeEscalationPacketSink returns a sink, and undefined when construction fails', async () => {
        const ctx = await context();
        const bus = new EventBus() as unknown as WorkflowObservabilityBus;
        expect(await makeEscalationPacketSink(bus, ctx)).toBeDefined();
        const broken = {
            ...ctx,
            getDb: () => Promise.reject(new Error('db down')),
        } as CliContext;
        expect(await makeEscalationPacketSink(bus, broken)).toBeUndefined();
    });

    test('a task-locator outage still permits a real failed run to produce its escalation packet', async () => {
        const ctx = await context();
        const bus = new EventBus() as unknown as WorkflowObservabilityBus;
        const resolve = spyOn(ctx.fs, 'resolve').mockImplementation(() => {
            throw new Error('planning paths unavailable');
        });
        let sink: Awaited<ReturnType<typeof makeEscalationPacketSink>>;
        try {
            sink = await makeEscalationPacketSink(bus, ctx);
            expect(resolve).toHaveBeenCalled();
        } finally {
            resolve.mockRestore();
        }
        if (sink === undefined) throw new Error('optional task lookup must not disable escalation');
        try {
            const file = join(ctx.cwd, 'failed.yaml');
            await Bun.write(
                file,
                'name: shared-failure\nkind: state-machine\ninitialState: start\nstates:\n' +
                    '  - id: start\n  - id: failed\ntransitions:\n  - from: start\n    to: failed\n' +
                    'terminalStates: [failed]\nfailureStates: [failed]\n',
            );
            const result = await makeWorkflowService(ctx, true, bus).run(file);
            expect(result.status).toBe('failed');
            await sink.flush();
            const packet = await sink.readPacket(result.runId);
            expect(packet?.trigger).toBe('terminal-failure');
            expect(packet?.ids.runId).toBe(result.runId);
        } finally {
            await sink.flush();
            await (await ctx.getDb()).close();
        }
    });
});

describe('agentCapabilityOptions', () => {
    const config = spurConfigSchema.parse({
        agent: {
            default: 'coder',
            executors: [{ name: 'configured-coder', agent: 'claude', tier: 'capable-1' }],
            roles: { coder: { tier: 'capable-1' } },
        },
    });

    test('uses the merged snapshot without consulting the loader', async () => {
        const ctx = await context();
        const load = mock(async () => {
            throw new Error('the cached config must take precedence');
        });
        const options = await agentCapabilityOptions({ ...ctx, spurConfig: config, loadAgentConfig: load });
        expect(load).not.toHaveBeenCalled();
        expect(options.executors).toEqual(config.agent?.executors);
        expect(options.defaultRole).toBe('coder');
        expect(options.roles?.get('coder')?.tier).toBe('capable-1');
    });

    test('loads the launch project config when no snapshot is available', async () => {
        const ctx = await context();
        const load = mock(async () => config);
        const options = await agentCapabilityOptions({ ...ctx, loadAgentConfig: load });
        expect(load).toHaveBeenCalledTimes(1);
        expect(load).toHaveBeenCalledWith(ctx.cwd);
        expect(options.executors).toEqual(config.agent?.executors);
        expect(options.defaultRole).toBe('coder');
        expect(options.roles?.get('coder')?.tier).toBe('capable-1');
    });

    test('an absent config keeps fallback roles without inventing an executor or default', async () => {
        const ctx = await context();
        const options = await agentCapabilityOptions(ctx);
        expect(options.executors).toBeUndefined();
        expect(options.defaultRole).toBeUndefined();
        expect(options.roles?.has('coder')).toBe(true);
    });

    test('a loader failure is visible instead of silently using an empty capability ladder', async () => {
        const ctx = await context();
        const load = mock(async () => {
            throw new Error('config is unreadable');
        });
        await expect(agentCapabilityOptions({ ...ctx, loadAgentConfig: load })).rejects.toThrow('config is unreadable');
    });
});

describe('withCloseSummary', () => {
    test.each([
        { label: 'paused run', status: 'paused', opts: {} },
        { label: 'running run', status: 'running', opts: {} },
        { label: 'interrupted run', status: 'interrupted', opts: {} },
        { label: 'dry run', status: 'done', opts: { dryRun: true } },
        { label: 'summary opt-out', status: 'failed', opts: { summary: false } },
    ])('$label returns unchanged without opening the database', async ({ status, opts }) => {
        const getDb = mock(async () => {
            throw new Error('a skipped summary must not open the database');
        });
        const result = { status, runId: 'skip-summary', detail: 'original result' };
        expect(await withCloseSummary({ cwd: '.', env: {}, getDb }, result.runId, result, opts)).toBe(result);
        expect(getDb).not.toHaveBeenCalled();
    });

    test.each(['done', 'failed'])('summary failure preserves the original %s verdict and result', async (status) => {
        const getDb = mock(async () => {
            throw new Error('summary database unavailable');
        });
        const result = { status, runId: 'summary-error', detail: 'original result' };
        expect(await withCloseSummary({ cwd: '.', env: {}, getDb }, result.runId, result)).toBe(result);
        expect(getDb).toHaveBeenCalledTimes(1);
        expect(result).not.toHaveProperty('summaryFile');
    });

    test('an unknown persisted run produces no summary file and preserves its result', async () => {
        const ctx = await context();
        const result = { status: 'done', runId: 'missing-run' };
        try {
            expect(await withCloseSummary(ctx, result.runId, result)).toBe(result);
            expect(await ctx.fs.exists(join(ctx.cwd, '.spur', 'run', 'missing-run-summary.md'))).toBe(false);
        } finally {
            await (await ctx.getDb()).close();
        }
    });
});
