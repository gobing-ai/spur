import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const pluginRoot = join(import.meta.dir, '..');
const command = readFileSync(join(pluginRoot, 'commands/dev-simplify.md'), 'utf8');
const coordinator = readFileSync(join(pluginRoot, 'skills/code-refactoring/SKILL.md'), 'utf8');

test('simplification uses the existing sealed refactoring workflow and keeps its strict intent', () => {
    expect(command).toContain('Skill(skill="sp:code-refactoring"');
    expect(command).toContain('--fix all');
    expect(command).toContain('recent → omitted scope');
    expect(command).toContain('all → `.`');
    expect(command).toContain('preserve behavior exactly');
    expect(command).toContain('refactor-pipeline.yaml');
    expect(coordinator).toContain('fix_eligibility: suggest');
    expect(coordinator).toContain('fix_eligibility: confirm');
});
