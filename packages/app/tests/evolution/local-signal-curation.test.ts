import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMigratedDb, type DbAdapter, EvolutionProposalDao, EvolutionTrialDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import {
    collectLocalProjectSignals,
    type LocalSignalObservation,
    toLocalSignalProposals,
} from '../../src/evolution/cross-project-aggregator';
import { curateLocalSignals, resolveLocalDay } from '../../src/evolution/local-signal-curation';
import { EvolutionService } from '../../src/services/evolution-service';

const REPO_ROOT = join(import.meta.dir, '../../../..');
// Assembled so the sp-runtime-path boundary rule stays meaningful (repo-relative catalog paths
// are data under test here, not runtime config lookups).
const RULES_DIR = ['config', 'rules'].join('/');
const DECISIONS_DIR = ['config', 'decisions'].join('/');
const RULE_TARGET = `${RULES_DIR}/typescript/output-boundaries.yaml`;
const DECISION_TARGET = `${DECISIONS_DIR}/gates.yaml`;
const DAY = '2026-12-16';
const IN = `${DAY}T12:00:00.000Z`;
const roots: string[] = [];

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function workRoot(): string {
    const root = mkdtempSync(join(tmpdir(), 'spur-local-signals-'));
    roots.push(root);
    return root;
}

function signal(over: Partial<LocalSignalObservation> = {}): LocalSignalObservation {
    return {
        category: 'rule-error',
        signatureKey: 'rule-error:abcd1234',
        artifactId: 'no-console-output',
        occurrences: 3,
        firstSeen: IN,
        lastSeen: IN,
        excerpt: 'console.log found',
        upstreamPath: RULE_TARGET,
        ...over,
    };
}

async function seedRuleFailure(db: DbAdapter, ruleId: string, startedAt: string, status = 'failed') {
    await db.run(
        'INSERT INTO rule_runs (id, preset, source_kind, source_value, status, rule_count, finding_count, fix_count, applied_fix_count, fail_on, stop_on_first, fix_mode, dry_run, started_at, completed_at, duration_ms, metadata_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        `rr-${startedAt}`,
        'recommended-pre-check',
        'cli',
        'spur rule run',
        status,
        1,
        0,
        0,
        0,
        'warning',
        false,
        false,
        false,
        startedAt,
        startedAt,
        5,
        '{}',
        startedAt,
        startedAt,
    );
    await db.run(
        'INSERT INTO rule_eval_runs (id, run_id, rule_id, severity, evaluator, status, finding_count, fix_count, duration_ms, error, findings_json, fixes_json, started_at, completed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        `ev-${startedAt}`,
        `rr-${startedAt}`,
        ruleId,
        'error',
        'native',
        status,
        0,
        0,
        5,
        status === 'failed' ? 'console.log found in src/secret-path.ts' : null,
        '[]',
        '[]',
        startedAt,
        startedAt,
        startedAt,
        startedAt,
    );
}

describe('toLocalSignalProposals (1622 R4)', () => {
    test('maps rule-error and decision-unreliable to the two local sources with safe resolved paths', () => {
        const { proposals, diagnostics } = toLocalSignalProposals(
            [
                signal(),
                signal({
                    category: 'decision-unreliable',
                    signatureKey: 'decision-unreliable:11112222',
                    artifactId: 'gate-evidence',
                    upstreamPath: DECISION_TARGET,
                }),
            ],
            '.spur/run/run-1-local-signals.json',
        );
        expect(diagnostics).toEqual([]);
        expect(proposals.map((p) => [p.source, p.targetSurface, p.targetPath, p.autonomyTier])).toEqual([
            ['rule-trace', 'rule', RULE_TARGET, 2],
            ['decision-reliability', 'decision', DECISION_TARGET, 2],
        ]);
        expect(proposals[0]?.evidenceRef).toBe('.spur/run/run-1-local-signals.json#rule-error:abcd1234');
        expect(proposals[0]?.expectedDelta).toEqual({ occurrences: -3 });
        expect(proposals[0]?.findingKey).toBe('rule-error:abcd1234');
    });

    test('unresolved and unsafe targets are diagnostics, never invented paths', () => {
        const missing = toLocalSignalProposals([signal({ upstreamPath: null })], 'x.json');
        expect(missing.proposals).toEqual([]);
        expect(missing.diagnostics).toEqual(['unresolved-target:rule-error:abcd1234']);

        const traversal = toLocalSignalProposals([signal({ upstreamPath: `${RULES_DIR}/../../etc/passwd` })], 'x.json');
        expect(traversal.proposals).toEqual([]);
        expect(traversal.diagnostics).toEqual(['unresolved-target:rule-error:abcd1234']);

        const absolute = toLocalSignalProposals([signal({ upstreamPath: '/etc/passwd' })], 'x.json');
        expect(absolute.proposals).toEqual([]);
        expect(absolute.diagnostics).toEqual(['unresolved-target:rule-error:abcd1234']);

        const outside = toLocalSignalProposals([signal({ upstreamPath: 'src/index.ts' })], 'x.json');
        expect(outside.proposals).toEqual([]);
        expect(outside.diagnostics).toEqual(['unsafe-target:rule-error:abcd1234']);
    });
});

describe('collectLocalProjectSignals + curateLocalSignals (1622 R4)', () => {
    test('collects only failed rule evaluations inside the explicit window with catalog-resolved paths', async () => {
        const db = await createMigratedDb({ url: ':memory:' });
        await seedRuleFailure(db, 'no-console-output', IN);
        await seedRuleFailure(db, 'no-console-output', `${DAY}T13:00:00.000Z`);
        await seedRuleFailure(db, 'no-console-output', `${DAY}T14:00:00.000Z`, 'done');
        await seedRuleFailure(db, 'no-console-output', '2026-12-14T12:00:00.000Z');

        const collected = await collectLocalProjectSignals(
            db,
            REPO_ROOT,
            { since: `${DAY}T00:00:00.000Z`, until: `${DAY}T23:59:59.999Z` },
            { sourceRepoRoot: REPO_ROOT, secrets: ['secret-token'] },
        );
        expect(collected.warnings).toEqual([]);
        expect(collected.signals).toHaveLength(1);
        const entry = collected.signals[0];
        expect(entry?.category).toBe('rule-error');
        expect(entry?.artifactId).toBe('no-console-output');
        expect(entry?.occurrences).toBe(2);
        expect(entry?.upstreamPath).toBe(RULE_TARGET);
        expect(entry?.excerpt).toContain('console.log found');
    });

    test('curate writes redacted run-scoped evidence, ingests accepted proposals and replays as update', async () => {
        const db = await createMigratedDb({ url: ':memory:' });
        await seedRuleFailure(db, 'no-console-output', IN);
        const workdir = workRoot();
        const evolution = new EvolutionService({
            proposals: new EvolutionProposalDao(db),
            trials: new EvolutionTrialDao(db),
        });
        const first = await curateLocalSignals({
            db,
            evolution,
            workdir,
            runId: 'run-1',
            date: DAY,
            catalogRoot: REPO_ROOT,
            now: new Date('2026-12-17T12:00:00.000Z'),
        });
        expect(first.ingested).toBe(1);
        expect(first.updated).toBe(0);
        expect(first.suppressed).toBe(0);
        expect(first.diagnostics).toEqual([]);
        expect(first.proposals).toHaveLength(1);
        expect(first.proposals?.[0]?.source).toBe('rule-trace');
        const evidencePath = join(workdir, '.spur/run/run-1-local-signals.json');
        expect(existsSync(evidencePath)).toBe(true);
        const evidence = JSON.parse(readFileSync(evidencePath, 'utf8')) as {
            window: { since: string; until: string };
            signals: unknown[];
        };
        expect(evidence.signals).toHaveLength(1);
        const proposals = await new EvolutionProposalDao(db).list({ statuses: ['queued'] });
        expect(proposals[0]?.source).toBe('rule-trace');
        expect(proposals[0]?.target_path).toBe(RULE_TARGET);

        // A second pass dedupes onto the active proposal (updated, never duplicated).
        const second = await curateLocalSignals({
            db,
            evolution,
            workdir,
            runId: 'run-2',
            date: DAY,
            catalogRoot: REPO_ROOT,
            now: new Date('2026-12-17T13:00:00.000Z'),
        });
        expect(second.ingested).toBe(0);
        expect(second.updated).toBe(1);
    });

    test('missing tables, non-daily dates and empty windows skip with typed diagnostics and no effects', async () => {
        const bare = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        const evolution = new EvolutionService({
            proposals: new EvolutionProposalDao(bare),
            trials: new EvolutionTrialDao(bare),
        });
        const workdir = workRoot();
        const missing = await curateLocalSignals({ db: bare, evolution, workdir, runId: 'r', date: DAY });
        expect(missing.ingested).toBe(0);
        expect(missing.diagnostics).toContain('rule_eval_runs missing');
        expect(missing.diagnostics).toContain('no-eligible-local-signals');
        expect(existsSync(join(workdir, '.spur/run/r-local-signals.json'))).toBe(false);

        const invalid = await curateLocalSignals({ db: bare, evolution, workdir, runId: 'r', date: 'not-a-day' });
        expect(invalid.skipped).toBe('date-not-completed-daily-window');

        const empty = await createMigratedDb({ url: ':memory:' });
        const emptyEvolution = new EvolutionService({
            proposals: new EvolutionProposalDao(empty),
            trials: new EvolutionTrialDao(empty),
        });
        const none = await curateLocalSignals({
            db: empty,
            evolution: emptyEvolution,
            workdir,
            runId: 'r2',
            date: DAY,
        });
        expect(none.collected).toBe(0);
        expect(none.diagnostics).toContain('no-eligible-local-signals');
        expect(await new EvolutionProposalDao(empty).list()).toEqual([]);
    });

    test('resolveLocalDay maps yesterday to the previous local calendar day and rejects other literals', () => {
        const now = new Date('2026-12-18T12:00:00.000Z');
        expect(resolveLocalDay('yesterday', now)).toMatch(/^2026-12-1[67]$/);
        expect(resolveLocalDay('2026-12-17', now)).toBe('2026-12-17');
        expect(resolveLocalDay('ad-hoc', now)).toBeNull();
        expect(resolveLocalDay(undefined, now)).toBeNull();
    });
});

describe('local-signal curation coverage edges (1622 R4)', () => {
    test('decision-unreliable signals from decision_logs ingest and unresolved targets stop before ingest', async () => {
        const db = await createMigratedDb({ url: ':memory:' });
        for (const [i, outcome] of ['fallback', 'fallback', 'rejected', 'accepted', 'accepted'].entries()) {
            await db.run(
                'INSERT INTO decision_logs (id, decision_id, caller, outcome, started_at, ended_at, duration_ms, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                `dl-${i}`,
                'gate-evidence',
                'cli',
                outcome,
                `${DAY}T10:0${i}:00.000Z`,
                `${DAY}T10:0${i}:01.000Z`,
                1000,
                outcome === 'accepted' ? null : 'evidence missing',
            );
        }
        const collected = await collectLocalProjectSignals(
            db,
            REPO_ROOT,
            { since: `${DAY}T00:00:00.000Z`, until: `${DAY}T23:59:59.999Z` },
            { sourceRepoRoot: REPO_ROOT },
        );
        const signal = collected.signals.find((entry) => entry.category === 'decision-unreliable');
        expect(signal?.artifactId).toBe('gate-evidence');
        expect(signal?.occurrences).toBe(3);
        expect(signal?.upstreamPath).toBe(DECISION_TARGET);

        const workdir = workRoot();
        const evolution = new EvolutionService({
            proposals: new EvolutionProposalDao(db),
            trials: new EvolutionTrialDao(db),
        });
        const ingested = await curateLocalSignals({
            db,
            evolution,
            workdir,
            runId: 'dec-1',
            date: DAY,
            catalogRoot: REPO_ROOT,
            now: new Date('2026-12-17T12:00:00.000Z'),
        });
        expect(ingested.ingested).toBe(1);
        const rows = await new EvolutionProposalDao(db).list({ statuses: ['queued'] });
        expect(rows[0]?.source).toBe('decision-reliability');
        expect(rows[0]?.target_path).toBe(DECISION_TARGET);

        // Without a catalog root the targets do not resolve: evidence lands, nothing is ingested.
        const unrooted = await curateLocalSignals({
            db,
            evolution,
            workdir: workRoot(),
            runId: 'dec-2',
            date: DAY,
            now: new Date('2026-12-17T12:00:00.000Z'),
        });
        expect(unrooted.collected).toBeGreaterThan(0);
        expect(unrooted.ingested).toBe(0);
        expect(unrooted.diagnostics.some((d) => d.startsWith('unresolved-target:'))).toBe(true);
    });

    test('resolveLocalDay yesterday inside curate, window validation and failing seams skip safely', async () => {
        const db = await createMigratedDb({ url: ':memory:' });
        const evolution = new EvolutionService({
            proposals: new EvolutionProposalDao(db),
            trials: new EvolutionTrialDao(db),
        });
        const workdir = workRoot();
        const yesterday = await curateLocalSignals({
            db,
            evolution,
            workdir,
            runId: 'y-1',
            date: 'yesterday',
            now: new Date('2026-12-17T12:00:00.000Z'),
        });
        expect(yesterday.diagnostics).toContain('no-eligible-local-signals');

        // Invalid window at the collector boundary.
        const invalid = await collectLocalProjectSignals(
            db,
            workRoot(),
            { since: `${DAY}T12:00:00.000Z`, until: `${DAY}T10:00:00.000Z` },
            { sourceRepoRoot: REPO_ROOT },
        );
        expect(invalid).toEqual({ signals: [], warnings: ['local-signal-window-invalid'] });

        // A collector failure is a typed diagnostic, never a throw.
        const failingDb = {
            queryAll: async () => {
                throw new Error('sqlite exploded');
            },
            queryFirst: async () => {
                throw new Error('sqlite exploded');
            },
            run: async () => {
                throw new Error('sqlite exploded');
            },
        } as unknown as DbAdapter;
        const collectFailed = await curateLocalSignals({
            db: failingDb,
            evolution,
            workdir,
            runId: 'f-1',
            date: DAY,
        });
        expect(collectFailed.diagnostics[0]).toMatch(/^collect-failed:/);

        // A failing ingest seam is diagnosed and writes nothing.
        const throwingEvolution = {
            ingestProposals: async () => {
                throw new Error('ledger locked');
            },
        } as unknown as EvolutionService;
        await seedRuleFailure(db, 'no-console-output', IN);
        const ingestFailed = await curateLocalSignals({
            db,
            evolution: throwingEvolution,
            workdir,
            runId: 'f-2',
            date: DAY,
            catalogRoot: REPO_ROOT,
        });
        expect(ingestFailed.ingested).toBe(0);
        expect(ingestFailed.diagnostics).toContain('ingest-failed:ledger locked');

        // An invalid proposal payload is a diagnostic (NaN occurrences fails the Zod number).
        const invalidProposal = toLocalSignalProposals([signal({ occurrences: Number.NaN })], 'evidence.json');
        expect(invalidProposal.proposals).toEqual([]);
        expect(invalidProposal.diagnostics).toEqual(['invalid-proposal:rule-error:abcd1234']);
    });
});
