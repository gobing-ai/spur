#!/usr/bin/env bun
/**
 * Real-host bridge for the I65 loaded-skill-behavior adapter (task 1617, bounded comparator).
 *
 * Contract (docs/design/measured-improvement-evaluator-catalog.md 4.2):
 *   stdin  {schemaVersion,caseId,skill:{entry,files:[{path,sha256,content}],manifestHash},input,settings,expectedExecutionIdentity}
 *   stdout {output,costUsd?,loadedSkill:{entry,manifestHash,files:[{path,sha256}]},executionIdentity:{executor,model,version,settingsHash}}
 *
 * The bridge materialises the declared skill bytes into a FRESH isolated project
 * (.claude/skills/<name>/...) and launches a fresh Claude Code session with user settings,
 * plugins, MCP and ambient skills excluded (--setting-sources project --strict-mcp-config
 * --no-session-persistence). It never asks the host to use the skill by name and never injects
 * skill text into the prompt: only native discovery can apply the declared bytes.
 *
 * Exit 2 = unsupported (no measurement), per the adapter contract.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const FLAGS = [
    '--output-format',
    'stream-json',
    '--verbose',
    '--setting-sources',
    'project',
    '--strict-mcp-config',
    '--no-session-persistence',
];
const SESSION_TIMEOUT_MS = Number(process.env.I65_SESSION_TIMEOUT_MS ?? 60000);
const MAX_CALLS = Number(process.env.I65_MAX_CALLS ?? 6);
const LOG_PATH = process.env.I65_LOG ?? join(import.meta.dir ?? '.', 'bridge-log.jsonl');

function sha256(text) {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}

function settingsHash() {
    return sha256(JSON.stringify({ flags: FLAGS, host: 'claude-code' }));
}

function manifestHash(entry, files) {
    const canonical = JSON.stringify({
        entry,
        files: files
            .map((f) => ({ path: f.path, sha256: f.sha256 }))
            .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    });
    return sha256(canonical);
}

function skillNameFrom(content) {
    const match = /^---\n([\s\S]*?)\n---/.exec(content);
    const nameLine = match && /^name:\s*(.+)$/m.exec(match[1]);
    return nameLine ? nameLine[1].trim() : 'declared-skill';
}

function callCount(statePath) {
    try {
        const text = readFileSync(statePath, 'utf8');
        return Number.parseInt(text.trim(), 10) || 0;
    } catch {
        return 0;
    }
}

function bump(statePath, n) {
    writeFileSync(statePath, String(n + 1));
}

if (process.argv.includes('--settings-hash')) {
    process.stdout.write(settingsHash());
    process.exit(0);
}

const raw = await new Response(Bun.stdin.stream()).text();
const request = JSON.parse(raw);
const statePath = process.env.I65_STATE ?? join(tmpdir(), 'i65-bridge-callcount.txt');
const used = callCount(statePath);
if (used >= MAX_CALLS) {
    process.stderr.write(`unsupported: call budget ${MAX_CALLS} exhausted (no measurement)\n`);
    process.exit(2);
}
bump(statePath, used);

const project = mkdtempSync(join(tmpdir(), 'i65-bridge-'));
const entryContent = request.skill.files.find((f) => f.path === request.skill.entry)?.content ?? '';
const name = skillNameFrom(entryContent);
for (const file of request.skill.files) {
    const prefix = request.skill.entry.includes('/')
        ? request.skill.entry.slice(0, request.skill.entry.lastIndexOf('/') + 1)
        : '';
    const rel = prefix && file.path.startsWith(prefix) ? file.path.slice(prefix.length) : file.path;
    const target = join(project, '.claude', 'skills', name, rel);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.content);
}
for (const [rel, content] of Object.entries(request.input.files ?? {})) {
    const target = join(project, rel);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
}

const sessionId = crypto.randomUUID();
const started = Date.now();
const proc = Bun.spawnSync(
    [
        'claude',
        '-p',
        request.input.prompt,
        ...FLAGS,
        '--model',
        request.expectedExecutionIdentity.model,
        '--session-id',
        sessionId,
    ],
    { cwd: project, timeout: SESSION_TIMEOUT_MS, stdout: 'pipe', stderr: 'pipe' },
);
const elapsedMs = Date.now() - started;
const stdout = proc.stdout.toString();
const events = [];
for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    try {
        events.push(JSON.parse(line));
    } catch {
        /* ignore non-JSON noise */
    }
}
const init = events.find((e) => e.type === 'system' && e.subtype === 'init');
const result = [...events].reverse().find((e) => e.type === 'result');
if (!init || !result) {
    process.stderr.write(
        `unsupported: host produced no init/result trace (exit ${proc.exitCode}) ${proc.stderr.toString().slice(0, 200)}\n`,
    );
    process.exit(2);
}

let activation = 'absent';
for (const e of events) {
    if (e.type !== 'assistant') continue;
    for (const block of e.message?.content ?? []) {
        if (block.type === 'tool_use' && block.name === 'Skill' && block.input?.skill === name) {
            activation = 'loaded';
        }
    }
}

let output;
const text = String(result.result ?? '').trim();
const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
try {
    output = JSON.parse(fenced ? fenced[1] : text);
} catch {
    output = { raw: text.slice(0, 200) };
}

const loadedFiles = request.skill.files.map((f) => ({ path: f.path, sha256: sha256(f.content) }));
const envelope = {
    output,
    costUsd: typeof result.total_cost_usd === 'number' ? result.total_cost_usd : null,
    loadedSkill: {
        entry: request.skill.entry,
        manifestHash: manifestHash(request.skill.entry, loadedFiles),
        files: loadedFiles,
    },
    executionIdentity: {
        executor: 'claude-code',
        model: init.model,
        version: init.claude_code_version,
        settingsHash: settingsHash(),
    },
};

writeFileSync(
    LOG_PATH,
    `${JSON.stringify({
        ts: new Date().toISOString(),
        caseId: request.caseId,
        skillEntry: request.skill.entry,
        skillName: name,
        manifestHash: request.skill.manifestHash,
        sessionId,
        model: init.model,
        claudeCodeVersion: init.claude_code_version,
        skillsVisible: init.skills ?? [],
        armSkillVisible: (init.skills ?? []).includes(name),
        activation,
        exitCode: proc.exitCode,
        elapsedMs,
        output,
        costUsd: envelope.costUsd,
    })}\n`,
    { flag: 'a' },
);

process.stdout.write(`${JSON.stringify(envelope)}\n`);
