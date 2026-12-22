import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const command = readFileSync(join(import.meta.dir, '..', 'commands', 'dev-feature-change.md'), 'utf8');

test('feature change requires one ordered plan and rejects stale input before apply', () => {
    expect(command).toContain('The dry-run report is the only apply plan');
    expect(command).toContain('`sourceDigest`, `planDigest`');
    expect(command).toContain('spur feature move --plan <plan-file> --dry-run --json');
    expect(command).toContain('--expected-digest <planDigest>');
    expect(command).toContain('STALE_PLAN');
    expect(command).toContain('before writing any row');
    expect(command).toContain('Never predict new IDs in the model session');
});

test('feature change keeps the existing CLI-owned mutation boundary', () => {
    expect(command).toContain('spur feature move --plan <plan-file> --expected-digest <planDigest> --json');
    expect(command).toContain('spur feature refresh --all --json');
    expect(command).toContain('spur feature check --json');
    expect(command).toContain('Forbidden: raw Write/Edit');
});
