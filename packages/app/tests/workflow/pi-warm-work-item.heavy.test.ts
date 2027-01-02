/**
 * 1277 failure-first E2E: the registered Pi driver, real child, warm dispatcher, AgentService
 * and workflow action validator. Only process launch is redirected to a captured RPC replay.
 * Acceptance/agent_end must not certify completion; bad framing cannot trigger replay; an
 * unqualified version must fall back once. Successful turns must keep one pid and distinct keys.
 */
import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import { AiRunner, type TurnOutcome, type TurnSession } from '@gobing-ai/ts-ai-runner';
import { NodeProcessExecutor, type PipeProcess, type PipeProcessOptions } from '@gobing-ai/ts-runtime';
import { type AgentRunDeps, AgentService } from '../../src/services/agent-service';
import { piMemberDriver } from '../../src/services/pi-member';
import { createLoopWarmPool, warmPoolHolder } from '../../src/services/warm-session-pool';
import { createWarmTurnDispatcher, type TurnReceipt } from '../../src/services/warm-turn-dispatch';
import { WorkflowAppService, type WorkflowAppServiceContext } from '../../src/services/workflow-service';
import { FRESH_SESSION_ROLES } from '../../src/workflow/fleet-dispatch';
import { readFleetWorkItemResult, runFleetWorkItem, writeFleetWorkItem } from '../../src/workflow/fleet-work-item';

class PiReplayExecutor extends NodeProcessExecutor {
    readonly launches: Array<{ command: string; args: string[]; pid: number | null }> = [];

    constructor(private readonly scenario: string) {
        super();
    }

    override runStreaming(options: PipeProcessOptions): PipeProcess {
        const child = super.runStreaming({
            ...options,
            command: process.execPath,
            args: [join(import.meta.dir, '../fixtures/pi-warm/replay.ts'), this.scenario],
        });
        this.launches.push({ command: options.command, args: options.args ?? [], pid: child.pid });
        return child;
    }
}

function resolutionDeps(runner: AiRunner): AgentRunDeps {
    return {
        runner,
        detector: {
            detectOne: async () => ({ name: 'pi', installed: true, version: '0.87.1', channels: [], error: null }),
        } as unknown as AgentRunDeps['detector'],
        doctorRunner: {
            runOne: async () => ({
                agent: 'pi',
                installed: true,
                version: '0.87.1',
                authenticated: 'authenticated',
                usable: true,
                tier: 1,
                channels: [],
                error: null,
            }),
        } as unknown as AgentRunDeps['doctorRunner'],
    };
}

test('1558: injected pool preserves two member question rounds across workflow recreation', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'warm-member-rounds-'));
    const db = await createMigratedDb({ url: ':memory:' });
    const executor = new PiReplayExecutor('questions');
    const runner = new AiRunner({ processExecutor: executor });
    const pooled = createLoopWarmPool<TurnSession>(60_000);
    const binding = { memberId: 'fixture-member', ownerEpoch: 1, occupantGeneration: 1 };
    const turn = createWarmTurnDispatcher({
        openSession: async (_agent, policy) =>
            runner.openTurnSession('pi', {
                policy,
                driver: piMemberDriver(),
                binary: { path: 'pi', version: '0.87.1' },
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
                agent: 'pi',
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

for (const scenario of [
    'accepted-exit',
    'malformed',
    'rejected',
    'unqualified',
    'missing-artifact',
    'plain',
    'fragmented',
]) {
    test(`1277 keyed Pi work through the action contract: ${scenario}`, async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'pi-warm-work-'));
        const db = await createMigratedDb({ url: ':memory:' });
        const executor = new PiReplayExecutor(scenario);
        const runner = new AiRunner({ processExecutor: executor });
        // The one-shot fallback is an IO boundary too: prove it runs exactly once, without a model.
        let fallbackCalls = 0;
        runner.runPromptCommand = async () => {
            fallbackCalls++;
            writeFileSync(join(cwd, 'artifact-1.txt'), 'fallback');
            return { exitCode: 0, stdout: 'fallback', stderr: '', durationMs: 1 };
        };
        const service = new AgentService({ cwd, env: {}, output: { write: () => {}, error: () => {} } });
        const binding = { memberId: 'member-pi', ownerEpoch: 4, occupantGeneration: 9 };
        let session: TurnSession | undefined;
        let openCalls = 0;
        const outcomes: TurnOutcome[] = [];
        const receipts: TurnReceipt[] = [];
        const turn = createWarmTurnDispatcher({
            openSession: async (agent, policy) => {
                expect(agent).toBe('pi');
                openCalls++;
                // No handshake budget: a local 2s raced a loaded host's child spawn and flaked.
                return runner.openTurnSession('pi', {
                    policy,
                    binary: { path: 'pi', version: scenario === 'unqualified' ? '1.4.0' : '0.87.1' },
                });
            },
            holder: {
                turnSession: () => session,
                turnBinding: () => (session === undefined ? undefined : binding),
                adoptTurnSession: (opened) => {
                    session = opened;
                },
                closeTurnSession: async () => {
                    await session?.close();
                    session = undefined;
                },
            },
            binding,
            freshRoles: FRESH_SESSION_ROLES,
        });
        try {
            const count = ['plain', 'fragmented', 'missing-artifact'].includes(scenario) ? 2 : 1;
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
                    },
                    {},
                );
                const result = await runFleetWorkItem({
                    cwd,
                    recipient: binding.memberId,
                    key: `parent/${state}`,
                    messageId: requestId,
                    flags: { agent: 'pi', 'run-id': `child-${index}`, 'execution-id': `execution-${index}` },
                    service,
                    runDeps: resolutionDeps(runner),
                    getDb: async () => db,
                    turn: {
                        ...turn,
                        dispatchTurn: async (context) => {
                            const dispatched = await turn.dispatchTurn(context);
                            if (dispatched.kind === 'warm') {
                                expect(dispatched.outcome.correlation).toMatchObject({
                                    runId: `child-${index}`,
                                    requestId,
                                    attempt: 0,
                                });
                                outcomes.push(dispatched.outcome);
                            } else {
                                expect(['unqualified', 'rejected']).toContain(scenario);
                                expect(dispatched.reason).toBe(
                                    scenario === 'unqualified' ? 'unqualified-version' : 'not-started',
                                );
                            }
                            return dispatched;
                        },
                    },
                });
                const succeeds =
                    ['plain', 'fragmented', 'unqualified', 'rejected'].includes(scenario) ||
                    (scenario === 'missing-artifact' && index === 1);
                // Carry the verdict payload: an intermittent miss here is otherwise invisible
                // (only `false` vs `true`), which costs a full-suite rerun to diagnose.
                const verdict = JSON.stringify({ error: result?.error, data: result?.data, outcomes });
                expect(result?.ok, verdict).toBe(succeeds);
                expect(await readFleetWorkItemResult(cwd, 'parent', state)).toEqual(result);
                const receipt = turn.lastTurn();
                expect(receipt).toMatchObject({ ...binding, requestId, attempt: 0 });
                expect(result?.data?.turn).toEqual(receipt);
                if (receipt !== undefined) receipts.push(receipt);
                if (scenario === 'accepted-exit') {
                    expect(outcomes[0]?.kind, JSON.stringify(outcomes)).toBe('outcome-unknown');
                    expect(outcomes[0]?.acceptedAt).toBeDefined();
                } else if (scenario === 'malformed') {
                    expect(outcomes[0]?.kind).toBe('contract-violation');
                } else if (scenario === 'unqualified' || scenario === 'rejected') {
                    expect(receipt).toMatchObject({
                        mode: 'one-shot',
                        // The warm attempt settled not-started upstream; the fallback receipt
                        // carries that classification (outcomes[] stays empty — no warm result).
                        ...(scenario === 'rejected' ? { nativeOutcome: 'not-started' as const } : {}),
                        fallbackReason: scenario === 'unqualified' ? 'unqualified-version' : 'not-started',
                    });
                } else {
                    expect(receipt).toMatchObject({
                        mode: 'warm',
                        nativeOutcome: 'success',
                        acceptedAt: expect.any(String),
                    });
                    if (succeeds)
                        expect(readFileSync(join(cwd, artifact), 'utf8')).toBe(index === 1 ? 'alpha' : 'beta');
                    else expect(result?.data).toMatchObject({ outcome: 'contract-violation', contract: 'expectFile' });
                }
            }
            expect(openCalls).toBe(1);
            expect(fallbackCalls).toBe(['unqualified', 'rejected'].includes(scenario) ? 1 : 0);
            expect(executor.launches).toHaveLength(scenario === 'unqualified' ? 0 : 1);
            if (scenario !== 'unqualified') {
                expect(executor.launches[0]).toMatchObject({ command: 'pi', pid: expect.any(Number) });
                expect(executor.launches[0]?.args).toEqual(['--mode', 'rpc', '--no-session']);
            }
            if (count === 2) {
                expect(outcomes[0]?.turnId).not.toBe(outcomes[1]?.turnId);
                expect(receipts[0]?.policyDigest).toBe(receipts[1]?.policyDigest);
                // Pi's command echo supplies local correlation; no native session/turn id is invented.
                expect(outcomes.map((outcome) => outcome.nativeTurnId)).toEqual([undefined, undefined]);
            }
        } finally {
            await session?.close();
            db.close();
            rmSync(cwd, { recursive: true, force: true });
        }
    }, 15_000);
}
