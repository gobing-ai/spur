/**
 * Property-Based Tests & Formal Invariant Proofs — `@gobing-ai/spur-domain`
 *
 * Covers historical bug classes BC-08 (Markdown/YAML/BDD), BC-09 (Analytics/Costs),
 * and BC-10 (Locks/Storage/Migrations), plus verified counterexample witnesses.
 */
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { cacheHitRatio, computeRecordCost } from '../../src/analytics/costs';
import { bySession, bySessionPage } from '../../src/analytics/forensic-query';
import {
    historyBoardBucketsFromRollup,
    historyBoardKpiTrendFromRollup,
    historyBoardSessionsFromRollup,
    historyBoardSummaryFromRollup,
} from '../../src/analytics/history-board-rollup';
import { parseFeature } from '../../src/bdd/parser';
import { EvolutionProposalDao } from '../../src/dao/evolution-proposal-dao';
import { SystemEventDao } from '../../src/dao/system-event-dao';
import { createMigratedDb } from '../../src/db';
import { applyCliMigrations, CLI_MIGRATIONS, splitSqlStatements } from '../../src/migrations';
import { atomicWriteFileSync, isProcessAlive, uniqueTempPath } from '../../src/planning/locks';
import { MarkdownDocument } from '../../src/planning/markdown-document';
import { parseStageRecord } from '../../src/stage-registry/schema';
import { validateStageRegistryGraph } from '../../src/stage-registry/validator';
import { arb, checkProperty, proveExhaustive } from './pbt';

describe('Domain Property Tests & Formal Invariants (BC-08, BC-09, BC-10)', () => {
    // ── BC-08: MarkdownDocument YAML scalar & array round-trip algebra ──
    test('BC-08: setFrontmatterField preserves arbitrary adversarial scalar values losslessly', async () => {
        await checkProperty(
            'setFrontmatterField scalar round-trip',
            arb.adversarialString(),
            (value) => {
                // Skip strings containing NUL or lone surrogates not representable in YAML 1.2
                if (value.includes('\0')) return true;
                const base = '---\nname: initial\nstatus: todo\n---\n\n### Background\n\nBody.\n';
                const doc = MarkdownDocument.parse(base, 'task');
                doc.setFrontmatterField('custom', value);
                const serialized = doc.serialize();
                const reparsed = MarkdownDocument.parse(serialized, 'task');
                expect(reparsed.frontmatterData?.custom).toBe(value);
                // Adjacent fields must remain untouched
                expect(reparsed.frontmatterData?.name).toBe('initial');
                expect(reparsed.frontmatterData?.status).toBe('todo');
                return true;
            },
            { numRuns: 300, seed: 1001 },
        );
    });

    test('BC-08: setFrontmatterField on empty frontmatter never corrupts opening fence', () => {
        const emptyFm = '---\n\n---\n\n### Background\n\nHello.\n';
        const doc = MarkdownDocument.parse(emptyFm, 'task');
        doc.setFrontmatterField('status', 'todo');
        const out = doc.serialize();
        expect(out.startsWith('---\n')).toBe(true);
        const reparsed = MarkdownDocument.parse(out, 'task');
        expect(reparsed.frontmatterData?.status).toBe('todo');
    });

    test('BC-08: setFrontmatterArray round-trips arbitrary string arrays including newlines and CRLF docs', async () => {
        await checkProperty(
            'setFrontmatterArray round-trip',
            arb.record({
                items: arb.array(arb.adversarialString(), { minLength: 0, maxLength: 5 }),
                crlf: arb.boolean(),
            }),
            ({ items, crlf }) => {
                const clean = items.filter((s) => !s.includes('\0'));
                const eol = crlf ? '\r\n' : '\n';
                const base = [
                    '---',
                    'name: test',
                    'tags:',
                    '  - old',
                    '---',
                    '',
                    '### Background',
                    '',
                    'Body.',
                    '',
                ].join(eol);
                const doc = MarkdownDocument.parse(base, 'task');
                doc.setFrontmatterArray('tags', clean);
                const serialized = doc.serialize();
                const reparsed = MarkdownDocument.parse(serialized, 'task');
                expect(reparsed.frontmatterData?.tags).toEqual(clean);
                expect(reparsed.frontmatterData?.name).toBe('test');
                return true;
            },
            { numRuns: 200, seed: 1002 },
        );
    });

    test('BC-08: replaceSection / insertSection handles un-newlined final sections and nested fences', () => {
        // Un-newlined final section must never glue the inserted heading mid-line
        const unnewlined = '---\nname: x\n---\n\n### Background\nhello';
        const doc = MarkdownDocument.parse(unnewlined, 'task');
        doc.replaceSection('Solution', 'done');
        const reparsed = MarkdownDocument.parse(doc.serialize(), 'task');
        expect(reparsed.getSection('Background')?.trim()).toBe('hello');
        expect(reparsed.getSection('Solution')?.trim()).toBe('done');

        // 4-backtick outer fence containing 3-backtick inner example must not expose inner ### headings
        const nestedFence = [
            '---',
            'name: x',
            '---',
            '',
            '### Background',
            '',
            '````md',
            '```',
            '### FakeHeadingInsideNestedFence',
            '```',
            '````',
            '',
            '### Solution',
            '',
            'Real solution.',
            '',
        ].join('\n');
        const doc2 = MarkdownDocument.parse(nestedFence, 'task');
        expect(doc2.hasSection('FakeHeadingInsideNestedFence')).toBe(false);
        expect(doc2.getSection('Solution')?.trim()).toBe('Real solution.');

        // Tilde fences (~~~) must also shield headings
        const tildeFence = [
            '---',
            'name: x',
            '---',
            '',
            '### Background',
            '',
            '~~~md',
            '### HiddenInTilde',
            '~~~',
            '',
            '### Solution',
            '',
            'Ok.',
            '',
        ].join('\n');
        const doc3 = MarkdownDocument.parse(tildeFence, 'task');
        expect(doc3.hasSection('HiddenInTilde')).toBe(false);
        expect(doc3.getSection('Solution')?.trim()).toBe('Ok.');
    });

    test('BC-08: lossless parse -> serialize identity over random valid markdown documents', async () => {
        await checkProperty(
            'MarkdownDocument parse->serialize identity',
            arb.record({
                bg: arb.string({ minLength: 1, maxLength: 60, alphabet: 'abcdef0123456789 \n.,-_' }),
                sol: arb.string({ minLength: 1, maxLength: 60, alphabet: 'abcdef0123456789 \n.,-_' }),
            }),
            ({ bg, sol }) => {
                const raw = `---\nname: doc\nstatus: todo\n---\n\n### Background\n\n${bg}\n\n### Solution\n\n${sol}\n`;
                const doc = MarkdownDocument.parse(raw, 'task');
                expect(doc.serialize()).toBe(raw);
                return true;
            },
            { numRuns: 200, seed: 1003 },
        );
    });

    // ── BC-08: BDD Gherkin parser properties ──
    test('BC-08: parseFeature preserves escaped pipes, DocString indentation, and Feature isolation', () => {
        const gherkin = [
            'Feature: Escaped pipes and docstrings',
            '  Scenario: Table with escaped pipe',
            '    Given a table:',
            '      | key | val |',
            '      | a \\| b | c |',
            '    And a docstring:',
            '      """',
            '        indented:',
            '          nested: true',
            '      """',
        ].join('\n');
        const parsed = parseFeature(gherkin);
        expect(parsed).not.toBeNull();
        const step0 = parsed?.scenarios[0]?.steps[0];
        expect(step0?.dataTable?.[1]).toEqual(['a | b', 'c']);
        const step1 = parsed?.scenarios[0]?.steps[1];
        expect(step1?.docString).toContain('  indented:');
        expect(step1?.docString).toContain('    nested: true');
    });

    // ── BC-09: Analytics / Cost conservation & bounds ──
    test('BC-09: cacheHitRatio is strictly in [0, 1] or null (never > 1, never fabricated 0)', async () => {
        await checkProperty(
            'cacheHitRatio bounds and absent-not-zero',
            arb.record({
                recordsWithUsage: arb.integer(0, 100),
                inputTokens: arb.integer(0, 1_000_000),
                cacheReadTokens: arb.integer(0, 2_000_000),
            }),
            (totals) => {
                const ratio = cacheHitRatio(totals);
                if (totals.recordsWithUsage === 0 || totals.inputTokens === 0) {
                    expect(ratio).toBeNull();
                } else {
                    expect(ratio).not.toBeNull();
                    expect(ratio as number).toBeGreaterThanOrEqual(0);
                    expect(ratio as number).toBeLessThanOrEqual(1);
                }
                return true;
            },
            { numRuns: 500, seed: 1004 },
        );
    });

    test('BC-09: computeRecordCost is monotonic in token counts and non-negative', async () => {
        await checkProperty(
            'computeRecordCost non-negativity and monotonicity',
            arb.record({
                inputA: arb.integer(0, 100_000),
                inputDelta: arb.integer(0, 100_000),
                outputA: arb.integer(0, 100_000),
                outputDelta: arb.integer(0, 100_000),
            }),
            ({ inputA, inputDelta, outputA, outputDelta }) => {
                const base = {
                    sessionId: 's',
                    source: 'claude',
                    model: 'claude-sonnet-4',
                    timestamp: '2026-01-01T00:00:00Z',
                    date: '2026-01-01',
                    inputTokens: inputA,
                    outputTokens: outputA,
                    cacheReadTokens: 0,
                    cacheCreationTokens: 0,
                    costUsd: 0,
                    usageReported: true,
                };
                const c1 = computeRecordCost(base);
                const c2 = computeRecordCost({
                    ...base,
                    inputTokens: inputA + inputDelta,
                    outputTokens: outputA + outputDelta,
                });
                expect(c1.costUsd).toBeGreaterThanOrEqual(0);
                expect(c2.costUsd).toBeGreaterThanOrEqual(c1.costUsd);
                return true;
            },
            { numRuns: 200, seed: 1005 },
        );
    });

    // ── BC-10: Locks, process liveness, unique temp paths & migration idempotency ──
    test('BC-10: isProcessAlive rejects non-positive/non-integer PIDs and accepts live self', async () => {
        await proveExhaustive(
            'isProcessAlive invalid PID domain',
            [0, -1, -999, 1.5, Number.NaN, Number.POSITIVE_INFINITY],
            (pid) => {
                expect(isProcessAlive(pid)).toBe(false);
                return true;
            },
        );
        expect(isProcessAlive(process.pid)).toBe(true);
    });

    test('BC-10: uniqueTempPath generates collision-free sibling paths across 500 rapid calls', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-pbt-tmp-'));
        try {
            const target = join(dir, 'receipt.json');
            const seen = new Set<string>();
            for (let i = 0; i < 500; i++) {
                const p = uniqueTempPath(target, 'receipt');
                expect(p.startsWith(`${target}.receipt.`)).toBe(true);
                expect(seen.has(p)).toBe(false);
                seen.add(p);
            }
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('BC-10: CLI SQLite migrations are replay-idempotent on fresh in-memory DB', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            await applyCliMigrations(db);
            const firstTables = await db.queryAll<{ name: string }>(
                "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
            );
            expect(firstTables.length).toBeGreaterThan(10);
            await applyCliMigrations(db);
            const secondTables = await db.queryAll<{ name: string }>(
                "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
            );
            expect(secondTables).toEqual(firstTables);
        } finally {
            await db.close();
        }
    });

    test('PBT engine self-verification: shrinks counterexamples and rejects refuted/empty theorems', async () => {
        // Verify checkProperty catches falsified predicate and shrinks integers/strings/arrays/records
        await expect(
            checkProperty(
                'false-integer',
                arb.record({
                    n: arb.integer(1, 50),
                    b: arb.boolean(),
                    s: arb.string({ minLength: 1, maxLength: 10, alphabet: 'ab' }),
                    xs: arb.array(arb.integer(1, 10), { minLength: 1, maxLength: 4 }),
                }),
                ({ n, b, s, xs }) => n < 1 && !b && s.length === 0 && xs.length === 0,
                { numRuns: 10, seed: 42 },
            ),
        ).rejects.toThrow(/Minimal counterexample/);

        // Verify proveExhaustive refutes false theorems and rejects empty domains
        await expect(proveExhaustive('refuted', [1, 2], (x) => x !== 2)).rejects.toThrow(/REFUTED/);
        await expect(proveExhaustive('empty', [], () => true)).rejects.toThrow(/vacuously checked 0 states/);
    });

    // ── Round 2 Formal Proofs & Property Tests ──────────────────────────────────

    test('R2 BC-09 [THEOREM]: analytics session paging is immune to SQL injection and prototype keys', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            await applyCliMigrations(db);
            const adversarialKeys = [
                'toString',
                'constructor',
                '__proto__',
                'start; DROP TABLE history_message; --',
                '',
            ];
            const adversarialDirs = ['DESC; DROP TABLE history_message; --', 'asc', 'DESC', 'invalid'];
            const pairs: Array<[string, string]> = [];
            for (const k of adversarialKeys) for (const d of adversarialDirs) pairs.push([k, d]);

            const emptySel = {
                since: null,
                until: null,
                sources: null,
                models: null,
                tools: null,
                skills: null,
                sessionId: null,
                runId: null,
                taskWbs: null,
            };
            await proveExhaustive('analytics-sql-safety', pairs, async ([sortBy, sortDir]) => {
                const rawPage = await bySessionPage(db, emptySel, {
                    limit: 10,
                    offset: 0,
                    sortBy: sortBy as never,
                    sortDir: sortDir as never,
                });
                const rollupPage = await historyBoardSessionsFromRollup(db, emptySel, {
                    page: 1,
                    pageSize: 10,
                    sortBy,
                    sortDir: sortDir as never,
                });
                expect(rawPage.items).toEqual([]);
                expect(rollupPage.items).toEqual([]);
                return true;
            });
        } finally {
            await db.close();
        }
    });

    test('R2 BC-09: bySession & bySessionPage preserve assistant model over NULL user rows and exclude poll-duplicate duration', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            await applyCliMigrations(db);
            const now = '2026-06-01T10:00:00.000Z';
            await db.run(
                `INSERT INTO history_message (record_hash, source, source_file, source_line, record_type, provenance, session_id, seq, role, model, ts, input_tokens, output_tokens, duration_ms, disposition, imported_at)
                 VALUES (?, 'claude', 'f1.jsonl', 1, 'message', 'interactive', 'sess-1', 1, 'user', NULL, ?, 10, 0, NULL, 'normal', ?),
                        (?, 'claude', 'f1.jsonl', 2, 'message', 'interactive', 'sess-1', 2, 'assistant', 'claude-sonnet-4', ?, 50, 20, 400, 'normal', ?),
                        (?, 'claude', 'f1.jsonl', 3, 'message', 'interactive', 'sess-1', 3, 'assistant', 'claude-sonnet-4', ?, 0, 0, 9999, 'poll-duplicate', ?)`,
                'h1',
                now,
                now,
                'h2',
                now,
                now,
                'h3',
                now,
                now,
            );
            const sel = {
                since: null,
                until: null,
                sources: null,
                models: null,
                tools: null,
                skills: null,
                sessionId: null,
                runId: null,
                taskWbs: null,
            };
            const top = await bySession(db, sel, 10);
            const page = await bySessionPage(db, sel, { limit: 10, offset: 0, sortBy: 'start', sortDir: 'desc' });
            expect(top).toHaveLength(1);
            expect(top[0]?.model).toBe('claude-sonnet-4');
            expect(top[0]?.assistantDurationMs).toBe(400);
            expect(page.items).toEqual(top);
        } finally {
            await db.close();
        }
    });

    test('R2 BC-09: rollup buckets respect tool filter parity and kpiTrend preserves tool-only days', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            await applyCliMigrations(db);
            await db.run(
                `INSERT INTO history_board_tool_5m (bucket_start, session_id, source, model, tool_name, skill_name, fresh_input_tokens_alloc, cache_read_tokens_alloc, cache_write_tokens_alloc, output_tokens_alloc, calls, errors, duration_ms)
                 VALUES ('2026-06-01T10:00:00Z', 's1', 'claude', 'm1', 'bash', '', 100, 0, 0, 50, 3, 0, 300),
                        ('2026-06-02T10:00:00Z', 's2', 'claude', 'm1', 'read', '', 40, 0, 0, 10, 2, 0, 100)`,
            );
            await db.run(
                `INSERT INTO history_board_message_5m (bucket_start, session_id, source, model, fresh_input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, messages, assistant_duration_ms, assistant_duration_samples)
                 VALUES ('2026-06-01T10:00:00Z', 's1', 'claude', 'm1', 100, 0, 0, 50, 1, 300, 1)`,
            );
            const sel = {
                since: null,
                until: null,
                sources: null,
                models: null,
                tools: ['bash'],
                skills: null,
                sessionId: null,
                runId: null,
                taskWbs: null,
            };
            const buckets = await historyBoardBucketsFromRollup(db, sel, '1d', 'model');
            const summary = await historyBoardSummaryFromRollup(db, sel, '1d', 'model');
            expect(buckets).toEqual(summary.buckets);
            expect(buckets).toHaveLength(1);
            expect(buckets[0]?.freshInputTokens).toBe(100);

            const trend = await historyBoardKpiTrendFromRollup(db, { ...sel, tools: null });
            const totalTrendCalls = trend.reduce((acc, r) => acc + r.toolCalls, 0);
            expect(totalTrendCalls).toBe(5);
            expect(trend.map((r) => r.day)).toEqual(['2026-06-01', '2026-06-02']);
        } finally {
            await db.close();
        }
    });

    test('R2 BC-10: SystemEventDao.eventSummary conservation holds for sub-second windows & adversarial bucketMs, and pruneQuotas isolates LIKE metacharacters', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            await applyCliMigrations(db);
            const dao = new SystemEventDao(db);
            await dao.insert({
                id: 'e1',
                event_name: 'a_b.one',
                occurred_at: '2026-06-01T10:00:00.950Z',
                payload_json: JSON.stringify({ presentation: { severity: 'info' } }),
            });
            await dao.insert({
                id: 'e2',
                event_name: 'axb.two',
                occurred_at: '2026-06-01T10:00:00.980Z',
                payload_json: JSON.stringify({ presentation: { severity: 'error' } }),
            });

            await proveExhaustive(
                'eventSummary-conservation',
                [100, 1000, Number.POSITIVE_INFINITY, Number.NaN, 0, -50],
                async (bucketMs) => {
                    const res = await dao.eventSummary({
                        since: '2026-06-01T10:00:00.900Z',
                        until: '2026-06-01T10:00:01.000Z',
                        bucketMs,
                    });
                    const bucketSum = res.eventVolumeBuckets.reduce((s, b) => s + b.total, 0);
                    expect(res.totalEvents).toBe(2);
                    expect(bucketSum).toBe(res.totalEvents);
                    return true;
                },
            );

            const deleted = await dao.pruneQuotas([{ prefix: 'a_b', quota: 0 }]);
            expect(deleted).toBe(1);
            const remaining = await dao.query({ limit: 10 });
            expect(remaining.map((r) => r.event_name)).toEqual(['axb.two']);
        } finally {
            await db.close();
        }
    });

    test('R2 BC-10 [THEOREM]: validateStageRegistryGraph is permutation-invariant across all alias/ID collision orders', async () => {
        const makeRec = (id: string, aliases: string[]) =>
            parseStageRecord({
                schema_version: { major: 1, minor: 0 },
                id,
                aliases,
                description: `stage ${id}`,
                reasoning_skill: 'sp-code-implementation',
                mutation_class: 'none',
                execution: { kind: 'inline', current_agent_allowed: true },
                artifacts: [{ kind: 'report', direction: 'output', required: true }],
                retry: { max_attempts: 1, terminal_stop: 'fail' },
                model_policy: { min_tier: 'cheap', fallback: [] },
            });
        const base = [makeRec('stage-a', ['stage-b']), makeRec('stage-b', []), makeRec('stage-c', ['stage-a'])];
        const perms = [
            [0, 1, 2],
            [0, 2, 1],
            [1, 0, 2],
            [1, 2, 0],
            [2, 0, 1],
            [2, 1, 0],
        ];
        const resolver = {
            hasSkill: () => true,
            hasCommand: () => true,
            hasArtifact: () => true,
            hasGate: () => true,
            hasWorkflow: () => true,
            hasAdapter: () => true,
            hasArtifactPath: () => true,
        };
        await proveExhaustive('stage-registry-permutation', perms, (order) => {
            const ordered = order.flatMap((idx) => {
                const rec = base[idx];
                return rec ? [rec] : [];
            });
            const res = validateStageRegistryGraph(ordered, { resolver });
            expect(res.ok).toBe(false);
            expect(res.diagnostics.some((d) => d.code === 'duplicate-id')).toBe(true);
            return true;
        });
    });

    test('R2 BC-10: splitSqlStatements preserves string/comment/trigger semicolons and applyCliMigrations survives missing optional tables', async () => {
        const script = [
            'INSERT INTO t VALUES (\'a;b\', "c;d");',
            '-- comment with ; semicolon',
            'CREATE TRIGGER trg AFTER INSERT ON t BEGIN INSERT INTO log VALUES (1); UPDATE t SET x = 2; END;',
            '/* block ; comment */ SELECT 1;',
        ].join('\n');
        const stmts = splitSqlStatements(script);
        expect(stmts).toHaveLength(3);
        expect(stmts[0]).toContain("'a;b'");
        expect(stmts[1]).toContain('CREATE TRIGGER trg');
        expect(stmts[1]).toContain('END');
        expect(stmts[2]).toContain('SELECT 1');

        // Partial-schema foundation-only DB lacking inbox_messages / coordination_runs / decision_logs
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            await db.exec('CREATE TABLE "__spur_cli_migrations" (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);');
            await db.run(
                'INSERT INTO "__spur_cli_migrations" (id, applied_at) VALUES (?, ?), (?, ?)',
                '0000_spur_cli_foundation',
                Date.now(),
                '0001_spur_cli_team_inbox',
                Date.now(),
            );
            // Must converge without throwing `SQLiteError: no such table`
            await applyCliMigrations(db);
            expect(await applyCliMigrations(db)).toBe(0);
        } finally {
            await db.close();
        }
    });

    test('R2 BC-10: atomicWriteFileSync roundtrips arbitrary UTF-8 payloads with zero leftover temp files', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-pbt-atomic-'));
        try {
            const dest = join(dir, 'nested', 'payload.txt');
            await checkProperty(
                'atomicWriteFileSync roundtrip',
                arb.adversarialString(),
                (content) => {
                    atomicWriteFileSync(dest, content, 'pbt');
                    expect(readFileSync(dest, 'utf8')).toBe(content);
                    const entries = readdirSync(join(dir, 'nested'));
                    expect(entries).toEqual(['payload.txt']);
                    return true;
                },
                { numRuns: 40, seed: 2026 },
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    // ── Round 3 Property Tests & Equivalence Proofs ──
    test('R3: fresh-DB snapshot fast path & file-DB template seeding are schema- and journal-identical to full 67-step replay', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-pbt-freshdb-'));
        const slowDb = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        const fastMemDb = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        const fastFileDb = await createMigratedDb({ url: join(dir, 'seeded.db') });
        try {
            // Copy array reference so slowDb runs the full 67-step loop instead of the CLI_MIGRATIONS fast path.
            await applyCliMigrations(slowDb, [...CLI_MIGRATIONS]);
            expect(await applyCliMigrations(fastMemDb)).toBe(CLI_MIGRATIONS.length);
            expect(await applyCliMigrations(fastMemDb)).toBe(0);
            expect(await applyCliMigrations(fastFileDb)).toBe(0);

            const masterSql =
                "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name";
            const journalSql = 'SELECT id FROM "__spur_cli_migrations" ORDER BY id';

            const slowMaster = await slowDb.queryAll(masterSql);
            expect(await fastMemDb.queryAll(masterSql)).toEqual(slowMaster);
            expect(await fastFileDb.queryAll(masterSql)).toEqual(slowMaster);

            const slowJournal = await slowDb.queryAll(journalSql);
            expect(await fastMemDb.queryAll(journalSql)).toEqual(slowJournal);
            expect(await fastFileDb.queryAll(journalSql)).toEqual(slowJournal);
        } finally {
            await slowDb.close();
            await fastMemDb.close();
            await fastFileDb.close();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('R3: EvolutionProposalDao.list(order: created_asc) guarantees FIFO non-starvation regardless of updated_at skew', async () => {
        const db = await createMigratedDb({ url: ':memory:' });
        try {
            const dao = new EvolutionProposalDao(db);
            // Insert 6 queued proposals whose updated_at is INVERTED relative to created_at.
            for (let i = 0; i < 6; i += 1) {
                const created = new Date(Date.UTC(2026, 0, 1 + i)).toISOString();
                const updated = new Date(Date.UTC(2026, 5, 20 - i)).toISOString();
                await dao.insert({
                    id: `evp-fifo-${i}`,
                    source: 'history-anatomy',
                    finding_key: `fk-${i}`,
                    target_surface: 'code',
                    target_path: `src/file-${i}.ts`,
                    autonomy_tier: 1,
                    hypothesis: `hyp-${i}`,
                    expected_delta_json: '{}',
                    status: 'queued',
                    created_at: created,
                    updated_at: updated,
                });
            }
            const fifo = await dao.list({ statuses: ['queued'], limit: 3, order: 'created_asc' });
            expect(fifo.map((r) => r.id)).toEqual(['evp-fifo-0', 'evp-fifo-1', 'evp-fifo-2']);
        } finally {
            await db.close();
        }
    });
});
