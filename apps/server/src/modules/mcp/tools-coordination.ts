/**
 * Coordination tools: the agent roster.
 *
 * G82 1551 removed the `sp_message_*` tools: the operator conversation is an A2A `contextId`
 * thread (`a2a.threads.*`), and `inbox_messages` stays private to `A2aTaskService`.
 *
 * Task 1445 R7 split: the descriptors and handlers that used to sit in `index.ts`, moved here
 * verbatim so each domain owns one file.
 */
import type { McpToolDescriptor } from './protocol';
import { READ_TOOL, type ToolHandler } from './tools-shared';

/** Descriptor rows the module entry composes into `TOOL_DESCRIPTORS`. */
export const descriptors: McpToolDescriptor[] = [
    {
        name: 'sp_agent_status',
        annotations: READ_TOOL,
        description:
            'Report the project roster: addressable agent specs plus the declared fleet members with their executor binding. Read-only.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
];

/** One handler per descriptor name; the module entry's dispatcher delegates here. */
export const dispatch: Record<string, ToolHandler> = {
    sp_agent_status: async (ctx, _args) => {
        return {
            agents: await ctx.fleet().listAgentSpecs(),
            members: await ctx.fleet().listFleetMembers(),
        };
    },
};
