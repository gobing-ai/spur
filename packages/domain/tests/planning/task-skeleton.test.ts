import { describe, expect, test } from 'bun:test';
import { MarkdownDocument } from '../../src/planning/markdown-document';
import { TASK_STATUSES } from '../../src/planning/schema';
import {
    buildTaskSkeleton,
    extractTemplateBodies,
    renderTaskTemplate,
    SECTION_GUIDANCE,
    sectionMatrixSchema,
    serializeTaskFrontmatter,
} from '../../src/planning/task-skeleton';

describe('buildTaskSkeleton', () => {
    const base = {
        wbs: '0099',
        title: 'Sample',
        frontmatter: 'schema_version: 1\nname: "Sample"\nstatus: todo',
    };

    test('emits sections in canonical order regardless of input order', () => {
        // WHY: the canonical vocabulary (DD-08) defines a fixed reading order so
        // every task file looks the same; the producer must not leak caller order.
        const out = buildTaskSkeleton({
            ...base,
            sections: ['Plan', 'Background', 'Design', 'Acceptance Criteria'],
        });
        const order = ['Background', 'Acceptance Criteria', 'Design', 'Plan'].map((s) => out.indexOf(`### ${s}`));
        expect(order).toEqual([...order].sort((a, b) => a - b));
        expect(order.every((i) => i >= 0)).toBe(true);
    });

    test('renders a provided body and omits the guidance comment for that section', () => {
        // WHY: a pre-filled section (e.g. feature-derived Background) must show the
        // real content, never the placeholder guidance.
        const out = buildTaskSkeleton({
            ...base,
            sections: ['Background'],
            bodies: { Background: 'Real background.' },
        });
        expect(out).toContain('### Background\n\nReal background.');
        expect(out).not.toContain(SECTION_GUIDANCE.Background);
    });

    test('renders a guidance comment for an empty section', () => {
        // WHY: an unfilled section guides the author (the comment is invisible in a
        // viewer and ignored by the validators) instead of shipping a blank heading.
        const out = buildTaskSkeleton({ ...base, sections: ['Design'] });
        expect(out).toContain(`### Design\n\n<!-- ${SECTION_GUIDANCE.Design} -->`);
    });

    test('never emits a guidance comment for History', () => {
        // WHY: History is the machine-appended transition log; a guidance comment
        // there would be parsed/echoed by history tooling.
        const out = buildTaskSkeleton({ ...base, sections: ['History'] });
        expect(out).toContain('### History');
        expect(out).not.toContain('<!-- Auto-appended');
    });

    test('ignores unknown section names (closed-world DD-08)', () => {
        const out = buildTaskSkeleton({ ...base, sections: ['Background', 'NotASection'] });
        expect(out).not.toContain('### NotASection');
        expect(out).toContain('### Background');
    });

    test('de-duplicates repeated sections', () => {
        const out = buildTaskSkeleton({ ...base, sections: ['Background', 'Background'] });
        expect(out.match(/### Background/g)).toHaveLength(1);
    });

    test('guidance can be disabled', () => {
        const out = buildTaskSkeleton({ ...base, sections: ['Design'], guidance: false });
        expect(out).toContain('### Design');
        expect(out).not.toContain(SECTION_GUIDANCE.Design);
    });
});

describe('extractTemplateBodies', () => {
    test('extracts non-empty canonical section bodies, dropping the Background placeholder', () => {
        // WHY: per-variant boilerplate (e.g. a review P1–P4 table) lives in the
        // template files as DATA; the producer seeds it without hardcoding.
        const template = [
            '---',
            'schema_version: 1',
            '---',
            '',
            '## {{ WBS }}. {{ NAME }}',
            '',
            '### Background',
            '',
            '{{ BACKGROUND }}',
            '',
            '### Review',
            '',
            '| Severity | File |',
            '| -------- | ---- |',
            '| P1       |      |',
            '',
            '### History',
        ].join('\n');
        const bodies = extractTemplateBodies(template);
        // Background was only the placeholder → dropped.
        expect(bodies.Background).toBeUndefined();
        // Review carries the real table.
        expect(bodies.Review).toContain('| P1');
        // Empty History → not included.
        expect(bodies.History).toBeUndefined();
    });

    test('R1: strips HTML authoring comments so comment-only sections become bare', () => {
        const template = [
            '---',
            'schema_version: 1',
            '---',
            '',
            '## {{ WBS }}. {{ NAME }}',
            '',
            '### Background',
            '',
            '{{ BACKGROUND }}',
            '',
            '### Requirements',
            '',
            '<!-- One R-item per line -->',
            '',
            '### Review',
            '',
            '| Severity | File |',
            '| -------- | ---- |',
            '| P1       |      |',
        ].join('\n');
        const bodies = extractTemplateBodies(template);
        expect(bodies.Requirements).toBeUndefined();
        expect(bodies.Background).toBeUndefined();
        expect(bodies.Review).toContain('| P1');
    });

    test('R1: keeps literal scaffold next to a stripped comment (review template shape)', () => {
        const template = [
            '---',
            'schema_version: 1',
            '---',
            '',
            '## {{ WBS }}. {{ NAME }}',
            '',
            '### Background',
            '',
            '{{ BACKGROUND }}',
            '',
            '<!-- inline authoring note -->',
            '',
            '#### Review Findings',
            '',
            '| Severity | File |',
            '| -------- | ---- |',
            '| P1       |      |',
        ].join('\n');
        const bodies = extractTemplateBodies(template);
        expect(bodies.Background).toContain('#### Review Findings');
        expect(bodies.Background).toContain('| P1');
        expect(bodies.Background).not.toContain('<!--');
        expect(bodies.Background).not.toContain('{{');
    });
});

describe('sectionMatrixSchema', () => {
    test('accepts a valid matrix', () => {
        const ok = sectionMatrixSchema.safeParse({
            variants: { standard: { backlog: { required: ['Background'], forbidden: ['Solution'] } } },
        });
        expect(ok.success).toBe(true);
    });

    test('rejects a typo in a section name (the human-error guard)', () => {
        // WHY: an unvalidated typo'd section becomes a silently-dead rule.
        const bad = sectionMatrixSchema.safeParse({
            variants: { standard: { backlog: { required: ['Backgrund'] } } },
        });
        expect(bad.success).toBe(false);
    });

    test('rejects an unknown status key', () => {
        const bad = sectionMatrixSchema.safeParse({
            variants: { standard: { someday: { required: ['Background'] } } },
        });
        expect(bad.success).toBe(false);
    });

    test('accepts every canonical task status as a variant key, including deprecated (ADR-137)', () => {
        // WHY: the status keys must track TASK_STATUSES; a second hand-kept list drifted once.
        for (const status of TASK_STATUSES) {
            const ok = sectionMatrixSchema.safeParse({
                variants: { standard: { [status]: { required: ['Background'] } } },
            });
            expect(ok.success, status).toBe(true);
        }
    });
});

describe('renderTaskTemplate', () => {
    test('replaces all standard placeholders', () => {
        const template = '# {{ NAME }}\n\nWBS: {{ WBS }}\n\n{{ BACKGROUND }}\n\nCreated: {{ CREATED_AT }}';
        const result = renderTaskTemplate(template, {
            NAME: 'My Task',
            WBS: '0099',
            BACKGROUND: 'Some background text.',
            CREATED_AT: '2026-07-05T00:00:00Z',
        });
        expect(result).toContain('# My Task');
        expect(result).toContain('WBS: 0099');
        expect(result).toContain('Some background text.');
        expect(result).toContain('Created: 2026-07-05T00:00:00Z');
        expect(result).not.toContain('{{');
    });

    test('replaces optional FEATURE_ID when provided', () => {
        const result = renderTaskTemplate('Feature: {{ FEATURE_ID }}', {
            NAME: 'T',
            WBS: '01',
            BACKGROUND: 'bg',
            CREATED_AT: 'now',
            FEATURE_ID: 'F12',
        });
        expect(result).toBe('Feature: F12');
    });

    test('cleans unmatched placeholders', () => {
        const result = renderTaskTemplate('{{ NAME }} says {{ UNKNOWN }}', {
            NAME: 'Alice',
            WBS: '01',
            BACKGROUND: 'bg',
            CREATED_AT: 'now',
        });
        expect(result).toBe('Alice says ');
    });

    test('handles placeholders with spaces inside braces', () => {
        const result = renderTaskTemplate('{{  NAME  }}', {
            NAME: 'Bob',
            WBS: '01',
            BACKGROUND: 'bg',
            CREATED_AT: 'now',
        });
        expect(result).toBe('Bob');
    });

    test('keeps $-sequences in values literal (user text is not a replacement pattern)', () => {
        // `$&` re-inserts the match and `$1` names a capture group in a string
        // replacement — a title like "Fix $& handling" must survive verbatim.
        const result = renderTaskTemplate('# {{ NAME }}\n{{ BACKGROUND }}', {
            NAME: 'Fix $& handling',
            WBS: '01',
            BACKGROUND: "Costs $1 and $' per run",
            CREATED_AT: 'now',
        });
        expect(result).toContain('# Fix $& handling');
        expect(result).toContain("Costs $1 and $' per run");
    });
});

describe('serializeTaskFrontmatter (F21 0787 R4)', () => {
    const roundTrip = (data: Record<string, unknown>) =>
        MarkdownDocument.parse(`---\n${serializeTaskFrontmatter(data)}---\n`, 'task').frontmatterData;

    test('round-trips values the old hand-interpolation corrupted', () => {
        // WHY: creation used to emit `name: "${title}"` directly; a title with a
        // quote, backslash, or colon broke the YAML (or the value). Serialization
        // shares the read-side yaml emitter/parser, so tricky values survive.
        const data = {
            schema_version: 1,
            name: 'He said "hi"',
            other: 'C:\\temp',
            third: 'a: b',
            uni: '日本語',
            nl: 'line1\nline2',
            tags: ['rd3-migration', 'f21'],
        };
        expect(roundTrip(data)).toEqual(data);
    });

    test('never wraps long scalar values (lineWidth: 0) so the read side sees one line', () => {
        const long = 'a very long title that would otherwise be folded by the yaml emitter at its default width';
        const raw = serializeTaskFrontmatter({ name: long });
        expect(raw).not.toMatch(/-\s*$/m); // no folded continuation lines
        expect(roundTrip({ name: long })?.name).toBe(long);
    });
});
