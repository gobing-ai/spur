import {
    type A2ATask,
    type A2aTaskOutcome,
    notStarted,
    outcomeUnknown,
    taskOutcome,
} from '../../src/services/a2a-task-mapping';
import type { A2aMember, A2aSendMessage, A2aSendOptions, A2aTaskService } from '../../src/services/a2a-task-service';

/**
 * Shared fakes for the one dispatch plane (G82 1545). Every suite that used to script
 * `FleetDispatcher.enqueue` / `awaitReceipt` now scripts `A2aTaskService.send` / `awaitOutcome`,
 * so the shape those tests record and assert lives here once.
 */

/** One recorded send: the member, the client message and the request options. */
export interface SendCall {
    member: A2aMember;
    message: A2aSendMessage;
    options: A2aSendOptions;
}

/** The dispatch surface a caller depends on (the service's `send` + outcome wait). */
export type FakeTasks = Pick<A2aTaskService, 'send' | 'get' | 'awaitOutcome'>;

/** A durable task for one message id, as `A2aTaskService.send` projects it. */
export function taskFor(messageId: string, metadata: Record<string, unknown> = {}): A2ATask {
    return {
        id: messageId,
        contextId: `${messageId}-ctx`,
        status: { state: 'TASK_STATE_SUBMITTED' },
        metadata: metadata as A2ATask['metadata'],
    };
}

/** A accepted send: the request landed and its task is readable. */
export function accepted(messageId: string, metadata: Record<string, unknown> = {}): A2aTaskOutcome {
    return taskOutcome('TASK_STATE_SUBMITTED', metadata as A2aTaskOutcome['metadata'], taskFor(messageId, metadata));
}

/** A completed task (optionally with the member run behind it). */
export function completed(messageId: string, metadata: Record<string, unknown> = {}): A2aTaskOutcome {
    return taskOutcome('TASK_STATE_COMPLETED', metadata as A2aTaskOutcome['metadata'], taskFor(messageId, metadata));
}

/** A failed task. `runId` absent means the delivery never reached an invoke. */
export function failed(messageId: string, metadata: Record<string, unknown> = {}): A2aTaskOutcome {
    return taskOutcome('TASK_STATE_FAILED', metadata as A2aTaskOutcome['metadata'], taskFor(messageId, metadata));
}

/** A refusal before any write. */
export function refused(reason = 'refused'): A2aTaskOutcome {
    return notStarted(reason);
}

/** A wait that ended without terminal evidence. */
export function unknownAfterWait(metadata: Record<string, unknown> = {}): A2aTaskOutcome {
    return outcomeUnknown('TASK_STATE_WORKING', metadata as A2aTaskOutcome['metadata']);
}

/**
 * Script the dispatch plane.
 *
 * `send` records the call and answers `onSend` (default: an accepted task whose id is the client
 * message id). `awaitOutcome`/`get` answer `onOutcome`, so a suite can script a single step or a
 * sequence of polls without inventing a second dispatcher.
 */
export function fakeTasks(config: {
    onSend?: (call: SendCall) => A2aTaskOutcome | Promise<A2aTaskOutcome>;
    onOutcome?: (messageId: string, poll: number) => A2aTaskOutcome | null;
    onGet?: (messageId: string) => A2aTaskOutcome | null;
    sends?: SendCall[];
}): FakeTasks {
    const sends = config.sends ?? [];
    let polls = 0;
    return {
        async send(member, message, options = {}) {
            const call = { member, message, options };
            sends.push(call);
            return await (config.onSend?.(call) ?? accepted(message.messageId));
        },
        async get(_member, taskId) {
            return config.onGet?.(taskId) ?? null;
        },
        async awaitOutcome(_member, taskId) {
            const index = polls++;
            return config.onOutcome?.(taskId, index) ?? completed(taskId);
        },
    };
}
