import type { SpurConfig } from '@gobing-ai/spur-config';
import { type DbAdapter, SystemEventDao } from '@gobing-ai/spur-domain';
import { EventBus } from '@gobing-ai/ts-infra';
import { configuredSecretValues } from '../observability/agent-execution';
import type { AgentServiceContext, AgentServiceOutput } from '../services/agent-service';
import { rescueEvidenceTail } from '../services/failure-classification';
import { systemEventProjectContext } from '../services/system-event-envelope';
import { registerSystemEventTap, type SystemEventBus, type SystemEventTap } from '../services/system-event-tap';
import type { DecisionCorrelation } from './decision-events';
import { decisionLogSink } from './decision-log';
import { recordDecisionOutcome } from './decision-outcome';
import { getDecisionService } from './decision-service';

/**
 * The opt-in catalog rescue for unmatched dispatch failures (task 1264 R4/R2).
 *
 * Returns an empty object unless `workflows.executorFailureDecisionMaker` is true, so the default
 * service context is byte-identical to the pre-1264 one. When wired it redacts the FULL failure
 * text with the configured secrets and only then keeps the last 4096 characters: `redactAndBound`
 * keeps the head, and tailing before redacting can cut a secret at the boundary and send its
 * unmatched fragment to a maker.
 */
export function executorRescue(
    config: SpurConfig | null,
    cwd: string,
    env: Record<string, string | undefined>,
    output: AgentServiceOutput,
    getDb: () => Promise<DbAdapter>,
    bus?: SystemEventBus,
    embeddedSchemas?: ReadonlyMap<string, string>,
): Pick<AgentServiceContext, 'classifyUnmatchedFailure' | 'settleExecutorFailure'> {
    if (config?.workflows?.executorFailureDecisionMaker !== true) return {};
    /**
     * Pending classifications by run id (1489 R6): the rescue's `decision.end` invocation id is the
     * only key an outcome accepts, so the seam that served the decision keeps it until the same
     * run's next dispatch result settles it. A second classification for one run means the class
     * persisted through a dispatch — the earlier invocation settles `failed`.
     */
    const pendingByRun = new Map<string, string>();
    const settle = (invocationId: string, outcome: 'succeeded' | 'failed'): Promise<void> =>
        settleExecutorFailureOutcome({ getDb, cwd, env }, invocationId, outcome);
    return {
        settleExecutorFailure: async (runId: string, outcome: 'succeeded' | 'failed') => {
            const invocationId = pendingByRun.get(runId);
            if (invocationId === undefined) return;
            pendingByRun.delete(runId);
            await settle(invocationId, outcome);
        },
        classifyUnmatchedFailure: async (evidence: string, correlation: DecisionCorrelation) => {
            const decisionBus = bus ?? (new EventBus() as SystemEventBus);
            let ledger: SystemEventTap | undefined;
            try {
                if (bus === undefined) {
                    try {
                        ledger = registerSystemEventTap(
                            decisionBus,
                            new SystemEventDao(await getDb()),
                            { warn: (message) => output.error(message), debug: () => {} },
                            {
                                secretValues: configuredSecretValues(env),
                                projectContext: systemEventProjectContext(cwd),
                            },
                        );
                    } catch (error) {
                        output.error(`executor decision ledger attach: ${String(error)}`);
                    }
                }
                const tail = rescueEvidenceTail(evidence, configuredSecretValues(env));
                const service = await getDecisionService(config, cwd, undefined, embeddedSchemas);
                const served = await service.decide(
                    'executor-failure-class',
                    { instructions: tail },
                    // The sink uses the dispatching project’s DB.
                    // Reuse the run's bus or the rescue-local ledger for callers without one.
                    {
                        bus: decisionBus,
                        context: { caller: 'executor', correlation },
                        ...(await sinkFor(getDb, config, env)),
                    },
                );
                if (served.source !== 'model' || served.reason !== 'accepted') return undefined;
                // 1489: hold the invocation for this run's next dispatch result. A recorded
                // `decision.end` is required before an outcome can be accepted, so an id the
                // ledger never kept simply never settles.
                if (served.invocationId !== null && correlation.runId !== undefined) {
                    const previous = pendingByRun.get(correlation.runId);
                    if (previous !== undefined && previous !== served.invocationId) await settle(previous, 'failed');
                    pendingByRun.set(correlation.runId, served.invocationId);
                }
                if (served.value === 'resource-exhaustion' || served.value === 'auth') return served.value;
                return undefined;
            } catch (error) {
                // A rescue never fails the run: an unrouted failure keeps today's behaviour, and
                // the operator still sees why the rescue did not answer.
                output.error(`executor failure rescue: ${error instanceof Error ? error.message : String(error)}`);
                return undefined;
            } finally {
                await ledger?.flush();
                ledger?.unsubscribe();
            }
        },
    };
}

/**
 * Record one executor-failure outcome against a served invocation (task 1489 R6/R7).
 *
 * Best effort by contract (1489 AC4): an unknown invocation id, a duplicate outcome or a ledger
 * failure is swallowed, so a rescue never changes how the governed step ends. Exported because the
 * swallow rules are the contract — the seam that calls it cannot observe the failure.
 */
export async function settleExecutorFailureOutcome(
    deps: {
        getDb: () => Promise<DbAdapter>;
        cwd: string;
        env: Record<string, string | undefined>;
    },
    invocationId: string,
    outcome: 'succeeded' | 'failed',
): Promise<void> {
    try {
        const dao = new SystemEventDao(await deps.getDb());
        await recordDecisionOutcome(
            { dao, secretValues: configuredSecretValues(deps.env), projectRoot: deps.cwd },
            { invocationId, outcome, source: 'next-dispatch' },
        );
    } catch {
        // deliberately silent: the run keeps its own result
    }
}

/** Decision-log sink for the rescue, when the project DB is reachable (rows are best-effort). */
async function sinkFor(
    getDb: () => Promise<DbAdapter>,
    config: SpurConfig | null,
    env: Record<string, string | undefined>,
): Promise<{ decisionLog?: { sink: NonNullable<ReturnType<typeof decisionLogSink>> } }> {
    try {
        const sink = decisionLogSink(await getDb(), config, env);
        return sink !== undefined ? { decisionLog: { sink } } : {};
    } catch {
        return {};
    }
}
