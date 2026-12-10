/**
 * 1278 failure-first E2E: the registered Codex driver, a real replay child, the warm dispatcher,
 * AgentService and the workflow action validator. Only process launch is redirected.
 *
 * A native `failed` or `interrupted` status must not become a successful task result, even when
 * the expected artifact was written. An unqualified version falls back once. Two successful keyed
 * tasks share one process, one native thread id and distinct native turn ids.
 */
import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import { AiRunner, type TurnOutcome, type TurnSession } from '@gobing-ai/ts-ai-runner';
import { NodeProcessExecutor, type PipeProcess, type PipeProcessOptions } from '@gobing-ai/ts-runtime';
import { type AgentRunDeps, AgentService } from '../../src/services/agent-service';
import { createLoopWarmPool, warmPoolHolder } from '../../src/services/warm-session-pool';
import { createWarmTurnDispatcher, type TurnReceipt } from '../../src/services/warm-turn-dispatch';
import { WorkflowAppService, type WorkflowAppServiceContext } from '../../src/services/workflow-service';
import { FRESH_SESSION_ROLES } from '../../src/workflow/fleet-dispatch';
import { readFleetWorkItemResult, runFleetWorkItem, writeFleetWorkItem } from '../../src/workflow/fleet-work-item';

const THREAD = '01a1705e-c0ab-7ab1-aa00-9f3e09be957a';
const TURN_IDS = ['01a1705e-c10f-71b2-b1f3-2ef7b4570cfe', '01a1705e-d0a4-7fd2-8171-8194a14bd2e8'] as const;
const FAILED_THREAD = '01a1705e-8422-7252-9036-f4722755605a';
const FAILED_TURN = '01a1705e-8485-7af2-9257-c160a1c6bc18';
const INTERRUPTED_THREAD = '01a1705e-7c14-7252-b522-83c36a064a81';
const INTERRUPTED_TURN = '01a1705e-7c7a-7363-b409-c97aaf7275bf';

test('1558: injected pool preserves two member question rounds across workflow recreation', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'warm-member-rounds-'));
    const db = await createMigratedDb({ url: ':memory:' });
    const executor = new CodexReplayExecutor('questions');
    const runner = new AiRunner({ processExecutor: executor });
    const pooled = createLoopWarmPool<TurnSession>(60_000);
    const binding = { memberId: 'fixture-member', ownerEpoch: 1, occupantGeneration: 1 };
    const turn = createWarmTurnDispatcher({
        openSession: async (_agent, policy) =>
            runner.openTurnSession('codex', {
                policy,
                binary: { path: 'codex', version: '0.164.0' },
            }),
        holder: warmPoolHolder(
            pooled.pool,
            {
                memberId: binding.memberId,
                workspace: cwd,
                role: 'member',
                policyDigest: 'loop-default',
            },
            binding,
        ),
        binding,
        freshRoles: FRESH_SESSION_ROLES,
    });
    const agent = new AgentService({
        cwd,
        env: {},
        getDb: async () => db,
        output: { write: () => {}, error: () => {} },
    });
    const runTraced = agent.runTraced.bind(agent);
    agent.runTraced = (prompt, flags, _deps, execution) =>
        runTraced(prompt, flags, resolutionDeps(runner), {
            ...execution,
            dispatchTurn: turn.dispatchTurn,
        });
    const service = () =>
        new WorkflowAppService({
            cwd,
            getDb: async () => db,
            agentService: () => agent,
            ruleService: () => ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }),
            hitlResponder: () => ({ respond: async () => ({ value: '' }) }),
        } as unknown as WorkflowAppServiceContext);
    try {
        const first = await service()
            .memberContinuation()
            .runStage({
                runId: 'warm-member',
                workdir: cwd,
                state: 'implement',
                messageId: 'fixture-task',
                memberId: binding.memberId,
                agent: 'codex',
                options: { input: 'Answer the fixture questions.', role: 'coder', capture: true },
                vars: {},
            });
        expect(first.run.status).toBe('paused');
        expect(first.prompt).toBe('Question 1?');
        const second = await service().memberContinuation().continuePaused('warm-member', { answerText: 'main' });
        expect(second.runId).toBe('warm-member');
        expect(second.status).toBe('paused');
        expect(await service().memberContinuation().pendingGate('warm-member')).toMatchObject({
            prompt: 'Question 2?',
        });
        const terminal = await service().memberContinuation().continuePaused('warm-member', { answerText: 'release' });
        expect(terminal.runId).toBe('warm-member');
        expect(terminal.status).toBe('done');
        expect(executor.launches).toHaveLength(1);
        expect(pooled.pool.size()).toBe(1);
        expect(() => readFileSync(join(cwd, '.spur/run/warm-member/member-question.md'), 'utf8')).toThrow();
        const receiptDir = join(import.meta.dir, '../../../../.spur/run');
        mkdirSync(receiptDir, { recursive: true });
        writeFileSync(
            join(receiptDir, '1558-warm-member-rounds-receipt.json'),
            JSON.stringify(
                {
                    schemaVersion: 1,
                    fixture: true,
                    pass: true,
                    runId: terminal.runId,
                    status: terminal.status,
                    processCount: executor.launches.length,
                    turn: turn.lastTurn(),
                },
                null,
                2,
            ),
        );
    } finally {
        await pooled.dispose();
        await db.close();
        rmSync(cwd, { recursive: true, force: true });
    }
}, 30_000);

class CodexReplayExecutor extends NodeProcessExecutor {
    readonly launches: Array<{ command: string; args: string[]; pid: number | null }> = [];

    constructor(private readonly scenario: string) {
        super();
    }

    override runStreaming(options: PipeProcessOptions): PipeProcess {
        const child = super.runStreaming({
            ...options,
            command: process.execPath,
            args: [join(import.meta.dir, '../fixtures/codex-warm/replay.ts'), this.scenario],
        });
        this.launches.push({ command: options.command, args: options.args ?? [], pid: child.pid });
        return child;
    }
}

function resolutionDeps(runner: AiRunner): AgentRunDeps {
    return {
        runner,
        detector: {
            detectOne: async () => ({ name: 'codex', installed: true, version: '0.164.0', channels: [], error: null }),
        } as unknown as AgentRunDeps['detector'],
        doctorRunner: {
            runOne: async () => ({
                agent: 'codex',
                installed: true,
                version: '0.164.0',
                authenticated: 'authenticated',
                usable: true,
                tier: 1,
                channels: [],
                error: null,
            }),
        } as unknown as AgentRunDeps['doctorRunner'],
    };
}

for (const scenario of [
    'plain',
    'missing-artifact',
    'failed',
    'interrupted',
    'exit-after-accept',
    'unqualified',
    'deadline',
]) {
    test(`1278 keyed Codex work through the action contract: ${scenario}`, async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'codex-warm-work-'));
        const db = await createMigratedDb({ url: ':memory:' });
        const executor = new CodexReplayExecutor(scenario === 'deadline' ? 'cancel' : scenario);
        const runner = new AiRunner({ processExecutor: executor });
        let fallbackCalls = 0;
        let deadlineBudget: number | undefined;
        runner.runPromptCommand = async () => {
            fallbackCalls++;
            writeFileSync(join(cwd, 'artifact-1.txt'), 'fallback');
            return { exitCode: 0, stdout: 'fallback', stderr: '', durationMs: 1 };
        };
        const service = new AgentService({ cwd, env: {}, output: { write: () => {}, error: () => {} } });
        const binding = { memberId: 'member-codex', ownerEpoch: 4, occupantGeneration: 9 };
        const pooled = createLoopWarmPool<TurnSession>(60_000);
        let openCalls = 0;
        const outcomes: TurnOutcome[] = [];
        const receipts: TurnReceipt[] = [];
        const turn = createWarmTurnDispatcher({
            openSession: async (agent, policy) => {
                expect(agent).toBe('codex');
                openCalls++;
                return runner.openTurnSession('codex', {
                    policy,
                    binary: { path: 'codex', version: scenario === 'unqualified' ? '0.155.1' : '0.164.0' },
                    handshakeTimeoutMs: 5_000,
                });
            },
            holder: warmPoolHolder(
                pooled.pool,
                {
                    memberId: binding.memberId,
                    workspace: cwd,
                    role: 'member',
                    policyDigest: 'loop-default',
                },
                binding,
            ),
            binding,
            freshRoles: FRESH_SESSION_ROLES,
        });
        try {
            const count = scenario === 'plain' || scenario === 'missing-artifact' ? 2 : 1;
            for (let index = 1; index <= count; index++) {
                const state = `task-${index}`;
                const requestId = `request-${index}`;
                const artifact = `artifact-${index}.txt`;
                await writeFleetWorkItem(
                    cwd,
                    'parent',
                    state,
                    {
                        role: 'coder',
                        input: `Replay turn ${index}\nREPLAY_ARTIFACT ${join(cwd, artifact)}`,
                        expectFile: artifact,
                        ...(scenario === 'deadline' ? { timeoutMs: 250 } : {}),
                    },
                    {},
                );
                const result = await runFleetWorkItem({
                    cwd,
                    recipient: binding.memberId,
                    key: `parent/${state}`,
                    messageId: requestId,
                    flags: { agent: 'codex', 'run-id': `child-${index}`, 'execution-id': `execution-${index}` },
                    service,
                    runDeps: resolutionDeps(runner),
                    getDb: async () => db,
                    turn: {
                        ...turn,
                        dispatchTurn: async (context) => {
                            if (scenario === 'deadline') {
                                deadlineBudget = context.timeoutMs;
                                expect(deadlineBudget).toBe(250);
                            }
                            const dispatched = await turn.dispatchTurn(context);
                            if (dispatched.kind === 'warm') {
                                expect(dispatched.outcome.correlation).toMatchObject({
                                    runId: `child-${index}`,
                                    requestId,
                                    attempt: 0,
                                });
                                outcomes.push(dispatched.outcome);
                            } else {
                                expect(scenario).toBe('unqualified');
                                expect(dispatched.reason).toBe('unqualified-version');
                            }
                            return dispatched;
                        },
                    },
                });
                if (scenario === 'deadline') expect(deadlineBudget).toBe(250);
                const succeeds =
                    scenario === 'plain' ||
                    scenario === 'unqualified' ||
                    (scenario === 'missing-artifact' && index === 1);
                expect(result?.ok).toBe(succeeds);
                expect(await readFleetWorkItemResult(cwd, 'parent', state)).toEqual(result);
                const receipt = turn.lastTurn();
                expect(receipt, JSON.stringify(result)).toMatchObject({ ...binding, requestId, attempt: 0 });
                expect(result?.data?.turn).toEqual(receipt);
                if (receipt !== undefined) receipts.push(receipt);
                if (scenario === 'unqualified') {
                    expect(receipt).toMatchObject({ mode: 'one-shot', fallbackReason: 'unqualified-version' });
                } else if (scenario === 'failed') {
                    expect(outcomes[0]?.kind).toBe('failure');
                    expect(receipt).toMatchObject({
                        mode: 'warm',
                        nativeOutcome: 'failure',
                        nativeSessionId: FAILED_THREAD,
                        nativeTurnId: FAILED_TURN,
                    });
                    expect(readFileSync(join(cwd, artifact), 'utf8')).toBe('alpha');
                    expect(result?.ok).toBe(false);
                } else if (scenario === 'interrupted' || scenario === 'deadline') {
                    expect(outcomes[0]?.kind).toBe('interrupted');
                    expect(receipt).toMatchObject({
                        mode: 'warm',
                        nativeOutcome: 'interrupted',
                        nativeSessionId: INTERRUPTED_THREAD,
                        nativeTurnId: INTERRUPTED_TURN,
                    });
                    expect(result?.ok).toBe(false);
                } else if (scenario === 'exit-after-accept') {
                    expect(outcomes[0]?.kind).toBe('outcome-unknown');
                    expect(outcomes[0]?.acceptedAt).toBeDefined();
                    expect(receipt).toMatchObject({ mode: 'warm', nativeOutcome: 'outcome-unknown' });
                    expect(result?.ok).toBe(false);
                } else {
                    expect(receipt).toMatchObject({
                        mode: 'warm',
                        nativeOutcome: 'success',
                        nativeSessionId: THREAD,
                        nativeTurnId: TURN_IDS[index - 1],
                        acceptedAt: expect.any(String),
                    });
                    if (succeeds) {
                        expect(readFileSync(join(cwd, artifact), 'utf8')).toBe(index === 1 ? 'alpha' : 'beta');
                    } else {
                        expect(result?.data).toMatchObject({ outcome: 'contract-violation', contract: 'expectFile' });
                    }
                }
            }
            expect(openCalls).toBe(1);
            expect(fallbackCalls).toBe(scenario === 'unqualified' ? 1 : 0);
            expect(executor.launches).toHaveLength(scenario === 'unqualified' ? 0 : 1);
            if (scenario !== 'unqualified') {
                expect(executor.launches[0]).toMatchObject({ command: 'codex', pid: expect.any(Number) });
                expect(executor.launches[0]?.args).toEqual(['app-server']);
            }
            if (count === 2) {
                expect(receipts[0]?.nativeSessionId).toBe(receipts[1]?.nativeSessionId);
                expect(receipts[0]?.nativeTurnId).not.toBe(receipts[1]?.nativeTurnId);
                expect(outcomes[0]?.turnId).not.toBe(outcomes[1]?.turnId);
                expect(receipts[0]?.policyDigest).toBe(receipts[1]?.policyDigest);
            }
            if (scenario === 'deadline') {
                const receiptDir = join(import.meta.dir, '../../../../.spur/run');
                mkdirSync(receiptDir, { recursive: true });
                writeFileSync(
                    join(receiptDir, '1558-warm-action-deadline-receipt.json'),
                    JSON.stringify(
                        {
                            fixture: true,
                            pass: true,
                            timeoutMs: 250,
                            receipts,
                            outcomes,
                            processCount: executor.launches.length,
                        },
                        null,
                        2,
                    ),
                );
            }
        } finally {
            await pooled.dispose();
            db.close();
            rmSync(cwd, { recursive: true, force: true });
        }
    }, 20_000);
}

test.each(['cancel', 'deadline'] as const)(
    '1558 %s resolves only after the native interrupted completion',
    async (mode) => {
        const executor = new CodexReplayExecutor('cancel');
        const runner = new AiRunner({ processExecutor: executor });
        const opened = await runner.openTurnSession('codex', {
            policy: { workspace: '/tmp', role: 'coder' },
            binary: { path: 'codex', version: '0.164.0' },
            handshakeTimeoutMs: 5_000,
        });
        expect(opened.ok).toBe(true);
        if (!opened.ok) return;
        try {
            const handle = opened.session.startTurn({
                prompt: 'count slowly',
                correlation: { runId: 'run-1278', executionId: 'exec-1278', requestId: 'req-1278', attempt: 1 },
                ...(mode === 'deadline' ? { timeoutMs: 250 } : {}),
            });
            const accepted = await handle.accepted;
            expect(accepted).not.toBeNull();
            const outcome =
                mode === 'cancel'
                    ? await handle.cancel('operator cancelled', { graceMs: 2_000 })
                    : await handle.outcome;
            expect(outcome.kind).toBe('interrupted');
            expect(outcome.nativeSessionId).toBe(INTERRUPTED_THREAD);
            expect(outcome.nativeTurnId).toBe(INTERRUPTED_TURN);
            expect(executor.launches).toHaveLength(1);
        } finally {
            await opened.session.close();
        }
    },
    20_000,
);
