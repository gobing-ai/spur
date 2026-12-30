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

describe('outcome evidence refusals', () => {
    const verdict = (raw: unknown): string => {
        const result = validateOutcomeEvidence(raw);
        // A refusal must never carry a trial id a caller could write to the ledger.
        expect(result.trialId).toBeUndefined();
        return `${result.reasonCode}: ${result.warnings[0]}`;
    };

    test.each([
        ['not an object', null, 'must be a JSON object'],
        ['an array', [], 'must be a JSON object'],
        ['another schema version', evidence({ schemaVersion: 2 }), 'schemaVersion must be 1'],
        ['a blank identity', evidence({ proposalId: ' ' }), 'proposalId must be a non-empty string'],
        ['an unknown decision', evidence({ decision: 'maybe' }), 'must be promoted or rejected'],
        ['an unknown direction', evidence({ direction: 'up' }), 'must be maximize or minimize'],
        ['a negative gain', evidence({ minGain: -1 }), 'must be a finite non-negative number'],
        ['no proposal snapshot', evidence({ proposalSnapshot: null }), 'must declare status and updatedAt'],
        ['a partial snapshot', evidence({ proposalSnapshot: { status: 'x' } }), 'must declare status and updatedAt'],
        [
            'a non-finite score',
            evidence({ finalValidation: { verdict: 'pass', baselineScore: Number.NaN, winnerScore: 1 } }),
            'scores must be finite',
        ],
        [
            'unlisted verified hashes',
            evidence({ postAdoptionVerification: { status: 'pass', checkedTargetHashes: {} } }),
            'must report the hashes it checked',
        ],
    ])('malformed evidence is invalid: %s', (_name, raw, message) => {
        expect(verdict(raw)).toStartWith('invalid-evidence: ');
        expect(verdict(raw)).toContain(message);
    });

    test('a promotion without its measurement, adoption or verification is refused by what is missing', () => {
        expect(verdict(evidence({ finalValidation: undefined }))).toStartWith('final-validation-failed');
        expect(verdict(evidence({ adoption: undefined }))).toContain('requires the adopted target hashes');
        expect(verdict(evidence({ postAdoptionVerification: undefined }))).toContain('post-adoption verification');
    });

    test('verifying more files than were adopted is drift', () => {
        const checkedTargetHashes = { 'src/gate.ts': 'sha256:adopted', 'src/extra.ts': 'sha256:extra' };
        expect(verdict(evidence({ postAdoptionVerification: { status: 'pass', checkedTargetHashes } }))).toStartWith(
            'adoption-drift',
        );
    });

    test('a conclusive rejection still needs a root cause and an evidence reference', () => {
        const rejected = (rejection: Record<string, unknown>): string =>
            verdict(evidence({ decision: 'rejected', rejection: { conclusive: true, ...rejection } }));
        expect(rejected({ rootCause: '', independentEvidenceRef: 'ref' })).toContain('needs a root cause');
        expect(rejected({ rootCause: 'noise', independentEvidenceRef: '' })).toContain('evidence reference');
    });
});
