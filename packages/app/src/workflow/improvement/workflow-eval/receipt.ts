/**
 * Workflow-eval measurement receipts (task 1542; design workflow-eval-improvement §§3, 5, 7).
 *
 * Aggregation is the declared raw wall-time rule: every (fixture, repetition) observation exactly
 * once, per-repetition mean over fixtures, score = median of those means. Correctness gates PASS,
 * never the score: a fast incorrect candidate keeps its real timing with `passed: false`.
 */
import { link, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
    type WorkflowEvalMeasurementReceipt,
    type WorkflowEvalMeasurementRequest,
    type WorkflowEvalObservation,
    workflowEvalMeasurementReceiptSchema,
} from '@gobing-ai/spur-config';
import { sha256 } from '../contract';
import { WorkflowEvalRequestRefusal } from './request';

/** Why cost stays unknown: legacy `tokenCost` is a history-window figure, not a complete experiment cost. */
export const WORKFLOW_EVAL_COST_LIMITATION =
    'costUsd is unknown: per-fixture tokenCost is a history-window correlation, not complete experiment cost';

/** The request facts aggregation depends on. */
export interface AggregationShape {
    fixtures: string[];
    samples: number;
    requiredGates: string[];
    maxRelativeSpread: number;
}

/** Aggregated measurement outcome. */
export interface WorkflowEvalAggregate {
    passed: boolean;
    score: number | null;
    repetitionMeans: number[];
    relativeSpread: number | null;
    definitionDigest: string | null;
    reason: string | null;
}

function median(values: number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function correctnessFailure(o: WorkflowEvalObservation, requiredGates: string[]): string | null {
    const at = `${o.fixture}#${o.repetition}`;
    if (o.exitCode !== 0) return `${at} exited ${o.exitCode}`;
    if (o.verdict !== 'PASS') return `${at} verdict ${o.verdict ?? 'missing'}`;
    for (const gate of requiredGates) {
        const outcome = o.gateOutcomes.find((g) => g.startsWith(`${gate}=`));
        if (outcome?.slice(gate.length + 1).toUpperCase() !== 'PASS')
            return `${at} gate ${gate} ${outcome ?? 'missing'}`;
    }
    return null;
}

/** Apply the declared aggregation and correctness rules to raw observations. */
export function aggregateWorkflowEvalObservations(
    shape: AggregationShape,
    observations: WorkflowEvalObservation[],
): WorkflowEvalAggregate {
    const none = (reason: string, digest: string | null = null): WorkflowEvalAggregate => ({
        passed: false,
        score: null,
        repetitionMeans: [],
        relativeSpread: null,
        definitionDigest: digest,
        reason,
    });
    const seen = new Map<string, WorkflowEvalObservation>();
    for (const o of observations) {
        const key = `${o.fixture}#${o.repetition}`;
        if (seen.has(key)) return none(`incomplete observations: duplicate ${key}`);
        seen.set(key, o);
    }
    const expected = shape.fixtures.flatMap((f) => Array.from({ length: shape.samples }, (_, r) => `${f}#${r}`));
    const missing = expected.filter((k) => !seen.has(k));
    if (missing.length > 0 || seen.size !== expected.length) {
        return none(`incomplete observations: missing ${missing.join(', ') || 'unexpected extra'}`);
    }
    const digests = new Set(observations.map((o) => o.definitionDigest));
    const [digest] = [...digests];
    if (digests.size !== 1 || digest === null || digest === undefined) {
        return none('observations do not share one resolved workflow definition digest');
    }
    const repetitionMeans = Array.from({ length: shape.samples }, (_, r) => {
        const walls = shape.fixtures.map((f) => seen.get(`${f}#${r}`)?.wallClockMs ?? 0);
        return walls.reduce((a, b) => a + b, 0) / walls.length;
    });
    const score = median(repetitionMeans);
    if (!(score > 0)) return none('nonpositive median wall time', digest);
    const relativeSpread = (Math.max(...repetitionMeans) - Math.min(...repetitionMeans)) / score;
    const failures = observations.map((o) => correctnessFailure(o, shape.requiredGates)).filter((f) => f !== null);
    const reasons: string[] = [];
    const unstable = relativeSpread > shape.maxRelativeSpread;
    if (unstable) reasons.push(`relative spread ${relativeSpread.toFixed(3)} exceeds ${shape.maxRelativeSpread}`);
    if (failures.length) reasons.push(`correctness failed: ${failures.slice(0, 5).join('; ')}`);
    return {
        passed: reasons.length === 0,
        score: unstable ? null : score,
        repetitionMeans,
        relativeSpread,
        definitionDigest: digest,
        reason: reasons.join('; ') || null,
    };
}

/** Aggregation shape of a sealed request. */
export function requestShape(request: WorkflowEvalMeasurementRequest): AggregationShape {
    return {
        fixtures: request.fixtures.map((f) => f.name),
        samples: request.samples,
        requiredGates: request.requiredGates,
        maxRelativeSpread: request.maxRelativeSpread,
    };
}

/**
 * Publish atomically and exactly once: write a temp file, then hard-link it into place. `link`
 * fails with EEXIST instead of overwriting, so a second publisher can never replace a receipt.
 */
export async function publishWorkflowEvalReceipt(
    requestDir: string,
    receipt: WorkflowEvalMeasurementReceipt,
): Promise<string> {
    const valid = workflowEvalMeasurementReceiptSchema.parse(receipt);
    const finalPath = join(requestDir, 'result.json');
    const tmp = join(requestDir, `.result.${process.pid}.${Date.now()}.tmp`);
    await writeFile(tmp, `${JSON.stringify(valid, null, 2)}\n`, { flag: 'wx' });
    try {
        await link(tmp, finalPath);
    } finally {
        await unlink(tmp).catch(() => {});
    }
    return finalPath;
}

/**
 * Read the published receipt and prove it belongs to this exact request. Throws a
 * `receipt-mismatch` refusal for anything foreign, malformed or rebound.
 */
export async function readWorkflowEvalReceipt(
    requestDir: string,
    request: WorkflowEvalMeasurementRequest,
    requestHash: string,
): Promise<{ receipt: WorkflowEvalMeasurementReceipt; receiptHash: string; path: string }> {
    const path = join(requestDir, 'result.json');
    const bytes = await readFile(path, 'utf-8');
    let receipt: WorkflowEvalMeasurementReceipt;
    try {
        receipt = workflowEvalMeasurementReceiptSchema.parse(JSON.parse(bytes));
    } catch (error) {
        throw new WorkflowEvalRequestRefusal('receipt-mismatch', `receipt is malformed: ${(error as Error).message}`);
    }
    const bound =
        receipt.requestId === request.requestId &&
        receipt.requestHash === requestHash &&
        receipt.parentRunId === request.parentRunId &&
        receipt.sequence === request.sequence &&
        receipt.label === request.label &&
        receipt.split === request.split &&
        receipt.snapshotHash === request.snapshotHash;
    if (!bound) throw new WorkflowEvalRequestRefusal('receipt-mismatch', 'receipt is bound to a different request');
    if (sha256(JSON.stringify(receipt.observations)) !== receipt.observationsHash) {
        throw new WorkflowEvalRequestRefusal('receipt-mismatch', 'receipt observations were altered after publication');
    }
    return { receipt, receiptHash: sha256(bytes), path };
}
