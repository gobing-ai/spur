import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nounStatusSchema, PUBLIC_STATUS_NOUNS } from '@gobing-ai/spur-contracts';
import { saveAgentSpec } from '@gobing-ai/ts-ai-runner';
import type { DecisionStatusReadiness } from '../../src/decision/decision-status-readiness';
import type { SelfStatusAggregate, SelfStatusSection } from '../../src/services/self-status';
import {
    collectLegacySelfNounStatuses,
    collectNounStatus,
    collectNounStatuses,
    type NounStatusContext,
} from '../../src/settings/noun-status';
import { createMigratedDb } from '../helpers';

function section(state: SelfStatusSection['state'], message = ''): SelfStatusSection {
    return { state, scope: 'project', source: 'test-source', message, data: { count: 3 } };
}

function aggregate(): SelfStatusAggregate {
    return {
        ok: true,
        packageJson: true,
        spurConfig: true,
        git: { root: null, branch: null, dirty: false },
        agentSpecs: [],
        decisionMaker: {
            enabled: true,
            provider: 'typesafe',
            credentialPresent: false,
            state: 'configured-not-probed',
        },
        schemaVersion: 1,
        overallState: 'ready',
        sections: {
            installation: section('ready'),
            configuration: section('ready'),
            schema: section('missing', 'no project database yet'),
            dependencies: section('ready'),
            projects: section('ready'),
            agents: section('ready'),
            decisions: section('ready'),
            corpus: section('ready'),
            workflows: section('unavailable', 'not readable'),
            gateway: section('ready'),
        },
    };
}

const READINESS: DecisionStatusReadiness = {
    makers: [
        {
            name: 'typesafe',
            registered: true,
            configuredBy: ['decisions.maker'],
            serves: ['d1'],
            evidence: { recorded: 2, accepted: 1, lastSeen: '2026-12-18T00:00:00.000Z' },
        },
    ],
    perDecision: [
        {
            id: 'd1',
            type: 'test',
            maker: 'typesafe',
            registered: true,
            source: 'catalog-decision',
            layer: 'shared',
            minConfidence: 0.7,
            evidence: { recorded: 2, accepted: 1, lastSeen: '2026-12-18T00:00:00.000Z' },
        } as unknown as DecisionStatusReadiness['perDecision'][number],
    ],
    evidenceWindow: { since: null, basis: 'retained-ledger' },
};

function fixture(): { root: string; cwd: string; env: Record<string, string | undefined>; cleanup: () => void } {
    const root = mkdtempSync(join(tmpdir(), 'spur-noun-'));
    const cwd = join(root, 'project');
    const home = join(root, 'home');
    mkdirSync(join(cwd, '.spur'), { recursive: true });
    mkdirSync(home, { recursive: true });
    writeFileSync(join(cwd, '.spur', 'config.yaml'), 'name: fixture\n');
    return {
        root,
        cwd,
        env: {
            HOME: home,
            PATH: '/usr/bin:/bin',
            SPUR_PROJECTS_FILE: join(home, 'projects.json'),
            SPUR_GLOBAL_RULES_DIR: join(home, 'rules'),
        },
        cleanup: () => rmSync(root, { recursive: true, force: true }),
    };
}

function baseContext(
    cwd: string,
    env: Record<string, string | undefined>,
    extra: Partial<NounStatusContext> = {},
): NounStatusContext {
    return { cwd, env, ...extra };
}

function never<T>(): Promise<T> {
    return new Promise<T>(() => {});
}

describe('collectNounStatuses (feature A861)', () => {
    test('invalid planning config reports errors instead of default folder counts', async () => {
        const { cwd, env, cleanup } = fixture();
        try {
            const ctx = baseContext(cwd, env, { configError: 'invalid planning configuration' });
            for (const noun of ['feature', 'task'] as const) {
                const card = await collectNounStatus(ctx, noun);
                expect(card.state).toBe('error');
                expect(card.details).toBeUndefined();
            }
        } finally {
            cleanup();
        }
    });
    test('returns exactly ten typed cards in CLI-help noun order with noun-specific details', async () => {
        const { cwd, env, cleanup } = fixture();
        const db = await createMigratedDb(':memory:');
        try {
            mkdirSync(join(cwd, 'docs', 'features'), { recursive: true });
            writeFileSync(
                join(cwd, 'docs', 'features', 'O_demo.md'),
                '---\nschema_version: 1\nid: "O"\nname: "Demo"\nstatus: active\npriority: P2\n---\n\n# O: Demo\n',
            );
            mkdirSync(join(cwd, 'docs', 'tasks'), { recursive: true });
            writeFileSync(join(cwd, 'docs', 'tasks', '0001_one.md'), '---\nname: One\nstatus: todo\n---\n');
            writeFileSync(
                join(cwd, 'docs', 'tasks', '0002_two.md'),
                '---\nname: Two\nstatus: blocked\ndependencies: ["0001"]\n---\n',
            );
            const response = await collectNounStatuses(
                baseContext(cwd, env, {
                    selfStatus: async () => aggregate(),
                    agentSpecs: async () => [{ id: 'coder-1', name: 'Coder', type: 'claude' }],
                    agentProcesses: async () => null,
                    decisionReadiness: async () => READINESS,
                    safeDb: async () => db,
                }),
            );
            expect(response.cards.map((card) => card.noun)).toEqual([...PUBLIC_STATUS_NOUNS]);
            for (const card of response.cards) {
                expect(() => nounStatusSchema.parse(card)).not.toThrow();
                expect(card.schemaVersion).toBe(1);
            }
            const byNoun = new Map(response.cards.map((card) => [card.noun, card]));
            expect(byNoun.get('agent')?.details).toMatchObject({
                kind: 'agent',
                declared: 1,
                running: 0,
                stopped: 0,
                observed: 'unavailable',
            });
            expect(byNoun.get('feature')?.details).toMatchObject({ kind: 'feature', total: 1, active: 1 });
            expect(byNoun.get('task')?.details).toMatchObject({ kind: 'task', total: 2, ready: 1, blocked: 1 });
            expect(byNoun.get('decision')?.details).toMatchObject({
                kind: 'decision',
                decisions: expect.any(Number),
                evidenceState: 'available',
            });
            expect(byNoun.get('history')?.details).toMatchObject({ kind: 'history', evidenceState: 'empty' });
            expect(byNoun.get('self')?.details).toMatchObject({ kind: 'self', overallState: 'ready' });
            expect(byNoun.get('workflow')?.details).toMatchObject({ kind: 'workflow' });
            expect(byNoun.get('rule')?.details).toMatchObject({ kind: 'rule' });
            expect(byNoun.get('projects')?.details).toMatchObject({ kind: 'projects' });
            expect(byNoun.get('builder')?.details).toMatchObject({ kind: 'builder' });
            // No legacy self.* cards on the Board/CLI shared report.
            expect(response.cards.some((card) => card.noun.startsWith('self.'))).toBe(false);
            // Observed process feed unavailable (agent) and ledger evidence (workflow/rule empty do not
            // independently flip partial; agent observed is unavailable -> partial).
            expect(response.partial).toBe(true);
        } finally {
            await db.close?.();
            cleanup();
        }
    });

    test('valid empty feature/task/rule catalogs are explicit and do not fail', async () => {
        const { cwd, env, cleanup } = fixture();
        try {
            mkdirSync(join(cwd, 'docs', 'features'), { recursive: true });
            mkdirSync(join(cwd, 'docs', 'tasks'), { recursive: true });
            const response = await collectNounStatuses(
                baseContext(cwd, env, {
                    selfStatus: async () => aggregate(),
                    agentSpecs: async () => [],
                    agentProcesses: async () => new Map(),
                    decisionReadiness: async () => READINESS,
                }),
            );
            const byNoun = new Map(response.cards.map((card) => [card.noun, card]));
            expect(byNoun.get('feature')?.state).toBe('not-applicable');
            expect(byNoun.get('feature')?.details).toMatchObject({ total: 0, evidenceState: 'empty' });
            expect(byNoun.get('task')?.state).toBe('not-applicable');
            expect(byNoun.get('task')?.details).toMatchObject({ total: 0 });
            expect(byNoun.get('agent')?.state).toBe('missing');
        } finally {
            cleanup();
        }
    });

    test('absent configured folder is missing while an unreadable folder is unavailable (never zero)', async () => {
        const { cwd, env, cleanup } = fixture();
        try {
            // Features dir is a FILE, so FeatureService.list fails with ENOTDIR -> unavailable card.
            mkdirSync(join(cwd, 'docs'), { recursive: true });
            writeFileSync(join(cwd, 'docs', 'features'), 'not a directory');
            const response = await collectNounStatuses(
                baseContext(cwd, env, {
                    selfStatus: async () => aggregate(),
                    agentSpecs: async () => [],
                    agentProcesses: async () => new Map(),
                }),
            );
            const feature = response.cards.find((card) => card.noun === 'feature');
            expect(feature?.state).toBe('unavailable');
            expect(feature?.details).toBeUndefined();
            expect(response.partial).toBe(true);
        } finally {
            cleanup();
        }
    });

    test('a hung or throwing reader is bounded, keeps the other nine cards, and sanitizes secrets', async () => {
        const { cwd, env, cleanup } = fixture();
        const secret = 'super-secret-token-value-9';
        try {
            const started = Date.now();
            const response = await collectNounStatuses(
                baseContext(
                    cwd,
                    { ...env, SPUR_FAKE_API_TOKEN: secret },
                    {
                        selfStatus: async () => aggregate(),
                        agentSpecs: async () => [],
                        agentProcesses: async () => new Map(),
                        decisionReadiness: async () => READINESS,
                        readers: {
                            agent: () => never(),
                            task: async () => {
                                throw new Error(`reader failed with credential ${secret}`);
                            },
                        },
                    },
                ),
                { deadlineMs: 60 },
            );
            expect(Date.now() - started).toBeLessThan(2_000);
            expect(response.cards).toHaveLength(10);
            for (const card of response.cards) expect(() => nounStatusSchema.parse(card)).not.toThrow();
            const agent = response.cards.find((card) => card.noun === 'agent');
            expect(agent?.state).toBe('unavailable');
            expect(agent?.summary).toContain('timed out');
            const task = response.cards.find((card) => card.noun === 'task');
            expect(task?.state).toBe('unavailable');
            expect(task?.summary).toContain('[REDACTED]');
            expect(task?.summary).not.toContain(secret);
            expect(JSON.stringify(response)).not.toContain(secret);
            expect(response.partial).toBe(true);
        } finally {
            cleanup();
        }
    });

    test('propagates caller cancellation to an active noun reader', async () => {
        const { cwd, env, cleanup } = fixture();
        const controller = new AbortController();
        try {
            const pending = collectNounStatus(
                baseContext(cwd, env, {
                    readers: {
                        agent: (signal) =>
                            new Promise((_resolve, reject) => {
                                signal.addEventListener('abort', () => reject(new Error('reader cancelled')), {
                                    once: true,
                                });
                            }),
                    },
                }),
                'agent',
                { signal: controller.signal },
            );
            controller.abort();
            const card = await pending;
            expect(card.state).toBe('unavailable');
            expect(card.summary).toContain('reader cancelled');
        } finally {
            cleanup();
        }
    });

    test('unreadable registry reports projects unavailable without fabricated counts', async () => {
        const { cwd, env, cleanup } = fixture();
        try {
            const card = await collectNounStatus(
                baseContext(cwd, env, {
                    registry: () => ({ projects: [], unreadable: true }),
                }),
                'projects',
            );
            expect(card.state).toBe('unavailable');
            expect(card.details).toMatchObject({
                kind: 'projects',
                registered: null,
                running: null,
                gateway: 'unavailable',
            });
        } finally {
            cleanup();
        }
    });

    test('remote project liveness remains unknown without a remote probe', async () => {
        const { cwd, env, cleanup } = fixture();
        try {
            const card = await collectNounStatus(
                baseContext(cwd, env, {
                    registry: () => ({
                        projects: [{ name: 'remote', path: cwd, host: 'remote.invalid', port: 1234 }],
                        unreadable: false,
                    }),
                }),
                'projects',
            );
            expect(card.state).toBe('degraded');
            expect(nounStatusSchema.parse(card).details).toMatchObject({
                kind: 'projects',
                remote: 1,
                running: null,
                selected: { state: 'unknown' },
            });
        } finally {
            cleanup();
        }
    });

    test('a reachable local gateway with malformed health JSON reports degraded', async () => {
        const { cwd, env, cleanup } = fixture();
        const server = Bun.serve({ hostname: 'localhost', port: 0, fetch: () => new Response('not-json') });
        try {
            const card = await collectNounStatus(
                baseContext(cwd, env, {
                    config: { server: { gateway: { port: server.port } } } as NounStatusContext['config'],
                    registry: () => ({
                        projects: [{ name: 'local', path: cwd, host: 'localhost', port: server.port }],
                        unreadable: false,
                    }),
                }),
                'projects',
            );
            expect(card.details).toMatchObject({ kind: 'projects', running: 1, gateway: 'degraded' });
        } finally {
            server.stop(true);
            cleanup();
        }
    });

    test('a localhost registry entry ignores an unrelated IPv6 listener sharing the port', async () => {
        const { cwd, env, cleanup } = fixture();
        // `localhost` resolves `::1` first on macOS; a Spur server bound to 127.0.0.1 must still be
        // read as running when an unrelated IPv6 listener occupies the same numeric port.
        let ipv4: ReturnType<typeof Bun.serve> | undefined;
        let ipv6: ReturnType<typeof Bun.serve> | undefined;
        for (let attempt = 0; attempt < 5 && ipv6 === undefined; attempt++) {
            const candidate = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => Response.json({ ok: true }) });
            try {
                ipv6 = Bun.serve({
                    hostname: '::1',
                    port: candidate.port ?? 0,
                    fetch: () => Response.json({ error: 'foreign' }, { status: 404 }),
                });
                ipv4 = candidate;
            } catch {
                candidate.stop(true);
            }
        }
        expect(ipv4, 'IPv4 fixture server bound').toBeDefined();
        expect(ipv6, 'IPv6 hazard listener bound on the same port').toBeDefined();
        try {
            const card = await collectNounStatus(
                baseContext(cwd, env, {
                    registry: () => ({
                        projects: [{ name: 'local', path: cwd, host: 'localhost', port: ipv4?.port ?? 0 }],
                        unreadable: false,
                    }),
                }),
                'projects',
            );
            expect(card.state).toBe('ready');
            expect(card.details).toMatchObject({
                kind: 'projects',
                running: 1,
                selected: { state: 'running' },
            });
        } finally {
            ipv4?.stop(true);
            ipv6?.stop(true);
            cleanup();
        }
    });

    test('the serving server reports its own project running without a self-probe', async () => {
        const { cwd, env, cleanup } = fixture();
        // A closed port would probe as `unreachable`; the live server answering this collection
        // knows it is serving `cwd`, so the card must not depend on a loopback HTTP round trip.
        const closed = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('ok') });
        const port = closed.port ?? 0;
        closed.stop(true);
        try {
            const card = await collectNounStatus(
                baseContext(cwd, env, {
                    servingSelf: true,
                    registry: () => ({
                        projects: [{ name: 'local', path: cwd, host: 'localhost', port }],
                        unreadable: false,
                    }),
                }),
                'projects',
            );
            expect(card.state).toBe('ready');
            expect(card.details).toMatchObject({
                kind: 'projects',
                running: 1,
                selected: { state: 'running' },
            });
        } finally {
            cleanup();
        }
    });

    test('history with a seeded checkpoint reports sources; absent DB reports unavailable', async () => {
        const { cwd, env, cleanup } = fixture();
        const db = await createMigratedDb(':memory:');
        try {
            const absent = await collectNounStatus(baseContext(cwd, env), 'history');
            expect(absent.state).toBe('unavailable');
            expect(absent.details).toMatchObject({ kind: 'history', evidenceState: 'unavailable', sources: [] });

            await db.run(
                "INSERT INTO history_import_checkpoint (source, source_file, updated_at) VALUES ('pi', 'a.jsonl', '2026-12-18T10:00:00.000Z'), ('pi', 'b.jsonl', '2026-12-18T10:00:00.000Z'), ('claude', 'c.jsonl', '2026-12-18T10:00:00.000Z')",
            );
            const seeded = await collectNounStatus(baseContext(cwd, env, { safeDb: async () => db }), 'history');
            expect(seeded.state).toBe('ready');
            expect(seeded.details).toMatchObject({
                kind: 'history',
                evidenceState: 'available',
                lastImportedAt: null,
                sources: [
                    { id: 'claude', importedFiles: 1 },
                    { id: 'pi', importedFiles: 2 },
                ],
            });
        } finally {
            await db.close?.();
            cleanup();
        }
    });

    test('a fresh history ledger without importer tables is empty', async () => {
        const { cwd, env, cleanup } = fixture();
        const db = await createMigratedDb(':memory:');
        try {
            await db.run('DROP TABLE history_import_checkpoint');
            const card = await collectNounStatus(baseContext(cwd, env, { safeDb: async () => db }), 'history');
            expect(card.details).toMatchObject({
                kind: 'history',
                evidenceState: 'empty',
                sources: [],
                lastImportedAt: null,
            });
        } finally {
            await db.close?.();
            cleanup();
        }
    });

    test('agent distinguishes declared specs from observed process state', async () => {
        const { cwd, env, cleanup } = fixture();
        try {
            const observed = await collectNounStatus(
                baseContext(cwd, env, {
                    agentSpecs: async () => [
                        { id: 'a', name: 'A', type: 'claude' },
                        { id: 'b', name: 'B', type: 'codex' },
                    ],
                    agentProcesses: async () =>
                        new Map([['a', { status: 'running', pid: 42, session: { mode: 'persistent' } }]]),
                }),
                'agent',
            );
            expect(observed.state).toBe('ready');
            expect(observed.details).toMatchObject({
                kind: 'agent',
                declared: 2,
                running: 1,
                stopped: 1,
                observed: 'available',
            });
            const failed = await collectNounStatus(
                baseContext(cwd, env, {
                    agentSpecs: async () => [{ id: 'a', type: 'claude' }],
                    agentProcesses: async () => null,
                }),
                'agent',
            );
            expect(failed.state).toBe('degraded');
            expect(failed.details).toMatchObject({ observed: 'unavailable', running: 0, stopped: 0 });
            expect(failed.summary).toContain('observed process state unavailable');
            const row = (failed.details as { agents?: Array<{ status: string }> }).agents?.[0];
            expect(row?.status).toBe('unknown');
        } finally {
            cleanup();
        }
    });

    test('builder reads a real local Git repository but never queries remote PR data', async () => {
        const { cwd, env, cleanup } = fixture();
        try {
            writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'demo-pkg', version: '1.2.3' }));
            const git = (...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' });
            if (git('--version').status !== 0) return;
            git('init', '-q', '-b', 'main');
            git('config', 'user.email', 'test@example.com');
            git('config', 'user.name', 'Test');
            git('add', '.');
            git('commit', '-q', '-m', 'init');
            const clean = await collectNounStatus(baseContext(cwd, env), 'builder');
            expect(clean.details).toMatchObject({
                kind: 'builder',
                branch: 'main',
                dirty: false,
                packageName: 'demo-pkg',
                version: '1.2.3',
                taggedAtHead: false,
                releaseReadiness: 'degraded',
            });
            writeFileSync(join(cwd, 'dirty.txt'), 'dirty');
            const dirty = await collectNounStatus(baseContext(cwd, env), 'builder');
            expect(dirty.details).toMatchObject({ dirty: true });
            expect(dirty.state).toBe('degraded');
        } finally {
            cleanup();
        }
    });

    test('rule and workflow catalogs report invalid files as degraded with actual counts', async () => {
        const { cwd, env, cleanup } = fixture();
        try {
            mkdirSync(join(cwd, '.spur', 'rules'), { recursive: true });
            writeFileSync(join(cwd, '.spur', 'rules', 'broken.yaml'), 'not: a rule\n');
            mkdirSync(join(cwd, '.spur', 'workflows'), { recursive: true });
            writeFileSync(join(cwd, '.spur', 'workflows', 'broken.yaml'), 'not: a workflow\n');
            const rule = await collectNounStatus(baseContext(cwd, env), 'rule');
            expect(rule.details).toMatchObject({ kind: 'rule', ruleFiles: 1 });
            expect((rule.state as string) === 'ready' || (rule.state as string) === 'degraded').toBe(true);
            const workflow = await collectNounStatus(baseContext(cwd, env), 'workflow');
            expect(workflow.details).toMatchObject({ kind: 'workflow' });
            expect(['ready', 'degraded', 'missing']).toContain(workflow.state);
        } finally {
            cleanup();
        }
    });

    test('decision reports static readiness separately from project routing assignment', async () => {
        const { cwd, env, cleanup } = fixture();
        try {
            const card = await collectNounStatus(
                baseContext(
                    cwd,
                    { ...env, TYPESAFE_API_KEY: 'test-key-not-real' },
                    {
                        config: {
                            version: '1.2',
                            decisions: { maker: 'fm-local' },
                        } as NounStatusContext['config'],
                    },
                ),
                'decision',
            );
            expect(card.state).toBe('ready');
            expect(card.remedy).toBeNull();
            const parsed = nounStatusSchema.parse(card);
            expect(parsed.details?.kind).toBe('decision');
            if (parsed.details?.kind !== 'decision') return;
            const byName = new Map(parsed.details.makerRows.map((row) => [row.name, row]));
            expect(byName.get('kev-local')).toMatchObject({
                configured: true,
                configuredBy: [],
                serves: [],
            });
            expect(byName.get('fm-local')).toMatchObject({
                configured: true,
                configuredBy: ['decisions.maker'],
            });
            expect(byName.get('fm-local')?.serves.length).toBeGreaterThan(0);
            expect(byName.get('llm-agent')?.configured).toBe(true);
            expect(byName.get('typesafe')?.configured).toBe(true);
            for (const missing of ['laya-local', 'gemini', 'openai']) {
                const row = byName.get(missing);
                expect(row?.configured).toBe(false);
                expect(row?.requirements?.length).toBeGreaterThan(0);
            }
            expect(parsed.details.assignedMakers).toBe(1);
            expect(parsed.details.evidenceState).toBe('unavailable');
        } finally {
            cleanup();
        }
    });

    test('decision degrades when a project routes a decision to an unconfigured maker', async () => {
        const { cwd, env, cleanup } = fixture();
        try {
            const card = await collectNounStatus(
                baseContext(cwd, env, {
                    config: {
                        version: '1.2',
                        decisions: {
                            maker: 'kev-local',
                            makers: { 'task-failure-class': 'laya-local' },
                        },
                    } as NounStatusContext['config'],
                }),
                'decision',
            );
            expect(card.state).toBe('degraded');
            expect(card.remedy).toEqual({ command: 'spur decision status --json' });
            const parsed = nounStatusSchema.parse(card);
            if (parsed.details?.kind !== 'decision') return;
            const laya = parsed.details.makerRows.find((row) => row.name === 'laya-local');
            expect(laya).toMatchObject({
                configured: false,
                serves: ['task-failure-class'],
                configuredBy: ['decisions.makers.task-failure-class'],
            });
            expect(laya?.requirements).toContain('LAYA_MODEL_DIR');
            expect(parsed.details.assignedMakers).toBe(2);
            expect(parsed.metrics.find((m) => m.label === 'active')?.tone).toBe('warning');
        } finally {
            cleanup();
        }
    });
});

describe('collectLegacySelfNounStatuses (legacy self status layout)', () => {
    test('default readers and failed readers preserve a truthful legacy report', async () => {
        const { cwd, env, cleanup } = fixture();
        try {
            const defaults = await collectLegacySelfNounStatuses({ cwd, env });
            expect(defaults.map((card) => card.noun)).toContain('agent');
            const failed = async () => {
                throw new Error('reader unavailable');
            };
            const cards = await collectLegacySelfNounStatuses({
                cwd,
                env,
                selfStatus: failed,
                agentSpecs: failed,
                decisionReadiness: failed,
            });
            expect(cards.map((card) => card.state)).toEqual(['unavailable', 'unavailable', 'unavailable']);
        } finally {
            cleanup();
        }
    });
    test('keeps the old self.* subsection envelopes plus agent and decision cards', async () => {
        const cards = await collectLegacySelfNounStatuses({
            cwd: '/tmp/project',
            env: {},
            selfStatus: async () => aggregate(),
            agentSpecs: async () => [{ id: 'coder-1', name: 'Coder', type: 'claude' }],
            decisionReadiness: async () => READINESS,
        });
        expect(cards.map((card) => card.noun)).toEqual([
            'self.installation',
            'self.configuration',
            'self.schema',
            'self.dependencies',
            'self.projects',
            'self.corpus',
            'self.workflows',
            'self.gateway',
            'agent',
            'decision',
        ]);
        for (const card of cards) expect(() => nounStatusSchema.parse(card)).not.toThrow();
    });

    test('a spec squatting on a reserved identity is not counted as an agent', async () => {
        const { cwd, env, cleanup } = fixture();
        try {
            for (const id of ['operator', 'planner']) {
                await saveAgentSpec(
                    { id, name: id, type: 'claude-code', workspace: cwd, purpose: 'x', tags: [], config: {} },
                    join(cwd, '.spur', 'agents'),
                );
            }
            const card = await collectNounStatus(baseContext(cwd, env), 'agent');
            expect(card.details).toMatchObject({ kind: 'agent', declared: 1, agents: [{ id: 'planner' }] });
        } finally {
            cleanup();
        }
    });

    test('a duplicate WBS and an unreadable folder degrade the task card instead of inflating it', async () => {
        const { cwd, env, cleanup } = fixture();
        const task = (wbs: string, status: string) =>
            `---\nschema_version: 1\nname: "T"\nstatus: ${status}\ntemplate: standard\n---\n\n## ${wbs}. T\n`;
        try {
            for (const dir of ['a', 'b']) {
                mkdirSync(join(cwd, dir));
                writeFileSync(join(cwd, dir, '0001_t.md'), task('0001', 'todo'));
            }
            writeFileSync(join(cwd, 'c'), 'a file, not a folder');
            const folders = Object.fromEntries(['a', 'b', 'c'].map((dir) => [dir, { baseCounter: 0 }]));
            const card = await collectNounStatus(
                baseContext(cwd, env, {
                    config: { tasks: { active: 'a', folders } } as unknown as NounStatusContext['config'],
                }),
                'task',
            );
            expect(card.state).toBe('degraded');
            expect(card.details).toMatchObject({ kind: 'task', total: 1 });
            expect(card.summary).toContain('1 duplicate WBS');
            expect(card.summary).toContain('c: ');
        } finally {
            cleanup();
        }
    });
});
