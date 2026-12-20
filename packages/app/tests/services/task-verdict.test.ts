import { describe, expect, test } from 'bun:test';
import {
    aggregateBatchVerdicts,
    classifyTaskOutcome,
    deriveVerdict,
    taskAcExemptions,
} from '../../src/services/task-verdict';

const MET_ANSWER = [
    '| Req | Status | Evidence |',
    '|-----|--------|----------|',
    '| R1 | MET | `src/foo.ts:10` — implementation |',
    '| R2 | MET | `src/bar.ts:20` — implementation |',
    '',
    '| Check | Status | Evidence |',
    '|-------|--------|----------|',
    '| lint | pass | biome clean |',
].join('\n');

const PARTIAL_ANSWER = [
    '| Req | Status | Evidence |',
    '|-----|--------|----------|',
    '| R1 | MET | `src/foo.ts:10` |',
    '| R2 | PARTIAL | only half done |',
].join('\n');

const FAIL_ANSWER = [
    '| Req | Status | Evidence |',
    '|-----|--------|----------|',
    '| R1 | MET | `src/foo.ts:10` |',
    '| R2 | UNMET | nothing found |',
].join('\n');

const NO_TABLE_ANSWER = 'Just some prose, no requirements table here.\nVerdict: PASS maybe?';

const AC_STATIC_ONLY_ANSWER = [
    '| Req | Status | Evidence |',
    '|-----|--------|----------|',
    '| R1 | MET | `src/foo.ts:10` |',
    '',
    '| AC | Status | Evidence Type | Evidence |',
    '|----|--------|---------------|----------|',
    '| Scenario: CLI emits JSON | MET | static-ref | `apps/cli/src/commands/foo.ts:42` |',
].join('\n');

const AC_TEST_EVIDENCE_ANSWER = [
    '| Req | Status | Evidence |',
    '|-----|--------|----------|',
    '| R1 | MET | `src/foo.ts:10` |',
    '',
    '| AC | Status | Evidence Type | Evidence |',
    '|----|--------|---------------|----------|',
    '| Scenario: CLI emits JSON | MET | test | `apps/cli/tests/foo.test.ts:42` |',
].join('\n');

const AC_NON_BEHAVIOR_STATIC_ANSWER = [
    '| Req | Status | Evidence |',
    '|-----|--------|----------|',
    '| R1 | MET | `docs/foo.md:10` |',
    '',
    '| AC | Status | Evidence Type | Evidence |',
    '|----|--------|---------------|----------|',
    '| [non-behavior] Documentation mentions the command | MET | static-ref | `docs/foo.md:10` |',
].join('\n');

const REQUIREMENT_THEN_AC_ANSWER = [
    '| Req | Status | Evidence |',
    '|-----|--------|----------|',
    '| R1 | MET | `src/foo.ts:10` |',
    '',
    '| AC | Status | Evidence Type | Evidence |',
    '|----|--------|---------------|----------|',
    '| Scenario: CLI emits JSON | MET | test | `apps/cli/tests/foo.test.ts:42` |',
].join('\n');

// Task 0714 R3: a SECUA Review table after the requirement table. The P2 row's
// Finding cell contains UNMET, which the inherited status-column index used to
// parse as an UNMET requirement — silently flipping the aggregate to FAIL
// (reproduced by task 0713).
const SECUA_AFTER_REQUIREMENTS_ANSWER = [
    '| Req | Status | Evidence |',
    '|-----|--------|----------|',
    '| R1 | MET | `src/foo.ts:10` |',
    '',
    '### SECUA Review',
    '',
    '| Priority | Finding | Evidence |',
    '|----------|---------|----------|',
    '| P1 | Injection guard verified | clean |',
    '| P2 | Fallback path unverified — UNMET | none |',
].join('\n');

describe('deriveVerdict', () => {
    test('PASS: all MET + task check passes', () => {
        const result = deriveVerdict(MET_ANSWER, true);
        expect(result.verdict).toBe('PASS');
        expect(result.requirements.length).toBe(2);
        expect(result.requirements[0]?.status).toBe('MET');
        expect(result.requirements[1]?.status).toBe('MET');
    });

    test('PARTIAL: mixed MET + PARTIAL, no UNMET', () => {
        const result = deriveVerdict(PARTIAL_ANSWER, true);
        expect(result.verdict).toBe('PARTIAL');
        expect(result.requirements.length).toBe(2);
    });

    test('FAIL: any UNMET requirement', () => {
        const result = deriveVerdict(FAIL_ANSWER, true);
        expect(result.verdict).toBe('FAIL');
    });

    test('UNKNOWN: no parseable requirements table', () => {
        const result = deriveVerdict(NO_TABLE_ANSWER, true);
        expect(result.verdict).toBe('UNKNOWN');
        expect(result.requirements.length).toBe(0);
    });

    test('PARTIAL: all MET but task check fails', () => {
        const result = deriveVerdict(MET_ANSWER, false);
        expect(result.verdict).toBe('PARTIAL');
    });

    test('checks always include task-check entry', () => {
        const result = deriveVerdict(MET_ANSWER, true);
        const taskCheck = result.checks.find((c) => c.name === 'spur task check');
        expect(taskCheck).toBeDefined();
        expect(taskCheck?.status).toBe('pass');
    });

    test('FAIL with task check failed still FAIL (FAIL takes priority)', () => {
        const result = deriveVerdict(FAIL_ANSWER, false);
        expect(result.verdict).toBe('FAIL');
    });

    test('a heading closes the checks table — SECUA priority rows are semantic findings, not Check rows (1003, D67 1634)', () => {
        const answer = `${MET_ANSWER}\n### Checks\n| Check | Status | Evidence |\n| --- | --- | --- |\n| regression | pass | bun test exited 0 |\n### SECUA Review\n| Priority | Dimension | Location | Finding |\n| --- | --- | --- | --- |\n| P4 | Correctness | service.ts:1 | No findings |`;
        const result = deriveVerdict(answer, true);
        // Only the `| Check | Status |` table feeds the generic checks list; the SECUA priority
        // row is projected as its own semantic finding (advisory here, so the aggregate stays PASS).
        expect(
            result.checks.filter(
                (check) => check.name !== 'spur task check' && !check.name.startsWith('secua-finding:'),
            ),
        ).toEqual([
            { name: 'lint', status: 'pass', evidence: 'biome clean' },
            { name: 'regression', status: 'pass', evidence: 'bun test exited 0' },
        ]);
        expect(result.checks.filter((check) => check.name.startsWith('secua-finding:'))).toEqual([
            { name: 'secua-finding:1:P4', status: 'warn', severity: 'advisory', evidence: 'No findings' },
        ]);
        expect(result.verdict).toBe('PASS');
    });

    test('D67 1634: a blocker/major SECUA finding blocks an all-MET PASS; minor/advisory do not', () => {
        const answerWithPriority = (priority: string): string =>
            [
                'Verdict: PASS',
                '',
                '| Req | Status | Evidence |',
                '|-----|--------|----------|',
                '| R1 | MET | `src/foo.ts:10` |',
                '',
                '### SECUA Review',
                '',
                '| Priority | Dimension | Location | Finding |',
                '|----------|-----------|----------|---------|',
                `| ${priority} | Correctness | src/foo.ts:10 | finding ${priority} |`,
            ].join('\n');
        expect(deriveVerdict(answerWithPriority('P1'), true).verdict).toBe('FAIL');
        expect(deriveVerdict(answerWithPriority('P2'), true).verdict).toBe('PARTIAL');
        expect(deriveVerdict(answerWithPriority('P3'), true).verdict).toBe('PASS');
        expect(deriveVerdict(answerWithPriority('P4'), true).verdict).toBe('PASS');
    });

    test('a heading closes the requirement table — SECUA rows never become requirements (0714 R3)', () => {
        const result = deriveVerdict(SECUA_AFTER_REQUIREMENTS_ANSWER, true);
        expect(result.requirements).toHaveLength(1);
        expect(result.requirements[0]?.id).toBe('R1');
        expect(result.requirements[0]?.status).toBe('MET');
        expect(result.verdict).toBe('PASS');
    });

    test('PARTIAL: behavior-bearing AC marked MET with static-only evidence is downgraded', () => {
        const result = deriveVerdict(AC_STATIC_ONLY_ANSWER, true);
        expect(result.verdict).toBe('PARTIAL');
        expect(result.acceptanceCriteria?.[0]?.status).toBe('PARTIAL');
        const evidenceCheck = result.checks.find((c) => c.name === 'evidence-rule-failed');
        expect(evidenceCheck?.status).toBe('fail');
        expect(evidenceCheck?.evidence).toContain('Scenario: CLI emits JSON');
    });

    test('PASS: behavior-bearing AC with test evidence satisfies executable-evidence rule', () => {
        const result = deriveVerdict(AC_TEST_EVIDENCE_ANSWER, true);
        expect(result.verdict).toBe('PASS');
        expect(result.acceptanceCriteria?.[0]?.status).toBe('MET');
        expect(result.requirements).toHaveLength(1);
        const evidenceCheck = result.checks.find((c) => c.name === 'evidence-rule-pass');
        expect(evidenceCheck?.status).toBe('pass');
    });

    test('PASS: non-behavior AC may use static evidence when the task file tags it', () => {
        const taskAc = '- [x] [non-behavior] Documentation mentions the command\n';
        const result = deriveVerdict(AC_NON_BEHAVIOR_STATIC_ANSWER, true, taskAc);
        expect(result.verdict).toBe('PASS');
        expect(result.acceptanceCriteria?.[0]?.status).toBe('MET');
        const evidenceCheck = result.checks.find((c) => c.name === 'evidence-rule-pass');
        expect(evidenceCheck?.status).toBe('pass');
    });

    test('requirement parser stops before a following AC table', () => {
        const result = deriveVerdict(REQUIREMENT_THEN_AC_ANSWER, true);
        expect(result.verdict).toBe('PASS');
        expect(result.requirements).toEqual([{ id: 'R1', status: 'MET', evidence: '`src/foo.ts:10`' }]);
        expect(result.acceptanceCriteria).toHaveLength(1);
    });

    // ── R2 (0453): column-name mapping ─────────────────────────────────

    const R2_SEVERITY_STATUS_ANSWER = [
        '| R# | Severity | Evidence | Status |',
        '|----|----------|----------|--------|',
        '| R1 | P1 | `packages/app/src/foo.ts:10` | MET |',
        '| R2 | P2 | `packages/app/src/bar.ts:20` | PARTIAL |',
    ].join('\n');

    const R2_R_STATUS_ANSWER = [
        '| R# | Status | Evidence |',
        '|----|--------|----------|',
        '| R1 | MET | `src/foo.ts:10` |',
        '| R2 | PARTIAL | `src/bar.ts:20` |',
    ].join('\n');

    test('R2: R#/Severity/Evidence/Status extracts status from column 4 (not Severity)', () => {
        const result = deriveVerdict(R2_SEVERITY_STATUS_ANSWER, true);
        expect(result.verdict).toBe('PARTIAL');
        expect(result.requirements).toHaveLength(2);
        expect(result.requirements[0]).toEqual({
            id: 'R1',
            status: 'MET',
            evidence: '`packages/app/src/foo.ts:10`',
        });
        // Status must be MET, not P1 (Severity column)
        expect(result.requirements[0]?.status).toBe('MET');
        expect(result.requirements[1]?.status).toBe('PARTIAL');
    });

    test('R2: R#/Status/Evidence works (status in column 2)', () => {
        const result = deriveVerdict(R2_R_STATUS_ANSWER, true);
        expect(result.verdict).toBe('PARTIAL');
        expect(result.requirements).toHaveLength(2);
        expect(result.requirements[0]?.status).toBe('MET');
        expect(result.requirements[1]?.status).toBe('PARTIAL');
    });

    test('R2: canonical Req/Status/Evidence still works unchanged', () => {
        const result = deriveVerdict(MET_ANSWER, true);
        expect(result.verdict).toBe('PASS');
        expect(result.requirements).toHaveLength(2);
        expect(result.requirements[0]?.status).toBe('MET');
        expect(result.requirements[1]?.status).toBe('MET');
    });
});

describe('classifyTaskOutcome', () => {
    test('backlog/todo tasks are NOT-STARTED regardless of verdict', () => {
        expect(classifyTaskOutcome('backlog', 'FAIL')).toBe('NOT-STARTED');
        expect(classifyTaskOutcome('todo', 'FAIL')).toBe('NOT-STARTED');
        expect(classifyTaskOutcome('todo', undefined)).toBe('NOT-STARTED');
        expect(classifyTaskOutcome('backlog', 'PASS')).toBe('NOT-STARTED');
    });

    test('blocked is NOT-STARTED — distinct from FAIL (task has no verifiable work)', () => {
        expect(classifyTaskOutcome('blocked', 'FAIL')).toBe('NOT-STARTED');
        expect(classifyTaskOutcome('blocked', undefined)).toBe('NOT-STARTED');
    });

    test('wip/testing/done tasks use their own verdict', () => {
        expect(classifyTaskOutcome('wip', 'PASS')).toBe('PASS');
        expect(classifyTaskOutcome('testing', 'PARTIAL')).toBe('PARTIAL');
        expect(classifyTaskOutcome('done', 'FAIL')).toBe('FAIL');
    });

    test('wip/testing/done with missing or unrecognized verdict → UNKNOWN', () => {
        expect(classifyTaskOutcome('wip', undefined)).toBe('UNKNOWN');
        expect(classifyTaskOutcome('done', 'GARBAGE')).toBe('UNKNOWN');
    });

    test('case-insensitive status and verdict input', () => {
        expect(classifyTaskOutcome('TODO', 'pass')).toBe('NOT-STARTED');
        expect(classifyTaskOutcome('Done', 'Pass')).toBe('PASS');
    });
});

describe('aggregateBatchVerdicts', () => {
    test('all PASS rolled up → PASS', () => {
        const result = aggregateBatchVerdicts([
            { wbs: '0301', outcome: 'PASS' },
            { wbs: '0302', outcome: 'PASS' },
        ]);
        expect(result.verdict).toBe('PASS');
        expect(result.rolledUp).toHaveLength(2);
        expect(result.notStarted).toHaveLength(0);
        expect(result.summary).toBe('2 PASS, 0 PARTIAL, 0 FAIL, 0 NOT-STARTED (excluded)');
    });

    test('any FAIL rolls up to FAIL — but NOT-STARTED is excluded and surfaced', () => {
        const result = aggregateBatchVerdicts([
            { wbs: '0301', outcome: 'PASS' },
            { wbs: '0302', outcome: 'PASS' },
            { wbs: '0303', outcome: 'PASS' },
            { wbs: '0304', outcome: 'FAIL' },
            { wbs: '0305', outcome: 'NOT-STARTED' },
            { wbs: '0306', outcome: 'NOT-STARTED' },
        ]);
        expect(result.verdict).toBe('FAIL');
        expect(result.rolledUp).toHaveLength(4);
        expect(result.notStarted).toHaveLength(2);
        expect(result.notStarted.map((r) => r.wbs)).toEqual(['0305', '0306']);
        expect(result.summary).toBe('3 PASS, 0 PARTIAL, 1 FAIL, 2 NOT-STARTED (excluded)');
    });

    test('the R2 dogfood scenario: 5 PASS + 2 NOT-STARTED → PASS (not FAIL)', () => {
        // Regression for the 2026-07-26 dogfood finding: --force reached two
        // todo tasks (0337, 0338), both scored FAIL, and the any-FAIL rollup
        // reported a misleading batch FAIL for an otherwise-clean feature.
        const result = aggregateBatchVerdicts([
            { wbs: '0332', outcome: 'PASS' },
            { wbs: '0333', outcome: 'PASS' },
            { wbs: '0334', outcome: 'PASS' },
            { wbs: '0335', outcome: 'PASS' },
            { wbs: '0336', outcome: 'PASS' },
            { wbs: '0337', outcome: 'NOT-STARTED' },
            { wbs: '0338', outcome: 'NOT-STARTED' },
        ]);
        expect(result.verdict).toBe('PASS');
        expect(result.rolledUp).toHaveLength(5);
        expect(result.notStarted.map((r) => r.wbs)).toEqual(['0337', '0338']);
        expect(result.summary).toBe('5 PASS, 0 PARTIAL, 0 FAIL, 2 NOT-STARTED (excluded)');
    });

    test('all NOT-STARTED → UNKNOWN ("nothing implemented yet", neither pass nor fail)', () => {
        const result = aggregateBatchVerdicts([
            { wbs: '0401', outcome: 'NOT-STARTED' },
            { wbs: '0402', outcome: 'NOT-STARTED' },
            { wbs: '0403', outcome: 'NOT-STARTED' },
            { wbs: '0404', outcome: 'NOT-STARTED' },
        ]);
        expect(result.verdict).toBe('UNKNOWN');
        expect(result.rolledUp).toHaveLength(0);
        expect(result.notStarted).toHaveLength(4);
        expect(result.summary).toBe('0 PASS, 0 PARTIAL, 0 FAIL, 4 NOT-STARTED (excluded)');
    });

    test('mixed PASS + PARTIAL (no FAIL) → PARTIAL', () => {
        const result = aggregateBatchVerdicts([
            { wbs: '0301', outcome: 'PASS' },
            { wbs: '0302', outcome: 'PARTIAL' },
        ]);
        expect(result.verdict).toBe('PARTIAL');
    });

    test('UNKNOWN per-task rows downgrade the batch to PARTIAL (cannot certify)', () => {
        const result = aggregateBatchVerdicts([
            { wbs: '0301', outcome: 'PASS' },
            { wbs: '0302', outcome: 'UNKNOWN' },
        ]);
        expect(result.verdict).toBe('PARTIAL');
    });

    test('FAIL takes priority over PARTIAL and UNKNOWN', () => {
        const result = aggregateBatchVerdicts([
            { wbs: '0301', outcome: 'PASS' },
            { wbs: '0302', outcome: 'PARTIAL' },
            { wbs: '0303', outcome: 'UNKNOWN' },
            { wbs: '0304', outcome: 'FAIL' },
        ]);
        expect(result.verdict).toBe('FAIL');
    });

    test('empty batch → UNKNOWN with zero counts', () => {
        const result = aggregateBatchVerdicts([]);
        expect(result.verdict).toBe('UNKNOWN');
        expect(result.rolledUp).toHaveLength(0);
        expect(result.notStarted).toHaveLength(0);
        expect(result.summary).toBe('0 PASS, 0 PARTIAL, 0 FAIL, 0 NOT-STARTED (excluded)');
    });
});

describe('AC evidence-type vocabulary (task 0398 R6)', () => {
    const answer = (evidenceType: string) =>
        [
            '| Req | Status | Evidence |',
            '|-----|--------|----------|',
            '| R1 | MET | `src/foo.ts:10` |',
            '',
            '| AC | Status | Evidence Type | Evidence |',
            '|----|--------|---------------|----------|',
            `| [doc-only] The contract is written down | MET | ${evidenceType} | \`docs/00_ADR.md:899\` |`,
        ].join('\n');

    test.each(['doc', 'docs', 'documentation', 'static', 'static-ref'])(
        '"%s" normalizes to static-ref instead of dropping the row',
        (evidenceType) => {
            const result = deriveVerdict(answer(evidenceType), true, '- [x] [doc-only] The contract is written down');
            expect(result.acceptanceCriteria).toHaveLength(1);
            expect(result.acceptanceCriteria?.[0]?.evidenceType).toBe('static-ref');
            expect(result.acceptanceCriteria?.[0]?.status).toBe('MET');
        },
    );

    test('compound evidence types parse as the union of their parts (0568 R2)', () => {
        for (const [compound, expected] of [
            ['test + command', 'test'],
            ['command + test', 'test'],
            ['command / static', 'command'],
            ['doc, manual-review', 'static-ref'],
            ['manual-review + llm-judge', 'manual-review'],
        ] as const) {
            const result = deriveVerdict(answer(compound), true);
            expect(result.acceptanceCriteria).toHaveLength(1);
            expect(result.acceptanceCriteria?.[0]?.evidenceType).toBe(expected);
        }
    });

    test('an unknown compound component still drops the row loudly', () => {
        const result = deriveVerdict(answer('bogus + test'), true);
        expect(result.acceptanceCriteria).toHaveLength(0);
        const dropped = result.checks.find((c) => c.name === 'ac-row-dropped');
        expect(dropped).toBeDefined();
        expect(dropped?.status).toBe('fail');
        expect(dropped?.evidence).toContain('bogus + test');
    });

    test('a 10-row answer with compound evidence types parses 10/10', () => {
        const rows = Array.from(
            { length: 10 },
            (_, i) => `| [R2] Row ${i + 1} | MET | test + command | \`src/f${i}.ts:1\` |`,
        );
        const full = [
            '| Req | Status | Evidence |',
            '|-----|--------|----------|',
            '| R1 | MET | `src/foo.ts:10` |',
            '',
            '| AC | Status | Evidence Type | Evidence |',
            '|----|--------|---------------|----------|',
            ...rows,
        ].join('\n');
        const result = deriveVerdict(full, true);
        expect(result.acceptanceCriteria).toHaveLength(10);
        expect(result.checks.find((c) => c.name === 'ac-row-dropped')).toBeUndefined();
    });

    test('an unrecognised evidence type is reported, not silently dropped', () => {
        const result = deriveVerdict(answer('vibes'), true);
        // The row is still omitted (it cannot be typed), but the omission is now visible.
        expect(result.acceptanceCriteria).toHaveLength(0);
        const dropped = result.checks.find((c) => c.name === 'ac-row-dropped');
        expect(dropped).toBeDefined();
        expect(dropped?.status).toBe('fail');
        expect(dropped?.evidence).toContain('The contract is written down');
        expect(dropped?.evidence).toContain('vibes');
        // The diagnostic must teach the vocabulary — that is what cost three regeneration cycles.
        expect(dropped?.evidence).toContain('static-ref');
    });

    test('an unrecognised status is reported too', () => {
        const bad = [
            '| Req | Status | Evidence |',
            '|-----|--------|----------|',
            '| R1 | MET | `src/foo.ts:10` |',
            '',
            '| AC | Status | Evidence Type | Evidence |',
            '|----|--------|---------------|----------|',
            '| Some scenario | PROBABLY | test | `x.test.ts:1` |',
        ].join('\n');
        const dropped = deriveVerdict(bad, true).checks.find((c) => c.name === 'ac-row-dropped');
        expect(dropped?.evidence).toContain('unrecognised status');
        expect(dropped?.evidence).toContain('PROBABLY');
    });

    test('a fully parseable table emits no dropped-row check', () => {
        const result = deriveVerdict(answer('test'), true);
        expect(result.checks.find((c) => c.name === 'ac-row-dropped')).toBeUndefined();
    });

    test('untagged static-ref MET is still demoted to PARTIAL (evidence rule intact)', () => {
        const untagged = answer('doc').replace('[doc-only] The contract', 'The contract');
        const result = deriveVerdict(untagged, true);
        expect(result.acceptanceCriteria?.[0]?.status).toBe('PARTIAL');
    });
});

describe('answer parser fixes (0590)', () => {
    // The documented answer-file schema: Verdict line + per-requirement table,
    // AC table, then the 4-column SECUA Review table directly after (no heading
    // between AC and SECUA in schema — but the SECUA section is introduced by its
    // `### SECUA Review` heading, which must close the AC scanner's table).
    const schemaConformant = [
        'Verdict: PASS',
        '',
        '| Req | Status | Evidence |',
        '|-----|--------|----------|',
        '| R1 | MET | `src/foo.ts:10` |',
        '',
        '| AC | Status | Evidence Type | Evidence |',
        '|----|--------|---------------|----------|',
        '| AC1: verdict derivable | MET | test | `task-verdict.test.ts:1` |',
        '| AC2: traceability mapped | MET | command | `bun test task-verdict.test.ts` |',
        '',
        '### SECUA Review',
        '',
        '| Priority | Dimension | Location | Finding |',
        '|----------|-----------|----------|---------|',
        '| P1 | Correctness | task-verdict.ts:180 | heading swallowed before boundary logic |',
        '| P2 | Correctness | task-verdict.ts:183 | GFM cell escape ignored |',
        '| P3 | Usability | SKILL.md | documented schema unparseable |',
    ].join('\n');

    test('(a) schema-conformant file with SECUA table parses all AC rows and emits no ac-row-dropped', () => {
        const result = deriveVerdict(schemaConformant, true);
        expect(result.acceptanceCriteria).toHaveLength(2);
        expect(result.acceptanceCriteria?.map((row) => row.id)).toEqual([
            'AC1: verdict derivable',
            'AC2: traceability mapped',
        ]);
        expect(result.checks.find((c) => c.name === 'ac-row-dropped')).toBeUndefined();
        // D67 1634 R2: the fixture's P1/P2 SECUA rows are now blocking findings — an all-MET table
        // carrying a blocker can no longer aggregate to PASS.
        expect(result.verdict).toBe('FAIL');
    });

    test('(b) escaped pipe in AC evidence keeps full evidence text and stays out of ac-row-dropped', () => {
        const answer = [
            '| Req | Status | Evidence |',
            '|-----|--------|----------|',
            '| R1 | MET | `src/foo.ts:10` |',
            '',
            '| AC | Status | Evidence Type | Evidence |',
            '|----|--------|---------------|----------|',
            '| AC1 | MET | command | `rg -c "^\\| \\*\\*x"` returns 3 and exits 0 |',
        ].join('\n');
        const result = deriveVerdict(answer, true);
        expect(result.acceptanceCriteria).toHaveLength(1);
        // Only the pipe escape is unescaped; other GFM escapes (\* ) are preserved verbatim.
        expect(result.acceptanceCriteria?.[0]?.evidence).toBe('`rg -c "^| \\*\\*x"` returns 3 and exits 0');
        expect(result.checks.find((c) => c.name === 'ac-row-dropped')).toBeUndefined();
    });

    test('(c) escaped pipe in an early AC column keeps status/evidenceType alignment', () => {
        const answer = [
            '| Req | Status | Evidence |',
            '|-----|--------|----------|',
            '| R1 | MET | `src/foo.ts:10` |',
            '',
            '| AC | Status | Evidence Type | Evidence |',
            '|----|--------|---------------|----------|',
            '| AC1 — pipe \\| in id | MET | command | `x` |',
        ].join('\n');
        const result = deriveVerdict(answer, true);
        expect(result.acceptanceCriteria).toHaveLength(1);
        expect(result.acceptanceCriteria?.[0]?.id).toBe('AC1 — pipe | in id');
        expect(result.acceptanceCriteria?.[0]?.status).toBe('MET');
        expect(result.acceptanceCriteria?.[0]?.evidenceType).toBe('command');
        expect(result.checks.find((c) => c.name === 'ac-row-dropped')).toBeUndefined();
    });

    test('(d) escaped pipe in requirement evidence keeps full evidence text', () => {
        const answer = [
            '| Req | Status | Evidence |',
            '|-----|--------|----------|',
            '| R1 | MET | `rg -c "^\\| \\*\\*x"` returns 3 and exits 0 |',
        ].join('\n');
        const result = deriveVerdict(answer, true);
        expect(result.requirements).toHaveLength(1);
        expect(result.requirements[0]?.evidence).toBe('`rg -c "^| \\*\\*x"` returns 3 and exits 0');
    });

    test('(e) a genuinely malformed row inside the AC table still reports ac-row-dropped', () => {
        const answer = [
            '| Req | Status | Evidence |',
            '|-----|--------|----------|',
            '| R1 | MET | `src/foo.ts:10` |',
            '',
            '| AC | Status | Evidence Type | Evidence |',
            '|----|--------|---------------|----------|',
            '| AC1 | MET | test | `x` |',
            '| AC2 | PROBABLY | test | `y` |',
            '',
            '### SECUA Review',
            '| Priority | Dimension | Location | Finding |',
        ].join('\n');
        const result = deriveVerdict(answer, true);
        expect(result.acceptanceCriteria).toHaveLength(1);
        const dropped = result.checks.find((c) => c.name === 'ac-row-dropped');
        expect(dropped).toBeDefined();
        expect(dropped?.status).toBe('fail');
        expect(dropped?.evidence).toContain('AC2');
        expect(dropped?.evidence).toContain('PROBABLY');
        // The SECUA heading closed the table, so the SECUA header row is not consumed as an AC row.
        expect(dropped?.evidence).not.toContain('Dimension');
    });
});

// ─── 0721: hollow MET evidence cannot pass ─────────────────────────────

describe('hollow MET evidence (0721)', () => {
    test('requirement row with empty evidence cell is retained and derives PARTIAL with a diagnostic', () => {
        const answer = [
            '| Req | Status | Evidence |',
            '|-----|--------|----------|',
            '| R1 | MET |  |',
            '| R2 | MET | `src/bar.ts:20` |',
        ].join('\n');
        const result = deriveVerdict(answer, true);
        expect(result.verdict).toBe('PARTIAL');
        expect(result.requirements).toHaveLength(2);
        expect(result.requirements[0]).toEqual({ id: 'R1', status: 'MET', evidence: '' });
        const hollow = result.checks.find((c) => c.name === 'hollow-met-evidence');
        expect(hollow).toBeDefined();
        expect(hollow?.severity).toBe('major');
        expect(hollow?.evidence).toContain('R1');
        expect(hollow?.evidence).not.toContain('R2');
    });

    test('requirement row with no trailing evidence cell derives PARTIAL too', () => {
        const answer = ['| Req | Status | Evidence |', '|-----|--------|----------|', '| R1 | MET |'].join('\n');
        const result = deriveVerdict(answer, true);
        expect(result.verdict).toBe('PARTIAL');
        expect(result.requirements[0]?.evidence).toBe('');
        expect(result.checks.find((c) => c.name === 'hollow-met-evidence')).toBeDefined();
    });

    test('whitespace-only evidence is hollow', () => {
        const answer = ['| Req | Status | Evidence |', '|-----|--------|----------|', '| R1 | MET |    |'].join('\n');
        const result = deriveVerdict(answer, true);
        expect(result.verdict).toBe('PARTIAL');
        expect(result.requirements[0]?.evidence).toBe('');
    });

    test('AC row reduced to three cells by an empty evidence cell is preserved and cannot pass', () => {
        const answer = [
            '| Req | Status | Evidence |',
            '|-----|--------|----------|',
            '| R1 | MET | `src/foo.ts:10` |',
            '',
            '| AC | Status | Evidence Type | Evidence |',
            '|----|--------|---------------|----------|',
            '| Scenario: CLI emits JSON | MET | test |  |',
        ].join('\n');
        const result = deriveVerdict(answer, true);
        expect(result.verdict).toBe('PARTIAL');
        expect(result.acceptanceCriteria).toHaveLength(1);
        expect(result.acceptanceCriteria?.[0]).toEqual({
            id: 'Scenario: CLI emits JSON',
            status: 'MET',
            evidenceType: 'test',
            evidence: '',
        });
        const hollow = result.checks.find((c) => c.name === 'hollow-met-evidence');
        expect(hollow).toBeDefined();
        expect(hollow?.evidence).toContain('Scenario: CLI emits JSON');
    });

    test('populated rows derive PASS with no hollow diagnostic (control)', () => {
        const result = deriveVerdict(MET_ANSWER, true);
        expect(result.verdict).toBe('PASS');
        expect(result.checks.find((c) => c.name === 'hollow-met-evidence')).toBeUndefined();
    });

    test('non-MET rows keep empty evidence legal (controls)', () => {
        const unmet = ['| Req | Status | Evidence |', '|-----|--------|----------|', '| R1 | UNMET |  |'].join('\n');
        expect(deriveVerdict(unmet, true).verdict).toBe('FAIL');

        // The AC parser (unlike the requirement parser) accepts N/A rows; an N/A row
        // with an empty evidence cell stays non-blocking.
        const na = [
            '| Req | Status | Evidence |',
            '|-----|--------|----------|',
            '| R1 | MET | `src/foo.ts:10` |',
            '',
            '| AC | Status | Evidence Type | Evidence |',
            '|----|--------|---------------|----------|',
            '| AC1 | N/A | n/a |  |',
        ].join('\n');
        const naResult = deriveVerdict(na, true);
        expect(naResult.verdict).toBe('PASS');
        expect(naResult.acceptanceCriteria?.[0]?.status).toBe('N/A');
        expect(naResult.checks.find((c) => c.name === 'hollow-met-evidence')).toBeUndefined();
    });

    test('a foreign three-column table after the AC table is still skipped, not misparsed', () => {
        const answer = [
            '| Req | Status | Evidence |',
            '|-----|--------|----------|',
            '| R1 | MET | `src/foo.ts:10` |',
            '',
            '| AC | Status | Evidence Type | Evidence |',
            '|----|--------|---------------|----------|',
            '| AC1 | MET | test | `a.test.ts:1` |',
            '',
            '| Check | Status | Evidence |',
            '|-------|--------|----------|',
            '| lint | pass | biome clean |',
        ].join('\n');
        const result = deriveVerdict(answer, true);
        expect(result.acceptanceCriteria).toHaveLength(1);
        expect(result.checks.find((c) => c.name === 'ac-row-dropped')).toBeUndefined();
        expect(result.verdict).toBe('PASS');
    });
});

describe('AC exemption tags come only from the task file (P2)', () => {
    const answer = [
        '| Req | Status | Evidence |',
        '|-----|--------|----------|',
        '| R1 | MET | `src/foo.ts:10` |',
        '',
        '| AC | Status | Evidence Type | Evidence |',
        '|----|--------|---------------|----------|',
        '| [docs-only] AC1 — The contract is written down | MET | static-ref | `docs/00_ADR.md:899` |',
    ].join('\n');

    test('a tag in the task file exempts the AC from executable evidence', () => {
        for (const taskAc of [
            '- [x] AC1 — [docs-only] The contract is written down',
            '1. Scenario: [advisory] The contract is written down',
        ]) {
            const result = deriveVerdict(answer, true, taskAc);
            expect(result.acceptanceCriteria?.[0]?.status).toBe('MET');
            expect(result.verdict).toBe('PASS');
            expect(result.checks.find((c) => c.name === 'ac-exemption-not-in-task')).toBeUndefined();
        }
    });

    test('a tag only in the verdict does not exempt; the AC needs real evidence', () => {
        for (const taskAc of ['- [x] AC1 — The contract is written down', '']) {
            const result = deriveVerdict(answer, true, taskAc);
            expect(result.acceptanceCriteria?.[0]?.status).toBe('PARTIAL');
            expect(result.verdict).toBe('PARTIAL');
            const flag = result.checks.find((c) => c.name === 'ac-exemption-not-in-task');
            expect(flag?.severity).toBe('advisory');
            expect(flag?.evidence).toContain('[docs-only] AC1');
            expect(result.checks.find((c) => c.name === 'evidence-rule-failed')?.status).toBe('fail');
        }
    });

    test('taskAcExemptions keys only tagged task items', () => {
        expect([...taskAcExemptions('- [ ] [doc-only] Foo bar\n- [ ] Baz\n- [non-core]\n')]).toEqual(['foo bar']);
    });

    test('a bare canonical AC id row is exempt when the task AC item is tagged', () => {
        const canonicalAnswer = [
            '| Req | Status | Evidence |',
            '|-----|--------|----------|',
            '| R1 | MET | `src/foo.ts:10` |',
            '',
            '| AC | Status | Evidence Type | Evidence |',
            '|----|--------|---------------|----------|',
            '| AC1 | MET | static-ref | `docs/00_ADR.md:899` |',
        ].join('\n');
        for (const taskAc of [
            '- [x] AC1 — [doc-only] The contract is written down',
            'Scenario: AC1 — The contract is written down (req: R1) [doc-only]',
        ]) {
            const result = deriveVerdict(canonicalAnswer, true, taskAc);
            expect(result.acceptanceCriteria?.[0]?.status).toBe('MET');
            expect(result.verdict).toBe('PASS');
            expect(result.checks.find((c) => c.name === 'ac-exemption-not-in-task')).toBeUndefined();
        }
        const untagged = deriveVerdict(canonicalAnswer, true, '- [x] AC1 — The contract is written down');
        expect(untagged.acceptanceCriteria?.[0]?.status).toBe('PARTIAL');
        expect(untagged.verdict).toBe('PARTIAL');
    });
});
