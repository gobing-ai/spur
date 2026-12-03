import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';

/**
 * `rsi-loop.yaml` shape (feature I623 R4, AC1).
 *
 * The loop's CONTROL FLOW is the definition and its policy is code, so the failure modes are
 * structural: a missing release path, a lease check that cannot route to `done`, or a cycle step
 * that is not the registered builtin. A dry run proves the engine accepts it; these pins prove the
 * shape a future edit must preserve.
 */
const WORKFLOWS_DIR = ['config', 'workflows-optional'].join('/');

interface Def {
    name: string;
    initialState: string;
    terminalStates: string[];
    failureStates: string[];
    states: { id: string; onEnter?: { kind: string }[] }[];
    transitions: { from: string; to: string; guard?: { kind: string; options?: { command?: string } } }[];
}

const definition = parseYaml(
    readFileSync(join(import.meta.dir, '../../../..', WORKFLOWS_DIR, 'rsi-loop.yaml'), 'utf-8'),
) as Def;

describe('rsi-loop definition (I623 R4/AC1)', () => {
    test('the four evolution builtins are the loop, in order', () => {
        expect(definition.name).toBe('rsi-loop');
        const kinds = definition.states.flatMap((state) => (state.onEnter ?? []).map((action) => action.kind));
        expect(kinds).toContain('evolution.lease');
        expect(kinds).toContain('evolution.canary-settle');
        expect(kinds).toContain('evolution.cross-project-ingest');
        expect(kinds).toContain('evolution.cycle');
        expect(kinds).toContain('evolution.release');
        // Settlement precedes cross-project ingest and the cycle.
        const order = kinds.filter((kind) => kind.startsWith('evolution.'));
        expect(order.slice(0, 4)).toEqual([
            'evolution.lease',
            'evolution.canary-settle',
            'evolution.cross-project-ingest',
            'evolution.cycle',
        ]);
    });

    test('every terminal path releases the lease', () => {
        for (const id of [
            ...definition.terminalStates.filter((state) => state === 'done'),
            ...definition.failureStates,
        ]) {
            const state = definition.states.find((candidate) => candidate.id === id);
            expect(state, `state ${id} missing`).toBeDefined();
            expect((state?.onEnter ?? []).map((action) => action.kind)).toContain('evolution.release');
        }
    });

    test('a held lease routes straight to done without starting a trial', () => {
        const leaseTransition = definition.transitions.find(
            (transition) => transition.from === 'start' && transition.to === 'done',
        );
        expect(leaseTransition?.guard?.kind).toBe('shell');
        expect(leaseTransition?.guard?.options?.command).toContain('already-running');
        expect(definition.initialState).toBe('start');
    });
});
