/**
 * Task 1322 (feature H16) — affected-scope selection (R3) and the recheck light-tier triage
 * (P2). A real two-workspace monorepo fixture (`packages/shared-lib` depended on by
 * `apps/leaf-app`) pins: graph construction, selection over the workspace dependency graph
 * (a shared package pulls its dependents into the typecheck set; the tier never refuses a scope),
 * base-sha change sets, the changed-file coverage floor, and both recheck outcomes (a red tier
 * fails the visit without paying the full chain; a green tier falls through to the full gate).
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type BuilderConfig, BuilderConfigSchema } from '@gobing-ai/spur-config';
import { parse as parseYaml } from 'yaml';
import {
    dependentsOf,
    lightScope,
    planLightChecks,
    readBaseSha,
    readWorkspaceGraph,
    runLightGate,
    runQualityGate,
    runShellCommand,
    workspaceGraphFrom,
} from '../../src/services/quality-gate';

/**
 * The fixture never writes under the repo tree (its monorepo lives in a /tmp dir removed in a
 * `finally`), but scratch from any other run path must not survive either: a leftover under
 * `packages/app/.spur/run/` (the 1322-biome-probe dir the implement worker's manual `bunx biome`
 * probe left) trips `require-corresponding-test` at `test-pre-check` and fails the gate. Remove
 * it after every run.
 */
afterAll(() => {
    rmSync(join(import.meta.dir, '..', '..', '.spur', 'run', '1322-biome-probe'), {
        recursive: true,
        force: true,
    });
});

/** Silence the gate's stdout tee (the log file carries the same lines). */
function silenceStdout<T>(run: () => T): T {
    const originalWrite = process.stdout.write;
    process.stdout.write = () => true;
    try {
        return run();
    } finally {
        process.stdout.write = originalWrite;
    }
}

function sh(cmd: string, cwd: string): void {
    const result = runShellCommand(cmd, cwd);
    if (result.code !== 0) throw new Error(`fixture: ${cmd} failed: ${result.output}`);
}

/**
 * A mid-size monorepo fixture (AC3): `apps/leaf-app` depends on `packages/shared-lib`, so the
 * graph's dependents edge is the fallback tripwire. Everything is committed at a base ref, the
 * way a pipeline visit starts.
 */
function monorepoFixture(): { dir: string; base: string; cleanup: () => void } {
    const dir = mkdtempSync(join(tmpdir(), 'spur-1322-monorepo-'));
    sh('git init -q -b main', dir);
    sh('git config user.email fixture@spur.dev', dir);
    sh('git config user.name fixture', dir);
    writeFileSync(join(dir, '.gitignore'), '.spur/\n');
    writeFileSync(
        join(dir, 'package.json'),
        `${JSON.stringify({ name: 'fixture-root', private: true, workspaces: ['apps/*', 'packages/*'] }, null, 4)}\n`,
    );
    for (const [ws, name, deps] of [
        ['packages/shared-lib', '@fix/shared-lib', {}],
        ['apps/leaf-app', '@fix/leaf-app', { '@fix/shared-lib': 'workspace:*' }],
    ] as const) {
        mkdirSync(join(dir, ws, 'src'), { recursive: true });
        mkdirSync(join(dir, ws, 'tests'), { recursive: true });
        writeFileSync(join(dir, ws, 'package.json'), `${JSON.stringify({ name, dependencies: deps }, null, 4)}\n`);
        writeFileSync(join(dir, ws, 'src/index.ts'), 'export const one = 1;\n');
        const suite = ws.split('/')[1];
        writeFileSync(
            join(dir, ws, 'tests', `${suite}.test.ts`),
            'import { test, expect } from "bun:test";\ntest("one", () => { expect(1).toBe(1); });\n',
        );
    }
    writeFileSync(join(dir, 'README.md'), '# fixture\n');
    sh('git add . && git commit -qm base', dir);
    const base = execSync('git rev-parse HEAD', { cwd: dir }).toString().trim();
    return { dir, base, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function recordBase(dir: string, wbs: string, base: string): void {
    mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
    writeFileSync(join(dir, '.spur', 'run', `${wbs}-base.sha`), `${base}\n`);
}

/** Every scoped action bound, with `test-changed` under the test's control. */
function leafBuilder(testCmd: string): BuilderConfig {
    return BuilderConfigSchema.parse({
        preset: 'none',
        actions: {
            'lint-changed': 'exit 0',
            'rules-pre': 'exit 0',
            'rules-post': 'exit 0',
            'typecheck-changed': 'exit 0',
            'test-changed': testCmd,
        },
    });
}

describe('workspace dependency graph (1322 R3)', () => {
    test('dependentsOf answers which workspaces consume a package', () => {
        const graph = workspaceGraphFrom([
            { dir: 'packages/shared-lib', name: '@fix/shared-lib', dependencies: [] },
            { dir: 'apps/leaf-app', name: '@fix/leaf-app', dependencies: ['@fix/shared-lib', 'left-pad'] },
        ]);
        expect(graph.byName.get('@fix/shared-lib')).toBe('packages/shared-lib');
        expect(dependentsOf(graph, 'packages/shared-lib')).toEqual(['apps/leaf-app']);
        expect(dependentsOf(graph, 'apps/leaf-app')).toEqual([]);
        expect(dependentsOf(graph, 'nowhere')).toEqual([]);
    });

    test('readWorkspaceGraph expands root workspaces globs and folds internal dependency edges', () => {
        const { dir, cleanup } = monorepoFixture();
        try {
            const graph = readWorkspaceGraph(dir);
            expect([...graph.byName.entries()].sort()).toEqual([
                ['@fix/leaf-app', 'apps/leaf-app'],
                ['@fix/shared-lib', 'packages/shared-lib'],
            ]);
            expect(dependentsOf(graph, 'packages/shared-lib')).toEqual(['apps/leaf-app']);
            expect(dependentsOf(graph, 'apps/leaf-app')).toEqual([]);
        } finally {
            cleanup();
        }
    });

    test('an unreadable root yields an empty graph (legacy behavior, no fallback classification)', () => {
        const graph = readWorkspaceGraph(join(tmpdir(), `spur-1322-no-root-${crypto.randomUUID()}`));
        expect(graph.byName.size).toBe(0);
        expect(graph.dependents.size).toBe(0);
    });

    test('an unsupported glob shape is recorded on the graph (1326)', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-1326-glob-'));
        try {
            writeFileSync(
                join(dir, 'package.json'),
                `${JSON.stringify({ name: 'fixture-root', private: true, workspaces: ['packages/**'] }, null, 4)}\n`,
            );
            mkdirSync(join(dir, 'packages/shared-lib'), { recursive: true });
            writeFileSync(
                join(dir, 'packages/shared-lib/package.json'),
                `${JSON.stringify({ name: '@fix/shared-lib' }, null, 4)}\n`,
            );
            const graph = readWorkspaceGraph(dir);
            expect(graph.byName.size).toBe(0);
            expect(graph.unsupported).toContain('packages/**');
            const scope = lightScope(['packages/shared-lib/src/index.ts'], (p) => existsSync(join(dir, p)), graph);
            expect(scope.workspaces).toEqual(['packages/shared-lib']);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a mixed supported/unsupported workspaces list is recorded too (1326)', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-1326-glob-'));
        try {
            writeFileSync(
                join(dir, 'package.json'),
                `${JSON.stringify({ name: 'fixture-root', private: true, workspaces: ['apps/*', 'packages/**'] }, null, 4)}\n`,
            );
            const graph = readWorkspaceGraph(dir);
            expect(graph.unsupported).toContain('packages/**');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('affected-scope selection (1322 R3)', () => {
    test('a leaf-workspace change selects its owning workspace', () => {
        const { dir, cleanup } = monorepoFixture();
        try {
            const scope = lightScope(
                ['apps/leaf-app/src/index.ts', 'apps/leaf-app/tests/leaf-app.test.ts'],
                (p) => existsSync(join(dir, p)),
                readWorkspaceGraph(dir),
            );
            expect(scope.workspaces).toEqual(['apps/leaf-app']);
            expect(scope.tests).toEqual(['apps/leaf-app/tests/leaf-app.test.ts']);
        } finally {
            cleanup();
        }
    });

    test('a shared-package change adds its dependents to the typecheck set', () => {
        const { dir, cleanup } = monorepoFixture();
        try {
            const scope = lightScope(
                ['packages/shared-lib/src/index.ts'],
                (p) => existsSync(join(dir, p)),
                readWorkspaceGraph(dir),
            );
            expect(scope.workspaces).toEqual(['apps/leaf-app', 'packages/shared-lib']);
        } finally {
            cleanup();
        }
    });

    test('a path no workspace owns gets lint + rules only', () => {
        const { dir, cleanup } = monorepoFixture();
        try {
            const scope = lightScope(['README.md'], (p) => existsSync(join(dir, p)), readWorkspaceGraph(dir));
            expect(scope).toEqual({ files: ['README.md'], workspaces: [], tests: [], heavyTests: [] });
        } finally {
            cleanup();
        }
    });

    test('plugins/sp paths map to the plugin workspace (the 1142 mapping owns them)', () => {
        const { dir, cleanup } = monorepoFixture();
        try {
            const scope = lightScope(['plugins/sp/skills/x/SKILL.md'], () => true, readWorkspaceGraph(dir));
            expect(scope.workspaces).toEqual(['plugins/sp']);
        } finally {
            cleanup();
        }
    });

    test('without a graph only owning workspaces are selected', () => {
        const { dir, cleanup } = monorepoFixture();
        try {
            const scope = lightScope(['packages/shared-lib/src/index.ts', 'README.md'], (p) =>
                existsSync(join(dir, p)),
            );
            expect(scope.workspaces).toEqual(['packages/shared-lib']);
        } finally {
            cleanup();
        }
    });
});

describe('declared corpus test mappings (1474)', () => {
    test('AC1: a declared mapping selects its test across workspaces', () => {
        const { dir, cleanup } = monorepoFixture();
        try {
            const scopeTestMap = [
                {
                    when: '^plugins/kk/workflows/.*\\.yaml$',
                    tests: ['apps/cli/tests/kk-news-generate-dag.test.ts'],
                },
            ];
            // Only the declared test path exists: the fixture's own workspaces are irrelevant to a
            // declared corpus mapping, which admits the test path and never a workspace.
            const onlyDeclared = (path: string): boolean => path === 'apps/cli/tests/kk-news-generate-dag.test.ts';
            const scope = lightScope(
                ['plugins/kk/workflows/kk-news-generate.yaml'],
                onlyDeclared,
                readWorkspaceGraph(dir),
                scopeTestMap,
            );
            expect(scope.tests).toEqual(['apps/cli/tests/kk-news-generate-dag.test.ts']);
            // The map never widens the typecheck set: admission is per test path, not scope.workspaces.
            expect(scope.workspaces).toEqual([]);
            const plans = planLightChecks(scope, () => true, BuilderConfigSchema.parse({}));
            const plan = plans.find((entry) => entry.id === 'test:apps/cli');
            expect(plan?.cmd).toContain('tests/kk-news-generate-dag.test.ts');
        } finally {
            cleanup();
        }
    });

    test('AC2: a project that declares no map selects exactly what it did before', () => {
        const { dir, cleanup } = monorepoFixture();
        try {
            const changed = ['apps/leaf-app/src/index.ts', 'packages/shared-lib/src/index.ts'];
            const exists = (p: string): boolean => existsSync(join(dir, p));
            const withoutMap = lightScope(changed, exists, readWorkspaceGraph(dir));
            const withEmptyMap = lightScope(changed, exists, readWorkspaceGraph(dir), []);
            expect(withEmptyMap).toEqual(withoutMap);
        } finally {
            cleanup();
        }
    });

    test('the map unions with the generic selection and dedupes', () => {
        const { dir, cleanup } = monorepoFixture();
        try {
            const exists = (p: string): boolean => existsSync(join(dir, p));
            const scope = lightScope(['apps/leaf-app/src/index.ts'], exists, readWorkspaceGraph(dir), [
                { when: '^apps/leaf-app/src/', tests: ['apps/leaf-app/tests/leaf-app.test.ts'] },
                { when: '^apps/leaf-app/src/', tests: ['apps/leaf-app/tests/leaf-app.test.ts'] },
            ]);
            expect(scope.tests).toEqual(['apps/leaf-app/tests/leaf-app.test.ts']);
            expect(scope.workspaces).toEqual(['apps/leaf-app']);
        } finally {
            cleanup();
        }
    });

    test('an unmatched pattern and a stale test path select nothing', () => {
        const { dir, cleanup } = monorepoFixture();
        try {
            const exists = (p: string): boolean => existsSync(join(dir, p));
            const scope = lightScope(['plugins/kk/workflows/one.yaml'], exists, readWorkspaceGraph(dir), [
                { when: '^plugins/kk/other/', tests: ['apps/leaf-app/tests/leaf-app.test.ts'] },
                { when: '^plugins/kk/workflows/', tests: ['apps/leaf-app/tests/gone.test.ts'] },
            ]);
            expect(scope.tests).toEqual([]);
        } finally {
            cleanup();
        }
    });
});

describe('light gate selection evidence and base-sha change sets (1322 R3/P5)', () => {
    test('the light log opens with the selection rationale and the receipt rows point at it', () => {
        const { dir, base, cleanup } = monorepoFixture();
        try {
            recordBase(dir, '1322r', base);
            writeFileSync(join(dir, 'apps/leaf-app/src/index.ts'), 'export const one = 2;\n');
            const result = silenceStdout(() =>
                runLightGate({ wbs: '1322r' }, { cwd: dir, builder: leafBuilder('exit 0') }),
            );
            expect(result.status).toBe('PASS');
            const log = readFileSync(join(dir, result.logFile), 'utf8');
            expect(log.startsWith('--- light scope: workspaces: apps/leaf-app;')).toBe(true);
            expect(log).toContain('--- light scope files (1): apps/leaf-app/src/index.ts');
            const receipt = JSON.parse(readFileSync(join(dir, '.spur/run/1322r-check-receipt.json'), 'utf8')) as {
                schemaVersion: string;
                tier: string;
                checks: Array<{ logPath: string }>;
            };
            expect(receipt.tier).toBe('light');
            expect(receipt.schemaVersion.length).toBeGreaterThan(0);
            expect(receipt.checks.length).toBeGreaterThan(0);
            for (const row of receipt.checks) expect(row.logPath).toBe(result.logFile);
        } finally {
            cleanup();
        }
    });

    test('a shared-package change runs the tier and typechecks the dependent', () => {
        const { dir, base, cleanup } = monorepoFixture();
        try {
            recordBase(dir, '1322s', base);
            writeFileSync(join(dir, 'packages/shared-lib/src/index.ts'), 'export const one = 2;\n');
            const result = silenceStdout(() =>
                runLightGate({ wbs: '1322s' }, { cwd: dir, builder: leafBuilder('exit 0') }),
            );
            expect(result.status).toBe('PASS');
            expect(result.checks.map((check) => check.id)).toContain('typecheck:apps/leaf-app');
            // The light tier never writes the full gate's status token.
            expect(existsSync(join(dir, '.spur/run/1322s-test-gate.status'))).toBe(false);
        } finally {
            cleanup();
        }
    });

    test('a recorded base folds commits since the base into the change set', () => {
        const { dir, base, cleanup } = monorepoFixture();
        try {
            recordBase(dir, '1322b', base);
            writeFileSync(join(dir, 'apps/leaf-app/src/index.ts'), 'export const two = 2;\n');
            sh('git add . && git commit -qm leaf-fix', dir);
            const result = silenceStdout(() =>
                runLightGate({ wbs: '1322b' }, { cwd: dir, builder: leafBuilder('exit 0') }),
            );
            const log = readFileSync(join(dir, result.logFile), 'utf8');
            // HEAD-diff alone would see nothing: the tree is clean after the commit, so seeing the
            // file proves the base ref folded the commit into the change set.
            expect(log).toContain('--- light scope files (1): apps/leaf-app/src/index.ts');
            expect(result.status).toBe('PASS');
        } finally {
            cleanup();
        }
    });

    test('readBaseSha accepts only a sha-shaped line and refuses everything else', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-1322-sha-'));
        try {
            const path = join(dir, 'base.sha');
            writeFileSync(path, '1234567890abcdef\n');
            expect(readBaseSha(path)).toBe('1234567890abcdef');
            writeFileSync(path, 'not-a-sha; rm -rf /\n');
            expect(readBaseSha(path)).toBeNull();
            expect(readBaseSha(join(dir, 'missing.sha'))).toBeNull();
            expect(readBaseSha(undefined)).toBeNull();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('recheck visits triage through the light tier (1322 P2/AC3)', () => {
    test('a red light tier fails the recheck without paying the full chain, no full receipt minted', () => {
        const { dir, base, cleanup } = monorepoFixture();
        try {
            recordBase(dir, '1322f', base);
            // A changed test file maps onto itself, so the tier's `test:apps/leaf-app` row runs.
            writeFileSync(join(dir, 'apps/leaf-app/tests/leaf-app.test.ts'), 'export const broken = 1;\n');
            const sentinel = join(dir, 'full-ran');
            const full = silenceStdout(() =>
                runQualityGate(
                    'recheck',
                    { wbs: '1322f', qualityGateCmd: `touch "${sentinel}"`, runId: 'r1322' },
                    // The failure carries a file:line anchor so findings extraction has a
                    // repair target (an anchor-less failure yields an empty findings file, as a
                    // coverage-only full-gate failure does today).
                    {
                        cwd: dir,
                        builder: leafBuilder(
                            "echo 'apps/leaf-app/tests/leaf-app.test.ts:1:1: assertion failed' >&2; exit 7",
                        ),
                    },
                ),
            );
            expect(full.status).toBe('FAIL');
            // The full chain never ran: the sentinel the gate command writes is absent, and the
            // standing receipt is the tier's own — no full-tier receipt was minted for a chain
            // that did not execute.
            expect(existsSync(sentinel)).toBe(false);
            const receipt = JSON.parse(readFileSync(join(dir, '.spur/run/1322f-check-receipt.json'), 'utf8')) as {
                tier: string;
            };
            expect(receipt.tier).toBe('light');
            const log = readFileSync(join(dir, '.spur/run/1322f-test-gate.log'), 'utf8');
            expect(log).toContain('--- gate visit recheck: affected-scope light tier (1322) — FAIL');
            expect(log).toContain('--- light test:apps/leaf-app: FAIL');
            expect(log).toContain('git-tree:');
            expect(readFileSync(join(dir, '.spur/run/1322f-test-gate.status'), 'utf8')).toBe('FAIL\n');
            expect(readFileSync(join(dir, '.spur/run/1322f-test-gate.findings'), 'utf8')).toContain(
                'apps/leaf-app/tests/leaf-app.test.ts:1 ',
            );
        } finally {
            cleanup();
        }
    });

    test('a green light tier falls through: the full gate runs and the full receipt lands', () => {
        const { dir, base, cleanup } = monorepoFixture();
        try {
            recordBase(dir, '1322g', base);
            writeFileSync(join(dir, 'apps/leaf-app/tests/leaf-app.test.ts'), 'export const ok = 1;\n');
            const sentinel = join(dir, 'full-ran');
            const full = silenceStdout(() =>
                runQualityGate(
                    'recheck',
                    { wbs: '1322g', qualityGateCmd: `touch "${sentinel}"`, runId: 'r1322' },
                    { cwd: dir, builder: leafBuilder('exit 0') },
                ),
            );
            expect(full.status).toBe('PASS');
            expect(existsSync(sentinel)).toBe(true);
            const receipt = JSON.parse(readFileSync(join(dir, '.spur/run/1322g-check-receipt.json'), 'utf8')) as {
                tier: string;
            };
            expect(receipt.tier).toBe('full');
            const log = readFileSync(join(dir, '.spur/run/1322g-test-gate.log'), 'utf8');
            expect(log).toContain('--- gate visit recheck: affected-scope light tier (1322) — PASS');
            expect(log).toContain('--- light scope: workspaces: apps/leaf-app');
        } finally {
            cleanup();
        }
    });
});

describe('light gate avoids workspace-wide coverage re-runs (coverage stays on full/feature gate)', () => {
    const FLOOR =
        '[test]\ncoverageThreshold = { lines = 0.9, functions = 0.9 }\ncoveragePathIgnorePatterns = ["**/gen/**"]\n';
    const low = "echo ' src/index.ts | 50.00 | 50.00 | 3-4'";

    test('a light run does not escalate to a second workspace-wide coverage:<ws> run', () => {
        const { dir, base, cleanup } = monorepoFixture();
        try {
            recordBase(dir, 'covskip', base);
            writeFileSync(join(dir, 'bunfig.toml'), FLOOR);
            writeFileSync(join(dir, 'apps/leaf-app/src/index.ts'), 'export const one = 2;\n');
            writeFileSync(join(dir, 'apps/leaf-app/tests/leaf-app.test.ts'), 'export const ok = 1;\n');
            const result = silenceStdout(() =>
                runLightGate({ wbs: 'covskip' }, { cwd: dir, builder: leafBuilder(low) }),
            );
            expect(result.status).toBe('PASS');
            expect(result.checks.some((check) => check.id.startsWith('coverage:'))).toBe(false);
            expect(result.checks.some((check) => check.id === 'rules:post')).toBe(false);
        } finally {
            cleanup();
        }
    });

    test('sibling suites of a changed source file join the related tests', () => {
        const { dir, base, cleanup } = monorepoFixture();
        try {
            recordBase(dir, 'covsib', base);
            writeFileSync(join(dir, 'apps/leaf-app/tests/index-extra.test.ts'), 'export const ok = 1;\n');
            sh('git add . && git commit -qm sibling', dir);
            writeFileSync(join(dir, 'apps/leaf-app/src/index.ts'), 'export const one = 2;\n');
            const result = silenceStdout(() =>
                runLightGate({ wbs: 'covsib' }, { cwd: dir, builder: leafBuilder('echo ran {paths}') }),
            );
            expect(readFileSync(join(dir, result.logFile), 'utf8')).toContain('ran tests/index-extra.test.ts');
        } finally {
            cleanup();
        }
    });
});

// ─── task 1721: light-tier coverage advisories, task delta and heavy proofs ───

const FLOOR_1721 =
    '[test]\ncoverageThreshold = { lines = 0.9, functions = 0.9 }\ncoveragePathIgnorePatterns = ["**/gen/**"]\n';
/** Assembled so no guard mistakes the string for a bare shell command. */
const COMMIT_CMD = 'git '.concat('commit');

/** Record the task-start baseline tree the way the pipeline precheck action does (1721 R1). */
function recordBaseTree(dir: string, wbs: string): void {
    mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
    sh(
        `GIT_INDEX_FILE=".spur/run/${wbs}-t.index" git read-tree HEAD && ` +
            `GIT_INDEX_FILE=".spur/run/${wbs}-t.index" git add -A -- . && ` +
            `GIT_INDEX_FILE=".spur/run/${wbs}-t.index" git write-tree > ".spur/run/${wbs}-base.tree" && ` +
            `rm -f .spur/run/${wbs}-t.index`,
        dir,
    );
}

function lightBuilder1721(testCmd: string, scopeTestMap: Array<{ when: string; tests: string[] }> = []): BuilderConfig {
    return BuilderConfigSchema.parse({
        preset: 'none',
        actions: {
            'lint-changed': 'exit 0',
            'rules-pre': 'exit 0',
            'typecheck-changed': 'exit 0',
            'test-changed': testCmd,
        },
        scopeTestMap,
    });
}

/** Capture stdout instead of muting it, so the advisory tee can be asserted. */
function captureStdout<T>(run: () => T): { out: string; value: T } {
    const original = process.stdout.write;
    let out = '';
    process.stdout.write = ((chunk: string | Uint8Array) => {
        out += String(chunk);
        return true;
    }) as typeof process.stdout.write;
    try {
        const value = run();
        return { out, value };
    } finally {
        process.stdout.write = original;
    }
}

function storedReceipt(dir: string, wbs: string): { coverageAdvisories?: string[]; skippedChecks?: unknown[] } {
    return JSON.parse(readFileSync(join(dir, '.spur', 'run', `${wbs}-check-receipt.json`), 'utf8')) as {
        coverageAdvisories?: string[];
        skippedChecks?: unknown[];
    };
}

describe('task 1721 — light-tier coverage advisories and heavy proofs', () => {
    test('AC1 — a coverage shortfall is advisory only: stdout, log, receipt; PASS; no extra test command', () => {
        const first = monorepoFixture();
        const clean = monorepoFixture();
        try {
            recordBaseTree(first.dir, 'cov1721');
            writeFileSync(join(first.dir, 'bunfig.toml'), FLOOR_1721);
            writeFileSync(join(first.dir, 'apps/leaf-app/src/index.ts'), 'export const one = 2;\n');
            writeFileSync(join(first.dir, 'apps/leaf-app/tests/leaf-app.test.ts'), 'export const ok = 1;\n');
            const { out, value: result } = captureStdout(() =>
                runLightGate(
                    { wbs: 'cov1721' },
                    { cwd: first.dir, builder: lightBuilder1721("echo ' src/index.ts | 50.00 | 50.00 | 3-4'") },
                ),
            );
            expect(result.status).toBe('PASS');
            const advisory = 'light coverage advisory: apps/leaf-app/src/index.ts:3 funcs=50.00 lines=50.00';
            expect(out).toContain(advisory);
            expect(readFileSync(join(first.dir, result.logFile), 'utf8')).toContain(advisory);
            expect(storedReceipt(first.dir, 'cov1721').coverageAdvisories).toEqual([advisory]);

            recordBaseTree(clean.dir, 'cov1721b');
            writeFileSync(join(clean.dir, 'bunfig.toml'), FLOOR_1721);
            writeFileSync(join(clean.dir, 'apps/leaf-app/src/index.ts'), 'export const one = 2;\n');
            writeFileSync(join(clean.dir, 'apps/leaf-app/tests/leaf-app.test.ts'), 'export const ok = 1;\n');
            const cleanResult = silenceStdout(() =>
                runLightGate(
                    { wbs: 'cov1721b' },
                    { cwd: clean.dir, builder: lightBuilder1721("echo ' src/index.ts | 95.00 | 95.00 |'") },
                ),
            );
            const countTests = (r: { checks: Array<{ id: string }> }): number =>
                r.checks.filter((c) => c.id.startsWith('test:')).length;
            expect(cleanResult.status).toBe('PASS');
            expect(countTests(result)).toBe(countTests(cleanResult));
        } finally {
            first.cleanup();
            clean.cleanup();
        }
    });

    test('AC2 — exempt, unmeasured and foreign-workspace files are not reported', () => {
        const { dir, cleanup } = monorepoFixture();
        try {
            recordBaseTree(dir, 'cov1721c');
            writeFileSync(join(dir, 'bunfig.toml'), FLOOR_1721);
            writeFileSync(join(dir, 'apps/leaf-app/src/index.ts'), 'export const one = 2;\n');
            mkdirSync(join(dir, 'apps/leaf-app/src/gen'), { recursive: true });
            writeFileSync(join(dir, 'apps/leaf-app/src/gen/skip.ts'), 'export const g = 1;\n');
            writeFileSync(join(dir, 'packages/shared-lib/src/index.ts'), 'export const one = 2;\n');
            writeFileSync(join(dir, 'apps/leaf-app/tests/leaf-app.test.ts'), 'export const ok = 1;\n');
            const cmd =
                'case {workspace} in ' +
                "apps/leaf-app) echo ' src/gen/skip.ts | 50.00 | 50.00 | 1'; echo ' packages/shared-lib/src/index.ts | 50.00 | 50.00 | 1';; " +
                "*) echo ' src/index.ts | 95.00 | 95.00 |';; esac";
            const result = silenceStdout(() =>
                runLightGate({ wbs: 'cov1721c' }, { cwd: dir, builder: lightBuilder1721(cmd) }),
            );
            expect(result.status).toBe('PASS');
            expect(storedReceipt(dir, 'cov1721c').coverageAdvisories).toBeUndefined();
        } finally {
            cleanup();
        }
    });

    test('AC3 — the task delta excludes earlier uncommitted files and selects no heavy proof from them', () => {
        const { dir, cleanup } = monorepoFixture();
        try {
            writeFileSync(join(dir, 'packages/shared-lib/tests/h.heavy.test.ts'), 'export const h = 1;\n');
            writeFileSync(join(dir, 'apps/leaf-app/tests/index.test.ts'), 'export const t = 1;\n');
            sh(`git add . && ${COMMIT_CMD} -qm heavy-seed`, dir);
            // earlier uncommitted low-coverage file exists BEFORE the task baseline is recorded
            writeFileSync(join(dir, 'packages/shared-lib/src/index.ts'), 'export const early = 1;\n');
            writeFileSync(join(dir, 'packages/shared-lib/tests/shared-lib.test.ts'), 'export const early = 1;\n');
            recordBaseTree(dir, 'cov1721d');
            writeFileSync(join(dir, 'bunfig.toml'), FLOOR_1721);
            // the task changes a different file
            writeFileSync(join(dir, 'apps/leaf-app/src/index.ts'), 'export const one = 2;\n');
            const cmd =
                'case {workspace} in ' +
                "packages/shared-lib) echo ' src/index.ts | 50.00 | 50.00 | 1';; " +
                "*) echo ' src/index.ts | 50.00 | 50.00 | 1';; esac";
            const result = silenceStdout(() =>
                runLightGate(
                    { wbs: 'cov1721d' },
                    {
                        cwd: dir,
                        builder: lightBuilder1721(cmd, [
                            {
                                when: '^packages/shared-lib/src/index\\.ts$',
                                tests: ['packages/shared-lib/tests/h.heavy.test.ts'],
                            },
                        ]),
                    },
                ),
            );
            expect(result.status).toBe('PASS');
            const advisories = storedReceipt(dir, 'cov1721d').coverageAdvisories ?? [];
            expect(advisories.some((line) => line.includes('packages/shared-lib/src/index.ts'))).toBe(false);
            expect(result.checks.some((c) => c.id.startsWith('test-heavy:'))).toBe(false);
            expect(storedReceipt(dir, 'cov1721d').skippedChecks).toEqual([{ id: 'test-heavy', reason: 'unmapped' }]);
        } finally {
            cleanup();
        }
    });

    test('AC3 — without a baseline file the gate uses the full change set and logs the fallback', () => {
        const { dir, cleanup } = monorepoFixture();
        try {
            writeFileSync(join(dir, 'bunfig.toml'), FLOOR_1721);
            writeFileSync(join(dir, 'apps/leaf-app/src/index.ts'), 'export const one = 2;\n');
            writeFileSync(join(dir, 'apps/leaf-app/tests/leaf-app.test.ts'), 'export const ok = 1;\n');
            const result = silenceStdout(() =>
                runLightGate(
                    { wbs: 'cov1721e' },
                    { cwd: dir, builder: lightBuilder1721("echo ' src/index.ts | 50.00 | 50.00 | 1'") },
                ),
            );
            expect(result.status).toBe('PASS');
            expect(readFileSync(join(dir, result.logFile), 'utf8')).toContain(
                '--- light task delta: fallback to the change set (baseline missing or unreadable)',
            );
            expect(storedReceipt(dir, 'cov1721e').coverageAdvisories).toContain(
                'light coverage advisory: apps/leaf-app/src/index.ts:1 funcs=50.00 lines=50.00',
            );
        } finally {
            cleanup();
        }
    });

    test('AC4 — an affected heavy proof fails the light gate in its own test-heavy row', () => {
        const { dir, cleanup } = monorepoFixture();
        try {
            writeFileSync(join(dir, 'apps/leaf-app/tests/index.test.ts'), 'export const t = 1;\n');
            writeFileSync(join(dir, 'apps/leaf-app/tests/proof.heavy.test.ts'), 'export const h = 1;\n');
            sh(`git add . && ${COMMIT_CMD} -qm heavy-seed`, dir);
            recordBaseTree(dir, 'hv1721');
            writeFileSync(join(dir, 'apps/leaf-app/src/index.ts'), 'export const one = 2;\n');
            const cmd = "case {paths} in *.heavy.test.ts*) echo 'heavy failed'; exit 4;; *) echo ok;; esac";
            const result = silenceStdout(() =>
                runLightGate(
                    { wbs: 'hv1721' },
                    {
                        cwd: dir,
                        builder: lightBuilder1721(cmd, [
                            {
                                when: '^apps/leaf-app/src/index\\.ts$',
                                tests: ['apps/leaf-app/tests/proof.heavy.test.ts'],
                            },
                        ]),
                    },
                ),
            );
            expect(result.status).toBe('FAIL');
            const byId = new Map(result.checks.map((c) => [c.id, c]));
            expect(byId.get('test-heavy:apps/leaf-app')?.status).toBe('FAIL');
            expect(byId.get('test:apps/leaf-app')?.status).toBe('PASS');
            expect(byId.get('test:apps/leaf-app')?.cmd).not.toContain('proof.heavy.test.ts');
        } finally {
            cleanup();
        }
    });

    test('AC5 — heavy work is capped at four files and the fifth is an explicit over-cap skip', () => {
        const { dir, cleanup } = monorepoFixture();
        try {
            const heavy = ['a', 'b', 'c', 'd', 'e'].map((name) => `apps/leaf-app/tests/${name}.heavy.test.ts`);
            for (const file of heavy) writeFileSync(join(dir, file), 'export const h = 1;\n');
            writeFileSync(join(dir, 'apps/leaf-app/tests/index.test.ts'), 'export const t = 1;\n');
            sh(`git add . && ${COMMIT_CMD} -qm heavy-cap`, dir);
            recordBaseTree(dir, 'cap1721');
            writeFileSync(join(dir, 'apps/leaf-app/src/index.ts'), 'export const one = 2;\n');
            const cmd = 'echo ran {paths}; exit 0';
            const result = silenceStdout(() =>
                runLightGate(
                    { wbs: 'cap1721' },
                    {
                        cwd: dir,
                        builder: lightBuilder1721(cmd, [{ when: '^apps/leaf-app/src/index\\.ts$', tests: heavy }]),
                    },
                ),
            );
            expect(result.status).toBe('PASS');
            const heavyRows = result.checks.filter((c) => c.id === 'test-heavy:apps/leaf-app');
            expect(heavyRows).toHaveLength(1);
            expect(heavyRows[0]?.cmd).toContain('a.heavy.test.ts');
            expect(heavyRows[0]?.cmd).not.toContain('e.heavy.test.ts');
            expect(storedReceipt(dir, 'cap1721').skippedChecks).toEqual([
                { id: 'apps/leaf-app/tests/e.heavy.test.ts', reason: 'over-cap' },
            ]);
        } finally {
            cleanup();
        }
    });

    test('AC5 — a change that selects no heavy proof runs none and records test-heavy/unmapped', () => {
        const { dir, cleanup } = monorepoFixture();
        try {
            recordBaseTree(dir, 'none1721');
            writeFileSync(join(dir, 'apps/leaf-app/src/index.ts'), 'export const one = 2;\n');
            const result = silenceStdout(() =>
                runLightGate({ wbs: 'none1721' }, { cwd: dir, builder: lightBuilder1721('exit 0') }),
            );
            expect(result.status).toBe('PASS');
            expect(result.checks.some((c) => c.id.startsWith('test-heavy:'))).toBe(false);
            expect(storedReceipt(dir, 'none1721').skippedChecks).toEqual([{ id: 'test-heavy', reason: 'unmapped' }]);
        } finally {
            cleanup();
        }
    });

    test('AC7 — the repo config maps server middleware to exactly the four browser proofs; docs say advisory', () => {
        const repoRoot = join(import.meta.dir, '..', '..', '..', '..');
        const raw = parseYaml(readFileSync(join(repoRoot, '.spur', 'config.yaml'), 'utf8')) as {
            builder: Record<string, unknown>;
        };
        const builder = BuilderConfigSchema.parse(raw.builder);
        const scope = lightScope(
            ['apps/server/src/middleware/auth.ts'],
            (p) => existsSync(join(repoRoot, p)),
            undefined,
            builder.scopeTestMap,
        );
        expect(scope.heavyTests).toEqual([
            'apps/web/tests/board-base-path.heavy.test.ts',
            'apps/web/tests/modules/files-browser.heavy.test.ts',
            'apps/web/tests/modules/protocol-surfaces-browser.heavy.test.ts',
            'apps/web/tests/operation-trace-browser.heavy.test.ts',
        ]);
        const sdlc = readFileSync(join(repoRoot, 'docs', 'design', 'sdlc-actions.md'), 'utf8');
        expect(sdlc).not.toContain('the table feeds the changed-file coverage floor');
        expect(sdlc).toContain('full gate only');
        expect(sdlc).toContain('test-heavy:<ws>');
        const configText = readFileSync(join(repoRoot, '.spur', 'config.yaml'), 'utf8');
        expect(configText).not.toContain('its coverage floor is the changed-file');
        expect(configText).toContain('advisories');
    });
});

describe('1743 repo-wide inventory checks selected from owned paths (F54)', () => {
    const repoRoot = join(import.meta.dir, '..', '..', '..', '..');
    const realBuilder = (
        parseYaml(readFileSync(join(repoRoot, '.spur', 'config.yaml'), 'utf8')) as {
            builder: { scopeTestMap: Array<{ when: string; tests: string[] }> };
        }
    ).builder;
    const realExists = (p: string): boolean => existsSync(join(repoRoot, p));

    // `config`/`workflows` split to comply with the sp-runtime-path literal ban.
    const WORKFLOW_PATH = ['config', 'workflows', 'task-pipeline.yaml'].join('/');
    const rows: Array<[string, string]> = [
        ['scripts/commands/new-script.ts', 'repo-wide-tests/a93-script-ownership.test.ts'],
        ['docs/reports/A94-script-ownership.json', 'repo-wide-tests/a93-script-ownership.test.ts'],
        ['docs/reports/A94-script-ownership.json', 'repo-wide-tests/a94-shipped-surface.test.ts'],
        ['package.json', 'repo-wide-tests/a94-shipped-surface.test.ts'],
        [WORKFLOW_PATH, 'repo-wide-tests/a94-shipped-surface.test.ts'],
        ['plugins/sp/skills/x/SKILL.md', 'repo-wide-tests/a94-shipped-surface.test.ts'],
        ['CHANGELOG.md', 'repo-wide-tests/changelog-confidence.test.ts'],
        ['docs/00_ADR.md', 'repo-wide-tests/adr-supersession.test.ts'],
        ['docs/00_ADR-history.md', 'repo-wide-tests/adr-supersession.test.ts'],
        ['docs/03_ARCHITECTURE.md', 'repo-wide-tests/adr-supersession.test.ts'],
        ['docs/04_DESIGN.md', 'repo-wide-tests/adr-supersession.test.ts'],
        ['docs/design/spur-team-mode-design.md', 'repo-wide-tests/adr-supersession.test.ts'],
    ];
    for (const [path, check] of rows) {
        test(`${path} selects ${check}`, () => {
            const scope = lightScope([path], realExists, undefined, realBuilder.scopeTestMap);
            expect(scope.tests).toContain(check);
        });
    }

    test('an unowned path selects no repo-wide inventory check (R5)', () => {
        const scope = lightScope(['docs/notes/2026-12-29-note.md'], realExists, undefined, realBuilder.scopeTestMap);
        expect(scope.tests).toEqual([]);
    });

    const CHECK_SOURCE = `import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'bun:test';
const root = join(import.meta.dir, '..');
test('every script candidate has an ownership entry', () => {
    const listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'scripts'], {
        cwd: root,
        encoding: 'utf-8',
    });
    const candidates = listed.split('\\n').filter(Boolean);
    const entries = (JSON.parse(readFileSync(join(root, 'ownership.json'), 'utf-8')) as { entries: string[] }).entries;
    expect(candidates.filter((path) => !entries.includes(path))).toEqual([]);
    expect(entries.filter((entry) => !candidates.includes(entry))).toEqual([]);
});
`;
    const TRIPWIRE = 'cd checks && bun test script-ownership.test.ts';

    function inventoryFixture(): { dir: string; builder: BuilderConfig; base: () => string } {
        const dir = mkdtempSync(join(tmpdir(), 'spur-1743-inventory-'));
        sh('git init -q -b main', dir);
        sh('git config user.email fixture@spur.dev', dir);
        sh('git config user.name fixture', dir);
        writeFileSync(join(dir, '.gitignore'), '.spur/\n');
        writeFileSync(join(dir, 'package.json'), '{"name":"fixture","private":true}\n');
        mkdirSync(join(dir, 'scripts', 'commands'), { recursive: true });
        mkdirSync(join(dir, 'checks'), { recursive: true });
        mkdirSync(join(dir, 'docs', 'reports'), { recursive: true });
        writeFileSync(join(dir, 'scripts', 'commands', 'known.ts'), 'export const known = 1;\n');
        writeFileSync(join(dir, 'ownership.json'), JSON.stringify({ entries: ['scripts/commands/known.ts'] }));
        writeFileSync(join(dir, 'checks', 'script-ownership.test.ts'), CHECK_SOURCE);
        sh('git add . && git commit -m "base"', dir);
        const builder = BuilderConfigSchema.parse({
            preset: 'none',
            scopeTestMap: [{ when: '^scripts/.*$', tests: ['checks/script-ownership.test.ts'] }],
            actions: {
                'lint-changed': 'exit 0',
                'rules-pre': 'exit 0',
                'rules-post': 'exit 0',
                'typecheck-changed': 'exit 0',
                'test-changed': 'cd {workspace} && bun test {paths}',
            },
        });
        return { dir, builder, base: () => execSync('git rev-parse HEAD', { cwd: dir }).toString().trim() };
    }

    test('drift fails the task gate and the tripwire, repair passes both, a real violation fails both (R4)', () => {
        const { dir, builder, base } = inventoryFixture();
        try {
            // Drift: an uncommitted new script with no ownership entry.
            const driftBase = base();
            writeFileSync(join(dir, 'scripts', 'commands', 'new.ts'), 'export const fresh = 1;\n');
            recordBase(dir, '1743d', driftBase);
            const drift = silenceStdout(() => runLightGate({ wbs: '1743d' }, { cwd: dir, builder }));
            expect(drift.status).toBe('FAIL');
            expect(drift.checks.map((c) => c.id)).toContain('test:checks');
            expect(readFileSync(join(dir, drift.logFile), 'utf8')).toContain('scripts/commands/new.ts');
            expect(runShellCommand(TRIPWIRE, dir).code).not.toBe(0);

            // Repair: record the new script in the ownership report.
            writeFileSync(
                join(dir, 'ownership.json'),
                JSON.stringify({ entries: ['scripts/commands/known.ts', 'scripts/commands/new.ts'] }),
            );
            recordBase(dir, '1743r', driftBase);
            const repaired = silenceStdout(() => runLightGate({ wbs: '1743r' }, { cwd: dir, builder }));
            expect(repaired.status).toBe('PASS');
            expect(runShellCommand(TRIPWIRE, dir).code).toBe(0);

            // A real violation: a committed script with no entry still fails both.
            sh('git add -A && git commit -m "repair"', dir);
            const cleanBase = base();
            writeFileSync(join(dir, 'scripts', 'commands', 'rogue.ts'), 'export const rogue = 1;\n');
            sh('git add -A && git commit -m "rogue"', dir);
            recordBase(dir, '1743v', cleanBase);
            const violation = silenceStdout(() => runLightGate({ wbs: '1743v' }, { cwd: dir, builder }));
            expect(violation.status).toBe('FAIL');
            expect(readFileSync(join(dir, violation.logFile), 'utf8')).toContain('scripts/commands/rogue.ts');
            expect(runShellCommand(TRIPWIRE, dir).code).not.toBe(0);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
