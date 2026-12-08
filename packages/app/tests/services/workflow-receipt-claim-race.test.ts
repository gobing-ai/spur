import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMigratedDb, RunDao } from '@gobing-ai/spur-domain';
import { DbWorkflowPersistenceAdapter } from '@gobing-ai/ts-dual-workflow-engine';
import type { AgentService } from '../../src/services/agent-service';
import type { RuleService } from '../../src/services/rule-service';
import { WorkflowAppService, type WorkflowAppServiceContext } from '../../src/services/workflow-service';

/**
 * 1555 R11: stale receipt race proof at the public workflow boundary.
 *
 * Both callers validate host state A before either ownership CAS. The first CAS is held until the
 * second caller reaches the same CAS, then the first resume advances and pauses at B. Only after the
 * first public call returns does the second stale A claim execute. The loser must reject without
 * changing B's run row, current state, or work-item bytes.
 */

const TWO_HOST_STAGES = `name: r11-claim-race
kind: state-machine
initialState: a
states:
  - id: a
    onEnter:
      - kind: agent.run
        options:
          role: coder
          input: host stage A
  - id: b
    onEnter:
      - kind: agent.run
        options:
          role: reviewer
          input: host stage B
  - id: done
transitions:
  - from: a
    to: b
    guard: { kind: always }
  - from: b
    to: done
    guard: { kind: always }
terminalStates:
  - done
`;

const roots: string[] = [];

function deferred(): { promise: Promise<void>; resolve: () => void } {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

function tempProject(): string {
    const root = mkdtempSync(join(tmpdir(), 'spur-r11-claim-race-'));
    mkdirSync(join(root, '.spur', 'workflows'), { recursive: true });
    roots.push(root);
    return root;
}

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function context(
    cwd: string,
    db: Awaited<ReturnType<typeof createMigratedDb>>,
    modelCalls: { count: number },
): WorkflowAppServiceContext {
    return {
        cwd,
        getDb: async () => db,
        agentService: () =>
            ({
                run: async () => {
                    modelCalls.count += 1;
                    return 0;
                },
            }) as unknown as AgentService,
        ruleService: () => ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
        hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
    };
}

describe('1555 R11 workflow receipt ownership CAS race', () => {
    test('uses the owner epoch from the initial eligibility snapshot without adopting a later read', async () => {
        const root = tempProject();
        const workflowPath = join(root, '.spur', 'workflows', 'r11-eligibility-race.yaml');
        writeFileSync(workflowPath, TWO_HOST_STAGES);
        const db = await createMigratedDb({ url: ':memory:' });
        const service = new WorkflowAppService(context(root, db, { count: 0 }));
        const runId = 'r11-eligibility-race';
        expect((await service.run(workflowPath, { runId, vars: { executor: 'host' } })).status).toBe('paused');
        const workItemPath = join(root, '.spur', 'run', runId, 'work-item.json');
        const workItem = readFileSync(workItemPath, 'utf8');
        const originalRead = RunDao.prototype.traceRowById;
        let yielded = false;
        let advanced: Awaited<ReturnType<typeof originalRead>>;
        RunDao.prototype.traceRowById = async function (id, includeResumeOwner) {
            const row = await originalRead.call(this, id, includeResumeOwner);
            if (id === runId && !yielded) {
                yielded = true;
                // Model a newer pause with the same state/cursor: only the owner epoch can
                // distinguish it. A second eligibility read must not adopt this new epoch.
                await db.run('UPDATE runs SET owner_attempt = ? WHERE id = ?', 'newer-pause-owner', runId);
                advanced = await originalRead.call(this, id);
            }
            return row;
        };
        try {
            const result = await Promise.allSettled([
                service.continuePaused(runId, {
                    receipt: {
                        runId,
                        state: 'a',
                        executor: 'host',
                        outcome: 'done',
                        startedAt: '2026-12-08T10:00:00.000Z',
                        finishedAt: '2026-12-08T10:01:00.000Z',
                        files: [],
                        reason: null,
                    },
                }),
            ]);
            expect(result[0]?.status).toBe('rejected');
            expect(await originalRead.call(new RunDao(db), runId)).toEqual(advanced);
            expect(readFileSync(workItemPath, 'utf8')).toBe(workItem);
        } finally {
            RunDao.prototype.traceRowById = originalRead;
            db.close();
        }
    });

    test('returns one winner when two callers reuse the same owner token', async () => {
        const db = await createMigratedDb({ url: ':memory:' });
        const run = await new RunDao(db).open({ status: 'paused' });
        const dao = new RunDao(db);
        await new DbWorkflowPersistenceAdapter(db).loadRun(run.id);

        const results = await Promise.all([
            dao.claimResumeOwnership(run.id, { attemptId: 'same-token' }, ['paused'], { previousOwnerAttempt: null }),
            dao.claimResumeOwnership(run.id, { attemptId: 'same-token' }, ['paused'], { previousOwnerAttempt: null }),
        ]);

        expect(results.filter(Boolean)).toHaveLength(1);
        const row = await dao.traceRowById(run.id);
        expect(row?.status).toBe('running');
        const owner = await db.queryFirst<{ owner_attempt: string | null }>(
            'SELECT owner_attempt FROM runs WHERE id = ?',
            run.id,
        );
        expect(owner?.owner_attempt).toBe('same-token');
        db.close();
    });

    test('rejects a stale A receipt after the winner advances and pauses at B without mutating B', async () => {
        const root = tempProject();
        const workflowPath = join(root, '.spur', 'workflows', 'r11-claim-race.yaml');
        writeFileSync(workflowPath, TWO_HOST_STAGES);
        const db = await createMigratedDb({ url: ':memory:' });
        const modelCalls = { count: 0 };
        const service = new WorkflowAppService(context(root, db, modelCalls));
        const runId = 'r11-claim-race-run';
        const initial = await service.run(workflowPath, {
            runId,
            vars: { executor: 'host' },
        });
        expect(initial.status).toBe('paused');
        expect(initial.finalState).toBe('a');
        expect(initial.pause?.kind).toBe('input');
        if (initial.pause?.kind !== 'input') throw new Error('initial run did not produce a host work item');

        const receiptA = {
            runId,
            state: 'a',
            executor: 'host' as const,
            outcome: 'done' as const,
            startedAt: '2026-12-08T10:00:00.000Z',
            finishedAt: '2026-12-08T10:01:00.000Z',
            files: [],
            reason: null,
        };
        const workItemPath = join(root, '.spur', 'run', runId, 'work-item.json');
        const workItemA = readFileSync(workItemPath, 'utf8');
        const persistence = new DbWorkflowPersistenceAdapter(db);
        const runDao = new RunDao(db);
        const before = await runDao.traceRowById(runId);
        const beforeState = await persistence.loadCurrentState(runId);
        expect(before?.status).toBe('paused');
        expect(beforeState).toBe('a');

        const firstClaimEntered = deferred();
        const secondClaimEntered = deferred();
        const firstResumeReturnedB = deferred();
        const prototype = RunDao.prototype;
        const originalClaim = prototype.claimResumeOwnership;
        let claimCalls = 0;

        prototype.claimResumeOwnership = async function (this: RunDao, run: string, owner, expectedStatuses, cursor) {
            claimCalls += 1;
            if (claimCalls === 1) {
                firstClaimEntered.resolve();
                await secondClaimEntered.promise;
            } else if (claimCalls === 2) {
                secondClaimEntered.resolve();
                await firstResumeReturnedB.promise;
            }
            return await originalClaim.call(this, run, owner, expectedStatuses, cursor);
        };

        try {
            const firstPromise = service
                .continuePaused(runId, { receipt: receiptA, resumeOwner: { attemptId: 'r11-winner' } })
                .then(
                    (result) => {
                        firstResumeReturnedB.resolve();
                        return result;
                    },
                    (error: unknown) => {
                        firstResumeReturnedB.resolve();
                        throw error;
                    },
                );
            await firstClaimEntered.promise;

            // The second caller starts only after the first reaches the claim gate, so its
            // receipt/state/work-item prechecks all observe the same A pause.
            const secondPromise = service.continuePaused(runId, {
                receipt: receiptA,
                resumeOwner: { attemptId: 'r11-stale' },
            });
            await secondClaimEntered.promise;
            const firstResult = await firstPromise;
            expect(firstResult.status).toBe('paused');
            expect(firstResult.finalState).toBe('b');
            expect(firstResult.pause?.kind).toBe('input');

            const workItemB = readFileSync(workItemPath, 'utf8');
            const runRoot = join(root, '.spur', 'run', runId);
            const handoffRoot = join(runRoot, 'handoffs');
            const receiptRoot = join(runRoot, 'receipts');
            const evidencePaths = [
                ...readdirSync(handoffRoot).map((name) => join(handoffRoot, name)),
                ...readdirSync(receiptRoot).map((name) => join(receiptRoot, name)),
            ];
            const evidence = evidencePaths.map((path) => [path, readFileSync(path, 'utf8')] as const);
            const rowB = await runDao.traceRowById(runId);
            const stateB = await persistence.loadCurrentState(runId);
            expect(rowB?.status).toBe('paused');
            expect(stateB).toBe('b');
            expect(workItemB).not.toBe(workItemA);

            const stale = await Promise.allSettled([secondPromise]);
            expect(stale[0]?.status).toBe('rejected');
            if (stale[0]?.status === 'rejected') {
                expect(String(stale[0].reason)).toContain('could not be claimed');
            }

            // The stale A receipt lost after the winner's B pause: no receipt/handoff/state
            // write from the loser may perturb the winning B snapshot.
            expect(await runDao.traceRowById(runId)).toEqual(rowB);
            expect(await persistence.loadCurrentState(runId)).toBe(stateB);
            expect(readFileSync(workItemPath, 'utf8')).toBe(workItemB);
            expect([
                ...readdirSync(handoffRoot).map((name) => join(handoffRoot, name)),
                ...readdirSync(receiptRoot).map((name) => join(receiptRoot, name)),
            ]).toEqual(evidencePaths);
            for (const [path, contents] of evidence) expect(readFileSync(path, 'utf8')).toBe(contents);
            expect(modelCalls.count).toBe(0);
            expect(claimCalls).toBe(2);
        } finally {
            // Release every gate before restoring the prototype, including failure paths, so a
            // diagnostic assertion cannot strand a pending resume or leak the monkeypatch.
            secondClaimEntered.resolve();
            firstResumeReturnedB.resolve();
            prototype.claimResumeOwnership = originalClaim;
        }
    }, 15_000);
});
