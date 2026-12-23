import { describe, expect, test } from 'bun:test';
import { GuardDeniedError } from '../../src/errors';
import { transitionFeatureOperation } from '../../src/services/feature-transition-op';
import { resolveOperationContext } from '../../src/services/operation-context';
import type { WriteResult } from '../../src/services/planning-write-service';

const context = resolveOperationContext({ op: 'feature.transition', target: 'F9', origin: 'cli', caller: 'test' });

function fakeFeatures() {
    const calls: unknown[][] = [];
    return {
        calls,
        features: {
            show: async () => null,
            transition: async (...args: unknown[]) => {
                calls.push(args);
                return {} as WriteResult;
            },
        },
    };
}

describe('transitionFeatureOperation with the lifecycle enforcer (task 1691)', () => {
    test('AC1 — an unresolved lifecycle graph is refused and nothing is written', async () => {
        const { calls, features } = fakeFeatures();
        const run = transitionFeatureOperation({ id: 'F9', to: 'active' }, context, {
            features,
            enforcer: { kind: 'lifecycle', available: false },
        });
        await expect(run).rejects.toThrow(GuardDeniedError);
        expect(calls).toEqual([]);
    });

    test('commits exactly once, carrying the actor and the operation', async () => {
        const { calls, features } = fakeFeatures();
        await transitionFeatureOperation({ id: 'F9', to: 'active', actor: 'robot' }, context, {
            features,
            enforcer: { kind: 'lifecycle', available: true },
        });
        expect(calls).toEqual([['F9', 'active', 'robot', context]]);
    });
});
