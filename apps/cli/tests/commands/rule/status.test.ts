import { describe, expect, test } from 'bun:test';
import { Command } from '@commander-js/extra-typings';
import { registerRuleStatusCommand } from '../../../src/commands/rule/status';
import type { CliContext } from '../../../src/context';

describe('spur rule status', () => {
    test('registers the boot-free status leaf with the shared JSON flags', () => {
        const rule = new Command('rule');
        registerRuleStatusCommand(rule, {} as CliContext);
        const status = rule.commands.find((command) => command.name() === 'status');
        expect(status).toBeDefined();
        const flags = status?.options.map((option) => option.long) ?? [];
        expect(flags).toEqual(expect.arrayContaining(['--json', '--json-envelope']));
    });
});
