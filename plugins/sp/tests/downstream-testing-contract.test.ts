import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const references = join(import.meta.dir, '../skills/code-testing/references');
const workflow = readFileSync(join(references, 'unit-testing.md'), 'utf8');

test('downstream stack detection loads installed adapters without authoring plugin files', () => {
    for (const [manifest, adapter] of [
        ['bun.lock', 'bun-ts.md'],
        ['pyproject.toml', 'python.md'],
        ['go.mod', 'go.md'],
        ['Cargo.toml', 'rust.md'],
        ['pom.xml', 'java.md'],
        ['build.gradle', 'java.md'],
    ] as const) {
        const row = workflow.split('\n').find((line) => line.startsWith('|') && line.includes(manifest));
        expect(row).toContain(`stacks/${adapter}`);
        expect(existsSync(join(references, 'stacks', adapter))).toBe(true);
    }
    expect(workflow).not.toContain('author a new adapter');
    expect(workflow).toContain('report unavailable coverage');
});
