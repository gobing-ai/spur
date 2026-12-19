import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import {
    buildMeasuredImprovementStarter,
    deriveMetricIntent,
    isSafeRelativeContractPath,
    loadHoldoutFixtures,
    measuredImprovementStarterSchema,
    renderPlanWithStarter,
    type StarterSourceAction,
} from '../../src/services/improvement-review-contract-handoff';
import { normalizeMeasuredImprovementContract } from '../../src/workflow/improvement/contract';

const roots: string[] = [];
afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const EVAL_DIR = ['config', 'templates', 'pipeline-eval'].join('/');
// Assembled so the sp-runtime-path boundary rule stays meaningful (repo-relative targets are data
// under test here, not runtime config lookups).
const RULES_DIR = ['config', 'rules'].join('/');
const WORKFLOWS_DIR = ['config', 'workflows'].join('/');

function fixtureRoot(opts: { manifest?: string | null; holdouts?: string[] } = {}): string {
    const root = mkdtempSync(join(tmpdir(), 'spur-contract-handoff-'));
    roots.push(root);
    const holdouts = opts.holdouts ?? ['holdout-bugfix-edge', 'holdout-feature-integration'];
    for (const dir of [EVAL_DIR]) mkdirSync(join(root, ...dir.split('/')), { recursive: true });
    if (opts.manifest !== null) {
        writeFileSync(
            join(root, ...EVAL_DIR.split('/'), 'manifest.json'),
            opts.manifest ??
                JSON.stringify({
                    schemaVersion: 1,
                    fixtures: [
                        { name: 'fast-doc-edit', split: 'tuning' },
                        ...holdouts.map((name) => ({ name, split: 'holdout' })),
                    ],
                }),
        );
        for (const name of holdouts) {
            writeFileSync(join(root, ...EVAL_DIR.split('/'), `${name}.md`), `# ${name}\nfixture\n`);
        }
    }
    return root;
}

function action(over: Partial<StarterSourceAction> = {}): StarterSourceAction {
    return {
        actionKey: 'ir-action-aaa',
        findingKey: 'workflow:agents-md:navigation',
        targetSurface: 'skill',
        targetPath: 'plugins/sp/skills/example/SKILL.md',
        evidenceRef: 'docs/report/2026-12-17-history-anatomy.md',
        autonomyTier: 2,
        route: 'task',
        disposition: 'approved',
        expectedDelta: { wallMs: -120 },
        failingRunIds: ['run-1', 'run-2'],
        ...over,
    };
}

describe('buildMeasuredImprovementStarter (1623 R1-R3)', () => {
    test('builds one non-executable entry per eligible Tier-2 skill/rule/workflow action with manifest holdouts', async () => {
        const root = fixtureRoot();
        const fs = createNodeFileSystem(root);
        const result = await buildMeasuredImprovementStarter({
            reviewId: 'ir-1',
            workdir: root,
            fs,
            actions: [
                action(),
                action({
                    actionKey: 'ir-action-bbb',
                    findingKey: 'rule-error:abc',
                    targetSurface: 'rule',
                    targetPath: `${RULES_DIR}/typescript/no-console-output.yaml`,
                    expectedDelta: { occurrences: -3 },
                    failingRunIds: undefined,
                }),
                action({
                    actionKey: 'ir-action-ccc',
                    findingKey: 'workflow:other:x',
                    targetSurface: 'workflow',
                    targetPath: `${WORKFLOWS_DIR}/x.yaml`,
                }),
            ],
        });
        expect(result.diagnostics).toEqual([]);
        const starter = result.starter;
        expect(starter?.kind).toBe('measured-improvement-starter');
        expect(starter?.executable).toBe(false);
        expect(starter?.schemaVersion).toBe(1);
        expect(starter?.entries.map((e) => e.actionKey)).toEqual(['ir-action-aaa', 'ir-action-bbb', 'ir-action-ccc']);
        const first = starter?.entries[0];
        expect(first?.targetPaths).toEqual(['plugins/sp/skills/example/SKILL.md']);
        expect(first?.findingKey).toBe('workflow:agents-md:navigation');
        expect(first?.evidenceRef).toBe('docs/report/2026-12-17-history-anatomy.md');
        expect(first?.expectedDelta).toEqual({ wallMs: -120 });
        expect(first?.failingRunIds).toEqual(['run-1', 'run-2']);
        expect(first?.tuningSeeds).toEqual([
            { runId: 'run-1', evidenceRef: 'docs/report/2026-12-17-history-anatomy.md' },
            { runId: 'run-2', evidenceRef: 'docs/report/2026-12-17-history-anatomy.md' },
        ]);
        expect(first?.holdoutFixtures).toEqual([
            `${EVAL_DIR}/holdout-bugfix-edge.md`,
            `${EVAL_DIR}/holdout-feature-integration.md`,
        ]);
        expect(first?.metricName).toBe('wallMs');
        expect(first?.metricDirection).toBe('minimize');
        expect(first?.requiredBindings).toContain('evaluator');
        expect(first?.requiredBindings).not.toContain('tuning-seeds-unresolved');
        // Missing verified run ids stay explicitly unbound, never guessed.
        expect(starter?.entries[1]?.failingRunIds).toEqual([]);
        expect(starter?.entries[1]?.requiredBindings).toContain('tuning-seeds-unresolved');
        expect(measuredImprovementStarterSchema.safeParse(starter).success).toBe(true);
    });

    test('ordinary code surfaces, other tiers, direct routes and non-approved actions are excluded', async () => {
        const root = fixtureRoot();
        const fs = createNodeFileSystem(root);
        const excluded = await buildMeasuredImprovementStarter({
            reviewId: 'ir-1',
            workdir: root,
            fs,
            actions: [
                action({ actionKey: 'code', targetSurface: 'code' }),
                action({ actionKey: 'tier1', autonomyTier: 1 }),
                action({ actionKey: 'tier3', autonomyTier: 3 }),
                action({ actionKey: 'direct', route: 'direct' }),
                action({ actionKey: 'proposed', disposition: 'proposed' }),
                action({ actionKey: 'linked', disposition: 'linked' }),
            ],
        });
        expect(excluded.starter).toBeNull();
        expect(excluded.diagnostics).toEqual([]);
    });

    test('metric orientation is inferred only from exactly one unambiguous nonzero numeric delta', () => {
        expect(deriveMetricIntent({ occurrences: -3 })).toEqual({
            metricName: 'occurrences',
            metricDirection: 'minimize',
        });
        expect(deriveMetricIntent({ formed: 2 })).toEqual({ metricName: 'formed', metricDirection: 'maximize' });
        expect(deriveMetricIntent({ occurrences: 0 })).toEqual({ metricName: null, metricDirection: null });
        expect(deriveMetricIntent({ a: -1, b: 2 })).toEqual({ metricName: null, metricDirection: null });
        expect(deriveMetricIntent({ label: 'lower' })).toEqual({ metricName: null, metricDirection: null });
        expect(deriveMetricIntent(undefined)).toEqual({ metricName: null, metricDirection: null });
    });

    test('missing or malformed manifest, unsafe target paths and unresolved bindings are diagnostics', async () => {
        const root = fixtureRoot({ manifest: null });
        const fs = createNodeFileSystem(root);
        const noManifest = await buildMeasuredImprovementStarter({
            reviewId: 'ir-1',
            workdir: root,
            fs,
            actions: [action({ failingRunIds: undefined, expectedDelta: { a: 1, b: 1 } })],
        });
        expect(noManifest.starter?.entries[0]?.holdoutFixtures).toEqual([]);
        expect(noManifest.diagnostics).toContain('pipeline-eval-manifest-unavailable');
        expect(noManifest.starter?.entries[0]?.requiredBindings).toEqual(
            expect.arrayContaining([
                'holdout-cases-unresolved',
                'metric-direction-unresolved',
                'tuning-seeds-unresolved',
            ]),
        );

        const malformedRoot = fixtureRoot({ manifest: '{not-json' });
        const malformed = await loadHoldoutFixtures(createNodeFileSystem(malformedRoot));
        expect(malformed.fixtures).toEqual([]);
        expect(malformed.diagnostics).toEqual(['pipeline-eval-manifest-malformed']);

        const unsafe = await buildMeasuredImprovementStarter({
            reviewId: 'ir-1',
            workdir: fixtureRoot(),
            fs,
            actions: [action({ targetPath: '../escape.md' }), action({ actionKey: 'abs', targetPath: '/etc/passwd' })],
        });
        expect(unsafe.starter).toBeNull();
        expect(unsafe.diagnostics.filter((d) => d.startsWith('starter-target-unsafe:'))).toHaveLength(2);
        expect(isSafeRelativeContractPath('plugins/sp/a.md')).toBe(true);
        expect(isSafeRelativeContractPath('plugins\\sp\\a.md')).toBe(false);
        expect(isSafeRelativeContractPath('a/../b')).toBe(false);
        expect(isSafeRelativeContractPath('')).toBe(false);
    });

    test('the starter is rejected as an executable contract; a fully bound fixture is accepted by the normalizer', async () => {
        const root = fixtureRoot();
        const result = await buildMeasuredImprovementStarter({
            reviewId: 'ir-1',
            workdir: root,
            fs: createNodeFileSystem(root),
            actions: [action()],
        });
        expect(() => normalizeMeasuredImprovementContract(result.starter)).toThrow();

        const runnable = normalizeMeasuredImprovementContract({
            targetPaths: ['plugins/sp/skills/example/SKILL.md'],
            inputPaths: ['docs/report/2026-12-17-history-anatomy.md'],
            evaluatorPaths: ['packages/app/src/workflow/improvement/contract.ts'],
            evaluator: { command: 'bun', args: ['run', 'evaluate'] },
            metric: 'minimize',
            minGain: 1,
            repetitions: 2,
            maxAttempts: 3,
            maxWallClockMs: 600000,
            evaluationTimeoutMs: 60000,
            maxConsecutiveMisses: 2,
        });
        expect(runnable.metric).toBe('minimize');
        expect(runnable.evaluator).toEqual({ command: 'bun', args: ['run', 'evaluate'] });
    });

    test('renderPlanWithStarter appends the level-4 starter block and the explicit operator instruction', () => {
        const base = '- [ ] Investigate accepted findings, implement bounded fixes and record verification evidence.';
        const rendered = renderPlanWithStarter(base, {
            schemaVersion: 1,
            kind: 'measured-improvement-starter',
            executable: false,
            reviewId: 'ir-1',
            entries: [],
        });
        expect(rendered.startsWith(base)).toBe(true);
        expect(rendered).toContain('#### Measured Improvement Contract (Starter)');
        expect(rendered).toContain('```json');
        expect(rendered).toContain('"executable": false');
        expect(rendered).toContain('/sp:dev-improve');
        expect(renderPlanWithStarter(base, null)).toBe(base);
    });
});
