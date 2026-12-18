import type { ActionResult, ActionRunContext, ActionRunner } from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { parseProvenance, resolvePaths } from '../../services/history-anatomy';
import {
    ImprovementReviewError,
    type ImprovementReviewResult,
    ImprovementReviewService,
} from '../../services/improvement-review';

const KIND = 'improvement-review';

function requiredString(options: Record<string, unknown>, key: string): string {
    const value = options[key];
    if (typeof value !== 'string' || value.trim() === '') throw new Error(`improvement-review: ${key} is required`);
    return value;
}

function varsFor(result: ImprovementReviewResult): Record<string, string> {
    return {
        reportPath: result.reportPath,
        reviewId: result.reviewId,
        reviewReceiptPath: result.receiptPath,
        reviewStatus: result.status,
        reviewActionCount: String(result.actions.length),
        reviewDirectCount: String(result.directCount),
        reviewTaskCount: String(result.taskCount),
        reviewApprovedCount: String(result.approvedCount),
        reviewStaleCount: String(result.staleCount),
        reviewIngestionGap: result.ingestionGap?.kind ?? '',
    };
}

/** Workflow transport for the deterministic Improvement Review coordinator. */
export class ImprovementReviewActionRunner implements ActionRunner {
    declare readonly kind: typeof KIND;

    // Explicit initialization keeps Bun 1.4.3's constructor coverage accurate.
    constructor() {
        this.kind = KIND;
    }

    async execute(options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        const operation = typeof options.operation === 'string' ? options.operation : 'prepare';
        const workdir = context.workdir ?? process.cwd();
        const service = new ImprovementReviewService({ fs: createNodeFileSystem(workdir) });
        try {
            if (context.vars.executor !== 'host')
                return {
                    ok: false,
                    error: 'improvement-review requires executor=host; unattended executors cannot approve or apply findings',
                };
            let result: ImprovementReviewResult;
            if (operation === 'prepare') {
                const source = requiredString(options, 'source');
                const dateOpt =
                    typeof options.date === 'string' && options.date.trim() ? options.date.trim() : undefined;
                const reportPath =
                    typeof options.reportPath === 'string' && options.reportPath.trim()
                        ? options.reportPath
                        : source === 'history-anatomy'
                          ? /^HA_TARGET=(.+)$/m.exec(
                                resolvePaths({
                                    helper: '',
                                    reportDir: 'docs/report',
                                    ...(dateOpt !== undefined ? { date: dateOpt } : {}),
                                }),
                            )?.[1]
                          : undefined;
                if (!reportPath) throw new Error('reportPath is required for this producer');
                result = await service.prepare({
                    workdir,
                    reportPath,
                    source,
                    ...(typeof options.sidecarPath === 'string' && options.sidecarPath.trim() !== ''
                        ? { sidecarPath: options.sidecarPath }
                        : {}),
                    ...(typeof options.reviewId === 'string' && options.reviewId.trim() !== ''
                        ? { reviewId: options.reviewId }
                        : {}),
                    ...(context.runId === undefined ? {} : { runId: context.runId }),
                });
                if (source === 'history-anatomy') {
                    const provenance = parseProvenance(result.reportSnapshot);
                    if (!provenance?.validatedAt || !provenance.runId)
                        throw new Error('history report lacks validated publication provenance');
                }
            } else if (operation === 'approve') {
                result = await service.approve({
                    workdir,
                    reviewId: requiredString(options, 'reviewId'),
                    approvalPath: requiredString(options, 'approvalPath'),
                });
            } else if (operation === 'seal-plan') {
                result = await service.sealPlan({
                    workdir,
                    reviewId: requiredString(options, 'reviewId'),
                    planPath: requiredString(options, 'planPath'),
                });
            } else if (operation === 'claim') {
                result = await service.claim({
                    workdir,
                    reviewId: requiredString(options, 'reviewId'),
                    runId: context.runId,
                });
            } else if (operation === 'file-task') {
                result = await service.fileTask({
                    workdir,
                    reviewId: requiredString(options, 'reviewId'),
                    runId: context.runId,
                    spurBin: requiredString(options, 'spurBin'),
                    ...(typeof options.feature === 'string' && options.feature ? { feature: options.feature } : {}),
                });
            } else if (operation === 'apply-direct') {
                result = await service.applyDirect({
                    workdir,
                    reviewId: requiredString(options, 'reviewId'),
                    runId: context.runId,
                });
            } else if (operation === 'finalize') {
                result = await service.finalize({
                    workdir,
                    reviewId: requiredString(options, 'reviewId'),
                });
            } else {
                return { ok: false, error: `improvement-review: unsupported operation ${operation}` };
            }
            return { ok: true, data: { ...result }, setVars: varsFor(result) };
        } catch (error) {
            const message = error instanceof ImprovementReviewError ? `${error.code}: ${error.message}` : String(error);
            return { ok: false, error: `improvement-review ${operation}: ${message}` };
        }
    }
}
