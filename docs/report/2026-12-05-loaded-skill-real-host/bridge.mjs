#!/usr/bin/env bun
/**
 * Operator bridge for the loaded-skill-behavior profile, backed by a real Claude Code host
 * (task 1536 R5 evidence; NOT a shipped provider layer — design §4.2 makes the bridge operator-owned).
 *
 * One request per call (stdin JSON line, protocol of config/improvement/evaluators/loaded-skill-behavior.mjs):
 * 1. Install the SUPPLIED skill bytes as a native project skill in a fresh temp workspace — never a
 *    name lookup, so an installed skill cannot be substituted.
 * 2. Run `claude -p` there with project-only settings, no MCP, no session persistence and only the
 *    Skill tool, asking the model to invoke the skill for the case input.
 * 3. Inspect the stream-json transcript: the Skill tool must have been called with this skill's name
 *    AND the host must have injected this workspace's skill body. Otherwise exit 1 (bridge-failed).
 * 4. Report loadedSkill from re-hashing the files the host loaded, and executionIdentity from the
 *    transcript's init event (model, claude_code_version) plus a hash of the fixed host flags.
 *
 * Every raw transcript and invocation is saved under the receipts directory (argv[2] or
 * $LSB_RECEIPTS) — the inspection receipt the profile guide asks for.
 *
 * `bun bridge.mjs --identity <model>` prints the executionIdentity bindings value to freeze.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, relative } from 'node:path';

const HOST = process.env.LSB_CLAUDE ?? 'claude';
const TIMEOUT_MS = 180_000;
// Isolation flags: the settingsHash freezes exactly these, so changing them is identity drift.
const HOST_FLAGS = [
    '--setting-sources',
    'project',
    '--strict-mcp-config',
    '--no-session-persistence',
    '--tools',
    'Skill,Read', // Read: declared support files must be available in the loaded context (§4.2)
    '--permission-mode',
    'bypassPermissions',
    '--output-format',
    'stream-json',
    '--verbose',
];

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const settingsHash = (model) => sha256(JSON.stringify({ host: 'claude-code', model, flags: HOST_FLAGS }));

function hostVersion() {
    const out = spawnSync(HOST, ['--version'], { encoding: 'utf8' });
    if (out.status !== 0) fail(`cannot run ${HOST} --version`, 2, 'unsupported');
    return out.stdout.trim().split(/\s+/)[0];
}

function fail(message, code = 1, prefix = 'bridge') {
    process.stderr.write(`${prefix}: ${message}\n`);
    process.exit(code);
}

if (process.argv[2] === '--identity') {
    const model = process.argv[3] ?? fail('usage: bridge.mjs --identity <model>');
    process.stdout.write(
        `${JSON.stringify({ executor: 'claude-code', model, version: hostVersion(), settingsHash: settingsHash(model) })}\n`,
    );
    process.exit(0);
}

const request = JSON.parse(await new Response(Bun.stdin.stream()).text());
const model = request.expectedExecutionIdentity?.model ?? fail('request carries no expected model');
const receipts = process.argv[2] ?? process.env.LSB_RECEIPTS ?? fail('no receipts directory (argv[2] or LSB_RECEIPTS)');

// A native skill is one directory; support files outside the entry's directory cannot load natively.
const entryDir = posix.dirname(request.skill.entry);
const entryFile = request.skill.files.find((file) => file.path === request.skill.entry);
if (entryFile === undefined) fail('skill entry is not among the supplied files');
for (const file of request.skill.files) {
    if (!file.path.startsWith(`${entryDir}/`)) {
        fail(
            `support file ${file.path} is outside ${entryDir}; claude-code skills are one directory`,
            2,
            'unsupported',
        );
    }
}
const name = /^---\n[\s\S]*?^name:\s*(.+?)\s*$/m.exec(entryFile.content)?.[1] ?? posix.basename(entryDir);

const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'lsb-host-')));
const skillDir = join(workspace, '.claude', 'skills', name);
try {
    for (const file of request.skill.files) {
        const target = join(skillDir, relative(entryDir, file.path));
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, file.content, 'utf8');
    }
    const prompt = [
        `Invoke the "${name}" skill with the Skill tool, then follow it exactly for the input below.`,
        'Your final message must be only the JSON object the skill asks for.',
        `INPUT: ${JSON.stringify(request.input)}`,
    ].join('\n');
    const args = ['-p', prompt, '--model', model, ...HOST_FLAGS];
    const run = spawnSync(HOST, args, {
        cwd: workspace,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
    });
    const events = run.stdout
        .split('\n')
        .filter((line) => line.trim().startsWith('{'))
        .map((line) => JSON.parse(line));

    mkdirSync(receipts, { recursive: true });
    const stamp = `${request.caseId}-${request.skill.manifestHash.slice(0, 12)}-${Date.now()}`;
    writeFileSync(
        join(receipts, `${stamp}.invocation.json`),
        `${JSON.stringify({ host: HOST, args, cwd: workspace, exitCode: run.status, signal: run.signal, stderr: run.stderr }, null, 2)}\n`,
    );
    writeFileSync(join(receipts, `${stamp}.transcript.jsonl`), run.stdout);

    if (run.status !== 0) fail(`host exited ${run.status ?? run.signal}: ${run.stderr.slice(0, 300)}`);
    const init = events.find((event) => event.type === 'system' && event.subtype === 'init');
    const result = events.find((event) => event.type === 'result');
    if (init === undefined || result === undefined) fail('transcript has no init/result event');

    // Inspection: the Skill tool was called for THIS skill and the host injected THIS workspace's body.
    const blocks = events
        .filter((event) => event.type === 'assistant' || event.type === 'user')
        .flatMap((event) => (Array.isArray(event.message?.content) ? event.message.content : []));
    const invoked = blocks.some(
        (block) => block.type === 'tool_use' && block.name === 'Skill' && block.input?.skill === name,
    );
    const body = entryFile.content.replace(/^---\n[\s\S]*?\n---\n/, '').trim();
    const injected = blocks.some(
        (block) =>
            block.type === 'text' &&
            block.text.includes(`Base directory for this skill: ${skillDir}`) &&
            block.text.includes(body),
    );
    if (!invoked || !injected) fail(`skill-not-loaded: invoked=${invoked} injected=${injected} (receipt ${stamp})`);

    // Report what the host loaded: re-hash the installed files, not the request's claims.
    const files = request.skill.files.map((file) => ({
        path: file.path,
        sha256: sha256(readFileSync(join(skillDir, relative(entryDir, file.path)), 'utf8')),
    }));
    const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const manifestHash = sha256(JSON.stringify({ entry: request.skill.entry, files: sorted }));

    const text = String(result.result ?? '')
        .trim()
        .replace(/^```(?:json)?\s*|\s*```$/g, '');
    let output;
    try {
        output = JSON.parse(text);
    } catch {
        output = { unparsedHostReply: text.slice(0, 500) }; // scored as a shape violation, never fabricated
    }
    process.stdout.write(
        `${JSON.stringify({
            output,
            ...(typeof result.total_cost_usd === 'number' ? { costUsd: result.total_cost_usd } : {}),
            loadedSkill: { entry: request.skill.entry, manifestHash, files },
            executionIdentity: {
                executor: 'claude-code',
                model: init.model,
                version: init.claude_code_version,
                settingsHash: settingsHash(init.model),
            },
        })}\n`,
    );
} finally {
    rmSync(workspace, { recursive: true, force: true });
}
