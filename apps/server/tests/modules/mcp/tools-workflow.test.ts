/**
 * Task 1445 R7 — the `tools-workflow` module's own contract: every descriptor it exports has a handler
 * in its dispatch map, and no handler is unreachable. What each handler does is asserted where the
 * dispatcher is (tests/modules/mcp-module.test.ts), so this file stays a composition check.
 */
import { describe, expect, test } from 'bun:test';
import { InvalidArgumentsError } from '../../../src/modules/mcp/protocol';
import { descriptors, dispatch } from '../../../src/modules/mcp/tools-workflow';

describe('mcp tools-workflow', () => {
    test('descriptors and dispatch name the same tools', () => {
        expect(descriptors.length).toBeGreaterThan(0);
        expect(descriptors.map((tool) => tool.name).sort()).toEqual(Object.keys(dispatch).sort());
    });

    test('G83 1553 (F8): sp_workflow_continue declares additionalProperties: false and rejects malformed receipt before writing', async () => {
        const desc = descriptors.find((d) => d.name === 'sp_workflow_continue');
        expect((desc?.inputSchema as Record<string, unknown> | undefined)?.additionalProperties).toBe(false);
        const handler = dispatch.sp_workflow_continue;
        expect(handler).toBeDefined();
        const fakeCtx = {
            cwd: '/tmp',
            workflowService: () => ({
                continuePaused: async () => {
                    throw new Error('should not reach continuePaused');
                },
            }),
        } as never;
        await expect(handler?.(fakeCtx, { runId: 'run-1', receipt: { bad: true } })).rejects.toThrow(
            InvalidArgumentsError,
        );
    });
});
