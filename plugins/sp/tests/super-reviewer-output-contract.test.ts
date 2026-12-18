import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REVIEWER = readFileSync(join(import.meta.dir, '../agents/super-reviewer.md'), 'utf8');
const VERDICT_SCHEMA = readFileSync(
    join(import.meta.dir, '../skills/code-verification/references/verdict-schema.md'),
    'utf8',
);

// Task 1122 R4/AC4: the reviewer Output Format states the pipeline cost of an open finding at the
// same moment the Disposition cell is chosen — open P1-P3 findings block done, a fix invalidates
// the certified digest and re-runs gate → review, and only P4 rows plus DEFER-ed P3
// rows are wrap residuals.
describe('super-reviewer Output Format contract (task 1122 R4)', () => {
    test('the disposition guidance states the re-certification cost of an open finding', () => {
        expect(REVIEWER).toContain('1122');
        expect(REVIEWER).toContain('open P1-P3');
        expect(REVIEWER).toContain('gate → review');
        expect(REVIEWER).toContain('wrap');
    });
});

// The citation contract (2026-10-12): a review finding that asserts an external API/library claim
// carries its citation in the same cell — owned by verdict-schema.md (nothing machine-checks it since
// the slim-harness refactor) and enforced here in SECUA review. Pinned so the review path cannot silently lose the claim contract.
describe('super-reviewer citation contract', () => {
    test('the Output Format requires a same-cell citation for external claims', () => {
        expect(REVIEWER).toContain('Source citations for external claims');
        expect(REVIEWER).toContain('SAME cell');
        expect(REVIEWER).toContain('does not stand in for it');
        expect(REVIEWER).toContain('name it\nas an explicit gap');
    });
});

// 1619 R2: the reviewer Output Format and the owning verdict schema distinguish the typed
// blocker (rejected cert, no validatedReview) from the Markdown downgrade, and name actual
// evidence repair rather than relabeling a source anchor.
describe('reviewer AC evidence contract (task 1619 R2)', () => {
    test('the Output Format distinguishes typed rejection from Markdown downgrade', () => {
        expect(REVIEWER).toContain('ac-evidence-type');
        expect(REVIEWER).toContain('typed-review-rejected');
        expect(REVIEWER).toContain('evidence-rule-failed');
        expect(REVIEWER).toContain('never by relabeling a source anchor');
    });

    test('verdict-schema.md carries the same rejection code and repair guidance', () => {
        expect(VERDICT_SCHEMA).toContain('ac-evidence-type:<canonical-id>:expected test or command');
        expect(VERDICT_SCHEMA).toContain('typed-review-rejected');
        expect(VERDICT_SCHEMA).toContain('relabeling a source anchor as `command` is rejected');
    });
});
