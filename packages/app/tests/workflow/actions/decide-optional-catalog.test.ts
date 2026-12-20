/**
 * D96113 1590 — the optional catalog fallback.
 *
 * A project override replaces a shipped catalog file by basename, so a decision the override never
 * heard of must not fail the pipeline. `optionalCatalogFallback` is the explicit, per-action opt-in
 * for that: the action answers its own literal with a degraded `missing-catalog` row. Every other
 * decide action keeps strict lookup, so a typo stays a hard failure.
 */
import { describe, expect, test } from 'bun:test';
import type { ActionRunContext } from '@gobing-ai/ts-dual-workflow-engine';
import type { FileSystem } from '@gobing-ai/ts-runtime';
import { type DecisionService, UnknownDecisionError } from '../../../src/decision/decision-service';
import { DecideActionRunner } from '../../../src/workflow/actions/decide';
import { collectDecideViolations } from '../../../src/workflow/composition-lint';

function fakeFs(files: Record<string, string> = {}): { fs: FileSystem; writes: Record<string, string> } {
    const writes: Record<string, string> = {};
    return {
        writes,
        fs: {
            readFile: async (path: string) => {
                if (files[path] === undefined) throw new Error(`ENOENT: ${path}`);
                return files[path];
            },
            writeFile: async (path: string, content: string) => {
                writes[path] = content;
            },
            stat: async (path: string) =>
                files[path] === undefined
                    ? null
                    : { size: files[path].length, isFile: () => true, isDirectory: () => false, mtimeMs: 0 },
        } as unknown as FileSystem,
    };
}

function context(): ActionRunContext {
    return { runId: 'run-1', stateOrNodeId: 'review', workdir: '.', vars: {}, env: {} };
}

/** A service that knows one decision and rejects every other id, as a basename override does. */
function serviceMissingId(): DecisionService {
    return {
        describe: (id: string) => {
            if (id !== 'known') throw new UnknownDecisionError(`unknown decision: ${id}`, id);
            return { id, type: 'choice', fallback: 'b', criteria: {}, description: 'd' };
        },
        decide: async () => {
            throw new Error('decide not expected');
        },
    } as unknown as DecisionService;
}

const SHADOW_OPTIONS = {
    id: 'verification-evidence-shadow',
    decision: 'task-evidence-support',
    optionalCatalogFallback: 'insufficient',
    skipWhenEvidenceEmpty: true,
    evidence: ['candidate.md'],
    resultFile: 'out/evidence.decision.json',
};

describe('decide optional catalog fallback (D96113 1590)', () => {
    test.each([true, false])('diagnoses invalid definitions with the maker switch %s', async (enabled) => {
        const { fs, writes } = fakeFs();
        const service = {
            describe: () => {
                throw new Error('unknown property in decision definition');
            },
        } as unknown as DecisionService;
        const runner = new DecideActionRunner(fs, { enabled, decisionService: async () => service });
        const result = await runner.execute(SHADOW_OPTIONS, context());
        expect(result).toMatchObject({ ok: false, error: expect.stringContaining('unknown property') });
        expect(writes).toEqual({});
    });

    test('an absent catalog id degrades to the declared literal instead of failing the action', async () => {
        const { fs, writes } = fakeFs({ 'candidate.md': 'criterion: R1\nevidence: abc\n' });
        const runner = new DecideActionRunner(fs, { enabled: true, decisionService: async () => serviceMissingId() });
        const result = await runner.execute(SHADOW_OPTIONS, context());

        expect(result.ok).toBe(true);
        const row = JSON.parse(writes['out/evidence.decision.json'] ?? '{}');
        expect(row.value).toBe('insufficient');
        expect(row.reason).toBe('missing-catalog');
        expect(row.degraded).toBe(true);
        expect(row.source).toBe('default');
        // A degraded row opened no invocation, so it has no ledger key to join.
        expect(row.invocationId).toBeNull();
        expect(row.evidenceDigest).toBeNull();
    });

    test('without the option an absent catalog id stays a hard failure', async () => {
        const { fs } = fakeFs();
        const runner = new DecideActionRunner(fs, { enabled: true, decisionService: async () => serviceMissingId() });
        const { optionalCatalogFallback: _drop, ...strict } = SHADOW_OPTIONS;
        void _drop;
        const result = await runner.execute(strict, context());
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain('unknown decision');
    });

    test('an unavailable decision service also degrades when the option is set', async () => {
        const { fs, writes } = fakeFs();
        const runner = new DecideActionRunner(fs, { enabled: true });
        const result = await runner.execute(SHADOW_OPTIONS, context());
        expect(result.ok).toBe(true);
        expect(JSON.parse(writes['out/evidence.decision.json'] ?? '{}').reason).toBe('missing-catalog');
    });

    test('the disabled switch keeps the declared fallback path, not the missing-catalog one', async () => {
        const { fs, writes } = fakeFs({ 'candidate.md': 'criterion: R1\n' });
        const runner = new DecideActionRunner(fs, { enabled: false, decisionService: async () => serviceMissingId() });
        const result = await runner.execute({ ...SHADOW_OPTIONS, decision: 'known' }, context());
        expect(result.ok).toBe(true);
        const row = JSON.parse(writes['out/evidence.decision.json'] ?? '{}');
        expect(row.reason).toBe('disabled');
        expect(row.value).toBe('b');
    });

    test('a known id with empty evidence still degrades as no-evidence, never a maker call', async () => {
        let called = false;
        const service = {
            describe: () => ({ id: 'known', type: 'choice', fallback: 'insufficient', criteria: {}, description: 'd' }),
            decide: async () => {
                called = true;
                throw new Error('must not run');
            },
        } as unknown as DecisionService;
        const { fs, writes } = fakeFs({});
        const runner = new DecideActionRunner(fs, { enabled: true, decisionService: async () => service });
        const result = await runner.execute({ ...SHADOW_OPTIONS, decision: 'known' }, context());
        expect(result.ok).toBe(true);
        expect(called).toBe(false);
        expect(JSON.parse(writes['out/evidence.decision.json'] ?? '{}').reason).toBe('no-evidence');
    });
});

describe('composition lint accepts the optional fallback (D96113 1590)', () => {
    const def = (options: Record<string, unknown>) => ({
        name: 'lint-shadow',
        kind: 'state-machine' as const,
        initialState: 'a',
        states: [{ id: 'a', onEnter: [{ kind: 'decide', options }] }, { id: 'done' }],
        transitions: [{ from: 'a', to: 'done' }],
        terminalStates: ['done'],
    });
    const catalogTypes = new Map([['known', 'choice' as const]]);

    test('an unknown id with optionalCatalogFallback passes validation', () => {
        expect(collectDecideViolations(def(SHADOW_OPTIONS) as never, catalogTypes)).toEqual([]);
    });

    test('an unknown id without it is still reported', () => {
        const violations = collectDecideViolations(
            def({ id: 'x', decision: 'nope', resultFile: 'o.json' }) as never,
            catalogTypes,
        );
        expect(violations.join('\n')).toContain('unknown decision "nope"');
    });

    test('a declared id with a non-decidable type is diagnosed even with the option set', () => {
        const violations = collectDecideViolations(
            def({ ...SHADOW_OPTIONS, decision: 'known' }) as never,
            new Map([['known', 'score' as const]]),
        );
        expect(violations.join('\n')).toContain('workflow decide supports choice and noul');
    });
});
