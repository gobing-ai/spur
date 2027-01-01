import type { Command } from '@commander-js/extra-typings';
import type { CliContext } from '../../context';
import { toEnvelopeJson, writeJsonError } from '../../output';

/** Options accepted by the shared feature-verification CLI action. */
export interface FeatureVerifyCliOptions {
    runId?: string;
    cmd?: string;
    json?: boolean;
    jsonEnvelope?: boolean;
}

/**
 * Shared thin transport over `runFeatureVerification` used by both `spur feature check <id> --verify`
 * and the 1-release deprecated `spur feature verify [id]` alias.
 */
export async function executeFeatureVerify(
    id: string | undefined,
    options: FeatureVerifyCliOptions,
    context: CliContext,
): Promise<void> {
    const { runFeatureVerification } = await import('@gobing-ai/spur-app');
    const env = context.env;
    const featureId = id || env.featureId || '';
    try {
        const result = await runFeatureVerification({
            workdir: context.cwd,
            featureId,
            runId: options.runId || env.__runId || '',
            cmdOverride: options.cmd || env.verificationCmd || '',
            builder: context.spurConfig?.builder,
            onProgress: (line) => context.output.error(line),
        });
        if (options.json === true) {
            context.output.write(toEnvelopeJson(result, { enveloped: options.jsonEnvelope }));
            // The lifecycle's human-mode onEnter intentionally accepts a completed FAIL so the
            // feature remains in `verifying`. JSON is the machine-consumer contract, where a FAIL
            // receipt must be reflected in the process status as well as the serialized result.
            if (result.status !== 'PASS') context.setExitCode(1);
        } else {
            context.output.write(`feature verify: ${featureId} ${result.message}`);
        }
    } catch (err) {
        writeJsonError(context.output, options, `feature verify: ${String(err)}`);
        context.setExitCode(1);
    }
}

/**
 * Register `spur feature verify [id]` — 1-release deprecated alias for
 * `spur feature check [id] --verify` (ADR-119, ADR-142).
 */
export function registerFeatureVerifyCommand(feature: Command, context: CliContext): void {
    feature
        .command('verify', { hidden: true })
        .summary('[deprecated] Alias for `spur feature check <id> --verify` (removed in next release).')
        .description(
            [
                'DEPRECATED: use `spur feature check <id> --verify` instead. Retained for one release as an alias.',
                'Runs the selected feature-verification definition’s command once (or --cmd) and writes the',
                'run-scoped + feature-latest receipts and .spur/run/<runId>-feature-verification.status.',
                'Exit: 0 after a completed pass (PASS or FAIL); use `feature check <id> --verify --json` for machine exit semantics.',
                'Without --run-id the pass opens and finalizes its own feature-lifecycle run row.',
                'Flags fall back to the workflow env names: featureId, __runId.',
            ].join('\n'),
        )
        .argument('[id]', 'Feature ID (env: featureId)')
        .option('--run-id <id>', 'workflow run id the receipt binds to (env: __runId)')
        .option('--cmd <command>', 'verification command override (env: verificationCmd)')
        .action(async (id, options) => {
            context.output.error(
                'warning: `spur feature verify` is deprecated and will be removed in the next release; use `spur feature check <id> --verify` instead.',
            );
            await executeFeatureVerify(id, options, context);
        });
}
