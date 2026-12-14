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

    // A372 1595 (consent row (d)): the two verbs workflow YAMLs and plugin prose actually call are
    // visible now; the transport-side verbs are not — `workflow commit-guard-*` and `persist-*` are
    // served by the boot-free early dispatch (`workflow-transport-argv.ts:15`), so unhiding them
    // would advertise a path that never reaches commander.
    test('A372 1595: task record and task verdict are visible; the rest of the hot plumbing stays hidden', () => {
        const output = { write: () => {}, error: () => {} };
        const program = buildProgram(createCliContext({ output }), output);
        const rows = commandSurface(program);
        const hidden = (noun: string, verb: string) => rows.find((r) => r.noun === noun && r.verb === verb)?.hidden;

        expect(hidden('task', 'record')).toBe(false);
        expect(hidden('task', 'verdict')).toBe(false);
        for (const verb of ['run-link', 'verifyall-aggregate']) {
            expect(hidden('task', verb), `task ${verb} stays hidden`).toBe(true);
        }
        for (const verb of [
            'commit-guard-start',
            'commit-guard-stage',
            'commit-guard-check',
            'persist-out',
            'persist-check',
        ]) {
            expect(hidden('workflow', verb), `workflow ${verb} stays hidden`).toBe(true);
        }
    });
});
