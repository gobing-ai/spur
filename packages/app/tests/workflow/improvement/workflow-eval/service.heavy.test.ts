/**
 * Workflow-eval request servicing, positive comparator path (task 1542 AC2/AC3/AC4).
 *
 * Real git worktrees at the pinned commit, real `spur workflow run` children with stable run ids,
 * native verdict/gate artifacts, atomic receipt publication, replay and owned cleanup.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMigratedDb, RunDao } from '@gobing-ai/spur-domain';
import { NodeSyncProcessExecutor } from '@gobing-ai/ts-runtime';
import { writeWorkflowEvalRequest } from '../../../../src/workflow/improvement/workflow-eval/request';
import { serviceWorkflowEvalRequest } from '../../../../src/workflow/improvement/workflow-eval/service';
import { makeWorkflowEvalProject, shellPipeline, type WorkflowEvalProject } from '../../workflow-eval-fixture';

const projects: WorkflowEvalProject[] = [];
afterEach(async () => {
    for (const p of projects.splice(0)) await rm(p.tempParent, { recursive: true, force: true });
});

async function issue(project: WorkflowEvalProject, candidate: string, timeoutMs = 120_000) {
    projects.push(project);
    const db = await createMigratedDb({ url: join(project.root, '.spur/spur.db') });
    const run = await new RunDao(db).open({ status: 'paused' });
    db.close();
    // The candidate snapshot differs from the committed workflow: the overlay must win.
    const candidateRoot = join(project.tempParent, 'candidate');
    await Bun.write(join(candidateRoot, project.bindings.workflowPath), candidate);
    const issued = await writeWorkflowEvalRequest({
        workdir: project.root,
        parentRunId: run.id,
        sequence: 1,
        operation: 'evaluateCandidate',
        label: 'candidate',
        attempt: 1,
        outerRepetition: 0,
        split: 'tuning',
        bindings: project.bindings,
        bindingsRoot: project.root,
        candidateRoot,
        deadline: new Date(Date.now() + 3_600_000).toISOString(),
        timeoutMs,
    });
    await writeFile(
        join(project.root, `.spur/run/${run.id}-measured-improvement/state.json`),
        JSON.stringify({
            pendingMeasurement: { requestId: issued.request.requestId, requestHash: issued.requestHash },
        }),
    );
    return issued;
}

function service(project: WorkflowEvalProject, requestPath: string) {
    return serviceWorkflowEvalRequest({
        projectDir: project.root,
        requestPath,
        spurArgv: project.installedArgv,
        env: {},
        preflight: async () => [],
    });
}

function worktreeCount(root: string): number {
    const r = new NodeSyncProcessExecutor().runSync({
        command: 'git',
        args: ['worktree', 'list', '--porcelain'],
        cwd: root,
    });
    return (r.stdout ?? '').match(/^worktree /gm)?.length ?? 0;
}

async function leakedTemp(): Promise<number> {
    return (await readdir(tmpdir())).filter((n) => n.startsWith('spur-eval-pipeline-')).length;
}

describe('workflow-eval request servicing (heavy)', () => {
    test('a correct candidate is measured over every fixture repetition with native identities', async () => {
        const project = await makeWorkflowEvalProject({ pipeline: shellPipeline({ verdict: 'FAIL' }) });
        const issued = await issue(project, shellPipeline({ verdict: 'PASS' }));
        const tempBefore = await leakedTemp();
        const result = await service(project, issued.requestPath);

        expect(result.status).toBe('published');
        const { receipt } = result;
        expect(receipt.status).toBe('measured');
        // PASS proves the frozen candidate ran, not the committed FAIL workflow at the pinned ref.
        expect(receipt.passed).toBe(true);
        expect(receipt.score).toBeGreaterThan(0);
        expect(receipt.observations.map((o) => `${o.fixture}#${o.repetition}`)).toEqual([
            'good-tune#0',
            'good-tune#1',
            'good-tune#2',
        ]);
        expect(
            receipt.observations.every((o) => o.childRunId.startsWith(issued.request.requestId.replace('_', '-'))),
        ).toBe(true);
        expect(receipt.definitionDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
        expect(receipt.costUsd).toBeNull();
        expect(existsSync(join(issued.requestDir, 'claim.json'))).toBe(true);
        expect(JSON.parse(await readFile(join(issued.requestDir, 'report.json'), 'utf-8')).records).toHaveLength(3);
        expect(worktreeCount(project.root)).toBe(1);
        expect(await leakedTemp()).toBe(tempBefore);

        // Replay returns the published receipt; nothing reruns.
        const replay = await service(project, issued.requestPath);
        expect(replay.status).toBe('replayed');
        expect(replay.receipt).toEqual(receipt);
    }, 300_000);

    test('a fast incorrect candidate keeps real timing and cannot pass', async () => {
        const project = await makeWorkflowEvalProject();
        const issued = await issue(project, shellPipeline({ verdict: 'FAIL' }));
        const { receipt } = await service(project, issued.requestPath);
        expect(receipt.passed).toBe(false);
        expect(receipt.reason).toContain('verdict');
    }, 300_000);

    test('a timed-out child fails correctness and its worktree is still removed', async () => {
        const project = await makeWorkflowEvalProject();
        const issued = await issue(project, shellPipeline({ sleepSeconds: 30 }), 1_500);
        const { receipt } = await service(project, issued.requestPath);
        expect(receipt.passed).toBe(false);
        expect(receipt.observations.every((o) => o.exitCode !== 0)).toBe(true);
        expect(worktreeCount(project.root)).toBe(1);
    }, 300_000);
});
