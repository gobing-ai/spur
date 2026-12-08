import { afterAll, afterEach } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { ImprovementReviewService } from '../../../src/services/improvement-review';

const roots: string[] = [];
export const effectProofs: Array<Record<string, unknown>> = [];
afterAll(async () => {
    if (!effectProofs.length) return;
    const root = join(import.meta.dir, '../../../../..');
    const heavy = effectProofs.some((proof) => proof.case === 'native-superskill-skill-owner');
    await mkdir(join(root, '.spur/run'), { recursive: true });
    await writeFile(
        join(root, `.spur/run/1557-native-effect-${heavy ? 'owner' : 'regular'}-proof.json`),
        JSON.stringify(
            {
                generatedAt: new Date().toISOString(),
                bunVersion: Bun.version,
                command: `(cd packages/app && bun test tests/services/improvement-review-effects${heavy ? '.heavy' : ''}.test.ts)`,
                proofs: effectProofs,
            },
            null,
            2,
        ),
    );
});
afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

export async function setup(
    target = 'README.md',
    content = 'Old wording.\n',
): Promise<{ root: string; target: string; service: ImprovementReviewService }> {
    const root = await mkdtemp(join(tmpdir(), 'spur-review-effect-'));
    roots.push(root);
    await mkdir(join(root, target, '..'), { recursive: true });
    await writeFile(join(root, target), content);
    await writeFile(join(root, 'report.md'), '# Audit\nCorrect one wording issue.\n');
    await writeFile(
        join(root, 'proposals.json'),
        JSON.stringify([
            {
                source: 'custom-audit',
                findingKey: 'quality:wording:correction',
                targetSurface: target.endsWith('SKILL.md') ? 'skill' : 'code',
                targetPath: target,
                autonomyTier: 3,
                hypothesis: 'Correct wording',
                expectedDelta: { clarity: 'better' },
                evidenceRef: 'report.md',
            },
        ]),
    );
    await writeFile(
        join(root, 'verify.ts'),
        'const text = await Bun.file(process.argv[2]).text(); if (!text.includes("New wording")) process.exit(17); console.log("verified exact wording");\n',
    );
    return { root, target, service: new ImprovementReviewService({ fs: createNodeFileSystem(root) }) };
}

export async function preparePlan(
    f: Awaited<ReturnType<typeof setup>>,
    content: string,
    owner: { kind: string; path: string } = { kind: 'documentation', path: f.target },
) {
    const review = await f.service.prepare({
        workdir: f.root,
        reportPath: 'report.md',
        source: 'custom-audit',
        sidecarPath: 'proposals.json',
    });
    const action = review.actions[0];
    if (!action) throw new Error('Expected action');
    await writeFile(
        join(f.root, 'plan.json'),
        JSON.stringify({
            reviewId: review.reviewId,
            actions: [
                {
                    actionKey: action.actionKey,
                    route: 'direct',
                    beforeHash: action.targetHash,
                    sourceRevision: review.sourceRevision,
                    content,
                    change: 'Correct the displayed wording',
                    rationale: 'One low-impact wording edit',
                    risk: 'low',
                    boundedChange: true,
                    consequential: false,
                    owner,
                    checks: [{ command: process.execPath, args: ['verify.ts', f.target] }],
                },
            ],
        }),
    );
    return f.service.sealPlan({ workdir: f.root, reviewId: review.reviewId, planPath: 'plan.json' });
}

export async function approveAndClaim(
    f: Awaited<ReturnType<typeof setup>>,
    review: Awaited<ReturnType<ImprovementReviewService['prepare']>>,
) {
    await writeFile(
        join(f.root, 'approval.json'),
        JSON.stringify({
            reviewId: review.reviewId,
            actions: review.actions.map((action) => ({
                actionKey: action.actionKey,
                fingerprint: action.fingerprint,
                disposition: 'approved',
            })),
        }),
    );
    await f.service.approve({ workdir: f.root, reviewId: review.reviewId, approvalPath: 'approval.json' });
    await f.service.claim({ workdir: f.root, reviewId: review.reviewId, runId: 'effect-owner' });
}
