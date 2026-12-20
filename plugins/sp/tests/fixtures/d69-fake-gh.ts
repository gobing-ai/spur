/**
 * Offline fake `gh` transport for the D69 fixgha baseline (task 1646).
 *
 * Reads a JSON scenario from `D69_GH_SCENARIO`, appends every invocation's argv to
 * `D69_GH_LOG` (one JSON object per line), and answers the exact `gh` subcommands the legacy
 * `plugins/sp/commands/dev-fixgha.md` procedure issues. No network, no credentials, no real
 * GitHub call is ever made.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { getEnvVar } from '../../lib/env';

interface RunRow {
    attempt: number;
    conclusion: string;
    databaseId: number;
    event: string;
    headBranch: string;
    headSha: string;
    status: string;
    url: string;
    workflowDatabaseId: number;
    workflowName: string;
    [key: string]: unknown;
}

const scenarioPath = getEnvVar('D69_GH_SCENARIO') ?? '';
const logPath = getEnvVar('D69_GH_LOG') ?? '';
const scenario = JSON.parse(readFileSync(scenarioPath, 'utf8')) as Record<string, unknown>;
const runsList = (scenario.runsList ?? []) as RunRow[];
const logFailed = (scenario.logFailed ?? {}) as Record<string, string>;
const runViews = (scenario.runViews ?? {}) as Record<string, Record<string, unknown> | undefined>;
const watchStatus = (scenario.watch ?? {}) as Record<string, { exitCode?: number; finalStatus?: string } | undefined>;
const prChecks = (scenario.prChecks ?? []) as Record<string, unknown>[];
const prView = (scenario.prView ?? {}) as Record<string, unknown>;
const repo = (scenario.repo ?? 'acme/demo') as string;
const args = process.argv.slice(2);

if (logPath) appendFileSync(logPath, `${JSON.stringify({ argv: args })}\n`);

function out(data: unknown): void {
    process.stdout.write(typeof data === 'string' ? data : `${JSON.stringify(data)}\n`);
}

function flagValue(name: string): string | undefined {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
}

function project(row: Record<string, unknown>, fields: string[]): Record<string, unknown> {
    const picked: Record<string, unknown> = {};
    for (const field of fields) picked[field] = row[field];
    return picked;
}

function jsonFields(): string[] {
    const raw = flagValue('--json') ?? '';
    return raw
        .split(',')
        .map((field) => field.trim())
        .filter(Boolean);
}

const sub = `${args[0] ?? ''} ${args[1] ?? ''}`.trim();

if (args.includes('--version')) {
    out('gh version 2.106.1 (d69-fake-gh)');
    process.exit(0);
}

if (sub === 'auth status') {
    if (scenario.authOk === false) {
        process.stderr.write('You are not logged into any GitHub hosts.\n');
        process.exit(1);
    }
    out('Logged in to github.com as fixture-user\n');
    process.exit(0);
}

if (sub === 'repo view') {
    out(jsonFields().length > 0 ? project({ nameWithOwner: repo }, jsonFields()) : `${repo}\n`);
    process.exit(0);
}

if (sub === 'run list') {
    let rows = runsList;
    const commit = flagValue('--commit');
    if (commit && !scenario.commitFilterBypassed) rows = rows.filter((row) => row.headSha === commit);
    const branch = flagValue('--branch');
    if (branch && !scenario.branchFilterBypassed) rows = rows.filter((row) => row.headBranch === branch);
    const workflow = flagValue('--workflow');
    if (workflow) {
        rows = rows.filter((row) => row.workflowName === workflow || String(row.workflowDatabaseId) === workflow);
    }
    const limit = Number(flagValue('--limit') ?? 30);
    rows = rows.slice(0, Number.isFinite(limit) ? limit : 30);
    const fields = jsonFields();
    out(fields.length > 0 ? rows.map((row) => project(row, fields)) : rows);
    process.exit(0);
}

if (args[0] === 'run' && args[1] === 'view') {
    const id = args[2] ?? '';
    if (args.includes('--log-failed')) {
        out(logFailed[id] ?? '');
        process.exit(0);
    }
    if (scenario.viewMissing && (scenario.viewMissing as Record<string, boolean>)[id]) {
        process.stderr.write(`run ${id} not found\n`);
        process.exit(1);
    }
    const view = runViews[id] ?? null;
    if (!view) {
        process.stderr.write(`run ${id} not found\n`);
        process.exit(1);
    }
    const fields = jsonFields();
    out(fields.length > 0 ? project(view, fields) : view);
    process.exit(0);
}

if (sub === 'run rerun') {
    out('Requested rerun of run\n');
    process.exit((scenario.rerunExit as number | undefined) ?? 0);
}

if (sub === 'run watch') {
    const id = args[2] ?? '';
    const watch = watchStatus[id] ?? { exitCode: 0, finalStatus: 'completed' };
    out(`run ${id} ${watch.finalStatus ?? 'completed'}\n`);
    process.exit(watch.exitCode ?? 0);
}

if (sub === 'pr checks') {
    const fields = jsonFields();
    out(fields.length > 0 ? prChecks.map((row) => project(row, fields)) : prChecks);
    process.exit(0);
}

if (sub === 'pr view') {
    const fields = jsonFields();
    out(fields.length > 0 ? project(prView, fields) : prView);
    process.exit(0);
}

process.stderr.write(`fake gh: unhandled invocation ${args.join(' ')}\n`);
process.exit(1);
