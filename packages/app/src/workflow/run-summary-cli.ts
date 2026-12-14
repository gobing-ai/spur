/**
 * `spur workflow summary` — the measured execution summary `/sp:dev-run` and `/sp:dev-run --all` print
 * by default (`--no-summary` skips it). Inputs: one or more `spur workflow trace <run-id> --view progress --json`
 * files (`--progress [<label>=]<file>`) and the host transcript (resolved like `spur history
 * timeline`, or `--transcript`), OR the close-written per-run summary files (`--rollup
 * [<label>=]<file>`, 1146 R3). Absorbed from the retired `plugins/sp/scripts/run-summary.ts`
 * (script-absorption PR-6; argv, stdout and exit codes pinned by the PR-6 golden). Measurement is
 * `./run-summary.ts`, rendering `./run-summary-render.ts`. Without a host transcript, engine
 * timings remain available while transcript metrics are unmeasured.
 */
import { readFileSync } from 'node:fs';
import { buildRunSummary, type Progress } from './run-summary';
import { gateFromReceipt, type RollupInput, renderRollupMarkdown, renderSummaryMarkdown } from './run-summary-render';
import { parseTranscriptRows, resolveTranscript } from './transcript';

/** Usage text for `spur workflow summary`. */
export const RUN_SUMMARY_USAGE =
    'usage: spur workflow summary (--progress [<label>=]<file> [--progress ...] | --rollup [<label>=]<summary.json> [--rollup ...]) [--transcript <path>] [--since <iso>] [--markdown]';

/** Host IO for {@link runRunSummaryCli}; the CLI passes its output seam and environment. */
export interface RunSummaryCliIo {
    env: Record<string, string | undefined>;
    /** stdout text, newline-terminated. */
    write: (s: string) => void;
    /** stderr text, newline-terminated. */
    writeErr: (s: string) => void;
    /** Claude Code projects root override (test hook). */
    projectsRoot?: string;
    /** Where this run's check receipt is read from (default: process cwd). */
    cwd?: string;
}

/** Run `spur workflow summary` (measured summary or `--rollup`), returning the exit code. */
export function runRunSummaryCli(argv: string[], io: RunSummaryCliIo): number {
    const { env, write, writeErr, projectsRoot } = io;
    let transcript: string | undefined;
    let since: string | undefined;
    let markdown = false;
    const progressArgs: string[] = [];
    const rollupArgs: string[] = [];
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--transcript' && argv[i + 1]) transcript = argv[++i];
        else if (arg === '--progress' && argv[i + 1]) progressArgs.push(argv[++i] as string);
        else if (arg === '--rollup' && argv[i + 1]) rollupArgs.push(argv[++i] as string);
        else if (arg === '--since' && argv[i + 1]) since = argv[++i];
        else if (arg === '--markdown') markdown = true;
        else if (arg === '--spur-bin' && argv[i + 1])
            i++; // 0482 R2: accepted, unused (no spur calls)
        else {
            writeErr(`${RUN_SUMMARY_USAGE}\n`);
            return 2;
        }
    }
    // 1146 AC5: --rollup is a different mode — it reads close-written summary files and never
    // re-measures, so combining it with a measurement source is a usage error.
    if (rollupArgs.length > 0 && (progressArgs.length > 0 || since !== undefined || transcript !== undefined)) {
        writeErr(`${RUN_SUMMARY_USAGE}\n`);
        return 2;
    }
    if (rollupArgs.length > 0) {
        try {
            const inputs: RollupInput[] = rollupArgs.map((arg) => {
                const eq = arg.indexOf('=');
                const [label, file] = eq > 0 ? [arg.slice(0, eq), arg.slice(eq + 1)] : [undefined, arg];
                const summary = JSON.parse(readFileSync(file as string, 'utf8')) as RollupInput['summary'];
                return { label: label ?? summary.runId ?? (file as string), summary };
            });
            write(`${renderRollupMarkdown(inputs)}\n`);
            return 0;
        } catch (error) {
            writeErr(`spur workflow summary: ${(error as Error).message}\n`);
            return 2;
        }
    }
    if (!progressArgs.length) {
        writeErr(`${RUN_SUMMARY_USAGE}\n`);
        return 2;
    }
    const resolved = resolveTranscript(env, projectsRoot, transcript);
    if (!resolved.ok && transcript !== undefined) {
        const out = markdown
            ? `Execution summary: n/a (${resolved.reason})`
            : JSON.stringify({ available: false, reason: resolved.reason });
        write(`${out}\n`);
        return 0;
    }
    try {
        const inputs = progressArgs.map((arg) => {
            const eq = arg.indexOf('=');
            const [label, file] = eq > 0 ? [arg.slice(0, eq), arg.slice(eq + 1)] : [undefined, arg];
            return { label, progress: JSON.parse(readFileSync(file, 'utf8')) as Progress };
        });
        const { rows, skippedLines } = parseTranscriptRows(
            resolved.ok ? readFileSync(resolved.path, 'utf8').split('\n') : [],
        );
        const summary = buildRunSummary(rows, inputs, { since, skippedLines });
        if (resolved.ok) summary.transcript = resolved.path;
        summary.gate = gateFromReceipt(io.cwd ?? process.cwd(), inputs[0]?.progress.runId ?? '');
        write(`${markdown ? renderSummaryMarkdown(summary) : JSON.stringify(summary)}\n`);
        return 0;
    } catch (error) {
        writeErr(`spur workflow summary: ${(error as Error).message}\n`);
        return 2;
    }
}
