import { isAbsolute, join, resolve } from 'node:path';
import {
    atomicWriteFile,
    createNodeFileSystem,
    type FileSystem,
    type ProcessExecutor,
    parseYamlObject,
} from '@gobing-ai/ts-runtime';
import { z } from 'zod';
import { configuredSecretValues, redactAndBound } from '../observability/agent-execution';
import { resolveRunArtifactPath } from '../workflow/actions/run-path';
import { commitGuardCheck, commitGuardStage, commitGuardStart } from '../workflow/commit-guard';
import { canonicalJson, sha256 } from '../workflow/improvement/contract';
import { createGitAlternateTree } from '../workflow/proof-input-fingerprint';
import { runStandaloneGate } from './standalone-gate';

const rowSchema = z.object({
    databaseId: z.number().int().positive(),
    workflowDatabaseId: z.number().int().positive(),
    workflowName: z.string().min(1),
    attempt: z.number().int().positive(),
    headSha: z.string().regex(/^[a-f0-9]{40,64}$/),
    headBranch: z.string().min(1),
    event: z.string().min(1),
    status: z.string(),
    conclusion: z.string().nullable(),
    url: z.string().url(),
});
type RunRow = z.infer<typeof rowSchema>;
const candidateSchema = z.strictObject({
    classification: z.enum(['code', 'workflow', 'environment', 'transient', 'external']),
    reason: z.string().min(1).max(2000),
    edits: z.array(z.strictObject({ path: z.string(), afterContent: z.string().max(1000000) })).max(30),
});
const jobSchema = z.object({
    databaseId: z.number().int().positive(),
    name: z.string().min(1),
    status: z.string(),
    conclusion: z.string().nullable(),
});
const runWithJobsSchema = rowSchema.extend({ jobs: z.array(jobSchema) });
const workflowSchema = z.object({
    id: z.number().int().positive(),
    name: z.string(),
    path: z.string(),
    state: z.string(),
});
const failure = new Set(['failure', 'startup_failure', 'timed_out']);
const OPERATIONS = ['discover', 'repair', 'gate', 'commit', 'push', 'observe', 'report'] as const;
/** Deterministic CI workflow operation names. */
export type FixghaOperation = (typeof OPERATIONS)[number];
type Outcome = 'done' | 'blocked' | 'failed' | 'local-only';
type Route = 'diagnose' | 'gate' | 'commit' | 'push' | 'observe' | 'report' | Outcome;
const key = (row: RunRow): string => `${row.workflowDatabaseId}:${row.event}:${row.headBranch}`;
const successful = (row: RunRow): boolean => row.status === 'completed' && row.conclusion === 'success';
interface Ledger {
    repo: string;
    branch: string;
    base: string;
    remote: string;
    remoteName?: string;
    remoteBefore: string;
    command: string;
    noPush: boolean;
    remoteAuthorized: boolean;
    workflowEditsAuthorized: boolean;
    maxRetry: number;
    expected: RunRow[];
    selected: RunRow[];
    attempt: number;
    gateTree?: string;
    changed: string[];
    committed?: string;
    pushed?: string;
    rerun?: { id: number; attempt: number };
    intent?: string;
    outcome?: Outcome;
    reason?: string;
    observed?: RunRow[];
    classification?: z.infer<typeof candidateSchema>['classification'];
    diagnosis?: string;
    commits?: { sha: string; tree: string; paths: string[]; addressedRuns: number[] }[];
    lastTree?: string;
    checks?: Record<string, string[]>;
    context?: string;
    priorHead?: string;
    intentTree?: string;
    plan?: { path: string; before: string; after: string }[];
    reconciliation?: Record<string, unknown>;
    staticLog?: string;
}

function requireProof(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error(message);
}
function latest(rows: RunRow[]): RunRow[] {
    const found = new Map<string, RunRow>();
    for (const row of rows) {
        const previous = found.get(key(row));
        if (
            !previous ||
            row.databaseId > previous.databaseId ||
            (row.databaseId === previous.databaseId && row.attempt > previous.attempt)
        )
            found.set(key(row), row);
    }
    return [...found.values()];
}

/** Host-owned, persisted CI repair operations. All external commands use pinned argv and bounded execution. */
export class FixghaRun {
    private readonly fs: FileSystem;
    private ledger!: Ledger;
    private readonly prefix: string;
    constructor(
        private readonly cwd: string,
        private readonly runId: string,
        private readonly vars: Record<string, string>,
        private readonly executor: ProcessExecutor,
        private readonly env: Record<string, string>,
    ) {
        this.fs = createNodeFileSystem(cwd);
        this.cwd = this.fs.realPath?.(cwd) ?? cwd;
        this.prefix = `.spur/run/${runId}-fixgha-`;
    }
    private async path(suffix: string): Promise<string> {
        return resolveRunArtifactPath(this.fs, this.cwd, this.prefix + suffix);
    }
    private async write(suffix: string, value: unknown): Promise<void> {
        const path = await this.path(suffix);
        await atomicWriteFile(path, typeof value === 'string' ? value : JSON.stringify(value, null, 2), this.fs);
    }
    private async read(suffix: string): Promise<unknown> {
        return JSON.parse(await this.fs.readFile(await this.path(suffix)));
    }
    /** Bind the persisted ledger to the trusted workflow variables at each boundary. */
    async digest(): Promise<string> {
        return sha256(canonicalJson(await this.read('scope.json')));
    }
    private async save(): Promise<void> {
        await this.write('scope.json', this.ledger);
    }
    private async call(command: string, args: string[], timeoutMs = 30000, accepted = [0]): Promise<string> {
        const result = await this.executor.run({
            command,
            args,
            cwd: this.cwd,
            env: this.env,
            timeout: timeoutMs,
            forceBuffered: true,
            maxOutput: 2000000,
            rejectOnError: false,
        });
        requireProof(
            result.exitCode !== null &&
                accepted.includes(result.exitCode) &&
                (result.outcome === undefined || result.outcome === 'exit'),
            `${command} ${args[0]} failed or timed out`,
        );
        return result.stdout.trim();
    }
    private git(...args: string[]): Promise<string> {
        return this.call('git', args);
    }
    private gh(...args: string[]): Promise<string> {
        return this.call(
            'gh',
            [...args, '-R', this.ledger.repo],
            30000,
            args[0] === 'pr' && args[1] === 'checks' ? [0, 1, 8] : [0],
        );
    }
    private async tree(): Promise<string> {
        return createGitAlternateTree(this.cwd, [], this.executor);
    }
    private async clean(): Promise<boolean> {
        return (await this.git('status', '--porcelain=v1', '-z')) === '';
    }
    private async head(): Promise<string> {
        return this.git('rev-parse', 'HEAD');
    }
    private async identity(): Promise<void> {
        requireProof((await this.git('branch', '--show-current')) === this.ledger.branch, 'branch drift');
        requireProof(
            (await this.git('remote', 'get-url', '--push', this.ledger.remoteName ?? 'origin')) === this.ledger.remote,
            'remote drift',
        );
    }
    private async remoteHead(): Promise<string> {
        const out = await this.git('ls-remote', '--exit-code', this.ledger.remote, `refs/heads/${this.ledger.branch}`);
        const [sha, ref] = out.split('\t');
        requireProof(
            ref === `refs/heads/${this.ledger.branch}` && sha !== undefined && /^[a-f0-9]{40,64}$/.test(sha),
            'remote ref unresolved',
        );
        return sha;
    }
    private async list(sha?: string): Promise<RunRow[]> {
        const rows = z
            .array(rowSchema)
            .parse(
                JSON.parse(
                    await this.gh(
                        'run',
                        'list',
                        '--branch',
                        this.ledger.branch,
                        '--limit',
                        '2000',
                        '--json',
                        'databaseId,workflowDatabaseId,workflowName,attempt,headSha,headBranch,event,status,conclusion,url',
                        ...(sha ? ['--commit', sha] : []),
                    ),
                ),
            );
        requireProof(rows.length < 2000, 'run inventory truncated');
        requireProof(
            rows.every(
                (r) =>
                    r.headBranch === this.ledger.branch &&
                    r.url ===
                        `https://${this.ledger.repo}/actions/runs/${r.databaseId}`.replace(
                            'github.com/github.com/',
                            'github.com/',
                        ),
            ),
            'foreign run identity',
        );
        return rows;
    }
    private async runDetail(row: RunRow) {
        const detail = runWithJobsSchema.parse(
            JSON.parse(
                await this.gh(
                    'run',
                    'view',
                    String(row.databaseId),
                    '--json',
                    'databaseId,workflowDatabaseId,workflowName,attempt,headSha,headBranch,event,status,conclusion,url,jobs',
                ),
            ),
        );
        requireProof(
            detail.databaseId === row.databaseId &&
                detail.attempt === row.attempt &&
                detail.headSha === row.headSha &&
                key(detail) === key(row) &&
                detail.url === row.url,
            'run detail identity drift',
        );
        return detail;
    }
    private async finish(outcome: Outcome, reason: string): Promise<Route> {
        this.ledger.outcome = outcome;
        this.ledger.reason = reason;
        await this.save();
        return 'report';
    }
    private async diagnose(): Promise<Route> {
        const logs = [];
        for (const row of this.ledger.selected)
            logs.push({
                run: row,
                log: redactAndBound(
                    await this.gh(
                        'run',
                        'view',
                        String(row.databaseId),
                        '--attempt',
                        String(row.attempt),
                        '--log-failed',
                    ),
                    configuredSecretValues(this.env),
                    12000,
                ),
            });
        await this.write('diagnostic.json', {
            scope: this.ledger.selected,
            logs,
            remaining: this.ledger.maxRetry - this.ledger.attempt,
            localGate: this.ledger.command,
            context: this.ledger.context,
            staticLog: this.ledger.staticLog,
        });
        return 'diagnose';
    }
    private async discover(): Promise<Route> {
        if (await this.fs.exists(await this.path('scope.json'))) {
            this.ledger = (await this.read('scope.json')) as Ledger;
            return this.finish('blocked', 'run already initialized; reconcile prior intent');
        }
        const branch = await this.git('branch', '--show-current');
        const base = await this.head();
        requireProof(branch && (await this.clean()), 'detached or dirty tree');
        requireProof(
            (await this.git('rev-parse', '--show-toplevel')) === this.fs.realPath?.(this.cwd),
            'run from repository root',
        );
        const maxRetry = Number(this.vars.maxRetry ?? '3');
        requireProof(Number.isSafeInteger(maxRetry) && maxRetry >= 0, 'invalid maxRetry');
        await this.call('gh', ['auth', 'status']);
        const repo = z
            .object({ nameWithOwner: z.string().regex(/^[\w.-]+\/[\w.-]+$/), url: z.string().url() })
            .parse(JSON.parse(await this.call('gh', ['repo', 'view', '--json', 'nameWithOwner,url'])));
        const url = new URL(repo.url);
        requireProof(
            url.protocol === 'https:' && url.pathname === `/${repo.nameWithOwner}` && !url.username && !url.password,
            'invalid repository identity',
        );
        const noPush = this.vars.noPush === 'true';
        let remoteName = await this.call('git', ['config', '--get', `branch.${branch}.remote`], 30000, [0, 1]);
        if (!remoteName && noPush) {
            const remotes = (await this.git('remote')).split('\n').filter(Boolean);
            requireProof(remotes.length === 1, 'ambiguous repository remote');
            remoteName = remotes[0] ?? '';
        }
        requireProof(
            remoteName &&
                !remoteName.startsWith('-') &&
                (noPush || (await this.git('config', '--get', `branch.${branch}.merge`)) === `refs/heads/${branch}`),
            'unresolved or mismatched upstream ref',
        );
        const remote = await this.git('remote', 'get-url', '--push', remoteName);
        requireProof(
            isAbsolute(remote) ||
                [
                    repo.url,
                    `${repo.url}.git`,
                    `git@${url.host}:${repo.nameWithOwner}.git`,
                    `ssh://git@${url.host}/${repo.nameWithOwner}.git`,
                ].includes(remote),
            'push remote does not match selected repository',
        );
        this.ledger = {
            repo: `${url.host}/${repo.nameWithOwner}`,
            branch,
            base,
            remote,
            remoteName,
            remoteBefore: '',
            command: this.vars.validationCommand ?? '',
            noPush,
            remoteAuthorized: this.vars.remoteAuthorized === 'true',
            workflowEditsAuthorized: this.vars.workflowEditsAuthorized === 'true',
            maxRetry,
            expected: [],
            selected: [],
            attempt: 0,
            changed: [],
            context: this.vars.context ?? '',
        };
        await this.save();
        requireProof(commitGuardStart(this.runId, { cwd: this.cwd }).exitCode === 0, 'commit guard start failed');
        if (!noPush) {
            requireProof(this.ledger.remoteAuthorized, 'remote mutation not authorized');
            this.ledger.remoteBefore = await this.remoteHead();
            requireProof(this.ledger.remoteBefore === base, 'remote diverged or unpublished branch');
        }
        const rows = latest(await this.list());
        const workflows = z
            .array(workflowSchema)
            .parse(
                JSON.parse(
                    await this.gh('workflow', 'list', '--all', '--limit', '100', '--json', 'id,name,path,state'),
                ),
            );
        requireProof(workflows.length > 0 && workflows.length < 100, 'workflow inventory unavailable or truncated');
        const context = (this.vars.context ?? '').trim();
        let selected = rows;
        if (!context) {
            requireProof(
                workflows
                    .filter((w) => w.state === 'active')
                    .every((w) => rows.some((r) => r.workflowDatabaseId === w.id)),
                'active workflow missing from expected inventory',
            );
        } else {
            const pr = /^(?:#|PR\s+|https:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/)(\d+)$/i.exec(context)?.[1];
            if (pr) {
                const info = z
                    .object({
                        headRefOid: z.string(),
                        headRefName: z.string(),
                        isCrossRepository: z.boolean(),
                        headRepository: z.object({ nameWithOwner: z.string() }),
                        url: z.string(),
                    })
                    .parse(
                        JSON.parse(
                            await this.gh(
                                'pr',
                                'view',
                                pr,
                                '--json',
                                'headRefOid,headRefName,isCrossRepository,headRepository,url',
                            ),
                        ),
                    );
                requireProof(
                    !info.isCrossRepository &&
                        info.headRefOid === base &&
                        info.headRefName === branch &&
                        info.headRepository.nameWithOwner === repo.nameWithOwner &&
                        info.url === `https://${this.ledger.repo}/pull/${pr}` &&
                        (!context.startsWith('https:') || context === info.url),
                    'PR fork, ref or SHA ambiguity',
                );
                const checks = z
                    .array(z.object({ name: z.string(), link: z.string(), state: z.string(), workflow: z.string() }))
                    .parse(JSON.parse(await this.gh('pr', 'checks', pr, '--json', 'name,state,link,workflow')));
                requireProof(checks.length > 0, 'PR checks missing');
                this.ledger.checks = {};
                selected = [];
                for (const check of checks) {
                    const match = /\/actions\/runs\/(\d+)\/job\/(\d+)$/.exec(check.link);
                    const row = rows.find(
                        (r) =>
                            String(r.databaseId) === match?.[1] &&
                            r.headSha === base &&
                            r.event === 'pull_request' &&
                            check.link.startsWith(`${r.url}/job/`),
                    );
                    requireProof(row && match, 'PR check cannot bind to current run');
                    const detail = await this.runDetail(row);
                    const job = detail.jobs.find((j) => String(j.databaseId) === match[2] && j.name === check.name);
                    requireProof(
                        job && detail.jobs.filter((j) => j.name === job.name).length === 1,
                        'PR check identity ambiguous',
                    );
                    const names = this.ledger.checks[key(row)] ?? [];
                    this.ledger.checks[key(row)] = names;
                    if (!names.includes(job.name)) names.push(job.name);
                    if (!selected.includes(row)) selected.push(row);
                }
            } else {
                const id = /^(?:https:\/\/[^/]+\/[^/]+\/[^/]+\/actions\/runs\/)?(\d+)$/.exec(context)?.[1];
                const workflowMatches = workflows.filter(
                    (w) => w.name === context || w.path === context || w.path.split('/').at(-1) === context,
                );
                selected = rows.filter((r) =>
                    id
                        ? String(r.databaseId) === id && (!context.startsWith('https:') || r.url === context)
                        : workflowMatches.some((w) => w.id === r.workflowDatabaseId),
                );
                if (!id && workflowMatches.length === 0) {
                    if (context === branch) selected = rows;
                    else {
                        const candidates = rows.filter((r) => failure.has(r.conclusion ?? ''));
                        selected = [];
                        this.ledger.checks = {};
                        for (const row of candidates) {
                            const detail = await this.runDetail(row);
                            const jobs = detail.jobs.filter((j) => j.name === context);
                            if (jobs.length === 1) {
                                selected.push(row);
                                this.ledger.checks[key(row)] = [context];
                            }
                        }
                        if (selected.length === 0 && candidates.length === 1 && !context.includes('://'))
                            selected = candidates;
                        requireProof(selected.length === 1, 'ambiguous or unresolved context');
                    }
                } else
                    requireProof(
                        id ? selected.length === 1 : workflowMatches.length === 1 && selected.length > 0,
                        'ambiguous or unresolved context',
                    );
            }
        }
        requireProof(
            selected.every((r) => workflows.some((w) => w.id === r.workflowDatabaseId && w.state === 'active')),
            'disabled or unknown workflow',
        );
        requireProof(
            selected.length > 0 && selected.every((r) => r.headSha === base),
            'missing or outdated expected run',
        );
        const actionlint = Bun.which('actionlint', { PATH: this.env.PATH });
        if (actionlint && (await this.fs.exists(join(this.cwd, '.github/workflows')))) {
            const result = await this.executor.run({
                command: actionlint,
                cwd: this.cwd,
                env: this.env,
                timeout: 30000,
                forceBuffered: true,
                rejectOnError: false,
                maxOutput: 2000000,
            });
            requireProof(result.exitCode === 0 || result.exitCode === 1, 'static CI check blocked');
            if (result.exitCode === 1)
                this.ledger.staticLog = redactAndBound(
                    `${result.stdout}\n${result.stderr}`,
                    configuredSecretValues(this.env),
                    12000,
                );
        }
        this.ledger.expected = selected;
        this.ledger.selected = selected.filter((r) => r.status === 'completed' && failure.has(r.conclusion ?? ''));
        await this.save();
        if (selected.every(successful) && !this.ledger.staticLog && (await this.checksGreen(selected)))
            return this.finish('done', 'all frozen workflows successful');
        requireProof(
            (this.ledger.selected.length > 0 || this.ledger.staticLog) &&
                selected.every((r) => successful(r) || this.ledger.selected.includes(r)),
            'unresolved expected checks',
        );
        if (maxRetry === 0) return this.finish('failed', 'retry cap exhausted');
        return this.diagnose();
    }
    private async repair(): Promise<Route> {
        await this.identity();
        requireProof((await this.head()) === (this.ledger.committed ?? this.ledger.base), 'HEAD changed');
        requireProof(!this.ledger.intent, 'unreconciled mutation');
        const candidate = candidateSchema.parse(await this.read('candidate.json'));
        await this.fs.deleteFile(await this.path('candidate.json'));
        this.ledger.classification = candidate.classification;
        this.ledger.diagnosis = redactAndBound(candidate.reason, configuredSecretValues(this.env), 2000);
        if (candidate.classification === 'external') return this.finish('blocked', 'external failure');
        requireProof(this.ledger.attempt < this.ledger.maxRetry, 'retry cap exhausted');
        this.ledger.attempt++;
        await this.write(`attempt-${this.ledger.attempt}-proposal.json`, {
            classification: candidate.classification,
            reason: this.ledger.diagnosis,
            paths: candidate.edits.map((e) => e.path),
            digests: candidate.edits.map((e) => sha256(e.afterContent)),
        });
        if (candidate.classification === 'transient') {
            if (this.ledger.noPush) return this.finish('local-only', 'transient rerun suppressed by no-push');
            requireProof(
                candidate.edits.length === 0 &&
                    this.ledger.selected.length === 1 &&
                    !this.ledger.rerun &&
                    this.ledger.remoteAuthorized &&
                    (await this.clean()),
                'rerun not authorized or ambiguous',
            );
            const row = this.ledger.selected[0];
            requireProof(row, 'missing rerun target');
            const current = (await this.list(row.headSha)).find((r) => r.databaseId === row.databaseId);
            requireProof(
                current &&
                    current.attempt === row.attempt &&
                    current.headSha === row.headSha &&
                    failure.has(current.conclusion ?? '') &&
                    current.status === 'completed' &&
                    (await this.remoteHead()) === row.headSha,
                'rerun identity drift',
            );
            this.ledger.intent = 'rerun';
            this.ledger.rerun = { id: row.databaseId, attempt: row.attempt };
            this.ledger.pushed = row.headSha;
            await this.save();
            await this.gh('run', 'rerun', String(row.databaseId), '--failed');
            await this.write(`attempt-${this.ledger.attempt}-rerun-receipt.json`, {
                runId: row.databaseId,
                beforeAttempt: row.attempt,
                sha: row.headSha,
                status: 'submitted',
            });
            this.ledger.intent = undefined;
            await this.save();
            return 'observe';
        }
        requireProof(candidate.edits.length > 0, 'empty repair');
        requireProof((await this.git('diff', '--cached', '--name-only')) === '', 'foreign index drift');
        const before = await this.tree();
        requireProof(!this.ledger.lastTree || this.ledger.lastTree === before, 'working tree drift');
        if (!this.ledger.lastTree) requireProof(await this.clean(), 'foreign working tree edit');
        const paths = candidate.edits.map((e) => e.path);
        requireProof(new Set(paths).size === paths.length, 'duplicate edit');
        for (const edit of candidate.edits) {
            const path = edit.path;
            const absolute = resolve(this.cwd, path);
            const stat = await this.fs.stat(absolute);
            requireProof(
                !isAbsolute(path) &&
                    !path.split(/[\\/]/).some((s) => s === '..' || s === '.') &&
                    !/(^|\/)(\.git|\.spur|\.env[^/]*|[^/]*(?:secret|credential|\.pem|\.key)[^/]*)($|\/)/i.test(path) &&
                    !/(^|\/)(tests?|__tests__)(\/|$)|\.(test|spec)\.[^/]+$/i.test(path) &&
                    (!path.startsWith('.github/workflows/') || this.ledger.workflowEditsAuthorized),
                'unauthorized edit path',
            );
            requireProof(
                stat?.isFile() &&
                    this.fs.realPath?.(absolute) === absolute &&
                    !edit.afterContent.includes('\0') &&
                    (await this.git('ls-files', '--error-unmatch', '--', path)) === path,
                'unsafe or untracked edit target',
            );
            if (path.startsWith('.github/workflows/')) {
                const before = parseYamlObject(await this.fs.readFile(absolute));
                const after = parseYamlObject(edit.afterContent);
                const workflow = z.object({
                    jobs: z.record(
                        z.string(),
                        z
                            .object({
                                steps: z
                                    .array(
                                        z
                                            .object({
                                                id: z.string().optional(),
                                                name: z.string().optional(),
                                                if: z.unknown().optional(),
                                            })
                                            .passthrough(),
                                    )
                                    .optional(),
                                if: z.unknown().optional(),
                            })
                            .passthrough(),
                    ),
                });
                const oldJobs = workflow.parse(before).jobs;
                const newJobs = workflow.parse(after).jobs;
                requireProof(
                    Object.entries(oldJobs).every(([id, job]) => {
                        const next = newJobs[id];
                        return (
                            next &&
                            canonicalJson(job.if ?? null) === canonicalJson(next.if ?? null) &&
                            (job.steps ?? []).every((step, index) => {
                                const n = next.steps?.[index];
                                return (
                                    n &&
                                    step.id === n.id &&
                                    step.name === n.name &&
                                    canonicalJson(step.if ?? null) === canonicalJson(n.if ?? null)
                                );
                            })
                        );
                    }),
                    'workflow job, step or condition removed',
                );
            }
            requireProof(
                !configuredSecretValues(this.env).some(
                    (secret) => secret.length >= 8 && edit.afterContent.includes(secret),
                ),
                'proposed content contains a configured secret',
            );
            // Markdown docs state these words as policy prose (README: "no `--no-verify`"), so they are exempt,
            // except `plugins/sp`, whose Markdown is instructions that agents execute.
            requireProof(
                (/\.mdx?$/i.test(path) && !/^plugins\/sp\//i.test(path)) ||
                    !/continue-on-error:\s*true|if:\s*false|--no-verify|--force-push|\.skip\s*\(/i.test(
                        edit.afterContent,
                    ),
                'unsafe repair content',
            );
        }
        this.ledger.plan = await Promise.all(
            candidate.edits.map(async (edit) => ({
                path: edit.path,
                before: sha256(await this.fs.readFile(join(this.cwd, edit.path))),
                after: sha256(edit.afterContent),
            })),
        );
        this.ledger.intent = 'apply';
        this.ledger.intentTree = before;
        await this.save();
        for (const edit of candidate.edits) {
            const path = join(this.cwd, edit.path);
            requireProof(
                this.fs.realPath?.(path) === path &&
                    sha256(await this.fs.readFile(path)) === this.ledger.plan.find((p) => p.path === edit.path)?.before,
                'target preimage drift',
            );
            await this.fs.writeFile(path, edit.afterContent);
        }
        const after = await this.tree();
        const changed = (await this.git('diff-tree', '-r', '--no-commit-id', '--name-only', '-z', before, after))
            .split('\0')
            .filter(Boolean);
        requireProof(after !== before && changed.every((p) => paths.includes(p)), 'no progress or collateral edit');
        await this.write(`attempt-${this.ledger.attempt}-apply-receipt.json`, {
            preTree: before,
            postTree: after,
            targets: this.ledger.plan,
            changed,
        });
        this.ledger.changed = [...new Set([...this.ledger.changed, ...changed])];
        this.ledger.lastTree = after;
        this.ledger.intent = undefined;
        await this.save();
        return 'gate';
    }
    private async gate(): Promise<Route> {
        requireProof(
            !this.ledger.intent && (await this.tree()) === this.ledger.lastTree && this.ledger.command,
            'missing or stale repair proof',
        );
        const label = `attempt-${this.ledger.attempt}-gate`;
        const before = await this.tree();
        const result = await runStandaloneGate({
            cwd: this.cwd,
            command: this.ledger.command,
            scope: '.',
            runId: this.runId,
            attempt: this.ledger.attempt,
            timeoutMs: 900000,
            processExecutor: this.executor,
            env: this.env,
            statusFile: await this.path(`${label}.status`),
            logFile: await this.path(`${label}.log`),
            findingsFile: await this.path(`${label}.findings.json`),
            exitFile: await this.path(`${label}.exit.json`),
            routeFile: await this.path(`${label}.route`),
            progressFile: await this.path('gate-progress.json'),
        });
        const logPath = await this.path(`${label}.log`);
        await atomicWriteFile(
            logPath,
            redactAndBound(await this.fs.readFile(logPath), configuredSecretValues(this.env), 200000),
            this.fs,
        );
        requireProof(
            (await this.tree()) === before &&
                (await this.git('diff', '--cached', '--name-only')) === '' &&
                (await this.head()) === (this.ledger.committed ?? this.ledger.base),
            'gate mutated workspace',
        );
        if (result.status === 'PASS') {
            this.ledger.gateTree = before;
            await this.save();
            return 'commit';
        }
        if (result.status === 'FAIL' && result.ran && this.ledger.attempt < this.ledger.maxRetry) {
            await this.write('diagnostic.json', {
                scope: this.ledger.selected,
                localFailure: redactAndBound(result.logTail, configuredSecretValues(this.env), 12000),
                remaining: this.ledger.maxRetry - this.ledger.attempt,
            });
            return 'diagnose';
        }
        return this.finish(result.status === 'BLOCKED' ? 'blocked' : 'failed', 'local gate failed or exhausted');
    }
    private async commit(): Promise<Route> {
        await this.identity();
        const before = this.ledger.committed ?? this.ledger.base;
        requireProof(
            !this.ledger.intent && (await this.head()) === before && (await this.tree()) === this.ledger.gateTree,
            'stale commit proof',
        );
        requireProof((await this.git('diff', '--cached', '--name-only')) === '', 'foreign staged changes');
        const actual = (await this.git('diff', '--name-only', '-z')).split('\0').filter(Boolean);
        requireProof(
            actual.length > 0 && actual.every((p) => this.ledger.changed.includes(p)),
            'foreign unstaged changes',
        );
        this.ledger.priorHead = before;
        this.ledger.intent = 'commit';
        await this.save();
        requireProof(
            commitGuardStage(this.runId, actual, { cwd: this.cwd }).exitCode === 0,
            'commit guard stage failed',
        );
        requireProof(commitGuardCheck(this.runId, { cwd: this.cwd }).exitCode === 0, 'commit guard check failed');
        requireProof((await this.git('write-tree')) === this.ledger.gateTree, 'staged tree differs from gate proof');
        await this.git(
            'commit',
            '-m',
            `fix(ci): repair runs ${this.ledger.selected.map((r) => r.databaseId).join(', ')}`,
        );
        const head = await this.head();
        requireProof(
            (await this.git('rev-parse', `${head}^{tree}`)) === this.ledger.gateTree &&
                (await this.git('rev-parse', `${head}^`)) === before &&
                (await this.clean()),
            'commit readback mismatch',
        );
        const committed = {
            sha: head,
            tree: this.ledger.gateTree ?? '',
            paths: actual,
            addressedRuns: this.ledger.selected.map((r) => r.databaseId),
        };
        await this.write(`attempt-${this.ledger.attempt}-commit-receipt.json`, { before, ...committed });
        this.ledger.commits = [...(this.ledger.commits ?? []), committed];
        this.ledger.committed = head;
        this.ledger.intent = undefined;
        await this.save();
        return this.ledger.noPush ? this.finish('local-only', 'verified local commit') : 'push';
    }
    private async push(): Promise<Route> {
        await this.identity();
        const sha = this.ledger.committed;
        requireProof(
            !this.ledger.intent &&
                !this.ledger.noPush &&
                this.ledger.remoteAuthorized &&
                sha &&
                (await this.head()) === sha &&
                (await this.clean()) &&
                (await this.tree()) === this.ledger.gateTree &&
                (await this.remoteHead()) === this.ledger.remoteBefore,
            'push precondition or remote drift',
        );
        this.ledger.intent = 'push';
        await this.save();
        await this.git('push', '--porcelain', this.ledger.remote, `${sha}:refs/heads/${this.ledger.branch}`);
        requireProof((await this.remoteHead()) === sha, 'push readback mismatch');
        await this.write(`attempt-${this.ledger.attempt}-push-receipt.json`, {
            repo: this.ledger.repo,
            ref: `refs/heads/${this.ledger.branch}`,
            before: this.ledger.remoteBefore,
            sha,
        });
        this.ledger.pushed = sha;
        this.ledger.remoteBefore = sha;
        this.ledger.intent = undefined;
        await this.save();
        return 'observe';
    }
    private async checksGreen(rows: RunRow[]): Promise<boolean> {
        for (const row of rows) {
            const required = this.ledger.checks?.[key(row)] ?? [];
            if (required.length === 0) continue;
            const detail = await this.runDetail(row);
            if (
                !required.every(
                    (name) =>
                        detail.jobs.filter((j) => j.name === name).length === 1 &&
                        detail.jobs.some(
                            (j) => j.name === name && j.status === 'completed' && j.conclusion === 'success',
                        ),
                )
            )
                return false;
        }
        return true;
    }
    private async observe(): Promise<Route> {
        const sha = this.ledger.pushed;
        requireProof(!this.ledger.noPush && sha && (await this.remoteHead()) === sha, 'unverified remote head');
        const timeout = Number(this.vars.observeTimeoutMs ?? '300000');
        const interval = Number(this.vars.pollIntervalMs ?? '3000');
        requireProof(
            Number.isFinite(timeout) && timeout > 0 && timeout <= 900000 && Number.isFinite(interval) && interval > 0,
            'invalid observation duration',
        );
        const deadline = performance.now() + timeout;
        do {
            const rows = latest((await this.list(sha)).filter((r) => r.headSha === sha));
            const matched = this.ledger.expected.map((e) =>
                rows.find(
                    (r) =>
                        key(r) === key(e) &&
                        (sha !== e.headSha ||
                            r.databaseId > e.databaseId ||
                            (r.databaseId === e.databaseId && r.attempt >= e.attempt)) &&
                        (!this.ledger.rerun ||
                            sha !== e.headSha ||
                            e.databaseId !== this.ledger.rerun.id ||
                            (r.databaseId === this.ledger.rerun.id && r.attempt > this.ledger.rerun.attempt)),
                ),
            );
            this.ledger.observed = matched.filter((r): r is RunRow => r !== undefined);
            await this.save();
            if (matched.every((r) => r && successful(r)) && (await this.checksGreen(this.ledger.observed))) {
                requireProof((await this.remoteHead()) === sha, 'remote head drift');
                return this.finish('done', 'all expected workflows successful at verified SHA');
            }
            if (
                matched.every((r) => r && r.status === 'completed') &&
                matched.some((r) => r && failure.has(r.conclusion ?? ''))
            ) {
                if (this.ledger.attempt >= this.ledger.maxRetry)
                    return this.finish('failed', 'remote check failed; retry cap exhausted');
                this.ledger.selected = this.ledger.observed.filter((r) => failure.has(r.conclusion ?? ''));
                this.ledger.changed = [];
                this.ledger.lastTree = undefined;
                this.ledger.gateTree = undefined;
                await this.save();
                return this.diagnose();
            }
            if (performance.now() < deadline)
                await Bun.sleep(Math.min(interval, Math.max(0, deadline - performance.now())));
        } while (performance.now() < deadline);
        return this.finish('blocked', 'missing, pending, stale or unsuccessful expected checks');
    }
    /** Dispatch a persisted operation; unexpected or uncertain effects stop with a residual report. */
    async execute(operation: FixghaOperation): Promise<Route> {
        try {
            if (operation === 'discover') return await this.discover();
            this.ledger = (await this.read('scope.json')) as Ledger;
            requireProof(
                this.vars.fixghaLedgerDigest === sha256(canonicalJson(this.ledger)),
                'ledger identity changed',
            );
            if (operation === 'report') {
                await this.write('summary.json', this.ledger);
                await this.write(
                    'report.md',
                    `# CI repair ${this.runId}\n\nOutcome: ${this.ledger.outcome ?? 'blocked'}\n\nReason: ${this.ledger.reason ?? 'unresolved'}\n\nRepository: ${this.ledger.repo}\n\nClassification: ${this.ledger.classification ?? 'none'}\n\nRoot cause: ${this.ledger.diagnosis ?? 'none'}\n\nFix paths: ${this.ledger.changed.join(', ') || 'none'}\n\nCommit: ${this.ledger.committed ?? 'none'}\n\nVerified commits: ${this.ledger.commits?.map((c) => c.sha).join(', ') || 'none'}\n\nPushed SHA: ${this.ledger.pushed ?? 'none'}\n\nExpected: ${this.ledger.expected.length}; observed: ${this.ledger.observed?.length ?? 0}\n\n| Workflow | Run | Attempt | SHA | Result |\n| --- | --- | --- | --- | --- |\n${this.ledger.expected
                        .map((expected) => {
                            const actual = this.ledger.observed?.find((r) => key(r) === key(expected));
                            return `| ${expected.workflowName.replaceAll('|', '\\|')} | ${actual?.databaseId ?? expected.databaseId} | ${actual?.attempt ?? expected.attempt} | ${actual?.headSha ?? expected.headSha} | ${actual?.conclusion ?? 'unverified'} |`;
                        })
                        .join('\n')}\n`,
                );
                return this.ledger.outcome ?? 'blocked';
            }
            requireProof(!this.ledger.outcome && !this.ledger.intent, 'run terminal or uncertain mutation');
            return await this[operation]();
        } catch (error) {
            const reason = redactAndBound(
                error instanceof Error ? error.message : String(error),
                configuredSecretValues(this.env),
                2000,
            );
            this.ledger ??= {
                repo: '',
                branch: '',
                base: '',
                remote: '',
                remoteBefore: '',
                command: '',
                noPush: true,
                remoteAuthorized: false,
                workflowEditsAuthorized: false,
                maxRetry: 0,
                expected: [],
                selected: [],
                attempt: 0,
                changed: [],
            };
            if (this.ledger.intent) {
                try {
                    this.ledger.reconciliation = {
                        intent: this.ledger.intent,
                        head: await this.head(),
                        tree: await this.tree(),
                    };
                    if (this.ledger.intent === 'push') this.ledger.reconciliation.remote = await this.remoteHead();
                    if (this.ledger.intent === 'rerun')
                        this.ledger.reconciliation.runs = await this.list(this.ledger.pushed);
                } catch {
                    this.ledger.reconciliation = { intent: this.ledger.intent, result: 'readback unavailable' };
                }
            }
            return this.finish('blocked', reason);
        }
    }
}
/** Type guard for the private workflow operation selector. */
export function isFixghaOperation(value: unknown): value is FixghaOperation {
    return OPERATIONS.some((op) => op === value);
}
