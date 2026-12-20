import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { collectNounStatuses, statusProjectId } from '@gobing-ai/spur-app';
import { nounStatusSchema, PUBLIC_STATUS_NOUNS } from '@gobing-ai/spur-contracts';
import { createCliContext, createMigratedDbAdapter } from '../../src/context';
import { buildProgram } from '../../src/index';
import { collectCliNounStatus, renderNounStatusHuman } from '../../src/status-runner';
import { runMain } from '../helpers';

const NEW_NOUNS = ['builder', 'feature', 'history', 'projects', 'rule', 'task', 'workflow'] as const;

interface Fixture {
    root: string;
    cwd: string;
    env: Record<string, string | undefined>;
    cleanup: () => void;
}

function makeFixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), 'spur-noun-cli-'));
    const cwd = join(root, 'project');
    const home = join(root, 'home');
    mkdirSync(join(cwd, '.spur'), { recursive: true });
    mkdirSync(home, { recursive: true });
    writeFileSync(
        join(cwd, '.spur', 'config.yaml'),
        [
            'name: fixture',
            'agent:',
            '    executors:',
            '        - name: probe',
            '          agent: claude',
            '          api_key: inline-secret-value-77',
            '',
        ].join('\n'),
    );
    mkdirSync(join(cwd, 'docs', 'features'), { recursive: true });
    writeFileSync(
        join(cwd, 'docs', 'features', 'O_demo.md'),
        '---\nschema_version: 1\nid: "O"\nname: "Demo"\nstatus: active\npriority: P2\n---\n\n# O: Demo\n',
    );
    mkdirSync(join(cwd, 'docs', 'tasks'), { recursive: true });
    writeFileSync(join(cwd, 'docs', 'tasks', '0001_one.md'), '---\nname: One\nstatus: todo\n---\n');
    return {
        root,
        cwd,
        env: {
            HOME: home,
            PATH: [dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
            SPUR_PROJECTS_FILE: join(home, 'projects.json'),
            SPUR_GLOBAL_RULES_DIR: join(home, 'rules'),
            SPUR_FAKE_API_TOKEN: 'env-secret-value-55',
        },
        cleanup: () => rmSync(root, { recursive: true, force: true }),
    };
}

function inventory(dir: string): string[] {
    const out: string[] = [];
    const walk = (path: string, prefix: string): void => {
        for (const entry of readdirSync(path).sort()) {
            const full = join(path, entry);
            const rel = prefix === '' ? entry : `${prefix}/${entry}`;
            const stat = statSync(full);
            if (stat.isDirectory()) {
                out.push(`${rel}/`);
                walk(full, rel);
            } else {
                out.push(`${rel}:${stat.size}`);
            }
        }
    };
    walk(dir, '');
    return out;
}

describe('per-noun status leaves (feature A861 R1/R6)', () => {
    test('registered backend supplies typed status and a foreign project falls back locally', async () => {
        const fx = makeFixture();
        const db = await createMigratedDbAdapter(fx.cwd, fx.env, ':memory:');
        await db.run(
            "INSERT INTO history_import_checkpoint (source, source_file, updated_at) VALUES ('pi', 'one.jsonl', '2026-12-18T00:00:00.000Z')",
        );
        const response = await collectNounStatuses({
            cwd: fx.cwd,
            env: fx.env,
            safeDb: async () => db,
            agentSpecs: async () => [{ id: 'coder', type: 'claude' }],
            agentProcesses: async () =>
                new Map([['coder', { status: 'running', pid: 123, session: { mode: 'persistent', id: 'session' } }]]),
        });
        let foreign = false;
        const server = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            fetch: (request) => {
                const path = new URL(request.url).pathname;
                if (path === '/api/health') return Response.json({ ok: true });
                if (path === '/api/project/settings/status')
                    return Response.json({ ...response, projectId: foreign ? 'foreign' : statusProjectId(fx.cwd) });
                return new Response('unavailable', { status: 503 });
            },
        });
        try {
            writeFileSync(
                fx.env.SPUR_PROJECTS_FILE ?? '',
                JSON.stringify({
                    schema_version: 1,
                    projects: [{ name: 'fixture', path: fx.cwd, host: 'localhost', port: server.port }],
                }),
            );
            const output = { write: () => {}, error: () => {} };
            const ctx = createCliContext({ cwd: fx.cwd, env: fx.env, output, db });
            for (const card of response.cards) {
                expect(await collectCliNounStatus(ctx, card.noun as (typeof PUBLIC_STATUS_NOUNS)[number])).toEqual(
                    card,
                );
                expect(renderNounStatusHuman(card)).toContain(card.title);
            }
            const decisionIndex = response.cards.findIndex((card) => card.noun === 'decision');
            expect(decisionIndex).toBeGreaterThanOrEqual(0);
            const lastSeen = '2026-12-18T00:00:00.000Z';
            const evidence = { recorded: 4, accepted: 3, lastSeen };
            const liveDecision = nounStatusSchema.parse({
                ...response.cards[decisionIndex],
                state: 'ready',
                details: {
                    kind: 'decision',
                    decisions: 2,
                    makers: 2,
                    configuredMakers: 1,
                    assignedMakers: 1,
                    evidenceState: 'available',
                    evidenceWindow: { since: lastSeen, basis: 'retained-ledger' },
                    makerRows: [
                        {
                            name: 'kev-local',
                            registered: true,
                            configured: true,
                            configuredBy: ['decisions.maker'],
                            requirements: ['live Kev configuration'],
                            serves: ['live-decision', 'unrecorded'],
                            samples: 4,
                            acceptedRate: 0.75,
                            fallbackRate: 0.25,
                            lastSeen,
                        },
                        {
                            name: 'typesafe',
                            registered: true,
                            configured: false,
                            serves: [],
                            samples: null,
                            acceptedRate: null,
                            fallbackRate: null,
                            lastSeen: null,
                        },
                    ],
                    decisionRows: [
                        {
                            id: 'live-decision',
                            type: 'choice',
                            registered: true,
                            ok: true,
                            maker: 'kev-local',
                            makers: ['kev-local', 'typesafe'],
                            source: 'config-default',
                            minConfidence: 0.8,
                            layer: 'project',
                            evidence,
                        },
                        {
                            id: 'unrecorded',
                            type: 'choice',
                            registered: true,
                            ok: true,
                            maker: 'kev-local',
                            source: 'config-default',
                            minConfidence: 0.8,
                            layer: 'project',
                            evidence: null,
                        },
                    ],
                    catalogLayers: { project: 2, registered: 0, shared: 0 },
                },
            });
            response.cards[decisionIndex] = liveDecision;
            const messages: string[] = [];
            const decisionOutput = { write: (message: string) => messages.push(message), error: () => {} };
            const decisionContext = createCliContext({ cwd: fx.cwd, env: fx.env, output: decisionOutput, db });
            await buildProgram(decisionContext, decisionOutput).parseAsync(['decision', 'status', '--json'], {
                from: 'user',
            });
            const decisionStatus = JSON.parse(messages.join('\n'));
            expect(decisionStatus).toMatchObject({
                effectiveDefaultMaker: { name: 'kev-local', source: 'config-default' },
                layers: { project: 2, registered: 0, shared: 0 },
                makers: [
                    { name: 'kev-local', configuredBy: ['decisions.maker'], evidence },
                    { name: 'typesafe', evidence: { recorded: 0, accepted: 0, lastSeen: null } },
                ],
                perDecision: [
                    { id: 'live-decision', maker: 'kev-local', makers: ['kev-local', 'typesafe'], evidence },
                    { id: 'unrecorded', maker: 'kev-local', evidence: { recorded: 0, accepted: 0, lastSeen: null } },
                ],
                evidenceWindow: { since: lastSeen, basis: 'retained-ledger' },
                nounStatus: liveDecision,
            });
            expect(decisionStatus.makerCapabilities).toContainEqual(
                expect.objectContaining({
                    name: 'kev-local',
                    staticConfigured: true,
                    requirements: ['live Kev configuration'],
                }),
            );
            foreign = true;
            const fallback = await collectCliNounStatus(ctx, 'agent');
            expect(fallback.details).toMatchObject({ kind: 'agent', observed: 'unavailable' });
            const history = await collectCliNounStatus(ctx, 'history');
            expect(history.details).toMatchObject({ kind: 'history', evidenceState: 'available' });
            const projects = await collectCliNounStatus(ctx, 'projects');
            expect(renderNounStatusHuman(projects)).toContain('selected fixture');
        } finally {
            server.stop(true);
            await db.close?.();
            fx.cleanup();
        }
    });

    test('status commands report an output transport failure with a nonzero exit', async () => {
        const fx = makeFixture();
        try {
            for (const noun of NEW_NOUNS) {
                let code = 0;
                const errors: string[] = [];
                const output = {
                    write: () => {
                        throw new Error('output closed');
                    },
                    error: (message: string) => errors.push(message),
                };
                const ctx = createCliContext({
                    cwd: fx.cwd,
                    env: fx.env,
                    output,
                    setExitCode: (value) => {
                        code = value;
                    },
                });
                await buildProgram(ctx, output).parseAsync([noun, 'status'], { from: 'user' });
                expect(code).toBe(1);
                expect(errors).toContain('output closed');
            }
        } finally {
            fx.cleanup();
        }
    });
    test('every new noun answers human, raw JSON and envelope output without mutating the workspace or creating a DB', async () => {
        const fx = makeFixture();
        try {
            const before = inventory(fx.root);
            for (const noun of NEW_NOUNS) {
                const human = await runMain([noun, 'status', '--no-logo'], fx.cwd, fx.env);
                expect([0, 1], `${noun} human exit`).toContain(human.code ?? -1);
                expect(human.stdout.length, `${noun} human stdout`).toBeGreaterThan(0);
                expect(human.stdout).toContain(noun === 'projects' ? 'Projects' : noun.charAt(0).toUpperCase());

                const expectedCode = noun === 'history' ? 1 : 0;
                const raw = await runMain([noun, 'status', '--json', '--no-logo'], fx.cwd, fx.env);
                expect(raw.code, `${noun} json exit`).toBe(expectedCode);
                const payload = raw.json as { nounStatus: unknown };
                expect(Object.keys(payload)).toEqual(['nounStatus']);
                const card = nounStatusSchema.parse(payload.nounStatus);
                expect(card.noun).toBe(noun);
                expect(card.details?.kind).toBe(noun);
                expect(card.source.length).toBeGreaterThan(0);

                const enveloped = await runMain(
                    [noun, 'status', '--json', '--json-envelope', '--no-logo'],
                    fx.cwd,
                    fx.env,
                );
                expect(enveloped.code, `${noun} envelope exit`).toBe(expectedCode);
                const env = enveloped.json as { ok: boolean; data: { nounStatus: unknown } };
                expect(env.ok).toBe(true);
                expect(nounStatusSchema.parse(env.data.nounStatus).noun).toBe(noun);
                expect(enveloped.stdout).not.toContain('inline-secret-value-77');
                expect(enveloped.stdout).not.toContain('env-secret-value-55');
            }
            // No mutation of the fixture tree (no DB, no logs) and the registry file stays absent.
            expect(inventory(fx.root)).toEqual(before);
            expect(existsSync(join(fx.cwd, '.spur', 'spur.db'))).toBe(false);
            expect(existsSync(join(fx.root, 'home', 'projects.json'))).toBe(false);
        } finally {
            fx.cleanup();
        }
    });

    test('legacy agent, decision and self status stay read-only without a project database', async () => {
        const fx = makeFixture();
        try {
            const before = inventory(fx.root);
            for (const [noun] of [['agent'], ['decision'], ['self']] as const) {
                const result = await runMain([noun, 'status', '--json', '--no-logo'], fx.cwd, fx.env);
                expect([0, 1], `${noun} exit`).toContain(result.code ?? -1);
                expect(existsSync(join(fx.cwd, '.spur', 'spur.db')), `${noun} created a project database`).toBe(false);
            }
            expect(inventory(fx.root)).toEqual(before);
            expect(existsSync(join(fx.root, 'home', 'projects.json'))).toBe(false);
        } finally {
            fx.cleanup();
        }
    });

    test('offline history reports unavailable truthfully with exit 1 but still emits JSON', async () => {
        const fx = makeFixture();
        try {
            const result = await runMain(['history', 'status', '--json', '--no-logo'], fx.cwd, fx.env);
            expect(result.code).toBe(1);
            const card = nounStatusSchema.parse((result.json as { nounStatus: unknown }).nounStatus);
            expect(card.state).toBe('unavailable');
            expect(card.details).toMatchObject({ kind: 'history', evidenceState: 'unavailable', sources: [] });
        } finally {
            fx.cleanup();
        }
    });

    test('self status keeps the legacy aggregate and nounStatuses while adding one consolidated nounStatus', async () => {
        const fx = makeFixture();
        try {
            const result = await runMain(['self', 'status', '--json', '--no-logo'], fx.cwd, fx.env);
            expect(result.code).toBe(0);
            const json = result.json as {
                schemaVersion: number;
                overallState: string;
                sections: Record<string, unknown>;
                nounStatuses: unknown[];
                nounStatus: unknown;
            };
            expect(json.schemaVersion).toBe(1);
            expect(typeof json.overallState).toBe('string');
            expect(Object.keys(json.sections)).toContain('installation');
            expect(json.nounStatuses.map((card) => (card as { noun: string }).noun)).toContain('self.installation');
            const card = nounStatusSchema.parse(json.nounStatus);
            expect(card.noun).toBe('self');
            expect(card.details?.kind).toBe('self');
            expect(JSON.stringify(json)).not.toContain('inline-secret-value-77');
            expect(existsSync(join(fx.cwd, '.spur', 'spur.db'))).toBe(false);
        } finally {
            fx.cleanup();
        }
    });

    test('status leaves are boot-free and the ten public nouns match the registered tree', async () => {
        const { createCliContext } = await import('../../src/context');
        const { buildProgram } = await import('../../src/index');
        const output = { write: () => {}, error: () => {} };
        const program = buildProgram(createCliContext({ output }), output);
        const statusNouns = program.commands
            .filter((command) => PUBLIC_STATUS_NOUNS.includes(command.name() as (typeof PUBLIC_STATUS_NOUNS)[number]))
            .filter((command) => command.commands.some((sub) => sub.name() === 'status'))
            .map((command) => command.name())
            .sort();
        expect(statusNouns).toEqual([...PUBLIC_STATUS_NOUNS].sort());
    });
});
