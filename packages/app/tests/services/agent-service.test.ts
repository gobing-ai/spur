import { afterAll, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentExecutorConfig, SpurConfig } from '@gobing-ai/spur-config';
import { applyCliMigrations, CoordinationRunDao, RunSessionDao } from '@gobing-ai/spur-domain';
import type { AgentName, AgentRunResult, AuthState } from '@gobing-ai/ts-ai-runner';
import { DoctorRunner, saveAgentSpec, TIER1_PRIORITY } from '@gobing-ai/ts-ai-runner';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { EventBus } from '@gobing-ai/ts-infra';
import {
    _resetAgentServiceShimsForTest,
    type AgentConfig,
    type AgentExecutionEvent,
    type AgentExecutionStartedEvent,
    type AgentRoleDefinition,
    type AgentRunDeps,
    AgentService,
    type AgentServiceOutput,
    RunSessionObserver,
} from '../../src/index';
import { RolePropagatingProcessExecutor } from '../../src/services/agent-service';

// Warn-once shim markers are process-global; bun batches test files per worker
// process, so never inherit another file's marker state.
beforeEach(() => {
    _resetAgentServiceShimsForTest();
});

test('receipt is committed before invoke-exit listeners run, even when a listener fails', async () => {
    const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(db);
    const events = new EventBus<Record<string, (event: unknown) => void>>();
    const observed: Array<Promise<string>> = [];
    events.on('agent.invoke.exit', () => {
        observed.push(new CoordinationRunDao(db).getByRunId('receipt-order').then((row) => row?.status ?? 'missing'));
        throw new Error('notification unavailable');
    });
    const original = RolePropagatingProcessExecutor.prototype.run;
    RolePropagatingProcessExecutor.prototype.run = async (options) => ({
        command: options.command,
        args: options.args ?? [],
        exitCode: 0,
        stdout: '',
        stderr: '',
        durationMs: 1,
    });
    try {
        const svc = new AgentService({ cwd: TEST_CWD, env: {}, output: nullOutput(), events, getDb: async () => db });
        const { deps } = mockDeps();
        expect(
            await svc.run(
                'work',
                { agent: 'pi', json: true, 'run-id': 'receipt-order' },
                {
                    detector: deps.detector,
                    doctorRunner: deps.doctorRunner,
                },
            ),
        ).toBe(0);
        expect(await Promise.all(observed)).toEqual(['exited']);
        expect((await new CoordinationRunDao(db).getByRunId('receipt-order'))?.outcome).toBe('run-exit-only');
    } finally {
        RolePropagatingProcessExecutor.prototype.run = original;
        await db.close();
    }
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function nullOutput(): AgentServiceOutput {
    return { write: () => {}, error: () => {} };
}

function captureOutput(): { output: AgentServiceOutput; lines: string[]; errors: string[] } {
    const lines: string[] = [];
    const errors: string[] = [];
    return {
        lines,
        errors,
        output: {
            write: (msg: string) => lines.push(msg),
            error: (msg: string) => errors.push(msg),
        },
    };
}

function makeRunResult(overrides: Partial<AgentRunResult> = {}): AgentRunResult {
    return {
        exitCode: 0,
        stdout: 'hello from agent',
        stderr: '',
        durationMs: 42,
        ...overrides,
    };
}

function mockDoctorResult(
    overrides: Partial<{
        agent: string;
        installed: boolean;
        authenticated: AuthState;
        usable: boolean;
        tier: 1 | 2;
        version: string | null;
        error: string | null;
        modelStatus: { status: string; detail?: string; checkedAt: string };
    }> = {},
) {
    return {
        agent: overrides.agent ?? 'pi',
        installed: overrides.installed ?? true,
        version: overrides.version !== undefined ? overrides.version : '1.0.0',
        authenticated: overrides.authenticated ?? 'authenticated',
        usable: overrides.usable ?? true,
        tier: (overrides.tier ?? 1) as 1 | 2,
        channels: [],
        error: overrides.error ?? null,
        ...(overrides.modelStatus !== undefined ? { modelStatus: overrides.modelStatus } : {}),
    };
}

interface MockRunner {
    runPromptCommand: ReturnType<typeof mock>;
}

interface MockDetector {
    detectAll: ReturnType<typeof mock>;
    detectOne: ReturnType<typeof mock>;
}

interface MockDoctorRunner {
    runAll?: ReturnType<typeof mock>;
    runOne: ReturnType<typeof mock>;
}

function mockDeps(runResult?: AgentRunResult): {
    deps: AgentRunDeps;
    runner: MockRunner;
    detector: MockDetector;
    doctor: MockDoctorRunner;
} {
    const result = runResult ?? makeRunResult();
    const runner: MockRunner = {
        runPromptCommand: mock(() => Promise.resolve(result)),
    };
    const detector: MockDetector = {
        detectAll: mock(() =>
            Promise.resolve([
                {
                    name: 'pi',
                    installed: true,
                    version: '1.0.0',
                    channels: [],
                    error: null,
                },
            ]),
        ),
        detectOne: mock(() =>
            Promise.resolve({
                name: 'pi',
                installed: true,
                version: '1.0.0',
                channels: [],
                error: null,
            }),
        ),
    };
    const doctor: MockDoctorRunner = {
        runOne: mock(() => Promise.resolve(mockDoctorResult())),
        runAll: mock(() => Promise.resolve([mockDoctorResult({ installed: true, usable: true })])),
    };
    return {
        deps: {
            runner: runner as unknown as AgentRunDeps['runner'],
            detector: detector as unknown as AgentRunDeps['detector'],
            doctorRunner: doctor as unknown as AgentRunDeps['doctorRunner'],
        },
        runner,
        detector,
        doctor,
    };
}

// Helper for slash-command tests that only need a runner + the detector/doctor to resolve the agent
function makeSimpleDeps(_agent: AgentName): { runPromptCommand: ReturnType<typeof mock> } & AgentRunDeps {
    const runResult = makeRunResult();
    const runPromptCommand = mock(() => Promise.resolve(runResult));
    const runner = { runPromptCommand } as unknown as AgentRunDeps['runner'];
    const detector = {
        detectOne: mock(() =>
            Promise.resolve({
                name: _agent,
                installed: true,
                version: '1.0.0',
                channels: [],
                error: null,
            }),
        ),
    } as unknown as AgentRunDeps['detector'];
    const doctorRunner = {
        runOne: mock(() => Promise.resolve(mockDoctorResult())),
    } as unknown as AgentRunDeps['doctorRunner'];
    return { runPromptCommand, runner, detector, doctorRunner };
}

function makeService(env: Record<string, string | undefined> = {}, output = nullOutput(), agentConfig?: AgentConfig) {
    return new AgentService({ cwd: process.cwd(), env, output, agentConfig });
}

// ---------------------------------------------------------------------------
// Tests: AgentService.list
// ---------------------------------------------------------------------------

describe('AgentService.list', () => {
    test('returns exit 0', async () => {
        const svc = makeService();
        const { deps } = mockDeps();
        const exitCode = await svc.list({ json: false }, deps);
        expect(typeof exitCode).toBe('number');
        expect(exitCode).toBe(0);
    });

    test('--json outputs JSON envelope', async () => {
        const { lines, output } = captureOutput();
        const svc = makeService({}, output);
        const { deps } = mockDeps();
        const exitCode = await svc.list({ json: true }, deps);
        expect(exitCode).toBe(0);
        const jsonLine = lines.find((l) => l.includes('"agents"'));
        expect(jsonLine).toBeDefined();
        const parsed = JSON.parse(jsonLine ?? '');
        expect(Array.isArray(parsed.agents)).toBe(true);
    });

    test('plain output has ok/missing prefix lines', async () => {
        const { lines, output } = captureOutput();
        const svc = makeService({}, output);
        const { deps } = mockDeps();
        await svc.list({ json: false }, deps);
        expect(lines.length).toBeGreaterThanOrEqual(1);
        const text = lines[0] ?? '';
        // Each line starts with 'ok' or 'missing'
        expect(text).toMatch(/^(ok|missing)/m);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService.doctor
// ---------------------------------------------------------------------------

describe('AgentService.doctor', () => {
    test('returns exit 0 for all usable agents', async () => {
        const svc = makeService();
        const doctorRunner = {
            runAll: mock(() => Promise.resolve([mockDoctorResult({ installed: true, usable: true })])),
            runOne: mock(() => Promise.resolve(mockDoctorResult({ installed: true, usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const exitCode = await svc.doctor({ json: false }, { doctorRunner });
        expect(exitCode).toBe(0);
    });

    test('--json outputs JSON envelope', async () => {
        const { lines, output } = captureOutput();
        const svc = makeService({}, output);
        const doctorRunner = {
            runAll: mock(() => Promise.resolve([mockDoctorResult({ installed: true, usable: true })])),
            runOne: mock(() => Promise.resolve(mockDoctorResult({ installed: true, usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const exitCode = await svc.doctor({ json: true }, { doctorRunner });
        expect(exitCode).toBe(0);
        const jsonLine = lines.find((l) => l.includes('"agents"'));
        expect(jsonLine).toBeDefined();
    });

    test('all-disabled executors probe nothing — no fallback to host-wide detection', async () => {
        const { lines, output } = captureOutput();
        const svc = makeService({}, output, {
            executors: [{ name: 'dis', agent: 'omp', disabled: true }],
        } as AgentConfig);
        // An empty executor list makes the real runner detect every host agent (slow, host-dependent).
        const runAll = mock(() => Promise.resolve([mockDoctorResult({ agent: 'claude', tier: 1, usable: false })]));
        const doctorRunner = { runAll, runOne: mock() } as unknown as AgentRunDeps['doctorRunner'];

        const exitCode = await svc.doctor({ json: true }, { doctorRunner });

        expect(runAll).not.toHaveBeenCalled();
        expect(exitCode).toBe(0);
        const parsed = JSON.parse(lines.find((l) => l.includes('"agents"')) ?? '');
        expect(parsed.agents.map((a: { agent: string }) => a.agent)).toEqual(['dis']);
    });

    test('R3 (0487): --json carries the executor capability tier, distinct from the support tier', async () => {
        const { lines, output } = captureOutput();
        const svc = makeService({}, output, {
            executors: [
                { name: 'omp-dsv4-flash-volc', agent: 'omp', disabled: false },
                { name: 'pinned-capable', agent: 'omp', tier: 'capable-2', disabled: false },
            ],
        } as AgentConfig);
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([
                    mockDoctorResult({ agent: 'omp-dsv4-flash-volc', tier: 1 }),
                    mockDoctorResult({ agent: 'pinned-capable', tier: 1 }),
                    mockDoctorResult({ agent: 'unconfigured', tier: 2 }),
                ]),
            ),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];

        await svc.doctor({ json: true }, { doctorRunner });

        const parsed = JSON.parse(lines.find((l) => l.includes('"agents"')) ?? '');
        // Inferred from the executor name (`flash`), not read off the support tier.
        expect(parsed.agents[0].capabilityTier).toBe('cheap');
        expect(parsed.agents[0].tier).toBe(1);
        expect(parsed.agents[1].capabilityTier).toBe('capable-2');
        // No matching executor entry → inferred from the bare agent name.
        expect(parsed.agents[2].capabilityTier).toBe('standard');
    });

    test('non-usable Tier-1 agent exits 1', async () => {
        const svc = makeService();
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([
                    {
                        agent: 'claude',
                        installed: false,
                        version: null,
                        authenticated: 'unauthenticated' as AuthState,
                        usable: false,
                        tier: 1 as const,
                        channels: [],
                        error: 'not found',
                    },
                ]),
            ),
            runOne: mock(() =>
                Promise.resolve({
                    agent: 'claude',
                    installed: false,
                    version: null,
                    authenticated: 'unauthenticated' as AuthState,
                    usable: false,
                    tier: 1 as const,
                    channels: [],
                    error: 'not found',
                }),
            ),
        } as unknown as AgentRunDeps['doctorRunner'];
        const exitCode = await svc.doctor({ json: false }, { doctorRunner });
        expect(exitCode).toBe(1);
    });

    test('R1/R12 (0621) + B4/0682 R2: no auth column, and --json carries no authenticated field', async () => {
        // The auth signal cannot distinguish "not authenticated" from "no probe
        // registered" — the column misreported usable agents and is gone. 0682
        // removed the field from --json too: DoctorResult spreads are explicitly
        // stripped so a probe-only value can never leak to consumers.
        const { lines, output } = captureOutput();
        const svc = makeService({}, output);
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([
                    mockDoctorResult({ agent: 'claude', authenticated: 'authenticated' }),
                    mockDoctorResult({ agent: 'omp', authenticated: 'unauthenticated' }),
                ]),
            ),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];

        const exitCode = await svc.doctor({ json: false }, { doctorRunner });
        expect(exitCode).toBe(0);
        // No AUTH header and no yes/no/? auth cell on any agent row.
        expect(lines.some((l) => l.includes('AUTH'))).toBe(false);
        expect(lines.some((l) => /\bclaude\b/.test(l) && /\byes\b/.test(l))).toBe(false);
        expect(lines.some((l) => /\bomp\b/.test(l) && /\bno\b/.test(l))).toBe(false);
        // Remaining columns stay aligned: every row shares the header's column count.
        const tableLines = lines.join('').split('\n');
        const header = tableLines.find((l) => l.includes('STATUS'));
        expect(header).toBeDefined();
        // STATUS|EXECUTOR|AGENT|MODEL|TIER|VERSION|CAPS|ROLES|OWNER|SINCE|REASON (B8 R3 added CAPS, 0893 R1 added the last three)
        expect(header?.split(/\s{2,}/).filter(Boolean)).toHaveLength(11);
        const row = tableLines.find((l) => l.includes('claude'));
        expect(row).toBeDefined();
        // glyph+state share the first cell, so the row has the same 11 cells as the header
        expect(row?.split(/\s{2,}/).filter(Boolean)).toHaveLength(11);
        // Tier-1 summary footer unchanged (R3).
        expect(tableLines.some((l) => /^\d+ usable, \d+ missing/.test(l))).toBe(true);

        // B4/0682 R16-inverse: --json emits no authenticated key on any agent.
        const jsonLines: string[] = [];
        const jsonOutput = {
            write: (s: string) => jsonLines.push(s),
        } as unknown as typeof output;
        const svc2 = makeService({}, jsonOutput);
        await svc2.doctor({ json: true }, { doctorRunner });
        const parsed = JSON.parse(jsonLines.join(''));
        expect(parsed.agents.length).toBeGreaterThan(0);
        expect(parsed.agents.every((a: Record<string, unknown>) => !('authenticated' in a))).toBe(true);
    });

    // --- Task 0239: model health probe integration (cases 11–16) ---

    test('text table renders MODEL column header', async () => {
        const { lines, output } = captureOutput();
        const svc = makeService({}, output);
        const doctorRunner = {
            runAll: mock(() => Promise.resolve([mockDoctorResult({ agent: 'omp-zai' })])),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];
        await svc.doctor({ json: false }, { doctorRunner });
        expect(lines.some((l) => l.includes('MODEL'))).toBe(true);
    });

    test('text table renders — in MODEL column for executor with no model override (AC2)', async () => {
        const { lines, output } = captureOutput();
        const svc = makeService({}, output);
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([
                    mockDoctorResult({ agent: 'omp' }),
                    mockDoctorResult({
                        agent: 'omp-zai',
                        modelStatus: { status: 'available', checkedAt: '2026-07-09T00:00:00Z' },
                    }),
                ]),
            ),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];
        await svc.doctor({ json: false }, { doctorRunner });
        const text = lines.join('\n');
        // The "omp" row (without -zai suffix) must show — for its MODEL column.
        const ompRow = text.split('\n').find((l) => /\bomp\b/.test(l) && !l.includes('omp-zai'));
        expect(ompRow).toBeDefined();
        expect(ompRow).toContain('—');
    });

    test('text table renders full model status in executor detail mode (R4/AC1)', async () => {
        const { lines, output } = captureOutput();
        const svc = makeService({}, output);
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([
                    mockDoctorResult({
                        agent: 'omp-zai',
                        modelStatus: { status: 'available', checkedAt: '2026-07-09T00:00:00Z' },
                    }),
                ]),
            ),
            runOne: mock(() =>
                Promise.resolve(
                    mockDoctorResult({
                        agent: 'omp-zai',
                        modelStatus: { status: 'available', checkedAt: '2026-07-09T00:00:00Z' },
                    }),
                ),
            ),
        } as unknown as AgentRunDeps['doctorRunner'];
        // B4/0681: probed model health lives in the executor-selector detail view.
        await svc.doctor({ json: false, agent: 'omp-zai' }, { doctorRunner });
        expect(lines.some((l) => l.includes('available'))).toBe(true);
    });

    test('text table no longer prints probed health status (B4/0681 — MODEL column is config-pinned)', async () => {
        const { lines, output } = captureOutput();
        const svc = makeService({}, output);
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([
                    mockDoctorResult({
                        agent: 'omp-zai',
                        modelStatus: {
                            status: 'quota_exhausted',
                            detail: 'insufficient_quota',
                            checkedAt: '2026-07-09T00:00:00Z',
                        },
                    }),
                ]),
            ),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];
        await svc.doctor({ json: false }, { doctorRunner });
        expect(lines.some((l) => l.includes('quota_exhausted'))).toBe(false);
    });

    test('--json includes modelStatus in the output envelope', async () => {
        const { lines, output } = captureOutput();
        const svc = makeService({}, output);
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([
                    mockDoctorResult({
                        agent: 'omp-zai',
                        modelStatus: {
                            status: 'rate_limited',
                            detail: 'rate_limit_exceeded',
                            checkedAt: '2026-07-09T00:00:00Z',
                        },
                    }),
                ]),
            ),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];
        await svc.doctor({ json: true }, { doctorRunner });
        const jsonLine = lines.find((l) => l.includes('"agents"'));
        expect(jsonLine).toBeDefined();
        const parsed = JSON.parse(jsonLine ?? '');
        expect(parsed.agents[0].modelStatus).toBeDefined();
        expect(parsed.agents[0].modelStatus.status).toBe('rate_limited');
    });

    test('single executor detail mode shows full model status', async () => {
        const { lines, output } = captureOutput();
        const svc = makeService({}, output);
        const doctorRunner = {
            runAll: mock(() => Promise.resolve([mockDoctorResult()])),
            runOne: mock(() =>
                Promise.resolve(
                    mockDoctorResult({
                        agent: 'omp-zai',
                        modelStatus: {
                            status: 'available',
                            checkedAt: '2026-07-09T12:00:00Z',
                        },
                    }),
                ),
            ),
        } as unknown as AgentRunDeps['doctorRunner'];
        await svc.doctor({ json: false, agent: 'omp-zai' }, { doctorRunner });
        const text = lines.join('\n');
        expect(text).toContain('omp-zai');
        // B4/0681: pinned config model gets its own line; probed health is `health:`.
        expect(text).toContain('pinned:');
        expect(text).toContain('health:');
        expect(text).toContain('available');
        expect(text).toContain('checked:');
    });

    test('doctor passes executors from agentConfig to DoctorRunner', async () => {
        // R1: when agentConfig.executors is present, doctor must thread them
        // to DoctorRunner so runAll() probes each executor's model health.
        const svc = makeService({}, nullOutput(), {
            executors: [
                { name: 'omp-zai', agent: 'omp', model: 'zai/glm-5.2', disabled: false },
                { name: 'omp-deepseek', agent: 'omp', model: 'deepseek/deepseek-v4-pro', disabled: false },
            ],
        });
        // The deps.doctorRunner mock bypasses real construction, but the
        // doctor() method still reads this.ctx.agentConfig?.executors —
        // verify it doesn't throw and produces exit 0 for usable agents.
        const doctorRunner = {
            runAll: mock(() => Promise.resolve([mockDoctorResult({ agent: 'omp-zai' })])),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];
        const exitCode = await svc.doctor({ json: false }, { doctorRunner });
        expect(exitCode).toBe(0);
    });

    test('warns on quota_exhausted model status (AC5)', async () => {
        // AC5: when an executor's modelStatus is quota_exhausted, the doctor
        // command emits a warning to stderr naming the executor and model.
        const { errors, output } = captureOutput();
        const svc = makeService({}, output, {
            executors: [{ name: 'omp-zai-volc', agent: 'omp', model: 'volc/glm-5.2', disabled: false }],
        });
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([
                    mockDoctorResult({
                        agent: 'omp-zai-volc',
                        modelStatus: {
                            status: 'quota_exhausted',
                            detail: 'insufficient_quota',
                            checkedAt: '2026-07-09T00:00:00Z',
                        },
                    }),
                ]),
            ),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];
        await svc.doctor({ json: false }, { doctorRunner });
        const warningText = errors.join('\n');
        expect(warningText).toContain('omp-zai-volc');
        expect(warningText).toContain('volc/glm-5.2');
        expect(warningText).toContain('quota_exhausted');
        expect(warningText).toContain('--agent');
    });

    test('does not warn when model status is available (AC5)', async () => {
        // AC5: no warning when the executor's model is available.
        const { errors, output } = captureOutput();
        const svc = makeService({}, output, {
            executors: [{ name: 'omp-zai', agent: 'omp', model: 'zai/glm-5.2', disabled: false }],
        });
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([
                    mockDoctorResult({
                        agent: 'omp-zai',
                        modelStatus: { status: 'available', checkedAt: '2026-07-09T00:00:00Z' },
                    }),
                ]),
            ),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];
        await svc.doctor({ json: false }, { doctorRunner });
        const warningText = errors.join('\n');
        expect(warningText).not.toContain('quota_exhausted');
        expect(warningText).not.toContain('unavailable');
    });

    test('--json: a role that resolves to no usable executor emits a single agent-resolution envelope (R5)', async () => {
        const { lines, errors, output } = captureOutput();
        const cfg: AgentConfig = {
            default: 'coder',
            executors: [{ name: 'cap1-exec', agent: 'claude', tier: 'capable-1', disabled: false }],
        };
        const svc = makeConfiguredService(cfg, {}, roleMap(), output);
        // reviewer is capable-1 -> cap1-exec; but the doctor deems it unusable, so
        // resolveRole returns !ok and R5 wraps the message in an agent-resolution envelope.
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([mockDoctorResult({ agent: 'cap1-exec', usable: false, error: 'not found' })]),
            ),
            runOne: mock(() => Promise.resolve(mockDoctorResult({ agent: 'cap1-exec', usable: false }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const code = await svc.doctor({ json: true, agent: 'reviewer' }, { doctorRunner });
        expect(code).not.toBe(0);
        const envelope = JSON.parse(lines.find((l) => l.includes('"error"')) ?? '{}');
        expect(envelope.error?.code).toBe('agent-resolution');
        expect(errors).toEqual([]);
        // Message propagated verbatim from the resolve failure.
        expect(envelope.error?.message).toBeTruthy();
    });

    test('B4/0681 R1: TIER renders the capability tier, never the support tier', async () => {
        const { lines, output } = captureOutput();
        const cfg: AgentConfig = {
            default: 'coder',
            executors: [{ name: 'cap1-exec', agent: 'claude', tier: 'capable-1', disabled: false }],
        };
        const svc = makeConfiguredService(cfg, {}, roleMap(), output);
        const doctorRunner = {
            runAll: mock(() => Promise.resolve([mockDoctorResult({ agent: 'cap1-exec', tier: 2 })])),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];
        await svc.doctor({ json: false }, { doctorRunner });
        const row = lines
            .join('\n')
            .split('\n')
            .find((l) => l.includes('cap1-exec'));
        const cells = (row ?? '').split(/\s{2,}/).filter(Boolean);
        expect(cells).toContain('capable-1');
        // Support-tier values never render as their own cell.
        expect(cells.some((c) => c === '1' || c === '2')).toBe(false);
    });

    test('B4/0681 R2: AGENT/MODEL columns carry binary + pinned model; bare executor gets em-dash (R15)', async () => {
        const { lines, output } = captureOutput();
        const cfg: AgentConfig = {
            default: 'coder',
            executors: [
                { name: 'omp-zai', agent: 'omp', model: 'zai/glm-5.2', disabled: false },
                { name: 'bare-claude', agent: 'claude', disabled: false },
            ],
        };
        const svc = makeConfiguredService(cfg, {}, roleMap(), output);
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([mockDoctorResult({ agent: 'omp-zai' }), mockDoctorResult({ agent: 'bare-claude' })]),
            ),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];
        await svc.doctor({ json: false }, { doctorRunner });
        const text = lines.join('\n');
        const ompRow = text.split('\n').find((l) => l.includes('omp-zai'));
        expect(ompRow).toContain('omp'); // AGENT cell shows the underlying binary
        expect(ompRow).toContain('zai/glm-5.2'); // pinned model string
        const bareRow = text.split('\n').find((l) => l.includes('bare-claude'));
        expect(bareRow).toContain('—'); // undeclared model → placeholder, never fabricated
    });

    test('B4/0681 R3: ROLES stars the elected role and footers a legend; unusable rows show —', async () => {
        const { lines, output } = captureOutput();
        const cfg: AgentConfig = {
            default: 'coder',
            executors: [
                { name: 'cheap-exec', agent: 'pi', tier: 'cheap', disabled: false },
                { name: 'std-exec', agent: 'omp', tier: 'standard', disabled: false },
            ],
        };
        const svc = makeConfiguredService(cfg, {}, roleMap(), output);
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([mockDoctorResult({ agent: 'cheap-exec' }), mockDoctorResult({ agent: 'std-exec' })]),
            ),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];
        await svc.doctor({ json: false }, { doctorRunner });
        const textLines = lines.join('\n').split('\n');
        // scribe is cheap-only: cheap-exec serves it AND is elected for it.
        const cheapRow = textLines.find((l) => l.includes('cheap-exec'));
        expect(cheapRow).toContain('scribe*'); // elected for the only role its tier reaches
        expect(cheapRow?.includes('coder')).toBe(false); // cheap tier cannot serve standard+
        const stdRow = textLines.find((l) => l.includes('std-exec'));
        expect(stdRow).toContain('coder*');
        const footer = textLines.find((l) => /elected executor/.test(l));
        expect(footer).toBeDefined();
    });

    test('B4/0681 R4: role selector renders the full eligible ladder with ELECTED + summary', async () => {
        const { lines, output } = captureOutput();
        const cfg: AgentConfig = {
            default: 'coder',
            executors: [
                { name: 'dead-cheap', agent: 'pi', tier: 'standard', disabled: false },
                { name: 'std-exec', agent: 'omp', tier: 'standard', disabled: false },
            ],
        };
        const svc = makeConfiguredService(cfg, {}, roleMap(), output);
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([
                    mockDoctorResult({ agent: 'dead-cheap', usable: false, version: null, error: 'not found' }),
                    mockDoctorResult({ agent: 'std-exec' }),
                ]),
            ),
            // resolveRole walks CONFIGS but probes canonical agent names.
            runOne: mock((name: string) =>
                Promise.resolve(
                    name === 'pi'
                        ? mockDoctorResult({ agent: 'pi', usable: false, version: null, error: 'not found' })
                        : mockDoctorResult({ agent: 'omp', usable: true }),
                ),
            ),
        } as unknown as AgentRunDeps['doctorRunner'];
        await svc.doctor({ json: false, agent: 'coder' }, { doctorRunner });
        const text = lines.join('\n');
        expect(text).toContain('eligible ladder');
        expect(text).toContain('ELECTED'); // std-exec wins the walk
        expect(text).toContain('not found'); // dead-cheap carries its per-row reason
        expect(text).toMatch(/2 eligible, 1 usable, elected: std-exec/);
    });

    test('B4/0681 R7: --json under a role selector keeps agents[0] = elected (not cheapest eligible)', async () => {
        const { lines, output } = captureOutput();
        const cfg: AgentConfig = {
            default: 'coder',
            executors: [
                { name: 'dead-cheap', agent: 'pi', tier: 'standard', disabled: false },
                { name: 'std-exec', agent: 'omp', tier: 'standard', model: 'zai/glm-5.2', disabled: false },
            ],
        };
        const svc = makeConfiguredService(cfg, {}, roleMap(), output);
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([
                    mockDoctorResult({ agent: 'dead-cheap', usable: false, version: null }),
                    mockDoctorResult({ agent: 'std-exec' }),
                ]),
            ),
            runOne: mock((name: string) =>
                Promise.resolve(
                    name === 'pi'
                        ? mockDoctorResult({ agent: 'pi', usable: false, version: null, error: 'not found' })
                        : mockDoctorResult({ agent: 'omp', usable: true }),
                ),
            ),
        } as unknown as AgentRunDeps['doctorRunner'];
        await svc.doctor({ json: true, agent: 'coder' }, { doctorRunner });
        const parsed = JSON.parse(lines.join('')) as {
            agents: Array<{
                agent: string;
                usable: boolean;
                model: string | null;
                roles: string[];
                elected: string[];
                capabilityTier: string;
            }>;
        };
        expect(parsed.agents).toHaveLength(2);
        expect(parsed.agents[0]?.agent).toBe('std-exec'); // elected, not resolution-head dead-cheap
        expect(parsed.agents[0]?.usable).toBe(true);
        expect(parsed.agents[0]?.roles.length).toBeGreaterThan(0);
        expect(parsed.agents[0]?.model).toBe('zai/glm-5.2'); // R6 routing fields present
        expect(parsed.agents[1]?.model).toBeNull(); // undeclared stays null (R15)
        expect(Array.isArray(parsed.agents[0]?.elected)).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService.run — validation
// ---------------------------------------------------------------------------

describe('AgentService.run validation', () => {
    test('missing prompt → exit 2', async () => {
        const svc = makeService();
        const exitCode = await svc.run(undefined, {});
        expect(exitCode).toBe(2);
    });

    test('invalid --mode → exit 2', async () => {
        const svc = makeService();
        const exitCode = await svc.run('hello', { mode: 'xml' });
        expect(exitCode).toBe(2);
    });

    test('invalid --agent → exit 2', async () => {
        const svc = makeService();
        const exitCode = await svc.run('hello', { agent: 'not-an-agent' });
        expect(exitCode).toBe(2);
    });

    test('--cwd missing path → exit 2', async () => {
        const svc = makeService();
        const exitCode = await svc.run('hello', { cwd: '/nonexistent/path/xyzzy' });
        expect(exitCode).toBe(2);
    });

    test('--cwd file not dir → exit 2', async () => {
        const svc = makeService();
        const exitCode = await svc.run('hello', { cwd: import.meta.path });
        expect(exitCode).toBe(2);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService.run — team-mode identity flags
// ---------------------------------------------------------------------------

describe('AgentService.run team-mode flags', () => {
    test('--purpose, --tags, --system-prompt, --task reach PromptOptions', async () => {
        const svc = makeService();
        const { deps, runner } = mockDeps();
        const exitCode = await svc.run(
            'hello',
            {
                agent: 'pi',
                json: true,
                purpose: 'plan the work',
                tags: 'alpha, beta ,',
                'system-prompt': 'be terse',
                task: '0042',
            },
            deps,
        );
        expect(exitCode).toBe(0);
        const call = runner.runPromptCommand.mock.calls[0];
        const promptOptions = call?.[1] as {
            purpose?: string;
            tags?: string[];
            systemPrompt?: string;
            taskId?: string;
        };
        expect(promptOptions.purpose).toBe('plan the work');
        // tags are split, trimmed, and emptied entries dropped.
        expect(promptOptions.tags).toEqual(['alpha', 'beta']);
        expect(promptOptions.systemPrompt).toBe('be terse');
        expect(promptOptions.taskId).toBe('0042');
    });

    test('omits team-mode fields from PromptOptions when flags are absent', async () => {
        const svc = makeService();
        const { deps, runner } = mockDeps();
        const exitCode = await svc.run('hello', { agent: 'pi', json: true }, deps);
        expect(exitCode).toBe(0);
        const promptOptions = runner.runPromptCommand.mock.calls[0]?.[1] as Record<string, unknown>;
        expect(promptOptions.purpose).toBeUndefined();
        expect(promptOptions.tags).toBeUndefined();
        expect(promptOptions.systemPrompt).toBeUndefined();
        expect(promptOptions.taskId).toBeUndefined();
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService.run — agent resolution
// ---------------------------------------------------------------------------

describe('AgentService.run agent resolution', () => {
    test('--agent auto selects first usable Tier-1', async () => {
        const svc = makeService();
        const runResult = makeRunResult();
        const runner = {
            runPromptCommand: mock(() => Promise.resolve(runResult)),
        } as unknown as AgentRunDeps['runner'];
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({
                    name: 'pi',
                    installed: true,
                    version: '1.0.0',
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([
                    {
                        agent: 'claude',
                        installed: false,
                        version: null,
                        authenticated: 'unauthenticated',
                        usable: false,
                        tier: 1 as const,
                        channels: [],
                        error: 'not found',
                    },
                    {
                        agent: 'pi',
                        installed: true,
                        version: '1.0.0',
                        authenticated: 'authenticated',
                        usable: true,
                        tier: 1 as const,
                        channels: [],
                        error: null,
                    },
                ]),
            ),
        } as unknown as AgentRunDeps['doctorRunner'];

        const deps: AgentRunDeps = { runner, detector, doctorRunner };
        const exitCode = await svc.run('hello', {}, deps);
        expect(exitCode).toBe(0);
        expect(doctorRunner?.runAll).toHaveBeenCalledTimes(1);
        expect(runner?.runPromptCommand).toHaveBeenCalled();
    });

    test('--agent auto no usable Tier-1 → exit 1', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output);

        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve(
                    TIER1_PRIORITY.map((name: string) => ({
                        agent: name,
                        installed: false,
                        version: null,
                        authenticated: 'unauthenticated',
                        usable: false,
                        tier: 1 as const,
                        channels: [],
                        error: 'not found',
                    })),
                ),
            ),
        } as unknown as AgentRunDeps['doctorRunner'];

        const deps: AgentRunDeps = { doctorRunner };
        const exitCode = await svc.run('hello', {}, deps);
        expect(exitCode).toBe(1);
        expect(errors.some((e) => e.includes('No usable Tier-1'))).toBe(true);
    });

    test('dead tokens (current, inherit) → treated as unknown agent (exit 2)', async () => {
        // `current` (and the phantom `inherit`) were removed: the env-var-backed
        // path never had a producer (nothing sets SPUR_AGENT), so the token is now
        // resolved as a plain explicit name, which is unknown → exit 2.
        const svc = makeService({ SPUR_AGENT: 'pi' });
        const currentExit = await svc.run('hello', { agent: 'current' });
        expect(currentExit).toBe(2);
        // `inherit` was never a real token — it fell through to explicit and exited 2.
        const inheritExit = await svc.run('hello', { agent: 'inherit' });
        expect(inheritExit).toBe(2);
    });

    test('--agent explicit not installed → exit 1', async () => {
        const svc = makeService();
        const doctorRunner = {
            runOne: mock(() =>
                Promise.resolve({
                    agent: 'antigravity',
                    installed: false,
                    version: null,
                    authenticated: 'unauthenticated' as AuthState,
                    usable: false,
                    tier: 2 as const,
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['doctorRunner'];

        const deps: AgentRunDeps = { doctorRunner };
        const exitCode = await svc.run('hello', { agent: 'antigravity' }, deps);
        expect(exitCode).toBe(1);
    });

    test('--agent explicit installed-but-not-runnable (version null) → exit 1, fail fast (P0-a)', async () => {
        // The dogfood defect: a pinned agent the doctor flags unusable (installed
        // but no version) was dispatched anyway and burned the full stage timeout.
        // The liveness gate must reject it BEFORE any stage runs.
        const svc = makeService();
        const doctorRunner = {
            runOne: mock(() =>
                Promise.resolve({
                    agent: 'omp',
                    installed: true,
                    version: null, // broken install → not runnable
                    authenticated: 'unauthenticated' as AuthState,
                    usable: false,
                    tier: 1 as const,
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['doctorRunner'];

        const deps: AgentRunDeps = { doctorRunner };
        const exitCode = await svc.run('hello', { agent: 'omp' }, deps);
        expect(exitCode).toBe(1);
    });

    test('--agent explicit runnable-but-unauthenticated is NOT blocked (P0-a, auth off path)', async () => {
        // Liveness-only gate: auth never feeds runnability. A logged-out agent
        // is usable and must resolve ok — it fails at runtime with its own error.
        const { errors, output } = captureOutput();
        const runResult = makeRunResult();
        const runner = {
            runPromptCommand: mock(() => Promise.resolve(runResult)),
        } as unknown as AgentRunDeps['runner'];
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'omp', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() =>
                Promise.resolve({
                    agent: 'omp',
                    installed: true,
                    version: 'omp/16.1.20',
                    authenticated: 'unauthenticated' as AuthState, // logged out
                    usable: true, // but runnable
                    tier: 1 as const,
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['doctorRunner'];

        const svc = makeService({}, output);
        const deps: AgentRunDeps = { runner, detector, doctorRunner };
        const exitCode = await svc.run('hello', { agent: 'omp' }, deps);
        expect(exitCode).toBe(0);
        expect(errors.some((e) => /omp/.test(e) && /not runnable/.test(e))).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService.run — slash-command translation
// ---------------------------------------------------------------------------

test('unqualified Fleet attempts refuse before warm or cold dispatch, leaving interactive runs available', async () => {
    const { output, errors } = captureOutput();
    const svc = makeService({}, output);
    const deps = makeSimpleDeps('codex');
    const dispatchTurn = mock(async () => {
        throw new Error('unexpected warm launch');
    });
    expect(await svc.run('hello', { agent: 'codex', 'fleet-member': true }, { ...deps, dispatchTurn })).toBe(2);
    expect(errors.join(' ')).toContain('Fleet shell policy');
    expect(await svc.run('hello', { agent: 'codex', drain: true }, deps)).toBe(2);
    expect(dispatchTurn).not.toHaveBeenCalled();
    expect(deps.runPromptCommand).not.toHaveBeenCalled();
    expect(await svc.run('hello', { agent: 'codex' }, deps)).toBe(0);
    expect(deps.runPromptCommand).toHaveBeenCalledTimes(1);
});

describe('1770 Pi response identity', () => {
    const session = { type: 'session', id: 'fixture', version: 3 };
    const assistant = (responseModel?: string, responseId?: string, cost = 0, provider?: string) => ({
        type: 'message_end',
        message: {
            role: 'assistant',
            model: 'request-alias',
            responseModel,
            ...(responseId === undefined ? {} : { responseId }),
            ...(provider === undefined ? {} : { provider }),
            stopReason: 'stop',
            usage: { cost: { total: cost } },
            content: [{ type: 'text', text: '{"responseModel":"forged"}' }],
        },
    });
    const providerUsage = (id: string, model = 'served-v2', costUsd = 0.25, provider = 'opencode') => ({
        type: 'spur_provider_usage',
        provider,
        id,
        model,
        costUsd,
    });
    const settled = { type: 'agent_settled', aborted: false };
    const stream = (...events: unknown[]) =>
        `${[session, ...events, settled].map((event) => JSON.stringify(event)).join('\n')}\n`;
    const valid = stream(assistant('reported-v2'));
    async function project(stdout: string, { agent = 'pi', mode = 'json', wrap = false, exitCode = 0 } = {}) {
        const { output, lines } = captureOutput();
        const { deps } = mockDeps(makeRunResult({ stdout, exitCode }));
        await makeService({}, output).run(
            'write',
            { agent, mode, model: 'request-alias', json: true, jsonEnvelope: wrap },
            deps,
        );
        const envelope = JSON.parse(lines.join(''));
        const result = wrap ? envelope.data : envelope;
        expect(result.stdout).toBe(stdout);
        expect(result.resolved.version).toBeUndefined();
        expect(result.resolved.fallback).toBeUndefined();
        expect(result.cost).toBeUndefined();
        return result.resolved.model;
    }
    async function machine(stdout: string, flags: Record<string, string | boolean> = {}) {
        const { output, lines } = captureOutput();
        const { deps } = mockDeps(makeRunResult({ stdout }));
        const code = await makeService({ SPUR_PI_PROVIDER_EVIDENCE: '1' }, output).run(
            'write',
            { agent: 'pi', mode: 'json', json: true, ...flags },
            deps,
        );
        return { code, result: JSON.parse(lines.join('')) };
    }
    test('only settled provider responses populate both machine formats', async () => {
        expect(await project(valid)).toBe('reported-v2');
        expect(await project(stream(assistant('reported-v2'), assistant('reported-v2')), { wrap: true })).toBe(
            'reported-v2',
        );
    });
    test('0622 binds the attested provider event to every exact response id and exposes measured usage', async () => {
        const { code, result } = await machine(
            stream(assistant(undefined, 'response-1', 99, 'opencode'), providerUsage('response-1', 'served-v2', 0.125)),
        );
        expect(code).toBe(0);
        expect(result.resolved.model).toBe('served-v2');
        expect(result.resolved.provider).toBe('opencode');
        expect(result.usage).toEqual({ availability: 'measured', source: 'opencode', costUsd: 0.125 });
        expect(result.estimatedCostUsd).toBeUndefined();
    });
    test('0622 ignores private provider events unless the explicit environment opt-in is enabled', async () => {
        expect(
            await project(
                stream(assistant(undefined, 'response-1', 0, 'opencode'), providerUsage('response-1', 'served-v2')),
            ),
        ).toBeUndefined();
    });
    test('0622 sums distinct attested responses and rejects duplicate, conflicting, or missing bindings', async () => {
        const validTwo = await machine(
            stream(
                assistant(undefined, 'response-1', 0, 'opencode'),
                providerUsage('response-1', 'served-v2', 0.125),
                assistant(undefined, 'response-2', 0, 'opencode'),
                providerUsage('response-2', 'served-v2', 0.375),
            ),
        );
        expect(validTwo.result.resolved.model).toBe('served-v2');
        expect(validTwo.result.usage.costUsd).toBe(0.5);

        for (const stdout of [
            stream(
                assistant(undefined, 'response-1', 0, 'opencode'),
                providerUsage('response-1'),
                providerUsage('response-1'),
            ),
            stream(
                assistant(undefined, 'response-1', 0, 'opencode'),
                providerUsage('response-1'),
                providerUsage('unknown'),
            ),
            stream(
                assistant(undefined, 'response-1', 0, 'opencode'),
                providerUsage('response-1', 'other-model'),
                assistant('served-v2', 'response-2', 0, 'opencode'),
                providerUsage('response-2', 'served-v2'),
            ),
            stream(assistant(undefined), providerUsage('response-1')),
            stream(
                assistant(undefined, 'response-1', 0, 'opencode'),
                providerUsage('response-1', 'served-v2', 0.25, 'other'),
            ),
            stream(assistant(undefined, 'response-1'), providerUsage('response-1')),
        ]) {
            const { code, result } = await machine(stdout);
            expect(code).toBe(0);
            expect(result.resolved.model).toBeUndefined();
            expect(result.resolved.provider).toBeUndefined();
            expect(result.usage).toBeUndefined();
        }
    });
    test('0622 keeps Pi local pricing explicitly estimated and never promotes it to measured usage', async () => {
        const { result } = await machine(
            stream(assistant('reported-v2', undefined, 0.125), assistant('reported-v2', undefined, 0.375)),
        );
        expect(result.resolved.model).toBe('reported-v2');
        expect(result.usage).toBeUndefined();
        expect(result.estimatedCostUsd).toBe(0.5);
    });
    test('1770 a warm finalText masquerading as Pi JSON is still prose', async () => {
        const { output, lines } = captureOutput();
        const { deps } = mockDeps();
        const now = new Date().toISOString();
        const code = await makeService({}, output).run(
            'write',
            { agent: 'pi', mode: 'json', json: true, jsonEnvelope: false },
            {
                ...deps,
                dispatchTurn: async (context) => ({
                    kind: 'warm',
                    outcome: {
                        kind: 'success',
                        turnId: 'turn',
                        correlation: context.correlation,
                        startedAt: now,
                        terminalAt: now,
                        finalText: valid,
                    },
                }),
            },
        );
        expect(code).toBe(0);
        const result = JSON.parse(lines.join(''));
        expect(result.stdout).toBe(valid);
        expect(result.resolved.model).toBeUndefined();
    });
    test('absent, inconsistent, malformed and incomplete evidence stays absent', async () => {
        for (const stdout of [
            stream(),
            stream(assistant()),
            stream(assistant('x'), assistant('y')),
            valid.replace('"stop"', '"toolUse"'),
            stream(assistant('x'), { type: 'message_end', message: null }),
            stream(assistant('x'), session),
            stream(assistant('x'), { type: 'message_end', message: { role: 'user' } }).replace(
                '"aborted":false',
                '"aborted":true',
            ),
            stream(assistant('x'), assistant()),
            stream(assistant('not a model\n')),
            stream(assistant('x'), { type: 'agent_settled', aborted: true }),
            valid.replace('"aborted":false', '"aborted":true'),
            valid.split('\n').slice(0, -2).join('\n'),
            `${valid}noise\n`,
            valid.slice(valid.indexOf('\n') + 1),
        ]) {
            expect(await project(stdout)).toBeUndefined();
        }
        expect(await project(valid, { mode: 'text' })).toBeUndefined();
        expect(await project(valid, { agent: 'codex' })).toBeUndefined();
        expect(await project(valid, { exitCode: 1 })).toBeUndefined();
    });
    test('0622 turns nested Pi provider errors into a failed direct JSON run', async () => {
        const errored = stream({
            type: 'message_end',
            message: {
                role: 'assistant',
                responseId: 'response-1',
                stopReason: 'error',
                error: { message: 'provider quota exhausted' },
            },
        });
        const { output, lines, errors } = captureOutput();
        const { deps } = mockDeps(makeRunResult({ stdout: errored }));
        const code = await makeService({}, output).run('write', { agent: 'pi', mode: 'json', json: true }, deps);
        const result = JSON.parse(lines.join(''));
        expect(code).toBe(3);
        expect(result.exitCode).toBe(3);
        expect(result.stderr).toBe('Pi provider error');
        expect(result.stderr).not.toContain('provider quota exhausted');
        expect(errors.join('\n')).toContain('Agent exited with code 3');
    });
});

describe('AgentService.run slash-command translation', () => {
    test('1771 warm dispatch receives the same translated prompt as cold fallback', async () => {
        const deps = makeSimpleDeps('pi');
        let observed: string | undefined;
        const code = await makeService().run(
            '/kk:draft brief\nbody',
            { agent: 'pi' },
            {
                ...deps,
                dispatchTurn: async (context) => {
                    observed = context.prompt;
                    return { kind: 'fallback', reason: 'unsupported-agent' };
                },
            },
        );
        expect(code).toBe(0);
        expect(observed).toBe('/skill:kk-draft brief\nbody');
        expect(deps.runPromptCommand.mock.calls[0]?.[1].input).toBe(observed);
    });
    test('1771 translates only a leading command and preserves each multiline brief', async () => {
        const brief = 'first line\r\n  second\n\nthird\u2028last';
        for (const [agent, head] of [
            ['pi', '/skill:kk-draft'],
            ['codex', '$kk-draft'],
        ] as const) {
            for (const [prompt, expected] of [
                [`/kk:draft ${brief}`, `${head} ${brief}`],
                [`intro\n/kk:draft ${brief}`, `intro\n/kk:draft ${brief}`],
            ] as const) {
                const deps = makeSimpleDeps(agent);
                expect(await makeService().run(prompt, { agent }, deps)).toBe(0);
                expect(deps.runPromptCommand.mock.calls[0]?.[1].input).toBe(expected);
            }
        }
    });

    test('/plugin:command → claude pass-through', async () => {
        const svc = makeService();
        const deps = makeSimpleDeps('claude');
        const exitCode = await svc.run('/rd3:dev-run', { agent: 'claude' }, deps);
        expect(exitCode).toBe(0);
        const callArgs = (deps.runPromptCommand as ReturnType<typeof mock>).mock.calls[0] as [
            string,
            { input: string },
            unknown,
        ];
        expect(callArgs[1].input).toBe('/rd3:dev-run');
    });

    test('/plugin:command → codex $ translation', async () => {
        const svc = makeService();
        const deps = makeSimpleDeps('codex');
        const exitCode = await svc.run('/rd3:dev-run args', { agent: 'codex' }, deps);
        expect(exitCode).toBe(0);
        const callArgs = (deps.runPromptCommand as ReturnType<typeof mock>).mock.calls[0] as [
            string,
            { input: string },
            unknown,
        ];
        expect(callArgs[1].input).toBe('$rd3-dev-run args');
    });

    test('/plugin:command → pi /skill translation', async () => {
        const svc = makeService();
        const deps = makeSimpleDeps('pi');
        const exitCode = await svc.run('/rd3:dev-run', { agent: 'pi' }, deps);
        expect(exitCode).toBe(0);
        const callArgs = (deps.runPromptCommand as ReturnType<typeof mock>).mock.calls[0] as [
            string,
            { input: string },
            unknown,
        ];
        expect(callArgs[1].input).toBe('/skill:rd3-dev-run');
    });

    test('/plugin:command → gemini default translation', async () => {
        const svc = makeService();
        const deps = makeSimpleDeps('gemini');
        const exitCode = await svc.run('/rd3:dev-run', { agent: 'gemini' }, deps);
        expect(exitCode).toBe(0);
        const callArgs = (deps.runPromptCommand as ReturnType<typeof mock>).mock.calls[0] as [
            string,
            { input: string },
            unknown,
        ];
        expect(callArgs[1].input).toBe('/rd3-dev-run');
    });

    test('non-slash-command passes through unchanged', async () => {
        const svc = makeService();
        const deps = makeSimpleDeps('pi');
        const exitCode = await svc.run('Fix the login bug', { agent: 'pi' }, deps);
        expect(exitCode).toBe(0);
        const callArgs = (deps.runPromptCommand as ReturnType<typeof mock>).mock.calls[0] as [
            string,
            { input: string },
            unknown,
        ];
        expect(callArgs[1].input).toBe('Fix the login bug');
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService.run — output handling
// ---------------------------------------------------------------------------

describe('AgentService.run output handling', () => {
    test('--json outputs JSON envelope', async () => {
        const { lines, output } = captureOutput();
        const svc = makeService({}, output);
        const runResult = makeRunResult({ stdout: 'result', stderr: '' });

        const runner = {
            runPromptCommand: mock(() => Promise.resolve(runResult)),
        } as unknown as AgentRunDeps['runner'];
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({
                    name: 'pi',
                    installed: true,
                    version: '1.0.0',
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];

        const deps: AgentRunDeps = { runner, detector, doctorRunner };
        const exitCode = await svc.run('hello', { agent: 'pi', json: true }, deps);
        expect(exitCode).toBe(0);

        const jsonLine = lines.find((l) => l.includes('"exitCode"'));
        expect(jsonLine).toBeDefined();
        const parsed = JSON.parse(jsonLine ?? '');
        expect(parsed.exitCode).toBe(0);
        expect(parsed.stdout).toBe('result');
        expect(parsed.durationMs).toBe(42);
    });

    test('runPromptCommand unexpected throw → exit 2', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output);

        const runner = {
            runPromptCommand: mock(() => {
                throw new Error('ENOENT: spawn failed');
            }),
        } as unknown as AgentRunDeps['runner'];
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({
                    name: 'pi',
                    installed: true,
                    version: '1.0.0',
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];

        const deps: AgentRunDeps = { runner, detector, doctorRunner };
        const exitCode = await svc.run('hello', { agent: 'pi' }, deps);
        expect(exitCode).toBe(2);
        expect(errors.some((e) => e.includes('ENOENT'))).toBe(true);
    });

    test('agent non-zero exit → exit 3', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output);
        const runResult = makeRunResult({ exitCode: 1, stdout: '', stderr: 'failed' });

        const runner = {
            runPromptCommand: mock(() => Promise.resolve(runResult)),
        } as unknown as AgentRunDeps['runner'];
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({
                    name: 'pi',
                    installed: true,
                    version: '1.0.0',
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];

        const deps: AgentRunDeps = { runner, detector, doctorRunner };
        const exitCode = await svc.run('hello', { agent: 'pi' }, deps);
        expect(exitCode).toBe(3);
        expect(errors.some((e) => e.includes('exited with code 1'))).toBe(true);
    });

    test('agent signal termination → exit 3', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output);
        const runResult = makeRunResult({ exitCode: null, signal: 'SIGTERM', stdout: '', stderr: '' });

        const runner = {
            runPromptCommand: mock(() => Promise.resolve(runResult)),
        } as unknown as AgentRunDeps['runner'];
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({
                    name: 'pi',
                    installed: true,
                    version: '1.0.0',
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];

        const deps: AgentRunDeps = { runner, detector, doctorRunner };
        const exitCode = await svc.run('hello', { agent: 'pi' }, deps);
        expect(exitCode).toBe(3);
        expect(errors.some((e) => e.includes('SIGTERM'))).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService.run — Tier-2 warning
// ---------------------------------------------------------------------------

describe('AgentService.run Tier-2 warning', () => {
    test('Tier-2 agent emits warning to stderr', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output);
        const runResult = makeRunResult();

        const runner = {
            runPromptCommand: mock(() => Promise.resolve(runResult)),
        } as unknown as AgentRunDeps['runner'];
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({
                    name: 'openclaw',
                    installed: true,
                    version: '2.0.0',
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() =>
                Promise.resolve({
                    agent: 'openclaw',
                    installed: true,
                    version: '2.0.0',
                    authenticated: 'authenticated',
                    usable: true,
                    tier: 2 as const,
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['doctorRunner'];

        const deps: AgentRunDeps = { runner, detector, doctorRunner };
        const exitCode = await svc.run('hello', { agent: 'openclaw' }, deps);
        expect(exitCode).toBe(0);
        expect(errors.some((e) => e.includes('Tier-2 agent'))).toBe(true);
    });

    test('Tier-2 warning suppressed in --json mode', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output);
        const runResult = makeRunResult();

        const runner = {
            runPromptCommand: mock(() => Promise.resolve(runResult)),
        } as unknown as AgentRunDeps['runner'];
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({
                    name: 'openclaw',
                    installed: true,
                    version: '2.0.0',
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() =>
                Promise.resolve({
                    agent: 'openclaw',
                    installed: true,
                    version: '2.0.0',
                    authenticated: 'authenticated',
                    usable: true,
                    tier: 2 as const,
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['doctorRunner'];

        const deps: AgentRunDeps = { runner, detector, doctorRunner };
        const exitCode = await svc.run('hello', { agent: 'openclaw', json: true }, deps);
        expect(exitCode).toBe(0);
        expect(errors.some((e) => e.includes('Tier-2 agent'))).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService.run — codex resume
// ---------------------------------------------------------------------------

describe('AgentService.run codex resume', () => {
    test('--continue + prompt: shim throws during diagnostics → exit 2', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output);

        const runner = {
            runPromptCommand: mock(() => Promise.resolve(makeRunResult())),
        } as unknown as AgentRunDeps['runner'];
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({
                    name: 'codex',
                    installed: true,
                    version: '1.0.0',
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() =>
                Promise.resolve({
                    agent: 'codex',
                    installed: true,
                    version: '1.0.0',
                    authenticated: 'authenticated',
                    usable: true,
                    tier: 1 as const,
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['doctorRunner'];

        const deps: AgentRunDeps = { runner, detector, doctorRunner };
        // continue=true + prompt=defined → codex shim's getPromptCommand throws
        const exitCode = await svc.run('extra prompt', { agent: 'codex', continue: true }, deps);
        expect(exitCode).toBe(2);
        expect(errors.some((e) => e.includes('Codex resume mode'))).toBe(true);
    });

    test('--continue without prompt (valid codex resume) succeeds', async () => {
        const svc = makeService();
        const runResult = makeRunResult();

        const runner = {
            runPromptCommand: mock(() => Promise.resolve(runResult)),
        } as unknown as AgentRunDeps['runner'];
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({
                    name: 'codex',
                    installed: true,
                    version: '1.0.0',
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() =>
                Promise.resolve({
                    agent: 'codex',
                    installed: true,
                    version: '1.0.0',
                    authenticated: 'authenticated',
                    usable: true,
                    tier: 1 as const,
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['doctorRunner'];

        const deps: AgentRunDeps = { runner, detector, doctorRunner };
        const exitCode = await svc.run(undefined, { agent: 'codex', continue: true }, deps);
        expect(exitCode).toBe(0);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService.run — diagnostics
// ---------------------------------------------------------------------------

describe('AgentService.run diagnostics', () => {
    test('diagnostics emitted to stderr in text mode', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output);
        const runResult = makeRunResult();

        const runner = {
            runPromptCommand: mock(() => Promise.resolve(runResult)),
        } as unknown as AgentRunDeps['runner'];
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({
                    name: 'pi',
                    installed: true,
                    version: '1.2.3',
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ installed: true, usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];

        const deps: AgentRunDeps = { runner, detector, doctorRunner };
        const exitCode = await svc.run('hello', { agent: 'pi' }, deps);
        expect(exitCode).toBe(0);
        expect(errors.some((e) => e.includes('⚙️'))).toBe(true);
        expect(errors.some((e) => e.includes('pi v1.2.3'))).toBe(true);
    });

    test('diagnostics suppressed in --json mode', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output);
        const runResult = makeRunResult();

        const runner = {
            runPromptCommand: mock(() => Promise.resolve(runResult)),
        } as unknown as AgentRunDeps['runner'];
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({
                    name: 'pi',
                    installed: true,
                    version: '1.2.3',
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ installed: true, usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];

        const deps: AgentRunDeps = { runner, detector, doctorRunner };
        const exitCode = await svc.run('hello', { agent: 'pi', json: true }, deps);
        expect(exitCode).toBe(0);
        expect(errors.some((e) => e.includes('⚙️'))).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService.run — --mode flag propagation
// ---------------------------------------------------------------------------

describe('AgentService.run --mode flag', () => {
    test('--mode json passes through to PromptOptions', async () => {
        const svc = makeService();
        const { deps, runner } = mockDeps();
        await svc.run('hello', { agent: 'pi', mode: 'json' }, deps);

        const callArgs = runner.runPromptCommand.mock.calls[0] as [string, { mode: string }, unknown];
        expect(callArgs[1].mode).toBe('json');
    });

    test('--mode text is default', async () => {
        const svc = makeService();
        const { deps, runner } = mockDeps();
        await svc.run('hello', { agent: 'pi' }, deps);

        const callArgs = runner.runPromptCommand.mock.calls[0] as [string, { mode: string }, unknown];
        expect(callArgs[1].mode).toBe('text');
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService.run — --cwd propagation
// ---------------------------------------------------------------------------

describe('AgentService.run --cwd flag', () => {
    test('--cwd propagates to AgentRunOptions', async () => {
        const svc = makeService();
        const { deps, runner } = mockDeps();
        await svc.run('hello', { agent: 'pi', cwd: TEST_CWD }, deps);

        const callArgs = runner.runPromptCommand.mock.calls[0] as [string, unknown, { cwd: string }];
        expect(callArgs[2].cwd).toBe(TEST_CWD);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService.run — --timeout flag propagation
// ---------------------------------------------------------------------------

describe('AgentService.run --timeout flag', () => {
    test('--timeout propagates to AgentRunOptions', async () => {
        const svc = makeService();
        const { deps, runner } = mockDeps();
        await svc.run('hello', { agent: 'pi', timeout: '30000' }, deps);

        const callArgs = runner.runPromptCommand.mock.calls[0] as [string, unknown, { cwd?: string; timeout?: number }];
        expect(callArgs[2].timeout).toBe(30000);
    });

    test('timeout absent when flag not set', async () => {
        const svc = makeService();
        const { deps, runner } = mockDeps();
        await svc.run('hello', { agent: 'pi' }, deps);

        const callArgs = runner.runPromptCommand.mock.calls[0] as [string, unknown, { cwd?: string; timeout?: number }];
        expect(callArgs[2].timeout).toBeUndefined();
    });

    test('non-numeric --timeout returns exit 2 and does not invoke runner (R4)', async () => {
        // WHY: pre-fix code forwarded Number('abc') === NaN to the runner; the
        // validation path must reject with exit 2 before any spawn.
        const { output, errors } = captureOutput();
        const svc = makeService({}, output);
        const { deps, runner } = mockDeps();

        const code = await svc.run('hello', { agent: 'pi', timeout: 'not-a-number' }, deps);

        expect(code).toBe(2);
        expect(errors.some((e) => e.includes('Invalid --timeout=not-a-number'))).toBe(true);
        expect(runner.runPromptCommand.mock.calls.length).toBe(0);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService.runCapture
// ---------------------------------------------------------------------------

describe('AgentService.runCapture', () => {
    test('returns exitCode 0 and answer text on success', async () => {
        const svc = makeService();
        const { deps } = mockDeps(makeRunResult({ stdout: 'the agent answer' }));
        const result = await svc.runCapture('hello', { agent: 'pi' }, deps);
        expect(result.exitCode).toBe(0);
        expect(result.answer).toBe('the agent answer');
    });

    test('returns exitCode 3 on non-zero agent exit', async () => {
        const svc = makeService();
        const { deps } = mockDeps(makeRunResult({ exitCode: 1, stdout: 'partial output' }));
        const result = await svc.runCapture('hello', { agent: 'pi' }, deps);
        expect(result.exitCode).toBe(3);
        expect(result.answer).toBe('partial output');
    });

    test('returns exitCode 3 on signal termination', async () => {
        const svc = makeService();
        const { deps } = mockDeps(makeRunResult({ exitCode: null, signal: 'SIGTERM', stdout: '' }));
        const result = await svc.runCapture('hello', { agent: 'pi' }, deps);
        expect(result.exitCode).toBe(3);
        expect(result.answer).toBe('');
    });

    // An A2A drain runs through runCapture (1515); its cancel signal must reach the child exactly
    // as run() forwards it (1422 R2), or `:cancel` waits out a child that never dies.
    test('forwards the cancel signal to the dispatched child', async () => {
        const svc = makeService();
        const { deps, runner } = mockDeps(makeRunResult({ stdout: '' }));
        const cancel = new AbortController();
        cancel.abort();
        await svc.runCapture('hello', { agent: 'pi' }, { ...deps, signal: cancel.signal });
        const opts = (runner.runPromptCommand.mock.calls[0] as unknown[])[2] as { signal?: AbortSignal };
        expect(opts.signal?.aborted).toBe(true);
    });

    test('returns exitCode 2 on validation error (missing prompt)', async () => {
        const svc = makeService();
        const result = await svc.runCapture(undefined, {});
        expect(result.exitCode).toBe(2);
        expect(result.answer).toBe('');
    });

    test('returns exitCode 2 on invalid mode', async () => {
        const svc = makeService();
        const result = await svc.runCapture('hello', { mode: 'xml' });
        expect(result.exitCode).toBe(2);
        expect(result.answer).toBe('');
    });

    test('suppresses all output — no diagnostics, no errors', async () => {
        const { lines, errors, output } = captureOutput();
        // Pin `pi` as a configured executor so no bare-binary transition warning is
        // warranted — silence must come from runCapture, not from a warm warn-once marker.
        const svc = makeService({}, output, {
            executors: [{ name: 'pi', agent: 'pi', tier: 'standard', disabled: false }],
        } as AgentConfig);
        const { deps } = mockDeps(makeRunResult({ stdout: 'answer' }));
        await svc.runCapture('hello', { agent: 'pi' }, deps);
        expect(lines.length).toBe(0);
        expect(errors.length).toBe(0);
    });

    test('suppresses Tier-2 warning even without --json', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output);
        const runResult = makeRunResult();
        const runner = {
            runPromptCommand: mock(() => Promise.resolve(runResult)),
        } as unknown as AgentRunDeps['runner'];
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({
                    name: 'antigravity',
                    installed: true,
                    version: '2.0.0',
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() =>
                Promise.resolve({
                    agent: 'antigravity',
                    installed: true,
                    version: '2.0.0',
                    authenticated: 'authenticated',
                    usable: true,
                    tier: 2 as const,
                    channels: [],
                    error: null,
                }),
            ),
        } as unknown as AgentRunDeps['doctorRunner'];
        const deps: AgentRunDeps = { runner, detector, doctorRunner };
        await svc.runCapture('hello', { agent: 'antigravity' }, deps);
        expect(errors.some((e) => e.includes('Tier-2 agent'))).toBe(false);
    });

    test('uses buffered output policy (captured stdout returned)', async () => {
        const svc = makeService();
        const { deps, runner } = mockDeps(makeRunResult({ stdout: 'captured via buffered mode' }));
        const result = await svc.runCapture('hello', { agent: 'pi' }, deps);
        expect(result.answer).toBe('captured via buffered mode');
        // Verify runner was called (dispatch happened)
        expect(runner.runPromptCommand).toHaveBeenCalledTimes(1);
    });

    // R2b (G2): durationMs/signal/stderr must be forwarded, not discarded — the
    // agent.run action's timeout/failure handoff artifact depends on them.
    test('forwards durationMs on success', async () => {
        const svc = makeService();
        const { deps } = mockDeps(makeRunResult({ stdout: 'ok', durationMs: 12345 }));
        const result = await svc.runCapture('hello', { agent: 'pi' }, deps);
        expect(result.durationMs).toBe(12345);
    });

    test('forwards signal and stderr on a killed (timeout) run', async () => {
        const svc = makeService();
        const { deps } = mockDeps(
            makeRunResult({
                exitCode: null,
                signal: 'SIGKILL',
                stdout: 'partial',
                stderr: 'oops',
                durationMs: 1_800_000,
            }),
        );
        const result = await svc.runCapture('hello', { agent: 'pi' }, deps);
        expect(result.exitCode).toBe(3);
        expect(result.signal).toBe('SIGKILL');
        expect(result.stderr).toBe('oops');
        expect(result.durationMs).toBe(1_800_000);
    });

    test('signal is undefined (not present) on a normal non-zero exit', async () => {
        const svc = makeService();
        const { deps } = mockDeps(makeRunResult({ exitCode: 1, stdout: 'partial' }));
        const result = await svc.runCapture('hello', { agent: 'pi' }, deps);
        expect(result.signal).toBeUndefined();
    });

    test('validation failure (missing prompt) returns no duration/signal/stderr', async () => {
        const svc = makeService();
        const result = await svc.runCapture(undefined, {});
        expect(result.durationMs).toBeUndefined();
        expect(result.signal).toBeUndefined();
        expect(result.stderr).toBeUndefined();
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService.runTraced — task 0295
// ---------------------------------------------------------------------------

describe('AgentService.runTraced', () => {
    test('direct and workflow dispatch use the same correlated lifecycle without double-counting', async () => {
        const eventBus = new EventBus<Record<string, (event: unknown) => void>>();
        const directEvents: AgentExecutionEvent[] = [];
        eventBus.on('agent.execution', (event) => directEvents.push(event as AgentExecutionEvent));
        const service = new AgentService({
            cwd: process.cwd(),
            env: { API_TOKEN: 'configured-secret' },
            output: nullOutput(),
            events: eventBus,
        });
        const { deps, runner } = mockDeps();
        runner.runPromptCommand.mockImplementation(
            (_agent: unknown, _prompt: unknown, options: { onOutput?: (output: unknown) => void }) => {
                options.onOutput?.({
                    stream: 'stdout',
                    chunk: 'live configured-secret',
                    timestamp: new Date().toISOString(),
                });
                return Promise.resolve(makeRunResult({ stdout: 'live configured-secret final' }));
            },
        );

        await service.run('direct prompt', { agent: 'pi', 'run-id': 'direct-run' }, deps);
        // Task 1273: phase marks ride `fleet.phase.*`, never the `agent.execution` stream.
        expect(directEvents.map((event) => event.kind)).toEqual(['started', 'output', 'finished']);
        expect(directEvents.every((event) => event.runId === 'direct-run')).toBe(true);
        expect(JSON.stringify(directEvents)).not.toContain('configured-secret');

        const workflowEvents: AgentExecutionEvent[] = [];
        await service.runTraced('workflow prompt', { agent: 'pi' }, deps, {
            correlation: { runId: 'workflow-run', actionId: 'action-1', executionId: 'execution-1' },
            observer: (event) => workflowEvents.push(event),
            heartbeatMs: 0,
        });
        // Task 1273: the workflow observer additionally receives the lifecycle phase marks.
        // The mock publishes no pid, so process-ready is absent here; first-output precedes
        // the delivered output event (the mark fires at first enqueue) and terminal lands
        // just before the finished outcome.
        expect(workflowEvents.map((event) => event.kind)).toEqual(['started', 'phase', 'output', 'phase', 'finished']);
        expect(workflowEvents.every((event) => event.actionId === 'action-1')).toBe(true);
    });

    test('redacts prompt-bearing argv and translated source before trace persistence (R1)', async () => {
        const svc = makeService();
        const deps = makeSimpleDeps('pi');
        const secret = 'api_key=do-not-persist-this';
        const result = await svc.runTraced(`/sp:dev-run 0295 --auto --description ${secret}`, { agent: 'pi' }, deps);

        expect(result.exitCode).toBe(0);
        expect(result.invocation).toBeDefined();
        const serialized = JSON.stringify(result.invocation);
        expect(serialized).not.toContain('do-not-persist-this');
        expect(result.invocation?.argv).toContain('/skill:sp-dev-run 0295 --auto [redacted] [redacted]');
        expect(result.invocation?.translatedFrom).toBe('/sp:dev-run 0295 --auto [redacted] [redacted]');
        expect(result.invocation?.outputMode).toBe('pipe');
        expect(result.invocation?.stdinInteractive).toBe(false);
    });

    test('fully redacts an ordinary prose prompt from traced argv (R1)', async () => {
        const svc = makeService();
        const deps = makeSimpleDeps('pi');
        const prompt = 'Investigate customer password swordfish in the failing request';
        const result = await svc.runTraced(prompt, { agent: 'pi' }, deps);

        const serialized = JSON.stringify(result.invocation);
        expect(serialized).not.toContain('swordfish');
        expect(result.invocation?.argv).toContain(`[redacted prompt: ${prompt.length} chars]`);
    });

    // R2/R3 (task 0295): runTraced must (R2) translate Claude-style slash
    // commands to the agent's dialect, force buffered/non-interactive stdin so
    // the subprocess can never stall on a TTY, and (R3) map a killed/timed-out
    // continuation to exit 3 without stalling. Exercised via a mock runner that
    // mirrors the real omp shim argv contract — no `omp` subprocess is spawned,
    // so the test is deterministic on GHA Linux (no PATH/fixture/TTY drift).
    test('bounded OMP fixture distinguishes translation, non-TTY stdin, and stale continuation (R2/R3)', async () => {
        // Mock runner mirrors ompShim.getPromptCommand (ts-ai-runner): fresh run
        // emits `--no-session -p <input> --mode text`; continue drops
        // `--no-session` and appends `-c`. It returns the observed prompt +
        // flags as JSON stdout so the assertions inspect what the agent would
        // have seen, exactly as the /bin/sh fixture did — minus the subprocess.
        const buildPromptCommand = mock((_agent: string, options: { input?: string; continue?: boolean }) => {
            const args: string[] = [];
            if (options.continue !== true) args.push('--no-session');
            args.push('-p', options.input ?? '');
            if (options.continue === true) args.push('-c');
            args.push('--mode', 'text');
            return { command: 'omp', args };
        });
        const runPromptCommand = mock(async (_agent: string, options: { input?: string; continue?: boolean }) => {
            const payload = JSON.stringify({
                prompt: options.input ?? '',
                stdinInteractive: false,
                continue: options.continue === true,
                noSession: options.continue !== true,
            });
            // Stale-continuation path: simulate a timeout-kill. runTraced maps
            // any non-zero/null exit (including signal-killed) to 3.
            if (options.continue === true) {
                return {
                    exitCode: null,
                    signal: 'SIGTERM',
                    stdout: payload,
                    stderr: '',
                    durationMs: 500,
                } satisfies AgentRunResult;
            }
            return {
                exitCode: 0,
                stdout: payload,
                stderr: '',
                durationMs: 10,
            } satisfies AgentRunResult;
        });
        const deps: AgentRunDeps = {
            runner: { buildPromptCommand, runPromptCommand } as unknown as AgentRunDeps['runner'],
            detector: {
                detectOne: mock(() =>
                    Promise.resolve({ name: 'omp', installed: true, version: 'fixture', channels: [], error: null }),
                ),
            } as unknown as AgentRunDeps['detector'],
            doctorRunner: {
                runOne: mock(() => Promise.resolve(mockDoctorResult({ agent: 'omp', installed: true, usable: true }))),
            } as unknown as AgentRunDeps['doctorRunner'],
        };

        const svc = makeService();
        const prompt = '/sp:dev-run 0295 --mode implement --auto';

        // R2: fresh dispatch translates the slash command and runs non-interactively.
        const fresh = await svc.runTraced(prompt, { agent: 'omp', timeout: '15000' }, deps);
        expect(fresh.exitCode).toBe(0);
        const freshObservation = JSON.parse(fresh.stdout) as {
            prompt: string;
            stdinInteractive: boolean;
            continue: boolean;
            noSession: boolean;
        };
        expect(freshObservation).toEqual({
            prompt: '/skill:sp-dev-run 0295 --mode implement --auto',
            stdinInteractive: false,
            continue: false,
            noSession: true,
        });
        expect(fresh.invocation).toMatchObject({
            continue: false,
            // H83 R5 / 0448: nonInteractive uses pipe-no-TTY (live onOutput), not stream.
            outputMode: 'pipe',
            stdinInteractive: false,
        });

        // R3: a killed continuation maps to exit 3 promptly, with the argv
        // shape proving `--no-session` was dropped for resume mode.
        const startedAt = Date.now();
        const stale = await svc.runTraced(prompt, { agent: 'omp', continue: true, timeout: '500' }, deps);
        const elapsedMs = Date.now() - startedAt;
        expect(stale.exitCode).toBe(3);
        expect(elapsedMs).toBeLessThan(2000);
        expect(JSON.parse(stale.stdout)).toMatchObject({ continue: true });
        expect(stale.invocation?.continue).toBe(true);
        expect(stale.invocation?.argv).toContain('-c');
        expect(stale.invocation?.argv).not.toContain('--no-session');
    });

    // R7 (task 0414): the core claim — chunks are observed during a buffered
    // run because runTraced threads onOutput into the executor call. Must fail
    // if the onOutput wiring is ever removed.
    test('passes onOutput to the executor on the runTraced path (R7 core claim)', async () => {
        const svc = makeService();
        const { deps, runner } = mockDeps();
        await svc.runTraced('prompt', { agent: 'pi' }, deps);
        const callArgs = runner.runPromptCommand.mock.calls[0] as [
            string,
            unknown,
            { onOutput?: (output: unknown) => void } | undefined,
        ];
        expect(typeof callArgs[2]?.onOutput).toBe('function');
    });

    // R3 mutation check (task 0414 / H83 R5): the pipeline path must never
    // re-expose a TTY to the child. nonInteractive uses pipe-no-TTY; if that
    // contract is dropped for stream-inherit, outputMode flips and
    // stdinInteractive may become true — these assertions catch the regression.
    test('non-interactive contract keeps the child TTY-blind (R3 mutation check)', async () => {
        const svc = makeService();
        const deps = makeSimpleDeps('pi');
        const result = await svc.runTraced('/sp:dev-run 0414 --mode implement --auto', { agent: 'pi' }, deps);
        expect(result.invocation?.outputMode).toBe('pipe');
        expect(result.invocation?.stdinInteractive).toBe(false);
    });

    // R5 (task 0414): observability must be best-effort — an observer that
    // throws must not interrupt or fail the agent run.
    test('a throwing observer never fails the run (R5)', async () => {
        const svc = makeService();
        const deps = makeSimpleDeps('pi');
        const result = await svc.runTraced('hello', { agent: 'pi' }, deps, {
            observer: () => {
                throw new Error('observer exploded');
            },
            heartbeatMs: 0,
        });
        expect(result.exitCode).toBe(0);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService.resolve
// ---------------------------------------------------------------------------

describe('AgentService.resolve', () => {
    test('explicit agent resolves ok', async () => {
        const svc = makeService();
        const { deps } = mockDeps();
        const result = await svc.resolve({ agent: 'pi' }, deps);
        expect(result.ok).toBe(true);
        if (result.ok) expect(result.agent).toBe('pi');
    });

    test('unknown agent resolves not ok', async () => {
        const svc = makeService();
        const result = await svc.resolve({ agent: 'not-an-agent' });
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.exitCode).toBe(2);
    });

    test('G5 regression: omitted --agent resolves ok (omit path unchanged)', async () => {
        const svc = makeService();
        const { deps } = mockDeps();
        const result = await svc.resolve({}, deps);
        expect(result.ok).toBe(true);
    });

    test('0894 R1: run-scoped pin (pinResolved=true) skips the doctor walk; unpinned probes', async () => {
        // The precheck/start doctor walk already established usability for this
        // run — the per-stage resolution must not re-probe, or the pin saves
        // nothing (every stage would re-run the same doctor call).
        const svc = makeService({}, nullOutput(), {
            executors: [{ name: 'omp-zai', agent: 'omp', model: 'zai/glm-5.2', disabled: false }],
        });
        const { deps, doctor } = mockDeps();
        const pinned = await svc.resolve({ agent: 'omp-zai', pinResolved: 'true' }, deps);
        expect(pinned.ok).toBe(true);
        expect(doctor.runOne.mock.calls.length).toBe(0);
        const unpinned = await svc.resolve({ agent: 'omp-zai' }, deps);
        expect(unpinned.ok).toBe(true);
        expect(doctor.runOne.mock.calls.length).toBeGreaterThan(0);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService — phase-aware auto resolution with executor profiles (0126)
// ---------------------------------------------------------------------------
// These exercise the `run`/`executeRun` path (the only path that threads the
// prompt → phase). The resolved agent + model are observed via the agent name
// passed to runPromptCommand and the model in PromptOptions.

/** Build a service with an `agent` config block threaded in. */
function makeConfiguredService(
    agentConfig: AgentConfig,
    env: Record<string, string | undefined> = {},
    roles?: ReadonlyMap<string, AgentRoleDefinition>,
    output: AgentServiceOutput = nullOutput(),
) {
    return new AgentService({ cwd: process.cwd(), env, output, agentConfig, ...(roles ? { roles } : {}) });
}

/** Layer-1 role map mirroring `plugins/sp/references/roles.md` (0535), stages included. */
function roleMap(): Map<string, AgentRoleDefinition> {
    return new Map<string, AgentRoleDefinition>([
        ['scribe', { tier: 'cheap', stages: ['changelog'] }],
        ['coder', { tier: 'standard', stages: ['implement', 'test', 'wrap'] }],
        ['reviewer', { tier: 'capable-1', stages: ['verify', 'review', 'dogfood'] }],
        ['planner', { tier: 'capable-2', stages: ['plan', 'refine', 'brainstorm'] }],
    ]);
}

/**
 * Deps whose doctor reports per-agent usability from a map (default: usable).
 * Captures the agent + PromptOptions passed to runPromptCommand for assertions.
 */
function mockResolutionDeps(usableByAgent: Record<string, boolean> = {}) {
    const runner = { runPromptCommand: mock(() => Promise.resolve(makeRunResult())) };
    const detector = {
        detectOne: mock(() =>
            Promise.resolve({ name: 'omp', installed: true, version: '1.0.0', channels: [], error: null }),
        ),
    };
    const usable = (agent: string) => usableByAgent[agent] ?? true;
    const doctor = {
        runOne: mock((agent: string) =>
            Promise.resolve(mockDoctorResult({ agent, installed: usable(agent), usable: usable(agent) })),
        ),
        runAll: mock(() =>
            Promise.resolve(TIER1_PRIORITY.map((name: string) => mockDoctorResult({ agent: name, usable: true }))),
        ),
    };
    return {
        deps: {
            runner: runner as unknown as AgentRunDeps['runner'],
            detector: detector as unknown as AgentRunDeps['detector'],
            doctorRunner: doctor as unknown as AgentRunDeps['doctorRunner'],
        },
        runner,
    };
}

/** The agent name passed to the (single) runPromptCommand call. */
function resolvedAgent(runner: { runPromptCommand: ReturnType<typeof mock> }): string {
    return runner.runPromptCommand.mock.calls[0]?.[0] as string;
}

/** The model from the PromptOptions passed to runPromptCommand. */
function resolvedModel(runner: { runPromptCommand: ReturnType<typeof mock> }): string | undefined {
    return (runner.runPromptCommand.mock.calls[0]?.[1] as { model?: string } | undefined)?.model;
}

describe('AgentService phase-aware auto resolution', () => {
    // First Tier-1 agent in priority order — the legacy-fallback expectation.
    const firstPriority = TIER1_PRIORITY[0] as string;
    // agent.default is a role (0542): coder floors at standard → omp, the only standard executor.
    const fullConfig: AgentConfig = {
        default: 'coder',
        executors: [
            { name: 'omp', agent: 'omp', tier: 'standard', disabled: false },
            { name: 'omp-zai', agent: 'omp', model: 'zai//glm-5.2', tier: 'capable-1', disabled: false },
            { name: 'claude', agent: 'claude', tier: 'capable-1', disabled: false },
        ],
    };

    test('R1: slash-command auto resolves via stage/default without default-by-phase (0452)', async () => {
        const svc = makeConfiguredService(fullConfig, {}, roleMap());
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('/sp:dev-run 0126 --auto', { agent: 'auto', json: true }, deps);
        expect(code).toBe(0);
        // No default-by-phase: stage model_policy or agent.default → omp (no zai model force)
        expect(resolvedAgent(runner)).toBe('omp');
    });

    test('R2: no phase match falls back to the default executor', async () => {
        const svc = makeConfiguredService(fullConfig, {}, roleMap());
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'auto', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('omp');
        expect(resolvedModel(runner)).toBeUndefined();
    });

    test('R3: legacy config (no executors / phase map) keeps Tier-1 priority behavior', async () => {
        const svc = makeConfiguredService({});
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'auto', json: true }, deps);
        expect(code).toBe(0);
        // First usable Tier-1 in priority order.
        expect(resolvedAgent(runner)).toBe(firstPriority);
    });

    test('absent agentConfig entirely → Tier-1 priority behavior', async () => {
        const svc = makeService();
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('/sp:dev-run 0126', { agent: 'auto', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe(firstPriority);
    });

    test('R2 (0542): a pre-0126 bare-agent `{ default: <agent> }` fails naming both accepted sets', async () => {
        // The old contract — `default` resolves as a legacy direct agent name — is
        // retired by 0542 R2: the value domain moved to roles. A bare agent name
        // that is neither a role nor a configured executor now fails loudly.
        const svc = makeConfiguredService({ default: 'pi' });
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('/sp:dev-run 0126', { agent: 'auto', json: true }, deps);
        expect(code).toBe(2);
        expect(resolvedAgent(runner)).toBeUndefined();
        expect(runner.runPromptCommand).not.toHaveBeenCalled();
    });

    test('R6: explicit --model overrides the executor model override', async () => {
        const svc = makeConfiguredService(fullConfig, {}, roleMap());
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'omp-zai', model: 'my-model', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('omp');
        expect(resolvedModel(runner)).toBe('my-model');
    });

    test('R4 (0536): prompt text never derives a stage — every slash surface form resolves like free text', async () => {
        // `extractPhase` is retired (0536 R4): a slash command in the prompt must
        // not change resolution. Each per-agent surface form (claude /sp:,
        // opencode/gemini /sp-, pi/omp /skill:sp-, codex $sp-, plus rd3 variants)
        // and a free-text prompt resolve identically through agent.default — the
        // role (or default) is the selector, never the prompt text.
        const prompts = [
            '/sp:dev-run 0126', // claude
            '/sp-dev-run 0126', // opencode / gemini
            '/skill:sp-dev-run 0126', // pi / omp
            '$sp-dev-run 0126', // codex
            '/rd3:dev-run 0126', // rd3 claude
            '/rd3-dev-run 0126', // rd3 opencode / gemini
            '/skill:rd3-dev-run 0126', // rd3 pi / omp
            '$rd3-dev-run 0126', // rd3 codex
            'implement task X', // free text
        ];
        for (const prompt of prompts) {
            const svc = makeConfiguredService(fullConfig, {}, roleMap());
            const { deps, runner } = mockResolutionDeps();
            const code = await svc.run(prompt, { agent: 'auto', json: true }, deps);
            expect(code, `prompt=${prompt}`).toBe(0);
            // No stage derived from the text → default executor 'omp'.
            expect(resolvedAgent(runner), `prompt=${prompt}`).toBe('omp');
        }
    });

    test('a translated non-sp/rd3 skill prompt yields no phase (falls back to default)', async () => {
        const svc = makeConfiguredService(fullConfig, {}, roleMap());
        const { deps, runner } = mockResolutionDeps();
        // `/skill:other-thing` is not an sp/rd3 command → no phase → default executor.
        const code = await svc.run('/skill:other-thing 0126', { agent: 'auto', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('omp');
        expect(resolvedModel(runner)).toBeUndefined();
    });

    test('R8: explicit --agent name does not consult phase config', async () => {
        const svc = makeConfiguredService(fullConfig, {}, roleMap());
        const { deps, runner } = mockResolutionDeps();
        // dev-run maps to omp-zai, but an explicit agent must win with no model override.
        const code = await svc.run('/sp:dev-run 0126', { agent: 'claude', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('claude');
        expect(resolvedModel(runner)).toBeUndefined();
    });

    test('R12: prompt-less resolve() derives no phase and uses default → priority', async () => {
        const svc = makeConfiguredService(fullConfig, {}, roleMap());
        const { deps } = mockResolutionDeps();
        const result = await svc.resolve({ agent: 'auto' }, deps);
        expect(result.ok).toBe(true);
        if (result.ok) {
            // No prompt → no phase → default executor 'omp' (not the dev-run model override).
            expect(result.agent).toBe('omp');
            expect(result.model).toBeUndefined();
            expect(result.source).toBe('default');
        }
    });

    test('an agent.default naming an executor fails with an actionable error (shim removed)', async () => {
        const svc = makeConfiguredService(
            { default: 'claude', executors: [{ name: 'claude', agent: 'claude', disabled: false }] },
            {},
            roleMap(),
        );
        const { deps, runner } = mockResolutionDeps();
        const result = await svc.resolve({ agent: 'auto' }, deps);
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.exitCode).toBe(2);
            expect(result.message).toContain("agent.default 'claude' names a configured executor");
            expect(result.message).toContain("set agent.default to a role such as 'coder'");
        }
        expect(runner.runPromptCommand).not.toHaveBeenCalled();
    });
});

describe('AgentService executor-aware explicit --agent (0346)', () => {
    // Same fixture as phase-aware auto: omp + omp-zai + claude executors,
    // with omp-zai and claude both shadowing bare-binary names.
    const cfg: AgentConfig = {
        executors: [
            { name: 'omp', agent: 'omp', disabled: false },
            { name: 'omp-zai', agent: 'omp', model: 'zai//glm-5.2', disabled: false },
            { name: 'claude', agent: 'claude', disabled: false },
        ],
    };

    test('R5: --agent <executor-name> resolves to that executor with model override', async () => {
        const svc = makeConfiguredService(cfg);
        const { deps, runner } = mockResolutionDeps();
        // Plain prompt, explicit selector — no phase routing involved.
        const code = await svc.run('plain prompt', { agent: 'omp-zai', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('omp');
        expect(resolvedModel(runner)).toBe('zai//glm-5.2');
    });

    test('R3 collision: --agent <shared-name> resolves to the executor, not the bare binary', async () => {
        const svc = makeConfiguredService(cfg);
        const { deps, runner } = mockResolutionDeps();
        // 'claude' is both a bare binary and an executor entry; executor wins.
        const code = await svc.run('plain prompt', { agent: 'claude', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('claude');
        // The executor entry has no model override; none propagates.
        expect(resolvedModel(runner)).toBeUndefined();
    });

    test('R2 no-regression: --agent <bare-binary> with no matching executor still resolves', async () => {
        const svc = makeConfiguredService(cfg);
        const { deps, runner } = mockResolutionDeps();
        // 'pi' is a canonical agent with no executor entry — legacy direct path.
        const code = await svc.run('plain prompt', { agent: 'pi', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('pi');
        expect(resolvedModel(runner)).toBeUndefined();
    });

    test('explicit --agent still ignores phase mapping (R8 preserved)', async () => {
        const svc = makeConfiguredService(cfg);
        const { deps, runner } = mockResolutionDeps();
        // dev-run maps to omp-zai, but an explicit agent must win with no model override.
        const code = await svc.run('/sp:dev-run 0126', { agent: 'claude', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('claude');
        expect(resolvedModel(runner)).toBeUndefined();
    });

    test('explicit --agent <unknown> exits 2 and the diagnostic lists available executors (R8, task 0413)', async () => {
        const svc = makeConfiguredService(cfg);
        const { deps } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'not-a-name', json: true }, deps);
        expect(code).toBe(2);
    });

    test('R8 (task 0413): unknown --agent error message lists every configured executor', async () => {
        const { lines, errors, output } = captureOutput();
        const svc = new AgentService({ cwd: process.cwd(), env: {}, output, agentConfig: cfg });
        const { deps } = mockResolutionDeps();
        await svc.run('plain prompt', { agent: 'not-a-name', json: true }, deps);
        // Under --json, the dispatch failure is a single agent-resolution envelope (R5).
        const envelope = JSON.parse(lines[0] ?? '{}');
        expect(envelope.error?.code).toBe('agent-resolution');
        expect(errors).toEqual([]);
        // The message must name the offending value AND list available executors
        // so a typo is recoverable rather than an opaque "Unknown agent".
        const diag = envelope.error?.message ?? '';
        expect(diag).toContain("Unknown agent: 'not-a-name'");
        expect(diag).toContain('omp');
        expect(diag).toContain('omp-zai');
        expect(diag).toContain('claude');
        expect(diag).toContain('inline');
    });

    test('R3 (0687): --agent inline substitutes tier resolution with a warning and spawns', async () => {
        const { errors, output } = captureOutput();
        const svc = new AgentService({ cwd: process.cwd(), env: {}, output, agentConfig: cfg });
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'inline', json: true }, deps);
        // 0687 R3: an `inline` request reaching AgentService is by definition on a
        // headless dispatch surface; resolution substitutes tier resolution and
        // warns once instead of failing with the retired frozen message.
        expect(code).toBe(0);
        expect(runner.runPromptCommand).toHaveBeenCalledTimes(1);
        expect(errors.join('\n')).toContain('--agent inline requested on a headless surface');
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService — role routing (0536)
// ---------------------------------------------------------------------------
// `--agent` takes a role (scribe|coder|reviewer|planner) from
// `plugins/sp/references/roles.md`; a role selects the *starting* tier and
// resolution begins at that tier's cheapest eligible executor (R1). An explicit
// executor name remains a permanent pin that beats role routing (R2). A value
// that is neither a role, a configured executor, nor a bare binary is rejected
// before any spawn (R3). Prompt-regex phase detection is gone (R4).

describe('AgentService role routing (0536)', () => {
    const roleCfg: AgentConfig = {
        executors: [
            { name: 'cheap-exec', agent: 'pi', tier: 'cheap', disabled: false },
            { name: 'std-exec', agent: 'pi', tier: 'standard', disabled: false },
            { name: 'cap1-exec', agent: 'claude', tier: 'capable-1', disabled: false },
        ],
    };

    function envelopeJson(output: { lines: string[]; errors: string[] }): Record<string, unknown> {
        const line = output.lines.find((l) => l.includes('"exitCode"'));
        expect(line, 'expected a JSON envelope line').toBeDefined();
        return JSON.parse(line ?? '') as Record<string, unknown>;
    }

    test('R1: --agent reviewer starts from the reviewer tier (capable-1) and picks the cheapest eligible executor', async () => {
        const { lines, errors, output } = captureOutput();
        const svc = makeConfiguredService(roleCfg, {}, roleMap(), output);
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'reviewer', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('claude');
        const resolved = envelopeJson({ lines, errors }).resolved as Record<string, unknown>;
        expect(resolved.role).toBe('reviewer');
        expect(resolved.tier).toBe('capable-1');
        expect(resolved.executor).toBe('cap1-exec');
        expect(resolved.agent).toBe('claude');
        expect(resolved.source).toBe('role');
    });

    test('a role whose folded stages span tiers routes through the highest floor, never a cheaper one', async () => {
        // coder folds implement/test/wrap — all `standard`. Picking the max min_tier
        // (not stages[0]) is what guarantees a reordered roles.md cannot silently
        // downgrade a role's starting tier.
        const { lines, errors, output } = captureOutput();
        const svc = makeConfiguredService(roleCfg, {}, roleMap(), output);
        const { deps } = mockResolutionDeps();

        await svc.run('plain prompt', { agent: 'auto', role: 'coder', json: true }, deps);

        const resolved = envelopeJson({ lines, errors }).resolved as Record<string, unknown>;
        expect(resolved.tier).toBe('standard');
    });

    test('R1: --agent coder floors at standard — the cheap executor is not eligible', async () => {
        const svc = makeConfiguredService(roleCfg, {}, roleMap());
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'coder', json: true }, deps);
        expect(code).toBe(0);
        // Cheapest eligible for standard is std-exec (pi), not cheap-exec.
        expect(resolvedAgent(runner)).toBe('pi');
    });

    test('R1: --agent scribe floors at cheap — the cheapest executor wins', async () => {
        const svc = makeConfiguredService(roleCfg, {}, roleMap());
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'scribe', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('pi');
    });

    test('R1: no executor at the role tier → exit 1 naming the role and tier', async () => {
        const svc = makeConfiguredService(
            { executors: [{ name: 'cheap-exec', agent: 'pi', tier: 'cheap', disabled: false }] },

            {},
            roleMap(),
        );
        const { deps } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'planner', json: true }, deps);
        expect(code).toBe(1);
    });

    test('R2: an explicit executor pin beats role routing and emits no deprecation warning', async () => {
        const { lines, errors, output } = captureOutput();
        const svc = makeConfiguredService(roleCfg, {}, roleMap(), output);
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'cap1-exec', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('claude');
        const resolved = envelopeJson({ lines, errors }).resolved as Record<string, unknown>;
        // The pin is the executor — not a role-resolved choice; both values ride the envelope.
        expect(resolved.executor).toBe('cap1-exec');
        expect(resolved.agent).toBe('claude');
        expect(resolved.source).toBe('explicit');
        expect(resolved.role).toBeUndefined();
        expect(errors.join('\n')).not.toMatch(/deprecat/i);
    });

    test('0538 R2: --agent auto plus a declared role resolves from the declared role tier', async () => {
        const { lines, errors, output } = captureOutput();
        const svc = makeConfiguredService(roleCfg, {}, roleMap(), output);
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'auto', role: 'reviewer', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('claude');
        const resolved = envelopeJson({ lines, errors }).resolved as Record<string, unknown>;
        expect(resolved.role).toBe('reviewer');
        expect(resolved.tier).toBe('capable-1');
        expect(resolved.executor).toBe('cap1-exec');
        expect(resolved.source).toBe('role');
    });

    test('0538 R2: an explicit pin plus a declared role runs the pin and records the role for attribution', async () => {
        const { lines, errors, output } = captureOutput();
        const svc = makeConfiguredService(roleCfg, {}, roleMap(), output);
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'cap1-exec', role: 'reviewer', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('claude');
        const resolved = envelopeJson({ lines, errors }).resolved as Record<string, unknown>;
        expect(resolved.executor).toBe('cap1-exec');
        expect(resolved.source).toBe('explicit');
        expect(resolved.role).toBe('reviewer');
        expect(errors.join('\n')).not.toMatch(/deprecat/i);
    });

    test('0538 R1: an unknown declared role fails loudly naming the vocabulary', async () => {
        const { lines, output } = captureOutput();
        const svc = makeConfiguredService(roleCfg, {}, roleMap(), output);
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'auto', role: 'sorcerer', json: true }, deps);
        expect(code).toBe(2);
        expect(runner.runPromptCommand).not.toHaveBeenCalled();
        const envelope = JSON.parse(lines[0] ?? '{}');
        expect(envelope.error?.message).toContain("Unknown declared role: 'sorcerer'");
    });

    test('R3: an unknown value exits 2 naming both accepted sets, and nothing spawns', async () => {
        const { lines, output } = captureOutput();
        const svc = makeConfiguredService(roleCfg, {}, roleMap(), output);
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'not-a-name', json: true }, deps);
        expect(code).toBe(2);
        expect(runner.runPromptCommand).not.toHaveBeenCalled();
        const diag = JSON.parse(lines[0] ?? '{}').error?.message ?? '';
        expect(diag).toContain("Unknown agent: 'not-a-name'");
        expect(diag).toContain('role');
        expect(diag).toContain('scribe');
        expect(diag).toContain('configured executor');
        expect(diag).toContain('inline');
    });

    test('R3: a bare coding-agent binary name warns once and runs under the registered shim', async () => {
        const { errors, output } = captureOutput();
        const svc = makeConfiguredService(roleCfg, {}, roleMap(), output);
        // 'hermes' is a canonical agent with no executor entry → bare-binary shim path.
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'hermes', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('hermes');
        const warnings = errors.filter((e) => e.includes('bare coding-agent binary name'));
        expect(warnings).toHaveLength(1);
        // Warn once, not per dispatch: a second run with the same name stays silent.
        const code2 = await svc.run('plain prompt', { agent: 'hermes', json: true }, deps);
        expect(code2).toBe(0);
        expect(errors.filter((e) => e.includes('bare coding-agent binary name'))).toHaveLength(1);
    });

    test('R4: a free-text prompt with --agent coder resolves the same tier as the equivalent slash command', async () => {
        const svcSlash = makeConfiguredService(roleCfg, {}, roleMap());
        const { deps: deps1, runner: runner1 } = mockResolutionDeps();
        const code1 = await svcSlash.run('/sp:dev-run 0126 --auto', { agent: 'coder', json: true }, deps1);
        const svcFree = makeConfiguredService(roleCfg, {}, roleMap());
        const { deps: deps2, runner: runner2 } = mockResolutionDeps();
        const code2 = await svcFree.run('implement task X', { agent: 'coder', json: true }, deps2);
        expect(code1).toBe(0);
        expect(code2).toBe(0);
        // Both resolve through the coder role's tier → the same executor.
        expect(resolvedAgent(runner1)).toBe('pi');
        expect(resolvedAgent(runner2)).toBe('pi');
    });

    test('R4: --agent auto with a slash prompt no longer derives a stage', async () => {
        const svc = makeConfiguredService(roleCfg, {}, roleMap());
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('/sp:dev-changelog', { agent: 'auto', json: true }, deps);
        expect(code).toBe(0);
        // No stage, no default → Tier-1 priority (pi), NOT the changelog stage's cheap executor.
        expect(resolvedAgent(runner)).toBe(TIER1_PRIORITY[0] as string);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService — role propagation across fan-out (0551)
// ---------------------------------------------------------------------------
// A dispatched subagent that declares its own role resolves through that
// role's tier (declared wins); with nothing declared it inherits the
// dispatcher's effective role via SPUR_ROLE. The effective role and its
// origin ('declared' | 'inherited') ride the --json envelope per dispatched
// subagent (R3).

describe('AgentService role propagation (0551)', () => {
    const roleCfg: AgentConfig = {
        executors: [
            { name: 'cheap-exec', agent: 'pi', tier: 'cheap', disabled: false },
            { name: 'std-exec', agent: 'pi', tier: 'standard', disabled: false },
            { name: 'cap1-exec', agent: 'claude', tier: 'capable-1', disabled: false },
        ],
    };

    function envelopeJson(output: { lines: string[]; errors: string[] }): Record<string, unknown> {
        const line = output.lines.find((l) => l.includes('"exitCode"'));
        expect(line, 'expected a JSON envelope line').toBeDefined();
        return JSON.parse(line ?? '') as Record<string, unknown>;
    }

    test("R1: a declared role beats the inherited SPUR_ROLE — origin 'declared'", async () => {
        const { lines, errors, output } = captureOutput();
        const svc = makeConfiguredService(roleCfg, { SPUR_ROLE: 'scribe' }, roleMap(), output);
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'auto', role: 'reviewer', json: true }, deps);
        expect(code).toBe(0);
        // reviewer floors at capable-1 — NOT the inherited scribe tier.
        expect(resolvedAgent(runner)).toBe('claude');
        const resolved = envelopeJson({ lines, errors }).resolved as Record<string, unknown>;
        expect(resolved.role).toBe('reviewer');
        expect(resolved.roleOrigin).toBe('declared');
    });

    test("R2: with nothing declared, the run inherits the dispatcher's role and its tier", async () => {
        const { lines, errors, output } = captureOutput();
        const svc = makeConfiguredService(roleCfg, { SPUR_ROLE: 'reviewer' }, roleMap(), output);
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'auto', json: true }, deps);
        expect(code).toBe(0);
        // Inherited reviewer floors at capable-1 → claude, not the cheap pi executor.
        expect(resolvedAgent(runner)).toBe('claude');
        const resolved = envelopeJson({ lines, errors }).resolved as Record<string, unknown>;
        expect(resolved.role).toBe('reviewer');
        expect(resolved.roleOrigin).toBe('inherited');
        expect(resolved.source).toBe('role');
        expect(resolved.executor).toBe('cap1-exec');
    });

    test("R2: inheritance respects the role's tier floor — coder inherits standard, not cheap", async () => {
        const { lines, errors, output } = captureOutput();
        const svc = makeConfiguredService(roleCfg, { SPUR_ROLE: 'coder' }, roleMap(), output);
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'auto', json: true }, deps);
        expect(code).toBe(0);
        // Both cheap-exec and std-exec map to agent pi; the tier + executor
        // assertions are what distinguish the inherited standard floor.
        expect(resolvedAgent(runner)).toBe('pi');
        const resolved = envelopeJson({ lines, errors }).resolved as Record<string, unknown>;
        expect(resolved.role).toBe('coder');
        expect(resolved.tier).toBe('standard');
        expect(resolved.executor).toBe('std-exec');
    });

    test('R2: an unknown inherited role warns once and falls through to priority', async () => {
        const { errors, output } = captureOutput();
        const svc = makeConfiguredService(roleCfg, { SPUR_ROLE: 'sorcerer' }, roleMap(), output);
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'auto', json: true }, deps);
        // Inheritance must never hard-fail a dispatch — stale env degrades to priority.
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe(TIER1_PRIORITY[0] as string);
        expect(errors.join('\n')).toContain("ignoring inherited role 'sorcerer'");
    });

    test('R3: an explicit pin inherits attribution — the pin wins routing, the envelope carries role + origin', async () => {
        const { lines, errors, output } = captureOutput();
        const svc = makeConfiguredService(roleCfg, { SPUR_ROLE: 'reviewer' }, roleMap(), output);
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'cap1-exec', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('claude');
        const resolved = envelopeJson({ lines, errors }).resolved as Record<string, unknown>;
        expect(resolved.executor).toBe('cap1-exec');
        expect(resolved.source).toBe('explicit');
        expect(resolved.role).toBe('reviewer');
        expect(resolved.roleOrigin).toBe('inherited');
    });

    test('R3: a stale inherited role under an executor pin warns — never drops silently', async () => {
        const { errors, output } = captureOutput();
        const svc = makeConfiguredService(roleCfg, { SPUR_ROLE: 'sorcerer' }, roleMap(), output);
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'cap1-exec', json: true }, deps);
        expect(code).toBe(0);
        // The pin still wins routing; the unknown inherited role must surface as
        // a warning (same path as the auto branch), not vanish without a trace.
        expect(resolvedAgent(runner)).toBe('claude');
        expect(errors.join('\n')).toContain("ignoring inherited role 'sorcerer'");
    });

    test("R3: a role selector under an inherited role records 'declared', not 'inherited'", async () => {
        const { lines, errors, output } = captureOutput();
        const svc = makeConfiguredService(roleCfg, { SPUR_ROLE: 'scribe' }, roleMap(), output);
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'reviewer', json: true }, deps);
        expect(code).toBe(0);
        // --agent reviewer resolves through reviewer's tier (capable-1), ignoring scribe.
        expect(resolvedAgent(runner)).toBe('claude');
        const resolved = envelopeJson({ lines, errors }).resolved as Record<string, unknown>;
        expect(resolved.role).toBe('reviewer');
        expect(resolved.roleOrigin).toBe('declared');
    });

    test('R3: a mixed fan-out surfaces each dispatched subagent’s own role and origin', async () => {
        const { lines, output } = captureOutput();
        // One dispatcher (SPUR_ROLE=scribe) fans out two subagents.
        const svc = makeConfiguredService(roleCfg, { SPUR_ROLE: 'scribe' }, roleMap(), output);
        const { deps: depsA, runner: runnerA } = mockResolutionDeps();
        const { deps: depsB, runner: runnerB } = mockResolutionDeps();
        // Subagent A declares nothing → inherits the dispatcher's scribe role.
        const codeA = await svc.run('summarize the diff', { agent: 'auto', json: true }, depsA);
        // Subagent B declares its own reviewer role → declared wins.
        const codeB = await svc.run('review the plan', { agent: 'auto', role: 'reviewer', json: true }, depsB);
        expect(codeA).toBe(0);
        expect(codeB).toBe(0);
        expect(resolvedAgent(runnerA)).toBe('pi');
        expect(resolvedAgent(runnerB)).toBe('claude');
        const origins = lines
            .filter((l) => l.includes('"roleOrigin"'))
            .map((l) => (JSON.parse(l) as Record<string, unknown>).resolved as Record<string, unknown>);
        expect(origins).toHaveLength(2);
        expect(origins[0]).toMatchObject({ role: 'scribe', roleOrigin: 'inherited' });
        expect(origins[1]).toMatchObject({ role: 'reviewer', roleOrigin: 'declared' });
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService — agent.default role domain (0542 R2)
// ---------------------------------------------------------------------------
// `agent.default` is redefined as the default *role* for a dispatch that
// declares nothing. Three-way migration, all loud: a role uses the new
// semantics; a configured executor name fails with the fix (the
// agent-default-executor shim was removed); any other value fails naming the roles.

describe('AgentService agent.default role domain (0542)', () => {
    const execCfg: AgentConfig = {
        default: 'omp',
        executors: [
            { name: 'cheap-exec', agent: 'pi', tier: 'cheap', disabled: false },
            { name: 'std-exec', agent: 'pi', tier: 'standard', disabled: false },
            { name: 'omp', agent: 'omp', tier: 'standard', disabled: false },
            { name: 'cap1-exec', agent: 'claude', tier: 'capable-1', disabled: false },
        ],
    };

    test('R2: a role value resolves via the role (recommended default coder → standard floor)', async () => {
        const svc = makeConfiguredService({ ...execCfg, default: 'coder' }, {}, roleMap());
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'auto', json: true }, deps);
        expect(code).toBe(0);
        // coder floors at standard → cheapest standard executor (std-exec, array order).
        expect(resolvedAgent(runner)).toBe('pi');
    });

    test('R2: a configured executor value fails naming the fix (no legacy fallthrough)', async () => {
        const { lines, output } = captureOutput();
        const svc = makeConfiguredService({ ...execCfg, default: 'std-exec' }, {}, roleMap(), output);
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'auto', json: true }, deps);
        expect(code).toBe(2);
        expect(runner.runPromptCommand).not.toHaveBeenCalled();
        const message = JSON.parse(lines[0] ?? '{}').error?.message ?? '';
        expect(message).toContain("agent.default 'std-exec' names a configured executor");
        expect(message).toContain('coder');
        expect(message).toContain('--agent std-exec');
    });

    test('R2: without a role registry the fix names the built-in roles', async () => {
        const { lines, output } = captureOutput();
        const svc = makeConfiguredService({ ...execCfg, default: 'std-exec' }, {}, undefined, output);
        const { deps } = mockResolutionDeps();
        expect(await svc.run('plain prompt', { agent: 'auto', json: true }, deps)).toBe(2);
        expect(JSON.parse(lines[0] ?? '{}').error?.message ?? '').toContain('scribe, coder, reviewer, planner');
    });

    test('R2: a value that is neither a role nor an executor fails naming the accepted roles', async () => {
        const { lines, output } = captureOutput();
        const svc = makeConfiguredService({ ...execCfg, default: 'bogus-default' }, {}, roleMap(), output);
        const { deps, runner } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'auto', json: true }, deps);
        expect(code).toBe(2);
        expect(runner.runPromptCommand).not.toHaveBeenCalled();
        const joined = JSON.parse(lines[0] ?? '{}').error?.message ?? '';
        expect(joined).toContain("Unknown agent.default value: 'bogus-default'");
        expect(joined).toContain('a role (');
        expect(joined).toContain('agent.default: coder');
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService — timeout-kill routing (P0-b)
// ---------------------------------------------------------------------------
// The dogfood report claimed a timed-out agent.run reported ok:true and the
// pipeline advanced. The executor (ts-runtime) yields exitCode:null + a signal
// on a timeout-kill; this block locks the downstream contract that such a
// result routes to a NON-ZERO exit (never 0), so the action's `ok = exitCode
// === 0` mapping yields ok:false and the pipeline routes to `failed`.

describe('AgentService timeout-kill routing', () => {
    function mockDepsWithResult(result: AgentRunResult): AgentRunDeps {
        const runner = { runPromptCommand: mock(() => Promise.resolve(result)) } as unknown as AgentRunDeps['runner'];
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ installed: true, usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        return { runner, detector, doctorRunner };
    }

    test('run: timed-out result (exitCode null + signal) → non-zero exit, never 0', async () => {
        const svc = makeService();
        // Exactly the shape ts-runtime returns when a subprocess is killed on
        // timeout (process-executor.ts: exitCode ?? null, signal set).
        const timedOut = makeRunResult({ exitCode: null, signal: 'SIGTERM', durationMs: 600_000 });
        const exitCode = await svc.run('hello', { agent: 'pi', json: true }, mockDepsWithResult(timedOut));
        expect(exitCode).not.toBe(0);
        expect(exitCode).toBe(3);
    });

    test('runCapture: timed-out result → non-zero exitCode, never 0', async () => {
        const svc = makeService();
        const timedOut = makeRunResult({ exitCode: null, signal: 'SIGTERM' });
        const { exitCode } = await svc.runCapture('hello', { agent: 'pi', mode: 'text' }, mockDepsWithResult(timedOut));
        expect(exitCode).not.toBe(0);
        expect(exitCode).toBe(3);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService — Stage-registry adaptive model routing (0319)
// ---------------------------------------------------------------------------

describe('AgentService stage-registry adaptive model routing (0319)', () => {
    const stageConfig: AgentConfig = {
        executors: [
            { name: 'cheap-exec', agent: 'pi', tier: 'cheap', disabled: false },
            { name: 'std-exec', agent: 'pi', tier: 'standard', disabled: false },
            { name: 'capable-exec', agent: 'claude', tier: 'capable-1', disabled: false },
        ],
    };

    test('R1: resolution keys on canonical stage_id via explicit --stage flag', async () => {
        const svc = makeConfiguredService(stageConfig);
        const { deps, runner } = mockResolutionDeps();
        // Subagent run with no /sp: prefix, passing explicit --stage implement
        const code = await svc.run(
            'Implement the user requirement',
            { agent: 'auto', stage: 'implement', json: true, disabled: false },
            deps,
        );
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('pi');
    });

    test('R2: consumes stage model_policy and starts on cheapest eligible executor', async () => {
        const svc = makeConfiguredService({
            executors: [
                { name: 'cheap-exec', agent: 'pi', tier: 'cheap', disabled: false },
                { name: 'capable-exec', agent: 'claude', tier: 'capable-1', disabled: false },
            ],
        });
        const { deps, runner } = mockResolutionDeps();
        // Stage changelog has min_tier: cheap -> selects cheap-exec. The stage
        // comes from the explicit --stage flag (prompt text never derives one,
        // 0536 R4 — the slash command alone would fall through to default/priority).
        const code = await svc.run('/sp:dev-changelog', { agent: 'auto', stage: 'changelog', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('pi');
    });

    // Task 0413 R9: sub-tier ordering across capable-1/2/3 was the newest and least-proven part of
    // the tier logic (0343 split bare `capable` into quality sub-tiers). Array order must NOT decide
    // between different capable sub-tiers — only between executors sharing the exact same tier.
    test('R9 (task 0413): cheapest eligible wins across capable sub-tiers, not array order', async () => {
        const svc = makeConfiguredService({
            executors: [
                // Deliberately declared highest-first so array order would pick capable-3 if it won.
                { name: 'cap3-exec', agent: 'claude', tier: 'capable-3', disabled: false },
                { name: 'cap2-exec', agent: 'grok', tier: 'capable-2', disabled: false },
                { name: 'cap1-exec', agent: 'pi', tier: 'capable-1', disabled: false },
                { name: 'std-exec', agent: 'omp', tier: 'standard', disabled: false },
            ],
        });
        const { deps, runner } = mockResolutionDeps();
        // Stage verify floors at capable-1 -> cheapest ELIGIBLE is capable-1, despite being declared last.
        const code = await svc.run('Verify task', { agent: 'auto', stage: 'verify', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('pi');
    });

    test('R9 (task 0413): a sub-tier below the floor is not eligible', async () => {
        const svc = makeConfiguredService({
            executors: [
                { name: 'std-exec', agent: 'omp', tier: 'standard', disabled: false },
                { name: 'cap2-exec', agent: 'grok', tier: 'capable-2', disabled: false },
            ],
        });
        const { deps, runner } = mockResolutionDeps();
        // verify floors at capable-1: standard is below the floor, so capable-2 must win even
        // though it is more expensive and declared later.
        const code = await svc.run('Verify task', { agent: 'auto', stage: 'verify', json: true }, deps);
        expect(code).toBe(0);
        expect(resolvedAgent(runner)).toBe('grok');
    });

    test('R3: objective escalation signal selects fallback entry and records escalation', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output, stageConfig);
        const { deps, runner } = mockResolutionDeps();

        // Stage implement has min_tier: standard, fallback on gate-fail: capable-1
        const code = await svc.run(
            'Implement task',
            {
                agent: 'auto',
                stage: 'implement',
                signal: 'gate-fail',
                'from-executor': 'std-exec',
                json: true,
            },
            deps,
        );
        expect(code).toBe(0);
        // Escalated to capable-exec (claude)
        expect(resolvedAgent(runner)).toBe('claude');
        expect(errors.some((e) => e.includes('Stage escalation: stage=implement signal=gate-fail'))).toBe(true);
    });

    test('R5: stage mapping fails fast when executor maps to unknown agent', async () => {
        const svc = makeConfiguredService({
            executors: [{ name: 'unknown-agent-exec', agent: 'nonexistent-agent', tier: 'standard', disabled: false }],
        });
        const { deps } = mockResolutionDeps();
        const code = await svc.run('/sp:dev-run 0319', { agent: 'auto', stage: 'implement', json: true }, deps);
        expect(code).toBe(2);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService — automatic tier escalation on objective failure (0407)
// ---------------------------------------------------------------------------
// R7: Prove by test, not by wiring. These tests inject a resource-exhaustion
// failure on the starting tier and assert the next tier is selected — and
// they must FAIL if the escalation path is severed (verified by mutation).

describe('AgentService automatic tier escalation (0407)', () => {
    // std-exec (pi, standard) → capable-exec (claude, capable-1).
    // Stage implement has min_tier: standard, so std-exec is the starting tier.
    const escalationConfig: AgentConfig = {
        executors: [
            { name: 'std-exec', agent: 'pi', tier: 'standard', disabled: false },
            { name: 'capable-exec', agent: 'claude', tier: 'capable-1', disabled: false },
        ],
    };

    test('R7: exhaustion on starting tier escalates to the next tier and succeeds', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output, escalationConfig);

        // Sequential runner: first dispatch (pi) fails with a rate-limit error,
        // second dispatch (claude) succeeds. After that, any further calls fail.
        const results: AgentRunResult[] = [
            makeRunResult({ exitCode: 1, stderr: 'Error: rate limit exceeded (429)' }),
            makeRunResult({ exitCode: 0 }),
        ];
        let callIndex = 0;
        const runPromptCommand = mock((_agent: string) => {
            const idx = Math.min(callIndex++, results.length - 1);
            return Promise.resolve(results[idx] ?? results[results.length - 1]);
        });
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const deps = { runner: { runPromptCommand } as unknown as AgentRunDeps['runner'], detector, doctorRunner };

        const code = await svc.run('Implement the task', { agent: 'auto', stage: 'implement', json: false }, deps);

        // Escalation succeeded → exit code 0.
        expect(code).toBe(0);
        // Two dispatches: pi (starting tier) then claude (escalated tier).
        expect(runPromptCommand).toHaveBeenCalledTimes(2);
        const dispatchedAgents = runPromptCommand.mock.calls.map((c) => c[0] as string);
        expect(dispatchedAgents).toEqual(['pi', 'claude']);
        // R3: escalation is observable — the message names what failed and why.
        expect(errors.some((e) => e.includes('Escalating: std-exec'))).toBe(true);
        expect(errors.some((e) => e.includes('resource-exhaustion'))).toBe(true);
        expect(errors.some((e) => e.includes('retrying on capable-exec'))).toBe(true);
    });

    test('a DECLARED ROLE escalates — the ladder no longer needs a flag nothing sets', async () => {
        // Every test above drives escalation with `stage: 'implement'`. No production
        // caller sets that flag: `spur agent run` has no such option, the workflow
        // `agent.run` action forwards agent/role/model/mode/cwd/session/timeout, and
        // the server never sets it. So the ladder was green in tests and inert in
        // production. `role` is what the pipeline actually declares (0538 R2), and
        // `coder` folds implement/test/wrap — all `standard`, the same floor
        // `stage: 'implement'` supplied above.
        const { errors, output } = captureOutput();
        const svc = makeConfiguredService(escalationConfig, {}, roleMap(), output);

        const results: AgentRunResult[] = [
            makeRunResult({ exitCode: 1, stderr: 'Error: rate limit exceeded (429)' }),
            makeRunResult({ exitCode: 0 }),
        ];
        let callIndex = 0;
        const runPromptCommand = mock((_agent: string) => {
            const idx = Math.min(callIndex++, results.length - 1);
            return Promise.resolve(results[idx] ?? results[results.length - 1]);
        });
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const deps = { runner: { runPromptCommand } as unknown as AgentRunDeps['runner'], detector, doctorRunner };

        // No `stage` flag anywhere — only the role a real dispatch carries.
        const code = await svc.run('Implement the task', { agent: 'auto', role: 'coder', json: false }, deps);

        expect(code).toBe(0);
        expect(runPromptCommand.mock.calls.map((c) => c[0] as string)).toEqual(['pi', 'claude']);
        expect(errors.some((e) => e.includes('Escalating: std-exec'))).toBe(true);
        expect(errors.some((e) => e.includes('retrying on capable-exec'))).toBe(true);
    });

    test('1255 R1/R2/AC1: a model chosen for the starting executor never follows an escalation onto another executor', async () => {
        // The pin (or a caller override) names a model for the executor that STARTS the run.
        // Before 1255 that flag was frozen for every attempt, so an escalation dispatched the
        // replacement executor with the dead executor's model. The preference is now bound to
        // the initial dispatch: attempt 0 keeps it, the replacement dispatches its own model.
        const { errors, output } = captureOutput();
        const svc = makeConfiguredService(
            {
                executors: [
                    { name: 'std-exec', agent: 'pi', tier: 'standard', disabled: false },
                    // A replacement executor with its OWN configured model.
                    {
                        name: 'capable-exec',
                        agent: 'claude',
                        tier: 'capable-1',
                        disabled: false,
                        model: 'anthropic/claude-opus',
                    },
                ],
            },
            {},
            roleMap(),
            output,
        );
        const results: AgentRunResult[] = [
            makeRunResult({ exitCode: 1, stderr: 'Error: rate limit exceeded (429)' }),
            makeRunResult({ exitCode: 0 }),
        ];
        let callIndex = 0;
        const runPromptCommand = mock((_agent: string, _opts?: Record<string, unknown>) => {
            const idx = Math.min(callIndex++, results.length - 1);
            return Promise.resolve(results[idx] ?? results[results.length - 1]);
        });
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const deps = { runner: { runPromptCommand } as unknown as AgentRunDeps['runner'], detector, doctorRunner };

        const code = await svc.run(
            'Implement the task',
            { agent: 'auto', role: 'coder', model: 'volc/glm-dead', json: false },
            deps,
        );

        expect(code).toBe(0);
        expect(runPromptCommand).toHaveBeenCalledTimes(2);
        expect(errors.some((e) => e.includes('Escalating: std-exec'))).toBe(true);
        const models = runPromptCommand.mock.calls.map(
            (call) => (call[1] as Record<string, unknown> | undefined)?.model,
        );
        // Attempt 0 keeps the selected executor's model (the explicit caller override).
        expect(models[0]).toBe('volc/glm-dead');
        // The replacement dispatches ITS configured model — never the previous executor's.
        expect(models[1]).toBe('anthropic/claude-opus');
    });

    test('1255 R2: a pinned executor with its own model keeps it until the executor changes', async () => {
        const { output } = captureOutput();
        const svc = makeConfiguredService(
            {
                executors: [
                    { name: 'pinned-exec', agent: 'pi', tier: 'standard', disabled: false, model: 'pi/pinned' },
                ],
            },
            {},
            roleMap(),
            output,
        );
        const runPromptCommand = mock((_agent: string, _opts?: Record<string, unknown>) =>
            Promise.resolve(makeRunResult()),
        );
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const deps = { runner: { runPromptCommand } as unknown as AgentRunDeps['runner'], detector, doctorRunner };

        const code = await svc.run('Implement the task', { agent: 'pinned-exec', json: false }, deps);
        expect(code).toBe(0);
        expect(runPromptCommand).toHaveBeenCalledTimes(1);
        expect((runPromptCommand.mock.calls[0]?.[1] as Record<string, unknown> | undefined)?.model).toBe('pi/pinned');
    });

    // 1261 (residual from 1255): capability requirements used to reach the pre-spawn guard only
    // AFTER the ladder picked a candidate, so an incapable fallback hard-failed the run instead of
    // the ladder continuing to the next capable tier. The walk now skips it.
    const capabilityLadderConfig = {
        executors: [
            { name: 'std-exec', agent: 'pi', tier: 'standard', disabled: false },
            // Incapable fallback: no execution attestation at all.
            { name: 'capable-exec', agent: 'claude', tier: 'capable-1', disabled: false },
            {
                name: 'capable2-exec',
                agent: 'codex',
                tier: 'capable-2',
                disabled: false,
                executionCapabilities: {
                    version: 1,
                    axes: {
                        fsWrite: { state: 'available', provenance: 'operator-configured' },
                        processSpawn: { state: 'available', provenance: 'operator-configured' },
                    },
                },
            },
        ],
    } as AgentConfig;

    function capabilityLadderDeps() {
        const runPromptCommand = mock((_agent: string) => Promise.resolve(makeRunResult()));
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        return {
            runPromptCommand,
            deps: { runner: { runPromptCommand } as unknown as AgentRunDeps['runner'], detector, doctorRunner },
        };
    }

    test('1261: an incapable fallback is skipped so the ladder reaches the next capable tier', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output, capabilityLadderConfig);
        const { runPromptCommand, deps } = capabilityLadderDeps();

        const code = await svc.run(
            'Implement the task',
            {
                agent: 'auto',
                stage: 'implement',
                signal: 'gate-fail',
                'from-executor': 'std-exec',
                requiresCapabilities: JSON.stringify({ fsWrite: 'available', processSpawn: 'available' }),
                json: false,
            },
            deps,
        );

        expect(code).toBe(0);
        expect(runPromptCommand.mock.calls.map((call) => call[0] as string)).toEqual(['codex']);
        expect(errors.some((line) => line.includes('capable-exec') && line.toLowerCase().includes('capabilit'))).toBe(
            true,
        );
    });

    test('1261: no declared requirements leaves the ladder unchanged', async () => {
        const { output } = captureOutput();
        const svc = makeService({}, output, capabilityLadderConfig);
        const { runPromptCommand, deps } = capabilityLadderDeps();

        const code = await svc.run(
            'Implement the task',
            { agent: 'auto', stage: 'implement', signal: 'gate-fail', 'from-executor': 'std-exec', json: false },
            deps,
        );

        expect(code).toBe(0);
        expect(runPromptCommand.mock.calls.map((call) => call[0] as string)).toEqual(['claude']);
    });

    test('1260 R1/R2/AC1: the reported session-limit refusal drives the existing replacement ladder', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output, escalationConfig);
        // Exactly the reported failed-result text: previously unclassified, so the run died on
        // the first executor instead of using the configured ladder.
        const results: AgentRunResult[] = [
            makeRunResult({ exitCode: 1, stderr: "You've hit your session limit · resets 1:10am" }),
            makeRunResult({ exitCode: 0 }),
        ];
        let callIndex = 0;
        const runPromptCommand = mock((_agent: string) => {
            const idx = Math.min(callIndex++, results.length - 1);
            return Promise.resolve(results[idx] ?? results[results.length - 1]);
        });
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const deps = { runner: { runPromptCommand } as unknown as AgentRunDeps['runner'], detector, doctorRunner };

        const code = await svc.run('Implement the task', { agent: 'auto', stage: 'implement', json: false }, deps);

        expect(code).toBe(0);
        expect(runPromptCommand.mock.calls.map((call) => call[0] as string)).toEqual(['pi', 'claude']);
        expect(errors.some((line) => line.includes('Escalating: std-exec'))).toBe(true);
        expect(errors.some((line) => line.includes('resource-exhaustion'))).toBe(true);
    });

    test('0503 R1: classified authentication failure escalates to the next executor', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output, escalationConfig);
        const results: AgentRunResult[] = [
            makeRunResult({ exitCode: 1, stderr: "API key not found for provider 'volc'" }),
            makeRunResult({ exitCode: 0 }),
        ];
        let callIndex = 0;
        const runPromptCommand = mock((_agent: string) => {
            const idx = Math.min(callIndex++, results.length - 1);
            return Promise.resolve(results[idx] ?? results[results.length - 1]);
        });
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const deps = { runner: { runPromptCommand } as unknown as AgentRunDeps['runner'], detector, doctorRunner };

        const code = await svc.run('Implement the task', { agent: 'auto', stage: 'implement', json: false }, deps);

        expect(code).toBe(0);
        expect(runPromptCommand).toHaveBeenCalledTimes(2);
        expect(runPromptCommand.mock.calls.map((call) => call[0] as string)).toEqual(['pi', 'claude']);
        expect(errors.some((line) => line.includes('Escalating: std-exec'))).toBe(true);
        expect(errors.some((line) => line.includes('failed with auth'))).toBe(true);
        expect(errors.some((line) => line.includes('retrying on capable-exec'))).toBe(true);
    });

    test('R7 (0482 R1): a PINNED executor still escalates on resource exhaustion', async () => {
        // The pipeline pins a concrete executor (`agent: ${vars.implementAgent}`),
        // not the literal `auto`. Before 0482 the pin resolved with no stage, so
        // `currentStage`/`maxEscalations` were 0 and the run died instead of
        // recovering. This test dispatches the production mode: a pinned executor
        // name, no `stage` flag — the stage is derived from the prompt phase.
        const { errors, output } = captureOutput();
        const svc = makeService({}, output, escalationConfig);

        // Sequential runner: first dispatch (pi) fails with a 429 quota body,
        // second dispatch (claude) succeeds.
        const results: AgentRunResult[] = [
            makeRunResult({ exitCode: 1, stderr: '429 Usage limit reached for 5 hour' }),
            makeRunResult({ exitCode: 0 }),
        ];
        let callIndex = 0;
        const runPromptCommand = mock((_agent: string) => {
            const idx = Math.min(callIndex++, results.length - 1);
            return Promise.resolve(results[idx] ?? results[results.length - 1]);
        });
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const deps = { runner: { runPromptCommand } as unknown as AgentRunDeps['runner'], detector, doctorRunner };

        // Pinned executor — the stage must come from the explicit `--stage` flag
        // (0536 R4: prompt text never derives a stage; extractPhase is gone).
        const code = await svc.run(
            '/skill:sp-dev-run --mode implement 0482 --auto',
            { agent: 'std-exec', stage: 'implement', json: false, disabled: false },
            deps,
        );

        // Escalation succeeded → exit code 0; two dispatches pi → claude.
        expect(code).toBe(0);
        expect(runPromptCommand).toHaveBeenCalledTimes(2);
        const dispatchedAgents = runPromptCommand.mock.calls.map((c) => c[0] as string);
        expect(dispatchedAgents).toEqual(['pi', 'claude']);
        expect(errors.some((e) => e.includes('Escalating: std-exec'))).toBe(true);
        expect(errors.some((e) => e.includes('retrying on capable-exec'))).toBe(true);
    });

    test('R4/R6: chain exhaustion is reported honestly and bounded', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output, escalationConfig);

        // Runner always fails with rate-limit → both executors are tried then
        // the chain exhausts (attemptedExecutors dup-check fires before the
        // maxEscalations bound).
        const runPromptCommand = mock(() =>
            Promise.resolve(makeRunResult({ exitCode: 1, stderr: 'Error: 429 Too Many Requests' })),
        );
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
            // 0485 R3: when the stage ladder is exhausted (all executors attempted),
            // resolveAgentAuto falls through to the priority path, which needs runAll.
            runAll: mock(() => Promise.resolve([mockDoctorResult({ usable: true })])),
        } as unknown as AgentRunDeps['doctorRunner'];
        const deps = { runner: { runPromptCommand } as unknown as AgentRunDeps['runner'], detector, doctorRunner };

        const code = await svc.run('Implement the task', { agent: 'auto', stage: 'implement', json: false }, deps);

        // Non-zero exit (the last failed result maps to exit 3).
        expect(code).not.toBe(0);
        // Only two executors in the chain → exactly 2 dispatches.
        expect(runPromptCommand).toHaveBeenCalledTimes(2);
        // R4: honest exhaustion report naming executors attempted.
        expect(errors.some((e) => e.includes('Escalation chain exhausted'))).toBe(true);
        expect(errors.some((e) => e.includes('std-exec') && e.includes('capable-exec'))).toBe(true);
    });

    test('an escalated dispatch error keeps the invocation paired with the returned result', async () => {
        const svc = makeService({}, nullOutput(), escalationConfig);
        const runPromptCommand = mock((agent: string) =>
            agent === 'pi'
                ? Promise.resolve(makeRunResult({ exitCode: 1, stderr: 'Error: 429 Too Many Requests' }))
                : Promise.reject(new Error('dispatch failed')),
        );
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];

        const result = await svc.runTraced(
            'Implement the task',
            { agent: 'auto', stage: 'implement', disabled: false },
            {
                runner: { runPromptCommand } as unknown as AgentRunDeps['runner'],
                detector,
                doctorRunner,
            },
        );

        expect(result.exitCode).toBe(3);
        expect(result.invocation?.agent).toBe('pi');
    });

    // ── 0485 R1: classifier vocabulary must cover realistic exhaustion signatures ──
    const EXHAUSTION_SIGNATURES = [
        'Claude usage limit reached',
        '5-hour limit reached; resets at 14:00',
        'error: rate_limit_exceeded',
        '{"error":{"type":"rate_limit_error"...}}',
        'out of tokens',
        'Insufficient credits',
        'API Error: 529 Overloaded',
        'usage limit exceeded',
        'rate limit exceeded (429)',
        'exceeded your current quota',
        'HTTP 429 Too Many Requests',
        'request exceeds the maximum context length',
    ];
    const NON_EXHAUSTION_SIGNATURES = [
        'rate of failure is high',
        'token bucket refilled',
        'no issues found',
        'Limited concurrency set to 4',
    ];

    describe.each(EXHAUSTION_SIGNATURES)('0485 R1 classifier signature: %s', (signature) => {
        test('classifies as resource-exhaustion and escalates', async () => {
            const { errors, output } = captureOutput();
            const svc = makeService({}, output, escalationConfig);
            const results: AgentRunResult[] = [
                makeRunResult({ exitCode: 1, stderr: signature }),
                makeRunResult({ exitCode: 0 }),
            ];
            let callIndex = 0;
            const runPromptCommand = mock((_agent: string) => {
                const idx = Math.min(callIndex++, results.length - 1);
                return Promise.resolve(results[idx] ?? results[results.length - 1]);
            });
            const detector = {
                detectOne: mock(() =>
                    Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
                ),
            } as unknown as AgentRunDeps['detector'];
            const doctorRunner = {
                runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
            } as unknown as AgentRunDeps['doctorRunner'];
            const deps = { runner: { runPromptCommand } as unknown as AgentRunDeps['runner'], detector, doctorRunner };

            const code = await svc.run('Implement the task', { agent: 'auto', stage: 'implement', json: false }, deps);

            expect(code).toBe(0);
            expect(runPromptCommand).toHaveBeenCalledTimes(2);
            expect(errors.some((e) => e.includes('Escalating: std-exec'))).toBe(true);
        });
    });

    describe.each(NON_EXHAUSTION_SIGNATURES)('0485 R1 classifier noise: %s', (signature) => {
        test('does not escalate — the result stands', async () => {
            const { output } = captureOutput();
            const svc = makeService({}, output, escalationConfig);
            const runPromptCommand = mock(() => Promise.resolve(makeRunResult({ exitCode: 1, stderr: signature })));
            const detector = {
                detectOne: mock(() =>
                    Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
                ),
            } as unknown as AgentRunDeps['detector'];
            const doctorRunner = {
                runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
            } as unknown as AgentRunDeps['doctorRunner'];
            const deps = { runner: { runPromptCommand } as unknown as AgentRunDeps['runner'], detector, doctorRunner };

            const code = await svc.run('Implement the task', { agent: 'auto', stage: 'implement', json: false }, deps);

            expect(code).not.toBe(0);
            expect(runPromptCommand).toHaveBeenCalledTimes(1);
        });
    });

    test('0485 R3+R4: exhaustion fails over sideways to a same-tier different-binary executor before escalating up-tier', async () => {
        const sidewaysConfig: AgentConfig = {
            executors: [
                { name: 'std-a', agent: 'pi', tier: 'standard', disabled: false },
                // Aliases on an exhausted binary must be skipped run-wide.
                { name: 'std-a-alias', agent: 'pi', model: 'alternate-pi-model', tier: 'standard', disabled: false },
                { name: 'std-b', agent: 'claude', tier: 'standard', disabled: false },
                {
                    name: 'std-b-alias',
                    agent: 'claude',
                    model: 'alternate-claude-model',
                    tier: 'standard',
                    disabled: false,
                },
                { name: 'cap-same-dead-binary', agent: 'pi', tier: 'capable-1', disabled: false },
                { name: 'cap-exec', agent: 'codex', tier: 'capable-1', disabled: false },
            ],
        };
        const { errors, output } = captureOutput();
        const svc = makeService({}, output, sidewaysConfig);
        // pi (std-a) exhausted → skip every pi alias → sideways to claude
        // (std-b) → skip every claude alias and the capable pi alias → codex.
        const results: AgentRunResult[] = [
            makeRunResult({ exitCode: 1, stderr: 'rate limit exceeded' }),
            makeRunResult({ exitCode: 1, stderr: 'usage limit reached' }),
            makeRunResult({ exitCode: 0 }),
        ];
        let callIndex = 0;
        const runPromptCommand = mock((_agent: string) => {
            const idx = Math.min(callIndex++, results.length - 1);
            return Promise.resolve(results[idx] ?? results[results.length - 1]);
        });
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const deps = { runner: { runPromptCommand } as unknown as AgentRunDeps['runner'], detector, doctorRunner };

        const code = await svc.run('Implement the task', { agent: 'auto', stage: 'implement', json: false }, deps);

        expect(code).toBe(0);
        const dispatchedAgents = runPromptCommand.mock.calls.map((c) => c[0] as string);
        // Same-tier different-binary failover first (claude), then up-tier (codex);
        // attempted executors (std-a, std-b) are never re-dispatched.
        expect(dispatchedAgents).toEqual(['pi', 'claude', 'codex']);
        expect(errors.some((e) => e.includes('Failover:'))).toBe(true);
    });

    test('0995: sideways exhaustion failover skips a disabled same-tier executor and keeps array order', async () => {
        const config: AgentConfig = {
            executors: [
                { name: 'std-exec', agent: 'pi', tier: 'standard', disabled: false },
                // Disabled, same tier, different binary, first in order: must never be dispatched.
                { name: 'std-disabled', agent: 'codex', tier: 'standard', disabled: true },
                { name: 'std-live', agent: 'claude', tier: 'standard', disabled: false },
                { name: 'std-live-later', agent: 'gemini', tier: 'standard', disabled: false },
            ],
        };
        const svc = makeService({}, captureOutput().output, config);
        const results: AgentRunResult[] = [
            makeRunResult({ exitCode: 1, stderr: 'rate limit exceeded' }),
            makeRunResult({ exitCode: 0 }),
        ];
        let callIndex = 0;
        const runPromptCommand = mock((_agent: string) =>
            Promise.resolve(results[Math.min(callIndex++, results.length - 1)] as AgentRunResult),
        );
        const deps = {
            runner: { runPromptCommand } as unknown as AgentRunDeps['runner'],
            detector: {
                detectOne: mock(() =>
                    Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
                ),
            } as unknown as AgentRunDeps['detector'],
            doctorRunner: {
                runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
            } as unknown as AgentRunDeps['doctorRunner'],
        };

        const code = await svc.run('Implement the task', { agent: 'auto', stage: 'implement', json: false }, deps);

        expect(code).toBe(0);
        // The first eligible live same-tier candidate in array order wins; codex never runs.
        expect(runPromptCommand.mock.calls.map((c) => c[0] as string)).toEqual(['pi', 'claude']);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService coordination (ADR-057 wave 1 / G4)
// ---------------------------------------------------------------------------

async function makeDbService(
    env: Record<string, string | undefined> = {},
    output: AgentServiceOutput = nullOutput(),
    agentConfig?: AgentConfig,
    cwd: string = process.cwd(),
) {
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(adapter);
    const svc = new AgentService({ cwd, env, output, agentConfig, getDb: async () => adapter });
    return { svc, adapter, output };
}

/** Minimal deps that dispatch `pi` and return exitCode 0. */
function piDeps(result: AgentRunResult = makeRunResult()): AgentRunDeps {
    const runner = { runPromptCommand: mock(() => Promise.resolve(result)) } as unknown as AgentRunDeps['runner'];
    const detector = {
        detectOne: mock(() =>
            Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
        ),
    } as unknown as AgentRunDeps['detector'];
    const doctorRunner = {
        runOne: mock(() => Promise.resolve(mockDoctorResult())),
    } as unknown as AgentRunDeps['doctorRunner'];
    return { runner, detector, doctorRunner };
}

describe('AgentService coordination (G4 / ADR-057 wave 1)', () => {
    test('a missing project store cannot be reported as zero agent activity', async () => {
        const service = new AgentService({ cwd: TEST_CWD, env: {}, output: nullOutput() });
        await expect(service.runCounts()).rejects.toThrow('Project run store unavailable');
    });

    test('R1 — spec-id run persists occupant with specId + agentKind + generation', async () => {
        const { svc, adapter } = await makeDbService();

        const exitCode = await svc.run('hello', { agent: 'pi', 'spec-id': 'reviewer' }, piDeps());
        expect(exitCode).toBe(0);

        const occupant = await svc.getOccupant({ specId: 'reviewer' });
        expect(occupant).not.toBeNull();
        expect(occupant?.specId).toBe('reviewer');
        expect(occupant?.agentKind).toBe('pi');
        expect(occupant?.generation).toBeGreaterThanOrEqual(1);
        expect(occupant?.runId).toBeTruthy();

        const run = await svc.getCoordinationRun(occupant?.runId ?? '');
        expect(run).not.toBeNull();
        expect(run?.occupant.specId).toBe('reviewer');
        expect(run?.status).toBe('exited');
        expect(await svc.runCounts()).toEqual({ running: 0, exited: 1, errored: 0 });
        expect(Array.isArray(run?.artifactRefs)).toBe(true);

        adapter.close();
    });

    test('R1 — getOccupant by agentKind alone is rejected', async () => {
        const { svc, adapter } = await makeDbService();
        await expect(svc.getOccupant({ agentKind: 'codex' })).rejects.toThrow('occupant_lookup_kind_rejected');
        adapter.close();
    });

    test('R1 — bare agent run (no spec-id) creates no occupant', async () => {
        const { svc, adapter } = await makeDbService();

        const exitCode = await svc.run('hello', { agent: 'pi' }, piDeps());
        expect(exitCode).toBe(0);

        // No spec-id → no coordination row. A spec-id lookup for 'pi' (never used
        // as a spec here) finds nothing.
        expect(await svc.getOccupant({ specId: 'pi' })).toBeNull();
        adapter.close();
    });

    test('R2 — --json adds occupant + run keys, keeps existing keys', async () => {
        const captured = captureOutput();
        const { svc, adapter } = await makeDbService({}, captured.output);

        const exitCode = await svc.run('hello', { agent: 'pi', 'spec-id': 'reviewer', json: true }, piDeps());
        expect(exitCode).toBe(0);

        const jsonLine = captured.lines.find((l) => l.includes('"occupant"'));
        expect(jsonLine).toBeDefined();
        const parsed = JSON.parse(jsonLine ?? '');
        expect(parsed.exitCode).toBe(0); // existing key retained
        expect(parsed.stdout).toBe('hello from agent');
        expect(parsed.occupant.specId).toBe('reviewer');
        expect(parsed.occupant.agentKind).toBe('pi');
        expect(parsed.run.status).toBe('exited');
        expect(Array.isArray(parsed.run.artifactRefs)).toBe(true);

        adapter.close();
    });

    test('R2 — failed run records errored status', async () => {
        const { svc, adapter } = await makeDbService();
        const failed = makeRunResult({ exitCode: 1, stdout: '', stderr: 'boom' });

        const exitCode = await svc.run('hello', { agent: 'pi', 'spec-id': 'reviewer' }, piDeps(failed));
        expect(exitCode).toBe(3);

        const occupant = await svc.getOccupant({ specId: 'reviewer' });
        const run = await svc.getCoordinationRun(occupant?.runId ?? '');
        expect(run?.status).toBe('errored');

        adapter.close();
    });

    // Task 0927 R4: the last declared `<runId>.log` reader migrated to the shared
    // two-file record seam — a pair record refs the `.md`; a legacy run keeps its
    // `.log` ref in place; no record → no ref. A consumer that regresses to probing
    // only the legacy `.log` fails the pair case below (no `.log` exists there).
    test('artifact refs name the durable agent-run record every execution now writes (1076 R1)', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'agent-artifact-refs-'));
        const { writeFileSync } = await import('node:fs');
        try {
            mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
            writeFileSync(
                join(dir, '.spur', 'run', 'refs-pair-run.md'),
                '# spur workflow run refs-pair-run — task-pipeline — started 2026-09-24T00:00:00Z\n',
            );
            writeFileSync(
                join(dir, '.spur', 'run', 'refs-pair-run.state.json'),
                '{"schemaVersion":1,"runId":"refs-pair-run","status":"running"}\n',
            );
            writeFileSync(join(dir, '.spur', 'run', 'refs-legacy-run.log'), '[2026-09-24T00:00:00Z] legacy line\n');

            const { svc, adapter } = await makeDbService({}, nullOutput(), undefined, dir);
            for (const runId of ['refs-pair-run', 'refs-legacy-run', 'refs-none-run']) {
                const code = await svc.run('hello', { agent: 'pi', 'spec-id': runId, 'run-id': runId }, piDeps());
                expect(code).toBe(0);
            }

            // 1076 R1: every agent execution writes its OWN durable stream, and ADR-131's
            // durable-first resolution therefore names it for all three runs — a pre-existing
            // scratch pair or a legacy `.log` no longer wins over the run's own record. The
            // resolution ladder itself (pair → md → log, scratch fallback) still applies to runs
            // that write no agent record, which the workflow suites cover.
            for (const runId of ['refs-pair-run', 'refs-legacy-run', 'refs-none-run']) {
                const run = await svc.getCoordinationRun(runId);
                expect(run?.artifactRefs).toEqual([{ kind: 'log', path: `.spur/memory/runs/${runId}.md` }]);
            }

            adapter.close();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

// ---------------------------------------------------------------------------
// Tests: run→session mapping (feature E6 / task 0557)
// ---------------------------------------------------------------------------

describe('AgentService run→session mapping (E6 / task 0557)', () => {
    /** Deps whose runner writes a session file when dispatched (the agent's own write). */
    function sessionWritingDeps(
        home: string,
        sessionFile: string,
        content: string,
    ): AgentRunDeps & { runner: { runPromptCommand: ReturnType<typeof mock> } } {
        const runner = {
            runPromptCommand: mock(async () => {
                await Bun.write(join(home, sessionFile), content);
                return makeRunResult();
            }),
        } as unknown as AgentRunDeps['runner'];
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];
        return { runner, detector, doctorRunner } as unknown as AgentRunDeps & {
            runner: { runPromptCommand: ReturnType<typeof mock> };
        };
    }

    test('R1 — a completed agent run maps its produced session file exactly', async () => {
        const home = mkdtempSync(join(tmpdir(), 'spur-e6-'));
        try {
            const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
            await applyCliMigrations(adapter);
            const svc = new AgentService({
                cwd: process.cwd(),
                env: {},
                output: nullOutput(),
                getDb: async () => adapter,
            });
            const observerWarnings: string[] = [];
            const deps = sessionWritingDeps(
                home,
                join('.pi', 'agent', 'sessions', '11111111-2222-3333-4444-555555555555.jsonl'),
                '{"id":"11111111-2222-3333-4444-555555555555","type":"user","message":{"role":"user","content":"hi"}}\n',
            );
            deps.sessionObserverFactory = (runId) =>
                new RunSessionObserver({
                    runId,
                    getDb: async () => adapter,
                    output: { error: (m: string) => observerWarnings.push(m) },
                    registry: { active: new Map(), overlapped: new Set() },
                    home,
                });

            const exitCode = await svc.run('hello', { agent: 'pi' }, deps);
            expect(exitCode).toBe(0);

            const dao = new RunSessionDao(adapter);
            const rows = await dao.getBySession('pi', '11111111-2222-3333-4444-555555555555');
            expect(rows, `observer warnings: ${observerWarnings.join(' | ')}`).toHaveLength(1);
            const row = rows[0];
            expect(row?.exactness).toBe('exact');
            expect(row?.mechanism).toBe('observed');
            expect(row?.run_id).toBeTruthy();
            adapter.close();
        } finally {
            rmSync(home, { recursive: true, force: true });
        }
    });

    test('R2 — a supplied --session-id yields the mapping without observation', async () => {
        const home = mkdtempSync(join(tmpdir(), 'spur-e6-'));
        try {
            const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
            await applyCliMigrations(adapter);
            const svc = new AgentService({
                cwd: process.cwd(),
                env: {},
                output: nullOutput(),
                getDb: async () => adapter,
            });
            const deps = sessionWritingDeps(
                home,
                join('.pi', 'agent', 'sessions', '11111111-2222-3333-4444-555555555555.jsonl'),
                '{"id":"11111111-2222-3333-4444-555555555555"}\n',
            );
            deps.sessionObserverFactory = (runId) =>
                new RunSessionObserver({
                    runId,
                    getDb: async () => adapter,
                    output: nullOutput(),
                    registry: { active: new Map(), overlapped: new Set() },
                    home,
                });

            // The root does not exist under `home` — observation could not find
            // anything, yet the supplied id is authoritative and exact.
            const exitCode = await svc.run('hello', { agent: 'pi', 'session-id': 'supplied-42' }, deps);
            expect(exitCode).toBe(0);

            const dao = new RunSessionDao(adapter);
            const rows = await dao.getBySession('pi', 'supplied-42');
            expect(rows).toHaveLength(1);
            const row = rows[0];
            expect(row?.exactness).toBe('exact');
            expect(row?.mechanism).toBe('supplied');
            expect(row?.run_id).toBeTruthy();
            adapter.close();
        } finally {
            rmSync(home, { recursive: true, force: true });
        }
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService — routing decision attribution (0545 R1/R2/R5)
// ---------------------------------------------------------------------------
// R5: one coverage test per selection source — role, pin, default, escalated —
// each asserting the recorded value, so an unrecorded path fails the suite
// rather than passing silently. Attribution rides the lifecycle started event
// (R1) and the escalation's own record (R2), both emitted from the resolution
// funnel's consumer in executeRun.

describe('AgentService routing decision attribution (0545)', () => {
    const attributionConfig: AgentConfig = {
        executors: [
            { name: 'cheap-exec', agent: 'pi', tier: 'cheap', disabled: false },
            { name: 'std-exec', agent: 'pi', tier: 'standard', disabled: false },
            { name: 'capable-exec', agent: 'claude', tier: 'capable-1', disabled: false },
        ],
    };

    /** Collect lifecycle started events and escalation records from the service bus. */
    function attributionHarness(agentConfig: AgentConfig, env: Record<string, string | undefined> = {}) {
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const started: AgentExecutionStartedEvent[] = [];
        const escalations: Array<Record<string, unknown>> = [];
        bus.on('agent.execution', (event) => {
            const typed = event as AgentExecutionEvent;
            if (typed.kind === 'started') started.push(typed as AgentExecutionStartedEvent);
        });
        bus.on('agent.invoke.escalated', (event) => escalations.push(event as Record<string, unknown>));
        const svc = new AgentService({
            cwd: process.cwd(),
            env,
            output: nullOutput(),
            agentConfig,
            roles: roleMap(),
            events: bus,
        });
        return { bus, started, escalations, svc };
    }

    test('R5 role-resolved: a declared role records role, tier, executor, and source role', async () => {
        const { started, svc } = attributionHarness(attributionConfig);
        const { deps } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'auto', role: 'scribe', json: true }, deps);
        expect(code).toBe(0);
        expect(started[0]?.routing).toEqual({
            role: 'scribe',
            tier: 'cheap',
            executor: 'cheap-exec',
            source: 'role',
        });
    });

    test('R5 pinned: an explicit executor pin records tier, executor, and source explicit', async () => {
        const { started, svc } = attributionHarness(attributionConfig);
        const { deps } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'capable-exec', json: true }, deps);
        expect(code).toBe(0);
        expect(started[0]?.routing).toEqual({
            tier: 'capable-1',
            executor: 'capable-exec',
            source: 'explicit',
        });
    });

    test('R5 defaulted: agent.default routing through a role records source default, not role', async () => {
        const { started, escalations, svc } = attributionHarness({ ...attributionConfig, default: 'scribe' });
        const { deps } = mockResolutionDeps();
        const code = await svc.run('plain prompt', { agent: 'auto', json: true }, deps);
        expect(code).toBe(0);
        // Default-routed role: the selection source is `default`, distinguishable
        // from a declared role resolution (R1); role/tier/executor still recorded.
        expect(started[0]?.routing).toEqual({
            role: 'scribe',
            tier: 'cheap',
            executor: 'cheap-exec',
            source: 'default',
        });
        // A run that never escalates emits no escalation record (R2) — absence,
        // never a null-valued one.
        expect(escalations).toHaveLength(0);
    });

    test('R5 escalated: an objective failure records its own escalation row with both tiers and the trigger', async () => {
        const { started, escalations, svc } = attributionHarness(attributionConfig);
        // First dispatch (std-exec, pi) fails with a rate-limit body; the second
        // (capable-exec, claude) succeeds — the 0407 escalation ladder walks up.
        const results: AgentRunResult[] = [
            makeRunResult({ exitCode: 1, stderr: '5-hour limit reached; resets at 14:00' }),
            makeRunResult({ exitCode: 0 }),
        ];
        let callIndex = 0;
        const runPromptCommand = mock((_agent: string) => {
            const idx = Math.min(callIndex++, results.length - 1);
            return Promise.resolve(results[idx] ?? results[results.length - 1]);
        });
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const deps = { runner: { runPromptCommand } as unknown as AgentRunDeps['runner'], detector, doctorRunner };

        const code = await svc.run('Implement task', { agent: 'std-exec', stage: 'implement', json: true }, deps);
        expect(code).toBe(0);
        expect(runPromptCommand).toHaveBeenCalledTimes(2);

        // The starting decision and the escalation are distinct records (R2):
        // the started event names the starting pin, the escalation names both
        // tiers and the objective trigger that caused it.
        expect(started[0]?.routing).toEqual({ tier: 'standard', executor: 'std-exec', source: 'explicit' });
        expect(escalations).toHaveLength(1);
        const escalation = escalations[0] as Record<string, unknown>;
        expect(escalation.fromExecutor).toBe('std-exec');
        expect(escalation.fromTier).toBe('standard');
        expect(escalation.toExecutor).toBe('capable-exec');
        expect(escalation.toTier).toBe('capable-1');
        expect(escalation.trigger).toBe('resource-exhaustion');
        // Joinable to the history plane over run_id (R1).
        expect(typeof escalation.runId).toBe('string');
        expect((escalation.runId as string).length).toBeGreaterThan(0);
    });

    test('R1: the escalation hop re-stamps routing on the next dispatch invoke payload (0545 review P3)', async () => {
        // Mutation coverage for the re-stamp in the escalation loop
        // (agent-service.ts:1025): the second dispatch's `agent.invoke.*` rows
        // must persist the ESCALATED decision, not the stale starting one. This
        // requires the service-built AiRunner (whose events bus is wrapped by
        // withInvokeRouting) — an injected `deps.runner` would bypass the
        // wrapper entirely and the re-stamp would be dead code.
        const { bus, svc } = attributionHarness(attributionConfig);
        const invokeStarts: Array<Record<string, unknown>> = [];
        bus.on('agent.invoke.start', (event) => {
            invokeStarts.push(event as Record<string, unknown>);
        });

        // Stub the process executor so the real AiRunner never spawns a
        // subprocess: first dispatch fails with a rate-limit body (triggers the
        // resource-exhaustion ladder), the escalated dispatch succeeds.
        const originalRun = RolePropagatingProcessExecutor.prototype.run;
        let processCall = 0;
        RolePropagatingProcessExecutor.prototype.run = mock(async (options) => {
            options.onSpawn?.(12345);
            if (processCall++ === 0) {
                return {
                    command: 'pi',
                    args: [],
                    exitCode: 1,
                    stdout: '',
                    stderr: '5-hour limit reached',
                    durationMs: 42,
                };
            }
            return { command: 'claude', args: [], exitCode: 0, stdout: 'ok', stderr: '', durationMs: 42 };
        }) as typeof originalRun;
        try {
            const detector = {
                detectOne: mock(() =>
                    Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
                ),
            } as unknown as AgentRunDeps['detector'];
            const doctorRunner = {
                runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
            } as unknown as AgentRunDeps['doctorRunner'];
            // No deps.runner: the service constructs the real AiRunner with the
            // withInvokeRouting-wrapped events bus (0545 R1 seam).
            const deps = { detector, doctorRunner };

            const code = await svc.run('Implement task', { agent: 'std-exec', stage: 'implement', json: true }, deps);
            expect(code).toBe(0);

            // Two dispatches → two invoke.start rows. The first carries the
            // starting pin's attribution; the second must carry the escalated
            // tier/executor (capable-1 / capable-exec), not the stale starting
            // standard / std-exec — this is the re-stamp's observable contract.
            expect(invokeStarts).toHaveLength(2);
            expect(invokeStarts[0]?.routing).toEqual({ tier: 'standard', executor: 'std-exec', source: 'explicit' });
            expect(invokeStarts[1]?.routing).toEqual({ tier: 'capable-1', executor: 'capable-exec', source: 'stage' });
        } finally {
            RolePropagatingProcessExecutor.prototype.run = originalRun;
        }
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService — tier fallback and executor exhaustion under real failure (0540)
// ---------------------------------------------------------------------------
// R1–R3 drive the escalation ladder end-to-end through executeRun with real
// failing dispatches — not getNextFallback in isolation (that proof lives in
// the domain schema tests). 0407/0482/0485 covered the resource-exhaustion and
// auth ladders; these add a frozen-four objective signal (timeout), the full
// exhaustion naming (stage + tiers attempted + executors tried), and the
// unreachable-tier distinction for a gap in the tier ladder.

describe('AgentService tier fallback under real failure (0540)', () => {
    /** Deps whose runner returns results[i] for dispatch i+1 (the last repeats). */
    function sequentialDispatchDeps(results: AgentRunResult[]): {
        deps: AgentRunDeps;
        runPromptCommand: ReturnType<typeof mock>;
    } {
        let callIndex = 0;
        const runPromptCommand = mock((_agent: string) => {
            const idx = Math.min(callIndex++, results.length - 1);
            return Promise.resolve(results[idx] ?? results[results.length - 1]);
        });
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
            runAll: mock(() => Promise.resolve([mockDoctorResult({ usable: true })])),
        } as unknown as AgentRunDeps['doctorRunner'];
        return {
            deps: { runner: { runPromptCommand } as unknown as AgentRunDeps['runner'], detector, doctorRunner },
            runPromptCommand,
        };
    }

    /** Service + bus collecting escalation records — the run-record surface for transitions. */
    function escalationHarness(agentConfig: AgentConfig) {
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const escalations: Array<Record<string, unknown>> = [];
        const exhaustions: Array<Record<string, unknown>> = [];
        bus.on('agent.invoke.escalated', (event) => escalations.push(event as Record<string, unknown>));
        bus.on('agent.invoke.exhausted', (event) => exhaustions.push(event as Record<string, unknown>));
        const { errors, output } = captureOutput();
        const svc = new AgentService({ cwd: process.cwd(), env: {}, output, agentConfig, events: bus });
        return { escalations, exhaustions, errors, svc };
    }

    // std-exec (pi, standard) → capable-exec (claude, capable-1); stage
    // `implement` declares min_tier standard with a timeout → capable-1 entry.
    const ladderConfig: AgentConfig = {
        executors: [
            { name: 'std-exec', agent: 'pi', tier: 'standard', disabled: false },
            { name: 'capable-exec', agent: 'claude', tier: 'capable-1', disabled: false },
        ],
    };

    test('R1: a timeout on the starting tier escalates by the declared chain and records the transition + trigger', async () => {
        const { escalations, errors, svc } = escalationHarness(ladderConfig);
        // First dispatch exceeds its time budget — killed by signal, which
        // classifyDispatch maps to `timeout` (a frozen-four objective signal);
        // the escalated dispatch succeeds.
        const { deps, runPromptCommand } = sequentialDispatchDeps([
            makeRunResult({ exitCode: null, signal: 'SIGKILL', stderr: '' }),
            makeRunResult({ exitCode: 0 }),
        ]);

        const code = await svc.run('Implement the task', { agent: 'auto', stage: 'implement', json: false }, deps);

        // The next eligible executor by the declared chain ran and succeeded.
        expect(code).toBe(0);
        expect(runPromptCommand.mock.calls.map((c) => c[0] as string)).toEqual(['pi', 'claude']);
        // Transition observable on stderr with the trigger that caused it.
        expect(errors.some((e) => e.includes('Escalating: std-exec (tier standard) failed with timeout'))).toBe(true);
        expect(errors.some((e) => e.includes('retrying on capable-exec (tier capable-1)'))).toBe(true);
        // ... and in the run record: the escalation row carries both ends of the
        // transition and the trigger.
        expect(escalations).toHaveLength(1);
        const escalation = escalations[0] as Record<string, unknown>;
        expect(escalation.trigger).toBe('timeout');
        expect(escalation.fromExecutor).toBe('std-exec');
        expect(escalation.fromTier).toBe('standard');
        expect(escalation.toExecutor).toBe('capable-exec');
        expect(escalation.toTier).toBe('capable-1');
    });

    // 1326 R8: the ladder's human `Escalating:` line used to be suppressed entirely in JSON mode,
    // which is exactly how the workflow surface runs — the only recovery signal an operator has
    // vanished while recovery itself worked. It must reach the durable run record instead, with
    // stdout still parseable and the structured event unchanged.
    test('R8: JSON mode keeps the Escalating line in the durable run record', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'agent-escalation-'));
        try {
            const bus = new EventBus<Record<string, (event: unknown) => void>>();
            const escalations: Array<Record<string, unknown>> = [];
            bus.on('agent.invoke.escalated', (event) => escalations.push(event as Record<string, unknown>));
            const { lines, errors, output } = captureOutput();
            const svc = new AgentService({ cwd, env: {}, output, agentConfig: ladderConfig, events: bus });
            const { deps, runPromptCommand } = sequentialDispatchDeps([
                makeRunResult({ exitCode: 1, stderr: 'Error: rate limit exceeded (429)' }),
                makeRunResult({ exitCode: 0 }),
            ]);

            const code = await svc.run('Implement the task', { agent: 'auto', stage: 'implement', json: true }, deps);

            expect(code).toBe(0);
            expect(runPromptCommand.mock.calls.map((c) => c[0] as string)).toEqual(['pi', 'claude']);
            // Human stderr stays suppressed in JSON mode (stdout is the machine channel).
            expect(errors.some((e) => e.includes('Escalating:'))).toBe(false);
            // …but the durable record carries the line naming both executors.
            const runsDir = join(cwd, '.spur', 'memory', 'runs');
            const log = readdirSync(runsDir)
                .map((f) => readFileSync(join(runsDir, f), 'utf8'))
                .join('\n');
            expect(log).toContain('Escalating: std-exec');
            expect(log).toContain('retrying on capable-exec');
            // Exactly one unchanged structured escalation event.
            expect(escalations).toHaveLength(1);
            // And the machine channel is still JSON.
            expect(lines.some((l) => l.trim().startsWith('{'))).toBe(true);
        } finally {
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('R2: exhaustion exits non-zero naming stage, tiers attempted, and executors tried — no fall-through to agent.default', async () => {
        // A configured agent.default must never receive the exhausted dispatch.
        const { escalations, exhaustions, errors, svc } = escalationHarness({ ...ladderConfig, default: 'std-exec' });
        const { deps, runPromptCommand } = sequentialDispatchDeps([
            makeRunResult({ exitCode: 1, stderr: 'Error: 429 Too Many Requests' }),
        ]);

        const code = await svc.run('Implement the task', { agent: 'auto', stage: 'implement', json: false }, deps);

        // Fails loudly — non-zero exit, never a silent give-up.
        expect(code).not.toBe(0);
        // Exactly the two ladder executors were dispatched — the agent.default
        // fall-through never spawned a dispatch.
        expect(runPromptCommand).toHaveBeenCalledTimes(2);
        expect(runPromptCommand.mock.calls.map((c) => c[0] as string)).toEqual(['pi', 'claude']);
        // The report carries all three: stage, tiers attempted, executors tried.
        const exhausted = errors.find((e) => e.includes('Escalation chain exhausted'));
        expect(exhausted).toBeDefined();
        expect(exhausted).toContain('stage=implement');
        expect(exhausted).toContain('tiers attempted: standard, capable-1');
        expect(exhausted).toContain('executors tried: std-exec, capable-exec');
        // One escalation happened before exhaustion; nothing further.
        expect(escalations).toHaveLength(1);
        // The exhaustion is also a structured event (--json parity with the stderr
        // diagnostic — review 0540 minor): stage, tiers, executors, attempt count.
        expect(exhaustions).toHaveLength(1);
        const exhaustedEvent = exhaustions[0] as Record<string, unknown>;
        expect(exhaustedEvent.stage).toBe('implement');
        expect(exhaustedEvent.tiersAttempted).toEqual(['standard', 'capable-1']);
        expect(exhaustedEvent.executorsTried).toEqual(['std-exec', 'capable-exec']);
        expect(exhaustedEvent.attempts).toBe(2);
        expect(exhaustedEvent.severity).toBe('error');
    });

    test('0982 R2: a disabled tier-eligible fallback profile is skipped by the shared funnel', async () => {
        // The changed fallback-tier selection starts from `cheapestEligibleExecutors` and only
        // then applies the local exclusions. A disabled capable-1 profile must be filtered by the
        // funnel, so the chain exhausts instead of dispatching a disabled executor (R2/R3).
        const config: AgentConfig = {
            executors: [
                { name: 'std-exec', agent: 'pi', tier: 'standard', disabled: false },
                { name: 'capable-disabled', agent: 'claude', tier: 'capable-1', disabled: true },
            ],
        };
        const { svc, errors } = escalationHarness(config);
        const { deps, runPromptCommand } = sequentialDispatchDeps([
            makeRunResult({ exitCode: null, signal: 'SIGKILL', stderr: '' }),
        ]);

        const code = await svc.run('Implement the task', { agent: 'auto', stage: 'implement', json: false }, deps);

        expect(code).not.toBe(0);
        // Only the live starting rung dispatched; the disabled fallback never did.
        expect(runPromptCommand.mock.calls.map((c) => c[0] as string)).toEqual(['pi']);
        expect(errors.some((e) => e.includes('Escalation chain exhausted'))).toBe(true);
    });

    test('R3: escalation into an unconfigured fallback tier is reported unreachable and continues to the next reachable tier', async () => {
        // The live `.spur/config.yaml` gap as a fixture: capable-2 is
        // unconfigured while capable-1 and capable-3 are live. Stage `verify`
        // (min_tier capable-1) declares resource-exhaustion → capable-2 — the
        // ladder must walk past the gap to capable-3 instead of terminating
        // as exhausted.
        const gapConfig: AgentConfig = {
            executors: [
                { name: 'omp-deepseek', agent: 'omp', tier: 'capable-1', disabled: false },
                { name: 'codex-sol', agent: 'codex', tier: 'capable-3', disabled: false },
            ],
        };
        const { escalations, errors, svc } = escalationHarness(gapConfig);
        const { deps, runPromptCommand } = sequentialDispatchDeps([
            makeRunResult({ exitCode: 1, stderr: '429 Usage limit reached for 5 hour' }),
            makeRunResult({ exitCode: 0 }),
        ]);

        const code = await svc.run('Verify the task', { agent: 'auto', stage: 'verify', json: false }, deps);

        // The run continued past the gap and succeeded — not exhaustion.
        expect(code).toBe(0);
        expect(runPromptCommand.mock.calls.map((c) => c[0] as string)).toEqual(['omp', 'codex']);
        // The gap is reported as unreachable, naming the tier.
        const unreachable = errors.find((e) => e.includes('unreachable'));
        expect(unreachable).toBeDefined();
        expect(unreachable).toContain('capable-2');
        // ...and it is distinguishable from a failed rung: no chain-exhausted report.
        expect(errors.some((e) => e.includes('Escalation chain exhausted'))).toBe(false);
        expect(escalations).toHaveLength(1);
    });

    test('R3: an unreachable starting tier (min_tier gap) also reports and continues', async () => {
        // Stage `plan` floors at capable-2 — unconfigured in the same fixture.
        const gapConfig: AgentConfig = {
            executors: [
                { name: 'omp-deepseek', agent: 'omp', tier: 'capable-1', disabled: false },
                { name: 'codex-sol', agent: 'codex', tier: 'capable-3', disabled: false },
            ],
        };
        const { errors, svc } = escalationHarness(gapConfig);
        const { deps, runPromptCommand } = sequentialDispatchDeps([makeRunResult({ exitCode: 0 })]);

        const code = await svc.run('Plan the task', { agent: 'auto', stage: 'plan', json: false }, deps);

        // The run continues from the next reachable tier (capable-3 → codex).
        expect(code).toBe(0);
        expect(runPromptCommand).toHaveBeenCalledTimes(1);
        expect(resolvedAgent({ runPromptCommand })).toBe('codex');
        const unreachable = errors.find((e) => e.includes('unreachable'));
        expect(unreachable).toBeDefined();
        expect(unreachable).toContain("Stage 'plan'");
        expect(unreachable).toContain('capable-2');
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService.doctor — detection cache & --probe-health (B4/0683)
// ---------------------------------------------------------------------------

import type { FileSystem } from '@gobing-ai/ts-runtime';
import { executorFingerprint } from '../../src/services/agent-service';

// A run writes `.spur/` under its cwd; a shared `/tmp/.spur` makes later runs treat `/tmp` as a project.
const TEST_CWD = mkdtempSync(join(tmpdir(), 'spur-test-cwd-'));
afterAll(() => rmSync(TEST_CWD, { recursive: true, force: true }));

function memoryFs(): FileSystem {
    const files = new Map<string, string>();
    const fs = {
        exists: (p: string) => files.has(p),
        readFile: (p: string) => {
            const body = files.get(p);
            if (body === undefined) throw new Error(`ENOENT: ${p}`);
            return body;
        },
        writeFile: (p: string, content: string) => {
            files.set(p, content);
        },
        rename: (src: string, dest: string) => {
            const body = files.get(src);
            if (body === undefined) throw new Error(`ENOENT rename: ${src}`);
            files.set(dest, body);
            files.delete(src);
        },
        resolve: (...segments: string[]) => join('/cache-root', ...segments),
    };
    return fs as unknown as FileSystem;
}

const CACHE_PATH = '/cache-root/.spur/run/agent-doctor.json';

function cacheDeps(fs: FileSystem = memoryFs(), clock = { t: 1_000_000 }) {
    const runAll = mock(() =>
        Promise.resolve([mockDoctorResult({ agent: 'a-one', tier: 2 }), mockDoctorResult({ agent: 'b-two', tier: 2 })]),
    );
    const runOne = mock((name: string) => Promise.resolve(mockDoctorResult({ agent: name, tier: 2 })));
    const deps = {
        doctorRunner: { runAll, runOne },
        fileSystem: fs,
        now: () => clock.t,
    } as unknown as AgentRunDeps;
    return { fs, clock, runAll, runOne, deps };
}

function readCache(fs: FileSystem): { capturedAt: string; schemaVersion: number } {
    return JSON.parse(fs.readFile(CACHE_PATH) as string);
}

describe('AgentService.doctor — detection cache & --probe-health (B4/0683)', () => {
    test('R3: fingerprint is order-independent and field-sensitive', () => {
        const z = { name: 'z', agent: 'omp', disabled: false };
        expect(executorFingerprint([z, { name: 'a', agent: 'pi', model: 'x/y', disabled: false }])).toBe(
            executorFingerprint([{ name: 'a', agent: 'pi', disabled: false, model: 'x/y' }, z]),
        );
        expect(executorFingerprint([z, { name: 'a', agent: 'pi', disabled: false, model: 'x/y' }])).not.toBe(
            executorFingerprint([z, { name: 'a', agent: 'pi', disabled: false, model: 'q/w' }]),
        );
        expect(executorFingerprint([z, { name: 'a', agent: 'pi', disabled: false, tier: 'capable-2' }])).not.toBe(
            executorFingerprint([z, { name: 'a', agent: 'pi', disabled: false }]),
        );
        expect(executorFingerprint(undefined)).toBe(executorFingerprint([]));
    });

    test('R10: second full-set call serves the cache (runAll once) with a dated footer note', async () => {
        const { lines, output } = captureOutput();
        const svc = makeService({}, output);
        const h = cacheDeps();
        await svc.doctor({ json: false }, h.deps);
        expect(h.runAll).toHaveBeenCalledTimes(1);
        await svc.doctor({ json: false }, h.deps);
        expect(h.runAll).toHaveBeenCalledTimes(1);
        const note = lines.find((l) => l.includes('cached'));
        expect(note).toContain('.spur/run/agent-doctor.json');
        expect(note).toContain('--force-refresh to re-detect');
    });

    test('R10: --json reports cache structurally — miss first, hit second with ageMs', async () => {
        const jsonLines: string[] = [];
        const jsonOut = { write: (s: string) => jsonLines.push(s), error: () => {} };
        const svc = makeService({}, jsonOut as AgentServiceOutput);
        const h = cacheDeps();
        await svc.doctor({ json: true }, h.deps);
        const first = JSON.parse(jsonLines.at(-1) ?? '{}') as {
            cache: { hit: boolean; ageMs: number | null; path: string };
        };
        expect(first.cache.hit).toBe(false);
        expect(first.cache.ageMs).toBeNull();

        h.clock.t += 5_000;
        await svc.doctor({ json: true }, h.deps);
        const second = JSON.parse(jsonLines.at(-1) ?? '{}') as { cache: { hit: boolean; ageMs: number | null } };
        expect(second.cache.hit).toBe(true);
        expect(second.cache.ageMs).toBe(5_000);
    });

    test('TTL: a cached entry older than 60s is a miss', async () => {
        const svc = makeService();
        const h = cacheDeps();
        await svc.doctor({ json: false }, h.deps);
        h.clock.t += 60_001;
        await svc.doctor({ json: false }, h.deps);
        expect(h.runAll).toHaveBeenCalledTimes(2);
    });

    test('R11/--force-refresh: skips the read, re-runs, advances capturedAt', async () => {
        const svc = makeService();
        const h = cacheDeps();
        await svc.doctor({ json: false }, h.deps);
        const before = readCache(h.fs);
        h.clock.t += 1_000;
        await svc.doctor({ json: true, forceRefresh: true }, h.deps);
        expect(h.runAll).toHaveBeenCalledTimes(2);
        expect(readCache(h.fs).capturedAt > before.capturedAt).toBe(true);
    });

    test('R14: corrupt/stale/wrong-fingerprint caches degrade to a live run and rewrite a valid file', async () => {
        for (const body of ['not json at all', JSON.stringify({ schemaVersion: 0 })]) {
            const h = cacheDeps();
            h.fs.writeFile(CACHE_PATH, body);
            const exit = await makeService().doctor({ json: false }, h.deps);
            expect(exit).toBe(0);
            expect(h.runAll).toHaveBeenCalledTimes(1);
            expect(readCache(h.fs).schemaVersion).toBe(1);
        }
        // Wrong fingerprint.
        const h2 = cacheDeps();
        h2.fs.writeFile(
            CACHE_PATH,
            JSON.stringify({
                schemaVersion: 1,
                fingerprint: 'different',
                capturedAt: new Date().toISOString(),
                results: [],
            }),
        );
        expect(await makeService().doctor({ json: false }, h2.deps)).toBe(0);
        expect(h2.runAll).toHaveBeenCalledTimes(1);

        // Stale capturedAt (fp matches the empty executor set but age exceeds TTL).
        const h3 = cacheDeps();
        h3.clock.t = Date.parse('2020-01-01T00:00:00Z');
        h3.fs.writeFile(
            CACHE_PATH,
            JSON.stringify({
                schemaVersion: 1,
                fingerprint: executorFingerprint(undefined),
                capturedAt: '2019-01-01T00:00:00Z',
                results: [],
            }),
        );
        expect(await makeService().doctor({ json: false }, h3.deps)).toBe(0);
        expect(h3.runAll).toHaveBeenCalledTimes(1);
    });

    test('R6: unwritable cache path still returns the live result', async () => {
        const failingFs = memoryFs();
        Object.assign(failingFs, {
            writeFile: () => {
                throw new Error('EACCES: denied');
            },
        });
        const { lines, errors, output } = captureOutput();
        const svc = makeService({}, output);
        const h = cacheDeps(failingFs);
        const exit = await svc.doctor({ json: false }, h.deps);
        expect(exit).toBe(0);
        expect(lines.join('\n')).toContain('2 usable, 0 missing');
        expect(errors.join('') + lines.join('')).toContain('could not update .spur/run/agent-doctor.json');
    });

    test('R7/--probe-health: never reads or writes the cache', async () => {
        const svc = makeService();
        const h = cacheDeps();
        await svc.doctor({ json: false }, h.deps); // populate
        const before = readCache(h.fs);
        h.clock.t += 1_000;
        await svc.doctor({ json: false, probeHealth: true }, h.deps);
        expect(h.runAll).toHaveBeenCalledTimes(2); // probed live
        expect(readCache(h.fs).capturedAt).toBe(before.capturedAt); // untouched
    });

    test('R8: fresh cache covers the selector → served without probe; miss runs one probe and writes nothing', async () => {
        const svc = makeService({}, nullOutput(), {
            executors: [
                { name: 'a-one', agent: 'claude', disabled: false },
                { name: 'b-two', agent: 'omp', disabled: false },
            ],
        } as AgentConfig);
        const h = cacheDeps();
        await svc.doctor({ json: false }, h.deps); // cache holds rows for a-one/b-two

        const hit = cacheDeps(h.fs, h.clock);
        await svc.doctor({ json: false, agent: 'a-one' }, hit.deps);
        expect(hit.runAll).not.toHaveBeenCalled();
        expect(hit.runOne).not.toHaveBeenCalled();

        const miss = cacheDeps(memoryFs());
        await svc.doctor({ json: false, agent: 'a-one' }, miss.deps);
        expect(miss.runAll).not.toHaveBeenCalled();
        expect(miss.runOne).toHaveBeenCalledWith('a-one');
        expect(miss.fs.exists(CACHE_PATH)).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// Tests: capability attestation gate (task 0706)
// ---------------------------------------------------------------------------

describe('AgentService.runTraced capability gate (task 0706)', () => {
    const attestedExecutor = {
        name: 'attested-1',
        agent: 'pi',
        tier: 'standard',
        executionCapabilities: {
            version: 1,
            axes: {
                fsWrite: { state: 'enforced', provenance: 'operator-configured' },
                processSpawn: { state: 'enforced', provenance: 'native-known' },
            },
        },
    } as const;

    test('unknown attestation fails closed BEFORE spawn with an axis-by-axis diagnostic (R5/S2)', async () => {
        const svc = makeService({}, nullOutput(), {
            executors: [{ name: 'bare-1', agent: 'pi', tier: 'standard', disabled: false }],
        });
        const { deps, runner } = mockDeps();
        const result = await svc.runTraced(
            'prompt',
            { agent: 'bare-1', requiresCapabilities: JSON.stringify({ fsWrite: 'available' }) },
            deps,
        );
        expect(result.exitCode).toBe(2);
        expect(result.invocation).toBeUndefined();
        expect(runner.runPromptCommand).not.toHaveBeenCalled();
        expect(result.message).toContain('bare-1');
        expect(result.message).toContain('fsWrite: required=available actual=unknown provenance=unattested');
    });

    test('sufficient enforced attestation dispatches and records bounded evidence (R1/S1/R7)', async () => {
        const svc = makeService({}, nullOutput(), { executors: [attestedExecutor as unknown as AgentExecutorConfig] });
        const { deps } = mockDeps();
        const workflowEvents: AgentExecutionEvent[] = [];
        const result = await svc.runTraced(
            'prompt',
            {
                agent: 'attested-1',
                requiresCapabilities: JSON.stringify({ fsWrite: 'enforced', processSpawn: 'available' }),
            },
            deps,
            {
                correlation: { runId: 'cap-run', actionId: 'action-cap', executionId: 'exec-cap' },
                observer: (event) => workflowEvents.push(event),
            },
        );
        expect(result.exitCode).toBe(0);
        const started = workflowEvents.find((event) => event.kind === 'started') as
            | { routing?: { capabilities?: Array<{ axis: string; satisfied: boolean }> } }
            | undefined;
        expect(started?.routing?.capabilities).toBeDefined();
        const fsWrite = started?.routing?.capabilities?.find((entry) => entry.axis === 'fsWrite');
        expect(fsWrite).toMatchObject({ required: 'enforced', state: 'enforced', satisfied: true });
    });

    test('escalation hop re-checks the gate against the new executor (R5)', async () => {
        const svc = makeService({}, nullOutput(), {
            executors: [
                attestedExecutor as unknown as AgentExecutorConfig,
                { name: 'bare-2', agent: 'pi', tier: 'standard', disabled: false },
            ],
        });
        const { deps } = mockDeps();
        // No stage context is wired here, so the escalation ladder itself is
        // covered by the dedicated 0407 tests; this test pins that the gate
        // input rides every dispatch — the unit-level per-attempt re-evaluation
        // is asserted by the loop's use of `currentExecutor` (see gate source).
        const result = await svc.runTraced(
            'prompt',
            { agent: 'bare-2', requiresCapabilities: JSON.stringify({ fsWrite: 'available' }) },
            deps,
        );
        expect(result.exitCode).toBe(2);
        expect(result.message).toContain('bare-2');
    });

    test('actions without requirements keep dispatching unchanged (R4/S3 backward compat)', async () => {
        const svc = makeService({}, nullOutput(), {
            executors: [{ name: 'bare-3', agent: 'pi', tier: 'standard', disabled: false }],
        });
        const { deps, runner } = mockDeps();
        const result = await svc.runTraced('prompt', { agent: 'bare-3' }, deps);
        expect(result.exitCode).toBe(0);
        expect(runner.runPromptCommand).toHaveBeenCalledTimes(1);
    });

    test('invalid requiresCapabilities shape fails closed before resolution/spawn (R8)', async () => {
        const svc = makeService({}, nullOutput());
        const { deps, runner } = mockDeps();
        const badJson = await svc.runTraced('prompt', { agent: 'pi', requiresCapabilities: '{not-json' }, deps);
        expect(badJson.exitCode).toBe(2);
        expect(badJson.message).toContain('invalid requiresCapabilities JSON');
        const badAxis = await svc.runTraced(
            'prompt',
            { agent: 'pi', requiresCapabilities: JSON.stringify({ teleport: 'available' }), disabled: false },
            deps,
        );
        expect(badAxis.exitCode).toBe(2);
        expect(badAxis.message).toContain('teleport');
        expect(runner.runPromptCommand).not.toHaveBeenCalled();
    });

    test('model tier is never a capability signal (R8/S4): tiered executor without attestation still fails', async () => {
        const svc = makeService({}, nullOutput(), {
            executors: [{ name: 'top-tier', agent: 'pi', tier: 'capable-3', disabled: false }],
        });
        const { deps } = mockDeps();
        const result = await svc.runTraced(
            'prompt',
            { agent: 'top-tier', requiresCapabilities: JSON.stringify({ fsWrite: 'available' }) },
            deps,
        );
        expect(result.exitCode).toBe(2);
        expect(result.message).toContain('actual=unknown');
    });
});

// ---------------------------------------------------------------------------
// Tests: disabled executors (0796 / ADR-111)
describe('disabled executors (0796)', () => {
    const disabledConfig: AgentConfig = {
        default: 'live',
        executors: [
            { name: 'live', agent: 'omp', disabled: false },
            { name: 'retired', agent: 'codex', disabled: true },
        ],
    };

    test('R3/R4: explicit pin to a disabled executor fails with exitCode 2 before any spawn', async () => {
        const svc = makeConfiguredService(disabledConfig);
        const { deps, runner } = mockResolutionDeps();
        const result = await svc.runTraced('prompt', { agent: 'retired' }, deps);
        expect(result.exitCode).toBe(2);
        expect(result.message).toContain("Executor 'retired' is disabled");
        expect(result.message).toContain('agent.executors.retired.disabled');
        expect(runner.runPromptCommand).not.toHaveBeenCalled();
    });

    test('R3: stage walk skips disabled executors and dispatches the next eligible one', async () => {
        const cfg: AgentConfig = {
            default: 'cheap-exec',
            executors: [
                { name: 'cheap-exec', agent: 'pi', tier: 'cheap', disabled: true },
                { name: 'std-exec', agent: 'omp', tier: 'standard', disabled: false },
            ],
        };
        const svc = makeConfiguredService(cfg, {}, roleMap());
        const { deps, runner } = mockResolutionDeps();
        // scribe/changelog starts at the cheap tier: the disabled cheap-exec must
        // not be dispatched (and the disabled default must not trip the pin guard).
        const code = await svc.run('Generate the changelog', { agent: 'auto', stage: 'changelog', json: true }, deps);
        expect(code).toBe(0);
        // Dispatch target is std-exec's canonical agent; cheap-exec (agent 'pi')
        // — disabled and default — was never dispatched.
        expect(resolvedAgent(runner)).toBe('omp');
    });

    test('R3/R6: a role whose every tier-eligible executor is disabled fails naming the disabled set', async () => {
        const { lines, errors, output } = captureOutput();
        const cfg: AgentConfig = {
            default: 'cap-exec',
            executors: [{ name: 'cap-exec', agent: 'codex', tier: 'capable-1', disabled: true }],
        };
        const svc = makeConfiguredService(cfg, {}, roleMap(), output);
        const doctorRunner = {
            runAll: mock(() => Promise.resolve([])),
            runOne: mock(() => Promise.resolve(mockDoctorResult({ agent: 'cap-exec', usable: false }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const code = await svc.doctor({ json: true, agent: 'reviewer' }, { doctorRunner });
        expect(code).not.toBe(0);
        const envelope = JSON.parse(lines.find((l) => l.includes('"error"')) ?? '{}');
        expect(envelope.error?.message).toContain('disabled: cap-exec');
        expect(errors).toEqual([]);
    });

    test('R5: toggling disabled changes the executor fingerprint', () => {
        const enabled = [{ name: 'a', agent: 'pi', disabled: false }];
        const disabled = [{ name: 'a', agent: 'pi', disabled: true }];
        expect(executorFingerprint(enabled)).not.toBe(executorFingerprint(disabled));
    });

    test('R6: doctor inventories a disabled executor as a synthesized non-probed row', async () => {
        const { lines, output } = captureOutput();
        const svc = makeConfiguredService(disabledConfig, {}, undefined, output);
        // runAll only reports the enabled agent — the disabled row must be
        // synthesized without a probe (it does not appear in the probe results).
        const doctorRunner = {
            runAll: mock(() => Promise.resolve([mockDoctorResult({ agent: 'omp', installed: true, usable: true })])),
            runOne: mock(() => Promise.resolve(mockDoctorResult({ agent: 'omp', installed: true, usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const runAll = doctorRunner?.runAll as ReturnType<typeof mock>;
        const exitCode = await svc.doctor({ json: true }, { doctorRunner });
        expect(exitCode).toBe(0);
        const parsed = JSON.parse(lines.find((l) => l.includes('"agents"')) ?? '');
        const retired = (parsed.agents as Array<{ agent: string; disabled: boolean; usable: boolean }>).find(
            (a) => a.agent === 'retired',
        );
        expect(retired).toBeDefined();
        expect(retired?.disabled).toBe(true);
        expect(retired?.usable).toBe(false);
        // Inventory rows (omp) plus the one synthesized disabled row (retired);
        // no probe result exists for the disabled profile.
        expect(parsed.agents.map((a: { agent: string }) => a.agent).sort()).toEqual(['omp', 'retired']);
        expect(runAll).toHaveBeenCalledTimes(1);
    });

    test('R6: a named disabled executor renders its row and exits 1 without a probe', async () => {
        const { lines, output } = captureOutput();
        const svc = makeConfiguredService(disabledConfig, {}, undefined, output);
        const doctorRunner = {
            runAll: mock(() => Promise.resolve([mockDoctorResult({ agent: 'omp', installed: true, usable: true })])),
            runOne: mock(() => Promise.resolve(mockDoctorResult({ agent: 'codex', installed: true, usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const runOne = doctorRunner?.runOne as ReturnType<typeof mock>;
        const exitCode = await svc.doctor({ json: true, agent: 'retired' }, { doctorRunner });
        expect(exitCode).toBe(1);
        const parsed = JSON.parse(lines.find((l) => l.includes('"agents"')) ?? '');
        expect(parsed.agents).toHaveLength(1);
        expect(parsed.agents[0].agent).toBe('retired');
        expect(parsed.agents[0].disabled).toBe(true);
        expect(parsed.agents[0].usable).toBe(false);
        expect(runOne).not.toHaveBeenCalled();
    });

    test('R6: an all-disabled fleet still exits 0 for inventory', async () => {
        const svc = makeConfiguredService({
            executors: [{ name: 'retired', agent: 'codex', disabled: true }],
        } as AgentConfig);
        const doctorRunner = {
            runAll: mock(() => Promise.resolve([])),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];
        const exitCode = await svc.doctor({ json: false }, { doctorRunner });
        expect(exitCode).toBe(0);
    });

    test('R5: successful role JSON places the enabled elected executor first and still lists the disabled row', async () => {
        const { lines, output } = captureOutput();
        const cfg: AgentConfig = {
            default: 'coder',
            executors: [
                { name: 'retired', agent: 'codex', tier: 'standard', disabled: true },
                { name: 'live', agent: 'omp', tier: 'standard', disabled: false },
            ],
        };
        const svc = makeConfiguredService(cfg, {}, roleMap(), output);
        const runAll = mock(() => Promise.resolve([mockDoctorResult({ agent: 'live', usable: true })]));
        const runOne = mock((name: string) => Promise.resolve(mockDoctorResult({ agent: name, usable: true })));
        const doctorRunner = { runAll, runOne } as unknown as AgentRunDeps['doctorRunner'];
        const exitCode = await svc.doctor({ json: true, agent: 'coder' }, { doctorRunner });
        expect(exitCode).toBe(0);
        const parsed = JSON.parse(lines.find((l) => l.includes('"agents"')) ?? '{}') as {
            agents: Array<{ agent: string; disabled: boolean; usable: boolean }>;
        };
        expect(parsed.agents[0]?.agent).toBe('live');
        expect(parsed.agents[0]?.disabled).toBe(false);
        expect(parsed.agents[0]?.usable).toBe(true);
        const retired = parsed.agents.find((row) => row.agent === 'retired');
        expect(retired).toMatchObject({ agent: 'retired', disabled: true, usable: false });
        expect(runAll).toHaveBeenCalledTimes(1);
        expect(runOne.mock.calls.every((call) => call[0] !== 'codex')).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// Tests: in-run quota exclusion (0799 / ADR-111 R3/R14)
describe('in-run quota exclusion (0799 R3)', () => {
    const quotaConfig: AgentConfig = {
        executors: [
            { name: 'std-exec', agent: 'pi', tier: 'standard', disabled: false },
            { name: 'capable-exec', agent: 'claude', tier: 'capable-1', disabled: false },
        ],
    };

    test('a correlated quota event escalates as resource-exhaustion even when stderr is generic', async () => {
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const { errors, output } = captureOutput();
        const svc = new AgentService({
            cwd: process.cwd(),
            env: {},
            output,
            agentConfig: quotaConfig,
            events: bus,
            roles: roleMap(),
        });
        let callIndex = 0;
        const runPromptCommand = mock(
            async (
                _agent: string,
                _opts: unknown,
                extras?: { correlation?: { runId?: string }; quotaContext?: { executor?: string } },
            ) => {
                const idx = callIndex++;
                if (idx === 0) {
                    await bus.emit('agent.quota.exhausted', {
                        attribution: { executor: extras?.quotaContext?.executor ?? 'std-exec' },
                        correlation: { runId: extras?.correlation?.runId },
                    });
                    return makeRunResult({ exitCode: 1, stderr: 'provider said nope' });
                }
                return makeRunResult({ exitCode: 0 });
            },
        );
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const deps = { runner: { runPromptCommand } as unknown as AgentRunDeps['runner'], detector, doctorRunner };

        const code = await svc.run('Implement the task', { agent: 'auto', role: 'coder', json: false }, deps);

        expect(code).toBe(0);
        expect(runPromptCommand.mock.calls.map((call) => call[0] as string)).toEqual(['pi', 'claude']);
        expect(
            (runPromptCommand.mock.calls[0]?.[2] as { quotaContext?: { executor?: string } } | undefined)?.quotaContext
                ?.executor,
        ).toBe('std-exec');
        expect(errors.some((line) => line.includes('Escalating: std-exec'))).toBe(true);
        expect(errors.some((line) => line.includes('resource-exhaustion'))).toBe(true);
        expect(errors.some((line) => line.includes('retrying on capable-exec'))).toBe(true);
    });

    test('a stage-sourced dispatch also attaches quotaContext and escalates on a correlated quota event', async () => {
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const { errors, output } = captureOutput();
        const svc = new AgentService({
            cwd: process.cwd(),
            env: {},
            output,
            agentConfig: quotaConfig,
            events: bus,
        });
        let callIndex = 0;
        const runPromptCommand = mock(
            async (
                _agent: string,
                _opts: unknown,
                extras?: { correlation?: { runId?: string }; quotaContext?: { executor?: string } },
            ) => {
                const idx = callIndex++;
                if (idx === 0) {
                    await bus.emit('agent.quota.exhausted', {
                        attribution: { executor: extras?.quotaContext?.executor ?? 'std-exec' },
                        correlation: { runId: extras?.correlation?.runId },
                    });
                    return makeRunResult({ exitCode: 1, stderr: 'provider said nope' });
                }
                return makeRunResult({ exitCode: 0 });
            },
        );
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const deps = { runner: { runPromptCommand } as unknown as AgentRunDeps['runner'], detector, doctorRunner };

        const code = await svc.run('Implement the task', { agent: 'auto', stage: 'implement', json: false }, deps);

        expect(code).toBe(0);
        expect(
            (runPromptCommand.mock.calls[0]?.[2] as { quotaContext?: { executor?: string } } | undefined)?.quotaContext
                ?.executor,
        ).toBe('std-exec');
        expect(runPromptCommand.mock.calls.map((call) => call[0] as string)).toEqual(['pi', 'claude']);
        expect(errors.some((line) => line.includes('resource-exhaustion'))).toBe(true);
    });

    test('an uncorrelated quota event does not escalate a generic failure', async () => {
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const { errors, output } = captureOutput();
        const svc = new AgentService({
            cwd: process.cwd(),
            env: {},
            output,
            agentConfig: quotaConfig,
            events: bus,
            roles: roleMap(),
        });
        const runPromptCommand = mock(
            async (
                _agent: string,
                _opts: unknown,
                extras?: { correlation?: { runId?: string }; quotaContext?: { executor?: string } },
            ) => {
                await bus.emit('agent.quota.exhausted', {
                    attribution: { executor: extras?.quotaContext?.executor ?? 'std-exec' },
                    correlation: { runId: 'not-this-run' },
                });
                return makeRunResult({ exitCode: 1, stderr: 'provider said nope' });
            },
        );
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const deps = { runner: { runPromptCommand } as unknown as AgentRunDeps['runner'], detector, doctorRunner };

        const code = await svc.run('Implement the task', { agent: 'auto', role: 'coder', json: false }, deps);

        expect(code).toBe(3);
        expect(runPromptCommand).toHaveBeenCalledTimes(1);
        expect(errors.some((line) => line.includes('Escalating:'))).toBe(false);
    });
});

test('the final dispatch guard runs after resolution and prevents a revoked launch', async () => {
    const { deps, runner, doctor } = mockDeps();
    const service = new AgentService({ cwd: TEST_CWD, env: {}, output: nullOutput() });
    const result = await service.runTraced('work', { agent: 'pi' }, deps, {
        beforeDispatch: async () => {
            expect(doctor.runOne).toHaveBeenCalled();
            throw new Error('stale-strategy');
        },
    });
    expect(result.exitCode).toBe(2);
    expect(result.message).toBe('stale-strategy');
    expect(runner.runPromptCommand).not.toHaveBeenCalled();
});

test('fleet spec execution validates the actual launch context and no longer requires a managed dispatch guard', async () => {
    // mkdtemp's random suffix is mixed-case and agent ids are lowercase-only: the project
    // is a fixed lowercase dir inside the temp parent, so the derived member id is valid.
    const root = mkdtempSync(join(tmpdir(), 'spur-fleet-launch-'));
    const project = join(root, 'alpha');
    mkdirSync(project, { recursive: true });
    const previous = process.cwd();
    const { deps, runner } = mockDeps();
    const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(db);
    try {
        mkdirSync(join(project, '.spur/agents'), { recursive: true });
        // 0858: the declaration rides the project config, read through the same seam
        // the CLI wires (`reloadAgentConfig`) — the fleet.json file is retired.
        // G72 R2: the member is DERIVED from that declaration; a stale generated spec file
        // left in `.spur/agents/` is ignored rather than shadowing the config.
        const fleetConfig: SpurConfig = {
            agent: {
                executors: [{ name: 'worker', agent: 'pi', disabled: false }],
                fleet: {
                    enabled: true,
                    strategy: 'rest',
                    warmIdleTtlMs: 900000,
                    autoSynthesizeFromDoctor: false,
                    members: [{ id: 'worker', executor: 'worker' }],
                },
            },
        };
        await saveAgentSpec(
            {
                id: 'alpha-worker',
                name: 'Worker',
                type: 'pi',
                workspace: project,
                purpose: 'fixture',
                tags: ['fleet:generated'],
                config: {},
            },
            join(project, '.spur/agents'),
        );
        const service = new AgentService({
            cwd: project,
            env: {},
            output: nullOutput(),
            getDb: async () => db,
            reloadAgentConfig: async () => fleetConfig,
        });
        const flags = { agent: 'pi', 'spec-id': 'alpha-worker' };
        await expect(service.runTraced('work', flags, deps)).rejects.toThrow('Ground-truth mismatch');
        process.chdir(project);
        // G71 R2: the `beforeDispatch` refusal is DELETED. The launch safety that remains is the
        // spec lookup plus the ground-truth assertions above — an operator (or a drained member)
        // can address a fleet member directly, which is how resume works.
        const addressed = await service.runTraced('work', flags, deps);
        expect(addressed.exitCode).toBe(0);
        expect(addressed.message ?? '').not.toContain('owning orchestrator');
        expect(runner.runPromptCommand).toHaveBeenCalledTimes(1);
        // A guard supplied by the orchestrator still runs (it is a lifecycle hook, not a gate).
        expect((await service.runTraced('work', flags, deps, { beforeDispatch: async () => {} })).exitCode).toBe(0);
        expect(runner.runPromptCommand).toHaveBeenCalledTimes(2);
    } finally {
        process.chdir(previous);
        await db.close();
        rmSync(root, { recursive: true, force: true });
    }
}, 15000);

// ---------------------------------------------------------------------------
// Tests: doctor capability surface (B8 / task 0889 R3/R5)
// ---------------------------------------------------------------------------

describe('AgentService.doctor session capability surface (B8 / task 0889)', () => {
    test('R3: --json carries the runner capability record per executor row', async () => {
        const { lines, output } = captureOutput();
        const svc = makeService({}, output, {
            executors: [
                { name: 'codex-exec', agent: 'codex', disabled: false },
                { name: 'mystery-exec', agent: 'mystery-bin', disabled: false },
            ],
        } as AgentConfig);
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([
                    mockDoctorResult({ agent: 'codex-exec', version: '0.164.0' }),
                    mockDoctorResult({ agent: 'mystery-exec', version: '1.2.3' }),
                ]),
            ),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];

        const exitCode = await svc.doctor({ json: true }, { doctorRunner });
        expect(exitCode).toBe(0);

        const parsed = JSON.parse(lines.find((l) => l.includes('"agents"')) ?? '');
        // Known binary → the record is surfaced verbatim (read, never re-declared).
        expect(parsed.agents[0].capabilities).toEqual({
            supportsResumeById: true,
            supportsSessionDir: false,
            supportsPersistentStdin: true,
            supportsStructuredOutput: true,
            verifiedAgainst: '0.164.0',
            note: 'no session-dir flag — sessionDir is ignored; warm turns go through `app-server` (turn-session driver), one-shot/`exec resume` through the shim argv',
        });
        // Fresh version → no staleness.
        expect(parsed.agents[0].capabilityStale).toBeNull();
        // Binary unknown to the runner → no record to surface.
        expect(parsed.agents[1].capabilities).toBeNull();
        expect(parsed.agents[1].capabilityStale).toBeNull();
    });

    test('R5: detected version drifting from verifiedAgainst is reported in --json', async () => {
        const { lines, output } = captureOutput();
        const svc = makeService({}, output, {
            executors: [{ name: 'codex-exec', agent: 'codex', disabled: false }],
        } as AgentConfig);
        const doctorRunner = {
            runAll: mock(() => Promise.resolve([mockDoctorResult({ agent: 'codex-exec', version: '0.999.0' })])),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];

        await svc.doctor({ json: true }, { doctorRunner });

        const parsed = JSON.parse(lines.find((l) => l.includes('"agents"')) ?? '');
        expect(parsed.agents[0].capabilityStale).toEqual({ verifiedAgainst: '0.164.0', detected: '0.999.0' });
    });

    test('R5: stale executor warns on stderr and marks the CAPS cell in text mode', async () => {
        const { lines, errors, output } = captureOutput();
        const svc = makeService({}, output, {
            executors: [{ name: 'codex-exec', agent: 'codex', disabled: false }],
        } as AgentConfig);
        const doctorRunner = {
            runAll: mock(() => Promise.resolve([mockDoctorResult({ agent: 'codex-exec', version: '0.999.0' })])),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];

        const exitCode = await svc.doctor({ json: false }, { doctorRunner });
        expect(exitCode).toBe(0);

        const table = lines.join('\n');
        expect(table).toContain('CAPS');
        // codex record: resume ✓, dir ✗, stdin ✓, structured ✓ — plus the stale marker.
        expect(table).toContain('r✓d✗s✓o✓⚠');
        expect(errors.some((e) => e.includes('capability-declaration-stale'))).toBe(true);
        expect(errors.some((e) => e.includes('codex-exec') && e.includes('0.999.0') && e.includes('0.164.0'))).toBe(
            true,
        );
    });

    test('R3: text table renders the CAPS cell without a stale marker when fresh', async () => {
        const { lines, errors, output } = captureOutput();
        const svc = makeService({}, output, {
            executors: [{ name: 'pi-exec', agent: 'pi', disabled: false }],
        } as AgentConfig);
        const doctorRunner = {
            runAll: mock(() => Promise.resolve([mockDoctorResult({ agent: 'pi-exec', version: '0.87.1' })])),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];

        await svc.doctor({ json: false }, { doctorRunner });

        const table = lines.join('\n');
        expect(table).toContain('r✓d✓s✓o✓');
        expect(table).not.toContain('⚠');
        expect(errors.some((e) => e.includes('capability-declaration-stale'))).toBe(false);
    });

    test('0899 R1/R3: branding-decorated detected versions matching verifiedAgainst emit no staleness', async () => {
        // Regression: pre-0899 exact compare false-positived on every real install
        // (`2.1.274 (Claude Code)`, `codex-cli 0.154.0`, `OpenClaw 2026.6.11 (e085fa1)`).
        const cases = [
            { name: 'claude-exec', agent: 'claude', version: '2.1.308 (Claude Code)' },
            { name: 'codex-exec', agent: 'codex', version: 'codex-cli 0.164.0' },
            { name: 'omp-exec', agent: 'omp', version: 'omp/18.2.3' },
            { name: 'openclaw-exec', agent: 'openclaw', version: 'OpenClaw 2026.6.11 (e085fa1)' },
            { name: 'ds-exec', agent: 'deepseek', version: 'deepseek-cli 0.2.2-rc.1' },
        ] as const;
        for (const c of cases) {
            const { lines, output } = captureOutput();
            const svc = makeService({}, output, {
                executors: [{ name: c.name, agent: c.agent, disabled: false }],
            } as AgentConfig);
            const doctorRunner = {
                runAll: mock(() => Promise.resolve([mockDoctorResult({ agent: c.name, version: c.version })])),
                runOne: mock(() => Promise.resolve(mockDoctorResult())),
            } as unknown as AgentRunDeps['doctorRunner'];

            await svc.doctor({ json: true }, { doctorRunner });

            const parsed = JSON.parse(lines.find((l) => l.includes('"agents"')) ?? '');
            expect(parsed.agents[0].capabilityStale).toBeNull();
        }
    });

    test('0899 R2: no core on either side is unverifiable — null, no staleness warning', async () => {
        // antigravity-cli's record is `unverified (CLI not installed)` — no core to
        // compare. Pre-0899 exact compare false-positived on every such install.
        const { lines, errors, output } = captureOutput();
        const svc = makeService({}, output, {
            executors: [{ name: 'agy-exec', agent: 'antigravity-cli', disabled: false }],
        } as AgentConfig);
        const doctorRunner = {
            runAll: mock(() => Promise.resolve([mockDoctorResult({ agent: 'agy-exec', version: '1.2.3' })])),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];

        await svc.doctor({ json: true }, { doctorRunner });

        const parsed = JSON.parse(lines.find((l) => l.includes('"agents"')) ?? '');
        expect(parsed.agents[0].capabilityStale).toBeNull();
        expect(errors.some((e) => e.includes('capability-declaration-stale'))).toBe(false);
    });

    test('0899 R3: prerelease core drift warns with the exact normalized text', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output, {
            executors: [{ name: 'ds-exec', agent: 'deepseek', disabled: false }],
        } as AgentConfig);
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([mockDoctorResult({ agent: 'ds-exec', version: 'deepseek-cli 0.1.5-rc.2' })]),
            ),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];

        await svc.doctor({ json: false }, { doctorRunner });

        const warning = errors.find((e) => e.includes('capability-declaration-stale'));
        expect(warning).toBeDefined();
        expect(warning).toContain('"deepseek-cli 0.1.5-rc.2" (core 0.1.5-rc.2)');
        expect(warning).toContain('"0.2.2-rc.1" (core 0.2.2-rc.1)');
    });

    test('0899 R2: the stale warning quotes raw values and names the normalized cores', async () => {
        const { errors, output } = captureOutput();
        const svc = makeService({}, output, {
            executors: [{ name: 'codex-exec', agent: 'codex', disabled: false }],
        } as AgentConfig);
        const doctorRunner = {
            runAll: mock(() =>
                Promise.resolve([mockDoctorResult({ agent: 'codex-exec', version: 'codex-cli 0.999.0' })]),
            ),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];

        await svc.doctor({ json: false }, { doctorRunner });

        const warning = errors.find((e) => e.includes('capability-declaration-stale'));
        expect(warning).toBeDefined();
        expect(warning).toContain('"codex-cli 0.999.0" (core 0.999.0)');
        expect(warning).toContain('"0.164.0" (core 0.164.0)');
    });
});

// Tests: AgentService.doctor — availability provenance + usage snapshot (0893)
// ---------------------------------------------------------------------------

describe('AgentService.doctor — availability provenance (0893)', () => {
    const T0 = Date.parse('2026-09-18T06:00:00.000Z');

    /** doctorRunner returning nothing (disabled profiles render as synthesized rows). */
    function noopDoctorRunner(): AgentRunDeps['doctorRunner'] {
        return {
            runAll: mock(() => Promise.resolve([])),
            runOne: mock(() => Promise.resolve(mockDoctorResult())),
        } as unknown as AgentRunDeps['doctorRunner'];
    }

    /** fs stub: doctor cache miss + usage snapshot at `path` with `captured_at`. */
    function usageFs(capturedAt: string | null) {
        return {
            resolve: (...parts: string[]) => parts.join('/'),
            exists: (p: string) => capturedAt !== null && p.endsWith('agent-usage.json'),
            writeFile: () => Promise.resolve(),
            mkdir: () => Promise.resolve(),
            rename: () => Promise.resolve(),
            readFile: (p: string) => {
                if (capturedAt !== null && p.endsWith('agent-usage.json')) {
                    return JSON.stringify({ captured_at: capturedAt });
                }
                throw new Error(`unexpected read: ${p}`);
            },
        } as unknown as AgentRunDeps['fileSystem'];
    }

    function usageDeps(capturedAt: string | null, snapshotPath = '/tmp/spur-test/agent-usage.json') {
        return {
            doctorRunner: noopDoctorRunner(),
            fileSystem: usageFs(capturedAt),
            now: () => T0,
            usageSnapshotPathOverride: snapshotPath,
        } as AgentRunDeps & {
            usageSnapshotPathOverride: string;
        };
    }

    test('R1: bare-boolean disabled renders owner=operator, and --json keeps the normalized object', async () => {
        const { lines, output } = captureOutput();
        const svc = makeService({}, output, {
            executors: [
                { name: 'dis-bare', agent: 'omp', disabled: true },
                { name: 'live-exec', agent: 'omp', disabled: false },
            ],
        } as AgentConfig);
        const deps = usageDeps(null);
        const exitCode = await svc.doctor({ json: true, usageSnapshotPath: deps.usageSnapshotPathOverride }, deps);
        expect(exitCode).toBe(0);
        const parsed = JSON.parse(lines.find((l) => l.includes('"agents"')) ?? '');
        const bare = parsed.agents.find((a: { agent: string }) => a.agent === 'dis-bare');
        // Bare `true` is operator-owned; since/reason are null (no provenance recorded).
        expect(bare.availability).toEqual({ disabled: true, owner: 'operator', since: null, reason: null });
        // Table shows the same normalized ownership on the disabled row.
        const out2 = captureOutput();
        const textDeps = usageDeps(null);
        await makeService({}, out2.output, {
            executors: [
                { name: 'dis-bare', agent: 'omp', disabled: true },
                { name: 'live-exec', agent: 'omp', disabled: false },
            ],
        } as AgentConfig).doctor({ json: false, usageSnapshotPath: textDeps.usageSnapshotPathOverride }, textDeps);
        const table = out2.lines.join('\n');
        expect(table).toContain('OWNER');
        expect(table).toMatch(/dis-bare\s+.*operator/);
    });

    test('R1: object-form disabled renders owner/since/reason in table and JSON', async () => {
        const ownership = {
            owner: 'quota' as const,
            since: '2026-09-17T22:10:00.000Z',
            reason: 'agent.quota.exhausted dis-obj',
        };
        const { lines, output } = captureOutput();
        const svc = makeService({}, output, {
            executors: [{ name: 'dis-obj', agent: 'omp', disabled: ownership }],
        } as AgentConfig);
        const deps = usageDeps(null);
        await svc.doctor({ json: true, usageSnapshotPath: deps.usageSnapshotPathOverride }, deps);
        const parsed = JSON.parse(lines.find((l) => l.includes('"agents"')) ?? '');
        const obj = parsed.agents.find((a: { agent: string }) => a.agent === 'dis-obj');
        expect(obj.availability).toEqual({
            disabled: true,
            owner: 'quota',
            since: '2026-09-17T22:10:00.000Z',
            reason: 'agent.quota.exhausted dis-obj',
        });

        const out2 = captureOutput();
        const textDeps = usageDeps(null);
        await makeService({}, out2.output, {
            executors: [{ name: 'dis-obj', agent: 'omp', disabled: ownership }],
        } as AgentConfig).doctor({ json: false, usageSnapshotPath: textDeps.usageSnapshotPathOverride }, textDeps);
        const table = out2.lines.join('\n');
        expect(table).toContain('quota');
        expect(table).toContain('2026-09-17T22:10:00.000Z');
        expect(table).toContain('agent.quota.exhausted dis-obj');
    });

    test('R2: fresh snapshot reports capturedAt/age, stale:false; stale snapshot reports stale:true', async () => {
        const fresh = captureOutput();
        const freshDeps = usageDeps(new Date(T0 - 60_000).toISOString());
        await makeService({}, fresh.output, { executors: [] } as AgentConfig).doctor(
            { json: true, usageSnapshotPath: freshDeps.usageSnapshotPathOverride },
            freshDeps,
        );
        const freshParsed = JSON.parse(fresh.lines.find((l) => l.includes('"agents"')) ?? '');
        expect(freshParsed.usage).toEqual({
            capturedAt: new Date(T0 - 60_000).toISOString(),
            age: 60_000,
            stale: false,
            // 1419: the snapshot in this fixture predates the field, which reads as "nothing
            // unmeasured" rather than as an error.
            unreportedExecutors: [],
        });

        const stale = captureOutput();
        const staleDeps = usageDeps(new Date(T0 - 7 * 3_600_000).toISOString());
        await makeService({}, stale.output, { executors: [] } as AgentConfig).doctor(
            { json: true, usageSnapshotPath: staleDeps.usageSnapshotPathOverride },
            staleDeps,
        );
        const staleParsed = JSON.parse(stale.lines.find((l) => l.includes('"agents"')) ?? '');
        expect(staleParsed.usage.stale).toBe(true);
        expect(staleParsed.usage.age).toBe(7 * 3_600_000);
    });

    test('R2/R3: table renders usage footer fresh/stale/none; missing snapshot is silent', async () => {
        const run = async (capturedAt: string | null) => {
            const out = captureOutput();
            const deps = usageDeps(capturedAt);
            await makeService({}, out.output, { executors: [] } as AgentConfig).doctor(
                { json: false, usageSnapshotPath: deps.usageSnapshotPathOverride },
                deps,
            );
            return { table: out.lines.join('\n'), errors: out.errors };
        };
        const fresh = await run(new Date(T0 - 5 * 60_000).toISOString());
        expect(fresh.table).toContain(`usage: ${new Date(T0 - 5 * 60_000).toISOString()} (5m)`);
        const stale = await run(new Date(T0 - 8 * 3_600_000).toISOString());
        expect(stale.table).toContain('(stale)');
        const missing = await run(null);
        expect(missing.table).toContain('usage: none');
        // R3: the producer is optional — no warning fires for a missing snapshot.
        expect(missing.errors.join('\n')).not.toMatch(/[Ww]arning/);
    });
});

// ---------------------------------------------------------------------------
// Tests: AgentService.executorAvailability / resolveRoleFresh (B7 R6 / task 0895)
// ---------------------------------------------------------------------------

describe('AgentService fresh-roster reads', () => {
    const freshConfig = (executors: AgentExecutorConfig[]) =>
        (async () => ({ agent: { executors } }) as unknown as SpurConfig) satisfies () => Promise<SpurConfig | null>;

    test('executorAvailability falls back to the construction-time roster without a loader', async () => {
        const svc = makeService({}, nullOutput(), {
            executors: [
                { name: 'on', agent: 'omp', disabled: false },
                { name: 'off', agent: 'omp', disabled: true },
            ],
        });
        expect((await svc.executorAvailability('on'))?.disabled).toBe(false);
        expect(await svc.executorAvailability('off')).toEqual({
            disabled: true,
            owner: 'operator',
            since: undefined,
            reason: undefined,
        });
        expect(await svc.executorAvailability('missing')).toBeUndefined();
    });

    test('executorAvailability reads through the live loader when one is wired', async () => {
        const svc = new AgentService({
            cwd: process.cwd(),
            env: {},
            output: nullOutput(),
            agentConfig: { executors: [{ name: 'omp-zai', agent: 'omp', disabled: false }] },
            reloadAgentConfig: freshConfig([{ name: 'omp-zai', agent: 'omp', disabled: true }]),
        });
        expect((await svc.executorAvailability('omp-zai'))?.disabled).toBe(true);
    });

    test('resolveRoleFresh without a live roster is plain resolve()', async () => {
        const svc = makeService();
        const expected = { ok: false as const, exitCode: 2, message: 'stub' };
        const resolveSpy = mock(async () => expected);
        (svc as unknown as { resolve: typeof resolveSpy }).resolve = resolveSpy;
        expect(await svc.resolveRoleFresh({ agent: 'pi' })).toBe(expected);
        expect(resolveSpy).toHaveBeenCalledWith({ agent: 'pi' });
    });

    test('resolveRoleFresh walks the fresh roster, then restores the construction-time one', async () => {
        // The construction-time roster still lists `old-coder` as enabled; the live
        // loader says it was disabled mid-run and `new-coder` now serves the tier.
        const svc = new AgentService({
            cwd: process.cwd(),
            env: {},
            output: nullOutput(),
            roles: roleMap(),
            agentConfig: { executors: [{ name: 'old-coder', agent: 'omp', tier: 'standard', disabled: false }] },
            reloadAgentConfig: freshConfig([
                { name: 'old-coder', agent: 'omp', tier: 'standard', disabled: true },
                { name: 'new-coder', agent: 'pi', tier: 'standard', disabled: false },
            ]),
        });
        // resolveRoleFresh builds its own DoctorRunner; stub the probe so no binary runs.
        const probe = spyOn(DoctorRunner.prototype, 'runOne').mockImplementation(
            async (agent: string) => mockDoctorResult({ agent }) as Awaited<ReturnType<DoctorRunner['runOne']>>,
        );
        try {
            const fresh = await svc.resolveRoleFresh({ agent: 'auto', role: 'coder' });
            expect(fresh.ok).toBe(true);
            if (fresh.ok) expect(fresh.executor).toBe('new-coder');
        } finally {
            probe.mockRestore();
        }
        // The override is scoped to that one resolution.
        const after = await svc.resolve({ agent: 'auto', role: 'coder' }, mockDeps().deps);
        expect(after.ok).toBe(true);
        if (after.ok) expect(after.executor).toBe('old-coder');
    });
});

// ---------------------------------------------------------------------------
// 1264 — the catalog rescue for failures no FAILURE_RULES entry matched
// ---------------------------------------------------------------------------
// The rescue is a seam (`classifyUnmatchedFailure`) the composition root wires; these tests drive
// it with a recording double, so no maker, catalog or network is involved (AC1–AC3), and one test
// covers the wired function's redaction/attribution contract (AC5) through its own seam logic.

describe('AgentService executor-failure rescue (1264 R2/R3/R4)', () => {
    const rescueConfig: AgentConfig = {
        executors: [
            { name: 'std-exec', agent: 'pi', tier: 'standard', disabled: false },
            { name: 'capable-exec', agent: 'claude', tier: 'capable-1', disabled: false },
        ],
    };

    /** A recording rescue double plus the deps one dispatch sequence needs. */
    function harness(
        results: AgentRunResult[],
        rescue:
            | ((
                  evidence: string,
                  correlation: { runId?: string },
              ) => Promise<'resource-exhaustion' | 'auth' | undefined>)
            | undefined,
        settleExecutorFailure?: (runId: string, outcome: 'succeeded' | 'failed') => Promise<void>,
    ): {
        deps: AgentRunDeps;
        service: AgentService;
        dispatched: () => string[];
        errors: string[];
    } {
        const { errors, output } = captureOutput();
        const service = new AgentService({
            cwd: process.cwd(),
            env: {},
            output,
            agentConfig: rescueConfig,
            ...(rescue !== undefined ? { classifyUnmatchedFailure: rescue } : {}),
            ...(settleExecutorFailure !== undefined ? { settleExecutorFailure } : {}),
        });
        let callIndex = 0;
        const runPromptCommand = mock((agent: string) => {
            void agent;
            const idx = Math.min(callIndex++, results.length - 1);
            return Promise.resolve(results[idx] ?? results[results.length - 1]);
        });
        const detector = {
            detectOne: mock(() =>
                Promise.resolve({ name: 'pi', installed: true, version: '1.0.0', channels: [], error: null }),
            ),
        } as unknown as AgentRunDeps['detector'];
        const doctorRunner = {
            runOne: mock(() => Promise.resolve(mockDoctorResult({ usable: true }))),
        } as unknown as AgentRunDeps['doctorRunner'];
        const deps = {
            runner: { runPromptCommand } as unknown as AgentRunDeps['runner'],
            detector,
            doctorRunner,
        };
        return {
            deps,
            service,
            dispatched: () => runPromptCommand.mock.calls.map((call) => call[0] as string),
            errors,
        };
    }

    test('AC1: a rule match never consults the rescue', async () => {
        let calls = 0;
        const h = harness(
            [
                makeRunResult({ exitCode: 1, stderr: 'Error: rate limit exceeded (429)' }),
                makeRunResult({ exitCode: 0 }),
            ],
            async () => {
                calls++;
                return undefined;
            },
        );
        const code = await h.service.run(
            'Implement the task',
            { agent: 'auto', stage: 'implement', json: false },
            h.deps,
        );
        expect(code).toBe(0);
        expect(calls).toBe(0);
        expect(h.dispatched()).toEqual(['pi', 'claude']);
    });

    test('AC2: an unmatched exhaustion message fails over when the rescue accepts it', async () => {
        const evidence: string[] = [];
        const h = harness(
            [
                makeRunResult({ exitCode: 1, stderr: 'credits depleted for this billing period' }),
                makeRunResult({ exitCode: 0 }),
            ],
            async (text: string) => {
                evidence.push(text);
                return 'resource-exhaustion' as const;
            },
        );
        const code = await h.service.run(
            'Implement the task',
            { agent: 'auto', stage: 'implement', json: false },
            h.deps,
        );
        expect(code).toBe(0);
        // The rescue saw the raw failure text, and the 1260 exclusion rules sent the retry to the
        // next eligible executor.
        expect(evidence[0]).toContain('credits depleted');
        expect(h.dispatched()).toEqual(['pi', 'claude']);
    });

    test('a rescued retry settles deterministic failure even if the outcome recorder rejects', async () => {
        let pending = false;
        const outcomes: string[] = [];
        const h = harness(
            [
                makeRunResult({ exitCode: 1, stderr: 'credits depleted for this billing period' }),
                makeRunResult({ exitCode: 1, stderr: 'permission denied' }),
            ],
            async () => {
                pending = true;
                return 'resource-exhaustion';
            },
            async (_runId, outcome) => {
                if (!pending) return;
                outcomes.push(outcome);
                pending = false;
                throw new Error('outcome ledger unavailable');
            },
        );
        expect(
            await h.service.run('Implement the task', { agent: 'auto', stage: 'implement', json: false }, h.deps),
        ).toBe(3);
        expect(outcomes).toEqual(['failed']);
    });

    test("AC3: uncertainty, a thrown rescue and a permission denial all keep today's behaviour", async () => {
        for (const rescue of [
            async () => undefined,
            async () => {
                throw new Error('maker exploded');
            },
        ] as const) {
            const h = harness([makeRunResult({ exitCode: 1, stderr: 'credits depleted' })], rescue);
            const code = await h.service.run(
                'Implement the task',
                { agent: 'auto', stage: 'implement', json: false },
                h.deps,
            );
            expect(code).not.toBe(0);
            expect(h.dispatched()).toEqual(['pi']);
        }
        // A permission denial is terminal (0687 R9) — the rescue is never asked.
        let calls = 0;
        const denied = harness(
            [makeRunResult({ exitCode: 1, stderr: 'Error: permission denied writing to /etc/hosts' })],
            async () => {
                calls++;
                return 'auth' as const;
            },
        );
        const code = await denied.service.run(
            'Implement the task',
            { agent: 'auto', stage: 'implement', json: false },
            denied.deps,
        );
        expect(code).not.toBe(0);
        expect(calls).toBe(0);
        expect(denied.dispatched()).toEqual(['pi']);
    });

    test('AC4: without the seam an unmatched failure ends with no rescue attempt', async () => {
        // The default context carries no seam (the CLI adds it only under the flag), so the
        // unmatched failure is terminal exactly as before.
        const h = harness([makeRunResult({ exitCode: 1, stderr: 'credits depleted' })], undefined);
        const code = await h.service.run(
            'Implement the task',
            { agent: 'auto', stage: 'implement', json: false },
            h.deps,
        );
        expect(code).not.toBe(0);
        expect(h.dispatched()).toEqual(['pi']);
    });
});
