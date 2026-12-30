import { afterEach, expect, test } from 'bun:test';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ActionRunContext } from '@gobing-ai/ts-dual-workflow-engine';
import { resolvePaths } from '../../../src/services/history-anatomy';
import type { ImprovementReviewResult } from '../../../src/services/improvement-review';
import { ImprovementReviewActionRunner } from '../../../src/workflow/actions/improvement-review';
import { effectProofs, setup } from '../../services/helpers/improvement-review-fixture';

const roots: string[] = [];
afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture(): Promise<ActionRunContext> {
    const workdir = await mkdtemp(join(tmpdir(), 'spur-review-action-'));
    roots.push(workdir);
    await writeFile(join(workdir, 'report.md'), '# Generic audit\nEvidence remains available.\n');
    await writeFile(join(workdir, 'empty.json'), '[]');
    return {
        runId: 'review-action-integration',
        stateOrNodeId: 'prepare',
        workdir,
        vars: { executor: 'host' },
        env: {},
    };
}

test('native workflow transport persists the actual report snapshot with an honest ingestion gap', async () => {
    const ctx = await fixture();
    const result = await new ImprovementReviewActionRunner().execute(
        { reportPath: 'report.md', source: 'custom-audit' },
        ctx,
    );
    expect(result.ok).toBe(true);
    expect(result.setVars?.reviewStatus).toBe('needs-triage');
    const receipt = JSON.parse(await readFile(String(result.setVars?.reviewReceiptPath), 'utf8'));
    expect(receipt.reportSnapshot).toContain('Evidence remains available');
    expect(receipt.ingestionGap.kind).toBe('absent');
});

test('transport refuses unattended execution and unpublished history evidence', async () => {
    const ctx = await fixture();
    const runner = new ImprovementReviewActionRunner();
    const unattended = await runner.execute(
        { reportPath: 'report.md', source: 'custom-audit' },
        { ...ctx, vars: { executor: 'subprocess', profile: 'auto' } },
    );
    expect(unattended.ok).toBe(false);
    expect(unattended.error).toContain('executor=host');
    const unpublished = await runner.execute(
        { reportPath: 'report.md', source: 'history-anatomy', sidecarPath: 'empty.json' },
        ctx,
    );
    expect(unpublished.ok).toBe(false);
    expect(unpublished.error).toContain('validated publication provenance');
});

test('published daily history completes the native approved documentation protocol without creating a blank task', async () => {
    const f = await setup();
    const runner = new ImprovementReviewActionRunner();
    const context: ActionRunContext = {
        runId: 'daily-documentation-owner',
        stateOrNodeId: 'prepare',
        workdir: f.root,
        vars: { executor: 'host' },
        env: {},
    };
    const reportPath = /^HA_TARGET=(.+)$/m.exec(resolvePaths({ helper: '', reportDir: 'docs/report' }))?.[1];
    if (!reportPath) throw new Error('Owning history resolver returned no daily report');
    await mkdir(join(f.root, 'docs/report'), { recursive: true });
    await mkdir(join(f.root, '.spur/run'), { recursive: true });
    await writeFile(
        join(f.root, reportPath),
        `---\nidentity:\n  bounds:\n    since: 2026-12-08T00:00:00Z\n    until: 2026-12-08T23:59:59Z\ncoverage:\n  - source: codex, status: ready, lastImportedAt: null\nvalidatedAt: ${new Date().toISOString()}\nrunId: native-daily-history\n---\n# Published history fixture\n`,
    );
    const proposals = JSON.parse(await readFile(join(f.root, 'proposals.json'), 'utf8'));
    proposals[0].source = 'history-anatomy';
    await writeFile(join(f.root, '.spur/run/native-daily-history-anatomy-proposals.json'), JSON.stringify(proposals));
    const execute = async (operation: string, options: Record<string, unknown>) => {
        const result = await runner.execute({ operation, ...options }, context);
        expect(result.ok).toBe(true);
        if (!result.ok) throw new Error(result.error);
        return result.data as unknown as ImprovementReviewResult;
    };
    const prepared = await execute('prepare', { source: 'history-anatomy' });
    expect(prepared.reportPath).toBe(reportPath);
    expect(prepared.actions).toHaveLength(1);
    const action = prepared.actions[0];
    if (!action) throw new Error('Published history finding was not prepared');
    await writeFile(
        join(f.root, 'plan.json'),
        JSON.stringify({
            reviewId: prepared.reviewId,
            actions: [
                {
                    actionKey: action.actionKey,
                    route: 'direct',
                    beforeHash: action.targetHash,
                    sourceRevision: prepared.sourceRevision,
                    content: 'New wording.\n',
                    change: 'Correct displayed wording',
                    rationale: 'One operator-reviewed documentation correction',
                    risk: 'low',
                    boundedChange: true,
                    consequential: false,
                    owner: { kind: 'documentation', path: f.target },
                    checks: [{ command: process.execPath, args: ['verify.ts', f.target] }],
                },
            ],
        }),
    );
    const sealed = await execute('seal-plan', { reviewId: prepared.reviewId, planPath: 'plan.json' });
    await writeFile(
        join(f.root, 'operator-decisions.json'),
        JSON.stringify({
            reviewId: sealed.reviewId,
            actions: sealed.actions.map((entry) => ({
                actionKey: entry.actionKey,
                fingerprint: entry.fingerprint,
                disposition: 'approved',
            })),
        }),
    );
    await execute('approve', { reviewId: sealed.reviewId, approvalPath: 'operator-decisions.json' });
    await execute('claim', { reviewId: sealed.reviewId });
    const applied = await execute('apply-direct', { reviewId: sealed.reviewId });
    expect(await readFile(join(f.root, f.target), 'utf8')).toBe('New wording.\n');
    expect(applied.actions[0]?.result?.checks[0]?.exitCode).toBe(0);
    expect(applied.actions[0]?.result?.checks[0]?.stdout).toContain('verified exact wording');
    // A remaining empty complex lane must return before attempting any CLI task creation.
    const filed = await execute('file-task', { reviewId: sealed.reviewId, spurBin: 'must-not-be-invoked' });
    expect(filed.taskWbs).toBeUndefined();
    const completed = await execute('finalize', { reviewId: sealed.reviewId });
    expect(completed.status).toBe('done');
    expect(completed.applicationStatus).toBe('complete');
    expect(await readdir(join(f.root, '.spur/memory/improvement-reviews'))).not.toContain('application.claim');
    expect((await readdir(join(f.root, 'docs'))).sort()).toEqual(['report']);
    effectProofs.push({ case: 'native-published-history-documentation-protocol', receipt: completed });
});

test('prepare resolves yesterday history report when date="yesterday" is passed', async () => {
    const f = await setup();
    const runner = new ImprovementReviewActionRunner();
    const context: ActionRunContext = {
        runId: 'yesterday-history-prepare',
        stateOrNodeId: 'prepare',
        workdir: f.root,
        vars: { executor: 'host' },
        env: {},
    };
    const yesterdayReport = /^HA_TARGET=(.+)$/m.exec(
        resolvePaths({ helper: '', reportDir: 'docs/report', date: 'yesterday' }),
    )?.[1];
    if (!yesterdayReport) throw new Error('Expected yesterday report target');
    await mkdir(join(f.root, 'docs/report'), { recursive: true });
    await mkdir(join(f.root, '.spur/run'), { recursive: true });
    await writeFile(
        join(f.root, yesterdayReport),
        `---\nidentity:\n  bounds:\n    since: 2026-12-17T00:00:00Z\n    until: 2026-12-17T23:59:59Z\ncoverage:\n  - source: codex, status: ready, lastImportedAt: null\nvalidatedAt: ${new Date().toISOString()}\nrunId: yesterday-history-run\n---\n# Yesterday history fixture\n`,
    );
    await writeFile(join(f.root, '.spur/run/yesterday-history-run-anatomy-proposals.json'), '[]');
    const result = await runner.execute(
        { operation: 'prepare', source: 'history-anatomy', date: 'yesterday' },
        context,
    );
    expect(result.ok).toBe(true);
    expect(result.setVars?.reportPath).toBe(yesterdayReport);
});

test('the runner threads the optional evolution seam and the reviewCooldownHours option (1621 R1)', async () => {
    const ctx = await fixture();
    const workdir = ctx.workdir as string;
    await mkdir(join(workdir, 'src'), { recursive: true });
    await writeFile(join(workdir, 'src/label.ts'), 'export const label = "helo";\n');
    await writeFile(
        join(workdir, 'proposals.json'),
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
    const preparedRun = await new ImprovementReviewActionRunner().execute(
        { operation: 'prepare', reportPath: 'report.md', source: 'custom-audit', sidecarPath: 'proposals.json' },
        ctx,
    );
    expect(preparedRun.ok).toBe(true);
    const prepared = preparedRun.data as unknown as ImprovementReviewResult;
    const action = prepared.actions[0] as { actionKey: string; fingerprint: string };
    await writeFile(
        join(workdir, 'approval.json'),
        JSON.stringify({
            reviewId: prepared.reviewId,
            actions: [{ actionKey: action.actionKey, fingerprint: action.fingerprint, disposition: 'rejected' }],
        }),
    );
    const withGap = new ImprovementReviewActionRunner({ evolution: async () => null });
    const rejected = await withGap.execute(
        {
            operation: 'approve',
            reviewId: prepared.reviewId,
            approvalPath: 'approval.json',
            reviewCooldownHours: '24',
        },
        ctx,
    );
    expect(rejected.ok).toBe(true);
    expect((rejected.data as Record<string, unknown>).simDiagnostics).toEqual([
        'sim-writeback-unavailable:no-evolution-service',
    ]);
    expect((rejected.data as Record<string, unknown>).status).toBe('no-action');
});

test('prepare for validated daily history runs the local-signal curation once and reports diagnostics (1622 R4)', async () => {
    const { createMigratedDb, EvolutionProposalDao, EvolutionTrialDao } = await import('@gobing-ai/spur-domain');
    const { EvolutionService } = await import('../../../src/services/evolution-service');
    const ctx = await fixture();
    const workdir = ctx.workdir as string;
    await writeFile(
        join(workdir, 'report.md'),
        [
            '---',
            'identity:',
            '  contractVersion: "1"',
            '  mode: daily',
            '  date: "2026-12-16"',
            '  timezone: America/Los_Angeles',
            '  bounds:',
            '    since: 2026-12-16T00:00:00.000-08:00',
            '    until: 2026-12-16T23:59:59.999-08:00',
            '  sources:',
            'windowState: "closed"',
            'generatedAt: "2026-12-17T05:00:00.000Z"',
            'validatedAt: "2026-12-17T05:05:00.000Z"',
            'artifactDigest: "abc"',
            'runId: "history-run-1"',
            'coverage:',
            '---',
            '',
            '# History anatomy report',
        ].join('\n'),
    );
    const db = await createMigratedDb({ url: ':memory:' });
    const evolution = new EvolutionService({
        proposals: new EvolutionProposalDao(db),
        trials: new EvolutionTrialDao(db),
    });
    const runner = new ImprovementReviewActionRunner({
        evolution: async () => evolution,
        getDb: async () => db,
    });
    const result = await runner.execute(
        {
            operation: 'prepare',
            source: 'history-anatomy',
            reportPath: 'report.md',
            sidecarPath: 'empty.json',
            date: '2026-12-16',
        },
        ctx,
    );
    expect(result.ok).toBe(true);
    const data = result.data as Record<string, unknown>;
    const local = data.localSignals as { collected: number; ingested: number; diagnostics: string[] };
    expect(local.collected).toBe(0);
    expect(local.ingested).toBe(0);
    expect(local.diagnostics).toContain('no-eligible-local-signals');
    expect((data.actions as unknown[]).length).toBe(0);

    // A non-history producer never runs local curation.
    const other = await new ImprovementReviewActionRunner({
        evolution: async () => evolution,
        getDb: async () => db,
    }).execute(
        { operation: 'prepare', source: 'custom-audit', reportPath: 'report.md', sidecarPath: 'empty.json' },
        ctx,
    );
    expect(other.ok).toBe(true);
    expect('localSignals' in (other.data as Record<string, unknown>)).toBe(false);
});

test('malformed requests are refused with the operation and the missing input named', async () => {
    const ctx = await fixture();
    const runner = new ImprovementReviewActionRunner();
    const error = async (options: Record<string, unknown>) => {
        const result = await runner.execute(options, ctx);
        expect(result.ok).toBe(false);
        return result.error;
    };
    expect(await error({ operation: 'prepare', reportPath: 'report.md' })).toContain('source is required');
    expect(await error({ operation: 'prepare', source: 'custom-audit' })).toContain(
        'reportPath is required for this producer',
    );
    expect(await error({ operation: 'claim', reviewId: '  ', reviewCooldownHours: 12 })).toContain(
        'reviewId is required',
    );
    expect(await error({ operation: 'publish' })).toBe('improvement-review: unsupported operation publish');
});

const DAILY_REPORT = [
    '---',
    'identity:',
    '  contractVersion: "1"',
    '  mode: daily',
    '  date: "2026-12-16"',
    '  timezone: America/Los_Angeles',
    '  bounds:',
    '    since: 2026-12-16T00:00:00.000-08:00',
    '    until: 2026-12-16T23:59:59.999-08:00',
    '  sources:',
    'windowState: "closed"',
    'generatedAt: "2026-12-17T05:00:00.000Z"',
    'validatedAt: "2026-12-17T05:05:00.000Z"',
    'artifactDigest: "abc"',
    'runId: "history-run-1"',
    'coverage:',
    '---',
    '',
    '# History anatomy report',
].join('\n');

test('a local-curation outage is reported in the result and never blocks the daily review', async () => {
    const ctx = await fixture();
    await writeFile(join(ctx.workdir as string, 'report.md'), DAILY_REPORT);
    const result = await new ImprovementReviewActionRunner({
        evolution: async () => ({}) as never,
        getDb: async () => {
            throw new Error('database is locked');
        },
    }).execute({ source: 'history-anatomy', reportPath: 'report.md', sidecarPath: 'empty.json' }, ctx);
    expect(result.ok).toBe(true);
    expect(result.data).toMatchObject({
        localSignals: { skipped: 'local-curation-failed', diagnostics: ['local-curation-failed:database is locked'] },
    });
});

test('proposals curated from local rule failures join the action set of the same review', async () => {
    const { createMigratedDb, EvolutionProposalDao, EvolutionTrialDao } = await import('@gobing-ai/spur-domain');
    const { EvolutionService } = await import('../../../src/services/evolution-service');
    const ctx = await fixture();
    const workdir = ctx.workdir as string;
    await writeFile(join(workdir, 'report.md'), DAILY_REPORT);
    // Assembled like the curation tests: a rule catalog is data here, not a runtime config lookup.
    const rule = join('config', 'rules', 'typescript', 'output-boundaries.yaml');
    await mkdir(dirname(join(workdir, rule)), { recursive: true });
    await copyFile(join(import.meta.dir, '../../../../..', rule), join(workdir, rule));
    const db = await createMigratedDb({ url: ':memory:' });
    const at = new Date('2026-12-16T12:00:00.000').toISOString();
    await db.run(
        `INSERT INTO rule_runs (id, preset, source_kind, source_value, status, rule_count, finding_count, fix_count, applied_fix_count, fail_on, stop_on_first, fix_mode, dry_run, started_at, completed_at, duration_ms, metadata_json, created_at, updated_at) VALUES ('rr', 'p', 'cli', 'spur rule run', 'failed', 1, 0, 0, 0, 'warning', 0, 0, 0, ?1, ?1, 5, '{}', ?1, ?1)`,
        at,
    );
    await db.run(
        `INSERT INTO rule_eval_runs (id, run_id, rule_id, severity, evaluator, status, finding_count, fix_count, duration_ms, error, findings_json, fixes_json, started_at, completed_at, created_at, updated_at) VALUES ('ev', 'rr', 'no-console-output', 'error', 'native', 'failed', 0, 0, 5, 'console.log found', '[]', '[]', ?1, ?1, ?1, ?1)`,
        at,
    );
    const evolution = new EvolutionService({
        proposals: new EvolutionProposalDao(db),
        trials: new EvolutionTrialDao(db),
    });
    const result = await new ImprovementReviewActionRunner({
        evolution: async () => evolution,
        getDb: async () => db,
    }).execute({ source: 'history-anatomy', reportPath: 'report.md', sidecarPath: 'empty.json' }, ctx);
    expect(result.error).toBeUndefined();
    expect(result.setVars?.reviewActionCount).toBe('1');
    const receipt = JSON.parse(await readFile(String(result.setVars?.reviewReceiptPath), 'utf8'));
    expect(JSON.stringify(receipt.actions[0])).toContain(rule);
});
