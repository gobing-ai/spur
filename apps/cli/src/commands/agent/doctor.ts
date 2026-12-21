import type { Command } from '@commander-js/extra-typings';
import { probeHubProfile } from '@gobing-ai/spur-app';
import type { CliContext } from '../../context';
import { defaultAgentUsageSnapshotPath } from '../../services/agent-usage-source';
import { SHARED_OPTIONS } from '../shared-options';
import { memberDeliveryRows } from './shared';

/** Register `spur agent doctor`. */
export function registerAgentDoctorCommand(agent: Command, context: CliContext): void {
    agent
        .command('doctor')
        .description('Check agent readiness.')
        .option(...SHARED_OPTIONS.json)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .argument('[agent]', 'Agent to check')
        .option('--probe-health', 'Opt into model health probing (liveness questions are never cached)')
        .option('--force-refresh', 'Bypass the detection cache, re-run, and rewrite it')
        .option(
            '--hub-profile <path>',
            'Opt-in, read-only remote hub probe from a hub client profile file (reachability, host policy, authentication, scopes)',
        )
        .action(async (agentName, options) => {
            const svc = context.agentService();
            const code = await svc.doctor(
                {
                    json: options.json === true,
                    enveloped: options.jsonEnvelope,
                    agent: agentName,
                    probeHealth: options.probeHealth === true,
                    forceRefresh: options.forceRefresh === true,
                    // 0893 R2: report the producer snapshot (optional — missing renders `usage: none`).
                    usageSnapshotPath: defaultAgentUsageSnapshotPath(context.env),
                },
                undefined,
            );
            // 1333 R6/AC4: every declared member, the delivery it would take now and why.
            // Text surface only — the `--json` envelope keeps its existing shape.
            if (options.json !== true) {
                const rows = await memberDeliveryRows(context);
                if (rows.length > 0) {
                    context.output.write(
                        [
                            '',
                            'fleet members (delivery each takes now):',
                            ...rows.map((row) => `  ${row.instanceId}\t${row.delivery}\t${row.reason}`),
                        ].join('\n'),
                    );
                }
            }
            if (options.hubProfile !== undefined) {
                // 1656 R6: read-only, opt-in; statuses only, never a token or hash.
                try {
                    const text = await context.fs.readFile(context.fs.resolve(options.hubProfile));
                    const probe = await probeHubProfile(text, { env: context.env });
                    if (options.json === true) {
                        context.output.write(`${JSON.stringify({ hubProfile: probe })}\n`);
                    } else {
                        context.output.write(
                            [
                                '',
                                'hub profile probe (read-only):',
                                `  status: ${probe.status}`,
                                ...(probe.callerId === undefined ? [] : [`  caller: ${probe.callerId}`]),
                                `  scopes: ${(probe.scopes ?? []).join(', ') || '(none)'}`,
                                `  detail: ${probe.detail}`,
                            ].join('\n'),
                        );
                    }
                    if (probe.status !== 'healthy' && code === 0) context.setExitCode(1);
                } catch (error) {
                    context.output.error(
                        `agent doctor: hub profile probe failed: ${error instanceof Error ? error.message : String(error)}`,
                    );
                    context.setExitCode(1);
                }
            }
            context.setExitCode(code);
        });
}
