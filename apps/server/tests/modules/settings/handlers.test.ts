import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { generalResponseSchema } from '@gobing-ai/spur-contracts';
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
