import { join } from 'node:path';
import type { ActionResult, ActionRunContext, ActionRunner } from '@gobing-ai/ts-dual-workflow-engine';
import type { FileSystem, ProcessExecutor } from '@gobing-ai/ts-runtime';
import { checkIdeaFollowups, checkIdeaInput } from '../idea-checks';
import { splitLaunchCommand } from '../split-launch-command';
import { resolveRunArtifactPath } from './run-path';

const KIND = 'idea.check';

/**
 * Deterministic loss checks for the idea pipeline.
 *
 * Options:
 * - `check` (`'input' | 'followups'`, required): `input` compares the operator's verbatim ask with
 *   the evaluation report; `followups` requires every deferred follow-up to be filed as a solid feature.
 * - `runId` (string, required): names the run-scoped artifacts under `.spur/run/`.
 * - `spurBin` (string, required for `followups`): launch string of the Spur CLI.
 *
 * Writes `PASS` or `FAIL` to `<runId>-idea-<check>-check.status` and one problem per line to
 * `<runId>-idea-<check>-check.md`. A FAIL is a recorded outcome, not an action failure, so the
 * transitions can route the retry and the next attempt can read what to repair.
 */
export class IdeaCheckActionRunner implements ActionRunner {
    readonly kind = KIND;

    constructor(
        private readonly processExecutor: ProcessExecutor,
        private readonly fileSystem: FileSystem,
    ) {}

    async execute(options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        const { check, runId } = options;
        if (check !== 'input' && check !== 'followups') {
            return { ok: false, error: `${KIND}: check must be 'input' or 'followups', got "${String(check)}"` };
        }
        if (typeof runId !== 'string' || runId === '') return { ok: false, error: `${KIND}: runId is required` };

        const workdir = context.workdir ?? process.cwd();
        const artifact = (name: string) =>
            resolveRunArtifactPath(this.fileSystem, workdir, join('.spur/run', `${runId}-idea-${name}`));
        try {
            const paths = {
                input: await artifact('input.md'),
                report: await artifact('eval-report.md'),
                ledger: await artifact('followups.json'),
            };
            let problems: string[];
            if (check === 'input') {
                problems = await checkIdeaInput(this.fileSystem, paths);
            } else {
                const split = splitLaunchCommand(String(options.spurBin ?? ''), `${KIND} "spurBin"`);
                if ('error' in split) return { ok: false, error: split.error };
                const cli = { ...split, cwd: workdir, executor: this.processExecutor };
                ({ problems } = await checkIdeaFollowups(this.fileSystem, paths, cli));
            }
            const status = problems.length === 0 ? 'PASS' : 'FAIL';
            await this.fileSystem.writeFile(
                await artifact(`${check}-check.md`),
                problems.map((problem) => `- ${problem}\n`).join(''),
            );
            await this.fileSystem.writeFile(await artifact(`${check}-check.status`), `${status}\n`);
            return { ok: true, data: { status, output: problems } };
        } catch (error) {
            return { ok: false, error: `${KIND}: ${error instanceof Error ? error.message : String(error)}` };
        }
    }
}
