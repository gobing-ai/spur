/**
 * Read-only MCP-vs-CLI usage measurement for task 1683 (feature B92, R1).
 *
 * Usage:
 *   bun docs/reports/mcp-cli-usage.ts <window-start-iso> <window-end-iso>
 *
 * Opens `.spur/spur.db` (cwd-relative) with `readonly: true`, counts the corpus operations that
 * have both an `sp_*` MCP tool and a CLI verb, and prints the markdown report to stdout. Nothing
 * is written to disk. The window is half-open: `[start, end)`.
 *
 * Method (task 1683 Design):
 * - operations: tool-map rows in `mcp-tools.md` that carry a CLI verb (MCP-only rows excluded);
 * - MCP calls: `system_events` rows `mcp.tool.called` / `mcp.tool.failed` with
 *   `$.data.origin = built-in` and `$.context.project.name = spur-new`, grouped by actor — the only
 *   source that sees Codex MCP calls;
 * - CLI calls: `history_tool_call.args_raw` of shell tools (`Bash`, `bash`, `exec`, `shell`); each
 *   `spur <noun> <verb>` or `apps/cli/src/index.ts <noun> <verb>` occurrence counts once; `--help`
 *   occurrences are skipped; piped/redirected calls are reported separately and stay in the share;
 *   only calls from this project's sessions count, matching the MCP side;
 * - sessions: the first `history_message.cwd`, or for Codex and pi the first line of the transcript at
 *   `source_file`; a session with neither is unattributed, never zero use; `.spur/run/` and temp
 *   cwd sessions are test fixtures and excluded (`.spur/worktrees/` and sibling `<root>-*` worktrees count as this project);
 * - availability: Claude — `sp_*` names in the transcript's `deferred_tools_delta` attachments;
 *   pi — `mcp__spur` in the opening system message; for every agent an `sp_*` call in the session also
 *   proves the tools were there, otherwise the session is unknown.
 *
 * The hand-check sample at the end is deterministic (even stride over record_hash order): inspect
 * those matches by hand (open the ref) and record the false-positive rate, because search patterns
 * and heredocs also match. The report prints only the verb and ref, never raw command text, which
 * may carry credentials.
 */
import { Database } from 'bun:sqlite';
import { closeSync, existsSync, openSync, readFileSync, readSync } from 'node:fs';
import { resolve, sep } from 'node:path';

const PROJECT_NAME = 'spur-new';
const PROJECT_ROOT = resolve(import.meta.dir, '..', '..');
const TOOL_MAP_PATH = resolve(PROJECT_ROOT, 'plugins/sp/skills/spur-cli/references/mcp-tools.md');
const DB_PATH = resolve(process.cwd(), '.spur/spur.db');
const SAMPLE_SIZE = 20;
const SHELL_TOOL_NAMES = ['Bash', 'bash', 'exec', 'shell'];
const ACTOR_TO_AGENT: Record<string, string> = {
    'antigravity-client': 'agy',
    'claude-code': 'claude',
    'codex-mcp-client': 'codex',
    pi: 'pi',
};
const TEMP_PREFIXES = ['/private/tmp/', '/private/var/folders/', '/var/folders/', '/var/tmp/'];

interface Operation {
    tool: string;
    noun: string;
    verb: string;
}
interface McpRow {
    actor: string | null;
    tool: string | null;
    origin: string | null;
    project: string | null;
    event_name: string;
    n: number;
}
interface ShellRow {
    source: string;
    session_id: string;
    record_hash: string;
    source_file: string;
    source_line: number;
    args_raw: string;
}
interface SessionRow {
    source: string;
    session_id: string;
    cwd: string | null;
    source_file: string | null;
}
interface AgentStats {
    mcp: number;
    mcpInHistory: number;
    cli: number;
    pipedOrRedirected: number;
    skippedHelp: number;
    sessions: number;
    toolsListed: number;
    noTools: number;
    unknown: number;
    samples: { text: string; ref: string }[];
}

function usage(): never {
    console.error('usage: bun docs/reports/mcp-cli-usage.ts <window-start-iso> <window-end-iso>');
    process.exit(2);
}

function parseWindowArg(value: string, label: string): string {
    const ms = Date.parse(value);
    if (Number.isNaN(ms)) {
        console.error(`${label} is not an ISO timestamp: ${value}`);
        process.exit(2);
    }
    return new Date(ms).toISOString();
}

/** The covered operations: tool-map rows that have a CLI verb (MCP-only rows are skipped). */
function loadOperations(): Operation[] {
    const text = readFileSync(TOOL_MAP_PATH, 'utf8');
    const start = text.indexOf('<!-- generated:inventory:mcp-tools -->');
    const end = text.indexOf('<!-- /generated:inventory:mcp-tools -->');
    if (start < 0 || end < 0) throw new Error(`tool map markers not found in ${TOOL_MAP_PATH}`);
    const ops: Operation[] = [];
    for (const line of text.slice(start, end).split('\n')) {
        const cells = line.split('|').map((cell) => cell.trim());
        if (cells.length < 3) continue;
        const tool = cells[1].replaceAll('`', '');
        if (!tool.startsWith('sp_')) continue;
        const verbMatch = /^`spur ([a-z][a-z-]*) ([a-z][a-z-]*)/.exec(cells[2]);
        if (verbMatch === null) continue;
        ops.push({ tool, noun: verbMatch[1], verb: verbMatch[2] });
    }
    return ops;
}

function statsFor(stats: Map<string, AgentStats>, agent: string): AgentStats {
    const existing = stats.get(agent);
    if (existing !== undefined) return existing;
    const fresh: AgentStats = {
        mcp: 0,
        mcpInHistory: 0,
        cli: 0,
        pipedOrRedirected: 0,
        skippedHelp: 0,
        sessions: 0,
        toolsListed: 0,
        noTools: 0,
        unknown: 0,
        samples: [],
    };
    stats.set(agent, fresh);
    return fresh;
}

function cliMatches(text: string, pairs: Set<string>): { noun: string; verb: string; help: boolean; piped: boolean }[] {
    const matches: { noun: string; verb: string; help: boolean; piped: boolean }[] = [];
    const patterns = [
        /\bspur\s+([a-z][a-z-]*)\s+([a-z][a-z-]*)\b/g,
        /apps\/cli\/src\/index\.ts\s+([a-z][a-z-]*)\s+([a-z][a-z-]*)\b/g,
    ];
    for (const pattern of patterns) {
        pattern.lastIndex = 0;
        let match = pattern.exec(text);
        while (match !== null) {
            const noun = match[1];
            const verb = match[2];
            if (pairs.has(`${noun} ${verb}`)) {
                // args_raw is JSON, so a line break is usually the two characters `\n` and a quote can follow a flag.
                const tail = text.slice(match.index).split(/\n|\\n|;|&&|\|\|/)[0] ?? '';
                matches.push({
                    noun,
                    verb,
                    help: /\s(--help|-h)(?![\w-])/.test(tail),
                    piped: /[|>]/.test(tail),
                });
            }
            match = pattern.exec(text);
        }
    }
    return matches;
}

/** First transcript line: Codex keeps the session cwd in `payload.cwd`, pi in `cwd`. */
function transcriptHeaderCwd(sourceFile: string): string | null {
    if (!existsSync(sourceFile)) return null;
    const fd = openSync(sourceFile, 'r');
    try {
        const chunks: Buffer[] = [];
        let offset = 0;
        for (let attempt = 0; attempt < 256; attempt += 1) {
            const buffer = Buffer.alloc(65536);
            const read = readSync(fd, buffer, 0, buffer.length, offset);
            if (read <= 0) break;
            const chunk = buffer.subarray(0, read);
            const newline = chunk.indexOf(0x0a);
            chunks.push(newline >= 0 ? chunk.subarray(0, newline) : chunk);
            offset += read;
            if (newline >= 0) break;
        }
        if (chunks.length === 0) return null;
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            cwd?: unknown;
            payload?: { cwd?: unknown };
        };
        const cwd = parsed.payload?.cwd ?? parsed.cwd;
        return typeof cwd === 'string' && cwd !== '' ? cwd : null;
    } catch {
        return null;
    } finally {
        closeSync(fd);
    }
}

/**
 * pi names its MCP servers in the opening system message (`- mcp__spur`). Only the first lines are read,
 * because later tool output can quote the same text. No match proves nothing: the session stays unknown.
 */
function piTranscriptListsServer(sourceFile: string): boolean {
    try {
        const head = readFileSync(sourceFile, 'utf8').split('\n', 12);
        return head.some((line) => /\\n- mcp__spur(?![\w-])/.test(line));
    } catch {
        return false;
    }
}

/** Claude transcript lists the deferred `sp_*` tools in a `deferred_tools_delta` attachment. */
function claudeTranscriptListsTools(sourceFile: string): boolean | null {
    if (!existsSync(sourceFile)) return null;
    try {
        const text = readFileSync(sourceFile, 'utf8');
        return /deferred_tools_delta[^\n]*mcp__spur__sp_/.test(text);
    } catch {
        return null;
    }
}

type CwdClass = 'project' | 'other' | 'excluded' | 'unattributed';

function classifyCwd(cwd: string | null): CwdClass {
    if (cwd === null || cwd === '') return 'unattributed';
    if (cwd.includes('/.spur/run/')) return 'excluded';
    if (cwd.startsWith('/tmp') || TEMP_PREFIXES.some((prefix) => cwd.startsWith(prefix))) return 'excluded';
    // Batch runs use sibling worktrees named `<root>-<run>`.
    if (cwd === PROJECT_ROOT || cwd.startsWith(`${PROJECT_ROOT}${sep}`) || cwd.startsWith(`${PROJECT_ROOT}-`))
        return 'project';
    return 'other';
}

function pct(numerator: number, denominator: number): string {
    if (denominator === 0) return 'n/a';
    return `${Math.round((numerator / denominator) * 100)}%`;
}

function table(headers: string[], rows: string[][]): string[] {
    const lines = [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`];
    for (const row of rows) lines.push(`| ${row.join(' | ')} |`);
    return lines;
}

function main(): void {
    const args = process.argv.slice(2);
    if (args.length !== 2) usage();
    const from = parseWindowArg(args[0] ?? '', 'window start');
    const to = parseWindowArg(args[1] ?? '', 'window end');
    if (to <= from) {
        console.error(`window end ${to} is not after window start ${from}`);
        process.exit(2);
    }
    if (!existsSync(DB_PATH)) {
        console.error(`database not found: ${DB_PATH} (run from the project root)`);
        process.exit(1);
    }

    const operations = loadOperations();
    const pairs = new Set(operations.map((op) => `${op.noun} ${op.verb}`));
    const coveredTools = new Set(operations.map((op) => op.tool));
    const db = new Database(DB_PATH, { readonly: true });
    const stats = new Map<string, AgentStats>();

    // MCP calls (system_events) — grouped by actor; only built-in, this-project, covered tools count.
    const mcp = db
        .query<McpRow, [string, string]>(`
            select actor,
                   json_extract(payload_json, '$.data.tool') as tool,
                   json_extract(payload_json, '$.data.origin') as origin,
                   json_extract(payload_json, '$.context.project.name') as project,
                   event_name,
                   count(*) as n
              from system_events
             where event_name in ('mcp.tool.called', 'mcp.tool.failed')
               and occurred_at >= ?1 and occurred_at < ?2
             group by 1, 2, 3, 4, 5`)
        .all(from, to);
    let mcpExcludedOtherProject = 0;
    let mcpExcludedOtherOrigin = 0;
    let mcpExcludedUncoveredTool = 0;
    let mcpFailed = 0;
    let mcpNoActor = 0;
    for (const row of mcp) {
        if (row.project !== PROJECT_NAME) {
            mcpExcludedOtherProject += row.n;
            continue;
        }
        if (row.origin !== 'built-in') {
            mcpExcludedOtherOrigin += row.n;
            continue;
        }
        if (row.tool === null || !coveredTools.has(row.tool)) {
            mcpExcludedUncoveredTool += row.n;
            continue;
        }
        if (row.actor === null || row.actor === '') {
            mcpNoActor += row.n;
            continue;
        }
        const agent = ACTOR_TO_AGENT[row.actor] ?? row.actor;
        statsFor(stats, agent).mcp += row.n;
        if (row.event_name === 'mcp.tool.failed') mcpFailed += row.n;
    }

    // Sessions in the window: cwd per session (Codex and pi fall back to the transcript header) and
    // whether an `sp_*` call proves the tools were available in that session.
    const sessionRows = db
        .query<SessionRow, [string, string]>(`
            select m.source,
                   m.session_id,
                   (select c.cwd from history_message c
                     where c.source = m.source and c.session_id = m.session_id and c.cwd != ''
                     order by c.seq limit 1) as cwd,
                   max(m.source_file) as source_file
              from history_message m
             where m.ts >= ?1 and m.ts < ?2
             group by 1, 2`)
        .all(from, to);
    const proofRows = db
        .query<{ source: string; session_id: string; n: number }, [string, string]>(`
            select source, session_id, count(*) as n
              from history_tool_call
             where coalesce(started_at, completed_at) >= ?1
               and coalesce(started_at, completed_at) < ?2
               and (instr(tool_name, 'mcp__spur__sp_') = 1
                    or (source = 'codex' and tool_name = 'exec' and instr(args_raw, 'tools.mcp__spur__sp_') > 0)
                    or (tool_name not in ('Bash', 'bash', 'exec', 'shell')
                        and (instr(args_raw, '"tool":"sp_') > 0 or instr(args_raw, '"tool": "sp_') > 0)))
             group by 1, 2`)
        .all(from, to);
    const proofSessions = new Map(proofRows.map((row) => [`${row.source}:${row.session_id}`, row.n]));
    const classBySession = new Map<string, CwdClass>();
    const sessionClass = new Map<CwdClass, number>([
        ['project', 0],
        ['other', 0],
        ['excluded', 0],
        ['unattributed', 0],
    ]);
    const unattributed: string[] = [];
    const excluded: string[] = [];
    const unknownAvailability: string[] = [];
    const sessionsByAgent = new Map<string, { tools: number; none: number; unknown: number; total: number }>();
    for (const row of sessionRows) {
        const cwd =
            row.cwd ??
            (['codex', 'pi'].includes(row.source) && row.source_file !== null
                ? transcriptHeaderCwd(row.source_file)
                : null);
        const klass = classifyCwd(cwd);
        sessionClass.set(klass, (sessionClass.get(klass) ?? 0) + 1);
        classBySession.set(`${row.source}:${row.session_id}`, klass);
        if (klass === 'unattributed') unattributed.push(`${row.source}:${row.session_id}`);
        if (klass === 'excluded') excluded.push(`${row.source}:${row.session_id}`);
        if (klass !== 'project') continue;
        const agent = row.source;
        const tally = sessionsByAgent.get(agent) ?? { tools: 0, none: 0, unknown: 0, total: 0 };
        sessionsByAgent.set(agent, tally);
        tally.total += 1;
        const agentStats = statsFor(stats, agent);
        agentStats.sessions += 1;
        const key = `${row.source}:${row.session_id}`;
        agentStats.mcpInHistory += proofSessions.get(key) ?? 0;
        let availability: 'tools' | 'none' | 'unknown';
        if (row.source === 'claude' && row.source_file !== null) {
            const listed = claudeTranscriptListsTools(row.source_file);
            if (proofSessions.has(key)) availability = 'tools';
            else if (listed === null) availability = 'unknown';
            else availability = listed ? 'tools' : 'none';
        } else {
            const listed = row.source === 'pi' && row.source_file !== null && piTranscriptListsServer(row.source_file);
            availability = listed || proofSessions.has(key) ? 'tools' : 'unknown';
        }
        if (availability === 'tools') {
            tally.tools += 1;
            agentStats.toolsListed += 1;
        } else if (availability === 'none') {
            tally.none += 1;
            agentStats.noTools += 1;
        } else {
            tally.unknown += 1;
            agentStats.unknown += 1;
            unknownAvailability.push(`${row.source}:${row.session_id}`);
        }
    }

    // CLI calls (history_tool_call.args_raw of shell tools).
    const shellRows = db
        .query<ShellRow, [string, string, string, string]>(`
            select source, session_id, record_hash, source_file, source_line, args_raw
              from history_tool_call
             where tool_name in (?1, ?2, ?3, ?4)
               and args_raw is not null
               and coalesce(started_at, completed_at) >= ?5
               and coalesce(started_at, completed_at) < ?6
             order by coalesce(started_at, completed_at), record_hash`)
        .all(...SHELL_TOOL_NAMES, from, to);
    const noArgsCount =
        db
            .query<{ n: number }, [string, string, string, string]>(`
            select count(*) as n from history_tool_call
             where tool_name in (?1, ?2, ?3, ?4) and args_raw is null`)
            .get(...SHELL_TOOL_NAMES)?.n ?? 0;
    const noTimestampCount =
        db
            .query<{ n: number }, [string, string, string, string]>(`
            select count(*) as n from history_tool_call
             where tool_name in (?1, ?2, ?3, ?4) and started_at is null and completed_at is null`)
            .get(...SHELL_TOOL_NAMES)?.n ?? 0;

    const cliOutsideProject = new Map<CwdClass, number>();
    const matchesByAgent = new Map<string, { text: string; ref: string; id: string; piped: boolean }[]>();
    for (const row of shellRows) {
        const found = cliMatches(row.args_raw, pairs);
        if (found.length === 0) continue;
        // MCP events are project-scoped, so the CLI side must be too or the share is skewed.
        const klass = classBySession.get(`${row.source}:${row.session_id}`) ?? 'unattributed';
        if (klass !== 'project') {
            const kept = found.filter((match) => !match.help).length;
            cliOutsideProject.set(klass, (cliOutsideProject.get(klass) ?? 0) + kept);
            continue;
        }
        const agent = row.source;
        const agentStats = statsFor(stats, agent);
        let list = matchesByAgent.get(agent);
        if (list === undefined) {
            list = [];
            matchesByAgent.set(agent, list);
        }
        for (const match of found) {
            if (match.help) {
                agentStats.skippedHelp += 1;
                continue;
            }
            agentStats.cli += 1;
            if (match.piped) agentStats.pipedOrRedirected += 1;
            list.push({
                text: `spur ${match.noun} ${match.verb}`,
                ref: `${row.source_file}:${row.source_line}`,
                id: row.record_hash,
                piped: match.piped,
            });
        }
    }
    for (const [agent, list] of matchesByAgent) {
        if (list.length <= SAMPLE_SIZE) {
            statsFor(stats, agent).samples = list.map(({ text, ref }) => ({ text, ref }));
            continue;
        }
        const step = Math.floor(list.length / SAMPLE_SIZE);
        const sample: { text: string; ref: string }[] = [];
        for (let index = 0; index < SAMPLE_SIZE; index += 1) {
            const pick = list[index * step];
            if (pick !== undefined) sample.push({ text: pick.text, ref: pick.ref });
        }
        statsFor(stats, agent).samples = sample;
    }

    const lines: string[] = [];
    lines.push('# MCP vs CLI usage', '');
    lines.push(
        'Generated by `bun docs/reports/mcp-cli-usage.ts <window-start> <window-end>` in read-only mode on `.spur/spur.db`.',
    );
    lines.push('');
    lines.push(`- Window: \`${from}\` to \`${to}\` (half-open)`);
    lines.push(`- Database: \`${DB_PATH}\``);
    lines.push(`- Project: \`${PROJECT_NAME}\` (root \`${PROJECT_ROOT}\`)`);
    lines.push(`- Operations counted: ${operations.length} tool-map rows with a CLI verb (MCP-only rows excluded)`);
    lines.push('- Share = MCP / (MCP + CLI), per agent; CLI calls that pipe or redirect stay in the share', '');
    lines.push('## Per agent', '');
    lines.push(
        '"MCP in history" counts tool calls that imported history shows; a Codex `exec` holding several `sp_*` calls counts once. Compare it with "MCP calls" and explain any gap.',
        '',
    );
    const header = [
        'Agent',
        'MCP calls',
        'MCP in history',
        'CLI calls',
        'Share',
        'Piped/redirected CLI',
        'Sessions',
        'Tools listed',
        'No tools',
        'Unknown',
    ];
    const rows: string[][] = [];
    for (const [agent, agentStats] of [...stats].sort(([a], [b]) => a.localeCompare(b))) {
        rows.push([
            agent,
            String(agentStats.mcp),
            String(agentStats.mcpInHistory),
            String(agentStats.cli),
            pct(agentStats.mcp, agentStats.mcp + agentStats.cli),
            String(agentStats.pipedOrRedirected),
            String(agentStats.sessions),
            String(agentStats.toolsListed),
            String(agentStats.noTools),
            String(agentStats.unknown),
        ]);
    }
    lines.push(...table(header, rows), '');
    lines.push('## Sessions', '');
    lines.push(
        `- Project sessions (this repo as cwd, including \`.spur/worktrees/\` and sibling \`spur-new-*\` worktrees): ${sessionClass.get('project') ?? 0}`,
    );
    lines.push(`- Other-project sessions: ${sessionClass.get('other') ?? 0}`);
    lines.push(`- Excluded test/temp sessions (\`.spur/run/\`, temp dirs): ${sessionClass.get('excluded') ?? 0}`);
    lines.push(`- Unattributed sessions (no cwd): ${sessionClass.get('unattributed') ?? 0}`);
    lines.push('');
    lines.push('## Not attributed', '');
    lines.push(
        `- MCP event rows excluded — other project: ${mcpExcludedOtherProject}, other origin: ${mcpExcludedOtherOrigin}, uncovered tool: ${mcpExcludedUncoveredTool}, no actor: ${mcpNoActor}`,
    );
    lines.push(
        `- CLI calls excluded — other project: ${cliOutsideProject.get('other') ?? 0}, test/temp session: ${cliOutsideProject.get('excluded') ?? 0}, unattributed session: ${cliOutsideProject.get('unattributed') ?? 0}`,
    );
    lines.push(`- MCP failed events among counted calls: ${mcpFailed}`);
    lines.push(
        `- CLI shell calls with no args_raw: ${noArgsCount}; with no timestamp at all: ${noTimestampCount} (outside every window)`,
    );
    lines.push(
        `- \`--help\` matches skipped: ${[...stats.values()].reduce((sum, agentStats) => sum + agentStats.skippedHelp, 0)}`,
    );
    if (unattributed.length > 0)
        lines.push(
            `- Unattributed sessions: ${unattributed.slice(0, 20).join(', ')}${unattributed.length > 20 ? ' …' : ''}`,
        );
    if (excluded.length > 0)
        lines.push(`- Excluded sessions: ${excluded.slice(0, 20).join(', ')}${excluded.length > 20 ? ' …' : ''}`);
    if (unknownAvailability.length > 0) {
        lines.push(
            `- Project sessions with unknown tool availability: ${unknownAvailability.slice(0, 20).join(', ')}${unknownAvailability.length > 20 ? ' …' : ''}`,
        );
    }
    lines.push('');
    lines.push('## Hand-check sample (up to 20 CLI matches per agent)', '');
    lines.push(
        'Inspect each match by hand: the search pattern also hits heredocs, comments and prose. Record the false-positive rate per agent.',
        '',
    );
    const sampleRows: string[][] = [];
    for (const [agent, agentStats] of [...stats].sort(([a], [b]) => a.localeCompare(b))) {
        for (const sample of agentStats.samples) {
            sampleRows.push([agent, `\`${sample.text.replaceAll('|', '\\|')}\``, `\`${sample.ref}\``]);
        }
    }
    if (sampleRows.length === 0) lines.push('No CLI matches in this window.');
    else lines.push(...table(['Agent', 'Match', 'Ref'], sampleRows));
    lines.push('');
    console.log(lines.join('\n'));
    db.close();
}

main();
