import type { Command } from '@commander-js/extra-typings';
import { A2aMemberTransport, AgentTraceService, FleetService, type TraceTree } from '@gobing-ai/spur-app';
import type { CliContext } from '../../context';
import { toEnvelopeJson } from '../../output';
import { SHARED_OPTIONS } from '../shared-options';
import { cliA2aEvents, DEFAULT_TRACE_FOLLOW_TIMEOUT_MS, parseTimeout, projectCardRefs } from './shared';

/** Register `spur agent trace`. */
export function registerAgentTraceCommand(agent: Command, context: CliContext): void {
    // Per-spec process lifecycle through the `spur self serve` supervisor
    // ── agent trace (1076 R4, ADR-132) ────────────────────────────────────────────
    // The execution record, read as one lineage. Logic lives in `@gobing-ai/spur-app`
    // (`AgentTraceService`); this transport only renders it (ADR-130).
    agent
        .command('trace')
        .description('Print one execution record: the run, its dispatch lineage, session ids and streams.')
        .argument('<runId>', 'Run id to trace (a workflow run or an agent run)')
        .option('--follow', 'Poll until every run in the lineage reaches a terminal status')
        .option(...SHARED_OPTIONS.timeout, parseTimeout)
        .option(...SHARED_OPTIONS.json)
        .action(async (runId: string, options: { follow?: boolean; timeout?: number; json?: boolean }) => {
            const a2aEvents = await cliA2aEvents(context);
            try {
                const service = new AgentTraceService({
                    projectPath: context.cwd,
                    openDb: () => context.getDb(),
                    // 1396 R2: delegated receipts refresh on read (and on every `--follow` poll) — never a
                    // poller, and never a resend.
                    refresh: (runId) =>
                        new A2aMemberTransport({
                            cwd: context.cwd,
                            getDb: () => context.getDb(),
                            env: context.env,
                            cardRefs: projectCardRefs(context),
                            members: () =>
                                new FleetService({ ...context, openDb: () => context.getDb() }).listFleetMembers(),
                            events: a2aEvents.events,
                        }).refresh(runId),
                });
                const render = (tree: TraceTree): void => {
                    if (options.json === true) {
                        context.output.write(toEnvelopeJson(tree));
                        return;
                    }
                    context.output.write(
                        [`lineage ${tree.rootRunId} (${tree.nodes.length} run${tree.nodes.length === 1 ? '' : 's'})`]
                            .concat(
                                tree.nodes.map((node) => {
                                    const sessions =
                                        node.sessionIds.length > 0 ? ` sessions=${node.sessionIds.join(',')}` : '';
                                    const log = node.logPath !== null ? ` stream=${node.logPath}` : '';
                                    const parent = node.parentRunId !== null ? ` parent=${node.parentRunId}` : '';
                                    // 1396 R2: a delegated receipt names its remote task, state and branch.
                                    const remote =
                                        node.remoteTaskId === undefined
                                            ? ''
                                            : ` remote=${node.member ?? 'unknown'}/${node.remoteTaskId}${
                                                  node.remoteState === undefined ? '' : ` ${node.remoteState}`
                                              }${node.remoteBranch === undefined ? '' : ` branch=${node.remoteBranch}`}`;
                                    const refreshError =
                                        node.refreshError === undefined ? '' : ` refresh-error=${node.refreshError}`;
                                    return `${node.kind}\t${node.runId}\t${node.status}${parent}${sessions}${log}${remote}${refreshError}`;
                                }),
                            )
                            .join('\n'),
                    );
                };
                if (options.follow === true) {
                    const { tree, timedOut } = await service.follow(runId, {
                        timeoutMs: options.timeout ?? DEFAULT_TRACE_FOLLOW_TIMEOUT_MS,
                    });
                    render(tree);
                    if (timedOut) {
                        // One checkpoint line, exit 1, the runs continue — `spur workflow trace --follow` parity.
                        context.output.error(`checkpoint: lineage ${runId} still running at the follow timeout`);
                        context.setExitCode(1);
                    }
                    return;
                }
                render(await service.trace(runId));
            } finally {
                await a2aEvents.flush();
            }
        });
}
