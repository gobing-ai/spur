import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProjectEntry } from '@gobing-ai/spur-config/loader';
import { createMigratedDb, openExistingDb } from '@gobing-ai/spur-domain';
import { aggregateCrossProjectSignals, toUpstreamProposals } from '../../src/evolution/cross-project-aggregator';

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

function makeSourceRepo(): string {
    const repo = makeTempDir('spur-src-');
    mkdirSync(join(repo, 'config', 'rules', 'strict'), { recursive: true });
    mkdirSync(join(repo, 'config', 'decisions'), { recursive: true });
    writeFileSync(
        join(repo, 'config', 'rules', 'strict', 'runtime-boundaries.yaml'),
        'rules:\n  - id: no-direct-process-spawn\n    severity: error\n',
        'utf8',
    );
    writeFileSync(
        join(repo, 'config', 'decisions', 'gates.yaml'),
        'version: 1\ndecisions:\n  gate-evidence:\n    type: choice\n',
        'utf8',
    );
    return repo;
}

async function seedRuleFailure(dbPath: string, ruleId: string, errorText: string, startedAt: string): Promise<void> {
    const db = await createMigratedDb({ url: dbPath });
    try {
        const runId = `run-${Math.random().toString(36).slice(2, 10)}`;
        await db.run(
            `INSERT INTO rule_runs (id, preset, source_kind, status, rule_count, finding_count, fix_count, applied_fix_count, fix_mode, dry_run, started_at, created_at, updated_at, metadata_json)
             VALUES (?, 'strict', 'cli', 'failed', 1, 0, 0, 0, 'off', 0, ?, ?, ?, '{}')`,
            runId,
            startedAt,
            startedAt,
            startedAt,
        );
        await db.run(
            `INSERT INTO rule_eval_runs (id, run_id, rule_id, severity, evaluator, status, finding_count, fix_count, error, started_at, completed_at, created_at, updated_at)
             VALUES (?, ?, ?, 'error', 'forbidden-import', 'failed', 0, 0, ?, ?, ?, ?, ?)`,
            `eval-${Math.random().toString(36).slice(2, 10)}`,
            runId,
            ruleId,
            errorText,
            startedAt,
            startedAt,
            startedAt,
            startedAt,
        );
    } finally {
        await db.close();
    }
}

async function seedUnreliableDecision(dbPath: string, decisionId: string, startedAt: string): Promise<void> {
    const db = await createMigratedDb({ url: dbPath });
    try {
        for (let i = 0; i < 5; i += 1) {
            const outcome = i < 3 ? 'fallback' : 'accepted';
            await db.run(
                `INSERT INTO decision_logs (id, decision_id, caller, outcome, error, started_at, ended_at, duration_ms)
                 VALUES (?, ?, 'workflow', ?, ?, ?, ?, 10)`,
                `dec-${i}-${Math.random().toString(36).slice(2, 8)}`,
                decisionId,
                outcome,
                outcome === 'fallback' ? 'timeout' : null,
                startedAt,
                startedAt,
            );
        }
    } finally {
        await db.close();
    }
}

describe('aggregateCrossProjectSignals (1497)', () => {
    test('AC5: flags >=2-project bundled rule failures as crossProject, keeps single-project local, and redacts paths/names/secrets', async () => {
        const sourceRepoRoot = makeSourceRepo();
        const now = new Date('2026-11-29T12:00:00.000Z');
        const recent = '2026-11-28T12:00:00.000Z';

        const p1 = makeTempDir('proj-alpha-');
        const p2 = makeTempDir('proj-beta-');
        const p3 = makeTempDir('proj-gamma-');
        mkdirSync(join(p1, '.spur'), { recursive: true });
        mkdirSync(join(p2, '.spur'), { recursive: true });
        mkdirSync(join(p3, '.spur'), { recursive: true });

        const secret = 'sk-super-secret-token-9999';
        await seedRuleFailure(
            join(p1, '.spur', 'spur.db'),
            'no-direct-process-spawn',
            `Crash in AlphaSecretName at ${p1}/src/a.ts under ${homedir()}/work with ${secret}`,
            recent,
        );
        await seedRuleFailure(
            join(p2, '.spur', 'spur.db'),
            'no-direct-process-spawn',
            `Crash in BetaSecretName at ${p2}/src/b.ts`,
            recent,
        );
        await seedUnreliableDecision(join(p3, '.spur', 'spur.db'), 'gate-evidence', recent);

        const registry: ProjectEntry[] = [
            { name: 'AlphaSecretName', path: p1, host: 'localhost', port: 0 },
            { name: 'BetaSecretName', path: p2, host: 'localhost', port: 0 },
            { name: 'GammaSecretName', path: p3, host: 'localhost', port: 0 },
        ];

        const result = await aggregateCrossProjectSignals({
            registry,
            sourceRepoRoot,
            now: () => now,
            secrets: [secret],
            resolveGitRootCommit: async (dir) => `root-${dir}`,
            readVerifiedRate: async () => 0.9,
        });

        expect(result.projects).toHaveLength(3);
        expect(result.skippedProjects).toHaveLength(0);

        const ruleSignal = result.signals.find((s) => s.artifactId === 'no-direct-process-spawn');
        expect(ruleSignal).toBeDefined();
        expect(ruleSignal?.projectCount).toBe(2);
        expect(ruleSignal?.occurrences).toBe(2);
        expect(ruleSignal?.crossProject).toBe(true);
        expect(ruleSignal?.upstreamPath).toBe(['config', 'rules', 'strict', 'runtime-boundaries.yaml'].join('/'));

        const decisionSignal = result.signals.find((s) => s.artifactId === 'gate-evidence');
        expect(decisionSignal).toBeDefined();
        expect(decisionSignal?.projectCount).toBe(1);
        expect(decisionSignal?.crossProject).toBe(false);

        const serialized = JSON.stringify(result);
        expect(serialized).not.toContain(p1);
        expect(serialized).not.toContain(p2);
        expect(serialized).not.toContain(p3);
        expect(serialized).not.toContain(homedir());
        expect(serialized).not.toContain('AlphaSecretName');
        expect(serialized).not.toContain('BetaSecretName');
        expect(serialized).not.toContain('GammaSecretName');
        expect(serialized).not.toContain(secret);

        // R5: toUpstreamProposals emits only crossProject && upstreamPath
        const proposals = toUpstreamProposals(result.signals);
        expect(proposals).toHaveLength(1);
        expect(proposals[0]).toMatchObject({
            source: 'cross-project-aggregator',
            findingKey: ruleSignal?.signatureKey,
            targetSurface: 'rule',
            targetPath: ['config', 'rules', 'strict', 'runtime-boundaries.yaml'].join('/'),
            evidenceRef: `.spur/evolution/signals/${ruleSignal?.signatureKey}.json`,
        });
    });

    test('AC6: skips missing, unmigrated, remote, and locked DBs, and collapses clones sharing a git root commit', async () => {
        const sourceRepoRoot = makeSourceRepo();
        const now = new Date('2026-11-29T12:00:00.000Z');
        const recent = '2026-11-28T12:00:00.000Z';

        const missingDir = makeTempDir('proj-missing-');
        const unmigratedDir = makeTempDir('proj-unmigrated-');
        const lockedDir = makeTempDir('proj-locked-');
        const cloneA = makeTempDir('proj-clone-a-');
        const cloneB = makeTempDir('proj-clone-b-');

        mkdirSync(join(unmigratedDir, '.spur'), { recursive: true });
        const unmigratedDb = await openExistingDb(join(unmigratedDir, '.spur', 'spur.db'));
        await unmigratedDb.exec('CREATE TABLE IF NOT EXISTS unrelated_table (id TEXT PRIMARY KEY)');
        await unmigratedDb.close();

        mkdirSync(join(lockedDir, '.spur'), { recursive: true });
        writeFileSync(join(lockedDir, '.spur', 'spur.db'), '');

        mkdirSync(join(cloneA, '.spur'), { recursive: true });
        mkdirSync(join(cloneB, '.spur'), { recursive: true });
        await seedRuleFailure(join(cloneA, '.spur', 'spur.db'), 'no-direct-process-spawn', 'err A', recent);
        await seedRuleFailure(join(cloneB, '.spur', 'spur.db'), 'no-direct-process-spawn', 'err B', recent);

        const registry: ProjectEntry[] = [
            { name: 'RemoteProj', path: '/remote/path', host: 'remote.example.com', port: 3000 },
            { name: 'MissingProj', path: missingDir, host: 'localhost', port: 0 },
            { name: 'UnmigratedProj', path: unmigratedDir, host: 'localhost', port: 0 },
            { name: 'LockedProj', path: lockedDir, host: 'localhost', port: 0 },
            { name: 'CloneA', path: cloneA, host: 'localhost', port: 0 },
            { name: 'CloneB', path: cloneB, host: 'localhost', port: 0 },
        ];

        const result = await aggregateCrossProjectSignals({
            registry,
            sourceRepoRoot,
            now: () => now,
            resolveGitRootCommit: async (dir) => {
                if (dir.includes('proj-clone-')) return 'shared-root-commit-abc';
                return `unique-${dir}`;
            },
            openDb: async (dbPath) => {
                if (dbPath.startsWith(realpathSync(lockedDir))) {
                    throw new Error('SQLITE_BUSY: database is locked');
                }
                return openExistingDb(dbPath);
            },
            readVerifiedRate: async () => null,
        });

        expect(result.skippedProjects.map((s) => s.reason).sort()).toEqual([
            'locked',
            'missing',
            'remote',
            'unmigrated',
        ]);

        // CloneA and CloneB share a root commit, so they collapse to projectCount = 1 and crossProject = false.
        expect(result.signals).toHaveLength(1);
        expect(result.signals[0]?.projectCount).toBe(1);
        expect(result.signals[0]?.occurrences).toBe(2);
        expect(result.signals[0]?.crossProject).toBe(false);
    });
});
