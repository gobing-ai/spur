/**
 * Workflow-eval measurement servicing (task 1542; design workflow-eval-improvement §5).
 *
 * The only caller that may spend a comparator run for a measured-improvement request: a supported
 * top-level host with the parent run paused on exactly this request. Every refusal happens BEFORE a
 * claim, worktree, fixture task or child run exists. The claim is exclusive and immutable: a claim
 * without a receipt is an ambiguous crash and is never rerun.
 */
import { existsSync } from 'node:fs';
import { open, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getEnvVars, type WorkflowEvalMeasurementReceipt, type WorkflowEvalObservation } from '@gobing-ai/spur-config';
import { openExistingDb, RunDao } from '@gobing-ai/spur-domain';
import { type EvalRequestRecord, runEvalRequest } from '../../pipeline-eval';
import { sha256 } from '../contract';
import {
    aggregateWorkflowEvalObservations,
    publishWorkflowEvalReceipt,
    readWorkflowEvalReceipt,
    requestShape,
    WORKFLOW_EVAL_COST_LIMITATION,
} from './receipt';
import { bytesHash, loadWorkflowEvalRequest, safeRelative, WorkflowEvalRequestRefusal } from './request';

export { WorkflowEvalRequestRefusal } from './request';

/** Run-origin markers that identify a nested or workflow-child caller (never cleared here). */
export const WORKFLOW_EVAL_ORIGIN_MARKERS = [
    'SPUR_EVAL_PIPELINE_ACTIVE',
    'SPUR_RUN_ID',
    'SPUR_WORKFLOW_RUN_ACTIVE',
] as const;

/** The installed-package path segment a qualified comparator entry must resolve through. */
const INSTALLED_SEGMENT = '/node_modules/@gobing-ai/spur/';

/** Inputs for {@link serviceWorkflowEvalRequest}. */
export interface ServiceWorkflowEvalRequestOptions {
    projectDir: string;
    requestPath: string;
    /** Explicit installed CLI argv the comparator runs (`[runtime, entry]`). */
    spurArgv: string[];
    /** Caller environment, checked for origin markers (defaults to the process environment). */
    env?: Record<string, string | undefined>;
    /** Capability preflight of the candidate workflow; returns human-readable failures. */
    preflight: (workflowPath: string) => Promise<string[]>;
    /** Child environment for comparator runs. */
    childEnv?: Record<string, string>;
    /** Comparator execution (defaults to {@link runEvalRequest}); injectable like `preflight`. */
    comparator?: typeof runEvalRequest;
}

/** Service outcome. */
export interface ServiceWorkflowEvalResult {
    status: 'published' | 'replayed';
    receipt: WorkflowEvalMeasurementReceipt;
    receiptPath: string;
    reportPath: string | null;
    warnings: string[];
}

function refuse(code: string, message: string): never {
    throw new WorkflowEvalRequestRefusal(code, message);
}

/** Resolved real path, or `fallback` when the path does not resolve (identity checks then fail closed). */
async function realpathOr(path: string, fallback: string): Promise<string> {
    try {
        return await realpath(path);
    } catch {
        return fallback;
    }
}

/** Service one sealed request end to end, or refuse before spending. */
export async function serviceWorkflowEvalRequest(
    options: ServiceWorkflowEvalRequestOptions,
): Promise<ServiceWorkflowEvalResult> {
    const env = options.env ?? getEnvVars();
    for (const marker of WORKFLOW_EVAL_ORIGIN_MARKERS) {
        if ((env[marker] ?? '').length > 0) {
            refuse(
                'nested-origin',
                `refusing to service a workflow-eval request from inside a run (${marker} is set); ` +
                    'run it from a top-level host shell — the marker is left untouched',
            );
        }
    }
    const { request, requestHash, requestDir } = await loadWorkflowEvalRequest(options.projectDir, options.requestPath);
    if (Date.parse(request.deadline) <= Date.now())
        refuse('deadline', `request deadline ${request.deadline} has passed`);

    const dbPath = join(options.projectDir, '.spur/spur.db');
    if (!existsSync(dbPath)) refuse('parent-not-paused', 'project has no run database');
    const db = await openExistingDb(dbPath);
    let parentStatus: string | undefined;
    try {
        parentStatus = (await new RunDao(db).traceRowById(request.parentRunId))?.status;
    } finally {
        db.close();
    }
    if (parentStatus !== 'paused') {
        refuse('parent-not-paused', `parent run ${request.parentRunId} is ${parentStatus ?? 'missing'}, not paused`);
    }
    const statePath = join(
        options.projectDir,
        '.spur/run',
        `${request.parentRunId}-measured-improvement`,
        'state.json',
    );
    let pending: { requestId?: unknown; requestHash?: unknown } | undefined;
    try {
        pending = (JSON.parse(await readFile(statePath, 'utf-8')) as { pendingMeasurement?: typeof pending })
            .pendingMeasurement;
    } catch {
        pending = undefined;
    }
    if (pending?.requestId !== request.requestId || pending?.requestHash !== requestHash) {
        refuse(
            'parent-pending-mismatch',
            `parent ${request.parentRunId} is not paused on request ${request.requestId}`,
        );
    }

    // Replay: a published receipt is returned as-is (and must be bound to this request).
    if (existsSync(join(requestDir, 'result.json'))) {
        const replay = await readWorkflowEvalReceipt(requestDir, request, requestHash);
        return {
            status: 'replayed',
            receipt: replay.receipt,
            receiptPath: replay.path,
            reportPath: null,
            warnings: [],
        };
    }

    const [runtime, entry, ...extra] = options.spurArgv;
    const entryReal = entry === undefined ? '' : await realpathOr(entry, '');
    if (extra.length > 0 || runtime === undefined || !entryReal.includes(INSTALLED_SEGMENT)) {
        refuse(
            'comparator-not-installed',
            `comparator must be an installed @gobing-ai/spur entry, got: ${options.spurArgv.join(' ')} (a source-local launcher is refused)`,
        );
    }
    const entryHash = await readFile(entryReal).then(bytesHash);
    if (entryHash !== request.comparator.entryHash || entryReal !== (await realpathOr(request.comparator.entry, ''))) {
        refuse('comparator-identity', 'installed comparator entry differs from the frozen comparator identity');
    }
    if ((await realpathOr(runtime, '')) !== (await realpathOr(request.comparator.runtime, '?'))) {
        refuse('comparator-identity', 'comparator runtime differs from the frozen comparator identity');
    }

    const failures = await options.preflight(join(requestDir, 'snapshot', request.workflowPath));
    if (failures.length > 0)
        refuse('capability', `candidate workflow capability preflight failed: ${failures.join('; ')}`);

    // Exclusive immutable claim — the last check before any spending.
    const claimPath = join(requestDir, 'claim.json');
    let claim: Awaited<ReturnType<typeof open>>;
    try {
        claim = await open(claimPath, 'wx');
    } catch {
        refuse(
            'abandoned-claim',
            `request ${request.requestId} was already claimed without a receipt; it is never rerun`,
        );
    }
    try {
        await claim.writeFile(
            `${JSON.stringify({ requestId: request.requestId, requestHash, pid: process.pid, claimedAt: new Date().toISOString() })}\n`,
        );
    } finally {
        await claim.close();
    }

    const executions = Array.from({ length: request.samples }, (_, repetition) =>
        request.fixtures.map((fixture) => ({
            fixture: fixture.name,
            repetition,
            bodyPath: join(requestDir, safeRelative(fixture.path, 'fixture path')),
            // Run ids allow only alphanumerics and dashes; fixture names are SAFE_NAME, so map `_` too.
            childRunId: `${request.requestId}-${fixture.name}-${repetition}`.replace(/[^A-Za-z0-9-]/g, '-'),
        })),
    ).flat();
    const records: EvalRequestRecord[] = [];
    const reportPath = join(requestDir, 'report.json');
    let failure: string | null = null;
    let warnings: string[] = [];
    try {
        const result = await (options.comparator ?? runEvalRequest)({
            projectRoot: options.projectDir,
            pipeline: request.workflowPath,
            frozen: {
                sourceRef: request.sourceCommit,
                overlayRoot: join(requestDir, 'snapshot'),
                overlayPaths: request.overlay.map((o) => o.path),
                fixtureConfigPath: request.fixtureConfigPath,
            },
            executions,
            spurArgv: options.spurArgv,
            timeoutMs: request.timeoutMs,
            ...(options.childEnv !== undefined ? { env: options.childEnv } : {}),
            onRecord: async (record) => {
                records.push(record);
                await writeFile(reportPath, `${JSON.stringify({ requestId: request.requestId, records }, null, 2)}\n`);
            },
        });
        warnings = result.warnings;
    } catch (error) {
        // Uncertain mid-run failure: publish a refused receipt from what was observed; never retry.
        failure = `comparator failed: ${(error as Error).message}`;
    }
    const observations: WorkflowEvalObservation[] = records.map((r) => ({
        fixture: r.fixture,
        repetition: r.repetition,
        childRunId: r.childRunId,
        wbs: r.wbs,
        wallClockMs: r.wallClockMs,
        exitCode: r.exitCode,
        verdict: r.verdict,
        gateOutcomes: r.gateOutcomes,
        definitionDigest: r.definitionDigest,
        tokenCost: r.tokenCost,
        recordHash: sha256(JSON.stringify(r)),
    }));
    const aggregate = aggregateWorkflowEvalObservations(requestShape(request), observations);
    const receipt: WorkflowEvalMeasurementReceipt = {
        schemaVersion: 1,
        kind: 'workflow-eval-measurement-receipt',
        requestId: request.requestId,
        requestHash,
        parentRunId: request.parentRunId,
        operation: request.operation,
        label: request.label,
        split: request.split,
        sequence: request.sequence,
        outerRepetition: request.outerRepetition,
        snapshotHash: request.snapshotHash,
        status: failure === null ? 'measured' : 'refused',
        reason: failure ?? aggregate.reason,
        passed: failure === null && aggregate.passed,
        score: failure === null ? aggregate.score : null,
        repetitionMeans: aggregate.repetitionMeans,
        relativeSpread: aggregate.relativeSpread,
        observations,
        observationsHash: sha256(JSON.stringify(observations)),
        definitionDigest: aggregate.definitionDigest,
        comparator: request.comparator,
        costUsd: null,
        costLimitation: WORKFLOW_EVAL_COST_LIMITATION,
        completedAt: new Date().toISOString(),
    };
    const receiptPath = await publishWorkflowEvalReceipt(requestDir, receipt);
    return {
        status: 'published',
        receipt,
        receiptPath,
        reportPath: existsSync(reportPath) ? reportPath : null,
        warnings,
    };
}
