import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const command = readFileSync(join(import.meta.dir, '..', 'commands', 'dev-feature-change.md'), 'utf8');

test('feature change requires one ordered plan and rejects stale input before apply', () => {
    expect(command).toContain('The dry-run report is the only apply plan');
    expect(command).toMatch(/including its\s+`sourceDigest`/);
    expect(command).toContain('--expected-digest <sourceDigest>');
    expect(command).toMatch(/repeat the\s+same ordered dry-run/);
    expect(command).toContain('STALE_PLAN');
    expect(command).toMatch(/Never apply a subset of a\s+stale\s+plan/);
});

test('feature change keeps the existing CLI-owned mutation boundary', () => {
    expect(command).toContain(
        'spur feature move <old_id> --parent <new_parent> --expected-digest <currentSourceDigest> --json',
    );
    expect(command).toContain('spur feature refresh --all --json');
    expect(command).toContain('spur feature check --json');
    expect(command).toContain('Forbidden: raw Write/Edit');
});
