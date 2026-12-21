import type { ActionResult, ActionRunContext, ActionRunner } from '@gobing-ai/ts-dual-workflow-engine';
import { NodeProcessExecutor, type ProcessExecutor } from '@gobing-ai/ts-runtime';
import { FixghaRun, isFixghaOperation } from '../../services/fixgha-run';
import { childProcessEnv } from './child-env';

/** Workflow transport for deterministic CI repair operations. */
export class FixghaPipelineActionRunner implements ActionRunner {
    readonly kind = 'fixgha-pipeline';
    constructor(private readonly executor: ProcessExecutor = new NodeProcessExecutor()) {}
    async execute(options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        if (!isFixghaOperation(options.operation)) return { ok: false, error: 'unknown fixgha operation' };
        const vars = context.vars ?? {};
        const run = new FixghaRun(
            context.workdir ?? process.cwd(),
            context.runId,
            vars,
            this.executor,
            childProcessEnv(vars),
        );
        try {
            const route = await run.execute(options.operation);
            return {
                ok: true,
                data: { route },
                setVars: { fixghaRoute: route, fixghaLedgerDigest: await run.digest() },
            };
        } catch {
            return { ok: false, error: 'fixgha run evidence unavailable' };
        }
    }
}
