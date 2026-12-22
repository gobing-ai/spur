import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const command = readFileSync(join(root, 'commands', 'dev-review.md'), 'utf8');
const verification = readFileSync(join(root, 'skills', 'code-verification', 'SKILL.md'), 'utf8');

test('standalone review freezes scope and persists a revision-bound manifest', () => {
    expect(command).toContain('config/workflows/standalone-review.yaml');
    expect(command).toContain('.spur/run/reviews/<runId>.json');
    expect(command).toContain('schemaVersion: "review-manifest/v1"');
    expect(command).toContain('normalized selector');
    expect(command).toContain('source revision');
    expect(command).toContain('records `stale`');
});

test('review fragments remain report-only while the coordinator owns durable evidence', () => {
    expect(verification).toContain('review-manifest/v1');
    expect(verification).toContain('fragment itself remains report-only');
    expect(command).toContain('missing, malformed, or stale manifest');
});
