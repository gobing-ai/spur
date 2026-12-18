import { afterEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
