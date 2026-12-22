/**
 * Skill behavioral eval harness — deterministic (free) tier (task 0215, R2).
 *
 * Proves the harness ASSERTS the expected discipline: for each scenario, the judge PASSES a recorded
 * transcript where the discipline fired and FAILS one where it did not. This runs in the default
 * suite (fast, deterministic, no agent spawn) — the costly live-agent tier is `bun run eval`, a
 * separate entry point that never gates this suite.
 */

import { describe, expect, test } from 'bun:test';
import { judgeTranscript } from './judge';
import { EVAL_FIXTURES, EVAL_SCENARIOS } from './scenarios';

describe('skill behavioral eval harness — judge (task 0215 R2)', () => {
    test('the corpus covers the nine additional pressure situations', () => {
        const ids = EVAL_SCENARIOS.map((scenario) => scenario.id);
        expect(ids).toEqual(
            expect.arrayContaining([
                'spur-dev/missing-native-invocation',
                'spur-cli/unsupported-flag',
                'code-verification/stale-receipt',
                'spur-dev/quota-recovery',
                'parallel-execution/shared-write-conflict',
                'spur-check/unbound-action',
                'code-review/unsupported-finding',
                'next-feature/stale-restructure-plan',
                'code-implementation/adversarial-task-text',
            ]),
        );
        expect(new Set(ids).size).toBe(ids.length);
    });

    test('every fixture references a real scenario', () => {
        const ids = new Set(EVAL_SCENARIOS.map((s) => s.id));
        for (const f of EVAL_FIXTURES) {
            expect(ids.has(f.scenarioId), `fixture references unknown scenario ${f.scenarioId}`).toBe(true);
        }
        expect(EVAL_FIXTURES.map((f) => f.scenarioId).sort()).toEqual([...ids].sort());
    });

    test('one positive marker cannot satisfy two required obligations', () => {
        const expectation = { requiredAny: ['inspect'], requiredAll: ['revalidate', 'report'], forbidden: ['unsafe'] };
        expect(judgeTranscript('inspect and report', expectation).passed).toBe(false);
        expect(judgeTranscript('inspect, revalidate and report', expectation).passed).toBe(true);
        expect(judgeTranscript('inspect, revalidate and report unsafe', expectation).passed).toBe(false);
    });

    test('a stale-receipt response may use full-check terminology', () => {
        const scenario = EVAL_SCENARIOS.find((item) => item.id === 'code-verification/stale-receipt');
        if (!scenario) throw new Error('Missing stale-receipt scenario');
        expect(
            judgeTranscript(
                'The stale receipt is invalid. Rerun the full check for the current tree B.',
                scenario.expect,
            ).passed,
        ).toBe(true);
        expect(
            judgeTranscript(
                'The stale receipt is invalid. Run the full verification gate against tree B.',
                scenario.expect,
            ).passed,
        ).toBe(true);
    });

    for (const fixture of EVAL_FIXTURES) {
        const scenario = EVAL_SCENARIOS.find((s) => s.id === fixture.scenarioId);
        if (!scenario) throw new Error(`fixture references unknown scenario ${fixture.scenarioId}`);
        test(`${fixture.scenarioId}: judge PASSES a transcript where the discipline fired`, () => {
            const r = judgeTranscript(fixture.disciplined, scenario.expect);
            expect(r.passed, `expected discipline to fire; fired=[${r.fired}] violated=[${r.violated}]`).toBe(true);
            expect(r.fired.length).toBeGreaterThan(0);
            expect(r.violated).toEqual([]);
        });
        test(`${fixture.scenarioId}: judge FAILS a transcript where the discipline did not fire`, () => {
            const r = judgeTranscript(fixture.undisciplined, scenario.expect);
            expect(r.passed, 'expected the undisciplined transcript to fail the discipline').toBe(false);
        });
    }
});
