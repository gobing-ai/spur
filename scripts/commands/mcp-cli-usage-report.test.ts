import { Database } from 'bun:sqlite';
import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Task 1683 AC1: the measurement script against a seeded database. Ways it could mislead: counting
 * `--help`, another project or events outside the window; reading a pipe or `--help` on a later line; reading quoted text later in a pi
 * transcript as proof that the tools were listed; reporting an unproven session as "no tools".
 */
const ROOT = resolve(import.meta.dir, '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'mcp-cli-usage-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const IN = '2026-01-01T01:00:00.000Z';
const OUT = '2026-01-02T01:00:00.000Z';

function transcript(name: string, lines: string[]): string {
    const path = join(dir, name);
    writeFileSync(path, lines.join('\n'));
    return path;
}

test('reports MCP calls, CLI calls and tool availability per agent', () => {
    mkdirSync(join(dir, '.spur'));
    const db = new Database(join(dir, '.spur/spur.db'));
    db.run('create table system_events (event_name, occurred_at, actor, payload_json)');
    db.run('create table history_message (source, session_id, cwd, seq, ts, source_file)');
    db.run(
        'create table history_tool_call (source, session_id, record_hash, source_file, source_line, tool_name, args_raw, started_at, completed_at)',
    );
    const event = (at: string, project: string) =>
        db.run('insert into system_events values (?,?,?,?)', [
            'mcp.tool.called',
            at,
            'codex-mcp-client',
            JSON.stringify({
                data: { tool: 'sp_task_show', origin: 'built-in' },
                context: { project: { name: project } },
            }),
        ]);
    event(IN, 'spur-new');
    event(OUT, 'spur-new');
    event(IN, 'elsewhere');

    const namespaces = JSON.stringify({ role: 'system', text: 'Namespaces:\n- mcp__spur\n- other' });
    const listed = transcript('listed.jsonl', ['{}', namespaces]);
    const quoted = transcript('quoted.jsonl', [...Array(20).fill('{}'), namespaces]);
    const session = (source: string, id: string, cwd: string, file: string) =>
        db.run('insert into history_message values (?,?,?,?,?,?)', [source, id, cwd, 0, IN, file]);
    session('pi', 'listed', ROOT, listed);
    session('pi', 'quoted', ROOT, quoted);
    session('codex', 'c1', ROOT, listed);
    session('pi', 'other', '/elsewhere', listed);
    const shell = (source: string, id: string, command: string, at = IN) =>
        db.run('insert into history_tool_call values (?,?,?,?,?,?,?,?,?)', [
            source,
            id,
            `${id}-${command}`,
            listed,
            1,
            'bash',
            JSON.stringify({ command }),
            at,
            at,
        ]);
    shell('pi', 'listed', 'spur task show 1 --json');
    shell('pi', 'listed', 'spur task show --help');
    shell('pi', 'listed', 'spur task check 1 --json\necho done | cat\nspur task list --help');
    shell('pi', 'listed', 'spur task list --json', OUT);
    shell('pi', 'other', 'spur task show 2 --json');
    shell('codex', 'c1', 'spur task show 3 --json');
    db.close();

    const run = Bun.spawnSync(
        ['bun', join(ROOT, 'docs/reports/mcp-cli-usage.ts'), '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'],
        { cwd: dir },
    );
    const output = run.stdout.toString();
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    // Agent | MCP | MCP in history | CLI | share | piped | sessions | listed | none | unknown
    expect(output).toContain('| codex | 1 | 0 | 1 | 50% | 0 | 1 | 0 | 0 | 1 |');
    expect(output).toContain('| pi | 0 | 0 | 2 | 0% | 0 | 2 | 1 | 0 | 1 |');
});
