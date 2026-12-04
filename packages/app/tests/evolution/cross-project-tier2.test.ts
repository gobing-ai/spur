import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EvolutionCrossProjectIngestActionRunner } from '../../src/workflow/actions/evolution';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

afterEach(() => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop();
        if (dir) rmSync(dir, { recursive: true, force: true });
    }
});

describe('cross-project ingest gate (1499 AC6)', () => {
    test('AC6: cross-project-ingest skips when crossProject is false or outside @gobing-ai/spur', async () => {
        const downstreamRoot = makeTempDir('downstream-repo-');
        writeFileSync(join(downstreamRoot, 'package.json'), JSON.stringify({ name: 'other-project' }));

        const disabledRunner = new EvolutionCrossProjectIngestActionRunner({
            crossProjectEnabled: () => false,
            repoRoot: downstreamRoot,
            ingestCrossProject: async () => {
                throw new Error('must not run when disabled');
            },
        });
        expect(await disabledRunner.execute()).toMatchObject({
            ok: true,
            data: { ingested: 0, skipped: 'cross-project-disabled' },
        });

        const downstreamRunner = new EvolutionCrossProjectIngestActionRunner({
            crossProjectEnabled: () => true,
            repoRoot: downstreamRoot,
            ingestCrossProject: async () => {
                throw new Error('must not run outside @gobing-ai/spur');
            },
        });
        expect(await downstreamRunner.execute()).toMatchObject({
            ok: true,
            data: { ingested: 0, skipped: 'not-source-repo' },
        });

        const sourceRoot = makeTempDir('source-repo-');
        mkdirSync(sourceRoot, { recursive: true });
        writeFileSync(join(sourceRoot, 'package.json'), JSON.stringify({ name: '@gobing-ai/spur' }));
        const sourceRunner = new EvolutionCrossProjectIngestActionRunner({
            crossProjectEnabled: () => true,
            repoRoot: sourceRoot,
            ingestCrossProject: async () => ({ ingested: 2 }),
        });
        expect(await sourceRunner.execute()).toMatchObject({
            ok: true,
            data: { ingested: 2 },
        });
    });
});
