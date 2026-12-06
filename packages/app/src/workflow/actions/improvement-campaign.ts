import type { DbAdapter } from '@gobing-ai/spur-domain';
import type { ActionResult, ActionRunContext, ActionRunner } from '@gobing-ai/ts-dual-workflow-engine';
import type { ProcessExecutor } from '@gobing-ai/ts-runtime';
import { ImprovementCampaignDispatcher } from '../../improvement-campaign/dispatch';
import { ImprovementCampaignError, ImprovementCampaignService } from '../../improvement-campaign/service';

/** Composition-root inputs for the campaign builtin; no config or database is loaded eagerly. */
export interface ImprovementCampaignActionOptions {
    /** Lazy project DB accessor. Absent means the campaign action is not registered at all. */
    getDb: () => Promise<DbAdapter>;
    /** Injected epoch-ms clock (tests own expiry). */
    now?: () => number;
    /** Bundled config root; activation freezes the profile descriptor + evaluator asset from here. */
    assetsRoot?: string;
    /** Already-merged project `improvement` slice (profile version pins). */
    improvement?: { profiles?: Record<string, { version?: number }> };
    /** Process executor for the async child launch (injectable so argv shape is provable). */
    processExecutor?: ProcessExecutor;
    /** Trusted installed CLI launch string for the child (default `spur`). */
    spurBin?: string;
}

const KIND = 'improvement-campaign';

/**
 * The bundled `improvement-campaign` workflow's only action (I67 task 1539; design §3).
 *
 * It is a transport, not a policy owner: every decision — definition validation, path safety,
 * freeze, refusal — belongs to `ImprovementCampaignService`. A refusal is an `ok: false` result
 * with the code in `data`, so the workflow routes to `failed` and the operator sees why nothing
 * was activated.
 */
export class ImprovementCampaignActionRunner implements ActionRunner {
    readonly kind = KIND;

    constructor(private readonly options: ImprovementCampaignActionOptions) {}

    async execute(options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        const operation = typeof options.operation === 'string' ? options.operation : 'preview';
        const campaignPath = typeof options.campaignPath === 'string' ? options.campaignPath : undefined;
        const activationId = typeof options.activationId === 'string' ? options.activationId : undefined;
        // The workflow passes the invoking CLI (vars.spurBin); the injected option is the fallback.
        const spurBin =
            typeof options.spurBin === 'string' && options.spurBin.trim() !== ''
                ? options.spurBin
                : this.options.spurBin;
        const service = new ImprovementCampaignService({
            cwd: context.workdir ?? process.cwd(),
            getDb: this.options.getDb,
            ...(this.options.now !== undefined ? { now: this.options.now } : {}),
            ...(this.options.assetsRoot !== undefined ? { assetsRoot: this.options.assetsRoot } : {}),
            ...(this.options.improvement !== undefined ? { improvement: this.options.improvement } : {}),
        });
        try {
            // `tick` is the dispatch/recovery operation (task 1540): reconcile owned admissions,
            // then admit at most one proposal. Every other operation is service policy.
            const data: Record<string, unknown> =
                operation.trim() === 'tick'
                    ? ((await new ImprovementCampaignDispatcher(service, {
                          cwd: context.workdir ?? process.cwd(),
                          getDb: this.options.getDb,
                          ...(this.options.now !== undefined ? { now: this.options.now } : {}),
                          ...(this.options.processExecutor !== undefined
                              ? { processExecutor: this.options.processExecutor }
                              : {}),
                          ...(spurBin !== undefined ? { spurBin } : {}),
                      }).tick({ activationId })) as unknown as Record<string, unknown>)
                    : await service.run({
                          operation,
                          ...(campaignPath !== undefined ? { campaignPath } : {}),
                          ...(activationId !== undefined ? { activationId } : {}),
                      });
            const setVars: Record<string, string> = {
                __campaignOperation: operation,
                __campaignResult: JSON.stringify(data),
                __campaignActivationId: String(data.activationId ?? ''),
                __campaignStatus: String(data.status ?? ''),
            };
            return { ok: true, data, setVars };
        } catch (error) {
            if (error instanceof ImprovementCampaignError) {
                return {
                    ok: false,
                    error: `improvement-campaign ${operation}: ${error.message}`,
                    data: { operation, code: error.code, message: error.message },
                    setVars: { __campaignOperation: operation, __campaignStatus: 'refused' },
                };
            }
            return {
                ok: false,
                error: `improvement-campaign ${operation}: ${error instanceof Error ? error.message : String(error)}`,
                data: { operation, code: 'internal-error' },
            };
        }
    }
}
