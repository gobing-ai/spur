import type { Command } from '@commander-js/extra-typings';
import type { CliContext } from '../../context';
import { toEnvelopeJson } from '../../output';
import { SHARED_OPTIONS } from '../shared-options';
import { makeHistoryService } from './shared';

/**
 * The destructive history wipe (A372 1594): guard, service call and rendering in one place.
 *
 * Both spellings — `spur self maintain --reset-history --yes` (visible) and
 * `spur history reset --yes` (hidden alias) — call this, so the refusal message, the JSON error
 * shape, the exit code and the success output cannot drift. The `--yes` guard lives here and
 * deliberately not in `HistoryService`: the CLI is the only surface that exposes a wipe.
 */
export async function runHistoryReset(
    context: CliContext,
    opts: { yes: boolean; json?: boolean; jsonEnvelope?: boolean },
): Promise<void> {
    if (!opts.yes) {
        context.output.write(
            opts.json
                ? toEnvelopeJson(
                      { status: 'error', message: 'Refusing to wipe history tables without --yes.' },
                      {
                          enveloped: opts.jsonEnvelope,
                          error: {
                              code: 'INTERNAL_ERROR',
                              message: 'Refusing to wipe history tables without --yes.',
                              details: { cliCode: 'usage' },
                          },
                      },
                  )
                : 'spur history reset: refusing to wipe history tables without --yes.',
        );
        context.setExitCode(1);
        return;
    }
    const svc = await makeHistoryService(context);
    const result = await svc.resetHistory();
    const note =
        result.unknown.length > 0
            ? ` WARNING: ${result.unknown.length} unlisted history_* table(s) left intact: ${result.unknown.join(', ')}`
            : '';
    context.output.write(
        opts.json
            ? toEnvelopeJson(
                  {
                      cleared: result.cleared,
                      skipped: result.skipped,
                      unknown: result.unknown,
                      clearedCount: result.cleared.length,
                  },
                  { enveloped: opts.jsonEnvelope },
              )
            : `cleared ${result.cleared.length} history tables` +
                  (result.skipped.length > 0 ? ` (${result.skipped.length} not present)` : '') +
                  note,
    );
}

/** Register `spur history reset` (hidden since A372 1594; `self maintain --reset-history` is visible). */
export function registerHistoryResetCommand(noun: Command, context: CliContext): void {
    noun.command('reset', { hidden: true })
        .description(
            'Destructively wipe every history_* table: normalized rows, per-source ETL, board rollups, ' +
                'daily stats, and importer checkpoints/ledger. Requires --yes. Task corpus and run ' +
                'provenance (task_run_links) are untouched; a full `spur history import` rebuilds everything.',
        )
        .option('--yes', 'Confirm the destructive wipe', false)
        .option(...SHARED_OPTIONS.jsonSupported)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (options) => {
            await runHistoryReset(context, {
                yes: options.yes === true,
                json: options.json === true,
                jsonEnvelope: options.jsonEnvelope === true,
            });
        });
}
