import { join } from 'node:path';
import type { Command } from '@commander-js/extra-typings';
import { FleetService } from '@gobing-ai/spur-app';
import { defaultInvokeRoot } from '@gobing-ai/spur-app/persist-check';
import { MEMBER_LIFECYCLE_STATES } from '@gobing-ai/spur-domain';
import { type CliContext, createMigratedDbAdapter } from '../../context';
import { toEnvelopeJson } from '../../output';
import { SHARED_OPTIONS } from '../shared-options';

/** Usage error for `agent report` — exit 2, so a misconfigured hook is diagnosable, never a silent no-op. */
function usageError(context: CliContext, flags: { json?: boolean }, message: string): number {
    if (flags.json) {
        context.output.write(
            toEnvelopeJson(
                { error: { code: 'usage', message } },
                { error: { code: 'VALIDATION_FAILED', message, details: { cliCode: 'usage' } } },
            ),
        );
    } else {
        context.output.error(message);
    }
    return 2;
}

/**
 * A member dispatched into a worktree lane reports from the lane, but the supervisor and Board read
 * the main checkout's ledger. A linked worktree has a `.git` file, not a directory.
 */
async function ledgerRoot({ cwd, fs }: CliContext): Promise<string> {
    try {
        await fs.readFile(join(cwd, '.git'));
    } catch {
        return cwd; // a directory (main checkout) or absent (not a repository)
    }
    const main = defaultInvokeRoot(cwd);
    return (await fs.exists(join(main, '.spur'))) ? main : cwd;
}

/**
 * Run `spur agent report` (G73 R1) — the `agent-lifecycle` hook's only CLI call.
 * The member id is always `SPUR_SPEC_ID`; the stale-sequence guard lives in `recordLifecycle`.
 */
export async function runAgentReport(
    context: CliContext,
    flags: { state: string; seq: string; json?: boolean },
): Promise<number> {
    const state = MEMBER_LIFECYCLE_STATES.find((known) => known === flags.state);
    if (state === undefined) {
        return usageError(
            context,
            flags,
            `--state must be one of ${MEMBER_LIFECYCLE_STATES.join('|')} (got ${flags.state})`,
        );
    }
    const seq = flags.seq.trim() === '' ? Number.NaN : Number(flags.seq);
    if (!Number.isFinite(seq)) return usageError(context, flags, `--seq must be a number (got "${flags.seq}")`);
    const member = context.env.SPUR_SPEC_ID;
    if (!member) return usageError(context, flags, 'no member id: SPUR_SPEC_ID is not set');

    const root = await ledgerRoot(context);
    const laneDb = root === context.cwd ? undefined : await createMigratedDbAdapter(root, context.env);
    const fleet = new FleetService({ ...context, getDb: async () => laneDb ?? (await context.getDb()) });
    const result = await fleet.reportLifecycle(member, state, seq);
    await laneDb?.close();
    context.output.write(
        flags.json
            ? toEnvelopeJson(result)
            : result.accepted
              ? `agent ${member}: ${state}`
              : `agent ${member}: ignored stale report (seq ${flags.seq})`,
    );
    return 0;
}

/** Register `spur agent report`. */
export function registerAgentReportCommand(agent: Command, context: CliContext): void {
    // Hook plumbing (`plugins/sp/scripts/hooks/agent-lifecycle.ts` spawns it): hidden from help.
    agent
        .command('report', { hidden: true })
        .description('Report the calling fleet member lifecycle state from a host hook.')
        .requiredOption('--state <state>', 'Lifecycle state: working, idle, or blocked')
        .requiredOption('--seq <n>', 'Monotonic report sequence; a stale one is ignored')
        .option(...SHARED_OPTIONS.json)
        .action(async (options) => {
            context.setExitCode(await runAgentReport(context, options));
        });
}
