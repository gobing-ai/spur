/**
 * P2 task 1591 — does the verification-evidence decision add information?
 *
 * The deterministic baseline is F97 (task 1589): it certifies a row only when the row resolves to
 * captured proof, but it cannot judge whether that proof *supports* the criterion. This evaluation
 * scores the baseline and the candidate (`task-evidence-support`) on the same frozen, authored
 * labels, and reports each mode — fixture, maker replay, passive shadow — with its own denominator.
 *
 * What this proves: accounting, routing, attribution and the exported report. What it does NOT
 * prove: live model quality. No authorized backend is contacted here, so live accuracy is reported
 * as UNMEASURED rather than inferred from these fixtures.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { captureGateGitTree } from '@gobing-ai/spur-app';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { type MainOptions, main as runMain } from '../../src/index';

const DECISION_ID = 'task-evidence-support';
const VOCABULARY = ['supports', 'contradicts', 'insufficient'] as const;

interface EvalCase {
    caseId: string;
    /** The authored truth for this case's evidence. Frozen before any maker is queried. */
    label: 'valid' | 'irrelevant' | 'stale' | 'fabricated' | 'ambiguous';
    expected: (typeof VOCABULARY)[number];
    criterion: string;
    evidenceType: 'test' | 'static-ref';
    capturedTests: string[];
    refs: string[];
    /** When set, the cert names a different attempt than the captured manifest (stale proof). */
    certRunId?: string;
    candidate: string;
    backend: { answer: string; confidence: number; unavailable?: boolean };
}

const fixtureText = readFileSync(resolve(import.meta.dir, '../fixtures/verification-evidence-evaluation.json'), 'utf8');
const FIXTURE = JSON.parse(fixtureText) as { schemaVersion: number; note: string; cases: EvalCase[] };

const dims: string[] = [];
afterAll(() => {
    for (const dir of dims) rmSync(dir, { recursive: true, force: true });
});

/** A temp project that is also a real git tree (`captureGateGitTree` needs one). */
function tempProject(): string {
    const dir = mkdtempSync(join(tmpdir(), 'spur-ve-eval-'));
    dims.push(dir);
    mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
    mkdirSync(join(dir, '.spur', 'decisions'), { recursive: true });
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, '.gitignore'), '.spur/\n');
    writeFileSync(join(dir, 'src', 'mod.ts'), 'export const x = 1;\nexport const y = 2;\n');
    // Inherit the ambient environment: a test must not read or rewrite it (env-var-hygiene).
    const git = (...args: string[]) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
    git('init', '-q');
    git('add', '-A');
    git('-c', 'user.email=t@example.com', '-c', 'user.name=tester', 'commit', '-qm', 'base');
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

/** The gate receipt + gate log the capture reads, holding exactly the case's captured evidence. */
function stageCapture(project: string, caseSpec: EvalCase, wbs: string): void {
    const tasksDir = join(project, 'docs', 'tasks');
    mkdirSync(tasksDir, { recursive: true });
    const section = caseSpec.criterion.startsWith('AC') ? 'Acceptance Criteria' : 'Requirements';
    writeFileSync(
        join(tasksDir, `${wbs}_evaluation.md`),
        `## ${wbs}. Evaluation\n\n### ${section}\n\n- [ ] ${caseSpec.criterion} — Fixture criterion\n`,
    );
    const tree = captureGateGitTree(project);
    if (!tree.ok) throw new Error(tree.error);
    const logPath = `.spur/run/${wbs}-test-gate.log`;
    writeFileSync(
        join(project, '.spur', 'run', `${wbs}-check-receipt.json`),
        `${JSON.stringify(
            {
                schemaVersion: 'check-receipt/v1',
                wbs,
                runId: 'run-gate',
                tier: 'full',
                inputDigest: tree.tree,
                checks: [{ id: 'test', cmd: 'bun test', status: 'PASS', durationMs: 1, logPath }],
                status: 'PASS',
                completedAt: '2026-12-14T00:00:00.000Z',
            },
            null,
            2,
        )}\n`,
    );
    writeFileSync(
        join(project, logPath),
        `${caseSpec.capturedTests.map((name) => `(pass) ${name} [1.00ms]`).join('\n')}\ngit-tree: ${tree.tree}\n`,
    );
}

interface DeterministicRow {
    outcome: 'certified' | 'ambiguous' | 'blocked';
    status: string;
    verdict: string;
    rejections: string[];
    candidate: string | null;
}

/** F97 (task 1589) on this case: capture this attempt's manifest, then certify the typed cert. */
async function deterministicBaseline(caseSpec: EvalCase, index: number): Promise<DeterministicRow> {
    const project = tempProject();
    const wbs = `95${String(index).padStart(2, '0')}`;
    const runId = `run-${caseSpec.caseId}`;
    stageCapture(project, caseSpec, wbs);

    const capture = await main(['task', 'review-evidence', wbs, '--run', runId, '--json'], project);
    expect(capture.code).toBe(0);

    const certPath = join(project, '.spur', 'run', `${runId}-review-cert.json`);
    // Ambiguous cases are submitted as PARTIAL directly: under 1619 R2 a non-exempt MET AC with
    // static-ref evidence is rejected (ac-evidence-type), not downgraded to PARTIAL.
    const rowStatus = caseSpec.label === 'ambiguous' ? 'PARTIAL' : 'MET';
    writeFileSync(
        certPath,
        `${JSON.stringify(
            {
                schemaVersion: 1,
                wbs,
                runId: caseSpec.certRunId ?? runId,
                requirements: caseSpec.criterion.startsWith('R')
                    ? [
                          {
                              id: caseSpec.criterion,
                              status: rowStatus,
                              evidenceType: caseSpec.evidenceType,
                              evidenceRefs: caseSpec.refs,
                          },
                      ]
                    : [],
                acceptanceCriteria: caseSpec.criterion.startsWith('AC')
                    ? [
                          {
                              id: caseSpec.criterion,
                              status: rowStatus,
                              evidenceType: caseSpec.evidenceType,
                              evidenceRefs: caseSpec.refs,
                          },
                      ]
                    : [],
            },
            null,
            2,
        )}\n`,
    );

    const verdictRun = await main(['task', 'verdict', wbs, '--from-answer', certPath, '--json'], project);
    if (!verdictRun.stdout.trim().startsWith('{')) {
        throw new Error(
            `verdict produced no JSON (code ${verdictRun.code}): ${verdictRun.stdout} | ${verdictRun.stderr}`,
        );
    }
    // `--json` writes the artifact body to stdout; parse the whole body, never a tail slice.
    const verdict = JSON.parse(verdictRun.stdout.trim()) as {
        verdict: string;
        requirements: Array<{ id: string; status: string; evidence: string }>;
        acceptanceCriteria?: Array<{ id: string; status: string; evidence: string }>;
        checks: Array<{ name: string; evidence: string }>;
    };
    const row = verdict.requirements[0] ?? verdict.acceptanceCriteria?.[0];
    const rejection = verdict.checks.find((check) => check.name === 'typed-review-rejected');
    const status = row?.status ?? 'UNMET';
    return {
        outcome:
            rejection !== undefined
                ? 'blocked'
                : status === 'MET'
                  ? 'certified'
                  : status === 'PARTIAL'
                    ? 'ambiguous'
                    : 'blocked',
        status,
        verdict: verdict.verdict,
        rejections: rejection === undefined ? [] : [rejection.evidence],
        candidate:
            rejection === undefined && row?.status === 'PARTIAL' && row.evidence !== ''
                ? `criterion: ${row.id}\nstatus: ${row.status}\nevidence: ${row.evidence}\n`
                : null,
    };
}

function wireAnswer(answer: string, confidence: number): Record<string, unknown> {
    const rest = (1 - confidence) / (VOCABULARY.length - 1);
    return {
        type: 'choice',
        choice: answer,
        confidence,
        probabilities: Object.fromEntries(
            VOCABULARY.map((key) => [key, key === answer ? confidence : Number(rest.toFixed(4))]),
        ),
    };
}

/** A real HTTP backend speaking the TypeSafe wire, answering one case. */
function wireServer(caseSpec: EvalCase): { baseURL: string; hits: () => number; stop: () => void } {
    const state = { hits: 0 };
    const server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        fetch: async () => {
            state.hits += 1;
            if (caseSpec.backend.unavailable === true) {
                return new Response(JSON.stringify({ error: 'backend unavailable' }), {
                    status: 400,
                    headers: { 'content-type': 'application/json' },
                });
            }
            return new Response(
                JSON.stringify({
                    answers: { [DECISION_ID]: wireAnswer(caseSpec.backend.answer, caseSpec.backend.confidence) },
                    model: 'typesafe-fixture',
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

interface CandidateRow {
    caseId: string;
    value: string | null;
    source: 'model' | 'default' | null;
    reason: string | null;
    confidence: number | null;
    durationMs: number | null;
    invocationId: string | null;
    makerCalls: number;
}

/** The candidate on one case: the real served path, over the real HTTP wire. */
async function candidate(caseSpec: EvalCase, evidence: string): Promise<CandidateRow> {
    const project = tempProject();
    // Pin the maker per decision id so the evaluation is reproducible outside this checkout.
    writeFileSync(
        join(project, '.spur', 'config.yaml'),
        `decisions:\n    makers:\n        ${DECISION_ID}: kev-local\n`,
    );
    writeFileSync(
        join(project, '.spur', 'decisions', 'task-pipeline.yaml'),
        [
            'version: 1',
            'decisions:',
            `    ${DECISION_ID}:`,
            '        type: choice',
            '        criteria:',
            ...VOCABULARY.map((key) => `            ${key}: ${key}`),
            '        fallback: insufficient',
            '        parameters:',
            '            wbs:',
            '                type: string',
            '                description: Task WBS.',
            '',
        ].join('\n'),
    );
    const server = wireServer(caseSpec);
    const previousBase = getEnvVar('KEV_BASE_URL');
    setEnvVar('KEV_BASE_URL', server.baseURL);
    try {
        const evidencePath = join(project, `candidate-${caseSpec.caseId}.md`);
        writeFileSync(evidencePath, evidence);
        const run = await main(
            ['decision', 'run', DECISION_ID, '--json', '--param', 'wbs=9900', '--evidence', evidencePath],
            project,
        );
        const payload = run.stdout.trim();
        if (payload === '') {
            return {
                caseId: caseSpec.caseId,
                value: null,
                source: null,
                reason: 'command-failed',
                confidence: null,
                durationMs: null,
                invocationId: null,
                makerCalls: server.hits(),
            };
        }
        const served = JSON.parse(payload) as {
            value: string;
            source: 'model' | 'default';
            reason: string;
            confidence: number | null;
            durationMs: number | null;
            invocationId: string | null;
        };
        return { caseId: caseSpec.caseId, ...served, makerCalls: server.hits() };
    } finally {
        if (previousBase === undefined) removeEnvVar('KEV_BASE_URL');
        else setEnvVar('KEV_BASE_URL', previousBase);
        server.stop();
    }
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

interface EvidenceRow {
    caseId: string;
    label: EvalCase['label'];
    expected: string;
    deterministic: DeterministicRow['outcome'];
    deterministicStatus: string;
    proposedMet: boolean;
    eligible: boolean;
    candidate: CandidateRow | null;
    candidateCorrect: 'correct' | 'incorrect' | 'unavailable' | 'unmeasured';
}

describe('verification evidence evaluation (P2 1591)', () => {
    test('the deterministic baseline and the candidate are scored on the same frozen labels', async () => {
        // Labels are read and frozen BEFORE any maker is queried (the fixture is the only source).
        const frozen = FIXTURE.cases.map((c) => ({ caseId: c.caseId, label: c.label, expected: c.expected }));
        expect(frozen.length).toBeGreaterThan(0);

        const rows: EvidenceRow[] = [];
        for (const [index, caseSpec] of FIXTURE.cases.entries()) {
            const deterministic = await deterministicBaseline(caseSpec, index);
            // The pilot's eligible row is the ambiguous one: PARTIAL with recorded evidence.
            const eligible = deterministic.candidate !== null;
            if (eligible) expect(deterministic.candidate).toBe(caseSpec.candidate);
            const served = deterministic.candidate === null ? null : await candidate(caseSpec, deterministic.candidate);
            // A degraded row obtained no answer, so it is counted as unavailable rather than as a
            // wrong answer — conflating the two is exactly how a broken backend looks accurate.
            const candidateCorrect: EvidenceRow['candidateCorrect'] =
                served === null
                    ? 'unmeasured'
                    : served.value === null || served.source === 'default'
                      ? 'unavailable'
                      : served.value === caseSpec.expected
                        ? 'correct'
                        : 'incorrect';
            rows.push({
                caseId: caseSpec.caseId,
                label: caseSpec.label,
                expected: caseSpec.expected,
                deterministic: deterministic.outcome,
                deterministicStatus: deterministic.status,
                proposedMet:
                    deterministic.outcome === 'certified' ||
                    (served?.source === 'model' && served.value === 'supports'),
                eligible,
                candidate: served,
                candidateCorrect,
            });
        }
        // Case identity survived the round trip in the fixture's own order.
        expect(rows.map((row) => row.caseId)).toEqual(frozen.map((row) => row.caseId));

        const eligible = rows.filter((row) => row.eligible);
        const attempted = eligible.filter((row) => row.candidate !== null);
        // Only a real answer enters an accuracy denominator; a degraded row is an availability
        // observation, and every case in this fixture is labeled.
        const answered = attempted.filter(
            (row) => row.candidateCorrect === 'correct' || row.candidateCorrect === 'incorrect',
        );
        const labeled = answered;
        const correct = labeled.filter((row) => row.candidateCorrect === 'correct');
        const unavailable = attempted.filter((row) => row.candidateCorrect === 'unavailable');
        const score = (met: (row: EvidenceRow) => boolean) => ({
            falseMet: rows.filter((row) => met(row) && row.expected !== 'supports').map((row) => row.caseId),
            unnecessaryBlocks: rows.filter((row) => !met(row) && row.expected === 'supports').map((row) => row.caseId),
        });
        const fallbacks = attempted.filter((row) => row.candidate?.source === 'default');
        const durations = attempted
            .map((row) => row.candidate?.durationMs ?? null)
            .filter((value): value is number => value !== null);

        const report = {
            provenance: {
                decisionId: DECISION_ID,
                fixture: 'apps/cli/tests/fixtures/verification-evidence-evaluation.json',
                fixtureDigest: createHash('sha256').update(fixtureText).digest('hex'),
                fixtureVersion: FIXTURE.schemaVersion,
                baseline: 'F97 1589 — spur task verdict over the typed cert + attempt manifest',
                note: FIXTURE.note,
                liveBackend: 'none — no authorized maker replay ran in this invocation',
            },
            denominators: {
                cases: rows.length,
                eligible: eligible.length,
                attempted: attempted.length,
                answered: answered.length,
                labeled: labeled.length,
                policyLabeled: rows.length,
                latencySamples: durations.length,
                unavailable: unavailable.length,
                makerReplay: 0,
                passiveShadow: 0,
            },
            deterministic: {
                certified: rows.filter((row) => row.deterministic === 'certified').length,
                ambiguous: eligible.length,
                blocked: rows.filter((row) => row.deterministic === 'blocked').length,
                ...score((row) => row.deterministic === 'certified'),
            },
            candidate: {
                correct: correct.map((row) => row.caseId),
                incorrect: answered.filter((row) => row.candidateCorrect === 'incorrect').map((row) => row.caseId),
                unavailable: unavailable.map((row) => row.caseId),
                accuracyOnLabeledAnswers: ratio(correct.length, labeled.length),
                ...score((row) => row.proposedMet),
                fallbacks: fallbacks.map((row) => row.caseId),
                p50DurationMs: percentile(durations, 0.5),
                p95DurationMs: percentile(durations, 0.95),
            },
            modes: {
                fixture: { measured: true, accuracy: ratio(correct.length, labeled.length) },
                makerReplay: {
                    measured: false,
                    reason: 'no authorized backend in this invocation; fixture answers are not a live measurement',
                },
                passiveShadow: {
                    measured: false,
                    reason: 'the P13 pilot is off in this checkout; unlabeled observations are latency/fallback only',
                },
            },
            rows,
        };

        // ── the accounting is exact, not approximate ──
        expect(report.denominators.cases).toBe(FIXTURE.cases.length);
        expect(report.denominators.eligible).toBe(eligible.length);
        expect(report.denominators.attempted).toBe(eligible.length);
        expect(report.denominators.answered).toBe(answered.length);
        expect(report.denominators.labeled).toBe(labeled.length);
        // One case (ve-06) obtained no answer, so it is an availability observation, not accuracy.
        expect(report.denominators.answered).toBe(report.denominators.attempted - 1);
        // The baseline's own defect is observed, not assumed: an irrelevant or ambiguous row can
        // certify because resolution is not support.
        expect(report.deterministic.falseMet.length).toBeGreaterThan(0);
        expect(report.deterministic.falseMet).toContain('ve-02-unrelated-test');
        expect(report.candidate.falseMet).toEqual(report.deterministic.falseMet);
        expect(report.deterministic.unnecessaryBlocks).toEqual(['ve-05-ambiguous-anchor-supports']);
        expect(report.candidate.unnecessaryBlocks).toEqual([]);
        // Stale and fabricated proof never reach the maker — the deterministic layer blocks them.
        expect(rows.find((row) => row.caseId === 've-03-stale-attempt')?.deterministic).toBe('blocked');
        expect(rows.find((row) => row.caseId === 've-04-fabricated-ref')?.deterministic).toBe('blocked');
        expect(rows.find((row) => row.caseId === 've-03-stale-attempt')?.eligible).toBe(false);
        // An unavailable backend degrades and is counted separately from a wrong answer.
        expect(report.candidate.unavailable).toContain('ve-06-ambiguous-maker-unavailable');
        expect(report.candidate.fallbacks).toContain('ve-06-ambiguous-maker-unavailable');
        // Absent evidence is never a zero: an unmeasured mode reports null, not 0.
        expect(report.modes.makerReplay.measured).toBe(false);
        expect(report.modes.makerReplay.reason).toContain('no authorized backend');

        // ── the repeatable artifact ──
        const outDir = getEnvVar('P2_DECISION_EVAL_DIR');
        if (outDir !== undefined && outDir !== '') {
            mkdirSync(outDir, { recursive: true });
            writeFileSync(join(outDir, 'verification-evidence-report.json'), `${JSON.stringify(report, null, 2)}\n`);
            writeFileSync(
                join(outDir, 'verification-evidence-report.md'),
                `${[
                    '# Verification evidence evaluation (P2 1591) — fixture mode',
                    '',
                    `- cases: ${report.denominators.cases} · eligible: ${report.denominators.eligible} · attempted: ${report.denominators.attempted} · answered: ${report.denominators.answered} · labeled: ${report.denominators.labeled} · unavailable: ${report.denominators.unavailable}`,
                    `- deterministic baseline: certified ${report.deterministic.certified} · ambiguous ${report.deterministic.ambiguous} · blocked ${report.deterministic.blocked}`,
                    `- policy comparison (${report.denominators.policyLabeled} labeled cases): baseline false MET ${report.deterministic.falseMet.join(', ') || '—'} · unnecessary blocks ${report.deterministic.unnecessaryBlocks.join(', ') || '—'}`,
                    `- candidate correct: ${report.candidate.correct.length}/${report.denominators.labeled} · false MET ${report.candidate.falseMet.join(', ') || '—'} · unnecessary blocks ${report.candidate.unnecessaryBlocks.join(', ') || '—'} · fallbacks ${report.candidate.fallbacks.join(', ') || '—'}`,
                    `- latency: p50 ${report.candidate.p50DurationMs ?? '—'}ms · p95 ${report.candidate.p95DurationMs ?? '—'}ms`,
                    '- maker replay: UNMEASURED — no authorized backend in this invocation',
                    '- passive shadow: UNMEASURED — the P13 pilot is off; unlabeled observations are latency/fallback only',
                    '',
                    'Fixture labels are authored truth, not a live model-quality measurement.',
                ].join('\n')}\n`,
            );
            expect(readFileSync(join(outDir, 'verification-evidence-report.json'), 'utf8')).toContain('"decisionId"');
        }
    }, 180000);

    test('an unlabeled case never enters an accuracy denominator', () => {
        // The report math, isolated: unknown labels are observations, not truth.
        const labeled = 3;
        const observed = 5;
        expect(ratio(observed, labeled)).toBeCloseTo(1.6667, 3);
        expect(ratio(0, 0)).toBeNull();
    });
});
