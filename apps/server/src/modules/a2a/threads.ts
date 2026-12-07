import { OPERATOR_INBOX_ID } from '@gobing-ai/spur-app';
import { contract } from '@gobing-ai/spur-contracts';
import { implement } from '@orpc/server';
import type { ServerContext } from '../../context';
import { readInboxRequests, readInboxTimeline, sendInboxMessage, toOrpcError } from '../inbox/handlers';

const os = implement(contract);

/**
 * The A2A thread surface over oRPC (G82 1551 R10).
 *
 * The Board's operator conversation is an A2A `contextId` thread: the send writes one message on a
 * thread and the reads project the same private `inbox_messages` ledger the A2A task plane owns.
 * Nothing here is a second store — the handlers delegate to the inbox service, reusing its DTO and
 * error mapping so the two surfaces cannot drift.
 */
export function createA2aThreadHandlers(ctx: ServerContext) {
    return {
        threads: {
            send: os.a2a.threads.send.handler(async ({ input }) => {
                // One writer, one validator: the inbox `send` owns recipient resolution, the
                // orchestrator default and the request-key conflict mapping.
                const { contextId, ...send } = input;
                return await sendInboxMessage(ctx, {
                    ...send,
                    // A thread message is an A2A task row: `kind: request` and the context as taskId.
                    kind: 'request',
                    ...(contextId === undefined ? {} : { taskId: contextId }),
                } as never);
            }),
        },
        timeline: os.a2a.timeline.handler(async ({ input }) => {
            try {
                return await readInboxTimeline(ctx, input);
            } catch (error) {
                throw toOrpcError(error, 'BAD_REQUEST');
            }
        }),
        requests: os.a2a.requests.handler(async ({ input }) => {
            return (await readInboxRequests(ctx, { ...input } as never)) as never;
        }),
    };
}

/** The sender the Board uses when it does not name one — the operator identity. */
export const A2A_THREAD_DEFAULT_SENDER = OPERATOR_INBOX_ID;
