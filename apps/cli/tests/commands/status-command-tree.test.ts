import { describe, expect, test } from 'bun:test';
import { PUBLIC_STATUS_NOUNS } from '@gobing-ai/spur-contracts';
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

describe('status command surface (feature A861 R1)', () => {
    test('exactly the ten public nouns own a status leaf', () => {
        const output: CommandOutput = { write: () => {}, error: () => {} };
        const program = buildProgram(createCliContext({ output }), output);
        const statusPaths = commandPaths(program as unknown as CommandNode)
            .filter((path) => path.split(' ').includes('status'))
            .sort();
        expect(statusPaths).toEqual([
            'agent status',
            'builder status',
            'decision status',
            'feature status',
            'history status',
            'projects status',
            'rule status',
            'self status',
            'task status',
            'workflow status',
        ]);
        const publicLeaves = statusPaths.map((path) => path.split(' ')[0]);
        expect(publicLeaves).toEqual([...PUBLIC_STATUS_NOUNS].sort());
    });
});
