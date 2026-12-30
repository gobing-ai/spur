import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    NodeProcessExecutor,
    type ProcessExecutor,
    type ProcessOptions,
    type ProcessResult,
} from '@gobing-ai/ts-runtime';
import {
    MeasuredImprovementActionRunner,
    type MeasuredImprovementContract,
} from '../../../src/workflow/actions/measured-improvement';

function context(workdir: string) {
    return { runId: 'mi-test', stateOrNodeId: 'state', workdir, vars: {}, env: {} };
}

function contract(overrides: Partial<MeasuredImprovementContract> = {}): MeasuredImprovementContract {
    return {
        targetPaths: ['target.txt'],
        inputPaths: ['input.txt'],
        evaluatorPaths: ['evaluator.mjs'],
        evaluator: { command: 'fake-evaluator', args: ['{candidateDir}'] },
        metric: 'maximize',
        minGain: 0.1,
        repetitions: 1,
        maxAttempts: 2,
        maxWallClockMs: 60_000,
        evaluationTimeoutMs: 1_000,
        maxConsecutiveMisses: 2,
        ...overrides,
    };
}

function fixture(): string {
    // POSIX /tmp avoids pathological per-user temp dirs where Bun startup alone can exceed the deadline.
    const root = mkdtempSync(join(process.platform === 'win32' ? tmpdir() : '/tmp', 'spur-measured-improvement-'));
    writeFileSync(join(root, 'target.txt'), 'baseline\n');
    writeFileSync(join(root, 'input.txt'), 'fixed-input\n');
    writeFileSync(join(root, 'evaluator.mjs'), 'export default {};\n');
    return root;
}

class JsonEvaluator implements ProcessExecutor {
    readonly calls: ProcessOptions[] = [];
    constructor(private readonly results: string[]) {}

    async run(options: ProcessOptions): Promise<ProcessResult> {
        this.calls.push(options);
        const stdout = this.results.shift() ?? '{"score": 0, "passed": false}';
        return {
            command: options.command,
            args: options.args ?? [],
            stdout,
            stderr: '',
            exitCode: 0,
            durationMs: 1,
            outcome: 'exit',
        };
    }

    runStreaming(): never {
        throw new Error('not used');
    }
}

async function initialize(
    root: string,
    evaluator: ProcessExecutor,
    experiment: MeasuredImprovementContract = contract(),
) {
    return new MeasuredImprovementActionRunner(evaluator).execute(
        { operation: 'initialize', contract: experiment },
        context(root),
    );
}

describe('MeasuredImprovementActionRunner', () => {
    test('fails closed on traversal and protected-target overlap before evaluation', async () => {
        const root = fixture();
        try {
            const evaluator = new JsonEvaluator([]);
            const result = await initialize(
                root,
                evaluator,
                contract({ targetPaths: ['../target.txt'], inputPaths: ['target.txt'] }),
            );
            expect(result.ok).toBe(false);
            expect(result.error).toMatch(/relative|overlap|protected|traversal/i);
            expect(evaluator.calls).toHaveLength(0);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('a failed baseline evaluation reports what the evaluator printed', async () => {
        const root = fixture();
        try {
            const evaluator: ProcessExecutor = {
                run: async (options) => ({
                    command: options.command,
                    args: options.args ?? [],
                    stdout: '',
                    stderr: 'code-latency: relative-spread-exceeded: 1.4 exceeds 0.9\n',
                    exitCode: 1,
                    durationMs: 1,
                    outcome: 'exit',
                }),
                runStreaming: () => {
                    throw new Error('not used');
                },
            };
            const result = await initialize(root, evaluator);
            expect(result.ok).toBe(false);
            expect(result.error).toContain('evaluator process failed');
            expect(result.error).toContain('relative-spread-exceeded: 1.4 exceeds 0.9');
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('calibrates a negative control, promotes only a meaningful winner, and preserves source', async () => {
        const root = fixture();
        try {
            const evaluator = new JsonEvaluator([
                '{"score": 1, "passed": true}', // baseline
                '{"score": 0, "passed": false}', // negative control
                '{"score": 2, "passed": true}', // candidate
                '{"score": 1, "passed": true}', // final baseline
                '{"score": 2, "passed": true}', // final winner
            ]);
            const runner = new MeasuredImprovementActionRunner(evaluator);
            const initial = await initialize(root, evaluator);
            expect(initial.ok).toBe(true);
            const vars = initial.setVars as Record<string, unknown>;
            writeFileSync(join(String(vars.__negativeDir), 'target.txt'), 'bad-negative\n');

            const calibration = await runner.execute({ operation: 'calibrate' }, context(root));
            expect(calibration.ok).toBe(true);
            expect(calibration.setVars?.__improvementCalibration).toBe('pass');

            const restore = await runner.execute({ operation: 'restore' }, context(root));
            expect(restore.setVars?.__improvementDecision).toBe('continue');
            const candidateDir = String(restore.setVars?.__candidateDir);
            writeFileSync(join(candidateDir, 'target.txt'), 'better\n');

            const evaluation = await runner.execute({ operation: 'evaluate' }, context(root));
            expect(evaluation.ok).toBe(true);
            expect(evaluation.setVars?.__improvementDecision).toBe('accepted');

            const final = await runner.execute({ operation: 'finalize' }, context(root));
            expect(final.ok).toBe(true);
            expect(final.setVars?.__improvementDecision).toBe('done');
            expect(readFileSync(join(root, 'target.txt'), 'utf8')).toBe('baseline\n');

            const state = JSON.parse(
                readFileSync(join(root, '.spur', 'run', 'mi-test-measured-improvement', 'state.json'), 'utf8'),
            ) as {
                incumbent: { score: number };
                attempts: Array<{ measurement: { samples: Array<{ stdout: string }> } | null }>;
                finalValidation: { independent: boolean; winner: { score: number } };
            };
            expect(state.incumbent.score).toBe(2);
            expect(state.attempts[0]?.measurement?.samples[0]?.stdout).toContain('"score": 2');
            expect(state.finalValidation.winner.score).toBe(2);
            expect(state.finalValidation.independent).toBe(false);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('rejects modified protected context and malformed evaluator output without replacing incumbent', async () => {
        const root = fixture();
        try {
            const evaluator = new JsonEvaluator(['{"score": 1, "passed": true}', '{"score": 0, "passed": false}']);
            const runner = new MeasuredImprovementActionRunner(evaluator);
            const initial = await initialize(root, evaluator);
            expect(initial.ok).toBe(true);
            writeFileSync(join(String(initial.setVars?.__negativeDir), 'target.txt'), 'negative\n');
            expect(
                (await runner.execute({ operation: 'calibrate' }, context(root))).setVars?.__improvementCalibration,
            ).toBe('pass');
            expect((await runner.execute({ operation: 'restore' }, context(root))).setVars?.__improvementDecision).toBe(
                'continue',
            );
            const candidateDir = String(initial.setVars?.__candidateDir);
            writeFileSync(join(candidateDir, 'input.txt'), 'tampered\n');
            const blocked = await runner.execute({ operation: 'evaluate' }, context(root));
            expect(blocked.ok).toBe(true);
            expect(blocked.setVars?.__improvementDecision).toBe('final');
            expect(blocked.data).toMatchObject({
                outcome: 'blocked',
                reason: expect.stringMatching(/protected|context/i),
            });
            expect(evaluator.calls).toHaveLength(2);

            const malformedEvaluator = new JsonEvaluator([
                '{"score": 1, "passed": true}',
                '{"score": 0, "passed": false}',
                '{"score":null}',
            ]);
            const malformedRunner = new MeasuredImprovementActionRunner(malformedEvaluator);
            const secondRoot = fixture();
            try {
                const second = await initialize(secondRoot, malformedEvaluator);
                expect(second.ok).toBe(true);
                writeFileSync(join(String(second.setVars?.__negativeDir), 'target.txt'), 'negative\n');
                expect(
                    (await malformedRunner.execute({ operation: 'calibrate' }, context(secondRoot))).setVars
                        ?.__improvementCalibration,
                ).toBe('pass');
                expect(
                    (await malformedRunner.execute({ operation: 'restore' }, context(secondRoot))).setVars
                        ?.__improvementDecision,
                ).toBe('continue');
                const secondCandidate = String(second.setVars?.__candidateDir);
                writeFileSync(join(secondCandidate, 'target.txt'), 'candidate\n');
                const malformed = await malformedRunner.execute({ operation: 'evaluate' }, context(secondRoot));
                expect(malformed.ok).toBe(true);
                expect(malformed.setVars?.__improvementDecision).toBe('rejected');
                expect(malformed.data).toMatchObject({
                    outcome: 'rejected',
                    reason: expect.stringMatching(/finite|score|JSON/i),
                });
            } finally {
                rmSync(secondRoot, { recursive: true, force: true });
            }
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('records bounded stop and restores the confirmed incumbent after an interrupted candidate', async () => {
        const root = fixture();
        try {
            const evaluator = new JsonEvaluator([
                '{"score": 1, "passed": true}',
                '{"score": 0, "passed": false}',
                '{"score": 1, "passed": true}',
            ]);
            const runner = new MeasuredImprovementActionRunner(evaluator);
            const initial = await initialize(root, evaluator, contract({ maxAttempts: 1, maxConsecutiveMisses: 1 }));
            expect(initial.ok).toBe(true);
            writeFileSync(join(String(initial.setVars?.__negativeDir), 'target.txt'), 'negative\n');
            expect((await runner.execute({ operation: 'calibrate' }, context(root))).ok).toBe(true);
            const restore = await runner.execute({ operation: 'restore' }, context(root));
            const candidateDir = String(restore.setVars?.__candidateDir);
            writeFileSync(join(candidateDir, 'target.txt'), 'unfinished\n');
            const stop = await runner.execute({ operation: 'restore' }, context(root));
            expect(stop.setVars?.__improvementDecision).toBe('final');
            expect(readFileSync(join(candidateDir, 'target.txt'), 'utf8')).toBe('baseline\n');
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('runs a real argv evaluator against code and prompt-shaped targets', async () => {
        const root = fixture();
        try {
            writeFileSync(
                join(root, 'evaluator.mjs'),
                `import { readFileSync } from 'node:fs';
const target = readFileSync('target.txt', 'utf8');
console.log(JSON.stringify({ score: target.includes('better') ? 2 : 1, passed: !target.includes('broken') }));
`,
            );
            const evaluator = new NodeProcessExecutor();
            const runner = new MeasuredImprovementActionRunner(evaluator);
            const initial = await initialize(
                root,
                evaluator,
                contract({
                    evaluator: { command: 'bun', args: ['evaluator.mjs', '{candidateDir}'] },
                    evaluationTimeoutMs: 10_000,
                }),
            );
            if (!initial.ok) throw new Error(initial.error);
            expect(initial.ok).toBe(true);
            writeFileSync(join(String(initial.setVars?.__negativeDir), 'target.txt'), 'broken\n');
            expect(
                (await runner.execute({ operation: 'calibrate' }, context(root))).setVars?.__improvementCalibration,
            ).toBe('pass');
            const restore = await runner.execute({ operation: 'restore' }, context(root));
            writeFileSync(join(String(restore.setVars?.__candidateDir), 'target.txt'), 'better\n');
            expect(
                (await runner.execute({ operation: 'evaluate' }, context(root))).setVars?.__improvementDecision,
            ).toBe('accepted');
            expect(
                (await runner.execute({ operation: 'finalize' }, context(root))).setVars?.__improvementDecision,
            ).toBe('done');
            expect(readFileSync(join(root, 'target.txt'), 'utf8')).toBe('baseline\n');
            expect(
                readFileSync(join(root, '.spur', 'run', 'mi-test-measured-improvement', 'receipt.json'), 'utf8'),
            ).toContain('finalValidation');
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    }, 60_000);
});

const BASELINE = '{"score": 1, "passed": true}';
const NEGATIVE = '{"score": 0, "passed": false}';

/** Runs body against a disposable experiment whose evaluator prints the given results in order. */
async function experiment(
    results: string[],
    body: (run: {
        root: string;
        statePath: string;
        evaluator: JsonEvaluator;
        execute: (
            operation: string,
            options?: Record<string, unknown>,
        ) => ReturnType<MeasuredImprovementActionRunner['execute']>;
        calibrated: () => Promise<string>;
    }) => Promise<void>,
): Promise<void> {
    const root = fixture();
    const evaluator = new JsonEvaluator(results);
    const runner = new MeasuredImprovementActionRunner(evaluator);
    const execute = (operation: string, options: Record<string, unknown> = {}) =>
        runner.execute({ operation, ...options }, context(root));
    try {
        await body({
            root,
            evaluator,
            statePath: join(root, '.spur', 'run', 'mi-test-measured-improvement', 'state.json'),
            execute,
            // initialize → calibrate → restore; resolves to the admitted candidate directory.
            calibrated: async () => {
                const initial = await execute('initialize', { contract: contract() });
                expect(initial.error).toBeUndefined();
                writeFileSync(join(String(initial.setVars?.__negativeDir), 'target.txt'), 'negative\n');
                expect((await execute('calibrate')).setVars?.__improvementCalibration).toBe('pass');
                expect((await execute('restore')).setVars?.__improvementDecision).toBe('continue');
                return String(initial.setVars?.__candidateDir);
            },
        });
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

describe('measured-improvement run integrity', () => {
    test('a state file that was edited, moved or belongs to another run is refused', async () => {
        await experiment([BASELINE], async ({ execute, statePath }) => {
            expect((await execute('calibrate')).error).toContain('state is missing');
            expect((await execute('initialize', { contract: contract() })).ok).toBe(true);
            const pristine = readFileSync(statePath, 'utf8');
            // biome-ignore lint/suspicious/noExplicitAny: the test corrupts arbitrary persisted fields.
            const tampered: Array<[string, (state: any) => void]> = [
                ['state identity or schema', (s) => (s.runId = 'other-run')],
                ['state workspace identity', (s) => (s.workdir = '/elsewhere')],
                ['state contract hash', (s) => (s.contract.minGain = 0)],
                ['state path identity changed: receiptDir', (s) => (s.paths.receiptDir = '/elsewhere')],
                ['incumbent path escapes the experiment', (s) => (s.paths.incumbent = '/elsewhere/incumbent-0')],
                ['state hash identities', (s) => (s.sourceHashes = {})],
            ];
            for (const [message, corrupt] of tampered) {
                const state = JSON.parse(pristine);
                corrupt(state);
                writeFileSync(statePath, JSON.stringify(state));
                const result = await execute('calibrate');
                expect(result.ok).toBe(false);
                expect(result.error).toContain(message);
            }
        });
    });

    test('operations out of order are refused without spending an evaluation', async () => {
        await experiment([BASELINE], async ({ execute, evaluator }) => {
            expect((await execute('initialize', { contract: contract() })).ok).toBe(true);
            expect((await execute('initialize', { contract: contract() })).error).toContain('already initialized');
            expect((await execute('restore')).error).toContain('candidate admission requires calibration');
            expect((await execute('evaluate')).error).toContain('requires a passing negative-control calibration');
            expect((await execute('finalize')).error).toContain('finalization requires calibration');
            expect((await execute('promote')).error).toContain('unknown operation promote');
            expect(evaluator.calls).toHaveLength(1);
        });
        await experiment([BASELINE, NEGATIVE], async ({ execute, calibrated }) => {
            await calibrated();
            expect((await execute('calibrate')).error).toContain('only allowed once before candidates');
        });
    });

    test('editing or deleting the real source mid-run stops the experiment', async () => {
        await experiment([BASELINE, NEGATIVE], async ({ root, execute, calibrated, evaluator }) => {
            await calibrated();
            writeFileSync(join(root, 'target.txt'), 'edited by someone else\n');
            expect((await execute('evaluate')).error).toContain('source file changed during run: target.txt');
            rmSync(join(root, 'target.txt'));
            expect((await execute('finalize')).error).toContain('target.txt');
            expect(evaluator.calls).toHaveLength(2);
        });
    });

    test('editing or deleting the contract file mid-run stops the experiment', async () => {
        await experiment([BASELINE], async ({ root, execute }) => {
            const path = join(root, 'contract.json');
            writeFileSync(path, JSON.stringify(contract()));
            expect((await execute('initialize', { contractPath: 'contract.json' })).error).toBeUndefined();
            writeFileSync(path, JSON.stringify(contract({ minGain: 0 })));
            expect((await execute('calibrate')).error).toContain('contract file changed during run');
            rmSync(path);
            expect((await execute('calibrate')).error).toContain('contractPath');
        });
    });

    test('a blocked run admits no candidate and finalizes as failed with a receipt', async () => {
        await experiment([BASELINE, NEGATIVE], async ({ root, execute, calibrated }) => {
            const candidate = await calibrated();
            writeFileSync(join(candidate, 'input.txt'), 'tampered\n');
            expect((await execute('evaluate')).data).toMatchObject({ outcome: 'blocked' });
            const restored = await execute('restore');
            expect(restored.data).toMatchObject({ admitted: false, reason: 'run is blocked' });
            expect(readFileSync(join(candidate, 'input.txt'), 'utf8')).toBe('fixed-input\n');
            const final = await execute('finalize');
            expect(final.data).toMatchObject({ outcome: 'blocked' });
            expect(final.setVars?.__improvementDecision).toBe('failed');
            const receipt = JSON.parse(
                readFileSync(join(root, '.spur', 'run', 'mi-test-measured-improvement', 'receipt.json'), 'utf8'),
            );
            expect(receipt.finalValidation.verdict).toBe('fail');
        });
    });

    test('a failed or unreadable edit receipt rejects the attempt without measuring it', async () => {
        for (const [receipt, reason] of [
            ['{"outcome":"failed"}', 'candidate edit reported failure'],
            ['not json', 'candidate edit receipt is invalid'],
        ] as const) {
            await experiment([BASELINE, NEGATIVE], async ({ execute, calibrated, evaluator, statePath }) => {
                await calibrated();
                const { paths } = JSON.parse(readFileSync(statePath, 'utf8'));
                writeFileSync(paths.candidateEditReceipt, receipt);
                const result = await execute('evaluate');
                expect(result.data).toMatchObject({ outcome: 'rejected', reason: expect.stringContaining(reason) });
                expect(evaluator.calls).toHaveLength(2);
            });
        }
    });

    test('evaluator output that is not a complete measurement never becomes a baseline', async () => {
        for (const [stdout, reason] of [
            ['', 'empty stdout'],
            ['score: 1', 'not strict JSON'],
            ['[1]', 'must be an object'],
            ['{"score": 1}', 'passed must be boolean'],
            ['{"score": 1, "passed": true, "costUsd": -1}', 'costUsd must be finite and non-negative'],
        ] as const) {
            await experiment([stdout], async ({ execute }) => {
                const result = await execute('initialize', { contract: contract() });
                expect(result.ok).toBe(false);
                expect(result.error).toContain(reason);
            });
        }
    });
});

describe('measured-improvement preparation refusals', () => {
    test('contradictory or malformed requests are refused before any profile is resolved', async () => {
        const request = (value: unknown) => JSON.stringify(value);
        const profile = { mode: 'profile', profileId: 'code-latency' };
        const cases: Array<[Record<string, unknown>, string]> = [
            [{ profileId: 7 }, 'profileId projection must be a string'],
            [{ profileId: 'code-latency' }, 'requires a nonempty profile preparationRequest'],
            [{ preparationRequest: {} }, 'must be a JSON string'],
            [{ preparationRequest: '{' }, 'not valid JSON'],
            [{ preparationRequest: '[]' }, 'must contain one JSON object'],
            [{ preparationRequest: request({ ...profile, runId: 'other' }) }, 'runId conflicts'],
            [{ preparationRequest: request({ mode: 'auto' }) }, 'mode must be profile or contract'],
            [{ preparationRequest: request(profile), profileId: 'other' }, 'profileId projection conflicts'],
            [{ preparationRequest: request(profile), contractPath: 'c.json' }, 'contractPath conflicts with a profile'],
            [
                { preparationRequest: request({ mode: 'contract' }), profileId: 'x' },
                'conflicts with contract preparation',
            ],
            [
                { preparationRequest: request({ mode: 'contract', contractPath: 'a.json' }), contractPath: 'b.json' },
                'contractPath conflicts with preparationRequest',
            ],
            [{ preparationRequest: request(profile) }, 'bundled improvement assets are unavailable'],
        ];
        await experiment([], async ({ execute }) => {
            for (const [options, warning] of cases) {
                const result = await execute('prepare', options);
                expect(JSON.stringify(result)).toContain(warning);
                expect(JSON.stringify(result)).not.toContain('"status":"ready"');
            }
        });
    });

    test('outcome evidence that is missing, unreadable or invalid is refused, never recorded', async () => {
        await experiment([], async ({ root, execute }) => {
            writeFileSync(join(root, 'evidence.json'), '{}');
            for (const [path, code] of [
                ['  ', 'missing-evidence-path'],
                ['absent.json', 'unreadable-evidence'],
            ] as const) {
                const result = await execute('prepare', { outcomeEvidencePath: path });
                expect(result.data).toMatchObject({ status: 'refused', reasonCode: code });
                expect(result.setVars?.__improvementOutcomeStatus).toBe('refused');
            }
            const invalid = await execute('prepare', { outcomeEvidencePath: 'evidence.json' });
            expect(invalid.data).toMatchObject({ status: 'refused' });
        });
    });
});
