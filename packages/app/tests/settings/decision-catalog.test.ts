import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DecisionReliabilityReport } from '../../src/decision/decision-reliability';
import { collectDecisionCatalog, reduceDecisionReliability } from '../../src/settings/decision-catalog';

describe('collectDecisionCatalog', () => {
    test('maps winners with fallback answer, raw YAML, load errors and duplicate ids', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-decision-catalog-'));
        try {
            mkdirSync(join(cwd, '.spur', 'decisions'), { recursive: true });
            writeFileSync(
                join(cwd, '.spur', 'decisions', 'a.yaml'),
                [
                    'version: 1',
                    'defaults:',
                    '    minConfidence: 0.8',
                    'decisions:',
                    '    pick-one:',
                    '        type: choice',
                    '        description: Which answer wins?',
                    '        instructions: Answer carefully.',
                    '        fallback: beta',
                    '        parameters:',
                    '            target:',
                    '                type: string',
                    '        criteria:',
                    '            alpha: first option',
                    '            beta: second option',
                    '    shared-id:',
                    '        type: noul',
                    '        description: Yes or no?',
                    '        fallback: true',
                    '    score-one:',
                    '        type: score',
                    '        description: How confident are you?',
                    '        criteria:',
                    '            - low signal',
                    '            - high signal',
                    '        fallback: 0',
                    '    noul-one:',
                    '        type: noul',
                    '        criteria:',
                    '            true:',
                    '                weight: 1',
                    '            false: no outcome',
                    '        fallback: false',
                    '',
                ].join('\n'),
            );
            writeFileSync(
                join(cwd, '.spur', 'decisions', 'b.yaml'),
                [
                    'version: 1',
                    'decisions:',
                    '    shared-id:',
                    '        type: noul',
                    '        description: Duplicate declaration',
                    '        fallback: false',
                    '',
                ].join('\n'),
            );
            writeFileSync(join(cwd, '.spur', 'decisions', 'broken.yaml'), 'decisions: [oops');

            const result = await collectDecisionCatalog({ cwd, registered: [], sharedRoot: null });
            expect(result.files.map((file) => file.file).sort()).toEqual(['a.yaml', 'b.yaml']);
            const a = result.files.find((file) => file.file === 'a.yaml');
            expect(a?.layer).toBe('project');
            expect(a?.rawYaml).toContain('pick-one');
            expect(a?.defaults).toEqual({ minConfidence: 0.8 });

            const pick = a?.decisions.find((decision) => decision.id === 'pick-one');
            expect(pick?.question).toBe('Which answer wins?');
            expect(pick?.type).toBe('choice');
            expect(pick?.makerInstructions).toBe('Answer carefully.');
            expect(pick?.minConfidence).toBe(0.8);
            expect(pick?.parameters).toHaveProperty('target');
            expect(pick?.answers).toEqual([
                { value: 'alpha', criteria: 'first option', fallback: false },
                { value: 'beta', criteria: 'second option', fallback: true },
            ]);

            const score = a?.decisions.find((decision) => decision.id === 'score-one');
            expect(score?.answers).toEqual([
                { value: '0', criteria: 'low signal', fallback: true },
                { value: '1', criteria: 'high signal', fallback: false },
            ]);
            const noul = a?.decisions.find((decision) => decision.id === 'noul-one');
            expect(noul?.question).toBe('noul-one');
            expect(noul?.answers[0]).toEqual({ value: 'true', criteria: '{"weight":1}', fallback: false });
            expect(noul?.answers[1]).toEqual({ value: 'false', criteria: 'no outcome', fallback: true });

            expect(result.loadErrors).toHaveLength(1);
            expect(result.loadErrors[0]?.path).toContain('broken.yaml');
            expect(result.duplicateIds).toHaveLength(1);
            expect(result.duplicateIds[0]?.id).toBe('shared-id');
            expect(result.duplicateIds[0]?.sources).toHaveLength(2);
        } finally {
            rmSync(cwd, { recursive: true, force: true });
        }
    });
});

function group(
    decisionId: string,
    samples: number,
    accepted: number,
    fallbacks: Record<string, number>,
    p50: number | null,
) {
    return {
        decisionId,
        maker: 'typesafe',
        evidence: 'recorded' as const,
        samples,
        accepted,
        acceptedRate: samples > 0 ? accepted / samples : 0,
        fallbacks,
        medianConfidence: null,
        p50DurationMs: p50,
        p95DurationMs: null,
        firstSeen: null,
        lastSeen: null,
        outcomes: {},
        accuracy: null,
        fallbackAccuracy: null,
    };
}

describe('reduceDecisionReliability', () => {
    test('reduces matching groups to samples/rates/p50 and reports samples: 0 when empty', () => {
        const report: DecisionReliabilityReport = {
            generatedAt: '2026-12-19T00:00:00.000Z',
            groups: [group('pick-one', 4, 3, { quota: 1 }, 120), group('other', 10, 10, {}, 10)],
        };
        expect(reduceDecisionReliability(report, 'pick-one')).toEqual({
            samples: 4,
            acceptedRate: 0.75,
            fallbackRate: 0.25,
            p50Ms: 120,
        });
        expect(reduceDecisionReliability(report, 'unknown')).toEqual({ samples: 0 });
    });
});
