import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    type HitlResponder,
    MemoryWorkflowPersistenceAdapter,
    StateMachineDriver,
    WorkflowEngineHost,
} from '@gobing-ai/ts-dual-workflow-engine';
import type { AgentService } from '../../src/services/agent-service';
import type { RuleService } from '../../src/services/rule-service';
import { registerSpurBuiltins } from '../../src/workflow/builtins';
import { SPUR_HANDOFF_SCHEMA_ID } from '../../src/workflow/handoff-schema';

const workspaces: string[] = [];
function freshWorkspace(): string {
    const root = mkdtempSync(join(tmpdir(), 'spur-builtins-'));
    mkdirSync(join(root, '.spur', 'run'), { recursive: true });
    workspaces.push(root);
    return root;
}

describe('registerSpurBuiltins', () => {
    // Durable handoffs must never be inherited from another execution of a fixed fixture run id.
    afterAll(() => {
        for (const root of workspaces.splice(0)) rmSync(root, { recursive: true, force: true });
    });
    test('registers all action kinds including http.request when requester provided', () => {
        const host = new WorkflowEngineHost();
        registerSpurBuiltins(host, {
            agentService: { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
            ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
            hitlResponder: { respond: async () => ({ value: 'yes' }) } as unknown as HitlResponder,
            httpRequester: { rawRequest: async () => ({ status: 200, headers: {}, body: '' }) },
            hostAllowlist: new Set(['https://api.example.com']),
        });

        const actions = host.listActions();
        expect(actions).toContain('agent.run');
        expect(actions).toContain('shell');
        expect(actions).toContain('rule.check');
        expect(actions).toContain('file.exists');
        expect(actions).toContain('file.read');
        expect(actions).toContain('file.read.into-var');
        expect(actions).toContain('http.request');
        expect(actions).toContain('decide');
        expect(actions).toContain('measured-improvement');
    });

    test('job.await registers when the composition root wires a database (1478)', () => {
        const withoutDb = new WorkflowEngineHost();
        registerSpurBuiltins(withoutDb, {
            agentService: { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
            ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
            hitlResponder: { respond: async () => ({ value: 'yes' }) } as unknown as HitlResponder,
        });
        expect(withoutDb.listActions()).not.toContain('job.await');

        // The CLI passes no processExecutor; the runner must still register with a default one,
        // otherwise `job.await` fails as an unknown action in the product.
        const withDb = new WorkflowEngineHost();
        registerSpurBuiltins(withDb, {
            agentService: { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
            ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
            hitlResponder: { respond: async () => ({ value: 'yes' }) } as unknown as HitlResponder,
            getDb: async () => {
                throw new Error('not used by the registration assertion');
            },
        });
        expect(withDb.listActions()).toContain('job.await');
    });

    test('http.request is not registered when no requester provided', () => {
        const host = new WorkflowEngineHost();
        registerSpurBuiltins(host, {
            agentService: { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
            ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
            hitlResponder: { respond: async () => ({ value: 'yes' }) } as unknown as HitlResponder,
        });

        const actions = host.listActions();
        expect(actions).not.toContain('http.request');
    });

    test('registers with origin builtin', () => {
        const host = new WorkflowEngineHost();
        registerSpurBuiltins(host, {
            agentService: { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
            ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
            hitlResponder: { respond: async () => ({ value: 'yes' }) } as unknown as HitlResponder,
            httpRequester: { rawRequest: async () => ({ status: 200, headers: {}, body: '' }) },
            hostAllowlist: new Set(['https://api.example.com']),
        });

        expect(host.actionOrigin('agent.run')).toBe('builtin');
        expect(host.actionOrigin('rule.check')).toBe('builtin');
        expect(host.actionOrigin('file.exists')).toBe('builtin');
        expect(host.actionOrigin('file.read')).toBe('builtin');
        expect(host.actionOrigin('file.read.into-var')).toBe('builtin');
        expect(host.actionOrigin('http.request')).toBe('builtin');
        expect(host.actionOrigin('measured-improvement')).toBe('builtin');
    });

    test('registers the contract-violation guard with origin builtin (0871)', async () => {
        const host = new WorkflowEngineHost();
        registerSpurBuiltins(host, {
            agentService: { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
            ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
            hitlResponder: { respond: async () => ({ value: 'yes' }) } as unknown as HitlResponder,
        });

        expect(host.guardOrigin('contract-violation')).toBe('builtin');
        expect(host.listGuards()).toContain('contract-violation');
        expect(host.hasGuard('contract-violation')).toBe(true);

        // The guard is discriminator-only: a named contract violation passes, an
        // executor failure (ok:false, no discriminator) does not.
        const ctx = { runId: 'r1', current: 'doc-sync', vars: {} } as const;
        expect(
            await host.evaluateGuard(
                'contract-violation',
                {},
                {
                    ...ctx,
                    lastActionResult: {
                        ok: false,
                        data: { outcome: 'contract-violation', contract: 'expectFile', observed: 'empty' },
                    },
                },
            ),
        ).toBe(true);
        expect(await host.evaluateGuard('contract-violation', {}, { ...ctx, lastActionResult: { ok: false } })).toBe(
            false,
        );
    });

    test('agent.run resolves through host.runAction', async () => {
        const host = new WorkflowEngineHost();
        registerSpurBuiltins(host, {
            agentService: { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
            ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
            hitlResponder: { respond: async () => ({ value: 'yes' }) } as unknown as HitlResponder,
        });

        const result = await host.runAction(
            'agent.run',
            { input: 'hello', role: 'coder' },
            {
                runId: 'r1',
                stateOrNodeId: 's1',
                workdir: freshWorkspace(),
                vars: {},
                env: {},
            },
        );
        expect(result.ok).toBe(true);
    });

    test('session latch propagates across steps end-to-end through the engine (F1 setVars)', async () => {
        // Capture the `continue` flag each agent.run receives, in order, while a real
        // two-step workflow runs through the engine. This proves the latch's setVars is
        // actually merged into the next step's vars (the behavior that is inert on a
        // pre-0.3.9 engine without ActionResult.setVars).
        const continueSeen: Array<boolean | undefined> = [];
        const agentService = {
            runTraced: async (_input: string | undefined, flags: Record<string, string | boolean>) => {
                continueSeen.push(flags.continue as boolean | undefined);
                return { exitCode: 0, stdout: '' };
            },
        } as unknown as AgentService;

        const host = new WorkflowEngineHost();
        registerSpurBuiltins(host, {
            agentService,
            ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
            hitlResponder: { respond: async () => ({ value: 'yes' }) } as unknown as HitlResponder,
        });

        const result = await new StateMachineDriver({
            host,
            persistence: new MemoryWorkflowPersistenceAdapter(),
        }).run(
            {
                name: 'latch-e2e',
                initialState: 'first',
                terminalStates: ['done'],
                states: [
                    { id: 'first', onEnter: [{ kind: 'agent.run', options: { role: 'coder', input: '/step-one' } }] },
                    { id: 'second', onEnter: [{ kind: 'agent.run', options: { role: 'coder', input: '/step-two' } }] },
                    { id: 'done' },
                ],
                transitions: [
                    { from: 'first', to: 'second' },
                    { from: 'second', to: 'done' },
                ],
            },
            { runId: 'latch-e2e-1', workdir: freshWorkspace() },
        );

        expect(result.status).toBe('done');
        // R3 (0451): affinity-on (default) → latch does not auto-set continue.
        // The latch still propagates via setVars (__agentSession: 'open'), but
        // resume is via sessionDir/sessionId, not bare continue.
        expect(continueSeen).toEqual([undefined, undefined]);
    });

    test('resolved invocation is persisted in the workflow action trace without the raw prompt (0295 R1)', async () => {
        const persistence = new MemoryWorkflowPersistenceAdapter();
        const host = new WorkflowEngineHost();
        registerSpurBuiltins(host, {
            agentService: {
                runTraced: async () => ({
                    exitCode: 0,
                    stdout: '',
                    invocation: {
                        agent: 'omp',
                        source: 'phase',
                        command: 'omp',
                        argv: ['--no-session', '-p', '/skill:sp-dev-run 0295 --auto [redacted]'],
                        mode: 'text',
                        outputMode: 'buffered',
                        continue: false,
                        stdinInteractive: false,
                        translatedFrom: '/sp:dev-run 0295 --auto [redacted]',
                    },
                }),
            } as unknown as AgentService,
            ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
            hitlResponder: { respond: async () => ({ value: 'yes' }) } as unknown as HitlResponder,
        });

        const rawSecret = 'api_key=never-persist-this';
        const result = await new StateMachineDriver({ host, persistence }).run(
            {
                name: 'invocation-trace-e2e',
                initialState: 'invoke',
                terminalStates: ['done'],
                states: [
                    {
                        id: 'invoke',
                        onEnter: [
                            {
                                kind: 'agent.run',
                                options: { role: 'coder', input: `/sp:dev-run 0295 --auto ${rawSecret}` },
                            },
                        ],
                    },
                    { id: 'done' },
                ],
                transitions: [{ from: 'invoke', to: 'done' }],
            },
            { runId: 'invocation-trace-e2e-1', workdir: freshWorkspace() },
        );
        await Promise.resolve();

        expect(result.status).toBe('done');
        const traceJson = persistence.actionRuns[0]?.resultJson ?? '';
        expect(traceJson).toContain('"invocation"');
        expect(traceJson).toContain('"stdinInteractive":false');
        expect(traceJson).not.toContain('never-persist-this');
    });

    test('0485 R6: failed agent output is persisted redacted and bounded', async () => {
        const secret = 'configured-secret-value';
        const persistence = new MemoryWorkflowPersistenceAdapter();
        const host = new WorkflowEngineHost();
        registerSpurBuiltins(host, {
            agentService: {
                runTraced: async () => ({
                    exitCode: 1,
                    stdout: `${'x'.repeat(5000)} ${secret} stdout-end`,
                    stderr: `${'y'.repeat(5000)} ${secret} stderr-end`,
                }),
            } as unknown as AgentService,
            ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
            hitlResponder: { respond: async () => ({ value: 'yes' }) } as unknown as HitlResponder,
            agentConfig: { secretValues: [secret] },
        });

        const result = await new StateMachineDriver({ host, persistence }).run(
            {
                name: 'failed-agent-output-e2e',
                initialState: 'invoke',
                terminalStates: ['done'],
                states: [
                    {
                        id: 'invoke',
                        onEnter: [
                            {
                                kind: 'agent.run',
                                options: { role: 'coder', input: 'hello', capture: true },
                                onError: 'continue',
                            },
                        ],
                    },
                    { id: 'done' },
                ],
                transitions: [{ from: 'invoke', to: 'done' }],
            },
            { runId: 'failed-agent-output-e2e-1', workdir: freshWorkspace() },
        );
        await Promise.resolve();

        expect(result.status).toBe('done');
        const traceJson = persistence.actionRuns[0]?.resultJson ?? '';
        expect(traceJson).not.toContain(secret);
        const persisted = JSON.parse(traceJson) as {
            data?: { answer?: string; stdoutTail?: string; stderrTail?: string };
        };
        expect(persisted.data?.answer).toContain('[REDACTED]');
        expect(persisted.data?.stdoutTail).toContain('[REDACTED]');
        expect(persisted.data?.stderrTail).toContain('[REDACTED]');
        expect(persisted.data?.answer?.length).toBeLessThanOrEqual(4096);
        expect(persisted.data?.stdoutTail?.length).toBeLessThanOrEqual(4096);
        expect(persisted.data?.stderrTail?.length).toBeLessThanOrEqual(4096);
    }, 15000);

    test('http.request templates are resolved once, by the engine, end-to-end', async () => {
        // The runner deliberately does no template expansion of its own. Driving it
        // through the real host proves the engine still resolves `${vars.*}` — the
        // property the runner's own unit tests cannot observe, because they construct
        // the runner directly and never go through resolveTemplates.
        const seen: string[] = [];
        const host = new WorkflowEngineHost();
        registerSpurBuiltins(host, {
            agentService: { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
            ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
            hitlResponder: { respond: async () => ({ value: 'yes' }) } as unknown as HitlResponder,
            httpRequester: {
                rawRequest: async (_method: string, url: string) => {
                    seen.push(url);
                    return { status: 200, headers: {}, body: '' };
                },
            },
            hostAllowlist: new Set(['https://api.example.com']),
        });

        // Workflow template syntax, not a JS template literal (see the note in the
        // hitl test below for why it is built by concatenation).
        const urlTemplate = `https://api.example.com/$${'{vars.path}'}`;
        const result = await new StateMachineDriver({
            host,
            persistence: new MemoryWorkflowPersistenceAdapter(),
        }).run(
            {
                name: 'http-template-e2e',
                initialState: 'call',
                terminalStates: ['done'],
                states: [
                    { id: 'call', onEnter: [{ kind: 'http.request', options: { url: urlTemplate } }] },
                    { id: 'done' },
                ],
                transitions: [{ from: 'call', to: 'done' }],
            },
            { runId: 'http-template-e2e-1', vars: { path: 'users/42' } },
        );

        expect(result.status).toBe('done');
        expect(seen).toEqual(['https://api.example.com/users/42']);
    });

    test('a missing http.request url fails the step under onError policy, not by throwing', async () => {
        // Guards the contract that every action runner returns `{ok:false}` rather
        // than throwing: the engine's runActionStep wraps execute() in try/finally
        // with no catch, so a throw would escape the run's onError policy.
        let requested = false;
        const persistence = new MemoryWorkflowPersistenceAdapter();
        const host = new WorkflowEngineHost();
        registerSpurBuiltins(host, {
            agentService: { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
            ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
            hitlResponder: { respond: async () => ({ value: 'yes' }) } as unknown as HitlResponder,
            httpRequester: {
                rawRequest: async () => {
                    requested = true;
                    return { status: 200, headers: {}, body: '' };
                },
            },
            hostAllowlist: new Set(['https://api.example.com']),
        });

        const result = await new StateMachineDriver({ host, persistence }).run(
            {
                name: 'http-missing-url-e2e',
                initialState: 'call',
                terminalStates: ['done'],
                states: [
                    {
                        id: 'call',
                        // `continue` proves the failure went through the policy rather
                        // than aborting the run.
                        onEnter: [{ kind: 'http.request', options: {}, onError: 'continue' }],
                    },
                    { id: 'done' },
                ],
                transitions: [{ from: 'call', to: 'done' }],
            },
            { runId: 'http-missing-url-e2e-1' },
        );
        await Promise.resolve();

        // Reaching a terminal state at all proves execute() did not throw past the
        // engine; the recorded failure proves it reported the error through the result.
        expect(result.status).toBe('done');
        expect(requested).toBe(false);
        expect(persistence.actionRuns[0]?.resultJson ?? '').toContain('url is required');
    });

    test('hitl answer propagates to a later step via setVars end-to-end (R7)', async () => {
        // Prove a hitl.input answer is merged into run vars and is visible to a later
        // node's action — the cross-step path that unit tests (which only assert the
        // runner's setVars shape) cannot cover. Mirrors the 0032 latch e2e test.
        let resolvedInLaterStep: unknown;
        // A workflow template string the engine's resolveTemplates interprets at runtime — NOT a JS
        // template literal. Built by concatenation so the source doesn't contain a `${` that Biome's
        // noTemplateCurlyInString would (correctly, for JS) flag.
        const hitlInputTemplate = `$${'{vars.__hitlInput}'}`;
        const host = new WorkflowEngineHost();
        registerSpurBuiltins(host, {
            agentService: { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
            ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
            // The responder supplies the human's answer; the action stores it in __hitlInput.
            hitlResponder: { respond: async () => ({ value: 'ship it' }) } as unknown as HitlResponder,
        });
        // A capture action records the template value it received, proving ${vars.__hitlInput}
        // resolved from the earlier hitl.input step's setVars.
        host.registerAction(
            {
                kind: 'capture',
                async execute(options: Record<string, unknown>) {
                    resolvedInLaterStep = options.seen;
                    return { ok: true };
                },
            },
            'extension',
        );

        const result = await new StateMachineDriver({
            host,
            persistence: new MemoryWorkflowPersistenceAdapter(),
        }).run(
            {
                name: 'hitl-e2e',
                initialState: 'ask',
                terminalStates: ['done'],
                states: [
                    { id: 'ask', onEnter: [{ kind: 'hitl.input', options: { prompt: 'Decision?' } }] },
                    { id: 'use', onEnter: [{ kind: 'capture', options: { seen: hitlInputTemplate } }] },
                    { id: 'done' },
                ],
                transitions: [
                    { from: 'ask', to: 'use' },
                    { from: 'use', to: 'done' },
                ],
            },
            { runId: 'hitl-e2e-1' },
        );

        expect(result.status).toBe('done');
        expect(resolvedInLaterStep).toBe('ship it');
    });

    test('0871 R1/R2: a contract-violation agent.run result routes to the repair edge, not a re-dispatch', async () => {
        // A clean agent exit with an empty answer violates the declared answerFile
        // post-condition (task 0870) — ok:false with data.outcome: 'contract-violation'.
        // `onError: continue` lets the transition guards read that result instead of
        // halting, and the contract-violation guard routes to `repair` first (ADR-118).
        const persistence = new MemoryWorkflowPersistenceAdapter();
        const host = new WorkflowEngineHost();
        registerSpurBuiltins(host, {
            agentService: { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
            ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
            hitlResponder: { respond: async () => ({ value: 'yes' }) } as unknown as HitlResponder,
        });

        let repairArrived = false;
        host.registerAction(
            {
                kind: 'repair.marker',
                async execute() {
                    repairArrived = true;
                    return { ok: true };
                },
            },
            'extension',
        );

        // Isolate the declared answerFile outside the repo so the empty-answer write
        // the action performs before naming the violation never pollutes the tree.
        const scratch = mkdtempSync(join(tmpdir(), 'contract-route-e2e-'));
        try {
            const result = await new StateMachineDriver({ host, persistence }).run(
                {
                    name: 'contract-route-e2e',
                    initialState: 'doc-sync',
                    terminalStates: ['metrics-record'],
                    states: [
                        {
                            id: 'doc-sync',
                            onEnter: [
                                {
                                    kind: 'agent.run',
                                    onError: 'continue',
                                    options: {
                                        role: 'coder',
                                        input: '/probe',
                                        answerFile: join(scratch, 'answer.md'),
                                    },
                                },
                            ],
                        },
                        { id: 'repair', onEnter: [{ kind: 'repair.marker' }] },
                        { id: 'metrics-record' },
                    ],
                    transitions: [
                        { from: 'doc-sync', to: 'repair', guard: { kind: 'contract-violation' } },
                        { from: 'doc-sync', to: 'metrics-record', guard: { kind: 'action-ok' } },
                        { from: 'repair', to: 'metrics-record' },
                    ],
                },
                { runId: 'contract-route-e2e-1' },
            );
            await Promise.resolve();

            expect(result.status).toBe('done');
            expect(result.finalState).toBe('metrics-record');
            expect(repairArrived).toBe(true);
            // The action trace records the named contract violation, not a bare executor failure.
            const traceJson = persistence.actionRuns[0]?.resultJson ?? '';
            expect(traceJson).toContain('contract-violation');
            expect(traceJson).toContain('answerFile');
            expect(traceJson).toContain('empty');
        } finally {
            rmSync(scratch, { recursive: true, force: true });
        }
    });

    test('an unwired handoff.dispatch reports the missing seam instead of claiming a dispatch', async () => {
        const root = freshWorkspace();
        const artifact = join(root, '.spur', 'run', 'handoff.json');
        writeFileSync(
            artifact,
            JSON.stringify({
                schema: SPUR_HANDOFF_SCHEMA_ID,
                runId: 'run-1',
                featureId: 'G83',
                ready: [{ wbs: '0601', ready: true }],
                recommendedNext: {
                    workflow: 'task-pipeline',
                    vars: { featureId: 'G83' },
                    command: '/sp:dev-run --all',
                },
                summary: 'x',
                autoEligible: true,
            }),
        );
        const host = new WorkflowEngineHost();
        registerSpurBuiltins(host, {
            agentService: { runTraced: async () => ({ exitCode: 0, stdout: '' }) } as unknown as AgentService,
            ruleService: { evaluate: async () => ({ exitCode: 0, findings: [] }) } as unknown as RuleService,
            hitlResponder: { respond: async () => ({ value: 'yes' }) } as unknown as HitlResponder,
        });
        const result = await host.runAction(
            'handoff.dispatch',
            { artifact },
            { runId: 'run-1', stateOrNodeId: 's1', vars: {}, env: {}, workdir: root },
        );
        expect(result.data).toMatchObject({ state: 'consumer-offline', tagged: [], unobserved: ['0601'] });
        expect(String(result.data?.reason)).toContain('handoff.dispatch is not wired');
    });
});
