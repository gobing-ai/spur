import type { Command } from '@commander-js/extra-typings';
import {
    EVOLUTION_PROPOSAL_STATUSES,
    EVOLUTION_TRIAL_OUTCOMES,
    EvolutionNotFoundError,
    EvolutionService,
    EvolutionValidationError,
} from '@gobing-ai/spur-app';
import {
    EvolutionProposalDao,
    type EvolutionProposalStatus,
    EvolutionTrialDao,
    type EvolutionTrialOutcome,
} from '@gobing-ai/spur-domain';
import type { CliContext } from '../../context';
import { toEnvelopeJson, writeJsonError } from '../../output';
import { SHARED_OPTIONS } from '../shared-options';

const collect = (value: string, previous: string[]): string[] => [...previous, value];

/** Build the service from the project database (tests inject their own). */
async function serviceFrom(context: CliContext): Promise<EvolutionService> {
    const db = await context.getDb();
    return new EvolutionService({
        proposals: new EvolutionProposalDao(db),
        trials: new EvolutionTrialDao(db),
    });
}

/** Read a JSON payload, reporting a parse failure as a validation error (never an internal one). */
function parseJsonFile(raw: string, label: string): unknown {
    try {
        return JSON.parse(raw) as unknown;
    } catch {
        throw new EvolutionValidationError(`${label} is not valid JSON`);
    }
}

/** Missing/bad flags are usage errors (exit 2), distinct from payload/not-found failures (exit 1). */
function usage(context: CliContext, options: { json?: boolean; jsonEnvelope?: boolean }, message: string): number {
    // The closed API-code union has no USAGE member: the exit code distinguishes a bad flag (2)
    // from a bad payload/unknown id (1), and the message names the missing flag.
    writeJsonError(context.output, options, message, 'VALIDATION_FAILED');
    return 2;
}

function fail(context: CliContext, options: { json?: boolean; jsonEnvelope?: boolean }, error: unknown): number {
    if (error instanceof EvolutionValidationError) {
        writeJsonError(context.output, options, error.message, 'VALIDATION_FAILED');
        return 1;
    }
    if (error instanceof EvolutionNotFoundError) {
        writeJsonError(context.output, options, error.message, 'NOT_FOUND');
        return 1;
    }
    writeJsonError(
        context.output,
        options,
        `spur workflow: ${error instanceof Error ? error.message : String(error)}`,
        'INTERNAL_ERROR',
    );
    return 1;
}

/**
 * Register the four RSI proposal-queue verbs under `spur workflow` (feature I622 / task 1491 R3).
 * Zero new top-level nouns (ADR-130 / A35): proposals govern workflow·rule·decision·skill evolution,
 * so they sit beside `workflow eval` / `workflow promote`.
 */
export function registerWorkflowEvolutionCommand(workflow: Command, context: CliContext): void {
    workflow
        .command('proposals', { hidden: true })
        .summary('List RSI evolution proposals from the typed queue')
        .description(
            [
                'List proposals recorded in .spur/spur.db by history-anatomy or spur-doctor.',
                'Newest `updated_at` first. --json emits the row array unchanged.',
            ].join('\n'),
        )
        .option('--status <status>', 'filter by status (repeatable)', collect, [] as string[])
        .option('--target <path>', 'filter by target_path')
        .option('--limit <n>', 'max rows (default 100)', (value) => Number(value))
        .option(...SHARED_OPTIONS.json)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (options) => {
            try {
                const statuses: EvolutionProposalStatus[] = [];
                for (const status of options.status) {
                    if (!(EVOLUTION_PROPOSAL_STATUSES as readonly string[]).includes(status)) {
                        context.setExitCode(
                            usage(
                                context,
                                options,
                                `unknown --status '${status}' (expected ${EVOLUTION_PROPOSAL_STATUSES.join(' | ')})`,
                            ),
                        );
                        return;
                    }
                    statuses.push(status as EvolutionProposalStatus);
                }
                if (options.limit !== undefined && (!Number.isInteger(options.limit) || options.limit < 1)) {
                    context.setExitCode(usage(context, options, '--limit must be a positive integer'));
                    return;
                }
                const rows = await (await serviceFrom(context)).listProposals({
                    ...(statuses.length > 0 ? { statuses } : {}),
                    ...(options.target !== undefined ? { targetPath: options.target } : {}),
                    ...(options.limit !== undefined ? { limit: options.limit } : {}),
                });
                if (options.json === true) {
                    context.output.write(toEnvelopeJson(rows, { enveloped: options.jsonEnvelope === true }));
                    return;
                }
                if (rows.length === 0) context.output.write('no evolution proposals');
                for (const row of rows) {
                    context.output.write(
                        `${row.id}  ${row.status.padEnd(10)} tier ${row.autonomy_tier}  ${row.finding_key} → ${row.target_path}`,
                    );
                }
            } catch (error) {
                context.setExitCode(fail(context, options, error));
            }
        });

    workflow
        .command('proposal-ingest', { hidden: true })
        .summary('Validate, SIM-check, dedupe and persist proposals from a JSON file')
        .description(
            [
                'Ingest an array of proposals (or {"proposals": [...]}) emitted alongside a history-anatomy',
                'report or a spur-doctor reflection. Every item is validated before any write, so one bad',
                'item exits 1 with zero rows written. Active duplicates update in place; SIM suppression',
                'skips an item whose target is cooling down or whose hypothesis already failed.',
            ].join('\n'),
        )
        .option('--file <json>', 'proposal payload file')
        .option(...SHARED_OPTIONS.json)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (options) => {
            if (options.file === undefined) {
                context.setExitCode(usage(context, options, 'proposal-ingest requires --file <json>'));
                return;
            }
            try {
                const parsed = parseJsonFile(await context.fs.readFile(options.file), '--file');
                const items = Array.isArray(parsed)
                    ? parsed
                    : typeof parsed === 'object' &&
                        parsed !== null &&
                        Array.isArray((parsed as { proposals?: unknown }).proposals)
                      ? ((parsed as { proposals: unknown[] }).proposals as unknown[])
                      : null;
                if (items === null) {
                    throw new EvolutionValidationError('payload must be a proposal array or {"proposals": [...]}');
                }
                const result = await (await serviceFrom(context)).ingestProposals(items);
                if (options.json === true) {
                    context.output.write(toEnvelopeJson(result, { enveloped: options.jsonEnvelope === true }));
                    return;
                }
                context.output.write(
                    `inserted ${result.inserted.length} · updated ${result.updated.length} · suppressed ${result.suppressed.length}`,
                );
                for (const item of result.suppressed) {
                    context.output.write(`suppressed ${item.findingKey} → ${item.targetPath} (${item.reason})`);
                }
            } catch (error) {
                context.setExitCode(fail(context, options, error));
            }
        });

    workflow
        .command('memory', { hidden: true })
        .summary('Query Self-Improvement Memory: negative and promoted trials plus active cooldowns')
        .description(
            [
                'Read the SIM ledger before proposing again: prior rejected/reverted/error trials with their',
                'root causes, prior promoted/pr-opened trials with their measured deltas, plus every active',
                'cooldown. With no filters it lists all of them.',
            ].join('\n'),
        )
        .option('--finding-key <key>', 'dedupe key to look up')
        .option('--target <path>', 'target_path to look up')
        .option('--limit <n>', 'max rows per list (default 200)', (value) => Number(value))
        .option(...SHARED_OPTIONS.json)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (options) => {
            try {
                if (options.limit !== undefined && (!Number.isInteger(options.limit) || options.limit < 1)) {
                    context.setExitCode(usage(context, options, '--limit must be a positive integer'));
                    return;
                }
                const memory = await (await serviceFrom(context)).lookupMemory({
                    ...(options.findingKey !== undefined ? { findingKey: options.findingKey } : {}),
                    ...(options.target !== undefined ? { targetPath: options.target } : {}),
                    ...(options.limit !== undefined ? { limit: options.limit } : {}),
                });
                if (options.json === true) {
                    context.output.write(toEnvelopeJson(memory, { enveloped: options.jsonEnvelope === true }));
                    return;
                }
                context.output.write(
                    memory.cooldownActive
                        ? `cooldown active until ${memory.cooldownUntil}`
                        : `cooldown active: no (${memory.cooldowns.length} active window(s)${options.findingKey === undefined || options.target === undefined ? '' : ' elsewhere'})`,
                );
                for (const cooldown of memory.cooldowns) {
                    context.output.write(
                        `cooling ${cooldown.findingKey} → ${cooldown.targetPath} until ${cooldown.cooldownUntil}`,
                    );
                }
                for (const trial of memory.negativeTrials) {
                    context.output.write(
                        `${trial.created_at}  ${trial.outcome.padEnd(9)} ${trial.finding_key} → ${trial.target_path}: ${trial.negative_root_cause ?? '(no root cause)'}`,
                    );
                }
                if (memory.positiveTrials.length > 0) {
                    context.output.write(`promoted (${memory.positiveTrials.length})`);
                }
                for (const trial of memory.positiveTrials) {
                    context.output.write(
                        `${trial.created_at}  ${trial.outcome.padEnd(9)} ${trial.finding_key} → ${trial.target_path}: ${trial.hypothesis} ${trial.measured_delta_json}`,
                    );
                }
            } catch (error) {
                context.setExitCode(fail(context, options, error));
            }
        });

    workflow
        .command('trial-record', { hidden: true })
        .summary('Record an evaluation trial and move its proposal status/cooldown')
        .description(
            [
                'Record what an evaluation or canary run measured. The trial insert and the proposal update',
                'are one atomic write. --root-cause is required for rejected/reverted/error; `error` returns',
                'the proposal to `queued` because nothing was learned about the mutation.',
            ].join('\n'),
        )
        .option('--proposal <id>', 'proposal id to record against')
        .option('--outcome <outcome>', `one of ${EVOLUTION_TRIAL_OUTCOMES.join(' | ')}`)
        .option('--delta-file <json>', 'measured-delta JSON file')
        .option('--root-cause <text>', 'why the trial was rejected/reverted/errored')
        .option('--cooldown-hours <n>', 'arm a cooldown of n hours from now', (value) => Number.parseFloat(value))
        .option('--run-id <id>', 'evaluation or canary run id')
        .option(...SHARED_OPTIONS.json)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (options) => {
            if (options.proposal === undefined || options.outcome === undefined || options.deltaFile === undefined) {
                context.setExitCode(
                    usage(
                        context,
                        options,
                        'trial-record requires --proposal <id>, --outcome <outcome> and --delta-file <json>',
                    ),
                );
                return;
            }
            try {
                if (!(EVOLUTION_TRIAL_OUTCOMES as readonly string[]).includes(options.outcome)) {
                    context.setExitCode(
                        usage(
                            context,
                            options,
                            `unknown --outcome '${options.outcome}' (expected ${EVOLUTION_TRIAL_OUTCOMES.join(' | ')})`,
                        ),
                    );
                    return;
                }
                if (
                    options.cooldownHours !== undefined &&
                    (!Number.isFinite(options.cooldownHours) || options.cooldownHours < 0)
                ) {
                    context.setExitCode(usage(context, options, '--cooldown-hours must be a non-negative number'));
                    return;
                }
                const measured = parseJsonFile(await context.fs.readFile(options.deltaFile), '--delta-file');
                if (typeof measured !== 'object' || measured === null || Array.isArray(measured)) {
                    throw new EvolutionValidationError('--delta-file must contain a JSON object');
                }
                const result = await (await serviceFrom(context)).recordTrial({
                    proposalId: options.proposal,
                    outcome: options.outcome as EvolutionTrialOutcome,
                    measuredDelta: measured as Record<string, unknown>,
                    ...(options.rootCause !== undefined ? { rootCause: options.rootCause } : {}),
                    ...(options.cooldownHours !== undefined ? { cooldownHours: options.cooldownHours } : {}),
                    ...(options.runId !== undefined ? { runId: options.runId } : {}),
                });
                if (options.json === true) {
                    context.output.write(toEnvelopeJson(result, { enveloped: options.jsonEnvelope === true }));
                    return;
                }
                context.output.write(
                    `recorded ${result.trial.id} (${result.trial.outcome}) → proposal ${result.proposal.id} ${result.proposal.status}` +
                        (result.proposal.cooldown_until === null ? '' : ` until ${result.proposal.cooldown_until}`),
                );
            } catch (error) {
                context.setExitCode(fail(context, options, error));
            }
        });
}
