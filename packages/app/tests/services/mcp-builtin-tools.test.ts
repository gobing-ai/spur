import { describe, expect, test } from 'bun:test';
import { MCP_BUILTIN_TOOL_NAMES, MCP_BUILTIN_TOOL_VERBS } from '../../src/services/mcp-builtin-tools';

// The app-layer copy of the built-in names, read by `workflow validate` (task 1381 R4).
// Parity with the server's advertised descriptors is asserted server-side, which owns them.
describe('MCP_BUILTIN_TOOL_NAMES', () => {
    test('every built-in name is in the sp namespace (or the reserved bot namespace) and unique', () => {
        // The count is not asserted here: the descriptors own it, and the server-side parity test
        // compares this list against them.
        for (const name of MCP_BUILTIN_TOOL_NAMES) {
            expect(name.startsWith('sp_') || name.startsWith('bot_')).toBe(true);
        }
        expect(new Set(MCP_BUILTIN_TOOL_NAMES).size).toBe(MCP_BUILTIN_TOOL_NAMES.length);
    });

    test('MCP_BUILTIN_TOOL_VERBS keys equal MCP_BUILTIN_TOOL_NAMES and values are <noun> <verb> or null (A37 1518 R1)', () => {
        expect(Object.keys(MCP_BUILTIN_TOOL_VERBS).sort()).toEqual([...MCP_BUILTIN_TOOL_NAMES].sort());
        for (const [tool, verb] of Object.entries(MCP_BUILTIN_TOOL_VERBS)) {
            if (verb !== null) {
                expect(verb, `${tool} verb mapping`).toMatch(/^[a-z-]+ [a-z-]+$/);
            }
        }
    });
});
