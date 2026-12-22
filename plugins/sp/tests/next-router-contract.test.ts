import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const skill = readFileSync(join(root, 'skills', 'next-router', 'SKILL.md'), 'utf8');
const table = readFileSync(join(root, 'skills', 'next-router', 'references', 'routing-table.md'), 'utf8');

test('next-router uses task preflight as its deterministic admission source', () => {
    expect(skill).toContain('spur task preflight <target> --next --json');
    expect(skill).toContain('selectionDigest');
    expect(skill).toMatch(/Do not reconstruct\s+the primary route or frontier/);
    expect(skill).toContain('spur task preflight <wbs> --operation <refine|run|verify> --json');
    expect(table).toContain('spur task preflight <target> --next --json');
});

test('feature routing freezes candidates before WBS selection', () => {
    expect(skill).toContain('recheck the selectionDigest');
    expect(skill).toContain('frozen frontier');
    expect(table).toContain('| B3 |');
});
