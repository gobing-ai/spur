/**
 * The parent side of a workflow-eval measurement pause (task 1543 AC3; design §6).
 *
 * A run is "waiting on a measurement" only when its state names a well-formed workflow-eval request;
 * anything else reads as not waiting. Continue is admitted only once that exact request's receipt
 * exists, so each refusal below must name what the operator has to do next.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
    assertMeasurementReceiptReady,
    measurementPause,
    readPendingMeasurement,
} from '../../../../src/workflow/improvement/workflow-eval/pause';
import { writeWorkflowEvalRequest } from '../../../../src/workflow/improvement/workflow-eval/request';
import { WorkflowEvalRequestRefusal } from '../../../../src/workflow/improvement/workflow-eval/service';
import { makeWorkflowEvalProject, type WorkflowEvalProject } from '../../workflow-eval-fixture';

const RUN = 'wfe-pause-1';
let project: WorkflowEvalProject;

beforeEach(async () => {
    project = await makeWorkflowEvalProject();
});

afterEach(async () => {
    await rm(project.tempParent, { recursive: true, force: true });
});

async function writeState(runId: string, body: string): Promise<void> {
    const dir = join(project.root, '.spur/run', `${runId}-measured-improvement`);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'state.json'), body);
}

async function issue() {
    const issued = await writeWorkflowEvalRequest({
        workdir: project.root,
        parentRunId: RUN,
        sequence: 1,
        operation: 'initialize',
        label: 'baseline',
        attempt: 0,
        outerRepetition: 0,
        split: 'tuning',
        bindings: project.bindings,
        bindingsRoot: project.root,
        candidateRoot: project.root,
        deadline: new Date(Date.now() + 3_600_000).toISOString(),
        timeoutMs: 60_000,
    });
    const pending = {
        kind: 'workflow-eval-measurement' as const,
        requestId: issued.request.requestId,
        requestHash: issued.requestHash,
        requestPath: join(issued.requestDir, 'request.json'),
    };
    return { issued, pending };
}

async function refusal(promise: Promise<unknown>): Promise<WorkflowEvalRequestRefusal> {
    try {
        await promise;
    } catch (error) {
        if (error instanceof WorkflowEvalRequestRefusal) return error;
        throw error;
    }
    throw new Error('expected a WorkflowEvalRequestRefusal');
}

describe('readPendingMeasurement', () => {
    test('an unsafe run id, a missing or corrupt state and a foreign pending kind all read as not waiting', async () => {
        expect(await readPendingMeasurement(project.root, '../escape')).toBeNull();
        expect(await readPendingMeasurement(project.root, 'no-such-run')).toBeNull();
        await writeState('corrupt', '{not json');
        expect(await readPendingMeasurement(project.root, 'corrupt')).toBeNull();
        await writeState('foreign', JSON.stringify({ pendingMeasurement: { kind: 'process', requestId: 'x' } }));
        expect(await readPendingMeasurement(project.root, 'foreign')).toBeNull();
        await writeState('idle', JSON.stringify({ phase: 'candidate' }));
        expect(await readPendingMeasurement(project.root, 'idle')).toBeNull();
    });

    test('a workflow-eval pending record is returned and maps onto the host pause payload', async () => {
        const { pending } = await issue();
        await writeState(RUN, JSON.stringify({ pendingMeasurement: pending }));
        const read = await readPendingMeasurement(project.root, RUN);
        expect(read).toEqual(pending);
        expect(measurementPause(pending)).toEqual({
            kind: 'measurement',
            request: { id: pending.requestId, path: pending.requestPath, hash: pending.requestHash },
        });
    });
});

describe('assertMeasurementReceiptReady', () => {
    test('an unserviced request is refused as receipt-missing and names the servicing command', async () => {
        const { pending } = await issue();
        const error = await refusal(assertMeasurementReceiptReady(project.root, pending));
        expect(error.code).toBe('receipt-missing');
        expect(error.message).toContain(`spur workflow eval --improvement-request ${pending.requestPath}`);
    });

    test('a pending record whose sealed identity no longer matches the request on disk is refused', async () => {
        const { pending } = await issue();
        const error = await refusal(
            assertMeasurementReceiptReady(project.root, { ...pending, requestHash: 'f'.repeat(64) }),
        );
        expect(error.code).toBe('request-identity');
    });
});
