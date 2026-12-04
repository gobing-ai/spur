import { describe, expect, test } from 'bun:test';
import { commandSurface } from '../src/command-surface';
import { createCliContext } from '../src/context';
import { buildProgram } from '../src/index';

describe('A37 1516 R1 — commandSurface snapshot', () => {
    test('captures visible and hidden nouns/verbs with flags without a project DB', () => {
        const output = { write: () => {}, error: () => {} };
        const program = buildProgram(createCliContext({ output }), output);
        const rows = commandSurface(program);

        const mcpRows = rows.filter((row) => row.noun === 'mcp');
        expect(mcpRows.length).toBeGreaterThan(0);
        expect(mcpRows.every((row) => row.hidden)).toBe(true);

        const loopRow = rows.find((r) => r.noun === 'agent' && r.verb === 'loop');
        expect(loopRow).toBeDefined();
        expect(loopRow?.hidden).toBe(true);
        for (const retired of ['join', 'leave', 'wait', 'report']) {
            expect(rows.find((r) => r.noun === 'agent' && r.verb === retired)).toBeUndefined();
        }

        const taskCreate = rows.find((r) => r.noun === 'task' && r.verb === 'create');
        expect(taskCreate).toBeDefined();
        expect(taskCreate?.hidden).toBe(false);
        expect(taskCreate?.flags).toContain('--json');
    });
});
