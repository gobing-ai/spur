import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import {
    readStageHandoff,
    SPUR_STAGE_HANDOFF_SCHEMA_ID,
    stageHandoffPath,
    writeStageHandoff,
} from '../../src/workflow/stage-handoff';

/** G82 1549 R1: the typed stage handoff a settled `agent.run` stage leaves behind. */

describe('stage handoff artifact', () => {
    test('writes and reads back one settled stage under <runDir>/<runId>/handoffs/', async () => {
        const root = mkdtempSync(join(tmpdir(), 'stage-handoff-'));
        try {
            const fs = createNodeFileSystem(root);
            const runDir = join(root, '.spur/run');
            const path = await writeStageHandoff(fs, runDir, {
                runId: 'run-1',
                wbs: '1549',
                state: 'implement',
                outcome: 'done',
                filesChanged: ['packages/app/src/workflow/stage-handoff.ts'],
                summary: 'stage implement completed',
                openQuestions: [],
            });
            expect(path).toBe(stageHandoffPath(runDir, 'run-1', 'implement'));
            const read = await readStageHandoff(fs, runDir, 'run-1', 'implement');
            expect(read).toMatchObject({
                schema: SPUR_STAGE_HANDOFF_SCHEMA_ID,
                runId: 'run-1',
                wbs: '1549',
                state: 'implement',
                outcome: 'done',
                filesChanged: ['packages/app/src/workflow/stage-handoff.ts'],
            });
            expect(read?.at).toBeTruthy();
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('a missing artifact reads as null, and an invalid one is never written', async () => {
        const root = mkdtempSync(join(tmpdir(), 'stage-handoff-'));
        try {
            const fs = createNodeFileSystem(root);
            const runDir = join(root, '.spur/run');
            expect(await readStageHandoff(fs, runDir, 'run-x', 'gate')).toBeNull();
            // An empty state id fails the schema, so nothing lands (evidence, never a failure).
            const written = await writeStageHandoff(fs, runDir, {
                runId: 'run-x',
                state: '',
                outcome: 'done',
                filesChanged: [],
                summary: '',
                openQuestions: [],
            });
            expect(written).toBeNull();
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
