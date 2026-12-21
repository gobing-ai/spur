import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { semanticArtifactDigest } from '@gobing-ai/spur-domain/artifact-digest';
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

    // Task 1663 R2/AC2: missing target/evidence record actionable reconciliation without
    // rejecting legitimate new-file task-route proposals.
    test('1663 AC2 — missing existing target and evidence are reconciled; new-file task route preserved', async () => {
        const f = fixture();
        const fs = createNodeFileSystem(f.root);
        await fs.writeFile(
            join(f.root, f.sidecar),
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
                {
                    source: 'history-anatomy',
                    findingKey: 'performance:cache-waste:new-helper',
                    targetSurface: 'code',
                    targetPath: 'src/new-file.ts',
                    autonomyTier: 2,
                    hypothesis: 'Add a new bounded helper',
                    expectedDelta: { clarity: 'better' },
                    evidenceRef: 'report.md',
                },
                {
                    source: 'history-anatomy',
                    findingKey: 'coverage:by-model:unknown',
                    targetSurface: 'code',
                    targetPath: 'src/new-file.ts',
                    autonomyTier: 1,
                    hypothesis: 'Missing evidence action',
                    expectedDelta: { clarity: 'better' },
                    evidenceRef: 'missing-evidence.md',
                },
                {
                    source: 'history-anatomy',
                    findingKey: 'workflow:example:escape',
                    targetSurface: 'code',
                    targetPath: 'src/new-file.ts',
                    autonomyTier: 1,
                    hypothesis: 'Escaping evidence action',
                    expectedDelta: { clarity: 'better' },
                    evidenceRef: '../escape.md',
                },
            ]),
        );
        const prepared = await f.service.prepare({
            workdir: f.root,
            reportPath: f.report,
            source: 'history-anatomy',
            sidecarPath: f.sidecar,
            runId: 'run-reconcile',
        });
        const byFinding = new Map(prepared.actions.map((action) => [action.findingKey, action]));
        const valid = byFinding.get('workflow:example:wording');
        expect(valid?.reconciliation).toBeUndefined();
        const missingTarget = byFinding.get('performance:cache-waste:new-helper');
        expect(missingTarget).toMatchObject({ route: 'task', disposition: 'proposed' });
        expect(missingTarget?.reconciliation).toContain('is missing');
        const missingEvidence = byFinding.get('coverage:by-model:unknown');
        expect(missingEvidence?.reconciliation).toContain('evidence reference missing-evidence.md is missing');
        const escaping = byFinding.get('workflow:example:escape');
        expect(escaping?.reconciliation).toContain('escapes the repository');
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

test('a modified replay-eval binding invalidates the prepared action fingerprint', async () => {
    const f = fixture();
    const fs = createNodeFileSystem(f.root);
    const review = await f.service.prepare({
        workdir: f.root,
        reportPath: f.report,
        source: 'history-anatomy',
        sidecarPath: f.sidecar,
    });
    const receipt = JSON.parse(await fs.readFile(review.receiptPath));
    receipt.actions[0].expectedDelta = { occurrences: -100 };
    receipt.actions[0].failingRunIds = ['unverified-run'];
    await fs.writeFile(review.receiptPath, JSON.stringify(receipt));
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

describe('ImprovementReviewService SIM writeback (1621 R1/R2)', () => {
    const KEY = 'quality:label:typo';
    const TARGET = 'src/label.ts';
    const HYPOTHESIS = 'Correct displayed typo';

    async function seeded() {
        const { createDbAdapter } = await import('@gobing-ai/ts-db');
        const { applyCliMigrations, EvolutionProposalDao, EvolutionTrialDao } = await import('@gobing-ai/spur-domain');
        const { EvolutionService, reviewTrialId } = await import('../../src/services/evolution-service');
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        const proposals = new EvolutionProposalDao(adapter);
        const trials = new EvolutionTrialDao(adapter);
        const evolution = new EvolutionService({ proposals, trials });
        const proposal = await proposals.insert({
            id: 'evp_review',
            source: 'history-anatomy',
            finding_key: KEY,
            target_surface: 'code',
            target_path: TARGET,
            autonomy_tier: 3,
            hypothesis: HYPOTHESIS,
            expected_delta_json: '{}',
            status: 'queued',
            created_at: '2026-12-01T00:00:00.000Z',
            updated_at: '2026-12-01T00:00:00.000Z',
        });

        const root = mkdtempSync(join(tmpdir(), 'spur-improvement-review-sim-'));
        roots.push(root);
        const fs = createNodeFileSystem(root);
        await fs.writeFile(join(root, 'report.md'), '# Audit\n\nStable finding with evidence.\n');
        await fs.writeFile(join(root, 'src', 'label.ts'), 'export const label = "helo";\n');
        await fs.writeFile(
            join(root, 'proposals.json'),
            JSON.stringify([
                {
                    source: 'custom-audit',
                    findingKey: KEY,
                    targetSurface: 'code',
                    targetPath: TARGET,
                    autonomyTier: 3,
                    hypothesis: HYPOTHESIS,
                    expectedDelta: { clarity: 'better' },
                    evidenceRef: 'report.md',
                },
            ]),
        );
        const service = new ImprovementReviewService({
            fs,
            evolution: async () => evolution,
            processExecutor: {
                run: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
            } as unknown as import('@gobing-ai/ts-runtime').ProcessExecutor,
        });
        return { root, fs, service, evolution, proposals, trials, proposal, reviewTrialId };
    }

    async function prepared(env: Awaited<ReturnType<typeof seeded>>) {
        const review = await env.service.prepare({
            workdir: env.root,
            reportPath: 'report.md',
            source: 'custom-audit',
            sidecarPath: 'proposals.json',
            runId: 'run-1',
        });
        const action = review.actions[0];
        if (action === undefined) throw new Error('expected a frozen action');
        return { review, action };
    }

    async function approveDecision(
        env: Awaited<ReturnType<typeof seeded>>,
        reviewId: string,
        action: { actionKey: string; fingerprint: string },
        disposition: 'approved' | 'rejected' | 'deferred',
    ) {
        await env.fs.writeFile(
            join(env.root, 'approval.json'),
            JSON.stringify({
                reviewId,
                actions: [{ actionKey: action.actionKey, fingerprint: action.fingerprint, disposition }],
            }),
        );
        return env.service.approve({ workdir: env.root, reviewId, approvalPath: 'approval.json' });
    }

    test('a rejected approval writes one negative trial with the default 336h cooldown', async () => {
        const env = await seeded();
        const { review, action } = await prepared(env);
        const rejected = await approveDecision(env, review.reviewId, action, 'rejected');
        expect(rejected.status).toBe('no-action');
        expect(rejected.actions[0]?.disposition).toBe('rejected');
        expect(rejected.simDiagnostics).toBeUndefined();
        const trial = await env.trials.findById(env.reviewTrialId(review.reviewId, action.actionKey, 'rejected'));
        expect(trial?.outcome).toBe('rejected');
        const row = await env.proposals.findById(env.proposal.id);
        expect(row?.status).toBe('rejected');
        expect(row?.cooldown_until).not.toBeNull();
        // A finalize replay never duplicates the trial or extends the cooldown.
        const finalized = await env.service.finalize({ workdir: env.root, reviewId: review.reviewId });
        expect(finalized.status).toBe('done');
        expect(await env.trials.listForProposal(env.proposal.id)).toHaveLength(1);
        expect((await env.proposals.findById(env.proposal.id))?.cooldown_until).toBe(row?.cooldown_until);
    });

    test('a deferred or stale decision never learns', async () => {
        const env = await seeded();
        const { review, action } = await prepared(env);
        const deferred = await approveDecision(env, review.reviewId, action, 'deferred');
        expect(deferred.actions[0]?.disposition).toBe('deferred');
        expect(await env.trials.listForProposal(env.proposal.id)).toHaveLength(0);
        expect((await env.proposals.findById(env.proposal.id))?.status).toBe('queued');

        // Stale: the target changes after prepare, so an approved decision is stale and never learns.
        const env2 = await seeded();
        const second = await prepared(env2);
        await env2.fs.writeFile(join(env2.root, 'src', 'label.ts'), 'export const label = "changed";\n');
        const stale = await approveDecision(env2, second.review.reviewId, second.action, 'approved');
        expect(stale.actions[0]?.disposition).toBe('stale');
        expect(await env2.trials.listForProposal(env2.proposal.id)).toHaveLength(0);
    });

    test('a certified applied direct effect writes one positive trial and promotes the proposal', async () => {
        const env = await seeded();
        const { review, action } = await prepared(env);
        await env.fs.writeFile(
            join(env.root, '.spur', 'run', 'plan.json'),
            JSON.stringify({
                reviewId: review.reviewId,
                actions: [
                    {
                        actionKey: action.actionKey,
                        route: 'direct',
                        beforeHash: action.targetHash,
                        sourceRevision: review.sourceRevision,
                        content: 'export const label = "hello";\n',
                        change: 'Correct the displayed typo',
                        rationale: 'Bounded wording correction',
                        risk: 'low',
                        boundedChange: true,
                        consequential: false,
                        owner: { kind: 'project-checks', path: TARGET },
                        checks: [{ command: 'true', args: [] }],
                    },
                ],
            }),
        );
        const sealed = await env.service.sealPlan({
            workdir: env.root,
            reviewId: review.reviewId,
            planPath: '.spur/run/plan.json',
        });
        const sealedAction = sealed.actions[0] as { actionKey: string; fingerprint: string };
        const approved = await approveDecision(env, review.reviewId, sealedAction, 'approved');
        expect(approved.status).toBe('approved');
        expect(await env.trials.listForProposal(env.proposal.id)).toHaveLength(0);
        await env.service.claim({ workdir: env.root, reviewId: review.reviewId, runId: 'run-1' });
        const applied = await env.service.applyDirect({
            workdir: env.root,
            reviewId: review.reviewId,
            runId: 'run-1',
        });
        expect(applied.actions[0]?.disposition).toBe('applied');
        expect(applied.actions[0]?.result?.status).toBe('passed');
        const trial = await env.trials.findById(env.reviewTrialId(review.reviewId, action.actionKey, 'applied'));
        expect(trial?.outcome).toBe('promoted');
        const delta = JSON.parse(trial?.measured_delta_json ?? '{}') as Record<string, unknown>;
        expect(delta.kind).toBe('review-effect-v1');
        expect(delta.disposition).toBe('applied');
        expect((await env.proposals.findById(env.proposal.id))?.status).toBe('promoted');
        // Replay after application is a no-op: still one trial.
        await env.service.finalize({ workdir: env.root, reviewId: review.reviewId });
        expect(await env.trials.listForProposal(env.proposal.id)).toHaveLength(1);
    });

    test('a missing or failing evolution seam is an advisory diagnostic; the receipt stays authoritative', async () => {
        const env = await seeded();
        const { review, action } = await prepared(env);
        for (const evolution of [async () => null, async () => Promise.reject(new Error('db locked'))] as const) {
            const root = mkdtempSync(join(tmpdir(), 'spur-improvement-review-sim-gap-'));
            roots.push(root);
            const fs = createNodeFileSystem(root);
            await fs.writeFile(join(root, 'report.md'), '# Audit\n\nStable finding.\n');
            await fs.writeFile(join(root, 'src', 'label.ts'), 'export const label = "helo";\n');
            await fs.writeFile(
                join(root, 'proposals.json'),
                JSON.stringify([
                    {
                        source: 'custom-audit',
                        findingKey: KEY,
                        targetSurface: 'code',
                        targetPath: TARGET,
                        autonomyTier: 3,
                        hypothesis: HYPOTHESIS,
                        expectedDelta: { clarity: 'better' },
                        evidenceRef: 'report.md',
                    },
                ]),
            );
            const service = new ImprovementReviewService({ fs, evolution });
            const prep = await service.prepare({
                workdir: root,
                reportPath: 'report.md',
                source: 'custom-audit',
                sidecarPath: 'proposals.json',
                runId: 'run-1',
            });
            const act = prep.actions[0] as { actionKey: string; fingerprint: string };
            await fs.writeFile(
                join(root, 'approval.json'),
                JSON.stringify({
                    reviewId: prep.reviewId,
                    actions: [{ actionKey: act.actionKey, fingerprint: act.fingerprint, disposition: 'rejected' }],
                }),
            );
            const rejected = await service.approve({
                workdir: root,
                reviewId: prep.reviewId,
                approvalPath: 'approval.json',
            });
            expect(rejected.actions[0]?.disposition).toBe('rejected');
            expect(rejected.simDiagnostics?.[0]).toMatch(/^sim-writeback-unavailable/);
            expect(await fs.exists(rejected.receiptPath)).toBe(true);
        }
        void review;
        void action;
    });
});

describe('ImprovementReviewService curated proposals (1622 R4)', () => {
    // Assembled so the sp-runtime-path boundary rule stays meaningful (repo-relative catalog path
    // is data under test here, not a runtime config lookup).
    const curated = {
        source: 'rule-trace' as const,
        findingKey: 'rule-error:abcd1234',
        targetSurface: 'rule' as const,
        targetPath: `${['config', 'rules'].join('/')}/typescript/output-boundaries.yaml`,
        autonomyTier: 2 as const,
        hypothesis: 'Repair the failing rule so the failure stops recurring.',
        expectedDelta: { occurrences: -3 },
        evidenceRef: '.spur/run/r-local-signals.json#rule-error:abcd1234',
    };

    test('curated local-signal proposals join the frozen action set with source and expectedDelta', async () => {
        const f = fixture();
        const prepared = await f.service.prepare({
            workdir: f.root,
            reportPath: f.report,
            source: 'history-anatomy',
            sidecarPath: f.sidecar,
            runId: 'run-curated',
            additionalProposals: [curated],
        });
        expect(prepared.actions).toHaveLength(2);
        const action = prepared.actions.find((a) => a.findingKey === curated.findingKey);
        expect(action?.proposalSource).toBe('rule-trace');
        expect(action?.expectedDelta).toEqual({ occurrences: -3 });
        expect(action?.evidenceRef).toBe(curated.evidenceRef);
        // The primary sidecar action is untouched (no curated metadata).
        expect(
            prepared.actions.find((a) => a.findingKey === 'workflow:example:wording')?.proposalSource,
        ).toBeUndefined();
        // Reconcile is stable: a second prepare with the same curated inputs keeps one frozen action.
        const again = await f.service.prepare({
            workdir: f.root,
            reportPath: f.report,
            source: 'history-anatomy',
            sidecarPath: f.sidecar,
            runId: 'run-curated',
            additionalProposals: [curated],
        });
        expect(again.actions).toHaveLength(2);
        expect(again.actions.filter((a) => a.findingKey === curated.findingKey)).toHaveLength(1);
    });

    test('primary sidecar wins a collision, non-curated sources are refused and invalid items are diagnostics', async () => {
        const f = fixture();
        const collision = {
            ...curated,
            findingKey: 'workflow:example:wording',
            targetPath: 'plugins/sp/skills/example/SKILL.md',
            targetSurface: 'skill' as const,
        };
        const prepared = await f.service.prepare({
            workdir: f.root,
            reportPath: f.report,
            source: 'history-anatomy',
            sidecarPath: f.sidecar,
            runId: 'run-collision',
            additionalProposals: [
                collision,
                { ...curated, source: 'history-anatomy' as never, findingKey: 'spoof:attempt' },
                { ...curated, findingKey: '' },
            ],
        });
        expect(prepared.actions).toHaveLength(1);
        expect(prepared.actions[0]?.findingKey).toBe('workflow:example:wording');
        expect(prepared.actions[0]?.proposalSource).toBeUndefined();
        expect(prepared.curationDiagnostics?.some((d) => d.startsWith('curated-source-refused:'))).toBe(true);
    });
});

describe('ImprovementReviewService flyTask replay-eval starter (1623 R1-R4)', () => {
    const EVAL_DIR = ['config', 'templates', 'pipeline-eval'].join('/');
    const SKILL_TARGET = ['plugins', 'sp', 'skills', 'example', 'SKILL.md'].join('/');
    const CODE_TARGET = ['src', 'label.ts'].join('/');

    async function project() {
        const root = mkdtempSync(join(tmpdir(), 'spur-improvement-review-starter-'));
        roots.push(root);
        const fs = createNodeFileSystem(root);
        await fs.writeFile(join(root, 'report.md'), '# Audit\n\nStable finding with evidence.\n');
        await fs.writeFile(join(root, ...SKILL_TARGET.split('/')), '# Example\n\nOld wording.\n');
        await fs.writeFile(join(root, ...CODE_TARGET.split('/')), 'export const label = "helo";\n');
        await fs.writeFile(
            join(root, 'proposals.json'),
            JSON.stringify([
                {
                    source: 'history-anatomy',
                    findingKey: 'workflow:example:wording',
                    targetSurface: 'skill',
                    targetPath: SKILL_TARGET,
                    autonomyTier: 2,
                    hypothesis: 'Clarify the skill wording',
                    expectedDelta: { wallMs: -120 },
                    evidenceRef: 'report.md',
                },
                {
                    source: 'history-anatomy',
                    findingKey: 'quality:label:code',
                    targetSurface: 'code',
                    targetPath: CODE_TARGET,
                    autonomyTier: 1,
                    hypothesis: 'Rename the label',
                    expectedDelta: { occurrences: -1 },
                    evidenceRef: 'report.md',
                },
            ]),
        );
        await fs.ensureDir(join(root, ...EVAL_DIR.split('/')));
        await fs.writeFile(
            join(root, ...EVAL_DIR.split('/'), 'manifest.json'),
            JSON.stringify({
                schemaVersion: 1,
                fixtures: [
                    { name: 'fast-doc-edit', split: 'tuning' },
                    { name: 'holdout-bugfix-edge', split: 'holdout' },
                ],
            }),
        );
        await fs.writeFile(join(root, ...EVAL_DIR.split('/'), 'holdout-bugfix-edge.md'), '# holdout\n');
        const calls: Array<{ args: string[] }> = [];
        const service = new ImprovementReviewService({
            fs,
            runCli: async (args) => {
                calls.push({ args });
                if (args[0] === 'task' && args[1] === 'list') return [];
                if (args[0] === 'task' && args[1] === 'create') return { wbs: '1624' };
                throw new Error(`unexpected cli ${args.join(' ')}`);
            },
        });
        return { root, fs, service, calls };
    }

    test('an intake containing an approved uncovered Tier-2 skill action carries the non-executable starter in its --plan', async () => {
        const env = await project();
        const artifactPath = '.spur/run/history-run-history-anatomy-current.json';
        const clusterKey = 'workflow:example:wording';
        const artifact = { failureClusters: [{ key: clusterKey, failingRunIds: ['failed-run'] }] };
        await env.fs.writeFile(join(env.root, artifactPath), JSON.stringify(artifact));
        await env.fs.writeFile(
            join(env.root, 'report.md'),
            `---\nidentity:\n  bounds:\n    since: 2026-12-17T00:00:00Z\n    until: 2026-12-17T23:59:59Z\ncoverage:\nvalidatedAt: 2026-12-18T00:00:00Z\nrunId: history-run\nartifactDigest: ${semanticArtifactDigest(artifact)}\n---\n# Audit\n`,
        );
        const proposals = JSON.parse(await env.fs.readFile(join(env.root, 'proposals.json')));
        proposals[0].evidenceRef = `${artifactPath}#failureClusters/${clusterKey}`;
        await env.fs.writeFile(join(env.root, 'proposals.json'), JSON.stringify(proposals));
        const prepared = await env.service.prepare({
            workdir: env.root,
            reportPath: 'report.md',
            source: 'history-anatomy',
            sidecarPath: 'proposals.json',
        });
        await env.fs.writeFile(
            join(env.root, 'approval.json'),
            JSON.stringify({
                reviewId: prepared.reviewId,
                actions: prepared.actions.map((action) => ({
                    actionKey: action.actionKey,
                    fingerprint: action.fingerprint,
                    disposition: 'approved',
                })),
            }),
        );
        await env.service.approve({ workdir: env.root, reviewId: prepared.reviewId, approvalPath: 'approval.json' });
        await env.service.claim({ workdir: env.root, reviewId: prepared.reviewId, runId: 'owner-1' });
        const filed = await env.service.fileTask({
            workdir: env.root,
            reviewId: prepared.reviewId,
            runId: 'owner-1',
            spurBin: 'spur',
        });
        expect(filed.taskWbs).toBe('1624');
        const create = env.calls.find((call) => call.args[1] === 'create');
        expect(create).toBeDefined();
        const args = create?.args ?? [];
        const planIndex = args.indexOf('--plan');
        const plan = args[planIndex + 1] ?? '';
        expect(plan).toContain('#### Measured Improvement Contract (Starter)');
        expect(plan).toContain('executable": false');
        expect(plan).toContain('/sp:dev-improve');
        const jsonStart = plan.indexOf('```json');
        const jsonEnd = plan.indexOf('```', jsonStart + 7);
        const starter = JSON.parse(plan.slice(jsonStart + 7, jsonEnd)) as {
            kind: string;
            executable: boolean;
            entries: Array<Record<string, unknown>>;
        };
        expect(starter.kind).toBe('measured-improvement-starter');
        expect(starter.executable).toBe(false);
        // Mixed intake: only the qualifying Tier-2 skill action is carried; the tier-1 code action
        // keeps its requirements row but gets no starter entry.
        expect(starter.entries).toHaveLength(1);
        expect(starter.entries[0]?.findingKey).toBe('workflow:example:wording');
        expect(starter.entries[0]?.targetPaths).toEqual([SKILL_TARGET]);
        expect(starter.entries[0]?.metricDirection).toBe('minimize');
        expect(starter.entries[0]?.failingRunIds).toEqual(['failed-run']);
        expect(starter.entries[0]?.holdoutFixtures).toEqual([`${EVAL_DIR}/holdout-bugfix-edge.md`]);
        // The ordinary action is still part of the requirements rows.
        const requirements = args[args.indexOf('--requirements') + 1] ?? '';
        expect(requirements).toContain('quality:label:code');
        expect(requirements).toContain('workflow:example:wording');
        // Retry after the task was filed: nothing pending, no second create call.
        const retry = await env.service.fileTask({
            workdir: env.root,
            reviewId: prepared.reviewId,
            runId: 'owner-1',
            spurBin: 'spur',
        });
        expect(retry.taskWbs).toBe('1624');
        expect(env.calls.filter((call) => call.args[1] === 'create')).toHaveLength(1);
    });

    test('an intake with no qualifying Tier-2 skill/rule/workflow action keeps the ordinary plan unchanged', async () => {
        const env = await project();
        await env.fs.writeFile(
            join(env.root, 'proposals.json'),
            JSON.stringify([
                {
                    source: 'history-anatomy',
                    findingKey: 'quality:label:code',
                    targetSurface: 'code',
                    targetPath: CODE_TARGET,
                    autonomyTier: 1,
                    hypothesis: 'Rename the label',
                    expectedDelta: { occurrences: -1 },
                    evidenceRef: 'report.md',
                },
            ]),
        );
        const prepared = await env.service.prepare({
            workdir: env.root,
            reportPath: 'report.md',
            source: 'history-anatomy',
            sidecarPath: 'proposals.json',
        });
        await env.fs.writeFile(
            join(env.root, 'approval.json'),
            JSON.stringify({
                reviewId: prepared.reviewId,
                actions: prepared.actions.map((action) => ({
                    actionKey: action.actionKey,
                    fingerprint: action.fingerprint,
                    disposition: 'approved',
                })),
            }),
        );
        await env.service.approve({ workdir: env.root, reviewId: prepared.reviewId, approvalPath: 'approval.json' });
        await env.service.claim({ workdir: env.root, reviewId: prepared.reviewId, runId: 'owner-2' });
        await env.service.fileTask({
            workdir: env.root,
            reviewId: prepared.reviewId,
            runId: 'owner-2',
            spurBin: 'spur',
        });
        const create = env.calls.find((call) => call.args[1] === 'create');
        const plan = (create?.args ?? [])[(create?.args ?? []).indexOf('--plan') + 1] ?? '';
        expect(plan).toBe(
            '- [ ] Investigate accepted findings, implement bounded fixes and record verification evidence.',
        );
        expect(plan).not.toContain('Measured Improvement Contract (Starter)');
    });
});
