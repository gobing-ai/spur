import { join } from 'node:path';
import type { Command } from '@commander-js/extra-typings';
import { DEFAULT_DATABASE_URL } from '@gobing-ai/spur-config';
import {
    type DatabaseMaintenanceResult,
    maintainDatabase,
    type RetentionResult,
    runRetention,
} from '@gobing-ai/spur-domain';
import type { CliContext } from '../../context';
import { toEnvelopeJson, writeJsonError } from '../../output';
import { runHistoryReset } from '../history/reset';
import { SHARED_OPTIONS } from '../shared-options';

/**
 * Rows per store the maintenance path may purge. Retention is otherwise batched at 1,000 rows
 * per store per invocation, which is right for the daily pipeline but cannot drain a backlog
 * that accumulated while nothing scheduled it (92,835 expired queue rows on the dogfood DB).
 * 250,000 covers a full drain in one run while every write transaction stays at 1,000 rows.
 */
const MAINTENANCE_RETENTION_ROWS_PER_STORE = 250_000;

/** Register `spur self maintain` command (optionally hidden from the top-level help listing). */
export function registerMaintainCommand(
    program: Command,
    context: CliContext,
    options: { hidden?: boolean } = {},
): void {
    program
        .command('maintain', { hidden: options.hidden === true })
        .summary('run database maintenance (optimize, WAL checkpoint truncation, optional VACUUM, retention)')
        .description(
            'Run database maintenance: PRAGMA optimize, WAL checkpoint truncation; optionally VACUUM compaction ' +
                'and row retention (expired queue jobs, rule evaluations, import-ledger rows, backups). ' +
                '--reset-history wipes every history_* table instead (destructive; requires --yes).',
        )
        .option('--vacuum', 'Run VACUUM defragmentation and page compaction', false)
        .option('--retention', 'Purge expired rows and backup files (data-plane retention)', false)
        // A372 1594 (consent row (c)): the destructive history wipe lives here now, one maintenance
        // verb for the operator's database. `history reset` stays a hidden alias for one release.
        .option('--reset-history', 'Destructively wipe every history_* table (requires --yes)', false)
        .option('--yes', 'Confirm --reset-history', false)
        .option(...SHARED_OPTIONS.jsonSupported)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (options) => {
            if (options.resetHistory === true) {
                // A wipe is not a maintenance pass: combining them would leave the caller unsure
                // which one populated the output, so the combination is a usage error (exit 2).
                if (options.vacuum === true || options.retention === true) {
                    writeJsonError(
                        context.output,
                        options,
                        '--reset-history cannot be combined with --vacuum or --retention',
                        'VALIDATION_FAILED',
                    );
                    context.setExitCode(2);
                    return;
                }
                await runHistoryReset(context, {
                    yes: options.yes === true,
                    json: options.json === true,
                    jsonEnvelope: options.jsonEnvelope === true,
                });
                return;
            }
            const db = await context.getDb();
            const dbPath = context.env.DATABASE_URL ?? join(context.cwd, DEFAULT_DATABASE_URL);
            // Retention runs first so its deletes are checkpointed by the maintenance below
            // (and compacted when --vacuum is also requested), and so the freed pages are
            // reclaimed in the same invocation instead of waiting for the next one.
            const retention =
                options.retention === true
                    ? await runRetention(db, context.cwd, new Date(), {
                          maxRowsPerStore: MAINTENANCE_RETENTION_ROWS_PER_STORE,
                          // VACUUM ownership stays with --vacuum / the weekly job: two VACUUM
                          // decisions in one command would race the same exclusive lock.
                          skipCompaction: true,
                      })
                    : undefined;
            const result = await maintainDatabase(db, {
                vacuum: options.vacuum === true,
                dbPath: dbPath.startsWith(':memory:') ? undefined : dbPath,
            });
            context.output.write(
                options.json
                    ? toEnvelopeJson(
                          { ...result, ...(retention !== undefined ? { retention } : {}) },
                          { enveloped: options.jsonEnvelope },
                      )
                    : formatMaintenanceResult(result, retention),
            );
            if (!result.optimized && !result.checkpointed) {
                context.setExitCode(1);
            }
        });
}

/** Format a {@link DatabaseMaintenanceResult} as human-readable summary text. */
export function formatMaintenanceResult(r: DatabaseMaintenanceResult, retention?: RetentionResult): string {
    const lines: string[] = [
        `database maintenance completed in ${r.durationMs}ms:`,
        `  optimize: ${r.optimized ? 'ok' : 'failed'}`,
        `  wal_checkpoint: ${r.checkpointed ? 'ok (truncated)' : 'failed'}`,
        `  vacuum: ${r.vacuumed ? 'ok' : r.vacuumSkippedReason ? `skipped (${r.vacuumSkippedReason})` : 'skipped'}`,
    ];
    if (r.vacuumed && r.bytesReclaimed > 0) {
        const mbReclaimed = (r.bytesReclaimed / (1024 * 1024)).toFixed(2);
        lines.push(`  reclaimed: ${mbReclaimed} MB`);
    }
    if (retention !== undefined) {
        const purged = retention.ruleEvalRuns + retention.queueJobs + retention.ledgerRows;
        lines.push(
            `  retention: ${purged} rows (rule_eval_runs ${retention.ruleEvalRuns}, ` +
                `queue_jobs ${retention.queueJobs}, import_ledger ${retention.ledgerRows}), ` +
                `${retention.backupFiles} backup files`,
        );
    }
    const mbBefore = (r.bytesBefore / (1024 * 1024)).toFixed(2);
    const mbAfter = (r.bytesAfter / (1024 * 1024)).toFixed(2);
    lines.push(`  size: ${mbAfter} MB (was ${mbBefore} MB)`);
    return lines.join('\n');
}
