import {
    type AgentName,
    type AgentRunOptions,
    AiRunner,
    type AiRunnerOptions,
    type IdentityContext,
    type PromptOptions,
} from '@gobing-ai/ts-ai-runner';

/** Spur owns identity presentation; transport instructions belong to the scoped work item. */
export function renderAgentIdentity(context: IdentityContext): string {
    const sections = [
        `You are agent \`${context.agentId}\` (${context.agentType}) in workspace \`${context.workspace}\`.`,
    ];
    if (context.taskId !== undefined) {
        const title = context.taskTitle === undefined ? '' : ` — ${context.taskTitle}`;
        sections.push(`Your current task: #${context.taskId}${title}.`);
    }
    if (context.purpose?.trim()) sections.push(`Your purpose: ${context.purpose}.`);
    if (context.systemPrompt?.trim()) sections.push(context.systemPrompt);
    if (context.peers?.length) {
        sections.push(
            [
                'Peer agents in this workspace:',
                ...context.peers.map(
                    (peer) => `- \`${peer.id}\` (${peer.type}) — ${peer.purpose ?? '(no purpose set)'}`,
                ),
            ].join('\n'),
        );
    }
    return `${sections.join('\n\n')}\n`;
}

/** Expand identity facts once before the SDK can inject its retired CLI guidance. */
export function withAgentIdentity(agent: AgentName, options: PromptOptions, workspace: string): PromptOptions {
    const { purpose, systemPrompt, taskId, peers, ...dispatch } = options;
    if (purpose === undefined && systemPrompt === undefined && taskId === undefined && !peers?.length) return options;
    const identity = renderAgentIdentity({
        agentId: agent,
        agentType: agent,
        workspace,
        purpose,
        systemPrompt,
        taskId,
        peers,
    });
    return { ...dispatch, input: options.input === undefined ? identity : `${identity}\n${options.input}` };
}

/** Keep the released runner's dispatch/events while presenting Spur-owned prompt context. */
export class SpurAiRunner extends AiRunner {
    private readonly identityCwd: string | undefined;

    constructor(options: AiRunnerOptions = {}) {
        super(options);
        this.identityCwd = options.defaultCwd;
    }

    override buildPromptCommand(agent: AgentName, promptOptions: PromptOptions, options: AgentRunOptions = {}) {
        return super.buildPromptCommand(
            agent,
            withAgentIdentity(agent, promptOptions, options.cwd ?? this.identityCwd ?? process.cwd()),
            options,
        );
    }
}
