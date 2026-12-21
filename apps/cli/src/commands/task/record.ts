import type { Command } from '@commander-js/extra-typings';
import {
    loadSectionMatrix,
    resolvePlanningFolders,
    TaskCheckService,
    TaskClaimError,
    type TransitionCheckGate,
} from '@gobing-ai/spur-app';
import { EMBEDDED_SPUR_SCHEMAS } from '../../config/embedded-schemas';
import type { CliContext } from '../../context';
import { toEnvelopeJson, writeJsonError } from '../../output';
import { SHARED_OPTIONS } from '../shared-options';
import { makeClaimService, makeService, makeTaskLocator } from './shared';

/** Register `spur task record`. */
export function registerTaskRecordCommand(task: Command, context: CliContext): void {
    // ── record ──
    task.command('record')
        .summary('Record pipeline results into the task file — Testing, Review, and optional Solution backfill.')
        .argument('<wbs>', 'Task WBS number')
        .option('--verdict-file <path>', 'Path to verdict JSON (default: .spur/run/<wbs>-verdict.json)')
        .option('--solution-from-diff', 'Backfill Solution from git diff when bare')
        .option('--transition <status>', 'Optional lifecycle transition (e.g. testing)')
        .option(
            '--attempt-token <token>',
            'Attempt token of your live task claim (required while a live claim blocks the write; 1656 R4)',
        )
        .option(
            '--no-lifecycle',
            'Suppress lifecycle workflow run creation (use during pipeline runs to avoid orphaned lifecycle runs; the target-aware check gate still runs for --transition)',
        )
        .option(...SHARED_OPTIONS.folderTasks)
        .option(...SHARED_OPTIONS.json)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (wbs, options) => {
            const svc = await makeService(context, options.folder, options.lifecycle === false);
            const claims = await makeClaimService(context, svc);
            try {
                // 1656 R4: a live claim held by another caller blocks the record write.
                try {
                    await claims.assertWritable(wbs, options.attemptToken);
                } catch (error) {
                    if (error instanceof TaskClaimError) {
                        writeJsonError(
                            context.output,
                            options,
                            error.message,
                            error.code === 'already-claimed' ? 'CONFLICT' : 'GUARD_DENIED',
                        );
                        context.setExitCode(1);
                        return;
                    }
                    throw error;
                }
                // 0980: with `--no-lifecycle` no lifecycle FSM is built, so its target-aware
                // `spur task check --as <target>` YAML guard would be silently lost. Supply
                // the same inline structural gate the `update` command uses as its P3
                // backstop (task 0130) — TaskService.record runs it at the adapter guard's
                // timing (after the section writes, before the status write). Without the
                // flag, standalone record keeps its default: the adapter (when available)
                // owns the guard, unchanged.
                let checkGate: TransitionCheckGate | undefined;
                if (options.lifecycle === false && options.transition !== undefined) {
                    const planningFolders = await resolvePlanningFolders(context.fs);
                    checkGate = {
                        service: new TaskCheckService(
                            context.fs,
                            await loadSectionMatrix(context.cwd, { embeddedSchemas: EMBEDDED_SPUR_SCHEMAS }),
                            await makeTaskLocator(context),
                        ),
                        ...(planningFolders.severityOverrides !== undefined
                            ? { severityOverrides: planningFolders.severityOverrides }
                            : {}),
                    };
                }
                const result = await svc.record(wbs, {
                    verdictFile: options.verdictFile,
                    solutionFromDiff: options.solutionFromDiff === true,
                    transition: options.transition,
                    ...(checkGate !== undefined ? { checkGate } : {}),
                });
                if (options.json) {
                    context.output.write(toEnvelopeJson(result, { enveloped: options.jsonEnvelope }));
                } else {
                    const parts: string[] = [];
                    if (result.testingWritten) parts.push('Testing written');
                    if (result.reviewWritten) parts.push('Review written');
                    if (result.solutionBackfilled) parts.push('Solution backfilled');
                    if (result.transitionedTo) parts.push(`${wbs} → ${result.transitionedTo}`);
                    // 1040 P3 review finding: parity with `task update` —
                    // surface a failed close-audit write instead of dropping it.
                    if (result.closeAuditError !== undefined) {
                        context.output.error(
                            `warning: failed to record done close audit fields: ${result.closeAuditError}`,
                        );
                    }
                    // 1047 R3: bookkeeping reconciliation failure — parity with the
                    // update warning; the JSON envelope carries `bookkeepingError`.
                    if (result.bookkeepingError !== undefined) {
                        context.output.error(
                            `warning: failed to reconcile task-lifecycle bookkeeping row: ${result.bookkeepingError} ` +
                                '(task file is committed; replay the same terminal transition to repair)',
                        );
                    }
                    // 1040 R1: verdict artifact state + remedy, verdict-first.
                    if (result.verdictMessage !== undefined) {
                        context.output.error(`ⓘ verdict artifact ${result.verdictState}: ${result.verdictMessage}`);
                    }
                    context.output.write(parts.join(', ') || 'no changes');
                }
            } catch (err) {
                writeJsonError(context.output, options, String(err));
                context.setExitCode(1);
            }
        });
}
