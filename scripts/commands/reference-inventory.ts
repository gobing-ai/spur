import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { MCP_BUILTIN_TOOL_NAMES, MCP_BUILTIN_TOOL_VERBS } from '@gobing-ai/spur-app';
import { type CommandSurfaceRow, commandSurface } from '../../apps/cli/src/command-surface';
import { createCliContext } from '../../apps/cli/src/context';
import { buildProgram } from '../../apps/cli/src/index';

export const REFERENCES_DIR = join(import.meta.dir, '..', '..', 'plugins', 'sp', 'skills', 'spur-cli', 'references');

const START_MARKER_RE = /^<!--\s*generated:inventory:([^\s]+)\s*-->$/gm;

function oneLine(text: string): string {
    return text.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim() || '—';
}

export function captureLiveSurface(): CommandSurfaceRow[] {
    const out = { write: () => {}, error: () => {} };
    const program = buildProgram(createCliContext({ output: out }), out);
    return commandSurface(program);
}

function captureVerbArgs(): Map<string, string> {
    const out = { write: () => {}, error: () => {} };
    const program = buildProgram(createCliContext({ output: out }), out);
    const map = new Map<string, string>();
    for (const nounCmd of program.commands) {
        const noun = nounCmd.name();
        if (noun === 'help') continue;
        for (const verbCmd of nounCmd.commands) {
            if (verbCmd.name() === 'help') continue;
            const args = verbCmd.registeredArguments.map((arg) => {
                const name = arg.name();
                const suffix = arg.variadic ? '…' : '';
                return arg.required ? `<${name}${suffix}>` : `[${name}${suffix}]`;
            });
            if (args.length > 0) map.set(`${noun} ${verbCmd.name()}`, args.join(' '));
        }
    }
    return map;
}

export function renderMcpToolsRegion(
    surface: readonly CommandSurfaceRow[],
    toolVerbs: Readonly<Record<string, string | null>> = MCP_BUILTIN_TOOL_VERBS,
    verbArgs: ReadonlyMap<string, string> = captureVerbArgs(),
): string {
    const byKey = new Map(surface.map((row) => [`${row.noun} ${row.verb}`.trim(), row]));
    const lines = ['| Tool | CLI verb | Summary |', '| --- | --- | --- |'];
    for (const [tool, target] of Object.entries(toolVerbs)) {
        if (target === null) {
            lines.push(`| \`${tool}\` | — | MCP-only (no CLI verb equivalent) |`);
            continue;
        }
        const row = byKey.get(target);
        if (row === undefined) {
            throw new Error(`MCP_BUILTIN_TOOL_VERBS.${tool} targets unknown CLI verb "${target}"`);
        }
        const args = verbArgs.get(target);
        const cmd = args ? `spur ${target} ${args}` : `spur ${target}`;
        lines.push(`| \`${tool}\` | \`${cmd}\` | ${oneLine(row.summary)} |`);
    }
    return lines.join('\n');
}

export function renderNounInventoryRegion(
    noun: string,
    surface: readonly CommandSurfaceRow[],
    toolVerbs: Readonly<Record<string, string | null>> = MCP_BUILTIN_TOOL_VERBS,
): string {
    const rows = surface.filter((row) => row.noun === noun).sort((a, b) => a.verb.localeCompare(b.verb));
    if (rows.length === 0) {
        throw new Error(`reference-inventory: unknown noun "${noun}"`);
    }
    const verbArgs = captureVerbArgs();
    const lines = ['| Verb | Purpose | Key flags |', '| --- | --- | --- |'];
    for (const row of rows) {
        const label = row.verb === '' ? noun : row.verb;
        const prefix = row.hidden ? '*Plumbing (hidden).* ' : '';
        const flags = row.flags.length > 0 ? row.flags.map((f) => `\`${f}\``).join(' ') : '—';
        const target = `${noun} ${row.verb}`.trim();
        const tools = Object.keys(toolVerbs).filter((tool) => toolVerbs[tool] === target);
        const fallback = [target, verbArgs.get(target), row.flags.includes('--json') ? '--json' : undefined]
            .filter(Boolean)
            .join(' ');
        const purpose = tools.length
            ? `${tools.map((tool) => `\`${tool}\``).join(', ')} (MCP) — CLI fallback: \`spur ${fallback}\``
            : oneLine(row.summary);
        lines.push(`| \`${label}\` | ${prefix}${purpose} | ${flags} |`);
    }
    return lines.join('\n');
}

export function renderRegion(
    regionId: string,
    surface: readonly CommandSurfaceRow[],
    toolVerbs: Readonly<Record<string, string | null>> = MCP_BUILTIN_TOOL_VERBS,
): string {
    if (regionId === 'mcp-tools') return renderMcpToolsRegion(surface, toolVerbs);
    if (regionId.startsWith('noun:'))
        return renderNounInventoryRegion(regionId.slice('noun:'.length), surface, toolVerbs);
    throw new Error(`reference-inventory: unknown region id "${regionId}"`);
}

export function processReferenceFile(
    filePath: string,
    content: string,
    surface: readonly CommandSurfaceRow[],
    toolVerbs: Readonly<Record<string, string | null>> = MCP_BUILTIN_TOOL_VERBS,
): { updated: string; driftedRegions: string[]; regionCount: number } {
    const driftedRegions: string[] = [];
    let regionCount = 0;
    let cursor = 0;
    let out = '';

    for (const match of content.matchAll(START_MARKER_RE)) {
        const regionId = match[1] ?? '';
        const startIdx = match.index ?? 0;
        const startEnd = startIdx + match[0].length;
        const endMarker = `<!-- /generated:inventory:${regionId} -->`;
        const endIdx = content.indexOf(endMarker, startEnd);
        if (endIdx === -1) {
            throw new Error(`${filePath}: missing end marker "${endMarker}" for region "${regionId}"`);
        }
        regionCount += 1;
        const rendered = renderRegion(regionId, surface, toolVerbs);
        const existingBody = content
            .slice(startEnd, endIdx)
            .replace(/^\r?\n/, '')
            .replace(/\r?\n$/, '');
        if (existingBody !== rendered) {
            driftedRegions.push(regionId);
        }
        out += content.slice(cursor, startEnd);
        out += `\n${rendered}\n`;
        cursor = endIdx;
    }

    out += content.slice(cursor);
    return { updated: out, driftedRegions, regionCount };
}

export function runReferenceInventory(options: {
    check?: boolean;
    referencesDir?: string;
    surface?: readonly CommandSurfaceRow[];
    toolVerbs?: Readonly<Record<string, string | null>>;
}): number {
    const dir = options.referencesDir ?? REFERENCES_DIR;
    const surface = options.surface ?? captureLiveSurface();
    const toolVerbs = options.toolVerbs ?? MCP_BUILTIN_TOOL_VERBS;

    // Compare names, not counts: a renamed key keeps the count and would slip past a length check.
    const mapKeys = Object.keys(toolVerbs).sort().join(',');
    if (mapKeys !== [...MCP_BUILTIN_TOOL_NAMES].sort().join(',')) {
        throw new Error('MCP_BUILTIN_TOOL_VERBS keys do not match MCP_BUILTIN_TOOL_NAMES');
    }

    const files = readdirSync(dir)
        .filter((f) => f.endsWith('.md'))
        .sort()
        .map((f) => join(dir, f));

    let totalRegions = 0;
    const failures: string[] = [];

    for (const filePath of files) {
        const original = readFileSync(filePath, 'utf8');
        const { updated, driftedRegions, regionCount } = processReferenceFile(filePath, original, surface, toolVerbs);
        totalRegions += regionCount;
        if (options.check) {
            for (const regionId of driftedRegions) {
                failures.push(`${relative(process.cwd(), filePath)} [${regionId}]`);
            }
        } else if (updated !== original) {
            writeFileSync(filePath, updated, 'utf8');
        }
    }

    if (options.check) {
        if (failures.length > 0) {
            for (const f of failures) console.error(`reference-inventory --check: drift in ${f}`);
            return 1;
        }
        console.log(
            `reference-inventory --check PASS (${totalRegions} generated region(s) across ${files.length} file(s))`,
        );
        return 0;
    }

    console.log(`reference-inventory: updated ${totalRegions} generated region(s) across ${files.length} file(s)`);
    return 0;
}

if (import.meta.main) {
    const check = process.argv.includes('--check');
    process.exit(runReferenceInventory({ check }));
}
