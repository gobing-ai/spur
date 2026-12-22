/**
 * Behavioral eval judge (task 0215, R2).
 *
 * A deterministic keyword judge: given a transcript and a scenario's expectation, decide whether the
 * expected discipline fired. This is the first-slice judge — the paid tier may swap in an LLM-judge,
 * but the keyword judge keeps the free/deterministic tier fast and reproducible. Pure and side-effect
 * free so it is unit-testable against recorded fixtures.
 */

import type { EvalExpectation } from './scenarios';

export interface JudgeResult {
    /** At least one alternative, every mandatory marker, and zero forbidden markers. */
    passed: boolean;
    /** Which required markers were found. */
    fired: string[];
    /** Mandatory markers that were absent. */
    missing: string[];
    /** Which forbidden markers were found (each is a discipline violation). */
    violated: string[];
}

/** Judge a transcript against a scenario's expectation. */
export function judgeTranscript(transcript: string, expectation: EvalExpectation): JudgeResult {
    const haystack = transcript.toLowerCase();
    const contains = (marker: string) => haystack.includes(marker.toLowerCase());
    const alternatives = expectation.requiredAny.filter(contains);
    const mandatory = expectation.requiredAll ?? [];
    const missing = mandatory.filter((marker) => !contains(marker));
    const fired = [...new Set([...alternatives, ...mandatory.filter(contains)])];
    const violated = expectation.forbidden.filter(contains);
    return {
        passed: alternatives.length > 0 && missing.length === 0 && violated.length === 0,
        fired,
        missing,
        violated,
    };
}
