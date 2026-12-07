import { describe, expect, test } from 'bun:test';
import { batchPerfKpis, batchPerfReceipt } from './fleet-e2e-batch-perf';

describe('G76 1346 — batch perf lane', () => {
    test('the receipt applies the rules: pass at ratio <= 0.6, gate share flags sharding', () => {
        const pass = batchPerfReceipt({
            serialWallMs: 2_000,
            parallelWallMs: 1_000,
            gateMs: 200,
            tasks: [],
            memberWorkMs: 400,
            gateMsPerTask: 50,
            maxWriters: 2,
            retiredSkillBaseline: null,
        });
        expect(pass.ratio).toBe(0.5);
        expect(pass.pass).toBe(true);
        expect(pass.gateShare).toBe(0.2);
        expect(pass.gateShardingFlag).toBe(false);
        expect(pass.target).toBe(0.6);
        expect(pass.retiredSkillBaseline).toBeNull();
        expect(pass.retiredSkillBaselineNote).toContain('retired by G76 1343');

        const slow = batchPerfReceipt({
            serialWallMs: 1_000,
            parallelWallMs: 900,
            gateMs: 800,
            tasks: [],
            memberWorkMs: 400,
            gateMsPerTask: 50,
            maxWriters: 2,
        });
        // A failing ratio is REPORTED and a gate-dominated wall time raises the sharding flag.
        expect(slow.pass).toBe(false);
        expect(slow.gateShare).toBeGreaterThan(0.5);
        expect(slow.gateShardingFlag).toBe(true);
    });

    test('a zero-length serial run yields no ratio instead of a division by zero', () => {
        const receipt = batchPerfReceipt({
            serialWallMs: 0,
            parallelWallMs: 10,
            gateMs: 0,
            tasks: [],
            memberWorkMs: 1,
            gateMsPerTask: 1,
            maxWriters: 2,
        });
        expect(receipt.ratio).toBeNull();
        expect(receipt.pass).toBe(false);
    });
});

describe('G82 1550 R3: the real-agent KPI block', () => {
    test('records overhead, gates per landed task and an unmeasured token count', () => {
        const kpis = batchPerfKpis({
            totalWallMs: 10_000,
            nonModelMs: 400,
            gatesRun: 4,
            landedTasks: 4,
        });
        expect(kpis.orchestrationOverhead).toBe(0.04);
        expect(kpis.gatesPerLandedTask).toBe(1);
        expect(kpis.medianInputTokens).toBeNull();
        expect(kpis.pass).toBe(true);
    });

    test('a batch that spends more than 5% outside member turns fails the KPI gate', () => {
        const kpis = batchPerfKpis({ totalWallMs: 10_000, nonModelMs: 800, gatesRun: 4, landedTasks: 4 });
        expect(kpis.orchestrationOverhead).toBe(0.08);
        expect(kpis.pass).toBe(false);
    });

    test('more than 1.2 gates per landed task fails the KPI gate', () => {
        const kpis = batchPerfKpis({ totalWallMs: 10_000, nonModelMs: 100, gatesRun: 6, landedTasks: 4 });
        expect(kpis.gatesPerLandedTask).toBe(1.5);
        expect(kpis.pass).toBe(false);
    });

    test('median input tokens are recorded when measured', () => {
        const kpis = batchPerfKpis({
            totalWallMs: 10_000,
            nonModelMs: 100,
            gatesRun: 4,
            landedTasks: 4,
            medianInputTokens: 12_345,
        });
        expect(kpis.medianInputTokens).toBe(12345);
    });
});
