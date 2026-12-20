/**
 * D68 1642 fixall baseline fixtures: replays the frozen deterministic subset of
 * `quality-gate-fixall-fixtures.json` and asserts every prose/deterministic anchor still exists.
 * Mirrors the D67 1633 baseline pattern: the result artifact is written to
 * `<repo>/.spur/run/D68-baseline/deterministic-results.json` when that directory exists.
 */
import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    captureGateGitTree,
    extractFindings,
    qualityGateMain,
    scanCoverageShortfalls,
} from '../../src/services/quality-gate';
import { commandGateOutcome } from '../../src/workflow/actions/command-gate';

const FIXTURES = JSON.parse(readFileSync(join(import.meta.dir, 'quality-gate-fixall-fixtures.json'), 'utf8')) as {
    fixtures: Array<{
        id: string;
        name: string;
        class: 'deterministic' | 'prose-only';
        anchor: { file: string; test?: string; quote?: string };
    }>;
};
const REPO_ROOT = join(import.meta.dir, '../../../..');
const RESULTS_DIR = join(REPO_ROOT, '.spur/run/D68-baseline');

interface ProbeResult {
    id: string;
    pass: boolean;
    elapsedMs: number;
    observed: unknown;
}

const probes: ProbeResult[] = [];

/** Time one probe so the baseline records observed elapsed, never a claimed one. */
function timed(id: string, fn: () => unknown): unknown {
    const started = performance.now();
    const observed = fn();
    probes.push({ id, pass: true, elapsedMs: Math.round(performance.now() - started), observed });
    flushResults();
    return observed;
}

/** Write observed deterministic results beside the fixture JSON when the scratch dir exists. */
function flushResults(): void {
    if (!existsSync(RESULTS_DIR)) return;
    try {
        mkdirSync(RESULTS_DIR, { recursive: true });
        writeFileSync(
            join(RESULTS_DIR, 'deterministic-results.json'),
            `${JSON.stringify(
                {
                    task: '1642',
                    baselineCommit: '917cbbd7dd9fdb78f07261cac0c3461718809002',
                    fixtureCount: FIXTURES.fixtures.length,
                    probes,
                },
                null,
                2,
            )}\n`,
        );
    } catch {
        // Best-effort scratch artifact; the assertions above are the contract.
    }
}

test('every frozen fixture anchor still exists at the baseline commit', () => {
    const missing: string[] = [];
    for (const fixture of FIXTURES.fixtures) {
        const path = join(REPO_ROOT, fixture.anchor.file);
        if (!existsSync(path)) {
            missing.push(`${fixture.id} file ${fixture.anchor.file}`);
            continue;
        }
        const content = readFileSync(path, 'utf8');
        const needle = fixture.anchor.test ?? fixture.anchor.quote ?? '';
        if (!content.includes(needle)) missing.push(`${fixture.id} anchor in ${fixture.anchor.file}: ${needle}`);
    }
    expect(missing).toEqual([]);
});

test('P03 coverage-only red anchors the under-threshold row', () => {
    const table = [
        'File             | % Funcs | % Lines | Uncovered Line #s',
        ' src/a.ts       |   50.00 |   80.00 | 12,13',
    ].join('\n');
    const observed = timed('P03', () => scanCoverageShortfalls(table, { functions: 0.9, lines: 0.9 }));
    expect(observed).toEqual(['quality gate: coverage shortfall src/a.ts:12 funcs=50.00 lines=80.00']);
});

test('P04 command.gate exit taxonomy: 0 PASS, 1 FAIL, other BLOCKED', () => {
    const observed = timed('P04', () => [
        commandGateOutcome(0),
        commandGateOutcome(1),
        commandGateOutcome(2),
        commandGateOutcome(127),
    ]);
    expect(observed).toEqual(['PASS', 'FAIL', 'BLOCKED', 'BLOCKED']);
});

test('P12 findings-only anchors are unique, sorted and capped', () => {
    const observed = timed('P12', () =>
        extractFindings('error at src/b.ts:10 and src/a.ts:3\nagain src/b.ts:10\nsrc/a.ts:3\n'),
    );
    expect(observed).toBe('src/a.ts:3 src/b.ts:10 ');
});

test('P08 qualityGateMain requires a WBS (standalone has no task identity)', () => {
    const original = process.stderr.write;
    process.stderr.write = (() => true) as typeof process.stderr.write;
    try {
        const observed = timed('P08', () => qualityGateMain(['run'], { wbs: '' }));
        expect(observed).toBe(2);
    } finally {
        process.stderr.write = original;
    }
});

test('P10 captureGateGitTree ignores corpus edits and reacts to code edits', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fixall-tree-'));
    const git = (args: string[]): string => {
        const res = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
        if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
        return res.stdout;
    };
    try {
        git(['init', '-q']);
        git(['config', 'user.email', 'fixture@example.invalid']);
        git(['config', 'user.name', 'fixture']);
        mkdirSync(join(dir, 'src'), { recursive: true });
        mkdirSync(join(dir, 'docs', 'tasks'), { recursive: true });
        writeFileSync(join(dir, 'src', 'a.ts'), 'export const a = 1;\n');
        writeFileSync(join(dir, 'docs', 'tasks', '0001.md'), 'status: todo\n');
        git(['add', '-A']);
        git(['commit', '-q', '-m', 'seed']);
        const base = captureGateGitTree(dir);
        writeFileSync(join(dir, 'docs', 'tasks', '0001.md'), 'status: done\n');
        const corpusEdit = captureGateGitTree(dir);
        writeFileSync(join(dir, 'src', 'a.ts'), 'export const a = 2;\n');
        const codeEdit = captureGateGitTree(dir);
        const observed = timed('P10', () => ({
            baseOk: base.ok,
            corpusUnchanged: base.ok && corpusEdit.ok && base.tree === corpusEdit.tree,
            codeChanged: base.ok && codeEdit.ok && base.tree !== codeEdit.tree,
        }));
        expect(observed).toEqual({ baseOk: true, corpusUnchanged: true, codeChanged: true });
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
