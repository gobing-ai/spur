import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CrossProjectSignal } from '../../src/evolution/cross-project-aggregator';
import {
    createAllowlistedGhPrOpener,
    publishCrossProjectTier2,
    renderCrossProjectReceipt,
} from '../../src/evolution/tier-promotion';
import { EvolutionCrossProjectIngestActionRunner } from '../../src/workflow/actions/evolution';
import { compareParetoMetrics, type ParetoMetricSet } from '../../src/workflow/promotion-evaluation';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

afterEach(() => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop();
        if (dir) rmSync(dir, { recursive: true, force: true });
    }
});

function metrics(verifiedWithoutCorrectionRate: number): ParetoMetricSet {
    return {
        verifiedWithoutCorrectionRate,
        p50WallClockMs: 1000,
        p50TokenCostUsd: 1,
        agentRunCount: 3,
    };
}

function makeSignal(over: Partial<CrossProjectSignal> = {}): CrossProjectSignal {
    return {
        signatureKey: 'abcdef1234567890abcdef1234567890',
        category: 'rule-error',
        artifactId: 'no-direct-process-spawn',
        upstreamPath: 'plugins/sp/skills/code-implementation/SKILL.md',
        projectCount: 2,
        occurrences: 4,
        firstSeen: '2026-11-28T00:00:00.000Z',
        lastSeen: '2026-11-29T00:00:00.000Z',
        crossProject: true,
        excerpts: ['Redacted error in <project>/src/a.ts'],
        ...over,
    };
}

function setupSpurRepo(name = '@gobing-ai/spur'): string {
    const root = makeTempDir('spur-repo-1499-');
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name }), 'utf8');
    mkdirSync(join(root, '.spur', 'evolution', 'signals'), { recursive: true });
    return root;
}

describe('cross-project Tier-2 PR factory (1499)', () => {
    test('AC4: refuses projectCount: 1 or missing sidecar with recorded root cause and creates no task or PR', async () => {
        const root = setupSpurRepo();
        const cmp = compareParetoMetrics(metrics(0.5), metrics(0.8));
        const rejected: string[] = [];
        let tasksCreated = 0;
        let prsOpened = 0;

        const missing = await publishCrossProjectTier2({
            projectRoot: root,
            proposalId: 'evp-1',
            trialId: 'evp-1-1',
            hypothesis: 'Fix skill',
            targetPath: 'plugins/sp/skills/code-implementation/SKILL.md',
            laneBranch: 'sp/run-evp-1-1',
            receiptPath: '.spur/evolution/receipts/evp-1-1.json',
            sidecarPath: '.spur/evolution/signals/missing.json',
            tier2Pr: true,
            tuningComparison: cmp,
            holdoutComparison: cmp,
            checkSimNoRepeat: async () => true,
            recordRejected: async (rc) => {
                rejected.push(rc);
            },
            disposeLane: async () => {},
            createTask: async () => {
                tasksCreated += 1;
                return { wbs: '1600' };
            },
            openPullRequest: async () => {
                prsOpened += 1;
                return { url: 'https://example.test/pr/1' };
            },
        });
        expect(missing).toMatchObject({ ok: false, rootCause: 'cross-project-evidence-missing' });

        const singleSidecar = '.spur/evolution/signals/single.json';
        writeFileSync(
            join(root, singleSidecar),
            JSON.stringify(makeSignal({ projectCount: 1, crossProject: false })),
            'utf8',
        );
        const single = await publishCrossProjectTier2({
            projectRoot: root,
            proposalId: 'evp-2',
            trialId: 'evp-2-1',
            hypothesis: 'Fix skill',
            targetPath: 'plugins/sp/skills/code-implementation/SKILL.md',
            laneBranch: 'sp/run-evp-2-1',
            receiptPath: '.spur/evolution/receipts/evp-2-1.json',
            sidecarPath: singleSidecar,
            tier2Pr: true,
            tuningComparison: cmp,
            holdoutComparison: cmp,
            checkSimNoRepeat: async () => true,
            recordRejected: async (rc) => {
                rejected.push(rc);
            },
            disposeLane: async () => {},
            createTask: async () => {
                tasksCreated += 1;
                return { wbs: '1601' };
            },
            openPullRequest: async () => {
                prsOpened += 1;
                return { url: 'https://example.test/pr/2' };
            },
        });
        expect(single).toMatchObject({ ok: false, rootCause: 'single-project-only' });
        expect(rejected).toEqual(['cross-project-evidence-missing', 'single-project-only']);
        expect(tasksCreated).toBe(0);
        expect(prsOpened).toBe(0);
    });

    test('AC5 & R5/R7: creates task with receipt sections, runs allowlisted gh pr create without merge/--auto, and falls back to task on gh failure', async () => {
        const root = setupSpurRepo();
        const signal = makeSignal();
        const sidecarPath = `.spur/evolution/signals/${signal.signatureKey}.json`;
        writeFileSync(join(root, sidecarPath), JSON.stringify(signal), 'utf8');
        const cmp = compareParetoMetrics(metrics(0.5), metrics(0.8));

        const rendered = renderCrossProjectReceipt({
            signal,
            sidecarPath,
            receiptPath: '.spur/evolution/receipts/evp-3-1.json',
            simPassed: true,
            tuningComparison: cmp,
            holdoutComparison: cmp,
        });
        expect(Buffer.byteLength(rendered, 'utf8')).toBeLessThanOrEqual(60_000);
        expect(rendered).toContain(signal.signatureKey);
        expect(rendered).toContain('## Redacted Excerpts');
        expect(rendered).toContain('## Pareto Evaluation');
        expect(rendered).not.toContain('/tmp/');

        const ghInvocations: Array<{ cmd: string; args: readonly string[] }> = [];
        const createdBodies: string[] = [];
        const okRes = await publishCrossProjectTier2({
            projectRoot: root,
            proposalId: 'evp-3',
            trialId: 'evp-3-1',
            hypothesis: 'Fix skill',
            targetPath: signal.upstreamPath ?? '',
            laneBranch: 'sp/run-evp-3-1',
            receiptPath: '.spur/evolution/receipts/evp-3-1.json',
            sidecarPath,
            tier2Pr: true,
            tuningComparison: cmp,
            holdoutComparison: cmp,
            checkSimNoRepeat: async () => true,
            recordRejected: async () => {},
            disposeLane: async () => {},
            createTask: async (input) => {
                createdBodies.push(input.body);
                return { wbs: '1602' };
            },
            openPullRequest: createAllowlistedGhPrOpener(signal.signatureKey, async (cmd, args) => {
                ghInvocations.push({ cmd, args });
                if (cmd === 'gh') return { exitCode: 0, stdout: 'https://github.com/org/repo/pull/42\n', stderr: '' };
                return { exitCode: 0, stdout: '', stderr: '' };
            }),
        });
        expect(okRes).toMatchObject({
            ok: true,
            taskWbs: '1602',
            prUrl: 'https://github.com/org/repo/pull/42',
            prError: null,
        });
        expect(createdBodies[0]).toContain(signal.signatureKey);
        const ghCalls = ghInvocations.filter((c) => c.cmd === 'gh');
        expect(ghCalls).toHaveLength(1);
        expect(ghCalls[0]?.args.slice(0, 2)).toEqual(['pr', 'create']);
        expect(ghCalls[0]?.args).not.toContain('merge');
        expect(ghCalls[0]?.args).not.toContain('--auto');

        // gh failure still yields the Spur task
        const fallbackRes = await publishCrossProjectTier2({
            projectRoot: root,
            proposalId: 'evp-4',
            trialId: 'evp-4-1',
            hypothesis: 'Fix skill',
            targetPath: signal.upstreamPath ?? '',
            laneBranch: 'sp/run-evp-4-1',
            receiptPath: '.spur/evolution/receipts/evp-4-1.json',
            sidecarPath,
            tier2Pr: true,
            tuningComparison: cmp,
            holdoutComparison: cmp,
            checkSimNoRepeat: async () => true,
            recordRejected: async () => {},
            disposeLane: async () => {},
            createTask: async () => ({ wbs: '1603' }),
            openPullRequest: createAllowlistedGhPrOpener(signal.signatureKey, async (cmd) => {
                if (cmd === 'gh') return { exitCode: 1, stdout: '', stderr: 'offline' };
                return { exitCode: 0, stdout: '', stderr: '' };
            }),
        });
        expect(fallbackRes).toMatchObject({ ok: true, taskWbs: '1603', prUrl: null });
        if (fallbackRes.ok) expect(fallbackRes.prError).toContain('offline');
    });

    test('AC6: cross-project-ingest skips when crossProject is false or outside @gobing-ai/spur', async () => {
        let ingestedCalls = 0;
        const spurRoot = setupSpurRepo('@gobing-ai/spur');
        const otherRoot = setupSpurRepo('downstream-app');

        const disabledRunner = new EvolutionCrossProjectIngestActionRunner({
            crossProjectEnabled: () => false,
            repoRoot: spurRoot,
            ingestCrossProject: async () => {
                ingestedCalls += 1;
                return { ingested: 1 };
            },
        });
        expect(await disabledRunner.execute()).toEqual({
            ok: true,
            data: { ingested: 0, skipped: 'cross-project-disabled' },
        });

        const downstreamRunner = new EvolutionCrossProjectIngestActionRunner({
            crossProjectEnabled: () => true,
            repoRoot: otherRoot,
            ingestCrossProject: async () => {
                ingestedCalls += 1;
                return { ingested: 1 };
            },
        });
        expect(await downstreamRunner.execute()).toEqual({
            ok: true,
            data: { ingested: 0, skipped: 'not-source-repo' },
        });
        expect(ingestedCalls).toBe(0);
    });
});
