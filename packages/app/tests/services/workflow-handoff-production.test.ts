import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type SpurConfig, spurConfigSchema } from '@gobing-ai/spur-config';
import { ActionRunDao, createMigratedDb, InboxDao, ProjectClaimDao, ProjectStrategyDao } from '@gobing-ai/spur-domain';
import type { StateMachineWorkflowDef } from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { resolvePlanningFolders } from '../../src/config/planning-folders';
import { A2aTaskService, FleetService, ProjectRegistry, StrategyRuntime } from '../../src/index';
import type { AgentService } from '../../src/services/agent-service';
import { InboxService } from '../../src/services/inbox-service';
import { PlanningWriteService } from '../../src/services/planning-write-service';
import type { RuleService } from '../../src/services/rule-service';
import { loadSectionMatrix } from '../../src/services/section-matrix-loader';
import { TaskService } from '../../src/services/task-service';
import { WorkflowEngineFactory } from '../../src/services/workflow-engine-factory';
import type { WorkflowAppServiceContext } from '../../src/services/workflow-service';
import { laneBranch, WorktreeLaneService } from '../../src/services/worktree-lane-service';
import { SPUR_HANDOFF_SCHEMA_ID } from '../../src/workflow/handoff-schema';

const cleanups: Array<() => Promise<void>> = [];

function git(cwd: string, ...args: string[]): string {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
}

afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup();
});

function config(): SpurConfig {
    return spurConfigSchema.parse({
        tasks: {
            active: 'docs/tasks',
            folders: {
                'docs/tasks': { baseCounter: 0 },
            },
        },
        features: { dir: 'docs/features' },
        agent: {
            executors: [
                {
                    name: 'writer',
                    agent: 'claude',
                    disabled: false,
                    executionCapabilities: {
                        version: 1,
                        axes: { fsWrite: { state: 'available', provenance: 'native-known' } },
                    },
                },
                { name: 'review-profile', agent: 'claude', disabled: false },
            ],
            fleet: {
                enabled: true,
                strategy: 'gtd',
                orchestrator: 'planner',
                maxWriters: 1,
                members: [
                    { id: 'planner', role: 'planner', purpose: 'orchestrator', executor: 'writer' },
                    { id: 'coder', role: 'coder', executor: 'writer' },
                    { id: 'reviewer', role: 'reviewer', executor: 'review-profile' },
                ],
            },
        },
    });
}

async function fixture(taskStatus: 'todo' | 'wip' = 'todo'): Promise<{
    root: string;
    db: Awaited<ReturnType<typeof createMigratedDb>>;
    config: SpurConfig;
    artifact: string;
}> {
    const parent = await mkdtemp(join(tmpdir(), 'spur-handoff-production-'));
    const root = join(await realpath(parent), 'project');
    await mkdir(join(root, '.spur', 'run'), { recursive: true });
    await mkdir(join(root, '.spur', 'tasks'), { recursive: true });
    await mkdir(join(root, 'docs', 'tasks'), { recursive: true });
    await mkdir(join(root, 'docs', 'features'), { recursive: true });
    await writeFile(
        join(root, '.spur', 'config.yaml'),
        [
            'tasks:',
            '  active: docs/tasks',
            '  folders:',
            '    docs/tasks:',
            '      baseCounter: 0',
            'features:',
            '  dir: docs/features',
            '',
        ].join('\n'),
    );
    await writeFile(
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
            '      optional: [Solution, Testing, Review]',
            '',
        ].join('\n'),
    );
    await writeFile(
        join(root, 'docs', 'tasks', '0001_handoff.md'),
        `---
schema_version: 1
wbs: "0001"
name: "Handoff task"
status: ${taskStatus}
feature_id: G83
priority: P1
tags: []
created_at: "2026-12-08T00:00:00.000Z"
updated_at: "2026-12-08T00:00:00.000Z"
---

## 0001. Handoff task

### Background

The task is ready for the fleet.

### Acceptance Criteria

\`\`\`gherkin
Feature: Handoff task
  Scenario: accepted
    Given a live consumer
    When the task is handed off
    Then the request is accepted
\`\`\`

### Design

Use the existing lane.

### Plan

1. Dispatch the task.
`,
    );
    await writeFile(
        join(root, 'docs/features/G83_handoff.md'),
        `---
schema_version: 1
id: G83
name: Handoff
status: active
priority: P1
created_at: "2026-12-08T00:00:00.000Z"
updated_at: "2026-12-08T00:00:00.000Z"
---

# G83: Handoff

## Acceptance Criteria

\`\`\`gherkin
Feature: Handoff task
  Scenario: accepted
    Given a live consumer
    When the task is handed off
    Then the request is accepted
\`\`\`
`,
    );
    const artifact = join(root, '.spur', 'run', 'idea-handoff.json');
    await writeFile(
        artifact,
        `${JSON.stringify({
            schema: SPUR_HANDOFF_SCHEMA_ID,
            runId: 'handoff-production-1',
            featureId: 'G83',
            ready: [{ wbs: '0001', ready: true }],
            recommendedNext: {
                workflow: 'task-pipeline',
                vars: { wbs: '0001' },
                command: '/sp:dev-run 0001 --auto',
            },
            summary: 'ready',
            autoEligible: true,
        })}\n`,
    );
    await writeFile(join(root, '.gitignore'), '.spur/\n');
    git(root, 'init', '-q', '-b', 'main');
    git(root, '-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '-A');
    git(root, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
    const db = await createMigratedDb({ url: ':memory:' });
    await new ProjectStrategyDao(db).set(root, 'gtd');
    await new ProjectClaimDao(db).claim(root, 'orchestrator', 'project-planner', 60_000, 1);
    cleanups.push(async () => await rm(parent, { recursive: true, force: true }));
    return { root, db, config: config(), artifact };
}

function workflow(): StateMachineWorkflowDef {
    return {
        name: 'handoff-production',
        kind: 'state-machine',
        initialState: 'dispatch',
        states: [
            {
                id: 'dispatch',
                onEnter: [
                    {
                        kind: 'handoff.dispatch',
                        options: { handoffFile: '.spur/run/idea-handoff.json', waitMs: 2_000, pollMs: 5 },
                    },
                ],
            },
            { id: 'done' },
        ],
        transitions: [{ from: 'dispatch', to: 'done' }],
        terminalStates: ['done'],
    };
}

function context(f: Awaited<ReturnType<typeof fixture>>): WorkflowAppServiceContext {
    return {
        cwd: f.root,
        spurConfig: f.config,
        getDb: async () => f.db,
        agentService: () => ({ runTraced: async () => ({ exitCode: 0, stdout: '' }) }) as unknown as AgentService,
        ruleService: () => ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
        hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
    };
}

async function realHandoffRuntime(f: Awaited<ReturnType<typeof fixture>>): Promise<{
    tasks: import('../../src/services/task-service').TaskService;
    runtime: StrategyRuntime;
    lanes: WorktreeLaneService;
    inbox: InboxService;
}> {
    const fs = createNodeFileSystem(f.root);
    const planning = await resolvePlanningFolders(fs);
    const matrix = await loadSectionMatrix(f.root);
    const writeService = new PlanningWriteService({ fs });
    const tasks = new TaskService({
        fs,
        tasksDir: fs.resolve(planning.tasksDir),
        featuresDir: fs.resolve(planning.featuresDir),
        foldersConfig: planning.foldersConfig,
        writeService,
        sectionMatrix: matrix,
    });
    const fleet = new FleetService({
        cwd: f.root,
        fs,
        spurConfig: f.config,
        registry: new ProjectRegistry(join(f.root, '.spur', 'registry.json')),
        openDb: async () => f.db,
    });
    const inner = new A2aTaskService({
        getDb: async () => f.db,
        fs,
        runDir: join(f.root, '.spur', 'run'),
        cwd: f.root,
    });
    const dispatch = {
        send: inner.send.bind(inner),
        get: inner.get.bind(inner),
    };
    const runtime = new StrategyRuntime({
        openDb: async () => f.db,
        tasks,
        ready: async () => true,
        fleet,
        dependencyBlocked: async () => null,
        dispatch,
    });
    return {
        tasks,
        runtime,
        lanes: new WorktreeLaneService({ projectPath: f.root, getDb: async () => f.db }),
        inbox: new InboxService({ getDb: async () => f.db }),
    };
}

describe('1555 AC8 production workflow composition', () => {
    test('registered handoff action rejects a stale status through the real TaskCheckService', async () => {
        const f = await fixture('wip');
        const engine = await new WorkflowEngineFactory(context(f)).createEngineService();
        const result = await engine.run(workflow(), {
            runId: 'handoff-production-1',
            workdir: f.root,
            vars: {},
        });
        const rows = await new ActionRunDao(f.db).actionRowsByRunId('handoff-production-1');
        const handoff = rows.find((row) => row.kind === 'handoff.dispatch');
        const actionData = handoff?.result_json === null ? undefined : JSON.parse(handoff?.result_json ?? '{}');

        expect(result).toMatchObject({ status: 'done', finalState: 'done' });
        expect(handoff?.ok).toBe(1);
        expect(actionData?.data).toMatchObject({
            state: 'not-ready',
            tagged: [],
            accepted: [],
            unobserved: ['0001'],
        });
    });

    test('dispatches a tagged ready task through the real TaskService, FleetService, lane, and InboxService', async () => {
        const f = await fixture();
        const services = await realHandoffRuntime(f);
        const engine = new WorkflowEngineFactory(context(f)).createEngineService();
        const tick = (async () => {
            for (let attempt = 0; attempt < 200; attempt += 1) {
                const report = await services.runtime.tick(f.root, {
                    ownerEpoch: 1,
                    orchestratorId: 'project-planner',
                });
                if (report.dispatched.length > 0) return report;
                await Bun.sleep(5);
            }
            throw new Error(
                `real fleet tick never dispatched a tagged task: ${JSON.stringify(await new ActionRunDao(f.db).actionRowsByRunId('handoff-production-1'))}`,
            );
        })();
        const result = await (await engine).run(workflow(), {
            runId: 'handoff-production-1',
            workdir: f.root,
            vars: {},
        });
        await tick;
        const rows = await new ActionRunDao(f.db).actionRowsByRunId('handoff-production-1');
        const handoff = rows.find((row) => row.kind === 'handoff.dispatch');
        const actionData = handoff?.result_json === null ? undefined : JSON.parse(handoff?.result_json ?? '{}');
        const task = await services.tasks.show('0001');
        const messages = await new InboxDao(f.db).listByTask('0001');
        const lanes = await services.lanes.list();

        expect(result).toMatchObject({ status: 'done', finalState: 'done' });
        expect(handoff?.ok).toBe(1);
        expect(actionData?.data).toMatchObject({
            state: 'dispatched',
            tagged: ['0001'],
            accepted: ['0001'],
            unobserved: [],
        });
        expect(actionData?.data.acceptedRequests).toEqual([
            expect.objectContaining({ requestKey: 'fleet:task:0001:1' }),
        ]);
        expect(task.frontmatter.tags).toEqual(['fleet:auto']);
        expect(messages).toHaveLength(1);
        expect(messages[0]).toMatchObject({
            fromId: 'project-planner',
            toId: 'project-coder',
            requestKey: 'fleet:task:0001:1',
            kind: 'request',
        });
        expect(lanes.map((lane) => lane.branch)).toEqual([laneBranch('0001', 1)]);
        services.runtime.stop();
    });
});
