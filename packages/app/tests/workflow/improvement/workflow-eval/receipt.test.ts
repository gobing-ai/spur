/**
 * Workflow-eval observation aggregation (task 1542 AC3; design workflow-eval-improvement §5).
 *
 * Timing is reported only for a complete, correct, same-definition observation set within the
 * declared spread; every failure mode below must yield no score rather than a misleading one.
 */
import { describe, expect, test } from 'bun:test';
import type { WorkflowEvalObservation } from '@gobing-ai/spur-config';
import { aggregateWorkflowEvalObservations } from '../../../../src/workflow/improvement/workflow-eval/receipt';

function obs(
    fixture: string,
    repetition: number,
    over: Partial<WorkflowEvalObservation> = {},
): WorkflowEvalObservation {
    return {
        fixture,
        repetition,
        childRunId: `c-${fixture}-${repetition}`,
        wbs: '9500',
        wallClockMs: 1000,
        exitCode: 0,
        verdict: 'PASS',
        gateOutcomes: ['test-gate=PASS', 'verdict=PASS'],
        definitionDigest: 'sha256:abc',
        tokenCost: 0.5,
        recordHash: 'a'.repeat(64),
        ...over,
    };
}

describe('workflow-eval aggregation: timing gated on correctness (AC3)', () => {
    const shape = {
        fixtures: ['a', 'b'],
        samples: 3,
        requiredGates: ['test-gate', 'verdict'],
        maxRelativeSpread: 0.25,
    };
    const full = (fn: (f: string, r: number) => Partial<WorkflowEvalObservation> = () => ({})) =>
        ['a', 'b'].flatMap((f) => [0, 1, 2].map((r) => obs(f, r, fn(f, r))));

    test('a complete correct set scores the median of per-repetition means', () => {
        const result = aggregateWorkflowEvalObservations(
            shape,
            full((f, r) => ({ wallClockMs: 1000 + r * 50 + (f === 'b' ? 100 : 0) })),
        );
        expect(result.passed).toBe(true);
        expect(result.repetitionMeans).toEqual([1050, 1100, 1150]);
        expect(result.score).toBe(1100);
        expect(result.reason).toBeNull();
    });

    test('a missing observation has no score', () => {
        const result = aggregateWorkflowEvalObservations(shape, full().slice(1));
        expect(result).toMatchObject({ passed: false, score: null });
        expect(result.reason).toContain('incomplete');
    });

    test('a duplicated observation is incomplete, not extra evidence', () => {
        const set = full();
        set[1] = obs('a', 0);
        expect(aggregateWorkflowEvalObservations(shape, set)).toMatchObject({ passed: false, score: null });
    });

    test('a fast incorrect candidate keeps real timing but cannot pass', () => {
        const result = aggregateWorkflowEvalObservations(
            shape,
            full((f, r) => (f === 'a' && r === 1 ? { verdict: 'FAIL', wallClockMs: 900 } : {})),
        );
        expect(result.passed).toBe(false);
        expect(result.score).not.toBeNull();
        expect(result.reason).toContain('verdict');
    });

    test('a missing or failing required gate fails correctness', () => {
        const result = aggregateWorkflowEvalObservations(
            shape,
            full((f) => (f === 'b' ? { gateOutcomes: ['verdict=PASS'] } : {})),
        );
        expect(result.passed).toBe(false);
        expect(result.reason).toContain('test-gate');
    });

    test('a nonzero child exit fails correctness', () => {
        expect(
            aggregateWorkflowEvalObservations(
                shape,
                full((_f, r) => (r === 2 ? { exitCode: 124 } : {})),
            ).passed,
        ).toBe(false);
    });

    test('variability above the declared ceiling yields no score', () => {
        const result = aggregateWorkflowEvalObservations(
            shape,
            full((_f, r) => ({ wallClockMs: r === 2 ? 5000 : 1000 })),
        );
        expect(result).toMatchObject({ passed: false, score: null });
        expect(result.reason).toContain('spread');
    });

    test('excessive spread keeps the failing verdict and withholds the score', () => {
        const result = aggregateWorkflowEvalObservations(
            shape,
            full((_f, r) => ({ wallClockMs: r === 2 ? 5000 : 1000, verdict: 'FAIL' })),
        );
        expect(result).toMatchObject({ passed: false, score: null });
        expect(result.reason).toContain('spread');
        expect(result.reason).toContain('verdict');
    });

    test('observations from different resolved definitions are refused', () => {
        const result = aggregateWorkflowEvalObservations(
            shape,
            full((f) => (f === 'b' ? { definitionDigest: 'sha256:other' } : {})),
        );
        expect(result).toMatchObject({ passed: false, score: null });
        expect(result.reason).toContain('definition');
    });
});
