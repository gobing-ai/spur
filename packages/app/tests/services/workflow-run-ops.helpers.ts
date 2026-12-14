import { DbWorkflowPersistenceAdapter } from '@gobing-ai/ts-dual-workflow-engine';
import type { WorkflowAppServiceContext } from '../../src/services/workflow-service';

/** The effective vars one run persisted — the same snapshot a resume reads (1584 R3). */
export async function effectiveVarsOf(ctx: WorkflowAppServiceContext, runId: string): Promise<Record<string, unknown>> {
    const snapshot = await new DbWorkflowPersistenceAdapter(await ctx.getDb()).loadLatestStateSnapshot(runId);
    const raw = (snapshot?.data as { effectiveVars?: unknown } | undefined)?.effectiveVars;
    return raw === null || typeof raw !== 'object' ? {} : (raw as Record<string, unknown>);
}
