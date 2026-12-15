import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MCP_BUILTIN_TOOL_NAMES, MCP_BUILTIN_TOOL_VERBS } from '@gobing-ai/spur-app';
import { captureLiveSurface, processReferenceFile, runReferenceInventory } from './reference-inventory';

let logSpy: ReturnType<typeof spyOn> | undefined;
let errSpy: ReturnType<typeof spyOn> | undefined;

beforeEach(() => {
    logSpy = spyOn(console, 'log').mockImplementation(() => {});
    errSpy = spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    logSpy?.mockRestore();
    errSpy?.mockRestore();
});

describe('A37 1518 — reference-inventory generator & tool-to-verb map', () => {
    test('R1: every non-null MCP_BUILTIN_TOOL_VERBS entry resolves in commandSurface()', () => {
        const surface = captureLiveSurface();
        const keys = new Set(surface.map((r) => `${r.noun} ${r.verb}`.trim()));
        expect(Object.keys(MCP_BUILTIN_TOOL_VERBS).sort()).toEqual([...MCP_BUILTIN_TOOL_NAMES].sort());
        for (const [tool, verb] of Object.entries(MCP_BUILTIN_TOOL_VERBS)) {
            if (verb !== null) {
                expect(keys.has(verb), `${tool} -> ${verb} must exist in commandSurface`).toBe(true);
            }
        }
    });

    test('R1/AC1: a map verb naming an unregistered verb, or a renamed map key, fails --check naming the tool', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ref-inv-map-'));
        try {
            writeFileSync(
                join(dir, 'mcp-tools.md'),
                '<!-- generated:inventory:mcp-tools -->\n<!-- /generated:inventory:mcp-tools -->\n',
                'utf8',
            );
            const surface = captureLiveSurface();
            const [first, ...rest] = Object.keys(MCP_BUILTIN_TOOL_VERBS);
            const bogus = { ...MCP_BUILTIN_TOOL_VERBS, [first as string]: 'task no-such-verb' };
            expect(() => runReferenceInventory({ check: true, referencesDir: dir, surface, toolVerbs: bogus })).toThrow(
                new RegExp(`${first}.*unknown CLI verb "task no-such-verb"`),
            );
            const renamed = Object.fromEntries([['sp_renamed_tool', null], ...rest.map((k) => [k, null])]);
            expect(() =>
                runReferenceInventory({ check: true, referencesDir: dir, surface, toolVerbs: renamed }),
            ).toThrow(/keys do not match/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('R2/R3: idempotence, hand-edit detection, and missing end-marker failure', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ref-inv-'));
        try {
            const mdPath = join(dir, 'agent.md');
            const initial = [
                '# Header (hand-owned)',
                '',
                '<!-- generated:inventory:noun:agent -->',
                'stale content',
                '<!-- /generated:inventory:noun:agent -->',
                '',
                'Footer (hand-owned)',
                '',
            ].join('\n');
            writeFileSync(mdPath, initial, 'utf8');
            const surface = captureLiveSurface();

            // --check fails on stale region
            expect(runReferenceInventory({ check: true, referencesDir: dir, surface })).toBe(1);

            // write updates only the region, preserving outer prose byte-identically
            expect(runReferenceInventory({ check: false, referencesDir: dir, surface })).toBe(0);
            const afterFirst = readFileSync(mdPath, 'utf8');
            expect(afterFirst).toContain('# Header (hand-owned)');
            expect(afterFirst).toContain('Footer (hand-owned)');
            expect(afterFirst).toContain('*Plumbing (hidden).*');
            expect(afterFirst).toContain('`sp_agent_status` (MCP) — CLI fallback: `spur agent status --json`');
            expect(afterFirst).toContain('| `run` | Execute a prompt or slash command via a coding agent.');

            // --check passes after write, and second write is idempotent
            expect(runReferenceInventory({ check: true, referencesDir: dir, surface })).toBe(0);
            expect(runReferenceInventory({ check: false, referencesDir: dir, surface })).toBe(0);
            expect(readFileSync(mdPath, 'utf8')).toBe(afterFirst);

            // hand-editing inside the generated region causes --check to fail
            writeFileSync(mdPath, afterFirst.replace('| `run` |', '| `run` | HAND-EDIT '), 'utf8');
            expect(runReferenceInventory({ check: true, referencesDir: dir, surface })).toBe(1);

            // missing end marker throws
            expect(() =>
                processReferenceFile(mdPath, '<!-- generated:inventory:noun:agent -->\nno end', surface),
            ).toThrow(/missing end marker/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
