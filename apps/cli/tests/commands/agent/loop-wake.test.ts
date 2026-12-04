/**
 * Task 0839 — event-driven orchestrator wakeup (wake-then-drain).
 *
 * The loop waits on the `system_events` ledger (R4) for one of four wake
 * sources (R1) and drains only after a wake or the `--poll` backstop (R5);
 * an idle wake records an operator-readable hold row, on-change-only (R3).
 * The backstop here is deliberately long (`5000`): a test that passes fast
 * proves the WAKE ended the wait — a regression to unconditional sleeping
 * hangs into the bun test timeout instead of passing slowly.
 */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _resetAgentServiceShimsForTest, FleetService, InboxService, type SystemEventBus } from '@gobing-ai/spur-app';
import { spurConfigSchema } from '@gobing-ai/spur-config';
import { loadSpurConfig } from '@gobing-ai/spur-config/loader';
import {
    CoordinationRunDao,
    createMigratedDb,
    type DbAdapter,
    ProjectClaimDao,
    ProjectStrategyDao,
    SystemEventDao,
} from '@gobing-ai/spur-domain';
import { EventBus } from '@gobing-ai/ts-infra';
import { runAgentLoop } from '../../../src/commands/agent';
import { makeCheckService } from '../../../src/commands/task';
import { type CliContext, createCliContext } from '../../../src/context';
import type { CommandOutput } from '../../../src/output';
import { attachSystemEventLedger } from '../../../src/system-event-ledger';
import { inboxFixture } from '../../helpers';

function captureOutput(): CommandOutput & { stdout: string[]; stderr: string[] } {
    const stdout: string[] = [];
    const stderr: string[] = [];
    return {
        stdout,
        stderr,
        write: (msg: string) => {
            stdout.push(msg);
        },
        error: (msg: string) => {
            stderr.push(msg);
        },
    };
}

interface WakeRig {
    ctx: CliContext;
    customCtx: CliContext;
    db: DbAdapter;
    dao: SystemEventDao;
    inbox: ReturnType<typeof inboxFixture>;
    tempDir: string;
    output: CommandOutput & { stdout: string[]; stderr: string[] };
    run: ReturnType<typeof mock>;
    cleanup: () => void;
}

/** Temp project + migrated in-memory db + loop context whose `run` is a mock. */
async function makeRig(opts?: { corpus?: boolean }): Promise<WakeRig> {
    const tempDir = mkdtempSync(join(tmpdir(), 'spur-agent-wake-'));
    const db = await createMigratedDb({ url: ':memory:' });
    const output = captureOutput();
    // 0858: the fleet lives in the project config, so the rig resolves on-disk
    // configs the way the CLI composition root does.
    const ctx = createCliContext({
        cwd: tempDir,
        output,
        db,
        loadAgentConfig: (root: string) => loadSpurConfig(root),
        // The spec's executor binding: a runner-unknown agent keeps the loop on one-shot drains.
        spurConfig: spurConfigSchema.parse({ agent: { executors: [{ name: 'claude-code', agent: 'claude-code' }] } }),
    });
    const team = new FleetService({ ...ctx, openDb: () => ctx.getDb() });
    await team.createAgentSpec({ id: 'wake-worker', type: 'claude-code', executor: 'claude-code' });
    if (opts?.corpus === true) {
        // Minimal planning corpus so `recordIdleHold` can produce REAL holds
        // (the default `rest` strategy holds every ready candidate).
        mkdirSync(join(tempDir, 'docs', 'tasks'), { recursive: true });
        writeFileSync(
            join(tempDir, 'docs', 'tasks', '0840_wake-target.md'),
            [
                '---',
                'schema_version: 1',
                'name: Wake target',
                'status: todo',
                'template: feature-impl',
                'created_at: 2026-09-12T00:00:00.000Z',
                '---',
                '',
                '# Wake target',
                '',
                'Body.',
                '',
            ].join('\n'),
        );
    }
    const run = mock((_prompt: string | undefined) => Promise.resolve(0));
    const customCtx = {
        ...ctx,
        agentService: (serviceOptions?: { events?: { emit: (name: string, payload: unknown) => void } }) =>
            ({
                run: (prompt: string | undefined) => {
                    // The real runner emits the acceptance lifecycle event; the
                    // mock fires it on the loop's bus so claims settle `delivered`.
                    serviceOptions?.events?.emit('agent.invoke.start', {
                        agent: 'wake-worker',
                        operation: 'prompt',
                        severity: 'info',
                    });
                    return run(prompt);
                },
            }) as unknown as ReturnType<CliContext['agentService']>,
    };
    return {
        ctx,
        customCtx,
        db,
        dao: new SystemEventDao(db),
        inbox: inboxFixture(db),
        tempDir,
        output,
        run,
        cleanup: () => rmSync(tempDir, { recursive: true, force: true }),
    };
}

/** Insert a ledger row directly (producer emissions are covered in packages/app tests). */
async function insertWake(rig: WakeRig, eventName: string, payload: Record<string, unknown>): Promise<void> {
    await rig.dao.insert({
        id: crypto.randomUUID(),
        event_name: eventName,
        occurred_at: new Date().toISOString(),
        actor: 'test',
        payload_json: JSON.stringify(payload),
    });
}

/**
 * Run ONE loop iteration against a long backstop, inserting the wake event once
 * the loop is inside its wait. Returns the elapsed ms — a passing wake wait is
 * fast; only a broken wake falls through to the 5s backstop.
 */
async function runOneWokenIteration(
    rig: WakeRig,
    insert: (rig: WakeRig) => Promise<void>,
    flags: Record<string, string | boolean> = {},
): Promise<number> {
    const started = Date.now();
    const loop = runAgentLoop(rig.customCtx, { spec: 'wake-worker', poll: '5000', ...flags }, { maxIterations: 1 });
    await new Promise((resolve) => setTimeout(resolve, 50)); // let the loop reach its wait
    await insert(rig);
    const code = await loop;
    expect(code).toBe(0);
    return Date.now() - started;
}

beforeEach(() => {
    _resetAgentServiceShimsForTest();
});

describe('agent loop wake sources (0839 R1)', () => {
    test('message.sent wakes the loop: the queued request drains and runs once', async () => {
        // The organic human-request path: a ledger-attached AgentCoordinationService send
        // persists the `message.sent` fact, the wake drains the inbox, and the
        // agent runs with the body — no polling tick in between.
        const rig = await makeRig();
        try {
            const bus = new EventBus() as SystemEventBus;
            await attachSystemEventLedger(bus, rig.ctx);
            const team = new InboxService({ getDb: () => rig.ctx.getDb() });

            const elapsed = await runOneWokenIteration(rig, async () => {
                await team.sendMessage('operator', 'wake-worker', 'wake up and process task #7');
            });
            expect(elapsed).toBeLessThan(2500); // woke on the event, not the backstop
            expect(rig.run).toHaveBeenCalledTimes(1);
            const prompt = rig.run.mock.calls[0]?.[0] as string;
            expect(prompt).toContain('wake up and process task #7');
            // Work ran — no idle hold row accompanies a dispatch.
            expect(await rig.dao.query({ names: ['fleet.idle-hold'], limit: 10 })).toHaveLength(0);
        } finally {
            rig.cleanup();
        }
    });

    test('strategy.changed wakes the loop (R1 strategy change)', async () => {
        const rig = await makeRig();
        try {
            const elapsed = await runOneWokenIteration(rig, (r) =>
                insertWake(r, 'strategy.changed', { projectPath: r.tempDir, strategy: 'gtd', version: 2 }),
            );
            expect(elapsed).toBeLessThan(2500);
            expect(rig.run).toHaveBeenCalledTimes(0); // wake, drain empty — no dispatch
        } finally {
            rig.cleanup();
        }
    });

    test.each(['task.created', 'task.updated', 'message.replied'])('%s wakes the loop', async (name) => {
        const rig = await makeRig();
        try {
            expect(await runOneWokenIteration(rig, (r) => insertWake(r, name, {}))).toBeLessThan(2500);
            expect(rig.run).toHaveBeenCalledTimes(0);
        } finally {
            rig.cleanup();
        }
    });

    test('a plain CLI sender persists the wake without an injected event bus', async () => {
        const rig = await makeRig();
        try {
            const team = new InboxService({ getDb: () => rig.ctx.getDb() });
            expect(
                await runOneWokenIteration(rig, async () => {
                    await team.sendMessage('operator', 'wake-worker', 'CLI request');
                }),
            ).toBeLessThan(2500);
            expect(rig.run).toHaveBeenCalledTimes(1);
        } finally {
            rig.cleanup();
        }
    });

    test('fleet.capacity.changed wakes the loop (R1 capacity change)', async () => {
        const rig = await makeRig();
        try {
            const elapsed = await runOneWokenIteration(rig, (r) =>
                insertWake(r, 'fleet.capacity.changed', {
                    projectPath: r.tempDir,
                    change: 'release',
                    holderId: 'other-orchestrator',
                }),
            );
            expect(elapsed).toBeLessThan(2500);
            expect(rig.run).toHaveBeenCalledTimes(0);
        } finally {
            rig.cleanup();
        }
    });

    test('agent.invoke.exit wakes the loop (R1 completion receipt)', async () => {
        const rig = await makeRig();
        try {
            const elapsed = await runOneWokenIteration(rig, (r) =>
                insertWake(r, 'agent.invoke.exit', {
                    agent: 'wake-worker',
                    operation: 'drain',
                    exitCode: 0,
                    runId: crypto.randomUUID(),
                }),
            );
            expect(elapsed).toBeLessThan(2500);
            expect(rig.run).toHaveBeenCalledTimes(0);
        } finally {
            rig.cleanup();
        }
    });
});

describe('agent loop backstop and idle holds (0839 R3/R5)', () => {
    test('a declared fleet in rest delivers a queued message but dispatches nothing (0838 R2 / G71 R1)', async () => {
        const rig = await makeRig({ corpus: true });
        try {
            writeFileSync(join(rig.tempDir, '.spur', 'config.yaml'), 'agent:\n  fleet:\n    members: []\n');
            await new ProjectStrategyDao(rig.db).set(realpathSync(rig.tempDir), 'rest');
            await rig.inbox.enqueue('operator', 'wake-worker', 'queued assignment');
            await runAgentLoop(rig.customCtx, { spec: 'wake-worker', poll: '10' }, { maxIterations: 1 });
            // G71 R1: a member DRAINS its inbox — delivery is not dispatch, so the message is
            // consumed instead of sitting queued forever (the old bypass).
            expect((await rig.inbox.inbox('wake-worker'))[0]?.status).not.toBe('queued');
            // `rest` still dispatches nothing: no keyed fleet dispatch was enqueued for anyone.
            const all = await rig.inbox.inbox('wake-worker');
            expect(all.some((m) => (m.requestKey ?? '').startsWith('fleet:task:'))).toBe(false);
        } finally {
            rig.cleanup();
        }
    });
    test('backstop still drains a pre-queued message when no wake event arrives (R5)', async () => {
        const rig = await makeRig();
        try {
            // Inbox row only — no ledger event, so the drain is backstop-driven.
            await rig.inbox.enqueue('operator', 'wake-worker', 'queued before the loop started');
            const code = await runAgentLoop(rig.customCtx, { spec: 'wake-worker', poll: '100' }, { maxIterations: 1 });
            expect(code).toBe(0);
            expect(rig.run).toHaveBeenCalledTimes(1);
            expect(rig.run.mock.calls[0]?.[0]).toContain('queued before the loop started');
        } finally {
            rig.cleanup();
        }
    });

    test('steady idle writes exactly ONE hold row across three wakes (on-change-only, R3)', async () => {
        const rig = await makeRig({ corpus: true });
        try {
            const code = await runAgentLoop(rig.customCtx, { spec: 'wake-worker', poll: '50' }, { maxIterations: 3 });
            expect(code).toBe(0);
            expect(rig.run).toHaveBeenCalledTimes(0); // idle wakes dispatch nothing (R2)
            const rows = await rig.dao.query({ names: ['fleet.idle-hold'], limit: 10 });
            expect(rows).toHaveLength(1);
            const payload = JSON.parse(rows[0]?.payload_json ?? '{}') as {
                projectPath: string;
                source: string;
                holdKey: string;
                holds: Array<{ wbs: string; reason: string }>;
            };
            expect(payload.projectPath).toBe(realpathSync(rig.tempDir));
            expect(payload.source).toBe('backstop-timeout');
            expect(payload.holds).toEqual([{ wbs: '0840', reason: 'rest-after-drain' }]);
            expect(payload.holdKey).toBe('0840:rest-after-drain');
            expect(rows[0]?.actor).toBe('wake-worker');
        } finally {
            rig.cleanup();
        }
    });

    test('a run resets the hold: the next idle stretch writes a fresh row (R3)', async () => {
        const rig = await makeRig({ corpus: true });
        try {
            // it1: backstop → empty drain → hold row 1. Then a request arrives:
            // the event wakes the loop, work runs, the hold key resets. it3:
            // backstop → empty drain → a fresh hold row despite the same reason.
            const loop = runAgentLoop(rig.customCtx, { spec: 'wake-worker', poll: '100' }, { maxIterations: 3 });
            // Wait for iteration 1's hold row, then deliver the request.
            const deadline = Date.now() + 5000;
            while ((await rig.dao.query({ names: ['fleet.idle-hold'], limit: 10 })).length === 0) {
                if (Date.now() > deadline) throw new Error('no hold row after first idle wake');
                await new Promise((resolve) => setTimeout(resolve, 25));
            }
            await rig.inbox.enqueue('operator', 'wake-worker', 'resetting work');
            await insertWake(rig, 'message.sent', { msgId: 'm1', fromId: 'operator', toId: 'wake-worker' });
            const code = await loop;
            expect(code).toBe(0);
            expect(rig.run).toHaveBeenCalledTimes(1);
            const rows = await rig.dao.query({ names: ['fleet.idle-hold'], limit: 10 });
            expect(rows).toHaveLength(2);
            const secondPayload = JSON.parse(rows[1]?.payload_json ?? '{}') as { holdKey: string };
            expect(secondPayload.holdKey).toBe('0840:rest-after-drain'); // same reason, fresh row
        } finally {
            rig.cleanup();
        }
    });

    test('the cursor never replays: an idle iteration after a run does not re-run (R4)', async () => {
        const rig = await makeRig();
        try {
            // it1: backstop → drains and runs the pre-queued message.
            // it2: the consumed event is behind the cursor and the message is
            // settled → no re-run, no replay.
            await rig.inbox.enqueue('operator', 'wake-worker', 'run exactly once');
            const code = await runAgentLoop(rig.customCtx, { spec: 'wake-worker', poll: '100' }, { maxIterations: 2 });
            expect(code).toBe(0);
            expect(rig.run).toHaveBeenCalledTimes(1);
        } finally {
            rig.cleanup();
        }
    });
});

test('G71 GTD without an orchestrator delivers a message but dispatches no task', async () => {
    const rig = await makeRig({ corpus: true });
    try {
        writeFileSync(join(rig.tempDir, '.spur', 'config.yaml'), 'agent:\n  fleet:\n    members: []\n');
        await new ProjectStrategyDao(rig.db).set(realpathSync(rig.tempDir), 'gtd');
        await rig.inbox.enqueue('operator', 'wake-worker', 'operator message');
        await runAgentLoop(rig.customCtx, { spec: 'wake-worker', poll: '1' }, { maxIterations: 1 });
        // G71 R1: the member drains its own inbox — an operator message is delivery, not
        // dispatch, and no orchestrator is needed to hand it over.
        expect((await rig.inbox.inbox('wake-worker'))[0]?.status).not.toBe('queued');
        // Dispatch still belongs to the deterministic tick, which has no live orchestrator
        // claim here: nothing keyed was enqueued, so no task work started.
        const all = await rig.inbox.inbox('wake-worker');
        expect(all.some((m) => (m.requestKey ?? '').startsWith('fleet:task:'))).toBe(false);
    } finally {
        rig.cleanup();
    }
});

test('G71 production loop claims ownership, dispatches gated tasks through the inbox and does not redispatch a settled attempt', async () => {
    const base = mkdtempSync(join(tmpdir(), 'spur-gtd-'));
    const project = join(base, 'proj');
    mkdirSync(join(project, '.spur'), { recursive: true });
    mkdirSync(join(project, 'docs', 'tasks'), { recursive: true });
    mkdirSync(join(project, 'docs', 'features'), { recursive: true });
    writeFileSync(join(project, 'docs/features/G62_fixture.md'), '# G62 Fixture\n');
    const db = await createMigratedDb({ url: ':memory:' });
    const previous = process.cwd();
    const output = captureOutput();
    const config = spurConfigSchema.parse({
        agent: {
            // 0858: the roster is part of the project config the ctx threads.
            fleet: {
                enabled: true,
                orchestrator: 'lead',
                members: [
                    { id: 'lead', role: 'planner', purpose: 'orchestrator', executor: 'writer' },
                    { id: 'coder', role: 'coder', executor: 'writer' },
                ],
            },
            executors: [
                {
                    name: 'writer',
                    agent: 'pi',
                    executionCapabilities: {
                        version: 1,
                        axes: { fsWrite: { state: 'available', provenance: 'native-known' } },
                    },
                },
            ],
        },
    });
    const ctx = createCliContext({ cwd: project, output, db, spurConfig: config });
    const claims = new ProjectClaimDao(db);
    const runs = new CoordinationRunDao(db);
    try {
        process.chdir(project);
        const path = realpathSync(project);
        const team = new FleetService({ ...ctx, openDb: () => ctx.getDb() });
        await team.createAgentSpec({ id: 'proj-lead', type: 'pi', executor: 'pi' });
        await team.createAgentSpec({ id: 'proj-coder', type: 'pi', executor: 'pi' });
        for (const [wbs, tags, body, dependencies] of [
            ['0841', '[fleet:auto]', '### Plan\n\n- [ ] Inspect the supplied fixture and record its result.', '[]'],
            ['0842', '[]', '### Plan\n\n- [ ] Inspect the supplied fixture and record its result.', '[]'],
            ['0843', '[fleet:auto]', '', '[]'],
            [
                '0844',
                '[fleet:auto]',
                '### Plan\n\n- [ ] Inspect the supplied fixture and record its result.',
                '["0842"]',
            ],
        ]) {
            writeFileSync(
                join(project, 'docs', 'tasks', `${wbs}_fixture.md`),
                `---\nschema_version: 1\nname: Fixture ${wbs}\nstatus: todo\ntemplate: meta\nfeature_id: G62\nupdated_at: 2026-09-12T00:00:00.000Z\ncreated_at: 2026-09-12T00:00:00.000Z\ntags: ${tags}\ndependencies: ${dependencies}\n---\n\n## ${wbs}. Fixture ${wbs}\n\n### Background\n\nInspect this local fixture to exercise managed dispatch through the real task readiness checker.\n\n${body}\n`,
            );
        }
        const readiness = await (await makeCheckService(ctx)).check(
            join(project, 'docs/tasks/0841_fixture.md'),
            '0841',
            { asStatus: 'wip', strict: true },
        );
        expect(readiness.findings).toEqual([]);
        await new ProjectStrategyDao(db).set(path, 'gtd');
        // G71 R5: the orchestrator must not need a working agentService at all — it
        // enqueues a keyed dispatch and never runs member work in its own process.
        const managed: CliContext = {
            ...ctx,
            agentService: () =>
                ({
                    run: async () => 0,
                    runTraced: async () => {
                        throw new Error('the orchestrator must never run member work in-process (G71 R1)');
                    },
                }) as unknown as ReturnType<CliContext['agentService']>,
        };
        const inbox = inboxFixture(db);
        expect(await runAgentLoop(managed, { spec: 'proj-lead', poll: '1' }, { maxIterations: 1 })).toBe(0);
        const sent = await inbox.inbox('proj-coder');
        expect(sent.map((message) => message.requestKey)).toEqual(['fleet:task:0841:1']);
        expect((await claims.get(path, 'write'))?.holderId).toBe('proj-coder');

        // The member ran and its completion receipt is the run row linked to the message.
        const messageId = sent[0]?.id ?? '';
        await runs.insertStart({
            specId: 'proj-coder',
            agentKind: 'pi',
            processId: null,
            runId: 'gtd-run',
            generation: 1,
            startedAt: new Date().toISOString(),
            messageIds: [messageId],
            taskId: '0841',
        });
        await runs.updateExit('gtd-run', 'exited', new Date().toISOString(), '[]', {
            messageIds: [messageId],
            taskId: '0841',
            outcome: 'run-exit-only',
        });

        // A later loop settles the dispatch and — because the attempt is definite and
        // completed — never re-dispatches it, even across a restart.
        expect(await runAgentLoop(managed, { spec: 'proj-lead', poll: '1' }, { maxIterations: 1 })).toBe(0);
        expect(await claims.get(path, 'write')).toBeNull();
        expect((await inbox.inbox('proj-coder')).map((message) => message.requestKey)).toEqual(['fleet:task:0841:1']);
        expect(await runAgentLoop(managed, { spec: 'proj-lead', poll: '1' }, { maxIterations: 1 })).toBe(0);
        expect((await inbox.inbox('proj-coder')).length).toBe(1);
        const holds = await new SystemEventDao(db).query({ names: ['fleet.idle-hold'], limit: 1 });
        expect(holds[0]?.payload_json).toContain('unauthorized');
        expect(holds[0]?.payload_json).toContain('not-ready');
        expect(holds[0]?.payload_json).toContain('unmet-dependency');
    } finally {
        process.chdir(previous);
        await db.close();
        rmSync(base, { recursive: true, force: true });
    }
});

test('G71 a member failure is read from the receipt: definite failed retries under the cap, never silently', async () => {
    const base = mkdtempSync(join(tmpdir(), 'spur-gtd-fail-'));
    const project = join(base, 'proj');
    mkdirSync(join(project, '.spur'), { recursive: true });
    mkdirSync(join(project, 'docs', 'tasks'), { recursive: true });
    mkdirSync(join(project, 'docs', 'features'), { recursive: true });
    writeFileSync(join(project, 'docs/features/G62_fixture.md'), '# G62 Fixture\n');
    const db = await createMigratedDb({ url: ':memory:' });
    const previous = process.cwd();
    const output = captureOutput();
    const config = spurConfigSchema.parse({
        agent: {
            fleet: {
                enabled: true,
                orchestrator: 'lead',
                members: [
                    { id: 'lead', role: 'planner', purpose: 'orchestrator', executor: 'writer' },
                    { id: 'coder', role: 'coder', executor: 'writer' },
                ],
            },
            executors: [
                {
                    name: 'writer',
                    agent: 'pi',
                    executionCapabilities: {
                        version: 1,
                        axes: { fsWrite: { state: 'available', provenance: 'native-known' } },
                    },
                },
            ],
        },
    });
    const ctx = createCliContext({ cwd: project, output, db, spurConfig: config });
    const claims = new ProjectClaimDao(db);
    const runs = new CoordinationRunDao(db);
    try {
        process.chdir(project);
        const path = realpathSync(project);
        const team = new FleetService({ ...ctx, openDb: () => ctx.getDb() });
        await team.createAgentSpec({ id: 'proj-lead', type: 'pi', executor: 'pi' });
        await team.createAgentSpec({ id: 'proj-coder', type: 'pi', executor: 'pi' });
        writeFileSync(
            join(project, 'docs', 'tasks', '0841_fixture.md'),
            `---\nschema_version: 1\nname: Fixture 0841\nstatus: todo\ntemplate: meta\nfeature_id: G62\nupdated_at: 2026-09-12T00:00:00.000Z\ncreated_at: 2026-09-12T00:00:00.000Z\ntags: [fleet:auto]\ndependencies: []\n---\n\n## 0841. Fixture 0841\n\n### Background\n\nInspect this local fixture to exercise managed dispatch through the real task readiness checker.\n\n### Plan\n\n- [ ] Inspect the supplied fixture and record its result.\n`,
        );
        await new ProjectStrategyDao(db).set(path, 'gtd');
        const managed: CliContext = {
            ...ctx,
            agentService: () =>
                ({
                    run: async () => 0,
                    runTraced: async () => {
                        throw new Error('the orchestrator must never run member work in-process (G71 R1)');
                    },
                }) as unknown as ReturnType<CliContext['agentService']>,
        };
        const inbox = inboxFixture(db);
        await runAgentLoop(managed, { spec: 'proj-lead', poll: '1' }, { maxIterations: 1 });
        const [first] = await inbox.inbox('proj-coder');
        expect(first?.requestKey).toBe('fleet:task:0841:1');
        expect((await claims.get(path, 'write'))?.holderId).toBe('proj-coder');
        // The member's run errored (e.g. a provider rejection). That is a DEFINITE
        // receipt, so a retry is authorized — the next attempt is a new key.
        const messageId = first?.id ?? '';
        await runs.insertStart({
            specId: 'proj-coder',
            agentKind: 'pi',
            processId: null,
            runId: 'gtd-fail-1',
            generation: 1,
            startedAt: new Date().toISOString(),
            messageIds: [messageId],
            taskId: '0841',
        });
        await runs.updateExit('gtd-fail-1', 'errored', new Date().toISOString(), '[]', {
            messageIds: [messageId],
            taskId: '0841',
            outcome: 'errored',
        });
        await runAgentLoop(managed, { spec: 'proj-lead', poll: '1' }, { maxIterations: 2 });
        const keys = (await inbox.inbox('proj-coder')).map((message) => message.requestKey);
        expect(keys).toContain('fleet:task:0841:2');
    } finally {
        process.chdir(previous);
        await db.close();
        rmSync(base, { recursive: true, force: true });
    }
});
