import { describe, expect, test } from 'bun:test';
import { createCliContext } from '../../src/context';
import { buildProgram } from '../../src/index';
import type { CommandOutput } from '../../src/output';

interface CommandNode {
    name(): string;
    commands?: CommandNode[];
}

/** Walk the commander tree and collect every command path. */
function commandPaths(root: CommandNode, prefix: string[] = []): string[] {
    const out: string[] = [];
    for (const sub of root.commands ?? []) {
        const path = [...prefix, sub.name()];
        out.push(path.join(' '));
        out.push(...commandPaths(sub, path));
    }
    return out;
}

describe('status command surface (1626 R7)', () => {
    test('no new status subcommand is registered', () => {
        const output: CommandOutput = { write: () => {}, error: () => {} };
        const program = buildProgram(createCliContext({ output }), output);
        const statusPaths = commandPaths(program as unknown as CommandNode)
            .filter((path) => path.split(' ').includes('status'))
            .sort();
        expect(statusPaths).toEqual(['agent status', 'decision status', 'self status']);
    });
});
