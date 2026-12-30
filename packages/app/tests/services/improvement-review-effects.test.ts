import { expect, test } from 'bun:test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { ImprovementReviewError, ImprovementReviewService } from '../../src/services/improvement-review';
import { approveAndClaim, effectProofs, preparePlan, setup } from './helpers/improvement-review-fixture';

test('ordinary documentation applies only sealed content and records real argv results', async () => {
    const f = await setup();
    const review = await preparePlan(f, 'New wording.\n');
    await approveAndClaim(f, review);
    const applied = await f.service.applyDirect({ workdir: f.root, reviewId: review.reviewId, runId: 'effect-owner' });
    expect(await readFile(join(f.root, f.target), 'utf8')).toBe('New wording.\n');
    expect(applied.actions[0]?.disposition).toBe('applied');
    expect(applied.actions[0]?.result?.checks[0]?.exitCode).toBe(0);
    expect(applied.actions[0]?.result?.checks[0]?.stdout).toContain('verified exact wording');
    effectProofs.push({ case: 'ordinary-documentation', receipt: applied });
});

test('target drift after approval is refused immediately before the effect', async () => {
    const f = await setup();
    const review = await preparePlan(f, 'New wording.\n');
    await approveAndClaim(f, review);
    await writeFile(join(f.root, f.target), 'Concurrent edit.\n');
    await expect(
        f.service.applyDirect({ workdir: f.root, reviewId: review.reviewId, runId: 'effect-owner' }),
    ).rejects.toBeInstanceOf(ImprovementReviewError);
    expect(await readFile(join(f.root, f.target), 'utf8')).toBe('Concurrent edit.\n');
});

test('a native failing check cannot become an applied result', async () => {
    const f = await setup();
    const review = await preparePlan(f, 'New wording.\n');
    await approveAndClaim(f, review);
    await writeFile(join(f.root, 'verify.ts'), 'console.error("actual check failure"); process.exit(17);\n');
    await expect(
        f.service.applyDirect({ workdir: f.root, reviewId: review.reviewId, runId: 'effect-owner' }),
    ).rejects.toBeInstanceOf(ImprovementReviewError);
    const saved = JSON.parse(await readFile(review.receiptPath, 'utf8'));
    expect(saved.actions[0].disposition).not.toBe('applied');
    expect(saved.actions[0].result.checks[0].exitCode).toBe(17);
});

test('unrecognized owner processes and protected instruction targets cannot take a direct route', async () => {
    const f = await setup();
    await expect(preparePlan(f, 'New wording.\n', { kind: 'trust-me', path: f.target })).rejects.toBeInstanceOf(
        ImprovementReviewError,
    );
    const protectedFile = await setup('AGENTS.md');
    await expect(
        preparePlan(protectedFile, 'New wording.\n', { kind: 'documentation', path: 'AGENTS.md' }),
    ).rejects.toBeInstanceOf(ImprovementReviewError);
});

test('valid JSON with a malformed action or inconsistent frozen identity fails closed', async () => {
    for (const corruption of ['shape', 'fingerprint', 'snapshot']) {
        const f = await setup();
        const review = await f.service.prepare({
            workdir: f.root,
            reportPath: 'report.md',
            source: 'custom-audit',
            sidecarPath: 'proposals.json',
        });
        const saved = JSON.parse(await readFile(review.receiptPath, 'utf8'));
        if (corruption === 'shape') saved.actions = [null];
        if (corruption === 'fingerprint') saved.actions[0].fingerprint = `sha256:${'0'.repeat(64)}`;
        if (corruption === 'snapshot') saved.reportSnapshot = 'different evidence';
        await writeFile(review.receiptPath, JSON.stringify(saved));
        await expect(
            f.service.prepare({
                workdir: f.root,
                reportPath: 'report.md',
                source: 'custom-audit',
                sidecarPath: 'proposals.json',
            }),
        ).rejects.toBeInstanceOf(ImprovementReviewError);
    }
});

test('task filing rechecks evidence after inventory and immediately before task create', async () => {
    const f = await setup();
    let created = false;
    const service = new ImprovementReviewService({
        fs: createNodeFileSystem(f.root),
        runCli: async (args) => {
            if (args[1] === 'list') {
                await writeFile(join(f.root, 'report.md'), 'Changed during task inventory');
                return [];
            }
            created = true;
            return { wbs: '9999' };
        },
    });
    f.service = service;
    const review = await service.prepare({
        workdir: f.root,
        reportPath: 'report.md',
        source: 'custom-audit',
        sidecarPath: 'proposals.json',
    });
    await approveAndClaim(f, review);
    await expect(
        service.fileTask({ workdir: f.root, reviewId: review.reviewId, runId: 'effect-owner', spurBin: 'spur' }),
    ).rejects.toBeInstanceOf(ImprovementReviewError);
    expect(created).toBe(false);
});

test('post-check source or target drift cannot certify an exact edit', async () => {
    for (const plane of ['source', 'target']) {
        const f = await setup();
        const review = await preparePlan(f, 'New wording.\n');
        await approveAndClaim(f, review);
        const changed = plane === 'source' ? 'report.md' : f.target;
        await writeFile(
            join(f.root, 'verify.ts'),
            `await Bun.write(${JSON.stringify(changed)}, "Changed during native check"); console.log("check finished");\n`,
        );
        await expect(
            f.service.applyDirect({ workdir: f.root, reviewId: review.reviewId, runId: 'effect-owner' }),
        ).rejects.toBeInstanceOf(ImprovementReviewError);
        const saved = JSON.parse(await readFile(review.receiptPath, 'utf8'));
        expect(saved.actions[0].disposition).not.toBe('applied');
        expect(saved.actions[0].result.checks[0].exitCode).toBe(0);
        expect(
            await createNodeFileSystem(f.root).exists(
                join(f.root, '.spur/memory/improvement-reviews/application.claim/owner.json'),
            ),
        ).toBe(true);
    }
});

test('changed sealed content cannot reuse the original approval fingerprint', async () => {
    const f = await setup();
    const review = await preparePlan(f, 'New wording.\n');
    const saved = JSON.parse(await readFile(review.receiptPath, 'utf8'));
    saved.actions[0].plan.content = 'An unapproved replacement';
    await writeFile(review.receiptPath, JSON.stringify(saved));
    await expect(approveAndClaim(f, review)).rejects.toBeInstanceOf(ImprovementReviewError);
    expect(await readFile(join(f.root, f.target), 'utf8')).toBe('Old wording.\n');
});

/** The refusal code, so each case proves WHICH guard fired and not merely that something threw. */
async function refusal(promise: Promise<unknown>): Promise<string> {
    try {
        await promise;
    } catch (error) {
        return error instanceof ImprovementReviewError ? error.code : `unexpected: ${String(error)}`;
    }
    return 'accepted';
}

const PREPARE = { reportPath: 'report.md', source: 'custom-audit', sidecarPath: 'proposals.json' };

test('a receipt whose state contradicts itself is refused and left as evidence', async () => {
    const f = await setup();
    const review = await preparePlan(f, 'New wording.\n');
    await approveAndClaim(f, review);
    const good = await readFile(review.receiptPath, 'utf8');
    const digest = `sha256:${'0'.repeat(64)}`;
    // biome-ignore lint/suspicious/noExplicitAny: each case forges an arbitrary receipt field.
    const cases: Array<[string, (receipt: any, action: any) => void]> = [
        ['duplicate action', (r, a) => r.actions.push(a)],
        ['status differs from actions', (r) => Object.assign(r, { status: 'done' })],
        ['partial ownership', (r) => delete r.applicationToken],
        ['approved without approval', (_r, a) => delete a.approval],
        [
            'decision differs from approval',
            (r, a) => [Object.assign(r, { status: 'no-action' }), Object.assign(a, { disposition: 'rejected' })],
        ],
        [
            'proposed but decided',
            (r, a) => [Object.assign(r, { status: 'pending' }), Object.assign(a, { disposition: 'proposed' })],
        ],
        [
            'stale without a reason',
            (r, a) => [Object.assign(r, { status: 'stale' }), Object.assign(a, { disposition: 'stale' })],
        ],
        [
            'tasked without a task',
            (r, a) => [Object.assign(r, { status: 'done' }), Object.assign(a, { disposition: 'tasked' })],
        ],
        [
            'applied without a result',
            (r, a) => [Object.assign(r, { status: 'done' }), Object.assign(a, { disposition: 'applied' })],
        ],
        ['task route with a direct effect', (_r, a) => Object.assign(a, { route: 'task' })],
        ['sealed bytes differ', (_r, a) => Object.assign(a.plan, { afterHash: digest })],
        ['result for another edit', (_r, a) => Object.assign(a, { result: { ...resultOf(a), planDigest: digest } })],
        ['pass without its checks', (_r, a) => Object.assign(a, { result: { ...resultOf(a), status: 'passed' } })],
        [
            'check that was never approved',
            (_r, a) => {
                const at = '2026-12-01T00:00:00.000Z';
                const forged = { command: 'true', args: [], exitCode: 0, stdout: '', stderr: '' };
                a.result = { ...resultOf(a), checks: [{ ...forged, startedAt: at, finishedAt: at }] };
            },
        ],
    ];
    // biome-ignore lint/suspicious/noExplicitAny: reads the same forged action.
    function resultOf(a: any) {
        const { beforeHash, sourceRevision, editDigest } = a.plan;
        return { beforeHash, sourceRevision, planDigest: editDigest, status: 'failed', checks: [] };
    }
    const apply = () => f.service.applyDirect({ workdir: f.root, reviewId: review.reviewId, runId: 'effect-owner' });
    for (const [name, corrupt] of cases) {
        const receipt = JSON.parse(good);
        corrupt(receipt, receipt.actions[0]);
        const forged = JSON.stringify(receipt);
        await writeFile(review.receiptPath, forged);
        expect([name, await refusal(apply())]).toEqual([name, 'review-corrupt']);
        expect(await readFile(review.receiptPath, 'utf8')).toBe(forged);
    }
    expect(await readFile(join(f.root, f.target), 'utf8')).toBe('Old wording.\n');
    // The untouched receipt still applies, so every refusal above came from its forged field.
    await writeFile(review.receiptPath, good);
    expect((await apply()).actions[0]?.disposition).toBe('applied');
});

test('prepare refuses evidence it cannot identify or confine', async () => {
    const f = await setup();
    const prepare = (input: Partial<Parameters<typeof f.service.prepare>[0]>) =>
        refusal(f.service.prepare({ workdir: f.root, ...PREPARE, ...input }));
    await writeFile(join(f.root, 'empty.md'), ' \n');
    expect(await prepare({ reportPath: 'gone.md' })).toBe('report-missing');
    expect(await prepare({ reportPath: 'empty.md' })).toBe('report-empty');
    expect(await prepare({ reportPath: '../outside.md' })).toBe('unsafe-path');
    expect(await prepare({ reviewId: '../escape' })).toBe('unsafe-id');

    const { realPath: _realPath, ...withoutRealPath } = createNodeFileSystem(f.root);
    const blind = new ImprovementReviewService({ fs: withoutRealPath as ReturnType<typeof createNodeFileSystem> });
    expect(await refusal(blind.prepare({ workdir: f.root, ...PREPARE }))).toBe('filesystem-unavailable');
});

test('an unusable sidecar keeps the report visible as a triage gap', async () => {
    const f = await setup();
    const gap = async () => (await f.service.prepare({ workdir: f.root, ...PREPARE })).ingestionGap;
    const sidecar = join(f.root, 'proposals.json');
    const [row] = JSON.parse(await readFile(sidecar, 'utf8'));
    await writeFile(sidecar, JSON.stringify({ proposals: 'none' }));
    expect(await gap()).toMatchObject({ kind: 'malformed', message: expect.stringContaining('must be an array') });
    await writeFile(sidecar, JSON.stringify({ proposals: [{ ...row, source: 'someone-else' }] }));
    expect(await gap()).toMatchObject({ kind: 'malformed', message: expect.stringContaining('item 0') });
    const absent = await f.service.prepare({ workdir: f.root, ...PREPARE, sidecarPath: 'gone.json' });
    expect(absent.ingestionGap).toMatchObject({ kind: 'absent', message: expect.stringContaining('gone.json') });
});

test('an approval must decide exactly the persisted actions of this review', async () => {
    const f = await setup();
    const review = await f.service.prepare({ workdir: f.root, ...PREPARE });
    const action = review.actions[0];
    if (!action) throw new Error('Expected action');
    const row = { actionKey: action.actionKey, fingerprint: action.fingerprint, disposition: 'approved' };
    const approve = async (body?: string) => {
        if (body !== undefined) await writeFile(join(f.root, 'approval.json'), body);
        return refusal(
            f.service.approve({ workdir: f.root, reviewId: review.reviewId, approvalPath: 'approval.json' }),
        );
    };
    const { reviewId } = review;
    expect(await approve()).toBe('approval-missing');
    expect(await approve('{broken')).toBe('approval-malformed');
    expect(await approve(JSON.stringify({ reviewId: 'ir-other', actions: [row] }))).toBe('approval-identity-mismatch');
    expect(await approve(JSON.stringify({ reviewId, actions: [] }))).toBe('approval-incomplete');
    expect(await approve(JSON.stringify({ reviewId, actions: [{ ...row, actionKey: 'ir-action-other' }] }))).toBe(
        'approval-incomplete',
    );
    expect(
        await approve(JSON.stringify({ reviewId, actions: [{ ...row, fingerprint: `sha256:${'0'.repeat(64)}` }] })),
    ).toBe('approval-identity-mismatch');
    expect(await refusal(f.service.finalize({ workdir: f.root, reviewId }))).toBe('review-incomplete');
    expect(await refusal(f.service.finalize({ workdir: f.root, reviewId: 'ir-gone' }))).toBe('review-missing');
    expect(await approve(JSON.stringify({ reviewId, actions: [row] }))).toBe('accepted');
});

test('a sealed plan is refused when it names other work, stale bytes or the wrong owner', async () => {
    const f = await setup();
    await preparePlan(f, 'New wording.\n');
    const planPath = join(f.root, 'plan.json');
    const plan = JSON.parse(await readFile(planPath, 'utf8'));
    const [row] = plan.actions;
    const seal = async (body: unknown) => {
        await writeFile(planPath, JSON.stringify(body));
        return refusal(f.service.sealPlan({ workdir: f.root, reviewId: plan.reviewId, planPath: 'plan.json' }));
    };
    expect(await seal({ ...plan, actions: [] })).toBe('plan-identity');
    expect(await seal({ ...plan, actions: [{ ...row, actionKey: 'ir-action-other' }] })).toBe('plan-identity');
    expect(await seal({ ...plan, actions: [{ ...row, beforeHash: `sha256:${'0'.repeat(64)}` }] })).toBe('plan-stale');
    expect(await seal({ ...plan, actions: [{ ...row, owner: { kind: 'documentation', path: 'report.md' } }] })).toBe(
        'owner-path',
    );

    const binary = await setup('README.md', 'Old\u0000wording.\n');
    expect(await refusal(preparePlan(binary, 'New wording.\n'))).toBe('direct-content');
    const skill = await setup('skills/example/SKILL.md');
    expect(await refusal(preparePlan(skill, 'New wording.\n'))).toBe('owner-required');
    const command = await setup('commands/example.md');
    expect(await refusal(preparePlan(command, 'New wording.\n'))).toBe('owner-required');
});

test('held locks and foreign claims are reported, never taken over', async () => {
    const f = await setup();
    const review = await preparePlan(f, 'New wording.\n');
    const { reviewId } = review;
    await approveAndClaim(f, review);
    const apply = (runId: string) => refusal(f.service.applyDirect({ workdir: f.root, reviewId, runId }));
    expect(await apply('another-run')).toBe('claim-owner');
    expect(await refusal(f.service.sealPlan({ workdir: f.root, reviewId, planPath: 'plan.json' }))).toBe(
        'application-claimed',
    );

    const state = join(f.root, '.spur/memory/improvement-reviews');
    const claim = join(state, 'application.claim/owner.json');
    await writeFile(claim, JSON.stringify({ ...JSON.parse(await readFile(claim, 'utf8')), runId: 'usurper' }));
    expect(await apply('effect-owner')).toBe('claim-owner');

    const lock = join(state, 'mutation.lock');
    await mkdir(lock);
    await writeFile(join(lock, 'owner.json'), '{"token":"held"}');
    expect(await apply('effect-owner')).toBe('review-locked');
    expect(await readFile(join(lock, 'owner.json'), 'utf8')).toBe('{"token":"held"}');
});

test('a failing spur binary files no task and keeps the approval', async () => {
    const f = await setup();
    const review = await f.service.prepare({ workdir: f.root, ...PREPARE });
    await approveAndClaim(f, review);
    const file = (spurBin: string) =>
        refusal(f.service.fileTask({ workdir: f.root, reviewId: review.reviewId, runId: 'effect-owner', spurBin }));
    await writeFile(join(f.root, 'broken-spur.ts'), 'console.error("no corpus"); process.exit(3);\n');
    expect(await file(`${process.execPath} ${join(f.root, 'broken-spur.ts')}`)).toBe('cli-failed');
    const saved = JSON.parse(await readFile(review.receiptPath, 'utf8'));
    expect(saved.actions[0]).toMatchObject({ disposition: 'approved' });
    expect(saved.taskWbs).toBeUndefined();
});
