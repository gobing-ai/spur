import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { AgentConfigSchema, type RoutingPolicy } from '@gobing-ai/spur-config';
import type { DoctorRunner } from '@gobing-ai/ts-ai-runner';
import { _resetAgentServiceShimsForTest, AgentResolver } from '../../src/services/agent-resolver';
import type { AgentRoleDefinition, AgentServiceContext } from '../../src/services/agent-service';
import { type AgentExecutorConfig, executorAccount } from '../../src/services/executor-tier';

// AgentResolver is the `--agent` / role / stage resolution funnel AgentService owns. These tests
// pin its own state: the scoped fresh-roster override and the process-global bare-binary
// warn-once marker (with its test reset).

const ROLES = new Map<string, AgentRoleDefinition>([['coder', { tier: 'standard', stages: ['implement'] }]]);

function usableDoctor(): DoctorRunner {
    return {
        runOne: mock(async (agent: string) => ({
            agent,
            installed: true,
            version: '1.0.0',
            authenticated: 'authenticated',
            usable: true,
            tier: 1,
            channels: [],
            error: null,
        })),
    } as unknown as DoctorRunner;
}

function resolverWith(errors: string[] = []): AgentResolver {
    const ctx: AgentServiceContext = {
        cwd: process.cwd(),
        env: {},
        output: { write: () => {}, error: (m: string) => errors.push(m) },
        roles: ROLES,
        agentConfig: {
            executors: [
                { name: 'old-coder', agent: 'omp', tier: 'standard', disabled: false },
                { name: 'off-coder', agent: 'pi', tier: 'standard', disabled: true },
            ],
        },
    };
    return new AgentResolver(ctx);
}

/** A resolver over an explicit executor roster (1255 capability-walk cases). */
function resolverWithExecutors(executors: AgentExecutorConfig[]): AgentResolver {
    return new AgentResolver({
        cwd: process.cwd(),
        env: {},
        output: { write: () => {}, error: () => {} },
        roles: ROLES,
        agentConfig: { executors },
    });
}

/** An executor entry attesting the execution axes a write-capable stage requires. */
function attested(name: string, agent: string): AgentExecutorConfig {
    return {
        name,
        agent,
        tier: 'standard',
        disabled: false,
        executionCapabilities: {
            version: 1,
            axes: {
                fsWrite: { state: 'available', provenance: 'operator-configured' },
                processSpawn: { state: 'available', provenance: 'operator-configured' },
            },
        },
    };
}

describe('AgentResolver capability-aware role walk (1255 R3-R5)', () => {
    const WRITE_STAGE = JSON.stringify({ fsWrite: 'available', processSpawn: 'available' });

    test('an incapable first candidate is skipped for the attested next one', async () => {
        const resolver = resolverWithExecutors([
            { name: 'unattested', agent: 'omp', tier: 'standard', disabled: false },
            attested('attested', 'pi'),
        ]);
        const withRequirements = await resolver.resolveAgent(
            { agent: 'auto', role: 'coder', requiresCapabilities: WRITE_STAGE },
            usableDoctor(),
        );
        expect(withRequirements.ok && withRequirements.executor).toBe('attested');
        // No requirement means unchanged resolution: config order still wins (AC3).
        const without = await resolver.resolveAgent({ agent: 'auto', role: 'coder' }, usableDoctor());
        expect(without.ok && without.executor).toBe('unattested');
    });

    test('an all-incapable roster fails naming each rejected executor and its unmet axes', async () => {
        const resolver = resolverWithExecutors([
            { name: 'unattested', agent: 'omp', tier: 'standard', disabled: false },
        ]);
        const result = await resolver.resolveAgent(
            { agent: 'auto', role: 'coder', requiresCapabilities: WRITE_STAGE },
            usableDoctor(),
        );
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.message).toContain('unattested');
            expect(result.message).toContain('unmet execution capability');
            expect(result.message).toContain('fsWrite: unknown');
            // Bounded diagnostics: no config blob or env value rides the message.
            expect(result.message).not.toContain('operator-configured');
        }
    });

    test('a mixed rejection names the usability leg separately from the capability leg', async () => {
        const doctor = {
            runOne: mock(async (agent: string) => ({
                agent,
                installed: agent !== 'omp',
                version: agent === 'omp' ? null : '1.0.0',
                authenticated: 'authenticated',
                usable: agent !== 'omp',
                tier: 1,
                channels: [],
                error: agent === 'omp' ? 'not installed' : null,
            })),
        } as unknown as DoctorRunner;
        const resolver = resolverWithExecutors([
            { name: 'cap-skip', agent: 'pi', tier: 'standard', disabled: false },
            attested('doc-reject', 'omp'),
        ]);
        const result = await resolver.resolveAgent(
            { agent: 'auto', role: 'coder', requiresCapabilities: WRITE_STAGE },
            doctor,
        );
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.message).toContain('unusable: doc-reject');
            expect(result.message).toContain('skipped for unmet stage requiresCapabilities: cap-skip');
            // The capability clause must not absorb the usability-rejected executor.
            expect(result.message.split('requiresCapabilities:')[1]).not.toContain('doc-reject');
        }
    });

    test('a malformed requirement flag leaves the walk unchanged', async () => {
        const resolver = resolverWithExecutors([
            { name: 'unattested', agent: 'omp', tier: 'standard', disabled: false },
            attested('attested', 'pi'),
        ]);
        const result = await resolver.resolveAgent(
            { agent: 'auto', role: 'coder', requiresCapabilities: '{not json' },
            usableDoctor(),
        );
        expect(result.ok && result.executor).toBe('unattested');
    });
});

beforeEach(() => {
    _resetAgentServiceShimsForTest();
});

describe('AgentResolver.withRosterOverride', () => {
    const fresh = [{ name: 'new-coder', agent: 'pi', tier: 'standard' as const, disabled: false }];

    test('role resolution inside the override walks the fresh roster', async () => {
        const resolver = resolverWith();
        const inside = await resolver.withRosterOverride(fresh, () =>
            resolver.resolveAgent({ agent: 'auto', role: 'coder' }, usableDoctor()),
        );
        expect(inside.ok && inside.executor).toBe('new-coder');
        const outside = await resolver.resolveAgent({ agent: 'auto', role: 'coder' }, usableDoctor());
        expect(outside.ok && outside.executor).toBe('old-coder');
    });

    test('the construction-time roster is restored even when the scoped call throws', async () => {
        const resolver = resolverWith();
        await expect(
            resolver.withRosterOverride(fresh, async () => {
                throw new Error('probe exploded');
            }),
        ).rejects.toThrow('probe exploded');
        const after = await resolver.resolveAgent({ agent: 'auto', role: 'coder' }, usableDoctor());
        expect(after.ok && after.executor).toBe('old-coder');
    });
});

describe('AgentResolver explicit selectors', () => {
    test('a bare coding-agent binary warns once per process until the test reset', async () => {
        const errors: string[] = [];
        const resolver = resolverWith(errors);
        const bareWarnings = () => errors.filter((e) => e.includes('bare coding-agent binary name')).length;
        expect((await resolver.resolveAgent({ agent: 'claude' }, usableDoctor())).ok).toBe(true);
        await resolver.resolveAgent({ agent: 'claude' }, usableDoctor());
        expect(bareWarnings()).toBe(1);
        _resetAgentServiceShimsForTest();
        await resolver.resolveAgent({ agent: 'claude' }, usableDoctor());
        expect(bareWarnings()).toBe(2);
    });

    test('a configured but disabled executor is refused with exit 2', async () => {
        const result = await resolverWith().resolveAgent({ agent: 'off-coder' }, usableDoctor());
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.exitCode).toBe(2);
            expect(result.message).toContain("Executor 'off-coder'");
            expect(result.message).toContain('disabled');
        }
    });
});

// ---- 1734: quota failover by provider account ----

describe('AgentResolver quota failover by account (1734)', () => {
    const ex = (name: string, agent: string, extra: Partial<AgentExecutorConfig> = {}): AgentExecutorConfig => ({
        name,
        agent,
        tier: 'standard',
        disabled: false,
        ...extra,
    });
    const exhaustionFrom = (from: string) => ({
        agent: from,
        stage: 'review',
        signal: 'resource-exhaustion',
        'from-executor': from,
    });

    test('two pi executors on different provider accounts fail over at the same tier (R2)', async () => {
        const resolver = resolverWithExecutors([
            ex('pi-zai', 'pi', { model: 'zai/glm-5.3' }),
            ex('pi-openai', 'pi', { model: 'openai/gpt-5.6' }),
        ]);
        const resolved = await resolver.resolveAgent(
            exhaustionFrom('pi-zai'),
            usableDoctor(),
            new Set(['pi-zai']),
            new Set(['pi-zai']),
        );
        expect(resolved.ok).toBe(true);
        if (resolved.ok) expect(resolved.executor).toBe('pi-openai');
    });

    test('one shared account excludes the other CLI on it too (R3)', async () => {
        const resolver = resolverWithExecutors([
            ex('omp-shared', 'omp', { account: 'acct-1' }),
            ex('codex-shared', 'codex', { account: 'acct-1' }),
            ex('pi-other', 'pi'),
        ]);
        const resolved = await resolver.resolveAgent(
            exhaustionFrom('omp-shared'),
            usableDoctor(),
            new Set(['omp-shared']),
            new Set(['omp-shared']),
        );
        expect(resolved.ok).toBe(true);
        if (resolved.ok) expect(resolved.executor).toBe('pi-other');
    });

    test('a timeout-attempted executor does not poison its account (actual sequence, timeout then quota)', async () => {
        const resolver = resolverWithExecutors([
            ex('timeout-codex', 'codex', { model: 'openai/gpt-5' }),
            ex('pi-zai', 'pi', { model: 'zai/glm-5.3' }),
            ex('pi-openai', 'pi', { model: 'openai/gpt-6' }),
        ]);
        // timeout-codex was attempted earlier (excluded by name) but never hit quota.
        const timeoutHop = await resolver.resolveAgent(
            { agent: 'timeout-codex', stage: 'review', signal: 'timeout', 'from-executor': 'timeout-codex' },
            usableDoctor(),
            new Set(['timeout-codex']),
        );
        expect(timeoutHop.ok && timeoutHop.executor).toBe('pi-zai');
        const quotaHop = await resolver.resolveAgent(
            exhaustionFrom('pi-zai'),
            usableDoctor(),
            new Set(['timeout-codex', 'pi-zai']),
            new Set(['pi-zai']),
        );
        expect(quotaHop.ok && quotaHop.executor).toBe('pi-openai');
    });

    test('same tier is tried across accounts first, then the ladder climbs (R2 ladder)', async () => {
        const resolver = resolverWithExecutors([
            ex('pi-zai', 'pi', { model: 'zai/glm-5.3' }),
            ex('pi-openai', 'pi', { model: 'openai/gpt-5.6' }),
            ex('codex-cloud', 'codex', { tier: 'capable-1' }),
        ]);
        const sideways = await resolver.resolveAgent(
            exhaustionFrom('pi-zai'),
            usableDoctor(),
            new Set(['pi-zai']),
            new Set(['pi-zai']),
        );
        expect(sideways.ok && sideways.executor).toBe('pi-openai');
        const climbed = await resolver.resolveAgent(
            exhaustionFrom('pi-openai'),
            usableDoctor(),
            new Set(['pi-zai', 'pi-openai']),
            new Set(['pi-zai', 'pi-openai']),
        );
        expect(climbed.ok && climbed.executor).toBe('codex-cloud');
        expect(climbed.ok && climbed.stage?.executorTier).toBe('capable-1');
    });

    test('an alias agent and a bare model derive distinct accounts', async () => {
        const resolver = resolverWithExecutors([
            ex('agy-gemini', 'antigravity-cli'),
            ex('pi-bare', 'pi', { model: 'gpt-5.6' }),
        ]);
        const resolved = await resolver.resolveAgent(
            exhaustionFrom('agy-gemini'),
            usableDoctor(),
            new Set(['agy-gemini']),
            new Set(['agy-gemini']),
        );
        expect(resolved.ok && resolved.executor).toBe('pi-bare');
    });
});

// ---- 1736: agent.routing stage-tier policy ----

const defaultRouting: RoutingPolicy = AgentConfigSchema.parse({ routing: {} }).routing as RoutingPolicy;

function resolverWithRouting(executors: AgentExecutorConfig[], routing?: RoutingPolicy): AgentResolver {
    return new AgentResolver({
        cwd: process.cwd(),
        env: {},
        output: { write: () => {}, error: () => {} },
        roles: ROLES,
        agentConfig: { executors, ...(routing !== undefined ? { routing } : {}) },
    });
}

describe('AgentResolver stage routing policy (1736)', () => {
    const ladderRoster = (): AgentExecutorConfig[] => [
        { name: 'pi-standard', agent: 'pi', tier: 'standard', disabled: false },
        { name: 'pi-capable-1', agent: 'pi', tier: 'capable-1', disabled: false },
        { name: 'pi-capable-2', agent: 'pi', tier: 'capable-2', disabled: false },
    ];

    test('implementation tier follows task complexity through the routed floor (R5, AC5)', async () => {
        const resolver = resolverWithRouting(ladderRoster(), defaultRouting);
        const sequence: Array<string | undefined> = [];
        for (const taskComplexity of ['simple', 'normal', 'complex']) {
            const resolved = await resolver.resolveAgent(
                { agent: 'auto', role: 'coder', routeStage: 'implement', taskComplexity },
                usableDoctor(),
            );
            expect(resolved.ok).toBe(true);
            sequence.push(resolved.ok ? resolved.executor : undefined);
        }
        expect(sequence).toEqual(['pi-standard', 'pi-capable-1', 'pi-capable-2']);
    });

    test('absent policy and enabled:false elect the same executor and tier as before (R4, AC2)', async () => {
        const disabled = { ...defaultRouting, enabled: false };
        const flags = { agent: 'auto', role: 'coder', routeStage: 'implement', taskComplexity: 'complex' };
        const absent = await resolverWithRouting(ladderRoster()).resolveAgent(flags, usableDoctor());
        const off = await resolverWithRouting(ladderRoster(), disabled).resolveAgent(flags, usableDoctor());
        expect(absent.ok && absent.executor).toBe('pi-standard');
        expect(absent.ok && absent.tier).toBe('standard');
        expect(off.ok && off.executor).toBe(absent.ok && absent.executor);
        expect(off.ok && off.tier).toBe(absent.ok && absent.tier);
    });

    test('an explicit executor pin wins over the routing policy (R3 precedence)', async () => {
        const resolver = resolverWithRouting(ladderRoster(), defaultRouting);
        const resolved = await resolver.resolveAgent(
            { agent: 'pi-capable-2', role: 'coder', routeStage: 'implement', taskComplexity: 'simple' },
            usableDoctor(),
        );
        expect(resolved.ok && resolved.executor).toBe('pi-capable-2');
    });

    test('a policy ladder climbs from the failed tier upward (EXECUTOR_CAPABILITY_TIERS)', async () => {
        const resolver = resolverWithRouting(ladderRoster(), defaultRouting);
        const resolved = await resolver.resolveAgent(
            { agent: 'pi-standard', stage: 'review', signal: 'timeout', 'from-executor': 'pi-standard' },
            usableDoctor(),
            new Set(['pi-standard']),
        );
        expect(resolved.ok && resolved.executor).toBe('pi-capable-1');
    });
});

describe('executorAccount (1734 R1)', () => {
    const base = { name: 'x', agent: 'pi', tier: 'standard' as const, disabled: false as const };

    test('explicit account wins, trimmed', () => {
        expect(executorAccount({ ...base, account: '  acct-x  ', model: 'zai/glm' })).toBe('acct-x');
    });

    test('else the model provider prefix, lowercased before the first slash', () => {
        expect(executorAccount({ ...base, model: 'ZAI/glm-5.3' })).toBe('zai');
        expect(executorAccount({ ...base, model: '/glm' })).toBe('pi');
        expect(executorAccount({ ...base, model: 'gpt-5.6' })).toBe('pi');
    });

    test('else the agent usage-provider slug, alias resolved', () => {
        expect(executorAccount({ ...base, agent: 'antigravity-cli' })).toBe('antigravity');
        expect(executorAccount({ ...base, agent: 'codex' })).toBe('codex');
    });
});

describe('AgentResolver verification vendor preference (1738)', () => {
    const verifyPolicy: RoutingPolicy = {
        ...defaultRouting,
        verify: { default: 'standard', P0: 'standard', P1: 'standard', prefer_other_vendor: true },
    };
    function resolver(): AgentResolver {
        return new AgentResolver({
            cwd: process.cwd(),
            env: {},
            output: { write: () => {}, error: () => {} },
            roles: new Map([
                ['coder', { tier: 'standard', stages: ['implement'] }],
                ['reviewer', { tier: 'standard', stages: ['review'] }],
            ]),
            agentConfig: {
                routing: verifyPolicy,
                executors: [
                    { name: 'claude-v', agent: 'claude', tier: 'standard', disabled: false },
                    { name: 'codex-v', agent: 'codex', tier: 'standard', disabled: false },
                    { name: 'mystery-v', agent: 'pi', model: 'zai/glm-5.3', tier: 'standard', disabled: false },
                ],
            },
        });
    }
    test('prefers an eligible different vendor stably and keeps order otherwise', async () => {
        const resolved = await resolver().resolveAgent(
            {
                agent: 'auto',
                role: 'reviewer',
                routeStage: 'verify',
                taskPriority: 'P2',
                writerExecutors: '["claude-v"]',
                writerVendors: '["anthropic"]',
            },
            usableDoctor(),
        );
        expect(resolved.ok && resolved.executor).toBe('codex-v');
    });
    test('P0 filters every writer out, then falls back to an unknown vendor with a reason', async () => {
        const resolved = await resolver().resolveAgent(
            {
                agent: 'auto',
                role: 'reviewer',
                routeStage: 'verify',
                taskPriority: 'P0',
                writerExecutors: '["claude-v","codex-v"]',
                writerVendors: '["anthropic","openai"]',
            },
            usableDoctor(),
        );
        expect(resolved.ok && resolved.executor).toBe('mystery-v');
        expect(resolved.ok && resolved.vendorFallbackReason).toContain('unknown vendor');
    });
    test('records why the same vendor reviews when the other vendor is unusable', async () => {
        const claudeOnly = {
            runOne: mock(async (agent: string) => ({ agent, installed: true, usable: agent.startsWith('claude') })),
        } as unknown as DoctorRunner;
        const resolved = await resolver().resolveAgent(
            {
                agent: 'auto',
                role: 'reviewer',
                routeStage: 'verify',
                taskPriority: 'P2',
                writerExecutors: '["claude-v"]',
                writerVendors: '["anthropic"]',
            },
            claudeOnly,
        );
        expect(resolved.ok && resolved.executor).toBe('claude-v');
        expect(resolved.ok && resolved.vendorFallbackReason).toContain("'anthropic'");
    });
    test('a routed role reports the executor tier it really runs at, not the floor', async () => {
        const service = new AgentResolver({
            cwd: process.cwd(),
            env: {},
            output: { write: () => {}, error: () => {} },
            roles: new Map([['coder', { tier: 'standard', stages: ['implement'] }]]),
            agentConfig: {
                routing: verifyPolicy,
                executors: [
                    { name: 'cheap', agent: 'pi', model: 'zai/glm-5.3', tier: 'standard', disabled: true },
                    { name: 'strong', agent: 'codex', tier: 'capable-2', disabled: false },
                ],
            },
        });
        const resolved = await service.resolveAgent({ agent: 'auto', role: 'coder' }, usableDoctor());
        expect(resolved.ok && resolved.executor).toBe('strong');
        expect(resolved.ok && resolved.tier).toBe('capable-2');
        expect(resolved.ok && resolved.stage?.executorTier).toBe('capable-2');
    });
});
