/**
 * Property-Based Tests & Formal Invariant Proofs — `@gobing-ai/spur-domain`
 *
 * Covers historical bug classes BC-08 (Markdown/YAML/BDD), BC-09 (Analytics/Costs),
 * and BC-10 (Locks/Storage/Migrations), plus verified counterexample witnesses.
 */
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { cacheHitRatio, computeRecordCost } from '../../src/analytics/costs';
import { parseFeature } from '../../src/bdd/parser';
import { applyCliMigrations } from '../../src/migrations';
import { isProcessAlive, uniqueTempPath } from '../../src/planning/locks';
import { MarkdownDocument } from '../../src/planning/markdown-document';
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
});
