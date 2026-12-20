/**
 * F97 1589 R1/R2 — the typed reviewer handoff and its attempt-bound evidence plane.
 *
 * Each case is a way a typed submission could certify without proof: a duplicate row, an unknown
 * criterion, proof from another attempt, a stale tree, a named test no captured output contains,
 * or a vanished source anchor. The happy path asserts the projection feeds the same aggregate the
 * Markdown path uses (R2).
 */
import { describe, expect, test } from 'bun:test';
import {
    canonicalRowId,
    captureReviewEvidence,
    captureTestEntries,
    certifyStandaloneVerification,
    declaredCriteria,
    parseTypedReviewCert,
    type TypedReviewCert,
    validateTypedReview,
} from '../../src/services/task-review-evidence';
import { finalizeVerdictRows } from '../../src/services/task-verdict';

const TASK_AC = ['- [ ] AC1 — Typed rows resolve to evidence', '- [ ] AC2 — Projection stays deterministic'].join('\n');
const TASK_REQS = ['- [ ] R1. Certify only with current evidence.', '- [ ] R2. Preserve Markdown parity.'].join('\n');

const DECLARED = declaredCriteria(TASK_REQS, TASK_AC, [
    'R7 — Projection stays deterministic',
    'R9 — Typed rows resolve to evidence',
]);

const TREE = 'tree-abc';

function manifestWith(
    entries: { id: string; kind: 'gate' | 'test'; source: string; result: string }[],
    runId = 'run-1',
) {
    return {
        schemaVersion: 'review-evidence/v1' as const,
        wbs: '1589',
        runId,
        treeDigest: TREE,
        capturedAt: '2026-12-14T00:00:00.000Z',
        entries,
    };
}

const GATE_AND_TEST = manifestWith([
    { id: 'gate:test', kind: 'gate', source: 'bun run test', result: 'PASS' },
    { id: 'test:covers verdict rows', kind: 'test', source: 'covers verdict rows', result: 'pass' },
]);

function validate(
    cert: ReturnType<typeof parseTypedReviewCert>,
    overrides: Partial<Parameters<typeof validateTypedReview>[0]> = {},
) {
    if (cert === null) throw new Error('fixture cert did not parse');
    return validateTypedReview({
        cert,
        manifest: GATE_AND_TEST,
        currentTreeDigest: TREE,
        declared: DECLARED,
        taskAcceptanceCriteria: TASK_AC,
        resolveSourceRef: (ref) => ref === 'apps/cli/src/commands/task/verdict.ts:10',
        ...overrides,
    });
}

function certJson(payload: Record<string, unknown>): string {
    return JSON.stringify({
        schemaVersion: 1,
        wbs: '1589',
        runId: 'run-1',
        requirements: [],
        acceptanceCriteria: [],
        ...payload,
    });
}

describe('capture review evidence', () => {
    test('records the gate receipt rows with their reuse origin', () => {
        const manifest = captureReviewEvidence({
            wbs: '1589',
            runId: 'run-1',
            treeDigest: TREE,
            receipt: { runId: 'run-0', checks: [{ id: 'test', cmd: 'bun run test', status: 'PASS' }] },
            gateLogText: '(pass) covers verdict rows [1.20ms]',
            capturedAt: '2026-12-14T00:00:00.000Z',
        });
        expect(manifest.treeDigest).toBe(TREE);
        expect(manifest.entries).toContainEqual({
            id: 'gate:test',
            kind: 'gate',
            source: 'bun run test',
            result: 'PASS',
            originRunId: 'run-0',
        });
        expect(manifest.entries).toContainEqual({
            id: 'test:covers verdict rows',
            kind: 'test',
            source: 'covers verdict rows',
            result: 'pass',
        });
    });

    test('records a missing receipt instead of an empty evidence plane', () => {
        const manifest = captureReviewEvidence({
            wbs: '1589',
            runId: 'run-1',
            treeDigest: TREE,
            receipt: null,
            gateLogText: null,
        });
        expect(manifest.entries).toEqual([
            { id: 'gate:missing', kind: 'gate', source: '(no check receipt)', result: 'missing' },
        ]);
    });

    test('keeps the failing row when one test name appears as both pass and fail', () => {
        const entries = captureTestEntries('(pass) flaky [1ms]\n(fail) flaky [2ms]');
        expect(entries).toHaveLength(1);
        expect(entries[0]?.result).toBe('fail');
    });
});

describe('typed review validation', () => {
    test('certifies a submission whose MET rows resolve to captured evidence', () => {
        const cert = parseTypedReviewCert(
            certJson({
                requirements: [
                    { id: 'R1', status: 'MET', evidenceType: 'test', evidenceRefs: ['test:covers verdict rows'] },
                    { id: 'R2', status: 'MET', evidenceType: 'command', evidenceRefs: ['gate:test'] },
                ],
                acceptanceCriteria: [
                    { id: 'AC1', status: 'MET', evidenceType: 'command', evidenceRefs: ['gate:test'] },
                    {
                        id: 'AC2',
                        status: 'MET',
                        evidenceType: 'static-ref',
                        evidenceRefs: ['apps/cli/src/commands/task/verdict.ts:10'],
                    },
                ],
            }),
        );
        const result = validate(cert, {
            taskAcceptanceCriteria: `${TASK_AC.split('\n')[0]}\n- [ ] AC2 — Projection stays deterministic [non-behavior]`,
        });
        expect(result.rejections).toEqual([]);
        expect(result.acceptanceCriteria.map((row) => row.evidence)).toEqual([
            'bun run test (PASS)',
            'apps/cli/src/commands/task/verdict.ts:10',
        ]);
    });

    test('requires every declared criterion and projects resolved rows in task order', () => {
        const result = validate(
            parseTypedReviewCert(
                certJson({
                    requirements: [
                        { id: 'R2', status: 'PARTIAL', evidenceType: 'test', evidenceRefs: ['test:missing'] },
                        {
                            id: 'R1',
                            status: 'PARTIAL',
                            evidenceType: 'test',
                            evidenceRefs: ['test:covers verdict rows'],
                        },
                    ],
                }),
            ),
        );
        expect(result.rejections).toContain('missing-id:AC1');
        expect(result.rejections).toContain('missing-id:AC2');
        expect(result.rejections).toContain('foreign-ref:test:missing');
        expect(result.requirements.map(({ id, evidence }) => [id, evidence])).toEqual([
            ['R1', 'covers verdict rows (pass)'],
            ['R2', ''],
        ]);
    });

    test('rejects a duplicate criterion, an unknown criterion and a bad status', () => {
        const cert = parseTypedReviewCert(
            certJson({
                requirements: [
                    { id: 'R1', status: 'MET', evidenceType: 'test', evidenceRefs: ['test:covers verdict rows'] },
                    { id: 'R-1', status: 'MET', evidenceType: 'test', evidenceRefs: ['test:covers verdict rows'] },
                    { id: 'R9', status: 'MET', evidenceType: 'test', evidenceRefs: ['test:covers verdict rows'] },
                    { id: 'R2', status: 'MOSTLY', evidenceType: 'test', evidenceRefs: ['test:covers verdict rows'] },
                ],
            }),
        );
        const result = validate(cert);
        expect(result.rejections).toContain('duplicate-id:R1');
        expect(result.rejections).toContain('unknown-id:R9');
        expect(result.rejections).toContain('bad-status:R2:MOSTLY');
    });

    test('rejects N/A on a requirement row — only an AC can be not-applicable', () => {
        const cert = parseTypedReviewCert(certJson({ requirements: [{ id: 'R1', status: 'N/A' }] }));
        expect(validate(cert).rejections).toContain('bad-status:R1:N/A');
    });

    test('rejects proof that belongs to another attempt', () => {
        const cert = parseTypedReviewCert(
            certJson({
                requirements: [
                    { id: 'R1', status: 'MET', evidenceType: 'test', evidenceRefs: ['test:not in this attempt'] },
                ],
            }),
        );
        const result = validate(cert);
        expect(result.rejections).toContain('foreign-ref:test:not in this attempt');
    });

    test('rejects a changed tree and a foreign manifest', () => {
        const cert = parseTypedReviewCert(
            certJson({
                requirements: [{ id: 'R1', status: 'MET', evidenceType: 'command', evidenceRefs: ['gate:test'] }],
            }),
        );
        expect(validate(cert, { currentTreeDigest: 'tree-moved' }).rejections).toContain('tree-changed');
        expect(validate(cert, { manifest: null }).rejections).toContain('manifest-missing');
        expect(validate(cert, { manifest: manifestWith([], 'run-2') }).rejections).toContain(
            'manifest-run-mismatch:run-2!=run-1',
        );
    });

    test('rejects a generic gate PASS standing in for a named test result', () => {
        const cert = parseTypedReviewCert(
            certJson({
                requirements: [{ id: 'R1', status: 'MET', evidenceType: 'test', evidenceRefs: ['gate:test'] }],
            }),
        );
        expect(validate(cert).rejections).toContain('named-test-without-captured-result:R1');
    });

    test('rejects a vanished source anchor and a MET row with no refs', () => {
        const cert = parseTypedReviewCert(
            certJson({
                requirements: [
                    { id: 'R1', status: 'MET', evidenceType: 'static-ref', evidenceRefs: ['apps/cli/src/gone.ts:3'] },
                    { id: 'R2', status: 'MET', evidenceType: 'test', evidenceRefs: [] },
                ],
            }),
        );
        const result = validate(cert);
        expect(result.rejections).toContain('source-unresolved:apps/cli/src/gone.ts:3');
        expect(result.rejections).toContain('missing-proof:R2');
    });

    test('a rejected submission never aggregates to PASS, even over equivalent valid rows', () => {
        const cert = parseTypedReviewCert(
            certJson({
                requirements: [{ id: 'R1', status: 'MET', evidenceType: 'test', evidenceRefs: ['gate:test'] }],
            }),
        );
        const validation = validate(cert);
        const finalized = finalizeVerdictRows({
            requirements: validation.requirements,
            acceptanceCriteria: validation.acceptanceCriteria,
            taskCheckPassed: true,
            checks: validation.checks,
        });
        expect(finalized.verdict).toBe('FAIL');
        expect(validation.checks[0]?.severity).toBe('blocker');
    });

    test('keeps the shared evidence rule: a non-exempt static-ref AC is rejected and downgraded', () => {
        const cert = parseTypedReviewCert(
            certJson({
                requirements: [
                    { id: 'R1', status: 'MET', evidenceType: 'test', evidenceRefs: ['test:covers verdict rows'] },
                ],
                acceptanceCriteria: [
                    {
                        id: 'AC1',
                        status: 'MET',
                        evidenceType: 'static-ref',
                        evidenceRefs: ['apps/cli/src/commands/task/verdict.ts:10'],
                    },
                ],
            }),
        );
        const validation = validate(cert, {
            declared: declaredCriteria('- [ ] R1. Certify only with current evidence.', TASK_AC.split('\n')[0] ?? ''),
        });
        expect(validation.rejections).toContain('ac-evidence-type:AC1:expected test or command');
        const blocker = validation.checks.find((check) => check.name === 'typed-review-rejected');
        expect(blocker?.severity).toBe('blocker');
        expect(blocker?.evidence).toContain('ac-evidence-type:AC1:expected test or command');
        const finalized = finalizeVerdictRows({
            ...validation,
            taskAcceptanceCriteria: TASK_AC,
            taskCheckPassed: true,
        });
        expect(finalized.verdict).toBe('FAIL');
        expect(finalized.acceptanceCriteria?.[0]?.status).toBe('PARTIAL');
    });
});

describe('typed evidence rule and author exemptions (1619 R2)', () => {
    const REQS = ['- [ ] R1. Certify only with current evidence.'].join('\n');
    const TAGGED_CHECKBOX = ['- [ ] AC1 — Typed rows resolve to evidence [non-behavior]'].join('\n');
    const TAGGED_SCENARIO = 'Scenario: AC1 — Typed rows resolve to evidence (req: R1) [advisory]';
    const ANCHOR = 'apps/cli/src/commands/task/verdict.ts:10';

    function certWithAc(id: string, evidenceType: string | undefined, refs: string[]) {
        return parseTypedReviewCert(
            certJson({
                requirements: [
                    { id: 'R1', status: 'MET', evidenceType: 'test', evidenceRefs: ['test:covers verdict rows'] },
                ],
                acceptanceCriteria: [
                    {
                        id,
                        status: 'MET',
                        ...(evidenceType === undefined ? {} : { evidenceType }),
                        evidenceRefs: refs,
                    },
                ],
            }),
        );
    }

    test('author-tagged canonical AC exemptions work in checkbox and Scenario form', () => {
        for (const taggedAc of [TAGGED_CHECKBOX, TAGGED_SCENARIO]) {
            const cert = certWithAc('AC1', 'static-ref', [ANCHOR]);
            const result = validate(cert, {
                declared: declaredCriteria(REQS, taggedAc),
                taskAcceptanceCriteria: taggedAc,
            });
            expect(result.rejections).toEqual([]);
            const finalized = finalizeVerdictRows({
                ...result,
                taskAcceptanceCriteria: taggedAc,
                taskCheckPassed: true,
            });
            expect(finalized.verdict).toBe('PASS');
        }
    });

    test('a task exemption applies through a declared alias (AC-N ordinal and scenario title)', () => {
        const taggedAc = '- [ ] AC1 — Typed rows resolve to evidence [non-behavior]';
        const declared = declaredCriteria(REQS, taggedAc, [
            'R7 — Projection stays deterministic',
            'R9 — Typed rows resolve to evidence',
        ]);
        for (const alias of ['AC-2', 'typed rows resolve to evidence']) {
            const cert = certWithAc(alias, 'static-ref', [ANCHOR]);
            const result = validate(cert, { declared, taskAcceptanceCriteria: taggedAc });
            expect(result.rejections).toEqual([]);
            expect(result.acceptanceCriteria[0]?.id).toBe('AC1');
        }
    });

    test('a forged exemption tag in the cert never exempts', () => {
        const cert = certWithAc('[non-behavior] AC1 — Typed rows resolve to evidence', 'static-ref', [ANCHOR]);
        const result = validate(cert);
        expect(result.rejections.length).toBeGreaterThan(0);
        const finalized = finalizeVerdictRows({ ...result, taskAcceptanceCriteria: TASK_AC, taskCheckPassed: true });
        expect(finalized.verdict).toBe('FAIL');
    });

    test('omitted and n/a evidence types on a non-exempt MET AC reject with the allowed types', () => {
        for (const evidenceType of [undefined, 'n/a']) {
            const cert = certWithAc('AC1', evidenceType, []);
            const result = validate(cert, {
                declared: declaredCriteria(REQS, TASK_AC.split('\n')[0] ?? ''),
            });
            expect(result.rejections).toContain('ac-evidence-type:AC1:expected test or command');
        }
    });

    test('a claimed command backed only by a source anchor is rejected by ref resolution', () => {
        const cert = certWithAc('AC1', 'command', [ANCHOR]);
        const result = validate(cert, {
            declared: declaredCriteria(REQS, TASK_AC.split('\n')[0] ?? ''),
        });
        expect(result.rejections).toContain(`ref-kind-mismatch:AC1:${ANCHOR}`);
        expect(result.rejections).not.toContain('ac-evidence-type:AC1:expected test or command');
        const finalized = finalizeVerdictRows({ ...result, taskAcceptanceCriteria: TASK_AC, taskCheckPassed: true });
        expect(finalized.verdict).toBe('FAIL');
    });
});

describe('declared criteria and aliases', () => {
    test('canonicalizes AC-N and scenario-title aliases onto the declared AC identity', () => {
        expect(canonicalRowId('AC-1', DECLARED)).toBe('AC2');
        expect(canonicalRowId('AC-2', DECLARED)).toBe('AC1');
        expect(canonicalRowId('R7 — Projection stays deterministic', DECLARED)).toBe('AC2');
        expect(canonicalRowId('AC1 — Typed rows resolve to evidence', DECLARED)).toBe('AC1');
        expect(canonicalRowId('typed rows resolve to evidence', DECLARED)).toBe('AC1');
        expect(canonicalRowId('no such criterion', DECLARED)).toBeNull();
    });

    test('declares identities from R/AC checklist items only', () => {
        expect(DECLARED.requirements).toEqual(['R1', 'R2']);
        expect(DECLARED.acceptanceCriteria).toEqual(['AC1', 'AC2']);
    });

    test('declares task-local Gherkin Scenario AC ids (1597 review gap)', () => {
        const gherkinAc = [
            'Scenario: AC1 — Batch schema template enum matches TASK_VARIANTS (req: R1)',
            '  Given a schema',
            'Scenario: AC2 — Decomposition guidance names the six variants (req: R2)',
        ].join('\n');
        const declared = declaredCriteria(TASK_REQS, gherkinAc, []);

        expect(declared.acceptanceCriteria).toEqual(['AC1', 'AC2']);
        expect(canonicalRowId('AC1', declared)).toBe('AC1');
        expect(canonicalRowId('AC2 — Decomposition guidance names the six variants', declared)).toBe('AC2');
    });
});

describe('typed cert parsing', () => {
    test('returns null for Markdown so the legacy path stays in charge', () => {
        expect(parseTypedReviewCert('| Req | Status | Evidence |\n|---|---|---|\n| R1 | MET | x |')).toBeNull();
    });

    test('a malformed JSON body fails closed instead of falling back to Markdown', () => {
        const parsed = parseTypedReviewCert('{"runId": "run-1", oops');
        expect(parsed).not.toBeNull();
        expect(parsed?.requirements).toEqual([]);
    });

    test('rejects a typed cert that mixes valid rows with malformed rows', () => {
        const parsed = parseTypedReviewCert(certJson({ requirements: [{ id: 'R1', status: 'MET' }, null] }));
        expect(parsed?.requirements).toEqual([]);
    });
});

// ─── D67 1634: semantic checks, gate independence, standalone certification ──

const GATE_ENTRY = { id: 'gate:test', kind: 'gate' as const, source: 'bun run test', result: 'PASS' };
const CAPTURED_TEST_ENTRY = {
    id: 'test:covers verdict rows',
    kind: 'test' as const,
    source: 'covers verdict rows',
    result: 'pass',
};
const FULL_GATE_ENTRIES = [GATE_ENTRY, CAPTURED_TEST_ENTRY];
const FULL_MANIFEST = { ...manifestWith(FULL_GATE_ENTRIES), tier: 'full' };
const LIGHT_MANIFEST = { ...manifestWith(FULL_GATE_ENTRIES), tier: 'light' };
const ANCHOR = 'apps/cli/src/commands/task/verdict.ts:10';

const BASE_CERT_ROWS = {
    requirements: [
        { id: 'R1', status: 'MET', evidenceType: 'static-ref', evidenceRefs: [ANCHOR] },
        { id: 'R2', status: 'MET', evidenceType: 'test', evidenceRefs: ['test:covers verdict rows'] },
    ],
    acceptanceCriteria: [
        { id: 'AC1', status: 'MET', evidenceType: 'test', evidenceRefs: ['test:covers verdict rows'] },
        { id: 'AC2', status: 'MET', evidenceType: 'command', evidenceRefs: ['gate:test'] },
    ],
};

function parseCert(payload: Record<string, unknown>): TypedReviewCert {
    const parsed = parseTypedReviewCert(certJson(payload));
    if (parsed === null) throw new Error('fixture cert did not parse');
    return parsed;
}

function certify(cert: TypedReviewCert, manifest: typeof FULL_MANIFEST | null = FULL_MANIFEST) {
    return certifyStandaloneVerification({
        cert,
        manifest,
        currentTreeDigest: TREE,
        declared: DECLARED,
        taskAcceptanceCriteria: TASK_AC,
        resolveSourceRef: (ref) => ref === ANCHOR,
        taskCheckPassed: true,
    });
}

describe('D67 1634 — typed checks projection and gate independence', () => {
    test('an all-MET cert on a full-tier PASS gate certifies independently as PASS', () => {
        const result = certify(parseCert(BASE_CERT_ROWS));
        expect(result.rejections).toEqual([]);
        expect(result.verdict).toBe('PASS');
    });

    test('the pipeline caller keeps accepting the receipt without a tier (incremental gate)', () => {
        const result = validateTypedReview({
            cert: parseCert(BASE_CERT_ROWS),
            manifest: GATE_AND_TEST,
            currentTreeDigest: TREE,
            declared: DECLARED,
            taskAcceptanceCriteria: TASK_AC,
            resolveSourceRef: (ref) => ref === ANCHOR,
        });
        expect(result.rejections).toEqual([]);
    });

    test('typed semantic checks project with severity: blocker FAIL, major PARTIAL, minor/advisory PASS', () => {
        const withCheck = (severity: string) =>
            certify(
                parseCert({
                    ...BASE_CERT_ROWS,
                    checks: [
                        { id: 'secua-check', status: 'fail', severity, evidenceRefs: ['test:covers verdict rows'] },
                    ],
                }),
            );
        const blocker = withCheck('blocker');
        expect(blocker.verdict).toBe('FAIL');
        expect(blocker.checks).toContainEqual({
            name: 'secua-check',
            status: 'fail',
            severity: 'blocker',
            evidence: 'covers verdict rows (pass)',
        });
        expect(withCheck('major').verdict).toBe('PARTIAL');
        expect(withCheck('minor').verdict).toBe('PASS');
        expect(withCheck('advisory').verdict).toBe('PASS');
    });

    test('malformed check rows are rejections, never silently dropped', () => {
        const severity = certify(
            parseCert({
                ...BASE_CERT_ROWS,
                checks: [
                    { id: 'c1', status: 'fail', severity: 'critical', evidenceRefs: ['test:covers verdict rows'] },
                ],
            }),
        );
        expect(severity.rejections).toContain('unknown-severity:c1:critical');
        expect(severity.verdict).toBe('FAIL');

        const noProof = certify(
            parseCert({ ...BASE_CERT_ROWS, checks: [{ id: 'c2', status: 'fail', severity: 'major' }] }),
        );
        expect(noProof.rejections).toContain('missing-proof:c2');

        const foreign = certify(
            parseCert({
                ...BASE_CERT_ROWS,
                checks: [{ id: 'c3', status: 'fail', severity: 'major', evidenceRefs: ['test:not captured'] }],
            }),
        );
        expect(foreign.rejections).toContain('foreign-ref:test:not captured');

        const duplicate = certify(
            parseCert({
                ...BASE_CERT_ROWS,
                checks: [
                    { id: 'dup', status: 'pass', evidenceRefs: ['gate:test'] },
                    { id: 'dup', status: 'fail', severity: 'blocker', evidenceRefs: ['gate:test'] },
                ],
            }),
        );
        expect(duplicate.rejections).toContain('duplicate-check-id:dup');

        const badStatus = certify(
            parseCert({
                ...BASE_CERT_ROWS,
                checks: [{ id: 'c4', status: 'maybe', evidenceRefs: ['gate:test'] }],
            }),
        );
        expect(badStatus.rejections).toContain('unknown-check-status:c4:maybe');
    });

    test('a failing gate receipt blocks the attempt even when every row is MET', () => {
        const failedGate = {
            ...manifestWith([
                { id: 'gate:test', kind: 'gate', source: 'bun run test', result: 'FAIL' },
                CAPTURED_TEST_ENTRY,
            ]),
            tier: 'full',
        };
        const result = certify(parseCert(BASE_CERT_ROWS), failedGate);
        expect(result.rejections).toContain('gate-not-passing:gate:test');
        expect(result.verdict).toBe('FAIL');
    });

    test('a missing gate receipt/evidence entry is a rejection, not an implied pass', () => {
        const noGateEntry = {
            ...manifestWith([CAPTURED_TEST_ENTRY]),
            tier: 'full',
        };
        expect(certify(parseCert(BASE_CERT_ROWS), noGateEntry).rejections).toContain('gate-missing');

        const missingReceipt = {
            ...manifestWith([
                { id: 'gate:missing', kind: 'gate' as const, source: '(no check receipt)', result: 'missing' },
            ]),
            tier: 'full',
        };
        expect(certify(parseCert(BASE_CERT_ROWS), missingReceipt).rejections).toContain('gate-missing');
    });

    test('standalone certification requires a full-tier receipt; a light receipt is evidence only', () => {
        const result = certify(parseCert(BASE_CERT_ROWS), LIGHT_MANIFEST);
        expect(result.rejections).toContain('gate-not-full-tier:light');
        expect(result.verdict).toBe('FAIL');
    });

    test('captureReviewEvidence preserves the receipt tier when present', () => {
        const manifest = captureReviewEvidence({
            wbs: '1589',
            runId: 'run-1',
            treeDigest: TREE,
            receipt: {
                runId: 'run-0',
                tier: 'light',
                checks: [{ id: 'test', cmd: 'bun run test', status: 'PASS' }],
            },
            gateLogText: null,
        });
        expect(manifest.tier).toBe('light');
    });
});
