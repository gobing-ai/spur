/**
 * ADR-052 (and ADR-042) supersession by ADR-116, plus ADR-086's fleet amendment
 * (tasks 0850/0854, feature G64).
 *
 * The G6 program replaced team-scoped Board composition with project-scoped fleets. The decision is
 * recorded additively: each retired ADR's status line names the live authority, a surviving decision
 * is amended by a dated block, and no historical decision text is rewritten. These assertions make
 * that checkable at the moment it could be violated.
 */
import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Repo root: repo-wide-tests → repo. */
const REPO_ROOT = join(import.meta.dir, '..');
const ADR_PATH = join(REPO_ROOT, 'docs', '00_ADR.md');
const ADR_REL = 'docs/00_ADR.md';

const SUPERSEDED_BY_116 = 'Superseded by ADR-116';

interface AdrBlock {
    number: number;
    /** 1-based line number of the `## ADR-<n>:` heading. */
    headingLine: number;
    title: string;
    lines: string[];
}

/** Split the ADR corpus into blocks keyed by their `## ADR-<n>:` headings. */
function readAdrBlocks(): AdrBlock[] {
    const lines = readFileSync(ADR_PATH, 'utf-8').split('\n');
    const blocks: AdrBlock[] = [];
    for (const [index, line] of lines.entries()) {
        const match = /^## ADR-(\d+):\s*(.*)$/.exec(line);
        if (!match) continue;
        const previous = blocks.at(-1);
        if (previous) previous.lines = lines.slice(previous.headingLine - 1, index);
        blocks.push({ number: Number(match[1]), headingLine: index + 1, title: match[2] ?? '', lines: [] });
    }
    const last = blocks.at(-1);
    if (last) last.lines = lines.slice(last.headingLine - 1);
    return blocks;
}

const blocks = readAdrBlocks();
const body = (n: number): string => blocks.find((b) => b.number === n)?.lines.join('\n') ?? '';
/** Status line for an ADR — the corpus uses both `- **Status:**` and `**Status:**` forms. */
const status = (n: number): string | undefined =>
    blocks
        .find((b) => b.number === n)
        ?.lines.find((l) => l.trim().startsWith('- **Status:**') || l.trim().startsWith('**Status:**'));
const adr116 = blocks.find((b) => b.number === 116);

describe('ADR-052 supersession (0850 R1/R2)', () => {
    test('(a) ADR-052 is marked superseded by ADR-116, keeping its decision body', () => {
        expect(
            blocks.find((b) => b.number === 52),
            'ADR-052 must exist in docs/00_ADR.md',
        ).toBeDefined();
        expect(status(52)).toContain(SUPERSEDED_BY_116);
        // The supersession is metadata: the decision, its Why, and its Detail links stay as written.
        expect(body(52)).toContain('**Decision:** Use `agent.team.<teamId>`');
        expect(body(52)).toContain('**Why:** Team already owns the work folder');
    });

    test('(b) ADR-116 exists, supersedes ADR-052, and names the retained ADRs', () => {
        expect(adr116, 'ADR-116 must exist (the replacement decision)').toBeDefined();
        if (!adr116) return;
        expect(adr116.title).toContain('Project-Scoped Fleet Composition');
        const supersedes = adr116.lines.find((l) => l.includes('**Supersedes:**'));
        expect(supersedes).toContain('ADR-052');
        // Retention lives where a reader looking for what G6 did not replace will look.
        const retains = adr116.lines.find((l) => l.startsWith('- **Retains:**'));
        expect(retains).toBeDefined();
        for (const retained of ['ADR-037', 'ADR-057', 'ADR-022']) {
            expect(retains).toContain(retained);
        }
    });
});

describe('ADR-042 retires with the Inbox module (0854 R1/R2)', () => {
    test('(c1) the chain resolves: ADR-042 names ADR-116 and keeps its ADR-052 hop', () => {
        expect(
            blocks.find((b) => b.number === 42),
            'ADR-042 must exist',
        ).toBeDefined();
        const s = status(42);
        expect(s).toContain(SUPERSEDED_BY_116);
        expect(s).toContain('via ADR-052');
        // The decision body is untouched — only the metadata line moved.
        expect(body(42)).toContain(
            '**Decision:** Consolidate Board messaging into `modules/inbox` with All, Supervisor, and member tabs',
        );
        expect(body(42)).toContain('**Why:** Three overlapping message surfaces');
        expect(body(42)).toContain('**Detail:** `03 §14`; `docs/design/inbox-board-module.md`');
        // The amendment records why the status moved, in this task's own words (or in 00_ADR-history.md after condensing).
        const historyPath = join(REPO_ROOT, 'docs', '00_ADR-history.md');
        const historyText = existsSync(historyPath) ? readFileSync(historyPath, 'utf-8') : '';
        const adr42Full = body(42).includes('00_ADR-history.md') && historyText !== '' ? historyText : body(42);
        if (body(42).includes('00_ADR-history.md') && historyText === '') {
            expect(body(42)).toContain('00_ADR-history.md#adr-042-one-inbox-module-with-per-agent-timelines');
        } else {
            expect(adr42Full).toContain('Amendment (2026-09-14 · ADR-116 / task 0854)');
            expect(adr42Full).toContain('deleted by task 0849');
        }
    });

    test('(c2) ADR-042 is the only extra carrier, and ADR-116 names it transitively', () => {
        const carriers = blocks
            .filter((b) => b.number < 116)
            .filter((b) => b.lines.join('\n').includes(SUPERSEDED_BY_116))
            .map((b) => b.number)
            .sort((a, b) => a - b);
        expect(carriers).toEqual([42, 52]);
        const supersedes = adr116?.lines.find((l) => l.includes('**Supersedes:** ADR-052'));
        expect(supersedes, 'ADR-116 must name ADR-052 in its Supersedes line').toBeDefined();
        expect(supersedes).toContain('ADR-042');
    });
});

describe('ADR-086 is amended, not rewritten (0854 R2)', () => {
    test('(d) the fleet re-point lands as a dated amendment with the taxonomy intact', () => {
        expect(
            blocks.find((b) => b.number === 86),
            'ADR-086 must exist',
        ).toBeDefined();
        const text = body(86);
        expect(text).toContain('**Amendment (2026-09-14 · ADR-116 / task 0854):**');
        expect(text).toContain('.spur/fleet.json');
        expect(text).toContain('FleetService');
        // The original decision, its three layers, and its runtime-state rule stay as written.
        expect(text).toContain('Agent-team state is a three-layer taxonomy');
        expect(text).toContain('**Materialized agent instances**');
        expect(text).toContain('never a source of truth and never committed shapes');
        expect(text).toContain('`agent.team.demo` block in `.spur/config.yaml`');
    });
});

describe('ADR-057 stays accepted and points at the live authority (0854 R1)', () => {
    test('(f) the retained ADR names its superseded companion correctly', () => {
        expect(
            blocks.find((b) => b.number === 57),
            'ADR-057 must exist',
        ).toBeDefined();
        // ADR-116 retains ADR-057, so its own status must NOT move — pinned exactly.
        expect(status(57)).toBe('**Status:** Accepted · **Date:** 2026-08-12 · **Feature:** G4');
        const text = body(57);
        expect(text).toContain('**Amendment (2026-09-14 · ADR-116 / task 0854):**');
        expect(text).toContain('superseded by ADR-116');
        expect(text).toContain('retained');
        // The historical reasoning that named ADR-052 is not rewritten.
        expect(text).toContain('would collapse ADR-052');
        expect(text).toContain('two planes');
    });
});

describe('ADR identity survives editorial maintenance (constitution §6.1)', () => {
    test('issued headings and original dates remain addressable', () => {
        const head = execFileSync('git', ['show', `HEAD:${ADR_REL}`], {
            cwd: REPO_ROOT,
            encoding: 'utf-8',
        });
        // Compare identities, not allowed-edit IDs: §6.1 permits editorial repairs and
        // new amendments. The decision-specific assertions above preserve G64 history.
        for (const entry of head.split(/(?=^## ADR-\d+:)/m).slice(1)) {
            const heading = entry.split('\n')[0] ?? '';
            const number = Number(/^## ADR-(\d+):/.exec(heading)?.[1]);
            const current = blocks.filter((block) => block.number === number);
            expect(current, `ADR-${number} must exist exactly once`).toHaveLength(1);
            expect(current[0]?.lines[0]).toBe(heading);
            const date = /\*\*Date:\*\*[^\n]*?(\d{4}-\d{2}-\d{2})/.exec(entry)?.[1];
            expect(date, `ADR-${number} must retain its original date`).toBeDefined();
            expect(status(number)).toContain(date ?? '');
        }
    });
});

/**
 * G72 R4: the fleet docs describe the inbox-only fleet, and the already-superseded team-mode
 * design is delinked from the design index while staying on disk as history.
 */
describe('G72 R4 — inbox-only fleet docs; the team-mode design stays superseded and delinked', () => {
    const DESIGN_INDEX = join(REPO_ROOT, 'docs', '04_DESIGN.md');
    const TEAM_MODE = join(REPO_ROOT, 'docs', 'design', 'spur-team-mode-design.md');
    const ARCHITECTURE = join(REPO_ROOT, 'docs', '03_ARCHITECTURE.md');

    test('(g1) ADR-116 carries a current-reading note naming the derived, inbox-only fleet', () => {
        const text = adr116?.lines.join('\n') ?? '';
        const start = text.indexOf('**Current reading:**');
        expect(start, 'ADR-116 must carry a **Current reading:** line').toBeGreaterThan(-1);
        const note = text.slice(start, start + 700);
        expect(note).toContain('agent.fleet');
        expect(note).toContain('derived');
    });

    test('(g2) the superseded team-mode design stays as history but is delinked from the design index', () => {
        expect(readFileSync(DESIGN_INDEX, 'utf-8')).not.toContain('spur-team-mode-design.md');
        // History is preserved: the document survives with its supersession status.
        const design = readFileSync(TEAM_MODE, 'utf-8');
        expect(design).toContain('superseded');
    });

    test('(g3) the architecture doc describes the derived fleet, not a materialization step', () => {
        const arch = readFileSync(ARCHITECTURE, 'utf-8');
        expect(arch).not.toContain('materialized fleet specs');
        expect(arch).toContain('hand-authored agent specs');
    });
});
