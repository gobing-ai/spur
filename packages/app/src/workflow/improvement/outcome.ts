/**
 * Evidence-qualified outcome validation (feature I66, task 1538; design
 * docs/design/measured-improvement-lineage.md §5).
 *
 * Pure module. A candidate win is NOT an adoption, and a rejected candidate is not a justified
 * terminal decision on its own: both have to arrive with the evidence the design names before the
 * ledger receives anything. Validation happens here, the atomic write happens in
 * `EvolutionService.recordMeasuredOutcome`, and the deterministic trial id makes a retry replay the
 * original decision instead of appending a second one.
 */
import { canonicalJson, sha256 } from './contract';

/** Evidence kinds the recorder accepts; anything else is a schema violation, not a decision. */
export interface ImprovementOutcomeEvidence {
    schemaVersion: 1;
    experimentRunId: string;
    proposalId: string;
    decision: 'promoted' | 'rejected';
    /** Metric direction the experiment scored in; the recorder has no contract to read it from. */
    direction: 'maximize' | 'minimize';
    /** The measurement context the experiment ran under (from the sealed lineage snapshot). */
    measurementContextKey: string;
    /** The metric id and unit the score is expressed in; recall needs them to compare envelopes. */
    metric: string;
    unit: string;
    /** Proposal state the evidence was produced against; a changed row is stale, not recordable. */
    proposalSnapshot: { status: string; updatedAt: string };
    /** present for `promoted` */
    finalValidation?: { verdict: 'pass' | 'fail'; baselineScore: number; winnerScore: number };
    minGain?: number;
    /** present for `promoted`: the bytes that were actually adopted, and the separate check on them. */
    adoption?: { adoptedTargetHashes: Record<string, string> };
    postAdoptionVerification?: { status: 'pass' | 'fail'; checkedTargetHashes: Record<string, string> };
    /** present for `rejected` */
    rejection?: { conclusive: boolean; rootCause: string; independentEvidenceRef: string };
}

/** Typed validation outcome; the caller maps it to a status, never to a crash. */
export interface ImprovementOutcomeValidation {
    status: 'ready' | 'invalid';
    reasonCode:
        | 'ready'
        | 'invalid-evidence'
        | 'unchanged-incumbent'
        | 'final-validation-failed'
        | 'adoption-missing'
        | 'adoption-drift'
        | 'verification-failed'
        | 'rejection-inconclusive'
        | 'rejection-unjustified';
    warnings: string[];
    evidence?: ImprovementOutcomeEvidence;
    /** Canonical decision fingerprint: identical decisions replay, different ones are refused. */
    decisionFingerprint?: string;
    /** Deterministic trial primary key derived from the fingerprint. */
    trialId?: string;
}

function invalid(
    reasonCode: ImprovementOutcomeValidation['reasonCode'],
    message: string,
): ImprovementOutcomeValidation {
    return { status: 'invalid', reasonCode, warnings: [message] };
}

function nonEmpty(value: unknown): value is string {
    return typeof value === 'string' && value.trim() !== '';
}

function hashMap(value: unknown): value is Record<string, string> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const entries = Object.entries(value as Record<string, unknown>);
    return entries.length > 0 && entries.every(([key, item]) => nonEmpty(key) && nonEmpty(item));
}

function sameHashes(left: Record<string, string>, right: Record<string, string>): boolean {
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    if (leftKeys.length !== rightKeys.length) return false;
    return leftKeys.every((key, index) => key === rightKeys[index] && left[key] === right[key]);
}

/**
 * Does the measured delta clear the declared gain, in the metric's own direction?
 *
 * `minGain` is an absolute delta in the metric's unit (§4.1/§8.3), so this is a comparison of units,
 * never a ratio and never a significance test.
 */
function meaningfullyImproved(
    finalValidation: { baselineScore: number; winnerScore: number },
    minGain: number,
    direction: 'maximize' | 'minimize',
): boolean {
    const delta =
        direction === 'minimize'
            ? finalValidation.baselineScore - finalValidation.winnerScore
            : finalValidation.winnerScore - finalValidation.baselineScore;
    return Number.isFinite(delta) && delta >= minGain && delta > 0;
}

/**
 * Validate outcome evidence against the experiment that produced it.
 *
 * `resolved` supplies what the evidence may not invent: the metric direction and the declared gain.
 * Every refusal is pre-write, so a refused decision leaves the ledger untouched.
 */
export function validateOutcomeEvidence(raw: unknown): ImprovementOutcomeValidation {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        return invalid('invalid-evidence', 'outcome evidence must be a JSON object');
    }
    const record = raw as Record<string, unknown>;
    if (record.schemaVersion !== 1) return invalid('invalid-evidence', 'outcome evidence schemaVersion must be 1');
    for (const key of ['experimentRunId', 'proposalId', 'measurementContextKey', 'metric', 'unit'] as const) {
        if (!nonEmpty(record[key]))
            return invalid('invalid-evidence', `outcome evidence.${key} must be a non-empty string`);
    }
    if (record.decision !== 'promoted' && record.decision !== 'rejected') {
        return invalid('invalid-evidence', 'outcome evidence.decision must be promoted or rejected');
    }
    if (record.direction !== 'maximize' && record.direction !== 'minimize') {
        return invalid('invalid-evidence', 'outcome evidence.direction must be maximize or minimize');
    }
    if (typeof record.minGain !== 'number' || !Number.isFinite(record.minGain) || record.minGain < 0) {
        return invalid('invalid-evidence', 'outcome evidence.minGain must be a finite non-negative number');
    }
    const resolved = {
        direction: record.direction as 'maximize' | 'minimize',
        minGain: record.minGain as number,
    };
    const snapshot = record.proposalSnapshot;
    if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
        return invalid('invalid-evidence', 'outcome evidence.proposalSnapshot must declare status and updatedAt');
    }
    const snapshotRecord = snapshot as Record<string, unknown>;
    if (!nonEmpty(snapshotRecord.status) || !nonEmpty(snapshotRecord.updatedAt)) {
        return invalid('invalid-evidence', 'outcome evidence.proposalSnapshot must declare status and updatedAt');
    }

    const evidence = record as unknown as ImprovementOutcomeEvidence;
    const finalValidation = evidence.finalValidation;
    const improved =
        finalValidation !== undefined &&
        finalValidation.verdict === 'pass' &&
        meaningfullyImproved(finalValidation, resolved.minGain, resolved.direction);

    if (evidence.decision === 'promoted') {
        if (finalValidation === undefined) {
            return invalid('final-validation-failed', 'promoted requires the final validation measurement');
        }
        if (evidence.minGain === undefined || evidence.minGain !== resolved.minGain) {
            return invalid('invalid-evidence', 'promoted must declare the gain the experiment was qualified under');
        }
        if (finalValidation.verdict !== 'pass') {
            return invalid('final-validation-failed', 'final validation did not pass, so the incumbent is unchanged');
        }
        if (!Number.isFinite(finalValidation.baselineScore) || !Number.isFinite(finalValidation.winnerScore)) {
            return invalid('invalid-evidence', 'final validation scores must be finite numbers');
        }
        if (!improved) {
            return invalid(
                'unchanged-incumbent',
                'the final winner did not clear the declared minimum gain, so there is no adoption to record',
            );
        }
        if (evidence.adoption === undefined || !hashMap(evidence.adoption.adoptedTargetHashes)) {
            return invalid('adoption-missing', 'promoted requires the adopted target hashes');
        }
        if (evidence.postAdoptionVerification === undefined) {
            return invalid('adoption-missing', 'promoted requires a separate post-adoption verification');
        }
        if (evidence.postAdoptionVerification.status !== 'pass') {
            return invalid('verification-failed', 'post-adoption verification did not pass');
        }
        if (!hashMap(evidence.postAdoptionVerification.checkedTargetHashes)) {
            return invalid('invalid-evidence', 'post-adoption verification must report the hashes it checked');
        }
        if (!sameHashes(evidence.adoption.adoptedTargetHashes, evidence.postAdoptionVerification.checkedTargetHashes)) {
            return invalid(
                'adoption-drift',
                'the verified target hashes differ from the adopted ones, so this adoption is not the one measured',
            );
        }
    } else {
        const rejection = evidence.rejection;
        if (rejection === undefined || rejection.conclusive !== true) {
            return invalid('rejection-inconclusive', 'a terminal rejection needs conclusive independent evidence');
        }
        if (!nonEmpty(rejection.rootCause)) return invalid('rejection-inconclusive', 'a rejection needs a root cause');
        if (!nonEmpty(rejection.independentEvidenceRef)) {
            return invalid('rejection-inconclusive', 'a rejection needs an independent evidence reference');
        }
        if (improved && finalValidation?.verdict === 'pass') {
            return invalid(
                'rejection-unjustified',
                'the final validation measured a meaningful improvement, so rejecting it is not justified',
            );
        }
    }

    const fingerprint = outcomeDecisionFingerprint(evidence);
    return {
        status: 'ready',
        reasonCode: 'ready',
        warnings: [],
        evidence,
        decisionFingerprint: fingerprint,
        trialId: deterministicTrialId(fingerprint),
    };
}

/**
 * Canonical decision fingerprint.
 *
 * Includes every decision-relevant field and excludes timestamps, paths and receipt locations, so the
 * same decision replays to the same fingerprint regardless of when or where it is retried.
 */
export function outcomeDecisionFingerprint(evidence: ImprovementOutcomeEvidence): string {
    const projected = {
        schemaVersion: evidence.schemaVersion,
        experimentRunId: evidence.experimentRunId,
        proposalId: evidence.proposalId,
        decision: evidence.decision,
        measurementContextKey: evidence.measurementContextKey,
        metric: evidence.metric,
        unit: evidence.unit,
        direction: evidence.direction,
        proposalSnapshot: evidence.proposalSnapshot,
        ...(evidence.finalValidation === undefined ? {} : { finalValidation: evidence.finalValidation }),
        ...(evidence.minGain === undefined ? {} : { minGain: evidence.minGain }),
        ...(evidence.adoption === undefined ? {} : { adoption: evidence.adoption }),
        ...(evidence.postAdoptionVerification === undefined
            ? {}
            : { postAdoptionVerification: evidence.postAdoptionVerification }),
        ...(evidence.rejection === undefined ? {} : { rejection: evidence.rejection }),
    };
    return sha256(canonicalJson(projected));
}

/** Deterministic trial primary key: the retry guard is the unique index, not an extra table. */
export function deterministicTrialId(fingerprint: string): string {
    return `evt_i66_${fingerprint.slice(0, 32)}`;
}

/** The stored delta payload: the decision plus the envelope compatible recall reads (task 1537). */
export function outcomeDeltaPayload(evidence: ImprovementOutcomeEvidence, fingerprint: string): string {
    const delta =
        evidence.finalValidation === undefined
            ? {}
            : {
                  score: evidence.finalValidation.winnerScore,
                  baselineScore: evidence.finalValidation.baselineScore,
              };
    return JSON.stringify({
        ...delta,
        i66Outcome: {
            decision: evidence.decision,
            decisionFingerprint: fingerprint,
            experimentRunId: evidence.experimentRunId,
        },
        schemaVersion: 1,
        comparisonKey: evidence.measurementContextKey,
        metric: evidence.metric,
        unit: evidence.unit,
        ...(evidence.decision === 'promoted' ? { verifiedAdoption: true } : {}),
        ...(evidence.rejection === undefined ? {} : { rootCause: evidence.rejection.rootCause }),
    });
}
