import { afterAll, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentFleet } from '@gobing-ai/spur-config';
import { applyCliMigrations, RunDao } from '@gobing-ai/spur-domain';
import { validateAgentId } from '@gobing-ai/ts-ai-runner';
import { createDbAdapter } from '@gobing-ai/ts-db';
import type { ActionRunContext } from '@gobing-ai/ts-dual-workflow-engine';
import type { PipeProcess, ProcessExecutor, ProcessOptions, ProcessResult } from '@gobing-ai/ts-runtime';
import type { A2aTaskOutcome } from '../../src/services/a2a-task-mapping';
import type { AgentRunInvocation, AgentRunTracedResult, AgentService } from '../../src/services/agent-service';
import type { FleetService, ResolvedFleetMember } from '../../src/services/fleet-service';
import { AgentRunActionRunner } from '../../src/workflow/actions/agent-run';
import type { FleetDispatchDeps } from '../../src/workflow/fleet-dispatch';
import { accepted, completed as completedTask, type FakeTasks, refused, unknownAfterWait } from '../support/a2a-fakes';

// A run writes `.spur/` under its cwd; a shared `/tmp/.spur` makes later runs treat `/tmp` as a project.
const TEST_CWD = mkdtempSync(join(tmpdir(), 'spur-test-cwd-'));
afterAll(() => rmSync(TEST_CWD, { recursive: true, force: true }));

function makeCtx(overrides: Partial<ActionRunContext> = {}): ActionRunContext {
    return { runId: 'test-1', stateOrNodeId: 's1', workdir: TEST_CWD, vars: {}, env: {}, ...overrides };
}

function invocation(overrides: Partial<AgentRunInvocation> = {}): AgentRunInvocation {
    return {
        agent: 'claude',
        source: 'default',
        command: 'claude',
        argv: ['-p', 'hello'],
        cwd: TEST_CWD,
        mode: 'text',
        outputMode: 'buffered',
        continue: false,
        stdinInteractive: false,
        ...overrides,
    };
}

function svcWithRunTraced(result: Partial<AgentRunTracedResult>): AgentService {
    return { runTraced: async () => ({ exitCode: 0, stdout: '', ...result }) } as unknown as AgentService;
}

/** AgentService whose runTraced records that the traditional subprocess path ran. */
function subprocessSpy(): { svc: AgentService; calls: () => number } {
    let n = 0;
    return {
        svc: {
            runTraced: async () => {
                n += 1;
                return { exitCode: 0, stdout: '', invocation: invocation() };
            },
        } as unknown as AgentService,
        calls: () => n,
    };
}

function member(overrides: Partial<ResolvedFleetMember> = {}): ResolvedFleetMember {
    return {
        instanceId: 'proj-coder',
        localId: 'coder',
        role: 'coder',
        executor: 'claude',
        enabled: true,
        writeCapable: true,
        capabilityState: 'enforced',
        ...overrides,
    };
}

/** One recorded dispatch, synthesized from the dispatch service's send call. */
interface RecordedDispatch {
    member: string;
    fromId: string;
    body: string;
    requestKey?: string;
    taskId?: string;
    parentRunId?: string;
}

/** Fleet deps plus the recorded dispatches, so a test can assert what was sent. */
type FleetDepsHandle = FleetDispatchDeps & { dispatchCalls: RecordedDispatch[] };

/**
 * Fleet deps over fakes, driving the REAL dispatchToFleet: the prompt artifact
 * lands in the temp workdir, the receipt is a value, and nothing blocks.
 *
 * `writeArtifact` mimics the member producing its declared result artifact on a
 * `completed` receipt (the post-condition check reads the filesystem, not the receipt).
 */
function fleetDeps(
    workdir: string,
    opts: {
        receipt?: A2aTaskOutcome;
        members?: ResolvedFleetMember[];
        declaration?: AgentFleet | null;
        writeArtifact?: string;
        /** 1765: also settle the member's work-item result so an addressed stage completes. */
        writeResultFor?: string;
    } = {},
): FleetDepsHandle {
    let tick = 0;
    const dispatchCalls: RecordedDispatch[] = [];
    return {
        fleet: {
            load: async () =>
                opts.declaration !== undefined
                    ? opts.declaration
                    : ({ enabled: true, strategy: 'rest', members: [] } as unknown as AgentFleet),
            resolve: async () => ({
                projectPath: workdir,
                enabled: true,
                members: opts.members ?? [member()],
                missing: [],
            }),
        } as unknown as FleetService,
        tasks: {
            send: async (target, message, options = {}) => {
                dispatchCalls.push({
                    member: target.instanceId,
                    fromId: message.from,
                    body: message.body,
                    ...(options.requestKey !== undefined ? { requestKey: options.requestKey } : {}),
                    ...(options.taskId !== undefined ? { taskId: options.taskId } : {}),
                    ...(options.parentRunId !== undefined ? { parentRunId: options.parentRunId } : {}),
                });
                return accepted('msg-fleet-1');
            },
            get: async () => null,
            awaitOutcome: async (): Promise<A2aTaskOutcome> => {
                const receipt = opts.receipt ?? completedTask('msg-fleet-1', { runId: 'run-1' });
                if (receipt.state === 'TASK_STATE_COMPLETED' && opts.writeArtifact !== undefined) {
                    const target = join(workdir, opts.writeArtifact);
                    mkdirSync(join(target, '..'), { recursive: true });
                    writeFileSync(target, 'verdict: pass');
                }
                if (receipt.state === 'TASK_STATE_COMPLETED' && opts.writeResultFor !== undefined) {
                    const prompts = join(workdir, '.spur/run', opts.writeResultFor, 'prompts');
                    if (existsSync(prompts)) {
                        for (const file of readdirSync(prompts)) {
                            if (file.endsWith('.execution.json')) {
                                writeFileSync(
                                    join(prompts, file.replace('.execution.json', '.result.json')),
                                    JSON.stringify({ ok: true, data: { answer: 'done' } }),
                                );
                            }
                        }
                    }
                }
                return receipt;
            },
        } as FakeTasks,
        now: () => (tick += 5),
        dispatchCalls,
    };
}

function newRunner(svc: AgentService, deps?: FleetDispatchDeps): AgentRunActionRunner {
    return deps === undefined
        ? new AgentRunActionRunner(svc)
        : new AgentRunActionRunner(svc, undefined, undefined, {}, deps);
}

describe('agent.run fleet executor surface (0942/ADR-126, G71 R2/R5)', () => {
    test('R4: a fleet success row carries the shared subprocess evidence keys plus fleet-only identity ids', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-'));
        try {
            // Subprocess baseline row (default path, untouched by this task). The
            // fake executor writes the declared artifact so the subprocess contract
            // check passes and the row carries the same expectFile evidence.
            const baselineSvc = {
                runTraced: async () => {
                    mkdirSync(join(workdir, 'out'), { recursive: true });
                    writeFileSync(join(workdir, 'out', 'verdict.md'), 'verdict: pass');
                    return { exitCode: 0, stdout: '', invocation: invocation() };
                },
            } as unknown as AgentService;
            const baseline = await newRunner(baselineSvc).execute(
                { role: 'coder', input: 'hello', expectFile: 'out/verdict.md' },
                makeCtx({ workdir }),
            );
            expect(baseline.ok).toBe(true);
            const baseData = baseline.data as Record<string, unknown>;
            expect(baseData.exitCode).toBe(0);

            const fleet = await newRunner(
                svcWithRunTraced({ invocation: invocation() }),
                fleetDeps(workdir, { writeArtifact: 'out/verdict.md' }),
            ).execute(
                { role: 'coder', input: 'hello', expectFile: 'out/verdict.md' },
                makeCtx({ workdir, vars: { executor: 'fleet' } }),
            );
            expect(fleet.ok).toBe(true);
            const data = fleet.data as Record<string, unknown>;
            // Shared evidence keys — who ran and usage availability are recorded by
            // BOTH surfaces for the same declared contract.
            for (const key of ['agent', 'usage']) {
                expect(baseData[key]).toBeDefined();
                expect(data[key]).toBeDefined();
            }
            expect(data.expectFile).toBe('out/verdict.md');
            expect(data.durationMs).toBeDefined();
            expect(data.reason).toBe('done');
            // Fleet-only identity columns (R4): the control-plane ids the design
            // adds. exitCode/invocation stay subprocess-transport-only: a member
            // dispatch has no child process, so those keys are absent.
            expect(data.surface).toBe('fleet');
            expect(data.memberId).toBe('proj-coder');
            expect(data.messageId).toBe('msg-fleet-1');
            expect(baseData.surface).toBeUndefined();
            expect(baseData.memberId).toBeUndefined();
            expect(baseData.messageId).toBeUndefined();
            expect(data.exitCode).toBeUndefined();
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('the fleet surface never spawns the traditional subprocess on success', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-'));
        try {
            const { svc, calls } = subprocessSpy();
            const result = await newRunner(svc, fleetDeps(workdir)).execute(
                { role: 'coder', input: 'hello' },
                makeCtx({ workdir, vars: { executor: 'fleet' } }),
            );
            expect(result.ok).toBe(true);
            expect(calls()).toBe(0);
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('R3: an unavailable fleet without a declared fallback fails explicitly with failed-agent', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-'));
        try {
            const { svc, calls } = subprocessSpy();
            const result = await newRunner(svc, fleetDeps(workdir, { declaration: null })).execute(
                { role: 'coder', input: 'hello' },
                makeCtx({ workdir, vars: { executor: 'fleet' } }),
            );
            expect(result.ok).toBe(false);
            expect(result.error).toContain('failed-agent');
            const data = result.data as Record<string, unknown>;
            expect(data.reason).toBe('failed-agent');
            expect(data.surface).toBe('fleet');
            // No silent downgrade: the subprocess path never ran.
            expect(calls()).toBe(0);
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('R3: executorFallback traditional reruns the stage on the traditional subprocess, naming why', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-'));
        try {
            const { svc, calls } = subprocessSpy();
            const result = await newRunner(svc, fleetDeps(workdir, { declaration: null })).execute(
                { role: 'coder', input: 'hello' },
                makeCtx({ workdir, vars: { executor: 'fleet', executorFallback: 'traditional' } }),
            );
            expect(result.ok).toBe(true);
            expect(calls()).toBe(1);
            const data = result.data as Record<string, unknown>;
            expect(typeof data.fallbackReason).toBe('string');
            expect(data.surface).toBeUndefined();
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('a resumed accepted fleet answer never falls back to a traditional duplicate writer', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-resume-fallback-'));
        try {
            const wbs = '1555-resume-fallback';
            mkdirSync(join(workdir, '.spur', 'run', wbs), { recursive: true });
            writeFileSync(
                join(workdir, '.spur', 'run', wbs, 'input-required.json'),
                `${JSON.stringify({
                    taskId: 'remote-task-1',
                    contextId: 'remote-context-1',
                    prompt: 'Which branch?',
                    memberId: 'p-remote',
                    round: 1,
                    runId: 'remote-run-1',
                })}\n`,
            );
            const { svc, calls } = subprocessSpy();
            const result = await newRunner(svc, fleetDeps(workdir, { declaration: null })).execute(
                { role: 'coder', input: 'hello' },
                makeCtx({
                    workdir,
                    vars: {
                        executor: 'fleet',
                        executorFallback: 'traditional',
                        wbs,
                        __hitlInput: 'main',
                    },
                }),
            );
            expect(result.ok).toBe(false);
            expect(result.error).toContain('traditional fallback is refused');
            expect(result.data).toMatchObject({
                surface: 'fleet',
                outcome: 'outcome-unknown',
                reason: 'accepted-unknown',
            });
            expect(calls()).toBe(0);
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('R3: a fleet-fallback contract violation carries both the terminal outcome and the fallback reason', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-'));
        try {
            // Fleet unavailable + declared fallback → the traditional subprocess
            // reruns and then violates its declared expectFile post-condition
            // (exit 0, file never written). The early contract-violation return
            // must still carry the fallbackReason stamp (P3#1) so the trace row
            // names BOTH the violated contract and why the subprocess ran.
            const { svc } = subprocessSpy();
            const result = await newRunner(svc, fleetDeps(workdir, { declaration: null })).execute(
                { role: 'coder', input: 'hello', expectFile: 'out/verdict.md' },
                makeCtx({ workdir, vars: { executor: 'fleet', executorFallback: 'traditional' } }),
            );
            expect(result.ok).toBe(false);
            const data = result.data as Record<string, unknown>;
            expect(data.outcome).toBe('contract-violation');
            expect(data.contract).toBe('expectFile');
            expect(data.observed).toBe('missing');
            expect(typeof data.fallbackReason).toBe('string');
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('default path is unchanged: without the run var the fleet deps are never consulted', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-'));
        try {
            const { svc, calls } = subprocessSpy();
            const deps = fleetDeps(workdir);
            const result = await newRunner(svc, deps).execute({ role: 'coder', input: 'hello' }, makeCtx({ workdir }));
            expect(result.ok).toBe(true);
            expect(calls()).toBe(1);
            expect(deps.dispatchCalls.length).toBe(0);
            expect((result.data as Record<string, unknown>).surface).toBeUndefined();
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('a matching role selector uses the declared fleet executor', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-role-'));
        try {
            const deps = fleetDeps(workdir);
            deps.tasks.awaitOutcome = async () => {
                writeFileSync(
                    join(workdir, '.spur/run/test-1/prompts/s1.result.json'),
                    JSON.stringify({ ok: true, data: { outcome: 'completed' } }),
                );
                return completedTask('msg-fleet-1', { runId: 'run-1' });
            };
            const { svc, calls } = subprocessSpy();
            const result = await newRunner(svc, deps).execute(
                { role: 'coder', agent: 'coder', input: 'hello' },
                makeCtx({ workdir, vars: { executor: 'fleet' } }),
            );
            expect(result.ok).toBe(true);
            expect(deps.dispatchCalls[0]?.member).toBe('proj-coder');
            expect(calls()).toBe(0);
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('a different role selector routes by the step role, never as a member address', async () => {
        // 2026-12-15 daily-improvement-review: `agent.default: coder` lands in `vars.agent`, the
        // 1584 fleet default selects the fleet surface, and a `role: reviewer` stage must not
        // treat the role name `coder` as a member id ("no declared fleet member \"coder\"").
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-role-mismatch-'));
        try {
            const deps = fleetDeps(workdir, {
                members: [
                    member(),
                    member({
                        instanceId: 'proj-reviewer-1',
                        localId: 'reviewer-1',
                        role: 'reviewer',
                        executor: 'codex',
                    }),
                ],
            });
            deps.tasks.awaitOutcome = async () => {
                writeFileSync(
                    join(workdir, '.spur/run/test-1/prompts/s1.result.json'),
                    JSON.stringify({ ok: true, data: { outcome: 'completed' } }),
                );
                return completedTask('msg-fleet-1', { runId: 'run-1' });
            };
            const result = await newRunner(subprocessSpy().svc, deps).execute(
                { role: 'reviewer', agent: 'coder', input: 'review this' },
                makeCtx({ workdir, vars: { executor: 'fleet' } }),
            );
            expect(result.error).toBeUndefined();
            expect(result.ok).toBe(true);
            expect(deps.dispatchCalls[0]?.member).toBe('proj-reviewer-1');
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('an explicit agent selector cannot silently replace the declared fleet executor', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-pin-'));
        const deps = fleetDeps(workdir);
        const result = await newRunner(subprocessSpy().svc, deps).execute(
            { role: 'coder', agent: 'codex', input: 'hello' },
            makeCtx({ workdir, vars: { executor: 'fleet' } }),
        );
        // 1333 R5: a non-role selector now reads as a MEMBER address — it still never
        // spawns a locally resolved executor, and an undeclared one is refused by name.
        expect(result.ok).toBe(false);
        expect(result.error).toContain('no declared fleet member "codex"');
        expect(deps.dispatchCalls).toHaveLength(0);
    });

    test('1333 R5/AC3: a step naming a member dispatches to that member, not the role match', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-member-'));
        try {
            const deps = fleetDeps(workdir, {
                members: [
                    member(),
                    member({ instanceId: 'proj-verifier', localId: 'verifier', role: 'reviewer', executor: 'claude' }),
                ],
            });
            deps.tasks.awaitOutcome = async () => {
                writeFileSync(
                    join(workdir, '.spur/run/test-1/prompts/s1.result.json'),
                    JSON.stringify({ ok: true, data: { outcome: 'completed' } }),
                );
                return completedTask('msg-fleet-1', { runId: 'run-1' });
            };
            const { svc, calls } = subprocessSpy();
            const result = await newRunner(svc, deps).execute(
                { role: 'reviewer', agent: 'verifier', input: 'review this' },
                makeCtx({ workdir, vars: { executor: 'fleet' } }),
            );
            expect(result.ok).toBe(true);
            expect(deps.dispatchCalls[0]?.member).toBe('proj-verifier');
            expect((result.data as Record<string, unknown>).memberId).toBe('proj-verifier');
            expect(calls()).toBe(0);
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('1333 R3: a definite not-started receipt takes the cold subprocess by default', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-notstarted-'));
        try {
            const deps = fleetDeps(workdir, { receipt: refused('member did not claim the request') });
            const { svc, calls } = subprocessSpy();
            const result = await newRunner(svc, deps).execute(
                { role: 'coder', input: 'hello' },
                makeCtx({ workdir, vars: { executor: 'fleet' } }),
            );
            expect(result.ok).toBe(true);
            expect(calls()).toBe(1);
            const data = result.data as Record<string, unknown>;
            expect(String(data.fallbackReason)).toContain('did not start');
            expect(deps.dispatchCalls).toHaveLength(1);
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('1333 R3 (P2-2): a member-named step that gets not-started runs the MEMBER executor', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-member-cold-'));
        try {
            // The member id is not a role, and its executor is not the step selector.
            const deps = fleetDeps(workdir, {
                receipt: refused('member did not claim the request'),
                members: [
                    member({
                        instanceId: 'proj-verifier',
                        localId: 'verifier',
                        role: 'reviewer',
                        executor: 'codex-fast',
                    }),
                ],
            });
            const agents: string[] = [];
            const svc = {
                runTraced: async (_prompt: string | undefined, flags: Record<string, string | boolean>) => {
                    expect(flags['fleet-member']).toBe(true);
                    agents.push(String(flags.agent));
                    return { exitCode: 0, stdout: '', invocation: invocation() };
                },
            } as unknown as AgentService;
            const result = await newRunner(svc, deps).execute(
                { role: 'reviewer', agent: 'verifier', input: 'review this' },
                makeCtx({ workdir, vars: { executor: 'fleet' } }),
            );
            expect(result.ok).toBe(true);
            // The cold subprocess ran the member's executor, not the member id / role pin.
            expect(agents).toEqual(['codex-fast']);
            expect(String((result.data as Record<string, unknown>).fallbackReason)).toContain('did not start');
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('1333 R7 (P3): an explicit executorFallback: traditional does NOT rescue not-started', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-notstarted-traditional-'));
        try {
            const deps = fleetDeps(workdir, { receipt: refused('member did not claim the request') });
            const { svc, calls } = subprocessSpy();
            const result = await newRunner(svc, deps).execute(
                { role: 'coder', input: 'hello' },
                makeCtx({ workdir, vars: { executor: 'fleet', executorFallback: 'traditional' } }),
            );
            expect(result.ok).toBe(false);
            expect(result.error).toContain('failed-agent');
            expect(calls()).toBe(0);
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test("1333 R3/R7: an explicit executorFallback keeps today's not-started semantics", async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-notstarted-explicit-'));
        try {
            const deps = fleetDeps(workdir, { receipt: refused('member did not claim the request') });
            const { svc, calls } = subprocessSpy();
            const result = await newRunner(svc, deps).execute(
                { role: 'coder', input: 'hello' },
                makeCtx({ workdir, vars: { executor: 'fleet', executorFallback: 'fail' } }),
            );
            expect(result.ok).toBe(false);
            expect(result.error).toContain('failed-agent');
            expect(calls()).toBe(0);
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('1333 R3 (r2-2): an unavailable fleet AFTER member resolution also runs the MEMBER executor', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-unavailable-member-'));
        try {
            const deps = fleetDeps(workdir, {
                members: [
                    member({
                        instanceId: 'proj-verifier',
                        localId: 'verifier',
                        role: 'reviewer',
                        executor: 'codex-fast',
                    }),
                ],
            });
            // The send fails after the member resolved: `unavailable` carries the member,
            // so the default cold rung must target ITS executor, not the role pin.
            deps.tasks.send = async () => {
                throw new Error('mailbox unavailable');
            };
            const agents: string[] = [];
            const svc = {
                runTraced: async (_prompt: string | undefined, flags: Record<string, string | boolean>) => {
                    expect(flags['fleet-member']).toBe(true);
                    agents.push(String(flags.agent));
                    return { exitCode: 0, stdout: '', invocation: invocation() };
                },
            } as unknown as AgentService;
            const result = await newRunner(svc, deps).execute(
                { role: 'reviewer', agent: 'verifier', input: 'review this' },
                makeCtx({ workdir, vars: { executor: 'fleet' } }),
            );
            expect(result.ok).toBe(true);
            expect(agents).toEqual(['codex-fast']);
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('an unavailable project-addressed peer never takes the implicit local fallback', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-remote-peer-'));
        try {
            const deps = fleetDeps(workdir, {
                members: [member({ project: 'peer', member: 'coder', executor: '' })],
            });
            const { svc, calls } = subprocessSpy();
            const result = await newRunner(svc, deps).execute(
                { role: 'coder', input: 'inspect the peer' },
                makeCtx({ workdir, vars: { executor: 'fleet' } }),
            );
            expect(result.ok).toBe(false);
            expect(calls()).toBe(0);
            expect(deps.dispatchCalls).toHaveLength(0);
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('1333 R4: an outcome-unknown receipt is never re-run on another delivery', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-unknown-'));
        try {
            const deps = fleetDeps(workdir, { receipt: unknownAfterWait() });
            const { svc, calls } = subprocessSpy();
            const result = await newRunner(svc, deps).execute(
                { role: 'coder', input: 'hello' },
                makeCtx({ workdir, vars: { executor: 'fleet' } }),
            );
            expect(result.ok).toBe(false);
            expect(calls()).toBe(0);
            expect(deps.dispatchCalls).toHaveLength(1);
            expect((result.data as Record<string, unknown>).reason).toBe('outcome-unknown');
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('requireDiff is delegated and a missing member-side contract result fails closed', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-'));
        try {
            const deps = fleetDeps(workdir);
            const { svc, calls } = subprocessSpy();
            const result = await newRunner(svc, deps).execute(
                { role: 'coder', input: 'hello', requireDiff: true },
                makeCtx({ workdir, vars: { executor: 'fleet' } }),
            );
            expect(result.ok).toBe(false);
            expect(result.error).toContain('work-item result');
            expect(deps.dispatchCalls.length).toBe(1);
            expect(calls()).toBe(0);
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('R2: a wait that stops without a definite receipt is outcome-unknown — never a timeout, never re-dispatched', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-'));
        try {
            const { svc, calls } = subprocessSpy();
            const deps = fleetDeps(workdir, { receipt: unknownAfterWait() });
            const result = await newRunner(svc, deps).execute(
                { role: 'coder', input: 'hello', expectFile: 'out/verdict.md' },
                makeCtx({ workdir, vars: { executor: 'fleet' } }),
            );
            expect(result.ok).toBe(false);
            const data = result.data as Record<string, unknown>;
            expect(data.reason).toBe('outcome-unknown');
            expect(result.error).toContain('outcome unknown');
            // The member may still be working: no fallback reran the stage.
            expect(calls()).toBe(0);
            expect(deps.dispatchCalls.length).toBe(1);
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('R2: a completed receipt whose declared artifact is missing is failed(missing-artifact)', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-'));
        try {
            const { svc, calls } = subprocessSpy();
            const result = await newRunner(svc, fleetDeps(workdir)).execute(
                { role: 'coder', input: 'hello', expectFile: 'out/verdict.md' },
                makeCtx({ workdir, vars: { executor: 'fleet' } }),
            );
            expect(result.ok).toBe(false);
            expect(result.error).toContain('missing-artifact');
            expect(calls()).toBe(0);
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('delete-before-invoke: a stale expectFile from a prior run cannot satisfy the post-condition', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-'));
        try {
            mkdirSync(join(workdir, 'out'), { recursive: true });
            writeFileSync(join(workdir, 'out', 'verdict.md'), 'stale');
            const result = await newRunner(svcWithRunTraced({}), fleetDeps(workdir)).execute(
                { role: 'coder', input: 'hello', expectFile: 'out/verdict.md' },
                makeCtx({ workdir, vars: { executor: 'fleet' } }),
            );
            // The stale file was deleted before dispatch, so a completed receipt
            // without a fresh artifact is a missing-artifact failure, not a fake pass.
            expect(result.ok).toBe(false);
            expect(existsSync(join(workdir, 'out', 'verdict.md'))).toBe(false);
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('R1: the dispatched request names the member occupant, the dispatching run and the state key', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-fleet-'));
        try {
            const deps = fleetDeps(workdir);
            await newRunner(svcWithRunTraced({}), deps).execute(
                { role: 'coder', input: 'hello' },
                makeCtx({ workdir, vars: { executor: 'fleet' } }),
            );
            expect(deps.dispatchCalls[0]?.member).toBe('proj-coder');
            // G11 R7: a workflow dispatch sends as `spur` and names the run in `parentRunId`.
            expect(deps.dispatchCalls[0]?.fromId).toBe('spur');
            expect(deps.dispatchCalls[0]?.parentRunId).toBe('test-1');
            expect(() => validateAgentId(String(deps.dispatchCalls[0]?.fromId))).not.toThrow();
            expect(deps.dispatchCalls[0]?.requestKey).toBe('test-1/s1');
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('a host that wired no fleet deps fails the selected surface explicitly', async () => {
        const { svc, calls } = subprocessSpy();
        const result = await newRunner(svc).execute(
            { role: 'coder', input: 'hello' },
            makeCtx({ vars: { executor: 'fleet' } }),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('no fleet dispatch');
        expect(calls()).toBe(0);
    });

    test('mapFleetExecutorVar seam: vars.executor reaches the action context through the run var only', async () => {
        // Guard the frozen var name against accidental renames (executor: 'fleet').
        const result = await newRunner(svcWithRunTraced({}), fleetDeps(TEST_CWD, { declaration: null })).execute(
            { role: 'coder', input: 'hello' },
            makeCtx({ vars: { executor: 'Fleet' } }),
        );
        // Wrong-case value is NOT the fleet selector — it falls through to the
        // subprocess path (declaration null is irrelevant there).
        expect(result.ok).toBe(true);
    });
});

describe('1547 R4: a member that asks for input escalates instead of failing', () => {
    test('the question lands in the task-scoped file and the handle is remembered', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-input-required-'));
        try {
            const deps = fleetDeps(workdir, {
                members: [member({ instanceId: 'p-remote', executor: '', a2a: 'http://peer.test' })],
            });
            // The remote turn pauses for input instead of completing.
            const a2a = {
                runMessage: async () => ({
                    state: 'TASK_STATE_INPUT_REQUIRED',
                    messageId: 'msg-1',
                    inputRequired: {
                        prompt: 'which branch should I target?',
                        contextId: 'ctx-1',
                        taskId: 'task-1',
                        runId: 'remote-run',
                    },
                    metadata: { reason: 'which branch should I target?' },
                }),
                supportsWriteFencing: async () => false,
            };
            const { svc } = subprocessSpy();
            const result = await newRunner(svc, { ...deps, a2a: a2a as never }).execute(
                { role: 'coder', input: 'hello' },
                { ...makeCtx({ workdir, vars: { executor: 'fleet', wbs: '1547' } }) },
            );
            // 1555 R6 (F6): the question is a PAUSE. `ok: false` failed the state before the
            // pipeline's escalate edge could run, so the operator never saw it and the stage could
            // not resume; the escalated outcome is what makes implement -> escalate reachable.
            expect(result.ok).toBe(true);
            expect(result.pause).not.toBe(true);
            expect(result.data?.escalated).toBe(true);
            expect(result.data?.reason).toBe('operator-question');
            expect(readFileSync(join(workdir, '.spur/run/1547-question.md'), 'utf8')).toContain(
                'which branch should I target?',
            );
            const handle = JSON.parse(
                readFileSync(join(workdir, '.spur/run/1547/input-required.json'), 'utf8'),
            ) as Record<string, unknown>;
            expect(handle).toMatchObject({ taskId: 'task-1', contextId: 'ctx-1', memberId: 'p-remote' });
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });
});

// 1555 R6 (F6): the escalated outcome is what the task pipeline's `implement -> escalate` edge keys
// on. These assertions pin the contract the YAML guard (`test -s .spur/run/<wbs>-question.md`) and the
// resume hop (relay the answer into the SAME contextId) both depend on.
describe('1555 R6: a member question is a pause the engine can escalate', () => {
    test('the escalated row is not a failure, not a host work item, and keeps the answer handle', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'agent-run-r6-'));
        try {
            const deps = fleetDeps(workdir, {
                members: [member({ instanceId: 'p-remote', executor: '', a2a: 'http://peer.test' })],
            });
            const a2a = {
                runMessage: async () => ({
                    state: 'TASK_STATE_INPUT_REQUIRED',
                    messageId: 'msg-1',
                    inputRequired: {
                        prompt: 'which branch should I target?',
                        contextId: 'ctx-1',
                        taskId: 'task-1',
                        runId: 'remote-run',
                    },
                    metadata: { reason: 'which branch should I target?' },
                }),
                supportsWriteFencing: async () => false,
            };
            const { svc } = subprocessSpy();
            const result = await newRunner(svc, { ...deps, a2a: a2a as never }).execute(
                { role: 'coder', input: 'hello' },
                { ...makeCtx({ workdir, vars: { executor: 'fleet', wbs: '1555' } }) },
            );
            // The escalated outcome the engine reads: success + data.escalated, never a pause flag
            // (a host work item would demand a receipt the member cannot produce).
            expect(result).toMatchObject({ ok: true, data: { escalated: true, reason: 'operator-question' } });
            expect(result.pause).not.toBe(true);
            // The question the escalate guard tests for, and the handle the resume hop relays into.
            expect(readFileSync(join(workdir, '.spur/run/1555-question.md'), 'utf8')).toContain(
                'which branch should I target?',
            );
            const handle = JSON.parse(
                readFileSync(join(workdir, '.spur/run/1555/input-required.json'), 'utf8'),
            ) as Record<string, unknown>;
            expect(handle).toMatchObject({ taskId: 'task-1', contextId: 'ctx-1', memberId: 'p-remote' });
            // The stage handoff records a PAUSE, so a downstream stage cannot read it as settled.
            const handoff = JSON.parse(
                readFileSync(join(workdir, '.spur/run/test-1/handoffs/s1.pending.json'), 'utf8'),
            ) as {
                outcome: string;
                openQuestions: string[];
            };
            expect(handoff.outcome).toBe('paused');
            expect(handoff.openQuestions.join(' ')).toContain('which branch should I target?');
            const receipt = JSON.parse(readFileSync(join(workdir, '.spur/run/test-1/receipts/s1.json'), 'utf8')) as {
                outcome: string;
            };
            expect(receipt.outcome).not.toBe('done');
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });
});

/** Scripted host-pressure reading for the 1765 admission seam. */
class PressureStub implements ProcessExecutor {
    readonly calls: string[][] = [];
    constructor(private readonly stdout: string) {}
    async run(options: ProcessOptions): Promise<ProcessResult> {
        this.calls.push([options.command, ...(options.args ?? [])]);
        return {
            command: options.command,
            args: options.args ?? [],
            exitCode: 0,
            stdout: this.stdout,
            stderr: '',
            durationMs: 1,
        };
    }
    runStreaming(): PipeProcess {
        throw new Error('runStreaming is unused');
    }
}

/** A committed git fixture: the preflight identity pins the proof-input tree fingerprint. */
function gitWorkdir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'agent-run-preflight-'));
    const git = (args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
    git(['init', '-q']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test']);
    writeFileSync(join(dir, 'file.txt'), 'one\n');
    git(['add', 'file.txt']);
    git(['commit', '-qm', 'init']);
    return dir;
}

describe('agent.run resource preflight (1765 R1)', () => {
    async function projectDb() {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        const run = await new RunDao(db).open({ status: 'paused' });
        return { db, runId: run.id };
    }

    const stageOptions = (overrides: Record<string, unknown> = {}) => ({
        role: 'coder',
        agent: 'proj-coder',
        input: 'verify the change',
        routeStage: 'verify',
        resourcePreflight: { probe: 'darwin-memory-pressure', maxLevel: 1 },
        ...overrides,
    });

    test('a blocked wait pauses with zero deliveries, no work item and no subprocess fallback', async () => {
        const workdir = gitWorkdir();
        try {
            const { db, runId } = await projectDb();
            const deps = fleetDeps(workdir);
            const subprocess = subprocessSpy();
            const probe = new PressureStub('2\n');
            const runner = new AgentRunActionRunner(subprocess.svc, undefined, undefined, {}, deps, async () => db, {
                processExecutor: probe,
                platform: 'darwin',
                now: () => 1_000_000,
            });
            const result = await runner.execute(
                stageOptions(),
                makeCtx({
                    runId,
                    stateOrNodeId: 'verify',
                    workdir,
                    vars: { executor: 'fleet', __definitionDigest: 'sha256:def' },
                }),
            );
            expect(result.ok).toBe(true);
            expect(result.pause).toBe(true);
            expect(result.data).toMatchObject({
                reason: 'resource-preflight',
                resourcePreflight: { status: 'waiting', state: 'verify', maxLevel: 1, probes: 1 },
            });
            expect(deps.dispatchCalls).toEqual([]);
            expect(subprocess.calls()).toBe(0);
            const runDir = join(workdir, '.spur', 'run');
            const files = existsSync(runDir) ? readdirSync(runDir, { recursive: true }) : [];
            expect(files.join('\n')).not.toContain('work-item');
            expect(files.join('\n')).not.toContain('fleet-routing');
            expect(files.join('\n')).not.toContain('receipts');
            const bypass = await runner.execute(
                stageOptions(),
                makeCtx({ runId, stateOrNodeId: 'verify', workdir, vars: { executor: 'host' } }),
            );
            expect(bypass.error).toContain('requires the fleet executor');
            expect(probe.calls).toEqual([['/usr/sbin/sysctl', '-n', 'kern.memorystatus_vm_pressure_level']]);
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('a fresh in-budget pass enters the existing dispatch path unchanged', async () => {
        const workdir = gitWorkdir();
        try {
            const { db, runId } = await projectDb();
            const deps = fleetDeps(workdir, { writeResultFor: runId });
            const runner = new AgentRunActionRunner(
                svcWithRunTraced({}),
                undefined,
                undefined,
                {},
                deps,
                async () => db,
                {
                    processExecutor: new PressureStub('1\n'),
                    platform: 'darwin',
                    now: () => 1_000_000,
                },
            );
            const result = await runner.execute(
                stageOptions(),
                makeCtx({
                    runId,
                    stateOrNodeId: 'verify',
                    workdir,
                    vars: { executor: 'fleet', __definitionDigest: 'sha256:def' },
                }),
            );
            expect(result.ok, JSON.stringify(result)).toBe(true);
            expect(result.pause).not.toBe(true);
            expect(deps.dispatchCalls).toHaveLength(1);
            expect((result.data as Record<string, unknown>).surface).toBe('fleet');
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('capacity-gated delivery cannot fall back, resend an ambiguous effect or send after cancellation', async () => {
        for (const mode of ['cancel', 'refused', 'unknown']) {
            const workdir = gitWorkdir();
            try {
                const { db, runId } = await projectDb();
                const deps = fleetDeps(workdir, {
                    receipt: mode === 'refused' ? refused('not started') : unknownAfterWait(),
                });
                const subprocess = subprocessSpy();
                const probe = new PressureStub('1');
                const read = probe.run.bind(probe);
                probe.run = async (options) => {
                    if (mode === 'cancel') await new RunDao(db).cancelRun(runId);
                    return read(options);
                };
                const runner = new AgentRunActionRunner(
                    subprocess.svc,
                    undefined,
                    undefined,
                    {},
                    deps,
                    async () => db,
                    { processExecutor: probe, platform: 'darwin' },
                );
                const ctx = makeCtx({ runId, stateOrNodeId: 'verify', workdir, vars: { executor: 'fleet' } });
                expect((await runner.execute(stageOptions(), ctx)).ok).toBe(false);
                if (mode === 'unknown') expect((await runner.execute(stageOptions(), ctx)).ok).toBe(false);
                expect(deps.dispatchCalls).toHaveLength(mode === 'cancel' ? 0 : 1);
                expect(subprocess.calls()).toBe(0);
            } finally {
                rmSync(workdir, { recursive: true, force: true });
            }
        }
    });

    test('without the option the probe is never called and routing is unchanged', async () => {
        const workdir = gitWorkdir();
        try {
            const { db, runId } = await projectDb();
            const deps = fleetDeps(workdir, { writeResultFor: runId });
            const probe = new PressureStub('4\n');
            const runner = new AgentRunActionRunner(
                svcWithRunTraced({}),
                undefined,
                undefined,
                {},
                deps,
                async () => db,
                {
                    processExecutor: probe,
                    platform: 'darwin',
                    now: () => 1_000_000,
                },
            );
            const result = await runner.execute(
                stageOptions({ resourcePreflight: undefined }),
                makeCtx({ runId, stateOrNodeId: 'verify', workdir, vars: { executor: 'fleet' } }),
            );
            expect(result.ok, JSON.stringify(result)).toBe(true);
            expect(probe.calls).toEqual([]);
            expect(deps.dispatchCalls).toHaveLength(1);
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });

    test('refuses a malformed policy, a remote member and a fallback route before any effect', async () => {
        const workdir = gitWorkdir();
        try {
            const { db, runId } = await projectDb();
            const deps = fleetDeps(workdir, {
                members: [member({ instanceId: 'proj-remote', project: '/elsewhere' })],
            });
            const runner = new AgentRunActionRunner(
                svcWithRunTraced({}),
                undefined,
                undefined,
                {},
                deps,
                async () => db,
                {
                    processExecutor: new PressureStub('1\n'),
                    platform: 'darwin',
                    now: () => 1_000_000,
                },
            );
            const badPolicy = await runner.execute(
                stageOptions({ resourcePreflight: { probe: 'cpu-load', maxLevel: 1 } }),
                makeCtx({ runId, stateOrNodeId: 'verify', workdir, vars: { executor: 'fleet' } }),
            );
            expect(badPolicy.ok).toBe(false);
            expect(badPolicy.error).toContain('resourcePreflight');
            const remote = await runner.execute(
                stageOptions({ agent: 'proj-remote' }),
                makeCtx({ runId, stateOrNodeId: 'verify', workdir, vars: { executor: 'fleet' } }),
            );
            expect(remote.ok).toBe(false);
            expect(remote.error).toContain('local member');
            const fallback = await runner.execute(
                stageOptions(),
                makeCtx({
                    runId,
                    stateOrNodeId: 'verify',
                    workdir,
                    vars: { executor: 'fleet', executorFallback: 'traditional' },
                }),
            );
            expect(fallback.ok).toBe(false);
            expect(fallback.error).toContain('fallback route');
            expect(deps.dispatchCalls).toEqual([]);
        } finally {
            rmSync(workdir, { recursive: true, force: true });
        }
    });
});
