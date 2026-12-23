import { GuardDeniedError } from '../errors';
import type { FeatureService } from './feature-service';
import {
    FEATURE_LIFECYCLE_WORKFLOW,
    type GuardedFeatureTransitionDeps,
    type GuardedFeatureTransitionInput,
    transitionFeatureGuarded,
} from './feature-transition';
import type { OperationContext } from './operation-context';
import type { WriteResult } from './planning-write-service';

/**
 * The one `feature.transition` handler (feature G86, ADR-163 §6.7).
 *
 * CLI, REST and MCP pass input, their operation context and the enforcer their host can run. Both
 * enforcers read the same lifecycle graph; neither accepts a status change without it.
 */

/** Who enforces the lifecycle graph for this call. */
export type FeatureTransitionEnforcer =
    /**
     * The CLI's lifecycle adapter. It already sits inside the feature write service and runs the
     * guards and `onEnter` during the commit, so the handler only checks that it exists: calling
     * it here too would run verification twice.
     */
    | { kind: 'lifecycle'; available: boolean }
    /** The server's in-process guard, which refuses to start verification (ADR-021). */
    | { kind: 'in-process'; guard: Omit<GuardedFeatureTransitionDeps, 'features' | 'operation'> };

/** What the handler reads and writes. */
export interface FeatureTransitionOperationDeps {
    features: Pick<FeatureService, 'show' | 'transition'>;
    enforcer: FeatureTransitionEnforcer;
}

/** Run one guarded feature transition through the one handler. */
export async function transitionFeatureOperation(
    input: GuardedFeatureTransitionInput,
    context: OperationContext,
    deps: FeatureTransitionOperationDeps,
): Promise<WriteResult> {
    if (deps.enforcer.kind === 'in-process') {
        return transitionFeatureGuarded({ ...deps.enforcer.guard, features: deps.features, operation: context }, input);
    }
    if (!deps.enforcer.available) {
        throw new GuardDeniedError(
            `Feature transition refused: the ${FEATURE_LIFECYCLE_WORKFLOW} graph could not be resolved. ` +
                'Restore the workflow definition.',
        );
    }
    return deps.features.transition(input.id, input.to, input.actor, context);
}
