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
    'failure-class': { criteria: ['fix', 'stop'], fallback: 'fix', requiredWbs: true },
    'executor-failure-class': {
        criteria: ['resource-exhaustion', 'auth', 'task-defect'],
        fallback: 'task-defect',
        requiredWbs: false,
    },
};

const OUTCOME_MAP: Record<string, Record<string, string[]>> = {
    'failure-class': { fix: ['fixed'], stop: ['not-fixed'] },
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
 * `failure-class` must be named `task-pipeline.yaml` and an override of `executor-failure-class`
 * must be named `executor.yaml`; a new basename would duplicate the decision id instead.
 */
function catalogFileFor(decisionId: string): string {
    return decisionId === 'failure-class' ? 'task-pipeline.yaml' : 'executor.yaml';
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
            '"role":"shadow","decisionId":"failure-class","maker":"unknown"',
        );
    }, 120_000);

    test('a catalog threshold or switch is never changed by an evaluation run', async () => {
        const project = tempProject();
        writeFileSync(
            join(project, '.spur/decisions/task-pipeline.yaml'),
            shadowCatalog('failure-class').replace('        shadow: typesafe\n', ''),
        );
        const configPath = join(project, '.spur/config.yaml');
        writeFileSync(
            configPath,
            'decisions:\n    maker: kev-local\n    outcomeMap:\n        failure-class:\n            fix: [fixed]\n',
        );
        const before = readFileSync(configPath, 'utf8');
        const primary = wireServer(FIXTURE.cases[0] as EvalCase, 'primary');
        const previous = getEnvVar('KEV_BASE_URL');
        setEnvVar('KEV_BASE_URL', primary.baseURL);
        try {
            const evidencePath = join(project, 'evidence.txt');
            writeFileSync(evidencePath, 'gate exited 1: no in-tree file named\n');
            const run = await main(
                ['decision', 'run', 'failure-class', '--param', 'wbs=9001', '--evidence', evidencePath, '--json'],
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
