import { oc } from '@orpc/contract';
import { z } from 'zod';
import {
    inboxListInputSchema,
    inboxListResponseSchema,
    inboxMemberSchema,
    inboxMessageSchema,
    inboxReadInputSchema,
    inboxReadResponseSchema,
    inboxReplyInputSchema,
    inboxRequestsInputSchema,
    inboxRequestsResponseSchema,
    inboxSendInputSchema,
    inboxSendResponseSchema,
    inboxTimelineInputSchema,
    inboxTimelineResponseSchema,
} from './inbox';

/**
 * The A2A thread surface (G82 1551 R10): the operator conversation the Board renders.
 *
 * These are the SAME inbox rows as `inbox.*` — `inbox_messages` stays the private ledger behind
 * `A2aTaskService` — exposed under the A2A vocabulary so a Board panel reads and writes a
 * `contextId` thread instead of an "inbox". Routes are distinct from `inbox.*` so the generated
 * OpenAPI has one path per operation, and the payload schemas are shared so the two surfaces can
 * never drift.
 */

/**
 * The A2A thread send. It IS the inbox send — same fields, same defaults (an absent `to` resolves to
 * the project orchestrator, `requestKey` replays, `kind: request` marks an A2A task) — plus the
 * `contextId` that names the thread the message belongs to.
 */
const a2aSendInputSchema = inboxSendInputSchema.extend({
    contextId: z.string().min(1).optional(),
});

/** The `a2a` procedure set: message a member, read the project timeline, read request receipts. */
export const a2aContract = {
    threads: {
        list: oc
            .route({
                method: 'GET',
                path: '/a2a/threads/messages',
                summary: 'List one member A2A thread messages',
                tags: ['a2a'],
            })
            .input(inboxListInputSchema)
            .output(inboxListResponseSchema),
        send: oc
            .route({
                method: 'POST',
                path: '/a2a/threads/messages',
                summary: 'Send one message on an A2A contextId thread',
                tags: ['a2a'],
            })
            .input(a2aSendInputSchema)
            .output(inboxSendResponseSchema),
        reply: oc
            .route({
                method: 'POST',
                path: '/a2a/threads/messages/{id}/reply',
                summary: 'Reply on an A2A thread, addressed to the original sender',
                tags: ['a2a'],
            })
            .input(inboxReplyInputSchema)
            .output(inboxMessageSchema),
        read: oc
            .route({
                method: 'POST',
                path: '/a2a/threads/messages/{id}/read',
                summary: 'Mark an A2A thread message read by its recipient',
                tags: ['a2a'],
            })
            .input(inboxReadInputSchema)
            .output(inboxReadResponseSchema),
        members: oc
            .route({
                method: 'GET',
                path: '/a2a/threads/members',
                summary: 'List A2A thread member addresses with queued and unread counts',
                tags: ['a2a'],
            })
            .input(z.object({}))
            .output(z.array(inboxMemberSchema)),
    },

    timeline: oc
        .route({
            method: 'GET',
            path: '/a2a/timeline',
            summary: 'List project A2A thread traffic oldest first, across every address',
            tags: ['a2a'],
        })
        .input(inboxTimelineInputSchema)
        .output(inboxTimelineResponseSchema),

    requests: oc
        .route({
            method: 'GET',
            path: '/a2a/requests',
            summary: 'Project inbox request receipts as A2A task rows',
            tags: ['a2a'],
        })
        .input(inboxRequestsInputSchema)
        .output(inboxRequestsResponseSchema),
};

/** Keep the list schema imported so a caller can type a thread page without re-declaring it. */
export type A2aThreadPage = z.infer<typeof inboxListResponseSchema>;
