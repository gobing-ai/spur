import { describe, expect, test } from 'bun:test';
import type { WorkflowDef } from '@gobing-ai/ts-dual-workflow-engine';
import { collectResourcePreflightViolations } from '../../src/workflow/composition-lint';

/** A state-machine def with one state carrying the given actions. */
function sm(actions: object[], resumeRerun = true, onExit: object[] = []): WorkflowDef {
    return {
        kind: 'state-machine',
        states: [{ id: 'verify', resumeRerun, onEnter: actions, ...(onExit.length > 0 ? { onExit } : {}) }],
        transitions: [],
        vars: {},
    } as unknown as WorkflowDef;
}

/** A transition-flow def with one node carrying the given action. */
function flow(action: object, resumeRerun = true, extra: Record<string, unknown> = {}): WorkflowDef {
    return {
        kind: 'transition-flow',
        nodes: [{ id: 'verify', resumeRerun, action, ...extra }],
        edges: [],
    } as unknown as WorkflowDef;
}

/** A fleet agent.run stage with the minimum valid resource-preflight option set. */
function preflightStage(options: Record<string, unknown> = {}): object {
    return {
        kind: 'agent.run',
        options: {
            agent: 'local-verify',
            routeStage: 'verify',
            input: '/sp:dev-verify',
            resourcePreflight: { probe: 'darwin-memory-pressure', maxLevel: 1 },
            ...options,
        },
    };
}

describe('collectResourcePreflightViolations (1765)', () => {
    test('accepts one local fleet stage with a valid policy on a resumeRerun state', () => {
        expect(collectResourcePreflightViolations(sm([preflightStage()]))).toEqual([]);
        expect(collectResourcePreflightViolations(flow(preflightStage()))).toEqual([]);
        expect(
            collectResourcePreflightViolations(
                sm([
                    preflightStage({
                        resourcePreflight: {
                            probe: 'darwin-memory-pressure',
                            maxLevel: 2,
                            initialDelayMs: 5000,
                            maxDelayMs: 30000,
                            deadlineMs: 120000,
                            maxProbes: 8,
                        },
                    }),
                ]),
            ),
        ).toEqual([]);
    });

    test('refuses a malformed policy, a role selector and a missing resumeRerun', () => {
        const badPolicy = collectResourcePreflightViolations(
            sm([preflightStage({ resourcePreflight: { probe: 'darwin-memory-pressure', maxLevel: 3, extra: 1 } })]),
        );
        expect(badPolicy.join('\n')).toContain('unknown key');
        const roleSelector = collectResourcePreflightViolations(sm([preflightStage({ agent: 'reviewer' })]));
        expect(roleSelector.join('\n')).toContain('explicit local member');
        const noAuto = collectResourcePreflightViolations(sm([preflightStage({ agent: 'auto' })]));
        expect(noAuto.join('\n')).toContain('explicit local member');
        const noRerun = collectResourcePreflightViolations(sm([preflightStage()], false));
        expect(noRerun.join('\n')).toContain('resumeRerun');
        expect(collectResourcePreflightViolations(flow(preflightStage(), false)).join('\n')).toContain('resumeRerun');
    });

    test('refuses mixed states, exit actions, fallback routes and DAG/parallel nodes', () => {
        const mixed = collectResourcePreflightViolations(
            sm([preflightStage(), { kind: 'shell', options: { command: 'true' } }]),
        );
        expect(mixed.join('\n')).toContain('ONE agent.run action');
        const withExit = collectResourcePreflightViolations(
            sm([preflightStage()], true, [{ kind: 'shell', options: { command: 'true' } }]),
        );
        expect(withExit.join('\n')).toContain('onExit');
        expect(
            collectResourcePreflightViolations(sm([preflightStage({ routeStage: 'implement' })])).join(' '),
        ).toContain('routeStage');
        const fallback = collectResourcePreflightViolations(sm([preflightStage({ executorFallback: 'traditional' })]));
        expect(fallback.join('\n')).toContain('fallback route');
        const parallelNode = collectResourcePreflightViolations(flow(preflightStage(), true, { type: 'parallel' }));
        expect(parallelNode.join('\n')).toContain('DAG/parallel');
        const dag = { kind: 'dag', nodes: [{ id: 'verify', action: preflightStage() }] } as unknown as WorkflowDef;
        expect(collectResourcePreflightViolations(dag).join('\n')).toContain('DAG workflow');
    });

    test('leaves workflows without the option untouched', () => {
        expect(collectResourcePreflightViolations({ kind: 'dag', name: 'plain', nodes: [{ id: 'plain' }] })).toEqual(
            [],
        );
        expect(collectResourcePreflightViolations(sm([{ kind: 'agent.run', options: { agent: 'coder' } }]))).toEqual(
            [],
        );
    });
});
