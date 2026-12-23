import type { Command } from '@commander-js/extra-typings';
import { GuardDeniedError, TaskClaimError } from '@gobing-ai/spur-app';
import type { CliContext } from '../../context';
import { writeJsonError } from '../../output';
import { SHARED_OPTIONS } from '../shared-options';
import { makeClaimService, makeService } from './shared';

/**
 * `spur task claim | heartbeat | release` (task 1656 R4).
 *
 * Owner-bound corpus claim fencing: the trusted local CLI invocation claims as the operator
 * principal (there is no `--caller-id` impersonation flag; a remote caller uses its authenticated
 * hub profile). The attempt token is an opaque fence every claimed mutation must present; no
 * token is printed to the JSON recaps except the freshly issued one from `claim`.
 */

type JsonErrorCode =
    | 'NOT_FOUND'
    | 'VALIDATION_FAILED'
    | 'GUARD_DENIED'
    | 'LOCK_TIMEOUT'
    | 'CONFLICT'
    | 'INTERNAL_ERROR';

function claimErrorCode(code: TaskClaimError['code']): JsonErrorCode {
    switch (code) {
        case 'already-claimed':
            return 'CONFLICT';
        case 'stale-claim':
            return 'GUARD_DENIED';
        case 'not-claimable':
        case 'unknown-claim':
            return 'VALIDATION_FAILED';
        default:
            return 'LOCK_TIMEOUT';
    }
}

/** Register the three claim verbs on the `task` noun. */
export function registerTaskClaimCommand(task: Command, context: CliContext): void {
    task.command('claim')
        .summary('claim a todo (or expired/released wip) task; exactly one concurrent claim wins')
        .argument('<wbs>', 'Task WBS number')
        .option(...SHARED_OPTIONS.folderTasks)
        .option(...SHARED_OPTIONS.json)
        .action(async (wbs, options) => {
            const svc = await makeService(context, options.folder, true);
            const claims = await makeClaimService(context, svc);
            try {
                const lease = await claims.claim(wbs, 'operator');
                if (options.json) {
                    context.output.write(`${JSON.stringify({ ok: true, lease })}\n`);
                } else {
                    context.output.write(
                        `claimed task ${wbs} as ${lease.ownerCallerId}\n` +
                            `attemptToken: ${lease.attemptToken}\n` +
                            `expiresAt: ${new Date(lease.expiresAt).toISOString()}\n` +
                            `generation: ${lease.generation}\n`,
                    );
                }
            } catch (error) {
                handleClaimFailure(error, options, context);
            }
        });

    task.command('heartbeat')
        .summary('renew the exact current owner+attempt of a claim while unexpired')
        .argument('<wbs>', 'Task WBS number')
        .requiredOption('--attempt-token <token>', 'attempt token issued by claim')
        .option(...SHARED_OPTIONS.folderTasks)
        .option(...SHARED_OPTIONS.json)
        .action(async (wbs, options) => {
            const svc = await makeService(context, options.folder, true);
            const claims = await makeClaimService(context, svc);
            try {
                const { expiresAt } = await claims.heartbeat(wbs, options.attemptToken, 'operator');
                if (options.json) {
                    context.output.write(`${JSON.stringify({ ok: true, wbs, expiresAt })}\n`);
                } else {
                    context.output.write(
                        `heartbeat ok for task ${wbs}; expires ${new Date(expiresAt).toISOString()}\n`,
                    );
                }
            } catch (error) {
                handleClaimFailure(error, options, context);
            }
        });

    task.command('release')
        .summary('release a claim without demoting the task (a released wip task is claimable again)')
        .argument('<wbs>', 'Task WBS number')
        .requiredOption('--attempt-token <token>', 'attempt token issued by claim')
        .option(...SHARED_OPTIONS.folderTasks)
        .option(...SHARED_OPTIONS.json)
        .action(async (wbs, options) => {
            const svc = await makeService(context, options.folder, true);
            const claims = await makeClaimService(context, svc);
            try {
                await claims.release(wbs, options.attemptToken);
                if (options.json) {
                    context.output.write(`${JSON.stringify({ ok: true, wbs, released: true })}\n`);
                } else {
                    context.output.write(`released claim on task ${wbs} (status unchanged)\n`);
                }
            } catch (error) {
                handleClaimFailure(error, options, context);
            }
        });
}

function handleClaimFailure(
    error: unknown,
    options: { json?: boolean; jsonEnvelope?: boolean },
    context: CliContext,
): void {
    if (error instanceof TaskClaimError) {
        writeJsonError(context.output, { ...options }, error.message, claimErrorCode(error.code));
        context.setExitCode(1);
        return;
    }
    // The `wip` check refused the claim's own move (1692): same code as `task update` and MCP.
    if (error instanceof GuardDeniedError) {
        writeJsonError(context.output, { ...options }, error.message, 'GUARD_DENIED');
        context.setExitCode(1);
        return;
    }
    throw error;
}
