/**
 * `job.await` through the real engine and a real downstream process (D93 R2/R3, task 1478).
 *
 * The action-level tests drive a scripted executor; this probe proves the wiring end to end: the
 * built-in registers, `submit`/`status` run as child processes speaking `spur.job/v1`, and the
 * settled job's outputs land in run vars a later action in the same state can read.
 */
import { describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCliMigrations } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import type { HitlResponder } from '@gobing-ai/ts-dual-workflow-engine';
import {
    MemoryWorkflowPersistenceAdapter,
    StateMachineDriver,
    WorkflowEngineHost,
} from '@gobing-ai/ts-dual-workflow-engine';
import { NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import type { AgentService } from '../../src/services/agent-service';
import type { RuleService } from '../../src/services/rule-service';
import { registerSpurBuiltins } from '../../src/workflow/builtins';

type BuiltinsOptions = Parameters<typeof registerSpurBuiltins>[1];

/**
 * Minimal stubs plus the two dependencies `job.await` requires to register at all: a database (the
 * durable run record) and a process executor (the downstream commands). The probe's run id has no
 * run row, so the record write is a no-op here — the record path is covered by the action tests.
 */
async function stubOptions(db: Awaited<ReturnType<typeof createDbAdapter>>): Promise<BuiltinsOptions> {
    return {
        getDb: async () => db,
        externalJobResources: { render: 1 },
        processExecutor: new NodeProcessExecutor(),
        agentService: { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
        ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
        hitlResponder: { respond: async () => ({ value: 'yes' }) } as unknown as HitlResponder,
    };
}

const fakeJob = join(import.meta.dir, '..', 'fixtures', 'fake-job.ts');

describe('job.await through the engine and a subprocess downstream (task 1478)', () => {
    test('submits once, polls to success and binds outputs to run vars', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'job-await-probe-'));
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            const host = new WorkflowEngineHost();
            registerSpurBuiltins(host, await stubOptions(db));
            const driver = new StateMachineDriver({ host, persistence: new MemoryWorkflowPersistenceAdapter() });

            const result = await driver.run(
                {
                    name: 'job-await-probe',
                    initialState: 'render',
                    terminalStates: ['done', 'failed'],
                    states: [
                        {
                            id: 'render',
                            onEnter: [
                                {
                                    kind: 'job.await',
                                    options: {
                                        id: 'render-image',
                                        resource: 'render',
                                        submit: [process.execPath, fakeJob, 'submit', 'image-gen'],
                                        status: [process.execPath, fakeJob, 'status', 'image-gen', '{jobId}'],
                                        intervalMs: 10,
                                        deadlineMs: 60_000,
                                        outputs: { video: 'path' },
                                    },
                                },
                                // The settled output must already be a run var for the next action.
                                { kind: 'shell', options: { command: 'printf %s "$video" > video.txt' } },
                            ],
                        },
                        { id: 'done' },
                        { id: 'failed' },
                    ],
                    transitions: [
                        { from: 'render', to: 'done' },
                        { from: 'render', to: 'failed', guard: { kind: 'always' } },
                    ],
                },
                { runId: 'job-await-probe-1', workdir: dir },
            );

            expect(result.status).toBe('done');
            const state = JSON.parse(await readFile(join(dir, '.fake-job-state.json'), 'utf8')) as {
                submits: number;
                keys: Record<string, string>;
                polls: Record<string, number>;
            };
            expect(state.submits).toBe(1);
            expect(Object.keys(state.keys)).toEqual(['job-await-probe-1:render:render-image']);
            expect(state.polls['j-1']).toBe(3);
            // The fake downstream reports its output path relative to its own cwd (the run workdir).
            expect(await readFile(join(dir, 'video.txt'), 'utf8')).toBe('.fake-job-state.json.j-1.mp4');
        } finally {
            db.close();
            await rm(dir, { recursive: true, force: true });
        }
    }, 60_000);
});
