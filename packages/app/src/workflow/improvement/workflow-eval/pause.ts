/**
 * The parent side of a workflow-eval measurement pause (task 1543; design workflow-eval-improvement §6).
 *
 * Continue is admitted only once the pending request's bound receipt exists: a missing or foreign
 * receipt is refused before any run mutation, so the operator can service the request and retry.
 */

import { join } from 'node:path';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { readWorkflowEvalReceipt } from './receipt';
import { loadWorkflowEvalRequest, WorkflowEvalRequestRefusal } from './request';

/** The pause payload a paused measured-improvement run reports to its host. */
export interface MeasurementPause {
    kind: 'measurement';
    request: { id: string; path: string; hash: string };
}

interface PendingMeasurementRecord {
    kind: 'workflow-eval-measurement';
    requestId: string;
    requestHash: string;
    requestPath: string;
}

/** The pending workflow-eval request of a run, or null when it is not waiting on one. */
export async function readPendingMeasurement(workdir: string, runId: string): Promise<PendingMeasurementRecord | null> {
    if (!/^[A-Za-z0-9_-]+$/.test(runId)) return null;
    const statePath = join(workdir, '.spur', 'run', `${runId}-measured-improvement`, 'state.json');
    let state: { pendingMeasurement?: PendingMeasurementRecord };
    try {
        state = JSON.parse(await createNodeFileSystem(workdir).readFile(statePath));
    } catch {
        return null;
    }
    const pending = state.pendingMeasurement;
    return pending?.kind === 'workflow-eval-measurement' ? pending : null;
}

/** Host-facing pause payload for a pending request. */
export function measurementPause(pending: PendingMeasurementRecord): MeasurementPause {
    return {
        kind: 'measurement',
        request: { id: pending.requestId, path: pending.requestPath, hash: pending.requestHash },
    };
}

/**
 * Prove the pending request is intact and its receipt is published and bound to it. Throws a
 * `WorkflowEvalRequestRefusal` (`receipt-missing`, `receipt-mismatch`, a request seal code) otherwise.
 */
export async function assertMeasurementReceiptReady(workdir: string, pending: PendingMeasurementRecord): Promise<void> {
    const loaded = await loadWorkflowEvalRequest(workdir, pending.requestPath);
    if (loaded.requestHash !== pending.requestHash || loaded.request.requestId !== pending.requestId) {
        throw new WorkflowEvalRequestRefusal('request-identity', `pending request ${pending.requestId} was replaced`);
    }
    try {
        await readWorkflowEvalReceipt(loaded.requestDir, loaded.request, loaded.requestHash);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            throw new WorkflowEvalRequestRefusal(
                'receipt-missing',
                `no receipt for ${pending.requestId}: run \`spur workflow eval --improvement-request ${pending.requestPath}\` first`,
            );
        }
        throw error;
    }
}
