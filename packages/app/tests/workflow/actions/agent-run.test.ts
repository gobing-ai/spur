import { afterEach, describe, expect, mock, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    utimesSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { AgentConfigSchema, type RoutingPolicy } from '@gobing-ai/spur-config';
import type { ActionRunContext } from '@gobing-ai/ts-dual-workflow-engine';
import { EventBus } from '@gobing-ai/ts-infra';
import type {
    AgentExecutionEvent,
    AgentExecutionObserver,
    AgentExecutionOptions,
} from '../../../src/observability/agent-execution';
import type { AgentRunInvocation, AgentRunTracedResult, AgentService } from '../../../src/services/agent-service';
import {
    AgentRunActionRunner,
    extractCompletedRequirementsHeuristic,
    extractTaskScopeAllowlist,
    quotaWakeIsCurrent,
} from '../../../src/workflow/actions/agent-run';
import type { WorkflowObservabilityBus, WorkflowObservabilityEventMap } from '../../../src/workflow/observability';
import { type SteeringCommand, WorkflowSteeringController } from '../../../src/workflow/steering';

/**
 * Default workdir must be a tree we own, never `tmpdir()` itself: `resolveRunStorageRoot` latches
 * onto the nearest ancestor holding `.spur`, so running against `tmpdir()` creates `<tmpdir>/.spur`
 * and re-roots every later mkdtemp-based test (on Linux `tmpdir()` IS `/tmp`, the parent of all of
 * them) — projectRoot flips to `/tmp`, the retained-artifact confinement check throws, and the
 * best-effort partial-artifact write is silently skipped.
 */
let defaultWorkdir: string | undefined;
function makeCtx(overrides: Partial<ActionRunContext> = {}): ActionRunContext {
    defaultWorkdir ??= mkdtempSync(join(tmpdir(), 'agent-run-default-'));
    return { runId: 'test-1', stateOrNodeId: 's1', workdir: defaultWorkdir, vars: {}, env: {}, ...overrides };
}

/**
 * Fixture worktrees for the cases that need their own storage root must physically exist:
 * dispatch proves the workspace root's real path before reading stage handoffs
 * (`physical-path.ts`), so a hardcoded `/tmp/wN` only passes on a machine where it was
 * left behind by an earlier run.
 */
function fixtureWorkdir(): string {
    return mkdtempSync(join(tmpdir(), 'agent-run-fixture-'));
}

/**
 * Minimal non-interactive invocation fixture — mirrors what
 * `AgentService.runTraced` returns under the R3 contract (buffered output,
 * stdin ignored, prompt-bearing argv redacted before tracing).
 */
function invocation(overrides: Partial<AgentRunInvocation> = {}): AgentRunInvocation {
    return {
        agent: 'claude',
        source: 'default',
        command: 'claude',
        argv: ['-p', 'hello'],
        cwd: '/tmp',
        mode: 'text',
        outputMode: 'buffered',
        continue: false,
        stdinInteractive: false,
        ...overrides,
    };
}

/** Build a fake AgentService that resolves `runTraced` to a fixed result. */
function svcWithRunTraced(result: Partial<AgentRunTracedResult>): AgentService {
    const full: AgentRunTracedResult = {
        exitCode: 0,
        stdout: '',
        ...result,
    };
    return { runTraced: async () => full } as unknown as AgentService;
}

function svcWithEffect(effect: () => void, result: Partial<AgentRunTracedResult> = {}): AgentService {
    return {
        runTraced: async () => {
            effect();
            return { exitCode: 0, stdout: '', invocation: invocation(), ...result };
        },
    } as unknown as AgentService;
}

/** Build a fake AgentService whose `runTraced` observes the flags it receives. */
function svcCapturingFlags(
    onFlags: (flags: Record<string, string | boolean>) => void,
    result: Partial<AgentRunTracedResult> = {},
): AgentService {
    const full: AgentRunTracedResult = { exitCode: 0, stdout: '', ...result };
    return {
        runTraced: async (_input: string | undefined, flags: Record<string, string | boolean>) => {
            onFlags(flags);
            return full;
        },
    } as unknown as AgentService;
}

describe('AgentRunActionRunner', () => {
    test('marks only Fleet workflow member launches for the Pi shell guard', async () => {
        const launches: (string | boolean | undefined)[] = [];
        const runner = new AgentRunActionRunner(svcCapturingFlags((flags) => launches.push(flags['fleet-member'])));
        const action = { role: 'coder', agent: 'pi', input: 'test' };
        await runner.execute(action, makeCtx({ vars: { __memberQuestionFile: 'question.md' } }));
        await runner.execute(action, makeCtx());
        expect(launches).toEqual([true, undefined]);
    });

    test('returns ok:true and exitCode:0 on success', async () => {
        const svc = svcWithRunTraced({ exitCode: 0, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'hello' }, makeCtx());
        expect(result.ok).toBe(true);
        expect(result.data).toMatchObject({ exitCode: 0, agent: '<default>' });
    });

    test('returns ok:false with error on non-zero exit', async () => {
        const svc = svcWithRunTraced({ exitCode: 2, stdout: 'boom', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'hello' }, makeCtx());
        expect(result.ok).toBe(false);
        expect(result.error).toContain('exited with code 2');
    });

    test('0485 R6: failed agent.run records persist stdout/stderr tails capped at 4096', async () => {
        const long = 'x'.repeat(8000);
        const svc = svcWithRunTraced({
            exitCode: 1,
            stdout: `begin-out ${long} end-out`,
            stderr: `begin-err ${long} end-err`,
            invocation: invocation(),
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'hello' }, makeCtx());
        expect(result.ok).toBe(false);
        const data = result.data as Record<string, unknown>;
        expect(typeof data.stdoutTail).toBe('string');
        expect(typeof data.stderrTail).toBe('string');
        expect((data.stdoutTail as string).length).toBeLessThanOrEqual(4096);
        expect((data.stderrTail as string).length).toBeLessThanOrEqual(4096);
        // Tails are the LAST 4096 characters of each stream.
        expect((data.stdoutTail as string).endsWith('end-out')).toBe(true);
        expect((data.stderrTail as string).endsWith('end-err')).toBe(true);
    });

    test('0485 R6: failed captured agent.run redacts and bounds every persisted output field', async () => {
        const secret = 'configured-secret-value';
        const svc = svcWithRunTraced({
            exitCode: 1,
            stdout: `${'x'.repeat(5000)} stdout ${secret}`,
            stderr: `stderr ${secret}`,
            invocation: invocation(),
        });
        const runner = new AgentRunActionRunner(svc, undefined, undefined, { secretValues: [secret] });
        const result = await runner.execute({ role: 'coder', input: 'hello', capture: true }, makeCtx());
        const data = result.data as Record<string, unknown>;
        const serialized = JSON.stringify(result.data);

        expect(serialized).not.toContain(secret);
        expect(serialized).toContain('[REDACTED]');
        expect((data.answer as string).length).toBeLessThanOrEqual(4096);
        expect((data.stdoutTail as string).length).toBeLessThanOrEqual(4096);
        expect((data.stderrTail as string).length).toBeLessThanOrEqual(4096);
    });

    test('requires input when continue is not set', async () => {
        const svc = svcWithRunTraced({});
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({}, makeCtx());
        expect(result.ok).toBe(false);
        expect(result.error).toContain('input is required');
    });

    test('allows missing input when continue:true', async () => {
        const svc = svcWithRunTraced({});
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', continue: true }, makeCtx());
        expect(result.ok).toBe(true);
    });

    test('passes flags through to AgentService.runTraced', async () => {
        const ctx = makeCtx();
        if (ctx.workdir === undefined) throw new Error('fixture workdir missing');
        const cwd = join(ctx.workdir, 'explicit');
        mkdirSync(cwd);
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute(
            { role: 'coder', input: 'test', agent: 'claude', model: 'sonnet', mode: 'json', cwd },
            ctx,
        );
        expect(capturedFlags.agent).toBe('claude');
        expect(capturedFlags.model).toBe('sonnet');
        expect(capturedFlags.mode).toBe('json');
        expect(capturedFlags.cwd).toBe(cwd);
    });

    test('0538 R2: threads the declared step role onto the underlying agent run', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute({ input: 'test', agent: 'claude', role: 'reviewer' }, makeCtx());
        expect(capturedFlags.role).toBe('reviewer');
    });

    test('0538 R2: fails fast on an unknown step role before dispatch', async () => {
        const svc = svcWithRunTraced({ exitCode: 0, stdout: '' });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ input: 'test', role: 'sorcerer' }, makeCtx());
        expect(result.ok).toBe(false);
        expect(result.error).toContain("unknown role 'sorcerer'");
    });

    test('session latch: no latch, no explicit continue → continue not set', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute({ role: 'coder', input: 'hi' }, makeCtx({ vars: {} }));
        expect(capturedFlags.continue).toBeUndefined();
    });

    test('session latch: affinity-on + latch=open, no explicit → continue not set (R3)', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute({ role: 'coder', input: 'hi' }, makeCtx({ vars: { __agentSession: 'open' } }));
        // R3 (0451): affinity-on (default) → resume via sessionDir only, not bare continue
        expect(capturedFlags.continue).toBeUndefined();
    });

    test('session latch: affinity-off + latch=open, no explicit → continue:true (restored Q8)', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute(
            { role: 'coder', input: 'hi' },
            makeCtx({ vars: { __agentSession: 'open', sessionAffinity: 'false' } }),
        );
        // R3 (0451): affinity off → latch open sets continue:true (restored Q8)
        expect(capturedFlags.continue).toBe(true);
    });

    test('session latch: explicit continue:false overrides latch', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute(
            { role: 'coder', input: 'hi', continue: false },
            makeCtx({ vars: { __agentSession: 'open' } }),
        );
        expect(capturedFlags.continue).toBe(false);
    });

    test('cwd falls back to context.workdir', async () => {
        const ctx = makeCtx();
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute({ role: 'coder', input: 'hi' }, ctx);
        expect(capturedFlags.cwd).toBe(ctx.workdir);
    });
});

describe('AgentRunActionRunner resume-mode fallback (task 0406)', () => {
    /**
     * Fake service whose first call returns exitCode 2 (shim dispatch error)
     * and whose second call returns exitCode 0. Captures every call's flags
     * so the test can assert the retry dropped `continue`.
     */
    function svcFailingThenSucceeding(calls: { flags: Record<string, string | boolean> }[]): AgentService {
        let attempt = 0;
        const results: AgentRunTracedResult[] = [
            { exitCode: 2, stdout: '', message: 'Codex resume mode does not accept a new prompt' },
            { exitCode: 0, stdout: 'ok', invocation: invocation() },
        ];
        return {
            runTraced: async (_input: string | undefined, flags: Record<string, string | boolean>) => {
                calls.push({ flags: { ...flags } });
                return results[attempt++] ?? results[results.length - 1];
            },
        } as unknown as AgentService;
    }

    test('latch=open, exitCode 2 on first call → retries without continue, succeeds (affinity-off)', async () => {
        const calls: { flags: Record<string, string | boolean> }[] = [];
        const svc = svcFailingThenSucceeding(calls);
        const runner = new AgentRunActionRunner(svc);
        // R3 (0451): force affinity off so latch sets continue (restored Q8).
        // The 0406 fallback retries when continue is set but the agent rejects it.
        const result = await runner.execute(
            { role: 'coder', input: 'verify' },
            makeCtx({ vars: { __agentSession: 'open', sessionAffinity: 'false' } }),
        );
        expect(result.ok).toBe(true);
        expect(calls).toHaveLength(2);
        // First call: latch auto-set continue:true (affinity off)
        expect(calls[0]?.flags.continue).toBe(true);
        // Retry: continue dropped
        expect(calls[1]?.flags.continue).toBeUndefined();
    });

    test('after successful fallback, setVars writes no-resume sentinel', async () => {
        const calls: { flags: Record<string, string | boolean> }[] = [];
        const svc = svcFailingThenSucceeding(calls);
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'verify' },
            makeCtx({ vars: { __agentSession: 'open' } }),
        );
        expect(result.ok).toBe(true);
        expect(result.setVars).toMatchObject({ __agentSession: 'no-resume' });
    });

    test('no-resume sentinel on latch inhibits continue on next step', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute({ role: 'coder', input: 'verify' }, makeCtx({ vars: { __agentSession: 'no-resume' } }));
        expect(capturedFlags.continue).toBeUndefined();
    });

    test('exitCode 2 with explicit continue → no retry (author intent)', async () => {
        const calls: { flags: Record<string, string | boolean> }[] = [];
        const svc = svcFailingThenSucceeding(calls);
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'verify', continue: true },
            makeCtx({ vars: { __agentSession: 'open' } }),
        );
        expect(result.ok).toBe(false);
        expect(calls).toHaveLength(1);
    });

    test('exitCode 2 without latch → no retry (fresh dispatch already failed)', async () => {
        const svc = svcWithRunTraced({ exitCode: 2, stdout: '', message: 'binary not found' });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'verify' }, makeCtx());
        expect(result.ok).toBe(false);
    });
});

describe('AgentRunActionRunner steering', () => {
    function activeCommand(
        controller: WorkflowSteeringController,
        operation: SteeringCommand['operation'],
        note?: string,
    ): SteeringCommand {
        const snapshot = controller.snapshot;
        if (snapshot === undefined) throw new Error('missing steering snapshot');
        return {
            commandId: crypto.randomUUID(),
            runId: snapshot.runId,
            actionId: snapshot.actionId,
            expectedState: snapshot.state,
            expectedVersion: snapshot.version,
            operation,
            ...(note !== undefined ? { note } : {}),
            actor: 'operator',
            deadlineAt: new Date(Date.now() + 1000).toISOString(),
        };
    }

    async function waitForBoundary(controller: WorkflowSteeringController, afterVersion = 0): Promise<void> {
        for (let index = 0; index < 50; index += 1) {
            const snapshot = controller.snapshot;
            if (snapshot?.state === 'boundary' && snapshot.version > afterVersion) return;
            await Bun.sleep(1);
        }
        throw new Error('steering boundary was not reached');
    }

    test('retries only under an explicit idempotent policy and preserves the outer action identity', async () => {
        const controller = new WorkflowSteeringController();
        const actionIds: Array<string | undefined> = [];
        let calls = 0;
        const service = {
            runTraced: async (
                _input: string | undefined,
                _flags: Record<string, string | boolean>,
                _deps: unknown,
                execution: { correlation?: { actionId?: string } },
            ) => {
                calls += 1;
                actionIds.push(execution.correlation?.actionId);
                return {
                    exitCode: calls === 1 ? 3 : 0,
                    stdout: calls === 1 ? 'failed' : 'recovered',
                    invocation: invocation(),
                };
            },
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(service, undefined, controller);
        const pending = runner.execute(
            {
                role: 'coder',
                input: 'retry me',
                steeringBoundary: true,
                retryPolicy: { idempotent: true, maxAttempts: 2 },
            },
            makeCtx({ actionId: 'persisted-action-1' }),
        );

        await waitForBoundary(controller);
        const firstBoundaryVersion = controller.snapshot?.version ?? 0;
        expect(controller.submit(activeCommand(controller, 'retry')).accepted).toBe(true);
        await waitForBoundary(controller, firstBoundaryVersion);
        expect(controller.submit(activeCommand(controller, 'continue')).accepted).toBe(true);

        await expect(pending).resolves.toMatchObject({ ok: true });
        expect(calls).toBe(2);
        expect(actionIds).toEqual(['persisted-action-1', 'persisted-action-1']);
    });

    test('redacts steering notes before carrying them to the next safe boundary', async () => {
        const controller = new WorkflowSteeringController(undefined, ['note-secret']);
        const runner = new AgentRunActionRunner(svcWithRunTraced({ exitCode: 0 }), undefined, controller);
        const pending = runner.execute(
            { role: 'coder', input: 'note me', steeringBoundary: true },
            makeCtx({ actionId: 'persisted-action-2' }),
        );

        await waitForBoundary(controller);
        expect(controller.submit(activeCommand(controller, 'note', 'remember note-secret')).accepted).toBe(true);

        const result = await pending;
        expect(result.setVars?.__steeringNote).toBe('remember [REDACTED]');
    });

    test('abort propagates to the active AgentService signal and returns a cancelled action', async () => {
        const controller = new WorkflowSteeringController();
        const service = {
            runTraced: async (
                _input: string | undefined,
                _flags: Record<string, string | boolean>,
                _deps: unknown,
                execution: { signal?: AbortSignal },
            ): Promise<AgentRunTracedResult> =>
                await new Promise((resolve) => {
                    execution.signal?.addEventListener(
                        'abort',
                        () => resolve({ exitCode: 3, stdout: 'partial', signal: 'SIGTERM', durationMs: 5 }),
                        { once: true },
                    );
                }),
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(service, undefined, controller);
        const pending = runner.execute(
            { role: 'coder', input: 'abort me', steeringBoundary: true },
            makeCtx({ actionId: 'persisted-action-3' }),
        );
        await Bun.sleep(1);

        expect(controller.submit(activeCommand(controller, 'abort')).accepted).toBe(true);
        const result = await pending;
        expect(result).toMatchObject({ ok: false });
        expect(result.error).toContain('SIGTERM');
    });
});

describe('AgentRunActionRunner capture mode', () => {
    test('capture:true surfaces answer in data', async () => {
        const svc = svcWithRunTraced({
            exitCode: 0,
            stdout: 'the agent answer',
            invocation: invocation(),
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'hello', capture: true }, makeCtx());
        expect(result.ok).toBe(true);
        expect(result.data).toMatchObject({
            exitCode: 0,
            agent: '<default>',
            answer: 'the agent answer',
        });
    });

    test('capture:true with non-zero exit → ok:false with error', async () => {
        const svc = svcWithRunTraced({
            exitCode: 3,
            stdout: 'partial',
            invocation: invocation(),
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'hello', capture: true }, makeCtx());
        expect(result.ok).toBe(false);
        expect(result.error).toContain('exited with code 3');
        expect(result.data).toMatchObject({
            exitCode: 3,
            agent: '<default>',
            answer: 'partial',
        });
    });

    test('capture:false (default) does not surface answer in data', async () => {
        const svc = svcWithRunTraced({ exitCode: 0, stdout: 'ran', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'hello' }, makeCtx());
        expect(result.data).not.toHaveProperty('answer');
    });

    test('capture:true sets session latch on success', async () => {
        const svc = svcWithRunTraced({ exitCode: 0, stdout: 'ok', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'hello', capture: true }, makeCtx());
        expect(result.setVars).toMatchObject({ __agentSession: 'open' });
    });

    test('capture:true does not set session latch on failure', async () => {
        const svc = svcWithRunTraced({ exitCode: 3, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'hello', capture: true }, makeCtx());
        expect(result.setVars).toBeUndefined();
    });
});

describe('AgentRunActionRunner answerFile', () => {
    let dir: string;
    afterEach(() => {
        if (dir) rmSync(dir, { recursive: true, force: true });
    });

    // answerFile is the deterministic transport for the agent's answer to a downstream
    // shell step (the engine propagates setVars, not result.data) — e.g. the verify
    // step's verdict artifact. Setting it must imply capture and persist the answer.
    test('persists the captured answer to an absolute answerFile and implies capture', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const file = join(dir, 'answer.txt');
        const svc = svcWithRunTraced({ exitCode: 0, stdout: 'Verdict: PASS', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'verify', answerFile: file }, makeCtx());
        expect(result.ok).toBe(true);
        expect(readFileSync(file, 'utf8')).toBe('Verdict: PASS');
    });

    test('resolves a relative answerFile against cwd and creates parent dirs', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const svc = svcWithRunTraced({ exitCode: 0, stdout: 'FAIL', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute({ role: 'coder', input: 'verify', answerFile: 'nested/out.txt', cwd: dir }, makeCtx());
        expect(readFileSync(join(dir, 'nested', 'out.txt'), 'utf8')).toBe('FAIL');
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentRunActionRunner expectFile
// ---------------------------------------------------------------------------

describe('AgentRunActionRunner expectFile', () => {
    let dir: string;
    afterEach(() => {
        if (dir) rmSync(dir, { recursive: true, force: true });
    });

    // R6-S2a: expectFile catches "agent exited 0 but didn't produce the expected
    // artifact" — the silent-success defect where the agent claims success but the
    // side-effect file (verdict, report, etc.) is missing.
    test('non-capture: exit-0 + expectFile produced by this run → ok:true (stale file replaced)', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const file = join(dir, 'output.txt');
        // 0751 R3: a stale file from a PRIOR run is deleted before dispatch; the service's
        // effect writes the fresh artifact DURING dispatch, so presence after exit is
        // proof of production by this run.
        writeFileSync(file, 'stale-from-previous-run');
        const svc = svcWithEffect(() => writeFileSync(file, 'fresh-from-this-run'));
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'build', expectFile: file }, makeCtx());
        expect(result.ok).toBe(true);
        expect(readFileSync(file, 'utf8')).toBe('fresh-from-this-run');
    });

    test('0751 R3: a stale expectFile left by a prior run cannot satisfy a fresh assertion', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const file = join(dir, 'verdict.txt');
        writeFileSync(file, 'stale-from-previous-run');
        // Agent exits 0 WITHOUT writing the file — the stale file must not count as produced.
        const svc = svcWithRunTraced({ exitCode: 0, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'verify', expectFile: 'verdict.txt', cwd: dir },
            makeCtx(),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('exited 0 but expected file is absent');
        expect(result.error).toContain('verdict.txt');
        // The stale artifact was consumed by the delete-before-invoke, not left on disk.
        expect(existsSync(file)).toBe(false);
    });

    test('0751 R3: expectFile target is absent at dispatch time (delete happens before spawn)', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const file = join(dir, 'verdict.txt');
        writeFileSync(file, 'stale-from-previous-run');
        let existedAtDispatch: boolean | undefined;
        // One service doing both: observe dispatch-time state, then produce the file.
        const svc: AgentService = {
            runTraced: async () => {
                existedAtDispatch = existsSync(file);
                writeFileSync(file, 'fresh-from-this-run');
                return { exitCode: 0, stdout: '', invocation: invocation() };
            },
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'verify', expectFile: 'verdict.txt', cwd: dir },
            makeCtx(),
        );
        expect(result.ok).toBe(true);
        expect(existedAtDispatch).toBe(false);
    });

    test('non-capture: exit-0 + expectFile absent → ok:false with clear error', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const svc = svcWithRunTraced({ exitCode: 0, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'build', expectFile: 'missing.txt', cwd: dir },
            makeCtx(),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('exited 0 but expected file is absent');
        expect(result.error).toContain('missing.txt');
    });

    test('capture: exit-0 + expectFile produced by this run → ok:true', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const file = join(dir, 'verdict.json');
        writeFileSync(file, '{"verdict":"STALE"}');
        const svc = svcWithEffect(() => writeFileSync(file, '{"verdict":"PASS"}'), {
            stdout: 'verified',
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'verify', capture: true, expectFile: file },
            makeCtx(),
        );
        expect(result.ok).toBe(true);
        expect(result.data).toMatchObject({
            exitCode: 0,
            agent: '<default>',
            answer: 'verified',
        });
    });

    test('capture: exit-0 + expectFile absent → ok:false with clear error', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const secret = 'missing-artifact-secret';
        const svc = svcWithRunTraced({
            exitCode: 0,
            stdout: `all good ${secret}`,
            invocation: invocation(),
        });
        const runner = new AgentRunActionRunner(svc, undefined, undefined, { secretValues: [secret] });
        const result = await runner.execute(
            { role: 'coder', input: 'verify', capture: true, expectFile: 'nope.json', cwd: dir },
            makeCtx(),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('exited 0 but expected file is absent');
        expect(result.error).toContain('nope.json');
        expect(result.data).toMatchObject({
            exitCode: 0,
            agent: '<default>',
            answer: 'all good [REDACTED]',
            stdoutTail: 'all good [REDACTED]',
        });
        const artifact = await Bun.file(join(dir, '.spur/run/test-1-s1-partial.md')).text();
        expect(artifact).toContain('all good');
        expect(artifact).toContain('[REDACTED]');
        expect(artifact).not.toContain(secret);
        expect(result.error).toContain('.spur/run/test-1-s1-partial.md');
    });

    test('expectFile resolves relative to cwd', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const svc = svcWithRunTraced({ exitCode: 0, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'build', expectFile: 'artifact.txt', cwd: dir },
            makeCtx(),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('artifact.txt');
    });

    // 0689: a RELATIVE expectFile/answerFile must reach the executor as its resolved
    // absolute path — headless executors with a scratch-rooted file tool
    // (antigravity-cli) otherwise write where the post-exit check never looks.
    test('relative expectFile appends the absolute path to the dispatched input', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const seen: Array<string | undefined> = [];
        // The service produces the file during dispatch (0751 R3: a pre-seeded file
        // would be deleted before spawn, so production must happen inside the run).
        const svc = {
            runTraced: async (input: string | undefined) => {
                seen.push(input);
                writeFileSync(join(dir, 'artifact.json'), '{}');
                return { exitCode: 0, stdout: '', invocation: invocation() };
            },
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'write it', expectFile: 'artifact.json', cwd: dir },
            makeCtx(),
        );
        expect(result.ok).toBe(true);
        expect(seen[0]).toContain('write it');
        expect(seen[0]).toContain(`absolute path: ${join(dir, 'artifact.json')}`);
    });

    test('absolute expectFile leaves the dispatched input unchanged', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const seen: Array<string | undefined> = [];
        const svc = {
            runTraced: async (input: string | undefined) => {
                seen.push(input);
                return { exitCode: 0, stdout: '', invocation: invocation() };
            },
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc);
        const abs = join(dir, 'artifact.json');
        writeFileSync(abs, 'x');
        await runner.execute({ role: 'coder', input: 'write it', expectFile: abs, cwd: dir }, makeCtx());
        expect(seen[0]).toBe('write it');
    });

    test('non-capture: non-zero exit skips expectFile check', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const svc = svcWithRunTraced({ exitCode: 2, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'build', expectFile: 'missing.txt', cwd: dir },
            makeCtx(),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('exited with code 2');
        expect(result.error).not.toContain('expected file is absent');
    });

    test('capture: non-zero exit skips expectFile check', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const svc = svcWithRunTraced({
            exitCode: 1,
            stdout: 'partial',
            invocation: invocation(),
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'build', capture: true, expectFile: 'missing.txt', cwd: dir },
            makeCtx(),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('exited with code 1');
        expect(result.error).not.toContain('expected file is absent');
    });

    test('answerFile + expectFile together: both written and verified', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const answerPath = join(dir, 'answer.txt');
        const artifactPath = join(dir, 'artifact.txt');
        // 0751 R3: the expectFile must be produced by THIS run — the service writes
        // it during dispatch rather than the fixture pre-seeding it.
        const svc = svcWithEffect(() => writeFileSync(artifactPath, 'built'), {
            stdout: 'build complete',
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'build', answerFile: answerPath, expectFile: artifactPath },
            makeCtx(),
        );
        expect(result.ok).toBe(true);
        expect(readFileSync(answerPath, 'utf8')).toBe('build complete');
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentRunActionRunner empty-implement guard (requireDiff, task 0424)
// ---------------------------------------------------------------------------

/** Initialise a throwaway git repo (local identity only — no global config). */
function gitInit(dir: string): void {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
}

function gitCommitAll(dir: string, message: string): void {
    execFileSync('git', ['add', '-A'], { cwd: dir });
    execFileSync('git', ['commit', '-qm', message], { cwd: dir });
}

describe('AgentRunActionRunner empty-implement guard (requireDiff, task 0424)', () => {
    let dir: string;
    afterEach(() => {
        if (dir) rmSync(dir, { recursive: true, force: true });
    });

    test('exit-0 + requireDiff with zero changes → ok:false with empty-implement error', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-nodiff-'));
        // Not a git repo — `git status --porcelain` reports nothing → gate fires.
        const svc = svcWithRunTraced({ exitCode: 0, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx(),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('empty implement');
        expect(result.error).toContain('zero non-corpus file changes');
    });

    // Verification-only re-run admission (task 0976): zero changes + clean task
    // check admits the empty implement; a failing check keeps the violation.
    test('requireDiffAllowCleanCheck: zero changes + task check PASS → admitted', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-admit-'));
        // Not a git repo → zero non-corpus changes → gate would fire; the
        // admission runs the fake spur binary instead.
        const spur = join(dir, 'fake-spur');
        writeFileSync(spur, '#!/bin/sh\nexit 0\n');
        chmodSync(spur, 0o755);
        const svc = svcWithRunTraced({ exitCode: 0, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            {
                role: 'coder',
                input: 'implement',
                requireDiff: true,
                requireDiffAllowCleanCheck: true,
                cwd: dir,
            },
            makeCtx({ vars: { wbs: '0976', spurBin: spur } }),
        );
        expect(result.ok).toBe(true);
    });

    // D65 1240: `spurBin` is a TWO-token launch string whenever the CLI runs under a JS runtime
    // (`<runtime> <mainModule>`), which is the normal dev and installed shape. Passing it straight
    // into `command` asked the executor to spawn a program literally named "bun /path/index.ts",
    // so a passing admission read as `exit null` and the implement step was rejected.
    test('requireDiffAllowCleanCheck: a two-token spurBin launch string is split, not spawned whole', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-admit-split-'));
        const script = join(dir, 'fake-spur.js');
        writeFileSync(script, 'process.exit(0);\n');
        const launch = `${process.execPath} ${script}`;
        const svc = svcWithRunTraced({ exitCode: 0, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            {
                role: 'coder',
                input: 'implement',
                requireDiff: true,
                requireDiffAllowCleanCheck: true,
                cwd: dir,
            },
            makeCtx({ vars: { wbs: '0976', spurBin: launch } }),
        );
        expect(result.ok).toBe(true);
    });

    test('requireDiffAllowCleanCheck: zero changes + task check FAIL → violation names the check', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-admit-fail-'));
        const spur = join(dir, 'fake-spur');
        writeFileSync(spur, '#!/bin/sh\necho "task check failed" >&2\nexit 1\n');
        chmodSync(spur, 0o755);
        const svc = svcWithRunTraced({ exitCode: 0, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            {
                role: 'coder',
                input: 'implement',
                requireDiff: true,
                requireDiffAllowCleanCheck: true,
                cwd: dir,
            },
            makeCtx({ vars: { wbs: '0976', spurBin: spur } }),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('verification-only admission failed');
        expect(result.error).toContain('exit 1');
    });

    test('exit-0 + requireDiff with only corpus changes → rejected (docs/tasks3 excluded)', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-corpus-'));
        gitInit(dir);
        const taskFile = join(dir, 'docs/tasks3/0000_probe.md');
        mkdirSync(dirname(taskFile), { recursive: true });
        writeFileSync(taskFile, 'base');
        gitCommitAll(dir, 'base');
        writeFileSync(taskFile, 'changed');
        const svc = svcWithRunTraced({ exitCode: 0, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx(),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('empty implement');
    });

    test('exit-0 + requireDiff with change only under docs/tasks2 → rejected (R4 multi-folder)', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-tasks2-'));
        gitInit(dir);
        const taskFile = join(dir, 'docs/tasks2/0001_feature.md');
        mkdirSync(dirname(taskFile), { recursive: true });
        writeFileSync(taskFile, 'base');
        gitCommitAll(dir, 'base');
        writeFileSync(taskFile, 'changed');
        const svc = svcWithRunTraced({ exitCode: 0, stdout: '', invocation: invocation() });
        // Pass excludeGlobs that include both docs/tasks2 and docs/features
        const runner = new AgentRunActionRunner(svc, undefined, undefined, {
            excludeGlobs: ['docs/tasks2/*', 'docs/features/*', 'docs/tasks3/*'],
        });
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx(),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('empty implement');
    });

    test('exit-0 + requireDiff with change only under docs/tasks2 passes when not excluded', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-tasks2-pass-'));
        gitInit(dir);
        const taskFile = join(dir, 'docs/tasks2/0001_feature.md');
        mkdirSync(dirname(taskFile), { recursive: true });
        writeFileSync(taskFile, 'base');
        gitCommitAll(dir, 'base');
        const svc = svcWithEffect(() => writeFileSync(taskFile, 'changed'));
        // No excludeGlobs → defaults only exclude docs/tasks3/*, docs/features/*
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx(),
        );
        expect(result.ok).toBe(true);
    });

    test('exit-0 + requireDiff with a non-corpus change → ok:true', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-diff-'));
        gitInit(dir);
        const srcFile = join(dir, 'src/probe.ts');
        mkdirSync(dirname(srcFile), { recursive: true });
        writeFileSync(srcFile, 'base');
        gitCommitAll(dir, 'base');
        const svc = svcWithEffect(() => writeFileSync(srcFile, 'changed'));
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx(),
        );
        expect(result.ok).toBe(true);
    });

    test('untracked new non-corpus files count as changes (git diff would miss them)', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-untracked-'));
        gitInit(dir);
        writeFileSync(join(dir, 'base.txt'), 'base');
        gitCommitAll(dir, 'base');
        const newModule = join(dir, 'new-module/index.ts');
        const svc = svcWithEffect(() => {
            mkdirSync(dirname(newModule), { recursive: true });
            writeFileSync(newModule, 'new');
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx(),
        );
        expect(result.ok).toBe(true);
    });

    test('pre-existing non-corpus dirt does not satisfy requireDiff', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-preexisting-'));
        gitInit(dir);
        const srcFile = join(dir, 'src/probe.ts');
        mkdirSync(dirname(srcFile), { recursive: true });
        writeFileSync(srcFile, 'base');
        gitCommitAll(dir, 'base');
        writeFileSync(srcFile, 'dirty before dispatch');

        const runner = new AgentRunActionRunner(
            svcWithRunTraced({ exitCode: 0, stdout: '', invocation: invocation() }),
        );
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx(),
        );

        expect(result.ok).toBe(false);
        expect(result.error).toContain('empty implement');
    });

    test('exit-0 without requireDiff → ok:true even with zero changes', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-optout-'));
        const svc = svcWithRunTraced({ exitCode: 0, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'implement', cwd: dir }, makeCtx());
        expect(result.ok).toBe(true);
    });

    // 0933 R26/R1: escalationFile — an exit-0 attempt that wrote a non-empty
    // escalation file paused on an operator question instead of finishing. The file
    // is deleted before dispatch (0751 R3 freshness): only a question written by the
    // CURRENT attempt can pause it.
    describe('escalationFile (0933 R26)', () => {
        test('exit-0 + non-empty escalation file written by this attempt → ok:true with data.escalated', async () => {
            dir = mkdtempSync(join(tmpdir(), 'agent-run-esc-'));
            const escFile = join(dir, 'question.md');
            // The agent writes its question during the run (pre-dispatch there is none).
            const svc = svcWithEffect(() => {
                writeFileSync(escFile, 'which auth scheme — oauth2 device flow or session cookie?');
            });
            const runner = new AgentRunActionRunner(svc);
            const result = await runner.execute(
                { role: 'coder', input: 'implement', escalationFile: 'question.md', cwd: dir },
                makeCtx(),
            );
            expect(result.ok).toBe(true);
            expect(result.data).toMatchObject({ escalated: true, escalationFile: 'question.md' });
            expect(readFileSync(escFile, 'utf8')).toContain('oauth2 device flow');
        });

        test('escalated attempt skips requireDiff (that attempt only)', async () => {
            dir = mkdtempSync(join(tmpdir(), 'agent-run-esc-diff-'));
            const escFile = join(dir, 'question.md');
            const svc = svcWithEffect(() => {
                writeFileSync(escFile, 'pick a color — blue or green?');
            });
            // Not a git repo and the agent changed nothing — without the skip this
            // is the empty-implement contract violation from the suite above.
            const runner = new AgentRunActionRunner(svc);
            const result = await runner.execute(
                { role: 'coder', input: 'implement', requireDiff: true, escalationFile: 'question.md', cwd: dir },
                makeCtx(),
            );
            expect(result.ok).toBe(true);
            expect(result.data).toMatchObject({ escalated: true });
        });

        test('escalation file declared but absent/empty → normal post-exit chain (requireDiff fires)', async () => {
            dir = mkdtempSync(join(tmpdir(), 'agent-run-esc-empty-'));
            const svc = svcWithRunTraced({ exitCode: 0, stdout: '', invocation: invocation() });
            const runner = new AgentRunActionRunner(svc);
            const result = await runner.execute(
                {
                    role: 'coder',
                    input: 'implement',
                    requireDiff: true,
                    escalationFile: 'missing-question.md',
                    cwd: dir,
                },
                makeCtx(),
            );
            expect(result.ok).toBe(false);
            expect(result.error).toContain('empty implement');
        });

        test('stale escalation file is deleted before dispatch (0751 R3 freshness, 0933 R1)', async () => {
            dir = mkdtempSync(join(tmpdir(), 'agent-run-esc-stale-'));
            const escFile = join(dir, 'question.md');
            writeFileSync(escFile, 'STALE question from a prior run');
            let dispatchSawStale: boolean | undefined;
            const svc: AgentService = {
                runTraced: async () => {
                    dispatchSawStale = existsSync(escFile);
                    return { exitCode: 0, stdout: '', invocation: invocation() };
                },
            } as unknown as AgentService;
            const runner = new AgentRunActionRunner(svc);
            const result = await runner.execute(
                { role: 'coder', input: 'implement', escalationFile: 'question.md', cwd: dir },
                makeCtx(),
            );
            expect(result.ok).toBe(true);
            // Deleted pre-dispatch and never rewritten → no escalation, normal completion.
            expect(dispatchSawStale).toBe(false);
            expect(result.data).not.toHaveProperty('escalated');
        });

        test('undeletable stale escalation file fails the step before dispatch', async () => {
            dir = mkdtempSync(join(tmpdir(), 'agent-run-esc-undeletable-'));
            const escFile = join(dir, 'question.md');
            writeFileSync(escFile, 'STALE');
            chmodSync(escFile, 0o444);
            chmodSync(dir, 0o555); // read-only dir → delete fails
            try {
                const svc = svcWithRunTraced({ exitCode: 0, stdout: '', invocation: invocation() });
                const runner = new AgentRunActionRunner(svc);
                const result = await runner.execute(
                    { role: 'coder', input: 'implement', escalationFile: 'question.md', cwd: dir },
                    makeCtx(),
                );
                expect(result.ok).toBe(false);
                expect(result.error).toContain('escalationFile');
                expect(result.error).toContain('could not be removed before dispatch');
            } finally {
                chmodSync(dir, 0o755);
                chmodSync(escFile, 0o644);
            }
        });

        test('non-exit-0 with a non-empty escalation file is still a failure (escalation signals on success only)', async () => {
            dir = mkdtempSync(join(tmpdir(), 'agent-run-esc-fail-'));
            const escFile = join(dir, 'question.md');
            const svc = svcWithEffect(
                () => {
                    writeFileSync(escFile, 'retry?');
                },
                { exitCode: 2, stdout: '', invocation: invocation() },
            );
            const runner = new AgentRunActionRunner(svc);
            const result = await runner.execute(
                { role: 'coder', input: 'implement', escalationFile: 'question.md', cwd: dir },
                makeCtx(),
            );
            expect(result.ok).toBe(false);
            expect(result.data).not.toHaveProperty('escalated');
        });
    });

    test('subprocess failure error names the partial-work artifact path and the resume runbook (R2)', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-r2-'));
        gitInit(dir);
        writeFileSync(join(dir, 'base.txt'), 'base');
        gitCommitAll(dir, 'base');
        const svc = svcWithRunTraced({ exitCode: 3, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'implement', cwd: dir }, makeCtx());
        expect(result.ok).toBe(false);
        expect(result.error).toContain('exited with code 3');
        expect(result.error).toContain('.spur/run/test-1-s1-partial.md');
        expect(result.error).toContain('execution-workflow.md');
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentRunActionRunner diff-scope guard (R1, task 0487)
// ---------------------------------------------------------------------------

describe('extractTaskScopeAllowlist (R1, task 0487)', () => {
    test('collects exact files and explicit path prefixes, stripping line anchors and glob tails', () => {
        const body = [
            'See `packages/app/src/services/task-check.ts:96` and `plugins/sp/commands/dev-run.md`.',
            'The redaction work touched `packages/app/**` and `.spur/workflows/task-pipeline.yaml:186`.',
        ].join('\n');
        expect(extractTaskScopeAllowlist(body)).toEqual([
            { path: 'packages/app/src/services/task-check.ts', prefix: false },
            { path: 'plugins/sp/commands/dev-run.md', prefix: false },
            { path: 'packages/app', prefix: true },
            { path: '.spur/workflows/task-pipeline.yaml', prefix: false },
        ]);
    });

    test('includes root-level files named without a slash (AGENTS.md) as exact prefixes', () => {
        // R5/R6 edits AGENTS.md; without this the package-path allowlist would
        // treat the root file as rogue once the body also names packages/*.
        const body = 'Document in `AGENTS.md` and `plugins/sp/skills/spur-dev/references/cross-cutting.md`.';
        expect(extractTaskScopeAllowlist(body)).toEqual([
            { path: 'AGENTS.md', prefix: false },
            { path: 'plugins/sp/skills/spur-dev/references/cross-cutting.md', prefix: false },
        ]);
    });

    test('skips backticked prose that is not a path', () => {
        const body = 'Run `spur task check` with `--force-done` and the `implementAgent` var.';
        // Commands, flags, and bare identifiers never widen the allowlist.
        expect(extractTaskScopeAllowlist(body)).toEqual([]);
    });
});

describe('AgentRunActionRunner diff-scope guard (R1, task 0487)', () => {
    let dir: string;
    afterEach(() => {
        if (dir) rmSync(dir, { recursive: true, force: true });
    });

    /** Seed a git repo with task <wbs> whose body names `plugins/sp` surfaces only. */
    function seedConflationRepo(prefix: string, taskBody: string, folder = 'docs/tasks3'): string {
        const repo = mkdtempSync(join(tmpdir(), prefix));
        gitInit(repo);
        const taskFile = join(repo, folder, '0486_dev-find-conflict.md');
        mkdirSync(dirname(taskFile), { recursive: true });
        writeFileSync(taskFile, taskBody);
        mkdirSync(join(repo, '.spur'), { recursive: true });
        const owned = join(repo, 'plugins/sp/commands/dev-find-conflict.md');
        mkdirSync(dirname(owned), { recursive: true });
        writeFileSync(owned, 'base');
        gitCommitAll(repo, 'base');
        return repo;
    }

    const TASK_0486 = [
        '## 0486. dev-find-conflict',
        '',
        '### Design',
        '',
        'Author `plugins/sp/commands/dev-find-conflict.md` and the `plugins/sp/skills/conflict-finding/SKILL.md` runbook.',
        '',
    ].join('\n');

    test('the guard is live for a task in a CONFIGURED task folder, not only the legacy trio', async () => {
        // Session finding after 1088: the locator searched a hard-coded docs/tasks{,2,3} trio, so a
        // repo whose active folder is docs/tasks5 (this one) silently failed open — the lookup
        // missed and no out-of-scope change was ever reported.
        dir = seedConflationRepo('agent-run-scope-configured-', TASK_0486, 'docs/tasks5');
        writeFileSync(
            join(dir, '.spur', 'config.yaml'),
            'tasks:\n  active: docs/tasks5\n  folders:\n    docs/tasks5:\n      baseCounter: 855\n      label: Phase 5\n',
        );
        const rogue = join(dir, 'apps/cli/src/commands/agent.ts');
        const svc = svcWithEffect(() => {
            writeFileSync(join(dir, 'plugins/sp/commands/dev-find-conflict.md'), 'implemented');
            mkdirSync(dirname(rogue), { recursive: true });
            writeFileSync(rogue, 'export function resolveAgentServer() {}');
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx({ vars: { wbs: '0486' } }),
        );

        expect(result.ok).toBe(false);
        expect(result.error).toContain('apps/cli/src/commands/agent.ts');
    });

    test('a sibling task’s surfaces in the diff → ok:false naming the rogue file', async () => {
        dir = seedConflationRepo('agent-run-scope-rogue-', TASK_0486);
        // In scope: the command the task owns. Rogue: 0485's observability feature —
        // exactly the conflation runs ca130182 / b16bfbf4 produced.
        const rogue = join(dir, 'packages/app/src/observability/agent-execution.ts');
        const svc = svcWithEffect(() => {
            writeFileSync(join(dir, 'plugins/sp/commands/dev-find-conflict.md'), 'implemented');
            mkdirSync(dirname(rogue), { recursive: true });
            writeFileSync(rogue, 'export function redactAndBound() {}');
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx({ vars: { wbs: '0486' } }),
        );

        expect(result.ok).toBe(false);
        expect(result.error).toContain('packages/app/src/observability/agent-execution.ts');
        expect(result.error).toContain("outside task 0486's declared surfaces");
    });

    test('changes confined to the declared surfaces → ok:true (new sibling files included)', async () => {
        dir = seedConflationRepo('agent-run-scope-ok-', TASK_0486);
        // A new file beside a declared path is allowed by the frozen R1 contract.
        const sibling = join(dir, 'plugins/sp/skills/conflict-finding/README.md');
        const svc = svcWithEffect(() => {
            writeFileSync(join(dir, 'plugins/sp/commands/dev-find-conflict.md'), 'implemented');
            mkdirSync(dirname(sibling), { recursive: true });
            writeFileSync(sibling, 'runbook');
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx({ vars: { wbs: '0486' } }),
        );

        expect(result.ok).toBe(true);
    });

    test('a tracked sibling-task file in the same package is rejected', async () => {
        dir = seedConflationRepo('agent-run-scope-same-package-', TASK_0486);
        const rogue = join(dir, 'plugins/sp/skills/other-task/SKILL.md');
        mkdirSync(dirname(rogue), { recursive: true });
        writeFileSync(rogue, 'base');
        gitCommitAll(dir, 'seed sibling task');
        const runner = new AgentRunActionRunner(
            svcWithEffect(() => {
                writeFileSync(join(dir, 'plugins/sp/commands/dev-find-conflict.md'), 'implemented');
                writeFileSync(rogue, 'sibling implementation');
            }),
        );
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx({ vars: { wbs: '0486' } }),
        );

        expect(result.ok).toBe(false);
        expect(result.error).toContain('plugins/sp/skills/other-task/SKILL.md');
    });

    test('implementScopeGuard: "off" bypasses the guard', async () => {
        dir = seedConflationRepo('agent-run-scope-off-', TASK_0486);
        const rogue = join(dir, 'packages/app/src/observability/agent-execution.ts');
        const svc = svcWithEffect(() => {
            mkdirSync(dirname(rogue), { recursive: true });
            writeFileSync(rogue, 'rogue');
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx({ vars: { wbs: '0486', implementScopeGuard: 'off' } }),
        );

        expect(result.ok).toBe(true);
    });

    test('a task body that names no paths fails open rather than rejecting everything', async () => {
        dir = seedConflationRepo('agent-run-scope-open-', '## 0486. prose only\n\nNo backticked paths here.\n');
        const anywhere = join(dir, 'packages/app/src/anything.ts');
        const svc = svcWithEffect(() => {
            mkdirSync(dirname(anywhere), { recursive: true });
            writeFileSync(anywhere, 'change');
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx({ vars: { wbs: '0486' } }),
        );

        expect(result.ok).toBe(true);
    });

    test('a root-level file named in the body (AGENTS.md) is in scope', async () => {
        // Self-dogfood: 0487 R5 edits AGENTS.md alongside packages/* paths.
        dir = seedConflationRepo(
            'agent-run-scope-agents-',
            [
                '## 0487. post-mortem',
                '',
                'Document in `AGENTS.md` and `plugins/sp/skills/spur-dev/references/cross-cutting.md`.',
                '',
            ].join('\n'),
        );
        const crossCutting = join(dir, 'plugins/sp/skills/spur-dev/references/cross-cutting.md');
        const svc = svcWithEffect(() => {
            writeFileSync(join(dir, 'AGENTS.md'), 'one writer per tree');
            mkdirSync(dirname(crossCutting), { recursive: true });
            writeFileSync(crossCutting, 'one writer per tree');
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx({ vars: { wbs: '0486' } }),
        );

        expect(result.ok).toBe(true);
    });

    test('pre-existing out-of-scope dirt is ignored when the agent changes only a declared file', async () => {
        dir = seedConflationRepo('agent-run-scope-baseline-', TASK_0486);
        const preExisting = join(dir, 'packages/app/src/other-task.ts');
        mkdirSync(dirname(preExisting), { recursive: true });
        writeFileSync(preExisting, 'dirty before dispatch');

        const runner = new AgentRunActionRunner(
            svcWithEffect(() => writeFileSync(join(dir, 'plugins/sp/commands/dev-find-conflict.md'), 'implemented')),
        );
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx({ vars: { wbs: '0486' } }),
        );

        expect(result.ok).toBe(true);
    });

    // ---- task 1720: project-level workflows.implementScopeAllowlist ----

    const writeScopeConfig = (repo: string, entries: readonly string[]): void => {
        const lines = entries.map((entry) => `    - ${JSON.stringify(entry)}`).join('\n');
        writeFileSync(join(repo, '.spur', 'config.yaml'), `workflows:\n  implementScopeAllowlist:\n${lines}\n`);
    };

    test('a configured always-allowed path is admitted even when the task body names it not (1720 AC1)', async () => {
        dir = seedConflationRepo('agent-run-scope-allow-ok-', TASK_0486);
        writeScopeConfig(dir, ['config/test-lanes.json', 'docs/help/**']);
        const svc = svcWithEffect(() => {
            writeFileSync(join(dir, 'plugins/sp/commands/dev-find-conflict.md'), 'implemented');
            mkdirSync(join(dir, 'config'), { recursive: true });
            writeFileSync(join(dir, 'config/test-lanes.json'), '{}');
            mkdirSync(join(dir, 'docs', 'help'), { recursive: true });
            writeFileSync(join(dir, 'docs', 'help', 'cmd_agent.md'), '# help');
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx({ vars: { wbs: '0486' } }),
        );
        expect(result.ok).toBe(true);
    });

    test('an undeclared source change still fails and the message lists the always-allowed entries (1720 AC2)', async () => {
        dir = seedConflationRepo('agent-run-scope-allow-rogue-', TASK_0486);
        writeScopeConfig(dir, ['config/test-lanes.json', 'docs/help/**']);
        const rogue = join(dir, 'packages/app/src/undeclared.ts');
        const svc = svcWithEffect(() => {
            writeFileSync(join(dir, 'plugins/sp/commands/dev-find-conflict.md'), 'implemented');
            mkdirSync(join(dir, 'config'), { recursive: true });
            writeFileSync(join(dir, 'config/test-lanes.json'), '{}');
            mkdirSync(join(dir, 'docs', 'help'), { recursive: true });
            writeFileSync(join(dir, 'docs', 'help', 'cmd_agent.md'), '# help');
            mkdirSync(dirname(rogue), { recursive: true });
            writeFileSync(rogue, 'export const undeclared = true;');
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx({ vars: { wbs: '0486' } }),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('declared surfaces: packages/app/src/undeclared.ts.');
        expect(result.error).not.toContain('docs/help/cmd_agent.md');
        expect(result.error).toContain(
            'Always allowed here (workflows.implementScopeAllowlist): config/test-lanes.json, docs/help/**',
        );
    });

    test('an exact-file entry does not open new siblings in its folder (1720 AC3)', async () => {
        dir = seedConflationRepo('agent-run-scope-allow-exact-', TASK_0486);
        writeScopeConfig(dir, ['config/test-lanes.json']);
        const sibling = join(dir, 'config/other.json');
        const svc = svcWithEffect(() => {
            writeFileSync(join(dir, 'plugins/sp/commands/dev-find-conflict.md'), 'implemented');
            mkdirSync(dirname(sibling), { recursive: true });
            writeFileSync(sibling, '{}');
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx({ vars: { wbs: '0486' } }),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('config/other.json');
    });

    test('the list never admits .spur/config.yaml itself (1720 AC4)', async () => {
        dir = seedConflationRepo('agent-run-scope-allow-config-', TASK_0486);
        writeScopeConfig(dir, ['.spur/**']);
        const svc = svcWithEffect(() => {
            writeFileSync(join(dir, 'plugins/sp/commands/dev-find-conflict.md'), 'implemented');
            writeFileSync(
                join(dir, '.spur', 'config.yaml'),
                'workflows:\n  implementScopeAllowlist:\n    - ".spur/**"\n# widened\n',
            );
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx({ vars: { wbs: '0486' } }),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('.spur/config.yaml');
    });

    test('a task body that names no paths still fails open with a configured list (1720 AC4)', async () => {
        dir = seedConflationRepo('agent-run-scope-allow-open-', '## 0486. prose only\n\nNo backticked paths here.\n');
        writeScopeConfig(dir, ['docs/help/**']);
        const anywhere = join(dir, 'packages/app/src/anything.ts');
        const svc = svcWithEffect(() => {
            mkdirSync(dirname(anywhere), { recursive: true });
            writeFileSync(anywhere, 'change');
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx({ vars: { wbs: '0486' } }),
        );
        expect(result.ok).toBe(true);
    });

    test('an invalid config is an empty list and the guard stays strict (1720 AC4)', async () => {
        dir = seedConflationRepo('agent-run-scope-allow-invalid-', TASK_0486);
        writeScopeConfig(dir, ['docs/*/x.md']);
        const rogue = join(dir, 'packages/app/src/undeclared.ts');
        const svc = svcWithEffect(() => {
            writeFileSync(join(dir, 'plugins/sp/commands/dev-find-conflict.md'), 'implemented');
            mkdirSync(dirname(rogue), { recursive: true });
            writeFileSync(rogue, 'export const undeclared = true;');
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx({ vars: { wbs: '0486' } }),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('packages/app/src/undeclared.ts');
        expect(result.error).not.toContain('Always allowed here');
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentRunActionRunner timeoutMs
// ---------------------------------------------------------------------------

describe('AgentRunActionRunner timeoutMs', () => {
    test('timeoutMs option sets flags.timeout on run', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute({ role: 'coder', input: 'test', timeoutMs: 30000 }, makeCtx());
        expect(capturedFlags.timeout).toBe('30000');
    });

    test('timeoutMs absent when option not set', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute({ role: 'coder', input: 'test' }, makeCtx());
        expect(capturedFlags.timeout).toBeUndefined();
    });

    test('timeoutMs + non-zero capture exit → ok:false with timeout error', async () => {
        const svc = svcWithRunTraced({
            exitCode: 137,
            stdout: '',
            signal: 'SIGKILL',
            invocation: invocation(),
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'test', capture: true, timeoutMs: 30000 },
            makeCtx(),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('terminated by signal SIGKILL');
        expect(result.error).toContain('configured timeout: 30000ms');
    });

    test('timeoutMs + non-zero plain run exit → ok:false with timeout error', async () => {
        const svc = svcWithRunTraced({ exitCode: 1, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'test', timeoutMs: 30000 }, makeCtx());
        expect(result.ok).toBe(false);
        expect(result.error).toContain('exited with code 1');
    });

    test('timeoutMs: 0 returns ok:false with validation error', async () => {
        const runner = new AgentRunActionRunner({} as unknown as AgentService);
        const result = await runner.execute({ role: 'coder', input: 'test', timeoutMs: 0 }, makeCtx());
        expect(result.ok).toBe(false);
        expect(result.error).toContain('timeoutMs must be > 0');
    });

    test('timeoutMs: negative returns ok:false with validation error', async () => {
        const runner = new AgentRunActionRunner({} as unknown as AgentService);
        const result = await runner.execute({ role: 'coder', input: 'test', timeoutMs: -100 }, makeCtx());
        expect(result.ok).toBe(false);
        expect(result.error).toContain('timeoutMs must be > 0');
    });

    test('timeoutMs: non-numeric string → flags.timeout absent (silent no-op)', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'test', timeoutMs: 'abc' } as Record<string, unknown>,
            makeCtx(),
        );
        expect(result.ok).toBe(true);
        expect(capturedFlags.timeout).toBeUndefined();
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentRunActionRunner partial-work handoff artifact (R2b / G2)
// ---------------------------------------------------------------------------

describe('AgentRunActionRunner partial-work handoff artifact', () => {
    let dir: string;
    afterEach(() => {
        if (dir) rmSync(dir, { recursive: true, force: true });
    });

    // R2b: a failed captured run (e.g. implement-step timeout, bugs 742/744/746/748)
    // must leave a machine-readable handoff artifact — exit reason, elapsed time,
    // diff stat, and stdout/stderr tails — instead of discarding everything but a
    // one-line "exited with code N" message.
    test('captured timeout handoff and resume snapshot survive scratch disposal and replacement', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        mkdirSync(join(dir, '.spur/run'), { recursive: true });
        writeFileSync(join(dir, '.spur/run/run-abc-agent-session.json'), '{"sessionId":"resume-me"}');
        const svc = svcWithRunTraced({
            exitCode: 137,
            stdout: 'partial stdout output before the kill',
            stderr: 'some stderr noise',
            durationMs: 1_800_123,
            signal: 'SIGKILL',
            invocation: invocation({ agent: 'claude', argv: ['-p', 'test'] }),
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'test', capture: true, timeoutMs: 1_800_000 },
            makeCtx({ runId: 'run-abc', stateOrNodeId: 'implement', workdir: dir }),
        );
        expect(result.ok).toBe(false);

        const artifactPath = join(dir, '.spur', 'run', 'run-abc-implement-partial.md');
        const artifact = readFileSync(artifactPath, 'utf8');
        expect(artifact).toContain('killed by signal SIGKILL');
        expect(artifact).toContain('1800123ms');
        expect(artifact).toContain('partial stdout output before the kill');
        expect(artifact).toContain('some stderr noise');
        expect(artifact).toContain('git diff --stat');
        expect(artifact).toContain('resume-me');
        const retained = join(dir, '.spur/memory/runs/run-abc/artifacts/run-abc-implement-partial.md');
        rmSync(join(dir, '.spur/run'), { recursive: true });
        expect(readFileSync(retained, 'utf8')).toBe(artifact);
        await runner.execute(
            { role: 'coder', input: 'retry', capture: true },
            makeCtx({ runId: 'run-abc', stateOrNodeId: 'implement', workdir: dir }),
        );
        expect(readFileSync(retained, 'utf8')).toContain('(none captured)');
    });

    test('R4 (0482) — partial artifact names the dead agent session dir + latched session file', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const svc = svcWithRunTraced({
            exitCode: 1,
            stdout: 'crashed mid-flight',
            durationMs: 500,
            invocation: invocation({ agent: 'pi' }),
        });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute(
            { role: 'coder', input: 'test', capture: true, agent: 'pi' },
            makeCtx({ runId: 'run-resume', stateOrNodeId: 'implement', workdir: dir }),
        );

        const artifactPath = join(dir, '.spur', 'run', 'run-resume-implement-partial.md');
        const artifact = readFileSync(artifactPath, 'utf8');
        // Resume-context block names the session dir (dead agent's transcript) and
        // the latched session sidecar, so an operator can resume without re-deriving
        // the output contract (RC3 — 0470/0471 manual-resume cost).
        expect(artifact).toContain('## resume context');
        expect(artifact).toContain('session dir:');
        expect(artifact).toContain(join('.spur', 'memory', 'runs', 'run-resume', 'agent-sessions'));
        expect(artifact).toContain(join('.spur', 'run', 'run-resume-agent-session.json'));
    });

    test('captured non-timeout failure (plain non-zero exit) also writes the artifact', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const svc = svcWithRunTraced({
            exitCode: 3,
            stdout: 'agent crashed',
            durationMs: 500,
            invocation: invocation(),
        });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute(
            { role: 'coder', input: 'test', capture: true },
            makeCtx({ runId: 'run-xyz', stateOrNodeId: 'test', workdir: dir }),
        );

        const artifactPath = join(dir, '.spur', 'run', 'run-xyz-test-partial.md');
        const artifact = readFileSync(artifactPath, 'utf8');
        expect(artifact).toContain('exited with code 3');
        expect(artifact).toContain('agent crashed');
    });

    test('successful captured run does not write a partial-work artifact', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const svc = svcWithRunTraced({
            exitCode: 0,
            stdout: 'all good',
            durationMs: 100,
            invocation: invocation(),
        });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute(
            { role: 'coder', input: 'test', capture: true },
            makeCtx({ runId: 'run-ok', stateOrNodeId: 'implement', workdir: dir }),
        );

        const artifactPath = join(dir, '.spur', 'run', 'run-ok-implement-partial.md');
        expect(existsSync(artifactPath)).toBe(false);
    });

    // After task 0295: non-capture failures also write the artifact because all
    // dispatch now goes through runTraced (which captures stdout/stderr in all
    // cases). Pre-0295, non-capture failures used plain `run` with no captured
    // data; that branch is gone.
    test('non-capture failure now also writes a partial-work artifact (post-0295)', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const svc = svcWithRunTraced({
            exitCode: 1,
            stdout: 'captured via buffered mode',
            invocation: invocation(),
        });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute(
            { role: 'coder', input: 'test' },
            makeCtx({ runId: 'run-plain', stateOrNodeId: 'implement', workdir: dir }),
        );

        const artifactPath = join(dir, '.spur', 'run', 'run-plain-implement-partial.md');
        expect(existsSync(artifactPath)).toBe(true);
        const artifact = readFileSync(artifactPath, 'utf8');
        expect(artifact).toContain('exited with code 1');
        expect(artifact).toContain('captured via buffered mode');
    });

    // Task 0239 (case 17): partial-work artifact includes executor and model
    // info in the header when a model was specified.
    test('captured failure with model includes agent and model in artifact header', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const svc = svcWithRunTraced({
            exitCode: 1,
            stdout: 'crashed',
            durationMs: 500,
            invocation: invocation({ agent: 'omp' }),
        });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute(
            { role: 'coder', input: 'test', capture: true, agent: 'omp', model: 'zai/glm-5.2' },
            makeCtx({ runId: 'run-model', stateOrNodeId: 'implement', workdir: dir }),
        );

        const artifactPath = join(dir, '.spur', 'run', 'run-model-implement-partial.md');
        const artifact = readFileSync(artifactPath, 'utf8');
        expect(artifact).toContain('zai/glm-5.2');
        expect(artifact).toContain('agent: omp');
        expect(artifact).toContain('model: zai/glm-5.2');
    });

    test('captured failure without model shows (default) in artifact', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const svc = svcWithRunTraced({
            exitCode: 1,
            stdout: 'crashed',
            durationMs: 500,
            invocation: invocation({ agent: 'omp' }),
        });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute(
            { role: 'coder', input: 'test', capture: true, agent: 'omp' },
            makeCtx({ runId: 'run-nomodel', stateOrNodeId: 'implement', workdir: dir }),
        );

        const artifactPath = join(dir, '.spur', 'run', 'run-nomodel-implement-partial.md');
        const artifact = readFileSync(artifactPath, 'utf8');
        expect(artifact).toContain('agent: omp');
        expect(artifact).toContain('model: (default)');
    });

    // R4 (0454): partial artifact embeds completed-requirements heuristic from task file.
    test('R4 (0454) — partial artifact lists completed requirements without double-dash bullets', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const tasksDir = join(dir, 'docs', 'tasks3');
        mkdirSync(tasksDir, { recursive: true });
        writeFileSync(
            join(tasksDir, '0454_fixture.md'),
            [
                '### Plan',
                '- [x] wired implementAgent',
                '- [ ] still open',
                '',
                '### Solution',
                'Closed R1 and R3 in this hop.',
                '',
                '### Testing',
                '',
            ].join('\n'),
        );
        const svc = svcWithRunTraced({
            exitCode: 1,
            stdout: 'partial implement',
            durationMs: 900,
            invocation: invocation({ agent: 'omp' }),
        });
        const runner = new AgentRunActionRunner(svc);
        await runner.execute(
            { role: 'coder', input: 'test', capture: true, agent: 'omp' },
            makeCtx({
                runId: 'run-r4',
                stateOrNodeId: 'implement',
                workdir: dir,
                vars: { wbs: '0454' },
            }),
        );

        const artifact = readFileSync(join(dir, '.spur', 'run', 'run-r4-implement-partial.md'), 'utf8');
        expect(artifact).toContain('## completed requirements (heuristic)');
        expect(artifact).toContain('- [x] wired implementAgent');
        expect(artifact).not.toContain('- - [x]');
        expect(artifact).toContain('- R1');
        expect(artifact).toContain('- R3');
    });
});

// ---------------------------------------------------------------------------
// Tests: R1 / task 0295 — resolved invocation surfaced in ActionResult.data
// ---------------------------------------------------------------------------

describe('AgentRunActionRunner invocation capture (R1 / task 0295)', () => {
    test('surfaces resolved invocation in data.invocation on success', async () => {
        const inv = invocation({
            agent: 'codex',
            source: 'phase',
            command: 'codex',
            argv: ['exec', '--json', 'prompt'],
            cwd: '/repo',
            mode: 'json',
            timeoutMs: 60_000,
            continue: false,
            outputMode: 'buffered',
            stdinInteractive: false,
            translatedFrom: '/sp:dev-run 0042 --auto',
        });
        const svc = svcWithRunTraced({ exitCode: 0, stdout: 'done', invocation: inv });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: '/sp:dev-run 0042 --auto' }, makeCtx());
        expect(result.ok).toBe(true);
        expect(result.data).toMatchObject({ invocation: inv });
    });

    test('surfaces resolved invocation in data.invocation on failure too', async () => {
        const inv = invocation({ agent: 'omp' });
        const svc = svcWithRunTraced({ exitCode: 2, stdout: 'err', invocation: inv });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'go' }, makeCtx());
        expect(result.ok).toBe(false);
        expect(result.data).toMatchObject({ invocation: inv });
    });

    test('omits data.invocation when AgentService returns no invocation (pre-validation failure)', async () => {
        const svc = svcWithRunTraced({ exitCode: 2, stdout: '', message: 'bad mode' });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'x' }, makeCtx());
        expect(result.data).not.toHaveProperty('invocation');
    });

    test('partial-work artifact includes resolved invocation section (R1 post-mortem)', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        try {
            const inv = invocation({
                agent: 'omp',
                command: 'omp',
                argv: ['--auto', '--mode', 'implement'],
                cwd: dir,
                mode: 'text',
                timeoutMs: 120_000,
                continue: true,
                outputMode: 'buffered',
                stdinInteractive: false,
                translatedFrom: '/sp:dev-run',
            });
            const svc = svcWithRunTraced({
                exitCode: 1,
                stdout: 'partial',
                durationMs: 500,
                invocation: inv,
            });
            const runner = new AgentRunActionRunner(svc);
            await runner.execute(
                { role: 'coder', input: 'test' },
                makeCtx({ runId: 'r1', stateOrNodeId: 'implement', workdir: dir }),
            );

            const artifact = readFileSync(join(dir, '.spur', 'run', 'r1-implement-partial.md'), 'utf8');
            expect(artifact).toContain('## resolved invocation');
            expect(artifact).toContain('omp --auto --mode implement');
            expect(artifact).toContain(`cwd: ${dir}`);
            expect(artifact).toContain('timeoutMs: 120000');
            expect(artifact).toContain('continue: true');
            expect(artifact).toContain('output: buffered');
            expect(artifact).toContain('stdinInteractive: false');
            expect(artifact).toContain('translatedFrom: /sp:dev-run');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

// ---------------------------------------------------------------------------
// Tests: R3 / task 0295 — non-interactive contract (always buffered)
// ---------------------------------------------------------------------------

describe('AgentRunActionRunner non-interactive contract (R3 / task 0295)', () => {
    // R3: regardless of the `capture` flag, the action MUST dispatch via
    // `runTraced` (never `run` or `runCapture`) so AgentService forces
    // buffered output and the subprocess cannot stall on an interactive stdin.
    test('capture:false still dispatches through runTraced (not run)', async () => {
        let runCalled = false;
        let runCaptureCalled = false;
        let runTracedCalled = false;
        const svc = {
            run: async () => {
                runCalled = true;
                return 0;
            },
            runCapture: async () => {
                runCaptureCalled = true;
                return { exitCode: 0, answer: '' };
            },
            runTraced: async () => {
                runTracedCalled = true;
                return { exitCode: 0, stdout: '', invocation: invocation() };
            },
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc);
        await runner.execute({ role: 'coder', input: 'hello' }, makeCtx());
        expect(runTracedCalled).toBe(true);
        expect(runCalled).toBe(false);
        expect(runCaptureCalled).toBe(false);
    });

    test('capture:true dispatches through runTraced (not runCapture)', async () => {
        let runCaptureCalled = false;
        let runTracedCalled = false;
        const svc = {
            runCapture: async () => {
                runCaptureCalled = true;
                return { exitCode: 0, answer: '' };
            },
            runTraced: async () => {
                runTracedCalled = true;
                return { exitCode: 0, stdout: 'captured', invocation: invocation() };
            },
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc);
        await runner.execute({ role: 'coder', input: 'hello', capture: true }, makeCtx());
        expect(runTracedCalled).toBe(true);
        expect(runCaptureCalled).toBe(false);
    });

    test('capture:false but AgentService buffered the output → data still has no answer', async () => {
        // The R3 contract: output is ALWAYS buffered at the service layer; the
        // `capture` flag only controls whether the action surfaces it in data.
        const svc = svcWithRunTraced({
            exitCode: 0,
            stdout: 'should-not-leak-as-answer',
            invocation: invocation(),
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'hello' }, makeCtx());
        expect(result.ok).toBe(true);
        expect(result.data).not.toHaveProperty('answer');
    });

    test('translated slash command records buffered output and ignored stdin', async () => {
        // Even when the workflow passes a slash command like `/sp:dev-run ... --auto`,
        // the captured invocation must show ignored stdin and buffered output —
        // proving the dispatch path never exposes the parent TTY to the subprocess.
        const svc = svcWithRunTraced({
            exitCode: 0,
            stdout: 'done',
            invocation: invocation({
                outputMode: 'buffered',
                stdinInteractive: false,
                translatedFrom: '/sp:dev-run 0042 --auto',
            }),
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: '/sp:dev-run 0042 --auto' }, makeCtx());
        expect(result.ok).toBe(true);
        // Narrow result.data.invocation with `in` guards; no casts (data is
        // Record<string, unknown> → invocation is unknown).
        const data = result.data;
        const inv = data !== undefined && 'invocation' in data ? data.invocation : undefined;
        const stdinInteractive =
            inv !== undefined && inv !== null && typeof inv === 'object' && 'stdinInteractive' in inv
                ? inv.stdinInteractive
                : 'no-invocation';
        const outputMode =
            inv !== undefined && inv !== null && typeof inv === 'object' && 'outputMode' in inv
                ? inv.outputMode
                : 'no-invocation';
        expect(stdinInteractive).toBe(false);
        expect(outputMode).toBe('buffered');
    });
});

// ---------------------------------------------------------------------------
// Tests: R4 / task 0295 — timeout / cancellation cleanup + actionable errors
// ---------------------------------------------------------------------------

describe('AgentRunActionRunner timeout & cancellation (R4 / task 0295)', () => {
    let dir: string;
    afterEach(() => {
        if (dir) rmSync(dir, { recursive: true, force: true });
    });

    test('signal-terminated run produces a signal-specific error message', async () => {
        const svc = svcWithRunTraced({
            exitCode: 137,
            stdout: '',
            signal: 'SIGTERM',
            invocation: invocation(),
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'go', timeoutMs: 30_000 }, makeCtx());
        expect(result.ok).toBe(false);
        expect(result.error).toContain("agent.run 's1'");
        expect(result.error).toContain('terminated by signal SIGTERM');
        expect(result.error).toContain('configured timeout: 30000ms');
    });

    test('dispatch error (validation message) produces a dispatch-specific error message', async () => {
        const svc = svcWithRunTraced({ exitCode: 2, stdout: '', message: 'agent spec missing' });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'go' }, makeCtx());
        expect(result.ok).toBe(false);
        expect(result.error).toContain('dispatch failed');
        expect(result.error).toContain('agent spec missing');
    });

    test('plain non-zero exit (no signal, no message) produces exit-code error message', async () => {
        const svc = svcWithRunTraced({ exitCode: 5, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', input: 'go' }, makeCtx());
        expect(result.ok).toBe(false);
        expect(result.error).toContain("agent.run 's1' (<default>) exited with code 5");
        // R2 (task 0424): subprocess failures name the partial-work artifact
        // path and the resume runbook — a timed-out implement must not dead-end.
        expect(result.error).toContain('.spur/run/test-1-s1-partial.md');
        expect(result.error).toContain('execution-workflow.md');
        expect(result.error).not.toContain('signal');
        expect(result.error).not.toContain('dispatch');
    });

    test('signal failure writes partial-work artifact with signal reason + duration', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const svc = svcWithRunTraced({
            exitCode: 137,
            stdout: 'partial stdout',
            stderr: 'killed',
            durationMs: 29_999,
            signal: 'SIGKILL',
            invocation: invocation({ timeoutMs: 30_000 }),
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'go', timeoutMs: 30_000 },
            makeCtx({ runId: 'sig-run', stateOrNodeId: 'implement', workdir: dir }),
        );
        expect(result.ok).toBe(false);

        const artifact = readFileSync(join(dir, '.spur', 'run', 'sig-run-implement-partial.md'), 'utf8');
        expect(artifact).toContain('killed by signal SIGKILL');
        expect(artifact).toContain('29999ms');
        expect(artifact).toContain('timeoutMs: 30000');
        expect(artifact).toContain('partial stdout');
        expect(artifact).toContain('killed');
    });

    test('dispatch failure (no invocation) writes artifact with dispatch-error reason', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-'));
        const svc = svcWithRunTraced({ exitCode: 2, stdout: '', message: 'invalid mode' });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'go' },
            makeCtx({ runId: 'disp-run', stateOrNodeId: 'implement', workdir: dir }),
        );
        expect(result.ok).toBe(false);

        const artifact = readFileSync(join(dir, '.spur', 'run', 'disp-run-implement-partial.md'), 'utf8');
        expect(artifact).toContain('dispatch error: invalid mode');
        expect(artifact).toContain('(invocation not captured)');
    });
});

// ---------------------------------------------------------------------------
// Tests: feature D2 / task 0426 — child-agent lifecycle fans out to the
// observability bus; the consolidated run-log sink subscribes there.
// ---------------------------------------------------------------------------

/** Build a fake AgentService whose `runTraced` invokes the execution observer with lifecycle events. */
function svcInvokingObserver(
    emit: (observer: AgentExecutionObserver) => void,
    result: Partial<AgentRunTracedResult> = {},
): AgentService {
    const full: AgentRunTracedResult = { exitCode: 0, stdout: '', invocation: invocation(), ...result };
    return {
        runTraced: async (
            _input: string | undefined,
            _flags: Record<string, string | boolean>,
            _deps?: unknown,
            execution?: AgentExecutionOptions,
        ) => {
            if (execution?.observer !== undefined) emit(execution.observer);
            return full;
        },
    } as unknown as AgentService;
}

function outputEvent(overrides: Partial<Extract<AgentExecutionEvent, { kind: 'output' }>> = {}): AgentExecutionEvent {
    return {
        kind: 'output',
        schemaVersion: 1,
        eventId: 'e-out',
        sequence: 2,
        runId: 'test-1',
        executionId: 'execution-1',
        actionId: 'test-1:s1',
        at: '2026-08-02T00:00:02.000Z',
        stream: 'stdout',
        chunk: 'working on phase A',
        ...overrides,
    };
}

function startedEvent(): AgentExecutionEvent {
    return {
        kind: 'started',
        schemaVersion: 1,
        eventId: 'e-st',
        sequence: 1,
        runId: 'test-1',
        executionId: 'execution-1',
        actionId: 'test-1:s1',
        at: '2026-08-02T00:00:01.000Z',
        agent: 'claude',
        invocation: 'claude -p hi',
    };
}

function finishedEvent(): AgentExecutionEvent {
    return {
        kind: 'finished',
        schemaVersion: 1,
        eventId: 'e-fin',
        sequence: 3,
        runId: 'test-1',
        executionId: 'execution-1',
        actionId: 'test-1:s1',
        at: '2026-08-02T00:00:10.000Z',
        outcome: 'done',
        exitCode: 0,
        durationMs: 9_000,
        usage: { availability: 'unavailable', unavailabilityReason: 'test' },
    };
}

function recordingBus(): { bus: WorkflowObservabilityBus; events: AgentExecutionEvent[] } {
    const bus = new EventBus<WorkflowObservabilityEventMap>();
    const events: AgentExecutionEvent[] = [];
    bus.on('workflow.agent', (event) => events.push(event));
    return { bus, events };
}

describe('AgentRunActionRunner child-agent lifecycle fan-out (task 0426)', () => {
    test('emits started/output/finished lifecycle events to the observability bus', async () => {
        const svc = svcInvokingObserver((observer) => {
            observer(startedEvent());
            observer(outputEvent());
            observer(finishedEvent());
        });
        const { bus, events } = recordingBus();
        const runner = new AgentRunActionRunner(svc, bus);
        const result = await runner.execute({ role: 'coder', input: 'hello' }, makeCtx({ runId: 'test-1' }));
        expect(result.ok).toBe(true);
        expect(events.map((e) => e.kind)).toEqual(['started', 'output', 'finished']);
        expect(events[0]).toMatchObject({ agent: 'claude', invocation: 'claude -p hi' });
        expect(events[1]).toMatchObject({ stream: 'stdout', chunk: 'working on phase A' });
        expect(events[2]).toMatchObject({ outcome: 'done', exitCode: 0 });
    });

    test('emits output chunks to the bus during a buffered run', async () => {
        const svc = svcInvokingObserver((observer) => {
            observer(outputEvent({ chunk: 'mid-run progress' }));
        });
        const { bus, events } = recordingBus();
        const runner = new AgentRunActionRunner(svc, bus);
        const result = await runner.execute({ role: 'coder', input: 'hello' }, makeCtx({ runId: 'test-1' }));
        expect(result.ok).toBe(true);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ kind: 'output', chunk: 'mid-run progress' });
    });

    test('runs without a bus — the observer is omitted and no-op', async () => {
        const runner = new AgentRunActionRunner(svcWithRunTraced({ exitCode: 0, stdout: '' }));
        const result = await runner.execute({ role: 'coder', input: 'hello' }, makeCtx({ runId: 'test-1' }));
        expect(result.ok).toBe(true);
    });

    test('writes no per-step artifact file (subsumed by the consolidated run log)', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'agent-run-0426-'));
        const { bus } = recordingBus();
        const runner = new AgentRunActionRunner(svcWithRunTraced({ exitCode: 0, stdout: '' }), bus);
        await runner.execute({ role: 'coder', input: 'hello' }, makeCtx({ runId: 'test-1', workdir: dir }));
        expect(existsSync(join(dir, '.spur', 'run', 'test-1-output.log'))).toBe(false);
        expect(existsSync(join(dir, '.spur', 'run', 'test-1.log'))).toBe(false);
        rmSync(dir, { recursive: true, force: true });
    });
});

// ─── R3 (0454): progress heartbeats ─────────────────────────────────────────

function heartbeatEvent(
    overrides: Partial<Extract<AgentExecutionEvent, { kind: 'heartbeat' }>> = {},
): AgentExecutionEvent {
    return {
        kind: 'heartbeat',
        schemaVersion: 1,
        eventId: 'e-hb',
        sequence: 3,
        runId: 'test-1',
        executionId: 'execution-1',
        actionId: 'test-1:s1',
        at: '2026-08-02T00:00:03.000Z',
        elapsedMs: 31_000,
        timeoutMs: 1_800_000,
        ...overrides,
    };
}

describe('R3 — progress heartbeats (task 0454)', () => {
    test('heartbeat event flows through the observability bus', async () => {
        const svc = svcInvokingObserver((observer) => {
            observer(startedEvent());
            observer(heartbeatEvent());
            observer(finishedEvent());
        });
        const { bus, events } = recordingBus();
        const runner = new AgentRunActionRunner(svc, bus);
        const result = await runner.execute({ role: 'coder', input: 'hello' }, makeCtx({ runId: 'test-1' }));
        expect(result.ok).toBe(true);
        const heartbeatEvents = events.filter((e) => e.kind === 'heartbeat');
        expect(heartbeatEvents.length).toBe(1);
        const hb = heartbeatEvents[0];
        expect(hb).toMatchObject({ kind: 'heartbeat', elapsedMs: 31_000 });
    });

    test('heartbeat event includes elapsedMs and timeoutMs', async () => {
        const svc = svcInvokingObserver((observer) => {
            observer(heartbeatEvent({ elapsedMs: 45_000, timeoutMs: 60_000 }));
        });
        const { bus, events } = recordingBus();
        const runner = new AgentRunActionRunner(svc, bus);
        await runner.execute({ role: 'coder', input: 'hello' }, makeCtx({ runId: 'test-1' }));
        const hb = events.find((e) => e.kind === 'heartbeat') as
            | Extract<AgentExecutionEvent, { kind: 'heartbeat' }>
            | undefined;
        expect(hb).toBeDefined();
        expect(hb?.elapsedMs).toBe(45_000);
        expect(hb?.timeoutMs).toBe(60_000);
    });

    test('no heartbeat when no observability bus', async () => {
        const svc = svcInvokingObserver((observer) => {
            observer(heartbeatEvent());
        });
        const runner = new AgentRunActionRunner(svc); // no bus
        const result = await runner.execute({ role: 'coder', input: 'hello' }, makeCtx({ runId: 'test-1' }));
        expect(result.ok).toBe(true);
        // No bus → no observer connected → no events captured, but test passes
    });
});

// ─── R4 (0454): completed-requirements heuristic ────────────────────────────

describe('R4 — completed-requirements heuristic (task 0454)', () => {
    const TASK_WITH_COMPLETED = `## Requirements
- [ ] R1. Some requirement
- [ ] R2. Another requirement

### Plan
- [ ] Step one
- [x] Step two done
- [ ] Step three
- [x] Step four done

## Solution
Implemented R1 in src/foo.ts and R2 in src/bar.ts.
Also fixed edge case R3.

### Testing
All tests pass.
`;

    const TASK_WITH_EMPTY_SOLUTION = `## Requirements
- [ ] R1. Some requirement

### Plan
- [ ] Step one
- [ ] Step two

## Solution


### Testing
N/A
`;

    const TASK_WITH_NO_PLAN_X = `## Requirements
- [ ] R1. Some requirement

### Plan
- [ ] Step one
- [ ] Step two

## Solution
R1 and R2 done.
`;

    const TASK_NO_PLAN = `## Requirements
- [ ] R1. Some requirement

## Solution
Just R1.
`;

    test('extracts completed plan items and R# mentions from Solution', () => {
        const result = extractCompletedRequirementsHeuristic(TASK_WITH_COMPLETED);
        expect(result.length).toBeGreaterThanOrEqual(3);
        expect(result.some((l) => l.includes('Step two done'))).toBe(true);
        expect(result.some((l) => l.includes('Step four done'))).toBe(true);
        expect(result.some((l) => l === 'R1')).toBe(true);
        expect(result.some((l) => l === 'R2')).toBe(true);
        expect(result.some((l) => l === 'R3')).toBe(true);
    });

    test('unknown when Solution empty and no Plan checkboxes checked', () => {
        const result = extractCompletedRequirementsHeuristic(TASK_WITH_EMPTY_SOLUTION);
        expect(result).toEqual(['unknown — Solution empty and Plan checkboxes open']);
    });

    test('uses R# mentions from Solution when Plan has no checkboxes', () => {
        const result = extractCompletedRequirementsHeuristic(TASK_WITH_NO_PLAN_X);
        expect(result).toContain('R1');
        expect(result).toContain('R2');
    });

    test('extracts R# from ### Solution (task corpus H3 heading)', () => {
        const md = `### Plan
- [ ] open

### Solution
R4 closed in partial hop.

### Testing
`;
        const result = extractCompletedRequirementsHeuristic(md);
        expect(result).toContain('R4');
    });

    test('no Plan section returns unknown', () => {
        const result = extractCompletedRequirementsHeuristic(TASK_NO_PLAN);
        expect(result).toContain('R1');
    });

    test('empty content returns unknown', () => {
        const result = extractCompletedRequirementsHeuristic('');
        expect(result).toEqual(['unknown — Solution empty and Plan checkboxes open']);
    });
});

describe('Task 0448 — run-scoped session affinity and host protection', () => {
    test('affinity default on passes sessionDir and sets affinity vars', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        const ctx = makeCtx({ runId: 'run-123', workdir: fixtureWorkdir() });
        const result = await runner.execute({ role: 'coder', input: 'hello', agent: 'omp' }, ctx);

        expect(result.ok).toBe(true);
        expect(capturedFlags.sessionDir).toContain('.spur/memory/runs/run-123/agent-sessions/omp');
        expect(result.setVars).toMatchObject({
            __agentSession: 'open',
            __agentSessionAgent: 'omp',
        });
        expect((result.setVars as Record<string, unknown>)['__session.coder.dir']).toContain(
            '.spur/memory/runs/run-123/agent-sessions/omp',
        );
    });

    test('setting sessionAffinity false: run-scoped sessionDir without cross-hop affinity; latch sets continue (R3)', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        const ctx = makeCtx({ runId: 'run-123', vars: { sessionAffinity: 'false', __agentSession: 'open' } });
        const result = await runner.execute({ role: 'coder', input: 'hello' }, ctx);

        expect(result.ok).toBe(true);
        // Isolation under .spur/memory/runs still applied; cross-hop affinity vars not persisted.
        expect(capturedFlags.sessionDir).toContain('.spur/memory/runs/run-123/agent-sessions/');
        expect(capturedFlags.sessionId).toBeUndefined();
        expect(result.setVars?.__agentSessionDir).toBeUndefined();
        // R3 (0451): affinity off + latch open → continue:true (restored Q8)
        expect(capturedFlags.continue).toBe(true);
    });

    test('later hop inherits sessionDir and sessionId when set in vars', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        const ctx = makeCtx({
            runId: 'run-123',
            vars: {
                __agentSession: 'open',
                // 0894 R2: coder role slots replaced the legacy __agentSessionDir/Id keys.
                '__session.coder.dir': '/tmp/sdir',
                '__session.coder.id': 'sess-456',
                __agentSessionAgent: 'omp',
            },
        });
        const result = await runner.execute({ role: 'coder', input: 'hello', agent: 'omp' }, ctx);

        expect(result.ok).toBe(true);
        expect(capturedFlags.sessionDir).toBe('/tmp/sdir');
        expect(capturedFlags.sessionId).toBe('sess-456');
    });
});

// ---------------------------------------------------------------------------
// Tests: R1 — config injection (task 0451)
// ---------------------------------------------------------------------------

describe('R1 — config injection (task 0451)', () => {
    test('injected agentConfig.sessionAffinity false keeps run-scoped sessionDir but no cross-hop affinity vars', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc, undefined, undefined, {
            sessionAffinity: false,
            default: 'claude',
        });
        const ctx = makeCtx({ runId: 'run-123', workdir: fixtureWorkdir() });
        const result = await runner.execute({ role: 'coder', input: 'hello' }, ctx);

        expect(result.ok).toBe(true);
        // Affinity-off still isolates session files under .spur/memory/runs/<runId>/agent-sessions/
        // (not project cwd), but does not resume by sessionId or persist affinity vars.
        expect(capturedFlags.sessionDir).toContain('.spur/memory/runs/run-123/agent-sessions/claude');
        expect(capturedFlags.sessionId).toBeUndefined();
        expect(result.setVars?.__agentSessionDir).toBeUndefined();
        expect(result.setVars?.__agentSessionAgent).toBeUndefined();
        expect(result.setVars?.__agentSessionId).toBeUndefined();
    });

    test('R3 (0687): agent: inline forwards to the service for substitution instead of rejecting', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc, undefined, undefined, {
            sessionAffinity: true,
            default: 'my-agent',
        });
        const ctx = makeCtx({ runId: 'run-456', workdir: fixtureWorkdir() });
        const result = await runner.execute({ role: 'coder', input: 'hello', agent: 'inline' }, ctx);

        // 0687 R3: a workflow agent.run action is a headless dispatch surface; the
        // explicit inline selector flows through unchanged (flags.agent set) and
        // AgentService substitutes tier resolution with a warning there.
        expect(result.ok).toBe(true);
        expect(capturedFlags.agent).toBe('inline');
    });

    test('G5 regression: a step with no agent: still dispatches to agentConfig.default', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc, undefined, undefined, {
            sessionAffinity: true,
            default: 'claude',
        });
        const ctx = makeCtx({ runId: 'run-789', workdir: fixtureWorkdir() });
        const result = await runner.execute({ role: 'coder', input: 'hello' }, ctx);

        // omit path unchanged (0508 eligibility is omit-only): no agent flag is
        // forwarded; the service resolves agentConfig.default, and session
        // affinity keys off that default executor.
        expect(result.ok).toBe(true);
        expect(capturedFlags.agent).toBeUndefined();
        expect(capturedFlags.sessionDir).toContain('agent-sessions/claude');
        expect((result.setVars as Record<string, unknown>).__agentSessionAgent).toBe('claude');
    });
});

// ---------------------------------------------------------------------------
// Tests: R2 — resolved-agent session keying (task 0451)
// ---------------------------------------------------------------------------

describe('R2 — resolved-agent session keying (task 0451)', () => {
    test('setVars uses resolved invocation.agent not pre-resolve heuristics', async () => {
        const svc = svcWithRunTraced({
            exitCode: 0,
            stdout: '',
            invocation: { ...invocation(), agent: 'codex' as const },
        });
        const runner = new AgentRunActionRunner(svc, undefined, undefined, {
            sessionAffinity: true,
            default: 'default-agent',
        });
        const ctx = makeCtx({ runId: 'run-321', workdir: fixtureWorkdir() });
        const result = await runner.execute({ role: 'coder', input: 'hello' }, ctx);

        expect(result.ok).toBe(true);
        expect((result.setVars as Record<string, unknown>).__agentSessionAgent).toBe('codex');
        const dir = (result.setVars as Record<string, unknown>)['__session.coder.dir'] as string;
        expect(dir).toContain('agent-sessions/codex');
    });

    test('second hop reuses resolved session dir when agent matches', async () => {
        const workdir = fixtureWorkdir();
        const ctx = makeCtx({
            runId: 'run-321',
            workdir,
            vars: {
                __agentSession: 'open',
                '__session.coder.dir': `${workdir}/.spur/run/run-321/agent-sessions/codex`,
                __agentSessionAgent: 'codex',
                '__session.coder.id': 'sess-abc',
            },
        });
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc, undefined, undefined, {
            sessionAffinity: true,
        });
        // Second hop explicitly selects the same agent so targetAgentDir matches prevAgent.
        // B8: the runner record (ts-ai-runner 0.4.68) declares codex resume-by-id TRUE
        // (`exec resume <id> <prompt>`, verified 0.154.0) — the id still flows.
        const result = await runner.execute({ role: 'coder', input: 'continue', agent: 'codex' }, ctx);

        expect(result.ok).toBe(true);
        expect(capturedFlags.sessionDir).toBe(`${workdir}/.spur/run/run-321/agent-sessions/codex`);
        expect(capturedFlags.sessionId).toBe('sess-abc');
    });

    test('different resolved agent on second hop gets different subfolder', async () => {
        const svc = svcWithRunTraced({
            exitCode: 0,
            stdout: '',
            invocation: { ...invocation(), agent: 'claude' as const },
        });
        const runner = new AgentRunActionRunner(svc, undefined, undefined, {
            sessionAffinity: true,
        });
        // Second hop: prev agent is 'codex', but the new step explicitly selects 'claude'
        // so targetAgentDir ('claude') doesn't match prevAgent ('codex') → new dir created
        const workdir = fixtureWorkdir();
        const ctx = makeCtx({
            runId: 'run-321',
            workdir,
            vars: {
                __agentSession: 'open',
                '__session.coder.dir': `${workdir}/.spur/run/run-321/agent-sessions/codex`,
                __agentSessionAgent: 'codex',
                '__session.coder.id': 'sess-abc',
            },
        });
        const result = await runner.execute({ role: 'coder', input: 'test', agent: 'claude' }, ctx);

        expect(result.ok).toBe(true);
        // The step explicitly selected 'claude', so the session is under claude, not codex
        const dir = (result.setVars as Record<string, unknown>)['__session.coder.dir'] as string;
        expect(dir).toContain('agent-sessions/claude');
        expect((result.setVars as Record<string, unknown>).__agentSessionAgent).toBe('claude');
    });
});

// ---------------------------------------------------------------------------
// Tests: R3 — latch vs affinity matrix (task 0451)
// ---------------------------------------------------------------------------

describe('R3 — latch vs affinity matrix (task 0451)', () => {
    test('affinity-on + latch open → continue not set, sessionDir passed', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        const ctx = makeCtx({
            runId: 'run-555',
            vars: { __agentSession: 'open' },
        });
        const result = await runner.execute({ role: 'coder', input: 'continue' }, ctx);

        expect(result.ok).toBe(true);
        expect(capturedFlags.continue).toBeUndefined();
        expect(capturedFlags.sessionDir).toContain('.spur/memory/runs/run-555/agent-sessions');
    });

    test('affinity-off + latch open → continue:true set (restored Q8); sessionDir run-scoped only', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        const ctx = makeCtx({
            runId: 'run-666',
            vars: { __agentSession: 'open', sessionAffinity: 'false', __agentSessionId: 'must-not-forward' },
        });
        const result = await runner.execute({ role: 'coder', input: 'resume' }, ctx);

        expect(result.ok).toBe(true);
        expect(capturedFlags.continue).toBe(true);
        // Run-scoped isolation path is still set; affinity resume (sessionId) is not.
        expect(capturedFlags.sessionDir).toContain('.spur/memory/runs/run-666/agent-sessions');
        expect(capturedFlags.sessionId).toBeUndefined();
        expect(result.setVars?.__agentSessionDir).toBeUndefined();
    });

    test('explicit continue always wins over latch and affinity', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        const ctx = makeCtx({
            runId: 'run-777',
            vars: { __agentSession: 'open', sessionAffinity: 'true' },
        });
        const result = await runner.execute({ role: 'coder', input: 'fresh', continue: false }, ctx);

        expect(result.ok).toBe(true);
        expect(capturedFlags.continue).toBe(false);
    });

    test('affinity-on + latch open + explicit continue:true → continue:true honored', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        const ctx = makeCtx({
            runId: 'run-888',
            vars: { __agentSession: 'open' },
        });
        const result = await runner.execute({ role: 'coder', input: 'resume', continue: true }, ctx);

        expect(result.ok).toBe(true);
        expect(capturedFlags.continue).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// Tests: R5 — discoverSessionId prefers *.json (task 0451)
// ---------------------------------------------------------------------------

describe('R5 — discoverSessionId prefers *.json (task 0451)', () => {
    let dir: string;
    afterEach(() => {
        if (dir) rmSync(dir, { recursive: true, force: true });
    });

    test('discovers session id from newest json file in session dir', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-r5-'));
        // The invocation returns agent: 'claude' (default), so the resolved session dir
        // is under agent-sessions/claude, not agent-sessions/omp
        const sessionDir = join(dir, '.spur', 'memory', 'runs', 'run-r5', 'agent-sessions', 'claude');
        mkdirSync(sessionDir, { recursive: true });
        // Write a non-json file first (set older mtime) then a json file (newer mtime)
        const logPath = join(sessionDir, 'session.log');
        writeFileSync(logPath, 'log content');
        // Pin the .log file's mtime to 1s ago using utimesSync
        const oldMtime = new Date(Date.now() - 1000);
        utimesSync(logPath, oldMtime, oldMtime);
        writeFileSync(join(sessionDir, 'session-abc.json'), '{}');

        const svc = svcWithRunTraced({
            exitCode: 0,
            stdout: '',
            invocation: invocation(),
        });
        const runner = new AgentRunActionRunner(svc);
        const ctx = makeCtx({
            runId: 'run-r5',
            workdir: dir,
        });
        const result = await runner.execute({ role: 'coder', input: 'hello' }, ctx);

        expect(result.ok).toBe(true);
        // session-abc.json → discovered id = 'session-abc'
        // 0894 R2: discovery writes back to the coder role slot.
        expect((result.setVars as Record<string, unknown>)['__session.coder.id']).toBe('session-abc');
    });

    test('returns undefined when session dir has only non-json files', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-r5-json-'));
        // The invocation returns agent: 'claude' (default), so the resolved session dir
        // is under agent-sessions/claude, not agent-sessions/omp
        const sessionDir = join(dir, '.spur', 'memory', 'runs', 'run-r5', 'agent-sessions', 'claude');
        mkdirSync(sessionDir, { recursive: true });
        // Only non-json files
        writeFileSync(join(sessionDir, 'session.log'), 'log content');

        const svc = svcWithRunTraced({
            exitCode: 0,
            stdout: '',
            invocation: invocation(),
        });
        const runner = new AgentRunActionRunner(svc);
        const ctx = makeCtx({
            runId: 'run-r5b',
            workdir: dir,
        });
        const result = await runner.execute({ role: 'coder', input: 'hello' }, ctx);

        expect(result.ok).toBe(true);
        // No json files → no session id discovered
        expect((result.setVars as Record<string, unknown>).__agentSessionId).toBeUndefined();
    });
});

describe('AgentRunActionRunner requiresCapabilities validation (task 0706 R4/R8)', () => {
    test('invalid requirement shape fails the step before any dispatch', async () => {
        const runTraced = mock(() => Promise.resolve({ exitCode: 0, stdout: '' }));
        const runner = new AgentRunActionRunner({ runTraced } as unknown as AgentService);
        const result = await runner.execute(
            {
                input: '/sp:dev-run 0706 --auto',
                role: 'coder',
                agent: 'pi',
                requiresCapabilities: { teleport: 'available' },
            },
            makeCtx(),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('invalid requiresCapabilities');
        expect(result.error).toContain('teleport');
        expect(runTraced).not.toHaveBeenCalled();
    });

    test('valid requirements are serialized into dispatch flags; absent requirements send no flag', async () => {
        const capturedFlags: Array<Record<string, string | boolean>> = [];
        const runTraced = mock((_input: string, flags: Record<string, string | boolean>) => {
            capturedFlags.push(flags);
            return Promise.resolve({ exitCode: 0, stdout: '' });
        });
        const runner = new AgentRunActionRunner({ runTraced } as unknown as AgentService);
        const withReqs = await runner.execute(
            {
                input: '/sp:dev-run 0706 --auto',
                role: 'coder',
                agent: 'pi',
                requiresCapabilities: { fsWrite: 'available', processSpawn: 'available' },
            },
            makeCtx(),
        );
        expect(withReqs.ok).toBe(true);
        expect(JSON.parse(String(capturedFlags[0]?.requiresCapabilities))).toEqual({
            fsWrite: 'available',
            processSpawn: 'available',
        });
        await runner.execute({ input: '/sp:dev-run 0706 --auto', role: 'coder', agent: 'pi' }, makeCtx());
        expect(capturedFlags[1]?.requiresCapabilities).toBeUndefined();
    });
});

describe('AgentRunActionRunner hard budgets (task 0707)', () => {
    function recordingBudgetBus(): {
        bus: WorkflowObservabilityBus;
        events: import('../../../src/workflow/observability').WorkflowAgentBudgetEvent[];
    } {
        const bus = new EventBus<WorkflowObservabilityEventMap>();
        const events: import('../../../src/workflow/observability').WorkflowAgentBudgetEvent[] = [];
        bus.on('workflow.agent.budget', (event) => events.push(event));
        return { bus, events };
    }

    test('R5: declared maxTokens with unavailable usage fails closed as budget-unverifiable and emits the bounded event', async () => {
        const { bus, events } = recordingBudgetBus();
        const runner = new AgentRunActionRunner(svcWithRunTraced({ exitCode: 0, stdout: 'work' }), bus);
        const result = await runner.execute({ role: 'coder', input: 'hello', maxTokens: 1000 }, makeCtx());
        expect(result.ok).toBe(false);
        expect(String(result.error)).toContain('budget-unverifiable');
        expect(result.data?.usage).toMatchObject({ availability: 'unavailable' });
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            schemaVersion: 1,
            runId: 'test-1',
            node: 's1',
            kind: 'agent.run',
            verdict: 'unverifiable',
            budget: { maxTokens: 1000 },
            severity: 'warning',
        });
        expect(JSON.stringify(events[0])).not.toContain('hello');
    });

    test('R6: measured usage under the cap keeps ok:true and reports usage in data', async () => {
        const { bus, events } = recordingBudgetBus();
        const runner = new AgentRunActionRunner(
            svcWithRunTraced({
                exitCode: 0,
                stdout: 'work',
                usage: { availability: 'measured', inputTokens: 100, outputTokens: 50 },
            }),
            bus,
        );
        const result = await runner.execute({ role: 'coder', input: 'hello', maxTokens: 500 }, makeCtx());
        expect(result.ok).toBe(true);
        expect(result.data?.usage).toMatchObject({ availability: 'measured' });
        expect(events).toHaveLength(0);
    });

    test('R6: measured usage over the cap fails with violations and emits the bounded event', async () => {
        const { bus, events } = recordingBudgetBus();
        const runner = new AgentRunActionRunner(
            svcWithRunTraced({
                exitCode: 0,
                stdout: 'work',
                usage: { availability: 'measured', inputTokens: 900, outputTokens: 900 },
            }),
            bus,
        );
        const result = await runner.execute({ role: 'coder', input: 'hello', maxTokens: 100 }, makeCtx());
        expect(result.ok).toBe(false);
        expect(String(result.error)).toContain('exceeded its declared hard budget');
        expect(String(result.error)).toContain('1800 exceed maxTokens 100');
        expect(events).toHaveLength(1);
        expect(events[0]?.verdict).toBe('over');
        expect(events[0]?.violations.join(' ')).toContain('1800 exceed maxTokens 100');
    });

    test('legacy actions without budget options dispatch unchanged and report honest unavailable usage', async () => {
        const runner = new AgentRunActionRunner(
            svcWithRunTraced({
                exitCode: 0,
                stdout: 'work',
                usage: { availability: 'unavailable', unavailabilityReason: 'no structured usage' },
            }),
        );
        const result = await runner.execute({ role: 'coder', input: 'hello' }, makeCtx());
        expect(result.ok).toBe(true);
        expect(result.data?.usage).toEqual({
            availability: 'unavailable',
            unavailabilityReason: 'no structured usage',
        });
    });

    test('invalid budget options are rejected at the trust boundary before dispatch', async () => {
        let dispatched = false;
        const svc: AgentService = {
            runTraced: async () => {
                dispatched = true;
                return { exitCode: 0, stdout: '' };
            },
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc);
        for (const bad of [{ maxTokens: 0 }, { maxTokens: -1 }, { maxCostUsd: 'abc' }]) {
            const result = await runner.execute({ role: 'coder', input: 'hello', ...bad }, makeCtx());
            expect(result.ok).toBe(false);
            expect(String(result.error)).toMatch(/maxTokens|maxCostUsd/);
        }
        expect(dispatched).toBe(false);
    });
});

describe('AgentRunActionRunner fresh-session independence (task 0710)', () => {
    function affinityCtx(): ActionRunContext {
        return makeCtx({
            vars: {
                __agentSession: 'open',
                // 0894 R2: coder role slots replaced the legacy __agentSessionDir/Id keys.
                '__session.coder.dir': '/tmp/inherited',
                '__session.coder.id': 'old-session',
                __agentSessionAgent: 'claude',
            },
        });
    }

    test('R1: freshSession bypasses inherited session id/dir and the latch, publishing only routing evidence', async () => {
        let seenFlags: Record<string, string | boolean> | undefined;
        const svc = svcCapturingFlags(
            (flags) => {
                seenFlags = flags;
            },
            { invocation: invocation({ agent: 'claude', executor: 'claude' }) },
        );
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'reviewer', input: 'review', freshSession: true }, affinityCtx());
        expect(result.ok).toBe(true);
        expect(seenFlags).toBeDefined();
        expect(seenFlags?.sessionId).toBeUndefined();
        expect(seenFlags?.continue).toBeUndefined();
        expect(String(seenFlags?.sessionDir)).toContain('fresh-s1');
        // R1: no affinity publication — the review session must not leak into a
        // subsequent implement/test-fix resume.
        expect(result.setVars?.__agentSession).toBeUndefined();
        expect(result.setVars?.__agentSessionId).toBeUndefined();
        expect(result.setVars?.__agentSessionDir).toBeUndefined();
        // R3: routing evidence IS published.
        expect(JSON.parse(String(result.setVars?.__agentRouting_s1))).toEqual({ agent: 'claude' });
    });

    test('non-fresh actions keep affinity behavior and also record routing evidence (R3)', async () => {
        let seenFlags: Record<string, string | boolean> | undefined;
        const svc = svcCapturingFlags(
            (flags) => {
                seenFlags = flags;
            },
            { invocation: invocation({ agent: 'claude', executor: 'claude' }) },
        );
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', agent: 'claude', input: 'implement' }, affinityCtx());
        expect(result.ok).toBe(true);
        expect(seenFlags?.sessionId).toBe('old-session');
        expect(seenFlags?.sessionDir).toBe('/tmp/inherited');
        expect(result.setVars?.__agentSession).toBe('open');
        expect(JSON.parse(String(result.setVars?.__agentRouting_s1))).toEqual({ agent: 'claude' });
    });

    test('R4/R5: P1 review resolving the same executor as implementation fails closed before dispatch', async () => {
        let dispatched = false;
        const svc: AgentService = {
            resolve: async () => ({ ok: true, agent: 'claude', executor: 'claude', source: 'role' }),
            // 1260 R3: the distinctness policy now runs in the executor's per-attempt
            // `beforeDispatch` hook, so the fixture models the real executor and invokes it.
            runTraced: async (
                _input: string | undefined,
                _flags: Record<string, string | boolean>,
                _deps: unknown,
                execution?: { beforeDispatch?: (attempt: { agent: string; executor?: string }) => Promise<void> },
            ) => {
                await execution?.beforeDispatch?.({ agent: 'claude', executor: 'claude' });
                dispatched = true;
                return { exitCode: 0, stdout: '' };
            },
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'reviewer', input: 'review', priority: 'P1', compareExecutorWith: 'implement' },
            makeCtx({ vars: { __agentRouting_implement: '{"agent":"claude"}' } }),
        );
        expect(result.ok).toBe(false);
        expect(String(result.error)).toContain("different executor than implementation ('claude')");
        expect(dispatched).toBe(false);
    });

    test('R4/R5: missing implementation routing evidence fails closed before dispatch', async () => {
        let dispatched = false;
        const svc: AgentService = {
            resolve: async () => ({ ok: true, agent: 'pi', executor: 'pi', source: 'role' }),
            runTraced: async () => {
                dispatched = true;
                return { exitCode: 0, stdout: '' };
            },
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'reviewer', input: 'review', priority: 'P1' },
            makeCtx({ vars: {} }),
        );
        expect(result.ok).toBe(false);
        expect(String(result.error)).toContain('__agentRouting_implement');
        expect(dispatched).toBe(false);
    });

    test('1260 R3: routing evidence names the FINAL invocation executor profile and model', async () => {
        const svc: AgentService = {
            resolve: async () => ({ ok: true, agent: 'pi', executor: 'std-exec', source: 'role' }),
            // The executor replaced the profile mid-action; the writeback must carry the ACTUAL
            // final identity, not the pre-dispatch resolution.
            runTraced: async () => ({
                exitCode: 0,
                stdout: 'reviewed',
                invocation: invocation({ agent: 'claude', executor: 'capable-exec', model: 'anthropic/claude-opus' }),
            }),
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'reviewer', input: 'review' }, makeCtx({ vars: {} }));

        expect(result.ok).toBe(true);
        expect(JSON.parse(String(result.setVars?.__agentRouting_s1))).toEqual({
            agent: 'capable-exec',
            model: 'anthropic/claude-opus',
        });
    });

    test('R4: a P1 review on a distinct executor dispatches normally', async () => {
        const svc: AgentService = {
            resolve: async () => ({ ok: true, agent: 'pi', executor: 'pi', source: 'role' }),
            runTraced: async () => ({ exitCode: 0, stdout: 'reviewed', invocation: invocation({ executor: 'pi' }) }),
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'reviewer', input: 'review', priority: 'P1', compareExecutorWith: 'implement' },
            makeCtx({ vars: { __agentRouting_implement: '{"agent":"claude"}' } }),
        );
        expect(result.ok).toBe(true);
    });

    test('backward compat: no priority means no distinctness gate and no resolve call', async () => {
        let resolveCalls = 0;
        const svc: AgentService = {
            resolve: async () => {
                resolveCalls += 1;
                return { ok: true, agent: 'claude', executor: 'claude', source: 'default' };
            },
            runTraced: async () => ({ exitCode: 0, stdout: '' }),
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'reviewer', input: 'review' }, makeCtx({ vars: {} }));
        expect(result.ok).toBe(true);
        expect(resolveCalls).toBe(0);
    });
});

describe('AgentRunActionRunner operational trip wires (task 0708)', () => {
    function recordingTripBus(): {
        bus: WorkflowObservabilityBus;
        trips: import('../../../src/workflow/observability').WorkflowTripwireFiredEvent[];
    } {
        const bus = new EventBus<WorkflowObservabilityEventMap>();
        const trips: import('../../../src/workflow/observability').WorkflowTripwireFiredEvent[] = [];
        bus.on('workflow.tripwire.fired', (event) => trips.push(event));
        return { bus, trips };
    }

    test('R3/R4/R7: hard-budget failure emits the canonical trip-wire event and stops with the next decision', async () => {
        const { bus, trips } = recordingTripBus();
        let dispatches = 0;
        const svc: AgentService = {
            runTraced: async () => {
                dispatches += 1;
                return {
                    exitCode: 0,
                    stdout: 'work',
                    usage: { availability: 'measured', inputTokens: 900, outputTokens: 900 },
                };
            },
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc, bus);
        const result = await runner.execute({ role: 'coder', input: 'hello', maxTokens: 100 }, makeCtx());
        expect(result.ok).toBe(false);
        // R7: the exact next decision required is named in the failure.
        expect(String(result.error)).toContain('Next decision required');
        // R2: exactly one dispatch ran — no subsequent action after the wire fired.
        expect(dispatches).toBe(1);
        // R4: canonical bounded event with policy, correlation, and next decision.
        expect(trips).toHaveLength(1);
        expect(trips[0]).toMatchObject({
            schemaVersion: 1,
            runId: 'test-1',
            node: 's1',
            kind: 'agent.run',
            severity: 'warning',
            policy: { id: 'hard-budget', version: 1 },
            response: 'fail',
        });
        expect(trips[0]?.nextDecision).toContain('raise the declared budget');
    });

    test('output-drop telemetry fires the wire but the healthy result is unchanged (R1/R4)', async () => {
        const { bus, trips } = recordingTripBus();
        const svc: AgentService = {
            runTraced: async (_input: unknown, _flags: unknown, _ctx: unknown, opts?: unknown) => {
                const observer = (opts as { observer?: (event: { kind: string; chunks?: number }) => void } | undefined)
                    ?.observer;
                observer?.({ kind: 'dropped', chunks: 5 });
                return { exitCode: 0, stdout: 'work' };
            },
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc, bus);
        const result = await runner.execute({ role: 'coder', input: 'hello' }, makeCtx());
        // Bounded-relay drops degrade evidence; they must not flip a healthy result.
        expect(result.ok).toBe(true);
        expect(trips).toHaveLength(1);
        expect(trips[0]).toMatchObject({
            policy: { id: 'output-drop', version: 1 },
            response: 'continue',
        });
        expect(trips[0]?.observed).toContain('5 output chunk(s)');
    });

    test('no trip-wire event on a healthy run', async () => {
        const { bus, trips } = recordingTripBus();
        const runner = new AgentRunActionRunner(svcWithRunTraced({ exitCode: 0, stdout: 'work' }), bus);
        const result = await runner.execute({ role: 'coder', input: 'hello' }, makeCtx());
        expect(result.ok).toBe(true);
        expect(trips).toHaveLength(0);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentRunActionRunner contract violations (task 0870 / ADR-118)
// ---------------------------------------------------------------------------

describe('AgentRunActionRunner contract violations (task 0870)', () => {
    let dir: string;
    afterEach(() => {
        if (dir) rmSync(dir, { recursive: true, force: true });
    });

    function recordingContractBus(): {
        bus: WorkflowObservabilityBus;
        events: import('../../../src/workflow/observability').WorkflowAgentContractViolationEvent[];
    } {
        const bus = new EventBus<WorkflowObservabilityEventMap>();
        const events: import('../../../src/workflow/observability').WorkflowAgentContractViolationEvent[] = [];
        bus.on('workflow.agent.contract-violation', (event) => events.push(event));
        return { bus, events };
    }

    test('R1/R2/R4: answerFile with an empty answer → named contract-violation (observed: empty)', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-cv-answer-'));
        const file = join(dir, 'answer.txt');
        const { bus, events } = recordingContractBus();
        const svc = svcWithRunTraced({ exitCode: 0, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc, bus);
        const result = await runner.execute({ role: 'coder', input: 'verify', answerFile: file }, makeCtx());

        expect(result.ok).toBe(false);
        expect(result.data).toMatchObject({
            exitCode: 0,
            outcome: 'contract-violation',
            contract: 'answerFile',
            observed: 'empty',
        });
        expect(result.error).toContain('empty answer');
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            contract: 'answerFile',
            observed: 'empty',
            node: 's1',
            kind: 'agent.run',
            agent: '<default>',
        });
        expect(JSON.stringify(events[0])).not.toContain('verify');
    });

    test('R1/R2/R4: answerFile with a non-empty answer keeps ok:true (no violation)', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-cv-answer-ok-'));
        const file = join(dir, 'answer.txt');
        const { bus, events } = recordingContractBus();
        const svc = svcWithRunTraced({ exitCode: 0, stdout: 'Verdict: PASS', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc, bus);
        const result = await runner.execute({ role: 'coder', input: 'verify', answerFile: file }, makeCtx());

        expect(result.ok).toBe(true);
        expect(result.data?.outcome).toBeUndefined();
        expect(events).toHaveLength(0);
    });

    test('R1/R2: expectFile missing after a clean exit → named contract-violation (observed: missing)', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-cv-missing-'));
        const { bus, events } = recordingContractBus();
        const svc = svcWithRunTraced({ exitCode: 0, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc, bus);
        const result = await runner.execute(
            { role: 'coder', input: 'build', expectFile: 'missing.txt', cwd: dir },
            makeCtx(),
        );

        expect(result.ok).toBe(false);
        expect(result.error).toContain('expected file is absent');
        expect(result.data).toMatchObject({
            outcome: 'contract-violation',
            contract: 'expectFile',
            observed: 'missing',
        });
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ contract: 'expectFile', observed: 'missing' });
    });

    test('R1/R2: expectFile empty after a clean exit → named contract-violation (observed: empty)', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-cv-empty-'));
        const file = join(dir, 'verdict.txt');
        const { bus, events } = recordingContractBus();
        const svc = svcWithEffect(() => writeFileSync(file, ''), { invocation: invocation() });
        const runner = new AgentRunActionRunner(svc, bus);
        const result = await runner.execute(
            { role: 'coder', input: 'verify', expectFile: 'verdict.txt', cwd: dir },
            makeCtx(),
        );

        expect(result.ok).toBe(false);
        expect(result.error).toContain('expected file is empty');
        expect(result.data).toMatchObject({
            outcome: 'contract-violation',
            contract: 'expectFile',
            observed: 'empty',
        });
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ contract: 'expectFile', observed: 'empty' });
    });

    test('R1/R2: requireDiff with zero non-corpus changes → named contract-violation (observed: empty)', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-cv-nodiff-'));
        const { bus, events } = recordingContractBus();
        const svc = svcWithRunTraced({ exitCode: 0, stdout: '', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc, bus);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx(),
        );

        expect(result.ok).toBe(false);
        expect(result.error).toContain('empty implement');
        expect(result.data).toMatchObject({
            outcome: 'contract-violation',
            contract: 'requireDiff',
            observed: 'empty',
        });
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ contract: 'requireDiff', observed: 'empty' });
    });

    test('R1/R2: requireDiff out-of-scope → named contract-violation (observed: out-of-scope)', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-cv-scope-'));
        gitInit(dir);
        const taskFile = join(dir, 'docs/tasks3/0870_probe.md');
        mkdirSync(dirname(taskFile), { recursive: true });
        writeFileSync(taskFile, '## 0870. probe\n\nAuthor `plugins/sp/commands/dev-find-conflict.md`.\n');
        const owned = join(dir, 'plugins/sp/commands/dev-find-conflict.md');
        mkdirSync(dirname(owned), { recursive: true });
        writeFileSync(owned, 'base');
        gitCommitAll(dir, 'base');

        const { bus, events } = recordingContractBus();
        const rogue = join(dir, 'packages/app/src/observability/agent-execution.ts');
        const svc = svcWithEffect(() => {
            writeFileSync(owned, 'implemented');
            mkdirSync(dirname(rogue), { recursive: true });
            writeFileSync(rogue, 'export function redactAndBound() {}');
        });
        const runner = new AgentRunActionRunner(svc, bus);
        const result = await runner.execute(
            { role: 'coder', input: 'implement', requireDiff: true, cwd: dir },
            makeCtx({ vars: { wbs: '0870' } }),
        );

        expect(result.ok).toBe(false);
        expect(result.error).toContain('packages/app/src/observability/agent-execution.ts');
        expect(result.data).toMatchObject({
            outcome: 'contract-violation',
            contract: 'requireDiff',
            observed: 'out-of-scope: packages/app/src/observability/agent-execution.ts',
        });
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            contract: 'requireDiff',
            observed: 'out-of-scope: packages/app/src/observability/agent-execution.ts',
        });
    });

    test('R5: a non-zero executor exit keeps its bare-failure shape (no contract discriminator)', async () => {
        dir = mkdtempSync(join(tmpdir(), 'agent-run-cv-exec-'));
        const { bus, events } = recordingContractBus();
        const svc = svcWithRunTraced({ exitCode: 3, stdout: 'boom', invocation: invocation() });
        const runner = new AgentRunActionRunner(svc, bus);
        const result = await runner.execute({ role: 'coder', input: 'hello' }, makeCtx());

        expect(result.ok).toBe(false);
        expect(result.error).toContain('exited with code 3');
        expect(result.data?.outcome).toBeUndefined();
        expect(result.data?.contract).toBeUndefined();
        expect(result.data?.observed).toBeUndefined();
        expect(events).toHaveLength(0);
    });
});

// ---------------------------------------------------------------------------
// Tests: B8 task 0889 — runner capability record drives session dispatch
// ---------------------------------------------------------------------------

describe('AgentRunActionRunner session capability gating (B8 / task 0889)', () => {
    function recordingContractBus(): {
        bus: WorkflowObservabilityBus;
        events: import('../../../src/workflow/observability').WorkflowAgentContractViolationEvent[];
    } {
        const bus = new EventBus<WorkflowObservabilityEventMap>();
        const events: import('../../../src/workflow/observability').WorkflowAgentContractViolationEvent[] = [];
        bus.on('workflow.agent.contract-violation', (event) => events.push(event));
        return { bus, events };
    }

    const b8Workdir = fixtureWorkdir();

    /** Inherited affinity vars simulating a mid-workflow session for the named agent. */
    function affinityCtx(agent: string): ActionRunContext {
        return makeCtx({
            runId: 'run-b8',
            workdir: b8Workdir,
            vars: {
                __agentSession: 'open',
                // 0894 R2: coder role slots replaced the legacy __agentSessionDir/Id keys.
                '__session.coder.dir': `${b8Workdir}/.spur/run/run-b8/agent-sessions/${agent}`,
                __agentSessionAgent: agent,
                '__session.coder.id': 'sess-inherited',
            },
        });
    }

    test('R2: resume-incapable agent (gemini record) emits no resume flag and records session: fresh', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc, undefined, undefined, { sessionAffinity: true });
        const result = await runner.execute(
            { role: 'coder', input: 'continue the work', agent: 'gemini', continue: true },
            affinityCtx('gemini'),
        );

        expect(result.ok).toBe(true);
        // The dir stays (Spur-side log capture); every resume-style flag goes.
        expect(capturedFlags.sessionDir).toBe(`${b8Workdir}/.spur/run/run-b8/agent-sessions/gemini`);
        expect(capturedFlags.sessionId).toBeUndefined();
        expect(capturedFlags.continue).toBeUndefined();
        expect(result.data).toMatchObject({ session: 'fresh' });
        // Downstream steps learn the session cannot resume — the latch never arms.
        expect(result.setVars).toMatchObject({ __agentSession: 'no-resume' });
        expect((result.setVars as Record<string, unknown>)['__session.coder.id']).toBeUndefined();
        expect((result.setVars as Record<string, unknown>)['__session.coder.dir']).toBeDefined();
    });

    test('R2: latch stays unarmed for a resume-incapable agent (no failed-resume dispatch first)', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc, undefined, undefined, { sessionAffinity: true });
        const result = await runner.execute(
            { role: 'coder', input: 'next step', agent: 'gemini' },
            affinityCtx('gemini'),
        );

        expect(result.ok).toBe(true);
        expect(capturedFlags.sessionId).toBeUndefined();
        expect(capturedFlags.continue).toBeUndefined();
        expect(result.data).toMatchObject({ session: 'fresh' });
    });

    test('R2: capable agent (claude record) keeps affinity resume behavior unchanged', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc, undefined, undefined, { sessionAffinity: true });
        const result = await runner.execute(
            { role: 'coder', input: 'continue', agent: 'claude' },
            affinityCtx('claude'),
        );

        expect(result.ok).toBe(true);
        expect(capturedFlags.sessionId).toBe('sess-inherited');
        // 0894 R3: the action now always records the session outcome; a resumed
        // capable dispatch records 'reused' (was absent pre-0894).
        expect(
            result.data && typeof result.data === 'object'
                ? (result.data as Record<string, unknown>).session
                : undefined,
        ).toBe('reused');
        expect(result.setVars).toMatchObject({ __agentSession: 'open', '__session.coder.id': 'sess-inherited' });
    });

    test('R4: unmet session requirement → ADR-118 contract-violation BEFORE spawn, naming executor + axis', async () => {
        const runTraced = mock(() => Promise.resolve({ exitCode: 0, stdout: '' }));
        const { bus, events } = recordingContractBus();
        const svc = {
            resolve: async () => ({ ok: true, agent: 'gemini', executor: 'gemini' }),
            runTraced,
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc, bus);
        const result = await runner.execute(
            {
                role: 'coder',
                input: 'structured work',
                agent: 'gemini',
                requiresCapabilities: { resumeById: 'available' },
            },
            makeCtx(),
        );

        expect(result.ok).toBe(false);
        expect(result.data).toMatchObject({
            outcome: 'contract-violation',
            contract: 'requiresCapabilities',
        });
        expect(String(result.error)).toContain('gemini');
        expect(String(result.error)).toContain('resumeById');
        // Pre-spawn gate: no subprocess was ever created.
        expect(runTraced).not.toHaveBeenCalled();
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ contract: 'requiresCapabilities', kind: 'agent.run' });
    });

    test('R4: met session requirement dispatches with the requirement serialized', async () => {
        const capturedFlags: Array<Record<string, string | boolean>> = [];
        const runTraced = mock((_input: string, flags: Record<string, string | boolean>) => {
            capturedFlags.push(flags);
            return Promise.resolve({ exitCode: 0, stdout: '' });
        });
        const svc = {
            resolve: async () => ({ ok: true, agent: 'pi', executor: 'pi' }),
            runTraced,
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            {
                role: 'coder',
                input: 'structured work',
                agent: 'pi',
                requiresCapabilities: { structuredOutput: 'available', resumeById: 'available' },
            },
            makeCtx(),
        );

        expect(result.ok).toBe(true);
        expect(JSON.parse(String(capturedFlags[0]?.requiresCapabilities))).toEqual({
            structuredOutput: 'available',
            resumeById: 'available',
        });
    });

    test('R4: binary unknown to the runner fails closed on session requirements', async () => {
        const runTraced = mock(() => Promise.resolve({ exitCode: 0, stdout: '' }));
        const svc = {
            resolve: async () => ({ ok: true, agent: 'mystery-bin', executor: 'mystery-bin' }),
            runTraced,
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            {
                role: 'coder',
                input: 'work',
                agent: 'mystery-bin',
                requiresCapabilities: { structuredOutput: 'available' },
            },
            makeCtx(),
        );

        expect(result.ok).toBe(false);
        expect(result.data).toMatchObject({ outcome: 'contract-violation', contract: 'requiresCapabilities' });
        expect(String(result.error)).toContain('mystery-bin');
        expect(String(result.error)).toContain('no capability record');
        expect(runTraced).not.toHaveBeenCalled();
    });

    // Task 0898 R1: an explicit `continue: true` with no input against a record
    // that cannot resume by id has no prompt to fall back to — the step must fail
    // pre-spawn as the ADR-118 contract violation, not die generically in the
    // service (`Prompt is required`) after the flag was silently dropped.
    test('0898 R1: resume-only step (continue, no input) against a resume-incapable record fails pre-spawn as a contract violation', async () => {
        const runTraced = mock(() => Promise.resolve({ exitCode: 0, stdout: '' }));
        const { bus, events } = recordingContractBus();
        const svc = {
            resolve: async () => ({ ok: true, agent: 'gemini', executor: 'gemini' }),
            runTraced,
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc, bus);
        const result = await runner.execute({ role: 'coder', agent: 'gemini', continue: true }, makeCtx());

        expect(result.ok).toBe(false);
        expect(result.data).toMatchObject({
            outcome: 'contract-violation',
            contract: 'requiresCapabilities',
            observed: 'missing: resumeById',
        });
        expect(String(result.error)).toContain('gemini');
        expect(String(result.error)).toContain('resume-by-id');
        // Pre-spawn gate: runTraced is never reached on this path.
        expect(runTraced).not.toHaveBeenCalled();
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            contract: 'requiresCapabilities',
            kind: 'agent.run',
            agent: 'gemini',
            observed: 'missing: resumeById',
        });
    });

    test('0898 R1: continue WITH input on a resume-incapable record still dispatches fresh (B8 R2 regression guard)', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'fresh work', agent: 'gemini', continue: true },
            makeCtx(),
        );

        expect(result.ok).toBe(true);
        expect(capturedFlags.continue).toBeUndefined();
        expect(result.data).toMatchObject({ session: 'fresh' });
    });

    test('0898 R1: resume-capable agent (claude record) keeps continue-without-input dispatching with the flag', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', agent: 'claude', continue: true }, makeCtx());

        expect(result.ok).toBe(true);
        expect(capturedFlags.continue).toBe(true);
    });

    test('0898 R1: agent unknown to the runner keeps legacy behavior (no gate, dispatch proceeds)', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute({ role: 'coder', agent: 'custom-exec', continue: true }, makeCtx());

        expect(result.ok).toBe(true);
        expect(capturedFlags.continue).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// Tests: B7 R6/R7 — pin invalidation, trace columns, E6 mapping id (task 0895)
// ---------------------------------------------------------------------------
describe('AgentRunActionRunner pin invalidation + trace columns (0895)', () => {
    const PIN_A = JSON.stringify({ name: 'claude-a', agent: 'claude', tier: 2 });

    /** Fake service: pinned executor reads as disabled; fresh re-resolve lands on claude-b. */
    function svcWithDisabledPin(
        availability: { disabled: boolean; owner?: string; reason?: string } | undefined,
        dispatchExitCode = 0,
    ) {
        let capturedFlags: Record<string, string | boolean> = {};
        let rerollFlags: Record<string, string | boolean> = {};
        const svc = {
            executorAvailability: async () => availability,
            resolveRoleFresh: async (flags: Record<string, string | boolean> = {}) => {
                rerollFlags = flags;
                return {
                    ok: true,
                    agent: 'claude',
                    executor: 'claude-b',
                    model: 'sonnet',
                    tier: 3,
                    source: 'role',
                    role: 'coder',
                };
            },
            runTraced: async (_input: string | undefined, flags: Record<string, string | boolean>) => {
                capturedFlags = flags;
                return { exitCode: dispatchExitCode, stdout: '', invocation: invocation({ agent: 'claude' }) };
            },
            flags: () => capturedFlags,
            reroll: () => rerollFlags,
        } as unknown as AgentService & {
            flags: () => Record<string, string | boolean>;
            reroll: () => Record<string, string | boolean>;
        };
        return svc;
    }

    // 1255 R3: the fresh role re-resolution replaces a DISABLED pin, so the stage's declared
    // capability requirements must ride the re-resolve call — otherwise the walk can land on a
    // candidate the pre-spawn guard then refuses, hard-failing a dispatch that had an eligible
    // alternative. The requirement flag is the same one the guard consumes.
    test('1255 R3: the disabled-pin re-resolution carries the stage requiresCapabilities', async () => {
        const svc = svcWithDisabledPin({ disabled: true, owner: 'drain' });
        const runner = new AgentRunActionRunner(svc);
        const ctx = makeCtx({ runId: 'run-1255', vars: { '__executor.coder': PIN_A } });
        const result = await runner.execute(
            { role: 'coder', input: 'hello', requiresCapabilities: { fsWrite: 'available' } },
            ctx,
        );
        expect(result.ok).toBe(true);
        const flags = (svc as unknown as { reroll: () => Record<string, string | boolean> }).reroll();
        expect(flags.role).toBe('coder');
        expect(JSON.parse(String(flags.requiresCapabilities))).toEqual({ fsWrite: 'available' });

        // No requirement means no flag — the re-resolution contract stays unchanged for stages
        // that declare nothing (R3 "No requirements means unchanged resolution").
        const plain = svcWithDisabledPin({ disabled: true, owner: 'drain' });
        await new AgentRunActionRunner(plain).execute({ role: 'coder', input: 'hello' }, ctx);
        const plainFlags = (plain as unknown as { reroll: () => Record<string, string | boolean> }).reroll();
        expect(plainFlags.requiresCapabilities).toBeUndefined();
    });

    test('mid-run disable re-resolves the role once: fresh dispatch, new pin persisted, trace records the hop (R1)', async () => {
        const svc = svcWithDisabledPin({ disabled: true, owner: 'drain', reason: 'quota exhausted' });
        const runner = new AgentRunActionRunner(svc);
        const ctx = makeCtx({
            runId: 'run-895',
            vars: {
                '__executor.coder': PIN_A,
                // Would resume the old pin's session if invalidation did not force fresh.
                '__session.coder.dir': '/tmp/sdir',
                '__session.coder.id': 'sess-old',
                __agentSessionAgent: 'claude',
            },
        });
        const result = await runner.execute({ role: 'coder', input: 'hello' }, ctx);

        expect(result.ok).toBe(true);
        const flags = (svc as unknown as { flags: () => Record<string, string | boolean> }).flags();
        // Fresh session: the disabled pin's session slot is never resumed.
        expect(flags.sessionId).toBeUndefined();
        expect(flags.sessionDir).toContain('agent-sessions/claude-b');
        expect(flags['run-id']).toBe('run-895');
        const data = result.data as Record<string, unknown>;
        expect(data.executor).toBe('claude-b');
        expect(data.session).toBe('fresh');
        expect(data.pinReresolved).toBe(true);
        expect(data.pinReresolvedFrom).toBe('claude-a');
        expect(data.pinReresolvedOwner).toBe('drain');
        expect(data.pinReresolvedReason).toBe('quota exhausted');
        // The re-resolved pin and the once-per-run marker persist for later stages.
        const newPin = JSON.parse((result.setVars as Record<string, string>)['__executor.coder'] as string);
        expect(newPin.name).toBe('claude-b');
        expect(result.setVars?.['__executorReresolved.coder']).toBe('true');
        // P2: the previous executor's session slot is abandoned — a later reuse
        // stage must not pair claude-b with claude-a's session.
        expect(result.setVars?.['__session.coder.dir']).toBe('');
        expect(result.setVars?.['__session.coder.id']).toBe('');
    });

    test('cleared session slot never resumes the abandoned executor session (P2 follow-up)', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        const ctx = makeCtx({
            runId: 'run-895b',
            vars: {
                '__executor.coder': JSON.stringify({ name: 'claude-b', agent: 'claude', tier: 3 }),
                // Slot cleared by the re-resolved stage — must read as absent.
                '__session.coder.dir': '',
                '__session.coder.id': '',
                __agentSessionAgent: 'claude',
            },
        });
        const result = await runner.execute({ role: 'coder', input: 'hello' }, ctx);

        expect(result.ok).toBe(true);
        expect(capturedFlags.sessionId).toBeUndefined();
        const data = result.data as Record<string, unknown>;
        expect(data.session).toBe('fresh');
    });

    test('re-resolve writeback persists even when the re-resolved dispatch fails (P2 follow-up)', async () => {
        const svc = svcWithDisabledPin({ disabled: true, owner: 'drain' }, 3);
        const runner = new AgentRunActionRunner(svc);
        const ctx = makeCtx({
            runId: 'run-895c',
            vars: { '__executor.coder': PIN_A },
        });
        const result = await runner.execute({ role: 'coder', input: 'hello' }, ctx);

        expect(result.ok).toBe(false);
        // The ladder spend is a run-level fact: pin + marker survive the failure
        // so the next stage does not re-run the doctor walk.
        const newPin = JSON.parse((result.setVars as Record<string, string>)['__executor.coder'] as string);
        expect(newPin.name).toBe('claude-b');
        expect(result.setVars?.['__executorReresolved.coder']).toBe('true');
        expect(result.setVars?.['__session.coder.id']).toBe('');
    });

    test('second disable after re-resolution fails the stage loudly (executor failure, not contract-violation — R1)', async () => {
        const svc = svcWithDisabledPin({ disabled: true, owner: 'drain', reason: 'quota exhausted' });
        const runner = new AgentRunActionRunner(svc);
        const ctx = makeCtx({
            runId: 'run-895',
            vars: {
                '__executor.coder': PIN_A,
                '__executorReresolved.coder': 'true',
            },
        });
        const result = await runner.execute({ role: 'coder', input: 'hello' }, ctx);

        expect(result.ok).toBe(false);
        expect(result.error).toContain('ladder is exhausted');
        expect(result.error).toContain('claude-a');
        expect(result.error).toContain('drain');
        // ADR-118's third outcome is reserved for declared post-conditions;
        // ladder exhaustion stays a plain executor failure.
        expect((result.data as Record<string, unknown> | undefined)?.outcome).toBeUndefined();
    });

    test('resumed pinned stage records executor + sessionId + session=reused and maps E6 by run id (R2/R3)', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        const ctx = makeCtx({
            runId: 'run-e6',
            vars: {
                '__session.coder.dir': '/tmp/sdir',
                '__session.coder.id': 'sess-456',
                __agentSessionAgent: 'omp',
            },
        });
        const result = await runner.execute({ role: 'coder', input: 'hello', agent: 'omp' }, ctx);

        expect(result.ok).toBe(true);
        // R3: the mapping joins on the workflow run id, never a minted one.
        expect(capturedFlags['run-id']).toBe('run-e6');
        expect(capturedFlags.sessionId).toBe('sess-456');
        const data = result.data as Record<string, unknown>;
        expect(data.executor).toBe('omp');
        expect(data.sessionId).toBe('sess-456');
        expect(data.session).toBe('reused');
    });

    test('E73 1527 R1: passes step and parent-run-id alongside run-id', async () => {
        let capturedFlags: Record<string, string | boolean> = {};
        const svc = svcCapturingFlags((f) => {
            capturedFlags = f;
        });
        const runner = new AgentRunActionRunner(svc);
        const ctx = makeCtx({ runId: 'wf-run-1527', stateOrNodeId: 'doc-sync' });
        const result = await runner.execute({ role: 'coder', input: 'sync docs' }, ctx);
        expect(result.ok).toBe(true);
        expect(capturedFlags['run-id']).toBe('wf-run-1527');
        expect(capturedFlags.step).toBe('doc-sync');
        expect(capturedFlags['parent-run-id']).toBe('wf-run-1527');
    });
});

describe('1739 repair-tier climb', () => {
    const defaultPolicy = AgentConfigSchema.parse({ routing: {} }).routing as RoutingPolicy;

    function setup(input: {
        policy?: RoutingPolicy;
        gateCount?: string;
        reviewCount?: string;
        pin?: Record<string, unknown>;
        reroll?: Record<string, unknown>;
    }) {
        const workdir = mkdtempSync(join(tmpdir(), 'repair-tier-'));
        mkdirSync(join(workdir, '.spur', 'run'), { recursive: true });
        if (input.gateCount !== undefined) {
            writeFileSync(join(workdir, '.spur', 'run', 'run-1739-gate-fix-attempt'), `${input.gateCount}\n`);
        }
        if (input.reviewCount !== undefined) {
            writeFileSync(join(workdir, '.spur', 'run', 'run-1739-review-fix-attempt'), `${input.reviewCount}\n`);
        }
        const rerollCalls: Array<Record<string, string | boolean>> = [];
        const dispatched: Array<Record<string, string | boolean>> = [];
        const svc = {
            routingPolicy: async () => input.policy ?? defaultPolicy,
            resolveRoleFresh: async (flags: Record<string, string | boolean>) => {
                rerollCalls.push(flags);
                return {
                    ok: true,
                    agent: 'pi',
                    source: 'role',
                    role: 'coder',
                    executor: 'claude-b',
                    tier: 'capable-2',
                    ...(input.reroll ?? {}),
                };
            },
            runTraced: async (_input: string | undefined, flags: Record<string, string | boolean>) => {
                dispatched.push(flags);
                return {
                    exitCode: 0,
                    stdout: '',
                    invocation: invocation({
                        agent: 'claude',
                        executor: 'claude-b',
                        model: 'claude-opus',
                        cwd: workdir,
                    }),
                };
            },
        } as unknown as AgentService;
        const ctx = makeCtx({
            runId: 'run-1739',
            workdir,
            vars: {
                '__executor.coder': JSON.stringify(
                    input.pin ?? { name: 'claude-a', agent: 'claude', tier: 'standard', auto: true },
                ),
            },
        });
        return { svc, ctx, rerollCalls, dispatched, workdir };
    }

    test('first repair keeps the coder tier, second repair climbs to repair.then and starts fresh', async () => {
        const first = setup({ gateCount: '1', reviewCount: '0' });
        const firstResult = await new AgentRunActionRunner(first.svc).execute(
            { role: 'coder', input: 'fix', routeStage: 'repair', session: 'reuse' },
            first.ctx,
        );
        expect(firstResult.ok).toBe(true);
        expect(first.rerollCalls).toHaveLength(0);
        expect(firstResult.setVars?.__repairTier).toBeUndefined();

        const second = setup({ gateCount: '1', reviewCount: '1' });
        const secondResult = await new AgentRunActionRunner(second.svc).execute(
            { role: 'coder', input: 'fix', routeStage: 'repair', session: 'reuse' },
            second.ctx,
        );
        expect(secondResult.ok).toBe(true);
        expect(second.rerollCalls).toHaveLength(1);
        expect(second.rerollCalls[0]).toMatchObject({
            role: 'coder',
            routeStage: 'repair',
            repairs: '2',
            coderTier: 'standard',
        });
        const newPin = JSON.parse(String(secondResult.setVars?.['__executor.coder']));
        expect(newPin.name).toBe('claude-b');
        expect(newPin.tier).toBe('capable-2');
        expect(JSON.parse(String(secondResult.setVars?.__repairTier))).toMatchObject({
            repairNumber: 2,
            from: 'standard',
            tier: 'capable-2',
            reason: 'repair-tier',
        });
        expect((secondResult.data as Record<string, unknown>).session).toBe('fresh');
        // Gate log and findings still ride the repair input.
        expect(readFileSync(join(second.workdir, '.spur', 'run', 'run-1739-repair-tier.json'), 'utf8')).toContain(
            '"reason":"repair-tier"',
        );
    });

    test('same_tier 0 climbs immediately; an already stronger coder never climbs; explicit pins never climb', async () => {
        const zero: RoutingPolicy = {
            ...defaultPolicy,
            repair: { ...defaultPolicy.repair, same_tier: 0 },
        };
        const immediate = setup({ policy: zero, gateCount: '1', reviewCount: '0' });
        const immediateResult = await new AgentRunActionRunner(immediate.svc).execute(
            { role: 'coder', input: 'fix', routeStage: 'repair' },
            immediate.ctx,
        );
        expect(immediateResult.ok).toBe(true);
        expect(immediate.rerollCalls).toHaveLength(1);

        const stronger = setup({
            gateCount: '1',
            reviewCount: '1',
            pin: { name: 'claude-strong', agent: 'claude', tier: 'capable-2', auto: true },
        });
        await new AgentRunActionRunner(stronger.svc).execute(
            { role: 'coder', input: 'fix', routeStage: 'repair' },
            stronger.ctx,
        );
        expect(stronger.rerollCalls).toHaveLength(0);

        const explicit = setup({
            gateCount: '1',
            reviewCount: '1',
            pin: { name: 'claude-a', agent: 'claude', tier: 'standard' },
        });
        await new AgentRunActionRunner(explicit.svc).execute(
            { role: 'coder', input: 'fix', routeStage: 'repair' },
            explicit.ctx,
        );
        expect(explicit.rerollCalls).toHaveLength(0);
    });

    test('a repair reports the climbed floor and hands an unresolvable climb to auto', async () => {
        const climbed = setup({ gateCount: '1', reviewCount: '1' });
        const climbedResult = await new AgentRunActionRunner(climbed.svc).execute(
            { role: 'coder', input: 'fix', routeStage: 'repair' },
            climbed.ctx,
        );
        expect(climbed.dispatched[0]).toMatchObject({ autoPin: 'true', repairs: '2', coderTier: 'standard' });
        expect(climbedResult.data).toMatchObject({ routedFloor: 'capable-2', tierUsed: 'capable-2' });

        // Nothing resolves at the climbed tier: do not quietly keep the pin that failed twice.
        const stuck = setup({ gateCount: '1', reviewCount: '1', reroll: { ok: false, message: 'none usable' } });
        await new AgentRunActionRunner(stuck.svc).execute(
            { role: 'coder', agent: 'auto', input: 'fix', routeStage: 'repair' },
            stuck.ctx,
        );
        expect(stuck.dispatched[0]).toMatchObject({ agent: 'auto', repairs: '2', coderTier: 'standard' });
        expect(stuck.dispatched[0]?.pinResolved).toBeUndefined();
    });

    test('a disabled automatic pin re-resolves with its stage request, and falls back to auto', async () => {
        const run = async (reroll?: Record<string, unknown>) => {
            const env = setup({ ...(reroll !== undefined ? { reroll } : {}) });
            (env.svc as unknown as Record<string, unknown>).executorAvailability = async (name: string) =>
                name === 'claude-a' ? { disabled: true, owner: 'quota' } : { disabled: false };
            const ctx = makeCtx({
                runId: 'run-1739',
                workdir: env.workdir,
                vars: { ...env.ctx.vars, taskPriority: 'P1', taskComplexity: 'complex' },
            });
            const result = await new AgentRunActionRunner(env.svc).execute(
                { role: 'coder', agent: 'auto', input: 'work', routeStage: 'implement' },
                ctx,
            );
            return { ...env, result };
        };
        const replaced = await run();
        expect(replaced.rerollCalls[0]).toMatchObject({
            role: 'coder',
            routeStage: 'implement',
            taskPriority: 'P1',
            taskComplexity: 'complex',
        });
        expect(JSON.parse(String(replaced.result.setVars?.['__executor.coder'])).auto).toBe(true);
        expect(replaced.dispatched[0]?.autoPin).toBe('true');

        const stuck = await run({ ok: false, message: 'none usable' });
        expect(stuck.result.ok).toBe(true);
        expect(stuck.dispatched[0]).toMatchObject({ agent: 'auto', routeStage: 'implement' });
        expect(stuck.result.setVars?.['__executor.coder']).toBeUndefined();
    });

    test('malformed counters fail closed and a disabled policy behaves as today', async () => {
        const bad = setup({ gateCount: 'oops', reviewCount: '0' });
        const badResult = await new AgentRunActionRunner(bad.svc).execute(
            { role: 'coder', input: 'fix', routeStage: 'repair' },
            bad.ctx,
        );
        expect(badResult.ok).toBe(false);
        expect(String(badResult.error)).toContain('malformed');

        const off = setup({
            policy: { ...defaultPolicy, enabled: false },
            gateCount: '1',
            reviewCount: '1',
        });
        const offResult = await new AgentRunActionRunner(off.svc).execute(
            { role: 'coder', input: 'fix', routeStage: 'repair' },
            off.ctx,
        );
        expect(offResult.ok).toBe(true);
        expect(off.rerollCalls).toHaveLength(0);
    });
});

describe('1740 quota wait pause', () => {
    test('a confirmed quota wait records the wait and pauses the step with the resume command', async () => {
        const workdir = mkdtempSync(join(tmpdir(), 'quota-wait-'));
        const until = new Date(Date.now() + 30 * 60_000).toISOString();
        const svc = {
            runTraced: async () => ({
                exitCode: 2,
                stdout: '',
                message: 'quota exhausted',
                quotaWait: { until, reason: 'waiting for a near quota reset', stage: 'repair' },
            }),
        } as unknown as AgentService;
        const runner = new AgentRunActionRunner(svc);
        const result = await runner.execute(
            { role: 'coder', input: 'fix', routeStage: 'repair' },
            makeCtx({ runId: 'run-1740', stateOrNodeId: 'remediate', workdir, vars: {} }),
        );
        expect(result.ok).toBe(true);
        expect(result.pause).toBe(true);
        expect(result.data).toMatchObject({ resumeCommand: 'spur workflow continue run-1740' });
        const record = JSON.parse(readFileSync(join(workdir, '.spur', 'run', 'run-1740-quota-wait.json'), 'utf8')) as {
            until: string;
            stage: string;
            state: string;
        };
        expect(record.until).toBe(until);
        expect(record.stage).toBe('repair');
        expect(record.state).toBe('remediate');

        // The queued wake answers this wait only: not an older one, and nothing after a re-dispatch.
        const wake = { ...record, runId: 'run-1740', reason: '', workdir };
        expect(await quotaWakeIsCurrent(wake, '/nowhere')).toBe(true);
        expect(await quotaWakeIsCurrent({ ...wake, until: new Date(0).toISOString() }, '/nowhere')).toBe(false);
        expect(await quotaWakeIsCurrent({ ...wake, state: 'implement' }, '/nowhere')).toBe(false);
        const resumed = {
            runTraced: async () => ({ exitCode: 0, stdout: '', invocation: invocation({ agent: 'pi' }) }),
        } as unknown as AgentService;
        await new AgentRunActionRunner(resumed).execute(
            { role: 'coder', input: 'fix', routeStage: 'repair' },
            makeCtx({ runId: 'run-1740', stateOrNodeId: 'remediate', workdir, vars: {} }),
        );
        expect(await quotaWakeIsCurrent(wake, '/nowhere')).toBe(false);
    });
});

describe('1741 routed stage evidence', () => {
    test('a routed dispatch records stage, floor, tier used, vendor, account and reason', async () => {
        const policy = AgentConfigSchema.parse({ routing: {} }).routing as RoutingPolicy;
        const svc = {
            routingPolicy: async () => policy,
            executorVendorOf: async () => 'anthropic',
            executorAccountOf: async () => 'acct-1',
            runTraced: async () => ({
                exitCode: 0,
                stdout: '',
                invocation: invocation({ agent: 'claude', executor: 'claude-b' }),
            }),
        } as unknown as AgentService;
        const pinned = { name: 'claude-b', agent: 'claude', tier: 'capable-2', auto: true };
        const ctx = makeCtx({
            vars: {
                '__executor.coder': JSON.stringify(pinned),
                taskComplexity: 'complex',
                taskPriority: 'P2',
            },
        });
        const result = await new AgentRunActionRunner(svc).execute(
            { role: 'coder', input: 'work', routeStage: 'implement' },
            ctx,
        );
        expect(result.ok).toBe(true);
        expect(result.data).toMatchObject({
            routeStage: 'implement',
            routedFloor: 'capable-2',
            tierUsed: 'capable-2',
            vendor: 'anthropic',
            account: 'acct-1',
            routeReason: 'routing-policy',
        });
    });

    test('feature-scope design and the same-vendor reason reach the row', async () => {
        const policy = AgentConfigSchema.parse({ routing: {} }).routing as RoutingPolicy;
        const svc = {
            routingPolicy: async () => policy,
            runTraced: async () => ({
                exitCode: 0,
                stdout: '',
                invocation: invocation({
                    agent: 'claude',
                    routeReason: 'quota-climb',
                    vendorFallbackReason: 'no other vendor',
                }),
            }),
        } as unknown as AgentService;
        const result = await new AgentRunActionRunner(svc).execute(
            { role: 'planner', input: 'design', routeStage: 'design', routeScope: 'feature' },
            makeCtx(),
        );
        expect(result.data).toMatchObject({
            routedFloor: policy.design.feature,
            routeReason: 'quota-climb',
            vendorFallbackReason: 'no other vendor',
        });
    });

    test('a dispatch without routing reports the legacy reason and fabricates no floor', async () => {
        const svc = {
            runTraced: async () => ({ exitCode: 0, stdout: '', invocation: invocation({ agent: 'claude' }) }),
        } as unknown as AgentService;
        const result = await new AgentRunActionRunner(svc).execute({ role: 'coder', input: 'work' }, makeCtx());
        expect(result.ok).toBe(true);
        expect(result.data).toMatchObject({ routeReason: 'legacy' });
        expect((result.data as Record<string, unknown>).routedFloor).toBeUndefined();
        expect((result.data as Record<string, unknown>).vendor).toBeUndefined();
    });
});
