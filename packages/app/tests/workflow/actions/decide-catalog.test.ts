import { afterAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventBus } from '@gobing-ai/ts-infra';
import type { DecisionService } from '../../../src/decision/decision-service';
import { getDecisionService } from '../../../src/decision/decision-service';
import {
    CatalogDecideOptionsSchema,
    DecideActionRunner,
    DecideOptionsSchema,
    InlineDecideOptionsSchema,
    isCatalogDecideOptions,
} from '../../../src/workflow/actions/decide';
import {
    collectDecideViolations,
    collectInlineDecideWarnings,
    hasCatalogDecideAction,
} from '../../../src/workflow/composition-lint';

const catalogOptions = {
    id: 'lane-gate',
    decision: 'pick-lane',
    resultFile: 'out/lane.decision.json',
};

function fakeFs(files: Record<string, string> = {}): {
    fs: import('@gobing-ai/ts-runtime').FileSystem;
    writes: Record<string, string>;
} {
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
            // The skip-when-empty check reads size only (1262 R4), never the file body.
            stat: async (path: string) =>
                files[path] === undefined
                    ? null
                    : {
                          size: files[path].length,
                          isFile: () => true,
                          isDirectory: () => false,
                          mtimeMs: 0,
                      },
        } as unknown as import('@gobing-ai/ts-runtime').FileSystem,
    };
}

function makeContext(workdir: string): import('@gobing-ai/ts-dual-workflow-engine').ActionRunContext {
    return { runId: 'run-1', stateOrNodeId: 'classify', workdir, vars: {}, env: {} };
}

/** Fake served result with the real ServedDecision shape (makerSource included). */
function served(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
    return {
        type: 'choice',
        value: 'retry',
        maker: 'fake-maker',
        makerSource: 'catalog-default',
        confidence: 0.91,
        source: 'model',
        reason: 'accepted',
        durationMs: 7,
        ...overrides,
    };
}

/** `record.input` captures the resolved input the service receives below the path-resolution seam (task 1193). */
function fakeService(
    description: Record<string, unknown>,
    decideResult?: Record<string, unknown>,
    record?: { input?: Record<string, unknown> },
): DecisionService {
    return {
        describe: (id: string) => {
            if (id === 'unknown-id') throw new Error(`unknown decision: ${id}`);
            return description;
        },
        decide: async (_id: string, input: Record<string, unknown>) => {
            if (record !== undefined) record.input = input;
            if (decideResult === undefined) throw new Error('decide not expected');
            return decideResult;
        },
    } as unknown as DecisionService;
}

function captureBus(): {
    bus: EventBus<Record<string, (event: unknown) => void>>;
    rejected: Record<string, unknown>[];
} {
    const rejected: Record<string, unknown>[] = [];
    const bus = new EventBus<Record<string, (event: unknown) => void>>();
    bus.on('decision.rejected', (event) => rejected.push(event as Record<string, unknown>));
    return { bus, rejected };
}

describe('decide catalog schema (task 1094 R4)', () => {
    test('catalog form parses with the optional channels; inline form still parses', () => {
        expect(CatalogDecideOptionsSchema.safeParse(catalogOptions).success).toBe(true);
        expect(
            CatalogDecideOptionsSchema.safeParse({
                ...catalogOptions,
                params: { lane: 'fast' },
                evidence: ['notes.md'],
            }).success,
        ).toBe(true);
        expect(
            CatalogDecideOptionsSchema.safeParse({
                ...catalogOptions,
                params: { lane: 'fast' },
                instructions: 'pick one',
            }).success,
        ).toBe(true);
        expect(
            InlineDecideOptionsSchema.safeParse({
                id: 'x',
                method: 'choice',
                question: 'q',
                choices: ['a', 'b'],
                default: 'a',
                resultFile: 'o.json',
            }).success,
        ).toBe(true);
        expect(isCatalogDecideOptions(catalogOptions)).toBe(true);
        expect(
            isCatalogDecideOptions({
                id: 'x',
                method: 'choice',
                question: 'q',
                default: 'a',
                resultFile: 'o.json',
            }),
        ).toBe(false);
    });

    test('evidence and instructions are mutually exclusive with the reserved message', () => {
        const result = CatalogDecideOptionsSchema.safeParse({
            ...catalogOptions,
            evidence: ['a.md'],
            instructions: 'x',
        });
        expect(result.success).toBe(false);
        if (!result.success) {
            expect(result.error.issues[0]?.message).toContain('instructions is reserved');
        }
    });

    test('catalog form is strict: unknown keys fail', () => {
        expect(CatalogDecideOptionsSchema.safeParse({ ...catalogOptions, question: 'q' }).success).toBe(false);
        expect(CatalogDecideOptionsSchema.safeParse({ ...catalogOptions, minConfidence: 0.5 }).success).toBe(false);
    });

    test('union accepts both shapes through DecideOptionsSchema', () => {
        expect(DecideOptionsSchema.safeParse(catalogOptions).success).toBe(true);
    });
});

// readDecisionEvidence unit tests live at the rule-required mirror path:
// tests/decision/decision-evidence-input.test.ts (task 1094 R3).

describe('DecideActionRunner catalog path (task 1094 R4)', () => {
    test('accepted served result maps onto the frozen row and writes the resultFile', async () => {
        const { fs, writes } = fakeFs();
        const service = fakeService({ id: 'pick-lane', type: 'choice', fallback: 'slow', parameters: [] }, served());
        const runner = new DecideActionRunner(fs, {
            enabled: true,
            decisionService: async () => service,
        });
        const result = await runner.execute({ ...catalogOptions, params: { lane: 'fast' } }, makeContext('.'));
        expect(result.ok).toBe(true);
        expect(result.data?.value).toBe('retry');
        const row = JSON.parse(writes['out/lane.decision.json'] ?? '{}') as Record<string, unknown>;
        expect(row).toMatchObject({
            schemaVersion: 1,
            id: 'lane-gate',
            value: 'retry',
            method: 'choice',
            backend: 'fake-maker',
            confidence: 0.91,
            // 0.91 crosses the HIGH bar on the decision-log read path too; the receipt is the
            // second surface the design names for `confidenceLevel` (0.8/0.5 boundaries).
            confidenceLevel: 'HIGH',
            degraded: false,
            reason: 'accepted',
            source: 'model',
            durationMs: 7,
        });
    });

    // 1262 AC4: a 0-byte evidence file carries nothing a model can read, so the decide degrades
    // to the catalog fallback without a maker call and without lifecycle events.
    test('1723 R5: decisions.disabled turns off one decision and leaves the others on', async () => {
        const workdir = await mkdtemp(join(tmpdir(), 'decide-disabled-'));
        try {
            const row = async (disabledDecisions: string[]): Promise<Record<string, unknown>> => {
                const { fs, writes } = fakeFs();
                const runner = new DecideActionRunner(fs, {
                    enabled: true,
                    disabledDecisions,
                    decisionService: async () =>
                        fakeService({ type: 'choice', fallback: 'human' }, served({ value: 'retry' })),
                });
                expect((await runner.execute(catalogOptions, makeContext(workdir))).ok).toBe(true);
                return JSON.parse(Object.values(writes)[0] ?? '{}');
            };
            expect(await row(['pick-lane'])).toMatchObject({ value: 'human', source: 'default', reason: 'disabled' });
            expect(await row(['another-decision'])).toMatchObject({ value: 'retry', source: 'model' });
        } finally {
            await rm(workdir, { recursive: true, force: true });
        }
    });

    test('AC4: skipWhenEvidenceEmpty with a 0-byte evidence file makes no maker call and no events', async () => {
        const { fs, writes } = fakeFs({ 'out/findings.log': '' });
        const { bus, rejected } = captureBus();
        let serviceReads = 0;
        const service = {
            describe: () => ({
                id: 'failure-class',
                type: 'choice' as const,
                fallback: 'fix',
                parameters: [],
            }),
            decide: async () => {
                serviceReads += 1;
                throw new Error('decide must not run when the evidence is empty');
            },
        } as unknown as DecisionService;
        const runner = new DecideActionRunner(fs, {
            enabled: true,
            decisionService: async () => service,
            observabilityBus: bus as never,
        });
        const result = await runner.execute(
            {
                ...catalogOptions,
                decision: 'failure-class',
                evidence: ['out/findings.log'],
                skipWhenEvidenceEmpty: true,
            },
            makeContext('.'),
        );
        expect(result.ok).toBe(true);
        expect(serviceReads).toBe(0);
        expect(rejected).toHaveLength(0);
        const row = JSON.parse(writes['out/lane.decision.json'] ?? '{}') as Record<string, unknown>;
        expect(row).toMatchObject({
            value: 'fix',
            degraded: true,
            reason: 'no-evidence',
            backend: null,
            confidence: null,
        });
    });

    test('a non-empty evidence file still reaches the maker (AC4 negative)', async () => {
        const { fs, writes } = fakeFs({ 'out/findings.log': 'FAIL: 3 findings' });
        const runner = new DecideActionRunner(fs, {
            enabled: true,
            decisionService: async () => fakeService({ id: 'pick-lane', type: 'choice', fallback: 'slow' }, served()),
        });
        const result = await runner.execute(
            { ...catalogOptions, evidence: ['out/findings.log'], skipWhenEvidenceEmpty: true },
            makeContext('.'),
        );
        expect(result.ok).toBe(true);
        const row = JSON.parse(writes['out/lane.decision.json'] ?? '{}') as Record<string, unknown>;
        expect(row).toMatchObject({ value: 'retry', degraded: false, reason: 'accepted' });
    });

    test('unknown decision id: describe throw emits decision.rejected and fails the action', async () => {
        const { fs, writes } = fakeFs();
        const { bus, rejected } = captureBus();
        const runner = new DecideActionRunner(fs, {
            enabled: true,
            decisionService: async () => fakeService({ type: 'choice', fallback: 'slow' }),
            observabilityBus: bus as never,
        });
        const result = await runner.execute({ ...catalogOptions, decision: 'unknown-id' }, makeContext('.'));
        expect(result.ok).toBe(false);
        expect(result.error).toContain('unknown decision');
        expect(rejected).toHaveLength(1);
        expect(rejected[0]).toMatchObject({ decisionId: 'unknown-id', caller: 'workflow' });
        expect(Object.keys(writes)).toHaveLength(0);
    });

    // 1193: the pipeline writes ${vars.taskSpecPath} from `spur task path --json`, which is
    // absolute. Joining it with the workdir produced `<workdir><absolute>`, so the second evidence
    // file of the shipped task-triage decide was unreadable and the action always degraded with
    // `reason: error` — making the low/fast lane unreachable on every real run.
    test('absolute evidence path is read as-is, not joined with the workdir', async () => {
        const absolute = '/abs/evidence/task-spec.md';
        const { fs, writes } = fakeFs({ [absolute]: 'task spec body' });
        const runner = new DecideActionRunner(fs, {
            enabled: true,
            decisionService: async () => fakeService({ id: 'pick-lane', type: 'choice', fallback: 'slow' }, served()),
        });
        const result = await runner.execute({ ...catalogOptions, evidence: [absolute] }, makeContext('/repo/worktree'));
        expect(result.ok).toBe(true);
        const row = JSON.parse(writes['/repo/worktree/out/lane.decision.json'] ?? '{}') as Record<string, unknown>;
        expect(row).toMatchObject({ value: 'retry', degraded: false, reason: 'accepted' });
    });

    test('relative evidence path still resolves against the workdir', async () => {
        const { fs, writes } = fakeFs({ '/repo/worktree/notes.md': 'relative body' });
        const runner = new DecideActionRunner(fs, {
            enabled: true,
            decisionService: async () => fakeService({ id: 'pick-lane', type: 'choice', fallback: 'slow' }, served()),
        });
        const result = await runner.execute(
            { ...catalogOptions, evidence: ['notes.md'] },
            makeContext('/repo/worktree'),
        );
        expect(result.ok).toBe(true);
        const row = JSON.parse(writes['/repo/worktree/out/lane.decision.json'] ?? '{}') as Record<string, unknown>;
        expect(row).toMatchObject({ value: 'retry', degraded: false });
    });

    // 1193 AC2/R2: workdir `.` must keep the relative key (`join('.', 'notes.md')` is `notes.md`),
    // never `resolve('.', …)` which would become cwd-absolute.
    test('AC2: relative evidence under workdir `.` is read at the relative key', async () => {
        const record: { input?: Record<string, unknown> } = {};
        const { fs } = fakeFs({ 'notes.md': 'relative body' });
        const runner = new DecideActionRunner(fs, {
            enabled: true,
            decisionService: async () =>
                fakeService({ id: 'pick-lane', type: 'choice', fallback: 'slow', parameters: [] }, served(), record),
        });
        const result = await runner.execute({ ...catalogOptions, evidence: ['notes.md'] }, makeContext('.'));
        expect(result.ok).toBe(true);
        expect(record.input?.instructions).toBe('relative body');
    });

    // 1193 AC3/R3 (catalog half): a mixed absolute+relative evidence list joins in declaration
    // order into `instructions` (`\n\n`), at the real resolved keys. The unreadable-entry fallback
    // half of AC3 is pinned by 'unreadable evidence degrades to the declared fallback row' below.
    test('AC3: a mixed evidence list joins in declaration order into instructions', async () => {
        const record: { input?: Record<string, unknown> } = {};
        const { fs } = fakeFs({
            '/var/evidence/task.md': 'absolute body',
            '/tmp/decide-workdir/notes.md': 'relative body',
        });
        const runner = new DecideActionRunner(fs, {
            enabled: true,
            decisionService: async () =>
                fakeService({ id: 'pick-lane', type: 'choice', fallback: 'slow', parameters: [] }, served(), record),
        });
        const result = await runner.execute(
            { ...catalogOptions, evidence: ['/var/evidence/task.md', 'notes.md'] },
            makeContext('/tmp/decide-workdir'),
        );
        expect(result.ok).toBe(true);
        expect(record.input?.instructions).toBe('absolute body\n\nrelative body');
    });

    // 1193 AC3/R3 (failure half): an absent absolute entry fails the whole mixed list — the
    // fallback row is written with `reason: 'error'` and `decide` is never reached.
    test('AC3: an absent absolute entry degrades the mixed list without calling decide', async () => {
        const record: { input?: Record<string, unknown> } = {};
        const { fs, writes } = fakeFs({ '/tmp/decide-workdir/notes.md': 'relative body' });
        const runner = new DecideActionRunner(fs, {
            enabled: true,
            decisionService: async () =>
                fakeService({ id: 'pick-lane', type: 'choice', fallback: 'slow', parameters: [] }, served(), record),
        });
        const result = await runner.execute(
            { ...catalogOptions, evidence: ['/var/evidence/task.md', 'notes.md'] },
            makeContext('/tmp/decide-workdir'),
        );
        expect(result.ok).toBe(true);
        expect(record.input).toBeUndefined();
        const row = JSON.parse(writes['/tmp/decide-workdir/out/lane.decision.json'] ?? '{}') as Record<string, unknown>;
        expect(row).toMatchObject({ value: 'slow', degraded: true, reason: 'error' });
    });

    test('an absolute resultFile is written as-is too', async () => {
        const { fs, writes } = fakeFs();
        const runner = new DecideActionRunner(fs, {
            enabled: true,
            decisionService: async () => fakeService({ id: 'pick-lane', type: 'choice', fallback: 'slow' }, served()),
        });
        const result = await runner.execute(
            { ...catalogOptions, resultFile: '/abs/out/lane.decision.json' },
            makeContext('/repo/worktree'),
        );
        expect(result.ok).toBe(true);
        expect(Object.keys(writes)).toEqual(['/abs/out/lane.decision.json']);
    });

    test('unreadable evidence degrades to the declared fallback row and emits rejected', async () => {
        const { fs, writes } = fakeFs();
        const { bus, rejected } = captureBus();
        const runner = new DecideActionRunner(fs, {
            enabled: true,
            decisionService: async () => fakeService({ id: 'pick-lane', type: 'choice', fallback: 'slow' }),
            observabilityBus: bus as never,
        });
        const result = await runner.execute({ ...catalogOptions, evidence: ['missing.md'] }, makeContext('.'));
        expect(result.ok).toBe(true);
        expect(result.data?.value).toBe('slow');
        const row = JSON.parse(writes['out/lane.decision.json'] ?? '{}') as Record<string, unknown>;
        expect(row).toMatchObject({
            value: 'slow',
            degraded: true,
            reason: 'error',
            source: 'default',
            // A fallback row carries no confidence; the level must fail conservative to LOW
            // rather than present a broken maker value as HIGH.
            confidence: null,
            confidenceLevel: 'LOW',
            durationMs: 0,
        });
        expect(rejected).toHaveLength(1);
        expect(String(rejected[0]?.message)).toContain('is unreadable');
    });

    test('switch off: no events, no decide call — the disabled row from the fallback', async () => {
        const { fs, writes } = fakeFs();
        const { bus, rejected } = captureBus();
        const runner = new DecideActionRunner(fs, {
            enabled: false,
            decisionService: async () => fakeService({ id: 'pick-lane', type: 'choice', fallback: 'slow' }),
            observabilityBus: bus as never,
        });
        const result = await runner.execute(catalogOptions, makeContext('.'));
        expect(result.ok).toBe(true);
        expect(result.data?.value).toBe('slow');
        const row = JSON.parse(writes['out/lane.decision.json'] ?? '{}') as Record<string, unknown>;
        expect(row).toMatchObject({
            value: 'slow',
            degraded: true,
            reason: 'disabled',
            source: 'default',
            backend: null,
        });
        expect(rejected).toHaveLength(0);
    });

    test('params.instructions is reserved: fails the action without events or a row', async () => {
        const { fs, writes } = fakeFs();
        const { bus, rejected } = captureBus();
        const runner = new DecideActionRunner(fs, {
            enabled: true,
            decisionService: async () => fakeService({ type: 'choice', fallback: 'slow' }),
            observabilityBus: bus as never,
        });
        const result = await runner.execute(
            { ...catalogOptions, params: { instructions: 'override' } },
            makeContext('.'),
        );
        expect(result.ok).toBe(false);
        expect(result.error).toContain('params.instructions is reserved');
        expect(rejected).toHaveLength(0);
        expect(Object.keys(writes)).toHaveLength(0);
    });

    test('score-type decision fails the action at the runtime backstop (inline driver has no validate)', async () => {
        const { fs, writes } = fakeFs();
        const runner = new DecideActionRunner(fs, {
            enabled: true,
            decisionService: async () => fakeService({ type: 'score', fallback: 1 }),
        });
        const result = await runner.execute(catalogOptions, makeContext('.'));
        expect(result.ok).toBe(false);
        expect(result.error).toContain('workflow decide supports choice and noul');
        expect(Object.keys(writes)).toHaveLength(0);
    });
});

describe('DecideActionRunner inline deprecation warnings (task 1094 R7)', () => {
    test('warns once per run per action id; catalog actions never warn', async () => {
        const { fs } = fakeFs();
        const warnings: string[] = [];
        const runner = new DecideActionRunner(fs, { enabled: false, warn: (m) => warnings.push(m) });
        const ctx = makeContext('.');
        await runner.execute({ id: 'legacy', method: 'noul', question: 'q', default: 'no', resultFile: 'a.json' }, ctx);
        await runner.execute({ id: 'legacy', method: 'noul', question: 'q', default: 'no', resultFile: 'a.json' }, ctx);
        await runner.execute(
            { id: 'legacy2', method: 'noul', question: 'q', default: 'no', resultFile: 'b.json' },
            ctx,
        );
        expect(warnings).toHaveLength(2);
        expect(warnings[0]).toContain('decide classify/legacy: inline decide options are deprecated');

        const catalogWarnings: string[] = [];
        const catalogRunner = new DecideActionRunner(fs, {
            enabled: false,
            decisionService: async () => fakeService({ type: 'choice', fallback: 'slow' }),
            warn: (m) => catalogWarnings.push(m),
        });
        await catalogRunner.execute(catalogOptions, makeContext('.'));
        expect(catalogWarnings).toHaveLength(0);
    });
});

describe('real catalog integration (task 1094 R2 — service composed from the config chain)', () => {
    const roots: string[] = [];
    afterAll(async () => {
        await Promise.all(roots.map((r) => rm(r, { recursive: true, force: true })));
    });

    test('choice + noul decisions resolve through the real service; rows carry the fallback', async () => {
        const root = await mkdtemp(join(tmpdir(), 'spur-decide-catalog-'));
        roots.push(root);
        const shared = join(root, 'shared', 'decisions');
        await mkdir(shared, { recursive: true });
        await writeFile(
            join(shared, 'base.yaml'),
            `
version: 1
defaults:
    minConfidence: 0.8
    maker: typesafe
decisions:
    pick-lane:
        type: choice
        criteria:
            fast: go fast
            slow: go slow
        fallback: slow
    is-clean:
        type: noul
        criteria:
            true: all good
            false: problems found
        fallback: false
`,
        );
        const service = await getDecisionService(null as never, root, join(root, 'shared'));
        const { fs, writes } = fakeFs();
        const runner = new DecideActionRunner(fs, { enabled: true, decisionService: async () => service });

        const choiceRow = await runner.execute(
            { id: 'lane-gate', decision: 'pick-lane', resultFile: 'out/lane.json' },
            makeContext(root),
        );
        expect(choiceRow.ok).toBe(true);
        expect(JSON.parse(writes[join(root, 'out/lane.json')] ?? '{}')).toMatchObject({
            value: 'slow',
            method: 'choice',
            backend: 'typesafe',
            degraded: true,
            reason: 'no-backend',
            source: 'default',
        });

        const noulRow = await runner.execute(
            { id: 'clean-gate', decision: 'is-clean', resultFile: 'out/clean.json' },
            makeContext(root),
        );
        expect(noulRow.ok).toBe(true);
        expect(JSON.parse(writes[join(root, 'out/clean.json')] ?? '{}')).toMatchObject({ value: 'no', method: 'noul' });
    });
});

describe('composition-lint catalog checks (task 1094 R7)', () => {
    const smDef = (options: Record<string, unknown>) => ({
        kind: 'state-machine',
        name: 'wf',
        initialState: 'a',
        states: [{ id: 'a', onEnter: [{ kind: 'decide', options }] }],
        transitions: [],
    });

    test('unknown id and score type are violations when the catalog map is supplied', () => {
        const types = new Map([
            ['pick-lane', 'choice' as const],
            ['level', 'score' as const],
        ]);
        const unknown = collectDecideViolations(
            smDef({ id: 'g', decision: 'nope', resultFile: 'o.json' }) as never,
            types,
        );
        expect(unknown).toHaveLength(1);
        expect(unknown[0]).toContain('unknown decision "nope"');
        const score = collectDecideViolations(
            smDef({ id: 'g', decision: 'level', resultFile: 'o.json' }) as never,
            types,
        );
        expect(score).toHaveLength(1);
        expect(score[0]).toContain('type "score"');
    });

    test('valid catalog id and inline actions pass with the map supplied', () => {
        const types = new Map([['pick-lane', 'choice' as const]]);
        expect(collectDecideViolations(smDef(catalogOptions) as never, types)).toEqual([]);
        expect(collectDecideViolations(smDef(catalogOptions) as never)).toEqual([]);
    });

    test('hasCatalogDecideAction and collectInlineDecideWarnings discriminate the forms', () => {
        const catalogDef = smDef(catalogOptions) as never;
        const inlineDef = smDef({
            id: 'legacy',
            method: 'noul',
            question: 'q',
            default: 'no',
            resultFile: 'o.json',
        }) as never;
        expect(hasCatalogDecideAction(catalogDef)).toBe(true);
        expect(hasCatalogDecideAction(inlineDef)).toBe(false);
        expect(collectInlineDecideWarnings(inlineDef)).toHaveLength(1);
        expect(collectInlineDecideWarnings(catalogDef)).toEqual([]);
    });
});

describe('decide refuses what it cannot serve, and writes no row for it', () => {
    const choice = { type: 'choice', fallback: 'slow' };
    const score = { type: 'score', fallback: 1 };
    const cases: Array<
        [string, Partial<ConstructorParameters<typeof DecideActionRunner>[1]>, Record<string, unknown>, string]
    > = [
        ['no service, switched on', { enabled: true }, {}, 'decision service is unavailable'],
        ['no service, switched off', { enabled: false }, {}, 'decision service is unavailable'],
        [
            'unknown id, switched off',
            { enabled: false, decisionService: async () => fakeService(choice) },
            { decision: 'unknown-id' },
            'unknown decision: unknown-id',
        ],
        [
            'score decision, switched off',
            { enabled: false, decisionService: async () => fakeService(score) },
            {},
            'has type "score"',
        ],
        [
            'score decision, switched on',
            { enabled: true, decisionService: async () => fakeService(score) },
            {},
            'has type "score"',
        ],
        [
            'service serves a score for a choice',
            { enabled: true, decisionService: async () => fakeService(choice, served({ type: 'score', value: 1 })) },
            {},
            'has type "score"',
        ],
        [
            'reserved instructions param',
            { enabled: true, decisionService: async () => fakeService(choice) },
            { params: { instructions: 'x' } },
            'params.instructions is reserved',
        ],
    ];
    test.each(cases)('%s', async (_name, runnerDeps, options, error) => {
        const { fs, writes } = fakeFs();
        const runner = new DecideActionRunner(fs, { enabled: true, ...runnerDeps });
        const result = await runner.execute({ ...catalogOptions, ...options }, makeContext('.'));
        expect(result.ok).toBe(false);
        expect(result.error).toContain(error);
        expect(writes).toEqual({});
    });
});
