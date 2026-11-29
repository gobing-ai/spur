import { describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCliMigrations, ResourceLeaseDao, RunDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import type { PipeProcess, ProcessExecutor, ProcessOptions, ProcessResult } from '@gobing-ai/ts-runtime';
import type { AgentService } from '../../src/services/agent-service';
import type { RuleService } from '../../src/services/rule-service';
import { WorkflowAppService } from '../../src/services/workflow-service';
import { ExternalJobStore } from '../../src/workflow/external-job-store';

/** Records every argv it is asked to run; answers the cancel verb. */
class RecordingExecutor implements ProcessExecutor {
    readonly calls: string[][] = [];
    async run(options: ProcessOptions): Promise<ProcessResult> {
        this.calls.push([options.command, ...(options.args ?? [])]);
        return {
            command: options.command,
            args: options.args ?? [],
            exitCode: 0,
            stdout: '{"cancelled":true,"message":"cancelled by fake"}',
            stderr: '',
            durationMs: 1,
        };
    }
    runStreaming(): PipeProcess {
        throw new Error('runStreaming is unused');
    }
}

/**
 * `WorkflowAppService.cancel` calls the recorded external jobs' cancel verbs (D93 R1).
 *
 * The run-ops wiring is the part a helper-level test cannot prove: the records live in the run's
 * metadata and the executor comes from the app context.
 */
describe('WorkflowAppService.cancel — external jobs (D93 R1/R2)', () => {
    test('cancels a waiting external job through the context executor and reports the outcome', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-cancel-ext-'));
        const executor = new RecordingExecutor();
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            const ctx = {
                cwd: dir,
                getDb: async () => db,
                agentService: () => ({ run: async () => 0 }) as unknown as AgentService,
                ruleService: () =>
                    ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
                hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
                processExecutor: () => executor,
            };
            const svc = new WorkflowAppService(ctx);
            const run = await new RunDao(db).open({ status: 'running' });
            await new ExternalJobStore(async () => db).put(run.id, {
                node: 'render',
                id: 'job',
                attempt: 1,
                provider: 'replicate',
                jobId: 'j-1',
                key: `${run.id}:render:job`,
                submittedAt: new Date(0).toISOString(),
                state: 'running',
                progress: 0.5,
                message: null,
                lastPolledAt: null,
                terminalAt: null,
                cancel: { argv: ['fake-job', 'cancel', 'image-gen', '{jobId}'] },
                commandTimeoutMs: 60_000,
            });

            const result = await svc.cancel(run.id);

            expect(result.finalized).toBe(true);
            expect(result.status).toBe('failed');
            expect(executor.calls).toEqual([['fake-job', 'cancel', 'image-gen', 'j-1']]);
            expect(result.externalCancels).toEqual([
                { key: 'render:job', jobId: 'j-1', ok: true, message: 'cancelled by fake' },
            ]);
            db.close();
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('omits externalCancels for a run that recorded no external jobs', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-cancel-none-'));
        const executor = new RecordingExecutor();
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            const svc = new WorkflowAppService({
                cwd: dir,
                getDb: async () => db,
                agentService: () => ({ run: async () => 0 }) as unknown as AgentService,
                ruleService: () =>
                    ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
                hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
                processExecutor: () => executor,
            });
            const run = await new RunDao(db).open({ status: 'running' });

            const result = await svc.cancel(run.id);

            expect(result.externalCancels).toBeUndefined();
            expect(executor.calls).toEqual([]);
            db.close();
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});

describe('WorkflowAppService.cancel — resource leases (D95 R6)', () => {
    test('a cancel releases every lease the run owns', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-cancel-lease-'));
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            const leases = new ResourceLeaseDao(db);
            const svc = new WorkflowAppService({
                cwd: dir,
                getDb: async () => db,
                agentService: () => ({ run: async () => 0 }) as unknown as AgentService,
                ruleService: () =>
                    ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
                hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
                processExecutor: () => new RecordingExecutor(),
            });
            const run = await new RunDao(db).open({ status: 'running' });
            await leases.tryAcquire({ resource: 'gpu', max: 2, holder: 'h1', ttlMs: 600_000, ownerRef: run.id });
            await leases.tryAcquire({ resource: 'gpu', max: 2, holder: 'h2', ttlMs: 600_000, ownerRef: 'other-run' });

            await svc.cancel(run.id);

            expect((await leases.listLive({ resource: 'gpu' })).map((lease) => lease.holder)).toEqual(['h2']);
            db.close();
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});
