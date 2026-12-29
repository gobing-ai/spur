import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    buildReceipt,
    type CheckReceipt,
    type CheckReceiptRow,
    captureGateGitTree,
    lightScope,
    qualityGateMain as main,
    planLightChecks,
    type QualityGateOptions,
    RECEIPT_SCHEMA_VERSION,
    readReceiptStatus,
    receiptFailsAtDigest,
    runDeferredGate,
    runLightGate,
    runQualityGate,
    runShellCommand,
} from '../../src/services/quality-gate';
import { shQuote } from '../../src/services/shell-quote';

/**
 * The repo root's `node_modules` carries the pinned `biome` binary the fixtures' `bunx biome`
 * resolves against. Anchored to this file's location — never `${process.cwd()}` — because under
 * `bun test <path>` the cwd is the workspace, whose hoisted `.bin` has no `biome`; the symlink
 * then misses and `bunx` falls through PATH to a proto shim whose version detection fails inside
 * a /tmp fixture (`proto::detect::failed` — red at base on shim-managed machines).
 */
const REPO_ROOT_NODE_MODULES = join(import.meta.dir, '..', '..', '..', '..', 'node_modules');

/** Injected `exists` predicate over a fixed path set — keeps the scope helpers pure. */
function existsFrom(paths: Iterable<string>): (p: string) => boolean {
    const set = new Set(paths);
    return (p) => set.has(p);
}

function receipt(rows: Partial<CheckReceipt> = {}): CheckReceipt {
    const row: CheckReceiptRow = {
        id: 'test',
        cmd: 'bun run spur-check',
        status: 'PASS',
        durationMs: 12,
        logPath: '.spur/run/x-test-gate.log',
    };
    return {
        schemaVersion: RECEIPT_SCHEMA_VERSION,
        wbs: '0939',
        runId: 'pipeline-0939',
        tier: 'full',
        inputDigest: 'tree-1',
        checks: [row],
        status: 'PASS',
        completedAt: '2026-09-25T00:00:00.000Z',
        ...rows,
    };
}

function writeReceipt(dir: string, receiptJson: unknown): string {
    const path = join(dir, '.spur/run/0939-check-receipt.json');
    mkdirSync(join(dir, '.spur/run'), { recursive: true });
    writeFileSync(path, `${JSON.stringify(receiptJson, null, 2)}\n`);
    return path;
}

function silenceStdout<T>(run: () => T): T {
    const originalWrite = process.stdout.write;
    process.stdout.write = () => true;
    try {
        return run();
    } finally {
        process.stdout.write = originalWrite;
    }
}

/** Capture stdout around `run` — the action result `data` surface for the 0940 markers. */
function captureStdout<T>(run: () => T): { out: string; value: T } {
    let out = '';
    const originalWrite = process.stdout.write;
    process.stdout.write = (chunk: unknown): boolean => {
        out += String(chunk);
        return true;
    };
    try {
        const value = run();
        return { out, value };
    } finally {
        process.stdout.write = originalWrite;
    }
}

/**
 * Test seam: these fixtures are not git repositories, so the gate's tree capture is stubbed.
 * The identity DECISION stays in the gate — only the capture is injected.
 */
function atTree(tree = 'tree-1'): QualityGateOptions {
    return { captureGitTree: () => ({ ok: true, tree }) };
}

/** A capture that cannot run: the fail-closed branch (a receipt with no identity is untrusted). */
const NO_TREE: QualityGateOptions = { captureGitTree: () => ({ ok: false, error: 'not a git repository' }) };

/** The tree the gate computes for a real repo fixture — the receipt key assertions compare against. */
function treeOf(dir: string): string {
    const capture = captureGateGitTree(dir);
    if (!capture.ok) throw new Error(`tree capture failed: ${capture.error}`);
    return capture.tree;
}

// ─── buildReceipt (0939 plan 1) ───
describe('buildReceipt', () => {
    test('stamps check-receipt/v1 and derives the overall status from the rows', () => {
        const pass = buildReceipt({
            wbs: '0939',
            runId: 'run-1',
            tier: 'full',
            inputDigest: 'd1',
            checks: [
                { id: 'lint', cmd: 'bun run lint', status: 'PASS', durationMs: 1, logPath: 'l' },
                { id: 'test', cmd: 'bun test', status: 'PASS', durationMs: 2, logPath: 'l' },
            ],
            completedAt: '2026-09-25T00:00:00.000Z',
        });
        expect(pass.schemaVersion).toBe('check-receipt/v1');
        expect(pass.status).toBe('PASS');
        expect(pass.checks).toHaveLength(2);

        const fail = buildReceipt({
            wbs: '0939',
            runId: 'run-1',
            tier: 'light',
            inputDigest: 'd1',
            checks: [{ id: 'test:pkg', cmd: 'bun test', status: 'FAIL', durationMs: 3, logPath: 'l' }],
            completedAt: '2026-09-25T00:00:00.000Z',
        });
        expect(fail.status).toBe('FAIL');
    });

    test('no rows is a PASS receipt (nothing changed to check)', () => {
        const empty = buildReceipt({
            wbs: '0939',
            runId: 'r',
            tier: 'light',
            inputDigest: '',
            checks: [],
            completedAt: '2026-09-25T00:00:00.000Z',
        });
        expect(empty.status).toBe('PASS');
        expect(empty.checks).toEqual([]);
    });
});

// ─── readReceiptStatus (0939 R3: missing | failed | stale | light-only) ───

describe('readReceiptStatus', () => {
    test('missing: absent file, corrupt JSON, or foreign schema version', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-receipt-missing-'));
        try {
            expect(readReceiptStatus(join(dir, 'absent.json'), 'd1', '0939')).toEqual({
                reuse: false,
                reason: 'missing',
            });
            const corrupt = join(dir, 'corrupt.json');
            writeFileSync(corrupt, '{not json');
            expect(readReceiptStatus(corrupt, 'd1', '0939')).toEqual({ reuse: false, reason: 'missing' });
            const foreign = writeReceipt(dir, { ...receipt(), schemaVersion: 'check-receipt/v2' });
            expect(readReceiptStatus(foreign, 'd1', '0939')).toEqual({ reuse: false, reason: 'missing' });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('failed: a FAIL receipt is not reusable even at the same digest', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-receipt-failed-'));
        try {
            const path = writeReceipt(dir, receipt({ status: 'FAIL' }));
            expect(readReceiptStatus(path, 'tree-1', '0939')).toEqual({ reuse: false, reason: 'failed' });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('stale: digest mismatch (including an empty current digest) beats tier checks', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-receipt-stale-'));
        try {
            const path = writeReceipt(dir, receipt());
            expect(readReceiptStatus(path, 'tree-2', '0939')).toEqual({ reuse: false, reason: 'stale' });
            expect(readReceiptStatus(path, '', '0939')).toEqual({ reuse: false, reason: 'stale' });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('light-only: a PASS light receipt at the same digest is never reusable', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-receipt-light-'));
        try {
            const path = writeReceipt(dir, receipt({ tier: 'light', inputDigest: 'tree-1' }));
            expect(readReceiptStatus(path, 'tree-1', '0939')).toEqual({ reuse: false, reason: 'light-only' });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('reuse: PASS + tier full + matching digest', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-receipt-reuse-'));
        try {
            const path = writeReceipt(dir, receipt());
            expect(readReceiptStatus(path, 'tree-1', '0939')).toEqual({ reuse: true, reason: 'ok' });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

// ─── lightScope + planLightChecks (0939 R1: src→test filename mapping) ───

describe('lightScope', () => {
    const repoPaths = [
        'apps/cli/package.json',
        'packages/app/package.json',
        'packages/domain/package.json',
        'packages/domain/tests/dao/run-dao.test.ts',
        'packages/app/tests/workflow/terminal-reason.test.ts',
    ];

    test('touched workspaces only, src→tests mapping hit and miss, changed test files include themselves', () => {
        const scope = lightScope(
            [
                'apps/cli/src/index.ts',
                'packages/domain/src/dao/run-dao.ts',
                'packages/domain/src/index.ts',
                'packages/app/tests/workflow/terminal-reason.test.ts',
                'README.md',
                'plugins/sp/scripts/quality-gate.ts',
            ],
            existsFrom(repoPaths),
        );
        expect(scope.workspaces).toEqual(['apps/cli', 'packages/app', 'packages/domain']);
        expect(scope.tests).toEqual([
            'packages/app/tests/workflow/terminal-reason.test.ts',
            'packages/domain/tests/dao/run-dao.test.ts',
        ]);
        expect(scope.files).toHaveLength(6);
    });

    test('no changed files → empty scope', () => {
        expect(lightScope([], existsFrom(repoPaths))).toEqual({ files: [], workspaces: [], tests: [], heavyTests: [] });
    });

    test('AC2/R2: plugin prose and script changes map to their structure tests', () => {
        const pluginPaths = [
            'plugins/sp/tests/skill-structure.test.ts',
            'scripts/commands/flag-contract-parity.test.ts',
            'plugins/sp/tests/z.test.ts',
        ];
        const scope = lightScope(
            [
                'plugins/sp/skills/x/SKILL.md',
                'plugins/sp/commands/y.md',
                'plugins/sp/scripts/z.ts',
                'plugins/sp/scripts/no-test.ts',
            ],
            existsFrom(pluginPaths),
        );
        expect(scope.workspaces).toContain('plugins/sp');
        expect(scope.tests).toContain('plugins/sp/tests/skill-structure.test.ts');
        expect(scope.tests).toContain('scripts/commands/flag-contract-parity.test.ts');
        expect(scope.tests).toContain('plugins/sp/tests/z.test.ts');
        expect(scope.tests).not.toContain('plugins/sp/tests/no-test.test.ts');
    });
});

describe('planLightChecks', () => {
    test('frozen ids and workspace-relative test commands, in run order', () => {
        const scope: ReturnType<typeof lightScope> = {
            files: ['apps/cli/src/a.ts', 'packages/domain/src/b.ts'],
            workspaces: ['apps/cli', 'packages/domain'],
            tests: ['apps/cli/tests/a.test.ts', 'packages/domain/tests/b.test.ts'],
        };
        const plans = planLightChecks(scope, (ws) => ws === 'packages/domain');
        expect(plans.map((p) => p.id)).toEqual([
            'format-lint:changed',
            'rules:pre',
            'typecheck:packages/domain',
            'test:apps/cli',
            'test:packages/domain',
        ]);
        expect(plans[0]).toEqual({
            id: 'format-lint:changed',
            cmd: 'bunx biome check --no-errors-on-unmatched apps/cli/src/a.ts packages/domain/src/b.ts',
        });
        expect(plans[1]).toEqual({ id: 'rules:pre', cmd: 'bun run test-pre-check' });
        expect(plans[2]).toEqual({ id: 'typecheck:packages/domain', cmd: 'cd packages/domain && bun run typecheck' });
        // Every test command cd's into its workspace; paths are workspace-relative.
        expect(plans[3]).toEqual({
            id: 'test:apps/cli',
            cmd: 'cd apps/cli && bun test --coverage --coverage-reporter=text tests/a.test.ts',
        });
        expect(plans[4]).toEqual({
            id: 'test:packages/domain',
            cmd: 'cd packages/domain && bun test --coverage --coverage-reporter=text tests/b.test.ts',
        });
    });

    test('a colocated suite runs from its top-level directory, not a truncated path', () => {
        const plans = planLightChecks(
            { files: [], workspaces: [], tests: ['scripts/commands/flag-contract-parity.test.ts'] },
            () => false,
        );
        expect(plans).toEqual([
            {
                id: 'test:scripts',
                cmd: 'cd scripts && bun test --coverage --coverage-reporter=text commands/flag-contract-parity.test.ts',
            },
        ]);
    });

    test('hostile or spaced file names reach sh as one literal argument each', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-qg-quote-'));
        try {
            const names = ['x$(touch pwned).ts', 'a b.ts', "it's;touch pwned.ts", 'plain/path.ts'];
            const { output } = runShellCommand(`printf '%s\\n' ${names.map(shQuote).join(' ')}`, dir);
            expect(output.split('\n').filter(Boolean)).toEqual(names);
            expect(existsSync(join(dir, 'pwned'))).toBe(false);
            expect(shQuote('plain/path.ts')).toBe('plain/path.ts');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('no files and no tests → no rows even with workspaces touched', () => {
        const plans = planLightChecks({ files: [], workspaces: ['packages/domain'], tests: [] }, () => true);
        expect(plans.map((p) => p.id)).toEqual(['typecheck:packages/domain']);
    });
});

// ─── CLI dispatch (0939 plan 4): usage errors stay exit 2 ───

describe('main dispatch', () => {
    test('unknown mode and missing wbs exit 2 before any check runs', () => {
        const originalError = process.stderr.write;
        process.stderr.write = () => true;
        try {
            expect(main(['nope'], { wbs: 'x' })).toBe(2);
            expect(main(['light'], { wbs: '' })).toBe(2);
            expect(main(['status'], { wbs: '' })).toBe(2);
            expect(main(['deferred'], { wbs: '' })).toBe(2);
        } finally {
            process.stderr.write = originalError;
        }
    });
});

// ─── light mode end-to-end (0939 plan 3): temp git repo fixture ───

/**
 * Lightweight shell-only action bindings for tests that verify receipt/deferred state transitions
 * rather than `bunx biome` or `bun test` execution (avoids 4-8 Bun subprocess spawns per test
 * timing out at 20 s under host contention).
 */
const FAST_LIGHT_BUILDER: NonNullable<QualityGateOptions['builder']> = {
    preset: 'bun',
    actions: {
        'lint-changed': 'exit 0',
        'rules-pre': 'exit 0',
        'typecheck-changed': 'echo typed-ok',
        'test-changed': 'cd {workspace} && (grep -q "toBe(1)" {paths} || { echo "FAIL: assertion mismatch"; exit 1; })',
    },
    dependencyScope: [],
    scopeTestMap: [],
};

describe('runDeferredGate (1111 R1/R2)', () => {
    function gitRepoFixture(): { dir: string; cleanup: () => void } {
        const dir = mkdtempSync(join(tmpdir(), 'spur-deferred-fixture-'));
        const git = (args: string): void => {
            const result = runShellCommand(`git ${args}`, dir);
            if (result.code !== 0) throw new Error(`fixture git ${args} failed: ${result.output}`);
        };
        git('init -q -b main');
        git('config user.email fixture@spur.dev');
        git('config user.name fixture');
        writeFileSync(join(dir, '.gitignore'), 'node_modules\n.spur/\n');
        writeFileSync(
            join(dir, 'package.json'),
            `${JSON.stringify({ name: 'fixture-root', scripts: { 'test-pre-check': 'exit 0', 'test-post-check': 'exit 0' } }, null, 4)}\n`,
        );
        mkdirSync(join(dir, 'pkg-a/src'), { recursive: true });
        mkdirSync(join(dir, 'pkg-a/tests'), { recursive: true });
        writeFileSync(
            join(dir, 'biome.json'),
            JSON.stringify({
                formatter: { indentStyle: 'space', indentWidth: 4, lineWidth: 120 },
                javascript: { formatter: { quoteStyle: 'single' } },
            }),
        );
        writeFileSync(
            join(dir, 'pkg-a/package.json'),
            `${JSON.stringify({ name: 'pkg-a', scripts: { typecheck: 'echo typed-ok' } }, null, 4)}\n`,
        );
        writeFileSync(join(dir, 'pkg-a/src/m.ts'), 'export const one = 1;\n');
        writeFileSync(
            join(dir, 'pkg-a/tests/m.test.ts'),
            "import { expect, test } from 'bun:test';\nimport { one } from '../src/m';\n\ntest('one', () => {\n    expect(one).toBe(1);\n});\n",
        );
        git('add .');
        git('commit -qm init');
        writeFileSync(join(dir, 'pkg-a/src/m.ts'), "export const one = 1;\nexport const label = 'one';\n");
        // Resolve bunx biome against the repo's pinned binary; the fixture has no node_modules.
        runShellCommand(`ln -s ${REPO_ROOT_NODE_MODULES} ${dir}/node_modules`, undefined);
        return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
    }

    test('light PASS writes DEFERRED (never PASS) and light FAIL writes FAIL', () => {
        const { dir, cleanup } = gitRepoFixture();
        try {
            const statusPath = join(dir, '.spur', 'run', '1111t-test-gate.status');
            const passing = silenceStdout(() =>
                runDeferredGate({ wbs: '1111t' }, { cwd: dir, builder: FAST_LIGHT_BUILDER }),
            );
            expect(passing.status).toBe('DEFERRED');
            // The whole point of the token: a light result must never certify the full gate.
            expect(readFileSync(statusPath, 'utf8').trim()).toBe('DEFERRED');
            expect(readFileSync(statusPath, 'utf8')).not.toContain('PASS');
            // 1473 R1: the deferred tier owes the findings artifact on EVERY outcome — a PARTIAL
            // review routes into `remediate`, whose read cannot distinguish "no anchors" from
            // "the writer skipped the pass path". Empty, never the tail of a green log.
            const findingsPath = join(dir, '.spur', 'run', '1111t-test-gate.findings');
            expect(existsSync(findingsPath)).toBe(true);
            expect(readFileSync(findingsPath, 'utf8')).toBe('');

            // Red light tier -> FAIL, and the deferral note states the integrated gate is owed.
            writeFileSync(
                join(dir, 'pkg-a/tests/m.test.ts'),
                "import { expect, test } from 'bun:test';\ntest('one', () => {\n    expect(1).toBe(2);\n});\n",
            );
            const failing = silenceStdout(() =>
                runDeferredGate({ wbs: '1111t' }, { cwd: dir, builder: FAST_LIGHT_BUILDER }),
            );
            expect(failing.status).toBe('FAIL');
            expect(readFileSync(statusPath, 'utf8').trim()).toBe('FAIL');
            expect(readFileSync(join(dir, '.spur', 'run', '1111t-light-gate.log'), 'utf8')).toContain('deferred');
            // The fix hop reads this file; a FAIL without it dies on a missing file, not on the finding.
            expect(
                readFileSync(join(dir, '.spur', 'run', '1111t-test-gate.findings'), 'utf8').trim().length,
            ).toBeGreaterThan(0);
        } finally {
            cleanup();
        }
    });

    test('a documentation-only change set is not a lint failure (deferred stays DEFERRED)', () => {
        const { dir, cleanup } = gitRepoFixture();
        try {
            // Commit the fixture's code edit so documentation is the whole change set: biome skips
            // every markdown path and would exit 1 with "No files were processed".
            runShellCommand('git add -A && git commit -qm code', dir);
            mkdirSync(join(dir, 'docs'), { recursive: true });
            writeFileSync(join(dir, 'docs', 'note.md'), '# note\n');
            // Keep `lint-changed` on the default `bunx biome` preset so a regression that passes
            // markdown to biome still fails; only stub `rules-pre` to avoid a Bun spawn.
            const gate = silenceStdout(() =>
                runDeferredGate(
                    { wbs: '1111d' },
                    {
                        cwd: dir,
                        builder: {
                            preset: 'bun',
                            actions: { 'rules-pre': 'exit 0' },
                            dependencyScope: [],
                            scopeTestMap: [],
                        },
                    },
                ),
            );
            expect(gate.status).toBe('DEFERRED');
        } finally {
            cleanup();
        }
    });
});

describe('runLightGate (temp git repo)', () => {
    function gitRepoFixture(): { dir: string; cleanup: () => void } {
        const dir = mkdtempSync(join(tmpdir(), 'spur-light-fixture-'));
        const git = (args: string): void => {
            const result = runShellCommand(`git ${args}`, dir);
            if (result.code !== 0) throw new Error(`fixture git ${args} failed: ${result.output}`);
        };
        git('init -q -b main');
        git('config user.email fixture@spur.dev');
        git('config user.name fixture');
        // Mirror the repo: the light log/receipt and the repo-root node_modules link are not
        // changed scope.
        writeFileSync(join(dir, '.gitignore'), 'node_modules\n.spur/\n');
        writeFileSync(
            join(dir, 'package.json'),
            `${JSON.stringify({ name: 'fixture-root', scripts: { 'test-pre-check': 'exit 0', 'test-post-check': 'exit 0' } }, null, 4)}\n`,
        );
        mkdirSync(join(dir, 'pkg-a/src'), { recursive: true });
        mkdirSync(join(dir, 'pkg-a/tests'), { recursive: true });
        // Pin the formatter so the fixture verdict does not depend on bunx biome defaults.
        writeFileSync(
            join(dir, 'biome.json'),
            JSON.stringify({
                formatter: { indentStyle: 'space', indentWidth: 4, lineWidth: 120 },
                javascript: { formatter: { quoteStyle: 'single' } },
            }),
        );
        writeFileSync(
            join(dir, 'pkg-a/package.json'),
            `${JSON.stringify({ name: 'pkg-a', scripts: { typecheck: 'echo typed-ok' } }, null, 4)}\n`,
        );
        writeFileSync(join(dir, 'pkg-a/src/m.ts'), 'export const one = 1;\n');
        writeFileSync(
            join(dir, 'pkg-a/tests/m.test.ts'),
            "import { expect, test } from 'bun:test';\nimport { one } from '../src/m';\n\ntest('one', () => {\n    expect(one).toBe(1);\n});\n",
        );
        git('add .');
        git('commit -qm init');
        // One tracked edit + one untracked file after the baseline commit.
        writeFileSync(join(dir, 'pkg-a/src/m.ts'), "export const one = 1;\nexport const label = 'one';\n");
        writeFileSync(join(dir, 'pkg-a/src/extra.ts'), 'export const extra = true;\n');
        // Resolve bunx biome against the repo's pinned binary; the fixture has no node_modules.
        runShellCommand(`ln -s ${REPO_ROOT_NODE_MODULES} ${dir}/node_modules`, undefined);
        return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
    }

    function light(dir: string, testBody: string, builder?: QualityGateOptions['builder']) {
        writeFileSync(join(dir, 'pkg-a/tests/m.test.ts'), testBody);
        return silenceStdout(() => runLightGate({ wbs: '0939t' }, { cwd: dir, ...(builder ? { builder } : {}) }));
    }

    const PASSING_TEST =
        "import { expect, test } from 'bun:test';\nimport { one } from '../src/m';\n\ntest('one', () => {\n    expect(one).toBe(1);\n});\n";
    const FAILING_TEST = PASSING_TEST.replace('toBe(1)', 'toBe(2)');

    test('runs changed scope, writes a tier-light receipt, and never reports reuse', () => {
        const { dir, cleanup } = gitRepoFixture();
        try {
            const result = light(dir, PASSING_TEST);
            expect(result.status).toBe('PASS');
            expect(result.scope.files.sort()).toEqual(['pkg-a/src/extra.ts', 'pkg-a/src/m.ts']);
            expect(result.scope.workspaces).toEqual(['pkg-a']);
            expect(result.scope.tests).toEqual(['pkg-a/tests/m.test.ts']);
            expect(result.checks.map((c) => c.id)).toEqual([
                'format-lint:changed',
                'rules:pre',
                'typecheck:pkg-a',
                'test:pkg-a',
            ]);
            for (const row of result.checks) {
                expect(row.status).toBe('PASS');
                expect(row.durationMs).toBeGreaterThanOrEqual(0);
                expect(row.logPath).toBe('.spur/run/0939t-light-gate.log');
            }
            const stored = JSON.parse(
                readFileSync(join(dir, '.spur/run/0939t-check-receipt.json'), 'utf8'),
            ) as CheckReceipt;
            expect(stored.schemaVersion).toBe('check-receipt/v1');
            expect(stored.tier).toBe('light');
            expect(stored.inputDigest).toBe(treeOf(dir));
            expect(stored.runId).toBe('pipeline-0939t');
            expect(stored.status).toBe('PASS');
            expect(readReceiptStatus(join(dir, '.spur/run/0939t-check-receipt.json'), treeOf(dir), '0939t')).toEqual({
                reuse: false,
                reason: 'light-only',
            });
        } finally {
            cleanup();
        }
    }, 60_000);

    test('accumulates: PASS rows at the same digest are skipped, not re-run (AC1)', () => {
        const { dir, cleanup } = gitRepoFixture();
        try {
            const first = light(dir, PASSING_TEST, FAST_LIGHT_BUILDER);
            const second = light(dir, PASSING_TEST, FAST_LIGHT_BUILDER);
            expect(second.checks).toEqual(first.checks); // prior rows reused verbatim (durations unchanged)
            const log = readFileSync(join(dir, '.spur/run/0939t-light-gate.log'), 'utf8');
            expect(log).toContain('skipped (PASS at the same git tree)');
        } finally {
            cleanup();
        }
    });

    test('a tree change re-runs and can flip the receipt to FAIL; soft exit stays 0-shaped', () => {
        const { dir, cleanup } = gitRepoFixture();
        try {
            light(dir, PASSING_TEST, FAST_LIGHT_BUILDER);
            const rerun = light(dir, FAILING_TEST, FAST_LIGHT_BUILDER);
            expect(rerun.status).toBe('FAIL');
            const byId = new Map(rerun.checks.map((c) => [c.id, c]));
            expect(byId.get('test:pkg-a')?.status).toBe('FAIL');
            expect(byId.get('typecheck:pkg-a')?.status).toBe('PASS');
            expect(byId.get('format-lint:changed')?.status).toBe('PASS');
        } finally {
            cleanup();
        }
    });

    test('AC3/R4: light tier catches format-lint failure on an unformatted file', () => {
        const { dir, cleanup } = gitRepoFixture();
        try {
            // Seed a biome diff (unformatted file with extra semicolons and irregular spacing)
            writeFileSync(join(dir, 'pkg-a/src/extra.ts'), 'export const  badFormat  =   "double-quotes";;;;\n');
            const result = light(dir, PASSING_TEST);
            expect(result.status).toBe('FAIL');
            const byId = new Map(result.checks.map((c) => [c.id, c]));
            expect(byId.get('format-lint:changed')?.status).toBe('FAIL');
        } finally {
            cleanup();
        }
    }, 60_000);

    test('preserves a full-tier receipt at the same tree — light never demotes boundary evidence (P3#1)', () => {
        const { dir, cleanup } = gitRepoFixture();
        try {
            const full: CheckReceipt = {
                schemaVersion: RECEIPT_SCHEMA_VERSION,
                wbs: '0939t',
                runId: 'run-full',
                tier: 'full',
                inputDigest: treeOf(dir),
                checks: [
                    {
                        id: 'test',
                        cmd: 'bun run test',
                        status: 'PASS',
                        durationMs: 1200,
                        logPath: '.spur/run/0939t-test-gate.log',
                    },
                ],
                status: 'PASS',
                completedAt: '2026-09-25T00:00:00.000Z',
            };
            mkdirSync(join(dir, '.spur/run'), { recursive: true });
            writeFileSync(join(dir, '.spur/run/0939t-check-receipt.json'), `${JSON.stringify(full, null, 2)}\n`);
            const result = light(dir, PASSING_TEST, FAST_LIGHT_BUILDER);
            expect(result.status).toBe('PASS');
            const stored = JSON.parse(
                readFileSync(join(dir, '.spur/run/0939t-check-receipt.json'), 'utf8'),
            ) as CheckReceipt;
            expect(stored).toEqual(full);
            expect(readReceiptStatus(join(dir, '.spur/run/0939t-check-receipt.json'), treeOf(dir), '0939t')).toEqual({
                reuse: true,
                reason: 'ok',
            });
            // Light still ran its rows into the log and recorded why no light receipt was written.
            const log = readFileSync(join(dir, '.spur/run/0939t-light-gate.log'), 'utf8');
            expect(log).toContain('full-tier receipt at the same git tree is preserved');
            expect(log).toContain('--- light format-lint:changed:');
        } finally {
            cleanup();
        }
    });

    test('accumulation reuse emits check.reused in the light log and on stdout (0940 R3)', () => {
        const { dir, cleanup } = gitRepoFixture();
        try {
            light(dir, PASSING_TEST, FAST_LIGHT_BUILDER);
            const { out } = captureStdout(() =>
                runLightGate({ wbs: '0939t' }, { cwd: dir, builder: FAST_LIGHT_BUILDER }),
            );
            expect(out).toContain('check.reused');
            const log = readFileSync(join(dir, '.spur/run/0939t-light-gate.log'), 'utf8');
            expect(log).toContain('check.reused');
            expect(log).toContain('skipped (PASS at the same git tree)');
        } finally {
            cleanup();
        }
    });
});

// ─── recheck no-progress skip (0940 R2) + status reuse marker (0940 R3) ───

describe('recheck no-progress skip (0940 R2)', () => {
    test('a FAIL full receipt at the same digest skips probe and full gate, writes FAIL, and leaves the attempt counter alone', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-0940-skip-'));
        try {
            writeReceipt(dir, receipt({ status: 'FAIL' }));
            writeFileSync(join(dir, '.spur/run/0939-test-fix-attempt'), '1\n');
            const { out, value } = captureStdout(() =>
                runQualityGate(
                    'recheck',
                    { wbs: '0939', gateProbeCmd: 'echo probe-ran', qualityGateCmd: 'echo full-ran' },
                    { cwd: dir, ...atTree() },
                ),
            );
            // Same FAIL path a red full gate uses: status file written, verdict in the result.
            expect(readFileSync(join(dir, '.spur/run/0939-test-gate.status'), 'utf8')).toBe('FAIL\n');
            expect(value.status).toBe('FAIL');
            expect(value.attempts).toBe(0);
            const log = readFileSync(join(dir, '.spur/run/0939-test-gate.log'), 'utf8');
            expect(log).toContain('check.skipped-no-progress');
            expect(log).not.toContain('probe-ran');
            expect(log).not.toContain('full-ran');
            expect(out).toContain('check.skipped-no-progress');
            // The attempt counter is pipeline-owned (the test-fix hop increments it); the skip
            // neither resets nor increments it, so the existing cap still bounds the loop.
            expect(readFileSync(join(dir, '.spur/run/0939-test-fix-attempt'), 'utf8')).toBe('1\n');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a FAIL receipt at a different digest runs the normal probe-then-full recheck', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-0940-stale-'));
        try {
            writeReceipt(dir, receipt({ status: 'FAIL' }));
            const { out, value } = captureStdout(() =>
                runQualityGate(
                    'recheck',
                    { wbs: '0939', gateProbeCmd: 'echo probe-ran', qualityGateCmd: 'echo full-ran; exit 1' },
                    { cwd: dir, ...atTree('tree-2') },
                ),
            );
            expect(value.status).toBe('FAIL');
            expect(value.attempts).toBe(1);
            const log = readFileSync(join(dir, '.spur/run/0939-test-gate.log'), 'utf8');
            expect(log).toContain('probe-ran');
            expect(log).toContain('full-ran');
            expect(log).not.toContain('check.skipped-no-progress');
            expect(out).not.toContain('check.skipped-no-progress');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    // 0976 R1 (AC1): before the fix only `run` wrote receipts, so after a `run` at digest X a
    // recheck at digest Y never refreshed the receipt and the skip below was unreachable.
    test('run → recheck → recheck at an unchanged digest: the recheck persists its receipt and the second recheck skips', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-0976-refresh-'));
        const receiptPath = join(dir, '.spur/run/0939-check-receipt.json');
        const env = { wbs: '0939', gateProbeCmd: 'echo probe-ran', qualityGateCmd: 'echo full-ran; exit 1' };
        try {
            silenceStdout(() => runQualityGate('run', env, { cwd: dir, ...atTree('tree-x') }));
            const first = captureStdout(() => runQualityGate('recheck', env, { cwd: dir, ...atTree('tree-y') }));
            expect(first.value.attempts).toBe(1);
            expect(first.out).not.toContain('check.skipped-no-progress');
            const refreshed = JSON.parse(readFileSync(receiptPath, 'utf8')) as CheckReceipt;
            expect(refreshed.inputDigest).toBe('tree-y');
            expect(refreshed.tier).toBe('full');
            expect(refreshed.status).toBe('FAIL');

            const second = captureStdout(() => runQualityGate('recheck', env, { cwd: dir, ...atTree('tree-y') }));
            expect(second.out).toContain('check.skipped-no-progress');
            expect(second.value.status).toBe('FAIL');
            expect(second.value.attempts).toBe(0);
            const log = readFileSync(join(dir, '.spur/run/0939-test-gate.log'), 'utf8');
            expect(log).not.toContain('probe-ran');
            expect(log).not.toContain('full-ran');
            // Anti-laundering: the skip never rewrites the receipt it matched.
            expect(JSON.parse(readFileSync(receiptPath, 'utf8'))).toEqual(refreshed);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a green recheck persists a PASS receipt only because the full gate actually ran', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-0976-green-'));
        try {
            writeReceipt(dir, receipt({ status: 'FAIL' }));
            silenceStdout(() =>
                runQualityGate(
                    'recheck',
                    { wbs: '0939', gateProbeCmd: 'exit 0', qualityGateCmd: 'echo full-ran' },
                    { cwd: dir, ...atTree('tree-2') },
                ),
            );
            const stored = JSON.parse(
                readFileSync(join(dir, '.spur/run/0939-check-receipt.json'), 'utf8'),
            ) as CheckReceipt;
            expect(stored.inputDigest).toBe('tree-2');
            expect(stored.status).toBe('PASS');
            expect(readFileSync(join(dir, '.spur/run/0939-test-gate.log'), 'utf8')).toContain('full-ran');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    // 1016 R1: a PASS full receipt at the current digest now skips via `check.reused` (PASS
    // status, receipt untouched); it must never surface as the 0940 no-progress FAIL skip.
    test('a PASS receipt at the current digest skips via check.reused — never as a FAIL skip', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-0940-pass-'));
        const receiptPath = join(dir, '.spur/run/0939-check-receipt.json');
        try {
            writeReceipt(dir, receipt());
            const receiptBefore = readFileSync(receiptPath, 'utf8');
            const { out, value } = captureStdout(() =>
                runQualityGate(
                    'recheck',
                    { wbs: '0939', gateProbeCmd: 'exit 0', qualityGateCmd: 'echo full-ran; exit 0' },
                    { cwd: dir, ...atTree() },
                ),
            );
            expect(value.status).toBe('PASS');
            const log = readFileSync(join(dir, '.spur/run/0939-test-gate.log'), 'utf8');
            expect(log).toContain('check.reused');
            expect(log).not.toContain('full-ran');
            expect(log).not.toContain('check.skipped-no-progress');
            expect(out).toContain('check.reused');
            expect(readFileSync(join(dir, '.spur/run/0939-test-gate.status'), 'utf8')).toBe('PASS\n');
            expect(readFileSync(receiptPath, 'utf8')).toBe(receiptBefore);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a light-tier FAIL receipt at the same digest never triggers the skip (anti-pattern)', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-0940-light-'));
        try {
            writeReceipt(dir, receipt({ tier: 'light', status: 'FAIL' }));
            const { value } = captureStdout(() =>
                runQualityGate(
                    'recheck',
                    { wbs: '0939', gateProbeCmd: 'exit 0', qualityGateCmd: 'echo full-ran; exit 1' },
                    { cwd: dir, ...atTree() },
                ),
            );
            expect(value.status).toBe('FAIL');
            expect(value.attempts).toBe(1);
            const log = readFileSync(join(dir, '.spur/run/0939-test-gate.log'), 'utf8');
            expect(log).toContain('full-ran');
            expect(log).not.toContain('check.skipped-no-progress');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    // 1198 R1 (AC1): a full-tier FAIL at the current digest whose prior gate log is timeout-shaped
    // is host contention, not a deterministic defect — the recheck re-runs once instead of taking
    // the sticky 0940 no-progress skip. The fixture reproduces Bun's two-line per-test timeout.
    test('AC1/R1: a timeout-shaped prior log re-runs the recheck and logs check.retry-contended', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-1198-contended-'));
        try {
            writeReceipt(dir, receipt({ status: 'FAIL' }));
            writeFileSync(
                join(dir, '.spur/run/0939-test-gate.log'),
                [
                    '(fail) suite > times out first [60000ms]',
                    '^ this test timed out after 60000ms.',
                    '(fail) suite > times out second [60000ms]',
                    '^ this test timed out after 60000ms.',
                    '',
                ].join('\n'),
            );
            const { out, value } = captureStdout(() =>
                runQualityGate(
                    'recheck',
                    { wbs: '0939', gateProbeCmd: 'echo probe-ran', qualityGateCmd: 'echo full-ran; exit 1' },
                    { cwd: dir, ...atTree() },
                ),
            );
            const log = readFileSync(join(dir, '.spur/run/0939-test-gate.log'), 'utf8');
            expect(log).toContain('check.retry-contended');
            expect(log).not.toContain('check.skipped-no-progress');
            expect(log).toContain('probe-ran');
            expect(log).toContain('full-ran');
            expect(out).toContain('check.retry-contended');
            expect(value.status).toBe('FAIL');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    // 1198 R2 (AC2): the retry is spent once per input digest. The red retry's own log is
    // timeout-shaped again, so only the `.spur/run/<wbs>-contended-retry` marker — not the log
    // shape — can stop the second recheck from retrying; it falls back to the 0940 skip.
    test('AC2/R2: a second recheck at the same digest skips and the marker holds the spent digest', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-1198-once-'));
        const timeoutLog = ['(fail) suite > times out [60000ms]', '^ this test timed out after 60000ms.', ''].join(
            '\n',
        );
        try {
            writeReceipt(dir, receipt({ status: 'FAIL' }));
            writeFileSync(join(dir, '.spur/run/0939-test-gate.log'), timeoutLog);
            const first = captureStdout(() =>
                runQualityGate(
                    'recheck',
                    {
                        wbs: '0939',
                        gateProbeCmd: 'exit 0',
                        // A red retry that is timeout-shaped again, so the marker is the only stop.
                        qualityGateCmd: `printf '(fail) retry > still times out [60000ms]\\n^ this test timed out after 60000ms.\\n'; exit 1`,
                    },
                    { cwd: dir, ...atTree() },
                ),
            );
            expect(first.out).toContain('check.retry-contended');
            expect(first.value.status).toBe('FAIL');
            expect(readFileSync(join(dir, '.spur/run/0939-contended-retry'), 'utf8').trim()).toBe('tree-1');

            const second = captureStdout(() =>
                runQualityGate(
                    'recheck',
                    { wbs: '0939', gateProbeCmd: 'echo probe-ran', qualityGateCmd: 'echo full-ran' },
                    { cwd: dir, ...atTree() },
                ),
            );
            expect(second.out).toContain('check.skipped-no-progress');
            expect(second.value.status).toBe('FAIL');
            const log = readFileSync(join(dir, '.spur/run/0939-test-gate.log'), 'utf8');
            expect(log).toContain('check.skipped-no-progress');
            expect(log).not.toContain('check.retry-contended');
            expect(log).not.toContain('probe-ran');
            expect(log).not.toContain('full-ran');
            // The marker now records the spent digest for this input.
            expect(readFileSync(join(dir, '.spur/run/0939-contended-retry'), 'utf8').trim()).toBe('tree-1');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    // 1198 R3 (AC3): a green retry earns PASS through the normal chain — the recovery never
    // fabricates a verdict; it only lets a contended FAIL be re-run once.
    test.each([
        ['test timeout', '(fail) suite > times out [60000ms]\n^ this test timed out after 60000ms.\n'],
        [
            'canonical run refusal',
            'run-tests: refused — canonical run 4c1ec76e (pid 52694, started 2026-12-23T04:45:50.490Z) is already running in this workspace; wait for it to finish or set SPUR_FORCE_CANONICAL_RUN=1 to supersede it\n',
        ],
    ])('AC3/R3: a green retry after %s writes PASS status and receipt', (_kind, priorLog) => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-1198-green-'));
        try {
            writeReceipt(dir, receipt({ status: 'FAIL' }));
            writeFileSync(join(dir, '.spur/run/0939-test-gate.log'), priorLog);
            const { out, value } = captureStdout(() =>
                runQualityGate(
                    'recheck',
                    { wbs: '0939', gateProbeCmd: 'echo probe-ran', qualityGateCmd: 'echo full-ran' },
                    { cwd: dir, ...atTree() },
                ),
            );
            expect(value.status).toBe('PASS');
            expect(readFileSync(join(dir, '.spur/run/0939-test-gate.status'), 'utf8')).toBe('PASS\n');
            const receiptAfter = JSON.parse(
                readFileSync(join(dir, '.spur/run/0939-check-receipt.json'), 'utf8'),
            ) as CheckReceipt;
            expect(receiptAfter.status).toBe('PASS');
            expect(receiptAfter.inputDigest).toBe('tree-1');
            const log = readFileSync(join(dir, '.spur/run/0939-test-gate.log'), 'utf8');
            expect(log).toContain('check.retry-contended');
            expect(log).toContain('full-ran');
            expect(out).toContain('check.retry-contended');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    // 1198 R4 (AC4): only a fully timeout-shaped log retries. Any deterministic failure, a log
    // with no `(fail) ` line, or a missing log keeps today's skip and never runs the chain.
    test('AC4/R4: a mixed failure log, a no-fail log and a missing log all keep the skip', () => {
        const cases: Array<{ name: string; log?: string }> = [
            {
                name: 'one timeout plus one assertion failure',
                log: [
                    '(fail) suite > times out [60000ms]',
                    '^ this test timed out after 60000ms.',
                    '(fail) suite > assertion fails [12ms]',
                    'error: expect(received).toBe(expected)',
                    '',
                ].join('\n'),
            },
            {
                name: 'no (fail) line',
                log: 'some unrelated gate output\n^ this test timed out after 60000ms.\n',
            },
            { name: 'missing log' },
        ];
        for (const c of cases) {
            const dir = mkdtempSync(join(tmpdir(), 'spur-1198-skip-'));
            try {
                writeReceipt(dir, receipt({ status: 'FAIL' }));
                if (c.log !== undefined) writeFileSync(join(dir, '.spur/run/0939-test-gate.log'), c.log);
                const { out, value } = captureStdout(() =>
                    runQualityGate(
                        'recheck',
                        { wbs: '0939', gateProbeCmd: 'echo probe-ran', qualityGateCmd: 'echo full-ran' },
                        { cwd: dir, ...atTree() },
                    ),
                );
                if (out.includes('check.retry-contended')) throw new Error(`case "${c.name}" unexpectedly retried`);
                const log = readFileSync(join(dir, '.spur/run/0939-test-gate.log'), 'utf8');
                expect(log).toContain('check.skipped-no-progress');
                expect(log).not.toContain('check.retry-contended');
                expect(log).not.toContain('probe-ran');
                expect(log).not.toContain('full-ran');
                expect(value.status).toBe('FAIL');
                expect(existsSync(join(dir, '.spur/run/0939-contended-retry'))).toBe(false);
            } finally {
                rmSync(dir, { recursive: true, force: true });
            }
        }
    });
});

describe('status reuse marker (0940 R3)', () => {
    test('status reuse emits check.reused on stdout and appends it to the gate log', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-0940-status-reuse-'));
        try {
            writeReceipt(dir, receipt());
            const { out } = captureStdout(() => main(['status'], { wbs: '0939' }, { cwd: dir, ...atTree() }));
            expect(out).toContain('check.reused');
            const lines = out.trimEnd().split('\n');
            expect(JSON.parse(lines[lines.length - 1] ?? '')).toEqual({ reuse: true, reason: 'ok' });
            const gateLog = readFileSync(join(dir, '.spur/run/0939-test-gate.log'), 'utf8');
            expect(gateLog).toContain('check.reused');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a non-reusable status verdict emits no marker and writes no gate log', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-0940-status-miss-'));
        try {
            const { out } = captureStdout(() => main(['status'], { wbs: '0939' }, { cwd: dir, ...atTree() }));
            expect(out.trimEnd().endsWith('{"reuse":false,"reason":"missing"}')).toBe(true);
            expect(existsSync(join(dir, '.spur/run/0939-test-gate.log'))).toBe(false);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    // 1234: the status mode is the gate's trust decision too, so it computes the tree itself
    // before consulting the receipt and refuses reuse when the capture cannot run.
    test('status refuses reuse when the tree capture cannot run, reporting reuse:false and the refusal', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-1234-status-refuse-'));
        try {
            writeReceipt(dir, receipt());
            const { out } = captureStdout(() => main(['status'], { wbs: '0939' }, { cwd: dir, ...NO_TREE }));
            expect(out).toContain('check.reuse-refused — git tree capture failed: not a git repository');
            expect(out.trimEnd().split('\n').at(-1)).toBe('{"reuse":false,"reason":"stale"}');
            expect(readFileSync(join(dir, '.spur/run/0939-test-gate.log'), 'utf8')).toContain('check.reuse-refused');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('status reports a receipt keyed to another tree as stale without a refusal line', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-1234-status-stale-'));
        try {
            writeReceipt(dir, receipt());
            const { out } = captureStdout(() => main(['status'], { wbs: '0939' }, { cwd: dir, ...atTree('tree-2') }));
            // Nothing was supplied to refuse: the receipt simply does not bind this tree.
            expect(out).not.toContain('check.reuse-refused');
            expect(out.trimEnd().split('\n').at(-1)).toBe('{"reuse":false,"reason":"stale"}');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('tree-keyed receipt identity (1234)', () => {
    test('a PASS receipt at an older tree is stale: the gate runs and rewrites the receipt', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-1234-stale-tree-'));
        try {
            writeReceipt(dir, receipt({ inputDigest: 'tree-1', status: 'PASS' }));
            const { out, value } = captureStdout(() =>
                runQualityGate(
                    'recheck',
                    { wbs: '0939', gateProbeCmd: 'exit 0', qualityGateCmd: 'echo full-ran; exit 0' },
                    { cwd: dir, ...atTree('tree-2') },
                ),
            );
            expect(value.status).toBe('PASS');
            const log = readFileSync(join(dir, '.spur/run/0939-test-gate.log'), 'utf8');
            expect(log).not.toContain('check.reused');
            expect(log).toContain('full-ran');
            expect(out).not.toContain('check.reused');
            const stored = JSON.parse(
                readFileSync(join(dir, '.spur/run/0939-check-receipt.json'), 'utf8'),
            ) as CheckReceipt;
            expect(stored.inputDigest).toBe('tree-2');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('when the tree capture cannot run, reuse is refused, never assumed', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-1234-no-tree-'));
        try {
            writeReceipt(dir, receipt({ inputDigest: 'tree-1', status: 'PASS' }));
            const { out, value } = captureStdout(() =>
                runQualityGate(
                    'recheck',
                    { wbs: '0939', gateProbeCmd: 'exit 0', qualityGateCmd: 'echo full-ran; exit 0' },
                    { cwd: dir, ...NO_TREE },
                ),
            );
            expect(value.status).toBe('PASS');
            const log = readFileSync(join(dir, '.spur/run/0939-test-gate.log'), 'utf8');
            expect(log).toContain('check.reuse-refused — git tree capture failed: not a git repository');
            expect(out).toContain('check.reuse-refused — git tree capture failed: not a git repository');
            expect(log).toContain('full-ran');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('failure inventory (c): the tree capture receives the execution tree cwd', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-1234-cwd-'));
        let capturedCwd = '';
        try {
            writeReceipt(dir, receipt({ inputDigest: 'tree-1', status: 'PASS' }));
            captureStdout(() =>
                runQualityGate(
                    'recheck',
                    { wbs: '0939', gateProbeCmd: 'exit 0', qualityGateCmd: 'echo full-ran; exit 0' },
                    {
                        cwd: dir,
                        captureGitTree: (c) => {
                            capturedCwd = c;
                            return { ok: false, error: 'not a git repository' };
                        },
                    },
                ),
            );
            expect(capturedCwd).toBe(dir);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

// ─── task 1721 — optional receipt fields (coverageAdvisories, skippedChecks) ───

describe('task 1721 — optional receipt fields never disturb existing readers', () => {
    test('AC6 — readers return the same result with or without the optional fields', () => {
        const base = receipt({ tier: 'light' });
        const extended: CheckReceipt = {
            ...base,
            coverageAdvisories: ['light coverage advisory: pkg-a/src/m.ts:1 funcs=50.00 lines=50.00'],
            skippedChecks: [{ id: 'test-heavy', reason: 'unmapped' }],
        };
        expect(extended.schemaVersion).toBe(RECEIPT_SCHEMA_VERSION);
        const dir = mkdtempSync(join(tmpdir(), 'spur-1721-opt-'));
        try {
            const a = join(dir, 'a.json');
            const b = join(dir, 'b.json');
            writeFileSync(a, `${JSON.stringify(base)}\n`);
            writeFileSync(b, `${JSON.stringify(extended)}\n`);
            expect(readReceiptStatus(b, base.inputDigest, base.wbs)).toEqual(
                readReceiptStatus(a, base.inputDigest, base.wbs),
            );
            const failedBase: CheckReceipt = {
                ...base,
                status: 'FAIL',
                checks: [
                    {
                        id: 'test',
                        cmd: 'bun run spur-check',
                        status: 'FAIL',
                        durationMs: 12,
                        logPath: '.spur/run/x-test-gate.log',
                    },
                ],
            };
            const failedExtended: CheckReceipt = {
                ...failedBase,
                coverageAdvisories: extended.coverageAdvisories,
                skippedChecks: extended.skippedChecks,
            };
            expect(receiptFailsAtDigest(failedExtended, base.inputDigest)).toBe(
                receiptFailsAtDigest(failedBase, base.inputDigest),
            );
            const built = buildReceipt({
                wbs: base.wbs,
                runId: base.runId,
                tier: 'light',
                inputDigest: base.inputDigest,
                checks: base.checks,
                completedAt: base.completedAt,
                coverageAdvisories: extended.coverageAdvisories,
                skippedChecks: extended.skippedChecks,
            });
            expect(built).toEqual(extended);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('AC6 — a reused passing test row carries its coverage advisories over from the prior receipt', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-1721-carry-'));
        const sh = (cmd: string): void => {
            const r = runShellCommand(cmd, dir);
            if (r.code !== 0) throw new Error(`${cmd}: ${r.output}`);
        };
        try {
            sh('git init -q -b main');
            sh('git config user.email f@spur.dev');
            sh('git config user.name f');
            writeFileSync(join(dir, '.gitignore'), '.spur/\n');
            writeFileSync(join(dir, 'bunfig.toml'), '[test]\ncoverageThreshold = { lines = 0.9, functions = 0.9 }\n');
            writeFileSync(
                join(dir, 'package.json'),
                JSON.stringify({ name: 'root', private: true, workspaces: ['pkg-a'] }),
            );
            mkdirSync(join(dir, 'pkg-a', 'src'), { recursive: true });
            mkdirSync(join(dir, 'pkg-a', 'tests'), { recursive: true });
            writeFileSync(join(dir, 'pkg-a', 'package.json'), JSON.stringify({ name: 'pkg-a' }));
            writeFileSync(join(dir, 'pkg-a', 'src', 'm.ts'), 'export const one = 1;\n');
            writeFileSync(join(dir, 'pkg-a', 'tests', 'm.test.ts'), 'export const t = 1;\n');
            sh(`git add . && ${'git '.concat('commit')} -qm init`);
            writeFileSync(join(dir, 'pkg-a', 'src', 'm.ts'), 'export const one = 2;\n');
            const builder: NonNullable<QualityGateOptions['builder']> = {
                preset: 'none',
                dependencyScope: [],
                scopeTestMap: [],
                actions: {
                    'lint-changed': 'exit 0',
                    'rules-pre': 'exit 0',
                    'typecheck-changed': 'exit 0',
                    'test-changed': "printf ' src/m.ts | 50.00 | 50.00 | 1\\n'",
                },
            };
            const first = silenceStdout(() => runLightGate({ wbs: '1721c' }, { cwd: dir, builder }));
            expect(first.status).toBe('PASS');
            const second = silenceStdout(() => runLightGate({ wbs: '1721c' }, { cwd: dir, builder }));
            expect(second.checks).toEqual(first.checks);
            const log = readFileSync(join(dir, '.spur', 'run', '1721c-light-gate.log'), 'utf8');
            expect(log).toContain('check.reused');
            const stored = JSON.parse(
                readFileSync(join(dir, '.spur', 'run', '1721c-check-receipt.json'), 'utf8'),
            ) as CheckReceipt;
            expect(stored.coverageAdvisories).toEqual([
                'light coverage advisory: pkg-a/src/m.ts:1 funcs=50.00 lines=50.00',
            ]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
