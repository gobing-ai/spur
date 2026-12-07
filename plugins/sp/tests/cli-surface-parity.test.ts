/**
 * cli-surface-parity — the focused facade/spine/root parity gate (task 0517, feature I2).
 *
 * Wires the frozen 0512 capture helper and the 0516 scope parsers into three deterministic
 * comparisons against the live source-local CLI (never a bare PATH `spur`):
 *
 *   1. Facade noun routing (Tier A/B plus generated help exclusion) vs root `--help`.
 *   2. Per-noun verb/flag inventories (spur-cli/references/*.md) vs `<noun> --help` and
 *      `<noun> <verb> --help`, for every documented/live verb.
 *   3. Spine Step-routing CLI rows vs captured help, plus the AGENTS.md compact-guide
 *      ownership contract — heading + one-hop `sp:spur-cli` pointer, no duplicated noun
 *      catalog (task 0705 R8; the facade reference is the only noun/verb authority).
 *
 * Every comparison is bidirectional with labels `documented-not-on-CLI` / `on-CLI-not-documented`
 * (both emitted even when one side is empty); the only reasoned live-vs-docs delta is Commander's
 * auto-generated `help` subcommand, excluded via the parsed Tier C table (0516). The sorted
 * failure arrays this suite emits ARE task 0513's authoritative edit list — drift is reported,
 * never corrected here.
 *
 * No snapshots, no crawler, no new dependencies; live captures are cached per command path.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FEATURE_CANONICAL_SECTIONS, UNIVERSAL_SECTIONS } from '@gobing-ai/spur-domain';
import {
    type CliSurfaceCapture,
    type CommandSurfaceRow,
    captureCliSurface,
    captureCommandSurface,
    parseCommanderHelp,
    parseOwnershipMarkers,
    parseSpineRoutes,
    parseTierCExclusions,
} from './helpers/cli-surface';

const REPO_ROOT = join(import.meta.dir, '..', '..', '..');
const SKILLS_DIR = join(import.meta.dir, '..', 'skills');
const FACADE_SKILL = join(SKILLS_DIR, 'spur-cli', 'SKILL.md');
const REFERENCES_DIR = join(SKILLS_DIR, 'spur-cli', 'references');
const SPINE_SKILL = join(SKILLS_DIR, 'spur-dev', 'SKILL.md');
const AGENTS_MD = join(REPO_ROOT, 'AGENTS.md');

/**
 * Purpose-cell prefix a reference uses to declare a verb as plumbing (1335): hidden from
 * `<noun> --help` but registered, documented and still runnable.
 */
const PLUMBING_MARKER = '*Plumbing (hidden).*';

const facadeMd = readFileSync(FACADE_SKILL, 'utf8');
const spineMd = readFileSync(SPINE_SKILL, 'utf8');
const agentsMd = readFileSync(AGENTS_MD, 'utf8');

// Explicit executable recipes only; prose, historical examples and host schemas are not CLI inventories.
// shortcut: mapped recipes use whitespace-separated placeholders; extend tokenization if a mapped value needs quoting.
function recipeFindings(recipe: string): string[] {
    const tokens = recipe.replace(/[[\]]/g, '').split(/\s+/);
    const [, noun = '', verb = ''] = tokens;
    if (!liveCapture().commands.includes(noun)) return [`unknown noun: ${noun}`];
    if (!liveCapture([noun]).commands.includes(verb)) return [`unknown verb: ${noun} ${verb}`];
    const surface = liveCapture([noun, verb]);
    const flags = new Set([...surface.flags, ...liveCapture().flags]);
    const usage = surface.helpText.split('\n').find((line) => line.startsWith('Usage:'));
    if (!usage) throw new Error(`Missing Usage for ${noun} ${verb}`);
    const argumentsInUsage = [...usage.matchAll(/<[^>]+>|\[[^\]]+\]/g)]
        .map(([argument]) => argument)
        .filter((argument) => argument !== '[options]');
    const findings: string[] = [];
    let positional = 0;
    for (let i = 3; i < tokens.length; i++) {
        const token = tokens[i] ?? '';
        if (!token.startsWith('--')) {
            positional++;
            continue;
        }
        const flag = token.split('=')[0] ?? token;
        if (!flags.has(flag)) findings.push(`unknown flag: ${flag}`);
        const option = (surface.helpText.split('\nOptions:\n')[1] ?? '')
            .split('\n')
            .find((line) => new RegExp(`^ {2}.*${flag}(?:[ ,=]|$)`).test(line));
        if (!token.includes('=') && option && /--[a-z-]+[ =]+[<[]/.test(option)) i++;
    }
    const required = argumentsInUsage.filter((argument) => argument.startsWith('<')).length;
    const variadic = argumentsInUsage.some((argument) => argument.includes('...'));
    if (positional < required || (!variadic && positional > argumentsInUsage.length)) {
        findings.push(`positional arguments: ${positional}, expected ${required}..${argumentsInUsage.length}`);
    }
    if (noun === 'feature' && verb === 'update') {
        const section = /--section(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s]+))/.exec(recipe);
        const operand = section?.[1] ?? section?.[2] ?? section?.[3];
        if (
            operand &&
            !operand.startsWith('<') &&
            ![...FEATURE_CANONICAL_SECTIONS, ...UNIVERSAL_SECTIONS].some((sectionName) => sectionName === operand)
        ) {
            findings.push(`not a feature body section: ${operand}`);
        }
    }
    return findings;
}

describe('explicit MCP and wayfinder recipes replace the retired surface crawler', () => {
    test('all MCP map rows use live command paths, flags and positional forms', () => {
        const markdown = readFileSync(join(REFERENCES_DIR, 'mcp-tools.md'), 'utf8');
        const recipes = [...markdown.matchAll(/^\| `sp_[^`]+` \| `(spur [^`]+)`/gm)].map((match) => match[1] ?? '');
        // G82 1551 removed the three `sp_message_*` rows, so the live map is three entries smaller.
        expect(recipes.length).toBeGreaterThanOrEqual(37);
        expect(recipes.flatMap((recipe) => recipeFindings(recipe).map((finding) => ({ recipe, finding })))).toEqual([]);
    });

    test.each([
        'spur task create --title <title>',
        'spur task refine <wbs>',
        'spur decision run <id> --params <json>',
        'spur feature update <id> --priority P1',
        // G82 1551 removed the `spur message` noun; these stay in the rejected-recipe set so a
        // reintroduced recipe fails here instead of teaching a dead verb.
        'spur message send --to <member> --body <body>',
        'spur message inbox <member>',
        'spur message reply <messageId> --body <body>',
        'spur feature update <id> --section tags --from-file <file>',
    ])('rejects the known invalid recipe: %s', (recipe) => {
        expect(recipeFindings(recipe).length).toBeGreaterThan(0);
    });

    test('wayfinder metadata update recipes use fields; genuine body sections remain valid', () => {
        const markdown = readFileSync(join(SKILLS_DIR, 'wayfinder', 'SKILL.md'), 'utf8');
        const recipes = [...markdown.matchAll(/`(spur feature update[^`]+)`/g)].map((match) => match[1] ?? '');
        expect(recipes.length).toBeGreaterThan(0);
        expect(recipes.flatMap(recipeFindings)).toEqual([]);
        expect(recipeFindings('spur feature update <id> --section Scope --from-file <file>')).toEqual([]);
        expect(recipeFindings('spur feature update <id> --field tags --value wayfinder-map')).toEqual([]);
    });
});

// ---------------------------------------------------------------------------
// Live capture, cached per command path (design: one capture per path per process).
// ---------------------------------------------------------------------------

const captureCache = new Map<string, CliSurfaceCapture>();

/** Capture `<noun> <verb> ... --help` once per command path; root path is `[]`. */
function liveCapture(commandPath: string[] = []): CliSurfaceCapture {
    const key = commandPath.length === 0 ? '(root)' : commandPath.join(' ');
    let hit = captureCache.get(key);
    if (hit === undefined) {
        hit = captureCliSurface(commandPath);
        captureCache.set(key, hit);
    }
    return hit;
}

/** The source-local provenance contract (0512 R1/R13) — entry + version, read dynamically. */
function assertProvenance(surface: CliSurfaceCapture, pathLabel: string): void {
    expect({ pathLabel, ...surface.provenance }).toMatchObject({
        pathLabel,
        entryPath: expect.stringContaining('apps/cli/src/index.ts'),
        packageName: '@gobing-ai/spur',
        packageVersion: expect.stringMatching(/^\d+\.\d+\.\d+/),
    });
}

// ---------------------------------------------------------------------------
// One local diffSets helper — sorted failure arrays are 0513's authoritative edit list.
// ---------------------------------------------------------------------------

function diffSets(
    documented: string[],
    live: string[],
): { documentedNotOnCli: string[]; onCliNotDocumented: string[] } {
    const doc = new Set(documented);
    const liveSet = new Set(live);
    return {
        documentedNotOnCli: [...doc].filter((x) => !liveSet.has(x)).sort(),
        onCliNotDocumented: [...liveSet].filter((x) => !doc.has(x)).sort(),
    };
}

/** Assert a bidirectional inventory match, carrying both sorted labels into the failure. */
function expectParity(documented: string[], live: string[], label: string): void {
    const { documentedNotOnCli, onCliNotDocumented } = diffSets(documented, live);
    expect({ label, documentedNotOnCli, onCliNotDocumented }).toEqual({
        label,
        documentedNotOnCli: [],
        onCliNotDocumented: [],
    });
}

// ---------------------------------------------------------------------------
// Minimal Markdown table parsing (local to this test; the helper's parser is private).
// ---------------------------------------------------------------------------

/** Split one Markdown table row (`| a | b | c |`) into trimmed cells. */
function tableCells(line: string): string[] {
    const cells = line.split('|').map((cell) => cell.trim());
    if (cells[0] === '') cells.shift();
    if (cells[cells.length - 1] === '') cells.pop();
    return cells;
}

/**
 * Table rows under `heading`, stopping at the next heading of any level.
 * Collects only the FIRST contiguous table (stops at the first non-table line once rows
 * have started — sections may hold prose or a second table after the inventory).
 * Drops the `|---|` separator and the header row. Fails loudly on a missing heading.
 */
function firstTableUnderHeading(markdown: string, heading: string): string[][] {
    const lines = markdown.split(/\r?\n/);
    const start = lines.findIndex((line) => line.trim() === heading);
    if (start === -1) {
        throw new Error(`firstTableUnderHeading: heading not found: ${heading}`);
    }
    let rows: string[][] | null = null;
    for (let i = start + 1; i < lines.length; i++) {
        const line = lines[i]?.trim() ?? '';
        if (line.startsWith('#')) break;
        if (!line.startsWith('|')) {
            if (rows !== null) break; // first table ended
            continue;
        }
        const cells = tableCells(line);
        if (cells.every((cell) => /^-{2,}$/.test(cell))) continue;
        if (rows === null)
            rows = []; // first content row is the header
        else rows.push(cells);
    }
    return rows ?? [];
}

// ---------------------------------------------------------------------------
// Facade noun routing (Tier A/B/C) from spur-cli/SKILL.md.
// ---------------------------------------------------------------------------

/** Nouns documented by the facade's `## Noun routing` table, with their tier. */
function facadeRoutingNouns(): { tier: string; noun: string }[] {
    const out: { tier: string; noun: string }[] = [];
    for (const cells of firstTableUnderHeading(facadeMd, '## Noun routing')) {
        const tier = (cells[0] ?? '')
            .replace(/\*\*/g, '')
            .replace(/^Tier\s+/i, '')
            .trim();
        for (const part of (cells[1] ?? '').split('/')) {
            const noun = part.replace(/\*\*/g, '').replace(/`/g, '').trim();
            if (noun.length > 0) out.push({ tier, noun });
        }
    }
    return out;
}

// ---------------------------------------------------------------------------
// Per-noun verb/flag inventories from spur-cli/references/*.md.
// ---------------------------------------------------------------------------

interface VerbRow {
    verb: string;
    flags: string[];
    /**
     * The reference marks this row as fleet/agent plumbing (hidden from `<noun> --help`, 1335).
     * Declared by the row's purpose cell prefix `*Plumbing (hidden).*` — the table stays the
     * single inventory, and the parity check can tell "documented but deliberately unlisted"
     * from "documented and missing".
     */
    hidden: boolean;
}

/** Which reference owns each Tier A/B noun, and the inventory format that file uses. */
const REFERENCE_LAYOUT: Record<string, { file: string; heading: string; format: 'table' | 'fence' }> = {
    task: { file: 'tasks.md', heading: '## Verb map', format: 'table' },
    feature: { file: 'features.md', heading: '## Verb map', format: 'table' },
    rule: { file: 'rules.md', heading: '## Command surface', format: 'fence' },
    workflow: { file: 'workflows.md', heading: '## Command surface', format: 'fence' },
    builder: { file: 'builder.md', heading: '## Verb map', format: 'table' },
    agent: { file: 'agent.md', heading: '## Verb map', format: 'table' },
    message: { file: 'message.md', heading: '## Verb map', format: 'table' },
    // `self` is the consolidated home for the four self-management verbs (init/migrate/serve/status).
    self: { file: 'self.md', heading: '## Verb map', format: 'table' },
    history: { file: 'history.md', heading: '## Verb map', format: 'table' },
    projects: { file: 'projects.md', heading: '## Verb map', format: 'table' },
    decision: { file: 'decision.md', heading: '## Verb map', format: 'table' },
};

/** Extract `--flag` tokens (same shape the 0512 Commander adapter parses). */
function flagTokens(text: string): string[] {
    return [...text.matchAll(/(?:^|\s)(-{1,2}[A-Za-z][A-Za-z0-9-]*)/g)].map((m) => m[1] ?? '');
}

/** Parse the first contiguous `| Verb | Purpose | Key flags |` table under `heading`. */
function verbTable(markdown: string, heading: string): VerbRow[] {
    const out: VerbRow[] = [];
    for (const cells of firstTableUnderHeading(markdown, heading)) {
        const verb = (cells[0] ?? '').replace(/`/g, '').split(/\s+/)[0]?.trim() ?? '';
        if (verb.length === 0) continue;
        const purpose = cells[1] ?? '';
        out.push({ verb, flags: flagTokens(cells[2] ?? ''), hidden: purpose.startsWith(PLUMBING_MARKER) });
    }
    return out;
}

/** Parse a `## Command surface` fenced block of `spur <noun> <verb> [flags]` lines. */
function commandSurfaceVerbs(
    markdown: string,
    heading: string,
    noun: string,
    snapshot: ReadonlyMap<string, CommandSurfaceRow>,
): VerbRow[] {
    const lines = markdown.split(/\r?\n/);
    const start = lines.findIndex((line) => line.trim() === heading);
    if (start === -1) {
        throw new Error(`commandSurfaceVerbs: heading not found: ${heading}`);
    }
    const out: VerbRow[] = [];
    let inFence = false;
    for (let i = start + 1; i < lines.length; i++) {
        const line = lines[i]?.trim() ?? '';
        if (line.startsWith('```')) {
            if (!inFence) inFence = true;
            else break;
            continue;
        }
        if (line.startsWith('#')) break;
        if (inFence) {
            const m = line.match(/^spur\s+(\S+)\s+(\S+)/);
            if (m) {
                const verb = m[2] ?? '';
                const snap = snapshot.get(`${noun}:${verb}`);
                out.push({ verb, flags: flagTokens(line), hidden: snap?.hidden ?? false });
            }
        }
    }
    return out;
}

/** Check table-row `*Plumbing (hidden).*` claims against the snapshot in both directions (1516 R2/R4). */
function hiddenClaimMismatches(
    noun: string,
    file: string,
    rows: readonly VerbRow[],
    snapshot: ReadonlyMap<string, CommandSurfaceRow>,
): string[] {
    const errors: string[] = [];
    for (const row of rows) {
        const snap = snapshot.get(`${noun}:${row.verb}`);
        if (snap === undefined) continue;
        if (row.hidden !== snap.hidden) {
            errors.push(
                `${file}: ${noun} ${row.verb} claims hidden=${row.hidden} but command-surface snapshot has hidden=${snap.hidden}`,
            );
        }
    }
    return errors;
}

let cachedSnapshot: Map<string, CommandSurfaceRow> | undefined;
function liveSnapshot(): Map<string, CommandSurfaceRow> {
    if (cachedSnapshot === undefined) {
        cachedSnapshot = new Map(captureCommandSurface().map((row) => [`${row.noun}:${row.verb}`, row]));
    }
    return cachedSnapshot;
}

/** The documented verb/flag rows a Tier A/B noun's reference owns. */
function documentedVerbs(noun: string): VerbRow[] {
    const layout = REFERENCE_LAYOUT[noun];
    if (layout === undefined) {
        throw new Error(`documentedVerbs: no reference layout for noun "${noun}"`);
    }
    const md = readFileSync(join(REFERENCES_DIR, layout.file), 'utf8');
    const snapshot = liveSnapshot();
    if (layout.format === 'table') {
        const rows = verbTable(md, layout.heading);
        const mismatches = hiddenClaimMismatches(noun, layout.file, rows, snapshot);
        expect(mismatches).toEqual([]);
        return rows;
    }
    return commandSurfaceVerbs(md, layout.heading, noun, snapshot);
}

// ---------------------------------------------------------------------------
// The three comparisons.
// ---------------------------------------------------------------------------

const tierCExclusions = parseTierCExclusions(facadeMd);
// Commander auto-generates a `help` subcommand under EVERY noun; its Tier C reason
// ("Auto-generated by Commander.js; not a real noun") is the only per-noun exclusion.
const helpExclusion = tierCExclusions.find((e) => e.noun === 'help');
if (helpExclusion === undefined) {
    // Loud at module load: if the parsed `help` exclusion ever vanishes, the per-noun filter
    // must not silently fall back to a hardcoded noun (P4 fix — 0517 verify).
    throw new Error(
        'cli-surface-parity: parsed Tier C exclusions no longer contain the Commander-generated `help` noun',
    );
}
const helpNoun = helpExclusion.noun;
const spineRoutes = parseSpineRoutes(spineMd);
const ownership = parseOwnershipMarkers(facadeMd, spineMd);

describe('cli-surface-parity — provenance (0512 R1/R13)', () => {
    test('root, noun, and noun+verb captures carry source-local provenance', () => {
        assertProvenance(liveCapture([]), 'root');
        assertProvenance(liveCapture(['task']), 'noun');
        assertProvenance(liveCapture(['task', 'create']), 'noun+verb');
    });

    test('live root help still parses under the frozen Commander adapter', () => {
        const argv = [process.execPath, 'run', join(REPO_ROOT, 'apps', 'cli', 'src', 'index.ts'), '--help'];
        const result = Bun.spawnSync(argv, { cwd: REPO_ROOT, stdout: 'pipe', stderr: 'pipe' });
        expect(result.exitCode).toBe(0);
        const parsed = parseCommanderHelp((result.stdout ?? '').toString());
        expect(parsed.commands).toEqual(liveCapture([]).commands);
    });
});

describe('cli-surface-parity — R1: facade noun routing vs live root', () => {
    test('routing table Tier C row agrees with the parsed Tier C exclusion table', () => {
        const routedC = new Set(
            facadeRoutingNouns()
                .filter((r) => r.tier === 'C')
                .map((r) => r.noun),
        );
        const excluded = new Set(tierCExclusions.map((e) => e.noun));
        expect([...routedC].sort()).toEqual([...excluded].sort());
    });

    test('facade documented nouns (Tier A/B/C union) match root help bidirectionally', () => {
        const documented = facadeRoutingNouns().map((r) => r.noun);
        const live = liveCapture([]).commands;
        // Tier C nouns are documented in the exclusion table (with reasons) and are live today —
        // a Tier C noun vanishing from the CLI surfaces here as documented-not-on-CLI.
        expectParity(documented, live, 'facade noun routing vs root help');
    });

    test('every Tier C exclusion carries a non-empty reason', () => {
        for (const e of tierCExclusions) {
            expect(e.reason.trim().length).toBeGreaterThan(0);
        }
    });

    test('Commander-generated help is the only excluded command', () => {
        expect(tierCExclusions.map((entry) => entry.noun)).toEqual(['help']);
    });
});

describe('cli-surface-parity — R1: per-noun verb/flag inventories vs live', () => {
    // One serial `--help` spawn per documented verb: `history` measured 3.8s isolated, and captures
    // run ~5x slower under the parallel coverage suite (1150 R3), crossing the 20s suite default on CI.
    const PER_NOUN_TIMEOUT_MS = 60_000;
    const rootCommands = liveCapture([]).commands;

    for (const { tier, noun } of facadeRoutingNouns().filter((r) => r.tier !== 'C')) {
        test(
            `${tier}: ${noun} reference verbs/flags match live surface`,
            () => {
                const rows = documentedVerbs(noun);
                const nounCapture = liveCapture([noun]);

                if (nounCapture.commands.length === 0) {
                    // Leaf noun (init/status/serve): the reference documents the noun command itself.
                    // The live surface for a noun command is root help — check existence there, and
                    // compare the noun row's key flags against the noun's own Options block.
                    const ownRows = rows.filter((r) => r.verb === noun);
                    expect(ownRows.length).toBeGreaterThan(0);
                    const { documentedNotOnCli } = diffSets(
                        ownRows.map((r) => r.verb),
                        rootCommands,
                    );
                    expect({ noun, label: 'documented-not-on-CLI', documentedNotOnCli }).toEqual({
                        noun,
                        label: 'documented-not-on-CLI',
                        documentedNotOnCli: [],
                    });
                    for (const row of ownRows) {
                        if (row.flags.length === 0) continue;
                        const { documentedNotOnCli: missing } = diffSets(row.flags, nounCapture.flags);
                        expect({
                            noun,
                            verb: row.verb,
                            label: 'flags-documented-not-on-CLI',
                            documentedNotOnCli: missing,
                        }).toEqual({
                            noun,
                            verb: row.verb,
                            label: 'flags-documented-not-on-CLI',
                            documentedNotOnCli: [],
                        });
                    }
                    return;
                }

                // Non-leaf noun: bidirectional verb comparison. Commander's generated `help`
                // subcommand is excluded via its parsed Tier C reason (0516).
                // 1335: a row the reference marks as plumbing is DELIBERATELY hidden from
                // `<noun> --help`, so it must satisfy the opposite contract — absent from the
                // help listing, and still registered (its own `--help` exits 0). Dropping it from
                // either set silently would turn hiding into removal.
                const visibleRows = rows.filter((r) => !r.hidden);
                const plumbingRows = rows.filter((r) => r.hidden);
                const liveVerbs = nounCapture.commands.filter((v) => v !== helpNoun);
                expectParity(
                    visibleRows.map((r) => r.verb),
                    liveVerbs,
                    `facade ${noun} verbs vs <noun> --help`,
                );
                for (const row of plumbingRows) {
                    expect({
                        noun,
                        verb: row.verb,
                        label: 'plumbing-listed-in-help',
                        listed: liveVerbs.includes(row.verb),
                    }).toEqual({
                        noun,
                        verb: row.verb,
                        label: 'plumbing-listed-in-help',
                        listed: false,
                    });
                    // Hiding is not removal: the verb still resolves and prints its own help.
                    const verbCapture = liveCapture([noun, row.verb]);
                    expect({
                        noun,
                        verb: row.verb,
                        label: 'plumbing-verb-not-registered',
                        usageLines: verbCapture.flags.length > 0 || verbCapture.commands.length > 0,
                    }).toEqual({
                        noun,
                        verb: row.verb,
                        label: 'plumbing-verb-not-registered',
                        usageLines: true,
                    });
                }

                // Key flags documented for each documented/live verb must exist on the live verb.
                // Live-only flags are the documented "unlisted long-tail" (Execute-First Contract) —
                // not drift, so only the documented-not-on-CLI side is asserted.
                for (const row of rows) {
                    if (row.flags.length === 0) continue;
                    // A hidden (plumbing) row is verified above as registered, so its documented
                    // flags are checked against the live verb exactly like a listed one.
                    if (!row.hidden && !liveVerbs.includes(row.verb)) continue; // already a verb-level finding
                    const liveFlags = liveCapture([noun, row.verb]).flags;
                    const { documentedNotOnCli: missing } = diffSets(row.flags, liveFlags);
                    expect({
                        noun,
                        verb: row.verb,
                        label: 'flags-documented-not-on-CLI',
                        documentedNotOnCli: missing,
                    }).toEqual({
                        noun,
                        verb: row.verb,
                        label: 'flags-documented-not-on-CLI',
                        documentedNotOnCli: [],
                    });
                }
            },
            PER_NOUN_TIMEOUT_MS,
        );
    }

    test('1516 R2/R4 AC2: table hidden-claim mismatches and fence hidden rows use the snapshot', () => {
        const snapshot = liveSnapshot();
        const fakeTable = [
            '### Verbs',
            '',
            '| Verb | Purpose | Key flags |',
            '| --- | --- | --- |',
            '| `loop` | Public claim on hidden verb | `--json` |',
            `| \`run\` | ${PLUMBING_MARKER} Hidden claim on public verb | \`--json\` |`,
        ].join('\n');
        const rows = verbTable(fakeTable, '### Verbs');
        const mismatches = hiddenClaimMismatches('agent', 'agent.md', rows, snapshot);
        expect(mismatches).toHaveLength(2);
        expect(mismatches[0]).toContain('agent');
        expect(mismatches[0]).toContain('loop');
        expect(mismatches[0]).toContain('agent.md');
        expect(mismatches[1]).toContain('run');
        expect(mismatches[1]).toContain('agent.md');

        const fakeFence = [
            '## Command surface',
            '',
            '```bash',
            'spur agent loop',
            'spur agent nonexistent',
            '```',
        ].join('\n');
        const fenceRows = commandSurfaceVerbs(fakeFence, '## Command surface', 'agent', snapshot);
        expect(fenceRows.find((r) => r.verb === 'loop')?.hidden).toBe(true);
        expect(snapshot.has('agent:loop')).toBe(true);
        expect(snapshot.has('agent:nonexistent')).toBe(false);
    });
});

describe('cli-surface-parity — R2: spine Step-routing CLI rows vs live', () => {
    test('every kind:"cli" route\'s noun and verb exist on the live surface', () => {
        const rootCommands = liveCapture([]).commands;
        const cliRows = spineRoutes.filter((r) => r.kind === 'cli');
        expect(cliRows.length).toBeGreaterThan(0);
        for (const row of cliRows) {
            const { step, noun, verb } = row;
            if (typeof noun !== 'string' || typeof verb !== 'string') {
                throw new Error(`spine row ${step} is missing noun/verb: ${JSON.stringify(row)}`);
            }
            expect({ step, noun, live: rootCommands }).toEqual(
                expect.objectContaining({ noun: expect.stringMatching(/^\S+$/) }),
            );
            expect(rootCommands).toContain(noun);
            const liveVerbs = liveCapture([noun]).commands.filter((v) => v !== helpNoun);
            expect({ step, verb, live: liveVerbs }).toEqual(
                expect.objectContaining({ verb: expect.stringMatching(/^\S+$/) }),
            );
            expect(liveVerbs).toContain(verb);
        }
    });

    test('every non-CLI spine row is retained in the diagnostic with its reason', () => {
        const nonCliRows = spineRoutes.filter((r) => r.kind === 'non-cli');
        expect(nonCliRows.length).toBeGreaterThan(0);
        const diagnostic = nonCliRows.map((r) => `${r.step} -> ${r.reason}`);
        for (const row of nonCliRows) {
            expect(row.reason.trim().length).toBeGreaterThan(0);
        }
        // D65 1239: `Test (dispatch)` became the CLI-gated `Gate / remediate` row and `verify` merged into
        // `Review (dispatch)`.
        // D65 1241/1242: `Pipeline run` left this set — its gate now names the engine verbs
        // (`spur workflow run` / `spur workflow continue`) instead of a host-side interpreter.
        // Pin the exact non-CLI step set (P3 fix — 0517 verify): a parser regression that
        // drops a step, reclassifies a row as CLI, or loses its gate text fails here.
        expect(nonCliRows.map((r) => r.step).sort()).toEqual([
            'All writes (both halves)',
            'Batch refine',
            'Batch run',
            'Decomposition (dispatch)',
            'Design doc',
            'Implement (dispatch)',
            'Intake',
            'Operation catalog',
            'Parallel fan-out',
            'Review (dispatch)',
        ]);
        // Every retained row's diagnostic entry must pair the step with its original gate text.
        for (const row of nonCliRows) {
            expect(diagnostic).toContain(`${row.step} -> ${row.reason}`);
        }
    });
});

describe('cli-surface-parity — R4 (0705): AGENTS.md compact-guide ownership', () => {
    test('AGENTS.md keeps the Spur CLI surface heading with one-hop facade ownership, not a second catalog', () => {
        const start = agentsMd.indexOf('## Spur CLI surface');
        const end = agentsMd.indexOf('## Superskill CLI surface');
        expect(start, 'AGENTS.md missing ## Spur CLI surface heading').toBeGreaterThanOrEqual(0);
        expect(end, 'AGENTS.md missing ## Superskill CLI surface heading').toBeGreaterThan(start);
        const cliSection = agentsMd.slice(start, end);
        // Discoverability contract: the heading routes to the canonical facade in one hop.
        expect(cliSection).toContain('sp:spur-cli');
        // Compact-guide contract (0705 R8/R9): no duplicated noun catalog under this heading —
        // the facade reference is the only noun/verb authority. F95 briefly restored the table;
        // this pins its removal instead of re-parsing the catalog against live help.
        expect(cliSection).not.toMatch(
            /^\| `?(?:agent|builder|feature|history|message|projects|rule|self|task|workflow)`?\s*\|/m,
        );
    });
});

describe('cli-surface-parity — R8: ADR-054 ownership boundary', () => {
    test('facade owns CLI noun/verb/flag semantics; spine owns orchestration', () => {
        expect(ownership.facade.surface).toBe('facade');
        expect(ownership.facade.claim).toContain('ADR-054');
        expect(ownership.facade.claim).toContain('owns CLI noun/verb/flag semantics');
        expect(ownership.spine.surface).toBe('spine');
        expect(ownership.spine.claim).toContain('ADR-054');
        expect(ownership.spine.claim).toContain('owns multi-step lifecycle orchestration');
    });
});

// ---------------------------------------------------------------------------
// Governance consent record (task 1464, feature A95 R1/R2/R3).
// ---------------------------------------------------------------------------

const GOVERNANCE_DOC = join(REPO_ROOT, 'docs', 'design', 'harness-surface-governance.md');

/**
 * The machine-readable half of the §3 consent record: one `| Verb | Consent entry |` row per
 * registered `builder` verb. Prose amendments cannot be parsed reliably, so the table is the key
 * set and the prose above it stays history.
 */
const BUILDER_CONSENT_HEADING = '### Frozen builder verb set';

/** `{verb, entry}` rows of the consent table, in document order. */
function builderConsentRows(): { verb: string; entry: string }[] {
    const markdown = readFileSync(GOVERNANCE_DOC, 'utf8');
    return firstTableUnderHeading(markdown, BUILDER_CONSENT_HEADING).map((cells) => ({
        verb: (cells[0] ?? '').replace(/`/g, '').trim(),
        entry: (cells[1] ?? '').trim(),
    }));
}

describe('task 1464 (feature A95) — builder verbs match the governance consent record', () => {
    test('registered `builder` verbs equal the consent table, both ways', () => {
        const consented = builderConsentRows().map((row) => row.verb);
        const live = [...liveSnapshot().values()].filter((row) => row.noun === 'builder').map((row) => row.verb);
        // A verb registered without a row (on-CLI-not-documented) and a row naming no registered
        // verb (documented-not-on-CLI) are both violations of the consent gate.
        expectParity(consented, live, 'governance consent rows vs live `builder` verbs');
    });

    test('every consent row names the entry that granted it', () => {
        const missing = builderConsentRows()
            .filter((row) => row.entry.length === 0)
            .map((row) => row.verb);
        expect({ label: 'consent-row-without-entry', missing }).toEqual({
            label: 'consent-row-without-entry',
            missing: [],
        });
    });
});

describe('task 0909 (feature I32) — CLI-only route reads the corrected inline help', () => {
    test('live `agent run --help` advertises host-session inline with the role/tier fallback warning', () => {
        const argv = [
            process.execPath,
            'run',
            join(REPO_ROOT, 'apps', 'cli', 'src', 'index.ts'),
            'agent',
            'run',
            '--help',
        ];
        const result = Bun.spawnSync(argv, { cwd: REPO_ROOT, stdout: 'pipe', stderr: 'pipe' });
        expect(result.exitCode).toBe(0);
        const lines = (result.stdout ?? '').toString().split(/\r?\n/);
        const flagLine = lines.findIndex((line) => line.includes('--agent <name>'));
        expect(flagLine, 'live help must contain the --agent <name> flag row').toBeGreaterThanOrEqual(0);
        // Reconstruct the wrapped description block: accumulate continuation lines until the
        // next 2-space-indented flag row.
        const parts: string[] = [lines[flagLine] ?? ''];
        for (let i = flagLine + 1; i < lines.length; i++) {
            const line = lines[i] ?? '';
            if (/^ {2}--/.test(line)) break;
            parts.push(line);
        }
        const block = parts.join(' ').replace(/\s+/g, ' ');
        // Semantic tokens only — the wrapped layout varies with terminal width and Commander, so
        // the reconstruction is whitespace-normalized before the phrase assertions.
        expect(block).toContain('host-session');
        expect(block).toContain('role/tier fallback');
        expect(block).toContain('warning');
        expect(block).not.toContain('errors on headless surfaces');
    });
});
