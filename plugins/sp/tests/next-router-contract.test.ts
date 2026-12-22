import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const skill = readFileSync(join(root, 'skills', 'next-router', 'SKILL.md'), 'utf8');
const table = readFileSync(join(root, 'skills', 'next-router', 'references', 'routing-table.md'), 'utf8');

test('next-router uses task preflight as its deterministic admission source', () => {
    expect(skill).toContain('spur task preflight <wbs> --operation <refine|run|verify> --json');
    expect(skill).toContain('batch TABLE-A launch admission');
    expect(skill).toContain('Do not reconstruct a second readiness predicate');
    expect(skill).toMatch(/preflight\s+payload\s+are part of the plan block/);
    expect(table).toContain('admission: for a lifecycle hop');
    expect(table).toContain('the no-operation form is reserved for TABLE-A batch launch admission');
});

test('feature routing freezes candidates before WBS selection', () => {
    expect(skill).toMatch(/resolve\s+the full candidate set once/);
    expect(skill).toContain('stable WBS sort');
    expect(table).toContain('| B3 |');
});
