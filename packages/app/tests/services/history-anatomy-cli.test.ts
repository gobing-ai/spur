/**
 * `spur history anatomy-<op>` verb contract (feature I8, HA-S1 0659 / ADR-079; task 1005 R2/R4;
 * script-absorption PR-6, moved from plugins/sp/tests/history-anatomy-cache.test.ts).
 *
 * Behavioral cases for the cache core live in ./history-anatomy.test.ts; this suite keeps the op
 * pins — the CLI process runs (the 0669 R2 backstop that the shipped entry digests identically,
 * 0686/I9 closed categories), the runCacheCli op surface (digest/check/publish/assert-clean, the
 * 0660 cache cycle, the 0771 workflow guards) and the 0920 paths grammar.
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/ts-utils';
import {
    type CacheCliResult,
    importedSnapshotAsOf,
    logicDigest,
    parseProvenance,
    resolvePaths,
    semanticArtifactDigest,
} from '../../src/services/history-anatomy';
import { resolveSkillDir, runCacheCli } from '../../src/services/history-anatomy-cli';

const REPO_ROOT = join(import.meta.dir, '..', '..', '..', '..');
const CLI_ENTRY = join(REPO_ROOT, 'apps', 'cli', 'src', 'index.ts');

/** Run `spur history anatomy-<op> <argv>` as a real CLI process (the shipped entry, not the module). */
function cli([op, ...argv]: string[]): {
    exitCode: number;
    stdout: { toString(): string };
    stderr: { toString(): string };
} {
    const proc = Bun.spawnSync(['bun', CLI_ENTRY, 'history', `anatomy-${op}`, ...argv, '--no-logo'], {
        cwd: REPO_ROOT,
    });
    return { exitCode: proc.exitCode ?? -1, stdout: proc.stdout, stderr: proc.stderr };
}

describe('semanticArtifactDigest CLI parity (0669 R2, spur history anatomy)', () => {
    // R2 backstop (task 0669 Q&A): the digest adapter must digest exactly like the core. Task
    // 1602 retired the `anatomy-digest` CLI verb, so parity is pinned at the retained
    // `runCacheCli` seam over an identical fixture.
    test('the cache CLI adapter digests identically (R2)', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ha-twin-'));
        const fixturePath = join(dir, 'fixture.json');
        const fixtureJson = JSON.stringify({
            totals: { messages: 42 },
            byTool: [{ id: 'A' }, { id: 'B' }],
        });
        writeFileSync(fixturePath, fixtureJson);
        try {
            const result = runCacheCli(['digest', fixturePath]);
            expect(result.exitCode).toBe(0);
            expect(result.stdout.trim()).toBe(semanticArtifactDigest(JSON.parse(fixtureJson)));
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    // 0686/I9 AC: the closed-category gate must also hold through the CLI process.
    test('the CLI check fails a retro-named category and passes a closed one', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ha-twin-check-'));
        const sections = [
            'Scope and provenance',
            'Executive summary',
            'Baseline comparison',
            'Findings',
            'Recurrence ledger',
            'Telemetry gaps',
            'Remediation options',
            'Performance analysis',
            'Workflow and process improvements',
            'Report-only advisories',
            'Positive patterns',
            'Evidence ledger',
        ];
        const finding =
            '- `key`: `workflow:agents-md:navigation`\n- `category`: `<cat>`\n- `impact`: i\n- `trend`: `new`\n' +
            '- `observation`: o\n- `inference`: inf\n- `contradictions`: none\n' +
            '- `evidenceAnchor`: `a.md`\n- `severity`: `P2`\n- `reproCommand`: `bun run x`\n- `ownerSurface`: `s.ts`';
        const report = (cat: string) =>
            sections
                .map((s) => `## ${s}\n\nbody`)
                .join('\n\n')
                .replace('## Findings\n\nbody', `## Findings\n\n### f\n\n${finding.replace('<cat>', cat)}\n`);
        const goodPath = join(dir, 'good.md');
        const badPath = join(dir, 'bad.md');
        writeFileSync(goodPath, report('workflow'));
        writeFileSync(badPath, report('navigation'));
        try {
            expect(cli(['check', goodPath]).exitCode).toBe(0);
            const proc = cli(['check', badPath]);
            expect(proc.exitCode).toBe(1);
            expect(proc.stdout.toString()).toContain('finding-invalid-category:navigation');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    // Task 1663 R2/AC2: runCacheCli check passes its cwd as repoRoot for target reconciliation.
    test('1663 AC2 — CLI check reconciles a missing existing target and accepts an existing one', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ha-cli-target-'));
        try {
            const sections = [
                'Scope and provenance',
                'Executive summary',
                'Baseline comparison',
                'Findings',
                'Recurrence ledger',
                'Telemetry gaps',
                'Remediation options',
                'Performance analysis',
                'Workflow and process improvements',
                'Report-only advisories',
                'Positive patterns',
                'Evidence ledger',
            ];
            const finding = [
                '- `key`: `workflow:agents-md:navigation`',
                '- `category`: `workflow`',
                '- `impact`: i',
                '- `trend`: `new`',
                '- `observation`: o',
                '- `inference`: inf',
                '- `contradictions`: none',
                '- `evidenceAnchor`: `AGENTS.md:1`',
                '- `severity`: `P2`',
                '- `reproCommand`: `bun run x`',
                '- `ownerSurface`: `AGENTS.md`',
            ].join('\n');
            const remediation = [
                '- **finding key:** `workflow:agents-md:navigation`',
                '  **target path:** `AGENTS.md`',
                '  **target intent:** existing',
                '  **hypothesis:** shorter navigation',
                '  **owner surface:** `AGENTS.md`',
            ].join('\n');
            const report = sections
                .map((section) => {
                    if (section === 'Findings') return `## ${section}\n\n### f\n\n${finding}`;
                    if (section === 'Remediation options') return `## ${section}\n\n${remediation}`;
                    return `## ${section}\n\nbody`;
                })
                .join('\n\n');
            const reportPath = join(dir, 'report.md');
            writeFileSync(reportPath, report);
            const missing = runCacheCli(['check', reportPath], { cwd: dir });
            expect(missing.exitCode).toBe(1);
            expect(missing.stdout).toContain('remediation-target-missing-reconciliation:workflow:agents-md:navigation');
            writeFileSync(join(dir, 'AGENTS.md'), '# agents\n');
            const valid = runCacheCli(['check', reportPath], { cwd: dir });
            expect(valid.exitCode).toBe(0);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
describe('CLI entry (runCacheCli)', () => {
    test('digest command computes, check validates, publish is atomic, usage errors return 1', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ha-cli-'));
        const art = join(dir, 'a.json');
        const report = join(dir, 'r.md');
        const target = join(dir, 'out.md');
        writeFileSync(art, JSON.stringify({ totals: { messages: 1 }, population: { sessions: 2 } }));
        writeFileSync(report, '## Executive summary\nbody');
        writeFileSync(target, 'old');

        expect(runCacheCli(['digest', art]).exitCode).toBe(0);
        expect(runCacheCli(['digest', art]).stdout.trim().length).toBe(64);
        expect(runCacheCli(['digest']).exitCode).toBe(1); // missing arg
        expect(runCacheCli(['check', report]).exitCode).toBe(1); // fails structure gate
        expect(runCacheCli(['check', report]).stdout).toContain('section-missing');
        expect(runCacheCli(['check']).exitCode).toBe(1);
        expect(runCacheCli(['publish', report, target]).exitCode).toBe(0);
        expect(runCacheCli(['publish', report]).exitCode).toBe(1); // missing target
        expect(runCacheCli(['bogus']).exitCode).toBe(1); // unknown command
        expect(readFileSync(target, 'utf8')).toBe('## Executive summary\nbody');
        rmSync(dir, { recursive: true, force: true });
    });
});
// ── 0660 R3/R5/R7: provenance emission and the end-to-end cache cycle ──────────────────────────
//
// The cache branch is only real if a published report carries provenance the NEXT run can read
// back. These tests drive the actual CLI surface the workflow invokes (paths → probe → stamp →
// publish → probe), because that seam — not the exported predicates — is where the feature lives.

describe('provenance + full cache cycle (0660 R3, R5, R7)', () => {
    const artifact = (over: Record<string, unknown> = {}) => ({
        schemaVersion: 1,
        selector: { since: '2026-08-24T00:00:00-07:00', until: '2026-08-25T00:00:00-07:00' },
        totals: { messages: 42 },
        population: { sessions: 9, tools: 4, loops: 0, warnings: 0, appliedTop: 20 },
        coverage: [
            { source: 'claude', status: 'ok', lastImportedAt: '2026-08-24T23:00:00Z' },
            { source: 'codex', status: 'ok', lastImportedAt: '2026-08-24T22:30:00Z' },
        ],
        loops: [],
        warnings: [],
        bySession: [],
        byTool: [],
        ...over,
    });

    /** A fixture project: artifact + logic files + a candidate report, all under one temp dir. */
    function fixture(over: Record<string, unknown> = {}) {
        const dir = mkdtempSync(join(tmpdir(), 'ha-cycle-'));
        writeFileSync(join(dir, 'art.json'), JSON.stringify(artifact(over)));
        writeFileSync(join(dir, 'contract.md'), 'contract v1');
        writeFileSync(join(dir, 'wf.yaml'), 'wf: 1');
        writeFileSync(join(dir, 'candidate.md'), '# body\n\ncontent here\n');
        return dir;
    }

    const probeArgs = (dir: string, extra: string[] = []) => [
        'probe',
        '--artifact',
        join(dir, 'art.json'),
        '--target',
        join(dir, 'report.md'),
        '--mode',
        'daily',
        '--date',
        '2026-08-24',
        '--contract',
        join(dir, 'contract.md'),
        '--workflow',
        join(dir, 'wf.yaml'),
        '--run-id',
        'r1',
        '--out',
        join(dir, 'prov.json'),
        ...extra,
    ];

    /** probe → stamp → publish: the miss path, leaving a published report with provenance. */
    function publishOnce(dir: string, extra: string[] = []): CacheCliResult {
        const p = runCacheCli(probeArgs(dir, extra));
        runCacheCli([
            'stamp',
            '--candidate',
            join(dir, 'candidate.md'),
            '--provenance',
            join(dir, 'prov.json'),
            '--out',
            join(dir, 'publishable.md'),
        ]);
        runCacheCli(['publish', join(dir, 'publishable.md'), join(dir, 'report.md')]);
        return p;
    }

    test('R7: the published report carries the full provenance block and it parses back', () => {
        const dir = fixture();
        publishOnce(dir);
        const published = readFileSync(join(dir, 'report.md'), 'utf8');
        for (const field of [
            'identity:',
            'contractVersion:',
            'mode: daily',
            'timezone:',
            'bounds:',
            'windowState:',
            'generatedAt:',
            'validatedAt:',
            'artifactDigest:',
            'baselineArtifactDigest:',
            'contractDigest:',
            'skillDigest:',
            'workflowDigest:',
            'runId:',
            'currentArtifactPath:',
            'spurVersion:',
            'schemaVersion:',
            'executor:',
            'cacheDisposition:',
            'coverage:',
        ]) {
            expect(published, `frontmatter must carry ${field}`).toContain(field);
        }
        const back = parseProvenance(published);
        expect(back?.identity.sources).toEqual(['claude', 'codex']);
        expect(back?.identity.bounds.since).toBe('2026-08-24T00:00:00-07:00');
        expect(back?.coverage.length).toBe(2);
        rmSync(dir, { recursive: true, force: true });
    });

    test('R8: the banner reports the EARLIEST lastImportedAt, never a later one', () => {
        const dir = fixture();
        publishOnce(dir);
        const published = readFileSync(join(dir, 'report.md'), 'utf8');
        // codex (22:30) is older than claude (23:00) — claiming 23:00 would overstate codex.
        expect(published).toContain('> imported snapshot as of 2026-08-24T22:30:00Z');
        expect(published).not.toContain('as of 2026-08-24T23:00:00Z');
        rmSync(dir, { recursive: true, force: true });
    });

    test('R5: an unchanged second run is a hit against the report published by the first', () => {
        const dir = fixture();
        expect(publishOnce(dir).stdout).toBe('miss\n- no-cache\n');
        expect(runCacheCli(probeArgs(dir)).stdout).toBe('hit\n');
        rmSync(dir, { recursive: true, force: true });
    });

    test('R6: changed imported data invalidates the published cache', () => {
        const dir = fixture();
        publishOnce(dir);
        writeFileSync(join(dir, 'art.json'), JSON.stringify(artifact({ totals: { messages: 99 } })));
        expect(runCacheCli(probeArgs(dir)).stdout).toContain('data-changed');
        rmSync(dir, { recursive: true, force: true });
    });

    test('R7-logic: changed contract logic invalidates even when the data is identical', () => {
        const dir = fixture();
        publishOnce(dir);
        writeFileSync(join(dir, 'contract.md'), 'contract v2');
        const out = runCacheCli(probeArgs(dir)).stdout;
        expect(out).toContain('miss');
        expect(out).toContain('logic-changed:contract');
        rmSync(dir, { recursive: true, force: true });
    });

    test('R12: a source dropping out of coverage invalidates the published cache', () => {
        const dir = fixture();
        publishOnce(dir);
        writeFileSync(
            join(dir, 'art.json'),
            JSON.stringify(artifact({ coverage: [{ source: 'claude', status: 'ok', lastImportedAt: null }] })),
        );
        expect(runCacheCli(probeArgs(dir)).stdout).toContain('coverage-degraded');
        rmSync(dir, { recursive: true, force: true });
    });

    test('R9: --recompute forces recompute against a cache that would otherwise hit', () => {
        const dir = fixture();
        publishOnce(dir);
        expect(runCacheCli(probeArgs(dir)).stdout).toBe('hit\n');
        expect(runCacheCli(probeArgs(dir, ['--recompute', 'true'])).stdout).toContain('forced-recompute');
        rmSync(dir, { recursive: true, force: true });
    });

    test('ad-hoc never takes the hit branch even against a valid cache', () => {
        const dir = fixture();
        publishOnce(dir);
        const out = runCacheCli(probeArgs(dir, ['--mode', 'ad-hoc'])).stdout;
        expect(out).toContain('miss');
        expect(out).toContain('ad-hoc-never-cached');
        rmSync(dir, { recursive: true, force: true });
    });

    test('R11: a malformed published report probes as a miss, not a crash', () => {
        const dir = fixture();
        writeFileSync(join(dir, 'report.md'), '---\nidentity: {unclosed\n# body\n');
        const r = runCacheCli(probeArgs(dir));
        expect(r.exitCode).toBe(0);
        expect(r.stdout).toContain('no-cache');
        rmSync(dir, { recursive: true, force: true });
    });

    test('R3: refresh updates validatedAt, disposition and banner but not the recorded evidence', () => {
        const dir = fixture();
        publishOnce(dir);
        const before = parseProvenance(readFileSync(join(dir, 'report.md'), 'utf8'));
        runCacheCli([
            'refresh',
            '--report',
            join(dir, 'report.md'),
            '--out',
            join(dir, 'refreshed.md'),
            '--disposition',
            'hit',
            '--validated-at',
            '2026-08-25T09:00:00Z',
        ]);
        const text = readFileSync(join(dir, 'refreshed.md'), 'utf8');
        const after = parseProvenance(text);
        expect(after?.validatedAt).toBe('2026-08-25T09:00:00Z');
        expect(after?.cacheDisposition).toBe('hit');
        // The evidence the model half was authored from is untouched.
        expect(after?.generatedAt).toBe(before?.generatedAt);
        expect(after?.artifactDigest).toBe(before?.artifactDigest);
        // R7: republishing must not strip the audit block — a hit republishes from this object.
        expect(after?.runId).toBe('r1');
        expect(after?.currentArtifactPath).toBe(before?.currentArtifactPath);
        expect(after?.schemaVersion).toBe(1);
        expect(text).toContain('runId:');
        expect(text).toContain('executor:');
        // Idempotent: exactly one banner survives a refresh of a refreshed report.
        expect(text.match(/imported snapshot as of/g)?.length).toBe(1);
        expect(text).toContain('cache hit');
        rmSync(dir, { recursive: true, force: true });
    });

    test('windowState is provisional for today and closed for a past day', () => {
        const dir = fixture();
        const today = new Intl.DateTimeFormat('en-CA', { dateStyle: 'short' }).format(new Date());
        runCacheCli(probeArgs(dir, ['--date', today]));
        expect(JSON.parse(readFileSync(join(dir, 'prov.json'), 'utf8')).windowState).toBe('provisional');
        runCacheCli(probeArgs(dir));
        expect(JSON.parse(readFileSync(join(dir, 'prov.json'), 'utf8')).windowState).toBe('closed');
        rmSync(dir, { recursive: true, force: true });
    });

    test('a provisional cache read once the day has closed is invalidated', () => {
        const dir = fixture();
        const today = new Intl.DateTimeFormat('en-CA', { dateStyle: 'short' }).format(new Date());
        publishOnce(dir, ['--date', today]);
        // Same report, now requested as a past (closed) day: windowState must invalidate it.
        const published = readFileSync(join(dir, 'report.md'), 'utf8').replace(
            `date: "${today}"`,
            'date: "2026-08-24"',
        );
        writeFileSync(join(dir, 'report.md'), published);
        expect(runCacheCli(probeArgs(dir)).stdout).toContain('window-closed');
        rmSync(dir, { recursive: true, force: true });
    });

    test('logicDigest: missing paths read not available; a directory folds in file names', () => {
        const dir = fixture();
        expect(logicDigest(join(dir, 'nope.md'))).toBe('not available');
        expect(logicDigest(undefined)).toBe('not available');
        const d = join(dir, 'skill');
        mkdirSync(join(d, 'references'), { recursive: true });
        writeFileSync(join(d, 'SKILL.md'), 'a');
        const one = logicDigest(d);
        writeFileSync(join(d, 'references', 'modes.md'), 'b');
        expect(logicDigest(d)).not.toBe(one);
        rmSync(dir, { recursive: true, force: true });
    });

    test('importedSnapshotAsOf reads not available when any source lacks a timestamp', () => {
        expect(importedSnapshotAsOf([{ source: 'a', status: 'ok', lastImportedAt: null }])).toBe('not available');
        expect(importedSnapshotAsOf([])).toBe('not available');
        expect(
            importedSnapshotAsOf([
                { source: 'a', status: 'ok', lastImportedAt: '2026-08-02T00:00:00Z' },
                { source: 'b', status: 'ok', lastImportedAt: '2026-08-01T00:00:00Z' },
            ]),
        ).toBe('2026-08-01T00:00:00Z');
    });

    test('paths resolves the skill dir beside the helper and defaults the target', () => {
        const env = resolvePaths({
            helper: '/p/sp/scripts/history-anatomy-cache.mjs',
            reportDir: 'docs/report',
            date: '2026-08-24',
        });
        expect(env).toContain('HA_SKILL=/p/sp/skills/history-anatomy');
        expect(env).toContain('HA_TARGET=docs/report/2026-08-24-history-anatomy.md');
        expect(env).toContain('HA_DATE=2026-08-24');
        // An explicit --output wins over the derived daily path.
        expect(
            resolvePaths({
                helper: '/p/sp/scripts/h.mjs',
                reportDir: 'docs/report',
                date: '2026-08-24',
                output: '/tmp/x.md',
            }),
        ).toContain('HA_TARGET=/tmp/x.md');
    });

    // 0674 R1/R2/R3: the resolved window reaches analyze via the env file. A local calendar
    // day is 23/24/25h under DST, so bounds are asserted on epoch ordering, not wall-clock text.
    const parse = (s: string): number => Date.parse(s);

    test('daily bounds cover exactly one normal (non-DST) local day and order before them a preceding day', () => {
        const env = resolvePaths({ helper: '/p/h.mjs', reportDir: 'r', date: '2026-08-24', tz: 'America/Los_Angeles' });
        const get = (k: string): string =>
            env
                .split('\n')
                .find((l) => l.startsWith(`${k}=`))
                ?.slice(k.length + 1) ?? '';
        expect(get('HA_SINCE')).toBe('2026-08-24T00:00:00.000-07:00');
        expect(get('HA_UNTIL')).toBe('2026-08-24T23:59:59.999-07:00');
        expect(get('HA_BASELINE_SINCE')).toBe('2026-08-23T00:00:00.000-07:00');
        expect(get('HA_BASELINE_UNTIL')).toBe('2026-08-23T23:59:59.999-07:00');
        // ordered + disjoint: baseline pair strictly precedes current pair
        expect(parse(get('HA_BASELINE_UNTIL'))).toBeLessThan(parse(get('HA_SINCE')));
    });

    test('paths resolves the superskill-installed layout (scripts/<plugin>/<file> → skills/<plugin>-history-anatomy)', () => {
        const env = resolvePaths({
            helper: '/home/u/.agents/scripts/sp/history-anatomy-cache.mjs',
            reportDir: 'docs/report',
            date: '2026-08-24',
        });
        expect(env).toContain('HA_SKILL=/home/u/.agents/skills/sp-history-anatomy');
    });

    test('spring-forward day keeps 24 distinct instants with correct offsets (PST morning, PDT night)', () => {
        const env = resolvePaths({ helper: '/p/h.mjs', reportDir: 'r', date: '2026-03-08', tz: 'America/Los_Angeles' });
        const get = (k: string): string =>
            env
                .split('\n')
                .find((l) => l.startsWith(`${k}=`))
                ?.slice(k.length + 1) ?? '';
        expect(get('HA_SINCE')).toBe('2026-03-08T00:00:00.000-08:00');
        expect(get('HA_UNTIL')).toBe('2026-03-08T23:59:59.999-07:00');
        expect(parse(get('HA_UNTIL')) - parse(get('HA_SINCE')) + 1).toBe(23 * 3_600_000);
    });

    test('fall-back day spans 25 hours and the preceding-day pair stays ordered and disjoint', () => {
        const env = resolvePaths({ helper: '/p/h.mjs', reportDir: 'r', date: '2026-11-01', tz: 'America/Los_Angeles' });
        const get = (k: string): string =>
            env
                .split('\n')
                .find((l) => l.startsWith(`${k}=`))
                ?.slice(k.length + 1) ?? '';
        expect(get('HA_BASELINE_SINCE')).toBe('2026-10-31T00:00:00.000-07:00');
        expect(get('HA_UNTIL')).toBe('2026-11-01T23:59:59.999-08:00');
        expect(parse(get('HA_UNTIL')) - parse(get('HA_SINCE')) + 1).toBe(25 * 3_600_000);
        expect(parse(get('HA_BASELINE_UNTIL'))).toBeLessThan(parse(get('HA_SINCE')));
    });

    test('ad-hoc passes operator bounds through untouched and emits no baseline pair', () => {
        const env = resolvePaths({
            helper: '/p/h.mjs',
            reportDir: 'r',
            mode: 'ad-hoc',
            since: '2026-08-01T09:30:00.000+05:30',
            until: '2026-08-05T18:00:00.000+05:30',
            tz: 'UTC',
        });
        expect(env).toContain('HA_SINCE=2026-08-01T09:30:00.000+05:30');
        expect(env).toContain('HA_UNTIL=2026-08-05T18:00:00.000+05:30');
        expect(env).not.toContain('HA_BASELINE_');
    });

    test('unknown and malformed invocations report the full verb list without throwing', () => {
        expect(runCacheCli(['nope']).stderr).toContain(
            'digest, check, paths, assert-clean, probe, stamp, refresh, publish',
        );
        expect(runCacheCli(['probe']).exitCode).toBe(1);
        expect(runCacheCli(['stamp']).exitCode).toBe(1);
        expect(runCacheCli(['refresh']).exitCode).toBe(1);
        expect(runCacheCli(['paths']).exitCode).toBe(1);
    });
});

describe('CLI assert-clean (0676 R3)', () => {
    test('usage error without --baseline', () => {
        expect(runCacheCli(['assert-clean']).exitCode).toBe(1);
        expect(runCacheCli(['assert-clean']).stderr).toContain('--baseline');
    });

    test('clean tree passes; undeclared write fails naming the path', async () => {
        const { mkdirSync, mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
        const { execFileSync } = await import('node:child_process');
        const dir = mkdtempSync(join(tmpdir(), 'assert-clean-'));
        try {
            const git = (...args: string[]): void => {
                execFileSync('git', args, {
                    cwd: dir,
                    env: {
                        ...getEnvVars(),
                        GIT_AUTHOR_NAME: 't',
                        GIT_COMMITTER_NAME: 't',
                        GIT_AUTHOR_EMAIL: 't@t',
                        GIT_COMMITTER_EMAIL: 't@t',
                    },
                });
            };
            git('init', '-q');
            // Mirror the real repo: .spur/ run glue is gitignored, so porcelain reports only
            // genuinely undeclared writes outside the sanctioned namespace (0676 R3 scope).
            mkdirSync(join(dir, '.spur'), { recursive: true });
            writeFileSync(join(dir, '.gitignore'), '.spur/\n');
            writeFileSync(join(dir, 'committed.txt'), 'x');
            git('add', '.');
            git('commit', '-qm', 'init');
            // Baseline lives OUTSIDE the watched tree so its own untracked presence never counts.
            const baseline = join(mkdtempSync(join(tmpdir(), 'ac-baseline-')), 'baseline.txt');
            writeFileSync(baseline, '');
            const ok = runCacheCli([
                'assert-clean',
                '--baseline',
                baseline,
                '--expect=.spur/run/candidate.md',
                '--cwd',
                dir,
            ]);
            expect(ok.exitCode).toBe(0);

            writeFileSync(join(dir, 'history-anatomy..md'), 'leak');
            const bad = runCacheCli([
                'assert-clean',
                '--baseline',
                baseline,
                '--expect=.spur/run/candidate.md',
                '--cwd',
                dir,
            ]);
            expect(bad.exitCode).toBe(1);
            expect(bad.stderr).toContain('undeclared write: history-anatomy..md');

            mkdirSync(join(dir, '.spur/run'), { recursive: true });
            rmSync(join(dir, 'history-anatomy..md'));
            writeFileSync(join(dir, '.spur/run/candidate.md'), 'report');
            const declaredOk = runCacheCli([
                'assert-clean',
                '--baseline',
                baseline,
                '--expect=.spur/run/candidate.md',
                '--cwd',
                dir,
            ]);
            expect(declaredOk.exitCode).toBe(0);

            // The workflow passes `--expect <path>` (space form); a visible declared output
            // must be honored there too, not only in the `--expect=<path>` spelling.
            writeFileSync(join(dir, 'declared.md'), 'report');
            const spaceForm = runCacheCli([
                'assert-clean',
                '--baseline',
                baseline,
                '--expect',
                'declared.md',
                '--cwd',
                dir,
            ]);
            expect(spaceForm.stderr).toBe('');
            expect(spaceForm.exitCode).toBe(0);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
// parses the actual guard out of history-anatomy.yaml and runs it against spoofed verdict
// artifacts — no whole-YAML equality.
describe('validate publish guard (0771 anchored verdict)', () => {
    const { parse } = require('yaml') as typeof import('yaml');
    const ROOT = REPO_ROOT;
    const guard = ((): { toStamp: string; toCorrect: string } => {
        const doc = parse(readFileSync(join(ROOT, 'config', 'workflows', 'history-anatomy.yaml'), 'utf8')) as {
            transitions: Array<{ from: string; to: string; guard?: { kind: string; options?: { command?: string } } }>;
        };
        const toStamp = doc.transitions.find((t) => t.from === 'validate' && t.to === 'stamp');
        const toCorrect = doc.transitions.find((t) => t.from === 'validate' && t.to === 'correct');
        if (!toStamp?.guard?.options?.command || !toCorrect?.guard?.options?.command) {
            throw new Error('validate guards missing');
        }
        return { toStamp: toStamp.guard.options.command, toCorrect: toCorrect.guard.options.command };
    })();

    const sh = (cmd: string, cwd: string): number =>
        Bun.spawnSync(['/bin/sh', '-c', cmd], { cwd, stdout: 'ignore', stderr: 'ignore' }).exitCode ?? -1;

    test('exact final PASS publishes; PASS-then-FAIL, negation, and missing file do not', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ha-guard-'));
        const validation = join(dir, 'validation.txt');
        const runId = '__runId';
        try {
            const sub = (cmd: string): string =>
                cmd.replaceAll(`.spur/run/$${runId}-validation.txt`, validation).replaceAll('$__runId', runId);
            writeFileSync(validation, 'Verdict: PASS\n');
            expect(sh(sub(guard.toStamp), dir)).toBe(0);
            expect(sh(sub(guard.toCorrect), dir)).not.toBe(0);
            writeFileSync(validation, 'Verdict: PASS\nVerdict: FAIL\n');
            expect(sh(sub(guard.toStamp), dir)).not.toBe(0);
            writeFileSync(validation, 'not Verdict: PASS\n');
            expect(sh(sub(guard.toStamp), dir)).not.toBe(0);
            writeFileSync(validation, 'trailing verdict text Verdict: PASS\n');
            expect(sh(sub(guard.toStamp), dir)).not.toBe(0);
            rmSync(validation);
            expect(sh(sub(guard.toStamp), dir)).not.toBe(0);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

// 0771: probe CLI carries --helper into the provenance so the cache identity includes the twin.
describe('probe --helper digest identity (0771)', () => {
    test('helperDigest records the sha256 of the helper twin', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ha-helper-'));
        try {
            const helper = join(dir, 'helper.mjs');
            writeFileSync(helper, 'export {};\n');
            const artifact = join(dir, 'artifact.json');
            writeFileSync(
                artifact,
                JSON.stringify({ selector: { since: 's', until: 'u' }, coverage: [{ source: 'x', status: 'ok' }] }),
            );
            const out = join(dir, 'prov.json');
            const r = runCacheCli([
                'probe',
                '--artifact',
                artifact,
                '--target',
                join(dir, 'report.md'),
                '--mode',
                'daily',
                '--out',
                out,
                '--helper',
                helper,
            ]);
            expect(r.exitCode).toBe(0);
            const prov = JSON.parse(readFileSync(out, 'utf8')) as { helperDigest: string };
            expect(prov.helperDigest).toBe(logicDigest(helper));
            expect(prov.helperDigest).not.toBe('not available');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
describe('paths CLI output (0920 — deterministic scope owner)', () => {
    test('CLI: failure leaves no paths file; success writes env and selector observation', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ha-paths-'));
        const envOut = join(dir, 'paths.env');
        try {
            const bad = runCacheCli([
                'paths',
                '--helper',
                '/p/h.mjs',
                '--out',
                envOut,
                '--mode',
                'ad-hoc',
                '--since',
                '2026-08-01T00:00:00Z',
                '--until',
                '2026-08-05T00:00:00Z',
            ]);
            expect(bad.exitCode).toBe(1);
            expect(bad.stderr).toContain('--focus');
            expect(existsSync(envOut)).toBe(false); // no usable paths file on invalid input

            const ok = runCacheCli([
                'paths',
                '--helper',
                '/p/h.mjs',
                '--out',
                envOut,
                '--mode',
                'ad-hoc',
                '--focus',
                'auth',
                '--since',
                '2026-08-01T09:30:00+05:30',
                '--until',
                '2026-08-05T18:00:00+05:30',
                '--run-id',
                'testsel0920',
            ]);
            expect(ok.exitCode).toBe(0);
            const env = readFileSync(envOut, 'utf8');
            expect(env).toContain('HA_SINCE=2026-08-01T09:30:00+05:30'); // inclusive bounds untouched
            expect(env).not.toContain('HA_BASELINE_');
            const sel = JSON.parse(readFileSync('.spur/run/testsel0920-selector.json', 'utf8')) as Record<
                string,
                unknown
            >;
            expect(sel).toMatchObject({
                mode: 'ad-hoc',
                focus: 'auth',
                since: '2026-08-01T09:30:00+05:30',
                until: '2026-08-05T18:00:00+05:30',
            });
            expect(sel.date).toMatch(/^\d{4}-\d{2}-\d{2}$/); // effective local day
            expect(typeof sel.timezone).toBe('string');
        } finally {
            rmSync(dir, { recursive: true, force: true });
            rmSync('.spur/run/testsel0920-selector.json', { force: true });
        }
    });
});

// Script-absorption PR-6: with no --helper, `paths` records the spur entry as HA_HELPER and
// resolves the skill directory itself (source repo first, then the superskill install).
describe('paths skill resolution without a helper (PR-6)', () => {
    test('resolveSkillDir prefers the source repo, then ~/.agents, then ~/.claude, else the repo path', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ha-skill-'));
        try {
            const cwd = join(dir, 'proj');
            const home = join(dir, 'home');
            const repoSkill = join(cwd, 'plugins', 'sp', 'skills', 'history-anatomy');
            const agentsSkill = join(home, '.agents', 'skills', 'sp-history-anatomy');
            const claudeSkill = join(home, '.claude', 'skills', 'sp-history-anatomy');
            expect(resolveSkillDir({ cwd, home })).toBe(repoSkill);
            mkdirSync(claudeSkill, { recursive: true });
            expect(resolveSkillDir({ cwd, home })).toBe(claudeSkill);
            mkdirSync(agentsSkill, { recursive: true });
            expect(resolveSkillDir({ cwd, home })).toBe(agentsSkill);
            mkdirSync(repoSkill, { recursive: true });
            expect(resolveSkillDir({ cwd, home })).toBe(repoSkill);
            expect(resolveSkillDir()).toContain('history-anatomy');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('paths records the deps helper and the resolved skill; --skill-dir wins', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ha-paths-deps-'));
        try {
            const out = join(dir, 'paths.env');
            const deps = { helper: '/opt/spur/bin/spur', cwd: dir, home: join(dir, 'home') };
            const r = runCacheCli(['paths', '--date', '2026-08-24', '--out', out], deps);
            expect(r.exitCode).toBe(0);
            const env = readFileSync(out, 'utf8');
            expect(env).toContain('HA_HELPER=/opt/spur/bin/spur\n');
            expect(env).toContain(`HA_SKILL=${join(dir, 'plugins', 'sp', 'skills', 'history-anatomy')}\n`);
            runCacheCli(['paths', '--date', '2026-08-24', '--skill-dir', '/s/kill', '--out', out], deps);
            expect(readFileSync(out, 'utf8')).toContain('HA_SKILL=/s/kill\n');
            runCacheCli(['paths', '--date', '2026-08-24', '--out', out]);
            expect(readFileSync(out, 'utf8')).toContain('HA_HELPER=\n');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

// I622 (task 1492) — the proposal-queue wiring in history-anatomy.yaml. Same discipline as the
// 0771 guard block above: parse the shipped YAML, run the real shell command against a temp dir,
// assert the observable outcome. No whole-YAML equality.
describe('I622 proposal wiring (1492 R4/R5)', () => {
    const { parse } = require('yaml') as typeof import('yaml');
    const doc = parse(readFileSync(join(REPO_ROOT, 'config', 'workflows', 'history-anatomy.yaml'), 'utf8')) as {
        vars?: Record<string, string>;
        states: Array<{
            id: string;
            onEnter?: Array<{
                kind: string;
                options?: {
                    command?: string;
                    input?: string;
                    expectFiles?: string[];
                    path?: string;
                    var?: string;
                    missing?: string;
                };
            }>;
        }>;
    };
    const state = (id: string) => doc.states.find((s) => s.id === id);
    const shell = (id: string, index: number): string => {
        const cmd = state(id)?.onEnter?.[index]?.options?.command;
        if (cmd === undefined) throw new Error(`${id} onEnter[${index}] shell command missing`);
        return cmd;
    };
    const enrich = state('enrich')?.onEnter ?? [];
    const agentStep = enrich.find((action) => action.kind === 'agent.run');

    const sh = (cmd: string, cwd: string): { code: number; stdout: string; stderr: string } => {
        const proc = Bun.spawnSync(['/bin/sh', '-c', cmd], { cwd });
        return { code: proc.exitCode ?? -1, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
    };

    /** A stand-in `spur` that records its argv and exits with `code`. */
    function fakeSpur(dir: string, body: string): string {
        const path = join(dir, 'spur-fake.sh');
        writeFileSync(path, `#!/bin/sh\n${body}\n`);
        Bun.spawnSync(['chmod', '+x', path]);
        return path;
    }

    test('AC4: the enrich stage runs the SIM read BEFORE the agent and captures a memory file', () => {
        const simIndex = enrich.findIndex((action) => action.options?.command?.includes('workflow memory --json'));
        const agentIndex = enrich.findIndex((action) => action.kind === 'agent.run');
        expect(simIndex).toBeGreaterThanOrEqual(0);
        expect(agentIndex).toBeGreaterThan(simIndex);
    });

    test('AC4: the SIM capture is the memory payload, or the empty fallback when the verb is unavailable', () => {
        const cmd = shell('enrich', 0);
        const dir = mkdtempSync(join(tmpdir(), 'ha-sim-'));
        try {
            mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
            const ok = fakeSpur(dir, 'echo \'{"negativeTrials":[{"hypothesis":"x"}],"cooldowns":[]}\'');
            expect(sh(`spurBin=${ok}; __runId=abc; ${cmd}`, dir).code).toBe(0);
            expect(JSON.parse(readFileSync(join(dir, '.spur/run/abc-sim-memory.json'), 'utf8'))).toEqual({
                negativeTrials: [{ hypothesis: 'x' }],
                cooldowns: [],
            });

            // Unavailable verb (non-zero exit) AND a verb that answers something unusable.
            for (const body of ['exit 3', "echo 'not json at all'"]) {
                rmSync(join(dir, '.spur/run/abc-sim-memory.json'));
                const bad = fakeSpur(dir, body);
                expect(sh(`spurBin=${bad}; __runId=abc; ${cmd}`, dir).code).toBe(0);
                expect(JSON.parse(readFileSync(join(dir, '.spur/run/abc-sim-memory.json'), 'utf8'))).toEqual({
                    negativeTrials: [],
                    cooldowns: [],
                });
            }
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('AC4: the enrich prompt names the SIM capture and the sidecar, and declares both artifacts', () => {
        expect(agentStep?.options?.input).toContain('-sim-memory.json');
        expect(agentStep?.options?.input).toContain('-anatomy-proposals.json');
        expect(agentStep?.options?.input).toContain('evolutionProposalInputSchema');
        const expectFiles = agentStep?.options?.expectFiles ?? [];
        expect(expectFiles).toHaveLength(2);
        expect(expectFiles[0]?.endsWith('-candidate.md')).toBe(true);
        expect(expectFiles[1]?.endsWith('-anatomy-proposals.json')).toBe(true);
    });

    test('AC4/AC5: publish ingests a present sidecar, and stays exit 0 when the sidecar is absent', () => {
        const publishActions = state('publish')?.onEnter ?? [];
        const ingestIndex = publishActions.findIndex((action) =>
            action.options?.command?.includes('workflow proposal-ingest'),
        );
        expect(ingestIndex).toBeGreaterThan(0);
        const cmd = shell('publish', ingestIndex);
        const dir = mkdtempSync(join(tmpdir(), 'ha-ingest-'));
        try {
            mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
            const recorder = join(dir, 'argv.txt');
            const fake = fakeSpur(dir, `echo "$@" > ${recorder}`);
            const run = (): { code: number; stderr: string } => sh(`spurBin=${fake}; __runId=abc; ${cmd}`, dir);

            // Absent sidecar: no ingest call at all, still success (cache-hit path, AC5).
            expect(run().code).toBe(0);
            expect(existsSync(recorder)).toBe(false);

            // Present sidecar: the verb is invoked with the sidecar path.
            writeFileSync(join(dir, '.spur/run/abc-anatomy-proposals.json'), '[]');
            expect(run().code).toBe(0);
            expect(readFileSync(recorder, 'utf8').trim()).toBe(
                'workflow proposal-ingest --file .spur/run/abc-anatomy-proposals.json --json',
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('AC5: a failing ingest is advisory — the publish step still exits 0 and says so', () => {
        const publishActions = state('publish')?.onEnter ?? [];
        const cmd = shell(
            'publish',
            publishActions.findIndex((action) => action.options?.command?.includes('workflow proposal-ingest')),
        );
        const dir = mkdtempSync(join(tmpdir(), 'ha-ingest-fail-'));
        try {
            mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
            writeFileSync(join(dir, '.spur/run/abc-anatomy-proposals.json'), '{"not":"an array"}');
            const fake = fakeSpur(dir, 'echo "proposal 0: findingKey — Required" >&2; exit 1');
            const result = sh(`spurBin=${fake}; __runId=abc; ${cmd}`, dir);
            expect(result.code).toBe(0);
            expect(result.stderr).toContain('proposal ingest failed');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('AC5/R6: the workflow validates with 0 errors (pre-existing prompt/shell warns aside)', () => {
        const proc = Bun.spawnSync(
            [
                'bun',
                CLI_ENTRY,
                'workflow',
                'validate',
                join(REPO_ROOT, 'config', 'workflows', 'history-anatomy.yaml'),
                '--no-logo',
            ],
            { cwd: REPO_ROOT },
        );
        const output = `${proc.stdout.toString()}${proc.stderr.toString()}`;
        expect(proc.exitCode).toBe(0);
        expect(output).toContain('workflow valid');
        expect(output).not.toContain('composition error');
    });

    test('resolve-paths injects resolved skillDir and all agent stages use anchored references and explicit artifacts', () => {
        const varRunId = `\${vars.__runId}`;
        const varSkillDir = `\${vars.skillDir}`;
        expect(doc.vars?.skillDir).toBe('');
        const resolveActions = state('resolve-paths')?.onEnter ?? [];
        const shellStep = resolveActions.find((a) => a.kind === 'shell');
        expect(shellStep?.options?.command).toContain('.spur/run/$__runId-skill-dir.txt');
        const readVarStep = resolveActions.find((a) => a.kind === 'file.read.into-var');
        expect(readVarStep?.options).toMatchObject({
            path: `.spur/run/${varRunId}-skill-dir.txt`,
            var: 'skillDir',
            missing: 'empty',
        });

        for (const stageId of ['enrich', 'validate', 'correct']) {
            const agent = (state(stageId)?.onEnter ?? []).find((a) => a.kind === 'agent.run');
            const input = agent?.options?.input ?? '';
            expect(input, `${stageId} must reference ${varSkillDir}/references/`).toContain(
                `${varSkillDir}/references/`,
            );
            expect(input, `${stageId} must not use bare relative references/`).not.toMatch(/(?<!\/)references\//);
        }

        const validateAgent = (state('validate')?.onEnter ?? []).find((a) => a.kind === 'agent.run');
        expect(validateAgent?.options?.input).toContain(`.spur/run/${varRunId}-history-anatomy-current.json`);
        expect(validateAgent?.options?.input).toContain(`.spur/run/${varRunId}-history-anatomy-baseline.json`);
    });
});

describe('anatomy-check sidecar flags (1620 R3)', () => {
    const sections = [
        'Scope and provenance',
        'Executive summary',
        'Baseline comparison',
        'Findings',
        'Recurrence ledger',
        'Telemetry gaps',
        'Remediation options',
        'Performance analysis',
        'Workflow and process improvements',
        'Report-only advisories',
        'Positive patterns',
        'Evidence ledger',
    ];
    const KEY = 'workflow:agents-md:navigation';
    const finding = [
        '### A finding',
        '',
        `- \`key\`: \`${KEY}\``,
        '- `category`: `workflow`',
        '- `impact`: i',
        '- `trend`: `new`',
        '- `observation`: o',
        '- `inference`: inf',
        '- `contradictions`: none',
        '- `evidenceAnchor`: `a.md`',
        '- `severity`: `P2`',
        '- `reproCommand`: `bun run x`',
        '- `ownerSurface`: `AGENTS.md`',
    ].join('\n');
    const remediation = [
        `- **finding key:** \`${KEY}\``,
        '  **target path:** `AGENTS.md`',
        '  **target intent:** new',
        '  **hypothesis:** Shorter navigation reduces file-hunt turns.',
        '  **owner surface:** `AGENTS.md` see_also.',
        '  **expected impact:** fewer file hunts.',
        '  **verification method:** next daily report key resolves.',
        '  **reversibility:** revert the pointer.',
    ].join('\n');
    const report = sections
        .map((s) => {
            if (s === 'Findings') return `## ${s}\n\n${finding}`;
            if (s === 'Remediation options') return `## ${s}\n\n${remediation}`;
            return `## ${s}\n\nbody`;
        })
        .join('\n\n');

    test('a valid [] sidecar beside an eligible keyed option fails, and the flag rides the CLI argv', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ha-sidecar-'));
        try {
            const reportPath = join(dir, 'candidate.md');
            const proposalsPath = join(dir, 'active-proposals.json');
            const memoryPath = join(dir, 'sim-memory.json');
            writeFileSync(reportPath, report);
            writeFileSync(proposalsPath, '[]\n');
            writeFileSync(memoryPath, JSON.stringify({ cooldowns: [], negativeTrials: [] }));

            const viaModule = runCacheCli([
                'check',
                reportPath,
                '--proposals',
                proposalsPath,
                '--sim-memory',
                memoryPath,
            ]);
            expect(viaModule.exitCode).toBe(1);
            expect(viaModule.stdout).toContain(`remediation-sidecar-empty:${KEY}`);

            const proc = cli(['check', reportPath, '--proposals', proposalsPath, '--sim-memory', memoryPath]);
            expect(proc.exitCode).toBe(1);
            expect(proc.stdout.toString()).toContain(`remediation-sidecar-empty:${KEY}`);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('absent, malformed or suppressing sidecar/memory files keep the check passing', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ha-sidecar-ok-'));
        try {
            const reportPath = join(dir, 'candidate.md');
            const proposalsPath = join(dir, 'active-proposals.json');
            const memoryPath = join(dir, 'sim-memory.json');
            writeFileSync(reportPath, report);

            // No --proposals flag at all (1492 AC5 graceful degradation).
            expect(runCacheCli(['check', reportPath]).exitCode).toBe(0);
            // Missing files.
            expect(
                runCacheCli(['check', reportPath, '--proposals', join(dir, 'nope.json'), '--sim-memory', memoryPath])
                    .exitCode,
            ).toBe(0);
            // Malformed JSON.
            writeFileSync(proposalsPath, '{not json');
            writeFileSync(memoryPath, 'garbage');
            expect(
                runCacheCli(['check', reportPath, '--proposals', proposalsPath, '--sim-memory', memoryPath]).exitCode,
            ).toBe(0);
            // A non-empty sidecar.
            writeFileSync(proposalsPath, JSON.stringify([{ source: 'history-anatomy', findingKey: KEY }]));
            writeFileSync(memoryPath, JSON.stringify({ cooldowns: [], negativeTrials: [] }));
            expect(
                runCacheCli(['check', reportPath, '--proposals', proposalsPath, '--sim-memory', memoryPath]).exitCode,
            ).toBe(0);
            // An active cooldown suppresses the option.
            writeFileSync(proposalsPath, '[]\n');
            writeFileSync(
                memoryPath,
                JSON.stringify({
                    cooldowns: [
                        { findingKey: KEY, targetPath: 'AGENTS.md', cooldownUntil: '2999-01-01T00:00:00.000Z' },
                    ],
                    negativeTrials: [],
                }),
            );
            expect(
                runCacheCli(['check', reportPath, '--proposals', proposalsPath, '--sim-memory', memoryPath]).exitCode,
            ).toBe(0);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('anatomy-check artifact fidelity flags (1757)', () => {
    const freshArtifact = (): string =>
        readFileSync(join(import.meta.dir, '..', 'fixtures', 'history-anatomy', '2026-12-28-artifact.json'), 'utf8');
    const sections = [
        'Scope and provenance',
        'Executive summary',
        'Baseline comparison',
        'Findings',
        'Recurrence ledger',
        'Telemetry gaps',
        'Remediation options',
        'Performance analysis',
        'Workflow and process improvements',
        'Report-only advisories',
        'Positive patterns',
        'Evidence ledger',
    ];
    const report = (observation: string): string =>
        sections
            .map((section) => {
                if (section === 'Findings') {
                    return [
                        '## Findings',
                        '',
                        '### Finding',
                        '',
                        '- `key`: `performance:cache-waste:same-model-zero-cache-steps`',
                        '- `category`: `performance`',
                        '- `impact`: i',
                        '- `trend`: `not-comparable`',
                        `- \`observation\`: ${observation}`,
                        '- `inference`: Read directly.',
                        '- `contradictions`: none',
                        '- `evidenceAnchor`: `.spur/run/abc-history-anatomy-current.json` — `#/cacheWaste/topSteps`',
                        '- `severity`: `P2`',
                        '- `reproCommand`: `spur history analyze --json`',
                        '- `ownerSurface`: `spur history analyze`',
                    ].join('\n');
                }
                if (section === 'Evidence ledger') {
                    return '## Evidence ledger\n\n| claim | anchor |\n| --- | --- |\n| x | `.spur/run/abc-history-anatomy-current.json` |';
                }
                return `## ${section}\n\nbody`;
            })
            .join('\n\n');

    const BAD = '`previousGapMs` ranging from `885591` ms to `38014604` ms; `calc: 38014604 > 885591`.';
    const GOOD = '`previousGapMs` ranging from `31454` ms to `38014604` ms; `calc: 38014604 > 31454`.';

    test('Dec 30 collects invalid loop digests and missing owners in one repair pass', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ha-loop-'));
        try {
            const file = join(dir, 'current.json');
            const candidate = join(dir, 'candidate.md');
            const digest = 'd0b9b1f506b095e661714b8954c22ac9ee22c5a943d986696146d3d8a2db111e';
            writeFileSync(file, JSON.stringify({ loops: [{ argsDigest: digest }] }));
            const check = (owner: string, header: string, value: string) => {
                const table = [`| Tool | ${header} |`, '| --- | --- |', `| Bash | \`${value}\` |`].join('\n');
                writeFileSync(
                    candidate,
                    report('Observed.')
                        .replace('spur history analyze`', `${owner}\``)
                        .replace('## Report-only advisories', `## Report-only advisories\n\n${table}`),
                );
                return runCacheCli(['check', candidate, '--artifact', file], { cwd: dir });
            };
            const bad = check('apps/cli/src/commands/mcp/', '`argsDigest`', digest.slice(0, 52));
            expect(bad.exitCode).toBe(1);
            expect(bad.stdout).toContain('owner-surface-missing:apps/cli/src/commands/mcp/');
            expect(bad.stdout).toContain(`loop-digest-mismatch:${digest.slice(0, 52)}`);
            mkdirSync(join(dir, 'apps/cli/src/commands'), { recursive: true });
            writeFileSync(join(dir, 'apps/cli/src/commands/mcp.ts'), '');
            expect(check('apps/cli/src/commands/mcp.ts', 'Args digest', digest).exitCode).toBe(0);
            expect(check('spur history analyze', 'Argument digest prefix', digest.slice(0, 16)).exitCode).toBe(0);
            expect(check('@gobing-ai/spur', 'Other digest', 'a'.repeat(64)).exitCode).toBe(0);
            expect(check('apps/cli/src/commands/mcp.ts', 'Args digest', 'a'.repeat(64)).exitCode).toBe(1);
            expect(check('spur history analyze', 'Args digest', 'invalid').exitCode).toBe(1);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('Dec 30 checks each model in a grouped comparison even when the aggregate calc passes', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ha-comparison-'));
        try {
            const current = join(dir, 'current.json');
            const baseline = join(dir, 'baseline.json');
            const candidate = join(dir, 'candidate.md');
            const bucket = (cacheReadTokens: number, inputTokens: number) => ({
                cacheReadTokens,
                inputTokens,
                recordsWithUsage: 1,
            });
            writeFileSync(
                current,
                JSON.stringify({ byModel: { astra: bucket(167705547, 338277152), sol: bucket(92865032, 185948615) } }),
            );
            writeFileSync(
                baseline,
                JSON.stringify({ byModel: { astra: bucket(45976571, 92594490), sol: bucket(22744594, 45586170) } }),
            );
            const check = (claim: string) => {
                writeFileSync(
                    candidate,
                    report('Observed.').replace(
                        'contradictions`: none',
                        `contradictions\`: \`calc: 0.607657 - 0.920135 = -0.312478\` ${claim}`,
                    ),
                );
                return runCacheCli(['check', candidate, '--artifact', current, '--baseline', baseline]);
            };
            const failed = check('`astra` and `sol` had lower cache-read ratios than baseline.');
            expect(failed.exitCode).toBe(1);
            expect(failed.stdout).toContain('cache-ratio-mismatch:sol:baseline=49.89%:current=49.94%');
            expect(failed.stdout).not.toContain('mismatch:astra');
            expect(
                check(
                    '`astra` had a lower cache-read ratio than baseline. `sol` had a higher cache-hit ratio than baseline.',
                ).exitCode,
            ).toBe(0);
            expect(check('`astra` had a higher cache-hit ratio than baseline.').exitCode).toBe(1);
            expect(check('`unknown` had a lower cache-hit ratio than baseline.').exitCode).toBe(0);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('explicit --artifact rejects the Dec 28 mismatch and accepts the corrected range', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ha-artifact-'));
        try {
            const artifactPath = join(dir, '2026-12-28-artifact.json');
            const reportPath = join(dir, 'candidate.md');
            writeFileSync(artifactPath, freshArtifact());
            writeFileSync(reportPath, report(BAD));
            const failed = runCacheCli(['check', reportPath, '--artifact', artifactPath]);
            expect(failed.exitCode).toBe(1);
            expect(failed.stdout).toContain('artifact-range-mismatch:previousGapMs:885591..38014604');
            writeFileSync(reportPath, report(GOOD));
            expect(runCacheCli(['check', reportPath, '--artifact', artifactPath]).exitCode).toBe(0);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('the cited current artifact resolves from the report when no flag is passed', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ha-cited-'));
        try {
            mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
            writeFileSync(join(dir, '.spur', 'run', 'abc-history-anatomy-current.json'), freshArtifact());
            const reportPath = join(dir, 'candidate.md');
            writeFileSync(reportPath, report(BAD));
            const failed = runCacheCli(['check', reportPath], { cwd: dir });
            expect(failed.exitCode).toBe(1);
            expect(failed.stdout).toContain('artifact-range-mismatch:previousGapMs:885591..38014604');
            // The exact artifact tool identifier `todo` is valid; `to-do` is not.
            writeFileSync(
                reportPath,
                report(
                    'Tool `todo` repeats; `calc: 38014604 > 31454` and `previousGapMs` ranging from `31454` ms to `38014604` ms.',
                ),
            );
            expect(runCacheCli(['check', reportPath], { cwd: dir }).exitCode).toBe(0);
            writeFileSync(
                reportPath,
                report('Tool `to-do` repeats; `previousGapMs` ranging from `31454` ms to `38014604` ms.'),
            );
            const variant = runCacheCli(['check', reportPath], { cwd: dir });
            expect(variant.exitCode).toBe(1);
            expect(variant.stdout).toContain('tool-identifier-not-verbatim:to-do:todo');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
