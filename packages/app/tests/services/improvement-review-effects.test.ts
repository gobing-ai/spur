import { expect, test } from 'bun:test';
import { readFile, writeFile } from 'node:fs/promises';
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
