import { describe, expect, test } from 'bun:test';
import { decodeAttemptHandle, descriptors, encodeAttemptHandle } from '../../../src/modules/mcp/tools-bot';

describe('G95 1751 bot tool surface descriptors and attempt handles', () => {
    test('the ten scoped tools are declared with closed input schemas', () => {
        expect(descriptors.map((tool) => tool.name)).toEqual([
            'bot_list',
            'bot_inbox_list',
            'bot_task_get',
            'bot_agent_send',
            'bot_task_claim',
            'bot_task_progress',
            'bot_task_complete',
            'bot_task_fail',
            'bot_artifact_put',
            'bot_artifact_get',
        ]);
        for (const tool of descriptors) {
            expect((tool.inputSchema as { additionalProperties?: unknown }).additionalProperties).toBe(false);
        }
        // Read tools advertise read-only; claim/progress/settlement are writes.
        const byName = new Map(descriptors.map((tool) => [tool.name, tool]));
        expect(byName.get('bot_list')?.annotations?.readOnlyHint).toBe(true);
        expect(byName.get('bot_task_claim')?.annotations?.readOnlyHint).toBe(false);
    });

    test('an attempt handle round-trips its binding and malformed handles are refused', () => {
        const handle = encodeAttemptHandle('proj-coder', 'msg_1', 'token-abcdef');
        expect(handle.startsWith('bh1.')).toBe(true);
        expect(decodeAttemptHandle(handle)).toEqual({
            member: 'proj-coder',
            taskId: 'msg_1',
            attemptToken: 'token-abcdef',
        });
        expect(() => decodeAttemptHandle('not-a-handle')).toThrow(/invalid attempt handle/);
        expect(() => decodeAttemptHandle('bh1.@@@')).toThrow(/invalid attempt handle/);
        expect(() => decodeAttemptHandle(`bh1.${Buffer.from('{"m":"a"}').toString('base64url')}`)).toThrow(
            /invalid attempt handle/,
        );
    });
});
