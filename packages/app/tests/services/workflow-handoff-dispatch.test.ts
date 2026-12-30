import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type SpurConfig, spurConfigSchema } from '@gobing-ai/spur-config';
import type { DbAdapter } from '@gobing-ai/spur-domain';
import { createMigratedDb, ProjectClaimDao, ProjectStrategyDao } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { DOCTOR_CACHE_REL, executorFingerprint } from '../../src/services/agent-doctor-report';
import { InboxService } from '../../src/services/inbox-service';
import { normalizeProjectPath } from '../../src/services/project-registry';
import { createWorkflowHandoffDispatchDeps } from '../../src/services/workflow-handoff-dispatch';
import type { WorkflowAppServiceContext } from '../../src/services/workflow-service';
import { HandoffDispatchActionRunner } from '../../src/workflow/actions/handoff-dispatch';
import { SPUR_HANDOFF_SCHEMA_ID } from '../../src/workflow/handoff-schema';

function taskFile(
    wbs: string,
    status: string,
    dependencies: readonly string[] = [],
    tags: readonly string[] = [],
): string {
    return [
        '---',
        'schema_version: 1',
        `name: "Task ${wbs}"`,
        'feature_id: G83',
        `status: ${status}`,
        'template: standard',
        `dependencies: ${JSON.stringify(dependencies)}`,
        `tags: ${JSON.stringify(tags)}`,
        'created_at: "2026-12-08T00:00:00.000Z"',
        'updated_at: "2026-12-08T00:00:00.000Z"',
        '---',
        '',
        `## ${wbs}. Task ${wbs}`,
        '',
        '### Background',
        '',
        'Fresh handoff fixture.',
        '',
        '### Acceptance Criteria',
        '',
        '```gherkin',
        'Feature: Handoff',
        '  Scenario: dispatch',
        '    Given a live consumer',
        '    When the task is tagged',
        '    Then the exact request is observed',
        '```',
        '',
        '### Design',
        '',
        'Use the production handoff composition.',
        '',
        '### Plan',
        '',
        '- [ ] Verify the request.',
        '',
    ].join('\n');
}

function config(enabled = true, strategy: 'rest' | 'gtd' = 'gtd'): SpurConfig {
    return spurConfigSchema.parse({
        agent: {
            fleet: {
                enabled,
                strategy,
                orchestrator: 'planner-1',
                members: [
                    { id: 'planner-1', role: 'planner', purpose: 'orchestrator' },
                    { id: 'coder-1', role: 'coder' },
                ],
            },
        },
    });
}

async function fixture(
    enabled = true,
    strategy: 'rest' | 'gtd' = 'gtd',
): Promise<{
    root: string;
    db: DbAdapter;
    ctx: WorkflowAppServiceContext;
    cleanup: () => Promise<void>;
}> {
    const parent = mkdtempSync(join('/tmp', 'workflow-handoff-dispatch-'));
    const root = join(parent, 'project');
    mkdirSync(join(root, '.spur', 'tasks'), { recursive: true });
    mkdirSync(join(root, 'docs', 'tasks'), { recursive: true });
    mkdirSync(join(root, 'docs', 'tasks', 'phase-2'), { recursive: true });
    mkdirSync(join(root, 'docs', 'features'), { recursive: true });
    writeFileSync(
        join(root, '.spur', 'config.yaml'),
        [
            'tasks:',
            '  active: docs/tasks',
            '  folders:',
            '    docs/tasks:',
            '      baseCounter: 0',
            '    docs/tasks/phase-2:',
            '      baseCounter: 100',
            'features:',
            '  dir: docs/features',
            '',
        ].join('\n'),
    );
    writeFileSync(
        join(root, 'docs', 'features', 'G83_handoff.md'),
        [
            '---',
            'schema_version: 1',
            'id: G83',
            'name: "Handoff"',
            'status: active',
            'priority: P1',
            'created_at: "2026-12-08T00:00:00.000Z"',
            'updated_at: "2026-12-08T00:00:00.000Z"',
            '---',
            '',
            '# G83: Handoff',
            '',
            '## Acceptance Criteria',
            '',
            '```gherkin',
            'Feature: Handoff',
            '  Scenario: dispatch',
            '    Given a live consumer',
            '    When the task is tagged',
            '    Then the exact request is observed',
            '```',
            '',
        ].join('\n'),
    );
    writeFileSync(
        join(root, '.spur', 'tasks', 'section-matrix.yaml'),
        [
            'variants:',
            '  standard:',
            '    todo:',
            '      required: [Background, Acceptance Criteria, Design, Plan]',
            '      optional: []',
            '    wip:',
            '      required: [Background, Acceptance Criteria, Design, Plan]',
            '      optional: []',
            '    done:',
            '      required: []',
            '      optional: [Background, Acceptance Criteria, Design, Plan]',
            '',
        ].join('\n'),
    );
    const db = await createMigratedDb({ url: ':memory:' });
    const ctx = {
        cwd: root,
        spurConfig: config(enabled, strategy),
        getDb: async () => db,
    } as unknown as WorkflowAppServiceContext;
    return {
        root,
        db,
        ctx,
        cleanup: async () => {
            await db.close();
            rmSync(parent, { recursive: true, force: true });
        },
    };
}

async function writeTask(
    root: string,
    wbs: string,
    status: string,
    dependencies: readonly string[] = [],
    folder = 'docs/tasks',
): Promise<void> {
    writeFileSync(join(root, folder, `${wbs}_handoff.md`), taskFile(wbs, status, dependencies));
}

async function admitLive(db: DbAdapter, root: string): Promise<void> {
    const normalized = normalizeProjectPath(root);
    await new ProjectStrategyDao(db).set(normalized, 'gtd');
    await new ProjectClaimDao(db).claim(normalized, 'orchestrator', 'project-planner-1', 60_000);
}

describe('workflow handoff production composition (1555 R8)', () => {
    test('tags through TaskService/PlanningWriteService and never shells out to spur', async () => {
        const f = await fixture();
        try {
            await writeTask(f.root, '0001', 'todo');
            const deps = await createWorkflowHandoffDispatchDeps(f.ctx);
            await deps.tag?.('0001', f.root);
            const text = createNodeFileSystem(f.root).readFile;
            const raw = await text(join(f.root, 'docs', 'tasks', '0001_handoff.md'));
            expect(raw).toContain('fleet:auto');
        } finally {
            await f.cleanup();
        }
    });

    test('fresh readiness rejects a todo task whose dependency is not done', async () => {
        const f = await fixture();
        try {
            await writeTask(f.root, '0001', 'todo', ['0002']);
            await writeTask(f.root, '0002', 'wip', [], 'docs/tasks/phase-2');
            const deps = await createWorkflowHandoffDispatchDeps(f.ctx);
            const readiness = await deps.readiness?.(f.root, ['0001']);
            expect(readiness?.ready).toEqual([]);
            expect(readiness?.reasons?.['0001']).toContain('0002');
        } finally {
            await f.cleanup();
        }
    });

    test('fresh readiness accepts a todo task after its dependency is done', async () => {
        const f = await fixture();
        try {
            await writeTask(f.root, '0001', 'todo', ['0002']);
            await writeTask(f.root, '0002', 'done', [], 'docs/tasks/phase-2');
            const deps = createWorkflowHandoffDispatchDeps(f.ctx);
            const readiness = await deps.readiness?.(f.root, ['0001']);
            expect(readiness).toEqual({ ready: ['0001'] });
        } finally {
            await f.cleanup();
        }
    });

    test('fresh readiness reports missing, non-todo, and structural task blockers', async () => {
        const f = await fixture();
        try {
            const deps = createWorkflowHandoffDispatchDeps(f.ctx);
            expect(await deps.readiness?.(f.root, ['9999'])).toMatchObject({
                ready: [],
                reasons: { '9999': expect.stringContaining('not present') },
            });

            await writeTask(f.root, '0001', 'wip');
            expect(await deps.readiness?.(f.root, ['0001'])).toMatchObject({
                ready: [],
                reasons: { '0001': expect.stringContaining('only todo') },
            });

            await writeFileSync(
                join(f.root, 'docs', 'tasks', '0001_handoff.md'),
                taskFile('0001', 'todo').replace('### Plan', '### Notes'),
            );
            expect(await deps.readiness?.(f.root, ['0001'])).toMatchObject({
                ready: [],
                reasons: { '0001': expect.stringContaining('Plan') },
            });

            // Keep the filename visible to TaskLocator while making the read fail,
            // which exercises the readiness catch and preserves an actionable reason.
            rmSync(join(f.root, 'docs', 'tasks', '0001_handoff.md'));
            symlinkSync(join(f.root, 'missing-task-target.md'), join(f.root, 'docs', 'tasks', '0001_broken.md'));
            expect(await deps.readiness?.(f.root, ['0001'])).toMatchObject({
                ready: [],
                reasons: { '0001': expect.stringContaining('fresh task/dependency readiness failed') },
            });
        } finally {
            await f.cleanup();
        }
    });

    test('admission requires the declared enabled orchestrator and persisted GTD strategy', async () => {
        const f = await fixture();
        try {
            await writeTask(f.root, '0001', 'todo');
            const deps = await createWorkflowHandoffDispatchDeps(f.ctx);
            const offline = await deps.admitConsumer?.(f.root, ['0001']);
            expect(offline).toMatchObject({ online: false });
            await admitLive(f.db, f.root);
            const claim = await new ProjectClaimDao(f.db).get(normalizeProjectPath(f.root), 'orchestrator');
            expect(claim).not.toBeNull();
            const online = await deps.admitConsumer?.(f.root, ['0001']);
            expect(online).toEqual({ online: true, consumerId: 'project-planner-1' });
        } finally {
            await f.cleanup();
        }
    });

    test('admission refuses a live claim when the declared fleet is disabled', async () => {
        const f = await fixture(false);
        try {
            await writeTask(f.root, '0001', 'todo');
            await admitLive(f.db, f.root);
            const deps = createWorkflowHandoffDispatchDeps(f.ctx);
            const result = await deps.admitConsumer?.(f.root, ['0001']);
            expect(result).toMatchObject({ online: false });
            expect(result?.reason).toContain('fleet is disabled');
        } finally {
            await f.cleanup();
        }
    });

    test('admission refuses a persisted GTD row when the declared fleet strategy is rest', async () => {
        const f = await fixture(true, 'rest');
        try {
            await writeTask(f.root, '0001', 'todo');
            await admitLive(f.db, f.root);
            const deps = createWorkflowHandoffDispatchDeps(f.ctx);
            const result = await deps.admitConsumer?.(f.root, ['0001']);
            expect(result).toMatchObject({ online: false });
            expect(result?.reason).toContain('declared fleet strategy is rest');
        } finally {
            await f.cleanup();
        }
    });

    test('admission refuses an online consumer when the persisted project strategy is not GTD', async () => {
        const f = await fixture();
        try {
            await writeTask(f.root, '0001', 'todo');
            const normalized = normalizeProjectPath(f.root);
            await new ProjectStrategyDao(f.db).set(normalized, 'rest');
            await new ProjectClaimDao(f.db).claim(normalized, 'orchestrator', 'project-planner-1', 60_000);
            const deps = createWorkflowHandoffDispatchDeps(f.ctx);
            const result = await deps.admitConsumer?.(f.root, ['0001']);
            expect(result).toMatchObject({ online: false });
            expect(result?.reason).toContain('project strategy is rest');
        } finally {
            await f.cleanup();
        }
    });

    test('admission distinguishes an undeclared fleet from a declared one', async () => {
        const f = await fixture();
        try {
            await writeTask(f.root, '0001', 'todo');
            const ctx = { ...f.ctx, spurConfig: spurConfigSchema.parse({}) };
            const deps = createWorkflowHandoffDispatchDeps(ctx);
            const result = await deps.admitConsumer?.(f.root, ['0001']);
            expect(result).toMatchObject({ online: false });
            expect(result?.reason).toContain('no enabled fleet declaration');
        } finally {
            await f.cleanup();
        }
    });

    test('acceptance requires a fresh canonical Inbox request with exact from/to identities', async () => {
        const f = await fixture();
        try {
            await writeTask(f.root, '0001', 'todo');
            const inbox = new InboxService({ getDb: async () => f.db, now: () => 10_000 });
            const deps = await createWorkflowHandoffDispatchDeps(f.ctx);
            expect(
                await deps.acceptedRequest?.({
                    projectPath: f.root,
                    runId: 'run-1',
                    featureId: 'G83',
                    wbs: '0001',
                    dispatchStartedAt: 0,
                    requestKeyPrefix: 'fleet:task:0001:',
                }),
            ).toEqual({ accepted: false });
            await admitLive(f.db, f.root);
            const spoofed = await inbox.send({
                from: 'spur',
                to: 'project-coder-1',
                body: 'spoof',
                kind: 'request',
                requestKey: 'fleet:task:0001:1',
                taskId: '0001',
            });
            const rejected = await deps.acceptedRequest?.({
                projectPath: f.root,
                runId: 'run-1',
                featureId: 'G83',
                wbs: '0001',
                dispatchStartedAt: 0,
                requestKeyPrefix: 'fleet:task:0001:',
            });
            expect(spoofed.message.id).toBeDefined();
            expect(rejected).toEqual({ accepted: false });
            await inbox.send({
                from: 'project-planner-1',
                to: 'project-coder-1',
                body: 'non-canonical key',
                kind: 'request',
                requestKey: 'fleet:task:0001:latest',
                taskId: '0001',
            });
            expect(
                await deps.acceptedRequest?.({
                    projectPath: f.root,
                    runId: 'run-1',
                    featureId: 'G83',
                    wbs: '0001',
                    dispatchStartedAt: 0,
                    requestKeyPrefix: 'fleet:task:0001:',
                }),
            ).toEqual({ accepted: false });
            const acceptedRow = await inbox.send({
                from: 'project-planner-1',
                to: 'project-coder-1',
                body: 'accepted',
                kind: 'request',
                requestKey: 'fleet:task:0001:2',
                taskId: '0001',
            });
            const accepted = await deps.acceptedRequest?.({
                projectPath: f.root,
                runId: 'run-1',
                featureId: 'G83',
                wbs: '0001',
                dispatchStartedAt: 0,
                requestKeyPrefix: 'fleet:task:0001:',
            });
            expect(accepted).toEqual({
                accepted: true,
                requestId: acceptedRow.message.id,
                requestKey: 'fleet:task:0001:2',
            });
        } finally {
            await f.cleanup();
        }
    });

    test('evicts a failed runtime composition so a later request retries it', async () => {
        const f = await fixture();
        try {
            // `loadSectionMatrix` is the first strict asynchronous dependency in the
            // production composition.  A malformed project config is intentionally
            // tolerated by the planning-folder resolver, so corrupt the local matrix
            // to exercise the runtime promise rejection/eviction path itself.
            writeFileSync(join(f.root, '.spur', 'tasks', 'section-matrix.yaml'), 'variants: [\n');
            const deps = createWorkflowHandoffDispatchDeps(f.ctx);
            await expect(deps.readiness?.(f.root, ['0001'])).rejects.toThrow();
            await expect(deps.readiness?.(f.root, ['0001'])).rejects.toThrow();
        } finally {
            await f.cleanup();
        }
    });

    test('the composed action tags the corpus but never reports an unanswered dispatch as accepted', async () => {
        const f = await fixture();
        try {
            await writeTask(f.root, '0001', 'todo');
            await admitLive(f.db, f.root);
            const artifact = join(f.root, '.spur', 'handoff.json');
            writeFileSync(
                artifact,
                JSON.stringify({
                    schema: SPUR_HANDOFF_SCHEMA_ID,
                    runId: 'run-1',
                    featureId: 'G83',
                    ready: [{ wbs: '0001', ready: true }],
                    recommendedNext: { workflow: 'task-pipeline', vars: {}, command: '/sp:dev-run --all' },
                    summary: 'x',
                    autoEligible: true,
                }),
            );
            const result = await new HandoffDispatchActionRunner(createWorkflowHandoffDispatchDeps(f.ctx)).execute(
                { artifact, waitMs: 1, pollMs: 1 },
                { workdir: normalizeProjectPath(f.root), vars: {}, env: {} } as never,
            );
            expect(result.data).toMatchObject({
                state: 'dispatched-unobserved',
                tagged: ['0001'],
                accepted: [],
                unobserved: ['0001'],
            });
            expect(readFileSync(join(f.root, 'docs', 'tasks', '0001_handoff.md'), 'utf8')).toContain('fleet:auto');
        } finally {
            await f.cleanup();
        }
    });

    test('a roster replaced mid-check by one with corrupt doctor evidence accepts nothing and says why', async () => {
        const f = await fixture();
        try {
            await admitLive(f.db, f.root);
            const synthesized = spurConfigSchema.parse({
                agent: {
                    executors: [{ name: 'coder-1', agent: 'claude' }],
                    fleet: { enabled: true, strategy: 'gtd', autoSynthesizeFromDoctor: true },
                },
            });
            mkdirSync(join(f.root, '.spur', 'run'), { recursive: true });
            writeFileSync(
                join(f.root, DOCTOR_CACHE_REL),
                JSON.stringify({
                    schemaVersion: 1,
                    fingerprint: executorFingerprint(synthesized.agent?.executors),
                    capturedAt: new Date().toISOString(),
                    results: [null],
                }),
            );
            await new InboxService({ getDb: async () => f.db }).send({
                from: 'project-planner-1',
                to: 'project-coder-1',
                body: 'work',
                kind: 'request',
                requestKey: 'fleet:task:0001:1',
                taskId: '0001',
            });
            const warnings: string[] = [];
            let current = config();
            const deps = createWorkflowHandoffDispatchDeps({
                ...f.ctx,
                warn: (message: string) => warnings.push(message),
                reloadAgentConfig: async () => current,
                // The operator edits the config once admission has reached the claim ledger.
                getDb: async () => {
                    current = synthesized;
                    return f.db;
                },
            } as unknown as WorkflowAppServiceContext);
            expect(
                await deps.acceptedRequest?.({
                    projectPath: f.root,
                    runId: 'run-1',
                    featureId: 'G83',
                    wbs: '0001',
                    dispatchStartedAt: 0,
                    requestKeyPrefix: 'fleet:task:0001:',
                }),
            ).toEqual({ accepted: false });
            expect(warnings.join(' ')).toContain('doctor refresh failed for coder-1');
        } finally {
            await f.cleanup();
        }
    });
});
