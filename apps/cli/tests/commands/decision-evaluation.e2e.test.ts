import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { type MainOptions, main as runMain } from '../../src/index';

/**
 * P2 task 1561 — outcome-backed decision evaluation over the REAL CLI/hub/persistence path.
 *
 * What this proves: case orchestration, scoring, shadow attribution and production isolation using
 * controlled maker answers at the wire (a local Kev/TypeSafe HTTP fixture). What it does NOT prove:
 * model quality — the twelve labels are authored fixture truth, never a production outcome, and no
 * vendor backend is contacted (`mode: 'fixture'`).
 */

interface EvalCase {
    caseId: string;
    decisionId: string;
    params: Record<string, string>;
    evidence: string;
    expectedValue: string;
    observedOutcome: string;
    backend: { answer?: string; confidence?: number; unavailable?: boolean; shadow?: boolean };
}

interface TaskVocabulary {
    criteria: string[];
    fallback: string;
    /** Whether the decision declares a required `wbs` parameter. */
    requiredWbs: boolean;
}

/** The two shipped decisions under evaluation, and the vocabulary each one answers from. */
const VOCABULARY: Record<string, TaskVocabulary> = {
    'task-failure-class': { criteria: ['fix', 'stop'], fallback: 'fix', requiredWbs: true },
    'executor-failure-class': {
        criteria: ['resource-exhaustion', 'auth', 'task-defect'],
        fallback: 'task-defect',
        requiredWbs: false,
    },
};

const OUTCOME_MAP: Record<string, Record<string, string[]>> = {
    'task-failure-class': { fix: ['fixed'], stop: ['not-fixed'] },
    'executor-failure-class': {
        'resource-exhaustion': ['resource'],
        auth: ['auth'],
        'task-defect': ['task-defect'],
    },
};

const FIXTURE = JSON.parse(readFileSync(resolve(import.meta.dir, '../fixtures/decision-evaluation.json'), 'utf8')) as {
    schemaVersion: number;
    cases: EvalCase[];
};

const dims = [] as string[];
afterAll(() => {
    for (const dir of dims) rmSync(dir, { recursive: true, force: true });
});

function tempProject(): string {
    const dir = mkdtempSync(join(tmpdir(), 'spur-decision-eval-'));
    dims.push(dir);
    mkdirSync(join(dir, '.spur', 'decisions'), { recursive: true });
    return dir;
}

async function main(argv: string[], cwd: string): Promise<{ code: number; stdout: string; stderr: string }> {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await runMain(argv, {
        cwd,
        output: {
            write: (message: string) => {
                stdout.push(message);
            },
            error: (message: string) => {
                stderr.push(message);
            },
        },
    } satisfies MainOptions);
    return { code, stdout: stdout.join('\n'), stderr: stderr.join('\n') };
}

/**
 * The project catalog that replaces the shipped one. Layers win per FILE BASENAME, so an override of
 * `task-failure-class` must be named `task-pipeline.yaml` and an override of `executor-failure-class`
 * must be named `executor.yaml`; a new basename would duplicate the decision id instead.
 */
function catalogFileFor(decisionId: string): string {
    return decisionId === 'task-failure-class' ? 'task-pipeline.yaml' : 'executor.yaml';
}

/** A catalog redeclaring one decision with an explicit shadow (the only way to configure one). */
function shadowCatalog(decisionId: string): string {
    const vocabulary = VOCABULARY[decisionId] as TaskVocabulary;
    const criteria = vocabulary.criteria.map((key) => `            ${key}: ${key}`).join('\n');
    const parameter = vocabulary.requiredWbs
        ? '        parameters:\n            wbs:\n                type: string\n                description: Task WBS.\n'
        : '        parameters:\n            wbs:\n                type: string\n                description: Task WBS.\n                default: ""\n';
    return [
        'version: 1',
        'decisions:',
        `    ${decisionId}:`,
        '        type: choice',
        '        shadow: typesafe',
        `${parameter}        criteria:`,
        criteria,
        `        fallback: ${vocabulary.fallback}`,
        '',
    ].join('\n');
}

/** Probabilities must cover every criterion and sum to 1 (upstream answer validation). */
function wireAnswer(decisionId: string, answer: string, confidence: number): Record<string, unknown> {
    const criteria = (VOCABULARY[decisionId] as TaskVocabulary).criteria;
    const rest = (1 - confidence) / Math.max(1, criteria.length - 1);
    return {
        type: 'choice',
        choice: answer,
        confidence,
        probabilities: Object.fromEntries(criteria.map((key) => [key, key === answer ? confidence : rest])),
    };
}

interface WireServer {
    baseURL: string;
    hits: number;
    stop(): void;
}

/** A real HTTP backend speaking the TypeSafe wire (`/v1/systemone`), answering one case. */
function wireServer(caseSpec: EvalCase, role: 'primary' | 'shadow'): WireServer {
    const state = { hits: 0 };
    const server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        fetch: async () => {
            state.hits += 1;
            if (caseSpec.backend.unavailable === true) {
                // 400 is a non-retryable backend fault: the case stays fast, deterministic and
                // measured as unavailable rather than as a slow timeout.
                return new Response(JSON.stringify({ error: 'backend unavailable' }), {
                    status: 400,
                    headers: { 'content-type': 'application/json' },
                });
            }
            // A shadow answers differently on purpose, so attribution is observable.
            const answer =
                role === 'shadow'
                    ? (VOCABULARY[caseSpec.decisionId] as TaskVocabulary).fallback
                    : (caseSpec.backend.answer as string);
            const confidence = role === 'shadow' ? 0.6 : (caseSpec.backend.confidence ?? 0.9);
            return new Response(
                JSON.stringify({
                    answers: { [caseSpec.decisionId]: wireAnswer(caseSpec.decisionId, answer, confidence) },
                    model: role === 'shadow' ? 'typesafe-fixture' : 'kev-fixture',
                }),
                { headers: { 'content-type': 'application/json' } },
            );
        },
    });
    return {
        baseURL: `http://127.0.0.1:${server.port}`,
        get hits() {
            return state.hits;
        },
        stop: () => server.stop(true),
    };
}

interface ServedResult {
    value: string;
    source: 'model' | 'default';
    reason: string;
    confidence: number | null;
    durationMs: number;
    maker: string;
    invocationId: string;
    servedModel?: string;
    attempts?: Array<{ maker: string; reason: string; durationMs: number }>;
    shadow?: {
        maker: string;
        value?: string | number | boolean;
        reason: string;
        confidence: number | null;
        durationMs: number;
    };
}

interface CaseRow {
    caseId: string;
    role: 'primary' | 'shadow';
    decisionId: string;
    maker: string;
    primaryInvocationId: string | null;
    expectedValue: string | null;
    observedOutcome: string;
    served: {
        value: string | number | boolean | null;
        source: string | null;
        reason: string | null;
        confidence: number | null;
        durationMs: number | null;
        servedModel: string | null;
    };
    correctness: 'correct' | 'incorrect' | 'unavailable' | 'unknown';
    availability: 'available' | 'unavailable' | 'unknown';
    attempts: ServedResult['attempts'] | null;
}

/** Score one served result against the case's authored label. */
function score(
    caseSpec: Omit<EvalCase, 'expectedValue'> & { expectedValue: string | null },
    served: ServedResult,
    role: 'primary' | 'shadow',
): CaseRow {
    const fresh = role === 'shadow';
    const value = fresh ? (served.shadow?.value ?? null) : served.value;
    const reason = fresh ? (served.shadow?.reason ?? null) : served.reason;
    const confidence = fresh ? (served.shadow?.confidence ?? null) : served.confidence;
    const maker = fresh ? (served.shadow?.maker ?? null) : served.maker;
    const correctness: CaseRow['correctness'] =
        caseSpec.expectedValue === null
            ? 'unknown'
            : value === null
              ? 'unavailable'
              : String(value) === caseSpec.expectedValue
                ? 'correct'
                : 'incorrect';
    return {
        caseId: caseSpec.caseId,
        role,
        decisionId: caseSpec.decisionId,
        maker: maker ?? 'unknown',
        primaryInvocationId: fresh ? null : served.invocationId,
        expectedValue: caseSpec.expectedValue,
        observedOutcome: caseSpec.observedOutcome,
        served: {
            value,
            source: fresh ? null : served.source,
            reason,
            confidence,
            durationMs: fresh ? (served.shadow?.durationMs ?? null) : served.durationMs,
            servedModel: fresh ? null : (served.servedModel ?? null),
        },
        correctness,
        availability:
            reason === null
                ? 'unknown'
                : reason === 'accepted' || reason === 'low-confidence'
                  ? 'available'
                  : 'unavailable',
        attempts: fresh
            ? null
            : (served.attempts?.map(({ maker, reason, durationMs }) => ({ maker, reason, durationMs })) ?? null),
    };
}

function percentile(values: number[], fraction: number): number | null {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1));
    return sorted[index] ?? null;
}

/** Null, never zero, when the denominator is empty: accuracy without samples is unknown. */
function ratio(numerator: number, denominator: number): number | null {
    return denominator === 0 ? null : numerator / denominator;
}

interface Summary {
    decisionId: string;
    attempted: number;
    available: number;
    labeled: number;
    acceptedCorrect: number;
    acceptedLabeled: number;
    fallbackCorrect: number;
    fallbackLabeled: number;
    accuracyAccepted: number | null;
    accuracyFallback: number | null;
    p50DurationMs: number | null;
    p95DurationMs: number | null;
    baselineCorrect: number;
    baselineTotal: number;
    shadowCalls: number;
    commonAvailable: { caseIds: string[]; labeled: number; candidateCorrect: number; baselineCorrect: number };
    missingData: string[];
}

function summarise(decisionId: string, rows: CaseRow[]): Summary {
    const cases = new Set(rows.map((row) => row.caseId));
    const primary = rows.filter((row) => row.role === 'primary');
    const labeled = primary.filter((row) => row.correctness === 'correct' || row.correctness === 'incorrect');
    const accepted = labeled.filter((row) => row.served.source === 'model');
    const fallback = labeled.filter((row) => row.served.source === 'default');
    const available = labeled.filter((row) => row.availability === 'available');
    const done = primary.filter((row) => row.served.durationMs !== null).map((row) => row.served.durationMs as number);
    const vocab = VOCABULARY[decisionId] as TaskVocabulary;
    return {
        decisionId,
        attempted: cases.size,
        available: primary.filter((row) => row.availability === 'available').length,
        labeled: labeled.length,
        acceptedCorrect: accepted.filter((row) => row.correctness === 'correct').length,
        acceptedLabeled: accepted.length,
        fallbackCorrect: fallback.filter((row) => row.correctness === 'correct').length,
        fallbackLabeled: fallback.length,
        accuracyAccepted: ratio(accepted.filter((row) => row.correctness === 'correct').length, accepted.length),
        accuracyFallback: ratio(fallback.filter((row) => row.correctness === 'correct').length, fallback.length),
        p50DurationMs: percentile(done, 0.5),
        p95DurationMs: percentile(done, 0.95),
        // The declared-fallback baseline is scored on the SAME cases, so a candidate that never
        // answers cannot look better by covering fewer of them.
        baselineCorrect: labeled.filter((row) => vocab.fallback === row.expectedValue).length,
        baselineTotal: labeled.length,
        shadowCalls: rows.filter((row) => row.role === 'shadow').length,
        commonAvailable: {
            caseIds: available.map((row) => row.caseId),
            labeled: available.length,
            candidateCorrect: available.filter((row) => row.correctness === 'correct').length,
            baselineCorrect: available.filter((row) => vocab.fallback === row.expectedValue).length,
        },
        missingData: [
            ...new Set(
                rows
                    .filter((row) => row.served.servedModel === null)
                    .map((row) => `${row.role}/${row.maker}: no servedModel reported`),
            ),
        ],
    };
}

function recommendation(
    summary: Summary,
    rows: CaseRow[],
): { decisionId: string; candidate: string; conclusion: string; evidenceCaseIds: string[]; reason: string } {
    const misses = rows
        .filter((row) => row.role === 'primary' && row.correctness === 'incorrect')
        .map((row) => row.caseId);
    const unavailable = rows
        .filter((row) => row.role === 'primary' && row.correctness === 'unavailable')
        .map((row) => row.caseId);
    // Honest ceilings: a twelve-case fixture suite cannot support a live-superiority claim.
    const conclusion =
        summary.acceptedLabeled === 0
            ? 'insufficient-evidence'
            : misses.length === 0 && summary.acceptedLabeled >= summary.baselineTotal
              ? 'further-trial'
              : 'reject';
    const reasonParts = [
        `${summary.acceptedCorrect}/${summary.acceptedLabeled} accepted answers matched the authored label`,
        `fallback ${summary.fallbackCorrect}/${summary.fallbackLabeled}`,
        `declared-fallback baseline ${summary.baselineCorrect}/${summary.baselineTotal}`,
    ];
    if (unavailable.length > 0) reasonParts.push(`unavailable on ${unavailable.join(', ')}`);
    if (misses.length > 0) reasonParts.push(`missed ${misses.join(', ')}`);
    return {
        decisionId: summary.decisionId,
        candidate: 'kev-local',
        conclusion,
        evidenceCaseIds: [...misses, ...unavailable, ...rows.map((row) => row.caseId)],
        reason: `${reasonParts.join(' · ')}. Fixture labels are authored truth, not a live model-quality measurement.`,
    };
}

function humanReport(report: {
    provenance: { libraryVersion: string; fixtureDigest: string; mode: string };
    summaries: Summary[];
    recommendations: Array<{ decisionId: string; candidate: string; conclusion: string; reason: string }>;
    calls: { primary: number; shadow: number };
}): string {
    const lines = [
        '# P2 decision evaluation (fixture mode)',
        '',
        `- library: @gobing-ai/ts-ai-decision ${report.provenance.libraryVersion}`,
        `- fixture digest: ${report.provenance.fixtureDigest}`,
        `- backend calls: primary ${report.calls.primary} · shadow ${report.calls.shadow}`,
        '',
        '## Summaries',
        '',
        '| decision | attempted / available / labeled | accepted correct | fallback correct | baseline | p50 | p95 | shadow calls |',
        '| --- | --- | --- | --- | --- | --- | --- | --- |',
        ...report.summaries.map(
            (summary) =>
                `| ${summary.decisionId} | ${summary.attempted} / ${summary.available} / ${summary.labeled} | ${summary.acceptedCorrect}/${summary.acceptedLabeled} | ${summary.fallbackCorrect}/${summary.fallbackLabeled} | ${summary.baselineCorrect}/${summary.baselineTotal} | ${summary.p50DurationMs ?? '—'} | ${summary.p95DurationMs ?? '—'} | ${summary.shadowCalls} |`,
        ),
        '',
        '## Recommendations',
        '',
        ...report.recommendations.map(
            (entry) => `- ${entry.decisionId} → ${entry.candidate}: **${entry.conclusion}** — ${entry.reason}`,
        ),
    ];
    return `${lines.join('\n')}\n`;
}

const LIBRARY_VERSION = ((): string => {
    const entry = Bun.resolveSync(
        '@gobing-ai/ts-ai-decision',
        fileURLToPath(new URL('.', import.meta.resolve('@gobing-ai/spur-app'))),
    );
    const manifest = JSON.parse(readFileSync(resolve(entry, '../../package.json'), 'utf8')) as {
        version: string;
    };
    return manifest.version;
})();

const FIXTURE_DIGEST = `sha256:${createHash('sha256')
    .update(readFileSync(resolve(import.meta.dir, '../fixtures/decision-evaluation.json')))
    .digest('hex')}`;

describe('decision evaluation (P2 1561)', () => {
    test('shadow disagreement or failure cannot change the primary answer', async () => {
        const fixture = FIXTURE.cases[1] as EvalCase;
        const primary = wireServer(fixture, 'primary');
        const previousKev = getEnvVar('KEV_BASE_URL');
        const previousKey = getEnvVar('TYPESAFE_API_KEY');
        const previousBase = getEnvVar('TYPESAFE_BASE_URL');
        const results: ServedResult[] = [];
        const shadowHits: number[] = [];
        setEnvVar('KEV_BASE_URL', primary.baseURL);
        try {
            for (const mode of ['none', 'disagreement', 'failure']) {
                const project = tempProject();
                writeFileSync(
                    join(project, '.spur/decisions/task-pipeline.yaml'),
                    mode === 'none'
                        ? shadowCatalog(fixture.decisionId).replace('        shadow: typesafe\n', '')
                        : shadowCatalog(fixture.decisionId),
                );
                const shadow =
                    mode === 'none'
                        ? undefined
                        : wireServer(
                              {
                                  ...fixture,
                                  backend: { ...fixture.backend, unavailable: mode === 'failure' },
                              },
                              'shadow',
                          );
                if (shadow) {
                    setEnvVar('TYPESAFE_API_KEY', 'fixture-key');
                    setEnvVar('TYPESAFE_BASE_URL', shadow.baseURL);
                }
                try {
                    const path = join(project, 'evidence.txt');
                    writeFileSync(path, fixture.evidence);
                    const run = await main(
                        [
                            'decision',
                            'run',
                            fixture.decisionId,
                            '--maker',
                            'kev-local',
                            '--param',
                            'wbs=9001',
                            '--evidence',
                            path,
                            '--json',
                        ],
                        project,
                    );
                    expect(run.code).toBe(0);
                    results.push(JSON.parse(run.stdout) as ServedResult);
                    if (shadow) shadowHits.push(shadow.hits);
                } finally {
                    shadow?.stop();
                }
            }
            const baseline = results[0];
            if (baseline === undefined) throw new Error('The baseline decision did not run');
            for (const served of results) {
                expect(served).toMatchObject({
                    value: 'stop',
                    source: 'model',
                    reason: 'accepted',
                    maker: 'kev-local',
                });
                expect(served.confidence).toBe(baseline.confidence);
            }
            expect(results[1]?.shadow?.value).toBe('fix');
            expect(results[2]?.shadow?.reason).toBe('error');
            expect(primary.hits).toBe(3);
            expect(shadowHits).toEqual([1, 1]);
            const exportDir = getEnvVar('P2_DECISION_EVAL_DIR');
            if (exportDir) {
                mkdirSync(exportDir, { recursive: true });
                writeFileSync(
                    join(exportDir, 'shadow-invariance.json'),
                    JSON.stringify({ mode: 'fixture', primaryCalls: primary.hits, shadowHits, results }, null, 2),
                );
            }
        } finally {
            primary.stop();
            if (previousKev === undefined) removeEnvVar('KEV_BASE_URL');
            else setEnvVar('KEV_BASE_URL', previousKev);
            if (previousKey === undefined) removeEnvVar('TYPESAFE_API_KEY');
            else setEnvVar('TYPESAFE_API_KEY', previousKey);
            if (previousBase === undefined) removeEnvVar('TYPESAFE_BASE_URL');
            else setEnvVar('TYPESAFE_BASE_URL', previousBase);
        }
    });

    test('report scoring keeps availability, labels, attempts and shadow provenance separate', () => {
        const fixture = FIXTURE.cases[0] as EvalCase;
        const served: ServedResult = {
            value: fixture.expectedValue,
            source: 'default',
            reason: 'error',
            confidence: null,
            durationMs: 19,
            maker: 'kev-local',
            invocationId: 'fixture-invocation',
            servedModel: 'primary-model',
            attempts: [{ maker: 'kev-local', reason: 'error', durationMs: 12 }],
            shadow: {
                maker: 'typesafe',
                value: fixture.expectedValue,
                reason: 'accepted',
                confidence: 0.9,
                durationMs: 7,
            },
        };
        const primary = score(fixture, served, 'primary');
        expect(primary.availability).toBe('unavailable');
        expect(primary.correctness).toBe('correct');
        expect(primary.attempts).toEqual(served.attempts);
        const shadow = score(fixture, served, 'shadow');
        expect(shadow.served.durationMs).toBe(7);
        expect(shadow.served.servedModel).toBeNull();
        const unlabeled = score({ ...fixture, expectedValue: null }, served, 'primary');
        expect(unlabeled.correctness).toBe('unknown');
        const summary = summarise(fixture.decisionId, [unlabeled]);
        expect(summary.labeled).toBe(0);
        expect(summary.fallbackLabeled).toBe(0);
        expect(summary.accuracyFallback).toBeNull();
    });

    test('twelve labeled cases produce a repeatable, isolated, outcome-backed report', async () => {
        expect(FIXTURE.cases).toHaveLength(12);
        // The invoking project's database is the production evidence plane; a replay must not write
        // to it. Other worktrees and pipeline runs share this file, so its mtime proves nothing: assert
        // instead that no decision_logs row from this replay's temp catalogs landed there.
        const sourceDb = resolve(import.meta.dir, '../../../../.spur/spur.db');
        const replayStartedAt = new Date().toISOString();

        const rows: CaseRow[] = [];
        const calls = { primary: 0, shadow: 0 };
        const outDir = tempProject();

        for (const caseSpec of FIXTURE.cases) {
            const project = tempProject();
            const wantsShadow = caseSpec.backend.shadow === true;
            writeFileSync(
                join(project, '.spur/decisions', catalogFileFor(caseSpec.decisionId)),
                wantsShadow
                    ? shadowCatalog(caseSpec.decisionId)
                    : shadowCatalog(caseSpec.decisionId).replace('        shadow: typesafe\n', ''),
            );
            writeFileSync(
                join(project, '.spur/config.yaml'),
                [
                    'decisions:',
                    // Pin the candidate per decision id: a per-decision config source outranks any
                    // global default or global override an operator machine may carry, so the
                    // evaluation is reproducible outside this checkout.
                    '    makers:',
                    `        ${caseSpec.decisionId}: kev-local`,
                    '    outcomeMap:',
                    `        ${caseSpec.decisionId}:`,
                    ...Object.entries(OUTCOME_MAP[caseSpec.decisionId] ?? {}).map(
                        ([value, outcomes]) => `            ${value}: [${outcomes.join(', ')}]`,
                    ),
                    '',
                ].join('\n'),
            );

            const primary = wireServer(caseSpec, 'primary');
            const shadow = wantsShadow ? wireServer(caseSpec, 'shadow') : undefined;
            const previousKev = getEnvVar('KEV_BASE_URL');
            const previousTypesafeKey = getEnvVar('TYPESAFE_API_KEY');
            const previousTypesafeBase = getEnvVar('TYPESAFE_BASE_URL');
            setEnvVar('KEV_BASE_URL', primary.baseURL);
            if (shadow !== undefined) {
                setEnvVar('TYPESAFE_API_KEY', 'fixture-key');
                setEnvVar('TYPESAFE_BASE_URL', shadow.baseURL);
            }
            try {
                // `--evidence` is a FILE: the case text is materialized so the run reads it exactly
                // like an operator's gate dump.
                const evidencePath = join(project, `evidence-${caseSpec.caseId}.txt`);
                writeFileSync(evidencePath, `${caseSpec.evidence}\n`);
                const args = ['decision', 'run', caseSpec.decisionId, '--json', '--json-envelope'];
                for (const [key, value] of Object.entries(caseSpec.params)) args.push('--param', `${key}=${value}`);
                args.push('--evidence', evidencePath);
                const run = await main(args, project);
                expect(run.stderr).toBe('');
                expect(run.code).toBe(0);
                const served = JSON.parse(run.stdout).data as ServedResult;
                calls.primary += primary.hits;
                if (shadow !== undefined) calls.shadow += shadow.hits;

                rows.push(score(caseSpec, served, 'primary'));
                if (served.shadow !== undefined) rows.push(score(caseSpec, served, 'shadow'));

                // The primary invocation is real: its outcome can be recorded and read back.
                const outcome = await main(
                    ['decision', 'outcome', served.invocationId, caseSpec.observedOutcome, '--json'],
                    project,
                );
                expect(outcome.code).toBe(0);
            } finally {
                primary.stop();
                shadow?.stop();
                if (previousKev === undefined) removeEnvVar('KEV_BASE_URL');
                else setEnvVar('KEV_BASE_URL', previousKev);
                if (previousTypesafeKey === undefined) removeEnvVar('TYPESAFE_API_KEY');
                else setEnvVar('TYPESAFE_API_KEY', previousTypesafeKey);
                if (previousTypesafeBase === undefined) removeEnvVar('TYPESAFE_BASE_URL');
                else setEnvVar('TYPESAFE_BASE_URL', previousTypesafeBase);
            }
        }

        const decisionIds = [...new Set(FIXTURE.cases.map((caseSpec) => caseSpec.decisionId))];
        const summaries = decisionIds.map((decisionId) =>
            summarise(
                decisionId,
                rows.filter((row) => row.decisionId === decisionId),
            ),
        );
        const report = {
            schemaVersion: 1,
            provenance: { libraryVersion: LIBRARY_VERSION, fixtureDigest: FIXTURE_DIGEST, mode: 'fixture' as const },
            cases: rows,
            summaries,
            recommendations: summaries.map((summary) =>
                recommendation(
                    summary,
                    rows.filter((row) => row.decisionId === summary.decisionId),
                ),
            ),
            calls,
        };

        // --- export artifacts (operator path when supplied, otherwise this test's temp dir) ---
        const operatorExportDir = getEnvVar('P2_DECISION_EVAL_DIR');
        const exportDir = operatorExportDir ?? join(outDir, 'decision-eval');
        mkdirSync(exportDir, { recursive: true });
        writeFileSync(join(exportDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
        writeFileSync(join(exportDir, 'report.md'), humanReport(report));
        if (operatorExportDir !== undefined) {
            process.stdout.write(`decision evaluation artifacts: ${exportDir}\n`);
        }

        const exported = JSON.parse(readFileSync(join(exportDir, 'report.json'), 'utf8')) as typeof report;
        expect(exported.schemaVersion).toBe(1);
        expect(exported.provenance).toEqual({
            libraryVersion: LIBRARY_VERSION,
            fixtureDigest: FIXTURE_DIGEST,
            mode: 'fixture',
        });
        expect(readFileSync(join(exportDir, 'report.md'), 'utf8')).toContain('P2 decision evaluation');

        // --- exact denominators and honest unknowns ---
        expect(rows.filter((row) => row.role === 'primary')).toHaveLength(12);
        // Shadow rows carry attribution and never a primary invocation id.
        const shadowRows = rows.filter((row) => row.role === 'shadow');
        expect(shadowRows).toHaveLength(2);
        for (const row of shadowRows) expect(row.primaryInvocationId).toBeNull();
        // A case whose backend was unavailable fell back — it is measured, never dropped.
        const unavailable = rows.filter((row) => row.caseId.endsWith('unavailable') && row.role === 'primary');
        expect(unavailable).toHaveLength(2);
        for (const row of unavailable) {
            expect(row.served.source).toBe('default');
            expect(row.correctness === 'correct' || row.correctness === 'incorrect').toBe(true);
        }
        // Denominator honesty: no accepted samples ⇒ null accuracy, never 0 or 1.
        for (const summary of summaries) {
            expect(summary.attempted).toBe(6);
            expect(summary.available).toBe(5);
            expect(summary.acceptedLabeled + summary.fallbackLabeled).toBe(6);
            expect(summary.accuracyAccepted === null).toBe(summary.acceptedLabeled === 0);
            expect(summary.accuracyFallback === null).toBe(summary.fallbackLabeled === 0);
            expect(summary.baselineTotal).toBe(6);
        }
        // The fixture-measured candidate may never claim a live win.
        for (const entry of report.recommendations) {
            expect(['further-trial', 'reject', 'insufficient-evidence']).toContain(entry.conclusion);
            expect(entry.reason).toContain('Fixture labels');
        }
        // Call bounds: one primary call per case (the shadow adds at most one more per shadow case).
        expect(calls.primary).toBeLessThanOrEqual(12);
        expect(calls.shadow).toBeLessThanOrEqual(2);

        // --- isolation: production evidence untouched, no fabricated shadow rows ---
        if (existsSync(sourceDb)) {
            const db = new Database(sourceDb, { readonly: true });
            try {
                const hasTable = db
                    .query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'decision_logs'")
                    .get();
                // Match the temp-project marker, not the tmpdir prefix: macOS may record /private/var.
                const leaked = hasTable
                    ? (db
                          .query(
                              "SELECT COUNT(*) AS n FROM decision_logs WHERE started_at >= ? AND catalog_source LIKE '%spur-decision-eval-%'",
                          )
                          .get(replayStartedAt) as { n: number })
                    : { n: 0 };
                expect(leaked.n).toBe(0);
            } finally {
                db.close();
            }
        }
        expect(JSON.stringify(report.cases)).not.toContain(
            '"role":"shadow","decisionId":"task-failure-class","maker":"unknown"',
        );
    }, 120_000);

    test('a catalog threshold or switch is never changed by an evaluation run', async () => {
        const project = tempProject();
        writeFileSync(
            join(project, '.spur/decisions/task-pipeline.yaml'),
            shadowCatalog('task-failure-class').replace('        shadow: typesafe\n', ''),
        );
        const configPath = join(project, '.spur/config.yaml');
        writeFileSync(
            configPath,
            'decisions:\n    maker: kev-local\n    outcomeMap:\n        task-failure-class:\n            fix: [fixed]\n',
        );
        const before = readFileSync(configPath, 'utf8');
        const primary = wireServer(FIXTURE.cases[0] as EvalCase, 'primary');
        const previous = getEnvVar('KEV_BASE_URL');
        setEnvVar('KEV_BASE_URL', primary.baseURL);
        try {
            const evidencePath = join(project, 'evidence.txt');
            writeFileSync(evidencePath, 'gate exited 1: no in-tree file named\n');
            const run = await main(
                ['decision', 'run', 'task-failure-class', '--param', 'wbs=9001', '--evidence', evidencePath, '--json'],
                project,
            );
            expect(run.code).toBe(0);
        } finally {
            primary.stop();
            if (previous === undefined) removeEnvVar('KEV_BASE_URL');
            else setEnvVar('KEV_BASE_URL', previous);
        }
        // Advice, never mutation: the evaluation reads and serves, it does not rewrite policy.
        expect(readFileSync(configPath, 'utf8')).toBe(before);
        const status = await main(['decision', 'status', '--json', '--json-envelope'], project);
        expect(status.code).toBe(0);
    }, 60_000);
});

// ── Daily decision reliability evaluation (task 1659) ──────────────────────────────────────────────

interface DailyArtifact {
    kind: string;
    present: boolean;
    truncated: boolean;
    recommendation?: string;
    needsDesign?: boolean;
}

interface DailyCase {
    invocationId: string;
    decisionId: string;
    runId: string;
    evidenceDigest: string | null;
    source: string;
    outcome: 'accepted' | 'fallback' | 'rejected';
    value: string | null;
    fallbackValue: string | null;
    reason: string | null;
    confidence: number | null;
    error: string | null;
    durationMs: number;
    startedAt: string;
    minConfidence: number | null;
    params: Record<string, string>;
    instructions: string;
    label: string;
    deterministic: string | null;
    eligibility: boolean;
    controlled: { answer: string; confidence: number } | null;
    labelBasis: string;
    eligibilityBasis: string;
    artifact: DailyArtifact;
}

const DAILY_VOCABULARY = {
    'task-failure-class': { criteria: ['fix', 'stop'], fallback: 'fix' },
    'idea-recommendation': { criteria: ['proceed', 'reshape', 'drop', 'unknown'], fallback: 'unknown' },
    'needs-design': { criteria: ['design', 'skip'], fallback: 'design' },
} as const;

type DailyDecisionId = keyof typeof DAILY_VOCABULARY;
type DailyInputState = 'complete' | 'missing' | 'truncated';

interface BuiltDailyCase extends DailyCase {
    inputState: DailyInputState;
    artifactState: DailyInputState;
    effectiveLabel: string | null;
    effectiveDeterministic: string | null;
    effectiveEligibility: boolean;
}

const DAILY_FIXTURE_TEXT = readFileSync(
    resolve(import.meta.dir, '../fixtures/decision-reliability-evaluation.json'),
    'utf8',
);
const DAILY_FIXTURE = JSON.parse(DAILY_FIXTURE_TEXT) as {
    schemaVersion: number;
    note: string;
    window: { since: string; until: string };
    provenance: Record<string, string>;
    cases: DailyCase[];
};
const DAILY_FIXTURE_DIGEST = `sha256:${createHash('sha256').update(DAILY_FIXTURE_TEXT).digest('hex')}`;

/** An in-tree `path:line` anchor makes gate findings actionable; otherwise the gate failed environmentally. */
function classifyGateEvidence(evidence: string): string | null {
    if (evidence.trim() === '') return null;
    return /[A-Za-z0-9_./-]+\.[A-Za-z]+:[0-9]+/.test(evidence) ? 'fix' : 'stop';
}

/** Deterministic parse of the report's recommendation line (same token vocabulary as the workflow awk parse). */
function parseRecommendation(text: string): string {
    const match = /^(proceed|reshape|drop)\b/.exec(text.toLowerCase().trim());
    return match?.[1] ?? 'unknown';
}

function dailyInputState(row: DailyCase): DailyInputState {
    const instructions = typeof row.instructions === 'string' ? row.instructions : '';
    if (instructions.trim() === '' || row.evidenceDigest === null) return 'missing';
    if (instructions.includes('{"truncated":true') || instructions.endsWith('…')) return 'truncated';
    return 'complete';
}

function dailyArtifactState(artifact: DailyArtifact | undefined): DailyInputState {
    if (artifact === undefined || artifact.present !== true) return 'missing';
    return artifact.truncated === true ? 'truncated' : 'complete';
}

/**
 * Isolated case builder (task 1659 R1/AC1): derives case labels from the redacted bounded input or
 * separately available artifacts — never from confidence or a prior accepted/fallback value. A row
 * with missing/truncated evidence has no label and is excluded from accuracy. A valid deterministic
 * idea parse keeps rescue eligibility false even when the ledger shows a maker invocation.
 */
function buildDailyCases(rows: DailyCase[]) {
    const cases: BuiltDailyCase[] = rows.map((row) => {
        const inputState = dailyInputState(row);
        const artifactState = dailyArtifactState(row.artifact);
        let label: string | null = null;
        let deterministic: string | null = null;
        if (row.decisionId === 'task-failure-class') {
            label =
                inputState === 'complete' && artifactState === 'complete'
                    ? classifyGateEvidence(row.instructions)
                    : null;
        } else if (row.decisionId === 'idea-recommendation') {
            if (artifactState === 'complete') {
                deterministic = parseRecommendation(row.artifact.recommendation ?? '');
                label = deterministic === 'unknown' ? null : deterministic;
            }
        } else if (row.decisionId === 'needs-design') {
            if (artifactState === 'complete' && typeof row.artifact.needsDesign === 'boolean') {
                deterministic = row.artifact.needsDesign ? 'design' : 'skip';
                label = deterministic;
            }
        }
        const eligibility =
            row.decisionId === 'task-failure-class'
                ? inputState === 'complete' && artifactState === 'complete' && label !== null
                : deterministic === null || deterministic === 'unknown';
        return {
            ...row,
            inputState,
            artifactState,
            effectiveLabel: label,
            effectiveDeterministic: deterministic,
            effectiveEligibility: eligibility,
        };
    });
    const decisionIds = [...new Set(rows.map((row) => row.decisionId))];
    const byDecision = Object.fromEntries(
        decisionIds.map((decisionId) => {
            const group = cases.filter((entry) => entry.decisionId === decisionId);
            const labeled = group.filter((entry) => entry.effectiveLabel !== null).length;
            const unnecessaryInvocations = group.filter(
                (entry) =>
                    !entry.effectiveEligibility &&
                    entry.effectiveDeterministic !== null &&
                    entry.invocationId !== '' &&
                    entry.outcome !== 'rejected',
            ).length;
            return [
                decisionId,
                {
                    decisionId,
                    cases: group.length,
                    lowConfidence: group.filter((entry) => entry.reason === 'low-confidence').length,
                    errors: group.filter((entry) => entry.reason === 'error').length,
                    accepted: group.filter((entry) => entry.outcome === 'accepted').length,
                    fallback: group.filter((entry) => entry.outcome === 'fallback').length,
                    rejected: group.filter((entry) => entry.outcome === 'rejected').length,
                    labeled,
                    labelCoverage: ratio(labeled, group.length),
                    eligible: group.filter((entry) => entry.effectiveEligibility).length,
                    unnecessaryInvocations,
                },
            ];
        }),
    );
    const labeledCount = cases.filter((entry) => entry.effectiveLabel !== null).length;
    return {
        cases,
        accounting: {
            totalRows: rows.length,
            missingInput: cases.filter((entry) => entry.inputState === 'missing').map((entry) => entry.invocationId),
            truncatedInput: cases
                .filter((entry) => entry.inputState === 'truncated')
                .map((entry) => entry.invocationId),
            missingArtifacts: cases
                .filter((entry) => entry.artifactState === 'missing')
                .map((entry) => entry.invocationId),
            truncatedArtifacts: cases
                .filter((entry) => entry.artifactState === 'truncated')
                .map((entry) => entry.invocationId),
            lowConfidence: cases.filter((entry) => entry.reason === 'low-confidence').length,
            errors: cases.filter((entry) => entry.reason === 'error').length,
            labeled: labeledCount,
            labelCoverage: ratio(labeledCount, cases.length),
            eligible: cases.filter((entry) => entry.effectiveEligibility).length,
            unnecessaryInvocations: cases.filter(
                (entry) =>
                    !entry.effectiveEligibility &&
                    entry.effectiveDeterministic !== null &&
                    entry.invocationId !== '' &&
                    entry.outcome !== 'rejected',
            ).length,
            byDecision,
        },
    };
}

/** Deterministic routing baseline on one case: declared fallback / parsed idea artifacts. */
function dailyDeterministic(entry: BuiltDailyCase): { value: string; parsed: boolean } {
    const vocab = DAILY_VOCABULARY[entry.decisionId as DailyDecisionId];
    if (entry.decisionId === 'task-failure-class') return { value: vocab.fallback, parsed: true };
    if (entry.decisionId === 'idea-recommendation') {
        if (entry.effectiveDeterministic !== null && entry.effectiveDeterministic !== 'unknown') {
            return { value: entry.effectiveDeterministic, parsed: true };
        }
        return { value: vocab.fallback, parsed: false };
    }
    if (entry.effectiveDeterministic !== null) return { value: entry.effectiveDeterministic, parsed: true };
    return { value: vocab.fallback, parsed: false };
}

function dailyWireAnswer(decisionId: DailyDecisionId, answer: string, confidence: number): Record<string, unknown> {
    const criteria: readonly string[] = DAILY_VOCABULARY[decisionId].criteria;
    const rest = (1 - confidence) / Math.max(1, criteria.length - 1);
    return {
        type: 'choice',
        choice: answer,
        confidence,
        probabilities: Object.fromEntries(
            criteria.map((key) => [key, key === answer ? confidence : Number(rest.toFixed(4))]),
        ),
    };
}

function dailyWireServer(
    decisionId: DailyDecisionId,
    answer: string,
    confidence: number,
    unavailable = false,
): { baseURL: string; hits: () => number; stop: () => void } {
    const state = { hits: 0 };
    const server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        fetch: async () => {
            state.hits += 1;
            if (unavailable) {
                return new Response(JSON.stringify({ error: 'backend unavailable' }), {
                    status: 400,
                    headers: { 'content-type': 'application/json' },
                });
            }
            return new Response(
                JSON.stringify({
                    answers: { [decisionId]: dailyWireAnswer(decisionId, answer, confidence) },
                    model: 'kev-fixture',
                }),
                { headers: { 'content-type': 'application/json' } },
            );
        },
    });
    return {
        baseURL: `http://127.0.0.1:${server.port}`,
        hits: () => state.hits,
        stop: () => server.stop(true),
    };
}

interface DailyServed {
    value: string | number | boolean;
    source: 'model' | 'default';
    reason: string;
    confidence: number | null;
    durationMs: number;
    invocationId: string;
    maker: string;
}

/** Run the real CLI decision service in an isolated temp project over a local wire fixture. */
async function decisionWithWire(options: {
    project: string;
    decisionId: DailyDecisionId;
    evidenceText: string;
    params: Record<string, string>;
    answer: string;
    confidence: number;
    unavailable?: boolean;
}): Promise<{ served: DailyServed; makerCalls: number }> {
    writeFileSync(
        join(options.project, '.spur', 'config.yaml'),
        `decisions:\n    makers:\n        ${options.decisionId}: kev-local\n`,
    );
    const evidencePath = join(options.project, `evidence-${options.decisionId}.txt`);
    writeFileSync(evidencePath, `${options.evidenceText}\n`);
    const server = dailyWireServer(
        options.decisionId,
        options.answer,
        options.confidence,
        options.unavailable === true,
    );
    const previous = getEnvVar('KEV_BASE_URL');
    setEnvVar('KEV_BASE_URL', server.baseURL);
    try {
        const args = ['decision', 'run', options.decisionId, '--json'];
        for (const [key, value] of Object.entries(options.params)) {
            if (value !== '') args.push('--param', `${key}=${value}`);
        }
        args.push('--evidence', evidencePath);
        const run = await main(args, options.project);
        if (run.code !== 0 || run.stdout.trim() === '') {
            throw new Error(`decision ${options.decisionId} failed (code ${run.code}): ${run.stdout} | ${run.stderr}`);
        }
        const served = JSON.parse(run.stdout) as unknown as DailyServed;
        return { served, makerCalls: server.hits() };
    } finally {
        server.stop();
        if (previous === undefined) removeEnvVar('KEV_BASE_URL');
        else setEnvVar('KEV_BASE_URL', previous);
    }
}

function replayDailyCase(entry: BuiltDailyCase, answer: string, confidence: number, unavailable = false) {
    const project = tempProject();
    return decisionWithWire({
        project,
        decisionId: entry.decisionId as DailyDecisionId,
        evidenceText: entry.instructions,
        params: entry.params,
        answer,
        confidence,
        unavailable,
    });
}

const EMPTY_FINDINGS_WORKFLOW = `name: decide-empty-check
kind: state-machine
initialState: decide
states:
  - id: decide
    onEnter:
      - kind: decide
        options:
          id: task-failure-class
          decision: task-failure-class
          params:
            wbs: "9999"
          evidence:
            - .spur/run/findings.txt
          skipWhenEvidenceEmpty: true
          resultFile: .spur/run/task-failure-class.decision
  - id: done
terminalStates:
  - done
transitions:
  - from: decide
    to: done
    guard: {kind: always}
`;

describe('decision reliability daily replay (task 1659)', () => {
    test('AC1: the isolated case builder accounts for all 21 closed-day rows', () => {
        const built = buildDailyCases(DAILY_FIXTURE.cases);
        const accounting = built.accounting;
        expect(accounting.totalRows).toBe(21);
        expect(accounting.lowConfidence).toBe(19);
        expect(accounting.errors).toBe(2);
        expect(accounting.missingInput).toEqual([]);
        // Every idea input was bounded at 2001 chars by the redacted ledger payload; labels come
        // from the separately available artifacts instead of the truncated text.
        expect(accounting.truncatedInput).toHaveLength(10);
        for (const id of accounting.truncatedInput) {
            expect(built.cases.find((entry) => entry.invocationId === id)?.decisionId).not.toBe('task-failure-class');
        }
        expect(accounting.missingArtifacts).toEqual([]);
        expect(accounting.truncatedArtifacts).toEqual([]);
        expect(accounting.labeled).toBe(21);
        expect(accounting.labelCoverage).toBe(1);
        expect(accounting.eligible).toBe(11);
        expect(accounting.unnecessaryInvocations).toBe(10);
        expect(accounting.byDecision).toMatchObject({
            'task-failure-class': { cases: 11, lowConfidence: 11, errors: 0, eligible: 11, unnecessaryInvocations: 0 },
            'idea-recommendation': {
                cases: 5,
                lowConfidence: 3,
                errors: 2,
                eligible: 0,
                unnecessaryInvocations: 5,
            },
            'needs-design': { cases: 5, lowConfidence: 5, errors: 0, eligible: 0, unnecessaryInvocations: 5 },
        });
        for (const entry of built.cases) {
            expect(entry.effectiveLabel).toBe(entry.label);
            expect(entry.effectiveDeterministic).toBe(entry.deterministic);
            expect(entry.effectiveEligibility).toBe(entry.eligibility);
        }

        // Synthetic missing/truncated inputs and artifacts become unlabeled and drop out of accuracy.
        const base = DAILY_FIXTURE.cases.find((entry) => entry.decisionId === 'task-failure-class') as DailyCase;
        const synthetic: DailyCase[] = [
            { ...base, invocationId: 'synthetic-missing', instructions: '', evidenceDigest: null },
            {
                ...base,
                invocationId: 'synthetic-truncated-input',
                instructions: 'packages/app/src/x.ts:12 …',
            },
            {
                ...base,
                invocationId: 'synthetic-truncated-artifact',
                instructions: 'packages/app/src/x.ts:12 lint/rule',
                artifact: { kind: 'gate-findings', present: true, truncated: true },
            },
        ];
        const syntheticBuilt = buildDailyCases(synthetic);
        expect(syntheticBuilt.accounting.missingInput).toEqual(['synthetic-missing']);
        expect(syntheticBuilt.accounting.truncatedInput).toEqual(['synthetic-truncated-input']);
        expect(syntheticBuilt.accounting.truncatedArtifacts).toEqual(['synthetic-truncated-artifact']);
        expect(syntheticBuilt.accounting.labeled).toBe(0);
        expect(syntheticBuilt.accounting.labelCoverage).toBe(0);
        expect(syntheticBuilt.cases.every((entry) => entry.effectiveLabel === null)).toBe(true);
        expect(syntheticBuilt.cases.every((entry) => entry.effectiveEligibility === false)).toBe(true);
    });

    test('AC2/AC4: deterministic and controlled replay score identical cases with separate denominators', async () => {
        const replayStartedAt = new Date().toISOString();
        const built = buildDailyCases(DAILY_FIXTURE.cases);
        const cases = built.cases;
        expect(cases.map((entry) => entry.invocationId)).toEqual(
            DAILY_FIXTURE.cases.map((entry) => entry.invocationId),
        );

        // Deterministic baseline over every labeled case (21/21 labeled, identical case identities).
        const baselineRows = cases
            .filter((entry) => entry.effectiveLabel !== null)
            .map((entry) => {
                const deterministic = dailyDeterministic(entry);
                return {
                    caseId: entry.invocationId,
                    decisionId: entry.decisionId,
                    label: entry.effectiveLabel,
                    value: deterministic.value,
                    parsed: deterministic.parsed,
                    correct: deterministic.value === entry.effectiveLabel,
                };
            });
        expect(baselineRows).toHaveLength(21);
        expect(baselineRows.every((row) => row.correct)).toBe(true);

        // Controlled maker replay: only rescue-eligible cases (the 11 task-failure-class rows).
        const eligible = cases.filter((entry) => entry.effectiveEligibility);
        expect(eligible).toHaveLength(11);
        const controlledRows: Array<{
            caseId: string;
            decisionId: string;
            expected: string;
            served: Pick<DailyServed, 'value' | 'source' | 'reason' | 'confidence' | 'durationMs'>;
            correctness: 'correct-accepted' | 'wrong-accepted' | 'fallback' | 'unknown';
            makerCalls: number;
        }> = [];
        for (const entry of eligible) {
            const spec = entry.controlled;
            if (spec === null) throw new Error(`eligible case ${entry.invocationId} has no controlled answer`);
            const { served, makerCalls } = await replayDailyCase(entry, spec.answer, spec.confidence);
            const expected = entry.effectiveLabel as string;
            const correctness =
                served.source === 'model'
                    ? served.value === expected
                        ? ('correct-accepted' as const)
                        : ('wrong-accepted' as const)
                    : served.source === 'default' &&
                        String(served.value) === DAILY_VOCABULARY[entry.decisionId as DailyDecisionId].fallback
                      ? ('fallback' as const)
                      : ('unknown' as const);
            controlledRows.push({
                caseId: entry.invocationId,
                decisionId: entry.decisionId,
                expected,
                served: {
                    value: served.value,
                    source: served.source,
                    reason: served.reason,
                    confidence: served.confidence,
                    durationMs: served.durationMs,
                },
                correctness,
                makerCalls,
            });
        }
        expect(controlledRows.every((row) => row.makerCalls === 1)).toBe(true);
        const acceptedRows = controlledRows.filter((row) => row.served.source === 'model');
        const acceptedCorrect = acceptedRows.filter((row) => row.correctness === 'correct-accepted');
        const acceptedIncorrect = acceptedRows.filter((row) => row.correctness === 'wrong-accepted');
        expect(acceptedRows).toHaveLength(11);
        expect(acceptedCorrect).toHaveLength(10);
        expect(acceptedIncorrect).toHaveLength(1);
        const controlledDurations = controlledRows
            .map((row) => row.served.durationMs)
            .filter((value): value is number => typeof value === 'number');
        expect(controlledDurations).toHaveLength(11);

        // Controlled fallback probes: low confidence and backend error both preserve the declared fallback.
        const probeCase = eligible[0] as BuiltDailyCase;
        const lowConfidence = await replayDailyCase(probeCase, 'fix', 0.4);
        expect(lowConfidence.served).toMatchObject({ value: 'fix', source: 'default', reason: 'low-confidence' });
        expect(lowConfidence.makerCalls).toBe(1);
        const backendError = await replayDailyCase(probeCase, 'fix', 0.92, true);
        expect(backendError.served).toMatchObject({ value: 'fix', source: 'default', reason: 'error' });
        expect(backendError.makerCalls).toBe(1);

        // Rejected denominator: a caller-mistake probe (missing required param) never calls the maker.
        const rejectedProject = tempProject();
        const rejectedEvidence = join(rejectedProject, 'evidence.txt');
        writeFileSync(rejectedEvidence, 'packages/app/src/x.ts:12 lint/rule\n');
        const rejectedRun = await main(
            ['decision', 'run', 'task-failure-class', '--evidence', rejectedEvidence, '--json'],
            rejectedProject,
        );
        expect(rejectedRun.code).toBe(1);

        // Actual maker results from the production ledger snapshot, scored separately from the fixture.
        const labeledCases = cases.filter((entry) => entry.effectiveLabel !== null);
        const fallbackByReason: Record<string, number> = {};
        for (const entry of cases) {
            if (entry.reason !== null) fallbackByReason[entry.reason] = (fallbackByReason[entry.reason] ?? 0) + 1;
        }
        const actualDurations = cases
            .map((entry) => entry.durationMs)
            .filter((value): value is number => typeof value === 'number');
        const actualLedger = {
            attempted: cases.length,
            accepted: cases.filter((entry) => entry.outcome === 'accepted').length,
            rejected: cases.filter((entry) => entry.outcome === 'rejected').length,
            fallback: cases.filter((entry) => entry.outcome === 'fallback').length,
            fallbackByReason,
            labeledDenominator: labeledCases.length,
            servedCorrect: labeledCases.filter((entry) => entry.value === entry.effectiveLabel).length,
            servedIncorrect: labeledCases.filter((entry) => entry.value !== entry.effectiveLabel).length,
            acceptedCorrect: cases.filter(
                (entry) => entry.outcome === 'accepted' && entry.value === entry.effectiveLabel,
            ).length,
            acceptedIncorrect: cases.filter(
                (entry) => entry.outcome === 'accepted' && entry.value !== entry.effectiveLabel,
            ).length,
            latencySamples: actualDurations.length,
            p50DurationMs: percentile(actualDurations, 0.5),
            p95DurationMs: percentile(actualDurations, 0.95),
            unnecessaryInvocations: built.accounting.unnecessaryInvocations,
        };
        expect(actualLedger).toMatchObject({
            attempted: 21,
            accepted: 0,
            rejected: 0,
            fallback: 21,
            fallbackByReason: { 'low-confidence': 19, error: 2 },
            labeledDenominator: 21,
            servedCorrect: 16,
            servedIncorrect: 5,
            latencySamples: 21,
            unnecessaryInvocations: 10,
        });
        expect(actualLedger.acceptedCorrect).toBe(0);
        expect(actualLedger.acceptedIncorrect).toBe(0);

        const ideaCases = cases.filter(
            (entry) => entry.decisionId === 'idea-recommendation' || entry.decisionId === 'needs-design',
        );
        const failureCases = cases.filter((entry) => entry.decisionId === 'task-failure-class');
        const recommendations = [
            {
                decisionId: 'idea-recommendation+needs-design',
                candidate: 'skip the maker call when the deterministic idea parse already answered',
                conclusion: 'defer',
                owner: 'operator (catalog/workflow policy authorization)',
                evidenceCaseIds: ideaCases.map((entry) => entry.invocationId),
                reason: '10/10 idea invocations (5 idea-recommendation + 5 needs-design) had a valid deterministic parse (proceed/design) yet still called kev-local; 0 accepted answers at the 0.8 floor. The bounded correction edits the idea-pipeline workflow definition, which needs the existing operator authorization; evaluation stays isolated and the shipped policy is unchanged.',
            },
            {
                decisionId: 'task-failure-class',
                candidate: 'keep the declared fix fallback and 0.8 confidence floor',
                conclusion: 'defer',
                owner: 'operator (live maker replay authorization)',
                evidenceCaseIds: failureCases.map((entry) => entry.invocationId),
                reason: '11/11 actionable in-tree gate findings match the declared fix fallback; all 11 maker answers fell back (low confidence 0.031-0.1154, floor 0.8). A maker-quality claim needs an authorized live replay; fixture answers are mechanics only.',
            },
        ];

        const report = {
            schemaVersion: 1,
            window: DAILY_FIXTURE.window,
            provenance: {
                fixture: 'apps/cli/tests/fixtures/decision-reliability-evaluation.json',
                fixtureDigest: DAILY_FIXTURE_DIGEST,
                fixtureVersion: DAILY_FIXTURE.schemaVersion,
                review: DAILY_FIXTURE.provenance.review ?? null,
                report: DAILY_FIXTURE.provenance.report ?? null,
                ledger: DAILY_FIXTURE.provenance.ledger ?? null,
                baseline: 'declared fallback / deterministic idea parse / needs_design boolean',
                note: DAILY_FIXTURE.note,
            },
            accounting: built.accounting,
            reproducibleInputIds: cases.map((entry) => entry.invocationId),
            deterministicBaseline: {
                rows: baselineRows,
                labeled: baselineRows.length,
                correct: baselineRows.filter((row) => row.correct).length,
                accuracy: ratio(baselineRows.filter((row) => row.correct).length, baselineRows.length),
            },
            controlledReplay: {
                eligible: eligible.length,
                attempted: controlledRows.length,
                makerCalls: controlledRows.reduce((sum, row) => sum + row.makerCalls, 0),
                acceptedCorrect: acceptedCorrect.length,
                acceptedIncorrect: acceptedIncorrect.length,
                acceptedLabeled: acceptedRows.length,
                accuracyAccepted: ratio(acceptedCorrect.length, acceptedRows.length),
                rejected: 1,
                fallbacks: {
                    count: 2,
                    byReason: { 'low-confidence': 1, error: 1 },
                },
                latencySamples: controlledDurations.length,
                p50DurationMs: percentile(controlledDurations, 0.5),
                p95DurationMs: percentile(controlledDurations, 0.95),
                rows: controlledRows,
                fallbackProbes: [
                    { caseId: probeCase.invocationId, reason: 'low-confidence', value: lowConfidence.served.value },
                    { caseId: probeCase.invocationId, reason: 'error', value: backendError.served.value },
                ],
                rejectedProbe: { caseId: 'missing-required-param', exitCode: rejectedRun.code, makerCalls: 0 },
            },
            actualLedger,
            recommendations,
            modes: {
                fixture: {
                    measured: true,
                    note: 'controlled wire answers establish mechanics only; not a live model-quality claim',
                },
                actualMakerReplay: {
                    measured: false,
                    reason: 'no authorized live maker replay in this invocation; the recorded production ledger is scored separately',
                },
            },
        };

        // Isolation: the isolated replay never wrote a row into the invoking project's production DB.
        const sourceDb = resolve(import.meta.dir, '../../../../.spur/spur.db');
        if (existsSync(sourceDb)) {
            const db = new Database(sourceDb, { readonly: true });
            try {
                const hasTable = db
                    .query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'decision_logs'")
                    .get();
                const leaked = hasTable
                    ? (db
                          .query(
                              "SELECT COUNT(*) AS n FROM decision_logs WHERE started_at >= ? AND catalog_source LIKE '%spur-decision-eval-%'",
                          )
                          .get(replayStartedAt) as { n: number })
                    : { n: 0 };
                expect(leaked.n).toBe(0);
            } finally {
                db.close();
            }
        }

        const outDir = getEnvVar('P2_DECISION_EVAL_DIR');
        if (outDir !== undefined && outDir !== '') {
            mkdirSync(outDir, { recursive: true });
            const reportPath = join(outDir, 'report.json');
            let prior: Record<string, unknown> = {};
            if (existsSync(reportPath)) {
                try {
                    prior = JSON.parse(readFileSync(reportPath, 'utf8')) as Record<string, unknown>;
                } catch {
                    prior = {};
                }
            }
            const merged = {
                schemaVersion: 1,
                provenance: prior.provenance ?? report.provenance,
                ...prior,
                dailyReliability: report,
            };
            writeFileSync(reportPath, `${JSON.stringify(merged, null, 2)}\n`);
            const mdPath = join(outDir, 'report.md');
            const marker = '## Daily decision reliability (task 1659)';
            const priorMd = existsSync(mdPath) ? readFileSync(mdPath, 'utf8') : '# Decision evaluation\n';
            const baseMd = priorMd.includes(marker)
                ? priorMd.slice(0, priorMd.indexOf(marker)).trimEnd()
                : priorMd.trimEnd();
            const lines = [
                marker,
                '',
                `- window: ${report.window.since} → ${report.window.until}`,
                `- rows: ${report.accounting.totalRows} · labeled: ${report.accounting.labeled}/${report.accounting.totalRows} · low-confidence: ${report.accounting.lowConfidence} · errors: ${report.accounting.errors}`,
                `- missing input: ${report.accounting.missingInput.join(', ') || '—'} · truncated input: ${report.accounting.truncatedInput.length}`,
                `- deterministic baseline: ${report.deterministicBaseline.correct}/${report.deterministicBaseline.labeled} labeled cases correct`,
                `- controlled replay: accepted correct ${report.controlledReplay.acceptedCorrect}/${report.controlledReplay.acceptedLabeled} · accepted incorrect ${report.controlledReplay.acceptedIncorrect} · fallbacks by reason ${JSON.stringify(report.controlledReplay.fallbacks.byReason)} · rejected ${report.controlledReplay.rejected} · p50 ${report.controlledReplay.p50DurationMs ?? '—'}ms · p95 ${report.controlledReplay.p95DurationMs ?? '—'}ms`,
                `- actual ledger: accepted ${report.actualLedger.accepted}/${report.actualLedger.attempted} · fallbacks ${report.actualLedger.fallback} (${JSON.stringify(report.actualLedger.fallbackByReason)}) · rejected ${report.actualLedger.rejected} · p50 ${report.actualLedger.p50DurationMs ?? '—'}ms · p95 ${report.actualLedger.p95DurationMs ?? '—'}ms · unnecessary invocations ${report.actualLedger.unnecessaryInvocations}`,
                ...report.recommendations.map(
                    (entry) => `- ${entry.decisionId} → **${entry.conclusion}** (${entry.owner}): ${entry.reason}`,
                ),
                '',
                'Reproducible input IDs:',
                ...report.reproducibleInputIds.map((id) => `- ${id}`),
                '',
                'Fixture answers are authored mechanics, not a live model-quality measurement.',
            ];
            writeFileSync(mdPath, `${baseMd}\n\n${lines.join('\n')}\n`);
            const written = readFileSync(reportPath, 'utf8');
            for (const id of report.reproducibleInputIds) expect(written).toContain(id);
            const mdWritten = readFileSync(mdPath, 'utf8');
            expect(mdWritten).toContain('**defer**');
        }
    }, 180_000);

    test('AC3: deterministic idea precedence, fallbacks, operator gate and empty findings', async () => {
        const repoRoot = resolve(import.meta.dir, '../../../..');
        const ideaYaml = readFileSync(join(repoRoot, 'config', 'workflows', 'idea-pipeline.yaml'), 'utf8');
        const taskYaml = readFileSync(join(repoRoot, 'config', 'workflows', 'task-pipeline.yaml'), 'utf8');
        // Shipped wiring stays: the task-failure-class decide skips a 0-byte findings file, and the
        // idea-eval/design-approval operator gates are untouched.
        expect(taskYaml).toMatch(/decision: task-failure-class[\s\S]{0,500}skipWhenEvidenceEmpty: true/);
        expect(ideaYaml).toMatch(/kind: hitl\.confirm/);
        expect(ideaYaml).toContain('idea-eval-report.md');

        // Catalog contract stays: same criteria, fallbacks, and the 0.8 confidence floor.
        const showProject = tempProject();
        const recShow = await main(['decision', 'show', 'idea-recommendation', '--json'], showProject);
        expect(recShow.code).toBe(0);
        const rec = JSON.parse(recShow.stdout) as {
            minConfidence: number;
            fallback: string;
            criteria: { kind: string; labels: Record<string, string> };
        };
        expect(rec.minConfidence).toBe(0.8);
        expect(rec.fallback).toBe('unknown');
        expect(Object.keys(rec.criteria.labels).sort()).toEqual(['drop', 'proceed', 'reshape', 'unknown']);
        const designShow = await main(['decision', 'show', 'needs-design', '--json'], showProject);
        expect(designShow.code).toBe(0);
        const design = JSON.parse(designShow.stdout) as {
            minConfidence: number;
            fallback: string;
            criteria: { kind: string; labels: Record<string, string> };
        };
        expect(design.minConfidence).toBe(0.8);
        expect(design.fallback).toBe('design');
        expect(Object.keys(design.criteria.labels).sort()).toEqual(['design', 'skip']);

        // Valid idea artifact: deterministic parse wins even when the maker answered low-confidence.
        const validReport = '# Idea Evaluation Report\n\n## Recommendation\nproceed — bounded.\n';
        expect(parseRecommendation('proceed — bounded.')).toBe('proceed');
        const validLow = await decisionWithWire({
            project: tempProject(),
            decisionId: 'idea-recommendation',
            evidenceText: validReport,
            params: { featureId: 'F1' },
            answer: 'proceed',
            confidence: 0.4,
        });
        expect(validLow.served).toMatchObject({ value: 'unknown', source: 'default', reason: 'low-confidence' });
        expect(validLow.makerCalls).toBe(1);

        // Malformed idea artifact: deterministic parse is unknown; an unavailable maker falls back
        // to unknown and an error leaves the operator gate asking rather than auto-creating.
        const malformedReport = '# Idea Evaluation Report\n\nno recommendation section\n';
        expect(parseRecommendation('no recommendation section')).toBe('unknown');
        const malformed = await decisionWithWire({
            project: tempProject(),
            decisionId: 'idea-recommendation',
            evidenceText: malformedReport,
            params: { featureId: 'F1' },
            answer: 'proceed',
            confidence: 0.9,
            unavailable: true,
        });
        expect(malformed.served).toMatchObject({ value: 'unknown', source: 'default', reason: 'error' });

        // needs-design low-confidence and error keep the declared design fallback.
        const designLow = await decisionWithWire({
            project: tempProject(),
            decisionId: 'needs-design',
            evidenceText: validReport,
            params: { featureId: 'F1' },
            answer: 'skip',
            confidence: 0.2,
        });
        expect(designLow.served).toMatchObject({ value: 'design', source: 'default', reason: 'low-confidence' });
        const designError = await decisionWithWire({
            project: tempProject(),
            decisionId: 'needs-design',
            evidenceText: validReport,
            params: { featureId: 'F1' },
            answer: 'skip',
            confidence: 0.9,
            unavailable: true,
        });
        expect(designError.served).toMatchObject({ value: 'design', source: 'default', reason: 'error' });

        // Actionable and environmental gate findings stay separately labeled; fallbacks preserved.
        expect(classifyGateEvidence('packages/app/src/x.ts:12 lint/rule')).toBe('fix');
        expect(classifyGateEvidence('error: command not found: protoc (toolchain missing from PATH)')).toBe('stop');
        const actionable = await decisionWithWire({
            project: tempProject(),
            decisionId: 'task-failure-class',
            evidenceText: 'packages/app/src/x.ts:12 lint/rule',
            params: { wbs: '9001' },
            answer: 'stop',
            confidence: 0.95,
        });
        expect(actionable.served).toMatchObject({ value: 'stop', source: 'model', reason: 'accepted' });
        const environmental = await decisionWithWire({
            project: tempProject(),
            decisionId: 'task-failure-class',
            evidenceText: 'error: command not found: protoc (toolchain missing from PATH)',
            params: { wbs: '9002' },
            answer: 'stop',
            confidence: 0.4,
        });
        expect(environmental.served).toMatchObject({ value: 'fix', source: 'default', reason: 'low-confidence' });

        // A 0-byte findings file degrades to the declared fallback with no maker call; non-empty
        // findings reach the maker. This exercises the shipped decide action end to end.
        const wfProject = tempProject();
        mkdirSync(join(wfProject, '.spur', 'run'), { recursive: true });
        writeFileSync(join(wfProject, '.spur', 'run', 'findings.txt'), '');
        writeFileSync(
            join(wfProject, '.spur', 'config.yaml'),
            'workflows:\n  decideDecisionMaker: true\ndecisions:\n  makers:\n    task-failure-class: kev-local\n',
        );
        const workflowPath = join(wfProject, 'decide-empty-check.yaml');
        writeFileSync(workflowPath, EMPTY_FINDINGS_WORKFLOW);
        const server = dailyWireServer('task-failure-class', 'fix', 0.92);
        const previous = getEnvVar('KEV_BASE_URL');
        setEnvVar('KEV_BASE_URL', server.baseURL);
        try {
            const runWorkflow = async (runId: string): Promise<string> => {
                const messages: string[] = [];
                const code = await runMain(
                    ['workflow', 'run', '--run-id', runId, '--vars', '{"executor":"host"}', workflowPath, '--json'],
                    {
                        cwd: wfProject,
                        dbUrl: join(wfProject, 'spur.db'),
                        output: { write: (m) => messages.push(m), error: (m) => messages.push(m) },
                    } satisfies MainOptions,
                );
                if (code !== 0) throw new Error(`workflow run failed (${code}): ${messages.join('\n')}`);
                return readFileSync(join(wfProject, '.spur', 'run', 'task-failure-class.decision'), 'utf8');
            };
            const emptyRow = JSON.parse(await runWorkflow('decide-empty')) as Record<string, unknown>;
            expect(emptyRow).toMatchObject({ value: 'fix', degraded: true, reason: 'no-evidence', backend: null });
            expect(server.hits()).toBe(0);

            writeFileSync(join(wfProject, '.spur', 'run', 'findings.txt'), 'packages/app/src/x.ts:12 lint/rule\n');
            const filledRow = JSON.parse(await runWorkflow('decide-findings')) as Record<string, unknown>;
            expect(filledRow).toMatchObject({ value: 'fix', degraded: false, reason: 'accepted', source: 'model' });
            expect(server.hits()).toBe(1);
        } finally {
            server.stop();
            if (previous === undefined) removeEnvVar('KEV_BASE_URL');
            else setEnvVar('KEV_BASE_URL', previous);
        }
    }, 120_000);
});
