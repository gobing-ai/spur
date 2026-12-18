import { describe, expect, spyOn, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    AGENT_ROLE_NAMES,
    getEnvVar,
    getEnvVars,
    removeEnvVar,
    type SpurConfig,
    setEnvVar,
    spurConfigSchema,
} from '@gobing-ai/spur-config';
import * as loaderModule from '@gobing-ai/spur-config/loader';
import { ActionRunDao, createMigratedDb, RunDao, TaskRunLinkDao } from '@gobing-ai/spur-domain';
import { createDecisionMaker } from '@gobing-ai/ts-ai-decision';
import { EventBus } from '@gobing-ai/ts-infra';
import { ValidationError } from '@gobing-ai/ts-utils';
import { parse as yamlParse } from 'yaml';
import { WorkflowRunLogSink } from '../../src/observability/workflow-run-log-sink';
import type { AgentService } from '../../src/services/agent-service';
import type { RuleService } from '../../src/services/rule-service';
import {
    mergeWorkflowRunVars,
    resolveWorkflowDefinition,
    resolveWorkflowFile,
    WorkflowAppService,
    type WorkflowListResult,
} from '../../src/services/workflow-service';
import { selectEvidence } from '../../src/workflow/decision-evidence';
import type { WorkflowObservabilityEventMap } from '../../src/workflow/observability';
import {
    inspectWorkflowRunRecord,
    readWorkflowRunRecord,
    resolveOutputLogConfig,
    resolveWorkflowLogRetentionDays,
    stateReadFailureReason,
} from '../../src/workflow/run-record';

const PAUSING_YAML = `name: pauser-svc
kind: state-machine
initialState: start
states:
  - id: start
    onEnter:
      - kind: note
        options:
          message: go
  - id: gate
    pause: true
    resumeRerun: true # 0901 R2: allows interrupted (rerun-enter) resume; ignored by paused (skip-enter) resume
  - id: done
transitions:
  - from: start
    to: gate
    guard: { kind: always }
  - from: gate
    to: done
    guard: { kind: always }
terminalStates:
  - done
`;

const MINIMAL_WORKFLOW_YAML = `name: test-flow
kind: state-machine
initialState: start
states:
  - id: start
  - id: done
transitions:
  - from: start
    to: done
terminalStates:
  - done
`;

import { execSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
    PipeProcess,
    PipeProcessOptions,
    ProcessExecutor,
    ProcessOptions,
    ProcessResult,
} from '@gobing-ai/ts-runtime';

class TestProcessExecutor implements ProcessExecutor {
    async run(options: ProcessOptions): Promise<ProcessResult> {
        const cwd = options.cwd || process.cwd();
        const cmd = options.args?.[0] === '-c' && options.args?.[1] ? options.args[1] : options.command;

        // Handle echo redirects: echo "text" > file or echo "text" >> file
        const echoMatch = cmd.match(/^echo\s+"?([^">]*)"?\s*(>>|>)\s*(.+)$/);
        if (echoMatch) {
            let text = echoMatch[1] ?? '';
            if (options.env !== undefined) {
                for (const [k, v] of Object.entries(options.env)) {
                    text = text.replaceAll(`\${${k}}`, v).replaceAll(`$${k}`, v);
                }
            }
            const op = echoMatch[2] ?? '>';
            const file = echoMatch[3] ?? '';
            const targetPath = resolve(cwd, file.trim());
            if (op === '>>') {
                appendFileSync(targetPath, `${text.trim()}\n`, 'utf8');
            } else {
                writeFileSync(targetPath, `${text.trim()}\n`, 'utf8');
            }
            return {
                command: options.command,
                args: options.args ?? [],
                exitCode: 0,
                stdout: '',
                stderr: '',
                durationMs: 1,
            };
        }

        // Handle touch & exit: touch <file> && exit 1
        const touchMatch = cmd.match(/^touch\s+(.+)\s+&&\s+exit\s+(\d+)$/);
        if (touchMatch) {
            const file = touchMatch[1] ?? '';
            const code = touchMatch[2] ?? '0';
            writeFileSync(resolve(cwd, file.trim()), '', 'utf8');
            return {
                command: options.command,
                args: options.args ?? [],
                exitCode: parseInt(code, 10),
                stdout: '',
                stderr: '',
                durationMs: 1,
            };
        }

        try {
            // args-capable join: the '-c <script>' shape keeps its script-only form;
            // multi-arg commands (e.g. git rev-parse HEAD) join command + args.
            const joined = options.args?.[0] === '-c' ? cmd : [options.command, ...(options.args ?? [])].join(' ');
            // Guard/shell runners pass workflow vars as env (`EnvShellGuardRunner`), so the fake
            // executor must forward them or `test "$var" = x` guards see an empty environment.
            const stdioOut = execSync(joined, {
                cwd,
                encoding: 'utf8',
                stdio: ['pipe', 'pipe', 'pipe'],
                ...(options.env !== undefined ? { env: { ...getEnvVars(), ...options.env } } : {}),
            });
            return {
                command: options.command,
                args: options.args ?? [],
                exitCode: 0,
                stdout: stdioOut,
                stderr: '',
                durationMs: 1,
            };
        } catch (e) {
            const err = e as { status?: number; stdout?: Buffer; stderr?: Buffer };
            return {
                command: options.command,
                args: options.args ?? [],
                exitCode: typeof err.status === 'number' ? err.status : 1,
                stdout: err.stdout?.toString() ?? '',
                stderr: err.stderr?.toString() ?? '',
                durationMs: 1,
            };
        }
    }

    runStreaming(options: PipeProcessOptions): PipeProcess {
        const pending = this.run(options);
        const makeStream = (pick: (r: ProcessResult) => string): ReadableStream<Uint8Array> | null =>
            new ReadableStream<Uint8Array>({
                start(controller) {
                    void pending.then((result) => {
                        const text = pick(result);
                        if (text !== '') controller.enqueue(new TextEncoder().encode(text));
                        controller.close();
                    });
                },
            });
        return {
            pid: null,
            stdout: makeStream((r) => r.stdout),
            stderr: makeStream((r) => r.stderr),
            exited: pending.then((r) => r.exitCode),
            writeStdin: () => undefined,
            endStdin: () => undefined,
            kill: () => undefined,
        };
    }
}

function makeCtx(cwd = process.cwd(), spurConfig?: SpurConfig) {
    let db: ReturnType<typeof createMigratedDb> | undefined;
    return {
        cwd,
        ...(spurConfig !== undefined ? { spurConfig } : {}),
        getDb: async () => {
            db ??= createMigratedDb({ url: ':memory:' });
            return db;
        },
        agentService: () => ({ run: async () => 0 }) as unknown as AgentService,
        ruleService: () => ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
        hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
        processExecutor: () => new TestProcessExecutor(),
    };
}

describe('WorkflowAppService', () => {
    test('DecisionMaker evidence mode routes retained registered summaries through the catalog decision after scratch removal', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-wf-decision-'));
        const file = join(dir, 'decision.yaml');
        await writeFile(
            file,
            `name: decision-test
kind: state-machine
initialState: check
states:
  - id: check
    onEnter:
      - kind: shell
        options:
          command: "printf '10 tests passed'"
  - id: store
    onEnter:
      - kind: shell
        options:
          command: write-summary
      - kind: run.artifact
        options:
          path: .spur/run/decision-summary.md
          artifactKind: summary
      - kind: shell
        options:
          command: discard-scratch
  - id: review
    onEnter:
      - kind: hitl.confirm
        options:
          prompt: "Did tests pass?"
          var: approval
          decision:
            mode: evidence
            statusVar: decisionStatus
            evidenceNodes: [check]
            summaryArtifact: .spur/run/decision-summary.md
  - id: done
transitions:
  - from: check
    to: store
  - from: store
    to: review
  - from: review
    to: done
terminalStates: [done]
`,
        );
        try {
            for (const enabled of [false, true]) {
                await mkdir(join(dir, '.spur/run'), { recursive: true });
                // 1099: evidence-mode confirm gates decide through the catalog service the
                // composition root injects, so the context-level legacy decisionMaker is never
                // consulted; this counter only proves that boundary (R3 keeps it for select/legacy).
                let legacyMakerCalls = 0;
                const ctx = makeCtx(dir, spurConfigSchema.parse({ workflows: { hitlDecisionMaker: enabled } }));
                const executor = new TestProcessExecutor();
                const run = executor.run.bind(executor);
                executor.run = async (options) => {
                    const command = options.args?.[1];
                    if (command === 'write-summary') {
                        const rows = await new ActionRunDao(await ctx.getDb()).actionRowsByRunId(`decision-${enabled}`);
                        const selected = selectEvidence(rows, ['check'], (text) => text);
                        if (!selected.ok) throw new Error(selected.reason);
                        const producer = selected.rows[0];
                        await writeFile(
                            join(dir, '.spur/run/decision-summary.md'),
                            JSON.stringify({
                                schemaVersion: 1,
                                runId: `decision-${enabled}`,
                                producerNode: 'check',
                                producerActionId: producer?.actionId,
                                summary: producer?.result,
                            }),
                        );
                    } else if (command === 'discard-scratch') {
                        await rm(join(dir, '.spur/run'), { recursive: true });
                    } else {
                        return run(options);
                    }
                    return {
                        command: options.command,
                        args: options.args ?? [],
                        exitCode: 0,
                        stdout: '',
                        stderr: '',
                        durationMs: 1,
                    };
                };
                const service = new WorkflowAppService({
                    ...ctx,
                    processExecutor: () => executor,
                    hitlResponder: () => ({ respond: async () => ({ value: 'legacy' }) }),
                    decisionMaker: async () =>
                        createDecisionMaker({
                            driver: {
                                name: 'fake',
                                ask: async () => {
                                    legacyMakerCalls++;
                                    return {
                                        question: {
                                            kind: 'choice',
                                            label: 'option_0',
                                            confidence: 0.95,
                                            probabilities: { option_0: 0.95, option_1: 0.03, defer: 0.02 },
                                        },
                                    };
                                },
                            },
                        }),
                });
                // No decision backend may leak from the environment (env-var hygiene, as the
                // 1099 catalog tests): pin KEV_BASE_URL to a closed local port and clear
                // TYPESAFE_API_KEY so the catalog maker serves its `no-backend` fallback even
                // when a local Kev server is running on :8008.
                const savedKey = getEnvVar('TYPESAFE_API_KEY');
                const savedKev = getEnvVar('KEV_BASE_URL');
                if (enabled) {
                    setEnvVar('TYPESAFE_API_KEY', undefined);
                    setEnvVar('KEV_BASE_URL', 'http://127.0.0.1:1');
                }
                let result: Awaited<ReturnType<typeof service.run>>;
                try {
                    // 1236 R1: the evidence binding answers only under profile=auto.
                    result = await service.run(file, {
                        runId: `decision-${enabled}`,
                        vars: { profile: 'auto' },
                    });
                } finally {
                    if (enabled) {
                        setEnvVar('TYPESAFE_API_KEY', savedKey);
                        setEnvVar('KEV_BASE_URL', savedKev);
                    }
                }
                expect(result.status).toBe('done');
                expect(legacyMakerCalls).toBe(0);
                const rows = await new ActionRunDao(await ctx.getDb()).actionRowsByRunId(`decision-${enabled}`);
                const answer = JSON.parse(rows.find((row) => row.kind === 'hitl.confirm')?.result_json ?? '{}');
                if (enabled) {
                    expect(answer.data.decision.invocationId).toEqual(expect.any(String));
                    expect(answer.setVars).toEqual({
                        approval: '',
                        decisionStatus: 'deferred',
                        __decisionInvocationId: answer.data.decision.invocationId,
                    });
                    // `no-backend` proves the full evidence pipeline ran — producer selection,
                    // the retained registered summary envelope read after scratch removal and
                    // the serialized bound — and the catalog decide served its fallback. Any
                    // earlier evidence failure defers with a different reason and never decides.
                    expect(answer.data.decision).toMatchObject({
                        mode: 'evidence',
                        outcome: 'fallback',
                        reason: 'no-backend',
                    });
                } else {
                    expect(answer.setVars).toEqual({ approval: '', decisionStatus: 'deferred' });
                    expect(answer.data.decision).toMatchObject({
                        mode: 'evidence',
                        outcome: 'deferred',
                        reason: 'disabled',
                    });
                }
            }
        } finally {
            await rm(dir, { recursive: true });
        }
    });

    describe('decision policy (0911)', () => {
        // The example is a runnable state machine, not a doc sample: this block executes it end to
        // end through the real service so the declared routes cannot rot into prose. 0946 retired it
        // from the workflow catalogue (example-only role, zero runs — §10 of the catalogue refactor);
        // the YAML moved here unchanged so the regression coverage survives the retirement.
        const EXAMPLE_WORKFLOW = join(import.meta.dir, 'fixtures', 'decision-routing-example.yaml');

        /** Fake provider driver: always accepts the first offered choice with high confidence. */
        const acceptingDecisionMaker = async () =>
            createDecisionMaker({
                driver: {
                    name: 'fake-0911',
                    ask: async () => ({
                        question: {
                            kind: 'choice',
                            label: 'option_0',
                            confidence: 0.95,
                            probabilities: { option_0: 0.95, option_1: 0.03, defer: 0.02 },
                        },
                    }),
                },
            });

        test('example: evidence defers without the switch, reaches the never gate and resumes on the operator answer', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-example-defer-'));
            try {
                const ctx = makeCtx(dir);
                const svc = new WorkflowAppService(ctx);
                const first = await svc.run(EXAMPLE_WORKFLOW, { runId: 'example-defer', vars: { profile: 'auto' } });

                expect(first.status).toBe('paused');
                expect(first.finalState).toBe('humanGate');

                const rows = await new ActionRunDao(await ctx.getDb()).actionRowsByRunId('example-defer');
                const persisted = JSON.parse(rows.find((row) => row.kind === 'hitl.select')?.result_json ?? '{}');
                expect(persisted.data?.answer).toBe('');
                expect(persisted.data?.decision?.outcome).toBe('deferred');
                expect(persisted.data?.decision?.reason).toBe('disabled');
                expect(persisted.setVars).toMatchObject({ recoveryChoice: '', decisionStatus: 'deferred' });

                const resumed = await svc.continuePaused('example-defer', { hitlAnswer: 'yes' });
                expect(resumed.status).toBe('done');
                expect(resumed.finalState).toBe('published');
            } finally {
                await rm(dir, { recursive: true, force: true });
            }
        });

        test('example: an accepted evidence answer runs the bounded retry and projects provenance into the trace', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-example-accept-'));
            try {
                const ctx = makeCtx(dir, spurConfigSchema.parse({ workflows: { hitlDecisionMaker: true } }));
                const svc = new WorkflowAppService({ ...ctx, decisionMaker: acceptingDecisionMaker });
                const result = await svc.run(EXAMPLE_WORKFLOW, { runId: 'example-accept', vars: { profile: 'auto' } });

                // Accepted retry runs exactly one attempt, then escalates to the pause gate.
                expect(result.status).toBe('paused');
                expect(result.finalState).toBe('humanGate');

                const rows = await new ActionRunDao(await ctx.getDb()).actionRowsByRunId('example-accept');
                const persisted = JSON.parse(rows.find((row) => row.kind === 'hitl.select')?.result_json ?? '{}');
                expect(persisted.data?.answer).toBe('retry');
                expect(persisted.data?.decision?.outcome).toBe('accepted');
                expect(persisted.setVars).toMatchObject({ recoveryChoice: 'retry', decisionStatus: 'accepted' });

                // R6: the persisted provenance reaches the trace projection (JSON and human renderer).
                const timeline = await svc.trace('example-accept');
                const event = timeline.events.find(
                    (candidate) => candidate.kind === 'action' && candidate.actionKind === 'hitl.select',
                );
                expect(event?.kind === 'action' ? event.decision?.outcome : undefined).toBe('accepted');
                expect(event?.kind === 'action' ? event.decision?.mode : undefined).toBe('evidence');
                expect(event?.kind === 'action' ? event.decision?.evidenceActionIds.length : 0).toBe(1);
            } finally {
                await rm(dir, { recursive: true, force: true });
            }
        });

        test('interactively the operator answers the evidence gate and the trace records the operator source (1236 R1)', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-example-interactive-'));
            try {
                const base = makeCtx(dir, spurConfigSchema.parse({ workflows: { hitlDecisionMaker: true } }));
                // The operator says `stop`; the accepting maker would have said `retry`.
                const svc = new WorkflowAppService({
                    ...base,
                    hitlResponder: () => ({ respond: async () => ({ value: 'stop' }) }),
                    decisionMaker: acceptingDecisionMaker,
                });
                const result = await svc.run(EXAMPLE_WORKFLOW, { runId: 'example-interactive' });

                expect(result.status).toBe('done');
                expect(result.finalState).toBe('stop');

                const rows = await new ActionRunDao(await base.getDb()).actionRowsByRunId('example-interactive');
                const persisted = JSON.parse(rows.find((row) => row.kind === 'hitl.select')?.result_json ?? '{}');
                expect(persisted.data?.answer).toBe('stop');
                // No status var: the operator answered the gate itself, so no evidence binding ran.
                expect(persisted.setVars).toEqual({ recoveryChoice: 'stop' });
                expect(persisted.data?.decision).toMatchObject({
                    mode: 'evidence',
                    outcome: 'fallback',
                    reason: 'operator',
                });

                const timeline = await svc.trace('example-interactive');
                const event = timeline.events.find(
                    (candidate) => candidate.kind === 'action' && candidate.actionKind === 'hitl.select',
                );
                expect(event?.kind === 'action' ? event.decision?.reason : undefined).toBe('operator');
                expect(event?.kind === 'action' ? event.decision?.outcome : undefined).toBe('fallback');
            } finally {
                await rm(dir, { recursive: true, force: true });
            }
        });

        test('a legacy model answer never skips a declared pause (AC10, R5)', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-legacy-pause-'));
            try {
                const path = join(dir, 'legacy-pause.yaml');
                await writeFile(
                    path,
                    [
                        'name: legacy-pause',
                        'kind: state-machine',
                        'initialState: start',
                        'vars:',
                        '  __hitlAnswer: ""',
                        'states:',
                        '  - id: start',
                        '    onEnter:',
                        '      - kind: shell',
                        '        options:',
                        '          command: "printf \'10 tests passed\'"',
                        '  - id: gate',
                        '    pause: true',
                        '    onEnter:',
                        '      - kind: hitl.confirm',
                        '        options:',
                        '          prompt: "Approve?"',
                        '  - id: done',
                        'transitions:',
                        '  - from: start',
                        '    to: gate',
                        '    guard: { kind: always }',
                        '  - from: gate',
                        '    to: done',
                        '    guard:',
                        '      kind: shell',
                        '      options:',
                        '        command: \'test "$__hitlAnswer" = "yes"\'',
                        'terminalStates: [done]',
                    ].join('\n'),
                );
                const ctx = makeCtx(dir, spurConfigSchema.parse({ workflows: { hitlDecisionMaker: true } }));
                const svc = new WorkflowAppService({ ...ctx, decisionMaker: acceptingDecisionMaker });

                const result = await svc.run(path, { runId: 'legacy-pause-1', vars: { profile: 'auto' } });
                expect(result.status).toBe('paused');
                expect(result.finalState).toBe('gate');
                const rows = await new ActionRunDao(await ctx.getDb()).actionRowsByRunId('legacy-pause-1');
                const persisted = JSON.parse(rows.find((row) => row.kind === 'hitl.confirm')?.result_json ?? '{}');
                expect(persisted.data?.decision).toMatchObject({ mode: 'legacy', outcome: 'accepted' });

                const resumed = await svc.continuePaused('legacy-pause-1', { hitlAnswer: 'yes' });
                expect(resumed.status).toBe('done');
                expect(resumed.finalState).toBe('done');
            } finally {
                await rm(dir, { recursive: true, force: true });
            }
        });
    });

    describe('validate', () => {
        test('returns valid=true for a well-formed workflow YAML', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-svc-'));
            const path = join(dir, 'test.yaml');
            await writeFile(path, MINIMAL_WORKFLOW_YAML);

            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.validate(path);
            expect(result.valid).toBe(true);
            if (result.valid) {
                expect(result.workflow.name).toBe('test-flow');
            }
            await rm(dir, { recursive: true });
        });

        test('returns valid=false with File not found error for missing file', async () => {
            const svc = new WorkflowAppService(makeCtx());
            const result = await svc.validate('/tmp/no-such-workflow-svc.yaml');
            expect(result.valid).toBe(false);
            if (!result.valid) {
                expect(result.errors[0]).toContain('File not found');
            }
        });

        test('returns valid=false with error details for workflow with unknown transition target', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-bad-svc-'));
            const path = join(dir, 'bad.yaml');
            await writeFile(
                path,
                [
                    'name: broken',
                    'kind: state-machine',
                    'initialState: start',
                    'states:',
                    '  - id: start',
                    '  - id: done',
                    'transitions:',
                    '  - from: start',
                    '    to: ghost',
                    'terminalStates: [done]',
                ].join('\n'),
            );
            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.validate(path);
            expect(result.valid).toBe(false);
            if (!result.valid) {
                expect(result.errors[0]).toContain('ghost');
            }
            await rm(dir, { recursive: true });
        });

        test('0538 R2: rejects an agent.run step with no role, naming the step', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-norole-'));
            const path = join(dir, 'norole.yaml');
            await writeFile(
                path,
                [
                    'name: norole',
                    'kind: state-machine',
                    'initialState: start',
                    'states:',
                    '  - id: start',
                    '    onEnter:',
                    '      - kind: agent.run',
                    '        options:',
                    '          input: hello',
                    '          agent: claude',
                    '  - id: done',
                    'transitions:',
                    '  - from: start',
                    '    to: done',
                    'terminalStates: [done]',
                ].join('\n'),
            );
            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.validate(path);
            expect(result.valid).toBe(false);
            if (!result.valid) {
                expect(result.errors.join('\n')).toContain('start/agent.run[0]');
                expect(result.errors.join('\n')).toContain('no role:');
            }
            await rm(dir, { recursive: true });
        });

        test('0538 R2: rejects an agent.run step with an unknown role', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-badrole-'));
            const path = join(dir, 'badrole.yaml');
            await writeFile(
                path,
                [
                    'name: badrole',
                    'kind: state-machine',
                    'initialState: start',
                    'states:',
                    '  - id: start',
                    '    onEnter:',
                    '      - kind: agent.run',
                    '        options:',
                    '          input: hello',
                    '          agent: claude',
                    '          role: sorcerer',
                    '  - id: done',
                    'transitions:',
                    '  - from: start',
                    '    to: done',
                    'terminalStates: [done]',
                ].join('\n'),
            );
            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.validate(path);
            expect(result.valid).toBe(false);
            if (!result.valid) {
                expect(result.errors.join('\n')).toContain("unknown role: 'sorcerer'");
            }
            await rm(dir, { recursive: true });
        });

        test('0538 R2: accepts an agent.run step declaring a valid role', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-role-'));
            const path = join(dir, 'role.yaml');
            await writeFile(
                path,
                [
                    'name: role',
                    'kind: state-machine',
                    'initialState: start',
                    'states:',
                    '  - id: start',
                    '    onEnter:',
                    '      - kind: agent.run',
                    '        options:',
                    '          input: hello',
                    '          agent: claude',
                    '          role: reviewer',
                    '          expectFile: out.txt',
                    '  - id: done',
                    'transitions:',
                    '  - from: start',
                    '    to: done',
                    'terminalStates: [done]',
                ].join('\n'),
            );
            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.validate(path);
            expect(result.valid).toBe(true);
            await rm(dir, { recursive: true });
        });

        test('ok field mirrors valid field', async () => {
            const svc = new WorkflowAppService(makeCtx());
            const result = await svc.validate('/tmp/nonexistent-svc.yaml');
            expect(result.ok).toBe(result.valid);
        });

        // A bundled workflow declares `$schema: "@gobing-ai/spur/schemas/<name>.json"`.
        // On CI the cwd is a temp dir outside the package tree, so `Bun.resolveSync`
        // cannot find `@gobing-ai/spur` and `$schema` resolution throws → exit 1. Injecting
        // `embeddedSchemas` must serve the schema from memory so validate is cwd-independent.
        test('resolves a package-specifier $schema from embeddedSchemas (CI cwd-independence)', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-embedded-'));
            const path = join(dir, 'pkg-schema.yaml');
            await writeFile(
                path,
                [
                    '"$schema": "@gobing-ai/spur/schemas/state-machine-workflow.schema.json"',
                    'name: embedded-flow',
                    'kind: state-machine',
                    'initialState: start',
                    'states:',
                    '  - id: start',
                    '  - id: done',
                    'transitions:',
                    '  - from: start',
                    '    to: done',
                    'terminalStates: [done]',
                ].join('\n'),
            );

            const schema = JSON.stringify({
                type: 'object',
                required: ['name'],
                properties: { name: { type: 'string' } },
            });
            const embeddedSchemas = new Map([['schemas/state-machine-workflow.schema.json', schema]]);

            const svc = new WorkflowAppService({ ...makeCtx(dir), embeddedSchemas: () => embeddedSchemas });
            const result = await svc.validate(path);
            expect(result.valid).toBe(true);

            // A schema that rejects the workflow proves the embedded copy is actually
            // applied, not silently skipped or falling back to disk resolution.
            const rejecting = new Map([
                [
                    'schemas/state-machine-workflow.schema.json',
                    JSON.stringify({ type: 'object', properties: { name: { enum: ['other'] } } }),
                ],
            ]);
            const svcReject = new WorkflowAppService({ ...makeCtx(dir), embeddedSchemas: () => rejecting });
            const rejected = await svcReject.validate(path);
            expect(rejected.valid).toBe(false);
            await rm(dir, { recursive: true });
        });

        // ── R3 (0453): shell syntax validation ──────────────────────────

        const GOOD_SHELL_WORKFLOW = [
            'name: shell-good',
            'kind: state-machine',
            'initialState: start',
            'states:',
            '  - id: start',
            '    onEnter:',
            '      - kind: shell',
            '        options:',
            '          command: mkdir -p .spur/run && echo PASS > .spur/run/status',
            '  - id: done',
            'transitions:',
            '  - from: start',
            '    to: done',
            '    guard:',
            '      kind: shell',
            '      options:',
            '        command: "test -f .spur/run/status"',
            'terminalStates: [done]',
        ].join('\n');

        const BAD_SHELL_WORKFLOW = [
            'name: shell-bad',
            'kind: state-machine',
            'initialState: start',
            'states:',
            '  - id: start',
            '    onEnter:',
            '      - kind: shell',
            '        options:',
            '          command: if true; then echo "unclosed"',
            '  - id: done',
            'transitions:',
            '  - from: start',
            '    to: done',
            'terminalStates: [done]',
        ].join('\n');

        test('R3: workflow with valid shell commands passes validate', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-sh-good-'));
            const path = join(dir, 'good.yaml');
            await writeFile(path, GOOD_SHELL_WORKFLOW);

            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.validate(path);
            expect(result.valid).toBe(true);
            await rm(dir, { recursive: true });
        });

        test('R3: workflow with broken shell syntax (unclosed if) fails validate', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-sh-bad-'));
            const path = join(dir, 'bad.yaml');
            await writeFile(path, BAD_SHELL_WORKFLOW);

            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.validate(path);
            expect(result.valid).toBe(false);
            if (!result.valid) {
                expect(result.errors.some((e) => e.includes('Shell syntax error'))).toBe(true);
                // Error should name the state/action location
                expect(result.errors[0]).toContain('start/action');
            }
            await rm(dir, { recursive: true });
        });
    });

    describe('run', () => {
        test('runs a workflow with an explicit runId and per-run vars', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-run-'));
            const path = join(dir, 'test.yaml');
            await writeFile(path, MINIMAL_WORKFLOW_YAML);

            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.run(path, { runId: 'svc-run-1', vars: { taskId: '0042' } });

            expect(result.status).toBe('done');
            expect(result.runId).toBe('svc-run-1');
            expect(result.finalState).toBe('done');
            await rm(dir, { recursive: true, force: true });
        });

        // Task 0431: `run` must resolve `$schema` through `embeddedSchemas` the same way
        // `validate` does. Before the fix, `run` called `svc.runFile(path)` which loaded
        // the def with bare `loadWorkflowDef(path)` - no embedded options - so a
        // package-specifier `$schema` ref fell through to node resolution and failed
        // when cwd was outside the package tree (CI, --compile binary).
        test('run resolves a package-specifier $schema from embeddedSchemas (CI cwd-independence)', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-run-embedded-'));
            const path = join(dir, 'pkg-schema.yaml');
            await writeFile(
                path,
                [
                    '"$schema": "@gobing-ai/spur/schemas/state-machine-workflow.schema.json"',
                    'name: embedded-run-flow',
                    'kind: state-machine',
                    'initialState: start',
                    'states:',
                    '  - id: start',
                    '  - id: done',
                    'transitions:',
                    '  - from: start',
                    '    to: done',
                    'terminalStates: [done]',
                ].join('\n'),
            );

            const schema = JSON.stringify({
                type: 'object',
                required: ['name'],
                properties: { name: { type: 'string' } },
            });
            const embeddedSchemas = new Map([['schemas/state-machine-workflow.schema.json', schema]]);

            const svc = new WorkflowAppService({ ...makeCtx(dir), embeddedSchemas: () => embeddedSchemas });
            const result = await svc.run(path, { runId: 'svc-run-embedded-1' });
            expect(result.status).toBe('done');
            expect(result.finalState).toBe('done');

            // A schema that rejects the workflow proves the embedded copy is actually
            // applied during `run`, not silently skipped or falling back to disk.
            const rejecting = new Map([
                [
                    'schemas/state-machine-workflow.schema.json',
                    JSON.stringify({ type: 'object', properties: { name: { enum: ['other'] } } }),
                ],
            ]);
            const svcReject = new WorkflowAppService({ ...makeCtx(dir), embeddedSchemas: () => rejecting });
            // R2/R5: rejection must name the mismatch and must not cite any node_modules path
            // (embedded map is the sole schema source when configured).
            let rejectMsg = '';
            try {
                await svcReject.run(path, { runId: 'svc-run-embedded-reject' });
                expect.unreachable('expected schema rejection');
            } catch (error) {
                rejectMsg = error instanceof Error ? error.message : String(error);
            }
            expect(rejectMsg.length).toBeGreaterThan(0);
            // R5: offending field named; R2: no node_modules path; embedded map used.
            expect(rejectMsg).toMatch(/\bname\b/);
            expect(rejectMsg).not.toMatch(/node_modules/);
            expect(rejectMsg).toMatch(/embedded-spur/);
            await rm(dir, { recursive: true, force: true });
        });

        test('recordSelfPid stamps the running process pid onto the run row at creation', async () => {
            // The async worker self-records its own pid the instant the engine
            // creates the run row (SelfPidRecordingAdapter), eliminating the
            // launcher-side race where the pid was written before the row existed.
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-selfpid-'));
            const path = join(dir, 'test.yaml');
            await writeFile(path, MINIMAL_WORKFLOW_YAML);

            const ctx = makeCtx(dir);
            const result = await new WorkflowAppService(ctx).run(path, { runId: 'svc-pid-1', recordSelfPid: true });
            expect(result.status).toBe('done');

            const db = await ctx.getDb();
            const pid = await new RunDao(db).getPid('svc-pid-1');
            expect(pid).toBe(process.pid);
            await rm(dir, { recursive: true, force: true });
        });

        test('a run without recordSelfPid leaves pid null (sync runs are not cancellable by group)', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-nopid-'));
            const path = join(dir, 'test.yaml');
            await writeFile(path, MINIMAL_WORKFLOW_YAML);

            const ctx = makeCtx(dir);
            await new WorkflowAppService(ctx).run(path, { runId: 'svc-nopid-1' });

            const db = await ctx.getDb();
            const pid = await new RunDao(db).getPid('svc-nopid-1');
            expect(pid).toBeNull();
            await rm(dir, { recursive: true, force: true });
        });

        test('recordSelfPid is transparent across an action+transition+pause+resume run', async () => {
            // Drive a richer run (note action, transitions, HITL pause, resume)
            // through the pid-recording adapter to confirm it delegates every
            // persistence hook unchanged while still stamping the pid.
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-pidpause-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            const wfPath = join(wfDir, 'pauser.yaml');
            await writeFile(
                wfPath,
                [
                    'name: pid-pauser',
                    'kind: state-machine',
                    'initialState: start',
                    'states:',
                    '  - id: start',
                    '    onEnter:',
                    '      - kind: note',
                    '        options:',
                    '          message: go',
                    '  - id: gate',
                    '    pause: true',
                    '  - id: done',
                    'transitions:',
                    '  - from: start',
                    '    to: gate',
                    '    guard: { kind: always }',
                    '  - from: gate',
                    '    to: done',
                    '    guard: { kind: always }',
                    'terminalStates:',
                    '  - done',
                ].join('\n'),
            );

            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            const paused = await svc.run(wfPath, { runId: 'pid-pause-1', recordSelfPid: true });
            expect(paused.status).toBe('paused');

            // pid stamped at creation, before the pause.
            const db = await ctx.getDb();
            expect(await new RunDao(db).getPid('pid-pause-1')).toBe(process.pid);

            // Resume completes the run — the adapter delegated reseed/load hooks fine.
            const resumed = await svc.continuePaused('pid-pause-1');
            expect(resumed.status).toBe('done');
            await rm(dir, { recursive: true, force: true });
        });

        test('dryRun walks transitions to done without executing actions', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-dry-'));
            const marker = join(dir, 'marker.txt');
            const path = join(dir, 'dry.yaml');
            // The shell action would create a side effect AND fail the run if executed;
            // a dry run must do neither.
            await writeFile(
                path,
                [
                    'name: dry-flow',
                    'kind: state-machine',
                    'initialState: start',
                    'states:',
                    '  - id: start',
                    '    onEnter:',
                    '      - kind: shell',
                    '        options:',
                    `          command: touch ${marker} && exit 1`,
                    '  - id: done',
                    'transitions:',
                    '  - from: start',
                    '    to: done',
                    'terminalStates: [done]',
                ].join('\n'),
            );

            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.run(path, { runId: 'svc-dry-1', dryRun: true });

            expect(result.status).toBe('done');
            expect(result.finalState).toBe('done');
            expect(await Bun.file(marker).exists()).toBe(false);
            await rm(dir, { recursive: true, force: true });
        });

        test('defaults the runId and runs with no options', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-run-'));
            const path = join(dir, 'test.yaml');
            await writeFile(path, MINIMAL_WORKFLOW_YAML);

            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.run(path);

            expect(result.status).toBe('done');
            expect(result.runId.length).toBeGreaterThan(0);
            await rm(dir, { recursive: true, force: true });
        });
    });

    describe('list', () => {
        // 0819: list always includes the installed package's shared layer, so project-layer
        // assertions filter on `source === 'project'` to stay independent of the shipped catalog.
        const projectEntries = (result: Pick<WorkflowListResult, 'entries'>) =>
            result.entries.filter((e) => e.source === 'project');

        test('returns empty entries when no workflow files exist', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-list-'));
            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.list([join(dir, '.spur', 'workflows')]);
            expect(Array.isArray(result.entries)).toBe(true);
            expect(projectEntries(result).length).toBe(0);
            expect(result.layers.length).toBeGreaterThanOrEqual(1);
            await rm(dir, { recursive: true, force: true });
        });

        test('discovers workflow files and extracts name + kind', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-list-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            await writeFile(
                join(wfDir, 'basic.yaml'),
                'name: test-flow\nkind: state-machine\ninitialState: start\nstates:\n  - id: start\n  - id: done\ntransitions:\n  - from: start\n    to: done\nterminalStates:\n  - done\n',
            );
            await writeFile(
                join(wfDir, 'ci.yaml'),
                [
                    'name: ci-pipeline',
                    'kind: transition-flow',
                    'initialNode: start',
                    'nodes:',
                    '  - id: start',
                    '  - id: done',
                    'edges:',
                    '  - from: start',
                    '    to: done',
                    'terminalNodes:',
                    '  - done',
                ].join('\n'),
            );

            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.list([join(dir, '.spur', 'workflows')]);

            expect(projectEntries(result).length).toBe(2);
            const names = projectEntries(result)
                .map((e) => e.name)
                .sort();
            expect(names).toEqual(['ci-pipeline', 'test-flow']);
            const kinds = projectEntries(result)
                .map((e) => e.kind)
                .sort();
            expect(kinds).toEqual(['state-machine', 'transition-flow']);
            // 0768 R1: every valid entry carries run identity — version (null =
            // known-unversioned) + the canonical digest a run of the file would stamp.
            for (const entry of projectEntries(result)) {
                expect(entry.valid).toBe(true);
                expect(entry.source).toBe('project');
                expect(entry.version).toBeNull();
                expect(entry.definitionDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
            }
            const basic = result.entries.find((e) => e.name === 'test-flow');
            const resolved = await resolveWorkflowDefinition(dir, join(wfDir, 'basic.yaml'));
            expect(basic?.definitionDigest).toBe(resolved.digest);
            await rm(dir, { recursive: true, force: true });
        });

        test('a versioned definition lists its version literal; an empty version is an invalid entry (0768 R1)', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-list-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            await writeFile(join(wfDir, 'v1.yaml'), `version: "1.2.0"\n${MINIMAL_WORKFLOW_YAML}`);
            await writeFile(join(wfDir, 'empty.yaml'), `version: ''\n${MINIMAL_WORKFLOW_YAML}`);

            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.list([join(dir, '.spur', 'workflows')]);

            expect(projectEntries(result).length).toBe(2);
            const versioned = result.entries.find((e) => e.name === 'test-flow' && e.path.endsWith('v1.yaml'));
            expect(versioned?.valid).toBe(true);
            expect(versioned?.version).toBe('1.2.0');
            const empty = result.entries.find((e) => e.path.endsWith('empty.yaml'));
            expect(empty?.valid).toBe(false);
            expect(empty?.error).toContain('version');
            await rm(dir, { recursive: true, force: true });
        });

        test('skips unparseable YAML files gracefully', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-list-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            await writeFile(join(wfDir, 'bad.yaml'), 'not: valid: yaml: [[');

            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.list([join(dir, '.spur', 'workflows')]);

            expect(projectEntries(result).length).toBe(1);
            expect(projectEntries(result)[0]?.valid).toBe(false);
            expect(projectEntries(result)[0]?.error).toBeDefined();
            await rm(dir, { recursive: true, force: true });
        });

        test('tolerates missing directories', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-list-'));
            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.list([join(dir, 'nonexistent')]);
            expect(projectEntries(result).length).toBe(0);
            await rm(dir, { recursive: true, force: true });
        });

        test('follows symlinked workflow directories', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-list-'));
            // Real directory with the YAML file
            const realDir = join(dir, 'real-workflows');
            await mkdir(realDir, { recursive: true });
            await writeFile(join(realDir, 'test.yaml'), MINIMAL_WORKFLOW_YAML);
            // Symlinked .spur/workflows → real-workflows
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(join(dir, '.spur'), { recursive: true });
            await symlink(realDir, wfDir, 'dir');

            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.list([join(dir, '.spur', 'workflows')]);

            expect(projectEntries(result).length).toBe(1);
            expect(projectEntries(result)[0]?.valid).toBe(true);
            expect(projectEntries(result)[0]?.name).toBe('test-flow');
            await rm(dir, { recursive: true, force: true });
        });

        // --- Task 0819: layered list (project | registered | shared) ---

        test('0819 R2: the project layer is always listed even when its folder is missing', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-0819-'));
            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.list([]);
            expect(result.layers[0]?.id).toBe('project');
            expect(result.layers[0]?.path).toBe(join(dir, '.spur', 'workflows'));
            expect(projectEntries(result).length).toBe(0);
            await rm(dir, { recursive: true, force: true });
        });

        test('0819 R1/R3: entries carry their layer id in layer order; no global layer exists', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-0819-'));
            const wfDir = join(dir, '.spur', 'workflows');
            const regDir = join(dir, 'ops');
            await mkdir(wfDir, { recursive: true });
            await mkdir(regDir, { recursive: true });
            await writeFile(join(wfDir, 'mine.yaml'), MINIMAL_WORKFLOW_YAML);
            await writeFile(
                join(regDir, 'ops.yaml'),
                MINIMAL_WORKFLOW_YAML.replace('name: test-flow', 'name: ops-flow'),
            );

            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.list([regDir]);

            expect(result.layers.map((l) => l.id)).toEqual(['project', 'registered', 'shared']);
            // The `global` layer is gone entirely: WorkflowLayerId no longer contains it,
            // so the type system now enforces what this suite used to assert at runtime.
            expect(result.layers.find((l) => l.id === 'registered')?.path).toBe(regDir);
            // Entries appear as contiguous per-layer runs, in layer order — collapse
            // consecutive duplicates and compare against the layer id order.
            const sources = result.entries.map((e) => e.source);
            const runs = sources.filter((s, i) => s !== sources[i - 1]);
            expect(runs).toEqual(['project', 'registered', 'shared']);
            expect(sources.at(-1)).toBe('shared');
            await rm(dir, { recursive: true, force: true });
        });

        test('0819 R5: every entry carries its top-level description, or null when absent', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-0819-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            await writeFile(
                join(wfDir, 'described.yaml'),
                `description: "Runs the described flow"
${MINIMAL_WORKFLOW_YAML}`,
            );
            await writeFile(
                join(wfDir, 'undescribed.yaml'),
                MINIMAL_WORKFLOW_YAML.replace('name: test-flow', 'name: undescribed-flow'),
            );

            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.list([join(dir, '.spur', 'workflows')]);
            const described = projectEntries(result).find((e) => e.name === 'test-flow');
            const undescribed = projectEntries(result).find((e) => e.name === 'undescribed-flow');
            expect(described?.description).toBe('Runs the described flow');
            expect(undescribed?.description).toBeNull();
            await rm(dir, { recursive: true, force: true });
        });
    });

    describe('trace', () => {
        test('returns empty listing when no runs exist', async () => {
            const svc = new WorkflowAppService(makeCtx());
            const result = await svc.trace({});
            expect('entries' in result).toBe(true);
            if ('entries' in result) {
                expect(Array.isArray(result.entries)).toBe(true);
                expect(result.entries.length).toBe(0);
                expect(result.total).toBe(0);
            }
        });

        test('lists runs after execution with default last=20', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-trace-'));
            const path = join(dir, 'test.yaml');
            await writeFile(path, MINIMAL_WORKFLOW_YAML);

            const svc = new WorkflowAppService(makeCtx(dir));
            await svc.run(path, { runId: 'trace-run-1' });

            const result = await svc.trace({});
            expect('entries' in result).toBe(true);
            if ('entries' in result) {
                expect(result.entries.length).toBeGreaterThanOrEqual(1);
                const entry = result.entries.find((e) => e.runId === 'trace-run-1');
                expect(entry).toBeDefined();
                expect(entry?.workflowName).toBe('test-flow');
                expect(entry?.status).toBe('done');
            }
            await rm(dir, { recursive: true, force: true });
        });

        test('filters by workflow name', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-trace-'));
            await writeFile(join(dir, 'a.yaml'), MINIMAL_WORKFLOW_YAML);
            await writeFile(join(dir, 'b.yaml'), MINIMAL_WORKFLOW_YAML.replace('test-flow', 'other-flow'));

            const svc = new WorkflowAppService(makeCtx(dir));
            await svc.run(join(dir, 'a.yaml'), { runId: 'trace-a' });
            await svc.run(join(dir, 'b.yaml'), { runId: 'trace-b' });

            const result = await svc.trace({ workflow: 'test-flow' });
            expect('entries' in result).toBe(true);
            if ('entries' in result) {
                expect(result.entries.length).toBeGreaterThanOrEqual(1);
                for (const e of result.entries) {
                    expect(e.workflowName).toBe('test-flow');
                }
            }
            await rm(dir, { recursive: true, force: true });
        });

        test('retrieves per-run timeline', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-trace-'));
            const path = join(dir, 'test.yaml');
            await writeFile(path, MINIMAL_WORKFLOW_YAML);

            const svc = new WorkflowAppService(makeCtx(dir));
            await svc.run(path, { runId: 'trace-timeline-1' });

            const result = await svc.trace('trace-timeline-1');
            expect('events' in result).toBe(true);
            if ('events' in result) {
                expect(result.run.runId).toBe('trace-timeline-1');
                expect(result.run.workflowName).toBe('test-flow');
                expect(result.events.length).toBeGreaterThan(0);
            }
            await rm(dir, { recursive: true, force: true });
        });

        test('projects shell tails and invocation from an engine-persisted row (dogfood 2026-10-08 P4)', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-trace-'));
            const path = join(dir, 'test.yaml');
            await writeFile(path, MINIMAL_WORKFLOW_YAML);

            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            await svc.run(path, { runId: 'trace-shell-1' });

            // Rewrite the run's only action row into the exact shape the engine persists for a
            // shell step: no top-level `kind`, tails under `data`. Before the P4 fix the trace
            // rendered `result=unavailable` for this row.
            const db = await ctx.getDb();
            await db.run(
                `INSERT INTO action_runs
                    (id, run_id, node, kind, status, duration_ms, ok, result_json, started_at, completed_at, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    'trace-shell-1-act',
                    'trace-shell-1',
                    'ingest',
                    'shell',
                    'done',
                    4203,
                    1,
                    JSON.stringify({
                        ok: true,
                        data: {
                            exitCode: 0,
                            stdout: 'docs 260 labels 12',
                            stderr: '',
                            stdoutTruncated: false,
                            stderrTruncated: false,
                            invocation: { command: 'kk executor run …' },
                        },
                    }),
                    1_760_000_000_000,
                    1_760_000_004_203,
                    1_760_000_000_000,
                    1_760_000_004_203,
                ],
            );

            const result = await svc.trace('trace-shell-1');
            expect('events' in result).toBe(true);
            if ('events' in result) {
                const action = result.events.find((e) => e.kind === 'action');
                expect(action).toBeDefined();
                expect(action?.result).toMatchObject({ exitCode: 0, stdoutTail: 'docs 260 labels 12' });
                expect(action?.invocation).toMatchObject({ command: 'kk executor run …' });
            }
            await rm(dir, { recursive: true, force: true });
        });

        test('surfaces the per-run consolidated run log when present (task 0426)', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-trace-'));
            const path = join(dir, 'test.yaml');
            await writeFile(path, MINIMAL_WORKFLOW_YAML);

            const svc = new WorkflowAppService(makeCtx(dir));
            await svc.run(path, { runId: 'trace-artifact-1' });

            // Simulate the consolidated run-log sink having written the log file.
            const artifactDir = join(dir, '.spur', 'run');
            await mkdir(artifactDir, { recursive: true });
            await writeFile(
                join(artifactDir, 'trace-artifact-1.log'),
                '# spur workflow run trace-artifact-1 — test-flow — started 2026-08-02T00:00:01.000Z\n',
            );

            const result = await svc.trace('trace-artifact-1');
            expect('events' in result).toBe(true);
            if ('events' in result) {
                expect(result.outputArtifact).toBe(join('.spur', 'run', 'trace-artifact-1.log'));
            }
            await rm(dir, { recursive: true, force: true });
        });

        test('retains the durable trace output reference after scratch removal', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-trace-durable-'));
            try {
                const path = join(dir, 'test.yaml');
                await writeFile(path, MINIMAL_WORKFLOW_YAML);
                const svc = new WorkflowAppService(makeCtx(dir));
                const runId = 'trace-durable';
                await svc.run(path, { runId });
                const records = join(dir, '.spur/memory/runs');
                await mkdir(records, { recursive: true });
                await writeFile(join(records, `${runId}.md`), '# durable run\n');
                const before = await svc.trace(runId);
                await rm(join(dir, '.spur/run'), { recursive: true, force: true });
                const after = await svc.trace(runId);
                expect('events' in before && before.outputArtifact).toBe(join('.spur/memory/runs', `${runId}.md`));
                expect(after).toEqual(before);
            } finally {
                await rm(dir, { recursive: true, force: true });
            }
        });

        test('omits outputArtifact when no run log exists (task 0426)', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-trace-'));
            const path = join(dir, 'test.yaml');
            await writeFile(path, MINIMAL_WORKFLOW_YAML);

            const svc = new WorkflowAppService(makeCtx(dir));
            await svc.run(path, { runId: 'trace-no-artifact-1' });

            const result = await svc.trace('trace-no-artifact-1');
            expect('events' in result).toBe(true);
            if ('events' in result) {
                expect(result.outputArtifact).toBeUndefined();
            }
            await rm(dir, { recursive: true, force: true });
        });

        test('throws for unknown run-id', async () => {
            const svc = new WorkflowAppService(makeCtx());
            await expect(svc.trace('nonexistent-run')).rejects.toThrow('Run not found');
        });

        test('labels dry runs', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-trace-'));
            const path = join(dir, 'test.yaml');
            await writeFile(path, MINIMAL_WORKFLOW_YAML);

            const svc = new WorkflowAppService(makeCtx(dir));
            await svc.run(path, { runId: 'trace-dry-1', dryRun: true });

            const result = await svc.trace('trace-dry-1');
            expect('events' in result).toBe(true);
            if ('events' in result) {
                expect(result.run.isDryRun).toBe(true);
            }
            await rm(dir, { recursive: true, force: true });
        });
        test('surfaces terminal failure reason in trace entry (R7 of 0366)', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-reason-'));
            const path = join(dir, 'fail.yaml');
            // Outbound transition exists but its shell guard always exits non-zero,
            // so no transition passes → engine fails with `no-passing-transition`.
            await writeFile(
                path,
                [
                    'name: fail-flow',
                    'kind: state-machine',
                    'initialState: start',
                    'states:',
                    '  - id: start',
                    '  - id: done',
                    'transitions:',
                    '  - from: start',
                    '    to: done',
                    '    guard:',
                    '      kind: shell',
                    '      options:',
                    "        command: 'test no = yes'",
                    'terminalStates: [done]',
                ].join('\n'),
            );
            const svc = new WorkflowAppService(makeCtx(dir));
            await svc.run(path, { runId: 'trace-reason-1' });

            const result = await svc.trace('trace-reason-1');
            expect('events' in result).toBe(true);
            if ('events' in result) {
                expect(result.run.failureReason).toBe('no-passing-transition');
            }
            await rm(dir, { recursive: true, force: true });
        });

        test('projects actionable context and allow-listed action metadata without raw output (0528)', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-context-'));
            const path = join(dir, 'test.yaml');
            await writeFile(path, MINIMAL_WORKFLOW_YAML);
            const context = { ...makeCtx(dir), secretValues: ['top-secret'] };
            const svc = new WorkflowAppService(context);
            await svc.run(path, { runId: 'trace-context-1' });
            const db = await context.getDb();
            await db.run(
                `UPDATE runs SET status = 'failed', started_at = ?, completed_at = ?, metadata_json = ? WHERE id = ?`,
                '2026-08-12T10:00:00.000Z',
                '2026-08-12T10:01:00.000Z',
                JSON.stringify({ failureReason: 'action-failed' }),
                'trace-context-1',
            );
            await db.run(
                `INSERT INTO action_runs (id, run_id, node, kind, status, duration_ms, ok, result_json, started_at, completed_at, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                'action-1',
                'trace-context-1',
                'implement',
                'agent.run',
                'failed',
                60000,
                0,
                JSON.stringify({
                    ok: false,
                    data: {
                        exitCode: 1,
                        agent: 'codex',
                        stdoutTail: 'top-secret raw output',
                        invocation: {
                            agent: 'codex',
                            command: 'codex',
                            argv: ['top-secret prompt'],
                            model: 'gpt-5',
                            timeoutMs: 60000,
                        },
                    },
                    error: 'provider failed with top-secret',
                }),
                '2026-08-12T10:00:00.000Z',
                '2026-08-12T10:01:00.000Z',
                99,
            );
            await db.run(
                `INSERT INTO action_runs (id, run_id, node, kind, status, duration_ms, ok, result_json, started_at, completed_at, created_at)
                 VALUES ('action-2', 'trace-context-1', 'broken', 'shell', 'failed', NULL, 0, '{bad', NULL, NULL, 100)`,
            );
            await mkdir(join(dir, '.spur', 'run'), { recursive: true });
            await writeFile(join(dir, '.spur', 'run', 'trace-context-1-implement-partial.md'), 'partial');
            const retained = '.spur/memory/runs/trace-context-1/artifacts/trace-context-1-implement-partial.md';
            await mkdir(join(dir, '.spur/memory/runs/trace-context-1/artifacts'), { recursive: true });
            await writeFile(join(dir, retained), 'retained partial');
            await writeFile(join(dir, '.spur', 'run', 'trace-context-1.log'), 'log');

            const result = await svc.trace('trace-context-1');
            expect(result.run).toMatchObject({
                project: { name: dir.split('/').at(-1), root: dir },
                durationMs: 60000,
                outcome: 'failure',
                nextAction: { kind: 'path', value: '.spur/run/trace-context-1.log' },
            });
            const action = result.events.find((event) => event.kind === 'action');
            expect(action).toMatchObject({
                actionId: 'action-1',
                node: 'implement',
                durationMs: 60000,
                outcome: 'failure',
                result: { agent: 'codex', exitCode: 1 },
                invocation: { agent: 'codex', command: 'codex', model: 'gpt-5', timeoutMs: 60000 },
                artifacts: [retained],
                nextAction: { kind: 'path' },
            });
            expect(JSON.stringify(action)).not.toContain('argv');
            expect(JSON.stringify(action)).not.toContain('raw output');
            expect(JSON.stringify(action)).not.toContain('top-secret');
            expect(action?.kind === 'action' ? action.error : null).toContain('[REDACTED]');
            const malformed = result.events.find((event) => event.kind === 'action' && event.actionId === 'action-2');
            expect(malformed).toMatchObject({
                durationMs: null,
                startedAt: null,
                completedAt: null,
                result: null,
                invocation: null,
                error: null,
                artifacts: [],
            });
            expect(malformed).not.toHaveProperty('nextAction');
            await rm(join(dir, '.spur/run'), { recursive: true });
            const after = await svc.trace('trace-context-1');
            expect(after.events.find((event) => event.kind === 'action' && event.actionId === 'action-1')).toEqual(
                action,
            );
            await rm(dir, { recursive: true, force: true });
        });
    });

    describe('continue — HITL resume (0063, E3)', () => {
        // A workflow that PAUSES at `gate` (E3) so there is a paused run to resume.

        /** Seed a project with the pausing workflow under `.spur/workflows/` (so name→file resolves). */
        async function seedPausing(): Promise<{ svc: WorkflowAppService; dir: string }> {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-continue-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            await writeFile(join(wfDir, 'pauser.yaml'), PAUSING_YAML);
            return { svc: new WorkflowAppService(makeCtx(dir)), dir };
        }

        test('R1: run pauses at the gate, latestPausedRun discovers it, continuePaused resumes to done', async () => {
            const { svc, dir } = await seedPausing();
            const runResult = await svc.run(join(dir, '.spur', 'workflows', 'pauser.yaml'), { runId: 'p1' });
            expect(runResult.status).toBe('paused');
            expect(runResult.finalState).toBe('gate');

            const latest = await svc.latestPausedRun();
            expect(latest?.runId).toBe('p1');
            expect(latest?.workflowName).toBe('pauser-svc');

            const resumed = await svc.continuePaused('p1');
            expect(resumed.status).toBe('done');
            expect(resumed.finalState).toBe('done');

            // No longer paused after resume.
            expect(await svc.latestPausedRun()).toBeNull();
            await rm(dir, { recursive: true, force: true });
        });

        // 0901 R2: an interrupted run (engine 0.5.0 owner-loss contract) is
        // resumable — rerun-enter re-executes the interrupted node and finishes.
        test('R2: continuePaused accepts an interrupted run (rerun-enter) and resumes', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-continue-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            await writeFile(join(wfDir, 'pauser.yaml'), PAUSING_YAML);
            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            const db = await ctx.getDb();
            const runResult = await svc.run(join(wfDir, 'pauser.yaml'), { runId: 'int1' });
            expect(runResult.status).toBe('paused');
            // Simulate an engine owner-loss interruption (0.5.0 interruptRun CAS result).
            await db.run("UPDATE runs SET status = 'interrupted' WHERE id = 'int1'");

            // Rerun-enter re-executes the gate node, whose pause:true re-pauses —
            // proving the interrupted node actually reran (skip-enter would be done).
            const resumed = await svc.continuePaused('int1');
            expect(resumed.status).toBe('paused');
            expect(resumed.finalState).toBe('gate');
            // Second resume is now paused → skip-enter carries through to done.
            const again = await svc.continuePaused('int1');
            expect(again.status).toBe('done');
            await rm(dir, { recursive: true, force: true });
        });

        // 0916 R2/AC2: a run being driven by a live owner is refused at spur's
        // resume boundary — the status pre-check IS the ownership guard here
        // (deterministic, no timing races); the engine's claim CAS remains the
        // backstop behind it (ADR-122), covered upstream.
        test('R2: continuePaused refuses a run owned by a live concurrent resumer', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-continue-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            await writeFile(join(wfDir, 'pauser.yaml'), PAUSING_YAML);
            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            const db = await ctx.getDb();
            const runResult = await svc.run(join(wfDir, 'pauser.yaml'), { runId: 'cas1' });
            expect(runResult.status).toBe('paused');
            // Simulate a live concurrent resumer holding the claim (0902 CAS:
            // owner_attempt stamps the winner at the status mutation).
            await db.run("UPDATE runs SET status = 'running', owner_attempt = 'live-owner' WHERE id = 'cas1'");
            await expect(svc.continuePaused('cas1', { resumeOwner: { attemptId: 'second-resumer' } })).rejects.toThrow(
                'is not resumable (status: running)',
            );
            await rm(dir, { recursive: true, force: true });
        });

        // 0901 R2: non-resumable statuses keep refusing, with the widened message.
        test('R2: continuePaused refuses terminal and missing rows', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-continue-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            await writeFile(join(wfDir, 'pauser.yaml'), PAUSING_YAML);
            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            const db = await ctx.getDb();
            await svc.run(join(wfDir, 'pauser.yaml'), { runId: 'term1' });
            await db.run("UPDATE runs SET status = 'done' WHERE id = 'term1'");
            expect(svc.continuePaused('term1')).rejects.toThrow('not resumable (status: done)');
            expect(svc.continuePaused('missing-run')).rejects.toThrow('not resumable (status: missing)');
            await rm(dir, { recursive: true, force: true });
        });

        test('R1: latestPausedRun returns null when nothing is paused', async () => {
            const { svc, dir } = await seedPausing();
            expect(await svc.latestPausedRun()).toBeNull();
            await rm(dir, { recursive: true, force: true });
        });

        test('R1: with MULTIPLE paused runs, latestPausedRun discovers the most-recent (ordering)', async () => {
            const { svc, dir } = await seedPausing();
            const wf = join(dir, '.spur', 'workflows', 'pauser.yaml');
            await svc.run(wf, { runId: 'older' }); // paused first
            await new Promise((r) => setTimeout(r, 10)); // ensure a distinct updated_at
            await svc.run(wf, { runId: 'newer' }); // paused second → most recent
            const latest = await svc.latestPausedRun();
            expect(latest?.runId).toBe('newer'); // most-recent-first, not 'older'
            // Resuming 'newer' leaves 'older' still paused → discovery now returns 'older'.
            await svc.continuePaused('newer');
            expect((await svc.latestPausedRun())?.runId).toBe('older');
            await rm(dir, { recursive: true, force: true });
        });

        test('continuePaused on a non-paused / unknown run is a clear error', async () => {
            const { svc, dir } = await seedPausing();
            await expect(svc.continuePaused('no-such-run')).rejects.toThrow(/not resumable/i);
            await rm(dir, { recursive: true, force: true });
        });
    });

    // 0433: Headless HITL taste gates cannot be approved after the fact.
    // `continuePaused` must accept an optional hitlAnswer that overrides the
    // persisted __hitlAnswer before guard re-evaluation on resume.
    describe('continue - HITL answer injection (0433)', () => {
        // Workflow with a taste gate that branches on __hitlAnswer.
        // The gate has hitl.confirm onEnter (persists the answer) then pauses.
        // Guards route yes -> approved, no -> cancelled, cancel -> cancelled.
        const TASTE_GATE_YAML = `name: taste-gate-svc
kind: state-machine
initialState: start
states:
  - id: start
    onEnter:
      - kind: note
        options:
          message: go
  - id: gate
    pause: true
    onEnter:
      - kind: hitl.confirm
        options:
          prompt: "Approve?"
  - id: approved
  - id: cancelled
transitions:
  - from: start
    to: gate
    guard: { kind: always }
  - from: gate
    to: approved
    guard:
      kind: shell
      options:
        command: 'test "\${vars.__hitlAnswer}" = yes'
  - from: gate
    to: cancelled
    guard:
      kind: shell
      options:
        command: 'test "\${vars.__hitlAnswer}" = no'
  - from: gate
    to: cancelled
    guard:
      kind: shell
      options:
        command: 'test "\${vars.__hitlAnswer}" = cancel'
terminalStates:
  - approved
  - cancelled
`;

        /** A headless responder that returns `no` - simulates the bug scenario. */
        function makeCtxWithNoResponder(cwd: string) {
            const ctx = makeCtx(cwd);
            return { ...ctx, hitlResponder: () => ({ respond: async () => ({ value: 'no' }) }) };
        }

        async function seedTasteGate(useNoResponder = false): Promise<{ svc: WorkflowAppService; dir: string }> {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-0433-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            await writeFile(join(wfDir, 'taste-gate.yaml'), TASTE_GATE_YAML);
            const ctx = useNoResponder ? makeCtxWithNoResponder(dir) : makeCtx(dir);
            return { svc: new WorkflowAppService(ctx), dir };
        }

        test('R1/R5: continuePaused with hitlAnswer=yes overrides persisted no, takes approve edge', async () => {
            const { svc, dir } = await seedTasteGate(true);
            const wf = join(dir, '.spur', 'workflows', 'taste-gate.yaml');
            // Run pauses at `gate`. Headless responder wrote `no` into __hitlAnswer.
            const runResult = await svc.run(wf, { runId: 't1' });
            expect(runResult.status).toBe('paused');
            expect(runResult.finalState).toBe('gate');

            // Without --answer, resume uses persisted `no` -> cancelled.
            // (We test this separately to prove the bug exists without the fix.)

            // With hitlAnswer=yes, the override wins -> approved.
            const resumed = await svc.continuePaused('t1', { hitlAnswer: 'yes' });
            expect(resumed.status).toBe('done');
            expect(resumed.finalState).toBe('approved');
            await rm(dir, { recursive: true, force: true });
        });

        test('R5: continuePaused with hitlAnswer=no routes to the reject edge', async () => {
            const { svc, dir } = await seedTasteGate(true);
            const wf = join(dir, '.spur', 'workflows', 'taste-gate.yaml');
            await svc.run(wf, { runId: 't2' });

            const resumed = await svc.continuePaused('t2', { hitlAnswer: 'no' });
            expect(resumed.status).toBe('done');
            expect(resumed.finalState).toBe('cancelled');
            await rm(dir, { recursive: true, force: true });
        });

        test('R5: continuePaused with hitlAnswer=cancel routes to the cancel edge', async () => {
            const { svc, dir } = await seedTasteGate(true);
            const wf = join(dir, '.spur', 'workflows', 'taste-gate.yaml');
            await svc.run(wf, { runId: 't3' });

            // R5 rejection parity: `cancel` is distinct on the wire and takes its
            // own guard edge (not coerced to yes/no).
            const resumed = await svc.continuePaused('t3', { hitlAnswer: 'cancel' });
            expect(resumed.status).toBe('done');
            expect(resumed.finalState).toBe('cancelled');
            await rm(dir, { recursive: true, force: true });
        });

        test('R4: answering one gate does not pre-clear a later gate', async () => {
            // Two sequential taste gates. hitlAnswer on resume applies only to
            // the current resume's vars merge; the second gate's onEnter still
            // runs when entered, producing its own fresh decision.
            const TWO_GATE_YAML = `name: two-gate-svc
kind: state-machine
initialState: start
states:
  - id: start
    onEnter:
      - kind: note
        options:
          message: go
  - id: gate1
    pause: true
    onEnter:
      - kind: hitl.confirm
        options:
          prompt: "Gate 1?"
  - id: gate2
    pause: true
    onEnter:
      - kind: hitl.confirm
        options:
          prompt: "Gate 2?"
  - id: done
transitions:
  - from: start
    to: gate1
    guard: { kind: always }
  - from: gate1
    to: gate2
    guard:
      kind: shell
      options:
        command: 'test "\${vars.__hitlAnswer}" = yes'
  - from: gate2
    to: done
    guard:
      kind: shell
      options:
        command: 'test "\${vars.__hitlAnswer}" = yes'
terminalStates:
  - done
`;
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-0433-twogate-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            await writeFile(join(wfDir, 'two-gate.yaml'), TWO_GATE_YAML);
            const svc = new WorkflowAppService(makeCtxWithNoResponder(dir));
            const wf = join(wfDir, 'two-gate.yaml');

            // Run pauses at gate1 (headless responder wrote `no`).
            await svc.run(wf, { runId: 'tg1' });

            // Resume with --answer yes -> takes gate1 approve edge -> enters gate2.
            // gate2's onEnter hitl.confirm fires, writing `no` again -> pauses.
            const resumed1 = await svc.continuePaused('tg1', { hitlAnswer: 'yes' });
            expect(resumed1.status).toBe('paused');
            expect(resumed1.finalState).toBe('gate2');

            // The second gate is NOT pre-cleared: it paused for its own decision.
            // Resume with --answer yes to complete.
            const resumed2 = await svc.continuePaused('tg1', { hitlAnswer: 'yes' });
            expect(resumed2.status).toBe('done');
            expect(resumed2.finalState).toBe('done');
            await rm(dir, { recursive: true, force: true });
        });

        test('R1: without hitlAnswer, persisted no is used (bug reproduction)', async () => {
            const { svc, dir } = await seedTasteGate(true);
            const wf = join(dir, '.spur', 'workflows', 'taste-gate.yaml');
            await svc.run(wf, { runId: 't4' });

            // No hitlAnswer -> engine uses persisted `no` -> cancelled.
            const resumed = await svc.continuePaused('t4');
            expect(resumed.status).toBe('done');
            expect(resumed.finalState).toBe('cancelled');
            await rm(dir, { recursive: true, force: true });
        });

        test('R6/R7: a rejected design gate cannot loop unattended - cap revises then terminates', async () => {
            // Mirrors the idea-pipeline design-approval reject-cap at the shared
            // resume + HITL mechanism: an onEnter counter increments per entry; the
            // `no -> (revise)` edge is capped at 1; a second reject routes to `failed`
            // instead of looping back for another design-agent pass (R7 of 0433).
            const REJECT_CAP_YAML = `name: design-reject-cap-svc
kind: state-machine
initialState: start
vars:
  __runId: ""
  __hitlAnswer: ""
states:
  - id: start
    onEnter:
      - kind: note
        options:
          message: go
  - id: design-approval
    pause: true
    onEnter:
      - kind: shell
        options:
          command: 'mkdir -p .spur/run && count=$(cat .spur/run/\${vars.__runId}-design-reject-count 2>/dev/null || echo 0); echo $((count + 1)) > .spur/run/\${vars.__runId}-design-reject-count'
      - kind: hitl.confirm
        options:
          prompt: "Approve design?"
  - id: approved
  - id: failed
transitions:
  - from: start
    to: design-approval
    guard: { kind: always }
  - from: design-approval
    to: approved
    guard:
      kind: shell
      options:
        command: 'test "\${vars.__hitlAnswer}" = yes'
  - from: design-approval
    to: design-approval
    description: "Rejected - revise design (cap: 1)."
    guard:
      kind: shell
      options:
        command: 'test "\${vars.__hitlAnswer}" = no && test "$(cat .spur/run/\${vars.__runId}-design-reject-count 2>/dev/null || echo 0)" -le 1'
  - from: design-approval
    to: failed
    description: "Rejected after 1 revise - design-approval gate exhausted."
    guard:
      kind: shell
      options:
        command: 'test "\${vars.__hitlAnswer}" = no && test "$(cat .spur/run/\${vars.__runId}-design-reject-count 2>/dev/null || echo 0)" -gt 1'
terminalStates:
  - approved
  - failed
failureStates:
  - failed
`;
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-0433-rejectcap-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            await writeFile(join(wfDir, 'design-reject-cap.yaml'), REJECT_CAP_YAML);
            const svc = new WorkflowAppService(makeCtxWithNoResponder(dir));
            const wf = join(wfDir, 'design-reject-cap.yaml');

            // First entry: counter -> 1, headless confirm writes `no`, pauses.
            const first = await svc.run(wf, { runId: 'dc1' });
            expect(first.status).toBe('paused');
            expect(first.finalState).toBe('design-approval');

            // Resume (persisted `no`): revise edge allowed (count 1 <= cap 1) ->
            // re-enters design-approval, counter -> 2, confirm writes `no`, pauses.
            const revise = await svc.continuePaused('dc1');
            expect(revise.status).toBe('paused');
            expect(revise.finalState).toBe('design-approval');

            // Resume again: count 2 > cap 1 -> revise edge denied; reject-cap edge
            // terminates as `failed` (design-approval named) instead of looping.
            const exhausted = await svc.continuePaused('dc1');
            expect(exhausted.status).toBe('failed');
            expect(exhausted.finalState).toBe('failed');
            await rm(dir, { recursive: true, force: true });
        });
    });
    // 0932: free-text answers for input gates and gate-kind validation.
    // `pendingGate` is the read-only inspection the CLI (and `continuePaused`
    // defensively) use to match an answer flag against the gate the run is
    // actually paused on; `answerText` carries the operator's free text.
    describe('continue - pending gate inspection and answer validation (0932)', () => {
        const CONFIRM_GATE_YAML = `name: confirm-gate-0932
kind: state-machine
initialState: start
states:
  - id: start
    onEnter:
      - kind: note
        options:
          message: go
  - id: gate
    pause: true
    onEnter:
      - kind: hitl.confirm
        options:
          prompt: "Approve?"
  - id: approved
  - id: rejected
transitions:
  - from: start
    to: gate
    guard: { kind: always }
  - from: gate
    to: approved
    guard:
      kind: shell
      options:
        command: 'test "\${vars.__hitlAnswer}" = yes'
  - from: gate
    to: rejected
    guard: { kind: always }
terminalStates:
  - approved
  - rejected
`;

        // R2: --answer must honor the gate's options.var, not the hard-coded
        // __hitlAnswer default.
        const CONFIRM_CUSTOM_VAR_YAML = `name: confirm-var-gate-0932
kind: state-machine
initialState: start
states:
  - id: start
    onEnter:
      - kind: note
        options:
          message: go
  - id: gate
    pause: true
    onEnter:
      - kind: hitl.confirm
        options:
          prompt: "Approve?"
          var: approvalX
  - id: approved
  - id: denied
transitions:
  - from: start
    to: gate
    guard: { kind: always }
  - from: gate
    to: approved
    guard:
      kind: shell
      options:
        command: 'test "\${vars.approvalX}" = yes'
  - from: gate
    to: denied
    guard: { kind: always }
terminalStates:
  - approved
  - denied
`;

        const INPUT_GATE_YAML = `name: input-gate-0932
kind: state-machine
initialState: start
states:
  - id: start
    onEnter:
      - kind: note
        options:
          message: go
  - id: gate
    pause: true
    onEnter:
      - kind: hitl.input
        options:
          prompt: "Token?"
  - id: answered
  - id: fallback
transitions:
  - from: start
    to: gate
    guard: { kind: always }
  - from: gate
    to: answered
    guard:
      kind: shell
      options:
        command: 'test "\${vars.__hitlInput}" = "tok-7"'
  - from: gate
    to: fallback
    guard: { kind: always }
terminalStates:
  - answered
  - fallback
`;

        // R1: the answer var is the gate's options.var when declared.
        const INPUT_CUSTOM_VAR_YAML = `name: input-var-gate-0932
kind: state-machine
initialState: start
states:
  - id: start
    onEnter:
      - kind: note
        options:
          message: go
  - id: gate
    pause: true
    onEnter:
      - kind: hitl.input
        options:
          prompt: "Token?"
          var: answerX
  - id: answered
  - id: fallback
transitions:
  - from: start
    to: gate
    guard: { kind: always }
  - from: gate
    to: answered
    guard:
      kind: shell
      options:
        command: 'test "\${vars.answerX}" = "tok-7"'
  - from: gate
    to: fallback
    guard: { kind: always }
terminalStates:
  - answered
  - fallback
`;

        /** Seed a paused run for one fixture and hand back the service + raw db access. */
        async function seed(yaml: string, file: string, runId: string) {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-0932-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            await writeFile(join(wfDir, file), yaml);
            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            const run = await svc.run(join(wfDir, file), { runId });
            expect(run.status).toBe('paused');
            expect(run.finalState).toBe('gate');
            return { svc, ctx, dir };
        }

        async function runRow(ctx: Awaited<ReturnType<typeof makeCtx>>, runId: string) {
            return (await ctx.getDb()).queryFirst<Record<string, unknown>>('SELECT * FROM runs WHERE id = ?', runId);
        }

        test('pendingGate reports the paused gate kind and answer var (confirm, input default, input custom)', async () => {
            const confirm = await seed(CONFIRM_GATE_YAML, 'confirm.yaml', 'pg-confirm');
            expect(await confirm.svc.pendingGate('pg-confirm')).toEqual({
                stateId: 'gate',
                kind: 'hitl.confirm',
                answerVar: '__hitlAnswer',
            });

            const input = await seed(INPUT_GATE_YAML, 'input.yaml', 'pg-input');
            expect(await input.svc.pendingGate('pg-input')).toEqual({
                stateId: 'gate',
                kind: 'hitl.input',
                answerVar: '__hitlInput',
            });

            const custom = await seed(INPUT_CUSTOM_VAR_YAML, 'input-x.yaml', 'pg-input-x');
            expect(await custom.svc.pendingGate('pg-input-x')).toEqual({
                stateId: 'gate',
                kind: 'hitl.input',
                answerVar: 'answerX',
            });

            await rm(confirm.dir, { recursive: true, force: true });
            await rm(input.dir, { recursive: true, force: true });
            await rm(custom.dir, { recursive: true, force: true });
        });

        test('pendingGate returns null for a gate-less pause, a done run, and a missing run', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-0932-gateless-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            await writeFile(join(wfDir, 'pauser.yaml'), PAUSING_YAML);
            const svc = new WorkflowAppService(makeCtx(dir));
            await svc.run(join(wfDir, 'pauser.yaml'), { runId: 'pg-none' });

            expect(await svc.pendingGate('pg-none')).toBeNull();
            expect(await svc.pendingGate('no-such-run')).toBeNull();
            await rm(dir, { recursive: true, force: true });
        });

        test('R1: continuePaused answerText injects the free text into the input gate var and routes on it', async () => {
            const { svc, dir } = await seed(INPUT_GATE_YAML, 'input.yaml', 'in-1');
            // The headless default persisted a non-matching answer ('yes'); the
            // operator's free text must override it before guards re-evaluate.
            const resumed = await svc.continuePaused('in-1', { answerText: 'tok-7' });
            expect(resumed.status).toBe('done');
            expect(resumed.finalState).toBe('answered');
            await rm(dir, { recursive: true, force: true });
        });

        test('R1: continuePaused answerText honors the gate custom var (answerX)', async () => {
            const { svc, dir } = await seed(INPUT_CUSTOM_VAR_YAML, 'input-x.yaml', 'in-2');
            const resumed = await svc.continuePaused('in-2', { answerText: 'tok-7' });
            expect(resumed.status).toBe('done');
            expect(resumed.finalState).toBe('answered');
            await rm(dir, { recursive: true, force: true });
        });

        test('R2: --answer honors the gate custom var (approvalX) instead of the hard-coded __hitlAnswer', async () => {
            const { svc, dir } = await seed(CONFIRM_CUSTOM_VAR_YAML, 'confirm-x.yaml', 'cv-1');
            // The headless default persisted approvalX=yes; the operator's `no`
            // must land in approvalX (the gate's var) and take the denied edge.
            const resumed = await svc.continuePaused('cv-1', { hitlAnswer: 'no' });
            expect(resumed.status).toBe('done');
            expect(resumed.finalState).toBe('denied');
            await rm(dir, { recursive: true, force: true });
        });

        test('R2: answerText on a confirm gate throws before the claim - the run row is unchanged', async () => {
            const { svc, ctx, dir } = await seed(CONFIRM_GATE_YAML, 'confirm.yaml', 'mm-1');
            const before = await runRow(ctx, 'mm-1');
            await expect(svc.continuePaused('mm-1', { answerText: 'tok-7' })).rejects.toThrow(
                /paused at state "gate" on a hitl\.confirm gate.*--answer-text requires a pending hitl\.input gate/s,
            );
            await expect(svc.continuePaused('mm-1', { answerText: 'tok-7' })).rejects.toBeInstanceOf(ValidationError);
            expect(await runRow(ctx, 'mm-1')).toEqual(before);
            await rm(dir, { recursive: true, force: true });
        });

        test('R2: hitlAnswer on an input gate throws before the claim - the run row is unchanged', async () => {
            const { svc, ctx, dir } = await seed(INPUT_GATE_YAML, 'input.yaml', 'mm-2');
            const before = await runRow(ctx, 'mm-2');
            await expect(svc.continuePaused('mm-2', { hitlAnswer: 'yes' })).rejects.toThrow(
                /paused at state "gate" on a hitl\.input gate.*--answer requires a pending hitl\.confirm or hitl\.select gate/s,
            );
            expect(await runRow(ctx, 'mm-2')).toEqual(before);
            await rm(dir, { recursive: true, force: true });
        });

        test('R2: passing both answer flags throws and mutates nothing', async () => {
            const { svc, ctx, dir } = await seed(INPUT_GATE_YAML, 'input.yaml', 'mm-3');
            const before = await runRow(ctx, 'mm-3');
            await expect(svc.continuePaused('mm-3', { hitlAnswer: 'yes', answerText: 'tok-7' })).rejects.toThrow(
                /not both/,
            );
            expect(await runRow(ctx, 'mm-3')).toEqual(before);
            await rm(dir, { recursive: true, force: true });
        });

        test('R2: answer validation precedes the stale-consent metadata cleanup (review P2 corner)', async () => {
            const { svc, ctx, dir } = await seed(INPUT_GATE_YAML, 'input.yaml', 'mm-4');
            // Stamp a stale consented-drift identity so the resume's stale-consent
            // cleanup WOULD write metadata if answer validation ran after it.
            const db = await ctx.getDb();
            const row = await db.queryFirst<{ metadata_json: string }>(
                'SELECT metadata_json FROM runs WHERE id = ?',
                'mm-4',
            );
            const meta = JSON.parse(row?.metadata_json || '{}') as Record<string, unknown>;
            meta.resumeDefinitionDigest = 'sha256:stale-consent';
            meta.resumeWorkflowVersion = '1.0.0-stale';
            await db.run('UPDATE runs SET metadata_json = ? WHERE id = ?', [JSON.stringify(meta), 'mm-4']);
            const before = await runRow(ctx, 'mm-4');
            await expect(svc.continuePaused('mm-4', { hitlAnswer: 'yes' })).rejects.toBeInstanceOf(ValidationError);
            expect(await runRow(ctx, 'mm-4')).toEqual(before);
            await rm(dir, { recursive: true, force: true });
        });
    });

    // R8 (0366): WorkflowAppService.run() injects __runId into workflow vars so
    // discovery artifacts can stamp run provenance. The var must be observable
    // by shell actions and survive the full run.
    describe('run — __runId injection (R8 of 0366)', () => {
        // Absolute /bin/* binaries inside a bare `command` (engine wraps as
        // `/bin/sh -c <line>`). Bare `mkdir`/`printf` look up PATH; if a prior
        // test left PATH without /bin the shell exits 127 → status "failed".
        const RUNID_YAML = `name: runid-inject
kind: state-machine
initialState: start
vars:
  __runId: ""
states:
  - id: start
    onEnter:
      - kind: shell
        options:
          command: 'echo "\${vars.__runId}" > captured-runid.txt'
  - id: done
transitions:
  - from: start
    to: done
terminalStates:
  - done
`;

        test('injects the runId as vars.__runId, observable by shell actions', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-runid-'));
            const path = join(dir, 'test.yaml');
            await writeFile(path, RUNID_YAML);

            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.run(path, { runId: 'inject-test-1' });
            expect(result.status, `run failed: ${String(result.reason ?? '')}`).toBe('done');

            const captured = await readFile(join(dir, 'captured-runid.txt'), 'utf8');
            expect(captured.trim()).toBe('inject-test-1');
            await rm(dir, { recursive: true, force: true });
        });

        test('__runId is injected even when caller passes no vars', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-runid-novars-'));
            const path = join(dir, 'test.yaml');
            await writeFile(path, RUNID_YAML);

            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.run(path, { runId: 'auto-runid-1' });
            expect(result.status, `run failed: ${String(result.reason ?? '')}`).toBe('done');

            const captured = await readFile(join(dir, 'captured-runid.txt'), 'utf8');
            expect(captured.trim()).toBe('auto-runid-1');
            await rm(dir, { recursive: true, force: true });
        });

        test('caller-provided vars are preserved alongside __runId', async () => {
            const MIX_YAML = `name: runid-inject
kind: state-machine
initialState: start
vars:
  __runId: ""
  taskId: ""
states:
  - id: start
    onEnter:
      - kind: shell
        options:
          command: 'echo "\${vars.__runId}|\${vars.taskId}" > captured-runid.txt'
  - id: done
transitions:
  - from: start
    to: done
terminalStates:
  - done
`;
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-runid-vars-'));
            const path = join(dir, 'test.yaml');
            await writeFile(path, MIX_YAML);

            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.run(path, { runId: 'mix-1', vars: { taskId: '0099' } });
            expect(result.status, `run failed: ${String(result.reason ?? '')}`).toBe('done');

            const captured = await readFile(join(dir, 'captured-runid.txt'), 'utf8');
            expect(captured.trim()).toBe('mix-1|0099');
            await rm(dir, { recursive: true, force: true });
        });
    });

    // R9 (0366): End-to-end integration proving the pause/resume var-persistence
    // fix (R1–R3) works at the Spur service layer. A paused state's onEnter
    // action mutates vars via setVars (hitl.confirm → __hitlAnswer); those vars
    // must survive the pause→resume boundary and be observable in subsequent
    // states AND in transition guards.
    describe('run — pause/resume var persistence (R9 of 0366)', () => {
        // Workflow exercises the full path: caller vars → pause with setVars →
        // resume → guard reads paused vars → shell captures all vars.
        const PERSIST_YAML = `name: pause-resume-vars
kind: state-machine
initialState: start
vars:
  __hitlAnswer: ""
  __runId: ""
  seedVar: ""
states:
  - id: start
  - id: gate
    pause: true
    onEnter:
      - kind: hitl.confirm
        options:
          prompt: approve?
  - id: after
    onEnter:
      - kind: shell
        options:
          command: 'echo "\${vars.__hitlAnswer}|\${vars.__runId}|\${vars.seedVar}" > captured-vars.txt'
  - id: done
transitions:
  - from: start
    to: gate
    guard: { kind: always }
  - from: gate
    to: after
    guard:
      kind: shell
      options:
        command: 'test "\${vars.__hitlAnswer}" = yes'
  - from: after
    to: done
    guard: { kind: always }
terminalStates:
  - done
`;

        /** Seed a project with the persist workflow under `.spur/workflows/` (so name→file resolves on resume). */
        async function seedPersist(): Promise<{ dir: string; wfPath: string }> {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-persist-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            const wfPath = join(wfDir, 'persist.yaml');
            await writeFile(wfPath, PERSIST_YAML);
            return { dir, wfPath };
        }

        test('setVars from a paused state survive resume and reach downstream states + guards', async () => {
            const { dir, wfPath } = await seedPersist();
            const svc = new WorkflowAppService(makeCtx(dir));
            // Run-level vars (__runId injected, seedVar caller-provided).
            const paused = await svc.run(wfPath, { runId: 'persist-1', vars: { seedVar: 'seeded' } });
            expect(paused.status).toBe('paused');
            expect(paused.finalState).toBe('gate');

            // Resume — the gate→after guard reads __hitlAnswer (set during pause).
            const resumed = await svc.continuePaused('persist-1');
            expect(resumed.status).toBe('done');
            expect(resumed.finalState).toBe('done');

            // All three var classes captured in the downstream state:
            // - __hitlAnswer: set by hitl.confirm during gate.onEnter (setVars mutation)
            // - __runId: injected by WorkflowAppService.run()
            // - seedVar: caller-provided run-level var
            const captured = await readFile(join(dir, 'captured-vars.txt'), 'utf8');
            expect(captured.trim()).toBe('yes|persist-1|seeded');
            await rm(dir, { recursive: true, force: true });
        });

        test('resume without the persisted var snapshot degrades gracefully (backward compat)', async () => {
            // Simulates resuming a run whose snapshot predates the R1–R3 fix
            // (no effectiveVars in data_json). extractEffectiveVars returns {},
            // so \${vars.__hitlAnswer} interpolates to '' — the guard fails,
            // and the run terminates with no-passing-transition rather than
            // crashing. This is acceptable degradation for old snapshots.
            const { dir, wfPath } = await seedPersist();
            const db = await createMigratedDb({ url: ':memory:' });
            const ctx = {
                cwd: dir,
                getDb: async () => db,
                agentService: () => ({ run: async () => 0 }) as unknown as AgentService,
                ruleService: () =>
                    ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
                hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
            };
            const svc = new WorkflowAppService(ctx);

            // Run to pause.
            const paused = await svc.run(wfPath, { runId: 'old-snap-1', vars: { seedVar: 'seeded' } });
            expect(paused.status).toBe('paused');

            // Strip effectiveVars from the latest workflow_states row, simulating
            // a snapshot written by the pre-R3 engine (no effectiveVars field).
            await db.run(
                `UPDATE workflow_states SET data_json = json_remove(data_json, '$.effectiveVars') WHERE run_id = ?`,
                'old-snap-1',
            );

            const resumed = await svc.continuePaused('old-snap-1');
            // Guard `test "\${vars.__hitlAnswer}" = yes` fails (empty string),
            // no transition passes → run fails with no-passing-transition.
            expect(resumed.reason).toBe('no-passing-transition');
            await rm(dir, { recursive: true, force: true });
        });
    });

    // R5 + AC "Recovery does not duplicate side effects" (0366): resuming a paused
    // run must not re-execute the onEnter of states already left behind. In the
    // idea pipeline those onEnters are the expensive/irreversible ones — discovery
    // (a 5-6 minute agent.run) and feature-create (allocates a real feature id).
    // The states here stand in for exactly those two, each appending a line to a
    // side-effect log so re-execution is counted, not inferred.
    describe('run — resume does not duplicate prior side effects (R5 of 0366)', () => {
        const RECOVERY_YAML = `name: recovery-no-dup
kind: state-machine
initialState: discovery
vars:
  __hitlAnswer: ""
states:
  - id: discovery
    onEnter:
      - kind: shell
        options:
          command: 'echo discovery >> side-effects.log'
  - id: gate
    pause: true
    onEnter:
      - kind: hitl.confirm
        options:
          prompt: approve?
  - id: feature-create
    onEnter:
      - kind: shell
        options:
          command: 'echo feature-create >> side-effects.log'
  - id: done
transitions:
  - from: discovery
    to: gate
    guard: { kind: always }
  - from: gate
    to: feature-create
    guard:
      kind: shell
      options:
        command: 'test "\${vars.__hitlAnswer}" = yes'
  - from: feature-create
    to: done
    guard: { kind: always }
terminalStates:
  - done
`;

        /** Count how many times a given side effect fired. */
        function occurrences(log: string, marker: string): number {
            return log.split('\n').filter((line) => line.trim() === marker).length;
        }

        test('discovery runs once and feature-create runs once across pause + resume', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-recovery-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            const wfPath = join(wfDir, 'recovery.yaml');
            await writeFile(wfPath, RECOVERY_YAML);

            const svc = new WorkflowAppService(makeCtx(dir));
            const paused = await svc.run(wfPath, { runId: 'recovery-1' });
            expect(paused.status).toBe('paused');
            expect(paused.finalState).toBe('gate');

            // Discovery already fired; feature-create is still gated behind the pause.
            const atPause = await readFile(join(dir, 'side-effects.log'), 'utf8');
            expect(occurrences(atPause, 'discovery')).toBe(1);
            expect(occurrences(atPause, 'feature-create')).toBe(0);

            const resumed = await svc.continuePaused('recovery-1');
            expect(resumed.status).toBe('done');

            // The whole point: resume re-entered neither discovery nor the gate,
            // and allocated exactly one feature.
            const afterResume = await readFile(join(dir, 'side-effects.log'), 'utf8');
            expect(occurrences(afterResume, 'discovery')).toBe(1);
            expect(occurrences(afterResume, 'feature-create')).toBe(1);
            await rm(dir, { recursive: true, force: true });
        });

        // Design claim 2 (0366): vars are persisted atomically with the state
        // snapshot, so a crash can never pair a new state with stale vars. Proven
        // structurally: the paused phase and its effectiveVars live in the SAME
        // workflow_states row, so there is no window where one is written without
        // the other.
        test('the paused snapshot carries state and effectiveVars in one row', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-atomic-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            const wfPath = join(wfDir, 'recovery.yaml');
            await writeFile(wfPath, RECOVERY_YAML);

            const db = await createMigratedDb({ url: ':memory:' });
            const svc = new WorkflowAppService({
                ...makeCtx(dir),
                getDb: async () => db,
            });
            await svc.run(wfPath, { runId: 'atomic-1', vars: { seedVar: 'seeded' } });

            const row = (await db.queryFirst(
                `SELECT state, data_json FROM workflow_states WHERE run_id = ? ORDER BY rowid DESC LIMIT 1`,
                'atomic-1',
            )) as { state: string; data_json: string } | undefined;

            expect(row).toBeDefined();
            const snapshot = JSON.parse(row?.data_json ?? '{}') as {
                effectiveVars?: Record<string, string>;
            };
            // Same row: the paused state AND the vars that were live at that state.
            expect(row?.state).toBe('gate');
            expect(snapshot.effectiveVars?.__hitlAnswer).toBe('yes');
            expect(snapshot.effectiveVars?.seedVar).toBe('seeded');
            await rm(dir, { recursive: true, force: true });
        });
    });

    describe('run — agent var resolves from agent.default', () => {
        // Every pipeline YAML hardcodes `agent: "omp"`, which bypassed `.spur/config.yaml`
        // entirely: config only reached an `agent.run` step when a caller passed the literal
        // `auto`, which the pipelines never do. An operator whose default executor was failing
        // therefore had no supported way to redirect them.
        const AGENT_YAML = `name: agent-var
kind: state-machine
initialState: start
vars:
  agent: "omp"
states:
  - id: start
    onEnter:
      - kind: shell
        options:
          command: 'echo "\${vars.agent}" > captured-agent.txt'
  - id: done
transitions:
  - from: start
    to: done
terminalStates:
  - done
`;

        async function seedWorkflow(
            prefix: string,
            configuredAgent?: string,
        ): Promise<{ dir: string; spurConfig?: SpurConfig }> {
            const dir = await mkdtemp(join(tmpdir(), prefix));
            await writeFile(join(dir, 'test.yaml'), AGENT_YAML);
            if (configuredAgent !== undefined) {
                await mkdir(join(dir, '.spur'), { recursive: true });
                await writeFile(join(dir, '.spur', 'config.yaml'), `agent:\n  default: ${configuredAgent}\n`);
                // Same config the composition root would load — threaded, not re-read.
                return {
                    dir,
                    spurConfig: spurConfigSchema.parse({ version: '1', agent: { default: configuredAgent } }),
                };
            }
            return { dir };
        }

        async function capturedAgent(dir: string): Promise<string> {
            return (await readFile(join(dir, 'captured-agent.txt'), 'utf8')).trim();
        }

        test('configured agent.default overrides the YAML literal', async () => {
            // `pi` is a canonical agent binary, so R2 validation accepts it.
            const { dir, spurConfig } = await seedWorkflow('spur-wf-agent-cfg-', 'pi');
            const svc = new WorkflowAppService(makeCtx(dir, spurConfig));

            const result = await svc.run(join(dir, 'test.yaml'), { runId: 'agent-cfg-1' });

            expect(result.status, `run failed: ${String(result.reason ?? '')}`).toBe('done');
            expect(await capturedAgent(dir)).toBe('pi');
            await rm(dir, { recursive: true, force: true });
        });

        test('an explicit caller agent wins over agent.default', async () => {
            const { dir, spurConfig } = await seedWorkflow('spur-wf-agent-explicit-', 'pi');
            const svc = new WorkflowAppService(makeCtx(dir, spurConfig));

            const result = await svc.run(join(dir, 'test.yaml'), {
                runId: 'agent-explicit-1',
                vars: { agent: 'chosen-by-operator' },
            });

            expect(result.status, `run failed: ${String(result.reason ?? '')}`).toBe('done');
            expect(await capturedAgent(dir)).toBe('chosen-by-operator');
            await rm(dir, { recursive: true, force: true });
        });

        test('the YAML literal stands when no agent.default is configured', async () => {
            // Config resolution layers project → user (`~/.config/spur/config.yaml`), so a
            // developer's own global default would otherwise decide this test's outcome.
            const { dir } = await seedWorkflow('spur-wf-agent-nocfg-');
            const previous = getEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
            setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
            try {
                const svc = new WorkflowAppService(makeCtx(dir));

                const result = await svc.run(join(dir, 'test.yaml'), { runId: 'agent-nocfg-1' });

                expect(result.status, `run failed: ${String(result.reason ?? '')}`).toBe('done');
                expect(await capturedAgent(dir)).toBe('omp');
            } finally {
                if (previous === undefined) removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
                else setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', previous);
            }
            await rm(dir, { recursive: true, force: true });
        });
    });

    describe('run — implementAgent injection + agent.default validation (0485 R2)', () => {
        const BOTH_AGENT_YAML = `name: agent-both
kind: state-machine
initialState: start
vars:
  agent: "omp"
  implementAgent: ""
states:
  - id: start
    onEnter:
      - kind: shell
        options:
          command: 'echo "\${vars.agent} \${vars.implementAgent}" > captured-agents.txt'
  - id: done
transitions:
  - from: start
    to: done
terminalStates:
  - done
`;

        async function seedBoth(prefix: string, configYaml: string): Promise<{ dir: string; spurConfig: SpurConfig }> {
            const dir = await mkdtemp(join(tmpdir(), prefix));
            await writeFile(join(dir, 'test.yaml'), BOTH_AGENT_YAML);
            await mkdir(join(dir, '.spur'), { recursive: true });
            await writeFile(join(dir, '.spur', 'config.yaml'), configYaml);
            // The config is threaded into the context (A5/ADR-082), so build the
            // SpurConfig object from the same YAML the composition root would load.
            return { dir, spurConfig: spurConfigSchema.parse(yamlParse(configYaml)) };
        }

        async function capturedAgents(dir: string): Promise<string> {
            return (await readFile(join(dir, 'captured-agents.txt'), 'utf8')).trim();
        }

        test('AC2: agent.default injects both agent and implementAgent', async () => {
            const { dir, spurConfig } = await seedBoth(
                'spur-wf-r2-both-',
                'agent:\n  default: my-exec\n  executors:\n    - name: my-exec\n      agent: pi\n',
            );
            const svc = new WorkflowAppService(makeCtx(dir, spurConfig));

            const result = await svc.run(join(dir, 'test.yaml'), { runId: 'r2-both-1' });

            expect(result.status, `run failed: ${String(result.reason ?? '')}`).toBe('done');
            expect(await capturedAgents(dir)).toBe('my-exec my-exec');
            await rm(dir, { recursive: true, force: true });
        });

        test('0487 R4: caller-set agent seeds implementAgent, outranking agent.default', async () => {
            const { dir, spurConfig } = await seedBoth(
                'spur-wf-r2-impl-',
                'agent:\n  default: my-exec\n  executors:\n    - name: my-exec\n      agent: pi\n',
            );
            const svc = new WorkflowAppService(makeCtx(dir, spurConfig));

            const result = await svc.run(join(dir, 'test.yaml'), {
                runId: 'r2-impl-1',
                vars: { agent: 'operator-pick' },
            });

            expect(result.status, `run failed: ${String(result.reason ?? '')}`).toBe('done');
            // Was `operator-pick my-exec` under 0485: the caller's explicit agent never
            // reached the implement hop. Caller choice now outranks agent.default.
            expect(await capturedAgents(dir)).toBe('operator-pick operator-pick');
            await rm(dir, { recursive: true, force: true });
        });

        test('0487 R4: caller-set agent seeds implementAgent even with no usable agent.default', async () => {
            const { dir, spurConfig } = await seedBoth(
                'spur-wf-r2-impl-nodefault-',
                'agent:\n  default: commented-out-exec\n',
            );
            const svc = new WorkflowAppService(makeCtx(dir, spurConfig));

            const result = await svc.run(join(dir, 'test.yaml'), {
                runId: 'r2-impl-2',
                vars: { agent: 'operator-pick' },
            });

            expect(result.status, `run failed: ${String(result.reason ?? '')}`).toBe('done');
            expect(await capturedAgents(dir)).toBe('operator-pick operator-pick');
            await rm(dir, { recursive: true, force: true });
        });

        test('0487 R4: caller-set implementAgent is never overridden by vars.agent', async () => {
            const { dir, spurConfig } = await seedBoth(
                'spur-wf-r2-impl-pinned-',
                'agent:\n  default: my-exec\n  executors:\n    - name: my-exec\n      agent: pi\n',
            );
            const svc = new WorkflowAppService(makeCtx(dir, spurConfig));

            const result = await svc.run(join(dir, 'test.yaml'), {
                runId: 'r2-impl-3',
                vars: { agent: 'operator-pick', implementAgent: 'pinned-impl' },
            });

            expect(result.status, `run failed: ${String(result.reason ?? '')}`).toBe('done');
            expect(await capturedAgents(dir)).toBe('operator-pick pinned-impl');
            await rm(dir, { recursive: true, force: true });
        });

        test('AC3: stale agent.default warns once and the YAML literal stands', async () => {
            const { dir, spurConfig } = await seedBoth('spur-wf-r2-stale-', 'agent:\n  default: commented-out-exec\n');
            const emitted: string[] = [];
            const svc = new WorkflowAppService({
                ...makeCtx(dir, spurConfig),
                warn: (message) => emitted.push(message),
            });

            const result = await svc.run(join(dir, 'test.yaml'), { runId: 'r2-stale-1' });

            expect(result.status, `run failed: ${String(result.reason ?? '')}`).toBe('done');
            // Neither var is injected → agent stays on the YAML literal.
            expect(await capturedAgents(dir)).toBe('omp');
            // Exactly one warning naming the dropped value; no dispatch failure.
            const warnings = (result as Record<string, unknown>).warnings as string[] | undefined;
            expect(Array.isArray(warnings)).toBe(true);
            expect(warnings?.filter((w) => w.includes('commented-out-exec'))).toHaveLength(1);
            expect(emitted.filter((w) => w.includes('commented-out-exec'))).toHaveLength(1);
            await rm(dir, { recursive: true, force: true });
        });

        test('a Layer-1 role in agent.default is injected, not rejected as a stale executor', async () => {
            // Regression: `agent.default` moved to the role domain in 0542 (config.example.yaml
            // ships `coder`), but this resolver still validated executor names only — so the
            // recommended value was dropped and every agent.run silently fell back to the
            // pipeline's `omp` literal, defeating the role -> tier -> executor ladder.
            const { dir, spurConfig } = await seedBoth('spur-wf-role-default-', 'agent:\n  default: coder\n');
            const emitted: string[] = [];
            const svc = new WorkflowAppService({
                ...makeCtx(dir, spurConfig),
                warn: (message) => emitted.push(message),
            });

            const result = await svc.run(join(dir, 'test.yaml'), { runId: 'role-default-1' });

            expect(result.status, `run failed: ${String(result.reason ?? '')}`).toBe('done');
            // The role reaches both vars; `spur agent run --agent coder` resolves it downstream.
            expect(await capturedAgents(dir)).toBe('coder coder');
            expect(emitted.filter((w) => w.includes('agent.default'))).toHaveLength(0);
            await rm(dir, { recursive: true, force: true });
        });

        test('every Layer-1 role id is accepted in agent.default', async () => {
            for (const role of AGENT_ROLE_NAMES) {
                const { dir, spurConfig } = await seedBoth(`spur-wf-role-${role}-`, `agent:\n  default: ${role}\n`);
                const svc = new WorkflowAppService(makeCtx(dir, spurConfig));

                const result = await svc.run(join(dir, 'test.yaml'), { runId: `role-${role}-1` });

                expect(result.status, `run failed for ${role}: ${String(result.reason ?? '')}`).toBe('done');
                expect(await capturedAgents(dir)).toBe(`${role} ${role}`);
                await rm(dir, { recursive: true, force: true });
            }
        });

        test('a value that is neither role, executor, nor binary still warns and keeps the literal', async () => {
            const { dir, spurConfig } = await seedBoth('spur-wf-role-bogus-', 'agent:\n  default: not-a-role\n');
            const emitted: string[] = [];
            const svc = new WorkflowAppService({
                ...makeCtx(dir, spurConfig),
                warn: (message) => emitted.push(message),
            });

            const result = await svc.run(join(dir, 'test.yaml'), { runId: 'role-bogus-1' });

            expect(result.status, `run failed: ${String(result.reason ?? '')}`).toBe('done');
            expect(await capturedAgents(dir)).toBe('omp');
            expect(emitted.filter((w) => w.includes('not-a-role'))).toHaveLength(1);
            // The warning names all three accepted domains so the operator can fix the value.
            expect(emitted.find((w) => w.includes('not-a-role'))).toContain('Layer-1 role');
            await rm(dir, { recursive: true, force: true });
        });

        test('AC3: a throwing warning sink cannot fail an otherwise completed workflow', async () => {
            const { dir, spurConfig } = await seedBoth(
                'spur-wf-r2-warn-failure-',
                'agent:\n  default: commented-out-exec\n',
            );
            const svc = new WorkflowAppService({
                ...makeCtx(dir, spurConfig),
                warn: () => {
                    throw new Error('output unavailable');
                },
            });

            const result = await svc.run(join(dir, 'test.yaml'), { runId: 'r2-warn-failure-1' });

            expect(result.status, `run failed: ${String(result.reason ?? '')}`).toBe('done');
            expect(await capturedAgents(dir)).toBe('omp');
            expect(((result as Record<string, unknown>).warnings as string[] | undefined)?.length).toBe(1);
            await rm(dir, { recursive: true, force: true });
        });
    });

    describe('run — pipeline link (R1, task 0071)', () => {
        const PIPELINE_YAML = `name: task-pipeline
kind: state-machine
initialState: start
states:
  - id: start
  - id: done
transitions:
  - from: start
    to: done
terminalStates:
  - done
`;

        test('a task-pipeline run with vars.wbs writes exactly one kind=pipeline row', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-pipeline-link-'));
            const path = join(dir, 'task-pipeline.yaml');
            await writeFile(path, PIPELINE_YAML);

            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            await svc.run(path, { runId: 'pipe-1', vars: { wbs: '0042' } });

            const db = await ctx.getDb();
            const dao = new TaskRunLinkDao(db);
            const rows = await dao.listByRun('pipe-1', 10);
            expect(rows.length).toBe(1);
            expect(rows[0]?.kind).toBe('pipeline');
            expect(rows[0]?.wbs).toBe('0042');
            expect(rows[0]?.run_id).toBe('pipe-1');
            await rm(dir, { recursive: true, force: true });
        });

        test('two pipeline runs for the same wbs each get exactly one pipeline link', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-pipeline-multi-'));
            const path = join(dir, 'task-pipeline.yaml');
            await writeFile(path, PIPELINE_YAML);

            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            await svc.run(path, { runId: 'pipe-a', vars: { wbs: '0042' } });
            await svc.run(path, { runId: 'pipe-b', vars: { wbs: '0042' } });

            const db = await ctx.getDb();
            const dao = new TaskRunLinkDao(db);
            const linksA = (await dao.listByRun('pipe-a', 10)).filter((r) => r.kind === 'pipeline');
            const linksB = (await dao.listByRun('pipe-b', 10)).filter((r) => r.kind === 'pipeline');
            expect(linksA.length).toBe(1);
            expect(linksB.length).toBe(1);
            await rm(dir, { recursive: true, force: true });
        });

        test('a non-pipeline workflow writes no pipeline link even with vars.wbs', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-no-link-'));
            const path = join(dir, 'test.yaml');
            await writeFile(path, MINIMAL_WORKFLOW_YAML);

            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            await svc.run(path, { runId: 'no-link-1', vars: { wbs: '0042' } });

            const db = await ctx.getDb();
            const dao = new TaskRunLinkDao(db);
            const rows = (await dao.listByRun('no-link-1', 10)).filter((r) => r.kind === 'pipeline');
            expect(rows.length).toBe(0);
            await rm(dir, { recursive: true, force: true });
        });

        test('a task-pipeline run without vars.wbs writes no pipeline link', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-no-wbs-'));
            const path = join(dir, 'task-pipeline.yaml');
            await writeFile(path, PIPELINE_YAML);

            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            await svc.run(path, { runId: 'no-wbs-1' });

            const db = await ctx.getDb();
            const dao = new TaskRunLinkDao(db);
            const rows = (await dao.listByRun('no-wbs-1', 10)).filter((r) => r.kind === 'pipeline');
            expect(rows.length).toBe(0);
            await rm(dir, { recursive: true, force: true });
        });
    });

    describe('clean (orphaned-run finalization)', () => {
        async function seedRun(
            db: Awaited<ReturnType<ReturnType<typeof makeCtx>['getDb']>>,
            id: string,
            status: string,
            startedAtIso: string,
        ) {
            await db.run(
                `INSERT INTO runs (id, workflow_name, mode, status, started_at, metadata_json, created_at, updated_at)
                 VALUES (?, 'task-pipeline', 'state-machine', ?, ?, '{}', 0, 0)`,
                id,
                status,
                startedAtIso,
            );
        }

        test('marks stale claimed runs interrupted (0901 R2) and legacy pending runs failed', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            await seedRun(db, 'run_stale', 'running', '2026-06-01T00:00:00.000Z');
            await seedRun(db, 'run_pending', 'pending', '2026-06-01T00:00:00.000Z');
            await seedRun(db, 'run_done', 'done', '2026-06-01T00:00:00.000Z');
            await seedRun(db, 'run_fresh', 'running', new Date().toISOString());

            const result = await new WorkflowAppService(ctx).clean(30, false);

            expect(result.cleaned.map((r) => r.runId)).toEqual(['run_stale', 'run_pending']);
            const stale = await db.queryFirst<{ status: string }>('SELECT status FROM runs WHERE id = ?', 'run_stale');
            const pending = await db.queryFirst<{ status: string }>(
                'SELECT status FROM runs WHERE id = ?',
                'run_pending',
            );
            const fresh = await db.queryFirst<{ status: string }>('SELECT status FROM runs WHERE id = ?', 'run_fresh');
            // 0901 R2: a stale claimed run is an owner the engine lost — interrupted
            // (rerun-resumable), not failed (wedged). Pending rows the engine cannot
            // interrupt keep the legacy finalize-to-failed path.
            expect(stale?.status).toBe('interrupted');
            expect(pending?.status).toBe('failed');
            expect(fresh?.status).toBe('running'); // too recent — untouched
        });

        test('dry-run reports stale runs without finalizing them', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            await seedRun(db, 'run_dry', 'running', '2026-06-01T00:00:00.000Z');

            const result = await new WorkflowAppService(ctx).clean(30, true);

            expect(result.dryRun).toBe(true);
            expect(result.cleaned.map((r) => r.runId)).toEqual(['run_dry']);
            const row = await db.queryFirst<{ status: string }>('SELECT status FROM runs WHERE id = ?', 'run_dry');
            expect(row?.status).toBe('running'); // dry-run wrote nothing
        });
    });

    describe('cleanScratch (expired .spur/run scratch reclamation)', () => {
        const DAY = 24 * 60 * 60 * 1000;

        test('reclaims expired scratch, keeps fresh, active-run, guest and log entries', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-scratch-'));
            try {
                const ctx = makeCtx(dir);
                const live = await new RunDao(await ctx.getDb()).open({ status: 'running' });
                const runDir = join(dir, '.spur', 'run');
                const old = new Date(Date.now() - 40 * DAY);
                const seed = async (rel: string) => {
                    const path = join(runDir, rel);
                    await mkdir(join(path, '..'), { recursive: true });
                    await writeFile(path, rel);
                    await utimes(path, old, old);
                };
                await seed('0999-verdict.json');
                await seed('stale-dir/inner/a.txt');
                await seed('mixed-dir/old.txt');
                await writeFile(join(runDir, 'mixed-dir', 'fresh.txt'), 'fresh'); // a fresh child keeps the dir
                await writeFile(join(runDir, '1000-verdict.json'), 'fresh');
                await seed(`${live.id}-mode.txt`);
                await seed(`${live.id}/gate-env.sh`);
                await seed('guests/g1.json');
                await seed('old-run.log'); // cleanRunLogs owns .log files
                await seed('stale-wt/.git'); // a git worktree may hold uncommitted work

                const dry = await new WorkflowAppService(ctx).cleanScratch(30, true);
                expect(dry.reclaimed.map((r) => r.name).sort()).toEqual(['0999-verdict.json', 'stale-dir']);
                expect(await readFile(join(runDir, '0999-verdict.json'), 'utf8')).toBe('0999-verdict.json');

                const result = await new WorkflowAppService(ctx).cleanScratch(30, false);
                expect(result.reclaimed.map((r) => r.name).sort()).toEqual(['0999-verdict.json', 'stale-dir']);
                expect(result.failures).toEqual([]);
                await expect(readFile(join(runDir, 'stale-dir', 'inner', 'a.txt'))).rejects.toThrow();
                for (const kept of [
                    'mixed-dir/old.txt',
                    '1000-verdict.json',
                    `${live.id}-mode.txt`,
                    `${live.id}/gate-env.sh`,
                    'guests/g1.json',
                    'old-run.log',
                    'stale-wt/.git',
                ]) {
                    expect(await readFile(join(runDir, kept), 'utf8')).toBeTruthy();
                }

                const broken = {
                    ...ctx,
                    getDb: async () => {
                        throw new Error('ownership unavailable');
                    },
                };
                const refused = await new WorkflowAppService(broken).cleanScratch(0, false);
                expect(refused.reclaimed).toEqual([]);
                expect(refused.failures[0]?.error).toContain('ownership unavailable');
            } finally {
                await rm(dir, { recursive: true, force: true });
            }
        });
    });

    describe('cleanRunLogs (retained run-log reclamation, 0429)', () => {
        const DAY = 24 * 60 * 60 * 1000;

        test('protects recoverable logs in both roots and preserves all logs on ownership read failure', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-log-'));
            try {
                const ctx = makeCtx(dir);
                const dao = new RunDao(await ctx.getDb());
                const ids = new Map<string, string>();
                for (const status of ['running', 'pending', 'paused', 'interrupted', 'done']) {
                    const run = await dao.open({ status });
                    ids.set(status, run.id);
                    const path = await seedLog(dir, run.id, Date.now() - 40 * DAY);
                    const durable = join(dir, '.spur', 'memory', 'runs');
                    await mkdir(durable, { recursive: true });
                    await writeFile(join(durable, `${run.id}.log`), await readFile(path));
                    const old = new Date(Date.now() - 40 * DAY);
                    await utimes(join(durable, `${run.id}.log`), old, old);
                }
                const broken = {
                    ...ctx,
                    getDb: async () => {
                        throw new Error('ownership unavailable');
                    },
                };
                const refused = await new WorkflowAppService(broken).cleanRunLogs();
                expect(refused.reclaimed).toEqual([]);
                expect(refused.failures[0]?.error).toContain('ownership unavailable');
                const result = await new WorkflowAppService(ctx).cleanRunLogs();
                expect(result.reclaimed.map((row) => row.runId)).toEqual([ids.get('done') ?? 'missing-done-run']);
                for (const status of ['running', 'pending', 'paused', 'interrupted']) {
                    const id = ids.get(status);
                    if (id === undefined) throw new Error(`missing seeded ${status} run`);
                    expect(await readFile(join(dir, '.spur', 'run', `${id}.log`), 'utf8')).toContain(id);
                    expect(await readFile(join(dir, '.spur', 'memory', 'runs', `${id}.log`), 'utf8')).toContain(id);
                }
            } finally {
                await rm(dir, { recursive: true, force: true });
            }
        });

        async function seedLog(dir: string, runId: string, mtimeMs: number): Promise<string> {
            const logPath = join(dir, '.spur', 'run', `${runId}.log`);
            await mkdir(join(dir, '.spur', 'run'), { recursive: true });
            await writeFile(logPath, `log for ${runId}`);
            await utimes(logPath, new Date(mtimeMs), new Date(mtimeMs));
            return logPath;
        }

        test('reclaims logs older than the retention threshold, keeps fresh ones', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-log-'));
            const oldLog = await seedLog(dir, 'run_old', Date.now() - 40 * DAY);
            await seedLog(dir, 'run_fresh', Date.now() - 5 * 60 * 1000);

            const result = await new WorkflowAppService(makeCtx(dir)).cleanRunLogs(30, false);

            expect(result.retentionDays).toBe(30);
            expect(result.dryRun).toBe(false);
            expect(result.failures).toEqual([]);
            expect(result.reclaimed.map((r) => r.runId)).toEqual(['run_old']);
            await expect(readFile(oldLog, 'utf8')).rejects.toThrow(); // unlinked
            expect(await readFile(join(dir, '.spur', 'run', 'run_fresh.log'), 'utf8')).toContain('run_fresh');
            await rm(dir, { recursive: true, force: true });
        });

        test('dry-run lists candidates without deleting', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-log-'));
            const oldLog = await seedLog(dir, 'run_old', Date.now() - 40 * DAY);

            const result = await new WorkflowAppService(makeCtx(dir)).cleanRunLogs(30, true);

            expect(result.dryRun).toBe(true);
            expect(result.reclaimed.map((r) => r.runId)).toEqual(['run_old']);
            expect(await readFile(oldLog, 'utf8')).toContain('run_old'); // still present
            await rm(dir, { recursive: true, force: true });
        });

        test('missing run dir is a no-op', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-log-'));
            const result = await new WorkflowAppService(makeCtx(dir)).cleanRunLogs(30, false);
            expect(result).toEqual({ retentionDays: 30, dryRun: false, reclaimed: [], failures: [] });
            await rm(dir, { recursive: true, force: true });
        });

        test('0925 R4 — the two-file run record is never reclaimed by .log cleanup', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-log-'));
            const oldLog = await seedLog(dir, 'run_old', Date.now() - 40 * DAY);
            const runDir = join(dir, '.spur', 'run');
            const mdPath = join(runDir, 'run_old.md');
            const statePath = join(runDir, 'run_old.state.json');
            await writeFile(mdPath, 'record');
            await writeFile(statePath, '{"status":"done"}');
            const old = new Date(Date.now() - 40 * DAY);
            await utimes(mdPath, old, old);
            await utimes(statePath, old, old);

            // Dry-run reports only the eligible .log.
            const dry = await new WorkflowAppService(makeCtx(dir)).cleanRunLogs(30, true);
            expect(dry.reclaimed.map((r) => r.runId)).toEqual(['run_old']);
            expect(await readFile(mdPath, 'utf8')).toBe('record');
            expect(await readFile(statePath, 'utf8')).toContain('done');

            // Apply deletes only the eligible .log; both pair files remain.
            const apply = await new WorkflowAppService(makeCtx(dir)).cleanRunLogs(30, false);
            expect(apply.reclaimed.map((r) => r.runId)).toEqual(['run_old']);
            await expect(readFile(oldLog, 'utf8')).rejects.toThrow();
            expect(await readFile(mdPath, 'utf8')).toBe('record');
            expect(await readFile(statePath, 'utf8')).toContain('done');
            await rm(dir, { recursive: true, force: true });
        });

        test('ignores non-log files in the run dir', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-log-'));
            await seedLog(dir, 'run_old', Date.now() - 40 * DAY);
            await writeFile(join(dir, '.spur', 'run', 'README.md'), 'keep me');

            const result = await new WorkflowAppService(makeCtx(dir)).cleanRunLogs(30, false);

            expect(result.reclaimed.map((r) => r.runId)).toEqual(['run_old']);
            expect(await readFile(join(dir, '.spur', 'run', 'README.md'), 'utf8')).toBe('keep me');
            await rm(dir, { recursive: true, force: true });
        });
    });

    describe('readWorkflowRunRecord (E7 / task 0926 R3 — shared reader seam)', () => {
        test('pair: markdown + valid state reads as a pair', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-record-'));
            const runDir = join(dir, '.spur', 'run');
            await mkdir(runDir, { recursive: true });
            await writeFile(join(runDir, 'r1.md'), '# record');
            await writeFile(join(runDir, 'r1.state.json'), '{"schemaVersion":1,"runId":"r1","status":"done"}');

            const record = readWorkflowRunRecord(runDir, 'r1');
            expect(record.kind).toBe('pair');
            if (record.kind !== 'pair') throw new Error('expected a pair record');
            expect(record.state).toMatchObject({ runId: 'r1', status: 'done' });
            await rm(dir, { recursive: true, force: true });
        });

        test('incomplete: a missing state file is an explicit incomplete record, not success', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-record-'));
            const runDir = join(dir, '.spur', 'run');
            await mkdir(runDir, { recursive: true });
            await writeFile(join(runDir, 'r2.md'), '# record');

            const record = readWorkflowRunRecord(runDir, 'r2');
            expect(record).toEqual({
                kind: 'incomplete',
                markdownPath: join(runDir, 'r2.md'),
                statePath: join(runDir, 'r2.state.json'),
                reason: 'state-missing',
            });
            await rm(dir, { recursive: true, force: true });
        });

        test('incomplete: an unparseable state file reads as state-invalid, never synthesized', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-record-'));
            const runDir = join(dir, '.spur', 'run');
            await mkdir(runDir, { recursive: true });
            await writeFile(join(runDir, 'r3.md'), '# record');
            await writeFile(join(runDir, 'r3.state.json'), '{ not json');

            const record = readWorkflowRunRecord(runDir, 'r3');
            expect(record.kind).toBe('incomplete');
            if (record.kind !== 'incomplete') throw new Error('expected an incomplete record');
            expect(record.reason).toBe('state-invalid');
            await rm(dir, { recursive: true, force: true });
        });

        // 0948 R6: the read used to be `existsSync` → `readFileSync`, so a pair that vanished
        // between the two calls was reported as `state-invalid` (a corruption signal) instead
        // of `state-missing`. Only ENOENT means missing; every other read failure stays invalid.
        test('0948 R6: a non-ENOENT state read failure stays state-invalid', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-record-'));
            const runDir = join(dir, '.spur', 'run');
            await mkdir(join(runDir, 'r8.state.json'), { recursive: true });
            await writeFile(join(runDir, 'r8.md'), '# record');

            // The state path exists but is a DIRECTORY — a read failure that is not ENOENT.
            const record = readWorkflowRunRecord(runDir, 'r8');
            expect(record.kind).toBe('incomplete');
            if (record.kind !== 'incomplete') throw new Error('expected an incomplete record');
            expect(record.reason).toBe('state-invalid');
            await rm(dir, { recursive: true, force: true });
        });

        test('legacy-log: a .log-only run stays readable in place (no bulk migration)', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-record-'));
            const runDir = join(dir, '.spur', 'run');
            await mkdir(runDir, { recursive: true });
            await writeFile(join(runDir, 'r4.log'), 'legacy');

            expect(readWorkflowRunRecord(runDir, 'r4')).toEqual({
                kind: 'legacy-log',
                logPath: join(runDir, 'r4.log'),
            });
            await rm(dir, { recursive: true, force: true });
        });

        test('missing: nothing on disk reads as missing', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-record-'));
            const runDir = join(dir, '.spur', 'run');
            await mkdir(runDir, { recursive: true });

            expect(readWorkflowRunRecord(runDir, 'r5')).toEqual({ kind: 'missing' });
            await rm(dir, { recursive: true, force: true });
        });

        test('rejects traversal run ids before any path is built', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-record-'));
            const runDir = join(dir, '.spur', 'run');
            await mkdir(runDir, { recursive: true });

            for (const bad of ['../escape', 'a/b', 'a\\b', '..']) {
                expect(() => readWorkflowRunRecord(runDir, bad)).toThrow(/Invalid workflow run id/);
            }
            await rm(dir, { recursive: true, force: true });
        });

        test('a vanished state file is state-missing; a parse error is state-invalid (0948 R6)', () => {
            expect(stateReadFailureReason(Object.assign(new Error('gone'), { code: 'ENOENT' }))).toBe('state-missing');
            expect(stateReadFailureReason(new SyntaxError('bad json'))).toBe('state-invalid');
        });
    });

    test('mergeWorkflowRunVars keeps omitted declared defaults and rejects a blanking override (0948 R2)', () => {
        expect(
            mergeWorkflowRunVars(
                { featureId: 'X', spurBin: 'spur', verificationCmd: 'bun run spur-check-feature' },
                { featureId: 'E7' },
            ),
        ).toEqual({ featureId: 'E7', spurBin: 'spur', verificationCmd: 'bun run spur-check-feature' });
        expect(() => mergeWorkflowRunVars({ spurBin: 'spur' }, { spurBin: '' })).toThrow(
            /--vars leaves declared vars unset: spurBin/,
        );
    });

    describe('inspectWorkflowRunRecord (E7 / task 0929 R1/R2 — confined Board read)', () => {
        test('pair: serves the bounded, re-redacted markdown with the parsed machine state', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-inspect-'));
            const runDir = join(dir, '.spur', 'run');
            await mkdir(runDir, { recursive: true });
            await writeFile(join(runDir, 'r1.md'), '# record\nsecret=hunter2');
            await writeFile(join(runDir, 'r1.state.json'), '{"runId":"r1","status":"done","note":"hunter2"}');

            const outcome = inspectWorkflowRunRecord(runDir, 'r1', { secretValues: ['hunter2'] });
            expect(outcome.status).toBe('record');
            if (outcome.status !== 'record') throw new Error('expected a record outcome');
            expect(outcome.markdown).toContain('# record');
            expect(outcome.markdown).not.toContain('hunter2');
            expect(outcome.state).toMatchObject({ runId: 'r1', status: 'done' });
            expect(JSON.stringify(outcome.state)).not.toContain('hunter2');
            await rm(dir, { recursive: true, force: true });
        });

        // 0948 R5 / AC5: the markdown was scrubbed on read while the parsed state JSON was
        // served parse-trusted, so a secret persisted into `.state.json` left the process.
        test('0948 R5: the served state JSON is re-redacted on read, including nested values and keys', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-inspect-'));
            const runDir = join(dir, '.spur', 'run');
            await mkdir(runDir, { recursive: true });
            await writeFile(join(runDir, 'r6.md'), '# record');
            await writeFile(
                join(runDir, 'r6.state.json'),
                JSON.stringify({
                    runId: 'r6',
                    token: 'hunter2',
                    nested: { deep: ['a', 'hunter2'] },
                    'hunter2-key': 'plain',
                }),
            );

            const outcome = inspectWorkflowRunRecord(runDir, 'r6', { secretValues: ['hunter2'] });
            expect(outcome.status).toBe('record');
            if (outcome.status !== 'record') throw new Error('expected a record outcome');
            const serialized = JSON.stringify(outcome.state);
            expect(serialized).not.toContain('hunter2');
            expect(serialized).toContain('[REDACTED]');
            expect(outcome.state.runId).toBe('r6');
            await rm(dir, { recursive: true, force: true });
        });

        // 0948 R5: bytes and characters are different units. `maxBytes` gates the FILE size;
        // `maxChars` bounds the redacted TEXT. A byte cap must not be silently reused as a
        // character bound, and the char bound must still apply independently.
        test('0948 R5: maxBytes gates the file size and maxChars bounds the served text separately', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-inspect-'));
            const runDir = join(dir, '.spur', 'run');
            await mkdir(runDir, { recursive: true });
            await writeFile(join(runDir, 'r7.md'), `# ${'x'.repeat(200)}`);
            await writeFile(join(runDir, 'r7.state.json'), '{"runId":"r7"}');

            // Char bound truncates the served markdown (with the ellipsis marker).
            const bounded = inspectWorkflowRunRecord(runDir, 'r7', { maxChars: 10 });
            expect(bounded.status).toBe('record');
            if (bounded.status !== 'record') throw new Error('expected a record outcome');
            expect(bounded.markdown.endsWith('…')).toBe(true);

            // Byte bound is a size gate: the same file is oversized, never truncated.
            const oversized = inspectWorkflowRunRecord(runDir, 'r7', { maxBytes: 10 });
            expect(oversized.status).toBe('oversized');
            await rm(dir, { recursive: true, force: true });
        });

        test('legacy: a .log-only run is re-redacted on read and capped', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-inspect-'));
            const runDir = join(dir, '.spur', 'run');
            await mkdir(runDir, { recursive: true });
            await writeFile(join(runDir, 'r2.log'), 'legacy line\ntoken=hunter2');

            const outcome = inspectWorkflowRunRecord(runDir, 'r2', { secretValues: ['hunter2'] });
            expect(outcome.status).toBe('legacy');
            if (outcome.status !== 'legacy') throw new Error('expected a legacy outcome');
            expect(outcome.content).toContain('legacy line');
            expect(outcome.content).not.toContain('hunter2');
            await rm(dir, { recursive: true, force: true });
        });

        test('missing: an absent record is missing — absence alone is never expired', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-inspect-'));
            const runDir = join(dir, '.spur', 'run');
            await mkdir(runDir, { recursive: true });

            expect(inspectWorkflowRunRecord(runDir, 'r3')).toEqual({ status: 'missing' });
            await rm(dir, { recursive: true, force: true });
        });

        test('incomplete: missing or invalid state keeps the human log under an explicit incomplete label', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-inspect-'));
            const runDir = join(dir, '.spur', 'run');
            await mkdir(runDir, { recursive: true });
            await writeFile(join(runDir, 'r4.md'), '# record');
            await writeFile(join(runDir, 'r5.md'), '# record');
            await writeFile(join(runDir, 'r5.state.json'), '{ not json');

            expect(inspectWorkflowRunRecord(runDir, 'r4', { maxBytes: 1024 })).toEqual({
                status: 'incomplete',
                markdown: '# record',
                reason: 'state-missing',
            });
            const outcome = inspectWorkflowRunRecord(runDir, 'r5', { maxBytes: 1024 });
            expect(outcome.status).toBe('incomplete');
            if (outcome.status !== 'incomplete') throw new Error('expected an incomplete outcome');
            expect(outcome.reason).toBe('state-invalid');
            expect(outcome.markdown).toBe('# record');
            await rm(dir, { recursive: true, force: true });
        });

        test('oversized: a file past the cap is an explicit oversized outcome, not truncated content', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-inspect-'));
            const runDir = join(dir, '.spur', 'run');
            await mkdir(runDir, { recursive: true });
            const big = 'x'.repeat(64);
            await writeFile(join(runDir, 'r6.md'), big);
            await writeFile(join(runDir, 'r6.state.json'), '{}');

            const outcome = inspectWorkflowRunRecord(runDir, 'r6', { maxBytes: 8 });
            expect(outcome).toEqual({ status: 'oversized', sizeBytes: 64 });
            await rm(dir, { recursive: true, force: true });
        });

        test('symlink escape: a record resolving outside the run dir is missing and never served', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-inspect-'));
            const runDir = join(dir, '.spur', 'run');
            await mkdir(runDir, { recursive: true });
            await writeFile(join(dir, 'outside.md'), '# escaped');
            await symlink(join(dir, 'outside.md'), join(runDir, 'r7.md'));
            await writeFile(join(runDir, 'r7.state.json'), '{}');

            expect(inspectWorkflowRunRecord(runDir, 'r7')).toEqual({ status: 'missing' });
            // An escaped (but valid) state file degrades the pair to incomplete
            // instead of serving content from outside the run dir.
            await writeFile(join(dir, 'outside.state.json'), '{"leaked":true}');
            await writeFile(join(runDir, 'r8.md'), '# record');
            await symlink(join(dir, 'outside.state.json'), join(runDir, 'r8.state.json'));
            const outcome = inspectWorkflowRunRecord(runDir, 'r8');
            expect(outcome.status).toBe('incomplete');
            if (outcome.status !== 'incomplete') throw new Error('expected an incomplete outcome');
            expect(outcome.reason).toBe('state-invalid');
            expect(JSON.stringify(outcome)).not.toContain('leaked');
            await rm(dir, { recursive: true, force: true });
        });

        test('traversal run ids are rejected before any path is built', () => {
            for (const bad of ['../escape', 'a/b', 'a\\b', '..']) {
                expect(() => inspectWorkflowRunRecord('/tmp/spur-run', bad)).toThrow(/Invalid workflow run id/);
            }
        });

        test('WorkflowAppService.inspectRunRecord reads beneath ctx.cwd/.spur/run', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-inspect-'));
            const runDir = join(dir, '.spur', 'run');
            await mkdir(runDir, { recursive: true });
            await writeFile(join(runDir, 'r9.md'), 'pw=hunter2');
            await writeFile(join(runDir, 'r9.state.json'), '{"status":"done"}');

            const svc = new WorkflowAppService(makeCtx(dir));
            const outcome = svc.inspectRunRecord('r9');
            expect(outcome.status).toBe('record');
            if (outcome.status !== 'record') throw new Error('expected a record outcome');
            expect(outcome.markdown).toBe('pw=hunter2');
            expect(outcome.state).toMatchObject({ status: 'done' });
            await rm(dir, { recursive: true, force: true });
        });
    });

    describe('continue — run-record identity on resume (E7 / task 0926 AC1)', () => {
        // A workflow that records an external side effect (counter append), then
        // PAUSES at the gate, then finishes on resume.
        const RECORD_RESUME_YAML = `name: resume-record-flow
kind: state-machine
initialState: start
states:
  - id: start
    onEnter:
      - kind: shell
        options:
          command: 'echo "tick" >> counter.txt'
  - id: gate
    pause: true
  - id: done
transitions:
  - from: start
    to: gate
    guard: { kind: always }
  - from: gate
    to: done
    guard: { kind: always }
terminalStates:
  - done
`;

        test('resume keeps the run id, appends only new sections, settles state from the trace, and never repeats the recorded effect', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-record-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            const wfPath = join(wfDir, 'record.yaml');
            await writeFile(wfPath, RECORD_RESUME_YAML);
            const bus = new EventBus<WorkflowObservabilityEventMap>();
            const svc = new WorkflowAppService({ ...makeCtx(dir), observabilityBus: () => bus });
            const runDir = join(dir, '.spur', 'memory', 'runs');
            const counter = join(dir, 'counter.txt');
            const readCounter = async (): Promise<string[]> => {
                const text = await readFile(counter, 'utf8');
                return text.trim().split('\n');
            };

            // First run: records the side effect once, then pauses.
            const firstSink = new WorkflowRunLogSink({ bus, dir: runDir, runId: 'rec1' });
            const first = await svc.run(wfPath, { runId: 'rec1' });
            expect(first.status).toBe('paused');
            firstSink.close();

            const mdPath = join(runDir, 'rec1.md');
            const mdAfterRun = await readFile(mdPath, 'utf8');
            const stateAfterRun = JSON.parse(await readFile(join(runDir, 'rec1.state.json'), 'utf8')) as Record<
                string,
                unknown
            >;
            expect(stateAfterRun).toMatchObject({ runId: 'rec1', status: 'paused' });
            expect(await readCounter()).toEqual(['tick']);

            // Supported resume path: a NEW sink on the same bus, same run id (the
            // `workflow continue` wiring).
            const resumeSink = new WorkflowRunLogSink({ bus, dir: runDir, runId: 'rec1' });
            const resumed = await svc.continuePaused('rec1');
            expect(resumed.status).toBe('done');
            resumeSink.close();

            // Append-only record: every original byte intact, new sections after.
            const mdAfterResume = await readFile(mdPath, 'utf8');
            expect(mdAfterResume.startsWith(mdAfterRun)).toBe(true);
            expect(mdAfterResume.length).toBeGreaterThan(mdAfterRun.length);
            // Record recovery does not repeat the prior external effect.
            expect(await readCounter()).toEqual(['tick']);
            // State agrees with the DB trace and keeps the original identity.
            const stateAfterResume = JSON.parse(await readFile(join(runDir, 'rec1.state.json'), 'utf8')) as Record<
                string,
                unknown
            >;
            expect(stateAfterResume).toMatchObject({
                schemaVersion: 1,
                runId: 'rec1',
                workflowName: 'resume-record-flow',
                status: 'done',
            });
            expect(stateAfterResume.startedAt).toBe(stateAfterRun.startedAt);
            const before = { trace: await svc.trace('rec1'), record: readWorkflowRunRecord(runDir, 'rec1') };
            await mkdir(join(dir, '.spur/run'), { recursive: true });
            await writeFile(join(dir, '.spur/run/rec1-status.txt'), 'done');
            for (let i = 0; i < 2; i++) {
                await rm(join(dir, '.spur/run'), { recursive: true, force: true });
                expect({ trace: await svc.trace('rec1'), record: readWorkflowRunRecord(runDir, 'rec1') }).toEqual(
                    before,
                );
                expect(await readCounter()).toEqual(['tick']);
            }
            await rm(dir, { recursive: true, force: true });
        });
    });

    describe('cancel (single-run finalization by id)', () => {
        async function seedRun(
            db: Awaited<ReturnType<ReturnType<typeof makeCtx>['getDb']>>,
            id: string,
            status: string,
            startedAtIso: string,
        ) {
            await db.run(
                `INSERT INTO runs (id, workflow_name, mode, status, started_at, metadata_json, created_at, updated_at)
                 VALUES (?, 'task-pipeline', 'state-machine', ?, ?, '{}', 0, 0)`,
                id,
                status,
                startedAtIso,
            );
        }

        test('finalizes a non-terminal run as failed (no pid recorded → not killed)', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            await seedRun(db, 'run_live', 'running', new Date().toISOString());

            const result = await new WorkflowAppService(ctx).cancel('run_live');

            expect(result).toEqual({ runId: 'run_live', finalized: true, status: 'failed', killed: false });
            const row = await db.queryFirst<{ status: string }>('SELECT status FROM runs WHERE id = ?', 'run_live');
            expect(row?.status).toBe('failed');
        });

        test('a terminal run is a no-op (idempotent, not re-transitioned, not killed)', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            await seedRun(db, 'run_done', 'done', new Date().toISOString());

            const result = await new WorkflowAppService(ctx).cancel('run_done');

            expect(result.finalized).toBe(false);
            expect(result.status).toBe('done');
            expect(result.killed).toBe(false);
            const row = await db.queryFirst<{ status: string }>('SELECT status FROM runs WHERE id = ?', 'run_done');
            expect(row?.status).toBe('done'); // unchanged
        });

        test('a missing run reports not_found', async () => {
            const ctx = makeCtx();

            const result = await new WorkflowAppService(ctx).cancel('no_such_run');

            expect(result).toEqual({ runId: 'no_such_run', finalized: false, status: 'not_found', killed: false });
        });

        test('SIGTERMs a recorded live pid via the single-process fallback, then finalizes', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            await seedRun(db, 'run_async', 'running', new Date().toISOString());
            // A plain Bun.spawn child is NOT a process-group leader, so the group
            // kill (`kill(-pid)`) fails and signalSubprocess falls back to the
            // single-process `kill(pid)`. (The group path is covered by the
            // detached-leader test below and the CLI end-to-end async-cancel test.)
            const child = Bun.spawn({ cmd: ['sleep', '30'], stdio: ['ignore', 'ignore', 'ignore'] });
            await new RunDao(db).setPid('run_async', child.pid);

            const result = await new WorkflowAppService(ctx).cancel('run_async');

            expect(result.killed).toBe(true);
            expect(result.finalized).toBe(true);
            // The SIGTERM was delivered: the child exits within a moment.
            const exitCode = await child.exited;
            expect(exitCode).not.toBe(0); // terminated by signal, not a clean 0
        });

        test('SIGTERMs the whole process group when the recorded pid is a group leader', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            await seedRun(db, 'run_group', 'running', new Date().toISOString());
            // A detached child (child_process.spawn detached:true → setsid) is its
            // own group leader, and the grandchild it spawns joins that group —
            // mirroring the async worker + its agent.run grandchild. The leader holds
            // the group open via a backgrounded `sleep` it waits on. signalSubprocess
            // hits `kill(-pid)` first and must reap the entire group, not just the
            // leader. (Bun.spawn does NOT create a new group, so node spawn is used.)
            const leader = spawn('sh', ['-c', 'sleep 30 & wait'], { stdio: 'ignore', detached: true });
            leader.unref();
            const leaderPid = leader.pid;
            expect(leaderPid).toBeDefined();
            if (leaderPid === undefined) return;
            await new RunDao(db).setPid('run_group', leaderPid);

            const result = await new WorkflowAppService(ctx).cancel('run_group');

            expect(result.killed).toBe(true);
            expect(result.finalized).toBe(true);
            // The whole group is gone — probing it throws ESRCH (the grandchild
            // `sleep`, not just the leader, was reaped by the group signal).
            let groupGone = false;
            for (let i = 0; i < 80 && !groupGone; i++) {
                try {
                    process.kill(-leaderPid, 0);
                    await Bun.sleep(25);
                } catch {
                    groupGone = true;
                }
            }
            expect(groupGone).toBe(true);
        });

        test('an already-dead recorded pid is tolerated (ESRCH), run still finalizes', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            await seedRun(db, 'run_dead', 'running', new Date().toISOString());
            // Spawn a child that exits immediately, wait for it, then record its pid.
            const child = Bun.spawn({ cmd: ['true'], stdio: ['ignore', 'ignore', 'ignore'] });
            await child.exited;
            await new RunDao(db).setPid('run_dead', child.pid);

            const result = await new WorkflowAppService(ctx).cancel('run_dead');

            expect(result.killed).toBe(false); // ESRCH — process already gone
            expect(result.finalized).toBe(true);
            expect(result.status).toBe('failed');
        });

        // Task 1048 AC1: paused and interrupted runs are cancellation targets too.
        test.each(['paused', 'interrupted'])('finalizes a %s run as failed/cancelled (task 1048)', async (status) => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            await seedRun(db, `run_${status}`, status, new Date().toISOString());

            const result = await new WorkflowAppService(ctx).cancel(`run_${status}`);

            expect(result).toEqual({ runId: `run_${status}`, finalized: true, status: 'failed', killed: false });
            const row = await db.queryFirst<{
                status: string;
                terminal_reason: string | null;
                completed_at: string | null;
            }>('SELECT status, terminal_reason, completed_at FROM runs WHERE id = ?', `run_${status}`);
            expect(row?.status).toBe('failed');
            expect(row?.terminal_reason).toBe('cancelled');
            expect(row?.completed_at).not.toBeNull();
        });

        // Task 1048 AC2: a terminal run is never signalled, even with a recorded pid.
        test('a terminal run with a recorded pid is not signalled (task 1048)', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            await seedRun(db, 'run_done_pid', 'done', new Date().toISOString());
            const child = Bun.spawn({ cmd: ['sleep', '30'], stdio: ['ignore', 'ignore', 'ignore'] });
            await new RunDao(db).setPid('run_done_pid', child.pid);

            const result = await new WorkflowAppService(ctx).cancel('run_done_pid');

            expect(result.finalized).toBe(false);
            expect(result.status).toBe('done');
            expect(result.killed).toBe(false);
            let alive = true; // the untouched worker keeps running — clean up below
            try {
                process.kill(child.pid, 0);
            } catch {
                alive = false;
            }
            expect(alive).toBe(true);
            child.kill();
        });
    });
});

describe('agent.output config bounds flow to the consolidated run-log sink (task 0426 R7)', () => {
    test('resolveOutputLogConfig reads max-bytes/max-lines from .spur/config.yaml agent.output', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-wf-output-config-'));
        // .spur/config.yaml → AgentOutputConfigSchema → resolveOutputLogConfig → WorkflowRunLogConfig.
        await mkdir(join(dir, '.spur'), { recursive: true });
        await writeFile(
            join(dir, '.spur', 'config.yaml'),
            `version: "1"\nname: config-bound\nagent:\n  output:\n    max-bytes: 2048\n    max-lines: 1\n`,
        );

        const config: SpurConfig = spurConfigSchema.parse({
            version: '1',
            name: 'config-bound',
            agent: { output: { 'max-bytes': 2048, 'max-lines': 1 } },
        });

        const logConfig = resolveOutputLogConfig(config);
        expect(logConfig.maxBytes).toBe(2048);
        expect(logConfig.maxLines).toBe(1);
    });

    test('resolveOutputLogConfig degrades to defaults when agent.output is absent', () => {
        const config: SpurConfig = spurConfigSchema.parse({ version: '1', name: 'config-bound' });
        const logConfig = resolveOutputLogConfig(config);
        expect(logConfig.maxBytes).toBeUndefined();
        expect(logConfig.maxLines).toBeUndefined();
    });

    test('resolveOutputLogConfig degrades to defaults when config is null (load failed)', () => {
        const logConfig = resolveOutputLogConfig(null);
        expect(logConfig.maxBytes).toBeUndefined();
        expect(logConfig.maxLines).toBeUndefined();
    });
});

describe('workflows.logRetentionDays config flows to clean (task 0429)', () => {
    test('resolveWorkflowLogRetentionDays reads workflows.logRetentionDays from the threaded config', () => {
        const config: SpurConfig = spurConfigSchema.parse({
            version: '1',
            workflows: { logRetentionDays: 7 },
        });
        expect(resolveWorkflowLogRetentionDays(config)).toBe(7);
    });

    test('resolveWorkflowLogRetentionDays degrades to the 30-day default when unset', () => {
        const config: SpurConfig = spurConfigSchema.parse({ version: '1', name: 'config-bound' });
        expect(resolveWorkflowLogRetentionDays(config)).toBe(30);
    });

    test('resolveWorkflowLogRetentionDays degrades to the 30-day default when config is null (load failed)', () => {
        expect(resolveWorkflowLogRetentionDays(null)).toBe(30);
    });
});

// ── 0533 / D4: workflow YAML extensions (actions/guards) ─────────────────────

/** Write a workflow YAML + an extension module into a temp project dir. */
async function seedExtensionProject(opts: {
    name: string;
    extensions?: { actions?: string[]; guards?: string[] };
    extModules?: Record<string, string>;
}): Promise<{ dir: string; wfPath: string }> {
    const dir = await mkdtemp(join(tmpdir(), 'spur-wf-ext-'));
    const extsDir = join(dir, 'exts');
    await mkdir(extsDir, { recursive: true });
    const lines = [`name: ${opts.name}`, 'kind: state-machine', 'initialState: start'];
    if (opts.extensions !== undefined) {
        lines.push('extensions:');
        if (opts.extensions.actions !== undefined) {
            lines.push('  actions:');
            for (const p of opts.extensions.actions) lines.push(`    - ${p}`);
        }
        if (opts.extensions.guards !== undefined) {
            lines.push('  guards:');
            for (const p of opts.extensions.guards) lines.push(`    - ${p}`);
        }
    }
    lines.push('states:', '  - id: start');
    // Only reference the extension action when the workflow declares one; a
    // guard-only workflow must not require the action module (R2).
    if (opts.extensions?.actions !== undefined) {
        lines.push('    onEnter:', '      - kind: audit-log', '        options:', '          marker: marker.txt');
    }
    lines.push(
        '  - id: done',
        'transitions:',
        '  - from: start',
        '    to: done',
        // Only reference the extension guard when the workflow declares one; a
        // action-only workflow must not require the guard module (R1).
        ...(opts.extensions?.guards !== undefined ? ['    guard: { kind: feature-flag }'] : []),
        'terminalStates:',
        '  - done',
    );
    const wfPath = join(dir, 'flow.yaml');
    await writeFile(wfPath, lines.join('\n'));
    for (const [rel, source] of Object.entries(opts.extModules ?? {})) {
        await writeFile(join(extsDir, rel), source);
    }
    return { dir, wfPath };
}

const AUDIT_EXT = `
export default {
    name: 'audit-ext',
    actions: [
        {
            kind: 'audit-log',
            async execute(options, context) {
                const { writeFileSync, mkdirSync } = await import('node:fs');
                const { join } = await import('node:path');
                const base = context.workdir ?? process.cwd();
                mkdirSync(base, { recursive: true });
                writeFileSync(join(base, String(options.marker ?? 'marker.txt')), 'ran', 'utf8');
                return { ok: true };
            },
        },
    ],
};
`;

const FLAG_EXT = `
export default {
    name: 'flag-ext',
    guards: [
        {
            kind: 'feature-flag',
            async evaluate() {
                return true;
            },
        },
    ],
};
`;

describe('WorkflowAppService — workflow YAML extensions (0533 / D4)', () => {
    test('R1: a listed action module is registered for the same file', async () => {
        const { dir, wfPath } = await seedExtensionProject({
            name: 'ext-action',
            extensions: { actions: ['./exts/audit.ts'] },
            extModules: { 'audit.ts': AUDIT_EXT },
        });
        try {
            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.run(wfPath, { runId: 'ext-a1' });
            expect(result.status).toBe('done');
            const marker = await readFile(join(dir, 'marker.txt'), 'utf8').catch(() => '');
            expect(marker).toBe('ran');
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('R2: a listed guard module is registered and evaluated', async () => {
        const { dir, wfPath } = await seedExtensionProject({
            name: 'ext-guard',
            extensions: { guards: ['./exts/flag.ts'] },
            extModules: { 'flag.ts': FLAG_EXT },
        });
        try {
            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.run(wfPath, { runId: 'ext-g1' });
            // Guard feature-flag evaluates true → transition taken → done.
            expect(result.status).toBe('done');
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('R3: validate fails closed on a missing extension module', async () => {
        const { dir, wfPath } = await seedExtensionProject({
            name: 'ext-missing',
            extensions: { actions: ['./exts/nope.ts'] },
        });
        try {
            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.validate(wfPath);
            expect(result.valid).toBe(false);
            if (!result.valid) {
                expect(result.errors.join('\n')).toMatch(/nope\.ts/);
            }
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('R3: run fails closed on a module without the declared capability', async () => {
        const { dir, wfPath } = await seedExtensionProject({
            name: 'ext-misshape',
            extensions: { actions: ['./exts/bad.ts'] },
            extModules: { 'bad.ts': 'export default { name: "bad-ext" };\n' },
        });
        try {
            const svc = new WorkflowAppService(makeCtx(dir));
            await expect(svc.run(wfPath, { runId: 'ext-b1' })).rejects.toThrow(/actions\[\]/);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('R4: dry-run uses the same loaded host (guard registered + evaluated)', async () => {
        const { dir, wfPath } = await seedExtensionProject({
            name: 'ext-dry',
            extensions: { guards: ['./exts/flag.ts'] },
            extModules: { 'flag.ts': FLAG_EXT },
        });
        try {
            const svc = new WorkflowAppService(makeCtx(dir));
            const result = await svc.run(wfPath, { runId: 'ext-d1', dryRun: true });
            // Guards evaluate even under dry-run; a missing guard would fail here.
            expect(result.status).toBe('done');
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('R4: absolute paths are rejected with no import', async () => {
        const { dir, wfPath } = await seedExtensionProject({
            name: 'ext-abs',
            extensions: { actions: ['/etc/passwd'] },
        });
        try {
            const svc = new WorkflowAppService(makeCtx(dir));
            const validated = await svc.validate(wfPath);
            expect(validated.valid).toBe(false);
            if (!validated.valid) {
                expect(validated.errors.join('\n')).toMatch(/relative|absolute/i);
            }
            await expect(svc.run(wfPath, { runId: 'ext-ab1' })).rejects.toThrow(/relative|absolute/i);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('R4: ".." traversal is rejected with no import', async () => {
        const { dir, wfPath } = await seedExtensionProject({
            name: 'ext-dotdot',
            extensions: { actions: ['./../escape.ts'] },
        });
        try {
            const svc = new WorkflowAppService(makeCtx(dir));
            const validated = await svc.validate(wfPath);
            expect(validated.valid).toBe(false);
            if (!validated.valid) {
                expect(validated.errors.join('\n')).toMatch(/traversal|\.\./);
            }
            await expect(svc.run(wfPath, { runId: 'ext-d1' })).rejects.toThrow(/traversal|\.\./);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});

describe('WorkflowAppService — continue loads workflow YAML extensions (0533 / D4)', () => {
    test('R4: continue re-registers extension guards from the workflow file', async () => {
        // A pausing workflow whose resume transition is gated by an extension
        // guard. If continue did not load extensions, the resume would fail with
        // an unknown-guard error instead of taking the transition.
        const dir = await mkdtemp(join(tmpdir(), 'spur-wf-ext-cont-'));
        const wfDir = join(dir, '.spur', 'workflows');
        const extsDir = join(wfDir, 'exts');
        await mkdir(extsDir, { recursive: true });
        const wfPath = join(wfDir, 'ext-pauser.yaml');
        await writeFile(
            wfPath,
            [
                'name: ext-pauser',
                'kind: state-machine',
                'initialState: start',
                'extensions:',
                '  guards:',
                '    - ./exts/flag.ts',
                'states:',
                '  - id: start',
                '  - id: gate',
                '    pause: true',
                '  - id: done',
                'transitions:',
                '  - from: start',
                '    to: gate',
                '    guard: { kind: always }',
                '  - from: gate',
                '    to: done',
                '    guard: { kind: feature-flag }',
                'terminalStates:',
                '  - done',
            ].join('\n'),
        );
        await writeFile(join(extsDir, 'flag.ts'), FLAG_EXT);
        try {
            const svc = new WorkflowAppService(makeCtx(dir));
            const paused = await svc.run(wfPath, { runId: 'ext-p1' });
            expect(paused.status).toBe('paused');

            const resumed = await svc.continuePaused('ext-p1');
            expect(resumed.status).toBe('done');
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});

describe('definitionDigest merge on run creation (task 0603)', () => {
    test('run merges definitionDigest into runs.metadata_json without clobbering dryRun or failureReason', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-wf-digest-'));
        const wfPath = join(dir, 'test-digest.yaml');
        await writeFile(
            wfPath,
            [
                'kind: state-machine',
                'name: digest-wf',
                'initialState: start',
                'states:',
                '  - id: start',
                '  - id: done',
                'transitions:',
                '  - from: start',
                '    to: done',
                'terminalStates:',
                '  - done',
            ].join('\n'),
        );
        try {
            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            const res = await svc.run(wfPath, { runId: 'run-digest-1', dryRun: true });
            expect(res.status).toBe('done');

            const db = await ctx.getDb();
            const row = await new RunDao(db).traceRowById('run-digest-1');
            expect(row).toBeDefined();
            const meta = JSON.parse(row?.metadata_json ?? '{}');
            expect(meta.dryRun).toBe(true);
            expect(meta.definitionDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
            // 0768 R1: the same creation merge also stamps the version identity.
            expect(meta.workflowVersion).toBeNull();
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});

describe('workflow run identity (0768 R1)', () => {
    const VERSIONED_WORKFLOW_YAML = [
        'name: identity-wf',
        'version: "3.1.4"',
        'kind: state-machine',
        'initialState: start',
        'states:',
        '  - id: start',
        '  - id: done',
        'transitions:',
        '  - from: start',
        '    to: done',
        'terminalStates:',
        '  - done',
    ].join('\n');

    test('run creation stamps the version literal for a versioned definition', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-wf-identity-'));
        const wfPath = join(dir, 'identity.yaml');
        await writeFile(wfPath, VERSIONED_WORKFLOW_YAML);
        try {
            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            const res = await svc.run(wfPath, { runId: 'run-identity-1', dryRun: true });
            expect(res.status).toBe('done');

            const db = await ctx.getDb();
            const meta = JSON.parse((await new RunDao(db).traceRowById('run-identity-1'))?.metadata_json ?? '{}');
            expect(meta.workflowVersion).toBe('3.1.4');
            expect(meta.definitionDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('run result and trace entry surface the run identity', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-wf-identity-'));
        const wfPath = join(dir, 'identity.yaml');
        await writeFile(wfPath, VERSIONED_WORKFLOW_YAML);
        try {
            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            const res = await svc.run(wfPath, { runId: 'run-identity-2', dryRun: true });
            expect(res.status).toBe('done');
            expect(res.definitionDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
            expect(res.version).toBe('3.1.4');

            const trace = await svc.trace('run-identity-2');
            expect<unknown>(trace.run.definitionDigest).toBe(res.definitionDigest);
            expect<unknown>(trace.run.version).toBe('3.1.4');
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('a failed identity merge fails run creation before any action executes', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-wf-identity-'));
        const wfPath = join(dir, 'identity.yaml');
        await writeFile(wfPath, VERSIONED_WORKFLOW_YAML);
        try {
            const ctx = makeCtx(dir);
            const realDb = await ctx.getDb();
            const svc = new WorkflowAppService({
                ...ctx,
                getDb: async () =>
                    new Proxy(realDb as object, {
                        get(target, prop, receiver) {
                            if (prop === 'run') {
                                return async (sql: string, ...params: unknown[]) => {
                                    if (sql.includes('json_set') && sql.includes('$.definitionDigest')) {
                                        throw new Error('simulated identity merge failure');
                                    }
                                    return (target as { run: (s: string, ...p: unknown[]) => Promise<void> }).run(
                                        sql,
                                        ...params,
                                    );
                                };
                            }
                            return Reflect.get(target, prop, receiver);
                        },
                    }) as typeof realDb,
            });
            await expect(svc.run(wfPath, { runId: 'run-identity-3' })).rejects.toThrow(
                'simulated identity merge failure',
            );
            // The run never started: no identity, no done status, no transitions.
            const row = await new RunDao(realDb).traceRowById('run-identity-3');
            const meta = JSON.parse(row?.metadata_json ?? '{}');
            expect(meta.definitionDigest).toBeUndefined();
            expect(meta.workflowVersion).toBeUndefined();
            expect(['done', 'failed', 'paused']).not.toContain(row?.status);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('legacy pre-0768 rows (no workflowVersion key, no digest) keep the null-skip on resume', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-wf-identity-'));
        const wfDir = join(dir, '.spur', 'workflows');
        await mkdir(wfDir, { recursive: true });
        await writeFile(join(wfDir, 'pauser.yaml'), PAUSING_YAML);
        try {
            // One ctx for service and direct db access: makeCtx memoizes a per-call
            // in-memory db, so a second call would UPDATE a different empty database.
            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            const runResult = await svc.run(join(wfDir, 'pauser.yaml'), { runId: 'legacy-1' });
            expect(runResult.status).toBe('paused');

            // Rewrite the row as a pre-0768 row: NO workflowVersion key, NO digest.
            const db = await ctx.getDb();
            await db.run(
                "UPDATE runs SET metadata_json = json_remove(json_remove(metadata_json, '$.workflowVersion'), '$.definitionDigest') WHERE id = ?",
                'legacy-1',
            );

            const resumed = await svc.continuePaused('legacy-1');
            expect(resumed.status).toBe('done');
            // Legacy rows surface an absent version and a null digest.
            expect(resumed.version).toBeUndefined();
            expect(resumed.definitionDigest).toBeNull();
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('a post-0768 row with an absent digest is refused on resume', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-wf-identity-'));
        const wfDir = join(dir, '.spur', 'workflows');
        await mkdir(wfDir, { recursive: true });
        await writeFile(join(wfDir, 'pauser.yaml'), PAUSING_YAML);
        try {
            // One ctx for service and direct db access (see the legacy-row test above).
            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            const runResult = await svc.run(join(wfDir, 'pauser.yaml'), { runId: 'nostamp-1' });
            expect(runResult.status).toBe('paused');

            // Post-0768 row (workflowVersion key present) whose digest went missing.
            const db = await ctx.getDb();
            await db.run(
                "UPDATE runs SET metadata_json = json_remove(metadata_json, '$.definitionDigest') WHERE id = ?",
                'nostamp-1',
            );

            await expect(svc.continuePaused('nostamp-1')).rejects.toThrow(/no recorded definition digest/);
            // The run stays paused: the refusal did not mutate it.
            expect((await svc.latestPausedRun())?.runId).toBe('nostamp-1');
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('digest drift on a post-0768 paused run still denies resume (refusal path)', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-wf-identity-'));
        const wfDir = join(dir, '.spur', 'workflows');
        await mkdir(wfDir, { recursive: true });
        const wfPath = join(wfDir, 'pauser.yaml');
        await writeFile(wfPath, PAUSING_YAML);
        try {
            const noCtx = {
                ...makeCtx(dir),
                hitlResponder: () => ({ respond: async () => ({ value: 'no' }) }),
            };
            const svc = new WorkflowAppService(noCtx);
            const runResult = await svc.run(wfPath, { runId: 'drift-1' });
            expect(runResult.status).toBe('paused');

            // Edit the definition after launch: the digest no longer matches.
            await writeFile(wfPath, `${PAUSING_YAML}description: edited after launch\n`);

            await expect(svc.continuePaused('drift-1')).rejects.toThrow(/drift detected/);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});

describe('workflow resume identity and checkpoint freshness (0784)', () => {
    /** A pausing workflow whose SECOND pause would catch an impostor definition. */
    const PAUSING_TWICE_YAML = `name: pauser-svc
kind: state-machine
initialState: start
states:
  - id: start
  - id: gate
    pause: true
  - id: gate2
    pause: true
  - id: done
transitions:
  - from: start
    to: gate
    guard: { kind: always }
  - from: gate
    to: gate2
    guard: { kind: always }
  - from: gate2
    to: done
    guard: { kind: always }
terminalStates:
  - done
`;

    /** Canonical terminal checkpoint frontmatter builder (0711 schema). */
    function checkpointYaml(overrides: Record<string, string>, artifacts: string[] = []): string {
        const fields: Record<string, string> = {
            schema_version: '1',
            session_id: '2026-01-01-ck1',
            workflow: 'pauser-svc',
            run_id: 'ck-1',
            task_wbs: '0784',
            feature_id: '',
            phase: 'gate',
            status: 'running',
            last_gate: '',
            source_commit: '',
            digest: '',
            generated_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
            next_action: 'resume',
            ...overrides,
        };
        const lines = Object.entries(fields).map(([k, v]) => `${k}: "${v}"`);
        return `---\n${lines.join('\n')}\nartifacts:\n${artifacts
            .map((a) => `  - ${a}`)
            .join('\n')}\n---\n\n## Session Notes\n`;
    }

    test('R1: resume replays the recorded arbitrary-filename source from another ambient cwd (impostor ignored)', async () => {
        const dirA = await mkdtemp(join(tmpdir(), 'spur-wf-0784a-'));
        const dirB = await mkdtemp(join(tmpdir(), 'spur-wf-0784b-'));
        const wfDirA = join(dirA, '.spur', 'workflows');
        await mkdir(wfDirA, { recursive: true });
        const arbitrary = join(wfDirA, 'weird-name-0784.yaml');
        await writeFile(arbitrary, PAUSING_YAML);
        // Impostor: same workflow NAME, an extra pause, in dirB's project search path.
        const wfDirB = join(dirB, '.spur', 'workflows');
        await mkdir(wfDirB, { recursive: true });
        await writeFile(join(wfDirB, 'pauser-svc.yaml'), PAUSING_TWICE_YAML);
        try {
            const ctx = makeCtx(dirA);
            const svc = new WorkflowAppService(ctx);
            const runResult = await svc.run(arbitrary, { runId: 'pin-1' });
            expect(runResult.status).toBe('paused');

            const meta = JSON.parse((await new RunDao(await ctx.getDb()).traceRowById('pin-1'))?.metadata_json ?? '{}');
            expect(meta.definitionSource).toEqual({ path: arbitrary, layer: 'project', workdir: dirA });

            // Resume with ambient cwd = dirB (shared db): the name-based impostor
            // would pause at gate2 — replaying the recorded source reaches done.
            const svcB = new WorkflowAppService({ ...ctx, cwd: dirB });
            const resumed = await svcB.continuePaused('pin-1');
            expect(resumed.status).toBe('done');
        } finally {
            await rm(dirA, { recursive: true, force: true });
            await rm(dirB, { recursive: true, force: true });
        }
    });

    test('R1: a deleted recorded source refuses resume instead of resolving a same-named replacement', async () => {
        const dirA = await mkdtemp(join(tmpdir(), 'spur-wf-0784a-'));
        const dirB = await mkdtemp(join(tmpdir(), 'spur-wf-0784b-'));
        const wfDirA = join(dirA, '.spur', 'workflows');
        await mkdir(wfDirA, { recursive: true });
        const arbitrary = join(wfDirA, 'weird-name-0784.yaml');
        await writeFile(arbitrary, PAUSING_YAML);
        // Same-named impostor present in the ambient cwd — must NOT be used.
        const wfDirB = join(dirB, '.spur', 'workflows');
        await mkdir(wfDirB, { recursive: true });
        await writeFile(join(wfDirB, 'pauser-svc.yaml'), PAUSING_TWICE_YAML);
        try {
            const ctx = makeCtx(dirA);
            const svc = new WorkflowAppService(ctx);
            await svc.run(arbitrary, { runId: 'pin-2' });
            await rm(arbitrary);

            const svcB = new WorkflowAppService({ ...ctx, cwd: dirB });
            await expect(svcB.continuePaused('pin-2')).rejects.toThrow(/recorded launch source .* no longer exists/);
        } finally {
            await rm(dirA, { recursive: true, force: true });
            await rm(dirB, { recursive: true, force: true });
        }
    });

    test('R1: launch records definitionSource and resume leaves identity untouched', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-wf-0784-id-'));
        const wfDir = join(dir, '.spur', 'workflows');
        await mkdir(wfDir, { recursive: true });
        const wfPath = join(wfDir, 'pauser.yaml');
        await writeFile(wfPath, PAUSING_YAML);
        try {
            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            await svc.run(wfPath, { runId: 'pin-3' });
            const dao = new RunDao(await ctx.getDb());
            const before = JSON.parse((await dao.traceRowById('pin-3'))?.metadata_json ?? '{}');
            expect(before.definitionSource).toEqual({ path: wfPath, layer: 'project', workdir: dir });
            expect(before.definitionDigest).toMatch(/^sha256:/);

            await svc.continuePaused('pin-3');
            const after = JSON.parse((await dao.traceRowById('pin-3'))?.metadata_json ?? '{}');
            // The resume ATTACHED the persisted row: identity stayed exactly as launched.
            expect(after.definitionDigest).toBe(before.definitionDigest);
            expect(after.definitionSource).toEqual(before.definitionSource);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('R2: legacy name-only rows (no launch source) resume by name with a degraded-identity warning', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-wf-0784-legacy-'));
        const wfDir = join(dir, '.spur', 'workflows');
        await mkdir(wfDir, { recursive: true });
        await writeFile(join(wfDir, 'pauser.yaml'), PAUSING_YAML);
        try {
            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            await svc.run(join(wfDir, 'pauser.yaml'), { runId: 'legacy-pin-1' });

            // Rewrite as a pre-0784/pre-0768 row: no definitionSource, no identity.
            const db = await ctx.getDb();
            await db.run(
                "UPDATE runs SET metadata_json = json_remove(json_remove(json_remove(metadata_json, '$.definitionSource'), '$.definitionDigest'), '$.workflowVersion') WHERE id = ?",
                'legacy-pin-1',
            );

            const resumed = await svc.continuePaused('legacy-pin-1');
            expect(resumed.status).toBe('done');
            const warnings = (resumed as unknown as { warnings?: string[] }).warnings ?? [];
            expect(warnings.some((w) => /resumed by workflow name/.test(w))).toBe(true);
            // The attach must NOT have stamped identity onto the legacy row.
            const meta = JSON.parse((await new RunDao(db).traceRowById('legacy-pin-1'))?.metadata_json ?? '{}');
            expect(meta.definitionDigest).toBeUndefined();
            expect(meta.definitionSource).toBeUndefined();
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('R2: malformed definitionSource metadata refuses resume (never legacy fallback)', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-wf-0784-bad-'));
        const wfDir = join(dir, '.spur', 'workflows');
        await mkdir(wfDir, { recursive: true });
        await writeFile(join(wfDir, 'pauser.yaml'), PAUSING_YAML);
        try {
            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            await svc.run(join(wfDir, 'pauser.yaml'), { runId: 'badpin-1' });
            const db = await ctx.getDb();
            await db.run(
                "UPDATE runs SET metadata_json = json_set(metadata_json, '$.definitionSource', json_quote('bogus')) WHERE id = ?",
                'badpin-1',
            );

            await expect(svc.continuePaused('badpin-1')).rejects.toThrow(/definitionSource metadata is malformed/);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('R2: consented drift records resume identity + warns; launch digest echo unchanged', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-wf-0784-drift-'));
        const wfDir = join(dir, '.spur', 'workflows');
        await mkdir(wfDir, { recursive: true });
        const wfPath = join(wfDir, 'pauser.yaml');
        await writeFile(wfPath, PAUSING_YAML);
        try {
            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            await svc.run(wfPath, { runId: 'drift-pin-1' });
            await writeFile(wfPath, `${PAUSING_YAML}description: edited after launch\n`);

            const resumed = await svc.continuePaused('drift-pin-1'); // hitlResponder defaults to yes
            expect(resumed.status).toBe('done');
            const db = await ctx.getDb();
            const meta = JSON.parse((await new RunDao(db).traceRowById('drift-pin-1'))?.metadata_json ?? '{}');
            // Launch identity immutable; executed identity recorded alongside.
            expect(meta.definitionDigest).toMatch(/^sha256:/);
            expect(meta.resumeDefinitionDigest).toMatch(/^sha256:/);
            expect(meta.resumeDefinitionDigest).not.toBe(meta.definitionDigest);
            const warnings = (resumed as unknown as { warnings?: string[] }).warnings ?? [];
            expect(warnings.some((w) => /Consented definition drift/.test(w))).toBe(true);
            // The result echoes the LAUNCH digest, not the executed one.
            expect(resumed.definitionDigest).toBe(meta.definitionDigest);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('R2: refused drift records no resume identity', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-wf-0784-drift2-'));
        const wfDir = join(dir, '.spur', 'workflows');
        await mkdir(wfDir, { recursive: true });
        const wfPath = join(wfDir, 'pauser.yaml');
        await writeFile(wfPath, PAUSING_YAML);
        try {
            const noCtx = {
                ...makeCtx(dir),
                hitlResponder: () => ({ respond: async () => ({ value: 'no' }) }),
            };
            const svc = new WorkflowAppService(noCtx);
            await svc.run(wfPath, { runId: 'drift-pin-2' });
            await writeFile(wfPath, `${PAUSING_YAML}description: edited after launch\n`);
            await expect(svc.continuePaused('drift-pin-2')).rejects.toThrow(/drift detected/);
            const meta = JSON.parse(
                (await new RunDao(await noCtx.getDb()).traceRowById('drift-pin-2'))?.metadata_json ?? '{}',
            );
            expect(meta.resumeDefinitionDigest).toBeUndefined();
            expect(meta.resumeWorkflowVersion).toBeUndefined();
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    describe('R3: paused-run checkpoint mapping and workdir-grounded freshness', () => {
        async function seedGitWorkdir(): Promise<{ dir: string; head: string }> {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-0784-git-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            await writeFile(join(wfDir, 'pauser.yaml'), PAUSING_YAML);
            await writeFile(join(dir, 'seed.txt'), 'seed\n');
            execSync('git init -q', { cwd: dir });
            execSync('git add -A', { cwd: dir });
            execSync('git -c user.email=t@t.local -c user.name=t -c commit.gpgsign=false commit -qm init', {
                cwd: dir,
            });
            const head = execSync('git rev-parse HEAD', { cwd: dir, encoding: 'utf8' }).trim();
            return { dir, head };
        }

        async function pauseIn(dir: string, runId: string) {
            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            await svc.run(join(dir, '.spur', 'workflows', 'pauser.yaml'), { runId });
            return { ctx, svc };
        }

        async function writeCheckpoint(dir: string, content: string): Promise<void> {
            const sessionsDir = join(dir, '.spur', 'memory', 'sessions');
            await mkdir(sessionsDir, { recursive: true });
            await writeFile(join(sessionsDir, '2026-01-01-ck1.md'), content);
        }

        test('accepts a fresh checkpoint (matching HEAD, existing workdir-relative artifact) from another ambient cwd', async () => {
            const { dir, head } = await seedGitWorkdir();
            const dirB = await mkdtemp(join(tmpdir(), 'spur-wf-0784-cwd-'));
            await mkdir(join(dir, 'artifacts'), { recursive: true });
            await writeFile(join(dir, 'artifacts', 'plan.md'), 'plan\n');
            try {
                await writeCheckpoint(
                    dir,
                    checkpointYaml({ run_id: 'ck-1', source_commit: head }, ['artifacts/plan.md']),
                );
                const { ctx } = await pauseIn(dir, 'ck-1');
                // Resume with ambient cwd = dirB: artifact + HEAD must resolve under dirA.
                const svcB = new WorkflowAppService({ ...ctx, cwd: dirB });
                const resumed = await svcB.continuePaused('ck-1');
                expect(resumed.status).toBe('done');
            } finally {
                await rm(dir, { recursive: true, force: true });
                await rm(dirB, { recursive: true, force: true });
            }
        });

        test('refuses a stale HEAD (commit drift)', async () => {
            const { dir } = await seedGitWorkdir();
            try {
                await writeCheckpoint(dir, checkpointYaml({ run_id: 'ck-2', source_commit: 'b'.repeat(40) }));
                const { svc } = await pauseIn(dir, 'ck-2');
                await expect(svc.continuePaused('ck-2')).rejects.toThrow(/commit-drift/);
            } finally {
                await rm(dir, { recursive: true, force: true });
            }
        });

        test('refuses a missing workdir-relative artifact', async () => {
            const { dir, head } = await seedGitWorkdir();
            try {
                await writeCheckpoint(
                    dir,
                    checkpointYaml({ run_id: 'ck-3', source_commit: head }, ['artifacts/gone.md']),
                );
                const { svc } = await pauseIn(dir, 'ck-3');
                await expect(svc.continuePaused('ck-3')).rejects.toThrow(/missing-artifact/);
            } finally {
                await rm(dir, { recursive: true, force: true });
            }
        });

        test('refuses terminal, missing, and unknown checkpoint statuses', async () => {
            const { dir } = await seedGitWorkdir();
            try {
                await writeCheckpoint(dir, checkpointYaml({ run_id: 'ck-4', status: 'done' }));
                const { svc } = await pauseIn(dir, 'ck-4');
                await expect(svc.continuePaused('ck-4')).rejects.toThrow(/terminal: status=done/);
            } finally {
                await rm(dir, { recursive: true, force: true });
            }
        });

        test('refuses an unknown checkpoint status (no paused enum leak)', async () => {
            const { dir } = await seedGitWorkdir();
            try {
                await writeCheckpoint(dir, checkpointYaml({ run_id: 'ck-5', status: 'paused' }));
                const { svc } = await pauseIn(dir, 'ck-5');
                await expect(svc.continuePaused('ck-5')).rejects.toThrow(/unknown checkpoint status/);
            } finally {
                await rm(dir, { recursive: true, force: true });
            }
        });

        test('refuses a missing checkpoint status', async () => {
            const { dir } = await seedGitWorkdir();
            try {
                await writeCheckpoint(dir, checkpointYaml({ run_id: 'ck-6', status: '' }));
                const { svc } = await pauseIn(dir, 'ck-6');
                await expect(svc.continuePaused('ck-6')).rejects.toThrow(/status-missing/);
            } finally {
                await rm(dir, { recursive: true, force: true });
            }
        });

        test('refuses when git freshness is required but unavailable (no empty-string fallback)', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'spur-wf-0784-nogit-'));
            const wfDir = join(dir, '.spur', 'workflows');
            await mkdir(wfDir, { recursive: true });
            await writeFile(join(wfDir, 'pauser.yaml'), PAUSING_YAML);
            try {
                await writeCheckpoint(dir, checkpointYaml({ run_id: 'ck-7', source_commit: 'c'.repeat(40) }));
                const { svc } = await pauseIn(dir, 'ck-7');
                await expect(svc.continuePaused('ck-7')).rejects.toThrow(/git rev-parse HEAD/);
            } finally {
                await rm(dir, { recursive: true, force: true });
            }
        });

        test('an engine run with NO associated checkpoint still resumes (engine-only resume stays valid)', async () => {
            const { dir } = await seedGitWorkdir();
            try {
                const { svc } = await pauseIn(dir, 'ck-8');
                const resumed = await svc.continuePaused('ck-8');
                expect(resumed.status).toBe('done');
            } finally {
                await rm(dir, { recursive: true, force: true });
            }
        });
    });

    test('R1: a bundled-layer launch pins the bundled path', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-wf-0784-bnd-'));
        const fakeRoot = await mkdtemp(join(tmpdir(), 'spur-wf-0784-bndroot-'));
        const fakeWfDir = join(fakeRoot, 'workflows');
        await mkdir(fakeWfDir, { recursive: true });
        const bundledPath = join(fakeWfDir, 'pinned-b.yaml');
        await writeFile(bundledPath, PAUSING_YAML.replace('name: pauser-svc', 'name: pauser-b'));
        const spy = spyOn(loaderModule, 'bundledConfigRoot').mockReturnValue(fakeRoot);
        try {
            const ctx = makeCtx(dir);
            const svc = new WorkflowAppService(ctx);
            // Project-relative form: dir has no such file, so the two-tier
            // resolver falls through to the (spied) bundled root.
            const runResult = await svc.run('.spur/workflows/pinned-b.yaml', {
                runId: 'bnd-1',
            });
            expect(runResult.status).toBe('paused');
            const meta = JSON.parse((await new RunDao(await ctx.getDb()).traceRowById('bnd-1'))?.metadata_json ?? '{}');
            expect(meta.definitionSource.layer).toBe('shared');
            expect(meta.definitionSource.path).toBe(bundledPath);
            spy.mockRestore();

            // Resume resolves through the recorded bundled path, not a re-search.
            const resumed = await svc.continuePaused('bnd-1');
            expect(resumed.status).toBe('done');
        } finally {
            spy.mockRestore();
            await rm(dir, { recursive: true, force: true });
            await rm(fakeRoot, { recursive: true, force: true });
        }
    });
});

describe('resolveWorkflowFile — two-tier resolution (task 0648)', () => {
    test('an existing project path wins over the bundled copy', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-wf-resolve-'));
        const projectFile = join(dir, '.spur', 'workflows', 'basic.yaml');
        await mkdir(join(dir, '.spur', 'workflows'), { recursive: true });
        await writeFile(projectFile, 'name: project-copy\nkind: state-machine\n');

        try {
            const resolved = resolveWorkflowFile(dir, '.spur/workflows/basic.yaml');
            expect(resolved.path).toBe(projectFile);
            if (resolved.path !== null) {
                expect(resolved.source).toBe('project');
            }
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('falls back to the bundled tree when the project path is missing', () => {
        const bundledRoot = loaderModule.bundledConfigRoot();
        expect(bundledRoot).not.toBeNull();

        // A project dir with no `.spur/workflows/wrapup-pipeline.yaml` resolves to the bundled copy.
        const resolved = resolveWorkflowFile(
            '/tmp/nonexistent-project-dir-0648',
            '.spur/workflows/wrapup-pipeline.yaml',
        );
        expect(resolved.path).not.toBeNull();
        if (resolved.path !== null) {
            expect(resolved.source).toBe('shared');
            expect(resolved.path).toBe(join(bundledRoot as string, 'workflows', 'wrapup-pipeline.yaml'));
        }
    });

    test('both tiers missing names both probed paths', () => {
        const bundledRoot = loaderModule.bundledConfigRoot();
        expect(bundledRoot).not.toBeNull();

        const cwd = '/tmp/nonexistent-project-dir-0648';
        const resolved = resolveWorkflowFile(cwd, '.spur/workflows/absent-0648.yaml');
        expect(resolved.path).toBeNull();
        if (resolved.path === null) {
            expect(resolved.probed[0]).toBe(join(cwd, '.spur/workflows/absent-0648.yaml'));
            expect(resolved.probed[1]).toBe(join(bundledRoot as string, 'workflows', 'absent-0648.yaml'));
        }
    });

    test('a null bundled root degrades to a not-found result without throwing', () => {
        const spy = spyOn(loaderModule, 'bundledConfigRoot').mockReturnValue(null);
        try {
            const resolved = resolveWorkflowFile(
                '/tmp/nonexistent-project-dir-0648',
                '.spur/workflows/absent-0648.yaml',
            );
            expect(resolved.path).toBeNull();
            if (resolved.path === null) {
                expect(resolved.probed[0]).toContain('.spur/workflows/absent-0648.yaml');
                expect(resolved.probed[1]).toBeNull();
            }
        } finally {
            spy.mockRestore();
        }
    });
});
