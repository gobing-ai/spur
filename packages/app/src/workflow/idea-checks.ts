import type { FileSystem, ProcessExecutor } from '@gobing-ai/ts-runtime';
import {
    checkFollowupLedger,
    checkInventoryCoverage,
    type FollowupLedgerResult,
    type FollowupLedgerRow,
    findUncoveredInput,
} from '../services/feature-inventory';

/** Run-scoped artifact paths the idea checks read. */
export interface IdeaCheckPaths {
    /** Operator's verbatim ask, persisted by the pipeline start state. */
    input: string;
    /** Idea-evaluation report carrying the requirement inventory. */
    report: string;
    /** Follow-up ledger written by feature-create. */
    ledger: string;
}

/** How to launch the Spur CLI that owns the feature corpus. */
export interface IdeaCheckCli {
    /** Executable name or path. */
    command: string;
    /** Arguments that precede every Spur noun. */
    leadingArgs: readonly string[];
    /** Project root the CLI runs in. */
    cwd: string;
    /** Process seam. */
    executor: ProcessExecutor;
}

/** Outcome of the follow-up check: any problem means the run must not move on. */
export interface IdeaFollowupCheck {
    /** One line per missing, unresolvable or skeleton follow-up. */
    problems: string[];
    /** Rows that file one follow-up item. */
    filed: FollowupLedgerResult['filed'];
    /** Items the operator ruled out, with the reason. */
    excluded: FollowupLedgerResult['excluded'];
    /** Set when the run has no evaluation report, so there was no inventory to check against. */
    skipLine?: string;
}

/** Why an idea run may not leave discovery: input statements its evaluation report does not carry. */
export async function checkIdeaInput(fs: FileSystem, paths: IdeaCheckPaths): Promise<string[]> {
    const input = (await fs.exists(paths.input)) ? await fs.readFile(paths.input) : '';
    const report = (await fs.exists(paths.report)) ? await fs.readFile(paths.report) : '';
    // Against an empty AC this reports each item as uncovered; only "there are no items" matters here.
    const empty = checkInventoryCoverage(report, '').filter((f) => f.message.startsWith('inventory report has no'));
    return [
        ...empty.map((f) => f.message),
        ...findUncoveredInput(input, report).map((text) => `not in the report: ${text}`),
    ];
}

/**
 * Ledger rows must match the documented array shape feature-create writes:
 * `[{item: "I<n>", disposition: "filed"|"existing", featureId, title}]`.
 * Returns null for anything else (1434 R3 fail closed).
 */
function parseFollowupLedgerRows(raw: string): FollowupLedgerRow[] | null {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!Array.isArray(parsed)) return null;
    const rows: FollowupLedgerRow[] = [];
    for (const row of parsed) {
        if (typeof row !== 'object' || row === null) return null;
        const r = row as Record<string, unknown>;
        if (typeof r.item !== 'string' || !/^I\d+$/.test(r.item)) return null;
        if (r.disposition !== 'filed' && r.disposition !== 'existing') return null;
        if (typeof r.featureId !== 'string' || r.featureId === '') return null;
        if (typeof r.title !== 'string') return null;
        rows.push({ item: r.item, disposition: r.disposition, featureId: r.featureId, title: r.title });
    }
    return rows;
}

/** Run one `spur feature` verb and parse its JSON; null when it is not JSON or could not run. */
async function featureJson(cli: IdeaCheckCli, args: string[]): Promise<{ exitCode: number | null; json: unknown }> {
    const res = await cli.executor.run({
        command: cli.command,
        args: [...cli.leadingArgs, 'feature', ...args, '--json'],
        cwd: cli.cwd,
        forceBuffered: true,
        rejectOnError: false,
    });
    try {
        return { exitCode: res.exitCode, json: JSON.parse(res.stdout) };
    } catch {
        return { exitCode: res.exitCode, json: null };
    }
}

/** Why a feature this run filed is not solid enough to plan; empty when it is. */
async function skeletonProblems(cli: IdeaCheckCli, id: string): Promise<string[]> {
    const { exitCode, json } = await featureJson(cli, ['check', id, '--as', 'active']);
    if (exitCode === 0) return [];
    const result = (Array.isArray(json) ? json[0] : json) as { findings?: unknown } | null | undefined;
    const findings = Array.isArray(result?.findings) ? result.findings : [];
    const errors = findings.filter((f) => f?.severity === 'error').map((f) => `${id}: ${f.message}`);
    return errors.length > 0 ? errors : [`${id}: feature check failed without a readable finding`];
}

/**
 * Follow-up check shared by feature-create (where a problem is retried) and the handoff (where it
 * fails the run): every follow-up item is filed once, each named feature resolves, and each feature
 * this run filed is ready to plan rather than a skeleton. `existing` features predate the run, so
 * only their identity is checked.
 */
export async function checkIdeaFollowups(
    fs: FileSystem,
    paths: IdeaCheckPaths,
    cli: IdeaCheckCli,
): Promise<IdeaFollowupCheck> {
    let rows: FollowupLedgerRow[] | undefined;
    if (await fs.exists(paths.ledger)) {
        const parsed = parseFollowupLedgerRows(await fs.readFile(paths.ledger));
        if (parsed === null) {
            return {
                problems: [
                    'Malformed follow-up ledger: expected a JSON array of ' +
                        '{item: "I<n>", disposition: "filed"|"existing", featureId, title}',
                ],
                filed: [],
                excluded: [],
            };
        }
        rows = parsed;
    }
    if (!(await fs.exists(paths.report))) {
        // Pre-I15 runs have no eval report contract to enforce (1434 R4): record the skip.
        return {
            problems: [],
            filed: (rows ?? []).map((r) => ({ ...r })),
            excluded: [],
            skipLine: 'Follow-up ledger check: skipped — this run has no idea-eval report.',
        };
    }
    const resolvable = new Set<string>();
    for (const id of new Set((rows ?? []).map((r) => r.featureId))) {
        const { exitCode, json } = await featureJson(cli, ['show', id]);
        // Help text or other output without the id does not prove feature identity.
        if (exitCode === 0 && (json as { id?: unknown } | null)?.id === id) resolvable.add(id);
    }
    const ledger = checkFollowupLedger(await fs.readFile(paths.report), rows, resolvable);
    const problems = ledger.findings.map((f) => f.message);
    for (const id of new Set(ledger.filed.filter((f) => f.disposition === 'filed').map((f) => f.featureId))) {
        problems.push(...(await skeletonProblems(cli, id)));
    }
    return { problems, filed: ledger.filed, excluded: ledger.excluded };
}
