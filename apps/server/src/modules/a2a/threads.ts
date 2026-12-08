import { MessageNotFoundError, OPERATOR_INBOX_ID } from '@gobing-ai/spur-app';
import { contract } from '@gobing-ai/spur-contracts';
import { implement, ORPCError } from '@orpc/server';
import type { ServerContext } from '../../context';
import { readInboxRequests, readInboxTimeline, sendInboxMessage, toMessageDto, toOrpcError } from '../inbox/handlers';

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
            list: os.a2a.threads.list.handler(async ({ input }) => {
                try {
                    const page = await ctx.inbox().list(input.member, input.direction ?? 'in', {
                        ...(input.limit !== undefined ? { limit: input.limit } : {}),
                        ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
                    });
                    return { messages: page.messages.map(toMessageDto), nextCursor: page.nextCursor };
                } catch (error) {
                    throw toOrpcError(error, 'BAD_REQUEST');
                }
            }),
            send: os.a2a.threads.send.handler(async ({ input }) => {
                // One writer, one validator: the inbox `send` owns recipient resolution, the
                // orchestrator default and the request-key conflict mapping.
                const { contextId, ...send } = input;
                return await sendInboxMessage(ctx, {
                    ...send,
                    // A thread message is an A2A request row. 1555 R10: the conversation rides its OWN
                    // column — storing it in `taskId` conflated an A2A context with a planning-task
                    // linkage, so a context-only follow-up wrote a "task" that was really a thread.
                    kind: 'request',
                    ...(contextId === undefined ? {} : { contextId }),
                } as never);
            }),
            reply: os.a2a.threads.reply.handler(async ({ input }) => {
                try {
                    return toMessageDto(await ctx.inbox().reply(input.id, input.from, input.body));
                } catch (error) {
                    throw toOrpcError(error, 'NOT_FOUND');
                }
            }),
            read: os.a2a.threads.read.handler(async ({ input }) => {
                try {
                    const receipt = await ctx.inbox().markRead(input.id, input.reader);
                    return { readAt: receipt.readAt, transitioned: receipt.transitioned };
                } catch (error) {
                    if (!(error instanceof MessageNotFoundError)) throw toOrpcError(error, 'NOT_FOUND');
                    throw new ORPCError('NOT_FOUND', { message: 'message not found for this reader' });
                }
            }),
            members: os.a2a.threads.members.handler(async () => ctx.inbox().members()),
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
