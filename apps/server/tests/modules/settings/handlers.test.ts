import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { statusProjectId } from '@gobing-ai/spur-app';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { generalResponseSchema, nounStatusSchema, PUBLIC_STATUS_NOUNS } from '@gobing-ai/spur-contracts';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { createApp } from '../../../src/bootstrap';
import type { ServerContext } from '../../../src/context';
import { createSettingsHandlers } from '../../../src/modules/settings';
import { generateOpenApiSpec } from '../../../src/openapi';

/** Read a procedure's raw handler for direct invocation (pattern: search handlers.test). */
function rawHandler(
    handlers: ReturnType<typeof createSettingsHandlers>,
    key: keyof ReturnType<typeof createSettingsHandlers>,
) {
    return (
        handlers[key] as unknown as {
            '~orpc': { handler: (arg: unknown) => Promise<unknown> };
        }
    )['~orpc'].handler;
}

describe('settings handlers', () => {
    const home = mkdtempSync(join(tmpdir(), 'spur-settings-home-'));
    const cwd = mkdtempSync(join(tmpdir(), 'spur-settings-cwd-'));
    const previousHome = getEnvVar('HOME');

    afterAll(() => {
        if (previousHome === undefined) removeEnvVar('HOME');
        else setEnvVar('HOME', previousHome);
        rmSync(home, { recursive: true, force: true });
        rmSync(cwd, { recursive: true, force: true });
    });

    test('/openapi.json lists the effective config and status paths', async () => {
        const spec = await generateOpenApiSpec();
        const paths = Object.keys(spec.paths ?? {});
        expect(paths).toContain('/project/settings/config/effective');
        expect(paths).toContain('/project/settings/status');
    });

    test('no context returns an empty row set and an empty status card list', async () => {
        const result = await rawHandler(createSettingsHandlers(), 'effectiveConfig')({});
        expect(result).toEqual({ rows: [] });
        const status = (await rawHandler(createSettingsHandlers(), 'status')({})) as unknown;
        expect(status).toMatchObject({ cards: [], partial: false });
    });

    test('all five handlers answer with a project context', async () => {
        const ctx = {
            cwd,
            reloadAgentConfig: async () => null,
            fleet: () => ({ listAgentSpecs: async () => [{ id: 'probe', type: 'claude' }] }),
            systemEventDao: async () => ({
                decisionSummary: async () => [],
                decisionOutcomePairs: async () => [],
            }),
        } as unknown as ServerContext;
        const handlers = createSettingsHandlers(ctx);
        const general = generalResponseSchema.parse(await rawHandler(handlers, 'general')({}));
        expect(general.runtime.map((field) => field.label)).toEqual([
            'Spur version',
            'Install mode',
            'Runtime',
            'Backend started',
            'Database target',
        ]);
        expect(general.paths).toContainEqual({ label: 'Project root', path: cwd, scope: 'project', exists: true });
        expect(general.paths?.find((field) => field.label === 'Project database')?.scope).toBe('project');
        expect(general.envVars.length).toBeGreaterThan(0);
        // Second call reuses the process-wide dependency probe cache.
        const cached = generalResponseSchema.parse(await rawHandler(handlers, 'general')({}));
        expect(cached.runtime.map((field) => field.label)).toEqual(general.runtime.map((field) => field.label));
        expect(cached.dependencies).toEqual(general.dependencies);
        const status = (await rawHandler(handlers, 'status')({})) as { cards: unknown[] };
        expect(status.cards.length).toBeGreaterThan(0);
        const decisions = (await rawHandler(handlers, 'decisions')({})) as { files: unknown[] };
        expect(decisions.files.length).toBeGreaterThan(0);
        const reliability = await rawHandler(handlers, 'decisionReliability')({ input: { id: 'missing' } });
        expect(reliability).toEqual({ samples: 0 });
        const effective = (await rawHandler(handlers, 'effectiveConfig')({})) as { rows: unknown[] };
        expect(effective.rows.length).toBeGreaterThan(0);

        // A failing config reload degrades to null instead of failing the handlers.
        const rejecting = createSettingsHandlers({
            cwd,
            reloadAgentConfig: async () => {
                throw new Error('config unreadable');
            },
        } as unknown as ServerContext);
        expect(((await rawHandler(rejecting, 'status')({})) as { cards: unknown[] }).cards.length).toBeGreaterThan(0);
        expect(((await rawHandler(rejecting, 'decisions')({})) as { files: unknown[] }).files.length).toBeGreaterThan(
            0,
        );
        expect(await rawHandler(rejecting, 'decisionReliability')({ input: { id: 'missing' } })).toEqual({
            samples: 0,
        });
    });

    test('general reports the server database target including explicit overrides and in-memory', async () => {
        const explicitTarget = join(cwd, '.spur', 'server.db');
        const explicit = createSettingsHandlers({
            cwd,
            reloadAgentConfig: async () => null,
            databaseTarget: explicitTarget,
        } as unknown as ServerContext);
        const explicitGeneral = (await rawHandler(explicit, 'general')({})) as {
            runtime: Array<{ label: string; value: string }>;
            paths?: Array<{ label: string; path: string }>;
        };
        expect(explicitGeneral.runtime.find((field) => field.label === 'Database target')?.value).toBe(explicitTarget);
        expect(explicitGeneral.paths?.find((row) => row.label === 'Project database')?.path).toBe(explicitTarget);

        const memory = createSettingsHandlers({
            cwd,
            reloadAgentConfig: async () => null,
            databaseTarget: ':memory:',
        } as unknown as ServerContext);
        const memoryGeneral = (await rawHandler(memory, 'general')({})) as {
            runtime: Array<{ label: string; value: string }>;
            paths?: Array<{ label: string; path: string }>;
        };
        expect(memoryGeneral.runtime.find((field) => field.label === 'Database target')?.value).toBe('in-memory');
        expect(memoryGeneral.paths?.some((row) => row.label === 'Project database')).toBe(false);
    });

    test('general hides a credential selected by env under a registered non-secret-looking variable name', async () => {
        const secret = 'selected-credential-value-9';
        const previousNamespace = getEnvVar('SPUR_MCP_NAMESPACE');
        const previousAuthEnv = getEnvVar('SPUR_A2A_AUTH_ENV');
        setEnvVar('SPUR_MCP_NAMESPACE', secret);
        setEnvVar('SPUR_A2A_AUTH_ENV', 'SPUR_MCP_NAMESPACE');
        try {
            const handlers = createSettingsHandlers({
                cwd,
                reloadAgentConfig: async () => null,
            } as unknown as ServerContext);
            const general = (await rawHandler(handlers, 'general')({})) as {
                envVars: Array<{ name: string; secret: boolean; value: string | null; length: number | null }>;
            };
            expect(general.envVars.find((row) => row.name === 'SPUR_MCP_NAMESPACE')).toMatchObject({
                secret: true,
                value: null,
                length: secret.length,
            });
            expect(general.envVars.find((row) => row.name === 'SPUR_A2A_AUTH_ENV')).toMatchObject({
                secret: false,
                value: 'SPUR_MCP_NAMESPACE',
            });
            expect(JSON.stringify(general)).not.toContain(secret);
        } finally {
            if (previousNamespace === undefined) removeEnvVar('SPUR_MCP_NAMESPACE');
            else setEnvVar('SPUR_MCP_NAMESPACE', previousNamespace);
            if (previousAuthEnv === undefined) removeEnvVar('SPUR_A2A_AUTH_ENV');
            else setEnvVar('SPUR_A2A_AUTH_ENV', previousAuthEnv);
        }
    });

    test('serves effective values for the project directory over /api', async () => {
        setEnvVar('HOME', home);
        mkdirSync(join(cwd, '.spur'), { recursive: true });
        writeFileSync(join(cwd, '.spur', 'config.yaml'), 'name: settings-cwd\n');
        const app = createApp(undefined, { ctx: { cwd } as ServerContext });

        const response = await app.request('/api/project/settings/config/effective');
        expect(response.status).toBe(200);
        const body = (await response.json()) as { rows: Array<{ key: string; value: string; layer: string }> };
        const row = body.rows.find((entry) => entry.key === 'name');
        expect(row).toEqual({ key: 'name', value: 'settings-cwd', layer: 'project' });
    });
});

describe('settings status cards (feature A861)', () => {
    const freshProject = () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-settings-status-'));
        const project = join(root, 'project');
        const home = join(root, 'home');
        mkdirSync(join(project, '.spur'), { recursive: true });
        mkdirSync(home, { recursive: true });
        writeFileSync(join(project, '.spur', 'config.yaml'), 'name: status-fixture\n');
        return {
            root,
            project,
            home,
            env: {
                HOME: home,
                SPUR_PROJECTS_FILE: join(home, 'projects.json'),
                SPUR_GLOBAL_RULES_DIR: join(home, 'rules'),
            },
        };
    };

    test('returns ten typed cards in CLI-help order with projectId and per-noun details', async () => {
        const fx = freshProject();
        try {
            const handlers = createSettingsHandlers({
                cwd: fx.project,
                fs: createNodeFileSystem(fx.project),
                reloadAgentConfig: async () => null,
                databaseTarget: ':memory:',
                getDb: async () => {
                    throw new Error('no database');
                },
            } as unknown as ServerContext);
            const response = (await rawHandler(handlers, 'status')({})) as {
                cards: Array<{ noun: string; details?: { kind: string } }>;
                generatedAt: string;
                partial: boolean;
                projectId?: string;
            };
            expect(response.cards.map((card) => card.noun)).toEqual([...PUBLIC_STATUS_NOUNS]);
            for (const card of response.cards) {
                expect(() => nounStatusSchema.parse(card)).not.toThrow();
                expect(card.details?.kind).toBe(card.noun);
            }
            expect(response.projectId).toBe(statusProjectId(fx.project));
            expect(typeof response.generatedAt).toBe('string');
            expect(typeof response.partial).toBe('boolean');
        } finally {
            rmSync(fx.root, { recursive: true, force: true });
        }
    });

    test('an existing unreadable database and failed supervisor preserve unavailable evidence', async () => {
        const fx = freshProject();
        const databaseTarget = join(fx.project, 'unreadable.db');
        writeFileSync(databaseTarget, 'invalid sqlite');
        try {
            const handlers = createSettingsHandlers({
                cwd: fx.project,
                fs: createNodeFileSystem(fx.project),
                databaseTarget,
                getDb: async () => {
                    throw new Error('database unavailable');
                },
                fleet: () => ({ listAgentSpecs: async () => [{ id: 'coder', type: 'claude' }] }),
                supervisor: () => ({
                    list: () => {
                        throw new Error('supervisor unavailable');
                    },
                }),
            } as unknown as ServerContext);
            const response = (await rawHandler(handlers, 'status')({})) as {
                cards: Array<{ noun: string; details?: unknown }>;
                partial: boolean;
            };
            expect(response.partial).toBe(true);
            expect(response.cards.find((card) => card.noun === 'agent')?.details).toMatchObject({
                observed: 'unavailable',
            });
            expect(response.cards.find((card) => card.noun === 'history')?.details).toMatchObject({
                evidenceState: 'unavailable',
            });
        } finally {
            rmSync(fx.root, { recursive: true, force: true });
        }
    });

    test('a missing database file is neither opened nor created by the default status read', async () => {
        const fx = freshProject();
        try {
            let opened = 0;
            const target = join(fx.project, '.spur', 'spur.db');
            const handlers = createSettingsHandlers({
                cwd: fx.project,
                fs: createNodeFileSystem(fx.project),
                reloadAgentConfig: async () => null,
                databaseTarget: target,
                getDb: async () => {
                    opened += 1;
                    throw new Error('should not open the database');
                },
            } as unknown as ServerContext);
            const response = (await rawHandler(handlers, 'status')({})) as {
                cards: Array<{ noun: string; state: string; details?: Record<string, unknown> }>;
                partial: boolean;
            };
            expect(opened).toBe(0);
            expect(existsSync(target)).toBe(false);
            expect(response.cards).toHaveLength(10);
            const history = response.cards.find((card) => card.noun === 'history');
            expect(history?.state).toBe('unavailable');
            expect(history?.details).toMatchObject({ kind: 'history', evidenceState: 'unavailable', sources: [] });
            expect(response.partial).toBe(true);
        } finally {
            rmSync(fx.root, { recursive: true, force: true });
        }
    });

    test('an existing in-memory database is read for ledger-backed details', async () => {
        const fx = freshProject();
        const { createMigratedDb } = await import('@gobing-ai/spur-domain');
        const db = await createMigratedDb({ url: ':memory:' });
        try {
            await db.run(
                "INSERT INTO history_import_checkpoint (source, source_file, updated_at) VALUES ('pi', 'one.jsonl', '2026-12-18T00:00:00.000Z'), ('pi', 'two.jsonl', '2026-12-18T00:00:00.000Z')",
            );
            const handlers = createSettingsHandlers({
                cwd: fx.project,
                fs: createNodeFileSystem(fx.project),
                reloadAgentConfig: async () => null,
                databaseTarget: ':memory:',
                getDb: async () => db,
                fleet: () => ({ listAgentSpecs: async () => [{ id: 'coder', type: 'claude' }] }),
                supervisor: () => ({ list: () => [{ agentId: 'coder', status: 'running', pid: 123 }] }),
            } as unknown as ServerContext);
            const response = (await rawHandler(handlers, 'status')({})) as {
                cards: Array<{ noun: string; state: string; details?: Record<string, unknown> }>;
            };
            const history = response.cards.find((card) => card.noun === 'history');
            expect(history?.state).toBe('ready');
            expect(history?.details).toMatchObject({
                kind: 'history',
                evidenceState: 'available',
                sources: [{ id: 'pi', importedFiles: 2 }],
            });
            const decision = response.cards.find((card) => card.noun === 'decision');
            expect(decision?.details).toMatchObject({ kind: 'decision', evidenceState: 'available' });
            expect(response.cards.find((card) => card.noun === 'agent')?.details).toMatchObject({
                observed: 'available',
                running: 1,
            });
        } finally {
            await db.close?.();
            rmSync(fx.root, { recursive: true, force: true });
        }
    });
});
