import { describe, expect, test } from 'bun:test';
import {
    deterministicTrialId,
    outcomeDecisionFingerprint,
    validateOutcomeEvidence,
} from '../../../src/workflow/improvement/outcome';

/**
 * Task 1538 — pure outcome-evidence validation (design measured-improvement-lineage §5).
 *
 * The ledger/SQLite cases live in `tests/workflow/measured-improvement-outcome-e2e.test.ts`; this
 * mirror covers the decision rules themselves.
 */

function evidence(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        schemaVersion: 1,
        experimentRunId: 'experiment-1',
        proposalId: 'proposal-1',
        decision: 'promoted',
        direction: 'minimize',
        metric: 'latency_ms_per_call',
        unit: 'ms/call',
        measurementContextKey: 'ctx-1',
        minGain: 0.05,
        proposalSnapshot: { status: 'evaluating', updatedAt: '2026-12-04T00:00:00.000Z' },
        finalValidation: { verdict: 'pass', baselineScore: 1.2, winnerScore: 0.8 },
        adoption: { adoptedTargetHashes: { 'src/gate.ts': 'sha256:adopted' } },
        postAdoptionVerification: { status: 'pass', checkedTargetHashes: { 'src/gate.ts': 'sha256:adopted' } },
        ...overrides,
    };
}

describe('outcome evidence validation (task 1538)', () => {
    test('refuses an unchanged incumbent, a failed final, bad verification and target drift', () => {
        expect(
            validateOutcomeEvidence(
                evidence({ finalValidation: { verdict: 'pass', baselineScore: 1.2, winnerScore: 1.18 } }),
            ).reasonCode,
        ).toBe('unchanged-incumbent');
        expect(
            validateOutcomeEvidence(
                evidence({ finalValidation: { verdict: 'fail', baselineScore: 1.2, winnerScore: 0.4 } }),
            ).reasonCode,
        ).toBe('final-validation-failed');
        expect(
            validateOutcomeEvidence(
                evidence({ postAdoptionVerification: { status: 'fail', checkedTargetHashes: { x: 'y' } } }),
            ).reasonCode,
        ).toBe('verification-failed');
        expect(
            validateOutcomeEvidence(
                evidence({
                    postAdoptionVerification: {
                        status: 'pass',
                        checkedTargetHashes: { 'packages/app/src/services/gate-x.ts': 'sha256:other' },
                    },
                }),
            ).reasonCode,
        ).toBe('adoption-drift');
    });

    test('refuses an inconclusive rejection and a rejection of a measured improvement', () => {
        const rejection = {
            decision: 'rejected',
            rejection: { conclusive: false, rootCause: 'noise', independentEvidenceRef: 'ref' },
            finalValidation: { verdict: 'fail', baselineScore: 1.2, winnerScore: 1.2 },
        };
        expect(validateOutcomeEvidence(evidence(rejection)).reasonCode).toBe('rejection-inconclusive');
        const unjustified = {
            decision: 'rejected',
            rejection: { conclusive: true, rootCause: 'noise', independentEvidenceRef: 'ref' },
        };
        expect(validateOutcomeEvidence(evidence(unjustified)).reasonCode).toBe('rejection-unjustified');
    });

    test('derives one deterministic trial id per decision', () => {
        const first = validateOutcomeEvidence(evidence());
        const second = validateOutcomeEvidence(evidence());
        expect(first.decisionFingerprint).toBe(second.decisionFingerprint);
        expect(first.trialId).toBe(deterministicTrialId(first.decisionFingerprint as string));
        const changed = validateOutcomeEvidence(
            evidence({ finalValidation: { verdict: 'pass', baselineScore: 1.2, winnerScore: 0.7 } }),
        );
        expect(changed.decisionFingerprint).not.toBe(first.decisionFingerprint);
    });

    test('fingerprint ignores receipt locations and timestamps', () => {
        const base = validateOutcomeEvidence(evidence());
        const withExtras = validateOutcomeEvidence({
            ...evidence(),
            recordedAt: '2026-01-01T00:00:00Z',
            receiptPath: 'x',
        });
        expect(withExtras.decisionFingerprint).toBe(base.decisionFingerprint);
        const projected = outcomeDecisionFingerprint(base.evidence as NonNullable<typeof base.evidence>);
        expect(projected).toBe(base.decisionFingerprint as string);
    });
});
