import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { ImprovementReviewError, ImprovementReviewService } from '../../src/services/improvement-review';

const roots: string[] = [];

function fixture(): {
    root: string;
    report: string;
    target: string;
    sidecar: string;
    service: ImprovementReviewService;
} {
    const root = mkdtempSync(join(tmpdir(), 'spur-improvement-review-'));
    roots.push(root);
    const report = join(root, 'report.md');
    const target = join(root, 'plugins', 'sp', 'skills', 'example', 'SKILL.md');
    const sidecar = join(root, 'proposals.json');
    const fs = createNodeFileSystem(root);
    fs.writeFile(report, '# report\n\n## Findings\n\nA stable finding.\n');
    fs.writeFile(target, '# Example\n\nOld wording.\n');
    fs.writeFile(
        sidecar,
        JSON.stringify([
            {
                source: 'history-anatomy',
                findingKey: 'workflow:example:wording',
                targetSurface: 'skill',
                targetPath: 'plugins/sp/skills/example/SKILL.md',
                autonomyTier: 3,
                hypothesis: 'Clarify wording',
                expectedDelta: { clarity: 'better' },
                evidenceRef: 'report.md',
            },
        ]),
    );
    return {
        root,
        report: 'report.md',
        target: 'plugins/sp/skills/example/SKILL.md',
        sidecar: 'proposals.json',
        service: new ImprovementReviewService({ fs }),
    };
}

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('ImprovementReviewService', () => {
    test('prepares a durable identity-bound review without mutating the report', async () => {
        const f = fixture();
        const before = await createNodeFileSystem(f.root).readFile(join(f.root, f.report));
        const prepared = await f.service.prepare({
            workdir: f.root,
            reportPath: f.report,
            source: 'history-anatomy',
            sidecarPath: f.sidecar,
            runId: 'run-1',
        });

        expect(prepared.status).toBe('pending');
        expect(prepared.actions).toHaveLength(1);
        expect(prepared.actions[0]?.fingerprint).toMatch(/^sha256:/);
        expect(prepared.actions[0]?.route).toBe('task');
        expect(await createNodeFileSystem(f.root).readFile(join(f.root, f.report))).toBe(before);
        expect(await createNodeFileSystem(f.root).exists(prepared.receiptPath)).toBe(true);
    });

    test('keeps report findings visible when sidecar is absent or malformed', async () => {
        const f = fixture();
        const absent = await f.service.prepare({
            workdir: f.root,
            reportPath: f.report,
            source: 'history-anatomy',
            runId: 'run-absent',
        });
        expect(absent.actions).toHaveLength(0);
        expect(absent.ingestionGap?.kind).toBe('absent');
        expect(absent.findingsVisible).toBe(true);
        expect(absent.status).toBe('needs-triage');

        const fs = createNodeFileSystem(f.root);
        await fs.writeFile(join(f.root, f.sidecar), '{not-json');
        const malformed = await f.service.prepare({
            workdir: f.root,
            reportPath: f.report,
            source: 'history-anatomy',
            sidecarPath: f.sidecar,
            runId: 'run-malformed',
        });
        expect(malformed.actions).toHaveLength(0);
        expect(malformed.ingestionGap?.kind).toBe('malformed');
        expect(malformed.status).toBe('needs-triage');
    });

    test('rejects an approval that supplies only an action key and accepts a full fingerprint', async () => {
        const f = fixture();
        const prepared = await f.service.prepare({
            workdir: f.root,
            reportPath: f.report,
            source: 'history-anatomy',
            sidecarPath: f.sidecar,
            runId: 'run-approve',
        });
        const fs = createNodeFileSystem(f.root);
        const approval = join(f.root, 'approval.json');
        await fs.writeFile(
            approval,
            JSON.stringify({
                reviewId: prepared.reviewId,
                actions: [{ actionKey: prepared.actions[0]?.actionKey, disposition: 'approved' }],
            }),
        );
        await expect(
            f.service.approve({ workdir: f.root, reviewId: prepared.reviewId, approvalPath: approval }),
        ).rejects.toBeInstanceOf(ImprovementReviewError);

        await fs.writeFile(
            approval,
            JSON.stringify({
                reviewId: prepared.reviewId,
                actions: [
                    {
                        actionKey: prepared.actions[0]?.actionKey,
                        fingerprint: prepared.actions[0]?.fingerprint,
                        disposition: 'approved',
                    },
                ],
            }),
        );
        const result = await f.service.approve({
            workdir: f.root,
            reviewId: prepared.reviewId,
            approvalPath: approval,
        });
        expect(result.status).toBe('approved');
        expect(result.directCount).toBe(0);
        expect(result.taskCount).toBe(1);
    });

    test('preserves the approval and refuses a changed target as stale', async () => {
        const f = fixture();
        const prepared = await f.service.prepare({
            workdir: f.root,
            reportPath: f.report,
            source: 'history-anatomy',
            sidecarPath: f.sidecar,
            runId: 'run-stale',
        });
        const fs = createNodeFileSystem(f.root);
        await fs.writeFile(join(f.root, f.target), '# Example\n\nChanged by another process.\n');
        const approval = join(f.root, 'approval.json');
        await fs.writeFile(
            approval,
            JSON.stringify({
                reviewId: prepared.reviewId,
                actions: [
                    {
                        actionKey: prepared.actions[0]?.actionKey,
                        fingerprint: prepared.actions[0]?.fingerprint,
                        disposition: 'approved',
                    },
                ],
            }),
        );
        const result = await f.service.approve({
            workdir: f.root,
            reviewId: prepared.reviewId,
            approvalPath: approval,
        });
        expect(result.status).toBe('stale');
        expect(result.staleCount).toBe(1);
        expect(result.actions[0]?.disposition).toBe('stale');
        expect(result.actions[0]?.approval).toBe('approved');
    });

    test('routes consequential code proposals to the single task lane', async () => {
        const f = fixture();
        const fs = createNodeFileSystem(f.root);
        await fs.writeFile(
            join(f.root, f.sidecar),
            JSON.stringify([
                {
                    source: 'history-anatomy',
                    findingKey: 'reliability:app:behavior',
                    targetSurface: 'code',
                    targetPath: 'packages/app/src/example.ts',
                    autonomyTier: 3,
                    hypothesis: 'Change behavior',
                    expectedDelta: { errors: -1 },
                    evidenceRef: 'report.md',
                },
            ]),
        );
        const prepared = await f.service.prepare({
            workdir: f.root,
            reportPath: f.report,
            source: 'history-anatomy',
            sidecarPath: f.sidecar,
            runId: 'run-task',
        });
        expect(prepared.actions[0]?.route).toBe('task');
    });

    test('accepts a generic supported evidence source without history-specific routing', async () => {
        const f = fixture();
        const fs = createNodeFileSystem(f.root);
        await fs.writeFile(
            join(f.root, f.sidecar),
            JSON.stringify([
                {
                    source: 'spur-doctor',
                    findingKey: 'doctor:skill:documentation',
                    targetSurface: 'skill',
                    targetPath: 'plugins/sp/skills/example/SKILL.md',
                    autonomyTier: 1,
                    hypothesis: 'Clarify the operator contract',
                    expectedDelta: { clarity: 'better' },
                    evidenceRef: 'report.md',
                },
            ]),
        );
        const prepared = await f.service.prepare({
            workdir: f.root,
            reportPath: f.report,
            source: 'spur-doctor',
            sidecarPath: f.sidecar,
            runId: 'run-generic-source',
        });
        expect(prepared.source).toBe('spur-doctor');
        expect(prepared.findingsVisible).toBe(true);
        expect(prepared.actions[0]?.findingKey).toBe('doctor:skill:documentation');
        expect(prepared.actions[0]?.route).toBe('task');
    });
});

test('repreparing after target drift cannot retarget an existing approval', async () => {
    const f = fixture();
    const prepared = await f.service.prepare({
        workdir: f.root,
        reportPath: f.report,
        source: 'history-anatomy',
        sidecarPath: f.sidecar,
    });
    const action = prepared.actions[0];
    if (!action) throw new Error('Expected a frozen action');
    const fs = createNodeFileSystem(f.root);
    await fs.writeFile(
        join(f.root, 'approval.json'),
        JSON.stringify({
            reviewId: prepared.reviewId,
            actions: [{ actionKey: action.actionKey, fingerprint: action.fingerprint, disposition: 'approved' }],
        }),
    );
    await f.service.approve({ workdir: f.root, reviewId: prepared.reviewId, approvalPath: 'approval.json' });
    await fs.writeFile(join(f.root, f.target), 'concurrent edit');
    const retry = await f.service.prepare({
        workdir: f.root,
        reportPath: f.report,
        source: 'history-anatomy',
        sidecarPath: f.sidecar,
    });
    expect(retry.actions[0]?.targetHash).toBe(action.targetHash);
    expect(retry.actions[0]?.disposition).toBe('stale');
});

test('two remediation alternatives have separate action identities', async () => {
    const f = fixture();
    const fs = createNodeFileSystem(f.root);
    const original = JSON.parse(await fs.readFile(join(f.root, f.sidecar)));
    await fs.writeFile(
        join(f.root, f.sidecar),
        JSON.stringify([original[0], { ...original[0], hypothesis: 'Different remediation' }]),
    );
    const result = await f.service.prepare({
        workdir: f.root,
        reportPath: f.report,
        source: 'history-anatomy',
        sidecarPath: f.sidecar,
    });
    expect(new Set(result.actions.map((action) => action.actionKey)).size).toBe(2);
});

test('generic producer and ordinary project paths can receive explicit low-impact triage', async () => {
    const f = fixture();
    const fs = createNodeFileSystem(f.root);
    const original = JSON.parse(await fs.readFile(join(f.root, f.sidecar)));
    await fs.writeFile(join(f.root, 'src', 'label.ts'), 'export const label = "helo";');
    await fs.writeFile(
        join(f.root, f.sidecar),
        JSON.stringify([{ ...original[0], source: 'custom-audit', targetSurface: 'code', targetPath: 'src/label.ts' }]),
    );
    const review = await f.service.prepare({
        workdir: f.root,
        reportPath: f.report,
        source: 'custom-audit',
        sidecarPath: f.sidecar,
    });
    expect(review.actions).toHaveLength(1);
    let action = review.actions[0];
    if (!action) throw new Error('Expected a frozen action');
    await fs.writeFile(
        join(f.root, 'plan.json'),
        JSON.stringify({
            reviewId: review.reviewId,
            actions: [
                {
                    actionKey: action.actionKey,
                    route: 'direct',
                    beforeHash: action.targetHash,
                    sourceRevision: review.sourceRevision,
                    content: 'export const label = "hello";',
                    change: 'Fix displayed typo',
                    rationale: 'Displayed wording only',
                    risk: 'low',
                    boundedChange: true,
                    consequential: false,
                    owner: { kind: 'project-checks', path: 'src/label.ts' },
                    checks: [{ command: process.execPath, args: ['--version'] }],
                },
            ],
        }),
    );
    const sealed = await f.service.sealPlan({ workdir: f.root, reviewId: review.reviewId, planPath: 'plan.json' });
    action = sealed.actions[0];
    if (!action) throw new Error('Expected a sealed action');
    await fs.writeFile(
        join(f.root, 'approval.json'),
        JSON.stringify({
            reviewId: review.reviewId,
            actions: [
                {
                    actionKey: action.actionKey,
                    fingerprint: action.fingerprint,
                    disposition: 'approved',
                },
            ],
        }),
    );
    const result = await f.service.approve({
        workdir: f.root,
        reviewId: review.reviewId,
        approvalPath: 'approval.json',
    });
    expect(result.directCount).toBe(1);
});

test('corrupted durable state is refused rather than recreated', async () => {
    const f = fixture();
    const review = await f.service.prepare({
        workdir: f.root,
        reportPath: f.report,
        source: 'history-anatomy',
        sidecarPath: f.sidecar,
    });
    await createNodeFileSystem(f.root).writeFile(review.receiptPath, 'corrupt');
    await expect(
        f.service.prepare({ workdir: f.root, reportPath: f.report, source: 'history-anatomy', sidecarPath: f.sidecar }),
    ).rejects.toBeInstanceOf(ImprovementReviewError);
});

test('two approved alternatives for one target are refused before application', async () => {
    const f = fixture();
    const fs = createNodeFileSystem(f.root);
    const proposal = JSON.parse(await fs.readFile(join(f.root, f.sidecar)))[0];
    await fs.writeFile(
        join(f.root, f.sidecar),
        JSON.stringify([proposal, { ...proposal, hypothesis: 'An incompatible alternative' }]),
    );
    const prepared = await f.service.prepare({
        workdir: f.root,
        reportPath: f.report,
        source: 'history-anatomy',
        sidecarPath: f.sidecar,
    });
    await fs.writeFile(
        join(f.root, 'approval.json'),
        JSON.stringify({
            reviewId: prepared.reviewId,
            actions: prepared.actions.map((action) => ({
                actionKey: action.actionKey,
                fingerprint: action.fingerprint,
                disposition: 'approved',
            })),
        }),
    );
    await expect(
        f.service.approve({ workdir: f.root, reviewId: prepared.reviewId, approvalPath: 'approval.json' }),
    ).rejects.toBeInstanceOf(ImprovementReviewError);
});

test('reconciled sidecars cannot erase retained rejected decisions', async () => {
    const f = fixture();
    const fs = createNodeFileSystem(f.root);
    const first = await f.service.prepare({
        workdir: f.root,
        reportPath: f.report,
        source: 'history-anatomy',
        sidecarPath: f.sidecar,
    });
    await fs.writeFile(
        join(f.root, 'approval.json'),
        JSON.stringify({
            reviewId: first.reviewId,
            actions: first.actions.map((action) => ({
                actionKey: action.actionKey,
                fingerprint: action.fingerprint,
                disposition: 'rejected',
            })),
        }),
    );
    await f.service.approve({ workdir: f.root, reviewId: first.reviewId, approvalPath: 'approval.json' });
    await fs.writeFile(join(f.root, f.sidecar), '[]');
    const retry = await f.service.prepare({
        workdir: f.root,
        reportPath: f.report,
        source: 'history-anatomy',
        sidecarPath: f.sidecar,
    });
    expect(retry.actions).toHaveLength(1);
    expect(retry.actions[0]?.disposition).toBe('rejected');
});

test('prepare cannot replace the receipt owned by a paused application', async () => {
    const f = fixture();
    const fs = createNodeFileSystem(f.root);
    const first = await f.service.prepare({
        workdir: f.root,
        reportPath: f.report,
        source: 'history-anatomy',
        sidecarPath: f.sidecar,
    });
    await fs.writeFile(
        join(f.root, 'approval.json'),
        JSON.stringify({
            reviewId: first.reviewId,
            actions: first.actions.map((action) => ({
                actionKey: action.actionKey,
                fingerprint: action.fingerprint,
                disposition: 'approved',
            })),
        }),
    );
    await f.service.approve({ workdir: f.root, reviewId: first.reviewId, approvalPath: 'approval.json' });
    await f.service.claim({ workdir: f.root, reviewId: first.reviewId, runId: 'owner-run' });
    const before = await fs.readFile(first.receiptPath);
    await expect(
        f.service.prepare({ workdir: f.root, reportPath: f.report, source: 'history-anatomy', sidecarPath: f.sidecar }),
    ).rejects.toBeInstanceOf(ImprovementReviewError);
    expect(await fs.readFile(first.receiptPath)).toBe(before);
});
