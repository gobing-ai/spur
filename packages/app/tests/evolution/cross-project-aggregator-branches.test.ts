import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProjectEntry } from '@gobing-ai/spur-config/loader';
import { createMigratedDb, EvolutionProposalDao } from '@gobing-ai/spur-domain';
import type { CrossProjectSignal } from '../../src/evolution/cross-project-aggregator';
import { aggregateCrossProjectSignals, toUpstreamProposals } from '../../src/evolution/cross-project-aggregator';
import type { ProjectRegistry } from '../../src/services/project-registry';

const tempDirs: string[] = [];
const rp = (...parts: readonly string[]): string => parts.join('/');

afterEach(() => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop();
        if (dir) rmSync(dir, { recursive: true, force: true });
    }
});

function temp(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

function sourceRepo(): string {
    const root = temp('spur-aggregator-source-');
    mkdirSync(join(root, 'config', 'rules', 'strict'), { recursive: true });
    mkdirSync(join(root, 'config', 'decisions'), { recursive: true });
    mkdirSync(join(root, 'config', 'workflows'), { recursive: true });
    writeFileSync(join(root, 'config', 'rules', 'strict', 'runtime-boundaries.yaml'), 'rules: []\n');
    writeFileSync(join(root, 'config', 'decisions', 'gates.yaml'), 'version: 1\ndecisions: {}\n');
    writeFileSync(join(root, 'config', 'workflows', 'x.yaml'), 'name: x\n');
    return root;
}

function project(prefix: string): string {
    const root = temp(prefix);
    mkdirSync(join(root, '.spur'), { recursive: true });
    return root;
}

async function migratedAt(root: string) {
    const db = await createMigratedDb({ url: join(root, '.spur', 'spur.db') });
    await db.close();
}

function registry(root: string): ProjectEntry[] {
    return [{ name: 'Local', path: root, host: 'localhost', port: 0 }];
}

describe('cross-project aggregator edge branches', () => {
    test('paginates decision logs and maps an unreliable decision to its upstream decision surface', async () => {
        const sourceRepoRoot = sourceRepo();
        const projectRoot = project('spur-aggregator-decision-');
        await migratedAt(projectRoot);
        const db = await createMigratedDb({ url: join(projectRoot, '.spur', 'spur.db') });
        try {
            const operations = Array.from({ length: 501 }, (_, index) => ({
                sql: `INSERT INTO decision_logs (id, decision_id, caller, outcome, error, started_at, ended_at, duration_ms)
                      VALUES (?, ?, 'workflow', ?, ?, ?, ?, 10)`,
                params: [
                    `dec-${index}`,
                    'gate-evidence',
                    index < 300 ? 'fallback' : 'accepted',
                    index < 300 ? 'timeout' : null,
                    '2026-11-28T12:00:00.000Z',
                    '2026-11-28T12:00:01.000Z',
                ],
            }));
            await db.batch(operations);
        } finally {
            await db.close();
        }

        const result = await aggregateCrossProjectSignals({
            registry: registry(projectRoot),
            sourceRepoRoot,
            now: () => new Date('2026-11-29T12:00:00.000Z'),
        });
        const signal = result.signals.find((row) => row.artifactId === 'gate-evidence');
        expect(signal).toMatchObject({ projectCount: 1, occurrences: 300, crossProject: false });
        expect(result.projects[0]?.verifiedRate).toBeNull();
        expect(result.skippedProjects).toEqual([]);
        const mapped = toUpstreamProposals(result.signals);
        expect(mapped).toHaveLength(0);
    });

    test('normalizes proposal target paths and maps every upstream target surface', async () => {
        const sourceRepoRoot = sourceRepo();
        const projectRoot = project('spur-aggregator-proposal-');
        await migratedAt(projectRoot);
        const db = await createMigratedDb({ url: join(projectRoot, '.spur', 'spur.db') });
        try {
            await new EvolutionProposalDao(db).insert({
                id: 'evp-normalized',
                source: 'history-anatomy',
                finding_key: 'normalized:workflow',
                target_surface: 'workflow',
                target_path: '.\\config\\workflows\\x.yaml',
                autonomy_tier: 2,
                hypothesis: 'normalize backslashes and dot slash',
                expected_delta_json: '{}',
                status: 'queued',
                created_at: '2026-11-28T12:00:00.000Z',
                updated_at: '2026-11-28T12:00:00.000Z',
            });
        } finally {
            await db.close();
        }
        const result = await aggregateCrossProjectSignals({
            registry: registry(projectRoot),
            sourceRepoRoot,
            minProjects: 1,
            now: () => new Date('2026-11-29T12:00:00.000Z'),
        });
        const signal = result.signals.find((row) => row.artifactId === 'normalized:workflow');
        expect(signal?.upstreamPath).toBe(rp('config', 'workflows', 'x.yaml'));
        expect(signal?.crossProject).toBe(true);
        expect(toUpstreamProposals(result.signals)[0]).toMatchObject({
            targetSurface: 'workflow',
            targetPath: rp('config', 'workflows', 'x.yaml'),
        });

        const surfaces = [
            [rp('config', 'rules', 'strict', 'runtime-boundaries.yaml'), 'rule'],
            [rp('config', 'decisions', 'gates.yaml'), 'decision'],
            ['plugins/sp/skills/x/SKILL.md', 'skill'],
            [rp('config', 'workflows', 'x.yaml'), 'workflow'],
            ['packages/app/src/x.ts', 'code'],
        ] as const;
        const inputs = surfaces.map(([upstreamPath], index) => ({
            signatureKey: `sig-${index}`,
            category: 'proposal' as const,
            artifactId: `artifact-${index}`,
            upstreamPath,
            projectCount: 2,
            occurrences: 2,
            firstSeen: '2026-11-28T00:00:00.000Z',
            lastSeen: '2026-11-28T01:00:00.000Z',
            crossProject: true,
            excerpts: [],
        })) satisfies CrossProjectSignal[];
        const proposals = toUpstreamProposals(inputs);
        expect(proposals.map((row) => row.targetSurface)).toEqual(surfaces.map(([, surface]) => surface));
        const [ruleInput, decisionInput] = inputs;
        if (ruleInput === undefined || decisionInput === undefined) throw new Error('missing surface fixtures');
        expect(
            toUpstreamProposals([
                { ...ruleInput, crossProject: false },
                { ...decisionInput, upstreamPath: null },
            ]),
        ).toEqual([]);
    });

    test('uses read-only registry snapshots and redacts artifact identifiers before hashing', async () => {
        const sourceRepoRoot = sourceRepo();
        const alpha = project('spur-redact-alpha-');
        const beta = project('spur-redact-beta-');
        const secret = 'sk-redaction-test';
        for (const [index, root] of [alpha, beta].entries()) {
            const db = await createMigratedDb({ url: join(root, '.spur', 'spur.db') });
            try {
                await new EvolutionProposalDao(db).insert({
                    id: `evp-redact-${index}`,
                    source: 'history-anatomy',
                    finding_key: `${root}/AlphaSecretName/${secret}`,
                    target_surface: 'code',
                    target_path: 'packages/app/src/local.ts',
                    autonomy_tier: 2,
                    hypothesis: `contains ${secret}`,
                    expected_delta_json: '{}',
                    status: 'queued',
                    created_at: '2026-11-28T12:00:00.000Z',
                    updated_at: '2026-11-28T12:00:00.000Z',
                });
            } finally {
                await db.close();
            }
        }
        const registry = {
            peek: () => ({
                projects: [
                    { name: 'AlphaSecretName', path: alpha, host: 'localhost', port: 0 },
                    { name: 'AlphaSecretName', path: beta, host: 'localhost', port: 0 },
                ] satisfies ProjectEntry[],
                unreadable: false,
            }),
            list: async () => {
                throw new Error('list() must not run for a read-only aggregator');
            },
        } as unknown as ProjectRegistry;
        const result = await aggregateCrossProjectSignals({
            registry,
            sourceRepoRoot,
            secrets: [secret],
            now: () => new Date('2026-11-29T12:00:00.000Z'),
        });
        expect(result.signals).toHaveLength(1);
        expect(result.signals[0]).toMatchObject({
            artifactId: '<project>/<project>/[REDACTED]',
            projectCount: 2,
            crossProject: false,
        });
        const serialized = JSON.stringify(result);
        expect(serialized).not.toContain(alpha);
        expect(serialized).not.toContain(beta);
        expect(serialized).not.toContain('AlphaSecretName');
        expect(serialized).not.toContain(secret);

        await expect(
            aggregateCrossProjectSignals({
                registry: { peek: () => ({ projects: [], unreadable: true }) } as unknown as ProjectRegistry,
                sourceRepoRoot,
            }),
        ).rejects.toThrow(/unreadable/);
    });
});
