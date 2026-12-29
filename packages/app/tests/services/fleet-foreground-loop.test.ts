import { describe, expect, test } from 'bun:test';
import {
    type ForegroundBatchContext,
    runForegroundBatch,
    runForegroundTicks,
} from '../../src/services/fleet-foreground-loop';

describe('G81 1514 — sequential foreground batch loop', () => {
    test('runs only frozen ordered tasks through host work-item/receipt protocol with cap=1 and excludes unrelated tasks', async () => {
        const events: string[] = [];
        const tasks = [
            { wbs: '0001', dependencies: [] as string[], status: 'todo' },
            { wbs: '0002', dependencies: ['0001'], status: 'todo' },
            { wbs: '9999', dependencies: [] as string[], status: 'todo', tags: ['fleet:auto'] },
        ];
        const context: ForegroundBatchContext = {
            orderedTaskIds: ['0001', '0002'],
            maxWriters: 1,
            executor: 'host',
            batchId: 'batch-host-1',
        };
        let activeWriters = 0;
        let maxObservedWriters = 0;
        const result = await runForegroundBatch(context, {
            listTasks: async () => tasks,
            dispatchTask: async (wbs) => {
                activeWriters += 1;
                maxObservedWriters = Math.max(maxObservedWriters, activeWriters);
                events.push(`start:${wbs}`);
                // Simulate host pause/resume on 0001 before settling
                if (wbs === '0001') events.push('pause-resume:0001');
                const row = tasks.find((t) => t.wbs === wbs);
                if (row) row.status = 'done';
                activeWriters -= 1;
                events.push(`done:${wbs}`);
                return { wbs, status: 'done' };
            },
        });
        expect(result.end).toBe('completed');
        expect(maxObservedWriters).toBe(1);
        expect(events).toEqual(['start:0001', 'pause-resume:0001', 'done:0001', 'start:0002', 'done:0002']);
        expect(result.outcomes.map((o) => [o.wbs, o.status])).toEqual([
            ['0001', 'done'],
            ['0002', 'done'],
        ]);
        expect(tasks.find((t) => t.wbs === '9999')?.status).toBe('todo');
    });

    test('halts on failure by default without running dependents, and stops on fence loss', async () => {
        const tasks = [
            { wbs: '0001', dependencies: [] as string[], status: 'todo' },
            { wbs: '0002', dependencies: ['0001'], status: 'todo' },
            { wbs: '0003', dependencies: [] as string[], status: 'todo' },
        ];
        const halted = await runForegroundBatch(
            { orderedTaskIds: ['0001', '0002', '0003'], maxWriters: 1, executor: 'host', batchId: 'batch-halt' },
            {
                listTasks: async () => tasks,
                dispatchTask: async (wbs) => ({ wbs, status: 'failed', reason: 'gate red' }),
            },
        );
        expect(halted.end).toBe('halted');
        expect(halted.outcomes).toEqual([{ wbs: '0001', status: 'failed', reason: 'gate red' }]);

        let checks = 0;
        const fenced = await runForegroundBatch(
            { orderedTaskIds: ['0001', '0003'], maxWriters: 1, executor: 'host', batchId: 'batch-fence' },
            {
                listTasks: async () => tasks,
                healthy: async () => {
                    checks += 1;
                    return checks === 1;
                },
                dispatchTask: async (wbs) => ({ wbs, status: 'done' }),
            },
        );
        expect(fenced.end).toBe('fence-lost');
        expect(fenced.outcomes).toHaveLength(1);
    });

    test('runForegroundTicks preserves existing tick/observe behavior', async () => {
        const ticks: number[] = [];
        for await (const iter of runForegroundTicks(
            '/tmp/proj',
            {
                tick: async () => ({ dispatched: [], holds: [] }),
                observe: async () => ({}) as never,
            },
            { ownerEpoch: 1, orchestratorId: 'orch', maxIdleTicks: 2, tickIntervalMs: 1 },
        )) {
            ticks.push(iter.tick);
        }
        expect(ticks).toEqual([1, 2]);
    });

    test('covers aborted/fence-lost ticks, parallelRefusal, fleetReportRows, and renderFleetBatchReport', async () => {
        const { runForegroundTicks, parallelRefusal, fleetReportRows, renderFleetBatchReport } = await import(
            '../../src/services/fleet-foreground-loop'
        );
        const controller = new AbortController();
        controller.abort();
        const abortedTicks: unknown[] = [];
        for await (const tick of runForegroundTicks(
            '/tmp',
            {
                tick: async () => ({ dispatched: [], holds: [] }),
                observe: async () => ({}) as never,
            },
            { ownerEpoch: 1, orchestratorId: 'orch', signal: controller.signal },
        )) {
            abortedTicks.push(tick);
        }
        expect((abortedTicks[0] as { end?: string }).end).toBe('aborted');

        const fenceTicks: unknown[] = [];
        for await (const tick of runForegroundTicks(
            '/tmp',
            {
                tick: async () => ({ dispatched: [], holds: [] }),
                observe: async () => ({}) as never,
            },
            { ownerEpoch: 1, orchestratorId: 'orch', healthy: async () => false },
        )) {
            fenceTicks.push(tick);
        }
        expect((fenceTicks[0] as { end?: string }).end).toBe('fence-lost');

        expect(parallelRefusal(null)).toContain('enabled fleet');
        expect(parallelRefusal({ enabled: true, members: [{ role: 'reviewer' }] })).toContain('coder member');
        expect(parallelRefusal({ enabled: true, members: [{ role: 'coder' }] })).toContain('maxWriters');
        expect(parallelRefusal({ enabled: true, members: [{ role: 'coder' }], maxWriters: 2 })).toBeNull();

        const rows = fleetReportRows([
            {
                id: 1,
                sequence: 1,
                occurred_at: '2026-12-03T00:00:00.000Z',
                event_name: 'fleet.task.integrated',
                actor: 'orch',
                payload_json: JSON.stringify({ wbs: '1001', attempt: 1, baseAfter: 'abcdef123456' }),
            },
            {
                id: 2,
                sequence: 2,
                occurred_at: '2026-12-03T00:00:01.000Z',
                event_name: 'fleet.lane.held',
                actor: 'orch',
                payload_json: JSON.stringify({ wbs: '1002', reason: 'file-overlap' }),
            },
            {
                id: 3,
                sequence: 3,
                occurred_at: '2026-12-03T00:00:02.000Z',
                event_name: 'fleet.lane.opened',
                actor: 'orch',
                payload_json: JSON.stringify({ wbs: '1003', path: '/tmp/lane' }),
            },
        ] as unknown as Parameters<typeof fleetReportRows>[0]);
        expect(rows).toHaveLength(3);
        expect(renderFleetBatchReport([])).toContain('No fleet events');
        expect(renderFleetBatchReport(rows)).toContain('landed at abcdef1');

        const { runForegroundBatch } = await import('../../src/services/fleet-foreground-loop');
        const abort2 = new AbortController();
        abort2.abort();
        const batchAbort = await runForegroundBatch(
            { orderedTaskIds: ['1001'], batchId: 'b-abort', maxWriters: 1, executor: 'host' },
            {
                signal: abort2.signal,
                listTasks: async () => [{ wbs: '1001', dependencies: [], status: 'todo' }],
                dispatchTask: async (wbs) => ({ wbs, status: 'done' }),
            },
        );
        expect(batchAbort.end).toBe('aborted');

        const batchKeepGoing = await runForegroundBatch(
            { orderedTaskIds: ['1001', '1002'], batchId: 'b-kg', maxWriters: 1, executor: 'host' },
            {
                keepGoing: true,
                listTasks: async () => [
                    { wbs: '1001', dependencies: [], status: 'todo' },
                    { wbs: '1002', dependencies: ['1001'], status: 'todo' },
                ],
                dispatchTask: async (wbs) => ({ wbs, status: 'failed', reason: 'boom' }),
            },
        );
        expect(batchKeepGoing.end).toBe('completed');
        expect(batchKeepGoing.outcomes[1]?.status).toBe('skipped');

        const batchPaused = await runForegroundBatch(
            { orderedTaskIds: ['1001'], batchId: 'b-pause', maxWriters: 1, executor: 'host' },
            {
                listTasks: async () => [{ wbs: '1001', dependencies: [], status: 'todo' }],
                dispatchTask: async (wbs) => ({ wbs, status: 'paused', runId: 'r-1' }),
            },
        );
        expect(batchPaused.end).toBe('paused');
    });
});

describe('G811 1747 — foreground batch prerequisite ordering', () => {
    test('AC1 — a dependent never overlaps its prerequisite at cap 2 (req: R1)', async () => {
        const events: string[] = [];
        let active = 0;
        let maxActive = 0;
        const tasks = [
            { wbs: '0001', dependencies: [] as string[], status: 'todo' },
            { wbs: '0002', dependencies: ['0001'], status: 'todo' },
        ];
        const result = await runForegroundBatch(
            { orderedTaskIds: ['0001', '0002'], maxWriters: 2, executor: 'host', batchId: 'b-dep-cap2' },
            {
                listTasks: async () => tasks,
                dispatchTask: async (wbs) => {
                    active += 1;
                    maxActive = Math.max(maxActive, active);
                    events.push(`start:${wbs}`);
                    await Promise.resolve();
                    events.push(`done:${wbs}`);
                    active -= 1;
                    return { wbs, status: 'done' };
                },
            },
        );
        expect(result.end).toBe('completed');
        expect(maxActive).toBe(1);
        expect(events).toEqual(['start:0001', 'done:0001', 'start:0002', 'done:0002']);
        expect(result.outcomes.map((o) => [o.wbs, o.status])).toEqual([
            ['0001', 'done'],
            ['0002', 'done'],
        ]);
    });

    test('AC2 — a failed prerequisite skips its chain and names each unmet prerequisite (req: R2)', async () => {
        const dispatched: string[] = [];
        const tasks = [
            { wbs: '0001', dependencies: [] as string[], status: 'todo' },
            { wbs: '0002', dependencies: ['0001'], status: 'todo' },
            { wbs: '0003', dependencies: ['0002'], status: 'todo' },
        ];
        const result = await runForegroundBatch(
            { orderedTaskIds: ['0001', '0002', '0003'], maxWriters: 2, executor: 'host', batchId: 'b-chain' },
            {
                keepGoing: true,
                listTasks: async () => tasks,
                dispatchTask: async (wbs) => {
                    dispatched.push(wbs);
                    return { wbs, status: 'failed', reason: 'gate red' };
                },
            },
        );
        expect(result.end).toBe('completed');
        expect(dispatched).toEqual(['0001']);
        expect(result.outcomes).toEqual([
            { wbs: '0001', status: 'failed', reason: 'gate red' },
            { wbs: '0002', status: 'skipped', reason: 'dependency 0001 failed' },
            { wbs: '0003', status: 'skipped', reason: 'dependency 0002 skipped' },
        ]);
    });

    test('AC3 — independent tasks fill a round up to the writer cap and wait for the next round (req: R3)', async () => {
        const events: string[] = [];
        let active = 0;
        let maxActive = 0;
        const tasks = [
            { wbs: '0001', dependencies: [] as string[], status: 'todo' },
            { wbs: '0002', dependencies: [] as string[], status: 'todo' },
            { wbs: '0003', dependencies: [] as string[], status: 'todo' },
        ];
        const result = await runForegroundBatch(
            { orderedTaskIds: ['0001', '0002', '0003'], maxWriters: 2, executor: 'host', batchId: 'b-cap2' },
            {
                listTasks: async () => tasks,
                dispatchTask: async (wbs) => {
                    active += 1;
                    maxActive = Math.max(maxActive, active);
                    events.push(`start:${wbs}`);
                    await Promise.resolve();
                    events.push(`done:${wbs}`);
                    active -= 1;
                    return { wbs, status: 'done' };
                },
            },
        );
        expect(result.end).toBe('completed');
        expect(maxActive).toBe(2);
        expect(events).toEqual(['start:0001', 'start:0002', 'done:0001', 'done:0002', 'start:0003', 'done:0003']);
        expect(result.outcomes.map((o) => [o.wbs, o.status])).toEqual([
            ['0001', 'done'],
            ['0002', 'done'],
            ['0003', 'done'],
        ]);
    });

    test('AC4 — a dependency cycle skips its members with the unmet prerequisite and ends the batch (req: R4)', async () => {
        const dispatched: string[] = [];
        const tasks = [
            { wbs: '0001', dependencies: ['0002'], status: 'todo' },
            { wbs: '0002', dependencies: ['0001'], status: 'todo' },
            { wbs: '0003', dependencies: [] as string[], status: 'todo' },
        ];
        const result = await runForegroundBatch(
            { orderedTaskIds: ['0001', '0002', '0003'], maxWriters: 2, executor: 'host', batchId: 'b-cycle' },
            {
                listTasks: async () => tasks,
                dispatchTask: async (wbs) => {
                    dispatched.push(wbs);
                    return { wbs, status: 'done' };
                },
            },
        );
        expect(result.end).toBe('completed');
        expect(dispatched).toEqual(['0003']);
        expect(result.outcomes).toEqual([
            { wbs: '0003', status: 'done' },
            { wbs: '0001', status: 'skipped', reason: 'dependency 0002 not done' },
            { wbs: '0002', status: 'skipped', reason: 'dependency 0001 not done' },
        ]);
    });

    test('AC5 — a cap of one keeps the given order and outcomes (req: R3; R5)', async () => {
        const events: string[] = [];
        let active = 0;
        let maxActive = 0;
        const tasks = [
            { wbs: '0001', dependencies: [] as string[], status: 'todo' },
            { wbs: '0002', dependencies: ['0001'], status: 'todo' },
            { wbs: '0003', dependencies: [] as string[], status: 'todo' },
        ];
        const result = await runForegroundBatch(
            { orderedTaskIds: ['0001', '0002', '0003'], maxWriters: 1, executor: 'host', batchId: 'b-cap1' },
            {
                listTasks: async () => tasks,
                dispatchTask: async (wbs) => {
                    active += 1;
                    maxActive = Math.max(maxActive, active);
                    events.push(`start:${wbs}`);
                    await Promise.resolve();
                    events.push(`done:${wbs}`);
                    active -= 1;
                    return { wbs, status: 'done' };
                },
            },
        );
        expect(result.end).toBe('completed');
        expect(maxActive).toBe(1);
        expect(events).toEqual(['start:0001', 'done:0001', 'start:0002', 'done:0002', 'start:0003', 'done:0003']);
        expect(result.outcomes.map((o) => [o.wbs, o.status])).toEqual([
            ['0001', 'done'],
            ['0002', 'done'],
            ['0003', 'done'],
        ]);
    });
});
