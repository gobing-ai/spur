import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import type { CreateDecisionLogInput } from '@gobing-ai/spur-domain';
import { DecisionHub } from '@gobing-ai/ts-ai-decision';
import { EventBus } from '@gobing-ai/ts-infra';

import { DecisionService, disposeDecisionServices, getDecisionService } from '../../src/decision/decision-service';

const newRoot = async (): Promise<string> => mkdtemp(join(tmpdir(), 'spur-decision-service-'));

// One catalog file per scenario, written on demand into a private shared root.
const writeCatalog = async (dir: string, name: string, yaml: string): Promise<void> => {
    const shared = join(dir, 'shared', 'decisions');
    await mkdir(shared, { recursive: true });
    await writeFile(join(shared, name), yaml);
};

const CATALOG = `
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
    scoped-maker:
        type: choice
        criteria:
            a: a
            b: b
        fallback: a
        maker: fm-local
`;

const roots: string[] = [];

afterAll(async () => {
    await Promise.all(roots.map((r) => rm(r, { recursive: true, force: true })));
});

describe('DecisionService (task 1092, design §3.3/§3.6)', () => {
    test('probe rejects duplicate catalogs before entering the hub', async () => {
        const root = await newRoot();
        roots.push(root);
        await writeCatalog(root, 'base.yaml', CATALOG);
        await writeCatalog(root, 'dup.yaml', CATALOG);
        const service = await getDecisionService(null, root, join(root, 'shared'));
        const decide = spyOn(DecisionHub.prototype, 'decide');
        try {
            await expect(service.probeMaker('pick-lane', 'typesafe', {}, 10)).rejects.toThrow(
                'multiple winning catalogs',
            );
            expect(decide).not.toHaveBeenCalled();
        } finally {
            decide.mockRestore();
        }
    });

    test('probe maps accepted and fallback results and bounds an unanswered hub', async () => {
        const root = await newRoot();
        roots.push(root);
        await writeCatalog(root, 'base.yaml', CATALOG);
        const service = await getDecisionService(null, root, join(root, 'shared'));
        const decide = spyOn(DecisionHub.prototype, 'decide');
        try {
            for (const reason of ['accepted', 'low-confidence', 'no-backend', 'timeout', 'error'] as const) {
                decide.mockResolvedValueOnce({
                    id: 'pick-lane',
                    type: 'choice',
                    maker: 'typesafe',
                    value: 'slow',
                    source: reason === 'accepted' ? 'model' : 'default',
                    reason,
                    confidence: 0.6,
                    durationMs: 12,
                });
                expect(await service.probeMaker('pick-lane', 'typesafe', {}, 100)).toEqual({
                    maker: 'typesafe',
                    ok: reason === 'accepted',
                    value: 'slow',
                    reason,
                    durationMs: 12,
                });
            }
            decide.mockImplementationOnce(() => new Promise(() => {}));
            expect(await service.probeMaker('pick-lane', 'typesafe', {}, 1)).toMatchObject({
                maker: 'typesafe',
                ok: false,
                value: null,
                reason: 'timeout',
            });
            decide.mockRejectedValueOnce(new Error('invalid input'));
            await expect(service.probeMaker('pick-lane', 'typesafe', {}, 100)).rejects.toThrow('invalid input');
        } finally {
            decide.mockRestore();
        }
    });

    test('list layers, describe maker precedence and lazy registry', async () => {
        const root = await newRoot();
        roots.push(root);
        await writeCatalog(root, 'base.yaml', CATALOG);
        const service = await getDecisionService(null as never, root, join(root, 'shared'));
        expect(service.list().map((d) => `${d.id}@${d.layer}`)).toEqual(['pick-lane@shared', 'scoped-maker@shared']);
        // no config: catalog decision entry beats catalog defaults
        expect(service.describe('scoped-maker').effectiveMaker).toEqual({
            name: 'fm-local',
            source: 'catalog-decision',
        });
        expect(service.describe('pick-lane').effectiveMaker).toEqual({ name: 'typesafe', source: 'catalog-default' });
        // status: nothing configured is broken; registry stays lazy but reports registered names
        const status = service.status();
        expect(status.ok).toBe(true);
        expect(status.layers).toEqual({ project: 0, registered: 0, shared: 1 });
        expect(status.registeredMakers).toContain('typesafe');
        expect(status.perDecision.map((r) => `${r.id}:${r.maker}:${r.source}:${r.registered}`)).toEqual([
            'pick-lane:typesafe:catalog-default:true',
            'scoped-maker:fm-local:catalog-decision:true',
        ]);
    });

    test('a catalog maker chain resolves to its first entry, not the raw array', async () => {
        const root = await newRoot();
        roots.push(root);
        await writeCatalog(
            root,
            'chain.yaml',
            `
version: 1
defaults:
    minConfidence: 0.8
    maker: [typesafe, fm-local]
decisions:
    chained-entry:
        type: choice
        criteria:
            a: a
            b: b
        fallback: a
        maker: [fm-local, typesafe]
    chained-defaults:
        type: choice
        criteria:
            a: a
            b: b
        fallback: a
`,
        );
        const service = await getDecisionService(null as never, root, join(root, 'shared'));
        // Entry chain and defaults chain each resolve to their own first entry (ADR-040 order);
        // the hub only loads a chain whose every name is registered.
        expect(service.describe('chained-entry').effectiveMaker).toEqual({
            name: 'fm-local',
            source: 'catalog-decision',
        });
        expect(service.describe('chained-defaults').effectiveMaker).toEqual({
            name: 'typesafe',
            source: 'catalog-default',
        });
    });

    test('dup ids decide fail-closed; config outranks catalog; unregistered config maker errors', async () => {
        // Own root: the service cache is keyed by cwd, so tests must not share one.
        const root = await newRoot();
        roots.push(root);
        await writeCatalog(root, 'base.yaml', CATALOG);
        // Same ids in a later shared file: BOTH ids become duplicates (same basename layer order).
        await writeCatalog(root, 'dup.yaml', CATALOG);
        const service = await getDecisionService(
            {
                decisions: { makers: { 'scoped-maker': 'nope-missing' } },
            } as never,
            root,
            join(root, 'shared'),
        );
        // config makers.<id> outranks any catalog source…
        expect(service.describe('scoped-maker').effectiveMaker).toEqual({
            name: 'nope-missing',
            source: 'config-decision',
        });
        // …but decide fails closed on the duplicate id before any maker work.
        await expect(service.decide('scoped-maker', { x: 1 })).rejects.toThrow('multiple winning catalogs');
        const status = service.status();
        expect(status.ok).toBe(false);
        expect(status.errors.join(' ')).toContain('nope-missing');
        await expect(service.decide('scoped-maker', { x: 1 }, { maker: 'nope-missing' })).rejects.toThrow();
    });
});

/**
 * Disposing the process-wide cache releases every service's resolved makers, which is what lets a
 * one-shot Spur process exit. Keyed here rather than per maker: the contract is "release once,
 * idempotent, service stays usable".
 */
describe('DecisionService — release on process exit', () => {
    test('disposeDecisionServices releases every cached service once and is idempotent', async () => {
        const root = await newRoot();
        roots.push(root);
        await writeCatalog(root, 'base.yaml', CATALOG);
        const service = await getDecisionService(null, root, join(root, 'shared'));
        const dispose = spyOn(DecisionService.prototype, 'dispose');
        try {
            await disposeDecisionServices();
            // Every service in the process-wide cache is released, this one included.
            const released = dispose.mock.calls.length;
            expect(released).toBeGreaterThan(0);
            // The cache is cleared, so a second call has nothing left to release.
            await disposeDecisionServices();
            expect(dispose.mock.calls.length).toBe(released);
            // A disposed service is still usable: a resolved maker is rebuilt on the next ask.
            expect(service.status().ok).toBe(true);
        } finally {
            dispose.mockRestore();
        }
    });
});

/** A catalog naming the hosted maker, so hub load itself gates on registration. */
const CLEF_CATALOG = `
version: 1
decisions:
    hosted-pick:
        type: choice
        maker: clef
        criteria:
            fast: go fast
            slow: go slow
        fallback: slow
`;

/** Set env vars for one test body, restoring the process environment afterwards. */
const withEnv = async (vars: Record<string, string>, run: () => Promise<void>): Promise<void> => {
    const previous = Object.fromEntries(Object.keys(vars).map((key) => [key, getEnvVar(key)]));
    for (const [key, value] of Object.entries(vars)) setEnvVar(key, value);
    try {
        await run();
    } finally {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) removeEnvVar(key);
            else setEnvVar(key, value);
        }
    }
};

describe('DecisionService — hosted clef maker (design §3.6)', () => {
    test('without Cloudflare credentials the maker is unregistered and a catalog naming it fails closed', async () => {
        await withEnv({}, async () => {
            removeEnvVar('CLOUDFLARE_ACCOUNT_ID');
            removeEnvVar('CLOUDFLARE_AUTH_TOKEN');
            const root = await newRoot();
            roots.push(root);
            await writeCatalog(root, 'clef.yaml', CLEF_CATALOG);
            const service = await getDecisionService(null as never, root, join(root, 'shared'));
            const status = service.status();
            expect(status.registeredMakers).not.toContain('clef');
            // A missing backend is reported, never served as a silent fallback.
            expect(status.ok).toBe(false);
            expect(status.errors.join(' ')).toContain("maker 'clef' that is not registered");
            await expect(service.decide('hosted-pick', {})).rejects.toThrow(/hosted-pick/);
        });
    });

    test('credentials register the maker, load the catalog, and a driver failure falls back to the declared value', async () => {
        // A non-hex account id makes createClefDriver reject at construction: the
        // fallback path is exercised with no socket, proving env -> driver -> hub wiring.
        await withEnv({ CLOUDFLARE_ACCOUNT_ID: 'not-a-hex-account', CLOUDFLARE_AUTH_TOKEN: 'cf-token' }, async () => {
            const root = await newRoot();
            roots.push(root);
            await writeCatalog(root, 'clef.yaml', CLEF_CATALOG);
            const service = await getDecisionService(null as never, root, join(root, 'shared'));
            expect(service.status().registeredMakers).toContain('clef');
            expect(service.status().ok).toBe(true);
            expect(service.describe('hosted-pick').effectiveMaker).toEqual({
                name: 'clef',
                source: 'catalog-decision',
            });
            await expect(service.decide('hosted-pick', {})).resolves.toMatchObject({
                value: 'slow',
                source: 'default',
                reason: 'no-backend',
                maker: 'clef',
            });
        });
    });
});

/**
 * Hosted API-key makers. Ways the wiring could go wrong, each pinned here: registering with no key
 * (or an empty one) so every call silently degrades, failing to register when the key is set, a
 * catalog naming the maker loading anyway while unregistered, and a construction failure escaping
 * as a throw instead of the declared fallback.
 */
describe.each([
    { maker: 'gemini', envVar: 'GEMINI_API_KEY' },
    { maker: 'openai', envVar: 'OPENAI_API_KEY' },
])('DecisionService — hosted $maker maker', ({ maker, envVar }) => {
    const catalog = CLEF_CATALOG.replace('maker: clef', `maker: ${maker}`);

    for (const absent of [undefined, '']) {
        test(`${envVar}=${JSON.stringify(absent)} leaves the maker unregistered and a catalog naming it fails closed`, async () => {
            await withEnv(absent === undefined ? {} : { [envVar]: absent }, async () => {
                if (absent === undefined) removeEnvVar(envVar);
                const root = await newRoot();
                roots.push(root);
                await writeCatalog(root, `${maker}.yaml`, catalog);
                const service = await getDecisionService(null as never, root, join(root, 'shared'));
                expect(service.status().registeredMakers).not.toContain(maker);
                expect(service.status().ok).toBe(false);
                expect(service.status().errors.join(' ')).toContain(`maker '${maker}' that is not registered`);
            });
        });
    }

    test(`${envVar} registers the maker and a driver construction failure serves the declared fallback`, async () => {
        // A key with whitespace is rejected by the driver at construction: no socket is opened,
        // yet env -> driver -> hub wiring is proven end to end.
        await withEnv({ [envVar]: 'bad key' }, async () => {
            const root = await newRoot();
            roots.push(root);
            await writeCatalog(root, `${maker}.yaml`, catalog);
            const service = await getDecisionService(null as never, root, join(root, 'shared'));
            expect(service.status().registeredMakers).toContain(maker);
            expect(service.status().ok).toBe(true);
            await expect(service.decide('hosted-pick', {})).resolves.toMatchObject({
                value: 'slow',
                source: 'default',
                reason: 'no-backend',
                maker,
            });
        });
    });
});

/**
 * AC3 (P12 1529 R4): registry readiness follows `decision-catalog.md` §3.6 over the 0.9.1 built-ins.
 * Pinned because a wrong `only` list either hides a working backend or registers one that silently
 * degrades to a fallback on every call.
 */
describe('DecisionService — built-in registry readiness (R4)', () => {
    const MAKER_ENV = [
        'TYPESAFE_API_KEY',
        'GEMINI_API_KEY',
        'OPENAI_API_KEY',
        'CLOUDFLARE_ACCOUNT_ID',
        'CLOUDFLARE_AUTH_TOKEN',
        'CLOUDFLARE_API_TOKEN',
        'LAYA_MODEL_DIR',
    ];

    const clearMakerEnv = (): void => {
        for (const key of MAKER_ENV) removeEnvVar(key);
    };

    test('with no credentials: typesafe, llm-agent and fm-local only', async () => {
        clearMakerEnv();
        const root = await newRoot();
        roots.push(root);
        await writeCatalog(root, 'base.yaml', CATALOG);
        const service = await getDecisionService(null as never, root, join(root, 'shared'));
        const registered = service.status().registeredMakers;
        expect(registered).toEqual(expect.arrayContaining(['typesafe', 'llm-agent', 'fm-local']));
        for (const absent of ['laya-local', 'clef', 'gemini', 'openai', 'kev-local']) {
            expect(registered).not.toContain(absent);
        }
        // typesafe stays the ADR-123 implicit default: a missing key degrades, it does not turn into
        // an unknown-maker config error.
        await expect(service.decide('pick-lane', {})).resolves.toMatchObject({
            value: 'slow',
            source: 'default',
            reason: 'no-backend',
            maker: 'typesafe',
        });
        // A maker that is genuinely not registered still fails closed when named explicitly.
        await expect(service.decide('pick-lane', {}, { maker: 'gemini' })).rejects.toThrow(/gemini/);
    });

    test('GEMINI_API_KEY registers gemini', async () => {
        clearMakerEnv();
        await withEnv({ GEMINI_API_KEY: 'gemini-key' }, async () => {
            const root = await newRoot();
            roots.push(root);
            await writeCatalog(root, 'base.yaml', CATALOG);
            const service = await getDecisionService(null as never, root, join(root, 'shared'));
            expect(service.status().registeredMakers).toContain('gemini');
        });
    });

    test('LAYA_MODEL_DIR registers laya-local', async () => {
        clearMakerEnv();
        // The readiness query is static: it never touches the model directory it names.
        await withEnv({ LAYA_MODEL_DIR: '/nonexistent/laya-model' }, async () => {
            const root = await newRoot();
            roots.push(root);
            await writeCatalog(root, 'base.yaml', CATALOG);
            const service = await getDecisionService(null as never, root, join(root, 'shared'));
            expect(service.status().registeredMakers).toContain('laya-local');
        });
    });

    test('account id + CLOUDFLARE_AUTH_TOKEN registers clef', async () => {
        clearMakerEnv();
        await withEnv({ CLOUDFLARE_ACCOUNT_ID: 'account', CLOUDFLARE_AUTH_TOKEN: 'cf-token' }, async () => {
            const root = await newRoot();
            roots.push(root);
            await writeCatalog(root, 'base.yaml', CATALOG);
            const service = await getDecisionService(null as never, root, join(root, 'shared'));
            expect(service.status().registeredMakers).toContain('clef');
        });
    });

    test('CLOUDFLARE_API_TOKEN alone does not register clef', async () => {
        clearMakerEnv();
        // Spur documents only CLOUDFLARE_AUTH_TOKEN; the upstream fallback must stay blocked, or the
        // user-facing credential contract would silently widen.
        await withEnv({ CLOUDFLARE_ACCOUNT_ID: 'account', CLOUDFLARE_API_TOKEN: 'upstream-token' }, async () => {
            const root = await newRoot();
            roots.push(root);
            await writeCatalog(root, 'base.yaml', CATALOG);
            const service = await getDecisionService(null as never, root, join(root, 'shared'));
            expect(service.status().registeredMakers).not.toContain('clef');
        });
    });
    test('an unusable LAYA_MODEL_DIR degrades laya-local with no-backend, naming the missing file (AC4)', async () => {
        clearMakerEnv();
        const modelDir = await newRoot();
        roots.push(modelDir);
        await withEnv({ LAYA_MODEL_DIR: modelDir }, async () => {
            const root = await newRoot();
            roots.push(root);
            await writeCatalog(root, 'base.yaml', CATALOG);
            const service = await getDecisionService(null as never, root, join(root, 'shared'));
            expect(service.status().registeredMakers).toContain('laya-local');
            const served = await service.decide('pick-lane', {}, { maker: 'laya-local' });
            expect(served).toMatchObject({
                value: 'slow',
                source: 'default',
                reason: 'no-backend',
                maker: 'laya-local',
            });
            // A missing model file, not an unresolved module: the ONNX peer is optional, so on an
            // install without it (`--no-optional`) the same slot names the peer instead.
            expect(served.error?.message ?? '').toMatch(/rl_agent_config\.json|onnxruntime-node/);
        });
    });
});

describe('DecisionService — fallback cause (task 1262 R3)', () => {
    // AC3: a hub fallback that came from a caught failure names the error class and message,
    // with every configured secret redacted before it reaches the event or the row.
    test('AC3: a fallback carries its cause with the configured secret redacted', async () => {
        const secret = 'secret-value-12345';
        await withEnv({ SPUR_TEST_TOKEN: secret }, async () => {
            const root = await newRoot();
            roots.push(root);
            await writeCatalog(root, 'cause.yaml', CATALOG);
            const service = await getDecisionService(null as never, root, join(root, 'shared'));
            const spy = spyOn(DecisionHub.prototype, 'decide').mockResolvedValue({
                id: 'pick-lane',
                type: 'choice',
                value: 'slow',
                confidence: null,
                source: 'default',
                reason: 'error',
                maker: 'typesafe',
                durationMs: 3,
                error: { name: 'LayaWorkerError', message: `worker spawn failed with ${secret}` },
            } as never);
            const failures: Record<string, unknown>[] = [];
            const bus = new EventBus<Record<string, (event: unknown) => void>>();
            bus.on('decision.failure', (event) => failures.push(event as Record<string, unknown>));
            let written: CreateDecisionLogInput | undefined;
            const sink = {
                dao: {
                    insert: async (row: CreateDecisionLogInput) => {
                        written = row;
                    },
                },
                secrets: [secret],
                mode: 'full' as const,
            };
            let served: unknown;
            try {
                served = await service.decide(
                    'pick-lane',
                    {},
                    {
                        bus: bus as never,
                        decisionLog: { sink: sink as never },
                        context: { caller: 'cli' },
                    },
                );
            } finally {
                spy.mockRestore();
            }
            expect(served).toMatchObject({ value: 'slow', source: 'default', reason: 'error' });
            expect(failures).toHaveLength(1);
            expect(failures[0]?.error).toBe('LayaWorkerError: worker spawn failed with [REDACTED]');
            expect(JSON.stringify(failures[0])).not.toContain(secret);
            // The row's error column carries the same cause (the sink redacts the raw text).
            await Promise.resolve();
            expect(written?.error).toContain('LayaWorkerError');
            expect(written?.error).toContain('[REDACTED]');
            expect(written?.error).not.toContain(secret);
        });
    });
});

describe('DecisionService — executor caller attribution (task 1264 R5)', () => {
    // AC5: a rescue is a decision like any other, so its events and its log row must name the
    // executor caller and the run they belong to — that attribution is what makes
    // `spur decision status --reliability` and the promotion query usable.
    test('AC5: caller executor and the run id ride the events and the decision_logs row', async () => {
        const root = await newRoot();
        roots.push(root);
        await writeCatalog(root, 'executor.yaml', CATALOG);
        const service = await getDecisionService(null as never, root, join(root, 'shared'));
        const spy = spyOn(DecisionHub.prototype, 'decide').mockResolvedValue({
            id: 'pick-lane',
            type: 'choice',
            value: 'slow',
            confidence: 0.9,
            source: 'model',
            reason: 'accepted',
            maker: 'typesafe',
            durationMs: 4,
        } as never);
        const events: Record<string, unknown>[] = [];
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        bus.on('decision.end', (event) => events.push(event as Record<string, unknown>));
        let written: CreateDecisionLogInput | undefined;
        const sink = {
            dao: {
                insert: async (row: CreateDecisionLogInput) => {
                    written = row;
                },
            },
            secrets: [],
            mode: 'full' as const,
        };
        try {
            await service.decide(
                'pick-lane',
                { instructions: 'credits depleted' },
                {
                    bus: bus as never,
                    decisionLog: { sink: sink as never },
                    context: { caller: 'executor', correlation: { runId: 'run-1264' } },
                },
            );
        } finally {
            spy.mockRestore();
        }
        expect(events[0]).toMatchObject({ caller: 'executor', correlation: { runId: 'run-1264' } });
        await Promise.resolve();
        expect(written).toMatchObject({ caller: 'executor', run_id: 'run-1264', decision_id: 'pick-lane' });
    });
});

describe('DecisionService — served model reaches the decision_logs row (P12 1467 R2/R4)', () => {
    // The builder and DAO are unit-tested alone; this pins the seam between them: the hub result's
    // `servedModel` must survive `decide` → `invocation.end` → `buildDecisionLogRow`, and only for an
    // accepted answer — a fallback that still names a model must store NULL.
    const decideWith = async (result: Record<string, unknown>): Promise<CreateDecisionLogInput | undefined> => {
        const root = await newRoot();
        roots.push(root);
        await writeCatalog(root, 'served.yaml', CATALOG);
        const service = await getDecisionService(null as never, root, join(root, 'shared'));
        const spy = spyOn(DecisionHub.prototype, 'decide').mockResolvedValue(result as never);
        let written: CreateDecisionLogInput | undefined;
        const sink = {
            dao: {
                insert: async (row: CreateDecisionLogInput) => {
                    written = row;
                },
            },
            secrets: [],
            mode: 'full' as const,
        };
        try {
            await service.decide('pick-lane', {}, { decisionLog: { sink: sink as never }, context: { caller: 'cli' } });
        } finally {
            spy.mockRestore();
        }
        await Promise.resolve();
        return written;
    };
    const base = { id: 'pick-lane', type: 'choice', maker: 'typesafe', durationMs: 2 };

    test('an accepted typesafe result stores its served model', async () => {
        const row = await decideWith({
            ...base,
            value: 'fast',
            confidence: 0.95,
            source: 'model',
            reason: 'accepted',
            servedModel: 'jev-1.14.0',
        });
        expect(row?.served_model).toBe('jev-1.14.0');
    });

    test('a fallback stores NULL even when the result names a model', async () => {
        const row = await decideWith({
            ...base,
            value: 'slow',
            confidence: 0.4,
            source: 'default',
            reason: 'low-confidence',
            servedModel: 'jev-1.14.0',
        });
        expect(row?.served_model).toBeNull();
    });
});
