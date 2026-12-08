import { describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { applyCliMigrations, RunDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { DbWorkflowPersistenceAdapter } from '@gobing-ai/ts-dual-workflow-engine';
import type { PipeProcess, ProcessExecutor, ProcessOptions, ProcessResult } from '@gobing-ai/ts-runtime';
import type { AgentService } from '../../src/services/agent-service';
import type { RuleService } from '../../src/services/rule-service';
import { WorkflowAppService } from '../../src/services/workflow-service';
import { ExternalJobStore } from '../../src/workflow/external-job-store';

/**
 * Production continuation coverage uses the real WorkflowAppService, SQLite persistence, and a
 * child Bun process for submit/status. The callback only mutates the durable fixture between the
 * prepare and commit phases, which is the provider/binding boundary under test.
 */
class RealBoundaryExecutor implements ProcessExecutor {
    statusCalls = 0;
    afterStatus?: (call: number) => Promise<void>;

    constructor(private readonly scriptPath: string) {}

    async run(options: ProcessOptions): Promise<ProcessResult> {
        const child = Bun.spawn([options.command, ...(options.args ?? [])], {
            ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
            stdin: 'ignore',
            stdout: 'pipe',
            stderr: 'pipe',
        });
        const [stdout, stderr] = await Promise.all([
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
        ]);
        const exitCode = await child.exited;
        if (options.args?.[0] === this.scriptPath && options.args[1] === 'status') {
            this.statusCalls += 1;
            await this.afterStatus?.(this.statusCalls);
        }
        return {
            command: options.command,
            args: options.args ?? [],
            durationMs: 1,
            exitCode,
            stdout,
            stderr,
        };
    }

    runStreaming(options: {
        command: string;
        args?: string[];
        cwd?: string;
        env?: Record<string, string>;
    }): PipeProcess {
        const child = Bun.spawn([options.command, ...(options.args ?? [])], {
            ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
            ...(options.env === undefined ? {} : { env: { ...processEnv(), ...options.env } }),
            stdin: 'ignore',
            stdout: 'pipe',
            stderr: 'pipe',
        });
        return {
            pid: child.pid,
            stdout: child.stdout,
            stderr: child.stderr,
            exited: child.exited,
            writeStdin: () => undefined,
            endStdin: () => undefined,
            kill: (signal?: Parameters<typeof child.kill>[0]) => void child.kill(signal),
        };
    }
}

function processEnv(): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(getEnvVars())) if (value !== undefined) env[key] = value;
    return env;
}

const HELPER = `
const [, , verb, indexPath, responseDir] = Bun.argv;
if (verb === 'submit') {
    console.log(JSON.stringify({ jobId: 'j-production', provider: 'local-process' }));
    process.exit(0);
}
const index = Number(await Bun.file(indexPath).text());
const requested = Bun.file(responseDir + '/' + String(index) + '.json');
const fallback = Bun.file(responseDir + '/last.json');
const response = (await requested.exists()) ? requested : fallback;
await Bun.write(indexPath, String(index + 1));
process.stdout.write(await response.text());
`;

function workflow(scriptPath: string, indexPath: string, responseDir: string, videoPath: string): string {
    return [
        'name: production-external-continuation',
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
        `          submit: [${JSON.stringify(process.execPath)}, ${JSON.stringify(scriptPath)}, submit]`,
        `          status: [${JSON.stringify(process.execPath)}, ${JSON.stringify(scriptPath)}, status, ${JSON.stringify(indexPath)}, ${JSON.stringify(responseDir)}, "{jobId}"]`,
        '          intervalMs: 1',
        '          deadlineMs: 60000',
        '          outputs: { video: path }',
        '      - kind: shell',
        '        options:',
        `          command: printf %s "$video" > ${videoPath}`,
        '  - id: done',
        'transitions:',
        '  - {from: render, to: done}',
    ].join('\n');
}

type StatusAnswer =
    | string
    | {
          schema: 'spur.job/v1';
          state: 'running' | 'succeeded' | 'failed';
          outputs?: Record<string, string>;
          error?: string;
      };

async function scenario(statuses: readonly StatusAnswer[]) {
    const root = await mkdtemp(join(tmpdir(), 'spur-external-production-'));
    const responseDir = join(root, 'responses');
    await Bun.write(join(root, 'placeholder'), '');
    await Bun.write(join(responseDir, 'last.json'), JSON.stringify(statuses.at(-1) ?? { state: 'running' }));
    for (const [index, answer] of statuses.entries()) {
        await Bun.write(
            join(responseDir, `${index}.json`),
            typeof answer === 'string' ? answer : JSON.stringify(answer),
        );
    }
    const indexPath = join(root, 'status-index');
    await Bun.write(indexPath, '0');
    const scriptPath = join(root, 'provider.ts');
    const videoPath = join(root, 'video.txt');
    const workflowPath = join(root, 'workflow.yaml');
    await Bun.write(scriptPath, HELPER);
    await Bun.write(workflowPath, workflow(scriptPath, indexPath, responseDir, videoPath));

    const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(db);
    const executor = new RealBoundaryExecutor(scriptPath);
    const service = new WorkflowAppService({
        cwd: root,
        getDb: async () => db,
        agentService: () => ({ run: async () => 0 }) as unknown as AgentService,
        ruleService: () => ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
        hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
        processExecutor: () => executor,
    });
    const runId = 'production-external-run';
    const initial = await service.run(workflowPath, { runId, vars: {} });
    expect(initial.status).toBe('paused');
    return {
        db,
        root,
        runId,
        executor,
        service,
        store: new ExternalJobStore(async () => db),
        videoPath,
    };
}

async function cleanup(ctx: { db: { close(): void }; root: string }): Promise<void> {
    ctx.db.close();
    await rm(ctx.root, { recursive: true, force: true });
}

describe('production external-job continuation boundary (D94/R11)', () => {
    test('winner commit rejects provider output drift observed after the native claim', async () => {
        const ctx = await scenario([
            { schema: 'spur.job/v1', state: 'succeeded', outputs: { path: 'prepared.mp4' } },
            { schema: 'spur.job/v1', state: 'succeeded', outputs: { path: 'different.mp4' } },
        ]);
        try {
            await expect(ctx.service.continuePaused(ctx.runId, { externalWait: true })).rejects.toThrow(
                /outputs changed while settling/,
            );
            expect(ctx.executor.statusCalls).toBe(2);
            expect((await new RunDao(ctx.db).traceRowById(ctx.runId))?.status).not.toBe('done');
            expect(await ctx.store.get(ctx.runId, 'render:render-image')).toMatchObject({ state: 'pending' });
        } finally {
            await cleanup(ctx);
        }
    });

    test('real process wait backs off once, then commits the refreshed success', async () => {
        const ctx = await scenario([
            { schema: 'spur.job/v1', state: 'running' },
            { schema: 'spur.job/v1', state: 'succeeded', outputs: { path: 'prepared.mp4' } },
            { schema: 'spur.job/v1', state: 'succeeded', outputs: { path: 'prepared.mp4' } },
        ]);
        try {
            const result = await ctx.service.continuePaused(ctx.runId, { externalWait: true });
            expect(result.status).toBe('done');
            expect(ctx.executor.statusCalls).toBe(3);
            expect(await readFile(ctx.videoPath, 'utf8')).toBe('prepared.mp4');
        } finally {
            await cleanup(ctx);
        }
    });

    test('winner commit rejects a provider binding changed during the prepared window', async () => {
        const ctx = await scenario([{ schema: 'spur.job/v1', state: 'succeeded', outputs: { path: 'prepared.mp4' } }]);
        ctx.executor.afterStatus = async (call) => {
            if (call !== 1) return;
            const record = await ctx.store.get(ctx.runId, 'render:render-image');
            if (record === null) throw new Error('production fixture did not record the external job');
            await ctx.store.put(ctx.runId, { ...record, jobId: 'j-rebound' });
        };
        try {
            await expect(ctx.service.continuePaused(ctx.runId, { externalWait: true })).rejects.toThrow(
                /binding changed while settling/,
            );
            expect(ctx.executor.statusCalls).toBe(1);
            expect(await ctx.store.get(ctx.runId, 'render:render-image')).toMatchObject({ jobId: 'j-rebound' });
        } finally {
            await cleanup(ctx);
        }
    });

    test('prepared failure refuses a provider that recovers before the owner-fenced commit', async () => {
        const ctx = await scenario([
            { schema: 'spur.job/v1', state: 'failed', error: 'provider outage' },
            { schema: 'spur.job/v1', state: 'succeeded', outputs: { path: 'recovered.mp4' } },
        ]);
        try {
            await expect(ctx.service.continuePaused(ctx.runId, { externalWait: true })).rejects.toThrow(/recovered/);
            expect(ctx.executor.statusCalls).toBe(2);
            expect((await new RunDao(ctx.db).traceRowById(ctx.runId))?.status).not.toBe('done');
            expect(await ctx.store.get(ctx.runId, 'render:render-image')).toMatchObject({ state: 'pending' });
        } finally {
            await cleanup(ctx);
        }
    });

    test('a prepared deadline failure is committed through the real owner-fenced transition', async () => {
        const ctx = await scenario([{ schema: 'spur.job/v1', state: 'failed', error: 'deadline' }]);
        const record = await ctx.store.get(ctx.runId, 'render:render-image');
        if (record === null || record.poll === undefined) throw new Error('production fixture did not record polling');
        await ctx.store.put(ctx.runId, {
            ...record,
            submittedAt: '2020-01-01T00:00:00.000Z',
            poll: { ...record.poll, deadlineMs: 1 },
        });
        try {
            await expect(ctx.service.continuePaused(ctx.runId, { externalWait: true })).rejects.toThrow(
                /deadline exceeded/,
            );
            expect(ctx.executor.statusCalls).toBe(1);
            expect((await new RunDao(ctx.db).traceRowById(ctx.runId))?.status).toBe('failed');
        } finally {
            await cleanup(ctx);
        }
    });

    test('three real provider status failures become one terminal continuation failure', async () => {
        const ctx = await scenario(['bad status', 'bad status', 'bad status', 'bad status']);
        try {
            await expect(ctx.service.continuePaused(ctx.runId, { externalWait: true })).rejects.toThrow(
                /3 consecutive status failures/,
            );
            expect(ctx.executor.statusCalls).toBe(4);
            expect((await new RunDao(ctx.db).traceRowById(ctx.runId))?.status).toBe('failed');
        } finally {
            await cleanup(ctx);
        }
    });

    test('prepared output failure is committed as a terminal run failure without resuming', async () => {
        const ctx = await scenario([
            { schema: 'spur.job/v1', state: 'succeeded', outputs: { other: 'wrong-key' } },
            { schema: 'spur.job/v1', state: 'succeeded', outputs: { other: 'wrong-key' } },
        ]);
        try {
            await expect(ctx.service.continuePaused(ctx.runId, { externalWait: true })).rejects.toThrow(
                /without output "path"/,
            );
            expect(ctx.executor.statusCalls).toBe(2);
            expect((await new RunDao(ctx.db).traceRowById(ctx.runId))?.status).toBe('failed');
            expect(await ctx.store.get(ctx.runId, 'render:render-image')).toMatchObject({ state: 'failed' });
            await expect(readFile(ctx.videoPath, 'utf8')).rejects.toThrow();
        } finally {
            await cleanup(ctx);
        }
    });

    test('a previously settled daemon record fails when its refreshed output mapping is incomplete', async () => {
        const ctx = await scenario([
            { schema: 'spur.job/v1', state: 'succeeded', outputs: { other: 'wrong-key' } },
            { schema: 'spur.job/v1', state: 'succeeded', outputs: { other: 'wrong-key' } },
        ]);
        const record = await ctx.store.get(ctx.runId, 'render:render-image');
        if (record === null) throw new Error('production fixture did not record the external job');
        await ctx.store.put(ctx.runId, { ...record, state: 'succeeded', terminalAt: new Date().toISOString() });
        try {
            await expect(ctx.service.continuePaused(ctx.runId, { externalWait: true })).rejects.toThrow(
                /without output "path"/,
            );
            expect(ctx.executor.statusCalls).toBe(2);
            expect((await new RunDao(ctx.db).traceRowById(ctx.runId))?.status).toBe('failed');
            expect(await ctx.store.get(ctx.runId, 'render:render-image')).toMatchObject({ state: 'failed' });
        } finally {
            await cleanup(ctx);
        }
    });

    test('a native owner lost between claim and continuation commit leaves the run unresumed', async () => {
        const ctx = await scenario([{ schema: 'spur.job/v1', state: 'succeeded', outputs: { path: 'prepared.mp4' } }]);
        const prototype = DbWorkflowPersistenceAdapter.prototype;
        const originalClaim = prototype.claimRunOwnership;
        prototype.claimRunOwnership = async function (
            this: DbWorkflowPersistenceAdapter,
            runId: string,
            owner: Parameters<DbWorkflowPersistenceAdapter['claimRunOwnership']>[1],
            expectedStatuses: Parameters<DbWorkflowPersistenceAdapter['claimRunOwnership']>[2],
        ) {
            const claimed = await originalClaim.call(this, runId, owner, expectedStatuses);
            if (runId === ctx.runId && claimed !== undefined) {
                await ctx.db.run('UPDATE runs SET owner_attempt = ? WHERE id = ?', 'intruder', runId);
            }
            return claimed;
        };
        try {
            await expect(ctx.service.continuePaused(ctx.runId, { externalWait: true })).rejects.toThrow(
                /external pause owner lost/,
            );
            expect(ctx.executor.statusCalls).toBe(1);
            expect((await new RunDao(ctx.db).traceRowById(ctx.runId))?.status).not.toBe('done');
        } finally {
            prototype.claimRunOwnership = originalClaim;
            await cleanup(ctx);
        }
    });

    test('winner commit refuses a provider that is no longer succeeded', async () => {
        const ctx = await scenario([
            { schema: 'spur.job/v1', state: 'succeeded', outputs: { path: 'prepared.mp4' } },
            { schema: 'spur.job/v1', state: 'running' },
        ]);
        try {
            await expect(ctx.service.continuePaused(ctx.runId, { externalWait: true })).rejects.toThrow(
                /no longer succeeded/,
            );
            expect(ctx.executor.statusCalls).toBe(2);
            expect((await new RunDao(ctx.db).traceRowById(ctx.runId))?.status).not.toBe('done');
        } finally {
            await cleanup(ctx);
        }
    });

    test('invalid provider status is refused before ownership claim', async () => {
        const ctx = await scenario(['not-json']);
        try {
            await expect(ctx.service.continuePaused(ctx.runId)).rejects.toThrow(/waits on external job/);
            expect(ctx.executor.statusCalls).toBe(1);
            expect((await new RunDao(ctx.db).traceRowById(ctx.runId))?.status).toBe('paused');
        } finally {
            await cleanup(ctx);
        }
    });
});
