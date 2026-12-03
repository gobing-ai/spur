/**
 * G9 task 1336 — the A2A wire projection.
 *
 * What is left here is genuinely HTTP: the error envelope a client must parse, the text-part reader,
 * and the forwarded-header rule that decides which origin a card advertises. The task vocabulary and
 * the card body moved to `@gobing-ai/spur-app` with task 1510 (`a2a-task-mapping.test.ts`,
 * `a2a-task-service.test.ts`).
 */
import { describe, expect, test } from 'bun:test';
import { a2aError, textParts } from '../../../src/modules/a2a/projection';

describe('A2A message parts', () => {
    test('joins text parts and ignores everything else', () => {
        expect(textParts([{ text: 'a' }, { data: { x: 1 } }, { text: 'b' }])).toBe('a\nb');
        expect(textParts(undefined)).toBe('');
        expect(textParts([{ text: '   ' }])).toBe('');
    });
});

describe('A2A error envelope', () => {
    test('carries reason and metadata a client can parse', () => {
        const envelope = a2aError(400, 'FAILED_PRECONDITION', 'nope', { reason: 'TASK_NOT_CANCELABLE' }) as {
            error: { code: number; status: string; details: { reason: string }[] };
        };
        expect(envelope.error.code).toBe(400);
        expect(envelope.error.status).toBe('FAILED_PRECONDITION');
        expect(envelope.error.details[0]?.reason).toBe('TASK_NOT_CANCELABLE');
    });

    test('omits details when there is no reason', () => {
        const envelope = a2aError(401, 'UNAUTHENTICATED', 'token required') as { error: Record<string, unknown> };
        expect(envelope.error.details).toBeUndefined();
    });
});
