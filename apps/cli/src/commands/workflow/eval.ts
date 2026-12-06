/**
 * `spur workflow eval <pipeline>… [--fixture <name>]… [--split tuning|holdout|all] [--runs <n>] [--label <s>]
 * [--keep] [--dry-run]` (A94 1413 R1) — the pipeline parity comparator as a shipped verb.
 *
 * Runs fixture tasks through each pipeline in a detached run-local worktree and emits one record per
 * fixture (`wbs, pipeline, verdict, split, gateOutcomes[], artifactsWritten[], tokenCost, wallClockMs,
 * exitCode`) plus `runCount`/variance and the per-split pass rates, so a downstream project can compare
 * its own pipelines. Refuses to nest: an eval started from inside a pipeline run would fork unbounded work.
 */
import { realpath } from 'node:fs/promises';
import type { Command } from '@commander-js/extra-typings';
import {
    assertNotNested,
    EvalNestingError,
    EvalUsageError,
    evalPipeline,
    planEval,
    resolveWorkflowDefinition,
    serviceWorkflowEvalRequest,
    WorkflowEvalRequestRefusal,
} from '@gobing-ai/spur-app';
import { collectAgentStageRequirements, preflightAgentCapabilities } from '@gobing-ai/spur-app/capability-preflight';
import { bootFree } from '../../boot-free-route';
import { EMBEDDED_SPUR_SCHEMAS } from '../../config/embedded-schemas';
import type { CliContext } from '../../context';
import { toEnvelopeJson, toJson } from '../../output';
import { SHARED_OPTIONS } from '../shared-options';
import { agentCapabilityOptions, resolveWorkflowPaths } from './shared';

/** Accumulate a repeatable option into an array. */
function collect(value: string, previous: string[]): string[] {
    return [...previous, value];
}

/**
 * 1505 R1: fail-closed capability preflight over every planned pipeline, BEFORE `evalPipeline`
 * creates a fixture task or worktree. Returns one line per unsatisfiable stage; empty means the
 * whole run may spend.
 */
async function capabilityFailures(context: CliContext, pipelines: readonly string[]): Promise<string[]> {
    const failures: string[] = [];
    for (const pipeline of pipelines) {
        const resolved = await resolveWorkflowDefinition(context.cwd, pipeline, {
            embeddedSchemas: EMBEDDED_SPUR_SCHEMAS,
            registered: resolveWorkflowPaths(context.spurConfig ?? null),
        });
        const stageRequirements = collectAgentStageRequirements(resolved.workflow);
        // No declared requirements ⇒ nothing to attest against, so skip the config load entirely.
        const stageFailures =
            stageRequirements.length === 0
                ? []
                : preflightAgentCapabilities(stageRequirements, await agentCapabilityOptions(context));
        for (const failure of stageFailures) failures.push(`${pipeline}: ${failure.diagnostic}`);
    }
    return failures;
}

/**
 * `--improvement-request` (1542 R1/R3): the installed comparator services one sealed request. It is
 * exclusive with the legacy operands, so a request can never widen into an ad-hoc eval. The argv is the
 * running process's own runtime + entry: the service refuses it unless it is an installed package.
 */
async function serviceImprovementRequest(
    context: CliContext,
    requestPath: string,
    pipelines: string[],
    options: {
        fixture?: string[];
        split?: string;
        runs?: string;
        label?: string;
        keep?: boolean;
        dryRun?: boolean;
        json?: boolean;
    },
): Promise<void> {
    const conflicting =
        pipelines.length > 0 ||
        (options.fixture ?? []).length > 0 ||
        [options.split, options.runs, options.label].some((v) => v !== undefined) ||
        options.keep === true ||
        options.dryRun === true;
    const report = (code: string, message: string, exitCode: number): void => {
        if (options.json === true) context.output.write(toJson({ ok: false, error: { code, message } }));
        else context.output.error(`eval: ${message}`);
        context.setExitCode(exitCode);
    };
    if (conflicting) {
        report(
            'usage',
            '--improvement-request is exclusive with pipelines, --fixture, --split, --runs, --label, --keep and --dry-run',
            2,
        );
        return;
    }
    const entry = process.argv[1] ?? '';
    try {
        const result = await serviceWorkflowEvalRequest({
            projectDir: context.cwd,
            requestPath,
            spurArgv: [process.execPath, await realpath(entry).catch(() => entry)],
            env: context.env,
            preflight: async (workflowPath) => capabilityFailures(context, [workflowPath]),
        });
        if (options.json === true) {
            context.output.write(
                toJson({
                    ok: true,
                    status: result.status,
                    receiptPath: result.receiptPath,
                    reportPath: result.reportPath,
                    receipt: result.receipt,
                }),
            );
        } else {
            const r = result.receipt;
            context.output.write(
                `${result.status} ${r.requestId}: ${r.status} passed=${r.passed} score=${r.score ?? 'none'}` +
                    (r.reason !== null ? ` (${r.reason})` : ''),
            );
            context.output.write(`receipt: ${result.receiptPath}`);
        }
    } catch (error) {
        if (error instanceof WorkflowEvalRequestRefusal) report(error.code, error.message, 1);
        else report('error', error instanceof Error ? error.message : String(error), 1);
    }
}

/** Register `spur workflow eval`. */
export function registerWorkflowEvalCommand(noun: Command, context: CliContext): void {
    bootFree(noun.command('eval'))
        .summary('compare pipelines over fixture tasks in an isolated worktree (verdict, gates, cost, wall clock)')
        .argument('[pipelines...]', 'pipeline YAML paths (default: the project task pipeline)')
        .option('--fixture <name>', 'fixture template to run (repeatable; overrides --split)', collect, [])
        .option('--split <selection>', 'manifest stratum to run: tuning | holdout | all (default: all)')
        .option('--runs <n>', 'runs per pipeline for variance (1-20, default 1)')
        .option('--label <name>', 'label recorded on the report (default: run)')
        .option('--keep', 'retain the run worktree and report its path')
        .option(
            '--improvement-request <path>',
            'service one sealed measured-improvement request (1542); exclusive with every other operand',
        )
        .option(...SHARED_OPTIONS.dryRunWorkflowValidate)
        .option(...SHARED_OPTIONS.json)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (pipelines: string[], options) => {
            if (options.improvementRequest !== undefined) {
                await serviceImprovementRequest(context, options.improvementRequest, pipelines, options);
                return;
            }
            // Rebuild the operand list in the shape the parser owns, so flags and positionals keep
            // exactly one grammar.
            const argv: string[] = [...(pipelines ?? [])];
            for (const fixture of options.fixture ?? []) argv.push('--fixture', fixture);
            if (options.split !== undefined) argv.push('--split', options.split);
            if (options.runs !== undefined) argv.push('--runs', options.runs);
            if (options.label !== undefined) argv.push('--label', options.label);
            if (options.keep === true) argv.push('--keep');
            if (options.dryRun === true) argv.push('--dry-run');

            const fail = (message: string, code: number): void => {
                if (options.json === true) {
                    context.output.write(toJson({ error: { code: 'usage', message } }));
                    context.setExitCode(code);
                    return;
                }
                context.output.error(message);
                context.setExitCode(code);
            };
            try {
                // The nesting refusal precedes every path, `--dry-run` included.
                assertNotNested();
                // Text mode prints the cheap plan; JSON mode always answers with the run payload (a dry
                // run has records with no pipeline spawn), so one contract covers both.
                if (options.dryRun === true && options.json !== true) {
                    const plan = planEval(argv, context.cwd);
                    if (options.json === true) {
                        context.output.write(
                            toEnvelopeJson({ ok: true, plan }, { enveloped: options.jsonEnvelope === true }),
                        );
                    } else {
                        context.output.write(`pipelines: ${plan.pipelines.join(', ')}`);
                        for (const fixture of plan.fixtures)
                            context.output.write(
                                `fixture ${fixture.name} (${fixture.split ?? 'explicit'}): ${fixture.path}`,
                            );
                        context.output.write(`runs: ${plan.runs}`);
                        context.output.write(`worktree root: ${plan.worktreeRoot}`);
                    }
                    return;
                }
                // The flagless default is the whole manifest, so name the resolved set BEFORE any
                // pipeline spawn — a 10× wider default must never be discovered from the bill.
                const planned = planEval(argv, context.cwd);
                // 1505 R1: refuse before the first fixture task/worktree exists. The eval verb is a
                // deliberate measurement run, so an unsatisfiable ladder is a refusal, not an advisory.
                if (options.dryRun !== true) {
                    const refusals = await capabilityFailures(context, planned.pipelines);
                    if (refusals.length > 0) {
                        fail(`eval: capability preflight refused the run (0706 R5) — ${refusals.join(' | ')}`, 1);
                        return;
                    }
                }
                if (options.json !== true)
                    context.output.write(
                        `fixtures: ${planned.fixtures.length} ` +
                            `(tuning ${planned.fixtures.filter((f) => f.split === 'tuning').length}, ` +
                            `holdout ${planned.fixtures.filter((f) => f.split === 'holdout').length})`,
                    );
                const outcome = await evalPipeline(argv, { projectRoot: context.cwd });
                if (options.json === true) {
                    context.output.write(
                        toEnvelopeJson(
                            {
                                ok: outcome.report.records.every((record) => record.exitCode === 0),
                                report: outcome.report,
                                reportPath: outcome.reportPath,
                                keptWorktrees: outcome.keptWorktrees,
                            },
                            { enveloped: options.jsonEnvelope === true },
                        ),
                    );
                } else {
                    for (const line of outcome.lines) context.output.write(line);
                    for (const worktree of outcome.keptWorktrees) context.output.write(`fixture run kept: ${worktree}`);
                }
                if (!outcome.report.records.every((record) => record.exitCode === 0)) context.setExitCode(1);
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                if (error instanceof EvalNestingError) fail(message, 1);
                else if (error instanceof EvalUsageError) fail(message, 2);
                else if (/unknown fixture|--runs|unknown option/.test(message)) fail(message, 2);
                else fail(`eval: ${message}`, 1);
            }
        });
}
