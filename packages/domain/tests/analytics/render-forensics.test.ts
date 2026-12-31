import { describe, expect, test } from 'bun:test';
import type { HistoryArtifact } from '../../src/analytics/artifact';
import { HISTORY_ARTIFACT_SCHEMA_VERSION } from '../../src/analytics/artifact';
import type { DerivedVariables } from '../../src/analytics/derived';
import { fmtWall, naOrValue, renderForensics } from '../../src/analytics/render-forensics';

function emptyTokens() {
    return {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: 0,
        records: 0,
        recordsWithUsage: 0,
        messages: 0,
        toolCalls: 0,
        durationMs: 0,
        durationUnmeasured: 0,
        assistantDurationMs: 0,
        assistantDurationUnmeasured: 0,
    };
}

function derived(): DerivedVariables {
    return {
        phases: {
            phaseSupport: 'supported',
            invalidPhaseCount: 0,
            phases: [
                { name: 'recon', startedAt: '2026-08-13T10:00:00Z', endedAt: '2026-08-13T10:02:30Z', source: 'todo' },
                {
                    name: 'implement',
                    startedAt: '2026-08-13T10:02:30Z',
                    endedAt: '2026-08-13T10:10:00Z',
                    source: 'todo',
                },
            ],
        },
        timeDecomposition: {
            llmMs: 120_000,
            toolMs: 180_000,
            idleMs: 60_000,
            unattributedMs: 30_000,
            spanMs: 390_000,
            spanExcludedSessions: 0,
        },
        bottlenecks: [{ label: 'LLM latency', ms: 120_000, share: 0.31 }],
    };
}

function artifact(overrides: Partial<HistoryArtifact> = {}): HistoryArtifact {
    return {
        schemaVersion: HISTORY_ARTIFACT_SCHEMA_VERSION,
        generatedAt: '2026-08-07T00:00:00Z',
        spurVersion: '1.0.0',
        selector: { since: null, until: null, sources: null, sessionId: null, runId: null, taskWbs: null },
        coverage: [],
        totals: {
            ...emptyTokens(),
            inputTokens: 1_000_000,
            outputTokens: 500_000,
            cacheReadTokens: 400_000,
            cacheWriteTokens: 100_000,
            records: 10,
            recordsWithUsage: 8,
            messages: 40,
            toolCalls: 25,
        },
        bySource: { claude: { ...emptyTokens(), records: 10 } },
        byModel: { 'claude-3': { ...emptyTokens(), records: 10 } },
        daily: [],
        byTool: [
            {
                toolName: 'Read',
                calls: 10,
                errors: 1,
                durationMsTotal: 5000,
                durationMsMean: 500,
                durationMsMax: 1200,
                durationUnmeasured: 0,
                resultBytes: 2048,
            },
        ],
        bySession: [],
        loops: [],
        warnings: [],
        derived: derived(),
        ...overrides,
    };
}

describe('renderForensics — the 8 derivable sections (R2)', () => {
    const out = renderForensics(artifact());

    test('renders all 8 section headings', () => {
        for (const heading of [
            '## Session Data Summary',
            '### Tool Breakdown',
            '### Token Profile',
            '## Time Decomposition',
            '## Per-Phase Breakdown',
            '## Per-Tool Execution Time',
            '## Bottleneck Ranking',
            '## Raw Data',
        ]) {
            expect(out).toContain(heading);
        }
    });

    test('cache-hit ratio is computed over billed input, never a currency value', () => {
        expect(out).toContain('40.0% of billed input served from cache');
        // R3: no currency anywhere — no $, no USD, no cost line.
        expect(out.includes('$')).toBe(false);
        expect(out.includes('USD')).toBe(false);
        expect(out.toLowerCase().includes('cost')).toBe(false);
    });

    test('per-model cache ratios distinguish small changes and unmeasured usage', () => {
        const a = artifact();
        a.byModel.sol = { ...a.totals, cacheReadTokens: 92865032, inputTokens: 185948615 };
        const rendered = renderForensics(a);
        expect(rendered).toContain('| Cache hit |');
        expect(rendered).toMatch(/\| sol .* 49\.94% \|/);
        expect(rendered).toMatch(/\| claude-3 .* n\/a \|/);
    });

    test('per-phase wall renders from stored boundaries', () => {
        expect(out).toContain('recon');
        expect(out).toContain('2.5m');
    });

    // Task 1660 R2/AC2: new artifacts render accounted work shares summing to 1 with the wall
    // span separately labeled; no exclusive elapsed-time claim is made from aggregate work.
    test('1660 AC2 — new artifacts render accounted shares and separate wall span', () => {
        const a = artifact();
        const d = a.derived;
        if (d === undefined) throw new Error('derived missing');
        d.timeDecomposition.excludedMeasuredMs = 10_000;
        d.timeDecomposition.validSpanExcessMs = 5_000;
        d.timeDecomposition.spanMs = 300_000;
        d.bottlenecks = [
            { label: 'llm', ms: 120_000, share: 0.4, accountedShare: 120 / 390 },
            { label: 'tool', ms: 180_000, share: 0.6, accountedShare: 180 / 390 },
            { label: 'idle', ms: 60_000, share: 0.2, accountedShare: 60 / 390 },
            { label: 'unattributed', ms: 30_000, share: 0.1, accountedShare: 30 / 390 },
        ];
        const rendered = renderForensics(a);
        expect(rendered).toContain('Share of accounted work');
        expect(rendered).toContain('Accounted work total');
        expect(rendered).toContain('Wall span (separate)');
        expect(rendered).toContain('accounting residuals');
        expect(rendered).not.toContain('Legacy share of wall (nonexclusive) |\n');
        const accountedShares = [120, 180, 60, 30].map((n) => Math.round((n / 390) * 100));
        expect(accountedShares.reduce((sum, n) => sum + n, 0)).toBe(100);
    });

    // Legacy artifacts keep the old field shape and are labeled nonexclusive when components
    // exceed the wall span.
    test('1660 AC2 — legacy artifacts label nonexclusive wall shares when components exceed span', () => {
        const legacy = artifact();
        const d = legacy.derived;
        if (d === undefined) throw new Error('derived missing');
        d.timeDecomposition.spanMs = 10_000;
        delete d.timeDecomposition.excludedMeasuredMs;
        delete d.timeDecomposition.validSpanExcessMs;
        const rendered = renderForensics(legacy);
        expect(rendered).toContain('Legacy share of wall (nonexclusive)');
        expect(rendered).toContain('Components exceed wall span');
        expect(rendered).toContain('Wall clock (span, separate)');
        expect(rendered).toContain('nonexclusive ratios, not elapsed-time attribution');
    });

    test('unknown-model usage breakdown comes from the artifact, never inferred from totals', () => {
        const a = artifact({ unknownModelRecordsBySource: { deepseek: 32, pi: 1 } });
        expect(renderForensics(a)).not.toContain('Missing without usage');
        a.unknownModelReasonsBySource = { deepseek: { missingWithUsage: 0, missingWithoutUsage: 32 } };
        const rendered = renderForensics(a);
        expect(rendered).toContain('| Missing with usage | Missing without usage |');
        expect(rendered).toContain('| deepseek | 32 | 0 | 32 |');
        expect(rendered).toContain('| pi | 1 | n/a | n/a |');
    });

    test('1661 AC3 — unknown model records by source and distinct support denominators render honestly', () => {
        const a = artifact({
            unknownModelRecordsBySource: { agy: 1826, claude: 8, deepseek: 20, pi: 3 },
            stepSupport: [
                {
                    source: 'claude',
                    assistantSteps: 226,
                    stepsWithUsage: 226,
                    stepsWithDuration: 112,
                    stepsWithDerivedDuration: 0,
                    stepsWithCacheRead: 226,
                },
            ],
        });
        const rendered = renderForensics(a);
        expect(rendered).toContain('### Unknown model records by source');
        expect(rendered).toContain('| agy | 1826 |');
        expect(rendered).toContain('| deepseek | 20 |');
        expect(rendered).toContain('| **Total** | **1857** |');
        expect(rendered).toContain('total equals byModel.unknown.records');
        expect(rendered).toContain('Assistant steps (raw watermarked)');
        expect(rendered).toContain(
            'raw watermarked counts; duration/usage denominators in bySource use the request-deduped',
        );
    });

    test('1660 AC4 — message accounting table reconciles raw to folded per source and total', () => {
        const a = artifact({
            messageAccounting: [
                { source: 'agy', raw: 1839, watermarkExcluded: 13, requestDedupExcluded: 0, folded: 1826 },
                { source: 'claude', raw: 660, watermarkExcluded: 0, requestDedupExcluded: 114, folded: 546 },
            ],
        });
        const rendered = renderForensics(a);
        expect(rendered).toContain('### Message accounting');
        expect(rendered).toContain('| agy | 1839 | 13 | 0 | 1826 |');
        expect(rendered).toContain('| claude | 660 | 0 | 114 | 546 |');
        expect(rendered).toContain('| **Total** | **2499** | **13** | **114** | **2372** |');
        expect(rendered).toContain('raw = watermark-excluded + request-dedup-excluded + folded');
    });
});

describe('renderForensics — honest unavailability (R5)', () => {
    test('no derived block → not-available lines, not zeros', () => {
        const a = artifact();
        delete (a as Partial<HistoryArtifact>).derived;
        const out = renderForensics(a);
        expect(out).toContain('not available — artifact has no derived block');
        expect(out).not.toContain('| 0% |');
    });

    test('phaseSupport unsupported → its own not-available line', () => {
        const a = artifact({
            derived: { ...derived(), phases: { phaseSupport: 'unsupported', invalidPhaseCount: 0, phases: [] } },
        });
        const out = renderForensics(a);
        expect(out).toContain('no todo-tool phase signal');
        expect(out).toContain('## Time Decomposition');
    });

    test('recordsWithUsage 0 → cache ratio renders n/a, never 0%', () => {
        const t = emptyTokens();
        const a = artifact({
            totals: { ...t, records: 5, messages: 5, toolCalls: 3 },
            bySource: { claude: { ...t, records: 5 } },
            byModel: {},
        });
        const out = renderForensics(a);
        expect(out).toContain('n/a — no records carried provider usage data');
        expect(out).not.toContain('0.0% of billed input');
    });
});

describe('renderForensics — empty buckets and appendix edges', () => {
    test('no tool calls → both tool sections render their empty marker, never divide by zero', () => {
        const out = renderForensics(artifact({ byTool: [] }));
        expect(out).toContain('| (no tool calls in selection) |');
        expect(out.match(/\(no tool calls in selection\)/g)?.length).toBe(2);
    });

    test('todo signal present but zero phases → placeholder row, headings intact', () => {
        const out = renderForensics(
            artifact({
                derived: { ...derived(), phases: { phaseSupport: 'supported', invalidPhaseCount: 0, phases: [] } },
            }),
        );
        expect(out).toContain('| (todo signal present but no phases extracted) |');
    });

    test('zero bottlenecks → threshold marker row', () => {
        const out = renderForensics(artifact({ derived: { ...derived(), bottlenecks: [] } }));
        expect(out).toContain('| (no bottleneck exceeded the ranking threshold) |');
    });

    test('warnings and coverage rows land in the Raw Data appendix', () => {
        const a = artifact();
        a.warnings = [{ code: 'derived-unattributed-time', detail: 'x' }];
        a.coverage = [
            {
                source: 'claude',
                status: 'ok',
                files: 3,
                messages: 40,
                toolCalls: 25,
                unknownRecords: 0,
                lastImportedAt: null,
                parseErrors: 0,
                parseErrorSamples: [],
                validationErrors: 0,
                validationErrorSamples: [],
            },
        ];
        const out = renderForensics(a);
        expect(out).toContain('  - derived-unattributed-time — x');
        expect(out).toContain('| claude | ok | 3 | 40 | 25 | 0 | not available | 0 | 0 |');
    });

    test('HA-S1: population > applied depth renders top N of M, never the array length', () => {
        const a = artifact({
            bySession: [
                {
                    sessionId: 's1',
                    source: 'claude',
                    startedAt: null,
                    messages: 1,
                    toolCalls: 0,
                    tokens: 0,
                    costUsd: 0,
                    topTool: null,
                    assistantDurationMs: 0,
                    assistantDurationUnmeasured: 0,
                },
            ],
            population: { sessions: 35, tools: 12, loops: 4, warnings: 2, appliedTop: 20 },
        });
        const out = renderForensics(a);
        expect(out).toContain('| Sessions | top 20 of 35 |');
        expect(out).toContain('top 20 of 35 sessions · 12 tools · 4 loops · 2 warnings');
    });

    test('HA-S1: whole population shown when population <= array length renders plain count', () => {
        const a = artifact({ population: { sessions: 35, tools: 12, loops: 4, warnings: 2, appliedTop: 50 } });
        a.bySession = [];
        a.byTool = [];
        const out = renderForensics(a);
        expect(out).toContain('| Sessions | 35 |');
        expect(out).toContain('· 12 tools · 4 loops · 2 warnings');
    });

    test('HA-S1: pre-addition artifact (no population) renders not available, never a fabricated count', () => {
        const a = artifact({
            bySession: [
                {
                    sessionId: 's1',
                    source: 'claude',
                    startedAt: null,
                    messages: 1,
                    toolCalls: 0,
                    tokens: 0,
                    costUsd: 0,
                    topTool: null,
                    assistantDurationMs: 0,
                    assistantDurationUnmeasured: 0,
                },
            ],
        });
        const out = renderForensics(a);
        expect(out).toContain('| Sessions | not available |');
        expect(out).toContain('not available sessions');
    });

    test('HA-S1: coverage truncation note appears when error samples hit the cap', () => {
        const a = artifact();
        a.coverage = [
            {
                source: 'claude',
                status: 'degraded',
                files: 3,
                messages: 40,
                toolCalls: 25,
                unknownRecords: 0,
                lastImportedAt: '2026-08-01T00:00:00Z',
                parseErrors: 5,
                parseErrorSamples: Array.from({ length: 20 }, (_, i) => `err${i}`),
                validationErrors: 2,
                validationErrorSamples: [],
            },
        ];
        const out = renderForensics(a);
        expect(out).toContain('| claude | degraded | 3 | 40 | 25 | 0 | 2026-08-01T00:00:00Z | 5 (truncated) | 2 |');
    });

    test('tool with all calls unmeasured renders n/a durations, not 0s', () => {
        const a = artifact();
        a.byTool = [
            {
                toolName: 'Grep',
                calls: 4,
                errors: 0,
                durationMsTotal: 0,
                durationMsMean: 0,
                durationMsMax: 0,
                durationUnmeasured: 4,
                resultBytes: 0,
            },
        ];
        const out = renderForensics(a);
        expect(out).toContain('| Grep | n/a | n/a | n/a | 4 |');
    });

    test('usage records but zero input tokens → n/a, never 0.0%', () => {
        const t = emptyTokens();
        t.records = 5;
        t.recordsWithUsage = 5;
        t.outputTokens = 1_000;
        const a = artifact({ totals: t });
        const out = renderForensics(a);
        expect(out).toContain('n/a — no input tokens reported');
    });

    test('fmtWall scales across forensics ranges', () => {
        expect(fmtWall(86)).toBe('86ms');
        expect(fmtWall(1_230)).toBe('1.2s');
        expect(fmtWall(150_000)).toBe('2.5m');
        expect(fmtWall(7_200_000)).toBe('2.0h');
    });

    test('two tools → both tables sort by descending activity', () => {
        const t = emptyTokens();
        t.records = 6;
        t.recordsWithUsage = 6;
        t.inputTokens = 100;
        const a = artifact({
            totals: t,
            byTool: [
                {
                    toolName: 'Read',
                    calls: 2,
                    errors: 0,
                    durationMsTotal: 3000,
                    durationMsMean: 1500,
                    durationMsMax: 2000,
                    durationUnmeasured: 0,
                    resultBytes: 512,
                },
                {
                    toolName: 'Bash',
                    calls: 9,
                    errors: 1,
                    durationMsTotal: 8000,
                    durationMsMean: 888,
                    durationMsMax: 3000,
                    durationUnmeasured: 0,
                    resultBytes: 1024,
                },
            ],
        });
        const out = renderForensics(a);
        // Calls-descending in Tool Breakdown: Bash (9) before Read (2).
        expect(out.indexOf('| Bash |')).toBeLessThan(out.indexOf('| Read |'));
    });
});

describe('renderForensics — per-step sections (0581)', () => {
    test('pre-0581 artifact → per-step sections state not available (R5)', () => {
        const out = renderForensics(artifact());
        expect(out).toContain(
            '> not available - artifact predates the per-step sections (rerun `spur history analyze`)',
        );
    });

    test('step tables render tokens, support verdicts, and cache-waste aggregates', () => {
        const a = artifact({
            topStepsByTokens: [
                {
                    sessionId: 'sess-long-0001',
                    source: 'omp',
                    ts: '2026-08-17T00:00:00Z',
                    model: 'deepseek-v4-flash',
                    inputTokens: 591_744,
                    cacheReadTokens: 152,
                    outputTokens: 1_775,
                    costUsd: 0.009027,
                    durationMs: 21_605,
                },
            ],
            topStepsByDuration: [
                {
                    sessionId: 'sess-long-0001',
                    source: 'omp',
                    ts: '2026-08-17T00:00:00Z',
                    model: 'glm-5.1',
                    inputTokens: 2_000,
                    cacheReadTokens: null,
                    outputTokens: null,
                    costUsd: null,
                    durationMs: 1_412_287,
                },
            ],
            cacheWaste: {
                steps: 2_478,
                inputTokens: 354_130_045,
                topSteps: [
                    {
                        sessionId: 'sess-long-0001',
                        source: 'omp',
                        ts: '2026-08-17T00:00:00Z',
                        model: 'deepseek-v4-flash',
                        inputTokens: 2_478,
                        cacheReadTokens: 300,
                        outputTokens: 100,
                        costUsd: null,
                        durationMs: 1000,
                        previousModel: 'deepseek-v4-pro',
                        previousGapMs: 360_000,
                    },
                ],
            },
            stepSupport: [
                {
                    source: 'omp',
                    assistantSteps: 81_726,
                    stepsWithUsage: 81_724,
                    stepsWithDuration: 12_900,
                    stepsWithDerivedDuration: 0,
                    stepsWithCacheRead: 81_724,
                },
            ],
        });
        const out = renderForensics(a);
        expect(out).toContain('## Per-Step Analysis');
        expect(out).toContain('### Top Steps by Total Tokens');
        expect(out).toContain('### Top Steps by Duration');
        expect(out).toContain('### Cache Re-Send Waste');
        expect(out).toContain('| omp | 81,726 | yes | yes | yes |');
        // Token cells render with thousands separators; null duration stays `n/a`.
        expect(out).toContain('591,744');
        expect(out).toContain('1,775');
        expect(out).toContain('21.6s');
        expect(out).toContain('sess-long-00…');
        // Duration section: unmeasured exclusion note and n/a cells.
        expect(out).toContain('Excluding 68,826 assistant step(s) without measured duration.');
        expect(out).toContain('n/a');
        // Cache waste: aggregate line with baseline numbers + reuse %.
        expect(out).toContain(
            'Re-sent context: 2,478 steps · 354,130,045 fresh input tokens (input > 100,000 and < 10% cache reuse).',
        );
        expect(out).toContain('12.1%');
        expect(out).toContain('| 12.1% | deepseek-v4-pro | 360.0s |');
    });

    test('no currency in per-step sections (R3)', () => {
        const a = artifact({
            topStepsByTokens: [
                {
                    sessionId: 's1',
                    source: 'omp',
                    ts: null,
                    model: 'm',
                    inputTokens: 1,
                    cacheReadTokens: 0,
                    outputTokens: 0,
                    costUsd: 0.5,
                    durationMs: null,
                },
            ],
            cacheWaste: { steps: 1, inputTokens: 1, topSteps: [] },
        });
        const out = renderForensics(a);
        expect(out.includes('$')).toBe(false);
        expect(out.toLowerCase().includes('cost')).toBe(false);
        expect(out).toContain('n/a'); // NULL duration renders n/a, never zero
    });

    test('empty per-step sections render their markers, never zeros (R5)', () => {
        const a = artifact({
            topStepsByTokens: [],
            topStepsByDuration: [],
            cacheWaste: { steps: 0, inputTokens: 0, topSteps: [] },
            stepSupport: [],
        });
        const out = renderForensics(a);
        expect(out).toContain('(no assistant steps with provider usage in selection)');
        expect(out).toContain('(no assistant steps carry measured duration in selection)');
        expect(out).toContain(
            '(no assistant step met the re-send filter: input > 100,000 tokens and < 10% cache reuse)',
        );
    });

    test('measurement-less source reads unsupported, not zero (AC6)', () => {
        const a = artifact({
            topStepsByTokens: [],
            topStepsByDuration: [],
            cacheWaste: { steps: 0, inputTokens: 0, topSteps: [] },
            stepSupport: [
                {
                    source: 'claude',
                    assistantSteps: 4,
                    stepsWithUsage: 0,
                    stepsWithDuration: 0,
                    stepsWithDerivedDuration: 0,
                    stepsWithCacheRead: 0,
                },
            ],
        });
        const out = renderForensics(a);
        // Support verdicts are `no`, and the section bodies stay honest: no ranked rows,
        // no fabricated numbers.
        expect(out).toContain('| claude | 4 | no | no | no |');
        expect(out).toContain('(no assistant steps with provider usage in selection)');
        expect(out).toContain('(no assistant steps carry measured duration in selection)');
    });
});

describe('0677 absent-not-zero rendering', () => {
    test('naOrValue: null renders "not available"; a measured zero renders as zero', () => {
        expect(naOrValue(null, fmtWall)).toBe('not available');
        expect(naOrValue(0, fmtWall)).toBe(fmtWall(0));
        expect(naOrValue(0, fmtWall)).toBe('0ms');
    });

    test('phase with a null boundary renders not available, never a fabricated wall time', () => {
        const base = derived();
        base.phases.phases = [
            { name: 'no-start', startedAt: null, endedAt: '2026-08-13T10:02:30Z', source: 'todo' },
            {
                name: 'fully-measured',
                startedAt: '2026-08-13T10:00:00Z',
                endedAt: '2026-08-13T10:01:00Z',
                source: 'todo',
            },
        ];
        const md = renderForensics(artifact({ derived: base }));
        expect(md).toContain('| no-start | not available | not available |');
        expect(md).not.toContain('| no-start | not available | 0ms');
        expect(md).toContain('fully-measured');
    });
});

describe('renderForensics — protocol usage (1398 R4)', () => {
    test('renders the tool table with real percentiles and an honest unmeasured column', () => {
        const a = artifact({
            protocolUsage: {
                tools: [
                    {
                        tool: 'task_show',
                        calls: 2,
                        failures: 1,
                        failureRate: 1 / 3,
                        p50Ms: 10,
                        p95Ms: 30,
                        durationUnmeasured: 1,
                    },
                ],
                resources: [{ uri: 'spur://tasks/1', reads: 2, failures: 1 }],
                byActor: [{ actor: 'unknown', calls: 0, failures: 1 }],
                a2a: [{ member: 'coder', received: 1, replayed: 1, conflict: 1, cancelled: 1 }],
                authDenied: [{ surface: 'mcp', reason: 'missing', count: 1 }],
            },
        } as Partial<HistoryArtifact>);
        const out = renderForensics(a);
        expect(out).toContain('### Protocol Usage');
        expect(out).toContain('| task_show | 2 | 1 | 33% |');
        expect(out).toContain('| spur://tasks/1 | 2 | 1 |');
        expect(out).toContain('| coder | 1 | 1 | 1 | 1 |');
        expect(out).toContain('| mcp | missing | 1 |');
    });

    test('an empty window reads not available, never zeros', () => {
        const a = artifact({
            protocolUsage: {
                tools: [],
                resources: [],
                byActor: [],
                a2a: [],
                authDenied: [],
                failureClusters: [],
            },
        } as Partial<HistoryArtifact>);
        const out = renderForensics(a);
        expect(out).toContain('not available (no protocol events in window)');
    });

    test('an artifact without the block reads not available', () => {
        const out = renderForensics(artifact());
        expect(out).toContain('not available (artifact predates protocol usage collection)');
    });
});

describe('renderForensics — surface usage (1399 R4)', () => {
    test('a comparable window names zero-use surfaces', () => {
        const a = artifact({
            surfaceUsage: {
                items: [
                    { kind: 'command', name: 'sp:dev-run', calls: 4 },
                    { kind: 'skill', name: 'sp:brainstorm', calls: 0 },
                ],
                zeroUse: [{ kind: 'skill', name: 'sp:brainstorm' }],
                windowDays: 45,
                comparable: true,
            },
        } as Partial<HistoryArtifact>);
        const out = renderForensics(a);
        expect(out).toContain('### Surface Usage');
        expect(out).toContain('| sp:dev-run | 4 |');
        expect(out).toContain('| sp:brainstorm | skill |');
    });

    test('a short window renders not comparable and claims no zero-use', () => {
        const a = artifact({
            surfaceUsage: {
                items: [{ kind: 'command', name: 'sp:dev-run', calls: 0 }],
                zeroUse: [],
                windowDays: 12,
                comparable: false,
            },
        } as Partial<HistoryArtifact>);
        const out = renderForensics(a);
        expect(out).toContain('not comparable (window < 30d');
        expect(out).not.toContain('| Zero-use surface |');
    });

    test('an absent block reads not available', () => {
        expect(renderForensics(artifact())).toContain('not available (artifact predates surface usage collection)');
    });
});
