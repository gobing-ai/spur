/**
 * Thin-wrapper integration tests for `spur task record` (apps/cli/src/commands/task/record.ts).
 * Behavioral tests for TaskService live in packages/app/tests/services/task-service.test.ts.
 *
 * These exercise the verb surface through the real `main()` entry point:
 * golden paths, the `--json` envelope shape, and exit codes 0/1/2 (design §10, R5).
 */
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { TaskService } from '@gobing-ai/spur-app';
import { MarkdownDocument } from '@gobing-ai/spur-domain';
import { main } from '../../../src/index';
import { type CapturedOutput, createCapturedOutput } from '../../helpers';

let cwd: string;

beforeAll(async () => {
    cwd = join(join(import.meta.dir, '..'), '..', `.tmp-record-task-test-${Date.now()}`);
    await mkdir(join(cwd, 'docs', 'tasks'), { recursive: true });
});

afterAll(() => {
    rmSync(cwd, { recursive: true, force: true });
});

/** The file path printed by `task create` ("Created task NNNN: <path>"). */
function createdPath(output: CapturedOutput): string {
    const msg = output.messages.find((m) => m.startsWith('Created task'));
    if (msg === undefined) throw new Error(`no "Created task" line in: ${output.messages.join(' | ')}`);
    const path = msg.split(': ')[1];
    if (path === undefined) throw new Error(`could not parse path from: ${msg}`);
    return path;
}

/** The WBS embedded in the `task create` confirmation line. */
function createdWbs(output: CapturedOutput): string {
    const match = createdPath(output).match(/(\d{4})_/);
    if (match?.[1] === undefined) throw new Error(`no WBS in created path`);
    return match[1];
}

/** The last captured message, or a throwing guard for empty output. */
function lastMessage(output: CapturedOutput): string {
    const msg = output.messages.at(-1);
    if (msg === undefined) throw new Error('no output captured');
    return msg;
}

describe('spur task CLI', () => {
    test('record with non-existent WBS exits 1 and prints error', async () => {
        const output = createCapturedOutput();
        const exitCode = await main(['task', 'record', '9999', '--json'], { cwd, output });
        // Non-existent task → error path (catch block line 226-229)
        expect(exitCode).toBe(1);
        expect(output.errors.length).toBeGreaterThan(0);
    });
    test('record --json returns structured result', async () => {
        const out = createCapturedOutput();
        await main(['task', 'create', '--skip-ready', 'Record JSON test'], { cwd, output: out });
        const wbs = createdWbs(out);
        // Create a minimal verdict so record has something to write.
        const verdictPath = join(cwd, '.spur', 'run', `${wbs}-verdict.json`);
        await mkdir(join(cwd, '.spur', 'run'), { recursive: true });
        await Bun.write(verdictPath, JSON.stringify({ wbs, verdict: 'PASS', requirements: [], checks: [] }));
        const output = createCapturedOutput();
        const exitCode = await main(['task', 'record', wbs, '--verdict-file', verdictPath, '--json'], { cwd, output });
        expect(exitCode).toBe(0);
        const parsed = JSON.parse(lastMessage(output));
        expect(parsed.testingWritten).toBe(true);
        expect(parsed.reviewWritten).toBe(true);
    });
    test('record (human output) prints summary of written sections', async () => {
        const out = createCapturedOutput();
        await main(['task', 'create', '--skip-ready', 'Record human test'], { cwd, output: out });
        const wbs = createdWbs(out);
        const verdictPath = join(cwd, '.spur', 'run', `${wbs}-verdict.json`);
        await mkdir(join(cwd, '.spur', 'run'), { recursive: true });
        await Bun.write(verdictPath, JSON.stringify({ wbs, verdict: 'PASS', requirements: [], checks: [] }));
        const output = createCapturedOutput();
        const exitCode = await main(['task', 'record', wbs, '--verdict-file', verdictPath], { cwd, output });
        expect(exitCode).toBe(0);
        const summary = output.messages.join(' ');
        expect(summary).toContain('Testing written');
        expect(summary).toContain('Review written');
    });
    test('0980: the pipeline record → done sequence leaves the task done with --no-lifecycle', async () => {
        // WHY: `spur task record --transition testing` used to construct the lifecycle
        // adapter while the pipeline's later `task update done --no-lifecycle` bypassed
        // it — leaving a `running` task-lifecycle row orphaned after every pipeline run
        // (task_run_links empty). This replays the pipeline's exact record and done
        // commands and checks the task status at both hops; the zero-lifecycle-row
        // assertion lives in packages/app/tests/services/task-record.test.ts (0980),
        // which probes the runs/task_run_links rows this sequence must NOT create.
        const out = createCapturedOutput();
        await main(['task', 'create', '--skip-ready', 'Pipeline record 0980'], { cwd, output: out });
        const wbs = createdWbs(out);
        const taskPath = createdPath(out);

        // Seed the sections the target-aware gates require at testing/done. Solution
        // carries a file:line citation (L3 hard rule; the diff backfill is a no-op here
        // because Solution is non-bare). AC box checked: the open-box rule is an error
        // when `--as` names a differing target (0800 R1).
        const writeSection = async (section: string, body: string): Promise<void> => {
            const bodyFile = join(cwd, `0980-${section.toLowerCase()}.md`);
            await Bun.write(bodyFile, body);
            await main(['task', 'update', wbs, '--section', section, '--from-file', bodyFile], {
                cwd,
                output: createCapturedOutput(),
            });
        };
        await writeSection('Requirements', 'R1. The pipeline record stage must not orphan a lifecycle run.\n');
        await writeSection('Acceptance Criteria', '- [x] Scenario: record reaches testing without a lifecycle row.\n');
        await writeSection('Solution', 'Applied in `apps/cli/src/commands/task.ts:1`.\n');

        // Pipeline precheck shape: status hops run with --no-lifecycle.
        await main(['task', 'update', wbs, 'todo', '--no-lifecycle'], { cwd, output: createCapturedOutput() });
        await main(['task', 'update', wbs, 'wip', '--no-lifecycle'], { cwd, output: createCapturedOutput() });

        // The pipeline's record command (task-pipeline.yaml task-record-transition),
        // with the 0980 --no-lifecycle flag.
        await mkdir(join(cwd, '.spur', 'run'), { recursive: true });
        const verdictPath = join(cwd, '.spur', 'run', `${wbs}-verdict.json`);
        await Bun.write(
            verdictPath,
            `${JSON.stringify({
                wbs,
                verdict: 'PASS',
                requirements: [{ id: 'R1', status: 'MET', evidenceType: '', evidence: 'tests pass' }],
                acceptanceCriteria: [],
                checks: [{ name: 'Security', status: 'P1', evidence: 'no bypass' }],
            })}\n`,
        );
        const recordOutput = createCapturedOutput();
        const recordExit = await main(
            [
                'task',
                'record',
                wbs,
                '--verdict-file',
                verdictPath,
                '--solution-from-diff',
                '--transition',
                'testing',
                '--no-lifecycle',
            ],
            { cwd, output: recordOutput },
        );
        expect(recordExit).toBe(0);
        expect(recordOutput.messages.join(' ')).toContain('testing');

        // Status at the record hop: testing (target-aware gate passed inline).
        expect(MarkdownDocument.parse(await Bun.file(taskPath).text(), 'task').frontmatterData?.status).toBe('testing');

        // The pipeline's done command (task update done --no-lifecycle).
        const doneOutput = createCapturedOutput();
        const doneExit = await main(['task', 'update', wbs, 'done', '--no-lifecycle'], {
            cwd,
            output: doneOutput,
        });
        expect(doneExit).toBe(0);
        expect(doneOutput.errors.every((e) => !e.includes('blocked'))).toBe(true);

        // Status at the done hop — terminal, with no lifecycle machinery involved.
        expect(MarkdownDocument.parse(await Bun.file(taskPath).text(), 'task').frontmatterData?.status).toBe('done');
    });
});

describe('spur task record — text rendering of every result field', () => {
    test('warnings and secondary outcomes go to stderr; the summary lists each written part', async () => {
        const record = spyOn(TaskService.prototype, 'record').mockResolvedValue({
            testingWritten: true,
            reviewWritten: true,
            solutionBackfilled: true,
            transitionedTo: 'testing',
            closeAuditError: 'audit boom',
            bookkeepingError: 'row boom',
            verdictState: 'stale',
            verdictMessage: 're-run verify',
        } as unknown as Awaited<ReturnType<TaskService['record']>>);
        try {
            const output = createCapturedOutput();
            expect(await main(['task', 'record', '0001'], { cwd, output })).toBe(0);
            expect(output.messages.at(-1)).toBe('Testing written, Review written, Solution backfilled, 0001 → testing');
            const errors = output.errors.join('\n');
            expect(errors).toContain('failed to record done close audit fields: audit boom');
            expect(errors).toContain('failed to reconcile task-lifecycle bookkeeping row: row boom');
            expect(errors).toContain('ⓘ verdict artifact stale: re-run verify');
        } finally {
            record.mockRestore();
        }
    });

    test('an empty result prints "no changes"', async () => {
        const record = spyOn(TaskService.prototype, 'record').mockResolvedValue({
            testingWritten: false,
            reviewWritten: false,
        } as unknown as Awaited<ReturnType<TaskService['record']>>);
        try {
            const output = createCapturedOutput();
            expect(await main(['task', 'record', '0001'], { cwd, output })).toBe(0);
            expect(output.messages.at(-1)).toBe('no changes');
        } finally {
            record.mockRestore();
        }
    });
});

describe('spur task record claim fence (1656 R4)', () => {
    test('a claimed task refuses record without the attempt token and accepts it with the token', async () => {
        const wbs = '2401';
        await writeFile(
            join(cwd, 'docs', 'tasks', `${wbs}_claimed-record.md`),
            `---
schema_version: 1
name: "Claimed record"
status: todo
template: standard
created_at: 2026-12-21T00:00:00.000Z
updated_at: 2026-12-21T00:00:00.000Z
priority: P2
---

## ${wbs}. Claimed record

### Background
A background paragraph for the record claim-fence test.

### Requirements
- [ ] R1. The record write respects a live claim.

### Acceptance Criteria
Scenario: AC1 — record is fenced (req: R1)
  Given a claimed task
  When record runs without the attempt token
  Then the write is refused

### Design
Design text for the record claim-fence test.

### Plan
- [ ] Step 1: claim then record.
`,
        );
        const claimOut = createCapturedOutput();
        expect(await main(['task', 'claim', wbs, '--json'], { cwd, output: claimOut })).toBe(0);
        const lease = JSON.parse(lastMessage(claimOut)) as { lease: { attemptToken: string } };
        const verdictPath = join(cwd, '.spur', 'run', `${wbs}-verdict.json`);
        await mkdir(join(cwd, '.spur', 'run'), { recursive: true });
        await Bun.write(
            verdictPath,
            JSON.stringify({
                wbs,
                verdict: 'PASS',
                requirements: [{ id: 'R1', status: 'MET', evidence: 'x' }],
                acceptanceCriteria: [],
                checks: [],
            }),
        );

        const blocked = createCapturedOutput();
        const blockedCode = await main(['task', 'record', wbs, '--verdict-file', verdictPath, '--json'], {
            cwd,
            output: blocked,
        });
        expect(blockedCode).toBe(1);
        expect(blocked.errors.join('')).toContain('attempt token');

        const allowed = createCapturedOutput();
        await main(
            [
                'task',
                'record',
                wbs,
                '--verdict-file',
                verdictPath,
                '--attempt-token',
                lease.lease.attemptToken,
                '--json',
            ],
            { cwd, output: allowed },
        );
        expect(allowed.errors.join('')).not.toContain('attempt token');
    });
});
