/**
 * G85 task 1684 — the operation catalog, the derived SpurOp registry and catalog-rendered callers.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    checkOperationSurface,
    findOperation,
    OPERATION_CATALOG,
    renderOperationCommand,
} from '../../src/services/operation-catalog';
import { SPUR_OP_REGISTRY, validateAcceptGlobs } from '../../src/services/spur-op';
import { TASK_ACTION_NAMES, taskActionCommand } from '../../src/services/task-service';

describe('1684 — the catalog is one closed list', () => {
    test('every row has an id, kind, effect, schemas and surfaces', () => {
        expect(OPERATION_CATALOG.map((row) => row.id)).toEqual([
            'task.run',
            'task.refine',
            'task.verify',
            'task.review',
            'task.publish',
            'feature.refine',
            'stage.run',
            'task.transition',
            'feature.transition',
        ]);
        for (const row of OPERATION_CATALOG) {
            expect(row.kind === 'agent-work' || row.kind === 'direct').toBe(true);
            expect(['read', 'corpus', 'code', 'external']).toContain(row.effect);
            expect(row.input).toBeDefined();
            expect(row.result).toBeDefined();
            expect(row.surfaces.length).toBeGreaterThan(0);
        }
    });

    test('findOperation resolves by id and nothing else', () => {
        expect(findOperation('task.run')?.kind).toBe('agent-work');
        expect(findOperation('task.transition')?.kind).toBe('direct');
        expect(findOperation('task.deploy')).toBeUndefined();
    });

    test('task.transition is direct, corpus, and exposed on cli, rest and mcp only', () => {
        const row = findOperation('task.transition');
        if (row === undefined) throw new Error('task.transition missing');
        expect(row.kind).toBe('direct');
        expect(row.effect).toBe('corpus');
        expect(row.surfaces).toEqual(['cli', 'rest', 'mcp']);
    });

    test('an unlisted surface is refused with op.surface-denied', () => {
        const row = findOperation('task.transition');
        if (row === undefined) throw new Error('task.transition missing');
        const refused = checkOperationSurface(row, 'a2a');
        expect(refused).not.toBeNull();
        expect(refused?.code).toBe('op.surface-denied');
        expect(refused?.reason).toContain('task.transition');
        expect(checkOperationSurface(row, 'rest')).toBeNull();
    });
});

describe('1684 — rendering comes from the row', () => {
    test('verify and review render with --auto and --tasks for every caller', () => {
        expect(renderOperationCommand('task.verify', '1234')).toBe('/sp:dev-verify 1234 --auto');
        expect(renderOperationCommand('task.review', '1234')).toBe('/sp:dev-review --tasks 1234 --auto');
    });

    test('declared flags render in declaration order and undeclared ones are ignored', () => {
        expect(renderOperationCommand('task.refine', '1234', { flags: { depth: 'ready' } })).toBe(
            '/sp:dev-refine 1234 --auto --depth ready',
        );
        expect(renderOperationCommand('feature.refine', 'G85', { flags: { depth: 'ready' } })).toBe(
            '/sp:dev-refine --all --feature G85 --auto --depth ready',
        );
        expect(renderOperationCommand('task.run', '1234', { flags: { continue: true } })).toBe(
            '/sp:dev-run 1234 --auto --continue',
        );
        expect(renderOperationCommand('task.run', '1234', { flags: { continue: false } })).toBe(
            '/sp:dev-run 1234 --auto',
        );
    });

    test('rendering an unknown or direct operation throws', () => {
        expect(() => renderOperationCommand('task.deploy', '1234')).toThrow('unregistered operation');
        expect(() => renderOperationCommand('task.transition', '1234')).toThrow('unregistered operation');
    });
});

describe('1684 — the SpurOp registry is the agent-work slice', () => {
    test('direct rows never reach the registry, accepts globs or the Agent Card', () => {
        expect(SPUR_OP_REGISTRY.some((row) => row.type === 'task' && row.action === 'transition')).toBe(false);
        expect(SPUR_OP_REGISTRY.every((row) => row.action !== 'transition')).toBe(true);
        expect(validateAcceptGlobs(['task.transition'])).toContain('task.transition');
        expect(validateAcceptGlobs(['task.*'])).toBeNull();
    });

    test('internal rows are the ones without the a2a surface', () => {
        const internal = SPUR_OP_REGISTRY.filter((row) => row.internal === true).map(
            (row) => `${row.type}.${row.action}`,
        );
        expect(internal).toEqual(['stage.run']);
    });
});

describe('1684 — Board actions render from the catalog or the two uncatalogued rows', () => {
    test('the closed action list keeps all six names after the map shrinks', () => {
        expect([...TASK_ACTION_NAMES].sort()).toEqual(['decompose', 'evaluate', 'plan', 'refine', 'run', 'verify']);
    });

    test('catalogued Board actions render from the catalog; plan and decompose stay uncatalogued', () => {
        expect(taskActionCommand('run', '0400')).toBe(renderOperationCommand('task.run', '0400'));
        expect(taskActionCommand('refine', '0400')).toBe(renderOperationCommand('task.refine', '0400'));
        expect(taskActionCommand('verify', '0400')).toBe(renderOperationCommand('task.verify', '0400'));
        expect(taskActionCommand('evaluate', '0400')).toBe(renderOperationCommand('task.review', '0400'));
        expect(taskActionCommand('plan', '0400')).toBe('/sp:dev-plan 0400 --auto');
        expect(taskActionCommand('decompose', '0400')).toBe(
            '/sp:dev-plan "Decompose task 0400 into implementation subtasks" --auto',
        );
    });
});

describe('1684 — the web retry string still matches the catalog row it duplicates', () => {
    test('taskRetryCommand text equals the task.run rendering', () => {
        const webSource = readFileSync(
            resolve(import.meta.dir, '../../../../apps/web/src/modules/observability/run-recovery.ts'),
            'utf8',
        );
        const match = webSource.match(/return `(\/sp:dev-run[^`]*)`;/);
        if (match?.[1] === undefined) throw new Error('web retry template not found in run-recovery.ts');
        const rendered = match[1].replace(/\$\{wbs\}/g, '1234');
        expect(rendered).toBe(renderOperationCommand('task.run', '1234'));
    });
});
