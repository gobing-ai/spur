/**
 * Task 1654 — durable adoption report parity guard.
 *
 * `docs/reports/workflow-owned-refactor-adoption.md` and its JSON pair are published together.
 * The markdown's embedded elapsed p50 cells and §3 aggregates drifted from the JSON once during
 * task 1654 remediation (review P2), so this test parses both files and pins every markdown p50
 * number to the machine-readable record.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface FixtureActual {
    tag: string;
    elapsedP50Ms: number | null;
}

interface AdoptionRecord {
    replayMatrix: {
        elapsedP50MsOverall: number;
        groups: {
            acceptHappy: { n: number; elapsedP50Ms: number };
            rejectValidation: { n: number; elapsedP50Ms: number };
            baselineRedAndResolveError: { n: number; elapsedP50Ms: number };
        };
        fixtureMatrix: Array<{ fixture: string; actual: FixtureActual[] }>;
    };
    hostE2E: {
        n: number;
        elapsedP50Ms: number;
        summaries: {
            reportOnlyHealthy: { elapsedP50Ms: number };
            applyPreservePrior: { elapsedP50Ms: number };
        };
    };
    subprocessE2E: { n: number; elapsedP50Ms: number };
}

interface VariantRow {
    label: string;
    tags: string[];
    kind: 'values' | 'range' | 'null';
}

const REPORTS_DIR = join(import.meta.dir, '../../../../docs/reports');
const md = readFileSync(join(REPORTS_DIR, 'workflow-owned-refactor-adoption.md'), 'utf8');
const record = JSON.parse(
    readFileSync(join(REPORTS_DIR, 'workflow-owned-refactor-adoption.json'), 'utf8'),
) as AdoptionRecord;
const mdLines = md.split('\n');

const actualByTag = new Map<string, number | null>();
for (const fixture of record.replayMatrix.fixtureMatrix) {
    for (const actual of fixture.actual) actualByTag.set(actual.tag, actual.elapsedP50Ms);
}

function p50For(tag: string): number | null {
    if (!actualByTag.has(tag)) throw new Error(`missing JSON fixture tag: ${tag}`);
    return actualByTag.get(tag) ?? null;
}

function numericP50For(tag: string): number {
    const value = p50For(tag);
    if (typeof value !== 'number') throw new Error(`missing numeric JSON elapsedP50Ms for ${tag}`);
    return value;
}

/** Markdown §1.2 row contract: each row label names the JSON fixture variant tags it summarizes. */
const VARIANT_ROWS: VariantRow[] = [
    { label: 'F01', tags: ['F01'], kind: 'values' },
    { label: 'F07/F08', tags: ['F07', 'F08'], kind: 'values' },
    { label: 'F15', tags: ['F15'], kind: 'values' },
    { label: 'F16', tags: ['F16'], kind: 'values' },
    { label: 'F17', tags: ['F17'], kind: 'values' },
    { label: 'F19-yes / no / defer', tags: ['F19-yes', 'F19-no', 'F19-defer'], kind: 'values' },
    { label: 'F19-stale', tags: ['F19-stale'], kind: 'values' },
    { label: 'F20-headless / declined', tags: ['F20-headless', 'F20-declined'], kind: 'values' },
    { label: 'F21', tags: ['F21'], kind: 'values' },
    { label: 'F22', tags: ['F22'], kind: 'values' },
    { label: 'F23', tags: ['F23'], kind: 'values' },
    { label: 'F24-drift', tags: ['F24-drift'], kind: 'null' },
    {
        label: 'F25 cases',
        tags: [
            'F25-auto-root',
            'F25-auto-apps-web',
            'F25-explicit-api-tests',
            'F25-explicit-ui',
            'F25-explicit-full-order',
        ],
        kind: 'range',
    },
    {
        label: 'F26-none / blockers-first / all',
        tags: ['F26-adapted-none', 'F26-adapted-blockers-first', 'F26-adapted-all'],
        kind: 'values',
    },
    {
        label: 'F27 cases',
        tags: [
            'F27-omitted-empty-repo',
            'F27-explicit-empty-string',
            'F27-nonexistent-path',
            'F27-omitted-recent-changed',
        ],
        kind: 'range',
    },
];

function tableRows(header: string): string[][] {
    const start = mdLines.findIndex((line) => line.trim() === header);
    if (start < 0) return [];
    const rows: string[][] = [];
    for (const line of mdLines.slice(start + 2)) {
        if (!line.trim().startsWith('|')) break;
        rows.push(
            line
                .split('|')
                .slice(1, -1)
                .map((cell) => cell.trim()),
        );
    }
    return rows;
}

const slashNumbers = (cell: string): number[] => cell.split('/').map((part) => Number(part.trim()));
const dashRange = (cell: string): number[] => cell.split('–').map((part) => Number(part.trim()));

describe('refactor adoption report parity (1654)', () => {
    test('§1.2 per-variant p50 cells equal JSON fixtureMatrix elapsedP50Ms', () => {
        const rows = tableRows('| Tag | State | Stop | Findings | Model calls | HITL asked | Checks | p50 ms |');
        expect(rows).toHaveLength(VARIANT_ROWS.length);
        const p50ByLabel = new Map(rows.map((cells) => [cells[0], cells[cells.length - 1]]));

        for (const contract of VARIANT_ROWS) {
            const cell = p50ByLabel.get(contract.label);
            expect(cell).toBeDefined();
            if (contract.kind === 'null') {
                const jsonValues = contract.tags.map(p50For);
                expect(jsonValues.every((value) => value === null)).toBe(true);
                expect(cell?.startsWith('n/a')).toBe(true);
                continue;
            }
            const numeric = contract.tags.map(numericP50For);
            if (contract.kind === 'range') {
                expect(dashRange(cell ?? '')).toEqual([Math.min(...numeric), Math.max(...numeric)]);
                continue;
            }
            expect(slashNumbers(cell ?? '')).toEqual(numeric);
        }
    });

    test('§1.1 F01 p50 equals JSON F01 elapsedP50Ms', () => {
        const row = mdLines.find((line) => line.startsWith('| F01 | healthy report-only |'));
        expect(row).toBeDefined();
        const match = /p50 ([0-9.]+) ms/.exec(row ?? '');
        expect(match).not.toBeNull();
        expect(Number(match?.[1])).toBe(numericP50For('F01'));
    });

    test('§2 host and subprocess p50 cells equal JSON summaries', () => {
        const hostRows = tableRows(
            '| Observation | Fixture | Final | Work items | HITL | Checks | Statuses | Elapsed | Index/prior preserved |',
        );
        const elapsedByObservation = new Map(hostRows.map((cells) => [cells[0], cells[7]]));
        const p50Of = (rowLabel: string): number => {
            const match = /\(p50 ([0-9.]+)\)/.exec(elapsedByObservation.get(rowLabel) ?? '');
            return Number(match?.[1]);
        };
        expect(p50Of('F01-r1/r2/r3')).toBe(record.hostE2E.summaries.reportOnlyHealthy.elapsedP50Ms);
        expect(p50Of('F22-r1/r2/r3')).toBe(record.hostE2E.summaries.applyPreservePrior.elapsedP50Ms);

        const hostOverall = /All 9 observations terminal as expected; p50 ([0-9.]+) ms\./.exec(md);
        expect(Number(hostOverall?.[1])).toBe(record.hostE2E.elapsedP50Ms);

        const subprocessRow = mdLines.find((line) => line.includes('ms**') && line.includes('(p50 '));
        const subprocessP50 = /\(p50 ([0-9.]+) ms\)/.exec(subprocessRow ?? '');
        expect(Number(subprocessP50?.[1])).toBe(record.subprocessE2E.elapsedP50Ms);
    });

    test('§3 deterministic aggregates and overall p50 equal JSON groups', () => {
        const row = mdLines.find((line) => line.startsWith('| Deterministic structural/validation |'));
        expect(row).toBeDefined();
        const cell = row ?? '';
        const aggregate = (label: string): number => Number(new RegExp(`${label} group ([0-9.]+) ms`).exec(cell)?.[1]);
        const groups = record.replayMatrix.groups;
        expect(aggregate('accept-happy')).toBe(groups.acceptHappy.elapsedP50Ms);
        expect(aggregate('reject')).toBe(groups.rejectValidation.elapsedP50Ms);
        expect(aggregate('baseline-red/resolve')).toBe(groups.baselineRedAndResolveError.elapsedP50Ms);
        expect(Number(/overall p50 ([0-9.]+) ms/.exec(cell)?.[1])).toBe(record.replayMatrix.elapsedP50MsOverall);
    });
});
