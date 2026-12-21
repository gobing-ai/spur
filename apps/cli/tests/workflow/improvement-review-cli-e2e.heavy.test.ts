import { Database } from 'bun:sqlite';
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { historyProducerExclusiveKeyFor } from '@gobing-ai/spur-app';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { createTempProject, runCli } from '../helpers';

setDefaultTimeout(120_000);
const ROOT = join(import.meta.dir, '../../../..');
const RECEIPT = join(ROOT, '.spur/run/improvement-review-cli-e2e-receipt.json');
const proofs: Array<Record<string, unknown>> = [];
const fileSystemProofs: Array<Record<string, unknown>> = [];

afterAll(async () => {
    await mkdir(join(ROOT, '.spur/run'), { recursive: true });
    if (fileSystemProofs.length)
        await writeFile(
            join(ROOT, '.spur/run/1557-file-system-race-proof.json'),
            JSON.stringify(
                { generatedAt: new Date().toISOString(), bunVersion: Bun.version, proofs: fileSystemProofs },
                null,
                2,
            ),
        );
    if (!proofs.length) return;
    await writeFile(
        RECEIPT,
        JSON.stringify(
            {
                schema: 'spur.improvement-review-e2e/v1',
                generatedAt: new Date().toISOString(),
                bunVersion: Bun.version,
                platform: process.platform,
                arch: process.arch,
                command: '(cd apps/cli && bun test tests/workflow/improvement-review-cli-e2e.heavy.test.ts)',
                cliEntry: join(ROOT, 'apps/cli/src/index.ts'),
                proofs,
            },
            null,
            2,
        ),
    );
});

interface RunResult {
    runId: string;
    status: string;
    finalState: string;
    pause?: { workItem?: { state: string } };
}

async function seed(): Promise<string> {
    const dir = await createTempProject();
    await mkdir(join(dir, 'src'), { recursive: true });
    await writeFile(join(dir, 'report.md'), '# Audit\n\nA supported stable finding with evidence in src/label.ts.\n');
    await writeFile(join(dir, 'src/label.ts'), 'export const label = "helo";\n');
    await writeFile(
        join(dir, 'proposals.json'),
        JSON.stringify([
            {
                source: 'custom-audit',
                findingKey: 'quality:label:typo',
                targetSurface: 'code',
                targetPath: 'src/label.ts',
                autonomyTier: 3,
                hypothesis: 'Correct displayed typo',
                expectedDelta: { clarity: 'better' },
                evidenceRef: 'report.md',
            },
        ]),
    );
    return dir;
}

async function start(
    dir: string,
    overrides: Record<string, string> = {},
    direct?: { content: string; checks: Array<{ command: string; args: string[] }> },
): Promise<RunResult> {
    const result = await runCli(
        [
            'workflow',
            'run',
            'improvement-review.yaml',
            '--vars',
            JSON.stringify({
                reportPath: 'report.md',
                source: 'custom-audit',
                sidecarPath: 'proposals.json',
                ...overrides,
            }),
            '--json',
        ],
        dir,
    );
    const payload = JSON.parse(result.stdout) as RunResult;
    if (payload.status !== 'paused')
        throw new Error(`Expected host pause in ${dir}: ${result.stdout}\n${result.stderr}`);
    expect(payload.status).toBe('paused');
    proofs.push({ kind: 'start', directory: dir, args: ['workflow', 'run', 'improvement-review.yaml'], ...payload });
    if (payload.finalState === 'plan') {
        const frozen = await review(dir);
        const actions = frozen.actions as Array<Record<string, unknown>>;
        await writeFile(
            join(dir, '.spur/run', `${payload.runId}-review-plan.json`),
            JSON.stringify({
                reviewId: frozen.reviewId,
                actions: actions.map((action) =>
                    direct
                        ? {
                              actionKey: action.actionKey,
                              route: 'direct',
                              beforeHash: action.targetHash,
                              sourceRevision: frozen.sourceRevision,
                              ...direct,
                              change: 'Correct displayed wording only',
                              rationale: 'Bounded wording correction',
                              risk: 'low',
                              boundedChange: true,
                              consequential: false,
                              owner: { kind: 'project-checks', path: action.targetPath },
                          }
                        : { actionKey: action.actionKey, route: 'task' },
                ),
            }),
        );
        const approval = await continueHost(dir, payload, 'plan');
        if (approval.status !== 'paused' || approval.finalState !== 'approval')
            throw new Error(`Plan did not reach approval: ${JSON.stringify(approval)}`);
        return approval;
    }
    return payload;
}

async function continueHost(dir: string, run: RunResult, state: string): Promise<RunResult> {
    const path = join('.spur/run', run.runId, 'receipts', `${state}.json`);
    await mkdir(join(dir, '.spur/run', run.runId, 'receipts'), { recursive: true });
    await writeFile(
        join(dir, path),
        JSON.stringify({
            runId: run.runId,
            state,
            executor: 'host',
            outcome: 'done',
            startedAt: new Date().toISOString(),
            finishedAt: new Date().toISOString(),
            files: [],
            reason: null,
        }),
    );
    const result = await runCli(['workflow', 'continue', run.runId, '--answer-text', path, '--json'], dir);
    const payload = JSON.parse(result.stdout) as RunResult;
    proofs.push({ kind: 'continue', directory: dir, state, receipt: path, exitCode: result.code, ...payload });
    return payload;
}

async function review(dir: string): Promise<Record<string, unknown>> {
    const files = await readdir(join(dir, '.spur/memory/improvement-reviews'));
    const name = files.find((file) => file.startsWith('ir-') && file.endsWith('.json'));
    if (!name) throw new Error('Review receipt missing');
    const snapshot = JSON.parse(await readFile(join(dir, '.spur/memory/improvement-reviews', name), 'utf8'));
    proofs.push({ kind: 'review-snapshot', directory: dir, snapshot });
    return snapshot;
}

test('real workflow requires host approval, creates one nonempty meta task, and retries without duplication', async () => {
    const dir = await seed();
    const first = await start(dir);
    expect(first.finalState).toBe('approval');
    const frozen = await review(dir);
    const actions = frozen.actions as Array<Record<string, unknown>>;
    expect(actions).toHaveLength(1);
    expect(await readFile(join(dir, 'src/label.ts'), 'utf8')).toContain('helo');
    await writeFile(
        join(dir, '.spur/run', `${first.runId}-review-approval.json`),
        JSON.stringify({
            reviewId: frozen.reviewId,
            actions: actions.map((action) => ({
                actionKey: action.actionKey,
                fingerprint: action.fingerprint,
                disposition: 'approved',
            })),
        }),
    );
    const completed = await continueHost(dir, first, 'approval');
    expect(completed.status).toBe('done');
    const filed = await review(dir);
    expect((filed.actions as Array<Record<string, unknown>>)[0]?.disposition).toBe('tasked');
    const listed = await runCli(['task', 'list', '--json'], dir);
    const tasks = JSON.parse(listed.stdout) as Array<{ wbs: string }>;
    expect(tasks).toHaveLength(1);
    const retryResult = await runCli(
        [
            'workflow',
            'run',
            'improvement-review.yaml',
            '--vars',
            JSON.stringify({ reportPath: 'report.md', source: 'custom-audit', sidecarPath: 'proposals.json' }),
            '--json',
        ],
        dir,
    );
    expect(JSON.parse(retryResult.stdout).status).toBe('done');
    expect(JSON.parse((await runCli(['task', 'list', '--json'], dir)).stdout)).toHaveLength(1);
    await mkdir(join(ROOT, '.spur/run'), { recursive: true });
    await writeFile(
        RECEIPT,
        JSON.stringify(
            {
                generatedAt: new Date().toISOString(),
                runId: first.runId,
                reviewId: frozen.reviewId,
                taskWbs: tasks[0]?.wbs,
                retry: 'done',
                sourceUnchanged: true,
            },
            null,
            2,
        ),
    );
});

test('1663 AC4 — missing existing target records reconciliation and keeps the new-file task route through approval/retry', async () => {
    const dir = await seed();
    await writeFile(
        join(dir, 'proposals.json'),
        JSON.stringify([
            {
                source: 'custom-audit',
                findingKey: 'quality:label:new-helper',
                targetSurface: 'code',
                targetPath: 'src/new-helper.ts',
                autonomyTier: 2,
                hypothesis: 'Add a bounded helper',
                expectedDelta: { clarity: 'better' },
                evidenceRef: 'report.md',
            },
        ]),
    );
    const started = await start(dir);
    expect(started.finalState).toBe('approval');
    const frozen = await review(dir);
    const actions = frozen.actions as Array<Record<string, unknown>>;
    expect(actions).toHaveLength(1);
    expect(actions[0]?.route).toBe('task');
    expect(String(actions[0]?.reconciliation)).toContain('is missing');
    await writeFile(
        join(dir, '.spur/run', `${started.runId}-review-approval.json`),
        JSON.stringify({
            reviewId: frozen.reviewId,
            actions: actions.map((action) => ({
                actionKey: action.actionKey,
                fingerprint: action.fingerprint,
                disposition: 'approved',
            })),
        }),
    );
    const completed = await continueHost(dir, started, 'approval');
    expect(completed.status).toBe('done');
    const listed = JSON.parse((await runCli(['task', 'list', '--json'], dir)).stdout) as Array<{ wbs: string }>;
    expect(listed).toHaveLength(1);
    const retry = await runCli(
        [
            'workflow',
            'run',
            'improvement-review.yaml',
            '--vars',
            JSON.stringify({ reportPath: 'report.md', source: 'custom-audit', sidecarPath: 'proposals.json' }),
            '--json',
        ],
        dir,
    );
    expect(JSON.parse(retry.stdout).status).toBe('done');
    expect(JSON.parse((await runCli(['task', 'list', '--json'], dir)).stdout)).toHaveLength(1);
});

test('empty sidecar finishes without a task; missing sidecar pauses with retained report evidence', async () => {
    const empty = await seed();
    await writeFile(join(empty, 'proposals.json'), '[]');
    const result = await runCli(
        [
            'workflow',
            'run',
            'improvement-review.yaml',
            '--vars',
            JSON.stringify({ reportPath: 'report.md', source: 'custom-audit', sidecarPath: 'proposals.json' }),
            '--json',
        ],
        empty,
    );
    expect(JSON.parse(result.stdout).status).toBe('done');
    expect(JSON.parse((await runCli(['task', 'list', '--json'], empty)).stdout)).toHaveLength(0);
    const missing = await seed();
    const paused = await start(missing, { sidecarPath: 'missing.json' });
    expect(paused.finalState).toBe('triage');
    const state = await review(missing);
    expect(state.status).toBe('needs-triage');
    expect(state.reportSnapshot).toContain('supported stable finding');
});

test('subprocess executor cannot convert an unattended run into approval', async () => {
    const dir = await seed();
    const result = await runCli(
        [
            'workflow',
            'run',
            'improvement-review.yaml',
            '--vars',
            JSON.stringify({
                reportPath: 'report.md',
                source: 'custom-audit',
                sidecarPath: 'proposals.json',
                executor: 'subprocess',
            }),
            '--json',
        ],
        dir,
    );
    expect(JSON.parse(result.stdout).status).toBe('failed');
    expect(JSON.parse((await runCli(['task', 'list', '--json'], dir)).stdout)).toHaveLength(0);
});

test('approved bounded correction records an actual focused check and creates no task', async () => {
    const dir = await seed();
    await writeFile(
        join(dir, 'verify.ts'),
        'const { label } = await import("./src/label.ts"); if (label !== "hello") process.exit(1); console.log("label check PASS");\n',
    );
    const first = await start(
        dir,
        {},
        { content: 'export const label = "hello";\n', checks: [{ command: process.execPath, args: ['verify.ts'] }] },
    );
    const frozen = await review(dir);
    const action = (frozen.actions as Array<Record<string, unknown>>)[0];
    if (!action) throw new Error('Expected a frozen action');
    await writeFile(
        join(dir, '.spur/run', `${first.runId}-review-approval.json`),
        JSON.stringify({
            reviewId: frozen.reviewId,
            actions: [
                {
                    actionKey: action.actionKey,
                    fingerprint: action.fingerprint,
                    disposition: 'approved',
                },
            ],
        }),
    );
    expect((await continueHost(dir, first, 'approval')).status).toBe('done');
    expect(await readFile(join(dir, 'src/label.ts'), 'utf8')).toBe('export const label = "hello";\n');
    const saved = await review(dir);
    expect(saved.applicationStatus).toBe('complete');
    const applied = (saved.actions as Array<{ result: { checks: Array<{ exitCode: number; stdout: string }> } }>)[0];
    expect(applied?.result.checks[0]?.exitCode).toBe(0);
    expect(applied?.result.checks[0]?.stdout).toContain('label check PASS');
    expect(JSON.parse((await runCli(['task', 'list', '--json'], dir)).stdout)).toHaveLength(0);
});

test('target drift refuses the original approval and files no task', async () => {
    const dir = await seed();
    const first = await start(dir);
    const frozen = await review(dir);
    const action = (frozen.actions as Array<Record<string, unknown>>)[0];
    if (!action) throw new Error('Expected a frozen action');
    await writeFile(join(dir, 'src/label.ts'), 'export const label = "changed elsewhere";\n');
    await writeFile(
        join(dir, '.spur/run', `${first.runId}-review-approval.json`),
        JSON.stringify({
            reviewId: frozen.reviewId,
            actions: [{ actionKey: action.actionKey, fingerprint: action.fingerprint, disposition: 'approved' }],
        }),
    );
    expect((await continueHost(dir, first, 'approval')).status).toBe('failed');
    expect((await review(dir)).status).toBe('stale');
    expect(JSON.parse((await runCli(['task', 'list', '--json'], dir)).stdout)).toHaveLength(0);
});

test('active tasks are linked and an interrupted application claim is never stolen', async () => {
    const dir = await seed();
    const created = await runCli(
        [
            'task',
            'create',
            'Existing label correction',
            '--template',
            'meta',
            '--skip-ready',
            '--requirements',
            '- [ ] R1. Fix quality:label:typo in src/label.ts.',
            '--json',
        ],
        dir,
    );
    const wbs = JSON.parse(created.stdout).wbs;
    const first = await start(dir);
    const proposalId = 'evp_1663_link';
    const db = new Database(join(dir, '.spur', 'spur.db'));
    try {
        const now = new Date().toISOString();
        db.run(
            `INSERT INTO evolution_proposals
             (id, source, finding_key, target_surface, target_path, autonomy_tier, hypothesis,
              expected_delta_json, status, created_at, updated_at)
             VALUES (?, 'custom-audit', 'quality:label:typo', 'code', 'src/label.ts', 3,
                     'Correct displayed typo', '{}', 'queued', ?, ?)`,
            [proposalId, now, now],
        );
    } finally {
        db.close();
    }
    const frozen = await review(dir);
    const action = (frozen.actions as Array<Record<string, unknown>>)[0];
    if (!action) throw new Error('Expected a frozen action');
    await writeFile(
        join(dir, '.spur/run', `${first.runId}-review-approval.json`),
        JSON.stringify({
            reviewId: frozen.reviewId,
            actions: [{ actionKey: action.actionKey, fingerprint: action.fingerprint, disposition: 'approved' }],
        }),
    );
    expect((await continueHost(dir, first, 'approval')).status).toBe('done');
    const linked = (await review(dir)).actions as Array<Record<string, unknown>>;
    expect(linked[0]?.disposition).toBe('linked');
    expect(linked[0]?.taskWbs).toBe(wbs);
    expect(JSON.parse((await runCli(['task', 'list', '--json'], dir)).stdout)).toHaveLength(1);
    const retry = await runCli(
        [
            'workflow',
            'run',
            'improvement-review.yaml',
            '--vars',
            JSON.stringify({ reportPath: 'report.md', source: 'custom-audit', sidecarPath: 'proposals.json' }),
            '--json',
        ],
        dir,
    );
    expect(JSON.parse(retry.stdout).status).toBe('done');
    expect(JSON.parse((await runCli(['task', 'list', '--json'], dir)).stdout)).toHaveLength(1);
    const verifiedDb = new Database(join(dir, '.spur', 'spur.db'), { readonly: true });
    try {
        const trials = verifiedDb
            .query('SELECT id, outcome, measured_delta_json FROM evolution_trials WHERE proposal_id = ?')
            .all(proposalId) as Array<{ id: string; outcome: string; measured_delta_json: string }>;
        expect(trials).toHaveLength(1);
        expect(trials[0]?.outcome).toBe('evaluating');
        const effect = JSON.parse(trials[0]?.measured_delta_json ?? '{}');
        expect(effect).toMatchObject({ kind: 'review-effect-v1', disposition: 'linked', taskWbs: wbs });
        const proposal = verifiedDb.query('SELECT status FROM evolution_proposals WHERE id = ?').get(proposalId);
        expect(proposal).toEqual({ status: 'evaluating' });
        proofs.push({ kind: 'sim-outcome', directory: dir, proposalId, trials, proposal });
    } finally {
        verifiedDb.close();
    }
    const other = await seed();
    const pending = await start(other);
    const receipt = await review(other);
    const row = (receipt.actions as Array<Record<string, unknown>>)[0];
    if (!row) throw new Error('Expected a frozen action');
    await mkdir(join(other, '.spur/memory/improvement-reviews/application.claim'), { recursive: true });
    await writeFile(
        join(other, '.spur/memory/improvement-reviews/application.claim/owner.json'),
        JSON.stringify({ reviewId: 'interrupted-other-review', runId: 'interrupted-run' }),
    );
    await writeFile(
        join(other, '.spur/run', `${pending.runId}-review-approval.json`),
        JSON.stringify({
            reviewId: receipt.reviewId,
            actions: [{ actionKey: row.actionKey, fingerprint: row.fingerprint, disposition: 'approved' }],
        }),
    );
    expect((await continueHost(other, pending, 'approval')).status).toBe('failed');
    expect(JSON.parse((await runCli(['task', 'list', '--json'], other)).stdout)).toHaveLength(0);
});

test('scheduler-style async dispatch succeeds and retains the approval pause', async () => {
    const dir = await seed();
    const result = await runCli(
        [
            'workflow',
            'run',
            'improvement-review.yaml',
            '--async',
            '--vars',
            JSON.stringify({ reportPath: 'report.md', source: 'custom-audit', sidecarPath: 'proposals.json' }),
            '--json',
        ],
        dir,
    );
    expect(result.code).toBe(0);
    const runId = JSON.parse(result.stdout).runId;
    let status = '';
    for (let attempt = 0; attempt < 15 && status !== 'paused'; attempt++) {
        const traced = await runCli(['workflow', 'trace', runId, '--json'], dir);
        status = JSON.parse(traced.stdout).run?.status ?? '';
        if (status !== 'paused') await Bun.sleep(200);
    }
    expect(status).toBe('paused');
    expect(JSON.parse((await runCli(['task', 'list', '--json'], dir)).stdout)).toHaveLength(0);
});

test('history adapter uses the owning daily path and published run sidecar; schedule preserves exclusion', async () => {
    const dir = await seed();
    const paths = await runCli(['history', 'anatomy-paths', '--out', 'history-paths.env'], dir);
    expect(paths.code).toBe(0);
    await mkdir(join(dir, 'docs/report'), { recursive: true });
    await mkdir(join(dir, '.spur/run'), { recursive: true });
    const reportPath = /^HA_TARGET=(.+)$/m.exec(await readFile(join(dir, 'history-paths.env'), 'utf8'))?.[1];
    if (!reportPath) throw new Error('Owning history path resolver returned no target');
    await writeFile(
        join(dir, reportPath),
        `---\nidentity:\n  bounds:\n    since: 2026-12-08T00:00:00Z\n    until: 2026-12-08T23:59:59Z\ncoverage:\n  - source: codex, status: ready, lastImportedAt: null\nvalidatedAt: ${new Date().toISOString()}\nrunId: fixture-history-run\n---\n# Validated history fixture\n`,
    );
    const proposals = JSON.parse(await readFile(join(dir, 'proposals.json'), 'utf8')) as Array<Record<string, unknown>>;
    proposals[0] = { ...proposals[0], source: 'history-anatomy' };
    await writeFile(join(dir, '.spur/run/fixture-history-run-anatomy-proposals.json'), JSON.stringify(proposals));
    const pending = await start(dir, { reportPath: '', sidecarPath: '', source: 'history-anatomy' });
    expect(pending.finalState).toBe('approval');
    const snapshot = await review(dir);
    expect(snapshot.reportPath).toBe(reportPath);
    expect(snapshot.actions).toHaveLength(1);
    const config = await readFile(join(ROOT, '.spur/config.yaml'), 'utf8');
    expect(config).toContain('name: daily-improvement-review');
    expect(config).not.toContain('name: history-daily-report');
    const command = /command: >-\n([\s\S]*?)\n\n/.exec(config)?.[1] ?? '';
    expect(historyProducerExclusiveKeyFor(command)).toBe('history-daily');
    expect(command).toContain('workflow run improvement-review.yaml --async --json');
});

test('atomic nonempty directory rename refuses contention and releases only the retired owner', async () => {
    const dir = await createTempProject();
    const fs = createNodeFileSystem(dir);
    const first = join(dir, 'candidate-first');
    const second = join(dir, 'candidate-second');
    const lock = join(dir, 'lock');
    for (const [path, token] of [
        [first, 'first'],
        [second, 'second'],
    ] as const) {
        await fs.ensureDir(path);
        await fs.writeFile(join(path, 'owner.json'), JSON.stringify({ token }));
    }
    await fs.rename(first, lock);
    let contention = '';
    try {
        await fs.rename(second, lock);
    } catch (error) {
        contention = String((error as { code?: string }).code);
    }
    expect(['ENOTEMPTY', 'EEXIST']).toContain(contention);
    expect(JSON.parse(await fs.readFile(join(lock, 'owner.json'))).token).toBe('first');
    expect(await fs.exists(join(second, 'owner.json'))).toBe(true);
    const retired = join(dir, 'retired-first');
    await fs.rename(lock, retired);
    await fs.rename(second, lock);
    await fs.deleteFile(retired);
    expect(JSON.parse(await fs.readFile(join(lock, 'owner.json'))).token).toBe('second');
    fileSystemProofs.push({
        case: 'nonempty-directory',
        directory: dir,
        contention,
        retainedOwner: 'second',
        retiredOwnerRemoved: true,
    });
});

test('independent review processes contend on one native filesystem lock', async () => {
    const dir = await seed();
    const fs = createNodeFileSystem(dir);
    const servicePath = join(ROOT, 'packages', 'app', 'src', 'services', 'improvement-review.ts');
    const script = `
        import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
        import { ImprovementReviewService } from ${JSON.stringify(servicePath)};
        const root = process.argv[1];
        const holding = process.argv[2] === 'hold';
        const fs = createNodeFileSystem(root);
        const read = fs.readFile.bind(fs);
        if (holding) fs.readFile = async (path) => {
            if (path === root + '/report.md') {
                await fs.writeFile(root + '/entered', 'ready');
                while (!(await fs.exists(root + '/release'))) await Bun.sleep(5);
            }
            return read(path);
        };
        try {
            const result = await new ImprovementReviewService({ fs }).prepare({ workdir: root, reportPath: 'report.md', source: 'custom-audit', sidecarPath: 'proposals.json' });
            console.log(JSON.stringify({ ok: true, reviewId: result.reviewId }));
        } catch (error) { console.log(JSON.stringify({ ok: false, code: error.code, message: error.message })); }
    `;
    const first = Bun.spawn([process.execPath, '-e', script, dir, 'hold'], {
        cwd: ROOT,
        stdout: 'pipe',
        stderr: 'pipe',
    });
    try {
        for (let attempt = 0; attempt < 200 && !(await fs.exists(join(dir, 'entered'))); attempt++) await Bun.sleep(10);
        expect(await fs.exists(join(dir, 'entered'))).toBe(true);
        const second = Bun.spawn([process.execPath, '-e', script, dir, 'contend'], {
            cwd: ROOT,
            stdout: 'pipe',
            stderr: 'pipe',
        });
        const secondOutput = JSON.parse(await new Response(second.stdout).text());
        expect(await second.exited).toBe(0);
        expect(secondOutput).toMatchObject({ ok: false, code: 'review-locked' });
        await fs.writeFile(join(dir, 'release'), 'go');
        const firstOutput = JSON.parse(await new Response(first.stdout).text());
        expect(await first.exited).toBe(0);
        expect(firstOutput.ok).toBe(true);
        expect(await fs.exists(join(dir, '.spur/memory/improvement-reviews/mutation.lock'))).toBe(false);
        fileSystemProofs.push({
            case: 'independent-processes',
            directory: dir,
            firstOutput,
            secondOutput,
            lockReleased: true,
        });
    } finally {
        await fs.writeFile(join(dir, 'release'), 'go');
        await first.exited;
    }
});
