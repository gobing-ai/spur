import type { FileSystem } from '@gobing-ai/ts-runtime';
import type { OperationContext } from './operation-context';
import type { TaskClaimGuard } from './task-claim-service';
import type { TaskService } from './task-service';
import {
    canonicalStatusOrRaw,
    type GuardedTransitionInput,
    type GuardedTransitionResult,
    type TransitionCheckGate,
    transitionTaskGuarded,
} from './task-transition';

/**
 * The one `task.transition` handler (feature G85, ADR-163 §6.4).
 *
 * CLI, REST and MCP pass input and their operation context only; the claim, structural and
 * verdict checks are assembled here around `transitionTaskGuarded`, so one status change means
 * the same thing on every surface.
 */

/** One requested task transition, with the CLI's explicit adapter/override inputs. */
export interface TaskTransitionOperationInput extends GuardedTransitionInput {
    /** The CLI's `--verdict-dir`: overrides the deps run dir when given. */
    verdictDir?: string;
    /**
     * True when the caller runs a lifecycle adapter that already enforces the `testing`/`done`
     * structural guard. The inline gate still runs for `wip` and whenever the adapter is absent.
     */
    lifecycleAdapter?: boolean;
}

/** What the handler reads and writes. */
export interface TaskTransitionOperationDeps {
    tasks: Pick<TaskService, 'show' | 'updateStatus' | 'updateField'>;
    fs: FileSystem;
    runDir: string;
    /** The inline structural check gate; supplied by every caller that can run `TaskCheckService`. */
    checkGate?: TransitionCheckGate;
    /** Owner-bound corpus claim guard (checked once, here, with the caller's token and identity). */
    claimGuard?: TaskClaimGuard;
}

/** Run one guarded task transition through the one handler. */
export async function transitionTaskOperation(
    input: TaskTransitionOperationInput,
    context: OperationContext,
    deps: TaskTransitionOperationDeps,
): Promise<GuardedTransitionResult> {
    const status = canonicalStatusOrRaw(input.toStatus);
    const needsInlineGate = input.lifecycleAdapter !== true || status === 'wip';
    const checkGate = needsInlineGate ? deps.checkGate : undefined;
    return transitionTaskGuarded(
        {
            tasks: deps.tasks,
            fs: deps.fs,
            runDir: input.verdictDir ?? deps.runDir,
            ...(checkGate !== undefined ? { checkGate } : {}),
            ...(deps.claimGuard !== undefined ? { claimGuard: deps.claimGuard } : {}),
            operation: context,
        },
        {
            wbs: input.wbs,
            toStatus: input.toStatus,
            ...(input.actor !== undefined ? { actor: input.actor } : {}),
            ...(input.forceDone !== undefined ? { forceDone: input.forceDone } : {}),
            ...(input.reason !== undefined ? { reason: input.reason } : {}),
            ...(input.attemptToken !== undefined ? { attemptToken: input.attemptToken } : {}),
            ...(input.requester !== undefined ? { requester: input.requester } : {}),
        },
    );
}
