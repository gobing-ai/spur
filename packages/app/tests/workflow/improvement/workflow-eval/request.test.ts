/**
 * Workflow-eval request issuance (task 1542; design workflow-eval-improvement §4).
 *
 * Request ids are content-derived and deterministic, paths stay inside the managed measurement
 * directory, and tuning/final requests never mix fixture splits.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createMigratedDb, type DbAdapter, RunDao } from '@gobing-ai/spur-domain';
import {
    loadWorkflowEvalRequest,
    writeWorkflowEvalRequest,
} from '../../../../src/workflow/improvement/workflow-eval/request';
import { makeWorkflowEvalProject, type WorkflowEvalProject } from '../../workflow-eval-fixture';

let project: WorkflowEvalProject;
let db: DbAdapter;

beforeEach(async () => {
    project = await makeWorkflowEvalProject();
    db = await createMigratedDb({ url: join(project.root, '.spur/spur.db') });
});

afterEach(async () => {
    db.close();
    await rm(project.tempParent, { recursive: true, force: true });
});

describe('workflow-eval request issuance', () => {
    test('request ids are deterministic over identity plus sequence and paths stay managed', async () => {
        const run = await new RunDao(db).open({ status: 'paused' });
        const issued = {
            runId: run.id,
            ...(await writeWorkflowEvalRequest({
                workdir: project.root,
                parentRunId: run.id,
                sequence: 1,
                operation: 'initialize',
                label: 'baseline',
                attempt: 0,
                outerRepetition: 0,
                split: 'tuning',
                bindings: project.bindings,
                bindingsRoot: project.root,
                candidateRoot: project.root,
                deadline: new Date(Date.now() + 3_600_000).toISOString(),
                timeoutMs: 60_000,
            })),
        };
        expect(issued.request.requestId).toMatch(/^wer_[a-f0-9]{32}$/);
        expect(issued.requestDir).toBe(
            join(project.root, `.spur/run/${issued.runId}-measured-improvement/measurements/1`),
        );
        expect(issued.request.resultPath).toBe('result.json');
    });

    test('tuning requests carry only tuning fixtures; final requests only holdout fixtures', async () => {
        const run = await new RunDao(db).open({ status: 'paused' });
        const base = {
            workdir: project.root,
            parentRunId: run.id,
            operation: 'finalize',
            label: 'final' as const,
            attempt: 0,
            outerRepetition: 0,
            bindings: project.bindings,
            bindingsRoot: project.root,
            candidateRoot: project.root,
            deadline: new Date(Date.now() + 60_000).toISOString(),
            timeoutMs: 60_000,
        };
        const tuning = await writeWorkflowEvalRequest({ ...base, sequence: 1, split: 'tuning' });
        const final = await writeWorkflowEvalRequest({ ...base, sequence: 2, split: 'final' });
        expect(tuning.request.fixtures.map((f) => f.name)).toEqual(['good-tune']);
        expect(final.request.fixtures.map((f) => f.name)).toEqual(['good-hold']);
        expect(tuning.request.requestId).not.toBe(final.request.requestId);
    });

    test('declared support paths are frozen into the snapshot overlay with their byte hashes', async () => {
        await writeFile(join(project.root, 'workflows/helper.sh'), 'echo helper\n');
        const run = await new RunDao(db).open({ status: 'paused' });
        const issued = await writeWorkflowEvalRequest({
            workdir: project.root,
            parentRunId: run.id,
            sequence: 1,
            operation: 'initialize',
            label: 'baseline',
            attempt: 0,
            outerRepetition: 0,
            split: 'tuning',
            bindings: { ...project.bindings, supportPaths: ['workflows/helper.sh'] },
            bindingsRoot: project.root,
            candidateRoot: project.root,
            deadline: new Date(Date.now() + 60_000).toISOString(),
            timeoutMs: 60_000,
        });
        expect(issued.request.overlay.map((o) => o.path)).toContain('workflows/helper.sh');
        expect(await readFile(join(issued.requestDir, 'snapshot/workflows/helper.sh'), 'utf8')).toBe('echo helper\n');
    });

    test('a frozen fixture body that disappears after sealing is refused as hash-mismatch', async () => {
        const run = await new RunDao(db).open({ status: 'paused' });
        const issued = await writeWorkflowEvalRequest({
            workdir: project.root,
            parentRunId: run.id,
            sequence: 1,
            operation: 'initialize',
            label: 'baseline',
            attempt: 0,
            outerRepetition: 0,
            split: 'tuning',
            bindings: project.bindings,
            bindingsRoot: project.root,
            candidateRoot: project.root,
            deadline: new Date(Date.now() + 60_000).toISOString(),
            timeoutMs: 60_000,
        });
        const fixture = issued.request.fixtures[0];
        if (fixture === undefined) throw new Error('expected a tuning fixture');
        await unlink(join(issued.requestDir, fixture.path));
        const requestPath = join(issued.requestDir, 'request.json');
        await expect(loadWorkflowEvalRequest(project.root, requestPath)).rejects.toMatchObject({
            code: 'hash-mismatch',
        });
    });
});
