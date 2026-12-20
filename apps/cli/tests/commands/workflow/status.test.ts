import { describe, expect, test } from 'bun:test';
import { Command } from '@commander-js/extra-typings';
import { registerWorkflowStatusCommand } from '../../../src/commands/workflow/status';
import type { CliContext } from '../../../src/context';

describe('spur workflow status', () => {
    test('registers the boot-free status leaf with the shared JSON flags', () => {
        const noun = new Command('workflow');
        registerWorkflowStatusCommand(noun, {} as CliContext);
        const status = noun.commands.find((command) => command.name() === 'status');
        expect(status).toBeDefined();
        const flags = status?.options.map((option) => option.long) ?? [];
        expect(flags).toEqual(expect.arrayContaining(['--json', '--json-envelope']));
    });
});
