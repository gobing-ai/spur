/**
 * Task 0818 R2 — the native-subagent dispatch handoff contract.
 *
 * The surviving boundary is checked with real artifacts: an answer fixture round-trips through the
 * real `spur task verdict` — which owns verdict derivation (task 1003 R2). The
 * driver-reference half of the original contract retired with the inline driver (task 1242).
 */

import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..', '..', '..');
const CLI = join(ROOT, 'apps', 'cli', 'src', 'index.ts');

// ─── Answer round-trip through the real validators ──────────────────────────

const TASK_CONTENT = `## 0818. Handoff fixture task

### Requirements

- [ ] **R1. First requirement.** Guard the thing.

### Acceptance Criteria

- [ ] AC1 (R1): the guard rejects an unsafe input.
`;

function answer(reqStatus: string, acEvidenceType: string): string {
    return [
        'Verdict: PASS',
        '',
        '### Per-Requirement Traceability',
        '| Req | Status | Evidence |',
        '| --- | --- | --- |',
        `| R1 | ${reqStatus} | \`src/guard.ts:42\` |`,
        '',
        '### Acceptance Criteria Verification',
        '| AC | Status | Evidence Type | Evidence |',
        '| --- | --- | --- | --- |',
        `| AC1 | MET | ${acEvidenceType} | \`tests/guard.test.ts:9\` |`,
        '',
    ].join('\n');
}

interface RoundTrip {
    code: number | null;
    verdict?: string;
    verdictFile: boolean;
}

function roundTrip(body: string): RoundTrip {
    const dir = mkdtempSync(join(tmpdir(), 'spur-0818-answer-'));
    // Task 1003 moved the lint into the CLI: `task verdict` resolves the task corpus
    // in-process (TaskLocator over the default docs/tasks folder) — no fake spur.
    mkdirSync(join(dir, 'docs', 'tasks'), { recursive: true });
    writeFileSync(join(dir, 'docs', 'tasks', '0818_fixture.md'), TASK_CONTENT);
    const answerPath = join(dir, 'verify-answer.txt');
    writeFileSync(answerPath, body);
    const derived = Bun.spawnSync(['bun', CLI, 'task', 'verdict', '0818', '--from-answer', answerPath, '--json'], {
        cwd: dir,
        stdout: 'pipe',
        stderr: 'pipe',
    });
    const parsed = JSON.parse(derived.stdout.toString()) as { verdict?: string };
    return {
        code: derived.exitCode,
        verdict: parsed.verdict,
        verdictFile: existsSync(join(dir, '.spur', 'run', '0818-verdict.json')),
    };
}

describe('0818 R2 — answer fixtures round-trip through the real verdict gate', () => {
    test('a contract-shaped answer is accepted without a repair pass', () => {
        const r = roundTrip(answer('MET', 'test'));
        expect(r.code).toBe(0);
        expect(r.verdict).toBe('PASS');
    });

    test('a behavioral MET AC carried only by static evidence cannot yield PASS', () => {
        const r = roundTrip(answer('MET', 'static-ref'));
        expect(r.code).not.toBe(0);
        expect(r.verdict).toBe('PARTIAL');
    });
});

// ─── 1719: a native subagent needs a declared shell tool ────────────────────

const PLUGIN_ROOT = join(import.meta.dir, '..');
const CROSS_CUTTING = join(PLUGIN_ROOT, 'skills', 'spur-dev', 'references', 'cross-cutting.md');
const DISPATCH_SURFACE = join(PLUGIN_ROOT, 'skills', 'parallel-execution', 'references', 'dispatch-surface.md');
/** Whitespace-normalized text so the assertions survive markdown re-wrapping. */
const flat = (text: string): string => text.replace(/\s+/g, ' ');

describe('1719 — dispatch capability check: the agent picked needs a shell tool', () => {
    const crossCutting = flat(readFileSync(CROSS_CUTTING, 'utf8'));

    test('R1 — eligibility asks the agent actually picked for a shell, not the agent name', () => {
        expect(crossCutting).toContain(
            'a native subagent that shares the worktree and whose own declared tools include a shell',
        );
        expect(crossCutting).toContain('**Dispatch capability check**');
        expect(crossCutting).toContain('An agent is capable when its declared tools include a **shell tool**');
        expect(crossCutting).toContain("The rule never depends on the agent's name");
    });

    test('R2 — no shell tool or an unknown tool set is a pre-dispatch failure that runs inline', () => {
        expect(crossCutting).toContain(
            'No shell tool, or a tool set the driver cannot determine, is a pre-dispatch eligibility failure',
        );
        expect(crossCutting).toContain('nothing is dispatched and the stage runs once in the host session');
    });

    test('R3 — the run-log line names the agent and the two failure reasons', () => {
        expect(crossCutting).toContain(
            'stage <id> executed inline in session <session-id> (subagent <name> not eligible: <no shell tool|tools unknown>)',
        );
    });

    test('R4 — every host has a defined tool lookup', () => {
        expect(crossCutting).toContain("**pi** — the agent file's `tools:` line");
        expect(crossCutting).toContain(
            "**Claude Code** — the agent definition's `tools:` line; a missing line means all tools",
        );
        expect(crossCutting).toContain("**any other host** — unknown unless the host exposes the agent's tool list");
    });

    test('R5 — the dispatch-surface reference points at the capability block instead of restating it', () => {
        const dispatchSurface = flat(readFileSync(DISPATCH_SURFACE, 'utf8'));
        expect(dispatchSurface).toContain('cross-cutting.md#inline-default-execution-surface');
        expect(dispatchSurface).toContain('Dispatch capability check');
    });

    test('AC4 — every agent shipped in the plugin declares Bash or has no tools line', () => {
        const dir = join(PLUGIN_ROOT, 'agents');
        const files = readdirSync(dir).filter((name) => name.endsWith('.md'));
        expect(files.length).toBeGreaterThan(0);
        for (const file of files) {
            const front = readFileSync(join(dir, file), 'utf8').split(/^---\s*$/m)[1] ?? '';
            const toolsLine = front.split('\n').find((line) => line.startsWith('tools:'));
            if (toolsLine === undefined) continue;
            expect([file, /\bBash\b/.test(toolsLine)]).toEqual([file, true]);
        }
    });
});
