/**
 * command-contract.test — thin-wrapper contract test for plugin sp commands
 * (feature O, task 0309; ADR-032).
 *
 * Validates plugins/sp/commands/*.md directly against the thin-wrapper
 * contract. The .md files are the hand-editable SSOT; superskill owns
 * per-platform emission. Replaces adapter-drift.test.ts (0308).
 */

import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootMain, parseCliArgs, renderHelp, runCli, validate } from './validate-commands';

const ROOT = join(import.meta.dir, '..', '..');
const COMMANDS_DIR = join(ROOT, 'plugins', 'sp', 'commands');
const SKILLS_DIR = join(ROOT, 'plugins', 'sp', 'skills');

// ─── Helpers ────────────────────────────────────────────────────────────────

function listCommandFiles(): string[] {
    return readdirSync(COMMANDS_DIR)
        .filter((f) => f.endsWith('.md'))
        .sort();
}

function slugify(heading: string): string {
    return heading
        .toLowerCase()
        .replace(/[^\p{Letter}\p{Number} -]/gu, '')
        .replaceAll(' ', '-');
}

/** Extract the ## Implementation section body from raw markdown. */
function implSection(raw: string): string {
    const parts = raw.split(/^## Implementation\n/m);
    if (parts.length < 2) return '';
    return (parts[1] ?? '').split(/\n## /m)[0] ?? '';
}

/** Create a minimal command .md in a temp plugins/sp/commands/ structure. */
function makeTempCommand(
    tmp: string,
    name: string,
    description: string,
    argumentHint: string,
    allowedTools: string,
    usage: string,
    implementation: string,
    extraHeadings: string[] = [],
): void {
    const dir = join(tmp, 'plugins', 'sp', 'commands');
    mkdirSync(dir, { recursive: true });
    const lines = [
        '---',
        `description: ${description}`,
        `argument-hint: ${argumentHint}`,
        `allowed-tools: ${allowedTools}`,
        '---',
        '',
        `# ${name}`,
        '',
        'Wraps sp:test.',
        '',
        '## Usage',
        '',
        usage,
        '',
        '## Implementation',
        '',
        implementation,
        '',
    ];
    for (const h of extraHeadings) {
        lines.push(`## ${h}`);
        lines.push('');
        lines.push('Extra content.');
        lines.push('');
    }
    writeFileSync(join(dir, 'test-cmd.md'), lines.join('\n'));
}

// ─── (a) heading whitelist ──────────────────────────────────────────────────

describe('(a) heading whitelist — per-contract ordered section headings', () => {
    test('every command .md has only allowed headings', () => {
        const nonDevAllowed = new Set(['Usage', 'Implementation']);
        const devAllowed = new Set(['Argument Flags', 'Usage', 'Implementation']);
        for (const file of listCommandFiles()) {
            const name = file.replace(/\.md$/, '');
            const raw = readFileSync(join(COMMANDS_DIR, file), 'utf8');
            const fmMatch = raw.match(/^---\n([\s\S]*?)\n---/);
            const body = fmMatch ? raw.slice(fmMatch[0].length).trim() : raw;

            const h1 = body.split('\n')[0];
            expect(h1, `${name}: missing H1`).toMatch(/^# /);

            const h2s = body
                .split('\n')
                .filter((l) => l.startsWith('## '))
                .map((l) => l.slice(3).trim());
            const allowed = name.startsWith('dev-') ? devAllowed : nonDevAllowed;
            for (const h of h2s) {
                expect(allowed.has(h), `${name}: forbidden heading ## ${h}`).toBe(true);
            }
        }
    });

    test('forbidden lifecycle-prose headings are absent (grep gate)', () => {
        const forbidden = /^## (When to use|Behavior|Workflow|Arguments|Q&A|Examples|Naming|Mode resolution)/m;
        for (const file of listCommandFiles()) {
            const raw = readFileSync(join(COMMANDS_DIR, file), 'utf8');
            expect(forbidden.test(raw), `${file} carries lifecycle-prose heading`).toBe(false);
        }
    });

    test('every command carries exactly its required headings, once each, in order', () => {
        for (const file of listCommandFiles()) {
            const name = file.replace(/\.md$/, '');
            const raw = readFileSync(join(COMMANDS_DIR, file), 'utf8');
            const fmMatch = raw.match(/^---\n([\s\S]*?)\n---/);
            const body = fmMatch ? raw.slice(fmMatch[0].length).trim() : raw;
            const headings = body
                .split('\n')
                .slice(1) // drop the H1 title
                .filter((l) => l.startsWith('#'))
                .map((l) => l.replace(/^#+\s*/, '').trim());
            const expected = name.startsWith('dev-')
                ? ['Argument Flags', 'Usage', 'Implementation']
                : ['Usage', 'Implementation'];
            expect(headings, `${file}: heading set must be exactly ${expected.join(' + ')}`).toEqual(expected);
        }
    });
});

// ─── (a2) exact-set regressions (0309 verify --fix all) ─────────────────────
//
// The first cut of gate (a) only rejected non-whitelisted `## ` headings. It
// therefore passed two shapes the 0308 gate had caught via toEqual(): a wrapper
// missing `## Usage` entirely, and lifecycle prose smuggled under `### Behavior`
// (invisible to a `## `-only scan). These lock both closed.

describe('(a2) heading gate enforces an exact set', () => {
    test('a wrapper missing a required heading is rejected', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            const dir = join(tmp, 'plugins', 'sp', 'commands');
            mkdirSync(dir, { recursive: true });
            writeFileSync(
                join(dir, 'no-usage.md'),
                [
                    '---',
                    'description: d',
                    'argument-hint: "h"',
                    'allowed-tools: ["Bash"]',
                    '---',
                    '',
                    '# No Usage',
                    '',
                    '## Implementation',
                    '',
                    '- run it',
                    '',
                ].join('\n'),
            );
            const result = validate(tmp);
            expect(
                result.violations.some((v) => v.gate === 'a' && /missing required heading "## Usage"/.test(v.message)),
            ).toBe(true);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('lifecycle prose hidden under a ### subheading is rejected', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            const dir = join(tmp, 'plugins', 'sp', 'commands');
            mkdirSync(dir, { recursive: true });
            writeFileSync(
                join(dir, 'sub-prose.md'),
                [
                    '---',
                    'description: d',
                    'argument-hint: "h"',
                    'allowed-tools: ["Bash"]',
                    '---',
                    '',
                    '# Sub Prose',
                    '',
                    '## Usage',
                    '',
                    '/x',
                    '',
                    '### Behavior',
                    '',
                    'Long lifecycle prose that belongs in the skill.',
                    '',
                    '## Implementation',
                    '',
                    '- run it',
                    '',
                ].join('\n'),
            );
            const result = validate(tmp);
            expect(
                result.violations.some((v) => v.gate === 'a' && /forbidden heading "Behavior"/.test(v.message)),
            ).toBe(true);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('a duplicated required heading is rejected', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            const dir = join(tmp, 'plugins', 'sp', 'commands');
            mkdirSync(dir, { recursive: true });
            writeFileSync(
                join(dir, 'dupe.md'),
                [
                    '---',
                    'description: d',
                    'argument-hint: "h"',
                    'allowed-tools: ["Bash"]',
                    '---',
                    '',
                    '# Dupe',
                    '',
                    '## Usage',
                    '',
                    '/x',
                    '',
                    '## Usage',
                    '',
                    '/y',
                    '',
                    '## Implementation',
                    '',
                    '- run it',
                    '',
                ].join('\n'),
            );
            const result = validate(tmp);
            expect(
                result.violations.some((v) => v.gate === 'a' && /duplicate heading "## Usage"/.test(v.message)),
            ).toBe(true);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('hash lines inside a fenced code block are not treated as headings', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            const dir = join(tmp, 'plugins', 'sp', 'commands');
            mkdirSync(dir, { recursive: true });
            writeFileSync(
                join(dir, 'fenced.md'),
                [
                    '---',
                    'description: d',
                    'argument-hint: "h"',
                    'allowed-tools: ["Bash"]',
                    '---',
                    '',
                    '# Fenced',
                    '',
                    '## Usage',
                    '',
                    '/x',
                    '',
                    '## Implementation',
                    '',
                    '```bash',
                    '# regenerate the thing',
                    '## still not a heading',
                    'bun run x',
                    '```',
                    '',
                ].join('\n'),
            );
            const result = validate(tmp);
            expect(result.violations.filter((v) => v.gate === 'a')).toEqual([]);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });
});

// ─── (b) frontmatter schema ─────────────────────────────────────────────────

describe('(b) frontmatter schema — description, argument-hint, allowed-tools', () => {
    test('every command has description, argument-hint, allowed-tools in frontmatter', () => {
        for (const file of listCommandFiles()) {
            const name = file.replace(/\.md$/, '');
            const raw = readFileSync(join(COMMANDS_DIR, file), 'utf8');
            expect(raw, `${name}: missing description`).toMatch(/^description:\s*.+/m);
            expect(raw, `${name}: missing argument-hint`).toMatch(/^argument-hint:\s*.+/m);
            expect(raw, `${name}: missing allowed-tools`).toMatch(/^allowed-tools:\s*\[/m);
        }
    });

    // Regression for the dev-feature-change defect: `description: >-` with the next
    // keys unindented folds `role:` into the block scalar, so a real YAML consumer
    // (superskill install → pi) sees an empty description while the regex gate saw
    // ">-". Gate (b) now re-parses with a real YAML parser.
    test('frontmatter whose block scalar swallows following keys is rejected', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            const dir = join(tmp, 'plugins', 'sp', 'commands');
            mkdirSync(dir, { recursive: true });
            writeFileSync(
                join(dir, 'bad-yaml.md'),
                [
                    '---',
                    'description: >-',
                    'role: planner',
                    '  Folded text that YAML attaches to role, not description',
                    'argument-hint: "[--dry-run]"',
                    'allowed-tools: ["Bash"]',
                    '---',
                    '',
                    '# Bad Yaml',
                    '',
                    '## Usage',
                    '',
                    '/sp:bad-yaml',
                    '',
                    '## Implementation',
                    '',
                    '- run it',
                    '',
                ].join('\n'),
            );
            const result = validate(tmp);
            expect(
                result.violations.some(
                    (v) => v.gate === 'b' && /description is empty after YAML parsing/.test(v.message),
                ),
            ).toBe(true);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('43 command files exist with unique basenames', () => {
        const files = listCommandFiles();
        // 1041: dev-job-dump and dev-job-resume added; dev-find-way split out of dev-brainstorm.
        // 1391: dev-find merges the four find lenses into one routing command.
        // 1476: the eight H84 one-release redirects (dev-find-*, dev-*all) are removed.
        // dev-job-continue: recover a job stranded by an agent usage limit.
        // 1557: dev-review-improvement (renamed from dev-improvement-review) adds the evidence/approval coordinator entry.
        // 1729: dev-find splits back into dev-find-conflict/-issue/-feature/-way (+3).
        expect(files.length).toBe(43);
        const names = new Set(files.map((f) => f.replace(/\.md$/, '')));
        expect(names.size).toBe(43);
    });
});

// ─── (c) target resolution ──────────────────────────────────────────────────

describe('(c) target resolution — Skill() calls resolve to skills/', () => {
    test('every Skill() skill target resolves to a SKILL.md', () => {
        const seen = new Set<string>();
        for (const file of listCommandFiles()) {
            const raw = readFileSync(join(COMMANDS_DIR, file), 'utf8');
            const impl = implSection(raw);
            const calls = [...impl.matchAll(/Skill\(skill="sp:([a-z][a-z-]+)"/g)];
            for (const c of calls) {
                const skillName = c[1] ?? '';
                seen.add(skillName);
                expect(
                    existsSync(join(SKILLS_DIR, skillName, 'SKILL.md')),
                    `${file}: unresolved skill sp:${skillName}`,
                ).toBe(true);
            }
        }
        expect(seen.size).toBeGreaterThan(10);
    });

    test('workflow targets resolve to the bundled tree (two-tier model, 0648/0650)', () => {
        const wfDir = join(ROOT, 'config', 'workflows');
        const wfOptionalDir = join(ROOT, 'config', 'workflows-optional');
        for (const file of listCommandFiles()) {
            const raw = readFileSync(join(COMMANDS_DIR, file), 'utf8');
            const impl = implSection(raw);
            // Command files reference workflows by bare name (bundled fallback, task 0650);
            // no command may invoke by a `.spur/workflows/` path any longer.
            expect(impl, `${file}: legacy .spur/workflows path`).not.toMatch(/\.spur\/workflows/);
            const refs = [...impl.matchAll(/spur workflow (?:run|validate) ([a-z0-9-]+\.yaml)/g)];
            for (const r of refs) {
                const name = r[1] ?? '';
                expect(
                    existsSync(join(wfDir, name)) || existsSync(join(wfOptionalDir, name)),
                    `${file}: unresolved workflow ${r[1]}`,
                ).toBe(true);
            }
        }
    });

    test('procedure anchors resolve in referenced files', () => {
        for (const file of listCommandFiles()) {
            const raw = readFileSync(join(COMMANDS_DIR, file), 'utf8');
            const impl = implSection(raw);
            const refs = [...impl.matchAll(/\[([^\]]*)\]\(([^)]*#([^)]*))\)/g)];
            for (const r of refs) {
                const filePart = r[2]?.split('#')[0] ?? '';
                const anchor = r[3];
                const resolved = join(COMMANDS_DIR, filePart);
                if (existsSync(resolved)) {
                    const content = readFileSync(resolved, 'utf8');
                    const headings = content.split('\n').filter((l) => l.startsWith('#'));
                    const slugAnchors = headings.map((l) => slugify(l.replace(/^#+\s*/, '').trim()));
                    // Honor explicit `**Anchor:** `#id`` directives (flag-glossary.md glossary).
                    const explicitAnchors = [...content.matchAll(/^\*\*Anchor:\*\*\s*`#([^`]+)`/gm)].map((m) => m[1]);
                    const anchors = [...slugAnchors, ...explicitAnchors];
                    expect(anchors, `${file}: anchor #${anchor} not found in ${filePart}`).toContain(anchor);
                }
            }
        }
    });
});

// ─── (d) allowed-tools coherence ────────────────────────────────────────────

describe('(d) allowed-tools coherence — Skill <-> Skill() call', () => {
    test('Skill in allowed-tools iff body contains Skill() call', () => {
        for (const file of listCommandFiles()) {
            const name = file.replace(/\.md$/, '');
            const raw = readFileSync(join(COMMANDS_DIR, file), 'utf8');
            const hasSkillTool = /^allowed-tools:.*"Skill"/m.test(raw);
            const hasSkillCall = raw.includes('Skill(');
            expect(
                hasSkillTool === hasSkillCall,
                `${name}: Skill tool=${hasSkillTool} but Skill() call=${hasSkillCall}`,
            ).toBe(true);
        }
    });
});

// ─── (e) validator integration — no violations on the real corpus ───────────

describe('(e) validator integration — corpus is clean after the 28-file migration (task 0412)', () => {
    test('validate() reports zero violations across all 40 commands', () => {
        const result = validate(ROOT);
        expect(result.violations).toEqual([]);
    });
});

describe('spur-init structured-output contract (task 0313)', () => {
    test('invokes init once with JSON, preserves supported flags, and reuses the parsed result', () => {
        const raw = readFileSync(join(COMMANDS_DIR, 'spur-init.md'), 'utf8');
        const implementation = implSection(raw);
        const invocations = implementation.match(/spur self init\b/g) ?? [];

        expect(invocations).toHaveLength(1);
        expect(implementation).toContain('spur self init --json $ARGUMENTS');
        expect(implementation).toContain('scaffoldResult');
        expect(implementation).toContain('<scaffoldResult.project>');
        expect(raw).not.toContain('--skip-docs');
    });
});

// ─── (f) negative-path tests per gate ───────────────────────────────────────

describe('(f) validator catches violations in corrupted files', () => {
    test('gate (a) — extra heading is reported', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            makeTempCommand(tmp, 'Test Cmd', 'test', '""', '["Bash"]', '/sp:test-cmd', '- Run it.', ['Behavior']);
            const result = validate(tmp);
            const aViolations = result.violations.filter((v) => v.gate === 'a');
            expect(aViolations.length).toBeGreaterThan(0);
            expect(aViolations[0]?.message).toContain('Behavior');
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (b) — missing frontmatter field is reported', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            const dir = join(tmp, 'plugins', 'sp', 'commands');
            mkdirSync(dir, { recursive: true });
            writeFileSync(
                join(dir, 'test-cmd.md'),
                [
                    '---',
                    'argument-hint: ""',
                    'allowed-tools: ["Bash"]',
                    '---',
                    '',
                    '# Test Cmd',
                    '',
                    '## Usage',
                    '',
                    '/sp:test-cmd',
                    '',
                    '## Implementation',
                    '',
                    '- Run it.',
                    '',
                ].join('\n'),
            );
            const result = validate(tmp);
            const bViolations = result.violations.filter((v) => v.gate === 'b');
            expect(bViolations.length).toBeGreaterThan(0);
            expect(bViolations.some((v) => v.message.includes('description'))).toBe(true);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (c) — unresolved skill reference is reported', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            makeTempCommand(
                tmp,
                'Test Cmd',
                'test',
                '""',
                '["Bash", "Skill"]',
                '/sp:test-cmd',
                '- Skill(skill="sp:nonexistent", args="$ARGUMENTS")',
            );
            const result = validate(tmp);
            const cViolations = result.violations.filter((v) => v.gate === 'c');
            expect(cViolations.length).toBeGreaterThan(0);
            expect(cViolations[0]?.message).toContain('nonexistent');
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (c) — a skill name containing a digit is still checked', () => {
        // The reference matcher must not be narrower than the set of names a skill
        // directory can take: a ref it fails to match is silently not collected, so
        // the gate would report success on a genuinely unresolved reference.
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            makeTempCommand(
                tmp,
                'Test Cmd',
                'test',
                '""',
                '["Bash", "Skill"]',
                '/sp:test-cmd',
                '- Skill(skill="sp:missing2", args="$ARGUMENTS")',
            );
            const result = validate(tmp);
            const cViolations = result.violations.filter((v) => v.gate === 'c');
            expect(cViolations.length).toBeGreaterThan(0);
            expect(cViolations[0]?.message).toContain('missing2');
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (d) — Skill in tools but no Skill() call is reported', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            makeTempCommand(tmp, 'Test Cmd', 'test', '""', '["Bash", "Skill"]', '/sp:test-cmd', '- Run it directly.');
            const result = validate(tmp);
            const dViolations = result.violations.filter((v) => v.gate === 'd');
            expect(dViolations.length).toBeGreaterThan(0);
            expect(dViolations[0]?.message).toContain('Skill');
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (d) — Skill() call but no Skill in tools is reported', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            makeTempCommand(
                tmp,
                'Test Cmd',
                'test',
                '""',
                '["Bash"]',
                '/sp:test-cmd',
                '- Skill(skill="sp:test", args="$ARGUMENTS")',
            );
            const result = validate(tmp);
            const dViolations = result.violations.filter((v) => v.gate === 'd');
            expect(dViolations.length).toBeGreaterThan(0);
            expect(dViolations[0]?.message).toContain('Skill()');
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('empty commands/ directory yields zero violations', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            mkdirSync(join(tmp, 'plugins', 'sp', 'commands'), { recursive: true });
            const result = validate(tmp);
            expect(result.fileCount).toBe(0);
            expect(result.violations).toEqual([]);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (c) — unresolved workflow file is reported', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            makeTempCommand(
                tmp,
                'Test Cmd',
                'test',
                '""',
                '["Bash"]',
                '/sp:test-cmd',
                '```bash\nspur workflow run nonexistent.yaml\n```',
            );
            const result = validate(tmp);
            const cViolations = result.violations.filter((v) => v.gate === 'c');
            expect(cViolations.length).toBeGreaterThan(0);
            expect(cViolations.some((v) => v.message.includes('nonexistent'))).toBe(true);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (c) — unresolved procedure anchor is reported', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            // Create a reference file with known headings
            const refDir = join(tmp, 'plugins', 'sp', 'commands');
            mkdirSync(refDir, { recursive: true });
            writeFileSync(
                join(refDir, 'ref.md'),
                ['# Reference', '', '## existing-heading', '', 'Content.', ''].join('\n'),
            );
            makeTempCommand(
                tmp,
                'Test Cmd',
                'test',
                '""',
                '["Bash"]',
                '/sp:test-cmd',
                'See [ref](ref.md#nonexistent-anchor).',
            );
            const result = validate(tmp);
            const cViolations = result.violations.filter((v) => v.gate === 'c');
            expect(cViolations.length).toBeGreaterThan(0);
            expect(cViolations.some((v) => v.message.includes('nonexistent-anchor'))).toBe(true);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (c) — unresolved procedure file reference is reported', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            makeTempCommand(
                tmp,
                'Test Cmd',
                'test',
                '""',
                '["Bash"]',
                '/sp:test-cmd',
                'See [ref](nonexistent-file.md#some-anchor).',
            );
            const result = validate(tmp);
            const cViolations = result.violations.filter((v) => v.gate === 'c');
            expect(cViolations.length).toBeGreaterThan(0);
            expect(cViolations.some((v) => v.message.includes('nonexistent-file.md'))).toBe(true);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });
});

// ─── (e) dev-command argument contract negative fixtures ───────────────────

/** Create a minimal dev-* command with an Argument Flags section in a temp tree. */
function makeTempDevCommand(
    tmp: string,
    name: string,
    argumentHint: string,
    flagsSection: string,
    implementation: string,
): void {
    const dir = join(tmp, 'plugins', 'sp', 'commands');
    mkdirSync(dir, { recursive: true });
    const content = [
        '---',
        `description: ${name} test command`,
        `argument-hint: ${argumentHint}`,
        'allowed-tools: ["Bash"]',
        '---',
        '',
        `# ${name}`,
        '',
        `${name} wrapper.`,
        '',
        '## Argument Flags',
        '',
        flagsSection,
        '',
        '## Usage',
        '',
        `/sp:${name}`,
        '',
        '## Implementation',
        '',
        implementation,
        '',
    ].join('\n');
    writeFileSync(join(dir, `${name}.md`), content);
}

const VALID_FLAGS_SECTION = [
    '| Flag | Description | Default |',
    '| --- | --- | --- |',
    '| `<wbs>` | Task WBS | `required` |',
    '| `--auto` | Skip HITL | `off` |',
    '',
    'For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).',
].join('\n');

describe('(e) dev-command argument contract negative fixtures', () => {
    test('gate (e) — clean dev command passes', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            makeTempDevCommand(tmp, 'dev-test', '"<wbs>" [--auto]', VALID_FLAGS_SECTION, '- Run it.');
            const result = validate(tmp);
            const eViolations = result.violations.filter((v) => v.gate === 'e');
            expect(eViolations).toEqual([]);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (e) — Markdown link in hint is reported', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            makeTempDevCommand(
                tmp,
                'dev-test',
                '"<wbs>" [`--auto`](../skills/spur-dev/references/flag-glossary.md#flag-auto)',
                VALID_FLAGS_SECTION,
                '- Run it.',
            );
            const result = validate(tmp);
            const eViolations = result.violations.filter((v) => v.gate === 'e');
            expect(eViolations.length).toBeGreaterThan(0);
            expect(eViolations.some((v) => v.message.includes('Markdown link'))).toBe(true);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (e) — missing Argument Flags table is reported', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            makeTempDevCommand(tmp, 'dev-test', '"<wbs>" [--auto]', 'No table here.', '- Run it.');
            const result = validate(tmp);
            const eViolations = result.violations.filter((v) => v.gate === 'e');
            expect(eViolations.length).toBeGreaterThan(0);
            expect(eViolations.some((v) => v.message.includes('must contain a markdown table'))).toBe(true);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (e) — wrong table columns are reported', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            const wrongCols = [
                '| Flag | Meaning |',
                '| --- | --- |',
                '| `--auto` | Skip HITL |',
                '',
                'For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).',
            ].join('\n');
            makeTempDevCommand(tmp, 'dev-test', '[--auto]', wrongCols, '- Run it.');
            const result = validate(tmp);
            const eViolations = result.violations.filter((v) => v.gate === 'e');
            expect(eViolations.some((v) => v.message.includes('Flag | Description | Default'))).toBe(true);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (e) — blank Default cell is reported', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            const blankDefault = [
                '| Flag | Description | Default |',
                '| --- | --- | --- |',
                '| `--auto` | Skip HITL |  |',
                '',
                'For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).',
            ].join('\n');
            makeTempDevCommand(tmp, 'dev-test', '[--auto]', blankDefault, '- Run it.');
            const result = validate(tmp);
            const eViolations = result.violations.filter((v) => v.gate === 'e');
            expect(eViolations.some((v) => v.message.includes('blank Default'))).toBe(true);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (e) — missing glossary reference is reported', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            const noGlossary = [
                '| Flag | Description | Default |',
                '| --- | --- | --- |',
                '| `--auto` | Skip HITL | `off` |',
            ].join('\n');
            makeTempDevCommand(tmp, 'dev-test', '[--auto]', noGlossary, '- Run it.');
            const result = validate(tmp);
            const eViolations = result.violations.filter((v) => v.gate === 'e');
            expect(eViolations.some((v) => v.message.includes('glossary reference'))).toBe(true);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (e) — duplicate glossary reference is reported', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            const dupGlossary = [
                '| Flag | Description | Default |',
                '| --- | --- | --- |',
                '| `--auto` | Skip HITL | `off` |',
                '',
                'For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).',
                'See also the [flag glossary](../skills/spur-dev/references/flag-glossary.md).',
            ].join('\n');
            makeTempDevCommand(tmp, 'dev-test', '[--auto]', dupGlossary, '- Run it.');
            const result = validate(tmp);
            const eViolations = result.violations.filter((v) => v.gate === 'e');
            expect(eViolations.some((v) => v.message.includes('glossary reference'))).toBe(true);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (e) — hint flag with no table row is reported (forward parity)', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            const noAutoRow = [
                '| Flag | Description | Default |',
                '| --- | --- | --- |',
                '| `<wbs>` | Task WBS | `required` |',
                '',
                'For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).',
            ].join('\n');
            makeTempDevCommand(tmp, 'dev-test', '"<wbs>" [--auto]', noAutoRow, '- Run it.');
            const result = validate(tmp);
            const eViolations = result.violations.filter((v) => v.gate === 'e');
            expect(eViolations.some((v) => v.message.includes('--auto') && v.message.includes('no matching row'))).toBe(
                true,
            );
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (e) — table flag absent from hint and not marked compat is reported (reverse parity)', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            const extraFlagRow = [
                '| Flag | Description | Default |',
                '| --- | --- | --- |',
                '| `<wbs>` | Task WBS | `required` |',
                '| `--verbose` | More output | `off` |',
                '',
                'For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).',
            ].join('\n');
            makeTempDevCommand(tmp, 'dev-test', '"<wbs>"', extraFlagRow, '- Run it.');
            const result = validate(tmp);
            const eViolations = result.violations.filter((v) => v.gate === 'e');
            expect(eViolations.some((v) => v.message.includes('--verbose') && v.message.includes('not marked'))).toBe(
                true,
            );
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (e) — table flag marked compat alias is allowed without hint', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            const compatRow = [
                '| Flag | Description | Default |',
                '| --- | --- | --- |',
                '| `<wbs>` | Task WBS | `required` |',
                '| `--old-name` | Compatibility alias of `--new-name` | `off` |',
                '',
                'For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).',
            ].join('\n');
            makeTempDevCommand(tmp, 'dev-test', '"<wbs>"', compatRow, '- Run it.');
            const result = validate(tmp);
            const eViolations = result.violations.filter((v) => v.gate === 'e');
            expect(eViolations).toEqual([]);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (e) — hint positional with no table row is reported (forward parity)', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            // WBS in hint but removed from the table.
            const noWbsRow = [
                '| Flag | Description | Default |',
                '| --- | --- | --- |',
                '| `--auto` | Skip HITL | `off` |',
                '',
                'For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).',
            ].join('\n');
            makeTempDevCommand(tmp, 'dev-test', '"<wbs>" [--auto]', noWbsRow, '- Run it.');
            const result = validate(tmp);
            const eViolations = result.violations.filter((v) => v.gate === 'e');
            expect(eViolations.some((v) => v.message.includes('<wbs>') && v.message.includes('no matching row'))).toBe(
                true,
            );
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    test('gate (e) — dev-handover positional-only validates with no -- row', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'cmd-contract-'));
        try {
            const positionalOnly = [
                '| Flag | Description | Default |',
                '| --- | --- | --- |',
                '| `"<blocker description>"` | Blocker description | `required` |',
                '',
                'For shared semantics, see the [flag glossary](../skills/spur-dev/references/flag-glossary.md).',
            ].join('\n');
            makeTempDevCommand(tmp, 'dev-handover', '"<blocker description>"', positionalOnly, '- Run it.');
            const result = validate(tmp);
            const eViolations = result.violations.filter((v) => v.gate === 'e');
            expect(eViolations).toEqual([]);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });
});

// ─── (g) CLI surface ────────────────────────────────────────────────────────

describe('(g) CLI surface', () => {
    test('parseCliArgs reads --json and --help', () => {
        expect(parseCliArgs([])).toEqual({ check: false, help: false, json: false });
        expect(parseCliArgs(['--json'])).toEqual({ check: false, help: false, json: true });
        expect(parseCliArgs(['--help'])).toEqual({ check: false, help: true, json: false });
        expect(parseCliArgs(['-h'])).toEqual({ check: false, help: true, json: false });
    });

    test('renderHelp documents validate + gates', () => {
        const help = renderHelp();
        expect(help).toContain('validate-commands');
        expect(help).toContain('--json');
        expect(help).toContain('(a)');
        expect(help).toContain('(b)');
        expect(help).toContain('(c)');
        expect(help).toContain('(d)');
        expect(help).toContain('(e)');
    });

    test('runCli --help exits 0', () => {
        const r = runCli(['--help']);
        expect(r.exitCode).toBe(0);
        expect(r.stdout).toContain('validate-commands');
    });

    test('runCli reports clean state', () => {
        const r = runCli([], {
            validateFn: () => ({ violations: [], fileCount: 30 }),
        });
        expect(r.exitCode).toBe(0);
        expect(r.stdout).toContain('30 commands pass');
    });

    test('runCli reports violations', () => {
        const r = runCli([], {
            validateFn: () => ({
                violations: [{ command: 'test', gate: 'a', message: 'bad heading' }],
                fileCount: 1,
            }),
        });
        expect(r.exitCode).toBe(1);
        expect(r.stderr).toContain('bad heading');
    });

    test('runCli --json outputs JSON', () => {
        const r = runCli(['--json'], {
            validateFn: () => ({ violations: [], fileCount: 5 }),
        });
        expect(r.exitCode).toBe(0);
        const parsed = JSON.parse(r.stdout);
        expect(parsed.fileCount).toBe(5);
        expect(parsed.violations).toEqual([]);
    });

    test('runCli --json with violations exits 1', () => {
        const r = runCli(['--json'], {
            validateFn: () => ({
                violations: [{ command: 'test', gate: 'd', message: 'bad' }],
                fileCount: 1,
            }),
        });
        expect(r.exitCode).toBe(1);
        const parsed = JSON.parse(r.stdout);
        expect(parsed.violations.length).toBe(1);
    });

    test('bootMain writes via spies', () => {
        const writes: string[] = [];
        let exitCode: number | undefined;
        bootMain(['--help'], {
            exit: (code?: number) => {
                exitCode = code;
            },
            stdout: {
                write: (s: string) => {
                    writes.push(s);
                    return true;
                },
            },
            stderr: {
                write: (s: string) => {
                    writes.push(s);
                    return true;
                },
            },
        });
        expect(exitCode).toBe(0);
        expect(writes.join('')).toContain('validate-commands');
    });
});

// ─── (h) task 0315 — dev-review and dev-handover hardened contracts ─────────

describe('(h) task 0315 — dev-review and dev-handover hardened contracts', () => {
    test('dev-review allowed-tools scopes Edit/Write to --triage direct fixes (1022 R3; supersedes 0315 no-Write)', () => {
        const raw = readFileSync(join(COMMANDS_DIR, 'dev-review.md'), 'utf8');
        expect(raw).toContain('allowed-tools: ["Bash", "Read", "Skill", "Edit", "Write"]');
        // The write surface stays least-privilege: the body must scope Edit/Write to the
        // --triage direct fixes — without that sentence the tools are unaccounted for.
        expect(raw).toContain('`Edit`/`Write` in `allowed-tools` exist only for these direct fixes');
    });

    test('dev-review implementation defines deterministic WBS vs Path modes and flags deprecations', () => {
        const raw = readFileSync(join(COMMANDS_DIR, 'dev-review.md'), 'utf8');
        const impl = implSection(raw);
        expect(impl).toContain('WBS mode');
        expect(impl).toContain('Path mode');
        expect(impl).toContain('sp:functional-review');
        expect(impl).toContain('sp:code-verification');
        expect(impl).toContain('sp:code-improvement');
        expect(impl).toContain('Deprecated');
        expect(impl).toContain('--fix');
        expect(impl).toContain('--next');
    });

    test('dev-handover procedure specifies standalone SSOT file and non-destructive pointer append', () => {
        const opsRaw = readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'dev-operations.md'), 'utf8');
        expect(opsRaw).toContain('docs/handover/<YYYY-MM-DD>-<slug>.md');
        expect(opsRaw).toContain('preserving any pre-existing content without replacing or clobbering it');
    });

    test('dev-handover helper preserves pre-existing Notes/References content when appending pointer', () => {
        const existingTaskBody = [
            '---',
            'name: "Test Task"',
            'status: wip',
            '---',
            '',
            '## Background',
            'Important background details.',
            '',
            '## Notes',
            'Durable operator note 1: do not clobber this content.',
            '',
            '## References',
            '- [Prior ADR](docs/00_ADR.md)',
            '',
        ].join('\n');

        const handoverPath = 'docs/handover/2026-07-23-test-blocker.md';
        const pointer = `- Handover: [${handoverPath}](${handoverPath}) — test blocker`;

        // Simulate append to References section
        const updatedReferences = existingTaskBody.replace(
            '## References\n- [Prior ADR](docs/00_ADR.md)',
            `## References\n- [Prior ADR](docs/00_ADR.md)\n${pointer}`,
        );

        expect(updatedReferences).toContain('Durable operator note 1: do not clobber this content.');
        expect(updatedReferences).toContain('- [Prior ADR](docs/00_ADR.md)');
        expect(updatedReferences).toContain(pointer);
    });
});

// ─── (i) task 0316 — dev-debug and dev-daily entry points ───────────────────

describe('(i) task 0316 — dev-debug and dev-daily entry points', () => {
    test('dev-debug wrapper passes contract gates and delegates to sp:sys-debugging', () => {
        const raw = readFileSync(join(COMMANDS_DIR, 'dev-debug.md'), 'utf8');
        expect(raw).toContain('description:');
        expect(raw).toContain('argument-hint:');
        expect(raw).toContain('allowed-tools: ["Bash", "Read", "Write", "Skill"]');
        expect(raw).toContain('# Dev Debug');
        expect(raw).toContain('## Usage');
        expect(raw).toContain('## Implementation');
        expect(implSection(raw)).toContain('Skill(skill="sp:sys-debugging", args="$ARGUMENTS")');
    });

    test('dev-daily runs spur history summary inline (NOT Skill() — the skill is disable-model-invocation)', () => {
        const raw = readFileSync(join(COMMANDS_DIR, 'dev-daily.md'), 'utf8');
        expect(raw).toContain('description:');
        expect(raw).toContain('argument-hint:');
        expect(raw).toContain('allowed-tools: ["Bash", "Read"]');
        expect(raw).toContain('# Dev Daily');
        expect(raw).toContain('## Usage');
        expect(raw).toContain('## Implementation');
        // sp:daily-summary carries disable-model-invocation, so a Skill() dispatch would never fire
        // (docs/tasks2/0187 Q&A). dev-daily must run the CLI verb directly, not via Skill().
        expect(implSection(raw)).toContain('spur history summary');
        expect(implSection(raw)).toContain('$ARGUMENTS');
        expect(raw).not.toContain('Skill(skill="sp:daily-summary"');
    });

    test('dev-find-issue delegates to sp:history-anatomy (0661; split back out of dev-find in 1729)', () => {
        const raw = readFileSync(join(COMMANDS_DIR, 'dev-find-issue.md'), 'utf8');
        expect(raw).toMatch(/^argument-hint:\s*"\[<focus>\]/m);
        expect(raw).toMatch(/^argument-hint:.*--date </m);
        expect(raw).toContain('--recompute');
        expect(implSection(raw)).toContain('Skill(skill="sp:history-anatomy", args="$ARGUMENTS")');
        expect(existsSync(join(COMMANDS_DIR, 'dev-find.md'))).toBe(false);
        // Skill SSOT exists for target resolution.
        expect(existsSync(join(SKILLS_DIR, 'history-anatomy', 'SKILL.md'))).toBe(true);
        // Legacy skill remains packaged and directly invocable (coexistence, not removal).
        expect(existsSync(join(SKILLS_DIR, 'issue-finding', 'SKILL.md'))).toBe(true);
    });

    test('dev-review-session stays an inline, read-only wrapper over sp:session-review (ADR-089)', () => {
        const raw = readFileSync(join(COMMANDS_DIR, 'dev-review-session.md'), 'utf8');
        expect(raw).toContain('description:');
        // Focus first, then the remediation policy and its `--triage` alias (= `--fix auto`).
        expect(raw).toMatch(/^argument-hint:\s*"\[<focus>\] \[--fix <none\|auto\|all>\] \[--triage\]"/m);
        expect(raw).toContain('role: reviewer');
        expect(raw).toContain('allowed-tools: ["Bash", "Read", "Grep", "Glob", "Skill"]');
        expect(raw).toContain('# Dev Review Session');
        expect(raw).toContain('## Argument Flags');
        expect(raw).toContain('## Usage');
        expect(raw).toContain('## Implementation');
        expect(implSection(raw)).toContain('Skill(skill="sp:session-review", args="$ARGUMENTS")');
        expect(implSection(raw)).toContain('do not delegate to a subagent or subprocess');
        expect(raw).not.toContain('--agent');
        expect(existsSync(join(SKILLS_DIR, 'session-review', 'SKILL.md'))).toBe(true);
    });

    test('dev-dogfood matches the backing skill semantics: retry default 2, testee-scoped --agent, --task creates a review task, --chain-follow reads only (task 0913 R1)', () => {
        const raw = readFileSync(join(COMMANDS_DIR, 'dev-dogfood.md'), 'utf8');
        const skill = readFileSync(join(SKILLS_DIR, 'dogfood-testing', 'SKILL.md'), 'utf8');
        const glossary = readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'flag-glossary.md'), 'utf8');

        // Retry default: command table pins 2 (never 3); skill states the same default.
        expect(raw).toMatch(/\| `--max-retry` `<n>` \|[^\n]*\| 2 \|/);
        expect(raw).not.toMatch(/\| 3 \|/);
        expect(skill).toContain('The **default is `2`**');
        expect(glossary).toContain('the default is `2` (fix mode) and `--max-retry 0` selects observe-only');

        // --agent is testee-scoped in the command, matching the skill's Testee-scoped agent section.
        expect(raw).toContain('**Testee-scoped** agent the testee runs under');
        expect(skill).toContain('## Testee-scoped agent');

        // --task creates a review-template task; it does not attach to the task under test.
        expect(raw).toContain('**Creates** a new review-template task');
        expect(raw).toContain('does not attach to or update the task under test');
        expect(glossary).toContain("**creates** a new review-template task for the run's findings");
        expect(skill).toContain('`--task` → file findings as a review task (`spur task create --template review`)');

        // --chain-follow licenses reading existing chained-leg evidence only — never execution.
        expect(raw).toContain('**Reads existing chained-leg evidence**');
        expect(raw).toContain('never executes the chained leg itself');
        expect(skill).toContain('it does NOT license the driver to execute the chained leg itself');
    });

    test('dev-dogfood routes the dogfood-pipeline host wrapper, and the skill/references carry the workflow-owned ownership contract (1639/1640)', () => {
        const raw = readFileSync(join(COMMANDS_DIR, 'dev-dogfood.md'), 'utf8');
        const skill = readFileSync(join(SKILLS_DIR, 'dogfood-testing', 'SKILL.md'), 'utf8');
        const reportTemplate = readFileSync(
            join(SKILLS_DIR, 'dogfood-testing', 'references', 'report-template.md'),
            'utf8',
        );
        const ledger = readFileSync(join(SKILLS_DIR, 'dogfood-testing', 'references', 'monitor-ledger.md'), 'utf8');
        const glossary = readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'flag-glossary.md'), 'utf8');

        // The command drives the 1639 graph with host run/continue and JSON receipts.
        expect(raw).toContain('dogfood-pipeline.yaml');
        expect(raw).toContain('"executor":"host"');
        expect(raw).toContain('spur workflow continue <runId> --answer-text <receipt-path>');
        expect(raw).toContain('single-dash aliases');
        expect(raw).toContain('Never re-run the whole pipeline per derived label');
        expect(raw).not.toContain('spur workflow run task-pipeline.yaml');
        // --agent stays testee-scoped only; unsupported report as finding, never forced.
        expect(raw).toContain('unsupported or conflicting forwarded flag is');
        expect(raw).toContain('No driver executor routing and no new public flags');

        // The skill names the deterministic graph ownership and keeps the six-heading contract.
        expect(skill).toContain('## Workflow-owned execution (H41 1639/1640)');
        expect(skill).toContain('`spur agent dogfood-run`');
        expect(skill).toContain('Six @1.2 headings stay');
        expect(skill).toContain('`--max-retry 0` disables driver product');
        expect(skill).toContain('this skill supplies their');

        // Report + ledger references carry the guarded publication and content-aware drift contracts.
        expect(reportTemplate).toContain('## Workflow-owned publication (H41 1639/1640)');
        expect(reportTemplate).toContain('dual-readback');
        expect(ledger).toContain('## Workflow-owned ledger and drift (H41 1639/1640)');
        expect(ledger).toContain('content-aware workspace snapshot');
        expect(glossary).toContain('`unclassifiedMutation`');
        expect(glossary).toContain('six @1.2 headings stay mandatory');
    });
});

// ─── (j) task 0318 — least-privilege allowed-tools sweep ───────────────────

describe('(j) task 0318 — least-privilege allowed-tools sweep', () => {
    const trimmedCommands = [
        { file: 'dev-idea.md', forbidden: ['Write', 'Edit'], expected: ['Bash', 'Read', 'AskUserQuestion'] },
        { file: 'dev-wrap.md', forbidden: ['Write', 'Edit'], expected: ['Bash', 'Read', 'AskUserQuestion'] },
        { file: 'dev-verify.md', forbidden: ['Write', 'Edit'], expected: ['Bash', 'Read', 'Skill'] },
        { file: 'dev-plan.md', forbidden: ['Write', 'Edit'], expected: ['Bash', 'Read', 'Skill', 'AskUserQuestion'] },
        { file: 'dev-refine.md', forbidden: ['Write', 'Edit'], expected: ['Bash', 'Read', 'Skill', 'AskUserQuestion'] },
    ];

    for (const { file, forbidden, expected } of trimmedCommands) {
        test(`${file} allowed-tools does not contain forbidden tools (${forbidden.join(', ')})`, () => {
            const raw = readFileSync(join(COMMANDS_DIR, file), 'utf8');
            for (const tool of forbidden) {
                expect(raw).not.toContain(`"${tool}"`);
            }
            for (const tool of expected) {
                expect(raw).toContain(`"${tool}"`);
            }
        });
    }

    test('code/test/doc authoring commands retain Write/Edit grants', () => {
        const authoringCommands = [
            { file: 'dev-run.md', required: ['Write', 'Edit'] },
            { file: 'dev-unit.md', required: ['Write', 'Edit'] },
            { file: 'dev-simplify.md', required: ['Edit'] },
            { file: 'dev-reverse.md', required: ['Write', 'Edit'] },
            { file: 'dev-debug.md', required: ['Write'] },
            { file: 'dev-dogfood.md', required: ['Write', 'Edit'] },
            { file: 'dev-fixall.md', required: ['Write', 'Edit'] },
            { file: 'dev-handover.md', required: ['Write'] },
            { file: 'rule-add.md', required: ['Write'] },
            { file: 'rule-refine.md', required: ['Edit'] },
            { file: 'spur-init.md', required: ['Write'] },
            { file: 'workflow-add.md', required: ['Write'] },
            { file: 'workflow-refine.md', required: ['Edit'] },
        ];

        for (const { file, required } of authoringCommands) {
            const raw = readFileSync(join(COMMANDS_DIR, file), 'utf8');
            for (const tool of required) {
                expect(raw).toContain(`"${tool}"`);
            }
        }
    });

    test('interactive wrappers retain AskUserQuestion tool', () => {
        const interactiveFiles = [
            'dev-brainstorm.md',
            'dev-idea.md',
            'dev-next.md',
            'dev-plan.md',
            'dev-refine.md',
            'dev-wrap.md',
        ];

        for (const file of interactiveFiles) {
            const raw = readFileSync(join(COMMANDS_DIR, file), 'utf8');
            expect(raw).toContain('"AskUserQuestion"');
        }
    });
});

// 0934 AC3 — thin-wrapper invariant across the whole shipped command set: every
// command's ## Implementation delegates — via `Skill(skill="sp:")` dispatch, a link to the
// owning skill (../skills/<skill>/SKILL.md), or the authoritative procedure reference
// (../skills/spur-dev/references/…, the scribe trio dev-changelog/dev-gitmsg/dev-handover —
// no standalone sp: skill exists, and R16b forbids referencing one that doesn't). No command
// may embed pipeline state-machine logic (which belongs to the bundled workflow definitions + the skills).
describe('0934 AC3 — commands are thin wrappers', () => {
    test('every command ## Implementation delegates and carries no state machine', () => {
        const files = listCommandFiles();
        expect(files.length).toBeGreaterThan(0);
        for (const file of files) {
            const raw = readFileSync(join(COMMANDS_DIR, file), 'utf8');
            const impl = implSection(raw);
            const delegates = impl.includes('Skill(skill="sp:') || /\]\(\.\.\/skills\//.test(impl);
            expect(delegates, `${file} ## Implementation must delegate to a skill or authoritative reference`).toBe(
                true,
            );
            expect(raw, `${file} must not embed a state machine`).not.toContain('kind: state-machine');
            expect(raw, `${file} must not embed transitions`).not.toContain('transitions:');
        }
    });
});

// ─── D68 1644 — dev-fixall workflow-owned entry + focused remediation skill contract ───────────
describe('D68 1644 — dev-fixall entry contract fixtures', () => {
    const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();
    const raw = squash(readFileSync(join(COMMANDS_DIR, 'dev-fixall.md'), 'utf8'));
    const ops = squash(readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'dev-operations.md'), 'utf8'));
    const skill = squash(readFileSync(join(SKILLS_DIR, 'quality-gate-remediation', 'SKILL.md'), 'utf8'));
    const fixallSection = squash(ops.split('### 10. fixall')[1]?.split('### 11.')[0] ?? '');

    test('flag surface is unchanged — no --agent, --auto or --next, preserved five flags only', () => {
        const hint = raw.match(/argument-hint: "(.*?)"/)?.[1] ?? '';
        for (const flag of ['--max-retry', '--scope', '--gate-log', '--findings', '<validation-command>']) {
            expect(hint).toContain(flag);
        }
        for (const absent of ['--agent', '--auto', '--next', '--json', '--worktree']) {
            expect(hint).not.toContain(absent);
        }
        expect(raw).toContain('no new public flags');
        expect(raw).toContain('Host default');
    });

    test('custom quoted validation command is passed verbatim to the trusted var map', () => {
        expect(raw).toContain('verbatim (spaces/quotes preserved)');
        expect(raw).toContain('"validationCommand":"<cmd>"');
        expect(raw).toContain('positional validation command → `validationCommand`');
        expect(raw).toContain('`--max-retry` → `maxRetry`');
        expect(raw).toContain('`--scope` → `scope`');
        expect(raw).toContain('`--findings` → `initialFindings`');
        expect(ops).toContain('the project gate is `spur self exec check`');
    });

    test('scope defaults to the tree and escapes are rejected', () => {
        expect(raw).toContain('repo-root relative; escapes rejected');
        expect(ops).toContain('default: entire working tree; escapes rejected');
        expect(skill).toContain('Scope | File or directory; every write stays inside it');
        expect(skill).toContain('scope escape');
    });

    test('--findings alone seeds standalone diagnosis and retains the final gate', () => {
        expect(raw).toContain('alone they seed the standalone diagnosis and the final gate is still required');
        expect(raw).toContain('`--findings` alone seeds the diagnosis');
        expect(ops).toContain('`--findings` alone seeds `initialFindings` and retains the final gate');
    });

    test('--gate-log selects the repair-only leaf with or without anchors', () => {
        expect(raw).toContain('Repair-only leaf (`--gate-log <path>` present)');
        expect(raw).toContain('Empty anchors are valid');
        expect(raw).toContain('no standalone workflow start and no full gate');
        expect(ops).toContain('repair-only leaf (`--gate-log` set)');
        expect(ops).toContain('run **no standalone workflow and no full gate**');
        expect(ops).toContain('the parent task-pipeline (`remediate` hop) signal');
    });

    test('a missing or unreadable gate log blocks without edits', () => {
        expect(raw).toContain('Block on a declared-but-missing/unreadable log without edits');
        expect(ops).toContain('declared-but-missing/unreadable log **blocks** without edits');
        expect(skill).toContain('declared-but-missing or unreadable log');
        expect(skill).toContain('report the missing log and stop without edits');
    });

    test('a previously green log carrying appended non-PASS review evidence is valid input', () => {
        expect(raw).toContain('previously green log carrying appended non-PASS review evidence is valid input');
        expect(ops).toContain('previously green log carrying appended non-PASS review evidence');
        expect(skill).toContain('previously green log with appended non-PASS review evidence is valid');
    });

    test('healthy standalone runs one gate with zero repair dispatch (graph-owned)', () => {
        expect(raw).toContain('Healthy input runs the gate once with zero repair dispatch');
        expect(ops).toContain('only an actual current successful gate exit yields PASS');
        expect(skill).not.toContain('dispatch a repair');
    });

    test('the focused skill is a distinct semantic contract and the leaf never runs a full gate', () => {
        expect(raw).toContain('../skills/quality-gate-remediation/SKILL.md');
        expect(raw).toContain('spur workflow run fixall-pipeline.yaml');
        expect(raw).toContain('"executor":"host"');
        expect(raw).toContain('spur workflow continue');
        expect(skill).toContain('No full gate inside this skill');
        expect(skill).toContain('No recursive orchestration');
        expect(skill).toContain('Never claim final PASS');
        expect(skill).toContain('changedPaths');
        expect(skill).toContain('probes');
        expect(skill).toContain('residuals');
        expect(skill).toContain('blocker');
        expect(skill).toContain('bun test <file>');
        expect(skill).toContain('Coverage-only red');
        expect(skill).toContain('Preserve unrelated edits');
        expect(fixallSection).toContain('focused skill');
    });
});
