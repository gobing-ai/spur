import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { evaluateDogfoodGate, validateReport } from '../../../src/services/dogfood';
import {
    createOrLoadDogfoodPlan,
    type DogfoodPlan,
    decideAttemptRoute,
    decideRepairRoute,
    finalizeDogfoodReport,
    monitorRun,
    nextStepRoute,
    publishDogfoodReport,
    recordAttempt,
    startExecuteAttempt,
    startRepairAttempt,
} from '../../../src/services/dogfood/workflow';

const executor = new NodeProcessExecutor();

function repo(): { dir: string; dispose: () => void } {
    const dir = mkdtempSync(join(tmpdir(), 'spur-dogfood-run-'));
    writeFileSync(join(dir, '.gitignore'), '.spur/\n');
    writeFileSync(join(dir, 'a.txt'), 'one\n');
    const run = (args: string[]) => {
        const result = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
        if (result.status !== 0) throw new Error(result.stderr);
    };
    run(['init', '-q']);
    run(['config', 'user.email', 't@t']);
    run(['config', 'user.name', 't']);
    run(['add', '.gitignore', 'a.txt']);
    run(['commit', '-m', 'init']);
    return { dir, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

async function setupPlan(
    dir: string,
    testee: string,
    extras: Partial<Parameters<typeof createOrLoadDogfoodPlan>[1]> = {},
): Promise<DogfoodPlan> {
    const admission = evaluateDogfoodGate(testee, {
        maxRetryPresent: extras.maxRetry !== undefined && extras.maxRetry !== null,
    });
    const out = await createOrLoadDogfoodPlan(dir, {
        runId: extras.runId ?? 'run-1',
        testee,
        admission,
        date: '2026-12-20',
        now: '2026-12-20T00:00:00.000Z',
        ...extras,
    });
    if (out.plan === null) throw new Error(`plan blocked: ${out.reason}`);
    return out.plan;
}

describe('1639 R1/R2 — frozen plan, reservation and bounded cursor', () => {
    test('freezes one plan, is idempotent on resume, and reserves collision-safe report paths', async () => {
        const r = repo();
        try {
            const first = await setupPlan(r.dir, '/sp:dev-verify 0001 --auto', { runId: 'run-a' });
            expect(first.steps.map((s) => s.id)).toEqual(['s1']);
            expect(first.reservedPaths.report).toBe('docs/dogfood/2026-12-20-sp-dev-verify-dogfood.md');
            expect(first.reservedPaths.live).toBe('.spur/run/dogfood/run-a.md');
            expect(first.maxRetry).toBe(2);
            // resume returns the frozen plan unchanged
            const again = await createOrLoadDogfoodPlan(r.dir, {
                runId: 'run-a',
                testee: '/sp:dev-verify 9999 --auto',
                admission: evaluateDogfoodGate('/sp:dev-verify 9999 --auto'),
                date: '2026-12-20',
            });
            expect(again.plan?.planDigest).toBe(first.planDigest);
            // a second run on the same day/slug reserves the next free path
            const second = await setupPlan(r.dir, '/sp:dev-verify 0002 --auto', { runId: 'run-b' });
            expect(second.reservedPaths.report).toBe('docs/dogfood/2026-12-20-sp-dev-verify-2-dogfood.md');
        } finally {
            r.dispose();
        }
    });

    test('concurrent plans reserve distinct tracked report paths', async () => {
        const r = repo();
        try {
            const [a, b] = await Promise.all([
                setupPlan(r.dir, '/sp:dev-verify 0001', { runId: 'concurrent-a' }),
                setupPlan(r.dir, '/sp:dev-verify 0001', { runId: 'concurrent-b' }),
            ]);
            expect(a.reservedPaths.report).not.toBe(b.reservedPaths.report);
        } finally {
            r.dispose();
        }
    });

    test('chain-follow adds a read-only observation step; --next without it stays single-step', async () => {
        const r = repo();
        try {
            const yes = await setupPlan(r.dir, '/sp:dev-verify 0001 --next', {
                runId: 'run-cf',
                maxRetry: 0,
                chainFollow: true,
            });
            expect(yes.steps.map((s) => s.id)).toEqual(['s1', 'o1']);
            expect(yes.steps[1]?.executable).toBe(false);
            const no = await setupPlan(r.dir, '/sp:dev-verify 0001 --next', { runId: 'run-plain', maxRetry: 0 });
            expect(no.steps.map((s) => s.id)).toEqual(['s1']);
        } finally {
            r.dispose();
        }
    });

    test('outer retry policy: explicit wins, default only when the gate permits', async () => {
        const r = repo();
        try {
            const explicit = await setupPlan(r.dir, '/sp:dev-verify 0001', { runId: 'run-x', maxRetry: 1 });
            expect(explicit.maxRetry).toBe(1);
            expect(explicit.maxRetryExplicit).toBe(true);
            const blocked = await createOrLoadDogfoodPlan(r.dir, {
                runId: 'run-refused',
                testee: '/sp:dev-run 0001',
                admission: evaluateDogfoodGate('/sp:dev-run 0001'),
                date: '2026-12-20',
            });
            expect(blocked.route).toBe('blocked');
        } finally {
            r.dispose();
        }
    });

    test('bounded attempt/repair flow: failure -> repair -> PASS(FIXED), attempts/repairs capped', async () => {
        const r = repo();
        try {
            await setupPlan(r.dir, 'sh -c "true"', { runId: 'run-f', maxRetry: 1 });
            // initial attempt fails with a change
            const start1 = await startExecuteAttempt({ cwd: r.dir, executor }, 'run-f', '2026-12-20T00:00:01.000Z');
            expect(start1.marker?.attemptId).toBe('s1-a1');
            writeFileSync(join(r.dir, 'a.txt'), 'changed by testee\n');
            const rec1 = await recordAttempt(
                { cwd: r.dir, executor },
                { runId: 'run-f', outcome: 'failed', reason: 'step failed', now: '2026-12-20T00:00:02.000Z' },
            );
            expect(rec1.attempt?.delta.map((d) => d.path)).toContain('a.txt');
            const decide1 = await decideAttemptRoute({ cwd: r.dir, executor }, 'run-f', '2026-12-20T00:00:03.000Z');
            expect(decide1.route).toBe('repair');
            const rs = await startRepairAttempt({ cwd: r.dir, executor }, 'run-f', '2026-12-20T00:00:04.000Z');
            expect(rs.marker?.attemptId).toBe('s1-repair-1');
            writeFileSync(join(r.dir, 'a.txt'), 'fixed by driver\n');
            const rr = await recordAttempt(
                { cwd: r.dir, executor },
                { runId: 'run-f', outcome: 'done', now: '2026-12-20T00:00:05.000Z' },
            );
            expect(rr.attempt?.attribution).toBe('driver-repair');
            expect(rr.attempt?.delta.map((d) => d.path)).toContain('a.txt');
            const rrRoute = await decideRepairRoute({ cwd: r.dir, executor }, 'run-f', '2026-12-20T00:00:06.000Z');
            expect(rrRoute.route).toBe('select');
            // second execute attempt succeeds
            const start2 = await startExecuteAttempt({ cwd: r.dir, executor }, 'run-f', '2026-12-20T00:00:07.000Z');
            expect(start2.marker?.attemptId).toBe('s1-a2');
            await recordAttempt(
                { cwd: r.dir, executor },
                { runId: 'run-f', outcome: 'done', now: '2026-12-20T00:00:08.000Z' },
            );
            const decide2 = await decideAttemptRoute({ cwd: r.dir, executor }, 'run-f', '2026-12-20T00:00:09.000Z');
            expect(decide2.route).toBe('monitor');
            expect(decide2.stepOutcome).toBe('FIXED');
            const next = await nextStepRoute({ cwd: r.dir, executor }, 'run-f', '2026-12-20T00:00:10.000Z');
            expect(next.route).toBe('finalize');
        } finally {
            r.dispose();
        }
    });

    test('an uncertain open attempt cannot be replayed and settled evidence cannot be overwritten', async () => {
        const r = repo();
        try {
            await setupPlan(r.dir, 'sh -c "true"', { runId: 'run-replay', maxRetry: 2 });
            const api = { cwd: r.dir, executor };
            const starts = await Promise.all([
                startExecuteAttempt(api, 'run-replay'),
                startExecuteAttempt(api, 'run-replay'),
            ]);
            expect(starts.filter((start) => start.ok)).toHaveLength(1);
            expect(starts.find((start) => start.ok)?.marker?.attemptId).toBe('s1-a1');
            expect((await startExecuteAttempt(api, 'run-replay')).ok).toBe(false);
            expect((await recordAttempt(api, { runId: 'run-replay', outcome: 'unknown' })).ok).toBe(true);
            expect((await recordAttempt(api, { runId: 'run-replay', outcome: 'done' })).ok).toBe(false);
            expect((await decideAttemptRoute(api, 'run-replay')).stepOutcome).toBe('UNRESOLVED');
            expect((await startExecuteAttempt(api, 'run-replay')).done).toBe(true);
        } finally {
            r.dispose();
        }
    });

    test('plan admission cannot be reused for a different mutating testee', async () => {
        const r = repo();
        try {
            const result = await createOrLoadDogfoodPlan(r.dir, {
                runId: 'run-admission',
                testee: '/sp:dev-fixall',
                admission: evaluateDogfoodGate('/sp:dev-verify 0001'),
            });
            expect(result.route).toBe('blocked');
        } finally {
            r.dispose();
        }
    });

    test('no-progress repair stops instead of looping; unknown outcome is never retried', async () => {
        const r = repo();
        try {
            await setupPlan(r.dir, 'sh -c "true"', { runId: 'run-np', maxRetry: 2 });
            await startExecuteAttempt({ cwd: r.dir, executor }, 'run-np', '2026-12-20T00:00:01.000Z');
            await recordAttempt(
                { cwd: r.dir, executor },
                { runId: 'run-np', outcome: 'failed', reason: 'failed once', now: '2026-12-20T00:00:02.000Z' },
            );
            expect(
                (await decideAttemptRoute({ cwd: r.dir, executor }, 'run-np', '2026-12-20T00:00:03.000Z')).route,
            ).toBe('repair');
            await startRepairAttempt({ cwd: r.dir, executor }, 'run-np', '2026-12-20T00:00:04.000Z');
            // repair leaves the workspace unchanged -> no progress
            await recordAttempt(
                { cwd: r.dir, executor },
                { runId: 'run-np', outcome: 'done', now: '2026-12-20T00:00:05.000Z' },
            );
            const out = await decideRepairRoute({ cwd: r.dir, executor }, 'run-np', '2026-12-20T00:00:06.000Z');
            expect(out.route).toBe('monitor');
            expect(out.stepOutcome).toBe('UNRESOLVED');
            // unknown outcome: settled as UNRESOLVED, no repair route
            await setupPlan(r.dir, 'sh -c "true"', { runId: 'run-unk', maxRetry: 2 });
            await startExecuteAttempt({ cwd: r.dir, executor }, 'run-unk', '2026-12-20T00:00:07.000Z');
            await recordAttempt(
                { cwd: r.dir, executor },
                {
                    runId: 'run-unk',
                    outcome: 'unknown',
                    reason: 'child outcome unknown',
                    now: '2026-12-20T00:00:08.000Z',
                },
            );
            const unk = await decideAttemptRoute({ cwd: r.dir, executor }, 'run-unk', '2026-12-20T00:00:09.000Z');
            expect(unk.route).toBe('monitor');
            expect(unk.stepOutcome).toBe('UNRESOLVED');
            expect(existsSync(join(r.dir, '.spur/run/run-unk-dogfood-unknown.json'))).toBe(true);
        } finally {
            r.dispose();
        }
    });
});

describe('1639 R2/R3 — content-aware drift, candidate certification and guarded publication', () => {
    test('content change on an already-dirty path is detected as drift (porcelain-only hash would miss it)', async () => {
        const r = repo();
        try {
            // make a.txt already dirty before the run starts
            writeFileSync(join(r.dir, 'a.txt'), 'dirty-1\n');
            await setupPlan(r.dir, 'sh -c "true"', { runId: 'run-d', maxRetry: 0 });
            await startExecuteAttempt({ cwd: r.dir, executor }, 'run-d', '2026-12-20T00:01:01.000Z');
            await recordAttempt(
                { cwd: r.dir, executor },
                { runId: 'run-d', outcome: 'done', now: '2026-12-20T00:01:02.000Z' },
            );
            await decideAttemptRoute({ cwd: r.dir, executor }, 'run-d', '2026-12-20T00:01:02.500Z');
            // external writer changes the same already-dirty path's content
            writeFileSync(join(r.dir, 'a.txt'), 'dirty-2-different-content\n');
            const mon = await monitorRun({ cwd: r.dir, executor }, 'run-d', '2026-12-20T00:01:03.000Z');
            expect(mon.driftAdded).toBeGreaterThan(0);
            const state = JSON.parse(readFileSync(join(r.dir, '.spur/run/run-d-dogfood-state.json'), 'utf8'));
            expect(state.driftRows.some((row: { path: string }) => row.path === 'a.txt')).toBe(true);
            expect(await nextStepRoute({ cwd: r.dir, executor }, 'run-d', '2026-12-20T00:01:04.000Z')).toMatchObject({
                route: 'finalize',
            });
            const fin = await finalizeDogfoodReport(r.dir, 'run-d', '2026-12-20T00:01:05.000Z');
            expect(fin.ok).toBe(true);
            // report path is NOT written at finalize (proof-window mirror freeze; live only)
            expect(existsSync(join(r.dir, fin.reportPath))).toBe(false);
            const live = readFileSync(join(r.dir, fin.livePath), 'utf8');
            expect(live).toContain('drift:external');
            expect(validateReport(live)).toMatchObject({ ok: true, errors: [] });
            expect(fin.reportPath).toBe('docs/dogfood/2026-12-20-sh-dogfood.md');
        } finally {
            r.dispose();
        }
    });

    test('finalize certifies, publish reads back both paths, and proof window freezes the mirror', async () => {
        const r = repo();
        try {
            await setupPlan(r.dir, '/sp:dev-verify 0001 --auto', { runId: 'run-p', maxRetry: 0 });
            await startExecuteAttempt({ cwd: r.dir, executor }, 'run-p', '2026-12-20T00:02:01.000Z');
            await recordAttempt(
                { cwd: r.dir, executor },
                { runId: 'run-p', outcome: 'done', now: '2026-12-20T00:02:02.000Z' },
            );
            await decideAttemptRoute({ cwd: r.dir, executor }, 'run-p', '2026-12-20T00:02:03.000Z');
            await monitorRun({ cwd: r.dir, executor }, 'run-p', '2026-12-20T00:02:04.000Z');
            await nextStepRoute({ cwd: r.dir, executor }, 'run-p', '2026-12-20T00:02:05.000Z');
            const fin = await finalizeDogfoodReport(r.dir, 'run-p', '2026-12-20T00:02:06.000Z');
            expect(fin.ok).toBe(true);
            expect(fin.cert?.status).toBe('complete');
            // proof window open: mirror stays frozen, pending intent recorded, no complete receipt
            const open = await publishDogfoodReport(
                { cwd: r.dir, executor },
                { runId: 'run-p', proofWindow: 'open', now: '2026-12-20T00:02:07.000Z' },
            );
            expect(open.status).toBe('mirror-sync-pending');
            expect(existsSync(join(r.dir, 'docs/dogfood/2026-12-20-sp-dev-verify-dogfood.md'))).toBe(false);
            expect(existsSync(join(r.dir, '.spur/run/run-p-dogfood-publication-receipt.json'))).toBe(false);
            // unknown proof window never claims completion
            const unknown = await publishDogfoodReport(
                { cwd: r.dir, executor },
                { runId: 'run-p', proofWindow: 'maybe' },
            );
            expect(unknown.status).toBe('unknown-proof-window');
            // window closed: resumable publish writes both paths and an identical dual-readback receipt
            const done = await publishDogfoodReport(
                { cwd: r.dir, executor },
                { runId: 'run-p', proofWindow: 'closed', now: '2026-12-20T00:02:08.000Z' },
            );
            expect(done.ok).toBe(true);
            expect(done.status).toBe('complete');
            const receipt = JSON.parse(readFileSync(join(r.dir, done.receiptPath as string), 'utf8'));
            expect(receipt.readback).toBe('identical');
            expect(receipt.candidateDigest).toBe(fin.candidateDigest);
            expect(receipt.liveDigest).toBe(receipt.reportDigest);
            const liveText = readFileSync(join(r.dir, fin.livePath), 'utf8');
            const reportText = readFileSync(join(r.dir, fin.reportPath), 'utf8');
            expect(reportText).toBe(liveText);
            expect(validateReport(reportText).ok).toBe(true);
        } finally {
            r.dispose();
        }
    });

    test('publication requires intact finalized candidate and plan identities', async () => {
        const r = repo();
        try {
            const api = { cwd: r.dir, executor };
            const plan = await setupPlan(r.dir, 'true', { runId: 'run-proof', maxRetry: 0 });
            await startExecuteAttempt(api, 'run-proof');
            await recordAttempt(api, { runId: 'run-proof', outcome: 'done' });
            await decideAttemptRoute(api, 'run-proof');
            expect((await publishDogfoodReport(api, { runId: 'run-proof' })).ok).toBe(false);
            const fin = await finalizeDogfoodReport(r.dir, 'run-proof');
            expect(fin.ok).toBe(true);
            writeFileSync(join(r.dir, fin.candidatePath ?? ''), 'tampered');
            expect((await publishDogfoodReport(api, { runId: 'run-proof' })).ok).toBe(false);
            expect(existsSync(join(r.dir, plan.reservedPaths.report))).toBe(false);
        } finally {
            r.dispose();
        }
    });

    test('a settled cursor with missing or changed attempt evidence cannot publish', async () => {
        const r = repo();
        try {
            const api = { cwd: r.dir, executor };
            await setupPlan(r.dir, 'true', { runId: 'run-ledger', maxRetry: 0 });
            await startExecuteAttempt(api, 'run-ledger');
            await recordAttempt(api, { runId: 'run-ledger', outcome: 'done' });
            await decideAttemptRoute(api, 'run-ledger');
            const file = join(r.dir, '.spur/run/run-ledger-dogfood-attempts/s1-a1.json');
            const original = readFileSync(file, 'utf8');
            unlinkSync(file);
            expect((await finalizeDogfoodReport(r.dir, 'run-ledger')).ok).toBe(false);
            writeFileSync(file, original);
            expect((await finalizeDogfoodReport(r.dir, 'run-ledger')).ok).toBe(true);
            writeFileSync(file, JSON.stringify({ ...JSON.parse(original), reason: 'changed proof' }));
            expect((await publishDogfoodReport(api, { runId: 'run-ledger' })).ok).toBe(false);
        } finally {
            r.dispose();
        }
    });

    test('publication refuses unexplained workspace changes after certification', async () => {
        const r = repo();
        try {
            const api = { cwd: r.dir, executor };
            const plan = await setupPlan(r.dir, 'true', { runId: 'run-drift-publish', maxRetry: 0 });
            await startExecuteAttempt(api, 'run-drift-publish');
            await recordAttempt(api, { runId: 'run-drift-publish', outcome: 'done' });
            await decideAttemptRoute(api, 'run-drift-publish');
            expect((await finalizeDogfoodReport(r.dir, 'run-drift-publish')).ok).toBe(true);
            writeFileSync(join(r.dir, 'a.txt'), 'changed after certification');
            expect((await publishDogfoodReport(api, { runId: 'run-drift-publish' })).ok).toBe(false);
            expect(existsSync(join(r.dir, plan.reservedPaths.report))).toBe(false);
        } finally {
            r.dispose();
        }
    });

    test('a pending task sink prevents a second create and a complete receipt', async () => {
        const r = repo();
        try {
            const api = { cwd: r.dir, executor };
            await setupPlan(r.dir, 'true', { runId: 'pending-sink', maxRetry: 0, taskSink: true });
            await startExecuteAttempt(api, 'pending-sink');
            await recordAttempt(api, { runId: 'pending-sink', outcome: 'done' });
            await decideAttemptRoute(api, 'pending-sink');
            await finalizeDogfoodReport(r.dir, 'pending-sink');
            writeFileSync(
                join(r.dir, '.spur/run/pending-sink-dogfood-task-sink.json'),
                JSON.stringify({ status: 'pending' }),
            );
            const result = await publishDogfoodReport(api, { runId: 'pending-sink', taskSink: true });
            expect(result.status).toBe('task-sink-ambiguous');
            const receipt = JSON.parse(
                readFileSync(join(r.dir, '.spur/run/pending-sink-dogfood-publication-receipt.json'), 'utf8'),
            );
            expect(receipt.ok).toBe(false);
        } finally {
            r.dispose();
        }
    });

    test('partial publication recovers: a missing mirror is rewritten and re-read back identical', async () => {
        const r = repo();
        try {
            await setupPlan(r.dir, '/sp:dev-verify 0001 --auto', { runId: 'run-rec', maxRetry: 0 });
            await startExecuteAttempt({ cwd: r.dir, executor }, 'run-rec', '2026-12-20T00:03:01.000Z');
            await recordAttempt(
                { cwd: r.dir, executor },
                { runId: 'run-rec', outcome: 'done', now: '2026-12-20T00:03:02.000Z' },
            );
            await decideAttemptRoute({ cwd: r.dir, executor }, 'run-rec', '2026-12-20T00:03:03.000Z');
            await monitorRun({ cwd: r.dir, executor }, 'run-rec', '2026-12-20T00:03:04.000Z');
            await nextStepRoute({ cwd: r.dir, executor }, 'run-rec', '2026-12-20T00:03:05.000Z');
            const fin = await finalizeDogfoodReport(r.dir, 'run-rec', '2026-12-20T00:03:06.000Z');
            expect(fin.ok).toBe(true);
            const first = await publishDogfoodReport(
                { cwd: r.dir, executor },
                { runId: 'run-rec', proofWindow: 'closed', now: '2026-12-20T00:03:07.000Z' },
            );
            expect(first.ok).toBe(true);
            // simulate an interrupted publication: mirror lost, live intact
            unlinkSync(join(r.dir, fin.reportPath));
            const resumed = await publishDogfoodReport(
                { cwd: r.dir, executor },
                { runId: 'run-rec', proofWindow: 'closed', now: '2026-12-20T00:03:08.000Z' },
            );
            expect(resumed.ok).toBe(true);
            const receipt = JSON.parse(readFileSync(join(r.dir, resumed.receiptPath as string), 'utf8'));
            expect(receipt.readback).toBe('identical');
            expect(receipt.candidateDigest).toBe(fin.candidateDigest);
            expect(readFileSync(join(r.dir, fin.reportPath), 'utf8')).toBe(
                readFileSync(join(r.dir, fin.livePath), 'utf8'),
            );
        } finally {
            r.dispose();
        }
    });

    test('optional task sink is created exactly once and an ambiguous create is never retried', async () => {
        const r = repo();
        try {
            let calls = 0;
            const taskCommands: string[][] = [];
            const stub = {
                run: async (options: Parameters<NodeProcessExecutor['run']>[0]) => {
                    if (options.command === 'git') return executor.run(options);
                    calls += 1;
                    taskCommands.push(options.args ?? []);
                    return {
                        command: 'spur',
                        args: [],
                        exitCode: 0,
                        stdout: '{"wbs":"9999"}',
                        stderr: '',
                        durationMs: 1,
                    };
                },
                runStreaming: () => {
                    throw new Error('not used');
                },
            } as unknown as NodeProcessExecutor;
            const admission = evaluateDogfoodGate('/sp:dev-verify 0001 --auto', { maxRetryPresent: false });
            await createOrLoadDogfoodPlan(r.dir, {
                runId: 'run-task',
                testee: '/sp:dev-verify 0001 --auto',
                admission,
                date: '2026-12-20',
                taskSink: true,
                now: '2026-12-20T00:04:00.000Z',
            });
            await startExecuteAttempt({ cwd: r.dir, executor }, 'run-task', '2026-12-20T00:04:01.000Z');
            await recordAttempt(
                { cwd: r.dir, executor },
                { runId: 'run-task', outcome: 'done', now: '2026-12-20T00:04:02.000Z' },
            );
            await decideAttemptRoute({ cwd: r.dir, executor }, 'run-task', '2026-12-20T00:04:03.000Z');
            await monitorRun({ cwd: r.dir, executor }, 'run-task', '2026-12-20T00:04:04.000Z');
            const fin = await finalizeDogfoodReport(r.dir, 'run-task', '2026-12-20T00:04:05.000Z');
            expect(fin.ok).toBe(true);
            const pub1 = await publishDogfoodReport(
                { cwd: r.dir, executor: stub },
                {
                    runId: 'run-task',
                    proofWindow: 'closed',
                    taskSink: true,
                    spurBin: 'spur',
                    now: '2026-12-20T00:04:06.000Z',
                },
            );
            expect(pub1.ok).toBe(true);
            expect(pub1.taskId).toBe('9999');
            const pub2 = await publishDogfoodReport(
                { cwd: r.dir, executor: stub },
                {
                    runId: 'run-task',
                    proofWindow: 'closed',
                    taskSink: true,
                    spurBin: 'spur',
                    now: '2026-12-20T00:04:07.000Z',
                },
            );
            expect(pub2.ok).toBe(true);
            expect(pub2.taskId).toBe('9999');
            expect(calls).toBe(3);
            expect(taskCommands[0]).toContain('--skip-ready');
            expect(taskCommands[1]?.slice(0, 5)).toEqual(['task', 'update', '9999', '--section', 'Background']);
            const background = taskCommands[1]?.[taskCommands[1]?.indexOf('--from-file') + 1];
            expect(readFileSync(join(r.dir, background ?? ''), 'utf8')).toContain('#### Review Findings');
            expect(taskCommands[2]).toEqual(['task', 'check', '9999', '--json']);
        } finally {
            r.dispose();
        }
    });
});

describe('1641 coverage — edge branches of the dogfood run ledger/publish API', () => {
    test('outer arg parsing and normalization edge forms', async () => {
        const { normalizeOuterDogfoodArgv, parseDogfoodOuterArgs, classifyTestee, testeeSlug, effectiveMaxRetry } =
            await import('../../../src/services/dogfood/workflow');
        expect(normalizeOuterDogfoodArgv(['-agent=codex', '-full', '-save', '-task', '-chain-follow'])).toEqual([
            '--agent=codex',
            '--full',
            '--save',
            '--task',
            '--chain-follow',
        ]);
        const parsed = parseDogfoodOuterArgs([
            '--agent=codex',
            '--chain-follow',
            '--full',
            '--task',
            '--save',
            '--max-retry=4',
            'true',
        ]);
        expect(parsed).toMatchObject({
            testee: 'true',
            agent: 'codex',
            maxRetry: 4,
            chainFollow: true,
            full: true,
            task: true,
            error: null,
        });
        expect(parseDogfoodOuterArgs(['--max-retry=x', 'y']).error).toContain('non-negative integer');
        expect(classifyTestee('Skill(skill="sp:x")')).toBe('agent-skill');
        expect(classifyTestee('true')).toBe('cli');
        expect(classifyTestee('/sp:dev-verify 0001')).toBe('slash-command');
        expect(testeeSlug('   ')).toBe('testee');
        expect(testeeSlug('!!! weird *** testee')).toBe('testee');
        const gate = evaluateDogfoodGate('true');
        expect(effectiveMaxRetry(3, gate)).toBe(3);
        expect(() => effectiveMaxRetry(-1, gate)).toThrow();
        expect(() => effectiveMaxRetry(null, evaluateDogfoodGate('/sp:dev-run 1'))).toThrow();
    });

    test('plan creation blocked branches: invalid run id, empty testee, invalid retry, state missing', async () => {
        const r = repo();
        try {
            const gate = evaluateDogfoodGate('true');
            expect(
                (await createOrLoadDogfoodPlan(r.dir, { runId: 'bad/id', testee: 'true', admission: gate })).route,
            ).toBe('blocked');
            expect(
                (await createOrLoadDogfoodPlan(r.dir, { runId: 'run-e', testee: '  ', admission: gate })).route,
            ).toBe('blocked');
            expect(
                (
                    await createOrLoadDogfoodPlan(r.dir, {
                        runId: 'run-bad',
                        testee: 'true',
                        admission: gate,
                        maxRetry: '-1',
                    })
                ).route,
            ).toBe('blocked');
            const good = await setupPlan(r.dir, 'true', { runId: 'run-orig' });
            expect(existsSync(join(r.dir, '.spur/run/run-orig-dogfood-plan.json'))).toBe(true);
            unlinkSync(join(r.dir, '.spur/run/run-orig-dogfood-state.json'));
            const reload = await createOrLoadDogfoodPlan(r.dir, {
                runId: 'run-orig',
                testee: good.testee,
                admission: gate,
            });
            expect(reload.route).toBe('blocked');
        } finally {
            r.dispose();
        }
    });

    test('attempt/route edge states: missing plan, caps, no attempt, failed repair, zero budget', async () => {
        const r = repo();
        try {
            expect((await startExecuteAttempt({ cwd: r.dir, executor }, 'missing')).ok).toBe(false);
            expect((await startRepairAttempt({ cwd: r.dir, executor }, 'missing')).ok).toBe(false);
            expect((await recordAttempt({ cwd: r.dir, executor }, { runId: 'missing', outcome: 'done' })).ok).toBe(
                false,
            );
            expect((await decideAttemptRoute({ cwd: r.dir, executor }, 'missing')).reason).toBe(
                'frozen plan not found',
            );
            expect((await decideRepairRoute({ cwd: r.dir, executor }, 'missing')).route).toBe('monitor');
            expect((await monitorRun({ cwd: r.dir, executor }, 'missing')).ok).toBe(false);
            expect((await nextStepRoute({ cwd: r.dir, executor }, 'missing')).ok).toBe(false);
            expect((await finalizeDogfoodReport(r.dir, 'missing')).ok).toBe(false);

            await setupPlan(r.dir, 'true', { runId: 'run-cap', maxRetry: 0 });
            expect((await decideAttemptRoute({ cwd: r.dir, executor }, 'run-cap')).reason).toBe('no attempt recorded');
            expect((await decideRepairRoute({ cwd: r.dir, executor }, 'run-cap')).reason).toBe(
                'no repair attempt recorded',
            );
            expect((await startRepairAttempt({ cwd: r.dir, executor }, 'run-cap')).ok).toBe(false);
            expect((await recordAttempt({ cwd: r.dir, executor }, { runId: 'run-cap', outcome: 'done' })).ok).toBe(
                false,
            );

            await setupPlan(r.dir, 'true', { runId: 'run-rfail', maxRetry: 1 });
            await startExecuteAttempt({ cwd: r.dir, executor }, 'run-rfail');
            await recordAttempt(
                { cwd: r.dir, executor },
                { runId: 'run-rfail', outcome: 'failed', reason: 'first failed' },
            );
            expect((await decideAttemptRoute({ cwd: r.dir, executor }, 'run-rfail')).route).toBe('repair');
            await startRepairAttempt({ cwd: r.dir, executor }, 'run-rfail');
            await recordAttempt(
                { cwd: r.dir, executor },
                { runId: 'run-rfail', outcome: 'failed', reason: 'repair failed' },
            );
            const rfail = await decideRepairRoute({ cwd: r.dir, executor }, 'run-rfail');
            expect(rfail).toMatchObject({ route: 'monitor', stepOutcome: 'UNRESOLVED' });

            await setupPlan(r.dir, 'true', { runId: 'run-zero', maxRetry: 0 });
            await startExecuteAttempt({ cwd: r.dir, executor }, 'run-zero');
            await recordAttempt(
                { cwd: r.dir, executor },
                { runId: 'run-zero', outcome: 'failed', reason: 'no budget' },
            );
            const zero = await decideAttemptRoute({ cwd: r.dir, executor }, 'run-zero');
            expect(zero).toMatchObject({ route: 'monitor', stepOutcome: 'UNRESOLVED' });
        } finally {
            r.dispose();
        }
    });

    test('chain-follow N/A, fixed report branch, monitor fallback drift and publish guard branches', async () => {
        const r = repo();
        try {
            const cf = await setupPlan(r.dir, '/sp:dev-verify 0001 --next', {
                runId: 'run-cf2',
                maxRetry: 1,
                chainFollow: true,
            });
            expect(cf.steps.map((s) => s.id)).toEqual(['s1', 'o1']);
            expect((await nextStepRoute({ cwd: r.dir, executor }, 'run-cf2')).route).toBe('select');
            await startExecuteAttempt({ cwd: r.dir, executor }, 'run-cf2');
            writeFileSync(join(r.dir, 'a.txt'), 'failed-change\n');
            await recordAttempt({ cwd: r.dir, executor }, { runId: 'run-cf2', outcome: 'failed', reason: 'bad step' });
            expect((await decideAttemptRoute({ cwd: r.dir, executor }, 'run-cf2')).route).toBe('repair');
            await startRepairAttempt({ cwd: r.dir, executor }, 'run-cf2');
            writeFileSync(join(r.dir, 'a.txt'), 'fixed-change\n');
            await recordAttempt({ cwd: r.dir, executor }, { runId: 'run-cf2', outcome: 'done' });
            expect((await decideRepairRoute({ cwd: r.dir, executor }, 'run-cf2')).route).toBe('select');
            expect((await startExecuteAttempt({ cwd: r.dir, executor }, 'run-cf2')).marker?.attemptId).toBe('s1-a2');
            await recordAttempt({ cwd: r.dir, executor }, { runId: 'run-cf2', outcome: 'done' });
            expect((await decideAttemptRoute({ cwd: r.dir, executor }, 'run-cf2')).stepOutcome).toBe('FIXED');
            unlinkSync(join(r.dir, '.spur/run/run-cf2-dogfood-last-snapshot.json'));
            writeFileSync(join(r.dir, 'a.txt'), 'external-drift\n');
            expect((await monitorRun({ cwd: r.dir, executor }, 'run-cf2')).driftAdded).toBeGreaterThan(0);
            expect((await nextStepRoute({ cwd: r.dir, executor }, 'run-cf2')).route).toBe('finalize');
            const fin = await finalizeDogfoodReport(r.dir, 'run-cf2');
            expect(fin.ok).toBe(true);
            const doc = readFileSync(join(r.dir, fin.livePath), 'utf8');
            expect(doc).toContain('FIXED');
            expect(doc).toContain('N/A');

            expect((await publishDogfoodReport({ cwd: r.dir, executor }, { runId: 'run-nope' })).status).toBe(
                'candidate-invalid',
            );
            expect(
                (await publishDogfoodReport({ cwd: r.dir, executor }, { runId: 'run-cf2', proofWindow: 'weird' }))
                    .status,
            ).toBe('unknown-proof-window');
            const intentPath = join(r.dir, '.spur/run/run-cf2-dogfood-publication-intent.json');
            writeFileSync(intentPath, JSON.stringify({ candidateDigest: 'sha256:other', report: 'x' }));
            expect(
                (await publishDogfoodReport({ cwd: r.dir, executor }, { runId: 'run-cf2', proofWindow: 'closed' }))
                    .status,
            ).toBe('intent-digest-mismatch');
            writeFileSync(
                intentPath,
                JSON.stringify({ candidateDigest: fin.candidateDigest, report: 'wrong/path.md' }),
            );
            expect(
                (await publishDogfoodReport({ cwd: r.dir, executor }, { runId: 'run-cf2', proofWindow: 'closed' }))
                    .status,
            ).toBe('intent-digest-mismatch');
            unlinkSync(intentPath);
            expect(
                (await publishDogfoodReport({ cwd: r.dir, executor }, { runId: 'run-cf2', proofWindow: 'closed' })).ok,
            ).toBe(true);
        } finally {
            r.dispose();
        }
    });
});
