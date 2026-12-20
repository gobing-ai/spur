import { describe, expect, test } from 'bun:test';
import {
    detectPipelineDriving,
    evaluateDogfoodGate,
    isUnclassifiedMutation,
    normalizeOuterDogfoodArgv,
    parseDogfoodOuterArgs,
    UNCLASSIFIED_MUTATION_REFUSE_MESSAGE,
} from '../../../src/services/dogfood';

/**
 * 1639 R1 — residual mutation modes / installed aliases confirmed by the 1638 baseline, plus the
 * conservative unclassified-shell acknowledgement and outer-argv normalization. The 1655
 * diagnostics and report-only negatives stay pinned by pipeline-detect.test.ts.
 */
describe('1639 R1 — residual mutation modes and aliases', () => {
    test.each([
        ['/sp:dev-unit 1699', 'dev-unit'],
        ['/sp:dev-simplify', 'dev-simplify'],
        ['/sp:dev-debug', 'dev-debug'],
        ['/sp:dev-gtd --all', 'dev-gtd --all'],
        ['/sp:dev-gtd', 'dev-gtd'],
        ['/sp:dev-feature-change --apply', 'feature-change --apply'],
        ['/sp:dev-gitmsg --commit', 'gitmsg --commit'],
        ['/sp:dev-gitmsg --squash', 'gitmsg --squash'],
        ['/sp:dev-pr-review fix', 'pr-review fix'],
        ['$sp-dev-unit 1699', 'installed unit alias'],
    ])('requires explicit acknowledgement for %s', (testee) => {
        const rejected = evaluateDogfoodGate(testee);
        expect(rejected.mutatingFix).toBe(true);
        expect(rejected.refuse).toBe(true);
        expect(rejected.exitCode).toBe(2);
        expect(rejected.message).toContain('the testee still mutates');
        const acked = evaluateDogfoodGate(testee, { maxRetryPresent: true });
        expect(acked.exitCode).toBe(0);
        expect(acked.refuse).toBe(false);
        expect(acked.advisory).toBe(true);
    });

    test.each([
        ['/sp:dev-feature-change', 'feature-change dry-run'],
        ['/sp:dev-gitmsg', 'gitmsg message only'],
        ['/sp:dev-pr-review --json', 'pr-review read-only'],
        ['/sp:dev-unit-helper', 'near-match identifier'],
        ['dev-fixall-helper', 'near-match legacy negative'],
        ['spur task show 1633', 'read-only spur form'],
    ])('keeps read-only / near-match negative %s', (testee) => {
        const admitted = evaluateDogfoodGate(testee);
        expect(admitted.mutatingFix).toBe(false);
        expect(admitted.exitCode).toBe(0);
    });

    test.each([
        ['$sp-dev-run 1633', 'installed run alias'],
        ['$sp-dev-runall --feature M1', 'installed runall alias'],
        ['$sp-dev-verify --all', 'installed verify batch alias'],
    ])('detects pipeline-driving installed alias %s', (testee) => {
        expect(detectPipelineDriving(testee)).toBe(true);
        const rejected = evaluateDogfoodGate(testee);
        expect(rejected.pipelineDriving).toBe(true);
        expect(rejected.exitCode).toBe(2);
        expect(rejected.message).toContain('pipeline-driving testee detected');
        expect(evaluateDogfoodGate(testee, { maxRetryPresent: true }).exitCode).toBe(0);
    });

    test('/sp:dev-verify --all is refused via the batch-scope matcher (baseline correction pinned)', () => {
        const rejected = evaluateDogfoodGate('/sp:dev-verify --all');
        expect(rejected.pipelineDriving).toBe(true);
        expect(rejected.exitCode).toBe(2);
    });
});

describe('1639 R1 — unclassified shell acknowledgement', () => {
    test('arbitrary shell invocation requires explicit policy', () => {
        const testee = "sh -c 'rm -f src/x.ts'";
        expect(isUnclassifiedMutation(testee)).toBe(true);
        const rejected = evaluateDogfoodGate(testee);
        expect(rejected.unclassifiedMutation).toBe(true);
        expect(rejected.refuse).toBe(true);
        expect(rejected.exitCode).toBe(2);
        expect(rejected.message).toBe(UNCLASSIFIED_MUTATION_REFUSE_MESSAGE);
        const acked = evaluateDogfoodGate(testee, { maxRetryPresent: true });
        expect(acked.exitCode).toBe(0);
        expect(acked.refuse).toBe(false);
        expect(acked.unclassifiedMutation).toBe(true);
    });

    test('read-only markers and known benign forms stay unclassified=false', () => {
        expect(isUnclassifiedMutation('bun test --version')).toBe(false);
        expect(isUnclassifiedMutation('sh -c "echo hi" --dry-run')).toBe(false);
        expect(isUnclassifiedMutation('spur task show 1633')).toBe(false);
        expect(isUnclassifiedMutation('true')).toBe(false);
        expect(isUnclassifiedMutation('/sp:dev-verify 1633 --agent auto')).toBe(false);
    });

    test('classified testees keep their legacy precedence even when shell-shaped', () => {
        const refused = evaluateDogfoodGate('bun run scripts/mutate.ts');
        expect(refused.pipelineDriving).toBe(true);
        expect(refused.message).toContain('pipeline-driving testee detected');
    });
});

describe('1639 R1 — outer argv normalization', () => {
    test('single-dash outer aliases normalize; quoted inner argv is preserved verbatim', () => {
        const argv = ['-max-retry', '3', '--agent', 'codex', '"/sp:dev-run 1 --max-retry 9"'];
        const normalized = normalizeOuterDogfoodArgv(argv);
        expect(normalized[0]).toBe('--max-retry');
        expect(normalized[2]).toBe('--agent');
        expect(normalized[4]).toBe(argv[4]);
        const parsed = parseDogfoodOuterArgs(argv);
        expect(parsed.testee).toBe('"/sp:dev-run 1 --max-retry 9"');
        expect(parsed.maxRetry).toBe(3);
        expect(parsed.maxRetryPresent).toBe(true);
        expect(parsed.agent).toBe('codex');
    });

    test('an inner --max-retry never satisfies the outer gate', () => {
        const parsed = parseDogfoodOuterArgs(['/sp:dev-run 1 --max-retry 2']);
        expect(parsed.maxRetry).toBeNull();
        expect(parsed.maxRetryPresent).toBe(false);
        expect(parsed.error).toBeNull();
    });

    test('non-integer retry and missing testee are input errors', () => {
        expect(parseDogfoodOuterArgs(['--max-retry', '-1', 'x']).error).toContain('non-negative integer');
        expect(parseDogfoodOuterArgs(['--agent', 'codex']).error).toBe('missing testee invocation');
        expect(parseDogfoodOuterArgs(['--max-retry=0', '/sp:dev-verify 1']).maxRetry).toBe(0);
    });
});
