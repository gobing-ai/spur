import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    acceptedAgentIntervalMs,
    activeMemberWallMs,
    batchPerfKpis,
    batchPerfReceipt,
    runBatchPerf,
} from './fleet-e2e-batch-perf';

describe('1555 R13: parallel member time is a wall-clock union', () => {
    test('overlap and duplicate windows count once, with input order irrelevant', () => {
        expect(
            activeMemberWallMs([
                [100, 300],
                [0, 200],
                [100, 300],
                [400, 450],
            ]),
        ).toBe(350);
        expect(activeMemberWallMs([])).toBe(0);
        expect(
            activeMemberWallMs([
                [0, 100],
                [100, 200],
            ]),
        ).toBe(200);
    });

    test('invalid observations cannot manufacture measured zero overhead', () => {
        for (const window of [
            [100, 0],
            [Number.NaN, 100],
            [0, Number.POSITIVE_INFINITY],
        ]) {
            expect(() => activeMemberWallMs([window as [number, number]])).toThrow();
        }
    });
});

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

// 1555 R13 (F14): the qualification verdict is deliberately NOT `pass`. The post-release review found
// a fixture that measured nothing could read as PASS — overhead `null`, no token evidence — while the
// release gate needs installed-agent evidence. Each test pins one unmet condition.
describe('1555 R13: qualification cannot be claimed by a fixture or by missing evidence', () => {
    const measured = (overrides: Partial<Parameters<typeof batchPerfKpis>[0]> = {}) =>
        batchPerfKpis({
            totalWallMs: 10_000,
            nonModelMs: 300,
            gatesRun: 4,
            landedTasks: 4,
            medianInputTokens: 1_200,
            ...overrides,
        });

    const qualifying = (overrides: Record<string, unknown> = {}) =>
        batchPerfReceipt({
            serialWallMs: 2_000,
            parallelWallMs: 1_000,
            gateMs: 200,
            tasks: [],
            memberWorkMs: 400,
            gateMsPerTask: 50,
            maxWriters: 2,
            provenance: 'real-agent',
            linearLandings: true,
            kpis: measured(),
            ...overrides,
        });

    test('a complete real-agent measurement qualifies', () => {
        const receipt = qualifying();
        expect(receipt.provenance).toBe('real-agent');
        expect(receipt.lane).toBe('real-agent');
        expect(receipt.qualificationPass).toBe(true);
        expect(receipt.qualification).toEqual({ qualified: true, reasons: [] });
        expect(receipt.pass).toBe(true);
    });

    test('a fixture is unqualified however good its numbers look', () => {
        const receipt = qualifying({ provenance: 'fixture' });
        expect(receipt.qualification.qualified).toBe(false);
        expect(receipt.qualificationPass).toBeNull();
        expect(receipt.qualification.reasons.join(' ')).toContain('deterministic fixture');
        // The measured-ratio verdict is untouched: the numbers are real, the claim is not.
        expect(receipt.pass).toBe(true);
    });

    test('a real-agent run with unmeasured token evidence is unqualified', () => {
        const receipt = qualifying({ kpis: measured({ medianInputTokens: null }) });
        expect(receipt.qualification.qualified).toBe(false);
        expect(receipt.qualification.reasons.join(' ')).toContain('median input tokens are unmeasured');
    });

    test('a zero or non-finite token count is evidence of nothing', () => {
        for (const tokens of [0, Number.NaN, Number.POSITIVE_INFINITY]) {
            const receipt = qualifying({ kpis: measured({ medianInputTokens: tokens }) });
            expect(receipt.qualification.qualified).toBe(false);
        }
    });

    test('serial-only measurement, a failing ratio and non-linear landings each block qualification', () => {
        expect(qualifying({ maxWriters: 1 }).qualification.reasons.join(' ')).toContain('maxWriters 1');
        expect(qualifying({ parallelWallMs: 1_900 }).qualification.reasons.join(' ')).toContain('exceeds 0.6');
        expect(qualifying({ linearLandings: false }).qualification.reasons.join(' ')).toContain('not linear');
        expect(qualifying({ serialWallMs: 0 }).qualification.reasons.join(' ')).toContain('no ratio');
    });

    test('an unmeasured overhead or gate share blocks qualification even when the ratio is green', () => {
        const receipt = qualifying({
            kpis: batchPerfKpis({ totalWallMs: 0, nonModelMs: 0, gatesRun: 0, landedTasks: 0, medianInputTokens: 5 }),
        });
        expect(receipt.qualification.qualified).toBe(false);
        expect(receipt.qualification.reasons.join(' ')).toContain('orchestration overhead is unmeasured');
        expect(receipt.qualification.reasons.join(' ')).toContain('gates per landed task is unmeasured');
    });

    test('a contradictory KPI verdict cannot be laundered by good raw numbers', () => {
        const receipt = qualifying({ kpis: { ...measured(), pass: false } });
        expect(receipt.pass).toBe(false);
        expect(receipt.qualification.qualified).toBe(false);
        expect(receipt.qualification.reasons.join(' ')).toContain('KPI block reports a failed target');
    });

    test('accepted-agent intervals are clipped and unioned, and unavailable intervals stay unmeasured', () => {
        expect(
            acceptedAgentIntervalMs(
                [
                    { startedAt: 100, finishedAt: 500 },
                    { startedAt: 300, finishedAt: 700 },
                ],
                200,
                600,
            ),
        ).toBe(400);
        expect(acceptedAgentIntervalMs(null, 0, 1_000)).toBeNull();
        expect(() => acceptedAgentIntervalMs([{ startedAt: 2, finishedAt: 1 }], 0, 10)).toThrow();
    });

    test('real mode without the installed-agent runner fails closed instead of simulating', async () => {
        const outDir = mkdtempSync(join(tmpdir(), 'batch-perf-real-required-'));
        try {
            const run = await runBatchPerf({ realAgents: true, outDir });
            expect(run.receipt.lane).toBe('real-agent');
            expect(run.receipt.qualificationPass).toBe(false);
            expect(run.receipt.provenance).toBe('real-agent');
            expect(run.exitCode).not.toBe(0);
        } finally {
            rmSync(outDir, { recursive: true, force: true });
        }
    });

    test.each([
        {
            label: 'missing gate audit',
            exits: null,
            expectedPass: false,
            expectedGates: null,
            wallMs: 5_000,
            overhead: 0.02,
        },
        {
            label: 'one actual full gate',
            exits: [0],
            expectedPass: true,
            expectedGates: 1,
            wallMs: 5_000,
            overhead: 0.02,
        },
        {
            label: 'a reused landing receipt after one actual gate',
            exits: [0],
            expectedPass: true,
            expectedGates: 1,
            wallMs: 5_000,
            overhead: 0.02,
        },
        {
            label: 'failed then passing full gate',
            exits: [1, 0],
            expectedPass: false,
            expectedGates: 2,
            wallMs: 5_000,
            overhead: 0.02,
        },
        {
            label: 'unfinished full gate',
            exits: [null],
            expectedPass: false,
            expectedGates: null,
            wallMs: 5_000,
            overhead: 0.02,
        },
        {
            label: 'missing source provenance',
            exits: [0],
            expectedPass: false,
            expectedGates: 1,
            wallMs: 5_000,
            overhead: 0.02,
        },
        {
            label: 'missing executable provenance',
            exits: [0],
            expectedPass: false,
            expectedGates: 1,
            wallMs: 5_000,
            overhead: 0.02,
        },
        {
            label: 'missing output provenance',
            exits: [0],
            expectedPass: false,
            expectedGates: 1,
            wallMs: 5_000,
            overhead: 0.02,
        },
        {
            label: 'missing model provenance',
            exits: [0],
            expectedPass: false,
            expectedGates: 1,
            wallMs: 5_000,
            overhead: 0.02,
        },
        {
            label: 'different serial model',
            exits: [0],
            expectedPass: false,
            expectedGates: 1,
            wallMs: 5_000,
            overhead: 0.02,
        },
        {
            label: 'missing serial native intervals',
            exits: [0],
            expectedPass: false,
            expectedGates: 1,
            wallMs: 5_000,
            overhead: 0.02,
        },
        {
            label: 'only part of the frozen workload',
            exits: [0],
            expectedPass: false,
            expectedGates: 1,
            wallMs: 5_000,
            overhead: 0.02,
        },
        {
            label: 'native intervals beyond the measured batch',
            exits: [0],
            expectedPass: false,
            expectedGates: 1,
            wallMs: 4_000,
            overhead: null,
        },
    ])(
        'the installed-agent runner accounts for $label',
        async ({ label, exits, expectedPass, expectedGates, wallMs, overhead }) => {
            const outDir = mkdtempSync(join(tmpdir(), 'batch-perf-real-runner-'));
            const task = {
                wbs: '0601',
                dispatchedAt: '2026-12-08T00:00:00.000Z',
                receiptAt: '2026-12-08T00:00:10.000Z',
                integratedAt: '2026-12-08T00:00:10.000Z',
                runId: 'run-0601',
                executionId: 'exec-0601',
                inputTokens: 2_000,
                model: label === 'missing model provenance' ? null : 'observed-model',
            };
            const measuredTasks = Array.from(
                { length: label === 'only part of the frozen workload' ? 1 : 4 },
                (_, index) => ({
                    ...task,
                    wbs: String(601 + index).padStart(4, '0'),
                    runId: `run-0${601 + index}`,
                    executionId: `exec-0${601 + index}`,
                }),
            );
            try {
                const run = await runBatchPerf({
                    realAgents: true,
                    outDir,
                    repeatCommand: 'bun run fleet-e2e --perf --modes batch --real-agents',
                    workloadDigest: 'sha256:workload',
                    runRealAgents: async () => ({
                        provenance:
                            label === 'missing output provenance'
                                ? []
                                : [
                                      {
                                          agent: 'claude',
                                          binary:
                                              label === 'missing executable provenance'
                                                  ? null
                                                  : { path: 'claude', version: '1.2.3' },
                                          model: label === 'missing model provenance' ? null : 'observed-model',
                                          provider: null,
                                          reasoning: null,
                                          settingsDigest: 'sha256:settings',
                                          sourceTreeHash: label === 'missing source provenance' ? null : 'sha256:tree',
                                          commandHashes: ['sha256:command'],
                                      },
                                  ],
                        measurements: [
                            {
                                agent: 'claude',
                                trial: 1,
                                maxWriters: 2,
                                serialStartMs: 0,
                                serialEndMs: 10_000,
                                parallelStartMs: 20_000,
                                parallelEndMs: 25_000,
                                serialWallMs: 10_000,
                                parallelWallMs: wallMs,
                                serialTasks: measuredTasks.map((task) => ({
                                    ...task,
                                    model: label === 'different serial model' ? 'other-model' : task.model,
                                })),
                                parallelTasks: measuredTasks,
                                serialIntervals:
                                    label === 'missing serial native intervals'
                                        ? null
                                        : measuredTasks.map((task) => ({
                                              taskId: task.wbs,
                                              runId: task.runId,
                                              executionId: task.executionId,
                                              acceptedAt: task.dispatchedAt,
                                              terminalAt: task.receiptAt,
                                              startedAtMs: 0,
                                              finishedAtMs: 9_900,
                                          })),
                                parallelIntervals: measuredTasks.map((task) => ({
                                    taskId: task.wbs,
                                    runId: task.runId,
                                    executionId: task.executionId,
                                    acceptedAt: task.dispatchedAt,
                                    terminalAt: task.receiptAt,
                                    startedAtMs: 20_000,
                                    finishedAtMs: 24_900,
                                })),
                                serialGates: measuredTasks.map((task) => ({
                                    taskId: task.wbs,
                                    status: 'PASS',
                                    startedAt: '2026-12-08T00:00:09.750Z',
                                    finishedAt: '2026-12-08T00:00:10.000Z',
                                    durationMs: 250,
                                    queueWaitMs: 0,
                                    timingSource: 'gate-runtime',
                                    reused: label === 'a reused landing receipt after one actual gate',
                                    receiptPath: `.spur/run/${task.wbs}-check-receipt.json`,
                                    treeHash: 'sha256:gate',
                                })),
                                parallelGates: measuredTasks.map((task) => ({
                                    taskId: task.wbs,
                                    status: 'PASS',
                                    startedAt: '2026-12-08T00:00:09.750Z',
                                    finishedAt: '2026-12-08T00:00:10.000Z',
                                    durationMs: 250,
                                    queueWaitMs: 0,
                                    timingSource: 'gate-runtime',
                                    reused: label === 'a reused landing receipt after one actual gate',
                                    receiptPath: `.spur/run/${task.wbs}-check-receipt.json`,
                                    treeHash: 'sha256:gate',
                                })),
                                serialGateExecutions:
                                    exits?.flatMap((exitCode, index) =>
                                        measuredTasks.map((task) => ({
                                            id: `serial-gate-${task.wbs}-${index}`,
                                            command: ['self', 'exec', 'check'],
                                            cwd: '/scratch',
                                            startedAt: '2026-12-08T00:00:09.750Z',
                                            finishedAt: exitCode === null ? null : '2026-12-08T00:00:10.000Z',
                                            exitCode,
                                        })),
                                    ) ?? null,
                                parallelGateExecutions:
                                    exits?.flatMap((exitCode, index) =>
                                        measuredTasks.map((task) => ({
                                            id: `parallel-gate-${task.wbs}-${index}`,
                                            command: ['self', 'exec', 'check'],
                                            cwd: '/scratch',
                                            startedAt: '2026-12-08T00:00:09.750Z',
                                            finishedAt: exitCode === null ? null : '2026-12-08T00:00:10.000Z',
                                            exitCode,
                                        })),
                                    ) ?? null,
                                serialLandedTasks: measuredTasks.length,
                                parallelLandedTasks: measuredTasks.length,
                                linearLandings: true,
                                provenance: {
                                    agent: 'claude',
                                    binary:
                                        label === 'missing executable provenance'
                                            ? null
                                            : { path: 'claude', version: '1.2.3' },
                                    model: label === 'missing model provenance' ? null : 'observed-model',
                                    provider: null,
                                    reasoning: null,
                                    settingsDigest: 'sha256:settings',
                                    sourceTreeHash: label === 'missing source provenance' ? null : 'sha256:tree',
                                    commandHashes: ['sha256:command'],
                                },
                            },
                        ],
                    }),
                });
                expect(run.receipt.lane).toBe('real-agent');
                expect(run.receipt.qualificationPass).toBe(expectedPass);
                expect(run.receipt.kpis.gatesPerLandedTask).toBe(expectedGates);
                expect(run.receipt.kpis.orchestrationOverhead).toBe(overhead);
                expect(run.receipt.gateRuntimeMs).toBe(250 * measuredTasks.length);
                expect(run.receipt.gateMs).toBe(250);
                expect(run.receipt.rawMeasurements).toHaveLength(1);
                expect(run.receipt.rawMeasurements[0]?.parallelTasks[0]?.runId).toBe('run-0601');
                expect(run.receipt.repeatCommand).toContain('--real-agents');
                expect(run.exitCode === 0).toBe(expectedPass);
            } finally {
                rmSync(outDir, { recursive: true, force: true });
            }
        },
    );

    test('the deterministic lane records fixture provenance in its own receipt', async () => {
        // `outDir`: a test must never write into the tracked `docs/reports` folder.
        const outDir = mkdtempSync(join(tmpdir(), 'batch-perf-receipt-'));
        try {
            const run = await runBatchPerf({ memberWorkMs: 20, gateMs: 5, outDir });
            expect(run.receipt.provenance).toBe('fixture');
            expect(run.receipt.qualification.qualified).toBe(false);
            expect(run.receipt.linearLandings).toBe(true);
            // A measurement run still exits 0: it MEASURED, it just cannot certify.
            expect(run.exitCode).toBe(0);
            expect(existsSync(run.receiptPath)).toBe(true);
        } finally {
            rmSync(outDir, { recursive: true, force: true });
        }
    });
});
