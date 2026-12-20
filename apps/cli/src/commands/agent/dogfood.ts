/**
 * `spur agent dogfood-gate|dogfood-validate-report|dogfood-run` — dogfood transport
 * (script-absorption PR-7; workflow-owned run ledger 1639).
 *
 * Thin Commander adapter over `@gobing-ai/spur-app/dogfood`. Exit codes match the retired
 * scripts: gate 0 proceed/1 usage/2 refuse, validate 0 ok/2 invalid/1 usage; `dogfood-run`
 * returns 0 with a route token (its actions are routed by the dogfood-pipeline transitions).
 */
import type { Command } from '@commander-js/extra-typings';
import {
    DOGFOOD_GATE_USAGE,
    DOGFOOD_RUN_USAGE,
    DOGFOOD_VALIDATE_USAGE,
    runDogfoodGateCli,
    runDogfoodRunCli,
    runDogfoodValidateCli,
} from '@gobing-ai/spur-app/dogfood';
import type { CliContext } from '../../context';
import { SHARED_OPTIONS } from '../shared-options';

function writeResult(context: CliContext, result: { exitCode: number; stdout: string; stderr: string }): void {
    // output.write terminates the line itself; the app renders a trailing newline like the old script.
    if (result.stdout) context.output.write(result.stdout.replace(/\n$/, ''));
    if (result.stderr) context.output.error(result.stderr);
    context.setExitCode(result.exitCode);
}

/** Register the hidden dogfood transport verbs. */
export function registerAgentDogfoodCommand(agent: Command, context: CliContext): void {
    agent
        .command('dogfood-gate', { hidden: true })
        .summary('Refuse a pipeline-driving testee without --max-retry (dogfood Phase 1.0 / W8)')
        .description(DOGFOOD_GATE_USAGE)
        .option('--testee <string>', 'the testee invocation under evaluation')
        .option('--max-retry-present', 'operator already supplied an explicit --max-retry')
        .option('--steps <labels>', 'derived step labels joined by || (Phase 1 W8 re-check)')
        .option(...SHARED_OPTIONS.json)
        .argument('[testee]', 'positional alias for --testee')
        .action((positional, options) => {
            const argv: string[] = [];
            const testee = options.testee ?? positional;
            if (testee) argv.push('--testee', String(testee));
            if (options.maxRetryPresent === true) argv.push('--max-retry-present');
            if (options.steps) argv.push('--steps', String(options.steps));
            if (options.json === true) argv.push('--json');
            writeResult(context, runDogfoodGateCli(argv));
        });

    agent
        .command('dogfood-validate-report', { hidden: true })
        .summary('Validate a dogfood report against the @1.2 contract')
        .description(DOGFOOD_VALIDATE_USAGE)
        .option('--file <path>', 'report markdown path')
        .option(...SHARED_OPTIONS.json)
        .argument('[file]', 'positional alias for --file')
        .action(async (positional, options) => {
            const argv: string[] = [];
            const file = options.file ?? positional;
            if (file) argv.push('--file', String(file));
            if (options.json === true) argv.push('--json');
            writeResult(
                context,
                await runDogfoodValidateCli(argv, (path) => context.fs.readFile(context.fs.resolve(path))),
            );
        });

    agent
        .command('dogfood-run', { hidden: true })
        .summary('Deterministic dogfood-pipeline workflow actions: plan, attempts, drift, certify, publish')
        .description(DOGFOOD_RUN_USAGE)
        .option(
            '--action <action>',
            'preflight | plan | select | settle | decide | repair-start | repair-result | monitor | next | finalize | publish',
        )
        .option('--run <runId>', 'workflow run id')
        .option('--testee <invocation>', 'frozen testee invocation string')
        .option('--max-retry <value>', 'normalized outer --max-retry value')
        .option('--executor <name>', 'driver executor (host only)')
        .option('--agent <name>', 'testee-scoped agent (never the driver)')
        .option('--chain-follow <bool>', 'read existing chained-leg artifacts (never execute)')
        .option('--full <bool>', 'full report verbosity')
        .option('--task <bool>', 'optional review-template task sink')
        .option('--date <YYYY-MM-DD>', 'report date component')
        .option('--outcome <outcome>', 'settle outcome: done | failed | unknown | skipped')
        .option('--reason <text>', 'settle reason')
        .option('--log <path>', 'attempt log path')
        .option('--proof-window <state>', 'open | closed (default closed)')
        .option('--task-sink <bool>', 'optional review-template task sink')
        .option('--spur-bin <bin>', 'spur binary for the task sink')
        .option('--now <iso>', 'timestamp override (tests)')
        .option(...SHARED_OPTIONS.json)
        .action(async (options) => {
            const argv: string[] = [];
            const record = options as unknown as Record<string, unknown>;
            for (const [key, value] of Object.entries(record)) {
                if (value === undefined || key === 'json') continue;
                const flag = `--${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
                argv.push(flag, String(value));
            }
            writeResult(context, await runDogfoodRunCli(argv, { cwd: context.cwd }));
        });
}
