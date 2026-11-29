import { describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { applyCliMigrations, createJobQueue, createQueueConsumer, RunDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import type { PipeProcess, ProcessExecutor, ProcessOptions, ProcessResult } from '@gobing-ai/ts-runtime';
import { ValidationError } from '@gobing-ai/ts-utils';
import type { AgentService } from '../../src/services/agent-service';
import type { RuleService } from '../../src/services/rule-service';
import { WorkflowAppService } from '../../src/services/workflow-service';
import {
    EXTERNAL_JOB_POLL_JOB,
    enqueueExternalJobPoll,
    handleExternalJobPoll,
} from '../../src/workflow/external-job-settle';
import { ExternalJobStore } from '../../src/workflow/external-job-store';

/** Answers the downstream verbs scripted per test; everything else succeeds silently. */
class ScriptedDownstream implements ProcessExecutor {
    readonly calls: string[][] = [];
    constructor(private statusAnswer: unknown) {}
    setStatus(answer: unknown): void {
        this.statusAnswer = answer;
    }
    async run(options: ProcessOptions): Promise<ProcessResult> {
        const verb = options.args?.[0] ?? '';
        this.calls.push([options.command, ...(options.args ?? [])]);
        const base = { command: options.command, args: options.args ?? [], durationMs: 1 };
        if (verb === 'submit') return { ...base, exitCode: 0, stdout: '{"jobId":"j-1","provider":"fake"}', stderr: '' };
        if (verb === 'status') return { ...base, exitCode: 0, stdout: JSON.stringify(this.statusAnswer), stderr: '' };
        return { ...base, exitCode: 0, stdout: '{}', stderr: '' };
    }
    /**
     * The pipeline's `shell` actions stream. This fake runs the command for real through Bun so the
     * resume's post-settle step behaves exactly as it would in a run.
     */
    runStreaming(options: {
        command: string;
        args?: string[];
        cwd?: string;
        env?: Record<string, string>;
    }): PipeProcess {
        const proc = Bun.spawn([options.command, ...(options.args ?? [])], {
            ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
            ...(options.env === undefined ? {} : { env: { ...processEnv(), ...options.env } }),
            stdin: 'ignore',
            stdout: 'pipe',
            stderr: 'pipe',
        });
        this.calls.push([options.command, ...(options.args ?? [])]);
        return {
            pid: proc.pid,
            stdout: proc.stdout,
            stderr: proc.stderr,
            exited: proc.exited,
            writeStdin: () => undefined,
            endStdin: () => undefined,
            kill: (signal?: Parameters<typeof proc.kill>[0]) => void proc.kill(signal),
        };
    }
}

/** The parent environment, narrowed to the string map Bun.spawn expects. */
function processEnv(): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(getEnvVars())) if (value !== undefined) env[key] = value;
    return env;
}

/** A workflow whose first state pauses on a daemon job.await, then records the bound var. */
function daemonWorkflow(videoPath: string): string {
    return [
        'name: daemon-external-job',
        'kind: state-machine',
        'initialState: render',
        'terminalStates: [done]',
        'states:',
        '  - id: render',
        '    resumeRerun: true',
        '    onEnter:',
        '      - kind: job.await',
        '        options:',
        '          id: render-image',
        '          wait: daemon',
        '          submit: [fake-job, submit, image-gen]',
        '          status: [fake-job, status, image-gen, "{jobId}"]',
        '          intervalMs: 10',
        '          deadlineMs: 60000',
        '          outputs: { video: path }',
        `      - kind: shell`,
        `        options:`,
        `          command: printf %s "$video" > ${videoPath}`,
        '  - id: done',
        'transitions:',
        '  - {from: render, to: done}',
    ].join('\n');
}

describe('continuePaused on a daemon external pause (D94 R3)', () => {
    test('a pending job refuses the manual continue and mutates nothing; --wait resumes once it settles', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-ext-continue-'));
        const videoPath = join(dir, 'video.txt');
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        const downstream = new ScriptedDownstream({ schema: 'spur.job/v1', state: 'running', progress: 0.4 });
        const file = join(dir, 'daemon.yaml');
        await writeFile(file, daemonWorkflow(videoPath), 'utf8');
        try {
            const svc = new WorkflowAppService({
                cwd: dir,
                getDb: async () => db,
                agentService: () => ({ run: async () => 0 }) as unknown as AgentService,
                ruleService: () =>
                    ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
                hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
                processExecutor: () => downstream,
            });
            const first = await svc.run(file, { runId: 'daemon-ext-1', vars: {} });
            expect(first.status).toBe('paused');

            const store = new ExternalJobStore(async () => db);
            const before = await store.get('daemon-ext-1', 'render:render-image');
            expect(before).toMatchObject({ wait: 'daemon', jobId: 'j-1' });
            const statusBefore = (await new RunDao(db).traceRowById('daemon-ext-1'))?.status;

            // A manual continue must not skip the unsettled job.
            await expect(svc.continuePaused('daemon-ext-1')).rejects.toBeInstanceOf(ValidationError);
            await expect(svc.continuePaused('daemon-ext-1')).rejects.toThrow(/waits on external job/);
            expect((await new RunDao(db).traceRowById('daemon-ext-1'))?.status).toBe(statusBefore);

            // Once the job succeeds, --wait settles it and the run advances with the output bound.
            downstream.setStatus({ schema: 'spur.job/v1', state: 'succeeded', outputs: { path: 'out.mp4' } });
            const resumed = await svc.continuePaused('daemon-ext-1', { externalWait: true });
            expect(resumed.status).toBe('done');
            expect(await readFile(videoPath, 'utf8')).toBe('out.mp4');
            expect(await store.get('daemon-ext-1', 'render:render-image')).toMatchObject({ state: 'succeeded' });
        } finally {
            db.close();
            await rm(dir, { recursive: true, force: true });
        }
    }, 60_000);

    test('a failed job fails the paused run instead of resuming it', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-ext-continue-fail-'));
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        const downstream = new ScriptedDownstream({ schema: 'spur.job/v1', state: 'running' });
        const file = join(dir, 'daemon.yaml');
        await writeFile(file, daemonWorkflow(join(dir, 'video.txt')), 'utf8');
        try {
            const svc = new WorkflowAppService({
                cwd: dir,
                getDb: async () => db,
                agentService: () => ({ run: async () => 0 }) as unknown as AgentService,
                ruleService: () =>
                    ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
                hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
                processExecutor: () => downstream,
            });
            await svc.run(file, { runId: 'daemon-ext-2', vars: {} });
            downstream.setStatus({ schema: 'spur.job/v1', state: 'failed', error: 'quota exceeded' });

            await expect(svc.continuePaused('daemon-ext-2')).rejects.toThrow(/quota exceeded|not paused|failed/);
            const row = await new RunDao(db).traceRowById('daemon-ext-2');
            expect(row?.status).toBe('failed');
        } finally {
            db.close();
            await rm(dir, { recursive: true, force: true });
        }
    }, 60_000);
});

describe('queue-driven daemon poll (D94 R1/R2, AC1/AC2)', () => {
    test('the enqueued poll row drains through the handler, settles once and stops the chain', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-ext-queue-'));
        const videoPath = join(dir, 'video.txt');
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        const downstream = new ScriptedDownstream({ schema: 'spur.job/v1', state: 'running', progress: 0.5 });
        const file = join(dir, 'daemon.yaml');
        await writeFile(file, daemonWorkflow(videoPath), 'utf8');
        try {
            const svc = new WorkflowAppService({
                cwd: dir,
                getDb: async () => db,
                agentService: () => ({ run: async () => 0 }) as unknown as AgentService,
                ruleService: () =>
                    ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
                hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
                processExecutor: () => downstream,
            });
            await svc.run(file, { runId: 'queue-ext-1', vars: {} });

            // The action left exactly one delayed poll row behind.
            const queue = await createJobQueue(db);
            expect((await queue.stats()).pending).toBe(1);

            // The job settles; draining the queue settles the pause and resumes the run.
            downstream.setStatus({ schema: 'spur.job/v1', state: 'succeeded', outputs: { path: 'out.mp4' } });
            const consumer = await createQueueConsumer(db);
            consumer.register(EXTERNAL_JOB_POLL_JOB, async (job) => {
                const payload = job.payload as { runId: string; key: string; pollIndex: number };
                await handleExternalJobPoll(
                    {
                        getDb: async () => db,
                        processExecutor: downstream,
                        cwd: dir,
                        enqueue: enqueueExternalJobPoll,
                        resume: (runId) => svc.continuePaused(runId, { externalWait: true }),
                    },
                    payload,
                );
            });
            // The row was enqueued with `delay: intervalMs` (10ms), so it becomes claimable just after.
            await Bun.sleep(25);
            await consumer.processOnce();

            const row = await new RunDao(db).traceRowById('queue-ext-1');
            expect(row?.status).toBe('done');
            expect(await readFile(videoPath, 'utf8')).toBe('out.mp4');
            // One submit for the whole lifecycle, and no successor poll was queued.
            expect(downstream.calls.filter((call) => call[1] === 'submit')).toHaveLength(1);
            expect((await queue.stats()).pending).toBe(0);
        } finally {
            db.close();
            await rm(dir, { recursive: true, force: true });
        }
    }, 60_000);
});
