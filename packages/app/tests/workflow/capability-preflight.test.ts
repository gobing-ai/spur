import { describe, expect, test } from 'bun:test';
import type { StateMachineWorkflowDef } from '@gobing-ai/ts-dual-workflow-engine';
import type { AgentExecutorConfig } from '../../src/services/executor-tier';
import { collectAgentStageRequirements, preflightAgentCapabilities } from '../../src/workflow/capability-preflight';

/**
 * Run-start capability preflight (task 1505 R1/R2).
 *
 * Failure modes first — each one spends money or hides the reason:
 *   - a stage pinning `${vars.*}` whose value lives only in the definition defaults is never checked
 *   - an `auto`/role selector is judged against one guessed executor instead of the ladder
 *   - an unattested executor passes because "unknown" was read as permissive
 */

const executor = (over: Partial<AgentExecutorConfig> & { name: string }): AgentExecutorConfig => ({
    agent: 'claude',
    disabled: false,
    ...over,
});

const attested = (name: string, tier: 'cheap' | 'standard' = 'standard'): AgentExecutorConfig =>
    executor({
        name,
        tier,
        executionCapabilities: {
            version: 1,
            axes: { fsWrite: { state: 'available', provenance: 'operator-configured' } },
        },
    });

/** One agent.run state pinning `agent` with `requiresCapabilities`. */
function workflow(agentOption: string, vars: Record<string, string> = {}): StateMachineWorkflowDef {
    return {
        kind: 'state-machine',
        name: 'capability-preflight-fixture',
        initialState: 'implement',
        states: [
            {
                id: 'implement',
                onEnter: [
                    {
                        kind: 'agent.run',
                        options: {
                            agent: agentOption,
                            requiresCapabilities: { fsWrite: 'available' },
                        },
                    },
                ],
            },
            { id: 'done' },
        ],
        transitions: [{ from: 'implement', to: 'done' }],
        terminalStates: ['done'],
        ...(Object.keys(vars).length > 0 ? { vars } : {}),
    };
}

/** The literal engine template a stage's `agent:` option carries (not a JS interpolation). */
const varPin = (name: string): string => ['$', '{vars.', name, '}'].join('');

describe('collectAgentStageRequirements (1505 R2)', () => {
    test('resolves a selector from the definition-default vars when the caller passed none', () => {
        const collected = collectAgentStageRequirements(workflow(varPin('implementAgent'), { implementAgent: 'auto' }));
        expect(collected).toEqual([{ stage: 'implement', selector: 'auto', requires: { fsWrite: 'available' } }]);
    });

    test('a runtime var overrides the definition default', () => {
        const collected = collectAgentStageRequirements(
            workflow(varPin('implementAgent'), { implementAgent: 'auto' }),
            {
                implementAgent: 'capable-exec',
            },
        );
        expect(collected[0]?.selector).toBe('capable-exec');
    });

    test('an unresolved template is skipped rather than guessed at', () => {
        expect(collectAgentStageRequirements(workflow(varPin('implementAgent')))).toEqual([]);
    });

    test('a stage that declares no requirements is not collected', () => {
        const def: StateMachineWorkflowDef = {
            ...workflow('capable-exec'),
            states: [
                { id: 'implement', onEnter: [{ kind: 'agent.run', options: { agent: 'capable-exec' } }] },
                { id: 'done' },
            ],
        };
        expect(collectAgentStageRequirements(def)).toEqual([]);
    });

    // 1607 R2: a fleet member id is not a local executor profile, so run-start local
    // preflight cannot attest it. The member-side pre-spawn guard still enforces the
    // requirement (`agent-run.ts`); the local check must stay out of its way.
    test('executor fleet skips local preflight (definition-default vars)', () => {
        const def = workflow('super-runner', { executor: 'fleet' });
        expect(collectAgentStageRequirements(def)).toEqual([]);
    });

    test('executor fleet skips local preflight (runtime var)', () => {
        const def = workflow('super-runner');
        expect(collectAgentStageRequirements(def, { executor: 'fleet' })).toEqual([]);
    });

    test('executor host skips local preflight', () => {
        expect(collectAgentStageRequirements(workflow('claude'), { executor: 'host' })).toEqual([]);
    });
});

describe('preflightAgentCapabilities (1505 R1)', () => {
    test('an unattested pinned executor fails, naming stage, selector, executor and axis', () => {
        const requirements = collectAgentStageRequirements(workflow('flash-exec'));
        const failures = preflightAgentCapabilities(requirements, {
            executors: [executor({ name: 'flash-exec' })],
        });
        expect(failures).toHaveLength(1);
        expect(failures[0]).toMatchObject({
            stage: 'implement',
            selector: 'flash-exec',
            resolvedExecutor: 'flash-exec',
        });
        const diagnostic = failures[0]?.diagnostic ?? '';
        expect(diagnostic).toContain("stage 'implement'");
        expect(diagnostic).toContain("'flash-exec'");
        expect(diagnostic).toContain('fsWrite');
        expect(diagnostic).toContain('actual=unknown');
    });

    test('an attested pinned executor passes silently', () => {
        const failures = preflightAgentCapabilities(collectAgentStageRequirements(workflow('capable-exec')), {
            executors: [attested('capable-exec')],
        });
        expect(failures).toEqual([]);
    });

    test('the ladder is walked: only the cheap rung is unattested, so auto passes', () => {
        const failures = preflightAgentCapabilities(collectAgentStageRequirements(workflow('auto')), {
            executors: [executor({ name: 'flash-exec', tier: 'cheap' }), attested('capable-exec', 'standard')],
            roles: new Map([['coder', { tier: 'standard' as const }]]),
            defaultRole: 'coder',
        });
        expect(failures).toEqual([]);
    });

    test('an exhausted ladder names every candidate and its unmet axis', () => {
        const failures = preflightAgentCapabilities(collectAgentStageRequirements(workflow('auto')), {
            executors: [
                executor({ name: 'flash-exec', tier: 'cheap' }),
                executor({ name: 'std-exec', tier: 'standard' }),
            ],
            roles: new Map([['coder', { tier: 'standard' as const }]]),
            defaultRole: 'coder',
        });
        expect(failures).toHaveLength(1);
        expect(failures[0]?.resolvedExecutor).toBeNull();
        expect(failures[0]?.diagnostic).toContain('exhausted the executor ladder');
        expect(failures[0]?.diagnostic).toContain('std-exec');
        // A below-floor executor is not on the ladder at all.
        expect(failures[0]?.diagnostic).not.toContain('flash-exec');
    });

    test('a selector matching no executor and no role fails closed with the unattested reason', () => {
        const failures = preflightAgentCapabilities(collectAgentStageRequirements(workflow('mystery-agent')), {
            executors: [attested('capable-exec')],
        });
        expect(failures[0]?.resolvedExecutor).toBeNull();
        expect(failures[0]?.diagnostic).toContain('matches no configured');
        expect(failures[0]?.diagnostic).toContain('unknown never satisfies');
    });
});
