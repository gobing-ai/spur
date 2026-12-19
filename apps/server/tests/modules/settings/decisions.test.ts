import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SystemEventDao } from '@gobing-ai/spur-domain';
import type { ServerContext } from '../../../src/context';
import { createSettingsHandlers } from '../../../src/modules/settings';
import { generateOpenApiSpec } from '../../../src/openapi';

/** Read a procedure's raw handler for direct invocation (pattern: settings handlers.test). */
function rawHandler(handlers: ReturnType<typeof createSettingsHandlers>, key: 'decisions' | 'decisionReliability') {
    return (
        handlers[key] as unknown as {
            '~orpc': { handler: (arg: unknown) => Promise<unknown> };
        }
    )['~orpc'].handler;
}

describe('settings decision endpoints', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'spur-decisions-cwd-'));
    mkdirSync(join(cwd, '.spur', 'decisions'), { recursive: true });
    writeFileSync(
        join(cwd, '.spur', 'decisions', 'project-choice.yaml'),
        [
            'version: 1',
            'decisions:',
            '    pick-one:',
            '        type: choice',
            '        description: Which answer wins?',
            '        fallback: beta',
            '        criteria:',
            '            alpha: first option',
            '            beta: second option',
            '',
        ].join('\n'),
    );

    afterAll(() => {
        rmSync(cwd, { recursive: true, force: true });
    });

    test('/openapi.json lists the decisions and reliability paths', async () => {
        const spec = await generateOpenApiSpec();
        const paths = Object.keys(spec.paths ?? {});
        expect(paths).toContain('/project/settings/decisions');
        expect(paths).toContain('/project/settings/decisions/{id}/reliability');
    });

    test('decisions handler lists the project catalog file with its decisions', async () => {
        const ctx = {
            cwd,
            reloadAgentConfig: async () => null,
        } as unknown as ServerContext;
        const result = (await rawHandler(createSettingsHandlers(ctx), 'decisions')({})) as {
            files: Array<{ file: string; layer: string; decisions: Array<{ id: string }> }>;
            loadErrors: unknown[];
            duplicateIds: unknown[];
        };
        const projectFile = result.files.find((file) => file.file === 'project-choice.yaml');
        expect(projectFile?.layer).toBe('project');
        expect(projectFile?.decisions.map((decision) => decision.id)).toContain('pick-one');
        expect(result.loadErrors).toEqual([]);
        expect(result.duplicateIds).toEqual([]);
    });

    test('empty ledger reports samples: 0 for a known or unknown decision', async () => {
        const emptyDao = {
            decisionSummary: async () => [],
            decisionOutcomePairs: async () => [],
        } as unknown as SystemEventDao;
        const ctx = {
            cwd,
            reloadAgentConfig: async () => null,
            systemEventDao: async () => emptyDao,
        } as unknown as ServerContext;
        const handler = rawHandler(createSettingsHandlers(ctx), 'decisionReliability');
        expect(await handler({ input: { id: 'pick-one' } })).toEqual({ samples: 0 });
        expect(await handler({ input: { id: 'does-not-exist' } })).toEqual({ samples: 0 });
    });
});
